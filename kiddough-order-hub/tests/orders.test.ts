import { describe, expect, it } from 'vitest';
import { demoAmazonOrders, demoFlipkartShipments } from './fixtures/demo-orders';
import { amazonIncludedData, initialAmazonCursor, normalizeAmazonOrder } from '../src/worker/integrations/amazon';
import { normalizeFlipkartShipments } from '../src/worker/integrations/flipkart';
import { redact, toIso, toPaise } from '../src/worker/integrations/http';
import { AMAZON_STATUS, combineItemStatuses, FLIPKART_STATUS, mapAmazonStatus, mapFlipkartShipmentStatus, mapFlipkartStatus, mergeStatus } from '../src/worker/orders/status';
import { syncSkipReason } from '../src/worker/orders/sync';

const NOW = Date.parse('2026-12-04T06:00:00Z');

describe('money and dates', () => {
  it('converts decimal strings to paise without float drift', () => {
    expect(toPaise('499.00')).toBe(49900);
    expect(toPaise('0.1')).toBe(10);
    expect(toPaise('1,234.5')).toBe(123450);
    expect(toPaise(19.99)).toBe(1999);
    expect(toPaise('76.125')).toBe(7613);
    expect(toPaise('-5.50')).toBe(-550);
    expect(toPaise(undefined)).toBe(0);
    expect(toPaise('abc')).toBe(0);
  });
  it('treats Flipkart dates without a timezone as IST', () => {
    expect(toIso('2026-12-04T10:30:00', true)).toBe('2026-12-04T05:00:00.000Z');
    expect(toIso('2026-12-04', true)).toBe('2026-12-03T18:30:00.000Z');
    expect(toIso('2026-12-04T10:30:00Z', true)).toBe('2026-12-04T10:30:00.000Z');
    expect(toIso('2026-12-04T10:30:00+05:30')).toBe('2026-12-04T05:00:00.000Z');
    expect(toIso('')).toBeNull();
    expect(toIso('not a date')).toBeNull();
  });
  it('redacts tokens from error text', () => {
    expect(redact('bad Atza|abc.def-123 and Bearer xyz.789')).toBe('bad Atza[redacted] and Bearer [redacted]');
  });
});

describe('status mapping (SPEC 18)', () => {
  it('maps every documented Amazon fulfillmentStatus', () => {
    for (const s of ['PENDING_AVAILABILITY', 'PENDING', 'UNSHIPPED', 'PARTIALLY_SHIPPED', 'SHIPPED', 'CANCELLED', 'UNFULFILLABLE']) expect(AMAZON_STATUS[s]).toBeDefined();
    expect(mapAmazonStatus('UNSHIPPED')).toBe('NEW');
    expect(mapAmazonStatus('SHIPPED')).toBe('DISPATCHED');
    expect(mapAmazonStatus('CANCELLED')).toBe('CANCELLED');
    expect(mapAmazonStatus('SOMETHING_NEW')).toBe('ERROR');
  });
  it('maps every documented Flipkart state', () => {
    for (const s of ['APPROVED', 'PACKING_IN_PROGRESS', 'PACKED', 'FORM_FAILED', 'READY_TO_DISPATCH', 'PICKUP_COMPLETE', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURN_REQUESTED', 'RETURNED'])
      expect(FLIPKART_STATUS[s]).toBeDefined();
    expect(mapFlipkartStatus('approved')).toBe('NEW');
    expect(mapFlipkartStatus('PACKED')).toBe('LABEL_READY');
    expect(mapFlipkartStatus('Cancelled')).toBe('CANCELLED');
    expect(mapFlipkartStatus(undefined)).toBe('ERROR');
    expect(mapFlipkartShipmentStatus('SHIPPED')).toBe('IN_TRANSIT');
    expect(mapFlipkartShipmentStatus('weird')).toBe('CREATED');
  });
  it('combines item statuses: slowest part wins, cancelled parts ignored', () => {
    expect(combineItemStatuses(['NEW', 'LABEL_READY'])).toBe('NEW');
    expect(combineItemStatuses(['CANCELLED', 'LABEL_READY'])).toBe('LABEL_READY');
    expect(combineItemStatuses(['CANCELLED', 'CANCELLED'])).toBe('CANCELLED');
    expect(combineItemStatuses(['NEW', 'ERROR'])).toBe('ERROR');
    expect(combineItemStatuses(['RETURN_REQUESTED', 'RETURNED'])).toBe('RETURN_REQUESTED');
    expect(combineItemStatuses([])).toBe('ERROR');
  });
  it('never moves an order backwards, but always applies cancellations', () => {
    expect(mergeStatus(null, 'NEW')).toBe('NEW');
    expect(mergeStatus('APPROVED', 'NEW')).toBe('APPROVED'); // our progress kept
    expect(mergeStatus('ON_HOLD', 'NEW')).toBe('ON_HOLD'); // hold kept
    expect(mergeStatus('ON_HOLD', 'LABEL_READY')).toBe('LABEL_READY'); // packed on the panel
    expect(mergeStatus('NEW', 'DISPATCHED')).toBe('DISPATCHED');
    expect(mergeStatus('PICKING', 'CANCELLED')).toBe('CANCELLED');
    expect(mergeStatus('DELIVERED', 'RETURN_REQUESTED')).toBe('RETURN_REQUESTED');
    expect(mergeStatus('RETURNED', 'DELIVERED')).toBe('RETURNED');
    expect(mergeStatus('RETURNED', 'CANCELLED')).toBe('RETURNED');
    expect(mergeStatus('ERROR', 'NEW')).toBe('NEW');
    expect(mergeStatus('NEW', 'ERROR')).toBe('ERROR');
  });
});

describe('Amazon normalizer (Orders API v2026-01-01)', () => {
  const orders = demoAmazonOrders(NOW).map(normalizeAmazonOrder);
  it('reads ids, dates, totals, items and tax', () => {
    const o = orders[0];
    expect(o.channelOrderId).toBe('408-1000001-0000001');
    expect(o.orderDate).toBe(new Date(NOW - 30 * 3_600_000).toISOString());
    expect(o.dispatchBy).toBe(new Date(NOW - 2 * 3_600_000).toISOString());
    expect(o.totalPaise).toBe(49900);
    expect(o.items).toEqual([{ channelItemId: '70000000000001', channelSku: 'LOCK-WHITE-P10', title: 'Baby safety locks - white - pack of 10', qty: 1, unitPricePaise: 49900, taxPaise: 7612 }]);
    expect(o.status).toBe('NEW');
    expect(o.shipPincode).toBe('226001');
    expect(o.buyer?.name).toBe('Demo Buyer One');
  });
  it('detects fulfilment type and payment mode', () => {
    expect(orders.map((o) => o.fulfillmentType)).toEqual(['AMAZON_EASY_SHIP', 'AMAZON_EASY_SHIP', 'AMAZON_SELF_SHIP', 'AMAZON_FBA', 'AMAZON_EASY_SHIP']);
    expect(orders.map((o) => o.paymentMode)).toEqual(['PREPAID', 'COD', 'PREPAID', 'PREPAID', null]);
    expect(orders[3].status).toBe('DISPATCHED');
    expect(orders[4].status).toBe('CANCELLED');
  });
  it('asks for buyer data only when the PII role is granted', () => {
    expect(amazonIncludedData({})).toEqual(['FULFILLMENT', 'PROCEEDS', 'PAYMENT', 'PACKAGES']);
    expect(amazonIncludedData({ pii_access: true })).toContain('RECIPIENT');
  });
  it('starts the first sync N days back', () => {
    expect(initialAmazonCursor(7, NOW).after).toBe('2026-11-27T06:00:00.000Z');
  });
  it('survives a sparse order', () => {
    const o = normalizeAmazonOrder({ orderId: 'X', orderItems: [{ quantityOrdered: 2 }] });
    expect(o.items[0]).toMatchObject({ channelItemId: 'X-1', channelSku: '(no SKU)', qty: 2, unitPricePaise: 0 });
    expect(o.paymentMode).toBeNull();
    expect(o.dispatchBy).toBeNull();
  });
});

describe('Flipkart normalizer (v3 shipments)', () => {
  const orders = normalizeFlipkartShipments(demoFlipkartShipments(NOW));
  const byId = Object.fromEntries(orders.map((o) => [o.channelOrderId, o]));
  it('groups shipments into orders', () => {
    expect(orders).toHaveLength(4);
    const split = byId.OD100000000000003;
    expect(split.items.map((i) => i.channelSku)).toEqual(['FK-LOCK-WHITE-10', 'LOCK-GREY-P6']);
    expect(split.shipments?.map((s) => s.channelShipmentId)).toEqual(['DEMO-FK-SHIP-3A', 'DEMO-FK-SHIP-3B']);
    expect(split.status).toBe('NEW'); // one part still APPROVED, the other PACKED
    expect(split.totalPaise).toBe(81800);
  });
  it('reads payment, address, dispatch-by (IST) and prices', () => {
    const o = byId.OD100000000000001;
    expect(o.paymentMode).toBe('COD');
    expect(o.shipPincode).toBe('208001');
    expect(o.buyer?.name).toBe('Demo Customer');
    expect(o.dispatchBy).toBe(new Date(NOW + 1.5 * 3_600_000).toISOString());
    expect(o.items[0]).toMatchObject({ qty: 1, unitPricePaise: 52900 });
    expect(byId.OD100000000000002.items[0]).toMatchObject({ qty: 2, unitPricePaise: 4900 });
  });
  it('a fully cancelled order is CANCELLED with total 0', () => {
    expect(byId.OD100000000000004.status).toBe('CANCELLED');
    expect(byId.OD100000000000004.totalPaise).toBe(0);
  });
  it('merges with stored shipments so a partial batch does not lose items or the address', () => {
    const [first] = normalizeFlipkartShipments(demoFlipkartShipments(NOW).filter((s) => s.shipmentId === 'DEMO-FK-SHIP-3A'));
    const prev = new Map([[first.channelOrderId, first.raw]]);
    const later = demoFlipkartShipments(NOW).find((s) => s.shipmentId === 'DEMO-FK-SHIP-3B')!;
    const [merged] = normalizeFlipkartShipments([{ ...later, deliveryAddress: undefined }], prev);
    expect(merged.items).toHaveLength(2);
    expect(merged.shipPincode).toBe('208001');
    expect(merged.shipments).toHaveLength(2);
  });
  it('unknown payment type stays unknown', () => {
    const [o] = normalizeFlipkartShipments([{ shipmentId: 'S', orderItems: [{ orderItemId: 1, orderId: 'OD1', sku: 'A', quantity: 1, status: 'APPROVED' }] }]);
    expect(o.paymentMode).toBeNull();
    expect(o.status).toBe('NEW');
  });
});

describe('sync eligibility', () => {
  it('only enabled API accounts on supported platforms sync', () => {
    expect(syncSkipReason({ enabled: 1, tier: 'api', platform: 'amazon' })).toBeNull();
    expect(syncSkipReason({ enabled: 1, tier: 'api', platform: 'flipkart' })).toBeNull();
    expect(syncSkipReason({ enabled: 0, tier: 'api', platform: 'amazon' })).toMatch(/disabled/);
    expect(syncSkipReason({ enabled: 1, tier: 'import', platform: 'meesho' })).toMatch(/Import/);
    expect(syncSkipReason({ enabled: 1, tier: 'api', platform: 'shopify' })).toBeNull();
    expect(syncSkipReason({ enabled: 1, tier: 'api', platform: 'firstcry' })).toMatch(/not built/);
  });
});
