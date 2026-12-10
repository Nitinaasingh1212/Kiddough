// Inventory (Phase 5, first part): stock per master SKU, manual adjustments, the ledger per SKU, start tracking.
import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { applyMoves, defaultLocationId, type MoveReason, rebuildAllLevels, reconcileOrderStock, startTracking, trackingStart } from '../inventory/ledger';
import { audit, badRequest, intParam, notFound, readBody } from '../lib/util';

export const inventoryRoutes = new Hono<AppEnv>();
inventoryRoutes.use('*', requirePerm('inventory.view'));

/** Stock of every active master SKU. Kits show what can be built from their components. */
inventoryRoutes.get('/', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  const filter = c.req.query('filter') ?? 'all'; // all | low | out | reserved
  const db = c.env.DB;
  const [skus, levels, comps, started] = await Promise.all([
    db
      .prepare(`SELECT sku, name, is_kit, reorder_point, avg_cost_paise FROM master_skus WHERE active = 1 ${q ? 'AND (sku LIKE ? OR name LIKE ? OR barcode = ?)' : ''} ORDER BY sku`)
      .bind(...(q ? [`%${q}%`, `%${q}%`, q] : []))
      .all<{ sku: string; name: string; is_kit: number; reorder_point: number | null; avg_cost_paise: number | null }>(),
    db.prepare('SELECT master_sku, SUM(on_hand) AS on_hand, SUM(reserved) AS reserved FROM stock_levels GROUP BY master_sku').all<{ master_sku: string; on_hand: number; reserved: number }>(),
    db.prepare('SELECT kit_sku, component_sku, qty FROM kit_components').all<{ kit_sku: string; component_sku: string; qty: number }>(),
    trackingStart(db),
  ]);
  const lv = new Map(levels.results.map((l) => [l.master_sku, l]));
  const kits = new Map<string, { sku: string; qty: number }[]>();
  for (const k of comps.results) {
    if (!kits.has(k.kit_sku)) kits.set(k.kit_sku, []);
    kits.get(k.kit_sku)!.push({ sku: k.component_sku, qty: k.qty });
  }
  const avail = (sku: string) => {
    const l = lv.get(sku);
    return l ? Number(l.on_hand) - Number(l.reserved) : 0;
  };
  let rows = skus.results.map((s) => {
    const l = lv.get(s.sku);
    const comp = kits.get(s.sku);
    const onHand = Number(l?.on_hand ?? 0);
    const reserved = Number(l?.reserved ?? 0);
    const available = comp?.length ? Math.max(0, Math.min(...comp.map((x) => Math.floor(Math.max(0, avail(x.sku)) / x.qty)))) : onHand - reserved;
    const low = !comp?.length && s.reorder_point !== null && available <= s.reorder_point;
    return { ...s, kit: !!comp?.length, on_hand: comp?.length ? null : onHand, reserved: comp?.length ? null : reserved, available, low, out: available <= 0 };
  });
  const counts = { all: rows.length, low: rows.filter((r) => r.low && !r.out).length, out: rows.filter((r) => r.out && !r.kit).length, reserved: rows.filter((r) => (r.reserved ?? 0) > 0).length };
  if (filter === 'low') rows = rows.filter((r) => r.low && !r.out);
  else if (filter === 'out') rows = rows.filter((r) => r.out && !r.kit);
  else if (filter === 'reserved') rows = rows.filter((r) => (r.reserved ?? 0) > 0);
  const value = rows.reduce((s, r) => s + (r.kit ? 0 : Math.max(0, r.on_hand ?? 0) * (r.avg_cost_paise ?? 0)), 0);
  return c.json({ trackingStart: started, counts, stockValuePaise: value, rows });
});

/** Ledger and current order holds of one SKU. */
inventoryRoutes.get('/sku', async (c) => {
  const sku = (c.req.query('sku') ?? '').trim();
  const db = c.env.DB;
  const s = await db.prepare('SELECT sku, name, reorder_point FROM master_skus WHERE sku = ?').bind(sku).first();
  if (!s) throw notFound('SKU not found');
  const limit = intParam(c.req.query('limit'), 200, 1, 1000);
  const [moves, holds, levels] = await db.batch([
    db
      .prepare(
        `SELECT m.id, m.qty_delta, m.reason, m.ref_type, m.ref_id, m.created_at, l.name AS location, u.name AS user_name, o.channel_order_id
           FROM stock_movements m JOIN locations l ON l.id = m.location_id LEFT JOIN users u ON u.id = m.created_by
           LEFT JOIN orders o ON m.ref_type = 'order' AND o.id = m.ref_id
          WHERE m.master_sku = ? ORDER BY m.id DESC LIMIT ?`,
      )
      .bind(sku, limit),
    db
      .prepare(
        `SELECT h.order_id, h.qty, h.hold, h.updated_at, o.channel_order_id, o.status FROM order_stock h JOIN orders o ON o.id = h.order_id
          WHERE h.master_sku = ? AND h.hold = 'reserved' ORDER BY h.updated_at DESC LIMIT 200`,
      )
      .bind(sku),
    db.prepare('SELECT l.id AS location_id, l.name AS location, s.on_hand, s.reserved FROM stock_levels s JOIN locations l ON l.id = s.location_id WHERE s.master_sku = ?').bind(sku),
  ]);
  return c.json({ sku: s, movements: moves.results, reservations: holds.results, levels: levels.results });
});

inventoryRoutes.get('/locations', async (c) => {
  const r = await c.env.DB.prepare('SELECT id, name, type FROM locations WHERE enabled = 1 ORDER BY id').all();
  return c.json({ locations: r.results, defaultId: await defaultLocationId(c.env.DB) });
});

const ADJUST_REASONS: MoveReason[] = ['adjustment', 'grn', 'damaged', 'return_restock'];

/** Manual stock change: "set" to a counted quantity, or "add" a +/- quantity. */
inventoryRoutes.post('/adjust', requirePerm('inward.manage'), async (c) => {
  const b = await readBody<{ sku?: string; locationId?: number; mode?: 'set' | 'add'; qty?: number; reason?: MoveReason; note?: string }>(c);
  const sku = String(b.sku ?? '').trim();
  const qty = Number(b.qty);
  const mode = b.mode === 'set' ? 'set' : 'add';
  const reason = b.reason && ADJUST_REASONS.includes(b.reason) ? b.reason : 'adjustment';
  if (!sku) throw badRequest('SKU is required');
  if (!Number.isInteger(qty) || (mode === 'set' && qty < 0)) throw badRequest(mode === 'set' ? 'Counted quantity must be a whole number ≥ 0' : 'Quantity must be a whole number');
  const db = c.env.DB;
  const s = await db.prepare('SELECT sku, is_kit FROM master_skus WHERE sku = ?').bind(sku).first<{ sku: string; is_kit: number }>();
  if (!s) throw notFound('SKU not found');
  const kit = await db.prepare('SELECT COUNT(*) AS n FROM kit_components WHERE kit_sku = ?').bind(sku).first<{ n: number }>();
  if (Number(kit?.n ?? 0) > 0) throw badRequest('This is a kit/pack: adjust the stock of its component SKUs instead');
  const locationId = Number.isInteger(b.locationId) ? b.locationId! : await defaultLocationId(db);
  const cur = await db.prepare('SELECT COALESCE(SUM(qty_delta), 0) AS n FROM stock_movements WHERE master_sku = ? AND location_id = ?').bind(sku, locationId).first<{ n: number }>();
  const before = Number(cur?.n ?? 0);
  const delta = mode === 'set' ? qty - before : qty;
  const user = c.get('user');
  await applyMoves(db, [{ sku, locationId, delta, reason, refType: 'manual', refId: (b.note ?? '').trim().slice(0, 200) || undefined, userId: user.id }]);
  await audit(db, user.id, 'inventory.adjust', 'master_sku', sku, { locationId, mode, qty, delta, before, reason, note: b.note ?? null });
  return c.json({ ok: true, before, after: before + delta, delta });
});

/** Start counting stock (after the opening count is entered). Open orders reserve their stock immediately. */
inventoryRoutes.post('/start', requirePerm('inward.manage'), async (c) => {
  const user = c.get('user');
  const r = await startTracking(c.env.DB, user.id);
  await audit(c.env.DB, user.id, 'inventory.start', null, null, r);
  return c.json(r);
});

/** Re-check every counted order and rebuild the cached levels from the ledger. */
inventoryRoutes.post('/recalculate', requirePerm('inward.manage'), async (c) => {
  const user = c.get('user');
  const stats = await reconcileOrderStock(c.env.DB, { userId: user.id });
  const levels = await rebuildAllLevels(c.env.DB);
  await audit(c.env.DB, user.id, 'inventory.recalculate', null, null, { ...stats, levels });
  return c.json({ ...stats, levels });
});
