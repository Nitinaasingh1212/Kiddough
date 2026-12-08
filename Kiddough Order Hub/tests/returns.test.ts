// Amazon track A3: returns from Amazon returns reports (Reports API mocked).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker/index';
import type { Env } from '../src/worker/env';
import { sha256Hex } from '../src/worker/lib/crypto';
import { parseTsv } from '../src/worker/integrations/amazon-reports';
import { storeCredentials } from '../src/worker/integrations/secrets';
import { normalizeReturnReport, RETURN_REPORTS } from '../src/worker/returns/sync';
import { createTestDb } from './d1-shim';

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
const MFN_TSV = [
  ['Order ID', 'Order date', 'Return request date', 'Return request status', 'Amazon RMA ID', 'Merchant SKU', 'ASIN', 'Item Name', 'Return quantity', 'Return reason', 'Tracking ID', 'Return carrier', 'Refunded Amount'].join('\t'),
  ['408-1111111-2222222', '2026-11-20', '2026-12-01T09:30:00+05:30', 'Approved', 'RMA-1', 'AMZ-SGT-1', 'B0TEST0001', 'Safety Gate', '1', 'DEFECTIVE', 'TRK123', 'ATS', '1,299.00'].join('\t'),
  ['408-9999999-0000000', '2026-11-21', '2026-12-02', 'Approved', '', 'UNKNOWN-SKU', '', '', '2', 'NO_LONGER_NEEDED', '', '', ''].join('\t'),
  '',
].join('\n');
const FBA_TSV = [
  ['return-date', 'order-id', 'sku', 'asin', 'fnsku', 'product-name', 'quantity', 'fulfillment-center-id', 'detailed-disposition', 'reason', 'status', 'license-plate-number', 'customer-comments'].join('\t'),
  ['2026-12-03T10:00:00+00:00', '408-3333333-4444444', 'AMZ-SGT-1', 'B0TEST0001', 'X00F', 'Safety Gate', '1', 'BLR4', 'SELLABLE', 'UNWANTED_ITEM', 'Unit returned to inventory', 'LPN123', 'Too small'].join('\t'),
].join('\n');

describe('returns report parsing', () => {
  it('reads seller-fulfilled returns by header name', () => {
    const r = normalizeReturnReport(MFN_TSV, 'MFN');
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ kind: 'MFN', key: 'MFN:RMA-1', channelOrderId: '408-1111111-2222222', sku: 'AMZ-SGT-1', qty: 1, reason: 'DEFECTIVE', channelStatus: 'Approved', trackingId: 'TRK123', carrier: 'ATS', refundPaise: 129900, returnDate: '2026-12-01T04:00:00.000Z' });
    expect(r[1]).toMatchObject({ key: 'MFN:408-9999999-0000000|UNKNOWN-SKU|2026-12-02', qty: 2, trackingId: null });
  });
  it('reads FBA customer returns', () => {
    expect(normalizeReturnReport(FBA_TSV, 'FBA')[0]).toMatchObject({ kind: 'FBA', key: 'FBA:LPN123', channelOrderId: '408-3333333-4444444', disposition: 'SELLABLE', reason: 'UNWANTED_ITEM', comments: 'Too small' });
  });
  it('an unknown layout fails with the columns it saw', () => {
    expect(() => normalizeReturnReport('a\tb\n1\t2', 'MFN')).toThrow(/no order id column \(columns: a, b\)/);
    expect(normalizeReturnReport('', 'MFN')).toEqual([]);
    expect(parseTsv('﻿x\ty\r\n1\t\r\n').rows).toEqual([{ x: '1', y: '' }]);
  });
});

async function gzip(text: string): Promise<ArrayBuffer> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}

describe('returns API', () => {
  let env: Env;
  let raw: ReturnType<typeof createTestDb>['raw'];
  let accountId: number;
  let orderId: number;
  let fbaStatus: number;
  let mfnStatus: number;
  const created: string[] = [];

  beforeEach(async () => {
    const t = createTestDb();
    raw = t.raw;
    env = { DB: t.db, APP_ENV: 'test', PIN_PEPPER: 'pepper', SECRETS_BACKEND: 'd1', CHANNEL_SECRETS_KEY: KEY } as unknown as Env;
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    for (const [id, name, role] of [[1, 'Admin', 'admin'], [3, 'Packy', 'packer']] as const) {
      raw.prepare("INSERT INTO users (id, name, name_key, pin_hash, role) VALUES (?, ?, ?, 'x', ?)").run(id, name, name.toLowerCase(), role);
      raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(await sha256Hex(`tok-${role}`), id, now, later, now);
    }
    accountId = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('amazon', 'Amazon India', 'api')").run().lastInsertRowid);
    await storeCredentials(env, accountId, 'AMAZON_SPAPI', { LWA_CLIENT_ID: 'cid', LWA_CLIENT_SECRET: 'csec', REFRESH_TOKEN: 'rt' }, null);
    raw.prepare("INSERT INTO master_skus (sku, name) VALUES ('KDO-SGT-0001', 'Gate')").run();
    raw.prepare("INSERT INTO channel_listings (channel_account_id, channel_sku, master_sku) VALUES (?, 'AMZ-SGT-1', 'KDO-SGT-0001')").run(accountId);
    orderId = Number(raw.prepare("INSERT INTO orders (channel_account_id, channel_order_id, status, order_date, created_at, updated_at) VALUES (?, '408-1111111-2222222', 'DISPATCHED', ?, ?, ?)").run(accountId, now, now, now).lastInsertRowid);
    raw.prepare("INSERT INTO orders (channel_account_id, channel_order_id, status, order_date, created_at, updated_at, fulfillment_type) VALUES (?, '408-3333333-4444444', 'DELIVERED', ?, ?, ?, 'AMAZON_FBA')").run(accountId, now, now, now);
    fbaStatus = 200;
    mfnStatus = 200;
    created.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.hostname === 'api.amazon.com') return Response.json({ access_token: 'at', expires_in: 3600 });
      if (u.hostname === 'reports.example') return new Response(await gzip(u.pathname === '/mfn' ? MFN_TSV : FBA_TSV));
      const typeOf = (t: string | null | undefined) => (t === RETURN_REPORTS.FBA ? 'FBA' : 'MFN');
      const deny = (k: string) => (k === 'FBA' ? fbaStatus : mfnStatus) !== 200;
      const denied = () => new Response(JSON.stringify({ errors: [{ code: 'Unauthorized', message: 'Access to requested resource is denied.' }] }), { status: 403 });
      if (u.pathname === '/reports/2021-06-30/reports' && init?.method === 'POST') {
        const k = typeOf(JSON.parse(String(init.body)).reportType);
        if (deny(k)) return denied();
        created.push(k);
        return Response.json({ reportId: `R-${k}` }, { status: 202 });
      }
      if (u.pathname === '/reports/2021-06-30/reports') return deny(typeOf(u.searchParams.get('reportTypes'))) ? denied() : Response.json({ reports: [] });
      if (u.pathname.startsWith('/reports/2021-06-30/reports/R-')) {
        const k = u.pathname.endsWith('FBA') ? 'FBA' : 'MFN';
        return Response.json({ reportId: `R-${k}`, reportType: RETURN_REPORTS[k], processingStatus: 'DONE', reportDocumentId: `D-${k}`, createdTime: new Date().toISOString() });
      }
      if (u.pathname.startsWith('/reports/2021-06-30/documents/D-')) return Response.json({ reportDocumentId: 'x', url: `https://reports.example/${u.pathname.endsWith('FBA') ? 'fba' : 'mfn'}`, compressionAlgorithm: 'GZIP' });
      return new Response('unexpected ' + url, { status: 500 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  async function call(method: string, path: string, body?: unknown, role = 'admin') {
    const res = await worker.fetch(
      new Request(`http://hub.test${path}`, { method, headers: { cookie: `oh_session=tok-${role}`, 'x-oh-client': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      env,
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }

  it('requests both reports, stores returns, links orders and SKUs, and is safe to run again', async () => {
    const r = await call('POST', '/api/returns/sync', { accountId });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, created: 3, updated: 0, ordersUpdated: 2, unmatched: 1 });
    expect(created.sort()).toEqual(['FBA', 'MFN']);
    expect(raw.prepare('SELECT status FROM orders WHERE id = ?').get(orderId)).toEqual({ status: 'RETURN_REQUESTED' });
    expect(raw.prepare("SELECT status FROM orders WHERE channel_order_id = '408-3333333-4444444'").get()).toEqual({ status: 'RETURNED' });
    expect(raw.prepare("SELECT old_status, new_status FROM order_events WHERE order_id = ?").all(orderId)).toEqual([{ old_status: 'DISPATCHED', new_status: 'RETURN_REQUESTED' }]);

    const list = (await call('GET', '/api/returns')).json;
    expect(list.counts).toEqual({ all: 3, MFN: 2, FBA: 1, unmatched: 1 });
    const mine = list.returns.find((x: { order_id: number }) => x.order_id === orderId);
    expect(mine).toMatchObject({ status: 'EXPECTED', return_awb: 'TRK123', channel_order_id: '408-1111111-2222222', master_skus: 'KDO-SGT-0001', details: { reason: 'DEFECTIVE', masterSku: 'KDO-SGT-0001' } });
    expect((await call('GET', '/api/returns?kind=FBA')).json.returns[0]).toMatchObject({ status: 'CLOSED', details: { disposition: 'SELLABLE' } });
    expect((await call('GET', `/api/returns?orderId=${orderId}`)).json.total).toBe(1);
    expect((await call('GET', '/api/returns?unmatched=1')).json.returns[0].master_skus).toBe('?');
    expect((await call('GET', '/api/returns?q=DEFECTIVE')).json.total).toBe(1);
    expect(list.accounts[0].last_result).toMatchObject({ ok: true, created: 3 });

    const again = await call('POST', '/api/returns/sync', { accountId });
    expect(again.json).toMatchObject({ ok: true, created: 0, updated: 3, ordersUpdated: 0 });
    expect(raw.prepare('SELECT COUNT(*) AS n FROM returns').get()).toEqual({ n: 3 });
    expect(raw.prepare('SELECT COUNT(*) AS n FROM return_items').get()).toEqual({ n: 3 });
  });

  it('FBA refused (no FBA / role) still syncs self-ship returns; both refused is a failed sync', async () => {
    fbaStatus = 403;
    const r = await call('POST', '/api/returns/sync', { accountId });
    expect(r.json.ok).toBe(true);
    expect(r.json.reports).toEqual([expect.objectContaining({ kind: 'MFN', ok: true, rows: 2 }), expect.objectContaining({ kind: 'FBA', ok: false })]);
    mfnStatus = 403;
    const bad = await call('POST', '/api/returns/sync', { accountId });
    expect(bad.status).toBe(502);
    expect(bad.json.error).toMatch(/MFN: .*refused.*FBA:/);
  });

  it('permissions and setup errors', async () => {
    expect((await call('GET', '/api/returns', undefined, 'packer')).status).toBe(200);
    expect((await call('POST', '/api/returns/sync', { accountId }, 'packer')).status).toBe(403);
    expect((await call('POST', '/api/returns/sync', { accountId: 999 })).status).toBe(400);
    expect((await call('GET', '/api/returns?kind=X')).status).toBe(400);
  });
});
