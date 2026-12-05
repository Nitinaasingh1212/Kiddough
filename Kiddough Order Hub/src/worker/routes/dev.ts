// DEV ONLY (APP_ENV=development): load / remove demo orders so the Orders flow can be tried before real API credentials exist.
// Demo orders go through the real normalizers and the real upsert, into two disabled accounts named "Demo Amazon" / "Demo Flipkart".
import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { demoAmazonOrders, demoFlipkartShipments } from '../dev/fixtures';
import { normalizeAmazonOrder } from '../integrations/amazon';
import { normalizeFlipkartShipments } from '../integrations/flipkart';
import { audit, forbidden, nowIso } from '../lib/util';
import { upsertOrders } from '../orders/upsert';

export const devRoutes = new Hono<AppEnv>();
devRoutes.use('*', async (c, next) => {
  if (c.env.APP_ENV !== 'development') throw forbidden('Demo data is only available in local development');
  await next();
});
devRoutes.use('*', requirePerm('settings.manage'));

const DEMO = [
  { platform: 'amazon', name: 'Demo Amazon' },
  { platform: 'flipkart', name: 'Demo Flipkart' },
] as const;

async function demoAccountId(db: D1Database, platform: string, name: string): Promise<number> {
  const found = await db.prepare('SELECT id FROM channel_accounts WHERE platform = ? AND display_name = ?').bind(platform, name).first<{ id: number }>();
  if (found) return found.id;
  // enabled = 0: the cron sync and health checks skip it, so it never calls a real API.
  const r = await db
    .prepare("INSERT INTO channel_accounts (platform, display_name, tier, enabled, dry_run, health_status, settings_json, created_at, updated_at) VALUES (?, ?, 'api', 0, 1, 'unknown', '{\"demo\":true}', ?, ?)")
    .bind(platform, name, nowIso(), nowIso())
    .run();
  return r.meta.last_row_id as number;
}

devRoutes.post('/demo-orders', async (c) => {
  const db = c.env.DB;
  const amazonId = await demoAccountId(db, DEMO[0].platform, DEMO[0].name);
  const flipkartId = await demoAccountId(db, DEMO[1].platform, DEMO[1].name);
  const amazon = await upsertOrders(db, amazonId, demoAmazonOrders().map(normalizeAmazonOrder), 'import');
  const flipkart = await upsertOrders(db, flipkartId, normalizeFlipkartShipments(demoFlipkartShipments()), 'import');
  await audit(db, c.get('user').id, 'dev.demo_orders.load', null, null, { amazon, flipkart });
  return c.json({ ok: true, amazon, flipkart });
});

devRoutes.delete('/demo-orders', async (c) => {
  const db = c.env.DB;
  const ids = (
    await db.prepare(`SELECT id FROM channel_accounts WHERE (platform, display_name) IN (VALUES ('amazon','Demo Amazon'), ('flipkart','Demo Flipkart'))`).all<{ id: number }>()
  ).results.map((r) => r.id);
  if (!ids.length) return c.json({ ok: true, removed: 0 });
  const inAcc = `(${ids.map(() => '?').join(',')})`;
  const inOrders = `(SELECT id FROM orders WHERE channel_account_id IN ${inAcc})`;
  const res = await db.batch([
    db.prepare(`DELETE FROM order_events WHERE order_id IN ${inOrders}`).bind(...ids),
    db.prepare(`DELETE FROM order_items WHERE order_id IN ${inOrders}`).bind(...ids),
    db.prepare(`DELETE FROM shipments WHERE order_id IN ${inOrders}`).bind(...ids),
    db.prepare(`DELETE FROM orders WHERE channel_account_id IN ${inAcc}`).bind(...ids),
    db.prepare(`DELETE FROM channel_listings WHERE channel_account_id IN ${inAcc}`).bind(...ids),
    db.prepare(`DELETE FROM channel_listings_cache WHERE channel_account_id IN ${inAcc}`).bind(...ids),
    db.prepare(`DELETE FROM channel_accounts WHERE id IN ${inAcc}`).bind(...ids),
  ]);
  await audit(db, c.get('user').id, 'dev.demo_orders.remove', null, null, { accounts: ids });
  return c.json({ ok: true, removedOrders: res[3].meta.changes });
});
