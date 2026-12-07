// Runs the unchanged Worker app (src/worker) on Node.js, e.g. Hostinger's Node.js hosting:
//   D1 → MySQL/MariaDB when DB_HOST (or DATABASE_URL) is set, else a SQLite file (node:sqlite)
//   R2 → folder · Cron Triggers → internal timer and/or /internal/cron URL
//   Worker static assets → served from the Vite client build, with the same SPA fallback.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import worker from '../worker/index';
import type { DatabaseSync } from 'node:sqlite';
import type { Env } from '../worker/env';
import { timingSafeEqualStr } from '../worker/lib/crypto';
import { CRON_JOBS, type CronJob, cronMatches, slotOf } from './cron';
import { openD1 } from './d1';
import { applyMigrations } from './migrate';
import { MIGRATIONS } from './migrations';
import { applyMySqlMigrations, mysqlConfigFrom, openMySql, type MySqlConfig } from './mysql';
import { createFileBucket } from './r2';

export interface NodeAppOptions {
  /** Folder for the database, uploaded files and backups. Must survive redeploys (outside the app folder). */
  dataDir: string;
  /** Vite client build (index.html + assets). Optional: without it only the API is served. */
  clientDir?: string;
  /** Environment variables (PIN_PEPPER, CHANNEL_SECRETS_KEY, CRON_SECRET, CH_<id>_<KEY>…). */
  vars: Record<string, string | undefined>;
  /** ':memory:' for tests; default <dataDir>/order-hub.sqlite. Ignored when MySQL is used. */
  dbPath?: string;
  /** MySQL/MariaDB connection; default: from vars (DB_HOST, DB_NAME, DB_USER, DB_PASSWORD, DB_PORT or DATABASE_URL). */
  mysql?: MySqlConfig | null;
  log?: (msg: string) => void;
}

const BACKUPS_KEPT = 7;

export type NodeHub = Awaited<ReturnType<typeof createNodeApp>>;

function makeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      pending.push(p.catch((e) => console.error(JSON.stringify({ waitUntil: String(e) }))));
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
  return { ctx, settle: () => Promise.allSettled(pending) };
}

export async function createNodeApp(opts: NodeAppOptions) {
  const log = opts.log ?? ((m: string) => console.log(m));
  mkdirSync(opts.dataDir, { recursive: true });
  const mysqlCfg = opts.mysql === undefined ? mysqlConfigFrom(opts.vars) : opts.mysql;
  const backupDir = join(opts.dataDir, 'backups');

  let db: D1Database;
  let raw: DatabaseSync | null = null;
  let close: () => Promise<void>;
  let backup: (reason: string) => string | null;
  let applied: string[];
  let dbLabel: string;

  if (mysqlCfg) {
    // MySQL / MariaDB (Hostinger: hPanel → Databases). Hostinger backs the database up itself.
    const my = openMySql(mysqlCfg);
    try {
      applied = await applyMySqlMigrations(my.pool, MIGRATIONS, log);
    } catch (e) {
      await my.close();
      throw e;
    }
    db = my.db;
    close = () => my.close();
    backup = () => null;
    dbLabel = `MySQL ${mysqlCfg.database} on ${mysqlCfg.host}`;
  } else {
    const dbPath = opts.dbPath ?? join(opts.dataDir, 'order-hub.sqlite');
    const isNewDb = dbPath === ':memory:' || !existsSync(dbPath);
    const sqlite = openD1(dbPath);
    const file = sqlite.raw;
    raw = file;
    db = sqlite.db;
    close = async () => {
      try {
        file.close();
      } catch {
        /* already closed */
      }
    };
    /** Consistent copy of the live database (VACUUM INTO), keeping the newest BACKUPS_KEPT files. */
    backup = (reason: string) => {
      if (dbPath === ':memory:') return null;
      mkdirSync(backupDir, { recursive: true });
      const out = join(backupDir, `order-hub-${new Date().toISOString().replace(/[:.]/g, '-')}-${reason}.sqlite`);
      file.prepare('VACUUM INTO ?').run(out);
      const all = readdirSync(backupDir).filter((f) => f.endsWith('.sqlite')).sort();
      for (const old of all.slice(0, Math.max(0, all.length - BACKUPS_KEPT))) rmSync(join(backupDir, old), { force: true });
      return out;
    };
    // Back up before changing the schema of an existing database.
    const tracked = file.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'").get()
      ? new Set(file.prepare('SELECT name FROM d1_migrations').all().map((r) => String(r.name)))
      : new Set<string>();
    const pendingMigrations = MIGRATIONS.filter((m) => !tracked.has(m.name));
    if (!isNewDb && pendingMigrations.length) log(`Backup before migrating: ${backup('pre-migration')}`);
    applied = applyMigrations(file, MIGRATIONS);
    if (applied.length) log(`Migrations applied: ${applied.join(', ')}`);
    dbLabel = dbPath === ':memory:' ? 'SQLite (memory)' : `SQLite ${dbPath}`;
  }

  const env = {
    APP_ENV: 'production',
    SECRETS_BACKEND: 'd1',
    ...Object.fromEntries(Object.entries(opts.vars).filter(([, v]) => v !== undefined && v !== '')),
    DB: db,
    FILES: createFileBucket(join(opts.dataDir, 'files')),
  } as unknown as Env;

  // ── Scheduled jobs ──
  const lastSlot = new Map<CronJob, string>();
  async function runJob(job: CronJob, at = new Date(), force = false): Promise<{ job: CronJob; ran: boolean; reason?: string }> {
    const slot = slotOf(job, at);
    if (!force && lastSlot.get(job) === slot) return { job, ran: false, reason: 'Already ran in this slot' };
    lastSlot.set(job, slot);
    const { ctx, settle } = makeCtx();
    await worker.scheduled({ cron: CRON_JOBS[job], scheduledTime: at.getTime(), noRetry() {} } as ScheduledController, env, ctx);
    await settle();
    if (job === 'daily') {
      const file = backup('daily');
      if (file) log(`Daily backup: ${file}`);
    }
    return { job, ran: true };
  }
  /** Called once a minute by the internal timer. */
  async function tick(at = new Date()) {
    const out = [];
    for (const job of Object.keys(CRON_JOBS) as CronJob[]) if (cronMatches(CRON_JOBS[job], at)) out.push(await runJob(job, at));
    return out;
  }

  // ── HTTP ──
  const app = new Hono();
  const toWorker = async (req: Request) => {
    const { ctx } = makeCtx();
    return worker.fetch(req, env, ctx);
  };

  // External cron (e.g. Hostinger cron job): curl -fsS -H "x-cron-secret: $CRON_SECRET" https://…/internal/cron?job=sync
  app.on(['GET', 'POST'], '/internal/cron', async (c) => {
    const secret = env.CRON_SECRET as string | undefined;
    if (!secret) return c.json({ error: 'CRON_SECRET is not set on the server' }, 503);
    const given = c.req.header('x-cron-secret') ?? c.req.query('key') ?? '';
    if (!timingSafeEqualStr(given, secret)) return c.json({ error: 'Forbidden' }, 403);
    const job = c.req.query('job') ?? 'sync';
    if (!(job in CRON_JOBS)) return c.json({ error: `Unknown job. Use one of: ${Object.keys(CRON_JOBS).join(', ')}` }, 400);
    return c.json(await runJob(job as CronJob, new Date(), c.req.query('force') === '1'));
  });

  app.all('/api/*', (c) => toWorker(c.req.raw));
  app.all('/webhooks/*', (c) => toWorker(c.req.raw));

  if (opts.clientDir && existsSync(join(opts.clientDir, 'index.html'))) {
    const clientDir = opts.clientDir;
    const indexHtml = readFileSync(join(clientDir, 'index.html'), 'utf8');
    // Vite puts a content hash in every /assets file name, so they can be cached for a year.
    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.status === 200) c.res.headers.set('cache-control', 'public, max-age=31536000, immutable');
    });
    app.use('/*', serveStatic({ root: clientDir }));
    // Single-page app: unknown paths get index.html (as Workers assets "single-page-application" does).
    app.get('*', (c) => {
      c.header('cache-control', 'no-cache');
      return c.html(indexHtml);
    });
  } else {
    app.get('/', (c) => c.text('Order Hub API is running. The web app build (client folder) was not found.'));
  }

  return { app, env, db, raw, close, runJob, tick, backup, migrationsApplied: applied, dbLabel };
}
