// Home dashboard order board (Seller-Central-style) and the matching Orders filters.
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/worker/index';
import type { Env } from '../src/worker/env';
import { sha256Hex } from '../src/worker/lib/crypto';
import { istDayStart } from '../src/worker/lib/util';
import { flipkartTokenError } from '../src/worker/integrations/health';
import { createTestDb } from './d1-shim';

describe('istDayStart', () => {
  it('returns IST midnight in UTC', () => {
    const t = Date.parse('2026-12-08T20:00:00Z'); // 01:30 IST on 9 Dec
    expect(istDayStart(0, t)).toBe('2026-12-08T18:30:00.000Z');
    expect(istDayStart(1, t)).toBe('2026-12-09T18:30:00.000Z');
    expect(istDayStart(0, Date.parse('2026-12-08T10:00:00Z'))).toBe('2026-12-07T18:30:00.000Z');
  });
});

describe('dashboard board', () => {
  let env: Env;
  let raw: ReturnType<typeof createTestDb>['raw'];

  beforeEach(async () => {
    const t = createTestDb();
    raw = t.raw;
    env = { DB: t.db, APP_ENV: 'test', PIN_PEPPER: 'pepper' } as unknown as Env;
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    raw.prepare("INSERT INTO users (id, name, name_key, pin_hash, role) VALUES (1, 'Admin', 'admin', 'x', 'admin')").run();
    raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, 1, ?, ?, ?)').run(await sha256Hex('tok-admin'), now, later, now);
    const acc = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('amazon', 'Amazon India', 'api')").run().lastInsertRowid);
    const h = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    const ins = raw.prepare(
      'INSERT INTO orders (channel_account_id, channel_order_id, status, channel_status, fulfillment_type, order_date, dispatch_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    let n = 0;
    const add = (status: string, cs: string, ft: string, orderDate: string, dispatchBy: string | null) => ins.run(acc, `408-${++n}`, status, cs, ft, orderDate, dispatchBy, now, now);
    add('NEW', 'UNSHIPPED', 'AMAZON_SELF_SHIP', h(-2), h(-1)); // late
    add('NEW', 'UNSHIPPED', 'AMAZON_SELF_SHIP', h(-2), istDayStart(1)); // ship by tomorrow (first instant of tomorrow)
    add('NEW', 'PENDING', 'AMAZON_SELF_SHIP', h(-1), null);
    add('DISPATCHED', 'SHIPPED', 'AMAZON_SELF_SHIP', h(-48), h(-30));
    add('CANCELLED', 'CANCELLED', 'AMAZON_SELF_SHIP', h(-48), null);
    add('DISPATCHED', 'SHIPPED', 'AMAZON_SELF_SHIP', h(-24 * 10), h(-24 * 9)); // older than 7 days
    add('NEW', 'UNSHIPPED', 'AMAZON_EASY_SHIP', h(-3), new Date(Math.min(Date.now() + 60_000, Date.parse(istDayStart(1)) - 1)).toISOString()); // ship by today
    add('NEW', 'PENDING', 'AMAZON_FBA', h(-1), h(5));
    raw.prepare("INSERT INTO issues (title, category, status, created_at, updated_at, follow_up_at) VALUES ('x', 'other', 'open', ?, ?, '2020-01-01T00:00:00Z')").run(now, now);
  });

  async function get(path: string) {
    const res = await worker.fetch(
      new Request(`http://hub.test${path}`, { headers: { cookie: 'oh_session=tok-admin', 'x-oh-client': '1' } }),
      env,
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
    return { status: res.status, json: (await res.json()) as any };
  }

  it('counts per fulfilment type like Seller Central', async () => {
    const { status, json } = await get('/api/dashboard');
    expect(status).toBe(200);
    const row = (ft: string) => json.board.find((r: { fulfillment_type: string }) => r.fulfillment_type === ft);
    expect(row('AMAZON_SELF_SHIP')).toMatchObject({ platform: 'amazon', pending: 1, unshipped: 2, cancelled_7d: 1, sent_7d: 1, late: 1, ship_tomorrow: 1, last_24h: 3 });
    expect(row('AMAZON_EASY_SHIP')).toMatchObject({ unshipped: 1, ship_today: 1, late: 0 });
    expect(row('AMAZON_FBA')).toMatchObject({ pending: 1, unshipped: 0 });
    expect(json.listings).toEqual({ total: 0, issues: 0, errors: 0, suppressed: 0 });
    expect(json.returns).toEqual({ last_30d: 0, expected: 0 });
    expect(json.issues).toEqual({ open: 1, due: 1 });
  });

  it('every board number opens the same orders in the list', async () => {
    const ids = async (qs: string) => ((await get(`/api/orders?${qs}`)).json.orders as { channel_order_id: string }[]).map((o) => o.channel_order_id).sort();
    expect(await ids('tab=all&platform=amazon&fulfillment=AMAZON_SELF_SHIP&stage=pending')).toEqual(['408-3']);
    expect(await ids('tab=all&fulfillment=AMAZON_SELF_SHIP&stage=unshipped')).toEqual(['408-1', '408-2']);
    expect(await ids('tab=all&fulfillment=AMAZON_EASY_SHIP&due=today')).toEqual(['408-7']);
    expect(await ids('tab=all&fulfillment=AMAZON_SELF_SHIP&due=tomorrow')).toEqual(['408-2']);
    const since = encodeURIComponent(new Date(Date.now() - 7 * 86_400_000).toISOString());
    expect(await ids(`tab=shipped&fulfillment=AMAZON_SELF_SHIP&from=${since}`)).toEqual(['408-4']);
  });

  it('FBA orders are not in the work tabs; they have their own tab', async () => {
    const ids = async (qs: string) => ((await get(`/api/orders?${qs}`)).json.orders as { channel_order_id: string }[]).map((o) => o.channel_order_id).sort();
    expect(await ids('tab=pending')).toEqual(['408-1', '408-2', '408-3', '408-7']);
    expect(await ids('tab=fba')).toEqual(['408-8']);
    const c = (await get('/api/orders/counts')).json;
    expect(c.tabs).toMatchObject({ pending: 4, fba: 1, all: 8 });
    expect((await get('/api/dashboard')).json.ordersByAccount[0].pending).toBe(4);
  });
});

describe('flipkartTokenError', () => {
  it('explains a pending app approval in plain words', () => {
    expect(flipkartTokenError('HTTP 401: {"error":"unauthorized","error_description":"Self Access Application is not in Approved state "}')).toMatch(/has not approved the API app yet/);
    expect(flipkartTokenError('HTTP 500: boom')).toBe('Flipkart token request failed: HTTP 500: boom');
  });
});
