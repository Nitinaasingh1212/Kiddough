import { Hono } from 'hono';
import type { AppEnv, Env } from '../env';
import { can, requirePerm } from '../auth';
import { PLATFORMS, PLATFORM_DEFS, type IntegrationTier, type Platform, secretName, tierDef } from '../../shared/platforms';
import { type AccountRow, type CredentialOverride, checkHealth, normalizeShopDomain } from '../integrations/health';
import { ensureChannelIdentity } from '../integrations/identity';
import { clearCredentials, type CredentialSource, loadCredentials, PRIMARY_CONNECTOR, rotateChannelSecrets, storeCredentials, storeSecretsCloudflare } from '../integrations/secrets';
import type { HealthStatus } from '../integrations/types';
import { notifyAdmins } from '../lib/notify';
import { audit, badRequest, conflict, forbidden, notFound, nowIso, parseJson, readBody } from '../lib/util';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

async function publicAccount(env: Env, a: Record<string, unknown>) {
  const def = tierDef(a.platform as Platform, a.tier as IntegrationTier);
  const meta = parseJson<Record<string, string>>(a.credentials_meta_json as string, {});
  const fields = def?.credentials ?? [];
  // Only whether each credential is present and where it is stored; values never leave the server.
  let source: Record<string, CredentialSource> = {};
  let credentialsError: string | null = null;
  try {
    source = (await loadCredentials(env, a.id as number, fields.map((f) => f.key))).source;
  } catch (e) {
    credentialsError = (e as Error).message;
  }
  return {
    ...a,
    settings: parseJson(a.settings_json as string, {}),
    settings_json: undefined,
    credentials_meta_json: undefined,
    credentials: fields.map((f) => ({ key: f.key, label: f.label, required: !!f.required, secretName: secretName(a.id as number, f.key), set: !!source[f.key], source: source[f.key] ?? null, setAt: meta[f.key] ?? null })),
    credentialsError,
  };
}

function cleanSettings(platform: Platform, tier: IntegrationTier, input: unknown): Record<string, unknown> {
  const def = tierDef(platform, tier);
  if (!def) throw badRequest('Unknown platform/tier');
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const f of def.settings) {
    const v = src[f.key];
    if (v === undefined || v === null || v === '') continue;
    out[f.key] = f.type === 'boolean' ? v === true || v === 'true' : String(v).trim().slice(0, 300);
  }
  if (platform === 'shopify' && out.shop_domain !== undefined) {
    const d = normalizeShopDomain(out.shop_domain);
    if (!d) throw badRequest('Store domain must look like yourstore.myshopify.com');
    out.shop_domain = d;
  }
  return out;
}

/** Runs a check, stores the result, and alerts admins when an account turns unhealthy. */
export async function runHealthCheck(env: Env, account: AccountRow, override?: CredentialOverride, userId: number | null = null): Promise<HealthStatus> {
  const prev = await env.DB.prepare('SELECT health_status FROM channel_accounts WHERE id = ?').bind(account.id).first<{ health_status: string }>();
  const h = await checkHealth(env, account, override);
  // A check with typed-in (unsaved) credentials does not change the stored health.
  if (!override || !Object.keys(override).length) {
    await env.DB.prepare('UPDATE channel_accounts SET health_status = ?, health_checked_at = ?, last_error = ?, updated_at = ? WHERE id = ?')
      .bind(h.status, h.checkedAt, h.status === 'healthy' ? null : h.message, nowIso(), account.id)
      .run();
    if ((h.status === 'unhealthy' || h.status === 'needs_login') && prev?.health_status !== h.status) {
      await notifyAdmins(env, `Order Hub: ${account.display_name} integration is ${h.status.replace('_', ' ')}`, h.message);
    }
  }
  await audit(env.DB, userId, 'integration.health_check', 'channel_account', account.id, { status: h.status, message: h.message, unsavedCredentials: !!override && Object.keys(override).length > 0 });
  return h;
}

export async function runAllHealthChecks(env: Env) {
  const r = await env.DB.prepare('SELECT id, platform, tier, display_name, enabled, settings_json FROM channel_accounts WHERE enabled = 1').all<AccountRow>();
  for (const a of r.results) await runHealthCheck(env, a);
  return r.results.length;
}

export const integrationRoutes = new Hono<AppEnv>();
integrationRoutes.use('*', requirePerm('integrations.view'));

integrationRoutes.get('/platforms', (c) => c.json({ platforms: PLATFORMS.map((p) => PLATFORM_DEFS[p]), secretsBackend: c.env.SECRETS_BACKEND }));

integrationRoutes.get('/accounts', async (c) => {
  const r = await c.env.DB.prepare('SELECT * FROM channel_accounts ORDER BY platform, display_name').all<Record<string, unknown>>();
  return c.json({ accounts: await Promise.all(r.results.map((a) => publicAccount(c.env, a))), secretsBackend: c.env.SECRETS_BACKEND });
});

integrationRoutes.get('/accounts/:id', async (c) => {
  const a = await c.env.DB.prepare('SELECT * FROM channel_accounts WHERE id = ?').bind(Number(c.req.param('id'))).first<Record<string, unknown>>();
  if (!a) throw notFound('Channel account not found');
  return c.json({ account: await publicAccount(c.env, a), secretsBackend: c.env.SECRETS_BACKEND });
});

integrationRoutes.post('/accounts', requirePerm('integrations.manage'), async (c) => {
  const b = await readBody<{ platform?: string; tier?: string; display_name?: string; settings?: unknown; panel_url?: string; pickup_cutoff_time?: string }>(c);
  if (!PLATFORMS.includes(b.platform as Platform)) throw badRequest('Choose a platform');
  const platform = b.platform as Platform;
  const def = tierDef(platform, b.tier as IntegrationTier);
  if (!def) throw badRequest('Choose an integration tier');
  if (!def.available) throw badRequest(`${def.label} is not available yet: ${def.unavailableReason}`);
  const name = String(b.display_name ?? '').trim();
  if (name.length < 2 || name.length > 60) throw badRequest('Account name must be 2–60 characters');
  if (b.pickup_cutoff_time && !TIME_RE.test(b.pickup_cutoff_time)) throw badRequest('Pickup cut-off must be HH:MM');
  const settings = cleanSettings(platform, def.tier, b.settings);
  const dup = await c.env.DB.prepare('SELECT id FROM channel_accounts WHERE platform = ? AND display_name = ?').bind(platform, name).first();
  if (dup) throw conflict('An account with this name already exists for this platform');
  // Every account starts in dry run (SPEC 5.3). Bridge accounts also start disabled (SPEC 8.1).
  const res = await c.env.DB.prepare(
    `INSERT INTO channel_accounts (platform, display_name, tier, enabled, dry_run, panel_url, pickup_cutoff_time, settings_json, health_status)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, 'unknown')`,
  )
    .bind(platform, name, def.tier, def.tier === 'bridge' ? 0 : 1, b.panel_url?.trim() || PLATFORM_DEFS[platform].defaultPanelUrl, b.pickup_cutoff_time || null, JSON.stringify(settings))
    .run();
  const id = res.meta.last_row_id;
  await ensureChannelIdentity(c.env.DB, id);
  await audit(c.env.DB, c.get('user').id, 'integration.create', 'channel_account', id, { platform, tier: def.tier, name });
  return c.json({ id }, 201);
});

integrationRoutes.patch('/accounts/:id', requirePerm('integrations.manage'), async (c) => {
  const id = Number(c.req.param('id'));
  const a = await c.env.DB.prepare('SELECT * FROM channel_accounts WHERE id = ?').bind(id).first<Record<string, unknown> & { platform: Platform; tier: IntegrationTier; dry_run: number; enabled: number; settings_json: string }>();
  if (!a) throw notFound('Channel account not found');
  const b = await readBody<{ display_name?: string; settings?: unknown; panel_url?: string; pickup_cutoff_time?: string | null; enabled?: boolean; dry_run?: boolean; confirm?: string }>(c);
  const sets: string[] = [];
  const vals: unknown[] = [];
  const changes: Record<string, unknown> = {};
  let settings = parseJson<Record<string, unknown>>(a.settings_json, {});

  if (b.display_name !== undefined) {
    const n = b.display_name.trim();
    if (n.length < 2 || n.length > 60) throw badRequest('Account name must be 2–60 characters');
    sets.push('display_name = ?'), vals.push(n), (changes.display_name = n);
  }
  if (b.settings !== undefined) {
    settings = cleanSettings(a.platform, a.tier, b.settings);
    sets.push('settings_json = ?'), vals.push(JSON.stringify(settings)), (changes.settings = settings);
  }
  if (b.panel_url !== undefined) sets.push('panel_url = ?'), vals.push(b.panel_url.trim() || null), (changes.panel_url = b.panel_url);
  if (b.pickup_cutoff_time !== undefined) {
    if (b.pickup_cutoff_time && !TIME_RE.test(b.pickup_cutoff_time)) throw badRequest('Pickup cut-off must be HH:MM');
    sets.push('pickup_cutoff_time = ?'), vals.push(b.pickup_cutoff_time || null), (changes.pickup_cutoff_time = b.pickup_cutoff_time);
  }
  if (b.enabled !== undefined) {
    if (b.enabled && a.tier === 'bridge' && !settings.written_approval_ref) throw badRequest('A bridge account can only be enabled after recording the written approval reference (SPEC 8.1)');
    sets.push('enabled = ?'), vals.push(b.enabled ? 1 : 0), (changes.enabled = b.enabled);
  }
  if (b.dry_run !== undefined) {
    if (c.get('user').role !== 'admin') throw forbidden('Only an admin can change dry run');
    if (b.dry_run === false) {
      if (b.confirm !== `LIVE ${a.display_name}`) throw badRequest(`To turn dry run off, type exactly: LIVE ${a.display_name}`);
      if (a.health_status !== 'healthy') throw badRequest('Run a successful "Test connection" before turning dry run off');
    }
    sets.push('dry_run = ?'), vals.push(b.dry_run ? 1 : 0), (changes.dry_run = b.dry_run);
  }
  if (!sets.length) throw badRequest('Nothing to change');
  sets.push('updated_at = ?'), vals.push(nowIso());
  await c.env.DB.prepare(`UPDATE channel_accounts SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  const action = b.dry_run === false ? 'integration.dry_run_off' : b.dry_run === true ? 'integration.dry_run_on' : 'integration.update';
  await audit(c.env.DB, c.get('user').id, action, 'channel_account', id, changes);
  return c.json({ ok: true });
});

/**
 * Store credentials: encrypted in D1 (SECRETS_BACKEND=d1) or as Worker secrets (cloudflare). A blank field keeps the
 * current value. Values are never echoed back, logged or audited (only the key names are).
 */
integrationRoutes.put('/accounts/:id/credentials', async (c) => {
  if (c.get('user').role !== 'admin' || !can(c.get('user'), 'integrations.manage')) throw forbidden('Only an admin can set credentials');
  const id = Number(c.req.param('id'));
  const a = await c.env.DB.prepare('SELECT platform, tier, credentials_meta_json FROM channel_accounts WHERE id = ?').bind(id).first<{ platform: Platform; tier: IntegrationTier; credentials_meta_json: string }>();
  if (!a) throw notFound('Channel account not found');
  const def = tierDef(a.platform, a.tier)!;
  const b = await readBody<{ values?: Record<string, unknown> }>(c);
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.values ?? {})) {
    if (!def.credentials.some((f) => f.key === k)) throw badRequest(`Unknown credential "${k}"`);
    const s = String(v ?? '').trim();
    if (s) values[k] = s;
  }
  if (!Object.keys(values).length) throw badRequest('No credential values given');
  let stored: string[];
  let note: string;
  if (c.env.SECRETS_BACKEND === 'd1') {
    stored = await storeCredentials(c.env, id, PRIMARY_CONNECTOR[a.platform], values, c.get('user').id);
    note = 'Credentials saved (encrypted). Press "Test connection".';
  } else if (c.env.SECRETS_BACKEND === 'cloudflare') {
    stored = await storeSecretsCloudflare(c.env, id, values);
    note = 'Secrets reach the running Worker within about a minute. Then press "Test connection".';
  } else {
    throw conflict('Secrets backend is "manual": set credentials with `wrangler secret put` (see the commands shown).');
  }
  const meta = { ...parseJson<Record<string, string>>(a.credentials_meta_json, {}), ...Object.fromEntries(stored.map((k) => [k, nowIso()])) };
  await c.env.DB.prepare('UPDATE channel_accounts SET credentials_meta_json = ?, health_status = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(meta), 'unknown', nowIso(), id).run();
  await audit(c.env.DB, c.get('user').id, 'integration.credentials_set', 'channel_account', id, { keys: stored });
  return c.json({ ok: true, stored, note });
});

/** Removes one stored credential (D1 backend), e.g. a wrong Shopify access token that would win over Client ID + secret. */
integrationRoutes.delete('/accounts/:id/credentials/:key', async (c) => {
  if (c.get('user').role !== 'admin' || !can(c.get('user'), 'integrations.manage')) throw forbidden('Only an admin can change credentials');
  const id = Number(c.req.param('id'));
  const key = c.req.param('key');
  const a = await c.env.DB.prepare('SELECT platform, tier, credentials_meta_json FROM channel_accounts WHERE id = ?').bind(id).first<{ platform: Platform; tier: IntegrationTier; credentials_meta_json: string }>();
  if (!a) throw notFound('Channel account not found');
  if (!tierDef(a.platform, a.tier)!.credentials.some((f) => f.key === key)) throw badRequest(`Unknown credential "${key}"`);
  if (c.env.SECRETS_BACKEND !== 'd1') throw conflict('Only credentials saved in Order Hub (encrypted) can be cleared here.');
  const removed = await clearCredentials(c.env, id, PRIMARY_CONNECTOR[a.platform], [key], c.get('user').id);
  const meta = parseJson<Record<string, string>>(a.credentials_meta_json, {});
  delete meta[key];
  await c.env.DB.prepare('UPDATE channel_accounts SET credentials_meta_json = ?, health_status = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(meta), 'unknown', nowIso(), id).run();
  await audit(c.env.DB, c.get('user').id, 'integration.credentials_cleared', 'channel_account', id, { keys: removed });
  return c.json({ ok: true, removed });
});

/** Re-encrypt stored credentials with the current CHANNEL_SECRETS_KEY_VERSION (README → Rotating the key). */
integrationRoutes.post('/secrets/rotate', async (c) => {
  if (c.get('user').role !== 'admin' || !can(c.get('user'), 'integrations.manage')) throw forbidden('Only an admin can rotate the credentials key');
  const r = await rotateChannelSecrets(c.env);
  await audit(c.env.DB, c.get('user').id, 'integration.secrets_rotated', null, null, r);
  return c.json(r);
});

integrationRoutes.post('/accounts/:id/test', requirePerm('integrations.manage'), async (c) => {
  const id = Number(c.req.param('id'));
  const a = await c.env.DB.prepare('SELECT id, platform, tier, display_name, enabled, settings_json FROM channel_accounts WHERE id = ?').bind(id).first<AccountRow>();
  if (!a) throw notFound('Channel account not found');
  const b = await readBody<{ credentials?: Record<string, unknown> }>(c).catch(() => ({ credentials: undefined }));
  const def = tierDef(a.platform, a.tier)!;
  const override: CredentialOverride = {};
  for (const [k, v] of Object.entries(b.credentials ?? {})) if (def.credentials.some((f) => f.key === k) && String(v ?? '').trim()) override[k] = String(v).trim();
  const h = await runHealthCheck(c.env, a, override, c.get('user').id);
  return c.json({ health: h, usedUnsavedCredentials: Object.keys(override).length > 0 });
});
