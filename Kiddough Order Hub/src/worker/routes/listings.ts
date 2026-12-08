// Listings page API (Amazon track A2): the channel's listings, their issues and mapping to master SKUs.
import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { badRequest, intParam, parseJson, readBody } from '../lib/util';
import { LISTING_SYNC_PLATFORMS, syncListings } from '../listings/sync';

export const listingRoutes = new Hono<AppEnv>();
listingRoutes.use('*', requirePerm('catalog.view'));

const FILTERS: Record<string, string> = {
  all: '1 = 1',
  issues: '(c.error_count > 0 OR c.warning_count > 0)',
  errors: 'c.error_count > 0',
  suppressed: 'c.suppressed = 1',
  not_buyable: "COALESCE(c.status, '') NOT LIKE '%BUYABLE%'",
  unmapped: 'cl.channel_sku IS NULL',
};

listingRoutes.get('/', async (c) => {
  const q = c.req.query();
  const filter = q.filter ?? 'all';
  if (!FILTERS[filter]) throw badRequest(`filter must be one of: ${Object.keys(FILTERS).join(', ')}`);
  const where = [FILTERS[filter]];
  const binds: unknown[] = [];
  if (q.accountId) {
    where.push('c.channel_account_id = ?');
    binds.push(intParam(q.accountId, 0, 1));
  }
  if (q.q?.trim()) {
    const like = `%${q.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where.push("(c.channel_sku LIKE ? ESCAPE '\\' OR c.asin LIKE ? ESCAPE '\\' OR c.title LIKE ? ESCAPE '\\' OR cl.master_sku LIKE ? ESCAPE '\\')");
    binds.push(like, like, like, like);
  }
  const limit = intParam(q.limit, 50, 1, 200);
  const offset = intParam(q.offset, 0, 0);
  const from = `FROM channel_listings_cache c
    JOIN channel_accounts ca ON ca.id = c.channel_account_id
    LEFT JOIN channel_listings cl ON cl.channel_account_id = c.channel_account_id AND cl.channel_sku = c.channel_sku
    LEFT JOIN master_skus m ON m.sku = cl.master_sku`;
  const accountWhere = q.accountId ? 'WHERE c.channel_account_id = ?' : '';
  const accountBind = q.accountId ? [intParam(q.accountId, 0, 1)] : [];
  const [rows, total, counts, accounts] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT c.*, ca.display_name AS account_name, ca.platform, cl.master_sku, cl.units_per_listing, m.name AS master_name
         ${from} WHERE ${where.join(' AND ')}
        ORDER BY c.suppressed DESC, c.error_count DESC, c.channel_sku, c.channel_account_id LIMIT ? OFFSET ?`,
    ).bind(...binds, limit, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n ${from} WHERE ${where.join(' AND ')}`).bind(...binds),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS all_n,
              COALESCE(SUM(CASE WHEN c.error_count > 0 OR c.warning_count > 0 THEN 1 ELSE 0 END), 0) AS issues,
              COALESCE(SUM(CASE WHEN c.error_count > 0 THEN 1 ELSE 0 END), 0) AS errors,
              COALESCE(SUM(c.suppressed), 0) AS suppressed,
              COALESCE(SUM(CASE WHEN COALESCE(c.status, '') NOT LIKE '%BUYABLE%' THEN 1 ELSE 0 END), 0) AS not_buyable,
              COALESCE(SUM(CASE WHEN cl.channel_sku IS NULL THEN 1 ELSE 0 END), 0) AS unmapped
         ${from} ${accountWhere}`,
    ).bind(...accountBind),
    c.env.DB.prepare(
      `SELECT ca.id, ca.display_name, ca.platform, ca.tier, ca.enabled,
              (SELECT MAX(s.last_catalog_sync_at) FROM channel_sync_stats s WHERE s.channel_account_id = ca.id) AS last_sync_at,
              (SELECT a.details_json FROM audit_log a WHERE a.action = 'listings.sync' AND a.entity = 'channel_account' AND a.entity_id = ca.id ORDER BY a.id DESC LIMIT 1) AS last_result
         FROM channel_accounts ca WHERE ca.platform IN (${LISTING_SYNC_PLATFORMS.map(() => '?').join(',')}) AND ca.tier = 'api' ORDER BY ca.display_name, ca.id`,
    ).bind(...LISTING_SYNC_PLATFORMS),
  ]);
  const c0 = counts.results[0] as Record<string, number>;
  return c.json({
    listings: rows.results,
    total: (total.results[0] as { n: number }).n,
    counts: { all: c0.all_n, issues: c0.issues, errors: c0.errors, suppressed: c0.suppressed, not_buyable: c0.not_buyable, unmapped: c0.unmapped },
    accounts: (accounts.results as { last_result: string | null }[]).map((a) => ({ ...a, last_result: parseJson(a.last_result, null) })),
  });
});

listingRoutes.get('/issues', async (c) => {
  const accountId = intParam(c.req.query('accountId'), 0, 1);
  const sku = c.req.query('sku') ?? '';
  if (!accountId || !sku) throw badRequest('accountId and sku are required');
  const r = await c.env.DB.prepare(
    `SELECT id, code, severity, message, categories, attribute_names, enforcement, fetched_at FROM channel_listing_issues
      WHERE channel_account_id = ? AND channel_sku = ? ORDER BY CASE severity WHEN 'ERROR' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END, id`,
  )
    .bind(accountId, sku)
    .all();
  return c.json({ issues: r.results });
});

listingRoutes.post('/sync', requirePerm('catalog.edit'), async (c) => {
  const b = await readBody<{ accountId?: number }>(c);
  const accountId = Number(b.accountId);
  if (!Number.isInteger(accountId) || accountId <= 0) throw badRequest('accountId is required');
  const r = await syncListings(c.env, accountId, c.get('user').id);
  return c.json(r, r.ok ? 200 : r.errorKind === 'setup' ? 400 : 502);
});

/** Banner count: suppressed listings on enabled accounts (buyers cannot see them). */
export async function suppressedListingCount(db: D1Database): Promise<number> {
  const r = await db
    .prepare('SELECT COUNT(*) AS n FROM channel_listings_cache c JOIN channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.enabled = 1 AND c.suppressed = 1')
    .first<{ n: number }>();
  return r?.n ?? 0;
}
