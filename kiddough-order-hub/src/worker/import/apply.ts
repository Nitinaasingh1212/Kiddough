// Writes validated import records to D1. Each chunk is one atomic D1 batch.

import { nowIso, runBatches } from '../lib/util';
import { applyAllMappingsToOrders } from '../orders/upsert';
import type { ImportContext, KitRecord, ListingRecord, MasterSkuRecord, StockCountRecord, TargetId } from './targets';
import { applyMoves, defaultLocationId, type Move } from '../inventory/ledger';

export async function loadImportContext(db: D1Database): Promise<ImportContext> {
  const [skus, accounts] = await db.batch([
    db.prepare('SELECT sku FROM master_skus'),
    db.prepare('SELECT id, platform, display_name FROM channel_accounts ORDER BY id'),
  ]);
  return {
    existingSkus: new Set((skus.results as { sku: string }[]).map((r) => r.sku)),
    accounts: accounts.results as ImportContext['accounts'],
  };
}

export interface ApplyResult {
  created: number;
  updated: number;
  listings: number;
  kits: number;
  /** Order items that got their master SKU from the new mappings. */
  ordersMapped?: number;
}

export async function applyImport(db: D1Database, target: TargetId, records: unknown[]): Promise<ApplyResult> {
  switch (target) {
    case 'master_skus':
      return applyMasterSkus(db, records as MasterSkuRecord[]);
    case 'kit_components':
      return applyKits(db, records as KitRecord[]);
    case 'channel_listings':
      return applyListings(db, records as ListingRecord[]);
    case 'opening_stock':
      return applyStockCount(db, records as StockCountRecord[]);
  }
}

/** Set each SKU's on-hand stock to the counted quantity: the difference becomes one adjustment movement. */
async function applyStockCount(db: D1Database, records: StockCountRecord[]): Promise<ApplyResult> {
  const [locs, kits] = await db.batch([
    db.prepare('SELECT id, name, code FROM locations WHERE enabled = 1'),
    db.prepare('SELECT DISTINCT kit_sku FROM kit_components'),
  ]);
  const locations = locs.results as { id: number; name: string; code: string | null }[];
  const kitSet = new Set((kits.results as { kit_sku: string }[]).map((k) => k.kit_sku));
  const fallback = await defaultLocationId(db);
  const byName = (s: string) => locations.find((l) => l.name.toLowerCase() === s.toLowerCase() || (l.code ?? '').toLowerCase() === s.toLowerCase())?.id;
  const moves: Move[] = [];
  let updated = 0;
  const countable = records.filter((r) => !kitSet.has(r.sku));
  for (let i = 0; i < countable.length; i += 80) {
    const chunk = countable.slice(i, i + 80);
    const cur = await db
      .prepare(`SELECT master_sku, location_id, COALESCE(SUM(qty_delta), 0) AS n FROM stock_movements WHERE master_sku IN (${chunk.map(() => '?').join(',')}) GROUP BY master_sku, location_id`)
      .bind(...chunk.map((r) => r.sku))
      .all<{ master_sku: string; location_id: number; n: number }>();
    const have = new Map(cur.results.map((x) => [`${x.location_id}|${x.master_sku}`, Number(x.n)]));
    for (const r of chunk) {
      const loc = (r.location && byName(r.location)) || fallback;
      const delta = r.qty - (have.get(`${loc}|${r.sku}`) ?? 0);
      moves.push({ sku: r.sku, locationId: loc, delta, reason: 'adjustment', refType: 'import', refId: 'stock count' });
      updated++;
    }
  }
  await applyMoves(db, moves);
  return { created: 0, updated, listings: 0, kits: 0 };
}

async function applyMasterSkus(db: D1Database, records: MasterSkuRecord[]): Promise<ApplyResult> {
  const now = nowIso();
  const skuStmts: D1PreparedStatement[] = [];
  const linkStmts: D1PreparedStatement[] = [];
  let kits = 0;
  let listings = 0;
  for (const r of records) {
    const cols = Object.keys(r.fields);
    const vals = Object.values(r.fields);
    if (r.isNew) {
      skuStmts.push(
        db.prepare(`INSERT INTO master_skus (sku, ${cols.join(', ')}, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`).bind(r.sku, ...vals, now),
      );
    } else if (cols.length) {
      skuStmts.push(db.prepare(`UPDATE master_skus SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE sku = ?`).bind(...vals, now, r.sku));
    }
    if (r.components) {
      kits++;
      linkStmts.push(db.prepare('DELETE FROM kit_components WHERE kit_sku = ?').bind(r.sku));
      for (const comp of r.components) {
        // Guarded insert: skips a component whose SKU row failed validation in the same file.
        linkStmts.push(
          db
            .prepare('INSERT INTO kit_components (kit_sku, component_sku, qty) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM master_skus WHERE sku = ?)')
            .bind(r.sku, comp.sku, comp.qty, comp.sku),
        );
      }
      linkStmts.push(db.prepare('UPDATE master_skus SET is_kit = ? WHERE sku = ?').bind(r.components.length ? 1 : 0, r.sku));
    }
    for (const l of r.channelSkus) {
      listings++;
      linkStmts.push(
        db
          .prepare(
            'INSERT INTO channel_listings (channel_account_id, channel_sku, master_sku) VALUES (?, ?, ?) ON CONFLICT(channel_account_id, channel_sku) DO UPDATE SET master_sku = excluded.master_sku',
          )
          .bind(l.accountId, l.channelSku, r.sku),
      );
    }
  }
  // SKUs first (components and listings reference them).
  await runBatches(db, skuStmts);
  await runBatches(db, linkStmts);
  const ordersMapped = listings ? await applyAllMappingsToOrders(db) : 0;
  return { created: records.filter((r) => r.isNew).length, updated: records.filter((r) => !r.isNew).length, listings, kits, ordersMapped };
}

async function applyKits(db: D1Database, records: KitRecord[]): Promise<ApplyResult> {
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [];
  for (const k of records) {
    stmts.push(db.prepare('DELETE FROM kit_components WHERE kit_sku = ?').bind(k.kitSku));
    for (const c of k.components) stmts.push(db.prepare('INSERT INTO kit_components (kit_sku, component_sku, qty) VALUES (?, ?, ?)').bind(k.kitSku, c.sku, c.qty));
    stmts.push(db.prepare('UPDATE master_skus SET is_kit = 1, updated_at = ? WHERE sku = ?').bind(now, k.kitSku));
  }
  await runBatches(db, stmts);
  return { created: 0, updated: 0, listings: 0, kits: records.length };
}

async function applyListings(db: D1Database, records: ListingRecord[]): Promise<ApplyResult> {
  const stmts = records.map((r) => {
    const opt = (['units_per_listing', 'buffer', 'max_qty'] as const).filter((k) => r[k] !== undefined);
    const cols = ['channel_account_id', 'channel_sku', 'master_sku', ...opt];
    const updates = ['master_sku = excluded.master_sku', ...opt.map((k) => `${k} = excluded.${k}`)];
    return db
      .prepare(
        `INSERT INTO channel_listings (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
         ON CONFLICT(channel_account_id, channel_sku) DO UPDATE SET ${updates.join(', ')}`,
      )
      .bind(r.accountId, r.channelSku, r.masterSku, ...opt.map((k) => r[k]!));
  });
  await runBatches(db, stmts);
  return { created: 0, updated: 0, listings: records.length, kits: 0, ordersMapped: await applyAllMappingsToOrders(db) };
}
