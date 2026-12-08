// MySQL / MariaDB support (Hostinger databases): the SQL translator, the schema, and the whole app run on
// MySQL compared answer-for-answer with the same app on SQLite.
//
// The database part needs a MySQL server. Run with, for example:
//   docker run -d --name oh-mysql -e MYSQL_ROOT_PASSWORD=rootpw -p 33306:3306 mysql:8.4
//   docker run -d --name oh-maria -e MARIADB_ROOT_PASSWORD=rootpw -p 33307:3306 mariadb:11.4
//   TEST_MYSQL_URLS=mysql://root:rootpw@127.0.0.1:33306,mysql://root:rootpw@127.0.0.1:33307 npx vitest run tests/node-mysql.test.ts
// Without TEST_MYSQL_URLS those tests are skipped; the translator tests always run.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mysql from 'mysql2/promise';
import { afterAll, describe, expect, it } from 'vitest';
import { createNodeApp } from '../src/node/app';
import { normalizeAmazonOrder } from '../src/worker/integrations/amazon';
import { normalizeFlipkartShipments } from '../src/worker/integrations/flipkart';
import { upsertOrders } from '../src/worker/orders/upsert';
import { normalizeAmazonListing } from '../src/worker/integrations/amazon-listings';
import { storeListings } from '../src/worker/listings/sync';
import { normalizeReturnReport, storeReturns } from '../src/worker/returns/sync';
import { demoAmazonOrders, demoFlipkartShipments } from './fixtures/demo-orders';
import { MIGRATIONS } from '../src/node/migrations';
import { mysqlConfigFrom } from '../src/node/mysql';
import { collectKeys, MYSQL_RESERVED, QUOTED_IDENTIFIERS, splitStatements, translateMigration, translateQuery } from '../src/node/mysql-translate';

describe('SQLite → MySQL statement translation', () => {
  const tr = (sql: string, params: unknown[] = []) => translateQuery(sql, params);

  it('upserts become ON DUPLICATE KEY UPDATE with VALUES()', () => {
    expect(tr('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json').sql).toBe(
      'INSERT INTO settings (`key`, value_json) VALUES (?, ?) ON DUPLICATE KEY UPDATE value_json = VALUES(`value_json`)',
    );
    expect(tr('INSERT INTO t (a) VALUES (?) ON CONFLICT (a) DO NOTHING').sql).toBe('INSERT IGNORE INTO t (a) VALUES (?)');
    expect(tr('INSERT OR IGNORE INTO t (a) VALUES (1)').sql).toBe('INSERT IGNORE INTO t (a) VALUES (1)');
  });

  it('JSON aggregates, GROUP_CONCAT separators, IS ?, NOCASE and LIKE', () => {
    expect(tr("SELECT json_group_array(json_object('sku', k.sku, 'qty', k.qty)) FROM k").sql).toBe(
      "SELECT COALESCE(JSON_ARRAYAGG(json_object('sku', k.sku, 'qty', k.qty)), JSON_ARRAY()) FROM k",
    );
    expect(tr("SELECT GROUP_CONCAT(a || ' x' || b, ' + ') FROM k").sql).toBe("SELECT GROUP_CONCAT(a || ' x' || b SEPARATOR ' + ') FROM k");
    expect(tr('SELECT 1 FROM o WHERE o.f IS NOT ? AND g IS ?').sql).toBe('SELECT 1 FROM o WHERE NOT (o.f <=> ?) AND (g <=> ?)');
    expect(tr('SELECT 1 FROM m WHERE m.sku = x.sku COLLATE NOCASE').sql).toBe('SELECT 1 FROM m WHERE m.sku = x.sku COLLATE utf8mb4_general_ci');
    expect(tr("SELECT 1 FROM o WHERE o.id LIKE ? ESCAPE '\\' OR name NOT LIKE ?").sql).toBe(
      "SELECT 1 FROM o WHERE o.id COLLATE utf8mb4_general_ci LIKE ? ESCAPE '\\' OR name COLLATE utf8mb4_general_ci NOT LIKE ?",
    );
  });

  it('writes LIMIT/OFFSET values in, and only accepts integers there', () => {
    expect(tr("SELECT '?' AS q, a FROM t WHERE b = ? LIMIT ? OFFSET ?", ['x', 50, 100])).toEqual({ sql: "SELECT '?' AS q, a FROM t WHERE b = ? LIMIT 50 OFFSET 100", params: ['x'] });
    expect(() => tr('SELECT a FROM t LIMIT ?', ['5; DROP TABLE t'])).toThrow(/LIMIT must be a non-negative integer/);
  });

  it('SELECT … WHERE without FROM gets FROM DUAL; string literals and comments are never rewritten', () => {
    expect(tr("INSERT INTO users (name) SELECT ?, 'admin' WHERE NOT EXISTS (SELECT 1 FROM users)").sql).toBe(
      "INSERT INTO users (name) SELECT ?, 'admin' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM users)",
    );
    expect(tr("SELECT 'ON CONFLICT(key) DO NOTHING excluded.x LIKE' AS s -- key LIKE\nFROM t").sql).toBe("SELECT 'ON CONFLICT(key) DO NOTHING excluded.x LIKE' AS s \nFROM t");
    expect(tr('SELECT r.option, PRIMARY KEY FROM t').sql).toBe('SELECT r.`option`, PRIMARY KEY FROM t');
    expect(() => tr('INSERT INTO t (a) VALUES (1) RETURNING id')).toThrow(/RETURNING/);
  });
});

describe('schema translation', () => {
  const keys = collectKeys(MIGRATIONS.map((m) => m.sql));
  const ddl = MIGRATIONS.flatMap((m) => translateMigration(m.sql, keys));

  it('translates every migration (types, keys, defaults, foreign keys); triggers are left to the app', () => {
    const users = ddl.find((s) => s.startsWith('CREATE TABLE users'))!;
    expect(users).toContain('id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY');
    expect(users).toContain('name_key VARCHAR(500) NOT NULL UNIQUE');
    expect(users).toContain("created_at MEDIUMTEXT NOT NULL DEFAULT (CONCAT(SUBSTRING(DATE_FORMAT(UTC_TIMESTAMP(3)");
    expect(users).toContain('COLLATE=utf8mb4_bin');
    const kits = ddl.find((s) => s.startsWith('CREATE TABLE kit_components'))!;
    expect(kits).toContain('kit_sku VARCHAR(375) NOT NULL');
    expect(kits).toContain('FOREIGN KEY (kit_sku) REFERENCES master_skus(sku)');
    expect(ddl.find((s) => s.startsWith('CREATE TABLE channel_connectors'))).toContain('FOREIGN KEY (channel_account_id) REFERENCES channel_accounts(id) ON DELETE CASCADE');
    expect(ddl.find((s) => s.startsWith('CREATE TABLE channel_sync_stats'))).toContain("CHECK (period REGEXP '^[0-9][0-9][0-9][0-9]-[0-9][0-9]$')");
    expect(ddl.find((s) => s.includes('idx_order_items_unmapped'))).toBe('CREATE INDEX idx_order_items_unmapped ON order_items (channel_sku)');
    expect(ddl.find((s) => s.includes('ADD COLUMN `option`'))).toContain("`option` MEDIUMTEXT NOT NULL DEFAULT ('UPSERT') CHECK (`option` IN");
    expect(ddl.some((s) => /TRIGGER/i.test(s))).toBe(false);
    expect(ddl.join('\n')).not.toMatch(/\bstrftime\b|\bAUTOINCREMENT\b|\bGLOB\b/);
  });

  it('no table or column name is a MySQL/MariaDB reserved word, except the ones the translator quotes', () => {
    const names = new Set<string>();
    for (const m of MIGRATIONS)
      for (const stmt of splitStatements(m.sql)) {
        const t = /^CREATE TABLE (\w+)\s*\(([\s\S]*)\)\s*$/i.exec(stmt.replace(/--[^\n]*/g, ''));
        if (t) {
          names.add(t[1].toLowerCase());
          for (const line of t[2].split(',\n')) {
            const col = /^\s*(\w+)\s+(INTEGER|TEXT|REAL|BLOB)\b/i.exec(line);
            if (col) names.add(col[1].toLowerCase());
          }
        }
        const a = /^ALTER TABLE \w+ ADD COLUMN (\w+)/i.exec(stmt);
        if (a) names.add(a[1].toLowerCase());
      }
    expect(names.size).toBeGreaterThan(150);
    const clashes = [...names].filter((n) => MYSQL_RESERVED.has(n) && !(QUOTED_IDENTIFIERS as readonly string[]).includes(n));
    expect(clashes).toEqual([]);
  });

  it('reads the connection from DB_* variables or DATABASE_URL', () => {
    expect(mysqlConfigFrom({})).toBeNull();
    expect(mysqlConfigFrom({ DB_HOST: 'localhost', DB_NAME: 'u1_hub', DB_USER: 'u1_me', DB_PASSWORD: 'p@ss:w/rd' })).toEqual({ host: 'localhost', port: 3306, user: 'u1_me', password: 'p@ss:w/rd', database: 'u1_hub' });
    expect(mysqlConfigFrom({ DATABASE_URL: 'mysql://u1_me:p%40ss@srv.example:3307/u1_hub' })).toEqual({ host: 'srv.example', port: 3307, user: 'u1_me', password: 'p@ss', database: 'u1_hub' });
    expect(() => mysqlConfigFrom({ DB_HOST: 'localhost' })).toThrow(/DB_NAME, DB_USER, DB_PASSWORD/);
  });
});

// ───────────────────────── the app on a real MySQL / MariaDB ─────────────────────────

const URLS = (process.env.TEST_MYSQL_URLS ?? '').split(',').map((s: string) => s.trim()).filter(Boolean);
const PEPPER = 'a-long-test-pin-pepper-value';
const KEY = Buffer.from(new Uint8Array(32).fill(7)).toString('base64');
const VARS = { PIN_PEPPER: PEPPER, SETUP_TOKEN: 'setup-tok', CHANNEL_SECRETS_KEY: KEY };
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Hub = Awaited<ReturnType<typeof createNodeApp>>;
type Step = { step: string; status: number; data: unknown };

/** Timestamps, generated file keys and hashes of time-stamped fixture payloads differ between two runs; everything else must match. */
function normalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(normalize);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'r2Key' || k === 'r2_key' || k === 'payloadHash' ? '<varies>' : normalize(x)]));
  if (typeof v === 'string') {
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z?$/.test(v)) return '<time>';
    if (v.startsWith('{') || v.startsWith('[')) {
      try {
        return normalize(JSON.parse(v));
      } catch {
        /* not JSON */
      }
    }
    return v.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<time>');
  }
  return v;
}

/** A broad tour of the API: auth, users, settings, accounts, credentials, orders (test fixtures), imports, catalog, mapping, alerts, audit. */
async function tour(hub: Hub): Promise<Step[]> {
  const steps: Step[] = [];
  const jar = () => {
    let cookie = '';
    return async (step: string, path: string, init: { method?: string; body?: unknown; raw?: string } = {}) => {
      const headers: Record<string, string> = { 'x-oh-client': '1' };
      if (cookie) headers.cookie = cookie;
      let body: string | undefined;
      if (init.raw !== undefined) (body = init.raw), (headers['content-type'] = 'text/csv');
      else if (init.body !== undefined) (body = JSON.stringify(init.body)), (headers['content-type'] = 'application/json');
      const res = await hub.app.request(path, { method: init.method ?? (body !== undefined ? 'POST' : 'GET'), headers, body });
      const sc = res.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : await res.text();
      steps.push({ step, status: res.status, data: normalize(data) });
      return data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
  };
  const admin = jar();
  const packer = jar();

  await admin('setup status', '/api/auth/setup-status');
  await admin('setup', '/api/auth/setup', { body: { setupToken: 'setup-tok', name: 'Hub Admin', pin: '1234' } });
  await jar()('setup twice', '/api/auth/setup', { body: { setupToken: 'setup-tok', name: 'Second', pin: '1234' } });
  await admin('login (case-insensitive)', '/api/auth/login', { body: { name: 'hub admin', pin: '1234' } });
  await admin('me', '/api/auth/me');
  await admin('create packer', '/api/users', { body: { name: 'Packer One', role: 'packer', pin: '4321' } });
  await admin('duplicate user', '/api/users', { body: { name: 'packer one', role: 'packer', pin: '4321' } });
  await packer('packer login', '/api/auth/login', { body: { name: 'Packer One', pin: '4321' } });
  await packer('packer users (403)', '/api/users');
  const victim = jar();
  for (let i = 0; i < 5; i++) await victim(`wrong pin ${i + 1}`, '/api/auth/login', { body: { name: 'Packer One', pin: '0000' } });
  const users = await admin('users', '/api/users');
  const pid = (users.users as { id: number; name: string }[]).find((u) => u.name === 'Packer One')!.id;
  await admin('unlock', `/api/users/${pid}`, { method: 'PATCH', body: { unlock: true } });

  await admin('settings', '/api/settings');
  await admin('save settings', '/api/settings', { method: 'PUT', body: { 'company.gstin': '09ABCDE1234F1Z5', 'privacy.pii_retention_days': 30 } });
  await admin('save settings again', '/api/settings', { method: 'PUT', body: { 'company.gstin': '09ABCDE1234F1Z6' } });
  await admin('bad setting', '/api/settings', { method: 'PUT', body: { 'ops.working_hours_start': '9am' } });
  await admin('settings after', '/api/settings');

  await admin('platforms', '/api/integrations/platforms');
  const fk = await admin('add flipkart', '/api/integrations/accounts', { body: { platform: 'flipkart', tier: 'api', display_name: 'Main Flipkart', settings: { sandbox: true } } });
  const ms = await admin('add meesho', '/api/integrations/accounts', { body: { platform: 'meesho', tier: 'import', display_name: 'Meesho Import' } });
  const amz = await admin('add amazon', '/api/integrations/accounts', { body: { platform: 'amazon', tier: 'api', display_name: 'Main Amazon', settings: { seller_id: 'A2TESTSELLER' } } });
  await admin('duplicate account', '/api/integrations/accounts', { body: { platform: 'flipkart', tier: 'api', display_name: 'Main Flipkart' } });
  await admin('test meesho', `/api/integrations/accounts/${ms.id}/test`, { body: {} });
  await admin('test flipkart without credentials', `/api/integrations/accounts/${fk.id}/test`, { body: {} });
  await admin('save credentials', `/api/integrations/accounts/${fk.id}/credentials`, { method: 'PUT', body: { values: { APP_ID: 'fk-app-id-1', APP_SECRET: 'Secret-Value-123' } } });
  await admin('update one credential', `/api/integrations/accounts/${fk.id}/credentials`, { method: 'PUT', body: { values: { APP_SECRET: 'Secret-Value-456' } } });
  await admin('account', `/api/integrations/accounts/${fk.id}`);
  await admin('rename account', `/api/integrations/accounts/${fk.id}`, { method: 'PATCH', body: { display_name: 'Flipkart Main' } });
  await admin('accounts', '/api/integrations/accounts');
  await admin('rotate secrets', '/api/integrations/secrets/rotate', { body: {} });

  // Orders arrive the way a channel sync delivers them: normalized, then upserted (twice, to cover updates).
  for (let round = 0; round < 2; round++) {
    const a = await upsertOrders(hub.db, amz.id, demoAmazonOrders().map(normalizeAmazonOrder), 'poll');
    const f = await upsertOrders(hub.db, fk.id, normalizeFlipkartShipments(demoFlipkartShipments()), 'poll');
    steps.push({ step: `upsert round ${round + 1}`, status: 200, data: normalize({ a, f }) });
  }
  await admin('orders', '/api/orders?tab=all&limit=100');
  await admin('orders page 2', '/api/orders?tab=all&limit=3&page=2');
  await admin('orders search', '/api/orders?q=fk');
  await admin('orders search (case)', '/api/orders?q=FK');
  await admin('orders search %', '/api/orders?q=%25');
  await admin('orders unmapped', '/api/orders?unmapped=1');
  await admin('orders overdue', '/api/orders?due=overdue');
  await admin('orders due soon', '/api/orders?due=soon');
  await admin('orders by platform', '/api/orders?platform=flipkart&payment=COD');
  await admin('order counts', '/api/orders/counts');
  await admin('sku coverage', '/api/orders/coverage');
  await admin('order 1', '/api/orders/1');
  await admin('order 4', '/api/orders/4');

  const rows = [
    { SKU: 'T-W-LOOSE', Name: 'Lock white loose', HSN: '39269099', 'GST %': '18', Cost: '9.50' },
    { SKU: 'T-G-LOOSE', Name: 'Lock grey loose', HSN: '39269099', 'GST %': '18' },
    { SKU: 'T-W-P10', Name: 'White locks pack of 10', HSN: '39269099', 'GST %': '18', Components: 'T-W-LOOSE x10', 'FK SKU': 'FK-WP10' },
    { SKU: 'T-MIX8', Name: '4 white + 4 grey', 'GST %': '18', Components: 'T-W-LOOSE x4 + T-G-LOOSE x4' },
    { SKU: 't-w-loose', Name: 'Lower-case twin (SQLite keys are case-sensitive)', 'GST %': '5' },
    { SKU: 'T-BAD', Name: '', 'GST %': '17' },
  ];
  const mapping = { sku: 'SKU', name: 'Name', hsn: 'HSN', gst_rate: 'GST %', avg_cost: 'Cost', components: 'Components', [`channel_sku:${fk.id}`]: 'FK SKU' };
  await admin('import targets', '/api/import/targets');
  await admin('import preview', '/api/import/preview', { body: { target: 'master_skus', mapping, rows } });
  await admin('import blocked', '/api/import/commit', { body: { target: 'master_skus', source: 'tour', mapping, rows } });
  const up = await admin('upload', '/api/import/upload?filename=tour.csv', { raw: 'SKU,Name\n' });
  await admin('import commit', '/api/import/commit', { body: { target: 'master_skus', source: 'tour', mapping, rows, allowErrors: true, fileName: 'tour.csv', r2Key: up.r2Key } });
  await admin('mapping remembered', '/api/import/suggest', { body: { target: 'master_skus', source: 'tour', headers: Object.keys(rows[2]) } });
  await admin('re-import', '/api/import/commit', { body: { target: 'master_skus', source: 'tour', mapping, rows: rows.slice(0, 5) } });
  await admin('kit import', '/api/import/commit', { body: { target: 'kit_components', source: 'tour-kits', mapping: { kit_sku: 'Kit', component_sku: 'Comp', qty: 'Qty' }, rows: [{ Kit: 'T-MIX8', Comp: 'T-W-LOOSE', Qty: '5' }, { Kit: 'T-MIX8', Comp: 'T-G-LOOSE', Qty: '3' }] } });
  await admin('listing import', '/api/import/commit', { body: { target: 'channel_listings', source: 'tour-map', mapping: { channel_account: `=${ms.id}`, channel_sku: 'Meesho SKU', master_sku: 'SKU', units_per_listing: 'Units' }, rows: [{ 'Meesho SKU': 'MS-1', SKU: 'T-W-P10', Units: '2' }] } });
  await admin('import runs', '/api/import/targets');

  await admin('catalog summary', '/api/catalog/summary');
  await admin('skus', '/api/catalog/skus');
  await admin('skus search', '/api/catalog/skus?q=t-w');
  await admin('skus page', '/api/catalog/skus?limit=2&page=2');
  await admin('sku', `/api/catalog/sku?sku=T-MIX8`);
  await admin('sku lower-case twin', `/api/catalog/sku?sku=t-w-loose`);
  await admin('create sku', '/api/catalog/skus', { body: { sku: 'NEW-1', name: 'New item', gst_rate: 12 } });
  await admin('edit sku', '/api/catalog/sku?sku=NEW-1', { method: 'PATCH', body: { name: 'New item (edited)', reorder_point: 5 } });
  await admin('set components', '/api/catalog/sku/components?sku=NEW-1', { method: 'PUT', body: { components: [{ sku: 'T-G-LOOSE', qty: 2 }] } });
  await admin('circular kit', '/api/catalog/sku/components?sku=T-W-LOOSE', { method: 'PUT', body: { components: [{ sku: 'T-W-P10', qty: 1 }] } });
  await admin('export csv', '/api/catalog/export.csv');

  const cov = await admin('coverage before mapping', '/api/orders/coverage');
  const unmapped = (cov.skus ?? cov.unmapped ?? []) as { channel_account_id?: number; account_id?: number; channel_sku: string }[];
  const first = unmapped[0];
  if (first) {
    await admin('map sku', '/api/orders/map-sku', { body: { mappings: [{ accountId: first.channel_account_id ?? first.account_id, channelSku: first.channel_sku, masterSku: 'T-W-LOOSE' }] } });
  }
  const second = unmapped.find((u) => u.channel_sku !== first?.channel_sku);
  if (second) {
    // Bulk mapping import: existing order lines pick up the master SKU too (ordersMapped > 0, same on SQLite and MySQL).
    const r = await admin('bulk mapping import', '/api/import/commit', { body: { target: 'channel_listings', source: 'tour-bulk', mapping: { channel_account: `=${second.channel_account_id ?? second.account_id}`, channel_sku: 'Ch', master_sku: 'M' }, rows: [{ Ch: second.channel_sku, M: 'T-G-LOOSE' }] } });
    expect(r.ordersMapped).toBeGreaterThan(0);
  }
  await admin('coverage after mapping', '/api/orders/coverage');
  await admin('orders after mapping', '/api/orders?tab=all&limit=100');

  // Listings (migration 0004): a snapshot as the listing sync stores it, twice (update + a listing that disappears).
  const L = (sku: string, extra: Record<string, unknown> = {}) =>
    normalizeAmazonListing({
      sku,
      summaries: [{ marketplaceId: 'A21TJRUUN4KGV', asin: `B0${sku.length}TEST`, productType: 'BABY_PRODUCT', status: ['BUYABLE', 'DISCOVERABLE'], itemName: `Item ${sku}`, lastUpdatedDate: '2026-12-01T10:00:00Z' }],
      offers: [{ marketplaceId: 'A21TJRUUN4KGV', offerType: 'B2C', price: { currencyCode: 'INR', amount: '499.50' } }],
      fulfillmentAvailability: [{ fulfillmentChannelCode: 'DEFAULT', quantity: 7 }],
      ...extra,
    });
  const bad = { issues: [{ code: '90220', message: "Missing 'brand'", severity: 'ERROR', categories: ['MISSING_ATTRIBUTE'], attributeNames: ['brand'], enforcements: { actions: [{ action: 'LISTING_SUPPRESSED' }] } }] };
  for (const [round, list] of [[1, [L('T-W-LOOSE'), L('t w loose', bad), L('AMZ-GONE')]], [2, [L('T-W-LOOSE'), L('t w loose', bad)]]] as const) {
    const r = await storeListings(hub.db, amz.id, [...list], true, `2026-12-0${round}T00:00:00.000Z`);
    steps.push({ step: `store listings round ${round}`, status: 200, data: r });
  }
  await admin('listings', '/api/listings');
  await admin('listings suppressed', '/api/listings?filter=suppressed');
  await admin('listings unmapped', '/api/listings?filter=unmapped&q=loose');
  await admin('listing issues', `/api/listings/issues?accountId=${amz.id}&sku=${encodeURIComponent('t w loose')}`);
  await admin('listing sync flipkart (not yet)', '/api/listings/sync', { body: { accountId: fk.id } });

  // Returns (A3): a report as the returns sync stores it, twice (second run updates, never duplicates).
  const amzOrd = ((await admin('amazon orders for returns', '/api/orders?tab=all&limit=100')).orders ?? []).find((o: { platform: string }) => o.platform === 'amazon');
  const retTsv = [
    ['Order ID', 'Return request date', 'Return request status', 'Amazon RMA ID', 'Merchant SKU', 'Return quantity', 'Return reason', 'Tracking ID'].join('\t'),
    [amzOrd?.channel_order_id ?? '408-0000000-0000000', '2026-12-01', 'Approved', 'RMA-T1', 'T-W-LOOSE', '1', 'DEFECTIVE', 'TRK1'].join('\t'),
    ['408-9999999-0000000', '2026-12-02', 'Approved', '', 'NOPE', '2', 'NO_LONGER_NEEDED', ''].join('\t'),
  ].join('\n');
  for (const round of [1, 2]) {
    const r = await storeReturns(hub.db, amz.id, normalizeReturnReport(retTsv, 'MFN'));
    steps.push({ step: `store returns round ${round}`, status: 200, data: r });
  }
  await admin('returns', '/api/returns');
  await admin('returns self-ship', '/api/returns?kind=MFN&q=defective');
  await admin('returns unmatched', '/api/returns?unmatched=1');
  if (amzOrd) await admin('returns for order', `/api/returns?orderId=${amzOrd.id}`);
  await admin('returns sync flipkart (not yet)', '/api/returns/sync', { body: { accountId: fk.id } });

  // Reports page (Amazon Reports API; only the parts that need no Amazon call).
  await admin('report types', '/api/reports/types');
  await admin('report request flipkart', '/api/reports/request', { body: { accountId: fk.id, reportType: 'GET_FLAT_FILE_OPEN_LISTINGS_DATA' } });
  await admin('report request bad type', '/api/reports/request', { body: { reportType: 'NOPE' } });

  // Issues / Tickets (migration 0003).
  const ord = (await admin('orders for issues', '/api/orders?tab=all&limit=1')).orders?.[0];
  const iss = await admin('raise issue', '/api/issues', { body: { title: 'Damaged on arrival', category: 'return', priority: 'high', orderId: ord?.id, externalCaseId: '1122334455', note: 'first note', followUpAt: '2020-01-01' } });
  await admin('raise issue 2', '/api/issues', { body: { title: 'Payment short', category: 'payment', followUpAt: '2099-01-01' } });
  await admin('issue bad category', '/api/issues', { body: { title: 'x', category: 'nope' } });
  await admin('issue status', `/api/issues/${iss.id}`, { method: 'PATCH', body: { status: 'waiting_channel', externalCaseId: '1122334456', note: 'asked again' } });
  await admin('issue note', `/api/issues/${iss.id}/notes`, { body: { body: 'Amazon replied: 50% refund' } });
  await admin('issue detail', `/api/issues/${iss.id}`);
  await admin('issues active', '/api/issues');
  await admin('issues search', '/api/issues?q=11223344');
  await admin('issues due', '/api/issues?due=1');
  await admin('issues by order', `/api/issues?status=all&orderId=${ord?.id}`);
  await admin('issue resolve', `/api/issues/${iss.id}`, { method: 'PATCH', body: { status: 'resolved' } });
  await admin('issues resolved', '/api/issues?status=resolved');

  await admin('banners', '/api/alerts/banners');
  await admin('dashboard', '/api/dashboard');
  await admin('orders stage pending', '/api/orders?tab=all&platform=amazon&stage=pending');
  await admin('orders fba tab', '/api/orders?tab=fba');
  await admin('orders pending tab (no fba)', '/api/orders?tab=pending&limit=200');
  await admin('order counts with fba', '/api/orders/counts');
  // Approval desk: pre-check, approve (approve + hold), hold / release / undo. Same answers on SQLite and MySQL.
  const pend = ((await admin('pending for approval', '/api/orders?tab=all&limit=200&sort=oldest')).orders ?? []).map((o: { id: number }) => o.id);
  await admin('approve precheck', '/api/orders/approve/precheck', { body: { orderIds: pend.slice(0, 40) } });
  await admin('approve', '/api/orders/approve', { body: { orderIds: pend.slice(0, 40) } });
  await admin('approve again', '/api/orders/approve', { body: { orderIds: pend.slice(0, 40) } });
  const approvedOne = ((await admin('in progress after approve', '/api/orders?tab=in_progress&limit=5')).orders ?? [])[0];
  if (approvedOne) {
    await admin('hold approved', `/api/orders/${approvedOne.id}/hold`, { body: { note: 'tour hold' } });
    await admin('release hold', `/api/orders/${approvedOne.id}/release`, { body: { note: 'tour release' } });
    await admin('approve one', '/api/orders/approve', { body: { orderIds: [approvedOne.id] } });
    await admin('undo approval', `/api/orders/${approvedOne.id}/unapprove`, { body: {} });
    await admin('order detail', `/api/orders/${approvedOne.id}`);
  }
  await admin('on hold tab', '/api/orders?tab=on_hold&limit=200');
  await admin('orders stage unshipped', '/api/orders?tab=all&fulfillment=AMAZON_SELF_SHIP&stage=unshipped');
  await admin('orders ship by today', '/api/orders?tab=all&due=today');
  await admin('orders ship by tomorrow', '/api/orders?tab=all&due=tomorrow');
  await admin('audit', '/api/audit?limit=500');
  await admin('audit by action', '/api/audit?action=auth.');
  await packer('logout', '/api/auth/logout', { body: {} });
  await packer('me after logout', '/api/auth/me');
  return steps;
}

describe.runIf(URLS.length)('the app on MySQL gives the same answers as on SQLite', () => {
  for (const url of URLS) {
    it(`full API tour: ${new URL(url).port || url}`, { timeout: 120_000 }, async () => {
      const name = `oh_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
      const admin = await mysql.createConnection({ uri: url, ssl: { rejectUnauthorized: false } });
      await admin.query(`CREATE DATABASE ${name}`);
      const sqliteDir = mkdtempSync(join(tmpdir(), 'oh-sqlite-'));
      const mysqlDir = mkdtempSync(join(tmpdir(), 'oh-mysql-'));
      dirs.push(sqliteDir, mysqlDir);
      const lite = await createNodeApp({ dataDir: sqliteDir, dbPath: ':memory:', vars: VARS, mysql: null, log: () => {} });
      const my = await createNodeApp({ dataDir: mysqlDir, vars: { ...VARS, DATABASE_URL: `${url.replace(/\/$/, '')}/${name}?ssl=1` }, log: () => {} });
      try {
        expect(my.dbLabel).toMatch(/^MySQL /);
        expect(my.migrationsApplied).toEqual(MIGRATIONS.map((m) => m.name));
        const expected = await tour(lite);
        const actual = await tour(my);
        expect(expected.length).toBeGreaterThan(75);
        expect(expected.filter((x) => x.status >= 500)).toEqual([]);
        if (process.env.OH_TOUR_LOG) console.log(expected.map((x) => `${x.status} ${x.step}`).join('\n'));
        for (let i = 0; i < expected.length; i++) expect({ step: actual[i]?.step, status: actual[i]?.status, data: actual[i]?.data }).toEqual(expected[i]);

        // Restart: nothing to migrate, data still there.
        await my.close();
        const again = await createNodeApp({ dataDir: mysqlDir, vars: { ...VARS, DATABASE_URL: `${url.replace(/\/$/, '')}/${name}?ssl=1` }, log: () => {} });
        expect(again.migrationsApplied).toEqual([]);
        expect(await again.db.prepare('SELECT COUNT(*) AS n FROM master_skus').first('n')).toBe(6);
        // Credentials are stored as binary ciphertext and decrypt again after the restart.
        const row = await again.db.prepare('SELECT secrets_ciphertext, secrets_iv FROM channel_connectors').first<{ secrets_ciphertext: number[]; secrets_iv: number[] }>();
        expect(Array.isArray(row!.secrets_ciphertext) && row!.secrets_iv.length).toBe(12);
        await again.close();
      } finally {
        await lite.close();
        await my.close().catch(() => {});
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
    });
  }
});

describe.runIf(URLS.length)('copying a SQLite database into MySQL (npm run db:copy-to-mysql)', () => {
  it('moves every row; the app on the copy answers like the original, and the copy refuses to overwrite by default', { timeout: 120_000 }, async () => {
    const { copySqliteToMysql } = await import('../src/node/copy-db');
    const url = URLS[0];
    const name = `oh_copy_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const admin = await mysql.createConnection({ uri: url, ssl: { rejectUnauthorized: false } });
    await admin.query(`CREATE DATABASE ${name}`);
    const dir = mkdtempSync(join(tmpdir(), 'oh-copy-'));
    dirs.push(dir);
    const lite = await createNodeApp({ dataDir: dir, vars: VARS, mysql: null, log: () => {} });
    const dbUrl = `${url.replace(/\/$/, '')}/${name}?ssl=1`;
    const my = await createNodeApp({ dataDir: mkdtempSync(join(tmpdir(), 'oh-copy-my-')), vars: { ...VARS, DATABASE_URL: dbUrl }, log: () => {} });
    try {
      await tour(lite); // fills users, accounts, encrypted credentials, orders, catalog, imports, audit…
      const { pool } = (await import('../src/node/mysql')).openMySql(mysqlConfigFrom({ DATABASE_URL: dbUrl })!);
      const r = await copySqliteToMysql(lite.raw!, pool);
      expect(r.totalRows).toBeGreaterThan(100);
      await expect(copySqliteToMysql(lite.raw!, pool)).rejects.toThrow(/--replace/);
      expect((await copySqliteToMysql(lite.raw!, pool, { replace: true })).totalRows).toBe(r.totalRows);
      await pool.end();

      const ask = async (hub: Hub) => {
        const h = { 'x-oh-client': '1', 'content-type': 'application/json' };
        const login = await hub.app.request('/api/auth/login', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Hub Admin', pin: '1234' }) });
        const cookie = login.headers.get('set-cookie')!.split(';')[0];
        const out: unknown[] = [];
        for (const path of ['/api/orders?tab=all&limit=100', '/api/orders/counts', '/api/orders/coverage', '/api/orders/2', '/api/catalog/skus', '/api/catalog/sku?sku=T-MIX8', '/api/integrations/accounts', '/api/users', '/api/settings', '/api/import/targets', '/api/audit?limit=500&action=import']) {
          const res = await hub.app.request(path, { headers: { ...h, cookie } });
          out.push({ path, status: res.status, data: normalize(await res.json()) });
        }
        return out;
      };
      expect(await ask(my)).toEqual(await ask(lite));
    } finally {
      await lite.close();
      await my.close();
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });
});
