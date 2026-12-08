// Reports page: list / request / download Amazon reports (Reports API mocked).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker/index';
import type { Env } from '../src/worker/env';
import { sha256Hex } from '../src/worker/lib/crypto';
import { storeCredentials } from '../src/worker/integrations/secrets';
import { REPORT_GROUPS, REPORT_TYPES } from '../src/shared/amazon-report-types';
import { createTestDb } from './d1-shim';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { tsvToCsv, reportText } from '../src/worker/integrations/amazon-reports';

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
const TSV = 'seller-sku\tasin1\tprice\tquantity\nAMZ-1\tB0X\t499.00\t12\n';
const FBA_TSV = 'snapshot-date\tsku\tasin\tavailable\tunits-shipped-t30\tunits-shipped-t90\n2026-12-07\tAMZ-1\tB0X\t40\t12\t30\n2026-12-07\tAMZ-2\tB0Y\t0\t3\t9\n';

describe('CSV conversion', () => {
  it('quotes commas, quotes and keeps ₹ text; BOM for Excel', () => {
    const csv = tsvToCsv('a\tb\r\nSafety Gate, white\tsays "hi"\n₹499\t\n');
    expect(csv).toBe('\uFEFFa,b\r\n"Safety Gate, white","says ""hi"""\r\n₹499,\r\n');
  });
  it('reads UTF-8, falls back to Windows-1252', () => {
    expect(reportText(new TextEncoder().encode('\uFEFFx\t₹').buffer as ArrayBuffer)).toBe('x\t₹');
    expect(reportText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]).buffer)).toBe('café');
  });
});

async function gzip(text: string): Promise<ArrayBuffer> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}

describe('report type list', () => {
  it('every group has at most 10 types (one getReports call) and type ids are unique', () => {
    for (const g of REPORT_GROUPS) expect(REPORT_TYPES.filter((t) => t.group === g.id).length).toBeLessThanOrEqual(10);
    expect(new Set(REPORT_TYPES.map((t) => t.type)).size).toBe(REPORT_TYPES.length);
  });
});

describe('reports API', () => {
  let env: Env;
  let raw: ReturnType<typeof createTestDb>['raw'];
  let accountId: number;
  let fkId: number;
  let posted: Record<string, unknown>[];
  let listed: URLSearchParams[];
  let sheetPosts: Record<string, any>[];

  beforeEach(async () => {
    const t = createTestDb();
    raw = t.raw;
    env = { DB: t.db, APP_ENV: 'test', PIN_PEPPER: 'pepper', SECRETS_BACKEND: 'd1', CHANNEL_SECRETS_KEY: KEY } as unknown as Env;
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    for (const [id, name, role] of [[1, 'Admin', 'admin'], [2, 'Acc', 'accounts'], [3, 'Packy', 'packer']] as const) {
      raw.prepare("INSERT INTO users (id, name, name_key, pin_hash, role) VALUES (?, ?, ?, 'x', ?)").run(id, name, name.toLowerCase(), role);
      raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(await sha256Hex(`tok-${role}`), id, now, later, now);
    }
    accountId = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('amazon', 'Amazon India', 'api')").run().lastInsertRowid);
    fkId = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('flipkart', 'Flipkart', 'api')").run().lastInsertRowid);
    await storeCredentials(env, accountId, 'AMAZON_SPAPI', { LWA_CLIENT_ID: 'cid', LWA_CLIENT_SECRET: 'csec', REFRESH_TOKEN: 'rt' }, null);
    posted = [];
    listed = [];
    sheetPosts = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.hostname === 'api.amazon.com') return Response.json({ access_token: 'at', expires_in: 3600 });
      if (u.hostname === 'reports.example') return new Response(u.pathname === '/d2' ? FBA_TSV : await gzip(TSV));
      if (u.hostname === 'sheet.example') {
        const body = JSON.parse(String(init?.body));
        sheetPosts.push(body);
        if (body.token !== 'sheet-token') return Response.json({ ok: false, error: 'Wrong or missing token.' });
        return Response.json({ ok: true, changed: 1, rows: body.rows.length, replaced: 5 });
      }
      if (u.pathname === '/reports/2021-06-30/reports' && init?.method === 'POST') {
        posted.push(JSON.parse(String(init.body)));
        return Response.json({ reportId: '555' }, { status: 202 });
      }
      if (u.pathname === '/reports/2021-06-30/reports') {
        listed.push(u.searchParams);
        if (u.searchParams.get('reportTypes')!.includes('GET_AFN_INVENTORY_DATA')) return new Response(JSON.stringify({ errors: [{ code: 'Unauthorized', message: 'Access to requested resource is denied.' }] }), { status: 403 });
        return Response.json({
          reports: [
            { reportId: '100', reportType: 'GET_FLAT_FILE_OPEN_LISTINGS_DATA', processingStatus: 'DONE', reportDocumentId: 'D-1', createdTime: '2026-12-01T10:00:00Z' },
            { reportId: '101', reportType: 'GET_MERCHANT_LISTINGS_ALL_DATA', processingStatus: 'IN_QUEUE', createdTime: '2026-12-02T10:00:00Z' },
          ],
        });
      }
      if (u.pathname === '/reports/2021-06-30/reports/100') return Response.json({ reportId: '100', reportType: 'GET_FLAT_FILE_OPEN_LISTINGS_DATA', processingStatus: 'DONE', reportDocumentId: 'D-1', createdTime: '2026-12-01T10:00:00Z' });
      if (u.pathname === '/reports/2021-06-30/reports/200') return Response.json({ reportId: '200', reportType: 'GET_FBA_INVENTORY_PLANNING_DATA', processingStatus: 'DONE', reportDocumentId: 'D-2', createdTime: '2026-12-07T10:00:00Z' });
      if (u.pathname === '/reports/2021-06-30/documents/D-2') return Response.json({ reportDocumentId: 'D-2', url: 'https://reports.example/d2' });
      if (u.pathname === '/reports/2021-06-30/reports/101') return Response.json({ reportId: '101', reportType: 'GET_MERCHANT_LISTINGS_ALL_DATA', processingStatus: 'IN_QUEUE' });
      if (u.pathname === '/reports/2021-06-30/documents/D-1') return Response.json({ reportDocumentId: 'D-1', url: 'https://reports.example/d1', compressionAlgorithm: 'GZIP' });
      return new Response('unexpected ' + url, { status: 500 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  async function call(method: string, path: string, body?: unknown, role = 'admin') {
    return worker.fetch(
      new Request(`http://hub.test${path}`, { method, headers: { cookie: `oh_session=tok-${role}`, 'x-oh-client': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      env,
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
  }
  const json = async (r: Response | Promise<Response>) => (await r).json() as Promise<any>;

  it('lists the reports of a tab, newest first, with labels', async () => {
    const meta = await json(call('GET', '/api/reports/types', undefined, 'accounts'));
    expect(meta.accounts).toEqual([{ id: accountId, display_name: 'Amazon India' }]);
    const r = await json(call('GET', `/api/reports?group=inventory&accountId=${accountId}`, undefined, 'accounts'));
    expect(r.reports.map((x: { reportId: string }) => x.reportId)).toEqual(['101', '100']);
    expect(r.reports[1]).toMatchObject({ label: 'Inventory Report', status: 'DONE', downloadable: true });
    expect(r.reports[0]).toMatchObject({ label: 'All Listings Report', downloadable: false });
    expect(listed[0].get('reportTypes')!.split(',')).toContain('GET_FLAT_FILE_OPEN_LISTINGS_DATA');
    expect(listed[0].get('pageSize')).toBe('100');
  });

  it('FBA tab without the role explains which role is missing', async () => {
    const r = await json(call('GET', '/api/reports?group=fba'));
    expect(r.reports).toEqual([]);
    expect(r.needsRole).toBe('Amazon Fulfillment');
    expect(r.error).toMatch(/Amazon Fulfillment/);
  });

  it('requests a report (date range checked) and audits it', async () => {
    expect((await call('POST', '/api/reports/request', { accountId, reportType: 'NOPE' })).status).toBe(400);
    expect((await call('POST', '/api/reports/request', { accountId, reportType: 'GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL' })).status).toBe(400);
    expect((await call('POST', '/api/reports/request', { accountId, reportType: 'GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL', from: '2026-10-01', to: '2026-12-01' })).status).toBe(400);
    expect((await call('POST', '/api/reports/request', { accountId: fkId, reportType: 'GET_FLAT_FILE_OPEN_LISTINGS_DATA' })).status).toBe(400);
    const ok = await json(call('POST', '/api/reports/request', { accountId, reportType: 'GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL', from: '2026-11-01T00:00:00+05:30', to: '2026-11-07T23:59:59+05:30' }));
    expect(ok).toEqual({ ok: true, reportId: '555' });
    expect(posted[0]).toMatchObject({ reportType: 'GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL', dataStartTime: '2026-10-31T18:30:00.000Z', dataEndTime: '2026-11-07T18:29:59.000Z' });
    expect(raw.prepare("SELECT action, entity_id FROM audit_log WHERE action = 'reports.request'").all()).toEqual([{ action: 'reports.request', entity_id: String(accountId) }]);
  });

  it('downloads a finished report unzipped, refuses one not ready', async () => {
    const res = await call('GET', `/api/reports/100/download?accountId=${accountId}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="Inventory-Report-2026-12-01-100.txt"');
    expect(await res.text()).toBe(TSV);
    const notReady = await call('GET', `/api/reports/101/download?accountId=${accountId}`);
    expect(notReady.status).toBe(400);
    expect((await notReady.json() as { error: string }).error).toMatch(/not ready \(in queue\)/);
  });

  it('downloads as CSV', async () => {
    const res = await call('GET', `/api/reports/100/download?accountId=${accountId}&format=csv`);
    expect(res.headers.get('content-type')).toMatch(/text\/csv/);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="Inventory-Report-2026-12-01-100.csv"');
    expect(new Uint8Array(await res.clone().arrayBuffer()).slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(await res.text()).toBe('seller-sku,asin1,price,quantity\r\nAMZ-1,B0X,499.00,12\r\n');
  });

  it('sends the FBA Inventory report to the Google Sheet only when set up, and only that report', async () => {
    expect((await json(call('GET', '/api/reports/types'))).sheetConfigured).toBe(false);
    const off = await call('POST', '/api/reports/200/to-sheet', { accountId });
    expect(off.status).toBe(400);
    expect((await off.json() as { error: string }).error).toMatch(/SHEET_URL/);

    env.SHEET_URL = 'https://sheet.example/exec';
    env.SHEET_TOKEN = 'sheet-token';
    expect((await json(call('GET', '/api/reports/types'))).sheetConfigured).toBe(true);
    expect((await call('POST', '/api/reports/100/to-sheet', { accountId })).status).toBe(400);
    expect(sheetPosts).toEqual([]);

    const ok = await json(call('POST', '/api/reports/200/to-sheet', { accountId }));
    expect(ok).toEqual({ ok: true, rows: 2, replaced: 5 });
    expect(sheetPosts[0]).toMatchObject({ action: 'amazonFbaReport', token: 'sheet-token', by: 'Admin (Order Hub)', reportId: '200', headers: ['snapshot-date', 'sku', 'asin', 'available', 'units-shipped-t30', 'units-shipped-t90'] });
    expect(sheetPosts[0].rows[1]).toEqual(['2026-12-07', 'AMZ-2', 'B0Y', '0', '3', '9']);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'reports.to_sheet'").get()).toEqual({ n: 1 });

    env.SHEET_TOKEN = 'wrong';
    const bad = await call('POST', '/api/reports/200/to-sheet', { accountId });
    expect(bad.status).toBe(502);
    expect((await bad.json() as { error: string }).error).toMatch(/Google Sheet: Wrong or missing token/);
  });

  it('needs reports.view', async () => {
    expect((await call('GET', '/api/reports', undefined, 'packer')).status).toBe(403);
  });
});

// apps-script/HubSync.gs, run against a small fake of the Sheets API (the parts it uses).
describe('HubSync.gs', () => {
  function fakeSheet(name: string, cells: unknown[][]) {
    const sh = {
      name,
      cells: cells.map((r) => [...r]),
      getLastRow: () => { let n = sh.cells.length; while (n && sh.cells[n - 1].every((v) => v === '' || v == null)) n--; return n; },
      getLastColumn: () => Math.max(0, ...sh.cells.map((r) => { let n = r.length; while (n && (r[n - 1] === '' || r[n - 1] == null)) n--; return n; })),
      getRange: (row: number, col: number, nr = 1, nc = 1) => ({
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => sh.cells[row - 1 + i]?.[col - 1 + j] ?? '')),
        setValues: (v: unknown[][]) => v.forEach((r, i) => r.forEach((x, j) => { while (sh.cells.length < row + i) sh.cells.push([]); sh.cells[row - 1 + i][col - 1 + j] = x; })),
        clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (sh.cells[row - 1 + i]) sh.cells[row - 1 + i][col - 1 + j] = ''; },
      }),
      clearContents: () => { sh.cells = []; },
    };
    return sh;
  }
  function load() {
    const ctxVm: Record<string, unknown> = {
      TABS: { amazon: 'Amazon FBA Report' },
      tab: (ss: any, n: string) => ss.getSheetByName(n),
      stamp: () => '2026-12-08 10:00',
      colLetter: (c: number) => String.fromCharCode(64 + c),
    };
    vm.createContext(ctxVm);
    vm.runInContext(readFileSync('apps-script/HubSync.gs', 'utf8') + '\nthis.amazonFbaReport = amazonFbaReport;', ctxVm);
    return ctxVm.amazonFbaReport as (ctx: unknown, b: unknown) => { rows: number; replaced: number };
  }
  const head = ['snapshot-date', 'asin', 'units-shipped-t30', 'units-shipped-t90'];

  it('replaces the report columns, keeps formula columns to the right, keeps a previous copy, logs', () => {
    const amazon = fakeSheet('Amazon FBA Report', [
      [...head, 'extra-col', '', 'My formula'],
      ['2026-12-01', 'B0OLD', 1, 2, 'x', '', '=B2'],
      ['2026-12-01', 'B0OLD2', 3, 4, 'y', '', '=B3'],
    ]);
    const tabs: Record<string, any> = { 'Amazon FBA Report': amazon };
    const ss = { getSheetByName: (n: string) => tabs[n] ?? null, insertSheet: (n: string) => (tabs[n] = fakeSheet(n, [])) };
    const ctx = { ss, who: 'Admin (Order Hub)', action: 'amazonFbaReport', log: [] as unknown[][] };
    const out = load()(ctx, { reportId: '200', headers: head, rows: [['2026-12-07', 'B0NEW', '12', '30'], ['2026-12-07', '=HACK', '-3', '']] });
    expect(out).toEqual({ rows: 2, replaced: 2 });
    expect(amazon.cells[0]).toEqual([...head, '', '', 'My formula']);
    expect(amazon.cells[1]).toEqual(['2026-12-07', 'B0NEW', 12, 30, '', '', '=B2']);
    expect(amazon.cells[2]).toEqual(['2026-12-07', "'=HACK", -3, '', '', '', '=B3']);
    expect(tabs['Amazon FBA Report (previous)'].cells[1]).toEqual(['2026-12-01', 'B0OLD', 1, 2, 'x']);
    expect(ctx.log).toEqual([['2026-12-08 10:00', 'Admin (Order Hub)', 'amazonFbaReport', 'Amazon FBA Report', '200', 'A1:D3', '2 rows', '2 rows from Order Hub (Amazon report 200)']]);
  });

  it('refuses the wrong report or an empty one and changes nothing', () => {
    const amazon = fakeSheet('Amazon FBA Report', [head, ['d', 'B0', 1, 2]]);
    const ss = { getSheetByName: () => amazon, insertSheet: () => { throw new Error('no'); } };
    const fn = load();
    expect(() => fn({ ss, log: [] }, { headers: ['sku', 'asin'], rows: [['a', 'b']] })).toThrow(/no snapshot-date, units-shipped-t30, units-shipped-t90 column/);
    expect(() => fn({ ss, log: [] }, { headers: head, rows: [] })).toThrow(/no rows/);
    expect(amazon.cells).toEqual([head, ['d', 'B0', 1, 2]]);
  });
});
