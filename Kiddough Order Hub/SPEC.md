# Build prompt: KidDough Order Hub (end-to-end, Unicommerce-level)

> How to use: save this file as `SPEC.md` in the repo and tell Claude Code:
> "Build the project described in SPEC.md, phase by phase. Stop after each phase, show the acceptance checks, and wait for my go-ahead."

---

## 1. Role, goal and definition of success

You are a senior full-stack engineer. Build **KidDough Order Hub**, an internal commerce operations platform for KidDough, an Indian baby-safety brand.

**Primary goal:** integrate every sales channel and let staff **approve and process every order from one platform**. Staff should never need to open a seller panel for daily order work. Every other module (inventory, warehouse, shipping, returns, GST, reconciliation, purchase) exists to support this and to match what Unicommerce/Uniware offers.

Success means:
1. Every new order from Amazon, Flipkart, Meesho, FirstCry and Shopify appears in Order Hub within 10 minutes (within 1–2 minutes where the channel pushes events).
2. Staff can select orders across all channels and approve them in one bulk action (≤ 3 clicks); labels for all of them come out as one merged PDF.
3. Ready-to-dispatch, handover/manifest, cancellations, returns and stock all stay in sync with each channel without logging in to the panels.
4. Nothing is approved twice, nothing is missed (oldest pending order always on top, loud alerts before SLA breach), and every action is logged.

Work in the phases in Section 27. **Phases 1–4 deliver the primary goal end to end; build and stabilise them first.** After each phase, stop, show me the acceptance checks for that phase and how to run them, and wait for my go-ahead.

## 2. Business context

- Sales channels: Amazon India, Flipkart, Meesho, FirstCry and Shopify (own website, which also carries spare-part orders). One platform may have more than one seller account.
- Warehouse: Lucknow, Uttar Pradesh. This is the GST place of origin for warehouse shipments.
- The same product has a different SKU on every channel; there is one master SKU list.
- **Repacking**: safety locks are bought as loose bulk pieces with no barcode on single pieces, then repacked into packs (pack of 10, pack of 6) in white, brown, grey and beige, plus mixed packs (e.g. 4 white + 4 grey).
- The warehouse packs orders per channel in batches.
- Users: about 5 order-processing staff, plus admins and accounts. Staff log in with **name + PIN** (no company email accounts) and mostly use phones and USB barcode scanners.
- Suppliers: China (about 75 days to the Lucknow warehouse, sometimes delayed) and India (shorter, variable lead times). A separate "reorder desk" app forecasts purchases and will read stock, sales and PO data from this system's API.
- B2B: bulk stock goes to Amazon (FBA) and to offline merchants.
- Spare parts for existing customers: free if the original order was delivered less than 30 days ago, otherwise the customer pays via Razorpay. Staff must record free/paid against every spare-part order.
- A food category (baby nutrition) may be added later. Support batch and expiry tracking per SKU (off by default).
- Existing data: the master SKU → channel SKU mapping and kit definitions live in a Google Sheet called "Stockroom". They are migrated once via CSV import. From Phase 5, Order Hub is the single source of truth for stock.
- Infrastructure we already have: Cloudflare Workers (the reorder desk runs there, deployed from our GitHub repo) and a Hostinger VPS.

## 3. Tech stack (use exactly this unless you flag a blocker first)

**Order Hub (main app)**
- Cloudflare Workers, TypeScript, Hono router
- D1 (SQLite) with `wrangler d1 migrations`; design for archiving, because D1 has a per-database size limit
- R2 for PDFs (labels, invoices, manifests), import files, audit screenshots and packing videos
- Cron Triggers: channel sync every 10 minutes, tracking sync every 30 minutes, nightly jobs
- Cloudflare Queues for bulk jobs, imports and report generation
- Frontend: React + Vite + TypeScript + Tailwind, served as Worker static assets; mobile-first
- PDFs: `pdf-lib` (merge labels, generate invoices); thermal 4×6 for labels, A4 for invoices and picklists
- Barcodes: USB scanners (keyboard-wedge input) plus phone camera scanning (`BarcodeDetector`, with a ZXing fallback); Code128 labels for SKUs, bins and packs
- Secrets via `wrangler secret`; provide a `.dev.vars.example`. Channel credentials entered in the UI are stored AES-GCM encrypted in D1 with the master key `CHANNEL_SECRETS_KEY` (see `CHANNELS_SPEC.md` 6.3)
- Location: a new folder `order-hub/` in the existing repo, separate from the reorder desk app
- Assume the Workers Paid plan

**Channel Bridge (only for channels without an API; see Section 8)**
- Node 20 + TypeScript + Playwright (Chromium) in Docker on the Hostinger VPS
- Talks to Order Hub only through its internal API, with an API key; outbound connections only

## 4. Module map

| Module | What it does | Phase |
|---|---|---|
| Channel integration | Connect accounts, order intake (pull + push), listing sync, SKU mapping | 1–2 |
| One-platform approval | Approval checks, holds, auto-approval rules, bulk approve, labels, RTD, cancel, all channels | 3–4 |
| Inventory Management (IMS) | Stock ledger, multi-location, reservations, kits, buffers, push to channels, alerts, ageing, batch/expiry | 5 |
| Warehouse Management (WMS) | Bins, GRN, putaway, repacking, batch/wave picking, scan-verified packing, handover, cycle count | 6 |
| Shipping | Courier adapters, AWB, pickup, tracking, NDR, RTO | 7 |
| Returns & claims | Return/RTO receiving, QC, restock, claims | 8 |
| Invoicing & GST | Invoices, credit notes, challans, e-way bill, e-invoice, GST exports | 9 |
| Reconciliation | Settlements, expected vs received, COD remittance, disputes | 10 |
| Purchase & B2B | Suppliers, POs, in-transit, B2B orders, stock transfers | 11 |
| Reports, API, go-live | Dashboards, alerts, internal API, packing video, cutover | 12 |

## 5. Core architecture

### 5.1 Adapters
Core code never calls an external API directly. External systems sit behind interfaces:

```ts
type Platform = 'amazon' | 'flipkart' | 'shopify' | 'meesho' | 'firstcry';
type IntegrationTier = 'api' | 'bridge' | 'import'; // best available is used

interface ChannelAdapter {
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

interface CourierAdapter {
  code: 'shiprocket' | 'delhivery' | string;
  checkServiceability(req: ServiceabilityRequest): Promise<CourierQuote[]>;
  createShipment(req: ShipmentRequest): Promise<{ awb: string; courierName: string; labelPdf?: Uint8Array }>;
  schedulePickup(awbs: string[], date: string): Promise<ActionResult[]>;
  generateManifest(awbs: string[]): Promise<Uint8Array>;
  track(awbs: string[]): Promise<TrackingUpdate[]>;
  cancel(awbs: string[]): Promise<ActionResult[]>;
  ndrAction?(awb: string, action: 'reattempt' | 'rto', note?: string): Promise<ActionResult>;
  createReturnPickup?(req: ReturnPickupRequest): Promise<{ awb: string }>;
}

interface SettlementImporter {
  source: string; // 'amazon_api' | 'flipkart_csv' | 'meesho_csv' | ...
  import(input: ImportFile | DateRange): Promise<SettlementLine[]>;
}
```

The UI only shows the actions the relevant adapter supports. For anything unsupported, it shows an "Open in seller panel" deep link.

### 5.2 Job engine
- Every bulk or external write runs as a **job**: queued → running → finished, with a result per item.
- Split jobs by channel account or courier; one Queue message per batch.
- Partial failures are shown clearly; failed items can be retried with one click.
- **Idempotency**: before any write, refresh the current external status and skip items already in or past the target state. Use idempotency keys on our own write endpoints. An order can only be in one running approval job at a time (row lock via a `locked_by_job` column).
- **Rate limits**: a per-integration limiter, exponential backoff with jitter on 429/5xx, and respect for each endpoint's maximum batch size.

### 5.3 Dry run (safety)
- Every channel account, courier and bridge starts with `dry_run = true`. In dry run, write actions record the exact request they would send and do **not** call the API.
- Only an admin can switch dry run off, per integration. Ask me before you enable it anywhere.
- There is also a global kill switch that pauses all outbound writes and auto-approval.

### 5.4 Event intake
- Pull: cron polling with a stored cursor per channel account (safe to re-run).
- Push: webhook endpoints per channel where available (Section 7), each with signature verification, deduplication by event id, and an immediate `refreshOrder` call rather than trusting the payload.
- Every order change is written to `order_events` (source, raw payload hash, old → new status).

### 5.5 Stock ledger
All stock changes go through one append-only `stock_movements` ledger. Current stock is derived from it and cached per SKU, bin and batch. Never update stock without a movement row.

### 5.6 IDs and external references
- **Internal IDs**: every row gets our own immutable primary key, a **ULID** stored as TEXT (time-sortable). External IDs are never primary keys and never used as foreign keys between our tables.
- **External IDs are always TEXT**, stored exactly as received: no numeric conversion, and no stripping of prefixes or leading zeros.
- One **`external_refs`** table maps our entities to every external system: (`entity_type`, `entity_id`, `system`, `account_id`, `id_type`, `external_id`, `is_current`, `valid_from`, `valid_to`).
  - `entity_type`: order, order_item, shipment, package, return, invoice, settlement, listing, master_sku, purchase_order
  - `system`: amazon, flipkart, shopify, meesho, firstcry, shiprocket, delhivery, gsp, base, bridge
  - `account_id`: the channel or courier account. External IDs are only unique **within one account**; for example, Shopify order #1001 can exist in two stores.
  - `id_type`, for example: `amazon_order_id`, `flipkart_order_id`, `flipkart_order_item_id`, `flipkart_shipment_id`, `shopify_order_gid`, `shopify_order_name`, `meesho_order_id`, `meesho_sub_order_id`, `easy_ship_package_id`, `shiprocket_order_id`, `shiprocket_shipment_id`, `awb`, `irn`, `asin`, `fsn`, `flipkart_listing_id`, `shopify_variant_id`, `shopify_inventory_item_id`
  - A partial unique index on (`system`, `account_id`, `id_type`, `external_id`) where `is_current = 1`
- **Keep history**: when an external ID changes (AWB reassigned, Flipkart shipment re-split, label regenerated), set the old row's `is_current = 0` and `valid_to`; never delete it, so late webhooks and tracking events still resolve to the right entity.
- **System IDs and human-readable IDs are separate `id_type`s** (e.g. the Shopify GID and "#1042"). API calls use system IDs; the search box matches every type.
- **Idempotent upsert ingestion**: look up (`system`, `account_id`, `id_type`, `external_id`) → update the existing entity or create a new one, in one transaction. Duplicate webhooks, retries, re-imports and bridge re-reads must never create a second order. If two upserts race, the unique index rejects one; catch the conflict, re-read, then update.
- **Fast filters**: `orders.channel_account_id + channel_order_id` stays as a unique, denormalized copy of the order's primary ref for list queries; `external_refs` is the source of truth.
- **Our own readable number**: every order also gets an internal order number `KD-YYMM-#####` (sequential per month), shown everywhere and printed on picklists, separate from the ULID.

## 6. Integration and one-platform approval (the core)

### 6.1 Connecting channel accounts
- **The full screen-by-screen design (Settings → Channels list, Add Channel gallery, sequential connectors, channel detail tabs, Imports & Exports, encrypted credential storage) is in `CHANNELS_SPEC.md`. Where the two files differ, `CHANNELS_SPEC.md` wins for channel setup.**
- An **Integrations → Add account** wizard per platform: step-by-step instructions for getting credentials, fields for them (stored as Worker secrets via an admin-only endpoint; never echoed back), a "Test connection" button, and a choice of tier (API / bridge / import).
- Multiple accounts per platform are supported; every order belongs to exactly one channel account.
- A daily **health check** per account. If credentials fail, expire or need renewal (e.g. SP-API authorization renewal, a changed panel password), show a red banner on every page and email admins.

### 6.2 Order intake
- All five channels feed the same `orders` table via their adapter (API, bridge or import).
- Unified, normalized order with the raw payload kept. Ingestion is an idempotent upsert keyed on `external_refs` (Section 5.6).
- Unmapped channel SKU → order flagged "SKU not mapped" and blocked from approval; mapping can be done inline from the order row and applies to all future orders.

### 6.3 Listing sync and SKU mapping
- Pull each channel's listings (Amazon merchant listings report, Flipkart Listing API, Shopify products; Meesho/FirstCry via export file or bridge) into `channel_listings_cache`.
- **Auto-suggest mappings** to master SKUs by exact SKU match, barcode/EAN, then fuzzy title match; staff confirm or correct in bulk.
- Show a mapping coverage % per channel; target 100% before go-live.

### 6.4 What "Approve" does on each channel

| Channel / type | "Approve" in Order Hub | Next steps in Order Hub |
|---|---|---|
| Amazon FBA | Nothing to do; shown read-only | — |
| Amazon Easy Ship | Schedule the pickup slot (Easy Ship API), fetch label + invoice | Pack → handover scan → Amazon pickup |
| Amazon Self Ship / MFN | Reserve stock, book AWB via the courier module | Confirm shipment with tracking on Amazon |
| Flipkart | Generate label + invoice, wait until PACKED, fetch label | Ready to Dispatch → manifest → handover |
| Shopify | Tag `oh-approved`, book AWB via the courier module | Create the fulfillment with tracking |
| Meesho (API tier) | Accept the order and fetch the label via Meesho's API | Manifest / ready-to-ship via API |
| Meesho (bridge tier) | The bridge accepts it on the panel and downloads the label | Manifest via bridge |
| Meesho (import tier) | Mark "to accept on panel", deep-link to the panel's pending list; status reconciles on the next import | — |
| FirstCry | Same three tiers as Meesho | Same |

Every approve action returns a per-order result, and all resulting labels are merged into one PDF sorted by channel, then SKU.

### 6.5 Approval checks and holds
Before approving, every order passes these checks (each one configurable on/off). A failing order goes to **On hold** with a visible reason instead of being approved:
- SKU mapped
- Stock available (from Phase 5; before that, this check is skipped)
- Still approvable on the channel (fresh `refreshOrder`; not cancelled by the customer)
- Not past dispatch-by (warn) or past the channel's daily pickup cut-off (warn)
- COD risk rules: blocked pincodes, COD above a value limit, phone numbers with past RTOs
- Duplicate suspicion: same phone + same SKU within 24 hours
- Spare-part free/paid decision recorded (Shopify spare parts)

Holds can be released by a manager with a note (audit-logged).

### 6.6 Auto-approval rules
- Admin-defined rules, evaluated in priority order, e.g. "Every 30 minutes, 09:00–18:00, auto-approve Flipkart and Amazon Easy Ship orders that pass all checks", or "Never auto-approve COD above ₹2,000".
- Conditions: channel account, fulfillment type, payment mode, order value, SKU/category, pincode/state, time window.
- Auto-approval runs as a normal job (visible in Jobs, respects dry run and the kill switch).
- A rule simulator shows which current orders a rule would approve before saving it.

### 6.7 Bulk approval flow (end to end)
1. Orders page → filter (e.g. "Pending approval, all channels") → select all.
2. Bulk bar → **Approve** → a pre-check summary: "48 will be approved, 3 on hold (reasons), 2 already approved on channel".
3. Confirm → one job per channel account → live progress → per-order results.
4. **Download labels** → one merged PDF. **Picklist** → aggregated by master SKU.
5. Pack (scan-verified from Phase 6) → **Ready to Dispatch** (channels that need it) → **Handover** scan per courier/channel → manifest PDF.

### 6.8 Changes before dispatch
- Customer cancellations sync in and release stock; if an order was already picked, alert the packer to pull it from the batch.
- Partial cancellations update the order items; labels are regenerated where the channel requires it.
- Hold/unhold, and staff cancellation (admin only, confirmation dialog, reason required) via the channel where supported.
- Address change requests (Shopify, manual and B2B orders) are editable before the AWB is booked.

### 6.9 Alerts for the approval desk
- A full-width red banner on every page when any order is overdue or due within 4 hours, or the pickup cut-off is less than 60 minutes away with unapproved orders; it shows counts and a one-click filter.
- A new-order sound + badge (toggle per user).
- A red banner when any integration is unhealthy or a bridge needs a human login.
- A daily 9 AM email summary to admins: pending approvals, overdue orders, holds, failed jobs.

## 7. Channel adapters

**Rule:** verify every endpoint, field, state name and batch limit against the official docs before coding, because these APIs change. If anything here conflicts with the docs, follow the docs and tell me. Never invent endpoints.

### 7.1 Amazon India (SP-API)
- Auth: a private (self-authorized) SP-API application on the Professional seller account. Exchange the LWA refresh token for access tokens and cache them until expiry. Alert before any authorization renewal is due.
- Marketplace: India `A21TJRUUN4KGV`, EU regional endpoint `https://sellingpartnerapi-eu.amazon.com`.
- Orders: **Orders API v2026-01-01 only** (v0 is deprecated; migration deadline 27 March 2027). Use `searchOrders` with `includedData` for sync and `getOrder` to refresh one order. PII access is role-based, so no Restricted Data Token is needed.
- Push (optional): Notifications API `ORDER_CHANGE` to an SQS queue, polled from a Worker with `aws4fetch`. Polling stays as the fallback.
- Fulfillment types:
  - **FBA**: read-only. Pull FBA stock into an "Amazon FBA" location (FBA Inventory API).
  - **Easy Ship** (`programs[]` contains `AMAZON_EASY_SHIP`): approve = Easy Ship API v2022-03-23 (`listHandoverSlots`, then `createScheduledPackageBulk` or `createScheduledPackage`); fetch the label and invoice documents (check how the response returns printable documents) and store them in R2. Admins can set a default slot preference.
  - **Self Ship / MFN**: ship through the courier module (Section 11) and confirm shipment with carrier and tracking (check how v2026-01-01 and the Shipping API handle this).
- India invoicing: check whether the account uses Amazon's invoicing or its own; if its own, implement invoice submission per the SP-API docs.
- Listings: the Reports API merchant listings report. Inventory push: Listings Items API (`patchListingsItem` for quantity), or a bulk feed if the docs recommend it for volume.
- Returns: MFN returns via the Reports API (check the current return report type).
- Settlement: Reports API `GET_V2_SETTLEMENT_REPORT_DATA_FLAT_FILE_V2` (the older XML and flat-file settlement reports were removed on 11 November 2026), plus the Finances API.
- PII retention: delete buyer name, phone and address 30 days after delivery (Amazon Data Protection Policy). Apply the same rule to every channel.

### 7.2 Flipkart (Marketplace Seller API v3)
- Auth: a Self Access Application created from Seller Dashboard → Manage Profile → Developer Access, using the OAuth client-credentials flow (token URL `https://api.flipkart.net/oauth-service/oauth/token?grant_type=client_credentials&scope=Seller_Api`; verify it). Base URL `https://api.flipkart.net/sellers`.
- Flipkart works at **shipment** level; one shipment can contain several order items. Model shipments explicitly.
- Sync: `POST /v3/shipments/filter/` (preDispatch states such as APPROVED, PACKING_IN_PROGRESS, PACKED, READY_TO_DISPATCH; also the cancelled and postDispatch filters), then `GET /v3/shipments/{shipmentIds}`.
- Push: subscribe to the Order Management Notification Service (verify the setup in the docs) → webhook → `refreshOrder`.
- Approve = `POST /v3/shipments/labels` → poll until PACKED → `GET /v3/shipments/{shipmentIds}/labels` → R2.
- Ready to Dispatch = `POST /v3/shipments/dispatch`. Manifest = `POST /v3/shipments/manifest`. Handover counts = `GET /v3/shipments/handover/counts?locationId=`.
- Cancel = `POST /v3/shipments/cancel` (admin only, with confirmation).
- Self-ship (`/v3/shipments/selfShip/dispatch`, `/selfShip/delivery`): only if the account uses it.
- Returns: `GET /v2/returns`, plus approve/reject/complete/pickup where applicable.
- Listings and inventory push: Listing API (verify the current endpoints).
- Settlement: Flipkart's Reports API is a paid, partner-only service, so build a **Seller Hub payment report CSV importer**.
- Testing: sandbox credentials via a ticket on the seller portal (API GA node). Build against the sandbox first.

### 7.3 Shopify
- Auth: a custom app with an Admin API access token; Admin GraphQL API (latest stable version).
- Intake: `orders/create`, `orders/updated`, `orders/cancelled` and `refunds/create` webhooks (verify HMAC), with polling as the fallback.
- Approve = tag `oh-approved` + AWB via the courier module; then create the fulfillment with carrier, AWB and tracking URL.
- Inventory push: `inventorySetQuantities` (or the current equivalent) per location.
- **Spare-part orders**: a "Spare part" badge when the SKU is on an admin-managed spare-parts list. Look up the customer's original order and its delivery date, auto-suggest "Free" (delivered < 30 days ago) or "Paid via Razorpay", and require staff to confirm one before packing. Include a daily report of spare-part orders still missing this decision.
- Settlement: Shopify Payments payouts via the API if used; Razorpay settlement via CSV import; COD remittance via the courier.

### 7.4 Meesho
Meesho's order API is partner-gated: only onboarded OMS partners get it, and requests go through meesholink-integration@meesho.com. Implement all three tiers; the adapter uses the best one that is enabled:
- **API tier (preferred)**: `MeeshoApiAdapter`, implemented to Meesho's partner documentation once we get access (expect push events for new orders plus accept, label, manifest, cancel and returns calls). Build the interface, webhook receiver and tests against mocks now; fill in the real calls when the docs arrive.
- **Bridge tier**: Channel Bridge jobs (Section 8) that accept pending orders, download labels/manifests and read orders, returns and payment exports from the Supplier Panel. Enabled only after the conditions in Section 8.1 are met.
- **Import tier (always available)**: `MeeshoImportAdapter` for Supplier Panel exports (orders, returns, payments) via the generic import, plus a deep link to the panel's pending-orders tab and an inventory upload file.

### 7.5 FirstCry
Same three tiers:
- **API tier (preferred)**: `FirstCryApiAdapter`, implemented to the documentation provided by the FirstCry account manager (Vendor Code + ERP/API login). Interface and mocks now; real calls when the docs arrive.
- **Bridge tier**: Channel Bridge jobs on the FirstCry vendor panel (Section 8).
- **Import tier**: `FirstCryImportAdapter` + deep links + inventory upload file.

### 7.6 Generic import
Upload CSV/XLSX → column-mapping screen (mapping saved per source and file type) → preview with validation errors → import. Dedupe on natural keys. Used for Meesho/FirstCry, settlement files, the Stockroom SKU master, opening stock, B2B orders and bulk edits.

## 8. Channel Bridge (for panels without an API)

### 8.1 Conditions before enabling
- Build it, but keep it disabled until (a) we have asked the marketplace for API access, and (b) the account manager has confirmed in writing that automated access to our own seller panel is acceptable. An admin then enables it per account.
- It must **never** solve, bypass or work around CAPTCHAs, OTPs, 2FA or bot-detection. When one appears, it stops, marks the account "Needs human login", and Order Hub shows the red banner.

### 8.2 Design
- Docker service on the Hostinger VPS: Node 20 + TypeScript + Playwright (Chromium), one persistent browser profile per channel account, profile directory encrypted at rest.
- **Human login**: an admin completes the login + OTP once through a password-protected noVNC session (or on the office PC, if we choose that later); the session cookie is reused until it expires.
- **Pull model**: the bridge polls Order Hub's internal API for jobs (`GET /api/v1/bridge/jobs?account=`), runs them, and posts results and files back. No inbound ports are opened on the VPS except the protected noVNC.
- Jobs: `fetch_orders`, `accept_orders`, `download_labels`, `generate_manifest`, `fetch_returns`, `download_payments`, `upload_inventory`.
- Prefer the panel's own export/download and bulk buttons over scraping HTML tables (more stable). Keep selectors in a per-panel config file.
- Human-like pacing: one action at a time, random 2–6 second delays, a max-actions-per-hour cap, working hours only (configurable).
- Audit: a screenshot before and after every write action → R2, linked to the job item.
- A daily smoke test (login status + read the pending count) with an alert on failure; a kill switch per account.

## 9. Inventory Management System (IMS)

- **Multi-location stock**: Lucknow warehouse, Amazon FBA (virtual, read from the API), in-transit, damaged, B2B consignment.
- **Available to sell** per master SKU = on hand in sellable bins − reserved − safety buffer.
- **Reservations**: an order reserves stock on intake; cancellation releases it; dispatch consumes it.
- **Kits/BOM**: availability = min over components of floor(component available / qty per kit), plus pre-assembled kit stock; virtual kits (assembled at packing) and pre-packed kits are both supported.
- **Channel inventory sync**: per listing `units_per_listing`, buffer, max-show cap and an on/off switch. Push changes every 10 minutes and immediately after big changes (GRN, cancellation, return restock). Log every push.
- **Oversell guard**: when available reaches 0, push 0 to all channels at once.
- Meesho/FirstCry: API push if available, otherwise bridge upload or a generated inventory file.
- **Alerts**: low stock (per-SKU reorder point), stockout, a negative-stock attempt (blocked), and push failures.
- **Inventory ageing**: days in stock per SKU/batch, with slow-moving and dead-stock lists.
- **Batch and expiry (per SKU, off by default)**: batch number, manufacturing date and expiry date on GRN; FEFO (first expiry, first out) picking; a "near expiry" alert at N days.
- **Stock valuation**: weighted average cost from GRNs, for reports.
- **Stock audit trail**: every movement with user, reason and reference.

## 10. Warehouse Management System (WMS)

- **Locations and bins**: bins inside a location (e.g. `A-01-03`), with printable bin barcode labels and an optional pick-path order.
- **GRN / inward**: receive against a purchase order (or without one, with admin approval). Record received, damaged and short quantities (+ batch/expiry when enabled), then **putaway** by scanning bin → SKU → quantity.
- **Repacking / kit assembly work orders**: e.g. "assemble 50 × White Locks Pack of 10" consumes 500 loose white pieces, produces 50 packs, prints the pack barcode labels, and posts both movements. Mixed packs (4 white + 4 grey) and the reverse (break a kit back into components) are supported.
- **Picking**: batch picking (many orders, one walk) and wave picking per channel or cut-off time; the picklist is sorted by bin path. On phone or scanner: scan bin → scan SKU → confirm quantity; short picks are flagged and the order moves to hold.
- **Packing (scan-verified)**: scan the order/label barcode → scan every item → wrong item or wrong quantity is blocked → mark packed → print or reprint the label. Box type selection updates weight and dimensions.
- **Handover / manifest**: scan each packed shipment into a handover batch per courier/channel; the count must match before the batch is closed; generate the manifest PDF; any unscanned shipments are listed.
- **Cycle count**: by bin or SKU; variance shown; admin approval; adjustments posted.
- **Bin-to-bin transfers** and replenishment of pick bins from bulk storage.
- **Warehouse KPIs**: orders packed per hour per user, pick accuracy, dispatch on time %, and the backlog by stage.

## 11. Shipping and courier

- Implement `CourierAdapter` for **Shiprocket** and **Delhivery**; I will confirm which one(s) we actually use before Phase 7.
  - Shiprocket: base `https://apiv2.shiprocket.in/v1/external`. Log in with a dedicated API user (`/auth/login`) and cache the token until expiry. Flow: serviceability → `orders/create/adhoc` → `courier/assign/awb` → `courier/generate/pickup` → label/manifest → tracking → returns.
  - Delhivery: API token from Delhivery One. Flow: pickup location → waybill (pre-fetched or auto) → order creation → packing slip/label → pickup request → tracking.
- Used for: Shopify orders, spare parts, B2B shipments, Amazon Self Ship, Flipkart self-ship (if used) and return pickups.
- **Courier allocation rules** (admin-editable, in priority order): pincode serviceability, COD vs prepaid, weight slab, cheapest rate, preferred courier per state. Show the chosen courier and rate before booking; allow manual override.
- Package data: dead weight + L×B×H per master SKU and per box type; volumetric weight calculated automatically.
- **Tracking**: webhooks where available, otherwise polling every 30 minutes; normalized statuses (Section 18).
- **NDR**: a queue with reason, attempt count and customer phone (click-to-call / WhatsApp link). Actions: reattempt (with note or new slot) or RTO.
- **RTO**: auto-create an expected return record when a shipment goes RTO.
- **COD remittance**: import or fetch remittance reports; reconcile them in Section 14.

## 12. Returns, RTO and claims

- Sources: channel return APIs/imports/bridge, courier RTO events, Shopify refunds.
- **Return receiving**: scan the return AWB or order id → show expected items → QC each item: `GOOD`, `DAMAGED`, `WRONG_ITEM`, `MISSING`, `USED`. Optional photos (R2).
- `GOOD` → restock to a bin; `DAMAGED` → damaged location; an opened pack with good pieces can be broken back into loose pieces.
- **Claims**: for wrong, damaged or missing returns, create a claim (channel, type such as Amazon SAFE-T or Flipkart seller protection, amount, evidence links, deadline, status). Deadlines are admin-configurable per channel; show claims nearing their deadline on the dashboard.
- Returns feed reconciliation (Section 14) and credit notes (Section 13).

## 13. Invoicing and GST

Tax rules are configurable, not hard-coded; show me (and our accountant) the settings before going live.

- **Our own invoices** for Shopify orders, paid spare parts and B2B orders. Marketplace orders store the marketplace-generated invoice (Amazon/Flipkart documents in R2; Meesho/FirstCry via API, bridge or import).
- Number series per financial year (April–March) and per document type (invoice, credit note, delivery challan); gapless and never reused.
- Per master SKU: HSN code and GST rate. Place of supply from the shipping state: intra-state (UP) → CGST + SGST; inter-state → IGST. Buyer GSTIN for B2B.
- **Credit notes** for returns and refunds, linked to the original invoice.
- **Delivery challan** for stock transfers (e.g. to Amazon FBA) and non-sale movements.
- **E-way bill**: needed when consignment value exceeds the threshold (default ₹50,000; configurable, since intra-state limits vary by state). Capture the data and export it in the e-way bill portal's bulk-upload format; direct GSP API generation behind an adapter later.
- **E-invoice (IRN)**: required for B2B invoices if aggregate turnover exceeded ₹5 crore in any financial year since 2017-18. A setting "E-invoicing applicable: yes/no"; if yes, integrate a GSP behind an adapter (I'll choose the GSP) and print the IRN + QR.
- **GST exports** for the accountant: monthly sales register (B2B, B2C, credit notes, HSN summary) as CSV/XLSX in a GSTR-1-friendly layout, plus TCS details from marketplace reports.
- Invoice PDF: A4, company details, GSTIN, HSN, tax breakup, amount in words, signature/stamp image, optional QR.

## 14. Payment reconciliation

- **Inputs**: Amazon (settlement V2 report + Finances API), Flipkart (Seller Hub payment CSV), Meesho and FirstCry (API, bridge or CSV), Shopify Payments/Razorpay (API or CSV), courier COD remittance.
- Store settlement lines raw, then map them to orders: order value, commission, fixed/closing fee, shipping fee, collection fee, TCS, TDS, GST on fees, reverse-shipping fee, penalties, reimbursements.
- **Expected vs received** per order: rate-card based (admin-editable fee rules per channel and category) or the channel's projected payout where available. Flag differences above a tolerance (default ₹5 or 1%).
- Statuses: `PENDING_SETTLEMENT`, `SETTLED_OK`, `SHORT_PAID`, `OVERPAID`, `MISSING` (delivered more than N days ago but not settled), `DISPUTED`.
- A disputes tracker with evidence links and status.
- **COD**: delivered COD orders vs courier remittance; flag missing or short remittances.
- Reports: payout per channel per period, fee breakdown, net realization per SKU per channel.

## 15. Purchase, suppliers and B2B

- **Suppliers**: name, country, GSTIN (India), default lead time, contact, currency.
- **Purchase orders**: lines (master SKU or loose component, qty, unit cost, currency), status (`DRAFT` → `SENT` → `PARTIALLY_RECEIVED` → `RECEIVED` → `CLOSED`), expected arrival, shipment notes; in-transit quantity is visible in the stock views.
- GRN against a PO (Section 10) updates received quantities and costs.
- **B2B orders** (offline merchants): customer master with GSTIN and price list, a manual order form or CSV import, pick/pack, invoice, e-way bill, courier or own-transport dispatch.
- **Stock transfers** (e.g. Lucknow → Amazon FBA): pick/pack, delivery challan, e-way bill if needed, an in-transit location until Amazon receives it (optional later: SP-API Fulfillment Inbound API).
- The reorder desk reads PO, in-transit, stock and sales data through the internal API (Section 23).

## 16. Data model (D1)

Add indexes for every lookup and filter used by the UI. Money is stored as integer paise. Timestamps are UTC ISO strings, displayed in IST. Every primary key `id` is a ULID (TEXT) generated by us; every external ID column is TEXT (Section 5.6).

- `users` (id, name, pin_hash, role, active, failed_attempts, locked_until, sound_alerts)
- `roles_permissions` (role, permission)
- `channel_accounts` (id, platform, display_name, tier `api|bridge|import`, enabled, dry_run, sync_cursor, last_sync_at, last_sync_status, last_error, health_status, health_checked_at, pickup_cutoff_time, panel_url)
- `webhook_events` (id, channel_account_id, event_id, received_at, payload_hash, processed_at, error), unique (channel_account_id, event_id)
- `external_refs` (id, entity_type, entity_id, system, account_id, id_type, external_id, is_current, valid_from, valid_to), partial unique (system, account_id, id_type, external_id) where is_current = 1, index (entity_type, entity_id)
- `sequences` (name, period, last_value): for `KD-YYMM-#####` order numbers and invoice series
- `couriers` (id, code, display_name, enabled, dry_run, settings_json) and `courier_rules` (id, priority, conditions_json, courier_id)
- `master_skus` (sku PK, name, barcode, hsn, gst_rate, weight_g, length_cm, breadth_cm, height_cm, is_kit, is_spare_part, batch_tracked, reorder_point, avg_cost_paise, active)
- `kit_components` (kit_sku, component_sku, qty)
- `channel_listings` (channel_account_id, channel_sku, master_sku, units_per_listing, buffer, max_qty, sync_enabled), unique (channel_account_id, channel_sku)
- `channel_listings_cache` (channel_account_id, channel_sku, title, ean, price_paise, status, suggested_master_sku, match_score, fetched_at)
- `locations` (id, name, type `warehouse|fba|in_transit|damaged|b2b|virtual`) and `bins` (id, location_id, code, barcode, pick_sequence)
- `batches` (id, master_sku, batch_no, mfg_date, expiry_date)
- `stock_movements` (id, master_sku, location_id, bin_id, batch_id, qty_delta, unit_cost_paise, reason `sale|cancel_release|return_restock|grn|putaway|bin_transfer|transfer_out|transfer_in|kit_assembly|kit_breakup|adjustment|damaged`, ref_type, ref_id, created_by, created_at)
- `stock_levels` (master_sku, location_id, bin_id, batch_id, on_hand, reserved): a derived cache
- `orders` (id, order_number `KD-YYMM-#####`, channel_account_id, channel_order_id (system ID, denormalized from external_refs), channel_order_number (customer-facing, e.g. Shopify "#1042"), order_type `marketplace|b2b|spare_part|manual`, order_date, dispatch_by, fulfillment_type, payment_mode `COD|PREPAID`, status, channel_status, hold_reasons_json, approved_by, approved_at, approval_job_id, locked_by_job, buyer_name, buyer_phone, buyer_gstin, ship_address_json, ship_state, ship_pincode, total_paise, spare_part_decision `free|paid|null`, original_order_id, raw_json, delivered_at, pii_purged_at, created_at, updated_at), unique (channel_account_id, channel_order_id)
- `order_items` (id, order_id, channel_item_id, channel_sku, master_sku nullable, qty, unit_price_paise, tax_paise, status)
- `order_events` (id, order_id, source `poll|webhook|bridge|import|user|job`, old_status, new_status, details_json, created_at)
- `approval_rules` (id, name, priority, enabled, conditions_json, schedule_json, created_by, updated_at)
- `risk_lists` (id, type `pincode|phone`, value, reason, created_by)
- `shipments` (id, order_id, channel_shipment_id, courier_id, awb, status, weight_g, dims_json, box_type, label_r2_key, manifest_id, packed_by, packed_at, dispatched_at, delivered_at, last_tracking_json)
- `tracking_events` (shipment_id, status, raw_status, location, event_time)
- `ndr_cases` (id, shipment_id, reason, attempts, action, status, updated_by, updated_at)
- `pick_batches` (id, type `batch|wave`, channel_account_id, status, created_by, created_at) and `pick_batch_orders`
- `handover_batches` (id, courier_or_channel, status, expected_count, scanned_count, manifest_r2_key, closed_at)
- `returns` (id, order_id, source `customer|rto`, channel_return_id, return_awb, status, expected_items_json, received_at, received_by) and `return_items` (return_id, master_sku, qty, qc_grade, photo_r2_keys, restock_bin_id)
- `claims` (id, channel_account_id, order_id, return_id, type, amount_paise, evidence_json, deadline, status, notes)
- `invoices` (id, doc_type `invoice|credit_note|challan`, series, number, fy, order_id, buyer_json, place_of_supply, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise, irn, ack_no, qr_data, pdf_r2_key, cancelled, cancel_reason, created_at) and `invoice_lines` (invoice_id, master_sku, hsn, qty, rate_paise, gst_rate, taxable_paise, tax_paise)
- `eway_bills` (id, invoice_id, value_paise, transporter, vehicle_no, ewb_no, valid_until, status)
- `settlement_files` (id, source, period_from, period_to, r2_key, imported_at) and `settlement_lines` (id, file_id, channel_account_id, channel_order_id, line_type, amount_paise, raw_json)
- `recon_orders` (order_id, expected_paise, received_paise, diff_paise, status, last_computed_at), `fee_rules` (id, channel_account_id, category, rule_json, valid_from, valid_to), `disputes` (id, order_id, channel_account_id, amount_paise, reason, status, evidence_json)
- `suppliers`, `purchase_orders`, `po_lines`, `grns`, `grn_lines`
- `work_orders` (id, type `assembly|breakup`, kit_sku, qty, status, created_by, completed_at)
- `b2b_customers`, `price_lists`, `price_list_items`, `stock_transfers`
- `cycle_counts` and `cycle_count_lines`
- `bridge_jobs` (id, channel_account_id, type, payload_json, status, attempts, screenshots_json, result_json, error, created_at, finished_at)
- `jobs` (id, type, ref, created_by, status, total, succeeded, failed, dry_run, created_at, finished_at) and `job_items` (job_id, item_ref, status, request_json, response_json, error)
- `api_keys` (id, name, hash, scopes, created_at, last_used_at, revoked)
- `audit_log` (id, user_id, action, entity, entity_id, details_json, created_at)
- `settings` (key, value_json): company details, GSTIN, invoice series, e-invoicing flag, e-way bill threshold, tolerances, PII retention days, working hours

## 17. Normalized order view

One order row shows: channel account badge, order id (deep link), order date, dispatch-by countdown, fulfillment type, payment mode, items (master SKU × qty, kits expandable), status, hold reasons, and AWB/courier once booked.

## 18. Normalized statuses

- **Order**: `NEW` → `APPROVED` → `PICKING` → `PACKED` → `LABEL_READY` → `READY_TO_DISPATCH` → `HANDED_OVER` → `DISPATCHED` → `DELIVERED`. Side states: `ON_HOLD`, `CANCELLED`, `RETURN_REQUESTED`, `RETURNED`, `ERROR`.
- **Shipment**: `CREATED` → `AWB_ASSIGNED` → `PICKUP_SCHEDULED` → `PICKED_UP` → `IN_TRANSIT` → `OUT_FOR_DELIVERY` → `DELIVERED`. Side states: `NDR`, `RTO_INITIATED`, `RTO_IN_TRANSIT`, `RTO_DELIVERED`, `LOST`, `CANCELLED`.
- **Return**: `EXPECTED` → `IN_TRANSIT` → `RECEIVED` → `QC_DONE` → `RESTOCKED` / `CLAIM_RAISED` → `CLOSED`.

Always keep the raw external status as well. Write one mapping table per platform, tier and courier, and unit-test every mapping.

## 19. UI pages

- **Login**: name + 4–6 digit PIN, HTTP-only session cookie, 15-minute lockout after 5 wrong attempts.
- **Home dashboard**: orders today per channel, pending approval, on hold, due today/overdue, pickup cut-offs, NDR count, returns to receive, claims near deadline, settlement mismatches, low stock, integration health.
- **Orders**: the unified table (Section 17). Default sort by `dispatch_by` ascending. Filters: channel account, status, hold reason, dispatch-by (overdue/today/tomorrow), fulfillment type, SKU, COD/prepaid, order type. Search by order id, AWB or phone. Saved views (e.g. "Pending approval – all channels").
- **Bulk action bar**: Approve (with the pre-check summary), Release hold, Book AWB, Download labels (merged), Picklist, Mark Ready to Dispatch, Cancel (admin). Mixed-channel selections run each channel's valid actions and explain what was skipped and why.
- **Approval rules**: rule editor + simulator.
- **Pick**, **Pack**, **Handover**: phone-first, big buttons, scanner input always focused, success/error sounds.
- **Shipments & NDR**, **Returns & claims**.
- **Inventory**: stock by SKU/location/bin/batch, movements, ageing, low stock, cycle counts, repacking work orders.
- **Inward**: GRN, putaway.
- **Purchase**: suppliers, POs. **B2B**: customers, price lists, orders, transfers.
- **Invoices**: list, view/print, credit notes, challans, e-way bills, GST exports.
- **Reconciliation**: imports, per-order status, mismatches, disputes, COD remittance.
- **Catalog & mapping**: master SKUs, kits/BOM, channel listings, mapping suggestions, unmapped SKUs, coverage %, CSV import/export, label printing.
- **Integrations**: channel accounts (tier, health, last sync, errors, "Sync now", dry run), couriers, bridge status and "Needs human login" actions.
- **Reports**, **Jobs**, **Users & roles**, **Settings**, **Audit log**.

## 20. Roles

- `admin`: everything, including integrations, credentials, settings, dry run, the kill switch, approval rules, users, cancels and stock adjustments.
- `manager`: orders (approve, release holds), shipping, returns, inward, purchase, B2B, reports; no settings or users.
- `packer`: pick, pack, handover, return receiving, putaway; read-only orders.
- `accounts`: invoices, GST exports, reconciliation, disputes; read-only orders.

Enforce permissions server-side, not just in the UI.

## 21. Alerts and notifications

- In-app: the red banners (Section 6.9), a notification centre, and new-order sound.
- Email to admins: the daily 9 AM summary, plus immediate emails for integration failures, bridge "needs login", failed bulk jobs and stockouts on top SKUs.
- A WhatsApp notification adapter as a stub, to be connected to our WhatsApp setup later.

## 22. Reports

On screen + CSV/XLSX export: orders per channel/SKU/day; approval turnaround (order time → approved); SLA breaches; holds by reason; cancellations with reasons; returns/RTO rate per SKU and channel; NDR outcomes; courier performance; stock ageing; stock valuation; net realization per SKU per channel; monthly sales by master SKU (for the reorder desk); warehouse KPIs; spare-part orders missing a free/paid decision.

## 23. Internal REST API

- `/api/v1/...` with API keys (hashed, scoped, revocable) for the reorder desk, the Channel Bridge and future tools.
- Read: stock levels (by SKU/location/batch), in-transit (POs and transfers), daily/monthly sales by master SKU and channel, open orders.
- Write (scoped): create PO draft, create manual/B2B order, bridge job results and file uploads.
- An OpenAPI spec generated from the route definitions.

## 24. Packing video (optional)

On the pack screen, record a short video per order with the phone camera (MediaRecorder) → R2, linked to the order, kept for a configurable 45 days, as marketplace dispute evidence.

## 25. Security, compliance and reliability

- All credentials live in Worker secrets (and, for the bridge, in the VPS's encrypted store). Never send them to the frontend or store them in D1.
- Every route requires a session or an API key; permissions are checked server-side; webhooks verify signatures.
- Record every outbound write call in `job_items`/`bridge_jobs` with tokens and PII stripped.
- Syncs are incremental and safe to re-run.
- Nightly jobs: PII purge (30 days after delivery, configurable); deletion of old R2 labels (30 days), screenshots and videos per retention; a stock-level cache rebuild + ledger consistency check; archive of old jobs/logs; a D1 export backup to R2.
- Invoices and credit notes are never deleted, only cancelled with a reason (statutory retention).
- Surface errors in the UI; never swallow them.

## 26. Testing

- Unit tests: external-ref upserts (duplicate webhooks, retries, re-imports, AWB reassignment, the same Shopify order number in two stores, concurrent upserts), status mappings (per platform, tier, courier), SKU/kit resolution, kit availability, approval checks and rules, idempotency, tax calculation (intra/inter-state, credit notes), courier rules, reconciliation matching, ledger consistency.
- Integration tests with mocked external APIs for every adapter, including failure cases (429, timeouts, partial success).
- Contract tests from saved real responses (sanitized) once each channel is connected.
- A seed script with realistic sample data: five channels, loose-piece repacking, mixed packs, COD and prepaid, holds, returns.
- End-to-end test (Playwright against the app itself): intake → bulk approve across channels → merged labels → pack scan → handover → dispatch.

## 27. Phases (stop after each one, with acceptance checks)

**Primary goal: Phases 1–4**

1. **Foundation**: scaffold, D1 schema and migrations, auth and roles, settings, master SKUs, kits, Stockroom CSV import, generic import, channel account wizard with health checks.
   - Done when: I can log in with name + PIN, import the Stockroom CSV, see master SKUs and kits, and add a channel account with "Test connection".
2. **Intake from all five channels**: Amazon, Flipkart and Shopify via API (polling + push where available); Meesho and FirstCry via the import tier (and the API tier if access already exists); listing sync and mapping suggestions; unified Orders page; alerts (Section 6.9). No write calls yet.
   - Done when: orders from all five channels show in one list within 10 minutes (Meesho/FirstCry after import), unmapped SKUs are flagged, and mapping coverage is visible per channel.
3. **One-platform approval for Amazon, Flipkart and Shopify**: approval checks and holds, bulk approve with pre-check summary, labels, Ready to Dispatch, manifest, cancel, auto-approval rules + simulator, job engine, merged labels, picklist, handover scan. Dry run first → sandboxes → 1–2 real orders per channel with my approval.
   - Done when: I select pending orders across the three channels, approve them in one action, get one merged label PDF, mark RTD and close a handover batch, and the panels show the same state.
4. **Meesho and FirstCry approval**: API-tier adapters if access has been granted; the Channel Bridge (Section 8) otherwise, kept disabled until the conditions in 8.1 are met; deep links and imports as the fallback.
   - Done when: Meesho and FirstCry orders are approved from the same bulk action as the other channels (API or bridge tier), with labels in the same merged PDF, or, where neither tier is available yet, every such order shows a clear "accept on panel" state that reconciles automatically.

**Full platform: Phases 5–12**

5. **IMS**: stock ledger, locations, opening stock import, reservations, kit availability, buffers, inventory push to all channels, oversell guard, low-stock alerts, ageing, batch/expiry option, FBA stock, the stock check in approval.
6. **WMS**: bins, GRN without PO, putaway, repacking work orders, batch/wave picking, scan-verified packing, handover batches, cycle counts, bin transfers, warehouse KPIs.
7. **Shipping**: courier adapters, allocation rules, AWB/label/pickup/manifest, tracking, NDR queue, RTO → expected return, spare-part free/paid flow.
8. **Returns & claims**: return sync/import/bridge, receive by scan, QC, restock/damaged, claims with deadlines.
9. **Invoicing & GST**: invoices, credit notes, challans, FY series, tax calculation, e-way bill data + export, e-invoice adapter (if enabled), GST exports. Show me sample invoices before going live.
10. **Reconciliation**: settlement importers, fee rules, expected vs received, COD remittance, disputes.
11. **Purchase & B2B**: suppliers, POs, GRN against PO, in-transit, B2B customers/price lists/orders, stock transfers to FBA.
12. **Reports, internal API, packing video, go-live**: all reports, the OpenAPI spec, packing video, and the cutover plan (Section 28).

## 28. Go-live plan

- **UAT**: I test each phase on staging with seed data, then with real read-only data.
- **Parallel run (1 week per channel)**: staff process orders in Order Hub while a manager spot-checks the seller panel every day; log every mismatch and fix it.
- **Cutover per channel**: switch dry run off → monitor the first day closely (failed jobs, holds, panel spot checks) → move to the next channel.
- **Rollback**: the kill switch + dry run back on; staff go back to the panels; no data is lost, because Order Hub keeps syncing read-only.
- **Staff SOP**: a short guide in simple Hinglish, with screenshots, for approve, pick, pack, handover, returns and NDR; plus a one-page cheat sheet to print for the packing table.

## 29. Deliverables and working rules

- README: local setup, wrangler commands, step-by-step credential setup for each channel, courier, GSP and the bridge, deployment (Worker + VPS bridge), backups and restore.
- Small commits per feature with clear messages. Never commit secrets or `.dev.vars`.
- Ask me before: turning dry run off anywhere, enabling the bridge, cancel/delete behaviour going live, schema changes after Phase 1, adding paid services (GSP, paid APIs), and going live with invoices.
- Tax and legal rules (GST rates, HSN, e-invoice/e-way bill applicability) must be confirmed by our accountant and kept in settings, not code.
- When unsure of an API detail, read the official docs instead of guessing:
  - Amazon SP-API: https://developer-docs.amazon.com/sp-api/ (Orders API v2026-01-01, Notifications, Easy Ship, Listings Items, Reports, FBA Inventory, Finances)
  - Flipkart Seller API: https://seller.flipkart.com/api-docs
  - Shopify Admin GraphQL API: https://shopify.dev/docs/api/admin-graphql
  - Shiprocket API: https://apidocs.shiprocket.in/
  - Delhivery API: https://delhivery-express-api-doc.readme.io/
  - Cloudflare Workers, D1, R2, Queues: https://developers.cloudflare.com/
  - Playwright: https://playwright.dev/

## 30. Unicommerce parity check

| Unicommerce capability | Covered in |
|---|---|
| Multichannel integration and order sync | Sections 6–7, Phase 2 |
| Bulk order processing / auto-accept from one panel | Section 6, Phases 3–4 |
| Inventory Management System (multi-location, sync, kits, alerts) | Section 9, Phase 5 |
| Warehouse Management System (GRN, bins, pick/pack, handover, cycle count) | Section 10, Phase 6 |
| Shipping aggregation, AWB, tracking, NDR | Section 11, Phase 7 |
| Returns, RTO, QC, claims | Section 12, Phase 8 |
| Invoicing, GST, e-way bill, e-invoice | Section 13, Phase 9 |
| Payment reconciliation | Section 14, Phase 10 |
| Purchase, vendors, B2B | Section 15, Phase 11 |
| Reports, alerts, APIs | Sections 21–23, Phase 12 |
| Video-verified packing | Section 24, Phase 12 |

Out of scope: POS/retail stores, multi-company setups, and demand forecasting (the reorder desk handles forecasting via the internal API).
