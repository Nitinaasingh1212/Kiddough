// Channel credentials (NEXT_STEPS Decision 6, CHANNELS_SPEC §6.3).
// Read order: D1 (channel_connectors.secrets_*, AES-256-GCM with CHANNEL_SECRETS_KEY) → Worker secret CH_<id>_<KEY> → none.
// Values are decrypted only here, at call time. They are never returned by an API, logged or written to audit_log.
import type { Env } from '../env';
import { type Platform, secretName } from '../../shared/platforms';
import { type BlobLike, decryptJson, encryptJson } from '../lib/crypto';
import { HttpError, nowIso } from '../lib/util';

export type CredentialSource = 'd1' | 'worker';

/** The connector that holds an account's API credentials (Step 3's registry keeps these codes). */
export const PRIMARY_CONNECTOR: Record<Platform, string> = {
  amazon: 'AMAZON_SPAPI',
  flipkart: 'FLIPKART_API',
  shopify: 'SHOPIFY_API',
  meesho: 'MEESHO_API',
  firstcry: 'FIRSTCRY_API',
};

const MAX_VALUE_LENGTH = 4096;

export function currentKeyVersion(env: Env): number {
  const v = Number(env.CHANNEL_SECRETS_KEY_VERSION ?? 1);
  return Number.isInteger(v) && v > 0 ? v : 1;
}

/** The current key is CHANNEL_SECRETS_KEY; older versions stay readable while rotating as CHANNEL_SECRETS_KEY_V<n>. */
function keyFor(env: Env, version: number): string | undefined {
  const k = version === currentKeyVersion(env) ? env.CHANNEL_SECRETS_KEY : env[`CHANNEL_SECRETS_KEY_V${version}`];
  return typeof k === 'string' && k.length > 0 ? k : undefined;
}

function requireKey(env: Env, version: number): string {
  const k = keyFor(env, version);
  if (!k) {
    const name = version === currentKeyVersion(env) ? 'CHANNEL_SECRETS_KEY' : `CHANNEL_SECRETS_KEY_V${version}`;
    throw new HttpError(500, `${name} is not set, so stored channel credentials cannot be read or saved. See README → Channel credentials.`);
  }
  return k;
}

const aadFor = (accountId: number, connectorCode: string) => `channel_connectors:${accountId}:${connectorCode}`;

/** BLOB binding: D1 documents ArrayBuffer → BLOB. */
const blob = (b: Uint8Array): ArrayBuffer => b.slice().buffer as ArrayBuffer;

function workerSecret(env: Env, accountId: number, key: string): string | undefined {
  const v = env[secretName(accountId, key)];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

interface SecretRow {
  id: number;
  connector_code: string;
  secrets_ciphertext: BlobLike;
  secrets_iv: BlobLike;
  secrets_key_version: number;
}

async function decryptRow(env: Env, accountId: number, row: SecretRow): Promise<Record<string, string>> {
  return decryptJson<Record<string, string>>(requireKey(env, row.secrets_key_version), row.secrets_ciphertext, row.secrets_iv, aadFor(accountId, row.connector_code));
}

/**
 * All credentials of an account with where each came from. D1 values win; for every key in `keys`
 * that D1 lacks, the Worker secret CH_<id>_<KEY> is used. Throws when D1 holds ciphertext but the key is missing or wrong.
 */
export async function loadCredentials(env: Env, accountId: number, keys: readonly string[] = []): Promise<{ values: Record<string, string>; source: Record<string, CredentialSource> }> {
  const rows = await env.DB.prepare(
    'SELECT id, connector_code, secrets_ciphertext, secrets_iv, secrets_key_version FROM channel_connectors WHERE channel_account_id = ? AND secrets_ciphertext IS NOT NULL ORDER BY position, id',
  )
    .bind(accountId)
    .all<SecretRow>();
  const values: Record<string, string> = {};
  const source: Record<string, CredentialSource> = {};
  for (const row of rows.results) {
    for (const [k, v] of Object.entries(await decryptRow(env, accountId, row))) {
      if (typeof v === 'string' && v.length) (values[k] = v), (source[k] = 'd1');
    }
  }
  for (const k of keys) {
    if (values[k] !== undefined) continue;
    const w = workerSecret(env, accountId, k);
    if (w !== undefined) (values[k] = w), (source[k] = 'worker');
  }
  return { values, source };
}

export async function getCredentials(env: Env, accountId: number, keys: readonly string[] = []): Promise<Record<string, string>> {
  return (await loadCredentials(env, accountId, keys)).values;
}

/**
 * Removes credential values from a message (an API error body could echo one back) before it reaches
 * the UI, last_error, logs or audit_log. Short values (< 6 chars) are skipped to avoid mangling ordinary text.
 */
export function redactCredentials(text: string, values: Record<string, string> | string[]): string {
  const list = (Array.isArray(values) ? values : Object.values(values)).filter((v) => v && v.length >= 6).sort((a, b) => b.length - a.length);
  let out = text;
  for (const v of list) out = out.split(v).join('[redacted]');
  return out;
}

export async function getCredential(env: Env, accountId: number, key: string): Promise<string | undefined> {
  return (await getCredentials(env, accountId, [key]))[key];
}

/**
 * Encrypts and stores credentials for one connector. Merges with what is stored: an empty or missing
 * field keeps the old value. Returns the keys whose value was written (names only).
 */
export async function storeCredentials(env: Env, accountId: number, connectorCode: string, input: Record<string, unknown>, userId: number | null, position = 1): Promise<string[]> {
  const fresh: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
    if (!s) continue; // blank = keep current value
    if (s.length > MAX_VALUE_LENGTH) throw new HttpError(400, `Credential "${k}" is too long`);
    fresh[k] = s;
  }
  if (!Object.keys(fresh).length) return [];
  const version = currentKeyVersion(env);
  const key = requireKey(env, version);
  const existing = await env.DB.prepare(
    'SELECT id, connector_code, secrets_ciphertext, secrets_iv, secrets_key_version FROM channel_connectors WHERE channel_account_id = ? AND connector_code = ?',
  )
    .bind(accountId, connectorCode)
    .first<SecretRow & { secrets_ciphertext: BlobLike | null }>();
  const old = existing?.secrets_ciphertext ? await decryptRow(env, accountId, existing) : {};
  const sealed = await encryptJson(key, { ...old, ...fresh }, version, aadFor(accountId, connectorCode));
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO channel_connectors (channel_account_id, connector_code, position, status, secrets_ciphertext, secrets_iv, secrets_key_version, updated_by, updated_at)
     VALUES (?, ?, ?, 'NOT_CONFIGURED', ?, ?, ?, ?, ?)
     ON CONFLICT (channel_account_id, connector_code) DO UPDATE SET
       secrets_ciphertext = excluded.secrets_ciphertext, secrets_iv = excluded.secrets_iv,
       secrets_key_version = excluded.secrets_key_version, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  )
    .bind(accountId, connectorCode, position, blob(sealed.ciphertext), blob(sealed.iv), sealed.version, userId, now)
    .run();
  return Object.keys(fresh);
}

/** Removes the given keys from a connector's stored credentials (D1). Returns the keys that were present. */
export async function clearCredentials(env: Env, accountId: number, connectorCode: string, keys: readonly string[], userId: number | null): Promise<string[]> {
  const existing = await env.DB.prepare(
    'SELECT id, connector_code, secrets_ciphertext, secrets_iv, secrets_key_version FROM channel_connectors WHERE channel_account_id = ? AND connector_code = ?',
  )
    .bind(accountId, connectorCode)
    .first<SecretRow & { secrets_ciphertext: BlobLike | null }>();
  if (!existing?.secrets_ciphertext) return [];
  const values = await decryptRow(env, accountId, existing);
  const removed = keys.filter((k) => values[k] !== undefined);
  if (!removed.length) return [];
  for (const k of removed) delete values[k];
  const version = currentKeyVersion(env);
  const sealed = await encryptJson(requireKey(env, version), values, version, aadFor(accountId, connectorCode));
  await env.DB.prepare('UPDATE channel_connectors SET secrets_ciphertext = ?, secrets_iv = ?, secrets_key_version = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .bind(blob(sealed.ciphertext), blob(sealed.iv), sealed.version, userId, nowIso(), existing.id)
    .run();
  return removed;
}

/**
 * Re-encrypts every stored credential row with the current key version (CHANNEL_SECRETS_KEY_VERSION).
 * Older rows are read with CHANNEL_SECRETS_KEY_V<n>. Safe to re-run.
 */
export async function rotateChannelSecrets(env: Env): Promise<{ rotated: number; current: number; version: number }> {
  const version = currentKeyVersion(env);
  const key = requireKey(env, version);
  const rows = await env.DB.prepare(
    'SELECT id, channel_account_id, connector_code, secrets_ciphertext, secrets_iv, secrets_key_version FROM channel_connectors WHERE secrets_ciphertext IS NOT NULL',
  ).all<SecretRow & { channel_account_id: number }>();
  let rotated = 0;
  let current = 0;
  for (const row of rows.results) {
    if (row.secrets_key_version === version) {
      current++;
      continue;
    }
    const values = await decryptRow(env, row.channel_account_id, row);
    const sealed = await encryptJson(key, values, version, aadFor(row.channel_account_id, row.connector_code));
    // Only replace the row if nobody re-saved it meanwhile.
    const r = await env.DB.prepare('UPDATE channel_connectors SET secrets_ciphertext = ?, secrets_iv = ?, secrets_key_version = ?, updated_at = ? WHERE id = ? AND secrets_key_version = ?')
      .bind(blob(sealed.ciphertext), blob(sealed.iv), version, nowIso(), row.id, row.secrets_key_version)
      .run();
    if (r.meta.changes) rotated++;
  }
  return { rotated, current, version };
}

/** Writes Worker secrets through the Cloudflare API (SECRETS_BACKEND=cloudflare). A new Worker version picks them up within ~a minute. */
export async function storeSecretsCloudflare(env: Env, accountId: number, values: Record<string, string>): Promise<string[]> {
  if (env.SECRETS_BACKEND !== 'cloudflare') throw new HttpError(409, `Secrets backend is "${env.SECRETS_BACKEND}", not "cloudflare".`);
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID || !env.CF_WORKER_NAME) throw new HttpError(500, 'CF_API_TOKEN, CF_ACCOUNT_ID and CF_WORKER_NAME secrets are required for the cloudflare secrets backend');
  const stored: string[] = [];
  for (const [key, text] of Object.entries(values)) {
    const name = secretName(accountId, key);
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${env.CF_WORKER_NAME}/secrets`,
      {
        method: 'PUT',
        headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name, text, type: 'secret_text' }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { errors?: { message: string }[] };
      throw new HttpError(502, `Cloudflare refused secret ${name}: ${body.errors?.map((e) => e.message).join('; ') || res.status}`);
    }
    stored.push(key);
  }
  return stored;
}
