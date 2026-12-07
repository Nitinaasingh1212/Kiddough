// D1Database implemented over a SQLite file with Node's built-in node:sqlite (Node ≥ 22.13), for
// running Order Hub outside Cloudflare (Hostinger Node.js). D1 *is* SQLite, so the app's SQL runs unchanged.
// Covers what the app uses: prepare().bind().first/all/run, batch (atomic), exec.
// Mimics D1: BLOB results come back as number[], booleans bind as 0/1, undefined binds are rejected.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

function toSqlite(v: unknown): SQLInputValue {
  if (v === undefined) throw new Error('D1_TYPE_ERROR: Type undefined is not supported');
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v) && !(v instanceof Uint8Array)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return v as SQLInputValue;
}

function fromSqlite(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Uint8Array ? Array.from(v) : typeof v === 'bigint' ? Number(v) : v;
  return out;
}

// A statement returns rows when it is a query or has RETURNING (leading comments/whitespace ignored).
const RETURNS_ROWS = /^(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*(SELECT|WITH|PRAGMA|VALUES)\b|\bRETURNING\b/i;

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    readonly params: SQLInputValue[] = [],
  ) {}

  bind(...params: unknown[]): Statement {
    return new Statement(this.db, this.sql, params.map(toSqlite));
  }

  async first<T>(col?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params);
    if (!row) return null;
    const r = fromSqlite(row);
    return (col ? (r[col] ?? null) : r) as T;
  }

  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params).map(fromSqlite) as T[], success: true, meta: { changes: 0, last_row_id: 0 } };
  }

  async run() {
    return this.execute();
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    return this.db.prepare(this.sql).all(...this.params).map((r) => Object.values(fromSqlite(r))) as T[];
  }

  execute() {
    if (RETURNS_ROWS.test(this.sql)) {
      const results = this.db.prepare(this.sql).all(...this.params).map(fromSqlite);
      return { results, success: true, meta: { changes: 0, last_row_id: 0 } };
    }
    const r = this.db.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

export interface OpenedD1 {
  db: D1Database;
  raw: DatabaseSync;
}

/** Opens (or creates) a SQLite database; ':memory:' for tests. WAL + busy timeout for a long-running server. */
export function openD1(path: string): OpenedD1 {
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA foreign_keys = ON'); // D1 enforces foreign keys
  if (path !== ':memory:') {
    raw.exec('PRAGMA journal_mode = WAL');
    raw.exec('PRAGMA busy_timeout = 5000');
    raw.exec('PRAGMA synchronous = NORMAL');
  }
  const d1 = {
    prepare: (sql: string) => new Statement(raw, sql),
    async batch(stmts: Statement[]) {
      // D1 batches are atomic: all or nothing.
      raw.exec('BEGIN IMMEDIATE');
      try {
        const out = stmts.map((s) => s.execute());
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
