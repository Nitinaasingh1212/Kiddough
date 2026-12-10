// Approval desk (SPEC 6.4–6.7), step 1: approve in Order Hub with pre-checks and holds.
// Nothing here calls a marketplace. The channel step that follows an approval (Easy Ship pickup + label,
// courier AWB, Flipkart label) is recorded on the job as "planned"; it will run only once it is built and the
// account's dry run is off (and the kill switch is off).
import { getSettings } from '../routes/settings';
import { auditStmt, nowIso, parseJson } from '../lib/util';

export type Outcome = 'approve' | 'hold' | 'skip';
export interface CheckResult {
  orderId: number;
  channelOrderId: string;
  accountName: string | null;
  fulfillment: string | null;
  outcome: Outcome;
  /** Why it goes on hold (outcome 'hold') or why it is left alone (outcome 'skip'). */
  reasons: string[];
  /** Approved anyway, but worth a look. */
  warnings: string[];
  /** What happens on the channel next (not sent yet). */
  nextStep: string;
}

interface OrderRow {
  id: number;
  channel_order_id: string;
  channel_account_id: number;
  account_name: string | null;
  platform: string | null;
  dry_run: number | null;
  fulfillment_type: string | null;
  payment_mode: string | null;
  status: string;
  channel_status: string | null;
  dispatch_by: string | null;
  total_paise: number;
  buyer_phone: string | null;
  ship_pincode: string | null;
  order_date: string;
}

export const MAX_APPROVE = 500;

export function nextChannelStep(platform: string | null, fulfillment: string | null): string {
  if (fulfillment === 'AMAZON_EASY_SHIP') return 'Amazon Easy Ship: schedule the pickup slot and download label + invoice';
  if (fulfillment === 'AMAZON_SELF_SHIP') return 'Self Ship: book the AWB with your courier, then confirm shipment with tracking on Amazon';
  if (platform === 'flipkart') return 'Flipkart: generate label + invoice, then Ready to Dispatch';
  if (platform === 'shopify') return 'Website: book the AWB with your courier and create the fulfillment';
  return 'Accept on the channel panel';
}

const ph = (n: number) => Array(n).fill('?').join(',');

/** Run the approval checks for these orders. Read-only. */
export async function precheckOrders(db: D1Database, orderIds: number[], now = Date.now()): Promise<CheckResult[]> {
  const ids = [...new Set(orderIds.filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAX_APPROVE);
  if (!ids.length) return [];
  const s = await getSettings(db);
  const [orders, items, risks] = await db.batch([
    db
      .prepare(
        `SELECT o.id, o.channel_order_id, o.channel_account_id, ca.display_name AS account_name, ca.platform, ca.dry_run, o.fulfillment_type, o.payment_mode,
                o.status, o.channel_status, o.dispatch_by, o.total_paise, o.buyer_phone, o.ship_pincode, o.order_date
           FROM orders o LEFT JOIN channel_accounts ca ON ca.id = o.channel_account_id WHERE o.id IN (${ph(ids.length)})`,
      )
      .bind(...ids),
    db.prepare(`SELECT order_id, channel_sku, master_sku FROM order_items WHERE order_id IN (${ph(ids.length)}) ORDER BY id`).bind(...ids),
    db.prepare("SELECT type, value, reason FROM risk_lists WHERE type IN ('pincode', 'phone')"),
  ]);
  const itemsBy = new Map<number, { channel_sku: string; master_sku: string | null }[]>();
  for (const i of items.results as { order_id: number; channel_sku: string; master_sku: string | null }[]) {
    if (!itemsBy.has(i.order_id)) itemsBy.set(i.order_id, []);
    itemsBy.get(i.order_id)!.push(i);
  }
  const risk = new Map((risks.results as { type: string; value: string; reason: string | null }[]).map((r) => [`${r.type}:${r.value}`, r.reason]));

  // Stock (only once stock tracking has started): what each order holds, against what is on the shelf.
  const stockOn = s['approval.check_stock'] !== false && !!s['inventory.start_at'];
  const holdsBy = new Map<number, { sku: string; qty: number }[]>();
  const level = new Map<string, { on_hand: number; reserved: number }>();
  if (stockOn) {
    const h = await db.prepare(`SELECT order_id, master_sku, SUM(qty) AS qty FROM order_stock WHERE hold = 'reserved' AND order_id IN (${ph(ids.length)}) GROUP BY order_id, master_sku`).bind(...ids).all<{ order_id: number; master_sku: string; qty: number }>();
    for (const x of h.results) {
      if (!holdsBy.has(x.order_id)) holdsBy.set(x.order_id, []);
      holdsBy.get(x.order_id)!.push({ sku: x.master_sku, qty: Number(x.qty) });
    }
    const skus = [...new Set(h.results.map((x) => x.master_sku))];
    if (skus.length) {
      const l = await db.prepare(`SELECT master_sku, SUM(on_hand) AS on_hand, SUM(reserved) AS reserved FROM stock_levels WHERE master_sku IN (${ph(skus.length)}) GROUP BY master_sku`).bind(...skus).all<{ master_sku: string; on_hand: number; reserved: number }>();
      for (const x of l.results) level.set(x.master_sku, { on_hand: Number(x.on_hand), reserved: Number(x.reserved) });
    }
  }
  const codMax = Number(s['approval.cod_max_paise'] ?? 0);
  const out: CheckResult[] = [];

  for (const o of orders.results as OrderRow[]) {
    const reasons: string[] = [];
    const warnings: string[] = [];
    let outcome: Outcome = 'approve';
    const skip = (why: string) => ((outcome = 'skip'), reasons.push(why));

    if (o.fulfillment_type === 'AMAZON_FBA') skip('FBA: Amazon packs and ships it, nothing to approve');
    else if (o.status !== 'NEW') skip(o.status === 'ON_HOLD' ? 'On hold: release the hold first' : `Already ${o.status.toLowerCase().replace(/_/g, ' ')}`);
    else if (o.platform === 'amazon' && o.channel_status === 'PENDING') skip('Amazon has not confirmed the payment yet (Pending); it moves to Unshipped on its own');
    else {
      const its = itemsBy.get(o.id) ?? [];
      if (!its.length) reasons.push('Order has no items');
      if (s['approval.check_sku_mapped'] !== false) {
        const unmapped = its.filter((i) => !i.master_sku).map((i) => i.channel_sku);
        if (unmapped.length) reasons.push(`SKU not mapped: ${unmapped.join(', ')}`);
      }
      const cod = o.payment_mode === 'COD';
      if (cod && codMax > 0 && o.total_paise > codMax) reasons.push(`COD above ₹${(codMax / 100).toLocaleString('en-IN')} limit`);
      if (cod && s['approval.check_risk_lists'] !== false) {
        const pin = o.ship_pincode && risk.has(`pincode:${o.ship_pincode}`);
        if (pin) reasons.push(`COD to blocked pincode ${o.ship_pincode}${risk.get(`pincode:${o.ship_pincode}`) ? ` (${risk.get(`pincode:${o.ship_pincode}`)})` : ''}`);
        if (o.buyer_phone && risk.has(`phone:${o.buyer_phone}`)) reasons.push('COD from a phone number on the risk list');
      }
      if (stockOn) {
        for (const h of holdsBy.get(o.id) ?? []) {
          const l = level.get(h.sku) ?? { on_hand: 0, reserved: 0 };
          if (l.on_hand < h.qty) reasons.push(`Out of stock: ${h.sku} (need ${h.qty}, on shelf ${l.on_hand})`);
          else if (l.on_hand < l.reserved) warnings.push(`Stock short for all open orders: ${h.sku} (on shelf ${l.on_hand}, open orders need ${l.reserved})`);
        }
      }
      if (o.dispatch_by && Date.parse(o.dispatch_by) < now) warnings.push('Past dispatch-by: ship today');
      if (reasons.length) outcome = 'hold';
    }
    out.push({
      orderId: o.id,
      channelOrderId: o.channel_order_id,
      accountName: o.account_name,
      fulfillment: o.fulfillment_type,
      outcome,
      reasons,
      warnings,
      nextStep: nextChannelStep(o.platform, o.fulfillment_type),
    });
  }

  // Duplicate suspicion (same phone + same master SKU within 24 h, another live order).
  if (s['approval.check_duplicates'] !== false) {
    const cands = (orders.results as OrderRow[]).filter((o) => o.buyer_phone && out.find((r) => r.orderId === o.id)?.outcome === 'approve');
    for (const o of cands) {
      const skus = (itemsBy.get(o.id) ?? []).map((i) => i.master_sku).filter((x): x is string => !!x);
      if (!skus.length) continue;
      const t = Date.parse(o.order_date);
      const dup = await db
        .prepare(
          `SELECT o2.channel_order_id FROM orders o2 JOIN order_items x2 ON x2.order_id = o2.id
            WHERE o2.id <> ? AND o2.buyer_phone = ? AND o2.status <> 'CANCELLED' AND x2.master_sku IN (${ph(skus.length)})
              AND o2.order_date >= ? AND o2.order_date <= ? LIMIT 1`,
        )
        .bind(o.id, o.buyer_phone, ...skus, new Date(t - 86_400_000).toISOString(), new Date(t + 86_400_000).toISOString())
        .first<{ channel_order_id: string }>();
      if (dup) {
        const r = out.find((x) => x.orderId === o.id)!;
        r.outcome = 'hold';
        r.reasons.push(`Possible duplicate of ${dup.channel_order_id} (same phone and product within 24 h)`);
      }
    }
  }
  const order = new Map(ids.map((id, i) => [id, i]));
  return out.sort((a, b) => order.get(a.orderId)! - order.get(b.orderId)!);
}

export interface ApproveResult {
  jobId: number | null;
  approved: number;
  held: number;
  skipped: number;
  results: (CheckResult & { applied: boolean })[];
}

/** Approve the orders that pass, put the others on hold. One job records every order and its planned channel step. */
export async function approveOrders(db: D1Database, userId: number, orderIds: number[]): Promise<ApproveResult> {
  const checks = await precheckOrders(db, orderIds);
  const acting = checks.filter((r) => r.outcome !== 'skip');
  const now = nowIso();
  let jobId: number | null = null;
  if (acting.length) {
    const dry = await db
      .prepare(`SELECT MIN(dry_run) AS d FROM channel_accounts WHERE id IN (SELECT channel_account_id FROM orders WHERE id IN (${ph(acting.length)}))`)
      .bind(...acting.map((r) => r.orderId))
      .first<{ d: number | null }>();
    const job = await db
      .prepare("INSERT INTO jobs (type, ref, created_by, status, total, dry_run, created_at) VALUES ('approve', ?, ?, 'running', ?, ?, ?)")
      .bind(`${acting.length} order(s)`, userId, acting.length, dry?.d === 0 ? 0 : 1, now)
      .run();
    jobId = Number(job.meta.last_row_id);
  }
  const results: ApproveResult['results'] = [];
  for (const r of checks) {
    if (r.outcome === 'skip') {
      results.push({ ...r, applied: false });
      continue;
    }
    const to = r.outcome === 'approve' ? 'APPROVED' : 'ON_HOLD';
    // Conditional update: only from NEW, so two people approving at once cannot double-apply.
    const upd =
      to === 'APPROVED'
        ? db
            .prepare("UPDATE orders SET status = 'APPROVED', approved_by = ?, approved_at = ?, approval_job_id = ?, hold_reasons_json = '[]', updated_at = ? WHERE id = ? AND status = 'NEW'")
            .bind(userId, now, jobId, now, r.orderId)
        : db.prepare("UPDATE orders SET status = 'ON_HOLD', hold_reasons_json = ?, updated_at = ? WHERE id = ? AND status = 'NEW'").bind(JSON.stringify(r.reasons), now, r.orderId);
    const res = await upd.run();
    const applied = (res.meta.changes ?? 0) > 0;
    const stmts: D1PreparedStatement[] = [
      db
        .prepare('INSERT INTO job_items (job_id, item_ref, status, request_json, response_json, error, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(
          jobId,
          String(r.orderId),
          !applied ? 'skipped' : to === 'APPROVED' ? 'approved' : 'held',
          JSON.stringify({ channelOrderId: r.channelOrderId, nextStep: r.nextStep }),
          JSON.stringify({ channel: 'not sent: the channel step is not built yet / dry run', warnings: r.warnings }),
          !applied ? 'Order changed meanwhile (no longer pending)' : to === 'ON_HOLD' ? r.reasons.join('; ') : null,
          now,
        ),
    ];
    if (applied) {
      stmts.push(
        db
          .prepare("INSERT INTO order_events (order_id, source, old_status, new_status, details_json, created_at) VALUES (?, 'user', 'NEW', ?, ?, ?)")
          .bind(r.orderId, to, JSON.stringify({ by: userId, jobId, reasons: r.reasons, warnings: r.warnings }), now),
      );
    }
    await db.batch(stmts);
    results.push({ ...r, applied, outcome: applied ? r.outcome : 'skip', reasons: applied ? r.reasons : ['Order changed meanwhile (no longer pending)'] });
  }
  const approved = results.filter((r) => r.applied && r.outcome === 'approve').length;
  const held = results.filter((r) => r.applied && r.outcome === 'hold').length;
  const skipped = results.length - approved - held;
  if (jobId !== null) {
    await db.batch([
      db.prepare("UPDATE jobs SET status = 'finished', succeeded = ?, failed = ?, finished_at = ? WHERE id = ?").bind(approved, acting.length - approved, nowIso(), jobId),
      auditStmt(db, userId, 'orders.approve', 'job', String(jobId), { approved, held, skipped, orders: results.map((r) => r.orderId).slice(0, 200) }),
    ]);
  }
  return { jobId, approved, held, skipped, results };
}

type OrderAction = 'hold' | 'release' | 'unapprove';
/** Manual hold, release a hold (back to pending), or move an approved order back to pending. */
export async function changeOrderState(db: D1Database, userId: number, orderId: number, action: OrderAction, note: string): Promise<{ ok: boolean; status?: string; error?: string }> {
  const o = await db.prepare('SELECT status, hold_reasons_json, fulfillment_type FROM orders WHERE id = ?').bind(orderId).first<{ status: string; hold_reasons_json: string; fulfillment_type: string | null }>();
  if (!o) return { ok: false, error: 'Order not found' };
  if (o.fulfillment_type === 'AMAZON_FBA') return { ok: false, error: 'FBA orders are handled by Amazon' };
  const now = nowIso();
  const rules: Record<OrderAction, { from: string[]; to: string }> = {
    hold: { from: ['NEW', 'APPROVED'], to: 'ON_HOLD' },
    release: { from: ['ON_HOLD'], to: 'NEW' },
    unapprove: { from: ['APPROVED'], to: 'NEW' },
  };
  const rule = rules[action];
  if (!rule.from.includes(o.status)) return { ok: false, error: `Not possible while the order is ${o.status.toLowerCase().replace(/_/g, ' ')}` };
  const reasons = action === 'hold' ? [...parseJson<string[]>(o.hold_reasons_json, []), `Held by staff: ${note}`] : [];
  const res = await db
    .prepare(
      `UPDATE orders SET status = ?, hold_reasons_json = ?, ${action === 'unapprove' ? 'approved_by = NULL, approved_at = NULL, approval_job_id = NULL,' : ''} updated_at = ? WHERE id = ? AND status = ?`,
    )
    .bind(rule.to, JSON.stringify(reasons), now, orderId, o.status)
    .run();
  if (!(res.meta.changes ?? 0)) return { ok: false, error: 'Order changed meanwhile; reload and try again' };
  await db.batch([
    db
      .prepare("INSERT INTO order_events (order_id, source, old_status, new_status, details_json, created_at) VALUES (?, 'user', ?, ?, ?, ?)")
      .bind(orderId, o.status, rule.to, JSON.stringify({ by: userId, action, note }), now),
    auditStmt(db, userId, `orders.${action}`, 'order', String(orderId), { from: o.status, to: rule.to, note }),
  ]);
  return { ok: true, status: rule.to };
}
