// Unified Orders (SPEC 6.2, 17): list, counts, detail, SKU mapping coverage, inline mapping, manual sync.
// Phase 2 is read-only towards the channels: nothing here calls a channel write API.
import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { can, requirePerm } from '../auth';
import { audit, auditStmt, badRequest, forbidden, intParam, notFound, nowIso, parseJson, readBody } from '../lib/util';
import { OPEN_STATUSES } from '../orders/status';
import { syncAccount, syncAllAccounts, syncSkipReason } from '../orders/sync';
import { applyMappingToOrders } from '../orders/upsert';
import { getSetting } from './settings';

export const orderRoutes = new Hono<AppEnv>();
orderRoutes.use('*', requirePerm('orders.view'));

/** Tabs on the Orders page → statuses. */
export const ORDER_TABS: Record<string, string[]> = {
  pending: ['NEW'],
  on_hold: ['ON_HOLD'],
  in_progress: ['APPROVED', 'PICKING', 'PACKED', 'LABEL_READY', 'READY_TO_DISPATCH'],
  shipped: ['HANDED_OVER', 'DISPATCHED', 'DELIVERED'],
  cancelled: ['CANCELLED'],
  returns: ['RETURN_REQUESTED', 'RETURNED'],
  error: ['ERROR'],
};
const ALL_STATUSES = Object.values(ORDER_TABS).flat();
const FBA = 'AMAZON_FBA';
const ph = (n: number) => Array(n).fill('?').join(',');

orderRoutes.get('/', async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const args: unknown[] = [];
  const now = nowIso();

  if (q.tab && q.tab !== 'all') {
    const st = ORDER_TABS[q.tab];
    if (!st) throw badRequest('Unknown tab');
    where.push(`o.status IN (${ph(st.length)})`);
    args.push(...st);
  }
  if (q.status) {
    const st = q.status.split(',').filter((s) => ALL_STATUSES.includes(s));
    if (st.length) (where.push(`o.status IN (${ph(st.length)})`), args.push(...st));
  }
  if (q.account) (where.push('o.channel_account_id = ?'), args.push(intParam(q.account, 0)));
  if (q.platform) (where.push('ca.platform = ?'), args.push(q.platform));
  if (q.payment === 'COD' || q.payment === 'PREPAID') (where.push('o.payment_mode = ?'), args.push(q.payment));
  if (q.fulfillment) (where.push('o.fulfillment_type = ?'), args.push(q.fulfillment));
  if (q.unmapped === '1') where.push('EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = o.id AND x.master_sku IS NULL)');
  if (q.due === 'overdue' || q.due === 'soon') {
    where.push(`o.status IN (${ph(OPEN_STATUSES.length)}) AND o.fulfillment_type IS NOT ? AND o.dispatch_by IS NOT NULL`);
    args.push(...OPEN_STATUSES, FBA);
    if (q.due === 'overdue') (where.push('o.dispatch_by < ?'), args.push(now));
    else {
      const h = await getSetting<number>(c.env.DB, 'ops.due_soon_hours');
      where.push('o.dispatch_by >= ? AND o.dispatch_by < ?');
      args.push(now, new Date(Date.now() + h * 3_600_000).toISOString());
    }
  }
  if (q.from) (where.push('o.order_date >= ?'), args.push(q.from));
  if (q.to) (where.push('o.order_date < ?'), args.push(q.to));
  if (q.q?.trim()) {
    const like = `%${q.q.trim().replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push(`(o.channel_order_id LIKE ? ESCAPE '\\' OR o.buyer_name LIKE ? ESCAPE '\\' OR o.ship_pincode LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = o.id AND (x.channel_sku LIKE ? ESCAPE '\\' OR x.master_sku LIKE ? ESCAPE '\\'))
      OR EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = o.id AND s.channel_shipment_id LIKE ? ESCAPE '\\'))`);
    args.push(like, like, like, like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sort =
    q.sort === 'newest' ? 'o.order_date DESC' : q.sort === 'oldest' ? 'o.order_date ASC' : 'o.dispatch_by IS NULL, o.dispatch_by ASC, o.order_date ASC';
  const limit = intParam(q.limit, 50, 1, 200);
  const offset = intParam(q.offset, 0, 0);

  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT o.id, o.channel_account_id, ca.display_name AS account_name, ca.platform, o.channel_order_id, o.order_date, o.dispatch_by,
              o.fulfillment_type, o.payment_mode, o.status, o.channel_status, o.hold_reasons_json, o.total_paise, o.buyer_name, o.ship_state, o.ship_pincode,
              (SELECT json_group_array(json_object('channel_sku', x.channel_sku, 'master_sku', x.master_sku, 'qty', x.qty, 'status', x.status,
                        'units', COALESCE((SELECT l.units_per_listing FROM channel_listings l WHERE l.channel_account_id = o.channel_account_id AND l.channel_sku = x.channel_sku), 1)))
                 FROM order_items x WHERE x.order_id = o.id) AS items_json,
              (SELECT group_concat(s.channel_shipment_id) FROM shipments s WHERE s.order_id = o.id) AS shipment_ids
         FROM orders o LEFT JOIN channel_accounts ca ON ca.id = o.channel_account_id
         ${whereSql} ORDER BY ${sort} LIMIT ? OFFSET ?`,
    ).bind(...args, limit, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM orders o LEFT JOIN channel_accounts ca ON ca.id = o.channel_account_id ${whereSql}`).bind(...args),
  ]);
  const orders = (rows.results as Record<string, unknown>[]).map(({ items_json, hold_reasons_json, ...r }) => ({
    ...r,
    items: parseJson<{ channel_sku: string; master_sku: string | null; qty: number; units: number; status: string | null }[]>(items_json as string, []),
    hold_reasons: parseJson<string[]>(hold_reasons_json as string, []),
  }));
  return c.json({ orders, total: (total.results[0] as { n: number }).n, limit, offset });
});

orderRoutes.get('/counts', async (c) => {
  const now = nowIso();
  const h = await getSetting<number>(c.env.DB, 'ops.due_soon_hours');
  const soon = new Date(Date.now() + h * 3_600_000).toISOString();
  const [byStatus, sla, unmapped, accounts] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT status, COUNT(*) AS n FROM orders GROUP BY status'),
    c.env.DB.prepare(
      `SELECT SUM(CASE WHEN dispatch_by < ? THEN 1 ELSE 0 END) AS overdue, SUM(CASE WHEN dispatch_by >= ? AND dispatch_by < ? THEN 1 ELSE 0 END) AS due_soon
         FROM orders WHERE status IN (${ph(OPEN_STATUSES.length)}) AND fulfillment_type IS NOT ? AND dispatch_by IS NOT NULL`,
    ).bind(now, now, soon, ...OPEN_STATUSES, FBA),
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT o.id) AS orders FROM orders o JOIN order_items x ON x.order_id = o.id WHERE x.master_sku IS NULL AND o.status IN (${ph(OPEN_STATUSES.length)})`,
    ).bind(...OPEN_STATUSES),
    c.env.DB.prepare('SELECT id, platform, display_name, tier, enabled, dry_run, last_sync_at, last_sync_status FROM channel_accounts ORDER BY platform, display_name'),
  ]);
  const status = Object.fromEntries((byStatus.results as { status: string; n: number }[]).map((r) => [r.status, r.n]));
  const tabs: Record<string, number> = { all: Object.values(status).reduce((a, b) => a + b, 0) };
  for (const [tab, st] of Object.entries(ORDER_TABS)) tabs[tab] = st.reduce((a, s) => a + (status[s] ?? 0), 0);
  const s = sla.results[0] as { overdue: number | null; due_soon: number | null };
  return c.json({
    tabs,
    overdue: s.overdue ?? 0,
    dueSoon: s.due_soon ?? 0,
    dueSoonHours: h,
    unmappedOpenOrders: (unmapped.results[0] as { orders: number }).orders,
    accounts: (accounts.results as { platform: string; tier: string; enabled: number }[]).map((a) => ({ ...a, sync_skip: syncSkipReason(a) })),
  });
});

/** Mapping coverage per channel account (SPEC 6.3) + the unmapped channel SKUs with suggestions. */
orderRoutes.get('/coverage', async (c) => {
  const [perAccount, unmapped] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT ca.id, ca.display_name, ca.platform,
              (SELECT COUNT(*) FROM channel_listings l WHERE l.channel_account_id = ca.id) AS listings_mapped,
              COUNT(DISTINCT x.channel_sku) AS order_skus,
              COUNT(DISTINCT CASE WHEN x.master_sku IS NULL THEN x.channel_sku END) AS order_skus_unmapped,
              COUNT(DISTINCT CASE WHEN x.master_sku IS NULL THEN o.id END) AS orders_blocked
         FROM channel_accounts ca
         LEFT JOIN orders o ON o.channel_account_id = ca.id
         LEFT JOIN order_items x ON x.order_id = o.id
        GROUP BY ca.id ORDER BY ca.platform, ca.display_name`,
    ),
    c.env.DB.prepare(
      `SELECT o.channel_account_id, ca.display_name AS account_name, ca.platform, x.channel_sku, COUNT(DISTINCT o.id) AS orders, SUM(x.qty) AS qty,
              MAX(o.order_date) AS last_order_date,
              (SELECT m.sku FROM master_skus m WHERE m.active = 1 AND (m.sku = x.channel_sku COLLATE NOCASE OR (m.barcode IS NOT NULL AND m.barcode = x.channel_sku)) LIMIT 1) AS suggestion
         FROM order_items x JOIN orders o ON o.id = x.order_id JOIN channel_accounts ca ON ca.id = o.channel_account_id
        WHERE x.master_sku IS NULL
        GROUP BY o.channel_account_id, x.channel_sku ORDER BY orders DESC, x.channel_sku, o.channel_account_id LIMIT 500`,
    ),
  ]);
  const accounts = (perAccount.results as { order_skus: number; order_skus_unmapped: number }[]).map((a) => ({
    ...a,
    coverage_pct: a.order_skus ? Math.round(((a.order_skus - a.order_skus_unmapped) / a.order_skus) * 1000) / 10 : null,
  }));
  return c.json({ accounts, unmapped: unmapped.results });
});

/** Map channel SKU(s) to master SKUs from the order screen; applies to every unmapped order item and to all future orders. */
orderRoutes.post('/map-sku', requirePerm('catalog.edit'), async (c) => {
  const body = await readBody<{ mappings?: { accountId: number; channelSku: string; masterSku: string; unitsPerListing?: number }[] }>(c);
  const list = Array.isArray(body.mappings) ? body.mappings : [];
  if (!list.length || list.length > 500) throw badRequest('Give 1–500 mappings');
  const user = c.get('user');
  const results: { channelSku: string; ok: boolean; error?: string; ordersUpdated?: number }[] = [];
  for (const m of list) {
    const channelSku = String(m.channelSku ?? '').trim();
    const masterSku = String(m.masterSku ?? '').trim();
    const units = m.unitsPerListing === undefined ? 1 : Number(m.unitsPerListing);
    const accountId = Number(m.accountId);
    if (!channelSku || !masterSku || !Number.isInteger(accountId)) {
      results.push({ channelSku, ok: false, error: 'Account, channel SKU and master SKU are required' });
      continue;
    }
    if (!Number.isInteger(units) || units < 1 || units > 1000) {
      results.push({ channelSku, ok: false, error: 'Units per listing must be a whole number 1–1000' });
      continue;
    }
    const [acc, sku] = await c.env.DB.batch([
      c.env.DB.prepare('SELECT id FROM channel_accounts WHERE id = ?').bind(accountId),
      c.env.DB.prepare('SELECT sku, active FROM master_skus WHERE sku = ?').bind(masterSku),
    ]);
    if (!acc.results.length) {
      results.push({ channelSku, ok: false, error: 'Unknown channel account' });
      continue;
    }
    const s = sku.results[0] as { sku: string; active: number } | undefined;
    if (!s || !s.active) {
      results.push({ channelSku, ok: false, error: `Master SKU "${masterSku}" does not exist or is inactive` });
      continue;
    }
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO channel_listings (channel_account_id, channel_sku, master_sku, units_per_listing) VALUES (?, ?, ?, ?)
         ON CONFLICT (channel_account_id, channel_sku) DO UPDATE SET master_sku = excluded.master_sku, units_per_listing = excluded.units_per_listing`,
      ).bind(accountId, channelSku, s.sku, units),
      auditStmt(c.env.DB, user.id, 'listing.map', 'channel_listing', `${accountId}:${channelSku}`, { masterSku: s.sku, units, from: 'orders' }),
    ]);
    results.push({ channelSku, ok: true, ordersUpdated: await applyMappingToOrders(c.env.DB, accountId, channelSku, s.sku) });
  }
  return c.json({ results, ok: results.every((r) => r.ok) });
});

/** Manual "Sync now" for one account or all. Read-only towards the channel. */
orderRoutes.post('/sync', async (c) => {
  const user = c.get('user');
  if (!can(user, 'orders.approve') && !can(user, 'integrations.manage')) throw forbidden('You do not have permission to start a sync');
  const body = await readBody<{ accountId?: number }>(c).catch(() => ({}) as { accountId?: number });
  const results = body.accountId ? [await syncAccount(c.env, Number(body.accountId), 'poll')] : await syncAllAccounts(c.env);
  await audit(c.env.DB, user.id, 'orders.sync', 'channel_account', body.accountId ?? 'all', {
    results: results.map((r) => ({ id: r.accountId, ok: r.ok, skipped: r.skipped, error: r.error?.slice(0, 200), created: r.stats?.created, updated: r.stats?.updated })),
  });
  return c.json({ results });
});

orderRoutes.get('/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const [order, items, shipments, events] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT o.*, ca.display_name AS account_name, ca.platform, ca.panel_url, ca.dry_run FROM orders o LEFT JOIN channel_accounts ca ON ca.id = o.channel_account_id WHERE o.id = ?`,
    ).bind(id),
    c.env.DB.prepare(
      `SELECT x.*, m.name AS master_name, m.is_kit, COALESCE(l.units_per_listing, 1) AS units,
              (SELECT json_group_array(json_object('sku', k.component_sku, 'qty', k.qty)) FROM kit_components k WHERE k.kit_sku = x.master_sku) AS components_json,
              (SELECT m2.sku FROM master_skus m2 WHERE x.master_sku IS NULL AND m2.active = 1 AND (m2.sku = x.channel_sku COLLATE NOCASE OR (m2.barcode IS NOT NULL AND m2.barcode = x.channel_sku)) LIMIT 1) AS suggestion
         FROM order_items x
         JOIN orders o ON o.id = x.order_id
         LEFT JOIN master_skus m ON m.sku = x.master_sku
         LEFT JOIN channel_listings l ON l.channel_account_id = o.channel_account_id AND l.channel_sku = x.channel_sku
        WHERE x.order_id = ? ORDER BY x.id`,
    ).bind(id),
    c.env.DB.prepare('SELECT id, channel_shipment_id, status, awb, courier_id, dispatched_at, delivered_at FROM shipments WHERE order_id = ? ORDER BY id').bind(id),
    c.env.DB.prepare('SELECT id, source, old_status, new_status, details_json, created_at FROM order_events WHERE order_id = ? ORDER BY id DESC LIMIT 100').bind(id),
  ]);
  const o = order.results[0] as Record<string, unknown> | undefined;
  if (!o) throw notFound('Order not found');
  const { raw_json, ship_address_json, hold_reasons_json, ...rest } = o;
  const raw = parseJson<Record<string, unknown> | null>(raw_json as string, null);
  // Item titles live in the raw payload (no column for them).
  const titles = new Map<string, string>();
  const amzItems = (raw?.orderItems as { orderItemId?: string; product?: { title?: string } }[] | undefined) ?? [];
  for (const i of amzItems) if (i.orderItemId && i.product?.title) titles.set(i.orderItemId, i.product.title);
  for (const s of Object.values((raw?.shipments as Record<string, { orderItems?: { orderItemId?: string | number; title?: string }[] }> | undefined) ?? {}))
    for (const i of s.orderItems ?? []) if (i.orderItemId !== undefined && i.title) titles.set(String(i.orderItemId), i.title);

  return c.json({
    order: { ...rest, ship_address: parseJson(ship_address_json as string, null), hold_reasons: parseJson(hold_reasons_json as string, []) },
    items: (items.results as Record<string, unknown>[]).map(({ components_json, ...x }) => ({
      ...x,
      title: titles.get(String(x.channel_item_id)) ?? null,
      components: parseJson<{ sku: string; qty: number }[]>(components_json as string, []),
    })),
    shipments: shipments.results,
    events: (events.results as Record<string, unknown>[]).map(({ details_json, ...e }) => ({ ...e, details: parseJson(details_json as string, null) })),
    raw: can(c.get('user'), 'integrations.view') ? raw : undefined,
  });
});
