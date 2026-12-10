// Inventory (Phase 5): stock ledger, order holds (reserve → ship → cancel), kits, units per listing, idempotency.
import { beforeEach, describe, expect, it } from 'vitest';
import { applyMoves, desiredHold, orderNeeds, reconcileOrderStock, startTracking } from '../src/worker/inventory/ledger';
import { applyImport } from '../src/worker/import/apply';
import { validateStockCount } from '../src/worker/import/targets';
import { precheckOrders } from '../src/worker/orders/approve';
import { createTestDb } from './d1-shim';

describe('inventory ledger', () => {
  let t: ReturnType<typeof createTestDb>;
  let acc: number;
  const level = (sku: string) =>
    t.raw.prepare('SELECT COALESCE(SUM(on_hand), 0) AS on_hand, COALESCE(SUM(reserved), 0) AS reserved FROM stock_levels WHERE master_sku = ?').get(sku) as { on_hand: number; reserved: number };
  const order = (key: string, status: string, items: [string, string | null, number][], o: { ft?: string; date?: string } = {}) => {
    const now = new Date().toISOString();
    const id = Number(
      t.raw
        .prepare('INSERT INTO orders (channel_account_id, channel_order_id, status, channel_status, fulfillment_type, total_paise, order_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)')
        .run(acc, key, status, status, o.ft ?? 'AMAZON_SELF_SHIP', o.date ?? now, now, now).lastInsertRowid,
    );
    for (const [ch, m, q] of items) t.raw.prepare('INSERT INTO order_items (order_id, channel_sku, master_sku, qty) VALUES (?, ?, ?, ?)').run(id, ch, m, q);
    return id;
  };
  const setStatus = (id: number, status: string) => t.raw.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);

  beforeEach(() => {
    t = createTestDb();
    acc = Number(t.raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('amazon', 'Amazon India', 'api')").run().lastInsertRowid);
    t.raw.prepare("INSERT INTO master_skus (sku, name) VALUES ('A', 'A'), ('B', 'B'), ('KIT', 'Kit of 2A+1B')").run();
    t.raw.prepare("INSERT INTO kit_components (kit_sku, component_sku, qty) VALUES ('KIT', 'A', 2), ('KIT', 'B', 1)").run();
    t.raw.prepare("INSERT INTO channel_listings (channel_account_id, channel_sku, master_sku, units_per_listing) VALUES (?, 'AMZ-A2', 'A', 2)").run(acc);
  });

  it('maps statuses to holds and expands kits / packs', () => {
    expect(desiredHold('NEW', 'AMAZON_SELF_SHIP')).toBe('reserved');
    expect(desiredHold('DISPATCHED', null)).toBe('consumed');
    expect(desiredHold('CANCELLED', null)).toBe('none');
    expect(desiredHold('NEW', 'AMAZON_FBA')).toBe('none');
    const kits = new Map([['KIT', [{ sku: 'A', qty: 2 }, { sku: 'B', qty: 1 }]]]);
    expect([...orderNeeds([{ master_sku: 'KIT', qty: 2, units: 1 }, { master_sku: 'A', qty: 1, units: 3 }, { master_sku: null, qty: 5, units: 1 }], kits)]).toEqual([['A', 7], ['B', 2]]);
  });

  it('does nothing until tracking starts', async () => {
    order('o1', 'NEW', [['X', 'A', 1]]);
    expect(await reconcileOrderStock(t.db)).toMatchObject({ orders: 0 });
    expect(level('A')).toEqual({ on_hand: 0, reserved: 0 });
  });

  it('reserves, ships once, and releases on cancel', async () => {
    await applyMoves(t.db, [{ sku: 'A', locationId: 1, delta: 10, reason: 'adjustment' }, { sku: 'B', locationId: 1, delta: 5, reason: 'adjustment' }]);
    const before = order('old-open', 'NEW', [['X', 'A', 1]], { date: '2026-01-01T00:00:00.000Z' });
    order('old-shipped', 'DISPATCHED', [['X', 'A', 4]], { date: '2026-01-01T00:00:00.000Z' });
    await startTracking(t.db, null);
    expect(level('A')).toEqual({ on_hand: 10, reserved: 1 }); // open order reserved; the old shipped one is not counted

    const o = order('o1', 'NEW', [['AMZ-A2', 'A', 1], ['K', 'KIT', 1]]);
    const fba = order('fba', 'NEW', [['X', 'A', 3]], { ft: 'AMAZON_FBA' });
    await reconcileOrderStock(t.db, { orderIds: [o, fba] });
    expect(level('A')).toEqual({ on_hand: 10, reserved: 1 + 2 + 2 });
    expect(level('B')).toEqual({ on_hand: 5, reserved: 1 });

    setStatus(o, 'DISPATCHED');
    await reconcileOrderStock(t.db, { orderIds: [o] });
    await reconcileOrderStock(t.db, { orderIds: [o] }); // second run: no second sale
    expect(level('A')).toEqual({ on_hand: 6, reserved: 1 });
    expect(level('B')).toEqual({ on_hand: 4, reserved: 0 });
    expect((t.raw.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE reason = 'sale'").get() as { n: number }).n).toBe(2);

    setStatus(before, 'CANCELLED');
    await reconcileOrderStock(t.db); // full run
    expect(level('A')).toEqual({ on_hand: 6, reserved: 0 });
  });

  it('holds approval when the shelf is short', async () => {
    await applyMoves(t.db, [{ sku: 'B', locationId: 1, delta: 1, reason: 'adjustment' }]);
    await startTracking(t.db, null);
    const short = order('short', 'NEW', [['X', 'A', 2]]);
    const fine = order('fine', 'NEW', [['Y', 'B', 1]]);
    await reconcileOrderStock(t.db, { orderIds: [short, fine] });
    const r = await precheckOrders(t.db, [short, fine]);
    expect(r.find((x) => x.orderId === short)).toMatchObject({ outcome: 'hold', reasons: ['Out of stock: A (need 2, on shelf 0)'] });
    expect(r.find((x) => x.orderId === fine)?.outcome).toBe('approve');
  });

  it('stock count import sets on-hand to the counted quantity', async () => {
    await applyMoves(t.db, [{ sku: 'A', locationId: 1, delta: 7, reason: 'adjustment' }]);
    const v = validateStockCount(
      [{ SKU: 'A', Qty: 3 }, { SKU: 'B', Qty: 12 }, { SKU: 'NOPE', Qty: 1 }, { SKU: 'KIT', Qty: 9 }],
      { sku: 'SKU', qty: 'Qty' },
      { existingSkus: new Set(['A', 'B', 'KIT']), accounts: [] },
    );
    expect(v.errors).toHaveLength(1);
    await applyImport(t.db, 'opening_stock', v.records);
    expect(level('A').on_hand).toBe(3);
    expect(level('B').on_hand).toBe(12);
    expect(level('KIT').on_hand).toBe(0); // kits are counted through their components
  });
});
