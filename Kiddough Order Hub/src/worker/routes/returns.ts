// Returns page API (Amazon track A3).
import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { badRequest, intParam, parseJson, readBody } from '../lib/util';
import { syncReturns } from '../returns/sync';

export const returnRoutes = new Hono<AppEnv>();
returnRoutes.use('*', requirePerm('orders.view'));

returnRoutes.get('/', async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const binds: unknown[] = [];
  if (q.kind === 'MFN' || q.kind === 'FBA') {
    where.push('r.channel_return_id LIKE ?');
    binds.push(`%:${q.kind}:%`);
  } else if (q.kind) throw badRequest('kind must be MFN or FBA');
  if (q.orderId) {
    where.push('r.order_id = ?');
    binds.push(intParam(q.orderId, 0, 1));
  }
  if (q.unmatched === '1') where.push('r.order_id IS NULL');
  if (q.q?.trim()) {
    const like = `%${q.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where.push("(r.channel_return_id LIKE ? ESCAPE '\\' OR r.return_awb LIKE ? ESCAPE '\\' OR r.expected_items_json LIKE ? ESCAPE '\\')");
    binds.push(like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = intParam(q.limit, 50, 1, 200);
  const offset = intParam(q.offset, 0, 0);
  const from = `FROM returns r LEFT JOIN orders o ON o.id = r.order_id LEFT JOIN channel_accounts ca ON ca.id = o.channel_account_id`;
  const [rows, total, counts, accounts] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT r.id, r.order_id, r.source, r.channel_return_id, r.return_awb, r.status, r.expected_items_json, r.created_at,
              o.channel_order_id, o.status AS order_status, ca.display_name AS account_name, ca.platform,
              (SELECT GROUP_CONCAT(COALESCE(ri.master_sku, '?'), ', ') FROM return_items ri WHERE ri.return_id = r.id) AS master_skus
         ${from} ${w} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`,
    ).bind(...binds, limit, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n ${from} ${w}`).bind(...binds),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS all_n,
              COALESCE(SUM(CASE WHEN channel_return_id LIKE '%:MFN:%' THEN 1 ELSE 0 END), 0) AS mfn,
              COALESCE(SUM(CASE WHEN channel_return_id LIKE '%:FBA:%' THEN 1 ELSE 0 END), 0) AS fba,
              COALESCE(SUM(CASE WHEN order_id IS NULL THEN 1 ELSE 0 END), 0) AS unmatched
         FROM returns`,
    ),
    c.env.DB.prepare(
      `SELECT ca.id, ca.display_name, ca.platform,
              (SELECT a.details_json FROM audit_log a WHERE a.action = 'returns.sync' AND a.entity = 'channel_account' AND a.entity_id = ca.id ORDER BY a.id DESC LIMIT 1) AS last_result,
              (SELECT a.created_at FROM audit_log a WHERE a.action = 'returns.sync' AND a.entity = 'channel_account' AND a.entity_id = ca.id ORDER BY a.id DESC LIMIT 1) AS last_sync_at
         FROM channel_accounts ca WHERE ca.platform = 'amazon' AND ca.tier = 'api' ORDER BY ca.display_name, ca.id`,
    ),
  ]);
  const c0 = counts.results[0] as Record<string, number>;
  return c.json({
    returns: (rows.results as { expected_items_json: string | null }[]).map(({ expected_items_json, ...r }) => ({ ...r, details: parseJson(expected_items_json, {}) })),
    total: (total.results[0] as { n: number }).n,
    counts: { all: c0.all_n, MFN: c0.mfn, FBA: c0.fba, unmatched: c0.unmatched },
    accounts: (accounts.results as { last_result: string | null }[]).map((a) => ({ ...a, last_result: parseJson(a.last_result, null) })),
  });
});

returnRoutes.post('/sync', requirePerm('returns.manage'), async (c) => {
  const b = await readBody<{ accountId?: number }>(c);
  const accountId = Number(b.accountId);
  if (!Number.isInteger(accountId) || accountId <= 0) throw badRequest('accountId is required');
  const r = await syncReturns(c.env, accountId, c.get('user').id);
  return c.json(r, r.ok ? 200 : r.errorKind === 'setup' ? 400 : 502);
});
