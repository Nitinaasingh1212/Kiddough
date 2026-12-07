// Demo payloads shaped like the official responses (Amazon Orders API v2026-01-01 Order objects, Flipkart v3 shipments).
// Test data only (unit tests and the MySQL comparison test). Not real orders; never loaded into the app.
import type { AmzOrder } from '../../src/worker/integrations/amazon';
import type { FkShipment } from '../../src/worker/integrations/flipkart';

const iso = (base: number, hours: number) => new Date(base + hours * 3_600_000).toISOString();
/** Flipkart dates without a timezone (IST), like "2026-12-04T10:30:00". */
const istLocal = (base: number, hours: number) => new Date(base + hours * 3_600_000 + 5.5 * 3_600_000).toISOString().slice(0, 19);
const money = (amount: string) => ({ amount, currencyCode: 'INR' });

export function demoAmazonOrders(now = Date.now()): AmzOrder[] {
  const item = (id: string, sku: string, title: string, qty: number, unit: string, tax: string, cod = false) => ({
    orderItemId: id,
    quantityOrdered: qty,
    product: { sellerSku: sku, asin: `B0DEMO${id.slice(-4)}`, title, price: { unitPrice: money(unit) } },
    proceeds: { proceedsTotal: money((Number(unit) * qty).toFixed(2)), breakdowns: [{ type: 'ITEM', subtotal: money((Number(unit) * qty).toFixed(2)) }, { type: 'TAX', subtotal: money(tax) }] },
    fulfillment: cod ? { shipping: { shippingConstraints: { cashOnDelivery: 'MANDATORY' } } } : {},
  });
  return [
    {
      orderId: '408-1000001-0000001',
      createdTime: iso(now, -30),
      lastUpdatedTime: iso(now, -29),
      programs: ['AMAZON_EASY_SHIP'],
      fulfillment: { fulfillmentStatus: 'UNSHIPPED', fulfilledBy: 'MERCHANT', shipByWindow: { latestDateTime: iso(now, -2) } }, // overdue
      proceeds: { grandTotal: money('499.00') },
      payment: { paymentExecutions: [{ paymentMethod: 'CreditCard' }] },
      buyer: { buyerName: 'Demo Buyer One' },
      recipient: { deliveryAddress: { name: 'Demo Buyer One', addressLine1: '12 Demo Street', city: 'Lucknow', stateOrRegion: 'UTTAR PRADESH', postalCode: '226001', countryCode: 'IN', phone: '+910000000001' } },
      orderItems: [item('70000000000001', 'LOCK-WHITE-P10', 'Baby safety locks - white - pack of 10', 1, '499.00', '76.12')],
    },
    {
      orderId: '408-1000002-0000002',
      createdTime: iso(now, -6),
      lastUpdatedTime: iso(now, -5),
      programs: ['AMAZON_EASY_SHIP', 'PRIME'],
      fulfillment: { fulfillmentStatus: 'UNSHIPPED', fulfilledBy: 'MERCHANT', shipByWindow: { latestDateTime: iso(now, 3) } }, // due soon
      proceeds: { grandTotal: money('898.00') },
      payment: { paymentExecutions: [{ paymentMethod: 'CashOnDelivery' }] },
      orderItems: [item('70000000000002', 'KD-LOCK-W10', 'KidDough magnetic locks white 10 pcs', 2, '449.00', '136.98', true)],
    },
    {
      orderId: '408-1000003-0000003',
      createdTime: iso(now, -3),
      lastUpdatedTime: iso(now, -3),
      fulfillment: { fulfillmentStatus: 'UNSHIPPED', fulfilledBy: 'MERCHANT', shipByWindow: { latestDateTime: iso(now, 30) } },
      proceeds: { grandTotal: money('349.00') },
      payment: { paymentExecutions: [{ paymentMethod: 'Other' }] },
      orderItems: [item('70000000000003', 'lock-grey-p6', 'Baby safety locks - grey - pack of 6', 1, '349.00', '53.24')],
    },
    {
      orderId: '408-1000004-0000004',
      createdTime: iso(now, -50),
      lastUpdatedTime: iso(now, -20),
      fulfillment: { fulfillmentStatus: 'SHIPPED', fulfilledBy: 'AMAZON', shipByWindow: { latestDateTime: iso(now, -26) } },
      proceeds: { grandTotal: money('549.00') },
      payment: { paymentExecutions: [{ paymentMethod: 'CreditCard' }] },
      orderItems: [item('70000000000004', 'LOCK-MIX-WG8', 'Baby safety locks - 4 white + 4 grey', 1, '549.00', '83.75')],
    },
    {
      orderId: '408-1000005-0000005',
      createdTime: iso(now, -10),
      lastUpdatedTime: iso(now, -8),
      programs: ['AMAZON_EASY_SHIP'],
      fulfillment: { fulfillmentStatus: 'CANCELLED', fulfilledBy: 'MERCHANT', shipByWindow: { latestDateTime: iso(now, 14) } },
      proceeds: { grandTotal: money('0.00') },
      orderItems: [item('70000000000005', 'LOCK-WHITE-P10', 'Baby safety locks - white - pack of 10', 1, '499.00', '76.12')],
    },
  ];
}

export function demoFlipkartShipments(now = Date.now()): FkShipment[] {
  const addr = { firstName: 'Demo', lastName: 'Customer', addressLine1: '5 Sample Road', city: 'Kanpur', stateName: 'Uttar Pradesh', pincode: '208001', contactNumber: '0000000002' };
  const it = (orderId: string, id: string, sku: string, qty: number, total: number, status: string, hoursAgo: number, paymentType = 'PREPAID') => ({
    orderItemId: id,
    orderId,
    sku,
    fsn: `FSNDEMO${id.slice(-4)}`,
    title: `Demo listing ${sku}`,
    quantity: qty,
    status,
    orderDate: istLocal(now, -hoursAgo),
    paymentType,
    priceComponents: { sellingPrice: total, totalPrice: total, shippingCharge: 0, customerPrice: total },
  });
  return [
    { shipmentId: 'DEMO-FK-SHIP-1', orderId: 'OD100000000000001', dispatchByDate: istLocal(now, 1.5), hold: false, locationId: 'LOC-DEMO', deliveryAddress: addr, orderItems: [it('OD100000000000001', '230000000000001', 'LOCK-MIX-WG8', 1, 529, 'APPROVED', 20, 'COD')] },
    { shipmentId: 'DEMO-FK-SHIP-2', orderId: 'OD100000000000002', dispatchByDate: istLocal(now, 20), hold: false, locationId: 'LOC-DEMO', deliveryAddress: addr, orderItems: [it('OD100000000000002', '230000000000002', 'SPARE-LOCK-KEY', 2, 98, 'APPROVED', 4)] },
    // One order split into two shipments: one still open, one already packed.
    { shipmentId: 'DEMO-FK-SHIP-3A', orderId: 'OD100000000000003', dispatchByDate: istLocal(now, 26), hold: false, locationId: 'LOC-DEMO', deliveryAddress: addr, orderItems: [it('OD100000000000003', '230000000000003', 'FK-LOCK-WHITE-10', 1, 479, 'APPROVED', 2)] },
    { shipmentId: 'DEMO-FK-SHIP-3B', orderId: 'OD100000000000003', dispatchByDate: istLocal(now, 26), hold: false, locationId: 'LOC-DEMO', deliveryAddress: addr, orderItems: [it('OD100000000000003', '230000000000004', 'LOCK-GREY-P6', 1, 339, 'PACKED', 2)] },
    { shipmentId: 'DEMO-FK-SHIP-4', orderId: 'OD100000000000004', dispatchByDate: istLocal(now, -1), hold: false, locationId: 'LOC-DEMO', deliveryAddress: addr, orderItems: [it('OD100000000000004', '230000000000005', 'LOCK-WHITE-P10', 1, 489, 'CANCELLED', 30)] },
  ];
}
