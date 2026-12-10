// Shopify (own website) order intake: Admin GraphQL API (read-only).
//   Token: Admin API access token (legacy custom app), or the client-credentials grant for Dev Dashboard apps:
//          POST https://{shop}/admin/oauth/access_token  grant_type=client_credentials&client_id&client_secret → { access_token, expires_in }
//   Orders: query orders(first, after, sortKey: UPDATED_AT, query: "updated_at:>='…' updated_at:<='…'") with pageInfo { hasNextPage endCursor }.
// Buyer name, phone and address are "protected customer data". If the app has not been granted it, Shopify returns an
// access error for those fields; the sync then re-runs without them, so orders still arrive (without the address).
import type { Env } from '../env';
import { parseJson } from '../lib/util';
import { getSetting } from '../routes/settings';
import { normalizeShopDomain, type AccountRow } from './health';
import { cachedToken, ChannelApiError, credKey, dropToken, errText, fetchRetry, toIso, toPaise } from './http';
import { getCredentials } from './secrets';
import type { NormalizedOrder, NormalizedOrderItem, OrderStatus } from './types';
import type { NormalizedListing } from './amazon-listings';

/** 25 orders × up to 30 line items stays well inside Shopify's 1000-point query cost limit. */
const PAGE_SIZE = 25;
export const SHOPIFY_MAX_PAGES_PER_RUN = 12;

export interface ShopifyCursor {
  /** updated_at lower bound of the current window */
  after: string;
  /** upper bound, fixed while paging */
  before?: string;
  /** GraphQL endCursor still to be fetched */
  page?: string;
}

type Money = { shopMoney?: { amount?: string } };
interface ShopLine {
  id: string;
  sku?: string | null;
  title?: string;
  variantTitle?: string | null;
  quantity?: number;
  currentQuantity?: number;
  originalUnitPriceSet?: Money;
  taxLines?: { priceSet?: Money }[];
}
interface ShopAddress {
  name?: string; address1?: string; address2?: string; city?: string; province?: string; zip?: string; countryCodeV2?: string; phone?: string;
}
export interface ShopOrder {
  id: string;
  name: string;
  createdAt?: string;
  updatedAt?: string;
  cancelledAt?: string | null;
  displayFinancialStatus?: string | null;
  displayFulfillmentStatus?: string | null;
  paymentGatewayNames?: string[];
  totalPriceSet?: Money;
  currentTotalPriceSet?: Money;
  phone?: string | null;
  customer?: { displayName?: string; phone?: string | null } | null;
  shippingAddress?: ShopAddress | null;
  lineItems?: { nodes?: ShopLine[] };
  [k: string]: unknown;
}

const BASE_FIELDS = `id name createdAt updatedAt cancelledAt displayFinancialStatus displayFulfillmentStatus paymentGatewayNames
  totalPriceSet { shopMoney { amount } } currentTotalPriceSet { shopMoney { amount } }
  lineItems(first: 30) { nodes { id sku title variantTitle quantity currentQuantity originalUnitPriceSet { shopMoney { amount } } taxLines { priceSet { shopMoney { amount } } } } }`;
const PII_FIELDS = `phone customer { displayName phone } shippingAddress { name address1 address2 city province zip countryCodeV2 phone }`;

function ordersQuery(pii: boolean) {
  return `query Orders($first: Int!, $after: String, $q: String!) {
    orders(first: $first, after: $after, sortKey: UPDATED_AT, query: $q) {
      pageInfo { hasNextPage endCursor }
      nodes { ${BASE_FIELDS} ${pii ? PII_FIELDS : ''} }
    }
  }`;
}

// ── normalizing ──
const FULFILLMENT_STATUS: Record<string, OrderStatus> = {
  UNFULFILLED: 'NEW',
  OPEN: 'NEW',
  PENDING_FULFILLMENT: 'NEW',
  SCHEDULED: 'NEW',
  ON_HOLD: 'NEW',
  IN_PROGRESS: 'NEW',
  REQUEST_DECLINED: 'NEW',
  PARTIALLY_FULFILLED: 'DISPATCHED',
  FULFILLED: 'DISPATCHED',
  RESTOCKED: 'RETURNED',
};

export function mapShopifyStatus(o: Pick<ShopOrder, 'cancelledAt' | 'displayFulfillmentStatus'>): OrderStatus {
  if (o.cancelledAt) return 'CANCELLED';
  const s = (o.displayFulfillmentStatus ?? '').toUpperCase();
  return s ? (FULFILLMENT_STATUS[s] ?? 'ERROR') : 'NEW';
}

export function shopifyPaymentMode(o: Pick<ShopOrder, 'paymentGatewayNames'>): 'COD' | 'PREPAID' | null {
  const g = o.paymentGatewayNames ?? [];
  if (g.some((n) => /cash on delivery|\bcod\b/i.test(n))) return 'COD';
  return g.length ? 'PREPAID' : null;
}

export function normalizeShopifyOrder(o: ShopOrder): NormalizedOrder {
  const items: NormalizedOrderItem[] = (o.lineItems?.nodes ?? []).map((l) => {
    const qty = Math.max(0, Math.trunc(Number(l.currentQuantity ?? l.quantity ?? 0)));
    return {
      channelItemId: l.id,
      channelSku: (l.sku ?? '').trim() || '(no SKU)',
      title: [l.title, l.variantTitle].filter(Boolean).join(' – ') || undefined,
      qty,
      unitPricePaise: toPaise(l.originalUnitPriceSet?.shopMoney?.amount),
      taxPaise: (l.taxLines ?? []).reduce((s, t) => s + toPaise(t.priceSet?.shopMoney?.amount), 0),
    };
  });
  const a = o.shippingAddress ?? undefined;
  const phone = a?.phone || o.phone || o.customer?.phone || undefined;
  const name = a?.name || o.customer?.displayName || undefined;
  const total = o.currentTotalPriceSet?.shopMoney?.amount ?? o.totalPriceSet?.shopMoney?.amount;
  const channelStatus = o.cancelledAt ? 'CANCELLED' : (o.displayFulfillmentStatus ?? 'UNFULFILLED');
  return {
    channelOrderId: o.name,
    orderDate: toIso(o.createdAt) ?? new Date().toISOString(),
    dispatchBy: null,
    fulfillmentType: 'SHOPIFY_SELF_SHIP',
    paymentMode: shopifyPaymentMode(o),
    channelStatus,
    status: mapShopifyStatus(o),
    buyer: name || phone ? { name, phone } : undefined,
    shipAddress: a
      ? (Object.fromEntries(
          Object.entries({ name: a.name, line1: a.address1, line2: a.address2, city: a.city, state: a.province, pincode: a.zip, country: a.countryCodeV2, phone: a.phone }).filter(([, v]) => v),
        ) as Record<string, string>)
      : undefined,
    shipState: a?.province,
    shipPincode: a?.zip,
    totalPaise: total !== undefined ? toPaise(total) : items.reduce((s, i) => s + i.unitPricePaise * i.qty, 0),
    items,
    raw: o,
  };
}

// ── API ──
export async function shopifyToken(account: AccountRow, env: Env, shop: string): Promise<string> {
  const { ADMIN_TOKEN: adminToken, CLIENT_ID: clientId, CLIENT_SECRET: clientSecret } = await getCredentials(env, account.id, ['ADMIN_TOKEN', 'CLIENT_ID', 'CLIENT_SECRET']);
  if (adminToken) return adminToken;
  if (!clientId || !clientSecret) throw new ChannelApiError('NOT_CONFIGURED: give an Admin API access token, or Client ID + Client secret', 0, false);
  return cachedToken(`shp:${account.id}:${await credKey(shop, clientId, clientSecret)}`, async () => {
    const res = await fetchRetry(
      `https://${shop}/admin/oauth/access_token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
      },
      { label: 'Shopify token', retries: 2 },
    );
    if (!res.ok) throw new ChannelApiError(`Shopify token exchange failed: ${await errText(res)}`, res.status, false);
    const b = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!b.access_token) throw new ChannelApiError('Shopify returned no access token', 0, false);
    return { token: b.access_token, expiresInSec: b.expires_in ?? 3600 };
  });
}

interface GqlResult {
  data?: { orders?: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopOrder[] } };
  errors?: { message?: string; extensions?: { code?: string } }[];
}

const isAccessError = (r: GqlResult) => !!r.errors?.some((e) => e.extensions?.code === 'ACCESS_DENIED' || /access|not approved|protected customer data/i.test(e.message ?? ''));

export function initialShopifyCursor(days: number, now = Date.now()): ShopifyCursor {
  return { after: new Date(now - days * 86_400_000).toISOString() };
}

/** One sync step: up to SHOPIFY_MAX_PAGES_PER_RUN pages, returning the cursor to store. Safe to re-run. */
export async function fetchShopifyOrders(env: Env, account: AccountRow, cursorIn: ShopifyCursor) {
  const settings = parseJson<Record<string, unknown>>(account.settings_json, {});
  const shop = normalizeShopDomain(settings.shop_domain);
  if (!shop) throw new ChannelApiError('NOT_CONFIGURED: store domain must be the *.myshopify.com domain', 0, false);
  const version = await getSetting<string>(env.DB, 'integrations.shopify_api_version');
  const token = await shopifyToken(account, env, shop);
  const cursor: ShopifyCursor = { ...cursorIn };
  if (!cursor.page) cursor.before = new Date(Date.now() - 60_000).toISOString();
  const orders: NormalizedOrder[] = [];
  let pages = 0;
  let more = false;
  let pii = true;
  let piiMissing = false;

  while (pages < SHOPIFY_MAX_PAGES_PER_RUN) {
    const q = `updated_at:>='${cursor.after}'${cursor.before ? ` updated_at:<='${cursor.before}'` : ''}`;
    const res = await fetchRetry(
      `https://${shop}/admin/api/${version}/graphql.json`,
      {
        method: 'POST',
        headers: { 'x-shopify-access-token': token, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query: ordersQuery(pii), variables: { first: PAGE_SIZE, after: cursor.page ?? null, q } }),
      },
      { label: 'Shopify orders', retries: 2 },
    );
    if (res.status === 401 || res.status === 403) {
      dropToken(`shp:${account.id}:`);
      throw new ChannelApiError(`Shopify refused the orders request (${await errText(res)}). Check the app's scopes (read_orders) and the credentials.`, res.status, false);
    }
    if (!res.ok) throw new ChannelApiError(`Shopify orders failed: ${await errText(res)}`, res.status, res.status >= 500);
    const body = (await res.json()) as GqlResult;
    if (body.errors?.length && pii && isAccessError(body)) {
      // Protected customer data not granted: fetch the same page again without buyer/address fields.
      pii = false;
      piiMissing = true;
      continue;
    }
    if (body.errors?.length && !body.data?.orders) {
      const throttled = body.errors.some((e) => e.extensions?.code === 'THROTTLED');
      if (throttled && pages > 0) {
        more = true;
        break;
      }
      const text = body.errors.map((e) => e.message).join('; ').slice(0, 300);
      if (/not approved to access the Order object/i.test(text)) {
        throw new ChannelApiError(
          'Shopify has not given this app access to orders yet. Shopify Dev Dashboard → your app → Protected customer data access: request access, select "Protected customer data" plus Name, Email, Phone and Address, give the reason "order fulfilment in our own OMS", save, then press Sync now again.',
          403,
          false,
        );
      }
      throw new ChannelApiError(`Shopify orders query failed: ${text}`, throttled ? 429 : 0, throttled);
    }
    const conn = body.data!.orders!;
    pages++;
    for (const o of conn.nodes) orders.push(normalizeShopifyOrder(o));
    if (conn.pageInfo.hasNextPage && conn.pageInfo.endCursor) {
      cursor.page = conn.pageInfo.endCursor;
      more = true;
    } else {
      cursor.after = cursor.before ?? cursor.after;
      delete cursor.page;
      delete cursor.before;
      more = false;
      break;
    }
  }
  return { orders, next: cursor, pages, more, piiMissing };
}

// ── listings (product variants) for SKU mapping ──
interface ShopVariant {
  id: string;
  sku?: string | null;
  displayName?: string;
  price?: string | null;
  inventoryQuantity?: number | null;
  updatedAt?: string;
  product?: { status?: string; productType?: string | null } | null;
}

const VARIANTS_QUERY = `query Variants($first: Int!, $after: String) {
  productVariants(first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { id sku displayName price inventoryQuantity updatedAt product { status productType } }
  }
}`;
const VARIANT_PAGE = 100;
const MAX_VARIANT_PAGES = 50;

/** Variants without a SKU are left out: orders for them show "(no SKU)" and need a SKU set in Shopify first. */
export function normalizeShopifyVariant(v: ShopVariant): NormalizedListing | null {
  const sku = (v.sku ?? '').trim();
  if (!sku) return null;
  const status = (v.product?.status ?? '').toUpperCase();
  return {
    channelSku: sku,
    asin: null,
    title: v.displayName ?? null,
    productType: v.product?.productType || null,
    status: status === 'ACTIVE' ? 'BUYABLE,DISCOVERABLE' : status,
    pricePaise: v.price != null ? toPaise(v.price) : null,
    quantity: typeof v.inventoryQuantity === 'number' ? v.inventoryQuantity : null,
    fulfillmentChannel: 'DEFAULT',
    suppressed: false,
    imageUrl: null,
    channelUpdatedAt: toIso(v.updatedAt),
    issues: [],
  };
}

export async function fetchShopifyListings(env: Env, account: AccountRow): Promise<{ listings: NormalizedListing[]; complete: boolean }> {
  const settings = parseJson<Record<string, unknown>>(account.settings_json, {});
  const shop = normalizeShopDomain(settings.shop_domain);
  if (!shop) throw new ChannelApiError('NOT_CONFIGURED: store domain must be the *.myshopify.com domain', 0, false);
  const version = await getSetting<string>(env.DB, 'integrations.shopify_api_version');
  const token = await shopifyToken(account, env, shop);
  const bySku = new Map<string, NormalizedListing>();
  let after: string | null = null;
  for (let page = 0; page < MAX_VARIANT_PAGES; page++) {
    const res = await fetchRetry(
      `https://${shop}/admin/api/${version}/graphql.json`,
      {
        method: 'POST',
        headers: { 'x-shopify-access-token': token, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query: VARIANTS_QUERY, variables: { first: VARIANT_PAGE, after } }),
      },
      { label: 'Shopify products', retries: 2 },
    );
    if (res.status === 401 || res.status === 403) {
      dropToken(`shp:${account.id}:`);
      throw new ChannelApiError(`Shopify refused the products request (${await errText(res)}). The app needs the read_products scope.`, res.status, false);
    }
    if (!res.ok) throw new ChannelApiError(`Shopify products failed: ${await errText(res)}`, res.status, res.status >= 500);
    const body = (await res.json()) as { data?: { productVariants?: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopVariant[] } }; errors?: { message?: string }[] };
    const conn = body.data?.productVariants;
    if (!conn) throw new ChannelApiError(`Shopify products query failed: ${(body.errors ?? []).map((e) => e.message).join('; ').slice(0, 300)}`, 0, false);
    for (const v of conn.nodes) {
      const l = normalizeShopifyVariant(v);
      if (l && !bySku.has(l.channelSku)) bySku.set(l.channelSku, l);
    }
    if (!conn.pageInfo.hasNextPage || !conn.pageInfo.endCursor) return { listings: [...bySku.values()], complete: true };
    after = conn.pageInfo.endCursor;
  }
  return { listings: [...bySku.values()], complete: false };
}
