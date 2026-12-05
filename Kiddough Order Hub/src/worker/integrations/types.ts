// Adapter contracts (SPEC 5.1). Core code never calls an external API directly; it goes through these.
// Phase 1: healthCheck (health.ts). Phase 2: read-only order intake (amazon.ts, flipkart.ts).
import type { IntegrationTier, Platform } from '../../shared/platforms';

export type HealthState = 'healthy' | 'unhealthy' | 'needs_login' | 'not_configured';
export interface HealthStatus {
  status: HealthState;
  message: string;
  checkedAt: string;
  details?: Record<string, unknown>;
}

export interface SyncCursor { value: string | null }
export interface OrderRef { orderId: number; channelOrderId: string; channelShipmentId?: string }
export interface ActionResult { ref: string; ok: boolean; skipped?: boolean; message?: string; request?: unknown; response?: unknown }
export interface LabelFile { ref: string; contentType: string; bytes: Uint8Array }
export interface ApproveOptions { dryRun: boolean; slotPreference?: string }

export type OrderStatus =
  | 'NEW' | 'APPROVED' | 'PICKING' | 'PACKED' | 'LABEL_READY' | 'READY_TO_DISPATCH' | 'HANDED_OVER' | 'DISPATCHED' | 'DELIVERED'
  | 'ON_HOLD' | 'CANCELLED' | 'RETURN_REQUESTED' | 'RETURNED' | 'ERROR';
export type ShipmentStatus =
  | 'CREATED' | 'AWB_ASSIGNED' | 'PICKUP_SCHEDULED' | 'PICKED_UP' | 'IN_TRANSIT' | 'OUT_FOR_DELIVERY' | 'DELIVERED'
  | 'NDR' | 'RTO_INITIATED' | 'RTO_IN_TRANSIT' | 'RTO_DELIVERED' | 'LOST' | 'CANCELLED';

export interface NormalizedOrderItem {
  channelItemId: string;
  channelSku: string;
  title?: string;
  qty: number;
  unitPricePaise: number;
  taxPaise: number;
  /** Raw channel status of this item (Flipkart works per item/shipment). */
  status?: string;
}
export interface NormalizedShipment { channelShipmentId: string; status: ShipmentStatus; channelStatus: string; raw: unknown }
export interface NormalizedOrder {
  channelOrderId: string;
  orderDate: string;
  dispatchBy: string | null;
  fulfillmentType: string;
  /** null = the channel did not tell us (shown as "?" and checked again on the next sync). */
  paymentMode: 'COD' | 'PREPAID' | null;
  channelStatus: string;
  /** Our normalized status as the channel sees it (SPEC 18); merged with our own status by mergeStatus(). */
  status: OrderStatus;
  buyer?: { name?: string; phone?: string; gstin?: string };
  shipAddress?: Record<string, string>;
  shipState?: string;
  shipPincode?: string;
  totalPaise: number;
  items: NormalizedOrderItem[];
  shipments?: NormalizedShipment[];
  raw: unknown;
}
export interface NormalizedOrderEvent { channelOrderId: string; eventId: string; type: string }
export interface ChannelListing { channelSku: string; title?: string; ean?: string; pricePaise?: number; status?: string }
export interface NormalizedReturn { channelReturnId: string; channelOrderId: string; status: string; items: { channelSku: string; qty: number }[]; raw: unknown }

export interface ChannelAdapter {
  platform: Platform;
  tier: IntegrationTier;
  capabilities: {
    fetchOrders: boolean; pushEvents: boolean; approve: boolean; labels: boolean;
    readyToDispatch: boolean; manifest: boolean; cancel: boolean; fetchListings: boolean;
    pushInventory: boolean; fetchReturns: boolean; returnActions: boolean; fetchSettlements: boolean;
  };
  healthCheck(): Promise<HealthStatus>;
  fetchOrders(cursor: SyncCursor): Promise<{ orders: NormalizedOrder[]; next: SyncCursor }>;
  handlePushEvent?(req: Request): Promise<NormalizedOrderEvent[]>;
  refreshOrder(ref: OrderRef): Promise<NormalizedOrder>;
  approve?(orders: OrderRef[], opts: ApproveOptions): Promise<ActionResult[]>;
  getLabels?(orders: OrderRef[]): Promise<LabelFile[]>;
  markReadyToDispatch?(orders: OrderRef[]): Promise<ActionResult[]>;
  generateManifest?(orders: OrderRef[]): Promise<LabelFile>;
  cancel?(orders: OrderRef[], reason: string): Promise<ActionResult[]>;
  fetchListings?(): Promise<ChannelListing[]>;
  pushInventory?(items: { channelSku: string; qty: number }[]): Promise<ActionResult[]>;
  fetchReturns?(cursor: SyncCursor): Promise<{ returns: NormalizedReturn[]; next: SyncCursor }>;
}
