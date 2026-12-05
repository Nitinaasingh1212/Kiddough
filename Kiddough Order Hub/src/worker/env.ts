export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  APP_ENV: string;
  /** 'manual' (admin runs `wrangler secret put`) or 'cloudflare' (admin endpoint writes Worker secrets via the CF API). */
  SECRETS_BACKEND: 'manual' | 'cloudflare';
  PIN_PEPPER: string;
  SETUP_TOKEN?: string;
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  CF_WORKER_NAME?: string;
  /** Channel credentials: CH_<accountId>_<KEY>. Read via readSecret(), never iterated or returned. */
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
