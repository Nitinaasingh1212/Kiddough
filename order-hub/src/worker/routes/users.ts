import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { hashUserPin, nameKey, requirePerm } from '../auth';
import { isValidPin } from '../lib/crypto';
import { audit, badRequest, conflict, notFound, nowIso, readBody } from '../lib/util';

const ROLES = ['admin', 'manager', 'packer', 'accounts'] as const;
type Role = (typeof ROLES)[number];

export const userRoutes = new Hono<AppEnv>();
userRoutes.use('*', requirePerm('users.manage'));

userRoutes.get('/', async (c) => {
  const r = await c.env.DB.prepare(
    'SELECT id, name, role, active, failed_attempts, locked_until, sound_alerts, created_at, updated_at FROM users ORDER BY active DESC, name',
  ).all();
  const perms = await c.env.DB.prepare('SELECT role, permission FROM roles_permissions ORDER BY role, permission').all<{ role: string; permission: string }>();
  return c.json({ users: r.results, roles: ROLES, permissions: perms.results });
});

userRoutes.post('/', async (c) => {
  const b = await readBody<{ name?: string; role?: string; pin?: string }>(c);
  const name = String(b.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 60) throw badRequest('Name must be 2–60 characters');
  if (!ROLES.includes(b.role as Role)) throw badRequest('Choose a role');
  if (!isValidPin(b.pin)) throw badRequest('PIN must be 4–6 digits');
  const exists = await c.env.DB.prepare('SELECT id FROM users WHERE name_key = ?').bind(nameKey(name)).first();
  if (exists) throw conflict('A user with this name already exists');
  const res = await c.env.DB.prepare('INSERT INTO users (name, name_key, pin_hash, role) VALUES (?, ?, ?, ?)')
    .bind(name, nameKey(name), await hashUserPin(c.env, b.pin), b.role)
    .run();
  await audit(c.env.DB, c.get('user').id, 'user.create', 'user', res.meta.last_row_id, { name, role: b.role });
  return c.json({ id: res.meta.last_row_id }, 201);
});

userRoutes.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody<{ name?: string; role?: string; active?: boolean; pin?: string; unlock?: boolean }>(c);
  const user = await c.env.DB.prepare('SELECT id, name, role, active FROM users WHERE id = ?').bind(id).first<{ id: number; name: string; role: Role; active: number }>();
  if (!user) throw notFound('User not found');

  const sets: string[] = [];
  const vals: unknown[] = [];
  const changes: Record<string, unknown> = {};
  let killSessions = false;

  if (b.name !== undefined) {
    const name = String(b.name).trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 60) throw badRequest('Name must be 2–60 characters');
    const dup = await c.env.DB.prepare('SELECT id FROM users WHERE name_key = ? AND id <> ?').bind(nameKey(name), id).first();
    if (dup) throw conflict('A user with this name already exists');
    sets.push('name = ?', 'name_key = ?');
    vals.push(name, nameKey(name));
    changes.name = name;
  }
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role as Role)) throw badRequest('Unknown role');
    sets.push('role = ?');
    vals.push(b.role);
    changes.role = b.role;
  }
  if (b.active !== undefined) {
    sets.push('active = ?');
    vals.push(b.active ? 1 : 0);
    changes.active = b.active;
    if (!b.active) killSessions = true;
  }
  if (b.pin !== undefined) {
    if (!isValidPin(b.pin)) throw badRequest('PIN must be 4–6 digits');
    sets.push('pin_hash = ?', 'failed_attempts = 0', 'locked_until = NULL');
    vals.push(await hashUserPin(c.env, b.pin));
    changes.pin = 'reset';
    killSessions = true;
  }
  if (b.unlock) {
    sets.push('failed_attempts = 0', 'locked_until = NULL');
    changes.unlock = true;
  }
  if (!sets.length) throw badRequest('Nothing to change');

  // Never leave the system without an active admin.
  const losesAdmin = user.role === 'admin' && user.active && ((b.role !== undefined && b.role !== 'admin') || b.active === false);
  if (losesAdmin) {
    const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?").bind(id).first<{ n: number }>();
    if (!n?.n) throw conflict('This is the last active admin. Make someone else admin first.');
  }

  sets.push('updated_at = ?');
  vals.push(nowIso());
  const stmts = [c.env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id)];
  if (killSessions) stmts.push(c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
  await c.env.DB.batch(stmts);
  await audit(c.env.DB, c.get('user').id, 'user.update', 'user', id, changes);
  return c.json({ ok: true });
});
