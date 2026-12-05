# CHANNELS_SPEC.md: Channel Integration module (Settings → Channels)

> Companion to `SPEC.md`. Read both. This file defines exactly how sales channels are added, connected, configured and monitored in Order Hub.
> The flow is modeled on the channel setup we saw in a Unicommerce demo (Shopify, Amazon Easy Ship, Flipkart, Meesho and FirstCry being connected). Build our own UI and code with the same **functional** flow. Do not copy their branding, names, logos or assets.

---

## 0. What we observed in the demo (reference)

1. **Settings → Channels** shows a table of connected channels with a coloured badge, sync icons, a **Connector Status** column (✓ connected, ❗ needs attention) and an **Enabled** column. Top right: **+ Add Channel**. Bottom: **Show disabled channels**.
2. **+ Add Channel** opens a gallery of channel tiles grouped by category (marketplaces, webstores, ERPs/others), with a search box and **View All** per category.
3. Choosing a tile opens **Add Channel → {Channel}** (breadcrumb `Settings › Channels › Add Channel › Shopify`). The page lists **Connectors**: "Connect to the channel. Each connector unlocks once the one above it is done."
4. Each connector is a card with a title, a help line, input fields, a status on the right (e.g. *Connected*), **Skip** and **Connect** buttons, and after connecting a **Reconfigure** link. While working, the button shows **Connecting…**. When every connector is done: **Channel setup complete** and a **Done** button.
5. **Shopify** connectors seen: *Shopify API* (hostname, API key, password, location id, prefix/suffix added, email on cancel, tracking URL, basic plan, order type DEFAULT/B2C) → *Shopify Webhook* (real-time sync, API secret key) → *Multi Channel Fulfillment* (enable MCF, MCF facility code, merchant id, Amazon Flex facility codes).
6. **Amazon Easy Ship** connector seen: merchant id, **Location id → facility map** (e.g. `{"DEFAULT":"<facility code>"}`), **Auto Accept Preference** with options `AUTO_ACCEPT_REJECT_ORDERS`, `ACCEPT_ORDER_BY_INVENTORY`, `MANUAL_VERIFICATION` (default `MANUAL_VERIFICATION`). **Connect** opened Amazon Seller Central's consent page in a popup (permissions list + "I direct Amazon to provide … access" + Confirm), then returned via an SP-API callback and showed *Connected*.
7. The merchant id is Seller Central's **Merchant Token** (Settings → Account Info → Merchant Token). Amazon setup also needed the **Shipping type** (Easy Ship self-shipping / Easy Ship channel shipping / both) and the **Address name** exactly as in Seller Central → Shipping Settings → Default shipping address.
8. **Channel detail page** (`channel/view?channelCode=…`): left summary panel (name, "Marketplace · Enabled", logo, **Order sync** card: revenue, orders pulled, orders completed, failed orders; **Catalog sync** card: last synced time + product counts). Right side: tabs **General Information | Connectors**, with sub-tabs **General Information, Order, Inventory, Reconciliation, Store, Channel Status**. General fields: Channel Name, Ledger Name (optional), Billing Party (optional), Business Line (optional), Default Facility (optional), Boxing With Packslip Enabled (optional), Image Based Return QC, Bundle Sorting At Staging Area (optional).
9. **Imports & Exports**: a side drawer (Import | Export tabs, "Start importing", **New import**) and an **Import Configurations** page: choose *Import Type* (e.g. Item Master) → *Import Options* (`Create New`, `Update Existing`, `Create New & Update Existing`) → a **Format CSV File** table (Column Name, Description, Required) with **Download CSV format** → upload.
10. **Item Master CSV** columns seen: Category Code*, Catalog Category Code (leaf name), Catalog Category Full Name (path like `A > B > C`), Source Catalog Category Id, Product Code* (SKU), Name*, Description, Scan Identifier, Length (mm), Width (mm), Height (mm), Weight (gms), EAN, UPC, ISBN (more columns continued off-screen). SKU rule: **no spaces; only 4 special characters allowed: `-` `_` `/` `.`**. Default category code: `DEFAULT`.
11. **Meesho**: the OMS link is requested from the Meesho Supplier Panel → **Support → Help → Account → "OMS related Queries" → Raise a Ticket**, with a description like "Integration with <OMS> – tenant code, supplier id".
12. The settings menu also listed: Channels (Channels, Channel Return Facility Mapping), Shipping Providers, Tax Class, Facilities, Stock Allocation Strategy (Dispatch Tolerance Groups), Facility Allocation Strategy, Courier Allocation Strategy (Serviceability).

---

## 1. Scope of this module

Build, in this order:
1. Channel source registry (what channels exist and what each one needs)
2. Facilities (needed for location → facility mapping)
3. Channels list page
4. Add Channel gallery
5. Add Channel wizard with sequential connectors (generic engine + per-channel definitions)
6. Channel detail page (summary panel, settings tabs, connectors tab)
7. Imports & Exports drawer + Import page (Item Master + channel listing mapping first)
8. Settings left navigation (Channels and Facilities working; the other entries as "Coming soon" placeholders linked to later phases of `SPEC.md`)

**Important change vs `SPEC.md` Section 3:** channel credentials are now entered in the UI, so they cannot live in `wrangler secret`. Store them **encrypted in D1** (Section 6.3). Only the master encryption key lives in Worker secrets.

---

## 2. Routes

| Route | Page |
|---|---|
| `/settings/channels` | Channels list |
| `/settings/channels/add` | Add Channel gallery |
| `/settings/channels/add/:sourceCode` | Add Channel wizard (creates the channel, then connectors) |
| `/settings/channels/:channelCode` | Channel detail (default tab: General Information) |
| `/settings/channels/:channelCode/connectors` | Channel detail, Connectors tab |
| `/settings/channel-return-facilities` | Channel return facility mapping |
| `/settings/facilities` and `/settings/facilities/:code` | Facilities |
| `/tasks/import` | Import configurations page |
| `/oauth/:provider/callback` | OAuth return URL (Amazon now; others later) |

API (all under `/api/v1`, session auth, admin role for writes):

| Method + path | Purpose |
|---|---|
| `GET /channel-sources` | Registry for the gallery (grouped by category) |
| `GET /channels?includeDisabled=` | Channels list with connector status + sync icons |
| `POST /channels` | Create channel from a source (`sourceCode`, `name`) → returns `channelCode` |
| `GET /channels/:code` | Detail: settings, summary stats, connectors (secrets masked) |
| `PATCH /channels/:code` | Update settings (per tab) or enable/disable |
| `POST /channels/:code/connectors/:connectorCode/connect` | Validate + save + verify a connector |
| `POST /channels/:code/connectors/:connectorCode/skip` | Mark skipped (only if `skippable`) |
| `POST /channels/:code/connectors/:connectorCode/test` | Re-run verification |
| `GET /channels/:code/connectors/:connectorCode/oauth/start` | Returns the provider consent URL (popup) |
| `GET /oauth/:provider/callback` | Exchanges the code, marks the connector connected, closes the popup |
| `POST /channels/:code/sync-now` | Queue an immediate order + catalog sync |
| `GET/POST /facilities` | Facilities CRUD |
| `GET /import-types` | Import types with their CSV column definitions |
| `GET /import-types/:type/template.csv` | "Download CSV format" |
| `POST /imports` | Upload file (multipart) with `type` + `option` → creates an import job |
| `GET /imports?limit=` and `GET /imports/:id` | Job list/status; link to error file |
| `GET /exports` / `POST /exports` | Export jobs (same pattern) |

---

## 3. Channel source registry

A typed, code-defined registry (`src/channels/sources/*.ts`). Each source:

```ts
interface ChannelSource {
  code: string;                 // e.g. 'AMAZON_IN_EASYSHIP'
  displayName: string;          // 'Amazon Easy Ship'
  category: 'MARKETPLACE' | 'WEBSTORE' | 'ERP_OTHER' | 'CUSTOM';
  badge: { shortCode: string; bg: string; fg: string }; // e.g. { shortCode:'AE', bg:'#B12704', fg:'#fff' }
  platform: Platform;           // adapter family from SPEC.md
  defaultChannelCode: string;   // suggested unique code, e.g. 'AMAZON_EASYSHIP'
  connectors: ConnectorDefinition[]; // in order; each unlocks after the previous
  settingsSchema: SettingsTabSchema[]; // fields for the detail page sub-tabs
  setupGuide: string;           // markdown shown in a "How to get these details" side panel
  available: boolean;           // false → tile shows "Coming soon"
}
```

Use text badges (short code + brand colour), not third-party logo files.

**Sources to ship now:**

| Code | Name | Category | Adapter |
|---|---|---|---|
| `AMAZON_IN_EASYSHIP` | Amazon Easy Ship | Marketplace | Amazon SP-API |
| `AMAZON_IN_SELFSHIP` | Amazon Self Ship | Marketplace | Amazon SP-API |
| `AMAZON_IN_FBA` | Amazon FBA (read-only) | Marketplace | Amazon SP-API |
| `FLIPKART` | Flipkart | Marketplace | Flipkart Seller API v3 |
| `MEESHO` | Meesho | Marketplace | Meesho (API / bridge / import tier) |
| `FIRSTCRY` | FirstCry | Marketplace | FirstCry (API / bridge / import tier) |
| `SHOPIFY` | Shopify | Webstore | Shopify Admin API |
| `CUSTOM` | Custom / Manual | Custom | Manual entry + CSV import |
| `KITTING_INTERNAL` | Kitting (internal) | Custom | Internal work orders (system channel; created automatically, cannot be deleted) |

A channel source can be added more than once (e.g. two Amazon accounts); each instance gets its own unique `channelCode`.

---

## 4. Screens

### 4.1 Settings layout
- Left rail (icons) + a settings sidebar with a search box and grouped links:
  - **Channels**: Channels, Channel Return Facility Mapping
  - **Shipping Providers** (placeholder → Shipping phase)
  - **Tax Class** (placeholder → GST phase)
  - **Facilities**
  - **Stock Allocation Strategy** → Dispatch Tolerance Groups (placeholder)
  - **Facility Allocation Strategy** (placeholder)
  - **Courier Allocation Strategy** → Serviceability (placeholder)
- The sidebar header shows the company/tenant name and state.

### 4.2 Channels list (`/settings/channels`)
- Header: title "Channels", **+ Add Channel** (admin), and an **Imports & Exports** icon that opens the drawer (4.7).
- Search box (filters by name or code).
- Table columns:
  1. **Channel**: badge (short code on brand colour) + channel code as a link to the detail page.
  2. **Sync icons**: small icons with tooltips. A clock icon if scheduled order sync is on; a box icon if inventory sync is on. Clicking one opens that sub-tab.
  3. **Connector Status**: ✓ when every required connector is `CONNECTED` (or `SKIPPED` where allowed); ❗ otherwise, with a tooltip listing the failing or pending connectors and their last error; clicking opens the Connectors tab.
  4. **Enabled**: ✓ / ✗; an admin can toggle it (confirmation dialog when disabling: "Orders will stop syncing for this channel").
- Sortable columns. Disabled channels are hidden by default; a **Show disabled channels** button at the bottom toggles them.
- Empty state: "No channels yet" + **Add your first channel**.

### 4.3 Add Channel gallery (`/settings/channels/add`)
- Breadcrumb: Settings › Channels › Add Channel.
- Search box across all sources.
- One section per category (Marketplaces, Webstores, ERP & Others, Custom), each a grid of tiles (badge + name). Show the first 7 tiles per section and a **View All** button.
- `available: false` tiles show "Coming soon" and are not clickable.
- Clicking a tile → wizard (4.4).

### 4.4 Add Channel wizard (`/settings/channels/add/:sourceCode`)
- Breadcrumb: Settings › Channels › Add Channel › {Source name}.
- **Step A: Channel details** (small card at the top): Channel name (default = source name), Channel code (auto-suggested, uppercase, unique, editable until saved; allowed `A–Z 0–9 _`), Default facility (dropdown of facilities). **Save & continue** creates the channel (disabled, not syncing) and reveals the connectors.
- **Step B: Connectors**: heading "Connectors" + help line "Connect Order Hub to the channel. Each connector unlocks once the one above it is done." Then connector cards in order (4.5).
- A right-side collapsible **Setup guide** panel shows the source's `setupGuide` (where to find each value; see Section 7).
- When every required connector is `CONNECTED` or `SKIPPED`: show "Channel setup complete", enable the channel, queue the first sync, and show **Done** → goes to the channel detail page.
- Leaving midway is fine: the channel stays disabled with ❗ in the list, and the user can continue from the Connectors tab.

### 4.5 Connector card (generic, used in the wizard and the Connectors tab)
- States: `LOCKED` (previous connector not done; card dimmed with a 🔒 note), `NOT_CONFIGURED`, `CONNECTING`, `CONNECTED`, `FAILED`, `SKIPPED`.
- Layout: title, help text, form fields (two-column on desktop, one column on mobile), status label on the right.
- Buttons: **Skip** (only if `skippable`), **Connect** (shows a spinner and "Connecting…" while verifying).
- On success: the fields become read-only, secrets are shown masked (`••••1234`), the status reads "Connected · verified 2 min ago", with a **Reconfigure** link and a **Test** button.
- On failure: the status reads "Failed" with the error message from verification and a "What to check" hint from the definition; the form stays editable.
- **Reconfigure**: reopens the form; secret fields are empty with the placeholder "Leave blank to keep current value".
- OAuth connectors show a **Connect with {Provider}** button instead of secret fields (4.5.1).

#### 4.5.1 OAuth popup flow (Amazon now; reusable)
1. Click **Connect with Amazon** → call `oauth/start` → open the returned consent URL in a 600×700 popup.
2. The user approves on the provider's consent page.
3. The provider redirects to `/oauth/amazon/callback?state=…&spapi_oauth_code=…&selling_partner_id=…`.
4. The server validates `state` (signed, single-use, 10-minute expiry, bound to channel + connector + user), exchanges the code for a refresh token, stores it encrypted, and runs verification.
5. The callback page posts a message to the opener (`window.opener.postMessage({type:'oauth-done', ok})`) and closes; the card refreshes.
- For our **private** SP-API app (now), use the **self-authorization** variant instead: fields for LWA Client ID, LWA Client Secret and Refresh Token (Section 5.1). Keep the OAuth code path behind a feature flag for the SaaS phase (public app: consent URL `https://sellercentral.amazon.in/apps/authorize/consent?application_id=…&state=…`, plus `&version=beta` while the app is in draft; verify in the SP-API docs).

### 4.6 Channel detail (`/settings/channels/:channelCode`)
**Left summary panel** (collapsible with «):
- Channel code, "{Category} · Enabled/Disabled", badge.
- **Order sync** card: Revenue (₹, current month), Orders pulled, Orders completed, Failed orders, Last sync time, **Sync now** button.
- **Catalog sync** card: Last synced time, Products on channel, Products mapped, Products not mapped (links to the SKU mapping screen filtered to this channel).

**Right side tabs:** **General Information | Connectors**

General Information has sub-tabs. Each one is a form with **Save** (admin), and changes are audit-logged:

| Sub-tab | Fields |
|---|---|
| General Information | Channel name; Ledger name (optional, for accounting export); Billing party (optional); Business line (optional); Default facility (optional); Boxing with packslip enabled (optional, yes/no); Image-based return QC (yes/no); Bundle sorting at staging area (optional, yes/no) |
| Order | Order sync (on/off); Sync frequency (5/10/15/30 min); Order prefix/suffix to strip; **Auto accept preference** (`MANUAL_VERIFICATION` default / `ACCEPT_ORDER_BY_INVENTORY` / `AUTO_ACCEPT_REJECT_ORDERS`; see 4.6.1); Dispatch SLA override (hours); Pickup cut-off time; COD allowed (yes/no); Shipping type (Amazon: Easy Ship / Self Ship / both) |
| Inventory | Inventory sync (on/off); Push frequency; Default buffer qty; Max qty to show; "Push 0 when available ≤ N" |
| Reconciliation | Settlement source (API / CSV import); Fee rule set; Payment cycle (days); Tolerance (₹ / %) |
| Store | Store/display name; Store URL; Ship-from address name (must match the channel panel exactly, e.g. Amazon's default shipping address name); Location id → facility map (key–value editor, see 4.6.2); Return facility |
| Channel Status | Enabled toggle; Health status + last checks table (time, check, result, message); Danger zone: Disable channel (admin, confirmation) |

The **Connectors** tab shows the same connector cards as the wizard (4.5), all unlocked once connected, plus each card's last verification time and last error.

#### 4.6.1 Auto accept preference (behaviour)
- `MANUAL_VERIFICATION`: orders stay `NEW` until a user approves them (default).
- `ACCEPT_ORDER_BY_INVENTORY`: auto-approve when every item has available stock at the mapped facility; otherwise leave the order `NEW` with hold reason "Insufficient stock".
- `AUTO_ACCEPT_REJECT_ORDERS`: auto-approve when stock is available; otherwise **reject/cancel on the channel** where the channel supports seller cancellation. This needs explicit admin confirmation when selected, and it respects dry run.
- These run inside the auto-approval engine of `SPEC.md` Section 6.6 (same checks, holds, dry run and kill switch).

#### 4.6.2 Location id → facility map
- A key–value editor: left = the channel's location/warehouse id (Amazon: `DEFAULT` or a ship-from location id; Flipkart: `locationId`; Shopify: `location_id`; FirstCry: mapped warehouse), right = our facility (dropdown).
- At least one row is required; `DEFAULT` acts as the fallback.
- Stored as JSON (`{"DEFAULT":"LKO-WH"}`) and validated against existing facility codes.

### 4.7 Imports & Exports
**Drawer** (opened from the header icon on any settings/list page):
- Tabs **Import | Export**. A list of the latest jobs (type, file name, status, success/fail counts, time, **Download errors** link). A refresh icon. A **New import** button → `/tasks/import`.
- Empty state: "Start importing — upload a file to create or update catalogue records. It will appear here once it runs." + **New import**.

**Import Configurations page** (`/tasks/import`):
1. **Import Type** dropdown.
2. **Import Options** dropdown: `Create New`, `Update Existing`, `Create New & Update Existing` (only the options the type supports).
3. **Format CSV File** table: Column Name | Description | Required ✓, plus a **Download CSV format** link (header row + one example row).
4. File picker (CSV/XLSX, max 10 MB) → **Import**.
5. The job runs on a Queue: rows are validated, valid rows are applied, and invalid rows go to an error CSV (original columns + `error` column) in R2.
6. Result: totals and a **Download errors** link; the job appears in the drawer.

**Import types to build now:**

| Type | Options | Purpose |
|---|---|---|
| Item Master | all 3 | Master SKUs (columns below) |
| Channel Item Mapping | all 3 | channel SKU ↔ master SKU per channel (`SPEC.md` `channel_listings`) |
| Kit / BOM | Create New & Update Existing | Kit SKU → component SKU + qty |
| Facility | Create New & Update Existing | Facilities |
| Manual Sale Orders | Create New | Orders for the CUSTOM channel |
| Channel Orders (Meesho / FirstCry export) | Create New & Update Existing | Import tier of `SPEC.md` 7.4/7.5 |

**Item Master columns** (✓ = required):

| Column | Description | Req |
|---|---|---|
| Category Code | Category code; use `DEFAULT` if none | ✓ |
| Catalog Category Code | Catalog category code (leaf name) | |
| Catalog Category Full Name | Full path, e.g. `Baby Safety > Locks > Cabinet Locks` | |
| Source Catalog Category Id | Category id in the source catalogue | |
| Product Code | SKU code. No spaces; only `-` `_` `/` `.` allowed as special characters | ✓ |
| Name | Item name | ✓ |
| Description | Description | |
| Scan Identifier | Barcode value scanned in the warehouse (defaults to Product Code) | |
| Length (mm) / Width (mm) / Height (mm) | Package dimensions in millimetres | |
| Weight (gms) | Package weight in grams | |
| EAN / UPC / ISBN | Standard identifiers | |
| HSN Code | HSN for GST (our addition) | |
| GST Rate (%) | 0/5/12/18/28 (our addition; verify current slabs with the accountant) | |
| MRP / Base Price / Cost Price | Prices in ₹ (our addition) | |
| Brand / Color / Size | Attributes (our addition) | |
| Is Kit | yes/no (our addition) | |
| Enabled | yes/no, default yes | |

Validation: SKU regex `^[A-Za-z0-9\-_/.]+$`; positive numbers for dimensions/weight; HSN 4–8 digits; GST rate in the allowed list; unique Product Code. `Update Existing` matches on Product Code and only changes the non-empty cells.

---

## 5. Connector definitions per source

Generic shape:

```ts
interface ConnectorDefinition {
  code: string;                // 'AMAZON_SPAPI'
  title: string;               // 'Amazon SP-API'
  help: string;                // one line under the title
  required: boolean;
  skippable: boolean;
  auth: 'FIELDS' | 'OAUTH';
  fields: FieldDef[];
  verify: (ctx: ConnectorContext) => Promise<{ ok: boolean; message?: string; detected?: Record<string, string> }>;
  whatToCheck: string[];       // hints shown on failure
}
interface FieldDef {
  key: string; label: string;
  type: 'text' | 'secret' | 'select' | 'yesno' | 'keyvalue' | 'csv' | 'number' | 'url' | 'time';
  required: boolean; options?: string[]; placeholder?: string; help?: string; default?: string;
  pattern?: string;            // validation regex
}
```

`verify` must make a real, read-only API call (or a dry check for import tiers) and may auto-fill detected values (e.g. Shopify location ids, Flipkart location ids).

### 5.1 Amazon Easy Ship (`AMAZON_IN_EASYSHIP`); Self Ship and FBA reuse it
1. **Amazon SP-API** (required). Private-app mode:
   - LWA Client ID (text, required); LWA Client Secret (secret, required); Refresh Token (secret, required, `Atzr|` prefix)
   - Merchant Id (text, required; help: "Seller Central → Settings → Account Info → Merchant Token")
   - Marketplace: fixed `A21TJRUUN4KGV` (India), region EU endpoint
   - verify: exchange the refresh token → call `getMarketplaceParticipations` (Sellers API) and confirm India is present and the seller id matches the Merchant Id.
   - SaaS mode (feature flag): OAuth popup (4.5.1) replaces the three secret fields.
2. **Easy Ship settings** (required for Easy Ship; hidden for FBA):
   - Location id → facility map (keyvalue, required; default row `DEFAULT` → default facility)
   - Auto accept preference (select: `MANUAL_VERIFICATION` default, `ACCEPT_ORDER_BY_INVENTORY`, `AUTO_ACCEPT_REJECT_ORDERS`)
   - Shipping type (select: Easy Ship (Amazon picks up) / Self Ship / Both)
   - Ship-from address name (text, required; help: "Exactly as Seller Central → Settings → Shipping Settings → Default shipping address → Address name")
   - Pickup slot preference (select: Earliest available / Fixed time window)
   - verify: values are valid and the facility exists (no API call).
3. **Order notifications** (optional, skippable): SQS queue URL + AWS access key/secret for `ORDER_CHANGE` notifications; verify by reading the queue attributes. When skipped, polling only.

### 5.2 Flipkart (`FLIPKART`)
1. **Flipkart Seller API** (required): Application ID (text), Application Secret (secret). Help: "Seller Dashboard → Manage Profile → Developer Access → Create New Access (self access application). Do not share these with any third party." verify: get a client-credentials token, then call the shipments filter with page size 1; auto-detect location ids from the response if possible.
2. **Location → facility map** (required): keyvalue (Flipkart `locationId` → facility).
3. **Real-time notifications** (optional, skippable): shows our webhook URL + a generated secret to register with Flipkart's notification service (via a ticket on the seller portal); verify when the first test notification arrives (status stays "Waiting for first event" until then).

### 5.3 Shopify (`SHOPIFY`)
1. **Shopify API** (required):
   - Store hostname (text, required, `^[a-z0-9-]+\.myshopify\.com$`)
   - Admin API access token (secret, required; custom app)
   - Location Id (select; filled from verify's detected locations)
   - Order number prefix/suffix added (text, optional; stripped when matching)
   - Email customer on cancel (yes/no, default no)
   - Tracking URL template (url, optional; `{awb}` placeholder)
   - Order type (select: DEFAULT / B2C)
   - Basic plan (yes/no; when yes, use more conservative API rate limits)
   - API key (text, optional; only for legacy private apps that authenticate with key + password)
   - verify: Admin GraphQL `shop { name myshopifyDomain plan { displayName } }` + `locations(first:20)`.
2. **Shopify Webhook** (required for real-time; skippable → polling only): Real-time sync (yes/no); Webhook signing secret (secret). On connect, register the `orders/create`, `orders/updated`, `orders/cancelled` and `refunds/create` webhooks via the API pointing to our URL; verify by listing the webhook subscriptions.
3. **Amazon Multi-Channel Fulfillment** (optional, skippable, `available: false` for now): Enable MCF (yes/no), MCF facility code, Merchant Id, Amazon Flex facility codes (csv). Build the card as "Coming soon".

### 5.4 Meesho (`MEESHO`)
1. **Integration mode** (required): select `API` / `BRIDGE` / `IMPORT`; this decides which next connector appears.
2a. **Meesho API** (when `API`): Client ID (text), Client Secret (secret), Supplier Id (text). Setup guide: "Meesho Supplier Panel → Support → Help → Account → OMS related Queries → Raise a Ticket. Description: 'Integration request for our in-house OMS. Supplier id: …'. Meesho shares the client id/secret after onboarding." verify: a token/test call per Meesho's docs (stub until docs arrive: verify returns "Pending Meesho documentation" and the connector stays `NOT_CONFIGURED`).
2b. **Meesho Bridge** (when `BRIDGE`): shows the bridge status from `SPEC.md` Section 8 (Needs human login / Connected); verify = the bridge's smoke test result. Disabled until the conditions in `SPEC.md` 8.1 are met.
2c. **Meesho Import** (when `IMPORT`): saved column mapping for the Supplier Panel order export; verify = test-parse an uploaded sample file.
3. **Location → facility map** (required).

### 5.5 FirstCry (`FIRSTCRY`)
1. **Integration mode** (required): `API` / `BRIDGE` / `IMPORT`.
2a. **FirstCry API**: Vendor Code (text), Vendor Email / Login ID (text), API password if provided (secret). Setup guide: "Email your FirstCry account manager asking for your Vendor Code and Vendor Email/Login ID for ERP/API access (these differ from the vendor panel login), and the API documentation. Confirm which warehouse is mapped to your profile." verify: stub until docs arrive.
2b/2c. Bridge / Import: same as Meesho.
3. **Location → facility map** (required; FirstCry's mapped warehouse → facility).

### 5.6 Custom (`CUSTOM`)
- No connectors. Settings only. Orders come from manual entry or the Manual Sale Orders import.

---

## 6. Data model additions (D1)

Extend `SPEC.md` Section 16. The existing `channel_accounts` table **is** the channel; add columns instead of creating a second table.

- `channel_accounts` add: `channel_code` (unique, TEXT), `source_code`, `category`, `default_facility_id`, `settings_json` (per sub-tab), `auto_accept_preference`, `setup_completed_at`, `enabled` (default 0 until setup completes), `created_by`
- `channel_connectors` (id, channel_account_id, connector_code, position, status `LOCKED|NOT_CONFIGURED|CONNECTING|CONNECTED|FAILED|SKIPPED`, config_json (non-secret values), secrets_ciphertext (BLOB), secrets_iv, secrets_key_version, last_verified_at, last_error, detected_json, updated_by, updated_at), unique (channel_account_id, connector_code)
- `channel_location_facility_map` (channel_account_id, channel_location_id, facility_id), unique (channel_account_id, channel_location_id)
- `channel_health_checks` (id, channel_account_id, check_code, ok, message, checked_at)
- `channel_sync_stats` (channel_account_id, period `YYYY-MM`, revenue_paise, orders_pulled, orders_completed, orders_failed, last_order_sync_at, last_catalog_sync_at, products_on_channel, products_mapped, products_unmapped)
- `oauth_states` (state PK, channel_account_id, connector_code, user_id, provider, expires_at, used_at)
- `facilities` (id, code unique, name, type `WAREHOUSE|VIRTUAL|RETURN`, address_json, state, gstin, pincode, phone, enabled)
- `channel_return_facilities` (channel_account_id, return_facility_id)
- `import_jobs` (id, type, option `CREATE|UPDATE|UPSERT`, file_r2_key, file_name, status `QUEUED|RUNNING|DONE|FAILED`, total, success, failed, error_file_r2_key, created_by, created_at, finished_at)
- `export_jobs` (same shape)
- `import_column_mappings` (id, source_code, file_kind, mapping_json, updated_at)

### 6.3 Secret storage
- AES-256-GCM with a master key from the Worker secret `CHANNEL_SECRETS_KEY` (32 bytes, base64). Random 12-byte IV per write; store `key_version` for rotation.
- Secrets are decrypted only inside adapters at call time; never returned by any API (masked to the last 4 characters), never logged, never put in audit logs.
- A key rotation script re-encrypts every row with the new key version.

---

## 7. Setup guides (shown in the side panel; keep the text short)

- **Amazon**: Merchant Token: Seller Central → Settings → Account Info → Merchant Token. Ship-from address name: Settings → Shipping Settings → Default shipping address → Address name (copy exactly). LWA credentials + refresh token: Develop Apps → your private app → View credentials / Authorize app.
- **Flipkart**: Seller Dashboard → Manage Profile → Developer Access → Create New Access. Sandbox and notifications: raise a ticket on the seller portal under the API GA node.
- **Shopify**: Shopify admin → Settings → Apps and sales channels → Develop apps → create a custom app → Admin API scopes (orders, fulfillments, inventory, locations, products: read/write as needed) → install → copy the Admin API access token.
- **Meesho**: Supplier Panel → Support → Help → Account → OMS related Queries → Raise a Ticket.
- **FirstCry**: email the account manager for the Vendor Code + Vendor Email/Login ID for ERP/API access, and the docs.

---

## 8. Behaviour rules

1. A channel is **enabled** automatically only when every required connector is `CONNECTED`/`SKIPPED`; until then it stays disabled and shows ❗.
2. Disabling a channel stops all syncs and actions for it; existing orders remain visible (filter "Disabled channels").
3. Reconfiguring a connector moves it to `CONNECTING` → re-verifies; on failure the channel stays enabled but shows ❗, and sync errors appear in the health checks.
4. A daily health check runs every connector's `verify` and records the result; any failure shows the red banner from `SPEC.md` 6.9.
5. Every create/update/enable/disable/connect/skip is written to `audit_log` (no secret values).
6. Only `admin` can add channels, change connectors or settings; `manager` can view settings and press **Sync now**; others see the list read-only.
7. `KITTING_INTERNAL` and `CUSTOM` channels have no connectors and cannot be deleted while they have orders.
8. Channel code is immutable after creation (it is used in external refs and reports).

---

## 9. Build order and acceptance checks

1. **Registry + facilities + data model**: migrations, seed one facility, registry with the 9 sources.
   - Check: `GET /channel-sources` returns the grouped tiles; a facility can be created and edited.
2. **Channels list + gallery**: pages from 4.2 and 4.3.
   - Check: the list is empty → Add Channel → the gallery shows the categories, search works, "Coming soon" tiles are not clickable.
3. **Wizard + connector engine + encryption**: 4.4, 4.5, 6.3, with Flipkart and Shopify connectors working end to end.
   - Check: adding Flipkart with real self-access credentials goes NOT_CONFIGURED → Connecting… → Connected; wrong credentials show Failed with a readable message; Reconfigure keeps the old secret when the field is left blank; no secret appears in any API response, log or audit row.
4. **Amazon connectors** (private-app fields; OAuth behind a flag) + Easy Ship settings + location map.
   - Check: verify confirms India marketplace participation; the location map rejects unknown facility codes.
5. **Channel detail page**: summary panel, all sub-tabs saving, Connectors tab, Sync now.
   - Check: the order sync counters update after a sync; settings changes appear in the audit log.
6. **Imports & Exports**: drawer, import page, Item Master + Channel Item Mapping + Kit/BOM imports, CSV template download, error file.
   - Check: a file with one bad SKU (`ABC 123`) imports the other rows and returns an error CSV that names that row and the reason "Spaces not allowed in SKU".
7. **Meesho / FirstCry connectors** (mode select + import tier working; API/bridge as stubs).
   - Check: a Meesho export file imports orders into the unified Orders list under the Meesho channel.

Unit tests: connector state machine (sequential unlock, skip rules), encryption round trip + key rotation, keyvalue map validation, SKU regex, import option semantics (create/update/upsert), OAuth state validation (expired, reused, tampered).
