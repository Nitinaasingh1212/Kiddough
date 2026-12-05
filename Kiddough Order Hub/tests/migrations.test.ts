// Applies the real migration files to an in-memory SQLite (D1 is SQLite) with data in place
// between them, the way `npm run db:migrate:local` meets an existing database.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';

// Vitest runs from the project root.
const sql = (file: string) => readFileSync(`migrations/${file}`, 'utf8');

let db: DatabaseSync;
const row = (q: string, ...p: unknown[]) => db.prepare(q).get(...p) as Record<string, unknown>;
const rows = (q: string, ...p: unknown[]) => db.prepare(q).all(...p) as Record<string, unknown>[];
const addAccount = (platform: string, name: string, health = 'unknown', extra: Record<string, unknown> = {}) => {
  const cols = ['platform', 'display_name', 'tier', 'health_status', 'created_at', ...Object.keys(extra)];
  const vals = [platform, name, 'api', health, '2026-11-01T10:00:00.000Z', ...Object.values(extra)];
  return Number(db.prepare(`INSERT INTO channel_accounts (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals).lastInsertRowid);
};

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON'); // D1 enforces foreign keys
  db.exec(sql('0001_init.sql'));
  // Data that exists before 0002 runs.
  addAccount('amazon', 'Main Amazon', 'healthy');
  addAccount('flipkart', 'Main Flipkart', 'unhealthy');
  addAccount('shopify', 'kiddough.in', 'healthy');
  addAccount('meesho', 'Meesho import');
  db.prepare("INSERT INTO locations (name, type) VALUES ('Overflow Godown', 'warehouse')").run();
  db.prepare("INSERT INTO import_runs (target, source, file_name) VALUES ('master_skus', 'stockroom', 'a.csv')").run();
  db.exec(sql('0002_channels.sql'));
});

describe('0002_channels on a database with data', () => {
  it('backfills channel_code, source_code, category and setup_completed_at', () => {
    expect(rows('SELECT id, channel_code, source_code, category, auto_accept_preference, setup_completed_at FROM channel_accounts ORDER BY id')).toEqual([
      { id: 1, channel_code: 'AMAZON_1', source_code: 'AMAZON_IN', category: 'MARKETPLACE', auto_accept_preference: 'MANUAL_VERIFICATION', setup_completed_at: '2026-11-01T10:00:00.000Z' },
      { id: 2, channel_code: 'FLIPKART_2', source_code: 'FLIPKART', category: 'MARKETPLACE', auto_accept_preference: 'MANUAL_VERIFICATION', setup_completed_at: null },
      { id: 3, channel_code: 'SHOPIFY_3', source_code: 'SHOPIFY', category: 'WEBSTORE', auto_accept_preference: 'MANUAL_VERIFICATION', setup_completed_at: '2026-11-01T10:00:00.000Z' },
      { id: 4, channel_code: 'MEESHO_4', source_code: 'MEESHO', category: 'MARKETPLACE', auto_accept_preference: 'MANUAL_VERIFICATION', setup_completed_at: null },
    ]);
  });

  it('gives accounts inserted by the existing routes a code; an explicit code is kept', () => {
    const legacy = addAccount('firstcry', 'FirstCry');
    expect(row('SELECT channel_code, source_code, category FROM channel_accounts WHERE id = ?', legacy)).toEqual({ channel_code: `FIRSTCRY_${legacy}`, source_code: 'FIRSTCRY', category: 'MARKETPLACE' });
    const shop = addAccount('shopify', 'Second store');
    expect(row('SELECT category FROM channel_accounts WHERE id = ?', shop)).toEqual({ category: 'WEBSTORE' });
    const chosen = addAccount('flipkart', 'Flipkart 2', 'unknown', { channel_code: 'FLIPKART_KD', source_code: 'FLIPKART' });
    expect(row('SELECT channel_code FROM channel_accounts WHERE id = ?', chosen)).toEqual({ channel_code: 'FLIPKART_KD' });
    expect(() => addAccount('amazon', 'Dup', 'unknown', { channel_code: 'FLIPKART_KD' })).toThrow(/UNIQUE/);
  });

  it('rejects an unknown auto accept preference', () => {
    expect(() => db.prepare("UPDATE channel_accounts SET auto_accept_preference = 'YES' WHERE id = 1").run()).toThrow(/CHECK/);
    db.prepare("UPDATE channel_accounts SET auto_accept_preference = 'ACCEPT_ORDER_BY_INVENTORY' WHERE id = 1").run();
  });

  it('codes the seeded locations and keeps facility codes unique', () => {
    expect(rows('SELECT name, code, enabled FROM locations ORDER BY id')).toEqual([
      { name: 'Lucknow Warehouse', code: 'LKO-WH', enabled: 1 },
      { name: 'Amazon FBA', code: 'AMZ-FBA', enabled: 1 },
      { name: 'In Transit', code: 'IN-TRANSIT', enabled: 1 },
      { name: 'Damaged', code: 'DAMAGED', enabled: 1 },
      { name: 'B2B Consignment', code: 'B2B', enabled: 1 },
      { name: 'Overflow Godown', code: 'LOC-6', enabled: 1 },
    ]);
    expect(() => db.prepare("INSERT INTO locations (name, type, code) VALUES ('Other', 'warehouse', 'LKO-WH')").run()).toThrow(/UNIQUE/);
  });

  it('connectors: one row per connector per channel, valid states only, removed with the channel', () => {
    const add = (code: string, status = 'LOCKED') => db.prepare('INSERT INTO channel_connectors (channel_account_id, connector_code, position, status) VALUES (2, ?, 1, ?)').run(code, status);
    add('FLIPKART_API', 'NOT_CONFIGURED');
    expect(() => add('FLIPKART_API')).toThrow(/UNIQUE/);
    expect(() => add('FLIPKART_LOCATIONS', 'DONE')).toThrow(/CHECK/);
    db.prepare("INSERT INTO channel_location_map (channel_account_id, channel_location_id, location_id) VALUES (2, 'DEFAULT', 1)").run();
    expect(() => db.prepare("INSERT INTO channel_location_map (channel_account_id, channel_location_id, location_id) VALUES (2, 'DEFAULT', 2)").run()).toThrow(/UNIQUE/);
    expect(() => db.prepare("INSERT INTO channel_location_map (channel_account_id, channel_location_id, location_id) VALUES (2, 'LOC9', 999)").run()).toThrow(/FOREIGN KEY/);
    db.prepare("INSERT INTO channel_health_checks (channel_account_id, check_code, ok, message) VALUES (2, 'FLIPKART_API', 0, 'Bad secret')").run();
    db.prepare("INSERT INTO channel_sync_stats (channel_account_id, period, orders_pulled) VALUES (2, '2026-12', 5)").run();
    expect(() => db.prepare("INSERT INTO channel_sync_stats (channel_account_id, period) VALUES (2, 'Dec-26')").run()).toThrow(/CHECK/);

    // The demo-data route deletes its accounts; child rows must not block that.
    db.prepare('DELETE FROM channel_accounts WHERE id = 2').run();
    for (const t of ['channel_connectors', 'channel_location_map', 'channel_health_checks', 'channel_sync_stats']) {
      expect(row(`SELECT COUNT(*) AS n FROM ${t}`)).toEqual({ n: 0 });
    }
  });

  it('import_runs: existing runs read as UPSERT; option is validated', () => {
    expect(row('SELECT option, error_r2_key FROM import_runs WHERE id = 1')).toEqual({ option: 'UPSERT', error_r2_key: null });
    expect(() => db.prepare("INSERT INTO import_runs (target, source, option) VALUES ('kits', 'x', 'MERGE')").run()).toThrow(/CHECK/);
  });
});
