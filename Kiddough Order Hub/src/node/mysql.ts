// D1Database over MySQL / MariaDB (mysql2), for Hostinger's MySQL databases.
// Every statement is translated from SQLite SQL by ./mysql-translate and run as a server-side prepared
// statement, so values never become part of the SQL text. Behaviour kept from D1:
//   rows are plain objects · BLOBs come back as number[] · booleans bind as 0/1 · undefined binds are rejected
//   batch() is atomic · meta.changes counts matched rows (FOUND_ROWS), meta.last_row_id is the insert id.
import mysql, { type Pool, type PoolConnection, type ResultSetHeader } from 'mysql2/promise';
import { collectKeys, splitStatements, translateMigration, translateQuery } from './mysql-translate';

export interface MySqlConfig {
  host: string;
  port?: number;
  user: string;
  password: string;
  database: string;
  /** Encrypt the connection (DB_SSL=1 or ?ssl=1). Needed by MySQL 8 servers that use caching_sha2_password. */
  ssl?: boolean;
}

/** Reads DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD, or DATABASE_URL=mysql://user:pass@host:3306/db. */
export function mysqlConfigFrom(vars: Record<string, string | undefined>): MySqlConfig | null {
  const url = vars.DATABASE_URL;
  if (url && /^mysql:\/\//i.test(url)) {
    const u = new URL(url);
    const ssl = /^(1|true)$/i.test(u.searchParams.get('ssl') ?? '') || undefined;
    return { host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: decodeURIComponent(u.pathname.slice(1)), ...(ssl ? { ssl } : {}) };
  }
  if (!vars.DB_HOST && !vars.DB_NAME) return null;
  const missing = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'].filter((k) => !vars[k]);
  if (missing.length) throw new Error(`MySQL settings incomplete: ${missing.join(', ')} not set`);
  const ssl = /^(1|true)$/i.test(vars.DB_SSL ?? '') || undefined;
  return { host: vars.DB_HOST!, port: Number(vars.DB_PORT || 3306), user: vars.DB_USER!, password: vars.DB_PASSWORD!, database: vars.DB_NAME!, ...(ssl ? { ssl } : {}) };
}

// PIPES_AS_CONCAT: || joins strings as in SQLite. NO_BACKSLASH_ESCAPES: '\' is an ordinary character (LIKE … ESCAPE '\').
// No ONLY_FULL_GROUP_BY and no ERROR_FOR_DIVISION_BY_ZERO, matching SQLite.
const SQL_MODE = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_IN_DATE,NO_ZERO_DATE,PIPES_AS_CONCAT,NO_BACKSLASH_ESCAPES';

function toParam(v: unknown): unknown {
  if (v === undefined) throw new Error('D1_TYPE_ERROR: Type undefined is not supported');
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof ArrayBuffer) return Buffer.from(v);
  if (ArrayBuffer.isView(v)) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  return v;
}

function fromRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (Buffer.isBuffer(v)) out[k] = Array.from(v as Buffer);
    else if (typeof v === 'bigint') out[k] = Number(v);
    // MariaDB marks JSON results so mysql2 parses them; the app expects JSON text, as SQLite returns.
    else if (v !== null && typeof v === 'object') out[k] = JSON.stringify(v);
    else out[k] = v;
  }
  return out;
}

type Runner = Pick<PoolConnection, 'execute' | 'query'>;

async function run(conn: Runner, sql: string, params: unknown[]) {
  const t = translateQuery(sql, params.map(toParam));
  try {
    const [res] = await conn.execute(t.sql, t.params as never[]);
    if (Array.isArray(res)) return { results: (res as Record<string, unknown>[]).map(fromRow), success: true, meta: { changes: 0, last_row_id: 0 } };
    const h = res as ResultSetHeader;
    return { results: [], success: true, meta: { changes: h.affectedRows, last_row_id: h.insertId } };
  } catch (e) {
    const err = e as Error & { sqlMessage?: string };
    throw new Error(`${err.sqlMessage ?? err.message}${process.env.OH_SQL_DEBUG ? `\nSQL: ${t.sql}` : ''}`);
  }
}

class Statement {
  constructor(
    private readonly pool: Pool,
    readonly sql: string,
    readonly params: unknown[] = [],
  ) {}
  bind(...params: unknown[]): Statement {
    params.forEach(toParam); // reject undefined at bind time, like D1
    return new Statement(this.pool, this.sql, params);
  }
  async first<T>(col?: string): Promise<T | null> {
    const r = await run(this.pool, this.sql, this.params);
    const row = r.results[0];
    if (!row) return null;
    return (col ? (row[col] ?? null) : row) as T;
  }
  async all<T>() {
    const r = await run(this.pool, this.sql, this.params);
    return { ...r, results: r.results as T[] };
  }
  async run() {
    return run(this.pool, this.sql, this.params);
  }
  async raw<T = unknown[]>(): Promise<T[]> {
    const r = await run(this.pool, this.sql, this.params);
    return r.results.map((x) => Object.values(x)) as T[];
  }
  /** Used by batch(): runs on the transaction's connection. */
  on(conn: Runner) {
    return run(conn, this.sql, this.params);
  }
}

export interface OpenedMySql {
  db: D1Database;
  pool: Pool;
  close(): Promise<void>;
}

export function openMySql(cfg: MySqlConfig): OpenedMySql {
  const pool = mysql.createPool({
    host: cfg.host,
    port: cfg.port ?? 3306,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    charset: 'utf8mb4_bin',
    // Hosting databases use self-signed certificates; the connection is still encrypted.
    ...(cfg.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
    connectionLimit: 5,
    waitForConnections: true,
    enableKeepAlive: true,
    decimalNumbers: true, // SUM()/AVG() come back as numbers, as in SQLite
    supportBigNumbers: true,
    bigNumberStrings: false,
    dateStrings: true,
    timezone: 'Z',
    flags: ['+FOUND_ROWS'], // UPDATE reports matched rows (SQLite changes()), not only rows whose values changed
    typeCast(field, next) {
      // JSON_ARRAYAGG etc.: return the JSON text, as SQLite does. ('utf-8', not 'utf8': mysql2 warns when the
      // requested encoding equals the column's reported one, which MySQL 8 sometimes reports as utf8.)
      if (field.type === 'JSON') return field.string('utf-8');
      return next();
    },
  });
  pool.on('connection', (conn) => {
    conn.query(`SET SESSION sql_mode = '${SQL_MODE}', SESSION group_concat_max_len = 1048576, time_zone = '+00:00'`);
  });

  const db = {
    prepare: (sql: string) => new Statement(pool, sql),
    async batch(stmts: Statement[]) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const out = [];
        for (const s of stmts) out.push(await s.on(conn));
        await conn.commit();
        return out;
      } catch (e) {
        await conn.rollback().catch(() => {});
        throw e;
      } finally {
        conn.release();
      }
    },
    async exec(sql: string) {
      const stmts = splitStatements(sql);
      for (const s of stmts) await run(pool, s, []);
      return { count: stmts.length, duration: 0 };
    },
  };
  return { db: db as unknown as D1Database, pool, close: () => pool.end() };
}

/**
 * Applies pending migrations, recording them in d1_migrations like wrangler does.
 * MySQL cannot roll back schema changes, so a failed migration stops here with the statement that failed;
 * Hostinger keeps daily backups of the database (hPanel → Databases → Backups).
 */
export async function applyMySqlMigrations(pool: Pool, migrations: { name: string; sql: string }[], log: (m: string) => void = () => {}): Promise<string[]> {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS d1_migrations (id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(255) NOT NULL UNIQUE, applied_at VARCHAR(40) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
  );
  const [rows] = await pool.query('SELECT name FROM d1_migrations');
  const done = new Set((rows as { name: string }[]).map((r) => r.name));
  const keys = collectKeys(migrations.map((m) => m.sql));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.name)) continue;
    const conn = await pool.getConnection();
    try {
      for (const stmt of translateMigration(m.sql, keys)) {
        try {
          await conn.query(stmt);
        } catch (e) {
          throw new Error(`Migration ${m.name} failed: ${(e as Error).message}\nStatement: ${stmt.slice(0, 500)}`);
        }
      }
      await conn.execute('INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)', [m.name, new Date().toISOString()]);
      applied.push(m.name);
      log(`Migration applied: ${m.name}`);
    } finally {
      conn.release();
    }
  }
  return applied;
}
