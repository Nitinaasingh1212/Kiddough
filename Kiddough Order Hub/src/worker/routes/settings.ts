import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { SETTINGS, SETTINGS_BY_KEY, coerceSetting } from '../../shared/settings';
import { auditStmt, badRequest, nowIso, parseJson, readBody } from '../lib/util';

export async function getSettings(db: D1Database): Promise<Record<string, unknown>> {
  const rows = await db.prepare('SELECT key, value_json FROM settings').all<{ key: string; value_json: string }>();
  const stored = Object.fromEntries(rows.results.map((r) => [r.key, parseJson(r.value_json, null)]));
  return Object.fromEntries(SETTINGS.map((s) => [s.key, s.key in stored ? stored[s.key] : s.default]));
}

export async function getSetting<T>(db: D1Database, key: string): Promise<T> {
  const def = SETTINGS_BY_KEY[key];
  const row = await db.prepare('SELECT value_json FROM settings WHERE key = ?').bind(key).first<{ value_json: string }>();
  return (row ? parseJson(row.value_json, def?.default) : def?.default) as T;
}

export const settingsRoutes = new Hono<AppEnv>();

// Everyone logged in may read settings (the UI needs e.g. the kill-switch state); only admins write.
settingsRoutes.get('/', async (c) => c.json({ schema: SETTINGS, values: await getSettings(c.env.DB) }));

settingsRoutes.put('/', requirePerm('settings.manage'), async (c) => {
  const body = await readBody<Record<string, unknown>>(c);
  const user = c.get('user');
  const current = await getSettings(c.env.DB);
  const stmts: D1PreparedStatement[] = [];
  const changed: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, raw] of Object.entries(body)) {
    const def = SETTINGS_BY_KEY[key];
    if (!def) throw badRequest(`Unknown setting "${key}"`);
    let value: unknown;
    try {
      value = coerceSetting(def, raw);
    } catch (e) {
      throw badRequest((e as Error).message);
    }
    if (JSON.stringify(value) === JSON.stringify(current[key])) continue;
    changed[key] = { from: current[key], to: value };
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO settings (key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
      ).bind(key, JSON.stringify(value), user.id, nowIso()),
    );
  }
  if (stmts.length) {
    const action = 'safety.kill_switch' in changed ? (changed['safety.kill_switch'].to ? 'killswitch.on' : 'killswitch.off') : 'settings.update';
    stmts.push(auditStmt(c.env.DB, user.id, action, 'settings', null, changed));
    await c.env.DB.batch(stmts);
  }
  return c.json({ ok: true, changed: Object.keys(changed) });
});
