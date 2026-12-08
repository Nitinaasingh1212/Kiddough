// Seller-Central-style order view from the stored Amazon payload (packages, proceeds, per-item status).
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/worker/index';
import type { Env } from '../src/worker/env';
import { sha256Hex } from '../src/worker/lib/crypto';
import { amazonOrderView } from '../src/worker/orders/view';
import { createTestDb } from './d1-shim';

// Shape as returned by getOrder with includedData FULFILLMENT,PROCEEDS,PAYMENT,PACKAGES (buyer details removed).
const RAW = {
  orderId: '408-8499089-6550737',
  createdTime: '2026-12-05T09:44:55.320Z',
  salesChannel: { marketplaceId: 'A21TJRUUN4KGV', marketplaceName: 'Amazon.in' },
  fulfillment: {
    fulfillmentStatus: 'SHIPPED',
    fulfilledBy: 'MERCHANT',
    fulfillmentServiceLevel: 'STANDARD',
    shipByWindow: { latestDateTime: '2026-12-08T18:29:59Z' },
    deliverByWindow: { latestDateTime: '2026-12-16T18:29:59Z' },
  },
  payment: { paymentExecutions: [{ paymentMethod: 'Standard' }] },
  proceeds: { grandTotal: { amount: '3548.00' }, breakdowns: [{ type: 'ITEM', subtotal: { amount: '3006.78' } }, { type: 'TAX', subtotal: { amount: '541.22' } }] },
  orderItems: [
    {
      orderItemId: '71937453094322',
      quantityOrdered: 1,
      product: { asin: 'B0CNXPFYGN', sellerSku: 'FG-934G-AF0B-PO2', title: 'Bed Rail Guard (2 Sides, Grey)', condition: { conditionType: 'NEW', conditionSubtype: 'NEW' }, price: { unitPrice: { amount: '3548.0' } } },
      proceeds: { proceedsTotal: { amount: '3548.00' }, breakdowns: [{ type: 'ITEM', subtotal: { amount: '3006.78' } }, { type: 'TAX', subtotal: { amount: '541.22' } }] },
      fulfillment: { quantityFulfilled: 1, quantityUnfulfilled: 0 },
    },
  ],
  packages: [
    { packageReferenceId: '34184', carrier: 'Delhivery', shippingService: 'SURFACE', trackingNumber: '1504879266282', shipTime: '2026-12-07T18:30:00Z', packageStatus: { status: 'SHIPPED' }, packageItems: [{ orderItemId: '71937453094322', quantity: 1 }] },
  ],
};

describe('amazonOrderView', () => {
  it('builds summary, items, packages and proceeds like Seller Central', () => {
    const v = amazonOrderView(RAW)!;
    expect(v.summary).toMatchObject({ purchaseDate: RAW.createdTime, shipBy: '2026-12-08T18:29:59Z', deliverBy: '2026-12-16T18:29:59Z', serviceLevel: 'Standard', fulfilledBy: 'Seller', salesChannel: 'Amazon.in', paymentMethod: 'Standard' });
    expect(v.items['71937453094322']).toEqual({ asin: 'B0CNXPFYGN', condition: 'New', unitPricePaise: 354800, subtotalPaise: 300678, taxPaise: 54122, totalPaise: 354800, qtyOrdered: 1, qtyFulfilled: 1, status: 'Sent' });
    expect(v.packages).toEqual([{ ref: '34184', carrier: 'Delhivery', service: 'SURFACE', tracking: '1504879266282', shipTime: '2026-12-07T18:30:00Z', status: 'Shipped', detailedStatus: null, items: [{ orderItemId: '71937453094322', qty: 1 }] }]);
    expect(v.proceeds).toEqual({ itemsPaise: 300678, taxPaise: 54122, grandPaise: 354800, other: [] });
    expect(v.hasPackageData).toBe(true);
  });
  it('knows when packages were never loaded for a shipped order', () => {
    const { packages: _p, ...old } = RAW;
    expect(amazonOrderView(old)!.hasPackageData).toBe(false);
    expect(amazonOrderView({ ...old, fulfillment: { ...old.fulfillment, fulfillmentStatus: 'UNSHIPPED' } })!.hasPackageData).toBe(true);
    expect(amazonOrderView(null)).toBeNull();
    expect(amazonOrderView({ shipments: {} })).toBeNull();
  });
});

describe('order detail API', () => {
  let env: Env;
  let raw: ReturnType<typeof createTestDb>['raw'];
  let amzOrder: number;
  let fkOrder: number;

  beforeEach(async () => {
    const t = createTestDb();
    raw = t.raw;
    env = { DB: t.db, APP_ENV: 'test', PIN_PEPPER: 'pepper' } as unknown as Env;
    const now = new Date().toISOString();
    raw.prepare("INSERT INTO users (id, name, name_key, pin_hash, role) VALUES (1, 'Packy', 'packy', 'x', 'packer')").run();
    raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, 1, ?, ?, ?)').run(await sha256Hex('tok'), now, new Date(Date.now() + 3_600_000).toISOString(), now);
    const amz = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('amazon', 'Amazon India', 'api')").run().lastInsertRowid);
    const fk = Number(raw.prepare("INSERT INTO channel_accounts (platform, display_name, tier) VALUES ('flipkart', 'Flipkart', 'api')").run().lastInsertRowid);
    amzOrder = Number(raw.prepare("INSERT INTO orders (channel_account_id, channel_order_id, status, order_date, raw_json, created_at, updated_at) VALUES (?, ?, 'DISPATCHED', ?, ?, ?, ?)").run(amz, RAW.orderId, now, JSON.stringify(RAW), now, now).lastInsertRowid);
    raw.prepare("INSERT INTO order_items (order_id, channel_item_id, channel_sku, qty) VALUES (?, '71937453094322', 'FG-934G-AF0B-PO2', 1)").run(amzOrder);
    fkOrder = Number(raw.prepare("INSERT INTO orders (channel_account_id, channel_order_id, status, order_date, created_at, updated_at) VALUES (?, 'OD1', 'NEW', ?, ?, ?)").run(fk, now, now, now).lastInsertRowid);
  });
  const call = async (path: string, body?: unknown) => {
    const res = await worker.fetch(
      new Request(`http://hub.test${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: 'oh_session=tok', 'x-oh-client': '1', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      env,
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
    return { status: res.status, json: (await res.json()) as any };
  };

  it('returns the Amazon view (also to a packer, who does not get the raw payload)', async () => {
    const r = await call(`/api/orders/${amzOrder}`);
    expect(r.status).toBe(200);
    expect(r.json.amazon.packages[0].tracking).toBe('1504879266282');
    expect(r.json.items[0].title).toBe('Bed Rail Guard (2 Sides, Grey)');
    expect(r.json.raw).toBeUndefined();
    expect((await call(`/api/orders/${fkOrder}`)).json.amazon).toBeNull();
  });
  it('refresh is only for Amazon API orders', async () => {
    expect((await call(`/api/orders/${fkOrder}/refresh`, {})).status).toBe(400);
    expect((await call('/api/orders/999999/refresh', {})).status).toBe(404);
  });
});
