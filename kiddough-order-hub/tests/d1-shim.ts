// A small D1Database stand-in over node:sqlite with the real migrations applied, for route tests.
// It mimics the D1 behaviour the code relies on: positional binds, first/all/run/batch,
// BLOB results as number[], foreign keys enforced, and undefined binds rejected.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const MIGRATIONS = ['0001_init.sql', '0002_channels.sql', '0003_issues.sql', '0004_listings.sql', '0005_inventory.sql'];

function toSqlite(v: unknown): unknown {
  if (v === undefined) throw new Error('D1_TYPE_ERROR: Type undefined is not supported');
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return v;
}

function fromSqlite(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Uint8Array ? Array.from(v) : typeof v === 'bigint' ? Number(v) : v;
  return out;
}

class Stmt {
  constructor(
    private db: DatabaseSync,
    readonly sql: string,
    readonly params: unknown[] = [],
  ) {}
  bind(...params: unknown[]) {
    return new Stmt(this.db, this.sql, params.map(toSqlite));
  }
  async first<T>(col?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params);
    if (!row) return null;
    const r = fromSqlite(row);
    return (col ? r[col] : r) as T;
  }
  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params).map(fromSqlite) as T[], success: true, meta: {} };
  }
  async run() {
    return this.exec();
  }
  exec() {
    if (/^\s*(SELECT|WITH)\b/i.test(this.sql) || /\bRETURNING\b/i.test(this.sql)) {
      const results = this.db.prepare(this.sql).all(...this.params).map(fromSqlite);
      return { results, success: true, meta: { changes: 0, last_row_id: 0 } };
    }
    const r = this.db.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

export function createTestDb() {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  for (const m of MIGRATIONS) raw.exec(readFileSync(`migrations/${m}`, 'utf8'));
  const d1 = {
    prepare: (sql: string) => new Stmt(raw, sql),
    async batch(stmts: Stmt[]) {
      raw.exec('BEGIN');
      try {
        const out = stmts.map((s) => s.exec());
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    async exec(sql: string) {
      raw.exec(sql);
      return { count: 0, duration: 0 };
    },
  };
  return { db: d1 as unknown as D1Database, raw };
}
