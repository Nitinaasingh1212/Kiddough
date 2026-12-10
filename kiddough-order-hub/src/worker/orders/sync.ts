// Pull sync per channel account (SPEC 5.4): cron every 10 minutes + "Sync now". Read-only, so it runs in dry run too.
// Safe to re-run: the cursor only moves forward after the orders are stored, and upserts are idempotent.
//
// channel_accounts.last_sync_status values: 'running' | 'ok' | 'not_configured' | 'error: <message>'.
// (Sync errors are kept apart from last_error, which belongs to the health check.)
import type { Env } from '../env';
import { tierDef } from '../../shared/platforms';
import { parseJson, nowIso } from '../lib/util';
import { getSetting } from '../routes/settings';
import { fetchAmazonOrders, initialAmazonCursor, type AmazonCursor } from '../integrations/amazon';
import { fetchFlipkartShipments, normalizeFlipkartShipments } from '../integrations/flipkart';
import { fetchShopifyOrders, initialShopifyCursor, type ShopifyCursor } from '../integrations/shopify';
import type { AccountRow } from '../integrations/health';
import { redact } from '../integrations/http';
import { getCredentials, redactCredentials } from '../integrations/secrets';
import { OPEN_STATUSES } from './status';
import { reconcileOrderStock } from '../inventory/ledger';
import { upsertOrders, type EventSource, type UpsertStats } from './upsert';

export const SYNC_PLATFORMS = ['amazon', 'flipkart', 'shopify'] as const;
const LOCK_MINUTES = 5;

interface SyncAccountRow extends AccountRow {
  sync_cursor: string | null;
}

export interface SyncResult {
  accountId: number;
  account: string;
  ok: boolean;
  skipped?: string;
  error?: string;
  stats?: UpsertStats;
  more?: boolean;
  calls?: number;
}

export function syncSkipReason(a: { enabled: number; tier: string; platform: string }): string | null {
  if (!a.enabled) return 'Account is disabled';
  if (a.tier !== 'api') return `Tier "${a.tier}" does not sync by API (use Import)`;
  if (!(SYNC_PLATFORMS as readonly string[]).includes(a.platform)) return `Order sync for ${a.platform} is not built yet`;
  return null;
}

export async function syncAccount(env: Env, accountId: number, source: EventSource = 'poll'): Promise<SyncResult> {
  const a = await env.DB.prepare('SELECT id, platform, tier, display_name, enabled, settings_json, sync_cursor FROM channel_accounts WHERE id = ?').bind(accountId).first<SyncAccountRow>();
  if (!a) return { accountId, account: '?', ok: false, error: 'Account not found' };
  const base = { accountId, account: a.display_name };
  const skip = syncSkipReason(a);
  if (skip) return { ...base, ok: true, skipped: skip };

  // Lease so the cron and a manual "Sync now" never run the same account at once.
  const now = nowIso();
  const lease = await env.DB.prepare(
    "UPDATE channel_accounts SET last_sync_status = 'running', last_sync_at = ? WHERE id = ? AND (last_sync_status IS NULL OR last_sync_status <> 'running' OR last_sync_at < ?)",
  )
    .bind(now, accountId, new Date(Date.now() - LOCK_MINUTES * 60_000).toISOString())
    .run();
  if (!lease.meta.changes) return { ...base, ok: true, skipped: 'A sync for this account is already running' };

  try {
    let stats: UpsertStats;
    let cursor: unknown;
    let more = false;
    let calls = 0;
    if (a.platform === 'amazon') {
      const days = await getSetting<number>(env.DB, 'integrations.initial_sync_days');
      const start = parseJson<AmazonCursor | null>(a.sync_cursor, null) ?? initialAmazonCursor(days);
      const r = await fetchAmazonOrders(env, a, start);
      stats = await upsertOrders(env.DB, a.id, r.orders, source);
      cursor = r.next;
      more = r.more;
      calls = r.pages;
    } else if (a.platform === 'shopify') {
      const days = await getSetting<number>(env.DB, 'integrations.initial_sync_days');
      const start = parseJson<ShopifyCursor | null>(a.sync_cursor, null) ?? initialShopifyCursor(days);
      const r = await fetchShopifyOrders(env, a, start);
      stats = await upsertOrders(env.DB, a.id, r.orders, source);
      cursor = r.next;
      more = r.more;
      calls = r.pages;
      if (r.piiMissing) console.warn(JSON.stringify({ sync: a.id, platform: 'shopify', note: 'protected customer data not granted: buyer name/address not fetched' }));
    } else {
      const open = await env.DB.prepare(
        `SELECT s.channel_shipment_id FROM shipments s JOIN orders o ON o.id = s.order_id
         WHERE o.channel_account_id = ? AND s.status <> 'CANCELLED' AND s.channel_shipment_id IS NOT NULL AND o.status IN (${OPEN_STATUSES.map(() => '?').join(',')})`,
      )
        .bind(a.id, ...OPEN_STATUSES)
        .all<{ channel_shipment_id: string }>();
      const knownOf = async (ids: string[]) => {
        const known = new Set<string>();
        for (let i = 0; i < ids.length; i += 90) {
          const chunk = ids.slice(i, i + 90);
          const r = await env.DB.prepare(
            `SELECT s.channel_shipment_id FROM shipments s JOIN orders o ON o.id = s.order_id WHERE o.channel_account_id = ? AND s.channel_shipment_id IN (${chunk.map(() => '?').join(',')})`,
          )
            .bind(a.id, ...chunk)
            .all<{ channel_shipment_id: string }>();
          for (const x of r.results) known.add(x.channel_shipment_id);
        }
        return known;
      };
      const r = await fetchFlipkartShipments(env, a, knownOf, open.results.map((x) => x.channel_shipment_id));
      const previous = await storedRaw(env.DB, a.id, [...new Set(r.shipments.map((s) => s.orderId ?? s.orderItems?.find((i) => i.orderId)?.orderId).filter((x): x is string => !!x))]);
      stats = await upsertOrders(env.DB, a.id, normalizeFlipkartShipments(r.shipments, previous), source);
      cursor = { lastRunAt: now, shipments: r.shipments.length, complete: r.complete };
      more = !r.complete;
      calls = r.calls;
    }
    await env.DB.prepare("UPDATE channel_accounts SET sync_cursor = ?, last_sync_status = 'ok', updated_at = ? WHERE id = ?").bind(JSON.stringify(cursor), nowIso(), a.id).run();
    // Stock: reserve / consume / release for the orders this run touched (runs under this account's sync lease).
    try {
      const touched = await env.DB.prepare('SELECT id FROM orders WHERE channel_account_id = ? AND updated_at >= ?').bind(a.id, now).all<{ id: number }>();
      if (touched.results.length) await reconcileOrderStock(env.DB, { orderIds: touched.results.map((x) => x.id) });
    } catch (e) {
      console.error(JSON.stringify({ sync: a.id, stock: (e as Error).message }));
    }
    console.log(JSON.stringify({ sync: a.id, platform: a.platform, ...stats, more, calls }));
    return { ...base, ok: true, stats, more, calls };
  } catch (e) {
    const keys = (tierDef(a.platform, a.tier)?.credentials ?? []).map((f) => f.key);
    const creds = await getCredentials(env, a.id, keys).catch(() => ({}));
    const msg = redactCredentials(redact((e as Error).message ?? String(e)), creds);
    const notConfigured = msg.startsWith('NOT_CONFIGURED');
    await env.DB.prepare('UPDATE channel_accounts SET last_sync_status = ? WHERE id = ?')
      .bind(notConfigured ? 'not_configured' : `error: ${msg}`.slice(0, 500), a.id)
      .run();
    console.error(JSON.stringify({ sync: a.id, platform: a.platform, error: msg }));
    return { ...base, ok: false, error: notConfigured ? msg.replace(/^NOT_CONFIGURED:\s*/, 'Not configured: ') : msg };
  }
}

async function storedRaw(db: D1Database, accountId: number, orderIds: string[]): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  for (let i = 0; i < orderIds.length; i += 90) {
    const chunk = orderIds.slice(i, i + 90);
    const r = await db
      .prepare(`SELECT channel_order_id, raw_json FROM orders WHERE channel_account_id = ? AND channel_order_id IN (${chunk.map(() => '?').join(',')})`)
      .bind(accountId, ...chunk)
      .all<{ channel_order_id: string; raw_json: string | null }>();
    for (const x of r.results) out.set(x.channel_order_id, parseJson(x.raw_json, null));
  }
  return out;
}

/** Cron: every enabled API account on a platform with order sync. Accounts run one after another. */
export async function syncAllAccounts(env: Env): Promise<SyncResult[]> {
  const rows = await env.DB.prepare(
    `SELECT id FROM channel_accounts WHERE enabled = 1 AND tier = 'api' AND platform IN (${SYNC_PLATFORMS.map(() => '?').join(',')}) ORDER BY id`,
  )
    .bind(...SYNC_PLATFORMS)
    .all<{ id: number }>();
  const out: SyncResult[] = [];
  for (const r of rows.results) out.push(await syncAccount(env, r.id, 'poll'));
  return out;
}
