export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  APP_ENV: string;
  /**
   * Where the admin UI saves channel credentials: 'd1' (default; AES-256-GCM in channel_connectors with CHANNEL_SECRETS_KEY),
   * 'manual' (admin runs `wrangler secret put`) or 'cloudflare' (admin endpoint writes Worker secrets via the CF API).
   * Reads always try D1 first, then the Worker secret.
   */
  SECRETS_BACKEND: 'd1' | 'manual' | 'cloudflare';
  /** Base64 32-byte AES key for stored channel credentials. Older keys during rotation: CHANNEL_SECRETS_KEY_V<n>. */
  CHANNEL_SECRETS_KEY?: string;
  /** Version number of CHANNEL_SECRETS_KEY (default 1). Bump it when rotating. */
  CHANNEL_SECRETS_KEY_VERSION?: string;
  PIN_PEPPER: string;
  SETUP_TOKEN?: string;
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  CF_WORKER_NAME?: string;
  /** Google Sheet web app (Apps Script, ends in /exec) that receives the FBA inventory report. Optional. */
  SHEET_URL?: string;
  /** The TOKEN script property of that sheet's Apps Script (same as the reorder desk's SHEET_TOKEN). Secret. */
  SHEET_TOKEN?: string;
  /** Channel credentials as Worker secrets: CH_<accountId>_<KEY>. Read via getCredentials(), never iterated or returned. */
  [key: string]: unknown;
}

export interface SessionUser {
  id: number;
  name: string;
  role: 'admin' | 'manager' | 'packer' | 'accounts';
  permissions: string[];
  sound_alerts: number;
}

export type AppEnv = { Bindings: Env; Variables: { user: SessionUser } };
