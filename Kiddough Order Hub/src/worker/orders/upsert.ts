// Write normalized orders into D1 (SPEC 6.2): one row per channel order, idempotent, raw payload kept,
// SKU mapping applied from channel_listings, and every new order / status change logged in order_events.
import { sha256Hex } from '../lib/crypto';
import { nowIso, runBatches } from '../lib/util';
import type { NormalizedOrder, OrderStatus } from '../integrations/types';
import { mergeStatus } from './status';

export type EventSource = 'poll' | 'webhook' | 'bridge' | 'import' | 'user' | 'job';
export interface UpsertStats { received: number; created: number; updated: number; statusChanged: number; unmappedItems: number }

const CHUNK = 40;
const qs = (n: number) => Array(n).fill('?').join(',');

export async function upsertOrders(db: D1Database, accountId: number, orders: NormalizedOrder[], source: EventSource): Promise<UpsertStats> {
  const stats: UpsertStats = { received: orders.length, created: 0, updated: 0, statusChanged: 0, unmappedItems: 0 };
  // Same order twice in one batch (e.g. two pages) → keep the last copy.
  const dedup = [...new Map(orders.map((o) => [o.channelOrderId, o])).values()];
  for (let i = 0; i < dedup.length; i += CHUNK) await upsertChunk(db, accountId, dedup.slice(i, i + CHUNK), source, stats);
  return stats;
}

async function upsertChunk(db: D1Database, accountId: number, orders: NormalizedOrder[], source: EventSource, stats: UpsertStats) {
  const ids = orders.map((o) => o.channelOrderId);
  const skus = [...new Set(orders.flatMap((o) => o.items.map((it) => it.channelSku)))];
  const [existingRes, listingRes] = await db.batch([
    db.prepare(`SELECT id, channel_order_id, status, channel_status FROM orders WHERE channel_account_id = ? AND channel_order_id IN (${qs(ids.length)})`).bind(accountId, ...ids),
    skus.length
      ? db.prepare(`SELECT channel_sku, master_sku FROM channel_listings WHERE channel_account_id = ? AND channel_sku IN (${qs(skus.length)})`).bind(accountId, ...skus)
      : db.prepare('SELECT NULL AS channel_sku, NULL AS master_sku WHERE 0'),
  ]);
  const existing = new Map((existingRes.results as { id: number; channel_order_id: string; status: OrderStatus; channel_status: string | null }[]).map((r) => [r.channel_order_id, r]));
  const mapping = new Map((listingRes.results as { channel_sku: string; master_sku: string }[]).map((r) => [r.channel_sku, r.master_sku]));

  const orderIds = [...existing.values()].map((e) => e.id);
  const itemRows = new Map<string, number>(); // `${orderId}|${channelItemId}` → order_items.id
  const shipRows = new Map<string, number>();
  if (orderIds.length) {
    const [it, sh] = await db.batch([
      db.prepare(`SELECT id, order_id, channel_item_id FROM order_items WHERE order_id IN (${qs(orderIds.length)})`).bind(...orderIds),
      db.prepare(`SELECT id, order_id, channel_shipment_id FROM shipments WHERE order_id IN (${qs(orderIds.length)})`).bind(...orderIds),
    ]);
    for (const r of it.results as { id: number; order_id: number; channel_item_id: string }[]) itemRows.set(`${r.order_id}|${r.channel_item_id}`, r.id);
    for (const r of sh.results as { id: number; order_id: number; channel_shipment_id: string }[]) shipRows.set(`${r.order_id}|${r.channel_shipment_id}`, r.id);
  }

  const now = nowIso();
  const stmts: D1PreparedStatement[] = [];
  const orderIdSql = '(SELECT id FROM orders WHERE channel_account_id = ? AND channel_order_id = ?)';
  for (const o of orders) {
    const prev = existing.get(o.channelOrderId);
    const status = mergeStatus(prev?.status, o.status);
    const rawJson = JSON.stringify(o.raw);
    stmts.push(
      db
        .prepare(
          `INSERT INTO orders (channel_account_id, channel_order_id, order_type, order_date, dispatch_by, fulfillment_type, payment_mode, status, channel_status,
             buyer_name, buyer_phone, buyer_gstin, ship_address_json, ship_state, ship_pincode, total_paise, raw_json, delivered_at, created_at, updated_at)
           VALUES (?, ?, 'marketplace', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (channel_account_id, channel_order_id) DO UPDATE SET
             order_date = excluded.order_date,
             dispatch_by = excluded.dispatch_by,
             fulfillment_type = excluded.fulfillment_type,
             payment_mode = COALESCE(excluded.payment_mode, orders.payment_mode),
             status = excluded.status,
             channel_status = excluded.channel_status,
             -- once PII has been purged (SPEC 7.1 retention) it is never written back
             buyer_name = CASE WHEN orders.pii_purged_at IS NULL THEN COALESCE(excluded.buyer_name, orders.buyer_name) ELSE orders.buyer_name END,
             buyer_phone = CASE WHEN orders.pii_purged_at IS NULL THEN COALESCE(excluded.buyer_phone, orders.buyer_phone) ELSE orders.buyer_phone END,
             buyer_gstin = COALESCE(excluded.buyer_gstin, orders.buyer_gstin),
             ship_address_json = CASE WHEN orders.pii_purged_at IS NULL THEN COALESCE(excluded.ship_address_json, orders.ship_address_json) ELSE orders.ship_address_json END,
             ship_state = COALESCE(excluded.ship_state, orders.ship_state),
             ship_pincode = COALESCE(excluded.ship_pincode, orders.ship_pincode),
             total_paise = excluded.total_paise,
             raw_json = CASE WHEN orders.pii_purged_at IS NULL THEN excluded.raw_json ELSE orders.raw_json END,
             delivered_at = COALESCE(orders.delivered_at, excluded.delivered_at),
             updated_at = excluded.updated_at`,
        )
        .bind(
          accountId, o.channelOrderId, o.orderDate, o.dispatchBy, o.fulfillmentType, o.paymentMode, status, o.channelStatus,
          o.buyer?.name ?? null, o.buyer?.phone ?? null, o.buyer?.gstin ?? null, o.shipAddress ? JSON.stringify(o.shipAddress) : null,
          o.shipState ?? null, o.shipPincode ?? null, o.totalPaise, rawJson, status === 'DELIVERED' ? now : null, now, now,
        ),
    );

    for (const it of o.items) {
      const master = mapping.get(it.channelSku) ?? null;
      if (!master) stats.unmappedItems++;
      const rowId = prev ? itemRows.get(`${prev.id}|${it.channelItemId}`) : undefined;
      if (rowId) {
        stmts.push(
          db
            .prepare('UPDATE order_items SET channel_sku = ?, qty = ?, unit_price_paise = ?, tax_paise = ?, status = ?, master_sku = COALESCE(?, master_sku) WHERE id = ?')
            .bind(it.channelSku, it.qty, it.unitPricePaise, it.taxPaise, it.status ?? null, master, rowId),
        );
      } else {
        stmts.push(
          db
            .prepare(`INSERT INTO order_items (order_id, channel_item_id, channel_sku, master_sku, qty, unit_price_paise, tax_paise, status) VALUES (${orderIdSql}, ?, ?, ?, ?, ?, ?, ?)`)
            .bind(accountId, o.channelOrderId, it.channelItemId, it.channelSku, master, it.qty, it.unitPricePaise, it.taxPaise, it.status ?? null),
        );
      }
    }

    for (const s of o.shipments ?? []) {
      const rowId = prev ? shipRows.get(`${prev.id}|${s.channelShipmentId}`) : undefined;
      if (rowId) {
        // Only channel-driven fields; AWB/label/packing fields belong to later phases.
        stmts.push(
          db
            .prepare("UPDATE shipments SET status = ?, delivered_at = CASE WHEN ? = 'DELIVERED' THEN COALESCE(delivered_at, ?) ELSE delivered_at END WHERE id = ?")
            .bind(s.status, s.status, now, rowId),
        );
      } else {
        stmts.push(
          db
            .prepare(`INSERT INTO shipments (order_id, channel_shipment_id, status) VALUES (${orderIdSql}, ?, ?)`)
            .bind(accountId, o.channelOrderId, s.channelShipmentId, s.status),
        );
      }
    }

    const statusChanged = !prev || prev.status !== status;
    const channelChanged = !prev || prev.channel_status !== o.channelStatus;
    if (statusChanged || channelChanged) {
      stmts.push(
        db
          .prepare(`INSERT INTO order_events (order_id, source, old_status, new_status, details_json, created_at) VALUES (${orderIdSql}, ?, ?, ?, ?, ?)`)
          .bind(
            accountId, o.channelOrderId, source, prev?.status ?? null, status,
            JSON.stringify({ channelStatus: o.channelStatus, previousChannelStatus: prev?.channel_status ?? null, payloadHash: (await sha256Hex(rawJson)).slice(0, 16), created: !prev }),
            now,
          ),
      );
    }
    if (!prev) stats.created++;
    else stats.updated++;
    if (prev && prev.status !== status) stats.statusChanged++;
  }
  // Orders before their items: runBatches keeps statement order, and each D1 batch is atomic.
  await runBatches(db, stmts, 100);
}

/** Fill every still-unmapped order item from the channel listing mappings (after a bulk mapping import). */
export async function applyAllMappingsToOrders(db: D1Database): Promise<number> {
  const match = `FROM channel_listings l JOIN orders o ON o.channel_account_id = l.channel_account_id
                 WHERE o.id = order_items.order_id AND l.channel_sku = order_items.channel_sku AND l.master_sku IS NOT NULL`;
  const r = await db.prepare(`UPDATE order_items SET master_sku = (SELECT l.master_sku ${match} LIMIT 1) WHERE master_sku IS NULL AND EXISTS (SELECT 1 ${match})`).run();
  return r.meta.changes ?? 0;
}

/** Apply a (new) channel listing mapping to order items that are still unmapped. */
export async function applyMappingToOrders(db: D1Database, accountId: number, channelSku: string, masterSku: string): Promise<number> {
  const r = await db
    .prepare('UPDATE order_items SET master_sku = ? WHERE master_sku IS NULL AND channel_sku = ? AND order_id IN (SELECT id FROM orders WHERE channel_account_id = ?)')
    .bind(masterSku, channelSku, accountId)
    .run();
  return r.meta.changes ?? 0;
}
