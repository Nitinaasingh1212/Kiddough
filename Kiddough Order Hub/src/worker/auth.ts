import { Hono, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv, Env, SessionUser } from './env';
import { hashPin, isValidPin, randomHex, sha256Hex, timingSafeEqualStr, verifyPin } from './lib/crypto';
import { HttpError, audit, badRequest, forbidden, nowIso, readBody } from './lib/util';

export const SESSION_COOKIE = 'oh_session';
const SESSION_HOURS = 12;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

function pepper(env: Env): string {
  if (!env.PIN_PEPPER || env.PIN_PEPPER.length < 16) throw new HttpError(500, 'Server misconfigured: PIN_PEPPER secret missing or too short');
  return env.PIN_PEPPER;
}

export async function hashUserPin(env: Env, pin: string) {
  return hashPin(pin, pepper(env));
}

async function permissionsFor(db: D1Database, role: string): Promise<string[]> {
  const r = await db.prepare('SELECT permission FROM roles_permissions WHERE role = ?').bind(role).all<{ permission: string }>();
  return r.results.map((x) => x.permission);
}

export function can(user: SessionUser, permission: string): boolean {
  return user.permissions.includes('*') || user.permissions.includes(permission);
}

/** Session middleware: sets c.var.user or returns 401. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ error: 'Not logged in' }, 401);
  const tokenHash = await sha256Hex(token);
  const now = nowIso();
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.name, u.role, u.sound_alerts, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
  )
    .bind(tokenHash, now)
    .first<{ id: number; name: string; role: SessionUser['role']; sound_alerts: number; last_seen_at: string }>();
  if (!row) {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ error: 'Session expired, please log in again' }, 401);
  }
  // Touch last_seen at most once a minute to keep writes low.
  if (Date.parse(now) - Date.parse(row.last_seen_at) > 60_000) {
    c.executionCtx.waitUntil(c.env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').bind(now, tokenHash).run());
  }
  c.set('user', { id: row.id, name: row.name, role: row.role, sound_alerts: row.sound_alerts, permissions: await permissionsFor(c.env.DB, row.role) });
  await next();
};

export const requirePerm =
  (permission: string): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (!can(c.get('user'), permission)) throw forbidden();
    await next();
  };

async function createSession(c: Parameters<MiddlewareHandler<AppEnv>>[0], userId: number) {
  const token = randomHex(32);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_HOURS * 3600_000);
  await c.env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now.toISOString(), expires.toISOString(), now.toISOString(), (c.req.header('user-agent') ?? '').slice(0, 200))
    .run();
  const secure = new URL(c.req.url).protocol === 'https:';
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure, sameSite: 'Lax', path: '/', maxAge: SESSION_HOURS * 3600 });
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.get('/setup-status', async (c) => {
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  return c.json({ needsSetup: (n?.n ?? 0) === 0 });
});

/** Creates the first admin on an empty database. Requires the SETUP_TOKEN secret. */
authRoutes.post('/setup', async (c) => {
  const body = await readBody<{ setupToken?: string; name?: string; pin?: string }>(c);
  if (!c.env.SETUP_TOKEN) throw new HttpError(500, 'SETUP_TOKEN secret is not set on the server');
  if (!body.setupToken || !timingSafeEqualStr(body.setupToken, c.env.SETUP_TOKEN)) throw forbidden('Wrong setup token');
  const name = String(body.name ?? '').trim();
  if (name.length < 2) throw badRequest('Name must be at least 2 characters');
  if (!isValidPin(body.pin)) throw badRequest('PIN must be 4–6 digits');
  const pinHash = await hashUserPin(c.env, body.pin);
  // Insert only if the table is still empty (guards against a race between two setup requests).
  const res = await c.env.DB.prepare(
    `INSERT INTO users (name, name_key, pin_hash, role) SELECT ?, ?, ?, 'admin' WHERE NOT EXISTS (SELECT 1 FROM users)`,
  )
    .bind(name, nameKey(name), pinHash)
    .run();
  if (!res.meta.changes) throw forbidden('Setup already done');
  const id = res.meta.last_row_id;
  await audit(c.env.DB, id, 'setup.first_admin', 'user', id, { name });
  await createSession(c, id);
  return c.json({ ok: true });
});

authRoutes.post('/login', async (c) => {
  const body = await readBody<{ name?: string; pin?: string }>(c);
  const key = nameKey(String(body.name ?? ''));
  const pin = String(body.pin ?? '');
  const generic = 'Wrong name or PIN';
  const user = await c.env.DB.prepare('SELECT id, name, pin_hash, active, failed_attempts, locked_until FROM users WHERE name_key = ?')
    .bind(key)
    .first<{ id: number; name: string; pin_hash: string; active: number; failed_attempts: number; locked_until: string | null }>();

  if (!user || !user.active) {
    // Spend comparable time so response timing does not reveal valid names.
    await hashPin(pin || '0000', pepper(c.env));
    return c.json({ error: generic }, 401);
  }
  const now = Date.now();
  if (user.locked_until && Date.parse(user.locked_until) > now) {
    const mins = Math.ceil((Date.parse(user.locked_until) - now) / 60_000);
    return c.json({ error: `Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? '' : 's'}, or ask an admin to unlock.` }, 423);
  }
  const ok = isValidPin(pin) && (await verifyPin(pin, user.pin_hash, pepper(c.env)));
  if (!ok) {
    const attempts = user.failed_attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      const until = new Date(now + LOCK_MINUTES * 60_000).toISOString();
      await c.env.DB.prepare('UPDATE users SET failed_attempts = 0, locked_until = ? WHERE id = ?').bind(until, user.id).run();
      await audit(c.env.DB, null, 'auth.locked', 'user', user.id, { minutes: LOCK_MINUTES });
      return c.json({ error: `Too many wrong PINs. Locked for ${LOCK_MINUTES} minutes.` }, 423);
    }
    await c.env.DB.prepare('UPDATE users SET failed_attempts = ? WHERE id = ?').bind(attempts, user.id).run();
    return c.json({ error: `${generic} (${MAX_ATTEMPTS - attempts} attempt${MAX_ATTEMPTS - attempts === 1 ? '' : 's'} left)` }, 401);
  }
  await c.env.DB.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?').bind(user.id).run();
  await createSession(c, user.id);
  await audit(c.env.DB, user.id, 'auth.login', 'user', user.id);
  return c.json({ ok: true });
});

authRoutes.post('/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, (c) => c.json({ user: c.get('user') }));

authRoutes.patch('/me', requireAuth, async (c) => {
  const body = await readBody<{ sound_alerts?: boolean }>(c);
  if (typeof body.sound_alerts === 'boolean') {
    await c.env.DB.prepare('UPDATE users SET sound_alerts = ?, updated_at = ? WHERE id = ?').bind(body.sound_alerts ? 1 : 0, nowIso(), c.get('user').id).run();
  }
  return c.json({ ok: true });
});
