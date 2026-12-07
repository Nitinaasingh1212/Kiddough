// Shared HTTP helpers for channel adapters: timeouts, backoff with jitter on 429/5xx (SPEC 5.2), token cache, money parsing.

export class ChannelApiError extends Error {
  constructor(message: string, public status: number, public retryable: boolean) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Strip anything that looks like a token before it reaches logs or the UI. */
export function redact(s: string): string {
  return s.replace(/(Atza|Atzr|shpat_|shpca_|Bearer\s+)[\w|\-.~+/=]+/g, '$1[redacted]');
}

export async function errText(res: Response): Promise<string> {
  let t = await res.text().catch(() => '');
  // An HTML error page (e.g. a 503 from a load balancer): keep only its text.
  if (/^\s*</.test(t) && /<\/?(html|body|h1|head|title)\b/i.test(t)) t = t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return `HTTP ${res.status}${t ? `: ${redact(t).slice(0, 400)}` : ''}`;
}

/**
 * fetch with a timeout, retrying 429/5xx up to `retries` times with exponential backoff + jitter (honours Retry-After).
 * Workers have a wall-clock budget, so waits are capped at 8 s; a still-throttled call fails and the next cron run resumes.
 */
export async function fetchRetry(url: string, init: RequestInit, opts: { retries?: number; timeoutMs?: number; label: string }): Promise<Response> {
  const retries = opts.retries ?? 3;
  let last: Response | undefined;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000) });
    } catch (e) {
      if (attempt === retries) throw new ChannelApiError(`${opts.label}: ${(e as Error).name === 'TimeoutError' ? 'timed out' : (e as Error).message}`, 0, true);
      await sleep(Math.min(8000, 500 * 2 ** attempt) + Math.random() * 300);
      continue;
    }
    if (res.status !== 429 && res.status < 500) return res;
    last = res;
    if (attempt === retries) break;
    const ra = Number(res.headers.get('retry-after'));
    const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 500 * 2 ** attempt + Math.random() * 300;
    await res.body?.cancel();
    await sleep(Math.min(8000, wait));
  }
  const status = last?.status ?? 0;
  throw new ChannelApiError(`${opts.label}: ${status === 429 ? 'rate limited by the channel (will retry next run)' : last ? await errText(last) : 'failed'}`, status, true);
}

/** In-memory access-token cache per isolate. Keys include a hash of the credentials, so a rotated secret gets a new token. */
const tokens = new Map<string, { token: string; expiresAt: number }>();
export async function cachedToken(key: string, get: () => Promise<{ token: string; expiresInSec: number }>): Promise<string> {
  const hit = tokens.get(key);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
  const { token, expiresInSec } = await get();
  tokens.set(key, { token, expiresAt: Date.now() + Math.max(60, expiresInSec) * 1000 });
  return token;
}
/** Forget cached tokens whose key starts with `prefix` (e.g. after a 401). */
export function dropToken(prefix: string) {
  for (const k of tokens.keys()) if (k.startsWith(prefix)) tokens.delete(k);
}

export async function credKey(...parts: string[]): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\u0000')));
  return [...new Uint8Array(d).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** "123.45" / 123.45 / "1,234.5" → paise, without float rounding drift. Returns 0 for missing/invalid input. */
export function toPaise(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0;
  const s = String(typeof v === 'number' ? v.toFixed(2) : v).replace(/[,₹\s]/g, '');
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) return 0;
  const frac = (m[3] ?? '').padEnd(3, '0');
  let paise = Number(m[2] || '0') * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) paise += 1;
  return m[1] ? -paise : paise;
}

/** ISO date normalizer. Strings without a timezone are treated as IST (Flipkart's documented default). */
export function toIso(v: unknown, assumeIst = false): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  let s = v.trim();
  if (assumeIst && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(s)) s = (s.includes('T') ? s : `${s}T00:00:00`) + '+05:30';
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
