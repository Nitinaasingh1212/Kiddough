import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { intParam } from '../lib/util';

export const auditRoutes = new Hono<AppEnv>();
auditRoutes.use('*', requirePerm('audit.view'));

auditRoutes.get('/', async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const vals: unknown[] = [];
  if (q.entity) (where.push('a.entity = ?'), vals.push(q.entity));
  if (q.entity_id) (where.push('a.entity_id = ?'), vals.push(q.entity_id));
  if (q.user_id) (where.push('a.user_id = ?'), vals.push(Number(q.user_id)));
  if (q.action) (where.push('a.action LIKE ?'), vals.push(`${q.action}%`));
  if (q.before) (where.push('a.id < ?'), vals.push(Number(q.before)));
  const limit = intParam(q.limit, 100, 1, 500);
  const r = await c.env.DB.prepare(
    `SELECT a.id, a.user_id, u.name AS user_name, a.action, a.entity, a.entity_id, a.details_json, a.created_at
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY a.id DESC LIMIT ?`,
  )
    .bind(...vals, limit)
    .all();
  return c.json({ rows: r.results });
});
