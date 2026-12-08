import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { can } from '../auth';
import { dueIssueCount } from './issues';
import { suppressedListingCount } from './listings';
import { nowIso } from '../lib/util';
import { OPEN_STATUSES } from '../orders/status';
import { getSetting } from './settings';

export interface Banner {
  level: 'red' | 'amber';
  kind: string;
  message: string;
  link?: string;
}

export const alertRoutes = new Hono<AppEnv>();

/** Polled by every page (SPEC 6.9): kill switch, order SLA (overdue / due soon), failing integrations and syncs. */
alertRoutes.get('/banners', async (c) => {
  const banners: Banner[] = [];
  if (await getSetting<boolean>(c.env.DB, 'safety.kill_switch')) {
    banners.push({ level: 'red', kind: 'kill_switch', message: 'KILL SWITCH ON: all outbound writes and auto-approval are paused.', link: '/settings' });
  }
  const bad = await c.env.DB.prepare(
    "SELECT id, display_name, platform, health_status, last_error FROM channel_accounts WHERE enabled = 1 AND health_status IN ('unhealthy','needs_login') ORDER BY display_name",
  ).all<{ id: number; display_name: string; health_status: string; last_error: string | null }>();
  for (const a of bad.results) {
    banners.push({
      level: 'red',
      kind: a.health_status === 'needs_login' ? 'needs_login' : 'integration_unhealthy',
      message: a.health_status === 'needs_login' ? `${a.display_name}: needs a human login on the Channel Bridge.` : `${a.display_name} integration is failing: ${a.last_error ?? 'see Integrations'}`,
      link: `/integrations/${a.id}`,
    });
  }

  // Order SLA (FBA orders are Amazon's job, so they never count).
  const now = nowIso();
  const hours = await getSetting<number>(c.env.DB, 'ops.due_soon_hours');
  const sla = await c.env.DB.prepare(
    `SELECT SUM(CASE WHEN dispatch_by < ? THEN 1 ELSE 0 END) AS overdue, SUM(CASE WHEN dispatch_by >= ? AND dispatch_by < ? THEN 1 ELSE 0 END) AS soon
       FROM orders WHERE status IN (${OPEN_STATUSES.map(() => '?').join(',')}) AND fulfillment_type IS NOT 'AMAZON_FBA' AND dispatch_by IS NOT NULL`,
  )
    .bind(now, now, new Date(Date.now() + hours * 3_600_000).toISOString(), ...OPEN_STATUSES)
    .first<{ overdue: number | null; soon: number | null }>();
  if (sla?.overdue) banners.push({ level: 'red', kind: 'orders_overdue', message: `${sla.overdue} order(s) are past their dispatch-by time.`, link: '/orders?due=overdue' });
  if (sla?.soon) banners.push({ level: 'red', kind: 'orders_due_soon', message: `${sla.soon} order(s) must be dispatched within ${hours} hours.`, link: '/orders?due=soon' });

  const syncBad = await c.env.DB.prepare(
    "SELECT id, display_name, last_sync_status FROM channel_accounts WHERE enabled = 1 AND tier = 'api' AND last_sync_status LIKE 'error:%' ORDER BY display_name",
  ).all<{ id: number; display_name: string; last_sync_status: string }>();
  for (const a of syncBad.results) {
    banners.push({ level: 'red', kind: 'sync_failing', message: `${a.display_name}: order sync failing (${a.last_sync_status.slice(7, 160)})`, link: `/integrations/${a.id}` });
  }
  if (can(c.get('user'), 'catalog.view')) {
    const sup = await suppressedListingCount(c.env.DB);
    if (sup) banners.push({ level: 'red', kind: 'listings_suppressed', message: `${sup} listing(s) are suppressed: buyers cannot see them.`, link: '/listings?filter=suppressed' });
  }
  if (can(c.get('user'), 'issues.view')) {
    const due = await dueIssueCount(c.env.DB);
    if (due) banners.push({ level: 'amber', kind: 'issues_due', message: `${due} issue(s) are due for follow-up.`, link: '/issues?due=1' });
  }
  return c.json({ banners });
});
