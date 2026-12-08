// Amazon India listings (read-only): SP-API Listings Items API v2021-08-01, searchListingsItems.
// From the official model github.com/amzn/selling-partner-api-models → models/listings-items-api-model/listingsItems_2021-08-01.json:
//   GET /listings/2021-08-01/items/{sellerId}?marketplaceIds=…&includedData=summaries,issues,offers,fulfillmentAvailability
//   pageSize ≤ 20 (default 10), pageToken ← pagination.nextToken (absent on the last page).
//   items[]: sku, summaries[] {marketplaceId, asin, productType, conditionType, status[BUYABLE|DISCOVERABLE], itemName,
//   createdDate, lastUpdatedDate, mainImage{link}}, issues[] {code, message, severity ERROR|WARNING|INFO, attributeNames,
//   categories, enforcements{actions[{action: LISTING_SUPPRESSED|ATTRIBUTE_SUPPRESSED|CATALOG_ITEM_REMOVED|SEARCH_SUPPRESSED}]},
//   marketplaceIds}, offers[] {marketplaceId, offerType B2C|B2B, price{currencyCode, amount}},
//   fulfillmentAvailability[] {fulfillmentChannelCode, quantity}.
// The rate limit for this operation was not readable in the model (getListingsItem is 5/s, burst 10), so pages are
// fetched one after the other with a pause, and 429 is retried by fetchRetry. Needs the "Product Listing" role.
import type { Env } from '../env';
import { parseJson } from '../lib/util';
import { spGet } from './amazon';
import { AMAZON_IN_MARKETPLACE, type AccountRow } from './health';
import { ChannelApiError, toIso, toPaise } from './http';

export const LISTINGS_PAGE_SIZE = 20;
/** 250 pages × 20 = 5,000 listings per run; more than that continues on the next run. */
export const LISTINGS_MAX_PAGES = 250;

interface AmzIssue {
  code?: string;
  message?: string;
  severity?: string;
  attributeNames?: string[];
  categories?: string[];
  enforcements?: { actions?: { action?: string }[] };
  marketplaceIds?: string[];
}
export interface AmzListingItem {
  sku: string;
  summaries?: { marketplaceId?: string; asin?: string; productType?: string; status?: string[]; itemName?: string; lastUpdatedDate?: string; mainImage?: { link?: string } }[];
  issues?: AmzIssue[];
  offers?: { marketplaceId?: string; offerType?: string; price?: { currencyCode?: string; amount?: string | number } }[];
  fulfillmentAvailability?: { fulfillmentChannelCode?: string; quantity?: number }[];
}

export interface NormalizedListingIssue {
  code: string;
  severity: 'ERROR' | 'WARNING' | 'INFO';
  message: string;
  categories: string[];
  attributeNames: string[];
  enforcement: string | null;
}
export interface NormalizedListing {
  channelSku: string;
  asin: string | null;
  title: string | null;
  productType: string | null;
  status: string; // e.g. "BUYABLE,DISCOVERABLE"; "" = neither
  pricePaise: number | null;
  quantity: number | null;
  fulfillmentChannel: string | null; // DEFAULT = seller-fulfilled; anything else = Amazon (FBA)
  suppressed: boolean;
  imageUrl: string | null;
  channelUpdatedAt: string | null;
  issues: NormalizedListingIssue[];
}

export function normalizeAmazonListing(it: AmzListingItem, marketplaceId = AMAZON_IN_MARKETPLACE): NormalizedListing {
  const forMarket = <T extends { marketplaceId?: string }>(xs: T[] | undefined) => (xs ?? []).find((x) => !x.marketplaceId || x.marketplaceId === marketplaceId);
  const s = forMarket(it.summaries);
  const offer = (it.offers ?? []).find((o) => (!o.marketplaceId || o.marketplaceId === marketplaceId) && (o.offerType ?? 'B2C') === 'B2C');
  const fa = (it.fulfillmentAvailability ?? [])[0];
  const issues: NormalizedListingIssue[] = (it.issues ?? [])
    .filter((i) => !i.marketplaceIds?.length || i.marketplaceIds.includes(marketplaceId))
    .map((i) => ({
      code: String(i.code ?? 'UNKNOWN'),
      severity: i.severity === 'ERROR' || i.severity === 'WARNING' ? i.severity : 'INFO',
      message: String(i.message ?? ''),
      categories: i.categories ?? [],
      attributeNames: i.attributeNames ?? [],
      enforcement: (i.enforcements?.actions ?? []).map((a) => a.action).filter(Boolean).join(',') || null,
    }));
  return {
    channelSku: it.sku,
    asin: s?.asin ?? null,
    title: s?.itemName ?? null,
    productType: s?.productType ?? null,
    status: (s?.status ?? []).join(','),
    pricePaise: offer?.price?.amount !== undefined ? toPaise(offer.price.amount) : null,
    quantity: typeof fa?.quantity === 'number' ? fa.quantity : null,
    fulfillmentChannel: fa?.fulfillmentChannelCode ?? null,
    suppressed: issues.some((i) => i.enforcement?.includes('LISTING_SUPPRESSED')),
    imageUrl: s?.mainImage?.link ?? null,
    channelUpdatedAt: toIso(s?.lastUpdatedDate),
    issues,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Every listing of the account (all pages). Throws if any page fails, so a partial list never replaces the snapshot. */
export async function fetchAmazonListings(env: Env, account: AccountRow, opts: { pauseMs?: number } = {}): Promise<{ listings: NormalizedListing[]; pages: number; complete: boolean }> {
  const sellerId = String(parseJson<Record<string, unknown>>(account.settings_json, {}).seller_id ?? '').trim();
  if (!sellerId) throw new ChannelApiError('NOT_CONFIGURED: Seller ID (Merchant Token) is not set on the account', 0, false);
  const listings: NormalizedListing[] = [];
  let token: string | undefined;
  let pages = 0;
  do {
    const p = new URLSearchParams({ marketplaceIds: AMAZON_IN_MARKETPLACE, includedData: 'summaries,issues,offers,fulfillmentAvailability', pageSize: String(LISTINGS_PAGE_SIZE), sortBy: 'sku', sortOrder: 'ASC' });
    if (token) p.set('pageToken', token);
    if (pages > 0) await sleep(opts.pauseMs ?? 400);
    const body = (await spGet(env, account, `/listings/2021-08-01/items/${encodeURIComponent(sellerId)}`, p, 'Amazon searchListingsItems')) as { items?: AmzListingItem[]; pagination?: { nextToken?: string } };
    pages++;
    for (const it of body.items ?? []) if (it?.sku) listings.push(normalizeAmazonListing(it));
    token = body.pagination?.nextToken || undefined;
  } while (token && pages < LISTINGS_MAX_PAGES);
  return { listings, pages, complete: !token };
}
