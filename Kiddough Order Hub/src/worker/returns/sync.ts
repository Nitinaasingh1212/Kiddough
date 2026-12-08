// Returns sync (Amazon track A3): Amazon returns reports → returns / return_items, linked to orders.
//   Self-ship (MFN): GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE  → status EXPECTED (the parcel comes back to us)
//   FBA:             GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA  → status CLOSED (Amazon received it at its warehouse)
// The column headers of these reports could not be read from the official docs when this was written, so columns
// are found by name with several spellings; an unknown layout fails with the list of columns it saw.
// Re-reading the same returns is safe: each return has a stable key in returns.channel_return_id.
import type { Env } from '../env';
import { audit, nowIso } from '../lib/util';
import { fetchLatestReportTexts, parseTsv } from '../integrations/amazon-reports';
import type { AccountRow } from '../integrations/health';
import { ChannelApiError, toIso, toPaise } from '../integrations/http';

export const RETURN_REPORTS = {
  MFN: 'GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE',
  FBA: 'GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA',
} as const;
export type ReturnKind = keyof typeof RETURN_REPORTS;

/** Accepted header spellings per field (compared lower-case without spaces, dashes, underscores). */
const COLS: Record<string, string[]> = {
  orderId: ['orderid', 'amazonorderid'],
  sku: ['sku', 'merchantsku', 'sellersku'],
  asin: ['asin'],
  qty: ['quantity', 'returnquantity', 'qty'],
  reason: ['reason', 'returnreason'],
  status: ['status', 'returnrequeststatus', 'returnstatus'],
  returnDate: ['returndate', 'returnrequestdate', 'returnrequestdatetime'],
  returnId: ['returnrequestid', 'rmaid', 'amazonrmaid', 'licenseplatenumber'],
  trackingId: ['trackingid', 'returntrackingid', 'trackingnumber'],
  carrier: ['returncarrier', 'carrier', 'carriername'],
  disposition: ['detaileddisposition', 'disposition'],
  comments: ['customercomments', 'customercomment'],
  productName: ['productname', 'itemname'],
  refund: ['refundedamount', 'refundamount'],
  deliveredAt: ['returndeliverydate'],
};
const key = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface NormalizedReturn {
  kind: ReturnKind;
  key: string;
  channelOrderId: string;
  sku: string | null;
  asin: string | null;
  qty: number;
  reason: string | null;
  channelStatus: string | null;
  returnDate: string | null;
  trackingId: string | null;
  carrier: string | null;
  disposition: string | null;
  comments: string | null;
  productName: string | null;
  refundPaise: number | null;
  deliveredAt: string | null;
}

export function normalizeReturnReport(text: string, kind: ReturnKind): NormalizedReturn[] {
  const { headers, rows } = parseTsv(text);
  if (!headers.length) return [];
  const idx = new Map(headers.map((h) => [key(h), h]));
  const col = (f: string) => COLS[f].map((a) => idx.get(a)).find(Boolean);
  const orderCol = col('orderId');
  if (!orderCol) throw new ChannelApiError(`Unexpected ${RETURN_REPORTS[kind]} layout: no order id column (columns: ${headers.join(', ').slice(0, 400)})`, 0, false);
  const get = (r: Record<string, string>, f: string) => {
    const c = col(f);
    const v = c ? r[c] : '';
    return v ? v : null;
  };
  const out: NormalizedReturn[] = [];
  for (const r of rows) {
    const channelOrderId = r[orderCol];
    if (!channelOrderId) continue;
    const sku = get(r, 'sku');
    const returnDate = toIso(get(r, 'returnDate') ?? '');
    const id = get(r, 'returnId');
    const qty = Number(get(r, 'qty') ?? 1);
    const refund = get(r, 'refund');
    out.push({
      kind,
      key: `${kind}:${id ?? `${channelOrderId}|${sku ?? ''}|${(returnDate ?? get(r, 'returnDate') ?? '').slice(0, 10)}`}`,
      channelOrderId,
      sku,
      asin: get(r, 'asin'),
      qty: Number.isInteger(qty) && qty > 0 ? qty : 1,
      reason: get(r, 'reason'),
      channelStatus: get(r, 'status'),
      returnDate,
      trackingId: get(r, 'trackingId'),
      carrier: get(r, 'carrier'),
      disposition: get(r, 'disposition'),
      comments: get(r, 'comments')?.slice(0, 500) ?? null,
      productName: get(r, 'productName')?.slice(0, 300) ?? null,
      refundPaise: refund ? toPaise(refund) : null,
      deliveredAt: toIso(get(r, 'deliveredAt') ?? ''),
    });
  }
  return out;
}

const RETURNABLE = ['DISPATCHED', 'HANDED_OVER', 'DELIVERED'];

export async function storeReturns(db: D1Database, accountId: number, list: NormalizedReturn[]) {
  const stats = { created: 0, updated: 0, ordersUpdated: 0, unmatched: 0 };
  const now = nowIso();
  for (const r of list) {
    const channelReturnId = `A${accountId}:${r.key}`.slice(0, 250);
    const order = await db
      .prepare('SELECT id, status FROM orders WHERE channel_account_id = ? AND channel_order_id = ?')
      .bind(accountId, r.channelOrderId)
      .first<{ id: number; status: string }>();
    if (!order) stats.unmatched++;
    const map = r.sku
      ? await db.prepare('SELECT master_sku FROM channel_listings WHERE channel_account_id = ? AND channel_sku = ?').bind(accountId, r.sku).first<{ master_sku: string }>()
      : null;
    const details = JSON.stringify({ accountId, ...r, masterSku: map?.master_sku ?? null });
    const existing = await db.prepare('SELECT id, order_id FROM returns WHERE channel_return_id = ?').bind(channelReturnId).first<{ id: number; order_id: number | null }>();
    if (existing) {
      await db
        .prepare('UPDATE returns SET expected_items_json = ?, return_awb = COALESCE(?, return_awb), order_id = COALESCE(order_id, ?) WHERE id = ?')
        .bind(details, r.trackingId, order?.id ?? null, existing.id)
        .run();
      stats.updated++;
    } else {
      const res = await db
        .prepare("INSERT INTO returns (order_id, source, channel_return_id, return_awb, status, expected_items_json, created_at) VALUES (?, 'customer', ?, ?, ?, ?, ?)")
        .bind(order?.id ?? null, channelReturnId, r.trackingId, r.kind === 'FBA' ? 'CLOSED' : 'EXPECTED', details, now)
        .run();
      await db.prepare('INSERT INTO return_items (return_id, master_sku, qty) VALUES (?, ?, ?)').bind(Number(res.meta.last_row_id), map?.master_sku ?? null, r.qty).run();
      stats.created++;
    }
    // Returns always apply to the order (SPEC: channel cancellations and returns are never blocked by "no going back").
    if (order && RETURNABLE.includes(order.status)) {
      const next = r.kind === 'FBA' ? 'RETURNED' : 'RETURN_REQUESTED';
      await db.batch([
        db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').bind(next, now, order.id),
        db
          .prepare("INSERT INTO order_events (order_id, source, old_status, new_status, details_json, created_at) VALUES (?, 'poll', ?, ?, ?, ?)")
          .bind(order.id, order.status, next, JSON.stringify({ channelStatus: r.channelStatus ?? 'Return', reason: r.reason, report: r.kind }), now),
      ]);
      stats.ordersUpdated++;
    }
  }
  return stats;
}

export interface ReturnSyncResult {
  accountId: number;
  ok: boolean;
  errorKind?: 'setup' | 'channel';
  error?: string;
  reports: { kind: ReturnKind; ok: boolean; error?: string; rows?: number; pending?: boolean }[];
  created?: number;
  updated?: number;
  ordersUpdated?: number;
  unmatched?: number;
}

export async function syncReturns(env: Env, accountId: number, userId: number | null = null, opts: { waitMs?: number; days?: number } = {}): Promise<ReturnSyncResult> {
  const account = await env.DB.prepare('SELECT id, platform, tier, display_name, enabled, settings_json FROM channel_accounts WHERE id = ?').bind(accountId).first<AccountRow>();
  if (!account) return { accountId, ok: false, errorKind: 'setup', error: 'Channel account not found', reports: [] };
  if (account.platform !== 'amazon' || account.tier !== 'api') return { accountId, ok: false, errorKind: 'setup', error: `Returns sync is available for Amazon API accounts first; ${account.platform} comes later.`, reports: [] };
  const to = new Date(Date.now() - 2 * 60_000).toISOString();
  const from = new Date(Date.now() - (opts.days ?? 30) * 86_400_000).toISOString();
  const result: ReturnSyncResult = { accountId, ok: true, reports: [], created: 0, updated: 0, ordersUpdated: 0, unmatched: 0 };
  for (const kind of Object.keys(RETURN_REPORTS) as ReturnKind[]) {
    try {
      const { texts, pending } = await fetchLatestReportTexts(env, account, RETURN_REPORTS[kind], { from, to }, { waitMs: opts.waitMs ?? 60_000 });
      const list = texts.flatMap((t) => normalizeReturnReport(t, kind));
      const s = await storeReturns(env.DB, accountId, list);
      for (const k of ['created', 'updated', 'ordersUpdated', 'unmatched'] as const) result[k] = (result[k] ?? 0) + s[k];
      result.reports.push({ kind, ok: true, rows: list.length, pending: !!pending });
    } catch (e) {
      let error = e instanceof Error ? e.message : String(e);
      if (e instanceof ChannelApiError && (e.status === 401 || e.status === 403)) error += ` The app needs the role that covers ${kind === 'FBA' ? 'FBA reports (Amazon Fulfillment)' : 'returns reports'}.`;
      if (e instanceof ChannelApiError && e.message.startsWith('NOT_CONFIGURED')) result.errorKind = 'setup';
      result.reports.push({ kind, ok: false, error: error.slice(0, 500) });
    }
  }
  // Fine if FBA fails for a seller without FBA; only "both failed" is a failed sync.
  if (result.reports.every((r) => !r.ok)) {
    result.ok = false;
    result.errorKind ??= 'channel';
    result.error = result.reports.map((r) => `${r.kind}: ${r.error}`).join(' | ');
  }
  await audit(env.DB, userId, 'returns.sync', 'channel_account', accountId, { ok: result.ok, reports: result.reports, created: result.created, updated: result.updated, ordersUpdated: result.ordersUpdated, unmatched: result.unmatched });
  return result;
}

export async function syncAllReturns(env: Env, opts: { waitMs?: number } = {}): Promise<ReturnSyncResult[]> {
  const rows = await env.DB.prepare("SELECT id FROM channel_accounts WHERE enabled = 1 AND tier = 'api' AND platform = 'amazon' ORDER BY id").all<{ id: number }>();
  const out: ReturnSyncResult[] = [];
  for (const r of rows.results) out.push(await syncReturns(env, r.id, null, opts));
  return out;
}
