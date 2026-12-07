// Order Hub on Node.js (Hostinger). Start: node server.mjs (built by `npm run build:node`).
//
// Environment (hPanel → Node.js app → Environment variables, or a .env file in DATA_DIR):
//   PIN_PEPPER (required) · SETUP_TOKEN (first admin) · CHANNEL_SECRETS_KEY (saving channel credentials)
//   CRON_SECRET (for /internal/cron) · DATA_DIR (default ~/order-hub-data) · PORT (default 3000)
//   DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD (or DATABASE_URL): the MySQL/MariaDB database (required).
//   DB_DRIVER=sqlite: use a SQLite file in DATA_DIR instead (only when explicitly set).
//   INTERNAL_CRON=0 turns off the built-in timer (then use the hosting cron + /internal/cron).
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createNodeApp, type NodeHub } from './app';

const appDir = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(process.env.DATA_DIR || join(homedir(), 'order-hub-data'));

// Optional secrets file kept with the data (outside the app folder, so redeploys never touch it).
const envFile = join(dataDir, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile); // never overrides variables already set

if ((process.env.PIN_PEPPER ?? '').length < 16) {
  console.error(`Order Hub cannot start: PIN_PEPPER must be set and at least 16 characters (hPanel environment variables or ${envFile}).`);
  process.exit(1);
}
// All data lives in the MySQL database; never fall back to a local file without being told to.
if (!process.env.DATABASE_URL && !process.env.DB_HOST && process.env.DB_DRIVER !== 'sqlite') {
  console.error('Order Hub cannot start: set DB_HOST, DB_NAME, DB_USER and DB_PASSWORD for the MySQL database (or DB_DRIVER=sqlite to use a local file).');
  process.exit(1);
}
for (const [k, why] of [
  ['CHANNEL_SECRETS_KEY', 'channel credentials cannot be saved from the UI'],
  ['CRON_SECRET', '/internal/cron is disabled'],
] as const) {
  if (!process.env[k]) console.warn(`Warning: ${k} is not set; ${why}.`);
}

// The client build sits next to server.mjs (deploy package) or one level up (repo: dist/node + dist/client).
const clientDir = [join(appDir, 'client'), join(appDir, '..', 'client')].find((d) => existsSync(join(d, 'index.html')));

const hub: NodeHub = await createNodeApp({ dataDir, clientDir, vars: process.env as Record<string, string | undefined> }).catch((e: Error) => {
  console.error(`Order Hub cannot start: ${e.message}`);
  return process.exit(1);
});
const port = Number(process.env.PORT || 3000);
const server = serve({ fetch: hub.app.fetch, port }, (info) => {
  console.log(`Order Hub listening on port ${info.port} · database: ${hub.dbLabel} · files: ${dataDir} · web app: ${clientDir ?? 'not found'}`);
});

// Built-in scheduler: checks the cron schedules at the start of every minute (UTC).
let timer: NodeJS.Timeout | undefined;
if (process.env.INTERNAL_CRON !== '0') {
  const runTick = () =>
    hub.tick().then(
      (r) => r.filter((x) => x.ran).forEach((x) => console.log(JSON.stringify({ cron: x.job, at: new Date().toISOString() }))),
      (e) => console.error(JSON.stringify({ cron: 'tick', error: String(e) })),
    );
  setTimeout(() => {
    void runTick();
    timer = setInterval(() => void runTick(), 60_000);
  }, 60_000 - (Date.now() % 60_000));
}

function shutdown(signal: string) {
  console.log(`${signal}: shutting down`);
  if (timer) clearInterval(timer);
  server.close(() => {
    void hub.close().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
