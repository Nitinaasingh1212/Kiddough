// Copies every row of an Order Hub SQLite database (the local D1 file, or the Node host's order-hub.sqlite)
// into a MySQL/MariaDB Order Hub database, so data gathered locally (orders, accounts, saved credentials,
// catalog, users, audit log) moves to the hosted database. Row ids are kept, so links between tables and
// the encrypted credentials (bound to their account id) stay valid.
//
// The target gets the schema first (same migrations). Then, in ONE transaction, each copied table on the
// target is emptied and refilled. Sessions are not copied (everyone logs in again on the new host).
import type { DatabaseSync } from 'node:sqlite';
import type { Pool } from 'mysql2/promise';

/** Tables that belong to the database engine or to one installation, not to the business data. */
const SKIP = new Set(['d1_migrations', 'sessions', '_cf_KV', '_cf_METADATA', 'sqlite_sequence']);
const ROWS_PER_INSERT = 200;

export interface CopyResult {
  tables: { table: string; rows: number }[];
  totalRows: number;
}

function toMysql(v: unknown): unknown {
  if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (typeof v === 'bigint') return Number(v);
  return v;
}

const q = (name: string) => `\`${name.replace(/`/g, '``')}\``;

export async function copySqliteToMysql(src: DatabaseSync, pool: Pool, opts: { replace?: boolean; log?: (m: string) => void } = {}): Promise<CopyResult> {
  const log = opts.log ?? (() => {});
  const tables = src
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => String(r.name))
    .filter((t) => !SKIP.has(t));

  const [[target]] = (await pool.query('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM orders) AS orders')) as unknown as [[{ users: number; orders: number }]];
  if ((target.users > 0 || target.orders > 0) && !opts.replace) {
    throw new Error(
      `The MySQL database already has data (${target.users} users, ${target.orders} orders). Run again with --replace to overwrite it with the copy.`,
    );
  }

  const conn = await pool.getConnection();
  const out: CopyResult = { tables: [], totalRows: 0 };
  try {
    await conn.query('SET SESSION FOREIGN_KEY_CHECKS = 0');
    await conn.beginTransaction();
    for (const table of tables) {
      const [cols] = (await conn.query(`SHOW COLUMNS FROM ${q(table)}`).catch(() => [null])) as [{ Field: string }[] | null];
      if (!cols) throw new Error(`Table ${table} does not exist in the MySQL database (is it an Order Hub database on the same version?)`);
      const targetCols = new Set(cols.map((c) => c.Field));
      const srcCols = src.prepare(`SELECT name FROM pragma_table_info(?)`).all(table).map((r) => String(r.name));
      const missing = srcCols.filter((c) => !targetCols.has(c));
      if (missing.length) throw new Error(`Columns missing in MySQL table ${table}: ${missing.join(', ')}`);

      await conn.query(`DELETE FROM ${q(table)}`);
      const rows = src.prepare(`SELECT * FROM "${table.replace(/"/g, '""')}"`).all() as Record<string, unknown>[];
      for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
        const chunk = rows.slice(i, i + ROWS_PER_INSERT);
        const placeholders = chunk.map(() => `(${srcCols.map(() => '?').join(', ')})`).join(', ');
        const values = chunk.flatMap((r) => srcCols.map((c) => toMysql(r[c])));
        // Prepared statement: values never pass through client-side escaping (the session uses NO_BACKSLASH_ESCAPES).
        await conn.execute(`INSERT INTO ${q(table)} (${srcCols.map(q).join(', ')}) VALUES ${placeholders}`, values as never[]);
      }
      const [[{ n }]] = (await conn.query(`SELECT COUNT(*) AS n FROM ${q(table)}`)) as unknown as [[{ n: number }]];
      if (Number(n) !== rows.length) throw new Error(`Row count check failed for ${table}: copied ${rows.length}, found ${n}`);
      out.tables.push({ table, rows: rows.length });
      out.totalRows += rows.length;
      if (rows.length) log(`  ${table}: ${rows.length}`);
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    await conn.query('SET SESSION FOREIGN_KEY_CHECKS = 1').catch(() => {});
    conn.release();
  }
  return out;
}
