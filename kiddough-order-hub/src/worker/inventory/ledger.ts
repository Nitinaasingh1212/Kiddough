// Stock ledger (SPEC 5.5 / Phase 5). stock_movements is the truth for on-hand stock; order_stock is the truth for
// what open orders hold. stock_levels is a cache: every write recomputes the touched (SKU, location) rows from those
// two tables instead of adding to them, so a repeated or concurrent run (the Hostinger server and a laptop share one
// database) can never count stock twice.
//
// Order → stock rules (reconcileOrderStock):
//   open order (NEW … READY_TO_DISPATCH, ON_HOLD, ERROR)        → reserved
//   handed over / dispatched / delivered / return states          → consumed: one 'sale' movement per SKU, once
//   cancelled before it shipped                                    → reservation released
//   FBA orders                                                     → ignored (Amazon's stock)
// Only orders placed after stock tracking started, or open when it started, are counted.
// Kits/packs are expanded to their components; a listing's "units per listing" multiplies the quantity.
import { nowIso, runBatches } from '../lib/util';
import { getSetting } from '../routes/settings';
import { OPEN_STATUSES } from '../orders/status';

export const START_KEY = 'inventory.start_at';
const CONSUMED_STATUSES = ['HANDED_OVER', 'DISPATCHED', 'DELIVERED', 'RETURN_REQUESTED', 'RETURNED'];

export type MoveReason = 'sale' | 'return_restock' | 'grn' | 'adjustment' | 'damaged' | 'transfer_in' | 'transfer_out';

const qs = (n: number) => Array(n).fill('?').join(',');

export async function trackingStart(db: D1Database): Promise<string | null> {
  const v = await getSetting<string>(db, START_KEY);
  return v && Date.parse(v) ? v : null;
}

export async function defaultLocationId(db: D1Database): Promise<number> {
  const r = await db.prepare("SELECT id FROM locations WHERE type = 'warehouse' AND enabled = 1 ORDER BY id LIMIT 1").first<{ id: number }>();
  if (!r) throw new Error('No enabled warehouse location');
  return r.id;
}

/** Recompute the cached level of each (SKU, location) from the ledger and the order holds. */
export function refreshLevelStmts(db: D1Database, keys: Iterable<string>): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const k of new Set(keys)) {
    const [sku, loc] = splitKey(k);
    out.push(
      db
        .prepare(
          `INSERT INTO stock_levels (master_sku, location_id, bin_id, batch_id, on_hand, reserved)
           VALUES (?, ?, 0, 0,
             (SELECT COALESCE(SUM(qty_delta), 0) FROM stock_movements WHERE master_sku = ? AND location_id = ?),
             (SELECT COALESCE(SUM(qty), 0) FROM order_stock WHERE master_sku = ? AND location_id = ? AND hold = 'reserved'))
           ON CONFLICT (master_sku, location_id, bin_id, batch_id) DO UPDATE SET on_hand = excluded.on_hand, reserved = excluded.reserved`,
        )
        .bind(sku, loc, sku, loc, sku, loc),
    );
  }
  return out;
}

const key = (sku: string, loc: number) => `${loc}|${sku}`;
const splitKey = (k: string): [string, number] => {
  const i = k.indexOf('|');
  return [k.slice(i + 1), Number(k.slice(0, i))];
};

export interface Move {
  sku: string;
  locationId: number;
  delta: number;
  reason: MoveReason;
  refType?: string;
  refId?: string;
  unitCostPaise?: number | null;
  userId?: number | null;
}

export function moveStmt(db: D1Database, m: Move, at = nowIso()) {
  return db
    .prepare('INSERT INTO stock_movements (master_sku, location_id, qty_delta, unit_cost_paise, reason, ref_type, ref_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(m.sku, m.locationId, m.delta, m.unitCostPaise ?? null, m.reason, m.refType ?? null, m.refId ?? null, m.userId ?? null, at);
}

/** Write movements and refresh the touched levels (atomic per batch). */
export async function applyMoves(db: D1Database, moves: Move[]) {
  const at = nowIso();
  const stmts = moves.filter((m) => m.delta !== 0).map((m) => moveStmt(db, m, at));
  await runBatches(db, [...stmts, ...refreshLevelStmts(db, moves.map((m) => key(m.sku, m.locationId)))]);
}

// ─────────────── order holds ───────────────

interface OrderRow { id: number; status: string; channel_account_id: number; fulfillment_type: string | null; default_location_id: number | null }
interface ItemRow { order_id: number; channel_sku: string; master_sku: string | null; qty: number; channel_account_id: number }
interface HoldRow { order_id: number; master_sku: string; location_id: number; qty: number; hold: 'reserved' | 'consumed' }

export type Desired = 'reserved' | 'consumed' | 'none';
export function desiredHold(status: string, fulfillmentType: string | null): Desired {
  if (fulfillmentType === 'AMAZON_FBA') return 'none';
  if ((OPEN_STATUSES as string[]).includes(status)) return 'reserved';
  if (CONSUMED_STATUSES.includes(status)) return 'consumed';
  return 'none';
}

/** Master-SKU quantities an order needs (kits expanded, units per listing applied). */
export function orderNeeds(items: { master_sku: string | null; qty: number; units: number }[], kits: Map<string, { sku: string; qty: number }[]>): Map<string, number> {
  const need = new Map<string, number>();
  for (const it of items) {
    if (!it.master_sku || it.qty <= 0) continue;
    const units = it.qty * Math.max(1, it.units);
    const comps = kits.get(it.master_sku);
    if (comps?.length) for (const c of comps) need.set(c.sku, (need.get(c.sku) ?? 0) + units * c.qty);
    else need.set(it.master_sku, (need.get(it.master_sku) ?? 0) + units);
  }
  return need;
}

export interface ReconcileStats { orders: number; reserved: number; consumed: number; released: number; skipped: number }

/**
 * Bring order_stock (and the levels) in line with each order's status. Idempotent: safe to run again at any time.
 * `orderIds` limits the run; otherwise every counted order is checked (used by "Recalculate" and the daily job).
 */
export async function reconcileOrderStock(db: D1Database, opts: { orderIds?: number[]; userId?: number | null; includeOlder?: boolean } = {}): Promise<ReconcileStats> {
  const stats: ReconcileStats = { orders: 0, reserved: 0, consumed: 0, released: 0, skipped: 0 };
  const start = await trackingStart(db);
  if (!start) return stats;
  let ids = opts.orderIds;
  if (!ids) {
    const r = await db
      .prepare('SELECT id FROM orders WHERE order_date >= ? UNION SELECT DISTINCT order_id AS id FROM order_stock')
      .bind(start)
      .all<{ id: number }>();
    ids = r.results.map((x) => x.id);
  }
  const fallbackLoc = await defaultLocationId(db);
  for (let i = 0; i < ids.length; i += 80) {
    await reconcileChunk(db, ids.slice(i, i + 80), start, fallbackLoc, stats, opts.userId ?? null, !!opts.includeOlder);
  }
  return stats;
}

async function reconcileChunk(db: D1Database, ids: number[], start: string, fallbackLoc: number, stats: ReconcileStats, userId: number | null, includeOlder: boolean) {
  if (!ids.length) return;
  const [ordersRes, itemsRes, holdsRes] = await db.batch([
    db
      .prepare(
        `SELECT o.id, o.status, o.channel_account_id, o.fulfillment_type, o.order_date, ca.default_location_id
           FROM orders o LEFT JOIN channel_accounts ca ON ca.id = o.channel_account_id WHERE o.id IN (${qs(ids.length)})`,
      )
      .bind(...ids),
    db
      .prepare(`SELECT i.order_id, i.channel_sku, i.master_sku, i.qty, o.channel_account_id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.order_id IN (${qs(ids.length)})`)
      .bind(...ids),
    db.prepare(`SELECT order_id, master_sku, location_id, qty, hold FROM order_stock WHERE order_id IN (${qs(ids.length)})`).bind(...ids),
  ]);
  const orders = ordersRes.results as (OrderRow & { order_date: string })[];
  const items = itemsRes.results as ItemRow[];
  const holds = holdsRes.results as HoldRow[];

  // Units per listing and kit components for the SKUs involved.
  const masters = [...new Set(items.map((i) => i.master_sku).filter((s): s is string => !!s))];
  const pairs = [...new Set(items.map((i) => `${i.channel_account_id}\u0000${i.channel_sku}`))];
  const units = new Map<string, number>();
  const kits = new Map<string, { sku: string; qty: number }[]>();
  if (pairs.length) {
    const accs = [...new Set(items.map((i) => i.channel_account_id))];
    const skus = [...new Set(items.map((i) => i.channel_sku))];
    const r = await db
      .prepare(`SELECT channel_account_id, channel_sku, units_per_listing FROM channel_listings WHERE channel_account_id IN (${qs(accs.length)}) AND channel_sku IN (${qs(skus.length)})`)
      .bind(...accs, ...skus)
      .all<{ channel_account_id: number; channel_sku: string; units_per_listing: number | null }>();
    for (const x of r.results) units.set(`${x.channel_account_id}\u0000${x.channel_sku}`, x.units_per_listing ?? 1);
  }
  if (masters.length) {
    const r = await db.prepare(`SELECT kit_sku, component_sku, qty FROM kit_components WHERE kit_sku IN (${qs(masters.length)})`).bind(...masters).all<{ kit_sku: string; component_sku: string; qty: number }>();
    for (const x of r.results) {
      if (!kits.has(x.kit_sku)) kits.set(x.kit_sku, []);
      kits.get(x.kit_sku)!.push({ sku: x.component_sku, qty: x.qty });
    }
  }

  const now = nowIso();
  for (const o of orders) {
    const current = holds.filter((h) => h.order_id === o.id);
    // Not counted: placed before tracking started and holding nothing (it was not open when tracking began).
    if (!includeOlder && o.order_date < start && !current.length) {
      stats.skipped++;
      continue;
    }
    const want = desiredHold(o.status, o.fulfillment_type);
    const loc = o.default_location_id ?? fallbackLoc;
    const need = orderNeeds(
      items.filter((i) => i.order_id === o.id).map((i) => ({ master_sku: i.master_sku, qty: i.qty, units: units.get(`${i.channel_account_id}\u0000${i.channel_sku}`) ?? 1 })),
      kits,
    );
    const stmts: D1PreparedStatement[] = [];
    const touched: string[] = [];
    const cur = new Map(current.map((h) => [key(h.master_sku, h.location_id), h]));

    const release = (h: HoldRow) => {
      stmts.push(db.prepare('DELETE FROM order_stock WHERE order_id = ? AND master_sku = ? AND location_id = ? AND hold = ?').bind(o.id, h.master_sku, h.location_id, 'reserved'));
      touched.push(key(h.master_sku, h.location_id));
      stats.released++;
    };

    if (want === 'none') {
      for (const h of current) if (h.hold === 'reserved') release(h);
    } else {
      for (const [sku, qty] of need) {
        const k = key(sku, loc);
        const h = cur.get(k);
        cur.delete(k);
        if (h?.hold === 'consumed') continue; // already taken off stock: never twice
        if (want === 'reserved') {
          if (h && h.qty === qty) continue;
          stmts.push(
            db
              .prepare(
                `INSERT INTO order_stock (order_id, master_sku, location_id, qty, hold, updated_at) VALUES (?, ?, ?, ?, 'reserved', ?)
                 ON CONFLICT (order_id, master_sku, location_id) DO UPDATE SET qty = excluded.qty, updated_at = excluded.updated_at`,
              )
              .bind(o.id, sku, loc, qty, now),
          );
          stats.reserved++;
        } else {
          // Ship: one sale movement per order × SKU × location, guarded so a second run cannot add another.
          stmts.push(
            db
              .prepare(
                `INSERT INTO stock_movements (master_sku, location_id, qty_delta, reason, ref_type, ref_id, created_by, created_at)
                 SELECT ?, ?, ?, 'sale', 'order', ?, ?, ? FROM (SELECT 1 AS one) t
                 WHERE NOT EXISTS (SELECT 1 FROM stock_movements WHERE reason = 'sale' AND ref_type = 'order' AND ref_id = ? AND master_sku = ? AND location_id = ?)`,
              )
              .bind(sku, loc, -qty, String(o.id), userId, now, String(o.id), sku, loc),
            db
              .prepare(
                `INSERT INTO order_stock (order_id, master_sku, location_id, qty, hold, updated_at) VALUES (?, ?, ?, ?, 'consumed', ?)
                 ON CONFLICT (order_id, master_sku, location_id) DO UPDATE SET qty = excluded.qty, hold = excluded.hold, updated_at = excluded.updated_at`,
              )
              .bind(o.id, sku, loc, qty, now),
          );
          stats.consumed++;
        }
        touched.push(k);
      }
      // Lines the order no longer needs (item removed or remapped).
      for (const h of cur.values()) if (h.hold === 'reserved') release(h);
    }
    if (stmts.length) {
      stats.orders++;
      await runBatches(db, [...stmts, ...refreshLevelStmts(db, touched)]);
    }
  }
}

/** Rebuild every cached level from the ledger and the holds (Recalculate). */
export async function rebuildAllLevels(db: D1Database) {
  const r = await db
    .prepare('SELECT master_sku, location_id FROM stock_movements UNION SELECT master_sku, location_id FROM order_stock UNION SELECT master_sku, location_id FROM stock_levels')
    .all<{ master_sku: string; location_id: number }>();
  await runBatches(db, refreshLevelStmts(db, r.results.map((x) => key(x.master_sku, x.location_id))));
  return r.results.length;
}

/** Start counting stock now: from here on orders reserve and consume stock. Reserves every open order at once. */
export async function startTracking(db: D1Database, userId: number | null): Promise<{ startAt: string; stats: ReconcileStats }> {
  const existing = await trackingStart(db);
  const startAt = existing ?? nowIso();
  if (!existing) {
    await db
      .prepare(
        'INSERT INTO settings (key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
      )
      .bind(START_KEY, JSON.stringify(startAt), userId, startAt)
      .run();
  }
  // Orders open right now were on the shelf when the count was taken: they hold stock too.
  const open = await db
    .prepare(`SELECT id FROM orders WHERE status IN (${qs(OPEN_STATUSES.length)}) AND (fulfillment_type IS NULL OR fulfillment_type <> 'AMAZON_FBA')`)
    .bind(...OPEN_STATUSES)
    .all<{ id: number }>();
  const stats = await reconcileOrderStock(db, { orderIds: open.results.map((x) => x.id), userId, includeOlder: true });
  return { startAt, stats };
}
