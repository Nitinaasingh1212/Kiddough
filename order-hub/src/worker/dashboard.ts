// Home dashboard: Seller-Central-style order board per fulfilment type, plus listings / returns / issues counts.
import { istDayStart } from './lib/util';
import { OPEN_STATUSES } from './orders/status';
import { ORDER_TABS } from './routes/orders';
import { ACTIVE_ISSUE_STATUSES, dueIssueCount } from './routes/issues';


const ph = (n: number) => Array(n).fill('?').join(',');

export interface BoardRow {
  platform: string;
  fulfillment_type: string | null;
  pending: number;
  unshipped: number;
  cancelled_7d: number;
  sent_7d: number;
  late: number;
  ship_today: number;
  ship_tomorrow: number;
  last_24h: number;
}

export async function dashboardBoard(db: D1Database, now = Date.now()) {
  const nowIso = new Date(now).toISOString();
  const d7 = new Date(now - 7 * 86_400_000).toISOString();
  const d30 = new Date(now - 30 * 86_400_000).toISOString();
  const h24 = new Date(now - 86_400_000).toISOString();
  const tomorrow = istDayStart(1, now);
  const dayAfter = istDayStart(2, now);
  const open = `o.status IN (${ph(OPEN_STATUSES.length)})`;
  const shipped = ORDER_TABS.shipped;
  const due = `${open} AND o.dispatch_by IS NOT NULL`;
  const [board, listings, returns, issues] = await db.batch([
    db
      .prepare(
        `SELECT ca.platform, o.fulfillment_type,
                COALESCE(SUM(CASE WHEN ${open} AND o.channel_status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending,
                COALESCE(SUM(CASE WHEN ${open} AND COALESCE(o.channel_status, '') <> 'PENDING' THEN 1 ELSE 0 END), 0) AS unshipped,
                COALESCE(SUM(CASE WHEN o.status = 'CANCELLED' AND o.order_date >= ? THEN 1 ELSE 0 END), 0) AS cancelled_7d,
                COALESCE(SUM(CASE WHEN o.status IN (${ph(shipped.length)}) AND o.order_date >= ? THEN 1 ELSE 0 END), 0) AS sent_7d,
                COALESCE(SUM(CASE WHEN ${due} AND o.dispatch_by < ? THEN 1 ELSE 0 END), 0) AS late,
                COALESCE(SUM(CASE WHEN ${due} AND o.dispatch_by >= ? AND o.dispatch_by < ? THEN 1 ELSE 0 END), 0) AS ship_today,
                COALESCE(SUM(CASE WHEN ${due} AND o.dispatch_by >= ? AND o.dispatch_by < ? THEN 1 ELSE 0 END), 0) AS ship_tomorrow,
                COALESCE(SUM(CASE WHEN o.order_date >= ? THEN 1 ELSE 0 END), 0) AS last_24h
           FROM orders o JOIN channel_accounts ca ON ca.id = o.channel_account_id
          GROUP BY ca.platform, o.fulfillment_type
          ORDER BY ca.platform, o.fulfillment_type`,
      )
      .bind(
        ...OPEN_STATUSES,
        ...OPEN_STATUSES,
        d7,
        ...shipped,
        d7,
        ...OPEN_STATUSES,
        nowIso,
        ...OPEN_STATUSES,
        nowIso,
        tomorrow,
        ...OPEN_STATUSES,
        tomorrow,
        dayAfter,
        h24,
      ),
    db.prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN error_count > 0 OR warning_count > 0 THEN 1 ELSE 0 END), 0) AS issues,
              COALESCE(SUM(CASE WHEN error_count > 0 THEN 1 ELSE 0 END), 0) AS errors,
              COALESCE(SUM(CASE WHEN suppressed = 1 THEN 1 ELSE 0 END), 0) AS suppressed
         FROM channel_listings_cache`,
    ),
    db
      .prepare(
        `SELECT COUNT(*) AS last_30d, COALESCE(SUM(CASE WHEN status = 'EXPECTED' THEN 1 ELSE 0 END), 0) AS expected
           FROM returns WHERE created_at >= ?`,
      )
      .bind(d30),
    db.prepare(`SELECT COUNT(*) AS open FROM issues WHERE status IN (${ph(ACTIVE_ISSUE_STATUSES.length)})`).bind(...ACTIVE_ISSUE_STATUSES),
  ]);
  const num = (r: unknown) => Object.fromEntries(Object.entries(r as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' && k !== 'platform' && k !== 'fulfillment_type' ? Number(v) : v]));
  return {
    board: (board.results as unknown[]).map(num) as unknown as BoardRow[],
    listings: num(listings.results[0]) as { total: number; issues: number; errors: number; suppressed: number },
    returns: num(returns.results[0]) as { last_30d: number; expected: number },
    issues: { open: Number((issues.results[0] as { open: number }).open), due: await dueIssueCount(db) },
    ranges: { since7d: d7, tomorrow, dayAfter },
  };
}
