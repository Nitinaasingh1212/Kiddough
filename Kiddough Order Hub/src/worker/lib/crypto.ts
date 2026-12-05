// PIN hashing (PBKDF2-SHA256, per-user salt + server pepper) and token helpers. WebCrypto only.

const enc = new TextEncoder();
// Workers caps PBKDF2 at 100k iterations. PINs are low-entropy, so the real protection is the
// pepper (a Worker secret, not in D1) plus the 5-attempt lockout.
const ITERATIONS = 100_000;

export function toHex(buf: ArrayBuffer | Uint8Array): string {
  return [...(buf instanceof Uint8Array ? buf : new Uint8Array(buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function randomHex(bytes = 32): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(s: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

async function derive(pin: string, salt: Uint8Array, pepper: string, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(`${pin}\u0000${pepper}`), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** Returns "pbkdf2$<iterations>$<saltHex>$<hashHex>". */
export async function hashPin(pin: string, pepper: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt, pepper, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${toHex(salt)}$${toHex(hash)}`;
}

export async function verifyPin(pin: string, stored: string, pepper: string): Promise<boolean> {
  const [scheme, iter, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'pbkdf2' || !iter || !saltHex || !hashHex) return false;
  const hash = await derive(pin, fromHex(saltHex), pepper, Number(iter));
  return timingSafeEqual(hash, fromHex(hashHex));
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  return timingSafeEqual(enc.encode(a), enc.encode(b));
}

export function isValidPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4,6}$/.test(pin);
}

// ───────────── AES-256-GCM for channel credentials (CHANNELS_SPEC §6.3) ─────────────

export interface Encrypted {
  ciphertext: Uint8Array;
  iv: Uint8Array;
  version: number;
}

/** D1 returns BLOB columns as number[]; node:sqlite and bindings use Uint8Array/ArrayBuffer. */
export type BlobLike = Uint8Array | ArrayBuffer | number[];

export function toBytes(b: BlobLike): Uint8Array {
  if (b instanceof Uint8Array) return b;
  if (b instanceof ArrayBuffer) return new Uint8Array(b);
  return Uint8Array.from(b);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

const keyCache = new Map<string, Promise<CryptoKey>>();

/** Imports a base64 32-byte key (cached per isolate). Throws a readable error for a malformed key. */
export function importAesKey(keyB64: string): Promise<CryptoKey> {
  let p = keyCache.get(keyB64);
  if (!p) {
    let raw: Uint8Array;
    try {
      raw = fromBase64(keyB64);
    } catch {
      throw new Error('CHANNEL_SECRETS_KEY is not valid base64');
    }
    if (raw.length !== 32) throw new Error(`CHANNEL_SECRETS_KEY must be 32 bytes (base64); got ${raw.length}`);
    p = crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    keyCache.set(keyB64, p);
  }
  return p;
}

/**
 * Encrypts a JSON value with a fresh random 12-byte IV. `aad` binds the ciphertext to its row
 * (e.g. account + connector), so a ciphertext copied to another row will not decrypt.
 */
export async function encryptJson(keyB64: string, value: unknown, version: number, aad: string): Promise<Encrypted> {
  const key = await importAesKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(value)));
  return { ciphertext: new Uint8Array(ct), iv, version };
}

/** Throws when the key is wrong, the AAD differs or the ciphertext/IV was altered (GCM authentication). */
export async function decryptJson<T = unknown>(keyB64: string, ciphertext: BlobLike, iv: BlobLike, aad: string): Promise<T> {
  const key = await importAesKey(keyB64);
  let pt: ArrayBuffer;
  try {
    pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toBytes(iv), additionalData: enc.encode(aad) }, key, toBytes(ciphertext));
  } catch {
    throw new Error('Stored credentials could not be decrypted (wrong CHANNEL_SECRETS_KEY or altered data)');
  }
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}
