import { describe, expect, it } from 'vitest';
import { mapShopifyStatus, normalizeShopifyOrder, normalizeShopifyVariant, shopifyPaymentMode, type ShopOrder } from '../src/worker/integrations/shopify';

describe('Shopify listings', () => {
  it('maps a variant and skips one without SKU', () => {
    expect(normalizeShopifyVariant({ id: 'v1', sku: ' KD-RED ', displayName: 'Play Dough - Red', price: '449.50', inventoryQuantity: 7, product: { status: 'ACTIVE', productType: 'Toys' } })).toMatchObject({
      channelSku: 'KD-RED', title: 'Play Dough - Red', pricePaise: 44950, quantity: 7, status: 'BUYABLE,DISCOVERABLE', productType: 'Toys',
    });
    expect(normalizeShopifyVariant({ id: 'v2', sku: '' })).toBeNull();
  });
});

const order: ShopOrder = {
  id: 'gid://shopify/Order/1001',
  name: '#1042',
  createdAt: '2026-12-09T10:00:00Z',
  cancelledAt: null,
  displayFulfillmentStatus: 'UNFULFILLED',
  paymentGatewayNames: ['Cash on Delivery (COD)'],
  currentTotalPriceSet: { shopMoney: { amount: '899.00' } },
  shippingAddress: { name: 'Asha', address1: '12 MG Road', city: 'Lucknow', province: 'Uttar Pradesh', zip: '226001', countryCodeV2: 'IN', phone: '+919999999999' },
  lineItems: {
    nodes: [
      { id: 'gid://shopify/LineItem/1', sku: ' KD-RED ', title: 'Play Dough', variantTitle: 'Red', quantity: 2, currentQuantity: 2, originalUnitPriceSet: { shopMoney: { amount: '449.50' } }, taxLines: [{ priceSet: { shopMoney: { amount: '68.57' } } }] },
      { id: 'gid://shopify/LineItem/2', sku: null, title: 'Gift wrap', quantity: 1, currentQuantity: 0 },
    ],
  },
};

describe('Shopify normalizer', () => {
  it('maps an order', () => {
    const n = normalizeShopifyOrder(order);
    expect(n).toMatchObject({ channelOrderId: '#1042', status: 'NEW', paymentMode: 'COD', totalPaise: 89900, shipPincode: '226001', fulfillmentType: 'SHOPIFY_SELF_SHIP' });
    expect(n.buyer).toEqual({ name: 'Asha', phone: '+919999999999' });
    expect(n.items[0]).toMatchObject({ channelSku: 'KD-RED', title: 'Play Dough – Red', qty: 2, unitPricePaise: 44950, taxPaise: 6857 });
    expect(n.items[1]).toMatchObject({ channelSku: '(no SKU)', qty: 0 });
  });

  it('works without protected customer data', () => {
    const n = normalizeShopifyOrder({ ...order, shippingAddress: undefined });
    expect(n.buyer).toBeUndefined();
    expect(n.shipAddress).toBeUndefined();
  });

  it('maps statuses and payment', () => {
    expect(mapShopifyStatus({ cancelledAt: '2026-12-09T11:00:00Z', displayFulfillmentStatus: 'UNFULFILLED' })).toBe('CANCELLED');
    expect(mapShopifyStatus({ displayFulfillmentStatus: 'FULFILLED' })).toBe('DISPATCHED');
    expect(mapShopifyStatus({ displayFulfillmentStatus: 'SOMETHING_NEW' })).toBe('ERROR');
    expect(shopifyPaymentMode({ paymentGatewayNames: ['Razorpay Secure'] })).toBe('PREPAID');
    expect(shopifyPaymentMode({ paymentGatewayNames: [] })).toBeNull();
  });
});
