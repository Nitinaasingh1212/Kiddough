// Applies pending migrations at startup. Uses the same tracking table as `wrangler d1 migrations apply`
// (d1_migrations), so a database can move between the two. Each migration is all-or-nothing.
import type { DatabaseSync } from 'node:sqlite';

export function applyMigrations(raw: DatabaseSync, migrations: { name: string; sql: string }[]): string[] {
  raw.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`);
  const done = new Set(raw.prepare('SELECT name FROM d1_migrations').all().map((r) => String(r.name)));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.name)) continue;
    raw.exec('BEGIN IMMEDIATE');
    try {
      raw.exec(m.sql);
      raw.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(m.name);
      raw.exec('COMMIT');
    } catch (e) {
      raw.exec('ROLLBACK');
      throw new Error(`Migration ${m.name} failed: ${(e as Error).message}`);
    }
    applied.push(m.name);
  }
  return applied;
}
