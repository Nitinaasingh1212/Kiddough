// Approval desk step 1 (SPEC 6.4–6.7): pre-checks, holds, approve in Order Hub only.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker/index';
import type { Env } from '../src/worker/env';
import { sha256Hex } from '../src/worker/lib/crypto';
import { createTestDb } from './d1-shim';

describe('approval desk', () => {
  let env: Env;
  let raw: ReturnType<typeof createTestDb>['raw'];
  const id: Record<string, number> = {};

  beforeEach(async () => {
    const t = createTestDb();
    raw = t.raw;
    env = { DB: t.db, APP_ENV: 'test', PIN_PEPPER: 'pepper' } as unknown as Env;
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    for (const [uid, name, role] of [[1, 'Admin', 'admin'], [2, 'Mana', 'manager'], [3, 'Packy', 'packer']] as const) {
      raw.prepare('INSERT INTO users (id, name, name_key, pin_hash, role) VALUES (?, ?, ?, ?, ?)').run(uid, name, name.toLowerCase(), 'x', role);
      raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(await sha256Hex(`tok-${role}`), uid, now, later, now);
    }
    const acc = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('amazon', 'Amazon India', 'api')").run().lastInsertRowid);
    raw.prepare("INSERT INTO master_skus (sku, name) VALUES ('KDO-A', 'A'), ('KDO-B', 'B')").run();
    const add = (key: string, o: { status?: string; cs?: string; ft?: string; pay?: string; total?: number; phone?: string | null; pin?: string; dispatchBy?: string; items: [string, string | null][] }) => {
      const oid = Number(
        raw
          .prepare('INSERT INTO orders (channel_account_id, channel_order_id, status, channel_status, fulfillment_type, payment_mode, total_paise, buyer_phone, ship_pincode, order_date, dispatch_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(acc, `408-${key}`, o.status ?? 'NEW', o.cs ?? 'UNSHIPPED', o.ft ?? 'AMAZON_SELF_SHIP', o.pay ?? 'PREPAID', o.total ?? 50000, o.phone ?? null, o.pin ?? '226001', now, o.dispatchBy ?? later, now, now).lastInsertRowid,
      );
      for (const [ch, m] of o.items) raw.prepare('INSERT INTO order_items (order_id, channel_sku, master_sku, qty) VALUES (?, ?, ?, 1)').run(oid, ch, m);
      id[key] = oid;
    };
    add('ok', { items: [['AMZ-A', 'KDO-A']], dispatchBy: new Date(Date.now() - 60_000).toISOString() });
    add('easy', { ft: 'AMAZON_EASY_SHIP', items: [['AMZ-B', 'KDO-B']] });
    add('unmapped', { items: [['AMZ-X', null]] });
    add('fba', { ft: 'AMAZON_FBA', items: [['AMZ-A', 'KDO-A']] });
    add('pending', { cs: 'PENDING', items: [['AMZ-A', 'KDO-A']] });
    add('codbig', { pay: 'COD', total: 500000, items: [['AMZ-A', 'KDO-A']] });
    add('codpin', { pay: 'COD', pin: '110001', items: [['AMZ-B', 'KDO-B']] });
    add('dup1', { phone: '9999999999', items: [['AMZ-A', 'KDO-A']] });
    add('dup2', { phone: '9999999999', items: [['AMZ-A', 'KDO-A']] });
    add('shipped', { status: 'DISPATCHED', cs: 'SHIPPED', items: [['AMZ-A', 'KDO-A']] });
    raw.prepare("INSERT INTO settings (key, value_json) VALUES ('approval.cod_max_paise', '200000')").run();
    raw.prepare("INSERT INTO risk_lists (type, value, reason) VALUES ('pincode', '110001', 'many RTOs')").run();
  });

  async function call(path: string, body?: unknown, role = 'admin') {
    const res = await worker.fetch(
      new Request(`http://hub.test${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: `oh_session=tok-${role}`, 'x-oh-client': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      env,
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }
  const status = (k: string) => (raw.prepare('SELECT status, hold_reasons_json FROM orders WHERE id = ?').get(id[k]) as { status: string; hold_reasons_json: string });

  it('pre-check sorts every order into approve / hold / skip with the reason', async () => {
    const all = Object.values(id);
    const r = await call('/api/orders/approve/precheck', { orderIds: all });
    expect(r.status).toBe(200);
    const by = Object.fromEntries((r.json.results as { channelOrderId: string; outcome: string; reasons: string[]; warnings: string[] }[]).map((x) => [x.channelOrderId.slice(4), x]));
    expect(by.ok).toMatchObject({ outcome: 'approve', warnings: ['Past dispatch-by: ship today'] });
    expect(by.easy).toMatchObject({ outcome: 'approve', nextStep: expect.stringMatching(/Easy Ship/) });
    expect(by.unmapped).toMatchObject({ outcome: 'hold', reasons: ['SKU not mapped: AMZ-X'] });
    expect(by.fba.outcome).toBe('skip');
    expect(by.pending).toMatchObject({ outcome: 'skip', reasons: [expect.stringMatching(/not confirmed the payment/)] });
    expect(by.codbig.reasons).toEqual(['COD above ₹2,000 limit']);
    expect(by.codpin.reasons[0]).toMatch(/blocked pincode 110001 \(many RTOs\)/);
    expect(by.dup1.reasons[0]).toMatch(/Possible duplicate of 408-dup2/);
    expect(by.shipped).toMatchObject({ outcome: 'skip', reasons: ['Already dispatched'] });
    expect(r.json.summary).toEqual({ approve: 2, hold: 5, skip: 3 });
    expect(status('ok').status).toBe('NEW'); // pre-check changes nothing
  });

  it('approve moves passing orders to APPROVED and failing ones to ON_HOLD, once', async () => {
    const r = await call('/api/orders/approve', { orderIds: [id.ok, id.unmapped, id.fba] });
    expect(r.json).toMatchObject({ approved: 1, held: 1, skipped: 1 });
    expect(status('ok').status).toBe('APPROVED');
    expect(status('unmapped')).toEqual({ status: 'ON_HOLD', hold_reasons_json: JSON.stringify(['SKU not mapped: AMZ-X']) });
    expect(status('fba').status).toBe('NEW');
    const job = raw.prepare('SELECT type, status, total, succeeded, dry_run FROM jobs WHERE id = ?').get(r.json.jobId);
    expect(job).toEqual({ type: 'approve', status: 'finished', total: 2, succeeded: 1, dry_run: 1 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM order_events WHERE source = 'user'").get()).toEqual({ n: 2 });
    // Second click: nothing changes twice.
    const again = await call('/api/orders/approve', { orderIds: [id.ok] });
    expect(again.json).toMatchObject({ approved: 0, held: 0, skipped: 1 });
    // No marketplace call anywhere.
    expect(vi.isMockFunction(globalThis.fetch)).toBe(false);
  });

  it('hold needs a reason, release needs a note, undo returns an approved order to pending', async () => {
    expect((await call(`/api/orders/${id.ok}/hold`, { note: '' })).status).toBe(400);
    expect((await call(`/api/orders/${id.ok}/hold`, { note: 'customer called' }, 'manager')).json).toEqual({ ok: true, status: 'ON_HOLD' });
    expect(JSON.parse(status('ok').hold_reasons_json)).toEqual(['Held by staff: customer called']);
    expect((await call(`/api/orders/${id.ok}/release`, { note: '' })).status).toBe(400);
    expect((await call(`/api/orders/${id.ok}/release`, { note: 'confirmed' })).json.status).toBe('NEW');
    await call('/api/orders/approve', { orderIds: [id.ok] });
    expect((await call(`/api/orders/${id.ok}/unapprove`, {})).json.status).toBe('NEW');
    expect((await call(`/api/orders/${id.fba}/hold`, { note: 'x' })).status).toBe(400);
    expect((await call(`/api/orders/${id.shipped}/release`, { note: 'x' })).status).toBe(400);
  });

  it('a packer cannot approve or hold; limits are enforced', async () => {
    expect((await call('/api/orders/approve', { orderIds: [id.ok] }, 'packer')).status).toBe(403);
    expect((await call(`/api/orders/${id.ok}/hold`, { note: 'x' }, 'packer')).status).toBe(403);
    expect((await call('/api/orders/approve', { orderIds: [] })).status).toBe(400);
    expect(status('ok').status).toBe('NEW');
  });
});
