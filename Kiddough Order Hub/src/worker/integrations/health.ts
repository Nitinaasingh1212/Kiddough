// Read-only connection checks per platform (SPEC 6.1 "Test connection" + daily health check).
// These only obtain a token and make one read call, so they are safe with dry run on.
// Endpoint references (verify against the docs if a check starts failing):
//  - Amazon LWA token: https://developer-docs.amazon.com/sp-api/docs/connecting-to-the-selling-partner-api
//  - Amazon Sellers API getMarketplaceParticipations: GET /sellers/v1/marketplaceParticipations
//  - Flipkart OAuth (client credentials, HTTP Basic): https://seller.flipkart.com/api-docs
//  - Shopify Admin GraphQL + client-credentials grant for Dev Dashboard apps: https://shopify.dev/docs/api/admin-graphql

import type { Env } from '../env';
import { type IntegrationTier, type Platform, tierDef } from '../../shared/platforms';
import { parseJson } from '../lib/util';
import { getSetting } from '../routes/settings';
import { getCredentials, redactCredentials } from './secrets';
import type { HealthStatus } from './types';

export const AMAZON_IN_MARKETPLACE = 'A21TJRUUN4KGV';
export const AMAZON_EU_ENDPOINT = 'https://sellingpartnerapi-eu.amazon.com';
const TIMEOUT = 15_000;

export interface AccountRow {
  id: number;
  platform: Platform;
  tier: IntegrationTier;
  display_name: string;
  enabled: number;
  settings_json: string;
}

/** Credentials typed into the wizard can be tested before they are stored; otherwise the stored ones (D1, then Worker secrets) are used. */
export type CredentialOverride = Record<string, string>;

const ok = (message: string, details?: Record<string, unknown>): HealthStatus => ({ status: 'healthy', message, details, checkedAt: new Date().toISOString() });
const bad = (message: string, details?: Record<string, unknown>): HealthStatus => ({ status: 'unhealthy', message, details, checkedAt: new Date().toISOString() });
const notConfigured = (message: string): HealthStatus => ({ status: 'not_configured', message, checkedAt: new Date().toISOString() });

async function errText(res: Response): Promise<string> {
  const t = await res.text().catch(() => '');
  // Strip anything that looks like a token before it reaches logs or the UI.
  return `HTTP ${res.status}${t ? `: ${t.replace(/(Atza|Atzr|shpat_|shpca_)[\w|\-.]+/g, '[redacted]').slice(0, 300)}` : ''}`;
}

export async function checkHealth(env: Env, account: AccountRow, override: CredentialOverride = {}, settingsOverride?: Record<string, unknown>): Promise<HealthStatus> {
  const stored: Record<string, string> = {};
  const h = await checkHealthRaw(env, account, override, stored, settingsOverride);
  // Never let a credential (typed or stored) travel on in a message.
  return { ...h, message: redactCredentials(h.message, [...Object.values(override), ...Object.values(stored)]) };
}

async function checkHealthRaw(env: Env, account: AccountRow, override: CredentialOverride, stored: Record<string, string>, settingsOverride?: Record<string, unknown>): Promise<HealthStatus> {
  const settings = settingsOverride ?? parseJson<Record<string, unknown>>(account.settings_json, {});
  const cred = (key: string) => (override[key]?.trim() ? override[key].trim() : stored[key]);

  if (account.tier === 'import') return ok('File import tier: no connection needed. Upload panel exports in Import.');
  if (account.tier === 'bridge') {
    return notConfigured('Channel Bridge not connected yet (built in Phase 4; stays disabled until the SPEC 8.1 conditions are met).');
  }

  try {
    const keys = (tierDef(account.platform, account.tier)?.credentials ?? []).map((f) => f.key);
    Object.assign(stored, await getCredentials(env, account.id, keys));
    switch (account.platform) {
      case 'amazon':
        return await checkAmazon(cred, settings);
      case 'flipkart':
        return await checkFlipkart(cred, settings);
      case 'shopify':
        return await checkShopify(env, cred, settings);
      case 'meesho':
      case 'firstcry':
        return notConfigured('API tier not available yet: waiting for partner API documentation.');
    }
  } catch (e) {
    const err = e as Error;
    return bad(err.name === 'TimeoutError' ? 'Timed out talking to the API' : `Connection failed: ${err.message}`);
  }
}

type Cred = (key: string) => string | undefined;

async function checkAmazon(cred: Cred, settings: Record<string, unknown>): Promise<HealthStatus> {
  const clientId = cred('LWA_CLIENT_ID');
  const clientSecret = cred('LWA_CLIENT_SECRET');
  const refreshToken = cred('REFRESH_TOKEN');
  if (!clientId || !clientSecret || !refreshToken) return notConfigured('LWA client id, client secret and refresh token are required');

  const tokenRes = await fetch('https://api.amazon.com/auth/o2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!tokenRes.ok) return bad(`Amazon login (LWA) failed: ${await errText(tokenRes)}. Check the client id/secret, or re-authorize the app to get a new refresh token.`);
  const { access_token } = (await tokenRes.json()) as { access_token: string };

  const res = await fetch(`${AMAZON_EU_ENDPOINT}/sellers/v1/marketplaceParticipations`, {
    headers: { 'x-amz-access-token': access_token, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  let via = 'SP-API, EU endpoint';
  if (res.status === 403) {
    // The Sellers API needs a role this app may not have. Order intake only needs the Orders API
    // (role "Inventory and Order Tracking"), so ask that instead: one order from the last day, Amazon.in only.
    const p = new URLSearchParams({ marketplaceIds: AMAZON_IN_MARKETPLACE, createdAfter: new Date(Date.now() - 86_400_000).toISOString(), maxResultsPerPage: '1' });
    const ordersRes = await fetch(`${AMAZON_EU_ENDPOINT}/orders/2026-01-01/orders?${p}`, {
      headers: { 'x-amz-access-token': access_token, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!ordersRes.ok) {
      return bad(`SP-API call failed: ${await errText(ordersRes)}. The app needs the role "Inventory and Order Tracking" (Seller Central → Develop Apps); after changing roles, authorize the app again and save the new refresh token.`);
    }
    via = 'Orders API; Sellers API role not granted, which order intake does not need';
  } else {
    if (!res.ok) return bad(`SP-API call failed: ${await errText(res)}`);
    const body = (await res.json()) as { payload?: { marketplace: { id: string; name?: string }; participation: { isParticipating: boolean } }[] };
    const india = body.payload?.find((p) => p.marketplace.id === AMAZON_IN_MARKETPLACE);
    if (!india) return bad('Connected, but this seller account is not registered on Amazon.in (A21TJRUUN4KGV)');
    if (!india.participation.isParticipating) return bad('Connected, but the seller is not currently participating on Amazon.in');
  }

  const renewal = typeof settings.auth_renewal_date === 'string' ? Date.parse(settings.auth_renewal_date) : NaN;
  if (Number.isFinite(renewal)) {
    const days = Math.floor((renewal - Date.now()) / 86_400_000);
    if (days < 0) return bad(`SP-API authorization renewal was due ${-days} day(s) ago: renew it in Seller Central → Manage your apps`);
    if (days <= 14) return ok(`Connected to Amazon.in. WARNING: authorization renewal due in ${days} day(s).`, { renewalDueInDays: days });
  }
  return ok(`Connected to Amazon.in (${via})`);
}

export function flipkartBase(settings: Record<string, unknown>) {
  return settings.sandbox ? 'https://sandbox-api.flipkart.net' : 'https://api.flipkart.net';
}

async function checkFlipkart(cred: Cred, settings: Record<string, unknown>): Promise<HealthStatus> {
  const appId = cred('APP_ID');
  const secret = cred('APP_SECRET');
  if (!appId || !secret) return notConfigured('Application ID and secret are required');
  const res = await fetch(`${flipkartBase(settings)}/oauth-service/oauth/token?grant_type=client_credentials&scope=Seller_Api`, {
    headers: { authorization: `Basic ${btoa(`${appId}:${secret}`)}`, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) return bad(flipkartTokenError(await errText(res)));
  const body = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!body.access_token) return bad('Flipkart returned no access token');
  return ok(`Connected to Flipkart${settings.sandbox ? ' SANDBOX' : ''} (token valid ${Math.round((body.expires_in ?? 0) / 86400)} days)`);
}

export function normalizeShopDomain(v: unknown): string | null {
  const s = String(v ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s) ? s : null;
}

async function checkShopify(env: Env, cred: Cred, settings: Record<string, unknown>): Promise<HealthStatus> {
  const shop = normalizeShopDomain(settings.shop_domain);
  if (!shop) return notConfigured('Store domain must be the *.myshopify.com domain');
  let token = cred('ADMIN_TOKEN');
  let via = 'Admin API access token';
  if (!token) {
    const clientId = cred('CLIENT_ID');
    const clientSecret = cred('CLIENT_SECRET');
    if (!clientId || !clientSecret) return notConfigured('Give either an Admin API access token, or Client ID + Client secret');
    const t = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!t.ok) return bad(`Shopify token exchange failed: ${await errText(t)}`);
    token = ((await t.json()) as { access_token?: string }).access_token;
    if (!token) return bad('Shopify returned no access token');
    via = 'client credentials';
  }
  const version = await getSetting<string>(env.DB, 'integrations.shopify_api_version');
  const res = await fetch(`https://${shop}/admin/api/${version}/graphql.json`, {
    method: 'POST',
    headers: { 'x-shopify-access-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ query: '{ shop { name myshopifyDomain } }' }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) return bad(`Shopify API call failed: ${await errText(res)}`);
  const body = (await res.json()) as { data?: { shop?: { name: string } }; errors?: unknown };
  if (!body.data?.shop) return bad(`Shopify API error: ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
  if (!cred('CLIENT_SECRET')) return ok(`Connected to "${body.data.shop.name}" (${via}, API ${version}). Add the API secret key so webhooks can be verified.`);
  return ok(`Connected to "${body.data.shop.name}" (${via}, API ${version})`);
}

/** Plain-language message for a failed Flipkart token request (the raw JSON is kept at the end for support). */
export function flipkartTokenError(text: string): string {
  if (/not in approved state/i.test(text))
    return 'Flipkart has not approved the API app yet (Self Access Application is pending). Nothing to fix in the hub: raise a ticket in Flipkart Seller Hub to get the app approved; orders start syncing on their own after that. To stop this alert meanwhile, turn the Flipkart account off on the Integrations page.';
  if (/invalid_client|bad credentials|unauthorized/i.test(text)) return `Flipkart rejected the Application ID / secret. Check them on the Integrations page. (${text.slice(0, 200)})`;
  return `Flipkart token request failed: ${text}`;
}
