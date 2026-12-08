// Amazon track A1: Issues / Tickets (NEXT_STEPS Decision 10).
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/worker/index';
import type { Env } from '../src/worker/env';
import { sha256Hex } from '../src/worker/lib/crypto';
import { followUpIso } from '../src/worker/routes/issues';
import { createTestDb } from './d1-shim';

describe('issues API', () => {
  let env: Env;
  let raw: ReturnType<typeof createTestDb>['raw'];
  let orderId: number;
  let accountId: number;

  beforeEach(async () => {
    const t = createTestDb();
    raw = t.raw;
    env = { DB: t.db, APP_ENV: 'test', PIN_PEPPER: 'pepper' } as unknown as Env;
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    for (const [id, name, role] of [[1, 'Admin', 'admin'], [2, 'Manny', 'manager'], [3, 'Packy', 'packer']] as const) {
      raw.prepare("INSERT INTO users (id, name, name_key, pin_hash, role) VALUES (?, ?, ?, 'x', ?)").run(id, name, name.toLowerCase(), role);
      raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(await sha256Hex(`tok-${role}`), id, now, later, now);
    }
    accountId = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('amazon', 'Amazon India', 'api')").run().lastInsertRowid);
    orderId = Number(
      raw.prepare("INSERT INTO orders (channel_account_id, channel_order_id, status, order_date, created_at, updated_at) VALUES (?, '408-1111111-2222222', 'NEW', ?, ?, ?)").run(accountId, now, now, now).lastInsertRowid,
    );
  });

  async function call(method: string, path: string, body?: unknown, role = 'admin') {
    const res = await worker.fetch(
      new Request(`http://hub.test${path}`, {
        method,
        headers: { cookie: `oh_session=tok-${role}`, 'x-oh-client': '1', 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }

  it('raises an issue on an order (account taken from the order), lists, searches and opens it', async () => {
    const r = await call('POST', '/api/issues', { title: 'Buyer says item damaged', category: 'return', priority: 'high', orderId, externalCaseId: '1234567890', note: 'Photos sent on chat' }, 'manager');
    expect(r.status).toBe(201);
    const list = await call('GET', '/api/issues');
    expect(list.json.issues).toHaveLength(1);
    expect(list.json.issues[0]).toMatchObject({ title: 'Buyer says item damaged', channel_account_id: accountId, account_name: 'Amazon India', platform: 'amazon', channel_order_id: '408-1111111-2222222', status: 'open', note_count: 1, created_by_name: 'Manny' });
    expect((await call('GET', '/api/issues?q=1234567')).json.issues).toHaveLength(1);
    expect((await call('GET', '/api/issues?q=408-1111')).json.issues).toHaveLength(1);
    expect((await call('GET', '/api/issues?q=nothing')).json.issues).toHaveLength(0);
    expect((await call('GET', `/api/issues?orderId=${orderId}`)).json.issues).toHaveLength(1);
    const one = await call('GET', `/api/issues/${r.json.id}`);
    expect(one.json.notes.map((n: { kind: string; body: string }) => [n.kind, n.body])).toEqual([['note', 'Photos sent on chat']]);
  });

  it('status changes are logged, resolved issues leave the active list, reopening clears resolved_at', async () => {
    const { json } = await call('POST', '/api/issues', { title: 'Payment short by ₹120', category: 'payment', accountId });
    const p = await call('PATCH', `/api/issues/${json.id}`, { status: 'waiting_channel', externalCaseId: 'CASE-9', followUpAt: '2026-12-09' });
    expect(p.json.changed.sort()).toEqual(['external_case_id', 'follow_up_at', 'status']);
    await call('PATCH', `/api/issues/${json.id}`, { status: 'resolved', note: 'Amazon reimbursed' });
    let one = (await call('GET', `/api/issues/${json.id}`)).json;
    expect(one.issue.resolved_at).toBeTruthy();
    expect(one.notes.map((n: { kind: string; body: string }) => n.body)).toEqual(['open → waiting_channel', 'Case id, Follow-up changed', 'waiting_channel → resolved', 'Amazon reimbursed']);
    expect((await call('GET', '/api/issues')).json.issues).toHaveLength(0);
    expect((await call('GET', '/api/issues?status=all')).json.issues).toHaveLength(1);
    await call('PATCH', `/api/issues/${json.id}`, { status: 'open' });
    one = (await call('GET', `/api/issues/${json.id}`)).json;
    expect(one.issue.resolved_at).toBeNull();
    // Nothing changed → nothing logged.
    expect((await call('PATCH', `/api/issues/${json.id}`, { status: 'open', externalCaseId: 'CASE-9' })).json.changed).toEqual([]);
  });

  it('overdue follow-ups show as an amber banner and in the due filter', async () => {
    const { json } = await call('POST', '/api/issues', { title: 'Listing suppressed', category: 'listing', followUpAt: new Date(Date.now() - 60_000).toISOString() });
    await call('POST', '/api/issues', { title: 'Later', followUpAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect((await call('GET', '/api/issues?due=1')).json.issues.map((i: { id: number }) => i.id)).toEqual([json.id]);
    const b = (await call('GET', '/api/alerts/banners')).json.banners;
    expect(b).toContainEqual({ level: 'amber', kind: 'issues_due', message: '1 issue(s) are due for follow-up.', link: '/issues?due=1' });
  });

  it('validates input and permissions', async () => {
    expect((await call('POST', '/api/issues', { title: '' })).status).toBe(400);
    expect((await call('POST', '/api/issues', { title: 'x', category: 'nope' })).status).toBe(400);
    expect((await call('POST', '/api/issues', { title: 'x', orderId: 999 })).status).toBe(400);
    expect((await call('POST', '/api/issues', { title: 'x', followUpAt: 'tomorrow' })).status).toBe(400);
    expect((await call('GET', '/api/issues/999')).status).toBe(404);
    // Packers can see issues but not raise or change them.
    expect((await call('GET', '/api/issues', undefined, 'packer')).status).toBe(200);
    expect((await call('POST', '/api/issues', { title: 'x' }, 'packer')).status).toBe(403);
    const { json } = await call('POST', '/api/issues', { title: 'note me' });
    expect((await call('POST', `/api/issues/${json.id}/notes`, { body: 'hi' }, 'packer')).status).toBe(403);
    expect((await call('POST', `/api/issues/${json.id}/notes`, { body: 'hi' }, 'manager')).status).toBe(201);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'issue.create'").get()).toEqual({ n: 1 });
  });

  it('follow-up dates: a plain date means the end of that day in India', () => {
    expect(followUpIso('2026-12-09')).toBe('2026-12-09T18:29:59.000Z');
    expect(followUpIso('')).toBeNull();
  });
});
