// Node.js hosting (Hostinger): the Worker app on SQLite + disk + internal cron.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeApp } from '../src/node/app';
import { cronMatches, slotOf } from '../src/node/cron';
import { openD1 } from '../src/node/d1';
import { applyMigrations } from '../src/node/migrate';
import { MIGRATIONS } from '../src/node/migrations';

const KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
const PEPPER = 'a-long-test-pin-pepper-value';
const dirs: string[] = [];
const hubs: { close(): unknown }[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'order-hub-test-'));
  dirs.push(d);
  return d;
};
const quiet = () => {};
afterEach(async () => {
  // Close every database first: Windows cannot delete an open SQLite file.
  for (const h of hubs.splice(0)) {
    try {
      await h.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const withClose = <T extends { raw: { close(): void } }>(o: T) => Object.assign(o, { close: () => o.raw.close() });
const track = <T extends { close(): unknown }>(h: T) => (hubs.push(h), h);

describe('embedded migrations', () => {
  it('list every file in migrations/, in order', () => {
    expect(MIGRATIONS.map((m) => m.name)).toEqual(readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort());
    expect(MIGRATIONS.every((m) => m.sql.length > 100)).toBe(true);
  });
});

describe('cron matcher (UTC)', () => {
  const at = (iso: string) => new Date(iso);
  it('matches the wrangler.jsonc schedules', () => {
    expect(cronMatches('*/10 * * * *', at('2026-12-05T10:20:00Z'))).toBe(true);
    expect(cronMatches('*/10 * * * *', at('2026-12-05T10:21:00Z'))).toBe(false);
    expect(cronMatches('*/30 * * * *', at('2026-12-05T10:30:00Z'))).toBe(true);
    expect(cronMatches('30 3 * * *', at('2026-12-05T03:30:00Z'))).toBe(true);
    expect(cronMatches('30 3 * * *', at('2026-12-05T09:00:00Z'))).toBe(false); // 09:00 IST is 03:30 UTC
    expect(cronMatches('0 9-17 * * 1-5', at('2026-12-07T12:00:00Z'))).toBe(true); // Monday
    expect(cronMatches('0 9-17 * * 1-5', at('2026-12-06T12:00:00Z'))).toBe(false); // Sunday
    expect(() => cronMatches('* * *', new Date())).toThrow();
  });
  it('slots: one run per 10 minutes for sync, per day for daily', () => {
    expect(slotOf('sync', at('2026-12-05T10:20:00Z'))).toBe(slotOf('sync', at('2026-12-05T10:29:59Z')));
    expect(slotOf('sync', at('2026-12-05T10:20:00Z'))).not.toBe(slotOf('sync', at('2026-12-05T10:30:00Z')));
    expect(slotOf('daily', at('2026-12-05T03:30:00Z'))).toBe('2026-12-05');
  });
});

describe('D1 adapter over node:sqlite', () => {
  it('batches are atomic, BLOBs come back as number[], first(col) works', async () => {
    const { db } = track(withClose(openD1(':memory:')));
    await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT UNIQUE, b BLOB)');
    await expect(db.batch([db.prepare('INSERT INTO t (v) VALUES (?)').bind('a'), db.prepare('INSERT INTO t (v) VALUES (?)').bind('a')])).rejects.toThrow(/UNIQUE/);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM t').first('n')).toBe(0);
    const r = await db.prepare('INSERT INTO t (v, b) VALUES (?, ?)').bind('x', new Uint8Array([1, 2, 3]).buffer).run();
    expect(r.meta.last_row_id).toBe(1);
    expect(await db.prepare('SELECT b FROM t WHERE id = ?').bind(1).first()).toEqual({ b: [1, 2, 3] });
    const [sel] = await db.batch([db.prepare('SELECT v FROM t')]);
    expect(sel.results).toEqual([{ v: 'x' }]);
    expect(() => db.prepare('SELECT ?').bind(undefined)).toThrow(/undefined/);
  });
});

describe('createNodeApp', () => {
  function clientBuild() {
    const dir = tempDir();
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Order Hub</title>');
    writeFileSync(join(dir, 'assets', 'app-123.js'), 'console.log(1)');
    return dir;
  }
  const vars = { PIN_PEPPER: PEPPER, SETUP_TOKEN: 'setup-tok', CHANNEL_SECRETS_KEY: KEY, CRON_SECRET: 'cron-secret-xyz' };

  it('creates the database on first start, and on restart applies nothing', async () => {
    const dataDir = tempDir();
    const a = track(await createNodeApp({ dataDir, vars, log: quiet }));
    expect(a.migrationsApplied).toEqual(MIGRATIONS.map((m) => m.name));
    await a.close();
    const b = track(await createNodeApp({ dataDir, vars, log: quiet }));
    expect(b.migrationsApplied).toEqual([]);
    expect(existsSync(join(dataDir, 'backups'))).toBe(false);
    await b.close();
  });

  it('backs up an existing database before applying a new migration', async () => {
    const dataDir = tempDir();
    const old = track(withClose(openD1(join(dataDir, 'order-hub.sqlite'))));
    applyMigrations(old.raw, MIGRATIONS.slice(0, 1));
    old.raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('amazon', 'Main Amazon', 'api')").run();
    old.raw.close();
    const logs: string[] = [];
    const a = track(await createNodeApp({ dataDir, vars, log: (m) => logs.push(m) }));
    expect(a.migrationsApplied).toEqual(MIGRATIONS.slice(1).map((m) => m.name));
    expect(readdirSync(join(dataDir, 'backups')).some((f) => f.includes('pre-migration'))).toBe(true);
    expect(a.raw!.prepare('SELECT channel_code FROM channel_accounts').get()).toEqual({ channel_code: 'AMAZON_1' });
    await a.close();
  });

  it('serves the API end to end: first admin, login, encrypted credentials, file upload', async () => {
    const dataDir = tempDir();
    const hub = track(await createNodeApp({ dataDir, vars, log: quiet }));
    const req = (path: string, init: RequestInit & { cookie?: string } = {}) =>
      hub.app.request(path, { ...init, headers: { 'x-oh-client': '1', 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.headers as Record<string, string>) } });

    expect(await (await req('/api/health')).json()).toEqual({ ok: true, env: 'production' });
    expect((await req('/api/auth/setup', { method: 'POST', body: JSON.stringify({ setupToken: 'setup-tok', name: 'Admin', pin: '4321' }) })).status).toBeLessThan(300);
    const login = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ name: 'Admin', pin: '4321' }) });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];

    const created = await req('/api/integrations/accounts', { method: 'POST', cookie, body: JSON.stringify({ platform: 'flipkart', tier: 'api', display_name: 'Main Flipkart' }) });
    const { id } = (await created.json()) as { id: number };
    const saved = await req(`/api/integrations/accounts/${id}/credentials`, { method: 'PUT', cookie, body: JSON.stringify({ values: { APP_ID: 'fk-app-id-1', APP_SECRET: 'Node-Secret-123' } }) });
    expect(saved.status).toBe(200);
    const acc = (await (await req(`/api/integrations/accounts/${id}`, { cookie })).json()) as { account: { credentials: { source: string }[]; channel_code: string } };
    expect(acc.account.credentials.map((c) => c.source)).toEqual(['d1', 'd1']);
    expect(acc.account.channel_code).toBe(`FLIPKART_${id}`);

    const up = await hub.app.request('/api/import/upload?filename=skus.csv', { method: 'POST', headers: { 'x-oh-client': '1', cookie, 'content-type': 'text/csv' }, body: 'sku,name\nA-1,Lock' });
    const { r2Key } = (await up.json()) as { r2Key: string };
    expect(existsSync(join(dataDir, 'files', r2Key))).toBe(true);
    await hub.close();
  });

  it('serves the web app with the single-page fallback and long-lived asset caching', async () => {
    const hub = track(await createNodeApp({ dataDir: tempDir(), clientDir: clientBuild(), vars, log: quiet }));
    expect(await (await hub.app.request('/')).text()).toContain('<title>Order Hub</title>');
    expect(await (await hub.app.request('/orders/42')).text()).toContain('<title>Order Hub</title>');
    const asset = await hub.app.request('/assets/app-123.js');
    expect(asset.headers.get('cache-control')).toContain('immutable');
    // The API never falls back to index.html (unknown API paths answer as JSON; 401 before login, as on Cloudflare).
    const api = await hub.app.request('/api/nope');
    expect(api.status).toBe(401);
    expect(api.headers.get('content-type')).toContain('application/json');
    await hub.close();
  });

  it('/internal/cron needs the secret, runs each slot once, and the daily job writes a backup', async () => {
    const dataDir = tempDir();
    const hub = track(await createNodeApp({ dataDir, vars, log: quiet }));
    expect((await hub.app.request('/internal/cron?job=sync')).status).toBe(403);
    expect((await hub.app.request('/internal/cron?job=sync', { headers: { 'x-cron-secret': 'wrong' } })).status).toBe(403);
    const h = { headers: { 'x-cron-secret': 'cron-secret-xyz' } };
    expect(await (await hub.app.request('/internal/cron?job=nope', h)).json()).toMatchObject({ error: expect.stringContaining('Unknown job') });
    expect(await (await hub.app.request('/internal/cron?job=sync', h)).json()).toEqual({ job: 'sync', ran: true });
    expect(await (await hub.app.request('/internal/cron?job=sync', h)).json()).toMatchObject({ job: 'sync', ran: false });
    expect(await (await hub.app.request('/internal/cron?job=sync&force=1', h)).json()).toEqual({ job: 'sync', ran: true });
    expect(await (await hub.app.request('/internal/cron?job=daily', h)).json()).toEqual({ job: 'daily', ran: true });
    expect(readdirSync(join(dataDir, 'backups')).some((f) => f.includes('daily'))).toBe(true);
    // The internal timer shares the slots, so it does not repeat what the URL just ran.
    expect(await hub.tick(new Date())).not.toContainEqual({ job: 'sync', ran: true });
    await hub.close();
  });

  it('without CRON_SECRET the cron URL is off', async () => {
    const hub = track(await createNodeApp({ dataDir: tempDir(), vars: { PIN_PEPPER: PEPPER }, log: quiet }));
    expect((await hub.app.request('/internal/cron?job=sync')).status).toBe(503);
    await hub.close();
  });
});
