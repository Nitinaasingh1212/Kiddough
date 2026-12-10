// Unified Orders (SPEC 6.2, 17): list, counts, detail, SKU mapping coverage, inline mapping, manual sync.
// Phase 2 is read-only towards the channels: nothing here calls a channel write API.
import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { can, requirePerm } from '../auth';
import { audit, auditStmt, badRequest, forbidden, intParam, istDayStart, notFound, nowIso, parseJson, readBody } from '../lib/util';
import { OPEN_STATUSES } from '../orders/status';
import { syncAccount, syncAllAccounts, syncSkipReason } from '../orders/sync';
import { applyMappingToOrders } from '../orders/upsert';
import { reconcileOrderStock } from '../inventory/ledger';
import { approveOrders, changeOrderState, MAX_APPROVE, precheckOrders } from '../orders/approve';
import { amazonOrderView } from '../orders/view';
import { getAmazonOrder } from '../integrations/amazon';
import type { AccountRow } from '../integrations/health';
import { upsertOrders } from '../orders/upsert';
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
/** Work tabs (our warehouse): FBA orders never show here — Amazon packs and ships them. They get their own "FBA" tab. */
const WORK_TABS = ['pending', 'on_hold', 'in_progress', 'error'];
const ph = (n: number) => Array(n).fill('?').join(',');

orderRoutes.get('/', async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const args: unknown[] = [];
  const now = nowIso();

  if (q.tab === 'fba') {
    where.push(`o.status IN (${ph(OPEN_STATUSES.length)}) AND o.fulfillment_type = ?`);
    args.push(...OPEN_STATUSES, FBA);
  } else if (q.tab && q.tab !== 'all') {
    const st = ORDER_TABS[q.tab];
    if (!st) throw badRequest('Unknown tab');
    where.push(`o.status IN (${ph(st.length)})`);
    args.push(...st);
    if (WORK_TABS.includes(q.tab)) (where.push('o.fulfillment_type IS NOT ?'), args.push(FBA));
  }
  if (q.status) {
    const st = q.status.split(',').filter((s) => ALL_STATUSES.includes(s));
    if (st.length) (where.push(`o.status IN (${ph(st.length)})`), args.push(...st));
  }
  if (q.account) (where.push('o.channel_account_id = ?'), args.push(intParam(q.account, 0)));
  if (q.platform) (where.push('ca.platform = ?'), args.push(q.platform));
  if (q.payment === 'COD' || q.payment === 'PREPAID') (where.push('o.payment_mode = ?'), args.push(q.payment));
  if (q.fulfillment) (where.push('o.fulfillment_type = ?'), args.push(q.fulfillment));
  // Seller-Central-style stages (Home dashboard): payment pending at the channel vs ready to ship.
  if (q.stage === 'pending' || q.stage === 'unshipped') {
    where.push(`o.status IN (${ph(OPEN_STATUSES.length)}) AND ${q.stage === 'pending' ? "o.channel_status = 'PENDING'" : "COALESCE(o.channel_status, '') <> 'PENDING'"}`);
    args.push(...OPEN_STATUSES);
  }
  if (q.unmapped === '1') where.push('EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = o.id AND x.master_sku IS NULL)');
  if (q.due === 'today' || q.due === 'tomorrow') {
    where.push(`o.status IN (${ph(OPEN_STATUSES.length)}) AND o.dispatch_by IS NOT NULL AND o.dispatch_by >= ? AND o.dispatch_by < ?`);
    args.push(...OPEN_STATUSES, q.due === 'today' ? now : istDayStart(1), istDayStart(q.due === 'today' ? 1 : 2));
  }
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
         ${whereSql} ORDER BY ${sort}, o.id LIMIT ? OFFSET ?`,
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
    c.env.DB.prepare('SELECT status, fulfillment_type IS NOT NULL AND fulfillment_type = ? AS fba, COUNT(*) AS n FROM orders GROUP BY status, fba').bind(FBA),
    c.env.DB.prepare(
      `SELECT SUM(CASE WHEN dispatch_by < ? THEN 1 ELSE 0 END) AS overdue, SUM(CASE WHEN dispatch_by >= ? AND dispatch_by < ? THEN 1 ELSE 0 END) AS due_soon
         FROM orders WHERE status IN (${ph(OPEN_STATUSES.length)}) AND fulfillment_type IS NOT ? AND dispatch_by IS NOT NULL`,
    ).bind(now, now, soon, ...OPEN_STATUSES, FBA),
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT o.id) AS orders FROM orders o JOIN order_items x ON x.order_id = o.id WHERE x.master_sku IS NULL AND o.status IN (${ph(OPEN_STATUSES.length)}) AND o.fulfillment_type IS NOT ?`,
    ).bind(...OPEN_STATUSES, FBA),
    c.env.DB.prepare('SELECT id, platform, display_name, tier, enabled, dry_run, last_sync_at, last_sync_status FROM channel_accounts ORDER BY platform, display_name'),
  ]);
  const rowsBy = (byStatus.results as { status: string; fba: number | string | null; n: number | string }[]).map((r) => ({ status: r.status, fba: Number(r.fba) === 1, n: Number(r.n) }));
  const count = (st: string[], fba?: boolean) => rowsBy.filter((r) => st.includes(r.status) && (fba === undefined || r.fba === fba)).reduce((a, r) => a + r.n, 0);
  const tabs: Record<string, number> = { all: rowsBy.reduce((a, r) => a + r.n, 0) };
  for (const [tab, st] of Object.entries(ORDER_TABS)) tabs[tab] = count(st, WORK_TABS.includes(tab) ? false : undefined);
  tabs.fba = count(OPEN_STATUSES, true);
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
    // Newly mapped open orders reserve their stock now (no-op until stock tracking has started).
    const affected = await c.env.DB.prepare('SELECT DISTINCT i.order_id AS id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.channel_account_id = ? AND i.channel_sku = ?')
      .bind(accountId, channelSku)
      .all<{ id: number }>();
    if (affected.results.length) await reconcileOrderStock(c.env.DB, { orderIds: affected.results.map((x) => x.id), userId: user.id });
  }
  return c.json({ results, ok: results.every((r) => r.ok) });
});

// ── Approval desk (SPEC 6.4–6.7). Changes Order Hub only; nothing is sent to a marketplace. ──
const idList = (v: unknown) => {
  const ids = Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  if (!ids.length) throw badRequest('Select at least one order');
  if (ids.length > MAX_APPROVE) throw badRequest(`At most ${MAX_APPROVE} orders at a time`);
  return ids;
};
orderRoutes.post('/approve/precheck', requirePerm('orders.approve'), async (c) => {
  const b = await readBody<{ orderIds?: unknown }>(c);
  const results = await precheckOrders(c.env.DB, idList(b.orderIds));
  const n = (o: string) => results.filter((r) => r.outcome === o).length;
  return c.json({ results, summary: { approve: n('approve'), hold: n('hold'), skip: n('skip') } });
});
orderRoutes.post('/approve', requirePerm('orders.approve'), async (c) => {
  const b = await readBody<{ orderIds?: unknown }>(c);
  return c.json(await approveOrders(c.env.DB, c.get('user').id, idList(b.orderIds)));
});
orderRoutes.post('/:id{[0-9]+}/:action{hold|release|unapprove}', async (c) => {
  const user = c.get('user');
  const action = c.req.param('action') as 'hold' | 'release' | 'unapprove';
  if (!can(user, action === 'unapprove' ? 'orders.approve' : 'orders.hold')) throw forbidden('You do not have permission for this');
  const b = await readBody<{ note?: string }>(c).catch(() => ({}) as { note?: string });
  const note = String(b.note ?? '').trim().slice(0, 500);
  if (action !== 'unapprove' && !note) throw badRequest(action === 'hold' ? 'Give a reason for the hold' : 'Add a note: why is the hold released?');
  const r = await changeOrderState(c.env.DB, user.id, Number(c.req.param('id')), action, note);
  if (!r.ok) throw badRequest(r.error ?? 'Not possible');
  return c.json(r);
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
    amazon: rest.platform === 'amazon' ? amazonOrderView(raw) : null,
    raw: can(c.get('user'), 'integrations.view') ? raw : undefined,
  });
});

/** Re-read one order from the channel (read-only) and store it: fresh status, packages and tracking. */
orderRoutes.post('/:id{[0-9]+}/refresh', async (c) => {
  const id = Number(c.req.param('id'));
  const o = await c.env.DB.prepare('SELECT channel_order_id, channel_account_id FROM orders WHERE id = ?').bind(id).first<{ channel_order_id: string; channel_account_id: number }>();
  if (!o) throw notFound('Order not found');
  const account = await c.env.DB.prepare('SELECT id, platform, tier, display_name, enabled, settings_json FROM channel_accounts WHERE id = ?').bind(o.channel_account_id).first<AccountRow>();
  if (!account || account.platform !== 'amazon' || account.tier !== 'api') throw badRequest('Refresh is available for Amazon API orders');
  try {
    const fresh = await getAmazonOrder(c.env, account, o.channel_order_id);
    const stats = await upsertOrders(c.env.DB, account.id, [fresh], 'poll');
    return c.json({ ok: true, statusChanged: stats.statusChanged });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message.slice(0, 500) }, 502);
  }
});
