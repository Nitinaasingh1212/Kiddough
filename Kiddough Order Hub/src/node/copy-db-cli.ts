// npm run db:copy-to-mysql [-- --from <file.sqlite>] [-- --replace]
// Copies the local Order Hub data (default: the local D1 database in .wrangler/state) into the MySQL database
// given by DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD (or DATABASE_URL), creating the tables first.
// The password is read from the environment and never printed.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { copySqliteToMysql } from './copy-db';
import { MIGRATIONS } from './migrations';
import { applyMySqlMigrations, mysqlConfigFrom, openMySql } from './mysql';

function localD1File(): string {
  const dir = join('.wrangler', 'state', 'v3', 'd1', 'miniflare-D1DatabaseObject');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite') : [];
  if (files.length !== 1) throw new Error(`Expected one local D1 database in ${dir}, found ${files.length}. Pass --from <file.sqlite>.`);
  return join(dir, files[0]);
}

async function main() {
  // DB_* may be kept in .dev.vars (git-ignored) so the password never has to be typed on the command line.
  if (existsSync('.dev.vars')) process.loadEnvFile('.dev.vars');
  if (existsSync('.env')) process.loadEnvFile('.env');
  const args = process.argv.slice(2);
  const fromAt = args.indexOf('--from');
  const from = fromAt >= 0 ? args[fromAt + 1] : localD1File();
  if (!from || !existsSync(from)) throw new Error(`SQLite file not found: ${from}`);
  const cfg = mysqlConfigFrom(process.env as Record<string, string | undefined>);
  if (!cfg) throw new Error('Set DB_HOST, DB_NAME, DB_USER and DB_PASSWORD (or DATABASE_URL) for the MySQL database.');

  console.log(`From: ${from}`);
  console.log(`To:   MySQL ${cfg.database} on ${cfg.host}:${cfg.port ?? 3306} as ${cfg.user}`);
  const src = new DatabaseSync(from, { readOnly: true });
  const my = openMySql(cfg);
  try {
    const applied = await applyMySqlMigrations(my.pool, MIGRATIONS, (m) => console.log(m));
    if (!applied.length) console.log('Tables already exist.');
    console.log('Copying (one transaction; nothing changes if any step fails):');
    const r = await copySqliteToMysql(src, my.pool, { replace: args.includes('--replace'), log: (m) => console.log(m) });
    console.log(`Done: ${r.totalRows} rows in ${r.tables.length} tables.`);
    console.log('On the server, CHANNEL_SECRETS_KEY must be the same key as in .dev.vars, or re-enter the channel credentials there.');
  } finally {
    src.close();
    await my.close();
  }
}

main().catch((e) => {
  console.error(`Copy failed: ${(e as Error).message}`);
  process.exit(1);
});
