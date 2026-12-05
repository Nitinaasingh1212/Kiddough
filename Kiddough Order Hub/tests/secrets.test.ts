// Step 2: encrypted credential storage (NEXT_STEPS Decision 6, CHANNELS_SPEC §6.3).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker/index';
import type { Env } from '../src/worker/env';
import { decryptJson, encryptJson, sha256Hex } from '../src/worker/lib/crypto';
import { getCredential, getCredentials, redactCredentials, storeCredentials } from '../src/worker/integrations/secrets';
import { createTestDb } from './d1-shim';

const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
const K1 = newKey();
const K2 = newKey();
const AAD = 'channel_connectors:1:FLIPKART_API';

describe('encryptJson / decryptJson (AES-256-GCM)', () => {
  it('round-trips and uses a fresh 12-byte IV every time', async () => {
    const a = await encryptJson(K1, { APP_SECRET: 's3cr3t-value' }, 1, AAD);
    const b = await encryptJson(K1, { APP_SECRET: 's3cr3t-value' }, 1, AAD);
    expect(a.iv).toHaveLength(12);
    expect(a.version).toBe(1);
    expect(Array.from(a.iv)).not.toEqual(Array.from(b.iv));
    expect(Array.from(a.ciphertext)).not.toEqual(Array.from(b.ciphertext));
    expect(new TextDecoder().decode(a.ciphertext)).not.toContain('s3cr3t-value');
    // D1 hands BLOBs back as number[]
    expect(await decryptJson(K1, Array.from(a.ciphertext), Array.from(a.iv), AAD)).toEqual({ APP_SECRET: 's3cr3t-value' });
  });

  it('rejects tampered ciphertext, a tampered IV, the wrong key and the wrong row', async () => {
    const e = await encryptJson(K1, { k: 'v' }, 1, AAD);
    const flipped = Uint8Array.from(e.ciphertext);
    flipped[0] ^= 1;
    const badIv = Uint8Array.from(e.iv);
    badIv[11] ^= 1;
    await expect(decryptJson(K1, flipped, e.iv, AAD)).rejects.toThrow(/could not be decrypted/);
    await expect(decryptJson(K1, e.ciphertext, badIv, AAD)).rejects.toThrow(/could not be decrypted/);
    await expect(decryptJson(K2, e.ciphertext, e.iv, AAD)).rejects.toThrow(/could not be decrypted/);
    await expect(decryptJson(K1, e.ciphertext, e.iv, 'channel_connectors:2:FLIPKART_API')).rejects.toThrow(/could not be decrypted/);
  });

  it('refuses a key that is not 32 bytes of base64', async () => {
    await expect(encryptJson(btoa('too short'), {}, 1, AAD)).rejects.toThrow(/32 bytes/);
    await expect(encryptJson('%%%not-base64%%%', {}, 1, AAD)).rejects.toThrow(/base64/);
  });
});

describe('redactCredentials', () => {
  it('removes every credential value, longest first, and leaves short values alone', () => {
    expect(redactCredentials('id=app-123456 secret=abcdefgh-XYZ x=abc', { APP_ID: 'app-123456', APP_SECRET: 'abcdefgh-XYZ', PIN: 'abc' })).toBe('id=[redacted] secret=[redacted] x=abc');
  });
});

// ───────────── Store / read against the real schema ─────────────

function makeEnv(extra: Record<string, unknown> = {}) {
  const { db, raw } = createTestDb();
  const env = { DB: db, APP_ENV: 'test', SECRETS_BACKEND: 'd1', PIN_PEPPER: 'pepper', CHANNEL_SECRETS_KEY: K1, ...extra } as unknown as Env;
  return { env, raw };
}

function addAccount(raw: ReturnType<typeof createTestDb>['raw'], platform = 'flipkart', name = 'Main Flipkart') {
  return Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES (?, ?, 'api')").run(platform, name).lastInsertRowid);
}

describe('credential store', () => {
  it('reads D1 first, then the Worker secret, then nothing', async () => {
    const { env, raw } = makeEnv({ CH_1_APP_ID: 'worker-app-id', CH_1_APP_SECRET: 'worker-secret' });
    const id = addAccount(raw);
    expect(id).toBe(1);
    expect(await getCredentials(env, id, ['APP_ID', 'APP_SECRET', 'MISSING'])).toEqual({ APP_ID: 'worker-app-id', APP_SECRET: 'worker-secret' });
    await storeCredentials(env, id, 'FLIPKART_API', { APP_SECRET: 'd1-secret-value' }, null);
    expect(await getCredentials(env, id, ['APP_ID', 'APP_SECRET'])).toEqual({ APP_ID: 'worker-app-id', APP_SECRET: 'd1-secret-value' });
    expect(await getCredential(env, id, 'MISSING')).toBeUndefined();
  });

  it('an empty field keeps the stored value; a new value replaces it', async () => {
    const { env, raw } = makeEnv();
    const id = addAccount(raw);
    expect(await storeCredentials(env, id, 'FLIPKART_API', { APP_ID: 'first-app-id', APP_SECRET: 'first-secret' }, null)).toEqual(['APP_ID', 'APP_SECRET']);
    expect(await storeCredentials(env, id, 'FLIPKART_API', { APP_ID: 'second-app-id', APP_SECRET: '' }, null)).toEqual(['APP_ID']);
    expect(await storeCredentials(env, id, 'FLIPKART_API', { APP_SECRET: '   ' }, null)).toEqual([]);
    expect(await getCredentials(env, id)).toEqual({ APP_ID: 'second-app-id', APP_SECRET: 'first-secret' });
    const row = raw.prepare('SELECT status, position, secrets_key_version, length(secrets_iv) AS iv FROM channel_connectors').get();
    expect(row).toEqual({ status: 'NOT_CONFIGURED', position: 1, secrets_key_version: 1, iv: 12 });
  });

  it('a copied ciphertext does not decrypt for another account', async () => {
    const { env, raw } = makeEnv();
    const a = addAccount(raw, 'flipkart', 'A');
    const b = addAccount(raw, 'flipkart', 'B');
    await storeCredentials(env, a, 'FLIPKART_API', { APP_SECRET: 'secret-of-a' }, null);
    raw.exec(`INSERT INTO channel_connectors (channel_account_id, connector_code, position, secrets_ciphertext, secrets_iv, secrets_key_version)
              SELECT ${b}, connector_code, position, secrets_ciphertext, secrets_iv, secrets_key_version FROM channel_connectors WHERE channel_account_id = ${a}`);
    await expect(getCredentials(env, b)).rejects.toThrow(/could not be decrypted/);
  });

  it('without CHANNEL_SECRETS_KEY: saving fails with a clear message; Worker secrets still work', async () => {
    const { env, raw } = makeEnv({ CHANNEL_SECRETS_KEY: undefined, CH_1_APP_ID: 'worker-app-id' });
    const id = addAccount(raw);
    await expect(storeCredentials(env, id, 'FLIPKART_API', { APP_ID: 'x-value' }, null)).rejects.toThrow(/CHANNEL_SECRETS_KEY is not set/);
    expect(await getCredential(env, id, 'APP_ID')).toBe('worker-app-id');
  });
});

// ───────────── Routes: nothing secret ever leaves the server ─────────────

const SECRET = 'Fk-Super-Secret-9f3b2a71';
const APP_ID = 'fk-app-id-77aa21';

describe('integration routes with SECRETS_BACKEND=d1', () => {
  let env: Env;
  let raw: ReturnType<typeof createTestDb>['raw'];
  let logs: string[];
  let flipkartAuth: string[];
  const seen: string[] = [];

  beforeEach(async () => {
    ({ env, raw } = makeEnv());
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    for (const [id, name, role] of [[1, 'Admin', 'admin'], [2, 'Manny', 'manager']] as const) {
      raw.prepare("INSERT INTO users (id, name, name_key, pin_hash, role) VALUES (?, ?, ?, 'x', ?)").run(id, name, name.toLowerCase(), role);
      raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(await sha256Hex(`tok-${role}`), id, now, later, now);
    }
    logs = [];
    for (const m of ['log', 'error', 'warn', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
    flipkartAuth = [];
    // Flipkart refuses the token and echoes the decoded credentials back, the worst case for leaks.
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      flipkartAuth.push(auth);
      return new Response(JSON.stringify({ error: 'invalid_client', got: atob(auth.replace(/^Basic /, '')) }), { status: 401 });
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function call(method: string, path: string, body?: unknown, role = 'admin') {
    const res = await worker.fetch(
      new Request(`http://hub.test${path}`, {
        method,
        headers: { cookie: `oh_session=tok-${role}`, 'x-oh-client': '1', 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
    const text = await res.text();
    seen.push(text);
    return { status: res.status, text, json: text ? JSON.parse(text) : null };
  }

  it('saves, reads, tests and re-saves credentials without exposing a value anywhere', async () => {
    const created = await call('POST', '/api/integrations/accounts', { platform: 'flipkart', tier: 'api', display_name: 'Main Flipkart' });
    expect(created.status).toBe(201);
    const id = created.json.id as number;

    const saved = await call('PUT', `/api/integrations/accounts/${id}/credentials`, { values: { APP_ID, APP_SECRET: SECRET } });
    expect(saved.status).toBe(200);
    expect(saved.json.stored).toEqual(['APP_ID', 'APP_SECRET']);

    const one = await call('GET', `/api/integrations/accounts/${id}`);
    expect(one.json.secretsBackend).toBe('d1');
    expect(one.json.account.credentialsError).toBeNull();
    expect(one.json.account.credentials.map((c: { key: string; set: boolean; source: string }) => [c.key, c.set, c.source])).toEqual([
      ['APP_ID', true, 'd1'],
      ['APP_SECRET', true, 'd1'],
    ]);
    await call('GET', '/api/integrations/accounts');

    // Test connection uses the decrypted values…
    const tested = await call('POST', `/api/integrations/accounts/${id}/test`, {});
    expect(flipkartAuth.at(-1)).toBe(`Basic ${btoa(`${APP_ID}:${SECRET}`)}`);
    expect(tested.json.health.status).toBe('unhealthy');
    expect(tested.json.health.message).toContain('[redacted]');

    // …and a blank field on re-save keeps the old secret.
    await call('PUT', `/api/integrations/accounts/${id}/credentials`, { values: { APP_ID: 'fk-app-id-second', APP_SECRET: '' } });
    await call('POST', `/api/integrations/accounts/${id}/test`, {});
    expect(flipkartAuth.at(-1)).toBe(`Basic ${btoa(`fk-app-id-second:${SECRET}`)}`);

    // Typed (unsaved) credentials are redacted too.
    const typed = await call('POST', `/api/integrations/accounts/${id}/test`, { credentials: { APP_ID: 'typed-app-id-1', APP_SECRET: 'Typed-Secret-55' } });
    expect(typed.text).not.toContain('Typed-Secret-55');

    // Sync now with the same refusing API: the error stored and returned must not carry the secret.
    raw.prepare('UPDATE channel_accounts SET enabled = 1 WHERE id = ?').run(id);
    const synced = await call('POST', `/api/orders/sync`, { accountId: id });
    expect(synced.json.results[0].ok).toBe(false);
    expect(synced.json.results[0].error).toContain('[redacted]');

    const audits = raw.prepare('SELECT action, details_json FROM audit_log').all();
    const accountRow = JSON.stringify(raw.prepare('SELECT * FROM channel_accounts').all());
    const cipher = raw.prepare('SELECT secrets_ciphertext FROM channel_connectors').get()!.secrets_ciphertext as Uint8Array;
    for (const value of [SECRET, APP_ID, 'fk-app-id-second', 'Typed-Secret-55', btoa(`${APP_ID}:${SECRET}`)]) {
      for (const text of seen) expect(text).not.toContain(value);
      for (const line of logs) expect(line).not.toContain(value);
      expect(JSON.stringify(audits)).not.toContain(value);
      expect(accountRow).not.toContain(value);
      expect(new TextDecoder().decode(cipher)).not.toContain(value);
    }
    expect(audits.map((a) => a.action)).toContain('integration.credentials_set');
    expect(audits.find((a) => a.action === 'integration.credentials_set')!.details_json).toBe(JSON.stringify({ keys: ['APP_ID', 'APP_SECRET'] }));
  });

  it('only an admin can save credentials', async () => {
    const id = addAccount(raw);
    const r = await call('PUT', `/api/integrations/accounts/${id}/credentials`, { values: { APP_SECRET: SECRET } }, 'manager');
    expect(r.status).toBe(403);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM channel_connectors').get()).toEqual({ n: 0 });
  });

  it('a missing master key shows as an error on the account instead of breaking the page', async () => {
    const id = addAccount(raw);
    await storeCredentials(env, id, 'FLIPKART_API', { APP_SECRET: SECRET }, null);
    (env as unknown as Record<string, unknown>).CHANNEL_SECRETS_KEY = undefined;
    const r = await call('GET', `/api/integrations/accounts/${id}`);
    expect(r.status).toBe(200);
    expect(r.json.account.credentialsError).toMatch(/CHANNEL_SECRETS_KEY is not set/);
    expect(r.json.account.credentials.every((c: { set: boolean }) => !c.set)).toBe(true);
  });

  it('rotating the key re-encrypts every row; only the new key is needed afterwards', async () => {
    const id = addAccount(raw);
    await storeCredentials(env, id, 'FLIPKART_API', { APP_ID, APP_SECRET: SECRET }, null);
    Object.assign(env, { CHANNEL_SECRETS_KEY: K2, CHANNEL_SECRETS_KEY_VERSION: '2', CHANNEL_SECRETS_KEY_V1: K1 });
    expect((await call('POST', '/api/integrations/secrets/rotate', {}, 'manager')).status).toBe(403);
    expect((await call('POST', '/api/integrations/secrets/rotate', {})).json).toEqual({ rotated: 1, current: 0, version: 2 });
    expect((await call('POST', '/api/integrations/secrets/rotate', {})).json).toEqual({ rotated: 0, current: 1, version: 2 });
    delete (env as unknown as Record<string, unknown>).CHANNEL_SECRETS_KEY_V1;
    expect(await getCredentials(env, id)).toEqual({ APP_ID, APP_SECRET: SECRET });
    expect(raw.prepare('SELECT secrets_key_version AS v FROM channel_connectors').get()).toEqual({ v: 2 });
  });

  it('the manual backend refuses to store; Worker secrets keep working for existing accounts', async () => {
    (env as unknown as Record<string, unknown>).SECRETS_BACKEND = 'manual';
    const id = addAccount(raw);
    (env as unknown as Record<string, unknown>)[`CH_${id}_APP_ID`] = APP_ID;
    (env as unknown as Record<string, unknown>)[`CH_${id}_APP_SECRET`] = SECRET;
    expect((await call('PUT', `/api/integrations/accounts/${id}/credentials`, { values: { APP_SECRET: 'other-secret' } })).status).toBe(409);
    const r = await call('GET', `/api/integrations/accounts/${id}`);
    expect(r.json.account.credentials.map((c: { source: string }) => c.source)).toEqual(['worker', 'worker']);
    await call('POST', `/api/integrations/accounts/${id}/test`, {});
    expect(flipkartAuth.at(-1)).toBe(`Basic ${btoa(`${APP_ID}:${SECRET}`)}`);
  });
});
