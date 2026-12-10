// Listing sync (Amazon track A2): a full snapshot of the channel's listings and their issues per account.
// Read-only; runs in dry run too. Daily (with the health check) and on demand from the Listings page.
import type { Env } from '../env';
import { audit, nowIso, runBatches } from '../lib/util';
import { fetchAmazonListings, type NormalizedListing } from '../integrations/amazon-listings';
import type { AccountRow } from '../integrations/health';
import { ChannelApiError } from '../integrations/http';
import { fetchShopifyListings } from '../integrations/shopify';

export const LISTING_SYNC_PLATFORMS = ['amazon', 'shopify'] as const;

export interface ListingSyncResult {
  accountId: number;
  ok: boolean;
  error?: string;
  /** setup: fix the account in the hub (400); channel: the marketplace refused or failed (502). */
  errorKind?: 'setup' | 'channel';
  listings?: number;
  issues?: number;
  suppressed?: number;
  complete?: boolean;
}

/** Master SKU suggestion for a channel SKU: same code (1.0), or same code ignoring case and - _ / . spaces (0.9). */
export function suggestMaster(channelSku: string, masters: Map<string, string>): { sku: string; score: number } | null {
  if (masters.has(channelSku)) return { sku: channelSku, score: 1 };
  const k = loose(channelSku);
  const hit = masters.get(`~${k}`);
  return hit ? { sku: hit, score: 0.9 } : null;
}
const loose = (s: string) => s.toUpperCase().replace(/[\s\-_/.]+/g, '');

/** IST calendar month, the period key of channel_sync_stats. */
export function istPeriod(d = new Date()): string {
  return new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 7);
}

export async function storeListings(db: D1Database, accountId: number, listings: NormalizedListing[], complete: boolean, at = nowIso()) {
  const masterRows = await db.prepare('SELECT sku FROM master_skus WHERE active = 1').all<{ sku: string }>();
  const masters = new Map<string, string>();
  for (const { sku } of masterRows.results) {
    masters.set(sku, sku);
    if (!masters.has(`~${loose(sku)}`)) masters.set(`~${loose(sku)}`, sku);
  }
  const stmts: D1PreparedStatement[] = [db.prepare('DELETE FROM channel_listing_issues WHERE channel_account_id = ?').bind(accountId)];
  for (const l of listings) {
    const s = suggestMaster(l.channelSku, masters);
    const errors = l.issues.filter((i) => i.severity === 'ERROR').length;
    const warnings = l.issues.filter((i) => i.severity === 'WARNING').length;
    stmts.push(
      db
        .prepare(
          `INSERT INTO channel_listings_cache (channel_account_id, channel_sku, title, price_paise, status, suggested_master_sku, match_score, fetched_at,
             asin, product_type, fulfillment_channel, quantity, suppressed, error_count, warning_count, image_url, channel_updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (channel_account_id, channel_sku) DO UPDATE SET title = excluded.title, price_paise = excluded.price_paise, status = excluded.status,
             suggested_master_sku = excluded.suggested_master_sku, match_score = excluded.match_score, fetched_at = excluded.fetched_at, asin = excluded.asin,
             product_type = excluded.product_type, fulfillment_channel = excluded.fulfillment_channel, quantity = excluded.quantity, suppressed = excluded.suppressed,
             error_count = excluded.error_count, warning_count = excluded.warning_count, image_url = excluded.image_url, channel_updated_at = excluded.channel_updated_at`,
        )
        .bind(accountId, l.channelSku, l.title, l.pricePaise, l.status, s?.sku ?? null, s?.score ?? null, at, l.asin, l.productType, l.fulfillmentChannel, l.quantity, l.suppressed ? 1 : 0, errors, warnings, l.imageUrl, l.channelUpdatedAt),
    );
    for (const i of l.issues) {
      stmts.push(
        db
          .prepare('INSERT INTO channel_listing_issues (channel_account_id, channel_sku, code, severity, message, categories, attribute_names, enforcement, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(accountId, l.channelSku, i.code.slice(0, 100), i.severity, i.message.slice(0, 2000), i.categories.join(',') || null, i.attributeNames.join(',') || null, i.enforcement, at),
      );
    }
  }
  // Listings that disappeared from the channel: only when every page was read.
  if (complete) stmts.push(db.prepare('DELETE FROM channel_listings_cache WHERE channel_account_id = ? AND fetched_at < ?').bind(accountId, at));
  await runBatches(db, stmts);

  const counts = await db
    .prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN cl.channel_sku IS NOT NULL THEN 1 ELSE 0 END), 0) AS mapped
         FROM channel_listings_cache c LEFT JOIN channel_listings cl ON cl.channel_account_id = c.channel_account_id AND cl.channel_sku = c.channel_sku
        WHERE c.channel_account_id = ?`,
    )
    .bind(accountId)
    .first<{ total: number; mapped: number }>();
  const total = counts?.total ?? 0;
  const mapped = counts?.mapped ?? 0;
  await db
    .prepare(
      `INSERT INTO channel_sync_stats (channel_account_id, period, last_catalog_sync_at, products_on_channel, products_mapped, products_unmapped)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (channel_account_id, period) DO UPDATE SET last_catalog_sync_at = excluded.last_catalog_sync_at,
         products_on_channel = excluded.products_on_channel, products_mapped = excluded.products_mapped, products_unmapped = excluded.products_unmapped`,
    )
    .bind(accountId, istPeriod(new Date(at)), at, total, mapped, total - mapped)
    .run();
  return { total, mapped };
}

export async function syncListings(env: Env, accountId: number, userId: number | null = null): Promise<ListingSyncResult> {
  const account = await env.DB.prepare('SELECT id, platform, tier, display_name, enabled, settings_json FROM channel_accounts WHERE id = ?').bind(accountId).first<AccountRow>();
  if (!account) return { accountId, ok: false, errorKind: 'setup', error: 'Channel account not found' };
  if (!(LISTING_SYNC_PLATFORMS as readonly string[]).includes(account.platform) || account.tier !== 'api') {
    return { accountId, ok: false, errorKind: 'setup', error: `Listing sync is available for Amazon and Shopify API accounts; ${account.platform} comes later.` };
  }
  try {
    const { listings, complete } = account.platform === 'shopify' ? await fetchShopifyListings(env, account) : await fetchAmazonListings(env, account);
    await storeListings(env.DB, accountId, listings, complete);
    const r: ListingSyncResult = {
      accountId,
      ok: true,
      listings: listings.length,
      issues: listings.reduce((n, l) => n + l.issues.length, 0),
      suppressed: listings.filter((l) => l.suppressed).length,
      complete,
    };
    await audit(env.DB, userId, 'listings.sync', 'channel_account', accountId, { ok: true, listings: r.listings, issues: r.issues, suppressed: r.suppressed, complete });
    return r;
  } catch (e) {
    let error = e instanceof ChannelApiError || e instanceof Error ? e.message : String(e);
    if (account.platform === 'amazon' && e instanceof ChannelApiError && (e.status === 401 || e.status === 403)) error += ' Listings need the "Product Listing" role on the app.';
    await audit(env.DB, userId, 'listings.sync', 'channel_account', accountId, { ok: false, error: error.slice(0, 500) });
    const setup = e instanceof ChannelApiError && e.message.startsWith('NOT_CONFIGURED');
    return { accountId, ok: false, errorKind: setup ? 'setup' : 'channel', error };
  }
}

export async function syncAllListings(env: Env): Promise<ListingSyncResult[]> {
  const rows = await env.DB.prepare(
    `SELECT id FROM channel_accounts WHERE enabled = 1 AND tier = 'api' AND platform IN (${LISTING_SYNC_PLATFORMS.map(() => '?').join(',')}) ORDER BY id`,
  )
    .bind(...LISTING_SYNC_PLATFORMS)
    .all<{ id: number }>();
  const out: ListingSyncResult[] = [];
  for (const r of rows.results) out.push(await syncListings(env, r.id));
  return out;
}
