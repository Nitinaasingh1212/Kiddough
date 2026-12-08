// Seller-Central-style order view built from the stored Amazon payload (Orders API v2026-01-01, includedData
// FULFILLMENT, PROCEEDS, PAYMENT, PACKAGES). Field names verified against orders_2026-01-01.json.
import { toPaise } from '../integrations/http';

type Money = { amount?: string; currencyCode?: string };
interface RawItem {
  orderItemId?: string;
  quantityOrdered?: number;
  product?: { asin?: string; sellerSku?: string; title?: string; condition?: { conditionType?: string; conditionSubtype?: string }; price?: { unitPrice?: Money } };
  proceeds?: { proceedsTotal?: Money; breakdowns?: { type?: string; subtotal?: Money }[] };
  fulfillment?: { quantityFulfilled?: number; quantityUnfulfilled?: number };
}
interface RawPackage {
  packageReferenceId?: string;
  carrier?: string;
  shippingService?: string;
  trackingNumber?: string;
  shipTime?: string;
  createdTime?: string;
  packageStatus?: { status?: string; detailedStatus?: string };
  packageItems?: { orderItemId?: string; quantity?: number }[];
}
interface RawOrder {
  createdTime?: string;
  programs?: string[];
  salesChannel?: { marketplaceName?: string; channelName?: string };
  fulfillment?: {
    fulfillmentStatus?: string;
    fulfilledBy?: string;
    fulfillmentServiceLevel?: string;
    shipByWindow?: { latestDateTime?: string };
    deliverByWindow?: { earliestDateTime?: string; latestDateTime?: string };
  };
  payment?: { paymentExecutions?: { paymentMethod?: string }[] };
  proceeds?: { grandTotal?: Money; breakdowns?: { type?: string; subtotal?: Money }[] };
  orderItems?: RawItem[];
  packages?: RawPackage[];
}

export interface AmazonOrderView {
  summary: {
    purchaseDate: string | null;
    shipBy: string | null;
    deliverBy: string | null;
    serviceLevel: string | null;
    fulfilledBy: string | null;
    salesChannel: string | null;
    paymentMethod: string | null;
    programs: string[];
  };
  items: Record<string, { asin: string | null; condition: string | null; unitPricePaise: number | null; subtotalPaise: number | null; taxPaise: number | null; totalPaise: number | null; qtyOrdered: number; qtyFulfilled: number; status: string }>;
  packages: { ref: string | null; carrier: string | null; service: string | null; tracking: string | null; shipTime: string | null; status: string | null; detailedStatus: string | null; items: { orderItemId: string; qty: number }[] }[];
  /** False when the order was stored before packages were requested: refresh it from Amazon to see them. */
  hasPackageData: boolean;
  proceeds: { itemsPaise: number | null; taxPaise: number | null; grandPaise: number | null; other: { type: string; paise: number }[] };
}

const nice = (s?: string | null) => (s ? s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : null);
const sumBy = (b: { type?: string; subtotal?: Money }[] | undefined, type: string) => {
  const hit = (b ?? []).filter((x) => x.type === type);
  return hit.length ? hit.reduce((s, x) => s + toPaise(x.subtotal?.amount), 0) : null;
};

export function amazonOrderView(raw: unknown): AmazonOrderView | null {
  if (!raw || typeof raw !== 'object' || !('orderId' in raw)) return null;
  const o = raw as RawOrder;
  const items: AmazonOrderView['items'] = {};
  for (const i of o.orderItems ?? []) {
    if (!i.orderItemId) continue;
    const ordered = Number(i.quantityOrdered ?? 0);
    const done = Number(i.fulfillment?.quantityFulfilled ?? 0);
    const sub = sumBy(i.proceeds?.breakdowns, 'ITEM');
    const tax = sumBy(i.proceeds?.breakdowns, 'TAX');
    const unit = i.product?.price?.unitPrice?.amount;
    items[i.orderItemId] = {
      asin: i.product?.asin ?? null,
      condition: nice(i.product?.condition?.conditionSubtype ?? i.product?.condition?.conditionType),
      unitPricePaise: unit !== undefined ? toPaise(unit) : null,
      subtotalPaise: sub,
      taxPaise: tax,
      totalPaise: i.proceeds?.proceedsTotal?.amount !== undefined ? toPaise(i.proceeds.proceedsTotal.amount) : null,
      qtyOrdered: ordered,
      qtyFulfilled: done,
      status: o.fulfillment?.fulfillmentStatus === 'CANCELLED' ? 'Cancelled' : ordered && done >= ordered ? 'Sent' : done > 0 ? 'Partly sent' : 'Unshipped',
    };
  }
  const known = new Set(['ITEM', 'TAX']);
  const other = new Map<string, number>();
  for (const b of o.proceeds?.breakdowns ?? []) if (b.type && !known.has(b.type)) other.set(b.type, (other.get(b.type) ?? 0) + toPaise(b.subtotal?.amount));
  const ch = o.salesChannel?.marketplaceName ?? o.salesChannel?.channelName ?? null;
  return {
    summary: {
      purchaseDate: o.createdTime ?? null,
      shipBy: o.fulfillment?.shipByWindow?.latestDateTime ?? null,
      deliverBy: o.fulfillment?.deliverByWindow?.latestDateTime ?? null,
      serviceLevel: nice(o.fulfillment?.fulfillmentServiceLevel),
      fulfilledBy: o.fulfillment?.fulfilledBy === 'MERCHANT' ? 'Seller' : o.fulfillment?.fulfilledBy === 'AMAZON' ? 'Amazon (FBA)' : nice(o.fulfillment?.fulfilledBy),
      salesChannel: ch,
      paymentMethod: o.payment?.paymentExecutions?.map((p) => p.paymentMethod).filter(Boolean).join(', ') || null,
      programs: o.programs ?? [],
    },
    items,
    packages: (o.packages ?? []).map((p) => ({
      ref: p.packageReferenceId ?? null,
      carrier: p.carrier ?? null,
      service: p.shippingService ?? null,
      tracking: p.trackingNumber ?? null,
      shipTime: p.shipTime ?? null,
      status: nice(p.packageStatus?.status),
      detailedStatus: nice(p.packageStatus?.detailedStatus),
      items: (p.packageItems ?? []).filter((x) => x.orderItemId).map((x) => ({ orderItemId: String(x.orderItemId), qty: Number(x.quantity ?? 0) })),
    })),
    hasPackageData: 'packages' in o || o.fulfillment?.fulfillmentStatus === 'UNSHIPPED' || o.fulfillment?.fulfillmentStatus === 'PENDING',
    proceeds: {
      itemsPaise: sumBy(o.proceeds?.breakdowns, 'ITEM'),
      taxPaise: sumBy(o.proceeds?.breakdowns, 'TAX'),
      grandPaise: o.proceeds?.grandTotal?.amount !== undefined ? toPaise(o.proceeds.grandTotal.amount) : null,
      other: [...other].map(([type, paise]) => ({ type: nice(type)!, paise })),
    },
  };
}
