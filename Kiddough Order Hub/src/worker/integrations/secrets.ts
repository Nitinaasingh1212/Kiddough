// Channel credentials live only in Worker secrets (SPEC 25). Never stored in D1, never returned to the client.
import type { Env } from '../env';
import { secretName } from '../../shared/platforms';
import { HttpError } from '../lib/util';

export function readSecret(env: Env, accountId: number, key: string): string | undefined {
  const v = env[secretName(accountId, key)];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

export function hasSecret(env: Env, accountId: number, key: string): boolean {
  return readSecret(env, accountId, key) !== undefined;
}

/** Writes Worker secrets through the Cloudflare API (SECRETS_BACKEND=cloudflare). A new Worker version picks them up within ~a minute. */
export async function storeSecretsCloudflare(env: Env, accountId: number, values: Record<string, string>): Promise<string[]> {
  if (env.SECRETS_BACKEND !== 'cloudflare') throw new HttpError(409, 'Secrets backend is "manual": set credentials with `wrangler secret put` (see the commands shown).');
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
