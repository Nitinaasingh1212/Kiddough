# NEXT_STEPS.md: continue Order Hub from the current code

> For Claude Code. Read `SPEC.md`, `CHANNELS_SPEC.md` and this file. **This file wins where it says so**: it reconciles the specs with the code that already exists.
> Reviewed against commit `65afca5` ("Add Kiddough Order Hub folder"). At that commit: 46 unit tests pass, `tsc -b` is clean.

---

## 1. What already exists (do NOT rebuild)

| Area | Where | State |
|---|---|---|
| Auth: name + PIN, setup token, 5-try lockout, sessions, CSRF header | `src/worker/auth.ts`, `src/web/pages/Login.tsx` | Done |
| Users, roles/permissions, settings, kill switch, audit log | `routes/users.ts`, `routes/settings.ts`, `routes/audit.ts`, `src/shared/settings.ts` | Done |
| Full D1 schema (SPEC §16) + seed roles and locations | `migrations/0001_init.sql` | Done (INTEGER ids) |
| Catalog: master SKUs, kits, SKU detail | `routes/catalog.ts`, `pages/Catalog.tsx`, `pages/SkuDetail.tsx` | Done |
| Import: browser parse → column mapping (remembered) → server preview → apply; Master SKUs (Stockroom, with kit + per-channel SKU columns), Kit/BOM, Channel SKU mapping; R2 copy; `import_runs` | `src/worker/import/*`, `routes/imports.ts`, `pages/Import.tsx` | Done |
| Integrations: platform/tier definitions, Add account wizard, credentials as Worker secrets (`manual` / `cloudflare` backends), Test connection (Amazon, Flipkart, Shopify), daily health check, dry run with typed `LIVE <name>` confirmation, bridge approval reference | `src/shared/platforms.ts`, `integrations/*`, `routes/integrations.ts`, `pages/Integrations.tsx` | Done |
| Order intake: Amazon Orders API v2026-01-01 + Flipkart shipments, cron `*/10`, Sync now, status mapping, idempotent upsert, `order_events`, SKU-mapping flags + coverage + inline mapping, SLA banners, demo data | `integrations/amazon.ts`, `integrations/flipkart.ts`, `orders/*`, `routes/orders.ts`, `pages/Orders.tsx` | Done |

Keep all existing behaviour and tests green. Every change below is **additive**: new migrations (`0002_…`, `0003_…`), never edit `0001_init.sql`.

---

## 2. Decisions (these override SPEC.md / CHANNELS_SPEC.md)

1. **Primary keys stay INTEGER.** Drop the ULID rule from SPEC §5.6 and §16; it is already built on INTEGER ids, and D1 is fine with them. Still add `external_refs` and the `KD-YYMM-#####` order number (Step 6).
2. **One Amazon channel per seller account, not three.** One SP-API account already returns Easy Ship, Self Ship and FBA orders (`fulfillment_type` per order). Use a single source `AMAZON_IN` with a setting "Fulfillment types handled" (Easy Ship / Self Ship / FBA, multi-select). The Easy Ship settings connector is shown only when Easy Ship is selected. This replaces the three Amazon sources in CHANNELS_SPEC §3.
3. **`channel_accounts` is the channel.** Do not create a separate `channels` table. Add columns (Step 1).
4. **Facilities = the existing `locations` table**, extended with code/address/state/GSTIN/pincode/enabled. Do not create a `facilities` table.
5. **CUSTOM and KITTING_INTERNAL are system channels without `channel_accounts` rows** (no table rebuild needed for the platform CHECK constraint). They appear in the Channels list as fixed rows: CUSTOM = orders with `order_type IN ('manual','b2b','spare_part')` and `channel_account_id IS NULL`; KITTING_INTERNAL = work orders (later phase). They have no connectors and cannot be disabled.
6. **Credentials: add a third secrets backend `d1` and make it the default.** Keep `manual` and `cloudflare` working. With `d1`, an admin types credentials in the connector card; they are stored AES-256-GCM encrypted in D1 with the master key Worker secret `CHANNEL_SECRETS_KEY` (CHANNELS_SPEC §6.3). Reading order: D1 ciphertext → Worker secret `CH_<id>_<KEY>` → none. Existing accounts keep working.
7. **Master SKU code rule** (from the Unicommerce item master): no spaces; letters, digits and only `-` `_` `/` `.`. Apply it to **master SKUs only**. Channel SKUs stay as received (case and spaces preserved). Existing import behaviour that collapses whitespace in master SKUs must instead **reject** them with "Spaces not allowed in SKU".
8. **Hosting: Hostinger Node.js (added 2026-12-05).** The owner's Hostinger Business plan runs Node.js, so Order Hub is
   deployed there instead of Cloudflare. The Worker code stays unchanged and Cloudflare-compatible; `src/node/` hosts it on
   Node ≥ 22.13: D1 → SQLite file via `node:sqlite` (`src/node/d1.ts`), R2 → folder, Cron Triggers → in-app timer plus
   `/internal/cron` (secret header), migrations applied at start (same `d1_migrations` table) after a backup. New code must
   keep working on both hosts: use only the D1/R2 calls the adapters support (or extend them with a test), no other
   Cloudflare-only bindings (Queues, KV, Durable Objects) without a Node equivalent. SPEC §3's Queues become in-process
   jobs on Node.
9. **Database on Hostinger: MySQL/MariaDB (added 2026-12-07, owner's request).** When `DB_HOST`/`DB_NAME`/`DB_USER`/
   `DB_PASSWORD` are set, the Node host uses the hosting's MySQL database instead of the SQLite file
   (owner, same day: **all data in the Hostinger database, nothing stored locally** — the Node host refuses to start
   without MySQL unless `DB_DRIVER=sqlite` is set, and `npm run dev` runs the Node host against it).
   (`src/node/mysql.ts`). SQL stays written once, for SQLite/D1: `src/node/mysql-translate.ts` rewrites each statement
   and each migration for MySQL at run time. Rules for new code: write SQLite SQL as before, but no triggers (MySQL cannot
   run them: do the work in app code, as `ensureChannelIdentity` does), no `RETURNING` (use `meta.last_row_id`), give
   every `ORDER BY` a unique tie-breaker, and if a new statement uses SQLite-only syntax the translator does not know,
   extend the translator with a test. `tests/node-mysql.test.ts` runs the whole API on MySQL 8.4 and MariaDB 11.4 and
   compares every answer with SQLite; run it (Docker) before each commit that touches SQL. A TEXT column used in an index
   becomes VARCHAR on MySQL (decided from all migrations); a later migration that indexes an existing non-indexed TEXT
   column must also change that column on MySQL.
10. **Amazon first, everything Amazon offers (owner, 2026-12-07).** Track every Amazon activity in the hub: orders,
   listings, returns, claims, payments, FBA stock, shipments, alerts, buyer messages and support tickets. The Amazon track
   below runs **before** Steps 3–7 (Flipkart is waiting on Flipkart's app approval anyway). Owner approved: the new
   `issues` tables (schema change), and building the **write** features now with **dry run ON** (nothing reaches Amazon
   until the owner switches dry run off for that account; going live still follows Phase 3 rules: dry run → 1–2 real
   orders with approval). Each Amazon feature needs its SP-API role on the app; the README lists which.

## 3a. Amazon track (one commit per step; stop after each step and show its check)

- **A1 Issues / Tickets** ✅: no API exists for seller-support cases, so cases are recorded here (`issues`,
  `issue_notes`, migration 0003): linked to an order / account / SKU, the marketplace case id, status
  (open → waiting on marketplace / us → resolved / closed), priority, owner, follow-up date (amber banner when due),
  notes timeline, links to the Seller Central case log. Order page: "Raise issue".
- **A2 Listings & listing issues** ✅ (role: Product Listing): Listings Items `searchListingsItems` (summaries, issues,
  offers, fulfillmentAvailability; 20 per page, one page after the other) → `channel_listings_cache` (+ ASIN, product
  type, fulfilment, stock, suppressed, error/warning counts, image; migration 0004, approved) and
  `channel_listing_issues`. Full snapshot per account (a listing gone from Amazon is removed only when every page was
  read), master-SKU suggestions (same code, or same ignoring case and - _ / . spaces), counts in `channel_sync_stats`,
  result in the audit log. Daily with the 09:00 health check + "Sync listings now". Listings page; red banner for
  suppressed listings. A refused call keeps the previous snapshot and names the missing role.
- **A3 Returns** ✅ (role: Amazon Fulfillment and/or Inventory and Order Tracking): Reports API (newest DONE report of the
  last 3 days, else create one and wait up to 60 s; daily 09:00 waits up to 120 s) for
  `GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE` (self-ship) and `GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA` (FBA), last 30
  days → `returns` + `return_items` (idempotent per RMA / license plate). Linked orders move to RETURN_REQUESTED (self-ship)
  or RETURNED (FBA). Returns page + returns card on the order page. Claims (SAFE-T / reimbursement) are raised as an
  Issue from a return ("Raise issue / claim") instead of a separate `claims` table. Report columns are read by header
  name with aliases; the real headers were not verifiable from the docs — check the first real sync.
- **A4 Payments** (role: Finance and Accounting): Finances API events + settlement reports → per-order fees and payout,
  short payments flagged → `disputes` / an issue.
- **A5 FBA stock** (role: Amazon Fulfillment): FBA inventory summaries per SKU (read).
- **A6 Shipments** (read): shipment and tracking data reported by Amazon per order (carrier, tracking id, status).
- **A7 Live alerts**: Notifications API (ORDER_CHANGE, LISTINGS_ITEM_ISSUES_CHANGE …) needs an AWS SQS queue (ask before
  adding a paid service); polling stays the fallback.
- **Approval desk, step 1** ✅ (owner asked to approve from the hub, 8 Dec 2026): pre-check → approve / hold / skip in Order
  Hub only (SPEC 6.5 checks: SKU mapped, COD limit, risk lists, duplicates; Amazon Pending and FBA skipped), manual
  hold / release / undo, one `jobs` row per bulk approval, settings group "Approval". No marketplace call. Next: the
  channel step per type (Easy Ship slots + label, Self Ship courier + confirm shipment, Flipkart label) in dry run.
- **A8 Write features, dry run ON**: buyer review request (Solicitations), stock push (Listings), Easy Ship labels /
  pickup. Every call goes through the dry-run + kill-switch guard and is logged; live only after the owner's go.

---

## 3. Work plan (one commit per step; stop after each step and show its check)

### Step 1: Schema for channels, connectors and facilities (`migrations/0002_channels.sql`)
- `channel_accounts` add: `channel_code TEXT` (unique index; backfill existing rows as `UPPER(platform)||'_'||id`), `source_code TEXT` (backfill from platform: `AMAZON_IN`, `FLIPKART`, `SHOPIFY`, `MEESHO`, `FIRSTCRY`), `category TEXT DEFAULT 'MARKETPLACE'` (Shopify → `WEBSTORE`), `default_location_id INTEGER REFERENCES locations(id)`, `auto_accept_preference TEXT DEFAULT 'MANUAL_VERIFICATION'` (CHECK in `MANUAL_VERIFICATION`, `ACCEPT_ORDER_BY_INVENTORY`, `AUTO_ACCEPT_REJECT_ORDERS`), `setup_completed_at TEXT` (backfill = `created_at` when `health_status='healthy'`).
- New `channel_connectors` (CHANNELS_SPEC §6): `id, channel_account_id, connector_code, position, status, config_json, secrets_ciphertext BLOB, secrets_iv BLOB, secrets_key_version INTEGER, last_verified_at, last_error, detected_json, updated_by, updated_at`, unique `(channel_account_id, connector_code)`.
- New `channel_location_map (channel_account_id, channel_location_id TEXT, location_id INTEGER)`, unique `(channel_account_id, channel_location_id)`.
- New `channel_health_checks (id, channel_account_id, check_code, ok, message, checked_at)`.
- New `channel_sync_stats (channel_account_id, period TEXT 'YYYY-MM', revenue_paise, orders_pulled, orders_completed, orders_failed, last_order_sync_at, last_catalog_sync_at, products_on_channel, products_mapped, products_unmapped)`, PK `(channel_account_id, period)`.
- `locations` add: `code TEXT` (unique; backfill the seeded rows: Lucknow Warehouse → `LKO-WH`, Amazon FBA → `AMZ-FBA`, In Transit → `IN-TRANSIT`, Damaged → `DAMAGED`, B2B Consignment → `B2B`), `address_json`, `state`, `gstin`, `pincode`, `phone`, `enabled INTEGER DEFAULT 1`.
- `import_runs` add: `option TEXT DEFAULT 'UPSERT'` (`CREATE`/`UPDATE`/`UPSERT`), `error_r2_key TEXT`.
- Seed permissions if new ones are needed (`channels.manage` can reuse `integrations.manage`).
- **Check:** `npm run db:migrate:local` on a DB that already has data succeeds; existing accounts show a `channel_code` and `source_code`; all tests pass.

### Step 2: Encrypted credential backend (`integrations/secrets.ts`)
- Add `lib/crypto.ts` helpers: `encryptJson(keyB64, obj) → {ciphertext, iv, version}` and `decryptJson(…)` (AES-GCM, random 12-byte IV, key from `CHANNEL_SECRETS_KEY`, `key_version` stored).
- Make credential reads async: `getCredential(env, accountId, key)` and `getCredentials(env, accountId)`. Order: D1 (`channel_connectors.secrets_*`) → Worker secret → undefined. Update every caller of `readSecret`/`hasSecret` (`integrations/health.ts`, `integrations/amazon.ts`, `integrations/flipkart.ts`, and `publicAccount` in `routes/integrations.ts`), and make `publicAccount` async.
- `storeCredentials(env, accountId, connectorCode, values)`: merges with existing values; an empty field keeps the old value.
- `SECRETS_BACKEND` default becomes `d1` in `wrangler.jsonc`; add `CHANNEL_SECRETS_KEY` to `.dev.vars.example` (with a command to generate it: `openssl rand -base64 32`).
- A `scripts/rotate-channel-key.mjs` note in README (re-encrypt with a new key version).
- **Check:** unit tests for the encrypt/decrypt round trip, tampered ciphertext rejected, wrong key rejected, empty field keeps the old value; no API response, log or audit row contains a secret value (add a test that greps responses for the typed value).

### Step 3: Source registry + connector engine (server)
- `src/shared/sources.ts` built **on top of** `PLATFORM_DEFS` (reuse their instructions, fields and verify logic): `AMAZON_IN`, `FLIPKART`, `SHOPIFY`, `MEESHO`, `FIRSTCRY` (+ system rows `CUSTOM`, `KITTING_INTERNAL`). Each source has `category`, `badge {shortCode, bg, fg}`, `defaultChannelCode`, ordered `connectors[]` (CHANNELS_SPEC §5 adjusted by Decision 2) and `settingsSchema` for the detail sub-tabs.
- Connector definitions:
  - AMAZON_IN: `AMAZON_SPAPI` (LWA client id/secret, refresh token, merchant id; verify = existing Amazon health check) → `AMAZON_FULFILLMENT` (fulfillment types handled, location → facility map, auto-accept preference, ship-from address name, pickup slot preference; verify = validation only) → `AMAZON_NOTIFICATIONS` (optional, skippable).
  - FLIPKART: `FLIPKART_API` (app id/secret, sandbox; verify = existing check) → `FLIPKART_LOCATIONS` (location map) → `FLIPKART_NOTIFICATIONS` (optional, skippable; "Waiting for first event").
  - SHOPIFY: `SHOPIFY_API` (existing fields + location id, prefix/suffix, email on cancel, tracking URL, order type, basic plan) → `SHOPIFY_WEBHOOKS` (skippable) → `AMAZON_MCF` (coming soon).
  - MEESHO / FIRSTCRY: `INTEGRATION_MODE` (api/bridge/import, using the existing tier availability) → the tier's connector → location map.
- State machine: `LOCKED → NOT_CONFIGURED → CONNECTING → CONNECTED | FAILED`; `SKIPPED` only if `skippable`; connector N unlocks when N−1 is `CONNECTED` or `SKIPPED`. Setup is complete when every required connector is done → set `setup_completed_at`, enable the account (still in dry run), queue a first sync.
- Routes (keep the old `/api/integrations/*` routes working; add these and have the new UI use them): `GET /api/channel-sources`, `GET /api/channels`, `POST /api/channels`, `GET/PATCH /api/channels/:code`, `POST /api/channels/:code/connectors/:connector/{connect,skip,test}`, `POST /api/channels/:code/sync-now`, `GET/POST/PATCH /api/facilities`.
- `GET /api/channels` returns per row: badge, code, name, category, enabled, connector summary (✓ / ❗ + pending/failing connectors with last error), sync icons (order sync on, inventory sync on).
- **Check:** unit tests for the state machine (sequential unlock, skip rules, completion), connect with wrong credentials → FAILED with the adapter's message, reconfigure with a blank secret keeps the old one; a new Flipkart channel created through the API reaches "setup complete" with valid credentials.

### Step 4: Channel screens (web)
- Navigation: replace the "Integrations" nav entry with **Settings → Channels**, using a settings sidebar per CHANNELS_SPEC §4.1 (Channels, Channel Return Facility Mapping, Facilities working; Shipping Providers, Tax Class, Stock/Facility/Courier Allocation as "Coming soon"). Keep `/integrations` and `/integrations/:id` as redirects to the new pages.
- Pages: Channels list (§4.2), Add Channel gallery (§4.3), Add Channel wizard with connector cards (§4.4, §4.5), Channel detail (§4.6) with a left summary panel (reuse `OrderSyncCard`; add the catalog sync counts) and tabs **General Information | Connectors** with sub-tabs General Information, Order, Inventory, Reconciliation, Store, Channel Status. Move the existing account settings, dry-run switch and setup steps into these tabs; nothing is lost.
- Facilities list + edit page.
- Mobile: tables become cards under 640 px.
- **Check:** from an empty DB, an admin adds Flipkart through gallery → wizard → connectors, sees ❗ until it is connected, then ✓; disabled channels are hidden until "Show disabled channels"; a manager can view but not edit; existing demo data still loads.

### Step 5: Imports & Exports upgrade (keep the current mapping/preview flow)
- **Imports & Exports drawer** (CHANNELS_SPEC §4.7) opened from a header icon: Import | Export tabs listing `import_runs` (type, file, counts, time, **Download errors**), and a **New import** button → the existing Import page.
- On the Import page add: an **Import option** select (`Create New` / `Update Existing` / `Create New & Update Existing`) passed to the apply step (`CREATE` skips rows whose key exists, `UPDATE` skips rows whose key is missing, `UPSERT` = today's behaviour); a **Format** table (column, description, required) generated from `targets.ts`; **Download CSV format** (header row + one example row) per target; an **error CSV** written to R2 (`error_r2_key`) with the original columns plus an `error` column.
- Item Master: enforce Decision 7 for master SKUs. Accept `Length (mm)`, `Width (mm)`, `Height (mm)` headers as aliases and convert to cm; accept `Weight (gms)` as an alias of grams; accept `Product Code` and `Scan Identifier` as aliases of SKU and barcode.
- New import target **Facilities**.
- **Check:** a file with one master SKU `ABC 123` imports the other rows and the error CSV names that row with "Spaces not allowed in SKU"; `UPDATE` does not create new SKUs; the template download opens in Excel with the right headers.

### Step 6: External refs + KD order numbers (SPEC §5.6, INTEGER ids)
- `migrations/0003_external_refs.sql`: `external_refs (id, entity_type, entity_id INTEGER, system, account_id INTEGER, id_type, external_id TEXT, is_current INTEGER DEFAULT 1, valid_from, valid_to)`, partial unique index on `(system, account_id, id_type, external_id) WHERE is_current = 1`, index on `(entity_type, entity_id)`; `sequences (name, period, last_value, PRIMARY KEY (name, period))`; `orders` add `order_number TEXT` (unique) and `channel_order_number TEXT`.
- `orders/upsert.ts`: write external refs for order (`amazon_order_id` / `flipkart_order_id`), order items, and Flipkart shipments in the same batches; assign `KD-YYMM-#####` to new orders (sequence row update inside the same batch); keep the existing `UNIQUE (channel_account_id, channel_order_id)` as the fast path.
- Backfill existing orders (refs + numbers in `order_date` order).
- Orders page: show the KD number; search matches KD number, channel order id, AWB and any external ref.
- **Check:** syncing the same payload twice creates no duplicates; a re-split Flipkart shipment keeps the old ref with `is_current = 0`; numbers are sequential per month and never reused.

### Step 7: Finish Phase 2 (SPEC §27)
1. Shopify intake (polling + webhooks via the `SHOPIFY_WEBHOOKS` connector, HMAC verified), with `channel_order_number` = Shopify order name.
2. Meesho / FirstCry order import (import tier) through the existing import pipeline, as a new target "Channel orders" with saved mappings per source; imported orders go through `upsertOrders(…, 'import')`.
3. Listing sync into `channel_listings_cache` (Amazon merchant listings report, Flipkart listings, Shopify products) + the mapping suggestions screen uses it.
4. Push notifications where available (Flipkart notification service, Amazon `ORDER_CHANGE` via SQS when that connector is configured), with polling kept as the fallback.
- **Check:** SPEC §27 Phase 2 "Done when" holds for all five channels.

---

## 4. Rules for every step
- No write calls to any marketplace (approve, labels, cancel) until Phase 3 is explicitly started.
- Dry run stays on by default; nothing in these steps turns it off.
- Update `README.md` (status line, new env vars, new pages) and add tests in every step.
- Run `npm test` and `npm run typecheck` before each commit; both must pass.
- Ask before deleting or rewriting existing pages; move their content instead.
