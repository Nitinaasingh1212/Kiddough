// Flipkart order intake: Marketplace Seller API v3 (read-only).
// Verified against seller.flipkart.com/api-docs (FMSAPI.html, order-api-docs/OMAPIOverview.html, OMAPIRef.html,
// v3/PostShipmentSearch.html, v3/GetShipmentDetails.html):
//   Token: GET https://api.flipkart.net/oauth-service/oauth/token?grant_type=client_credentials&scope=Seller_Api, HTTP Basic appId:appSecret
//   POST /sellers/v3/shipments/filter/  body { filter: { type, states, hold? }, pagination: { pageSize ≤ 20 }, sort }
//        → { shipments[], hasMore, nextPageUrl }   (max 5000 records reachable)
//   GET  /sellers/v3/shipments/{shipmentIds}  comma-separated, max 100 (25 recommended) → { shipments[] } incl. deliveryAddress
// NOT in the docs we could read, so handled defensively and to be confirmed in the sandbox:
//   - how nextPageUrl is called (we GET it, relative to /sellers);
//   - the payment-type field (we look for paymentType = COD/PREPAID; otherwise payment shows "?");
//   - whether priceComponents are per unit or per line (we treat them as the line total for the item's quantity);
//   - the sandbox host (setting "sandbox" uses sandbox-api.flipkart.net).
import type { Env } from '../env';
import { parseJson } from '../lib/util';
import { combineItemStatuses, mapFlipkartShipmentStatus, mapFlipkartStatus } from '../orders/status';
import { flipkartBase, type AccountRow, flipkartTokenError } from './health';
import { cachedToken, ChannelApiError, credKey, dropToken, errText, fetchRetry, toIso, toPaise } from './http';
import { getCredentials } from './secrets';
import type { NormalizedOrder, NormalizedOrderItem, NormalizedShipment } from './types';

export const PRE_DISPATCH_STATES = ['APPROVED', 'PACKING_IN_PROGRESS', 'PACKED', 'FORM_FAILED', 'READY_TO_DISPATCH'];
const PAGE_SIZE = 20;
const MAX_FILTER_PAGES = 25; // 500 open shipments per run
const DETAILS_BATCH = 25; // docs: max 100, recommended 25
const MAX_DETAIL_CALLS = 12;

interface FkPrice { sellingPrice?: number; totalPrice?: number; shippingCharge?: number; customerPrice?: number }
interface FkItem {
  orderItemId?: string | number;
  orderId?: string;
  sku?: string;
  fsn?: string;
  title?: string;
  quantity?: number;
  status?: string;
  orderDate?: string;
  paymentType?: string;
  priceComponents?: FkPrice;
  [k: string]: unknown;
}
export interface FkShipment {
  shipmentId: string;
  orderId?: string;
  dispatchByDate?: string;
  dispatchAfterDate?: string;
  updatedAt?: string;
  hold?: boolean;
  locationId?: string;
  paymentType?: string;
  orderItems?: FkItem[];
  deliveryAddress?: Record<string, string | undefined>;
  buyerDetails?: { firstName?: string; lastName?: string };
  [k: string]: unknown;
}

function payment(v: unknown): 'COD' | 'PREPAID' | null {
  const s = String(v ?? '').trim().toUpperCase();
  if (s === 'COD' || s === 'CASH_ON_DELIVERY') return 'COD';
  if (s === 'PREPAID' || s === 'ONLINE') return 'PREPAID';
  return null;
}

const minIso = (a: string | null, b: string | null) => (!a ? b : !b ? a : a < b ? a : b);

/**
 * Group shipments into orders (one Flipkart order can be split across several shipments).
 * `previous` = the raw_json already stored for an order, so shipments not in this batch are kept.
 */
export function normalizeFlipkartShipments(shipments: FkShipment[], previous: Map<string, unknown> = new Map()): NormalizedOrder[] {
  const byOrder = new Map<string, FkShipment[]>();
  for (const s of shipments) {
    const orderId = s.orderId ?? s.orderItems?.find((i) => i.orderId)?.orderId;
    if (!orderId) continue;
    const list = byOrder.get(orderId) ?? [];
    list.push(s);
    byOrder.set(orderId, list);
  }
  const out: NormalizedOrder[] = [];
  for (const [orderId, fresh] of byOrder) {
    // Merge with previously stored shipments; fresh data wins, and detail fields (address) are kept if the fresh copy lacks them.
    const prev = (previous.get(orderId) as { shipments?: Record<string, FkShipment> } | undefined)?.shipments ?? {};
    const all: Record<string, FkShipment> = { ...prev };
    for (const s of fresh) all[s.shipmentId] = { ...(prev[s.shipmentId] ?? {}), ...s, deliveryAddress: s.deliveryAddress ?? prev[s.shipmentId]?.deliveryAddress, buyerDetails: s.buyerDetails ?? prev[s.shipmentId]?.buyerDetails };
    const list = Object.values(all);

    const items: NormalizedOrderItem[] = [];
    const shipmentsOut: NormalizedShipment[] = [];
    let orderDate: string | null = null;
    let dispatchBy: string | null = null;
    let pay: 'COD' | 'PREPAID' | null = null;
    let total = 0;
    for (const s of list) {
      const its = s.orderItems ?? [];
      for (const i of its) {
        const qty = Math.max(0, Math.trunc(Number(i.quantity ?? 0)));
        const line = toPaise(i.priceComponents?.totalPrice ?? i.priceComponents?.customerPrice ?? i.priceComponents?.sellingPrice);
        items.push({
          channelItemId: String(i.orderItemId ?? `${s.shipmentId}-${items.length + 1}`),
          channelSku: (i.sku ?? i.fsn ?? '').trim() || '(no SKU)',
          title: i.title,
          qty,
          unitPricePaise: qty ? Math.round(line / qty) : line,
          taxPaise: 0, // Flipkart does not return tax per item; computed by the invoicing module (Phase 9)
          status: i.status,
        });
        if (i.status?.toUpperCase() !== 'CANCELLED') total += line;
        orderDate = minIso(orderDate, toIso(i.orderDate, true));
        pay = pay ?? payment(i.paymentType);
      }
      const shipStatuses = its.map((i) => i.status ?? '').filter(Boolean);
      const live = shipStatuses.find((x) => x.toUpperCase() !== 'CANCELLED') ?? shipStatuses[0] ?? '';
      shipmentsOut.push({ channelShipmentId: s.shipmentId, status: mapFlipkartShipmentStatus(live), channelStatus: [...new Set(shipStatuses)].join(',') || 'UNKNOWN', raw: s });
      if (live.toUpperCase() !== 'CANCELLED') dispatchBy = minIso(dispatchBy, toIso(s.dispatchByDate, true));
      pay = pay ?? payment(s.paymentType);
    }
    const statuses = items.map((i) => mapFlipkartStatus(i.status));
    const addrShip = list.find((s) => s.deliveryAddress)?.deliveryAddress;
    const name = addrShip ? [addrShip.firstName, addrShip.lastName].filter(Boolean).join(' ') : undefined;
    const held = list.some((s) => s.hold === true);
    out.push({
      channelOrderId: orderId,
      orderDate: orderDate ?? new Date().toISOString(),
      dispatchBy,
      fulfillmentType: 'FLIPKART_STANDARD',
      paymentMode: pay,
      channelStatus: [...new Set(items.map((i) => (i.status ?? 'UNKNOWN').toUpperCase()))].join(',') + (held ? ' (ON HOLD at Flipkart)' : ''),
      status: combineItemStatuses(statuses),
      buyer: name || addrShip?.contactNumber ? { name, phone: addrShip?.contactNumber } : undefined,
      shipAddress: addrShip
        ? (Object.fromEntries(
            Object.entries({
              name, line1: addrShip.addressLine1, line2: addrShip.addressLine2, landmark: addrShip.landmark,
              city: addrShip.city, state: addrShip.stateName ?? addrShip.state, pincode: addrShip.pincode, phone: addrShip.contactNumber,
            }).filter(([, v]) => v),
          ) as Record<string, string>)
        : undefined,
      shipState: addrShip?.stateName ?? addrShip?.state,
      shipPincode: addrShip?.pincode,
      totalPaise: total,
      items,
      shipments: shipmentsOut,
      raw: { orderId, shipments: all },
    });
  }
  return out;
}

async function accessToken(env: Env, account: AccountRow, settings: Record<string, unknown>): Promise<string> {
  const { APP_ID: appId, APP_SECRET: secret } = await getCredentials(env, account.id, ['APP_ID', 'APP_SECRET']);
  if (!appId || !secret) throw new ChannelApiError('NOT_CONFIGURED: Application ID and secret are not set', 0, false);
  return cachedToken(`fk:${account.id}:${await credKey(appId, secret, String(!!settings.sandbox))}`, async () => {
    const res = await fetchRetry(
      `${flipkartBase(settings)}/oauth-service/oauth/token?grant_type=client_credentials&scope=Seller_Api`,
      { headers: { authorization: `Basic ${btoa(`${appId}:${secret}`)}`, accept: 'application/json' } },
      { label: 'Flipkart token', retries: 2 },
    );
    if (!res.ok) throw new ChannelApiError(flipkartTokenError(await errText(res)), res.status, false);
    const b = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!b.access_token) throw new ChannelApiError('Flipkart returned no access token', 0, false);
    return { token: b.access_token, expiresInSec: b.expires_in ?? 3600 };
  });
}

async function fkCall(env: Env, account: AccountRow, settings: Record<string, unknown>, pathOrUrl: string, init: RequestInit, label: string): Promise<unknown> {
  const base = `${flipkartBase(settings)}/sellers`;
  const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${base}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
  if (!url.startsWith(flipkartBase(settings) + '/')) throw new ChannelApiError(`${label}: refusing to follow a URL outside the Flipkart API host`, 0, false);
  const token = await accessToken(env, account, settings);
  const res = await fetchRetry(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}`, accept: 'application/json' } }, { label, retries: 2 });
  if (res.status === 401) {
    dropToken(`fk:${account.id}:`);
    throw new ChannelApiError(`${label}: Flipkart rejected the token (401). It is regenerated on the next run; if this repeats, check the app credentials.`, 401, true);
  }
  if (!res.ok) throw new ChannelApiError(`${label} failed: ${await errText(res)}`, res.status, res.status >= 500);
  return res.json();
}

function shipmentsOf(body: unknown): FkShipment[] {
  if (Array.isArray(body)) return body as FkShipment[];
  const b = body as { shipments?: FkShipment[] };
  return Array.isArray(b?.shipments) ? b.shipments : [];
}

export async function getFlipkartShipmentDetails(env: Env, account: AccountRow, ids: string[]): Promise<FkShipment[]> {
  const settings = parseJson<Record<string, unknown>>(account.settings_json, {});
  const out: FkShipment[] = [];
  for (let i = 0; i < ids.length; i += DETAILS_BATCH) {
    const chunk = ids.slice(i, i + DETAILS_BATCH).map(encodeURIComponent).join(',');
    out.push(...shipmentsOf(await fkCall(env, account, settings, `/v3/shipments/${chunk}`, { method: 'GET' }, 'Flipkart shipment details')));
  }
  return out;
}

/**
 * One sync step:
 *  1. list every open (pre-dispatch) shipment, held and not held;
 *  2. fetch details (address) for shipments we have not seen before;
 *  3. refresh shipments we still consider open but that left the open list (shipped / cancelled).
 * `knownOf(ids)` = which of these shipment ids are already stored; `open` = stored shipment ids whose order is still open.
 * Returns raw shipments; the caller groups them with normalizeFlipkartShipments() together with the stored copies.
 */
export async function fetchFlipkartShipments(env: Env, account: AccountRow, knownOf: (ids: string[]) => Promise<Set<string>>, open: string[]) {
  const settings = parseJson<Record<string, unknown>>(account.settings_json, {});
  const seen = new Map<string, FkShipment>();
  let complete = true;
  let calls = 0;
  for (const hold of [false, true]) {
    let body = (await fkCall(
      env, account, settings, '/v3/shipments/filter/',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filter: { type: 'preDispatch', states: PRE_DISPATCH_STATES, ...(hold ? { hold: true } : {}) }, pagination: { pageSize: PAGE_SIZE }, sort: { field: 'dispatchByDate', order: 'asc' } }),
      },
      'Flipkart shipment filter',
    )) as { shipments?: FkShipment[]; hasMore?: boolean; nextPageUrl?: string };
    calls++;
    for (let page = 1; ; page++) {
      for (const s of shipmentsOf(body)) if (s?.shipmentId) seen.set(s.shipmentId, s);
      if (!body.hasMore || !body.nextPageUrl) break;
      if (page >= MAX_FILTER_PAGES) {
        complete = false;
        break;
      }
      body = (await fkCall(env, account, settings, body.nextPageUrl, { method: 'GET' }, 'Flipkart shipment filter (next page)')) as typeof body;
      calls++;
    }
  }

  const known = await knownOf([...seen.keys()]);
  const needDetails = [...seen.keys()].filter((id) => !known.has(id));
  // Only when the open list is complete can "missing from it" be trusted to mean "moved on".
  const left = complete ? open.filter((id) => !seen.has(id)) : [];
  const detailIds = [...needDetails, ...left].slice(0, DETAILS_BATCH * MAX_DETAIL_CALLS);
  const details = detailIds.length ? await getFlipkartShipmentDetails(env, account, detailIds) : [];
  calls += Math.ceil(detailIds.length / DETAILS_BATCH);
  for (const d of details) if (d?.shipmentId) seen.set(d.shipmentId, { ...seen.get(d.shipmentId), ...d });

  return {
    shipments: [...seen.values()],
    complete: complete && detailIds.length === needDetails.length + left.length,
    calls,
  };
}

