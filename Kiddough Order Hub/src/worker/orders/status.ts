// Normalized statuses (SPEC 18) and one mapping table per platform. Raw channel statuses are always kept too.
import type { OrderStatus, ShipmentStatus } from '../integrations/types';

/** Forward progress of an order. Side states are handled separately in mergeStatus(). */
export const FLOW: OrderStatus[] = ['NEW', 'APPROVED', 'PICKING', 'PACKED', 'LABEL_READY', 'READY_TO_DISPATCH', 'HANDED_OVER', 'DISPATCHED', 'DELIVERED'];
const rank = (s: OrderStatus) => FLOW.indexOf(s);

/** Statuses where the order is still waiting to leave the warehouse (used for SLA banners and Flipkart refresh). */
export const OPEN_STATUSES: OrderStatus[] = ['NEW', 'ON_HOLD', 'APPROVED', 'PICKING', 'PACKED', 'LABEL_READY', 'READY_TO_DISPATCH', 'ERROR'];

// ── Amazon Orders API v2026-01-01: fulfillment.fulfillmentStatus ──
export const AMAZON_STATUS: Record<string, OrderStatus> = {
  PENDING: 'NEW', // payment not confirmed yet; approval checks block it (Phase 3)
  PENDING_AVAILABILITY: 'NEW', // pre-order
  UNSHIPPED: 'NEW',
  PARTIALLY_SHIPPED: 'DISPATCHED',
  SHIPPED: 'DISPATCHED',
  CANCELLED: 'CANCELLED',
  UNFULFILLABLE: 'ERROR',
};

// ── Flipkart v3: shipment / order item states ──
export const FLIPKART_STATUS: Record<string, OrderStatus> = {
  APPROVED: 'NEW',
  PACKING_IN_PROGRESS: 'APPROVED', // label requested
  PACKED: 'LABEL_READY',
  FORM_FAILED: 'ERROR',
  READY_TO_DISPATCH: 'READY_TO_DISPATCH',
  PICKUP_COMPLETE: 'HANDED_OVER',
  SHIPPED: 'DISPATCHED',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
  RETURN_REQUESTED: 'RETURN_REQUESTED',
  RETURNED: 'RETURNED',
};

export const FLIPKART_SHIPMENT_STATUS: Record<string, ShipmentStatus> = {
  APPROVED: 'CREATED',
  PACKING_IN_PROGRESS: 'CREATED',
  PACKED: 'CREATED',
  FORM_FAILED: 'CREATED',
  READY_TO_DISPATCH: 'PICKUP_SCHEDULED',
  PICKUP_COMPLETE: 'PICKED_UP',
  SHIPPED: 'IN_TRANSIT',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
  RETURN_REQUESTED: 'DELIVERED',
  RETURNED: 'DELIVERED',
};

const norm = (s: string) => s.trim().toUpperCase().replace(/[\s-]+/g, '_');

/** Unknown channel statuses become ERROR so someone looks at them, instead of silently passing as NEW. */
export function mapAmazonStatus(raw: string | undefined | null): OrderStatus {
  return raw ? (AMAZON_STATUS[norm(raw)] ?? 'ERROR') : 'NEW';
}
export function mapFlipkartStatus(raw: string | undefined | null): OrderStatus {
  return raw ? (FLIPKART_STATUS[norm(raw)] ?? 'ERROR') : 'ERROR';
}
export function mapFlipkartShipmentStatus(raw: string | undefined | null): ShipmentStatus {
  return (raw && FLIPKART_SHIPMENT_STATUS[norm(raw)]) || 'CREATED';
}

/**
 * One order made of several items/shipments (Flipkart): cancelled items are ignored unless every item is cancelled;
 * any ERROR wins; otherwise the least-advanced item decides (the order is only as far along as its slowest part).
 */
export function combineItemStatuses(statuses: OrderStatus[]): OrderStatus {
  if (!statuses.length) return 'ERROR';
  const active = statuses.filter((s) => s !== 'CANCELLED');
  if (!active.length) return 'CANCELLED';
  if (active.includes('ERROR')) return 'ERROR';
  const flow = active.filter((s) => rank(s) >= 0);
  if (flow.length) return flow.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  if (active.includes('RETURN_REQUESTED')) return 'RETURN_REQUESTED';
  return active[0];
}

/**
 * Merge what the channel says with what Order Hub already knows (SPEC 5.2 idempotency: never move backwards).
 * - Channel cancellations and returns always apply.
 * - Forward progress made on the panel applies (e.g. someone packed on Flipkart directly).
 * - Our own progress (APPROVED, PICKING…) and holds are kept while the channel still says "new".
 */
export function mergeStatus(current: OrderStatus | null | undefined, incoming: OrderStatus): OrderStatus {
  if (!current) return incoming;
  if (incoming === current) return current;
  if (incoming === 'CANCELLED' || incoming === 'RETURN_REQUESTED') return current === 'RETURNED' ? current : incoming;
  if (incoming === 'RETURNED') return incoming;
  if (current === 'RETURNED' || current === 'RETURN_REQUESTED') return current; // returns flow owns it from here
  if (incoming === 'ERROR') return incoming;
  if (current === 'ERROR' || current === 'CANCELLED') return incoming; // channel recovered / reinstated
  if (current === 'ON_HOLD') return rank(incoming) > rank('NEW') ? incoming : current;
  return rank(incoming) > rank(current) ? incoming : current;
}

/** Statuses for which an SLA (dispatch-by) still matters. FBA is excluded by the caller. */
export function isOpen(s: OrderStatus): boolean {
  return OPEN_STATUSES.includes(s);
}
