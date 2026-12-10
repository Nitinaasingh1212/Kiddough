// Amazon India order intake: SP-API Orders API v2026-01-01 (read-only).
// Verified against the official model github.com/amzn/selling-partner-api-models → models/orders-api-model/orders_2026-01-01.json:
//   GET /orders/2026-01-01/orders            (searchOrders) rate 0.0056 req/s, burst 20
//   GET /orders/2026-01-01/orders/{orderId}  (getOrder)     rate 0.5 req/s,    burst 30
//   Exactly one of createdAfter / lastUpdatedAfter; lastUpdatedBefore must be ≥ 2 min before the request time.
//   maxResultsPerPage 1–100; request token `paginationToken` ← response `pagination.nextToken`.
//   Items are part of the order (orderItems[]); status = fulfillment.fulfillmentStatus.
// Buyer + address need includedData BUYER/RECIPIENT, which need the PII roles (Direct-to-Consumer Shipping).
// Turn on the account setting "pii_access" only once Amazon has granted that role.
import type { Env } from '../env';
import { parseJson } from '../lib/util';
import { mapAmazonStatus } from '../orders/status';
import { AMAZON_EU_ENDPOINT, AMAZON_IN_MARKETPLACE, type AccountRow } from './health';
import { cachedToken, ChannelApiError, credKey, dropToken, errText, fetchRetry, toIso, toPaise } from './http';
import { getCredentials } from './secrets';
import type { NormalizedOrder, NormalizedOrderItem } from './types';

const API = '/orders/2026-01-01/orders';
/** searchOrders refills ~3.4 tokens per 10 minutes, so stay at 3 pages (300 orders) per cron run; backfill continues next run. */
export const AMAZON_MAX_PAGES_PER_RUN = 3;

export interface AmazonCursor {
  /** lastUpdatedAfter for the current window */
  after: string;
  /** lastUpdatedBefore for the current window (fixed while paging) */
  before?: string;
  /** pagination.nextToken still to be fetched */
  token?: string;
}

type Money = { amount?: string; currencyCode?: string };
interface AmzItem {
  orderItemId?: string;
  quantityOrdered?: number;
  product?: { sellerSku?: string; title?: string; asin?: string; price?: { unitPrice?: Money } };
  proceeds?: { proceedsTotal?: Money; breakdowns?: { type?: string; subtotal?: Money }[] };
  fulfillment?: { shipping?: { shippingConstraints?: { cashOnDelivery?: string } } };
  [k: string]: unknown;
}
export interface AmzOrder {
  orderId: string;
  createdTime?: string;
  lastUpdatedTime?: string;
  programs?: string[];
  fulfillment?: { fulfillmentStatus?: string; fulfilledBy?: string; shipByWindow?: { latestDateTime?: string } };
  proceeds?: { grandTotal?: Money };
  payment?: { paymentExecutions?: { paymentMethod?: string }[] };
  buyer?: { buyerName?: string; buyerCompanyName?: string };
  recipient?: { deliveryAddress?: Record<string, string | undefined> };
  orderItems?: AmzItem[];
  [k: string]: unknown;
}

export function amazonFulfillmentType(o: AmzOrder): string {
  if (o.fulfillment?.fulfilledBy === 'AMAZON') return 'AMAZON_FBA';
  if (o.programs?.includes('AMAZON_EASY_SHIP')) return 'AMAZON_EASY_SHIP';
  return 'AMAZON_SELF_SHIP';
}

export function amazonPaymentMode(o: AmzOrder): 'COD' | 'PREPAID' | null {
  const methods = (o.payment?.paymentExecutions ?? []).map((p) => p.paymentMethod ?? '');
  const codItem = (o.orderItems ?? []).some((i) => i.fulfillment?.shipping?.shippingConstraints?.cashOnDelivery === 'MANDATORY');
  if (codItem || methods.some((m) => /^cash.?on.?delivery$|^cod$/i.test(m))) return 'COD';
  return methods.length ? 'PREPAID' : null;
}

export function normalizeAmazonOrder(o: AmzOrder): NormalizedOrder {
  const items: NormalizedOrderItem[] = (o.orderItems ?? []).map((i, n) => {
    const qty = Math.max(0, Math.trunc(Number(i.quantityOrdered ?? 0)));
    const tax = (i.proceeds?.breakdowns ?? []).filter((b) => b.type === 'TAX').reduce((s, b) => s + toPaise(b.subtotal?.amount), 0);
    return {
      channelItemId: i.orderItemId ?? `${o.orderId}-${n + 1}`,
      channelSku: (i.product?.sellerSku ?? i.product?.asin ?? '').trim() || '(no SKU)',
      title: i.product?.title,
      qty,
      unitPricePaise: toPaise(i.product?.price?.unitPrice?.amount),
      taxPaise: tax,
    };
  });
  const addr = o.recipient?.deliveryAddress;
  const itemsTotal = items.reduce((s, i) => s + i.unitPricePaise * i.qty, 0);
  const channelStatus = o.fulfillment?.fulfillmentStatus ?? 'UNKNOWN';
  return {
    channelOrderId: o.orderId,
    orderDate: toIso(o.createdTime) ?? new Date().toISOString(),
    dispatchBy: toIso(o.fulfillment?.shipByWindow?.latestDateTime),
    fulfillmentType: amazonFulfillmentType(o),
    paymentMode: amazonPaymentMode(o),
    channelStatus,
    status: mapAmazonStatus(o.fulfillment?.fulfillmentStatus),
    buyer: o.buyer?.buyerName || addr?.name ? { name: o.buyer?.buyerName ?? addr?.name, phone: addr?.phone } : undefined,
    shipAddress: addr
      ? Object.fromEntries(
          Object.entries({
            name: addr.name, line1: addr.addressLine1, line2: addr.addressLine2, line3: addr.addressLine3,
            city: addr.city, district: addr.districtOrCounty, state: addr.stateOrRegion, pincode: addr.postalCode, country: addr.countryCode, phone: addr.phone,
          }).filter(([, v]) => v),
        ) as Record<string, string>
      : undefined,
    shipState: addr?.stateOrRegion,
    shipPincode: addr?.postalCode,
    totalPaise: o.proceeds?.grandTotal?.amount !== undefined ? toPaise(o.proceeds.grandTotal.amount) : itemsTotal,
    items,
    raw: o,
  };
}

export function amazonIncludedData(settings: Record<string, unknown>): string[] {
  // PACKAGES: carrier, tracking number, ship time and package status (works with the default roles; checked 8 Dec 2026).
  const base = ['FULFILLMENT', 'PROCEEDS', 'PAYMENT', 'PACKAGES'];
  return settings.pii_access ? [...base, 'BUYER', 'RECIPIENT'] : base;
}

async function accessToken(env: Env, account: AccountRow): Promise<string> {
  const { LWA_CLIENT_ID: clientId, LWA_CLIENT_SECRET: clientSecret, REFRESH_TOKEN: refreshToken } = await getCredentials(env, account.id, ['LWA_CLIENT_ID', 'LWA_CLIENT_SECRET', 'REFRESH_TOKEN']);
  if (!clientId || !clientSecret || !refreshToken) throw new ChannelApiError('NOT_CONFIGURED: LWA client id, secret and refresh token are not set', 0, false);
  return cachedToken(`amz:${account.id}:${await credKey(clientId, clientSecret, refreshToken)}`, async () => {
    const res = await fetchRetry(
      'https://api.amazon.com/auth/o2/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret }),
      },
      { label: 'Amazon login (LWA)', retries: 2 },
    );
    if (!res.ok) throw new ChannelApiError(`Amazon login (LWA) failed: ${await errText(res)}`, res.status, false);
    const b = (await res.json()) as { access_token: string; expires_in?: number };
    return { token: b.access_token, expiresInSec: b.expires_in ?? 3600 };
  });
}

export function spGet(env: Env, account: AccountRow, path: string, params: URLSearchParams, label: string) {
  return spRequest(env, account, 'GET', path, params, undefined, label);
}

/** SP-API call (read-only uses: GET, and POST to create a report). */
export async function spRequest(env: Env, account: AccountRow, method: 'GET' | 'POST', path: string, params: URLSearchParams, body: unknown, label: string) {
  const token = await accessToken(env, account);
  const headers: Record<string, string> = { 'x-amz-access-token': token, accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetchRetry(
    `${AMAZON_EU_ENDPOINT}${path}${params.size ? `?${params}` : ''}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { label, retries: 2 },
  );
  if (res.status === 401 || res.status === 403) {
    dropToken(`amz:${account.id}:`);
    const msg = await errText(res);
    const pii = !!parseJson<Record<string, unknown>>(account.settings_json, {}).pii_access;
    throw new ChannelApiError(`${label} was refused (${msg}). Check the app's roles in Seller Central${pii ? ', or turn off "Buyer address access" if the PII role is not granted yet' : ''}.`, res.status, false);
  }
  if (!res.ok) throw new ChannelApiError(`${label} failed: ${await errText(res)}`, res.status, res.status >= 500);
  return res.json();
}

export function initialAmazonCursor(days: number, now = Date.now()): AmazonCursor {
  return { after: new Date(now - days * 86_400_000).toISOString() };
}

/** One sync step: up to AMAZON_MAX_PAGES_PER_RUN pages, returning the cursor to store. Safe to re-run. */
export async function fetchAmazonOrders(env: Env, account: AccountRow, cursorIn: AmazonCursor) {
  const settings = parseJson<Record<string, unknown>>(account.settings_json, {});
  const cursor: AmazonCursor = { ...cursorIn };
  const orders: NormalizedOrder[] = [];
  let pages = 0;
  let more = false;
  let restarted = false;
  if (!cursor.token) cursor.before = new Date(Date.now() - 3 * 60_000).toISOString(); // spec: ≥ 2 min before now
  while (pages < AMAZON_MAX_PAGES_PER_RUN) {
    const p = new URLSearchParams();
    p.set('marketplaceIds', AMAZON_IN_MARKETPLACE);
    p.set('lastUpdatedAfter', cursor.after);
    if (cursor.before) p.set('lastUpdatedBefore', cursor.before);
    p.set('includedData', amazonIncludedData(settings).join(','));
    p.set('maxResultsPerPage', '100');
    if (cursor.token) p.set('paginationToken', cursor.token);
    let body: { orders?: AmzOrder[]; pagination?: { nextToken?: string }; lastUpdatedBefore?: string };
    try {
      body = (await spGet(env, account, API, p, 'Amazon searchOrders')) as typeof body;
    } catch (e) {
      // A stored paginationToken expires (e.g. the server was off for days): restart the same window from page 1.
      // Orders are upserted by order id, so re-reading pages is safe. Only once per run, so it cannot loop.
      if (cursor.token && !restarted && e instanceof ChannelApiError && e.status === 400 && /paginationToken/i.test(e.message)) {
        restarted = true;
        delete cursor.token;
        cursor.before = new Date(Date.now() - 3 * 60_000).toISOString();
        continue;
      }
      // Throttled after some pages: keep what we have; the stored cursor resumes from the same page next run.
      if (pages > 0 && e instanceof ChannelApiError && e.status === 429) {
        more = true;
        break;
      }
      throw e;
    }
    pages++;
    for (const o of body.orders ?? []) orders.push(normalizeAmazonOrder(o));
    if (body.pagination?.nextToken) {
      cursor.token = body.pagination.nextToken;
      more = true;
    } else {
      cursor.after = body.lastUpdatedBefore ?? cursor.before ?? cursor.after;
      delete cursor.token;
      delete cursor.before;
      more = false;
      break;
    }
  }
  return { orders, next: cursor, pages, more };
}

export async function getAmazonOrder(env: Env, account: AccountRow, orderId: string): Promise<NormalizedOrder> {
  const settings = parseJson<Record<string, unknown>>(account.settings_json, {});
  const p = new URLSearchParams({ includedData: amazonIncludedData(settings).join(',') });
  const body = (await spGet(env, account, `${API}/${encodeURIComponent(orderId)}`, p, 'Amazon getOrder')) as { order?: AmzOrder };
  if (!body.order) throw new ChannelApiError('Amazon getOrder returned no order', 0, false);
  return normalizeAmazonOrder(body.order);
}
