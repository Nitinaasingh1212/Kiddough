import { Hono } from 'hono';
import type { AppEnv, Env } from './env';
import { authRoutes, requireAuth, requirePerm } from './auth';
import { HttpError } from './lib/util';
import { alertRoutes } from './routes/alerts';
import { auditRoutes } from './routes/audit';
import { catalogRoutes } from './routes/catalog';
import { devRoutes } from './routes/dev';
import { importRoutes } from './routes/imports';
import { integrationRoutes, runAllHealthChecks } from './routes/integrations';
import { orderRoutes } from './routes/orders';
import { syncAllAccounts } from './orders/sync';
import { settingsRoutes } from './routes/settings';
import { userRoutes } from './routes/users';

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, details: err.details }, err.status as 400);
  console.error(JSON.stringify({ error: err.message, stack: err.stack, path: c.req.path }));
  return c.json({ error: 'Something went wrong on the server. It has been logged.' }, 500);
});

// CSRF: every state-changing API call must carry a custom header, which a cross-site form cannot set.
// (Session cookie is also SameSite=Lax.)
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && c.req.header('x-oh-client') !== '1') {
    return c.json({ error: 'Missing x-oh-client header' }, 403);
  }
  c.header('cache-control', 'no-store');
  await next();
});

app.get('/api/health', (c) => c.json({ ok: true, env: c.env.APP_ENV }));
app.route('/api/auth', authRoutes);

const api = new Hono<AppEnv>();
api.use('*', requireAuth);
api.route('/users', userRoutes);
api.route('/settings', settingsRoutes);
api.route('/audit', auditRoutes);
api.route('/catalog', catalogRoutes);
api.route('/import', importRoutes);
api.route('/integrations', integrationRoutes);
api.route('/alerts', alertRoutes);
api.route('/orders', orderRoutes);
api.route('/dev', devRoutes);

api.get('/dashboard', requirePerm('dashboard.view'), async (c) => {
  const [skus, accounts, runs, orders] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT COUNT(*) AS skus, COALESCE(SUM(is_kit),0) AS kits, COALESCE(SUM(is_spare_part),0) AS spare_parts FROM master_skus WHERE active = 1'),
    c.env.DB.prepare('SELECT id, platform, display_name, tier, enabled, dry_run, health_status, health_checked_at, last_error, last_sync_at, last_sync_status FROM channel_accounts ORDER BY platform, display_name'),
    c.env.DB.prepare('SELECT r.target, r.file_name, r.total_rows, r.created_count, r.updated_count, r.error_count, r.created_at, u.name AS user_name FROM import_runs r LEFT JOIN users u ON u.id = r.created_by ORDER BY r.id DESC LIMIT 5'),
    c.env.DB.prepare(
      `SELECT ca.id, ca.display_name, ca.platform, COUNT(o.id) AS total, COALESCE(SUM(o.status = 'NEW'), 0) AS pending,
              COALESCE(SUM(o.order_date >= ?), 0) AS last_24h
         FROM channel_accounts ca LEFT JOIN orders o ON o.channel_account_id = ca.id GROUP BY ca.id ORDER BY ca.platform, ca.display_name`,
    ).bind(new Date(Date.now() - 86_400_000).toISOString()),
  ]);
  return c.json({ catalog: skus.results[0], accounts: accounts.results, recentImports: runs.results, ordersByAccount: orders.results });
});

app.route('/api', api);
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    // 03:30 UTC = 09:00 IST: daily integration health check (the 9 AM summary email joins it with the approval desk, Phase 3).
    if (event.cron === '30 3 * * *') {
      ctx.waitUntil(
        runAllHealthChecks(env).then(
          (n) => console.log(JSON.stringify({ cron: event.cron, healthChecked: n })),
          (e) => console.error(JSON.stringify({ cron: event.cron, error: String(e) })),
        ),
      );
    }
    // Every 10 minutes: pull orders from every enabled API account (read-only; runs in dry run too).
    if (event.cron === '*/10 * * * *') {
      ctx.waitUntil(
        syncAllAccounts(env).then(
          (r) => console.log(JSON.stringify({ cron: event.cron, synced: r.map((x) => ({ id: x.accountId, ok: x.ok, skipped: x.skipped, created: x.stats?.created })) })),
          (e) => console.error(JSON.stringify({ cron: event.cron, error: String(e) })),
        ),
      );
    }
    // "*/30" tracking sync → Phase 7.
  },
} satisfies ExportedHandler<Env>;

export { app };
