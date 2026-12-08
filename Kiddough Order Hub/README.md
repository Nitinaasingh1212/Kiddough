# KidDough Order Hub

Internal commerce operations platform: every sales channel, one place to approve and process orders.
The full specification is in [SPEC.md](SPEC.md). The build goes phase by phase (SPEC §27).

**Status: Phase 1 (Foundation) is built. Phase 2 is in progress: Amazon + Flipkart order intake is built**
(the unified Orders page, SKU-mapping flags and coverage, SLA banners). Still to come in Phase 2: Shopify intake, Meesho/FirstCry order import, listing sync, push notifications.

**Channels module** ([CHANNELS_SPEC.md](CHANNELS_SPEC.md), plan in [NEXT_STEPS.md](NEXT_STEPS.md)): Steps 1–2 are done.
`migrations/0002_channels.sql` adds channel codes, connectors, location → facility maps, health checks and sync stats.
Channel credentials saved from the UI are now stored **encrypted in D1** (see Channel credentials). The new Channels screens come in Steps 3–4.
**Hosting:** runs on Hostinger Node.js (see Deploy on Hostinger) as well as on Cloudflare. On Hostinger the database can be
the hosting's **MySQL/MariaDB** database (set `DB_HOST` …) or a SQLite file.

## Stack

Cloudflare Workers + Hono · D1 · R2 · Cron Triggers · React + Vite 7 + Tailwind 4 (served as Worker static assets).

> Vite is pinned to 7 and wrangler to 4.170.0 on purpose. This Windows PC's Application Control policy blocks the
> native binaries of Vite 8 (rolldown) and of very new `workerd` builds. `ws` is overridden to a patched version.
> `npm audit` reports 0 vulnerabilities. Try newer versions once the policy allows them.

## Local setup

```bash
npm install                      # if npm asks, approve install scripts for esbuild and workerd
cp .dev.vars.example .dev.vars   # then set DB_* (Hostinger MySQL), PIN_PEPPER, SETUP_TOKEN and CHANNEL_SECRETS_KEY
npm run dev                      # builds, then serves app + API on http://localhost:3000 (PORT in .dev.vars)
# A file named .env (same keys) is read too; both are git-ignored.
```

**All data is stored in the Hostinger MySQL database**, also when running on your computer: `npm run dev` reads `DB_*`
from `.dev.vars` and refuses to start without them (allow your IP in hPanel → Databases → *Remote MySQL* and use the
`srvNNNN.hstgr.io` host). Uploaded import files are kept in `DATA_DIR`. `npm run dev:d1` is the old Cloudflare/D1 dev server
with a local database (developers only); `npm run db:copy-to-mysql` moves such local data into MySQL once.

Open the app. On an empty database, the login screen asks for the **setup token** (`SETUP_TOKEN`) and creates the first admin.
**Local testing:** in dev builds only, the login page keeps a saved login (`oh:devLogin` in localStorage, default
`Admin` / `1234`) and shows a one-click "Log in as Admin" button. Production builds never store a PIN.
After that, staff log in with **name + PIN**. Five wrong PINs lock the user for 15 minutes; an admin can unlock them in Users.

| Command | What it does |
|---|---|
| `npm test` | Unit tests (import parsing/validation, migrations applied to SQLite with existing data, credential encryption + "no secret leaves the server" route tests, PIN hashing, permissions, settings, platforms, order status mapping, Amazon/Flipkart normalizers and their HTTP calls against a mocked fetch, the SQLite → MySQL translator) |
| `TEST_MYSQL_URLS=… npm test` | Also runs the whole API on MySQL/MariaDB and compares every answer with SQLite (see the top of `tests/node-mysql.test.ts` for the Docker commands) |
| `npm run smoke -- http://localhost:5180 <SETUP_TOKEN>` | Phase 1 acceptance checks against a running dev server (**creates test data**: use a fresh local DB) |
| `npm run typecheck` | TypeScript, worker + web |
| `npm run build` | Production build into `dist/` |

To reset local data, stop the dev server, delete `.wrangler/state`, then run `npm run db:migrate:local`.
After pulling a new migration, run `npm run db:migrate:local` again: migrations are additive and keep existing data.

## Deploy on Hostinger (Node.js hosting)

Order Hub also runs as a plain Node.js app (NEXT_STEPS Decisions 8 and 9). The same code serves the API and the web app;
D1 becomes the hosting's **MySQL/MariaDB database** (required; a SQLite file only with `DB_DRIVER=sqlite`), R2 a folder,
and the cron schedules run inside the app.

**Needs:** a Hostinger plan with Node.js apps, Node **22.13 or newer** (22.x or 24.x).

1. **Build the upload package** on this PC:
   ```bash
   npm run package:hostinger      # → hostinger-deploy/ and hostinger-deploy.zip
   ```
   It contains `server.mjs` (the whole app in one file), `client/` (the web app) and `package.json`.
   No `npm install` is needed on the server.
2. **hPanel → Websites → add a Node.js app** for your domain or subdomain (e.g. `hub.kiddough.in`) and upload
   `hostinger-deploy.zip`. Settings: Node version 22.x/24.x · entry file `server.mjs` (start command `npm start`) ·
   no build command.
3. **Environment variables** (Node.js app settings), or a `.env` file inside `DATA_DIR`:

   | Variable | Value |
   |---|---|
   | `PIN_PEPPER` | long random text, **at least 16 characters**. Never change it later (all PINs would stop working) |
   | `SETUP_TOKEN` | one-time password to create the first admin |
   | `CHANNEL_SECRETS_KEY` | `openssl rand -base64 32`. Keep a copy: without it saved channel credentials are lost |
   | `CRON_SECRET` | long random text, for the cron URL below |
   | `DATA_DIR` | a folder **outside** the app folder, e.g. `/home/<your-user>/order-hub-data` (default `~/order-hub-data`). Holds uploaded files (and the SQLite database if MySQL is not used) |
   | `DB_HOST` | MySQL host from hPanel → Databases. Try `localhost` first; if the app cannot connect, use the host shown there (e.g. `srvNNNN.hstgr.io`) |
   | `DB_PORT` | `3306` |
   | `DB_NAME` | full name with the prefix, e.g. `u123456789_Order_Hub` |
   | `DB_USER` | full user name with the prefix, e.g. `u123456789_KidoughOrder` |
   | `DB_PASSWORD` | the database user's password (use a long generated one) |
   | `DB_SSL` | optional: `1` to encrypt the connection (only needed for a remote MySQL 8 server) |

   With the four `DB_*` values set, the app uses MySQL: it creates all tables itself on the first start (the database
   must be empty) and records applied migrations in `d1_migrations`. Without them the app refuses to start (`DB_DRIVER=sqlite` explicitly selects a SQLite file in `DATA_DIR`).
   `DATABASE_URL=mysql://user:password@host:3306/name` works too (URL-encode special characters in the password).

   **Moving existing data into MySQL** (e.g. the orders already synced on your computer): run on your computer
   ```
   DB_HOST=srvNNNN.hstgr.io DB_NAME=u123_Order_Hub DB_USER=u123_User DB_PASSWORD=... npm run db:copy-to-mysql
   ```
   (PowerShell: set `$env:DB_HOST=...` etc. first). First allow your IP in hPanel → Databases → *Remote MySQL*.
   It creates the tables, then copies every table from the local database (`.wrangler/state/...`, or `--from <file>`)
   in one transaction; it refuses if the MySQL database already has users or orders (`--replace` overwrites).
   Sessions are not copied (log in again). Use the **same `CHANNEL_SECRETS_KEY`** on the server as in `.dev.vars`,
   otherwise the copied channel credentials cannot be decrypted. Remove the Remote MySQL IP afterwards.

   `PORT` is set by Hostinger. `APP_ENV` defaults to `production`, `SECRETS_BACKEND` to `d1`.
4. **Start the app** and open your domain. The login screen asks for the setup token → create the admin.
5. **Cron jobs** (hPanel → Advanced → Cron Jobs). The app runs its schedules itself every minute, but shared hosting
   can pause idle apps, so also add these; each schedule slot runs only once, whoever triggers it:
   ```
   */10 * * * *   curl -fsS -H "x-cron-secret: <CRON_SECRET>" "https://<your-domain>/internal/cron?job=sync"
   30 3 * * *     curl -fsS -H "x-cron-secret: <CRON_SECRET>" "https://<your-domain>/internal/cron?job=daily"
   ```
   `daily` = health check of every channel + a database backup (03:30 UTC = 09:00 IST; check the server's time zone).
6. **Updates:** run `npm run package:hostinger` again and upload the new zip. Data in `DATA_DIR` is untouched; new
   migrations run automatically at start, after a backup.

**With MySQL:** Hostinger backs the database up daily (hPanel → Databases / Backups); phpMyAdmin shows the tables.
MySQL cannot undo a half-applied schema change, so before an update that adds a migration, take a backup in hPanel.
The app then keeps only uploaded files in `DATA_DIR/files/`. A database user with "Full access" is needed (tables are
created by the app). Times are stored as UTC text, money as integer paise, exactly as on SQLite.

**Data folder (SQLite):** `order-hub.sqlite` (the database), `files/` (uploads, later labels/invoices), `backups/` (the last 7:
daily + before each migration). Download a backup now and then. To restore: stop the app, replace `order-hub.sqlite`
with a backup copy, start it.

Locally, `npm run build:node` then `npm start` runs the same server (data in `~/order-hub-data` unless `DATA_DIR` is set).

## Deploy on Cloudflare (Workers Paid plan)

```bash
npx wrangler d1 create order-hub         # put the printed database_id into wrangler.jsonc
npx wrangler r2 bucket create order-hub-files
npx wrangler secret put PIN_PEPPER
npx wrangler secret put SETUP_TOKEN
npx wrangler secret put CHANNEL_SECRETS_KEY   # openssl rand -base64 32; keep a copy in your password manager
npm run db:migrate:remote
npm run deploy
```

Change `APP_ENV` in `wrangler.jsonc` `vars` to `production` for the deployed Worker.

## Channel credentials

Credentials are never sent to the browser, logged or written to the audit log (only the field names are).
Integrations → Add account explains the steps for each platform. When reading a credential, Order Hub uses the value
stored in D1 first, then the Worker secret `CH_<accountId>_<FIELD>`, so accounts set up with Worker secrets keep working.
`SECRETS_BACKEND` (in `wrangler.jsonc` `vars`) decides where **Save credentials** puts new values:

- **`d1`** (default): an admin types the credentials on the account page; they are stored AES-256-GCM encrypted in
  `channel_connectors` with the master key `CHANNEL_SECRETS_KEY` (a Worker secret, 32 random bytes, base64:
  `openssl rand -base64 32`). Each save uses a fresh IV, and the ciphertext is tied to its account and connector, so a row
  copied elsewhere will not decrypt. A blank field keeps the current value. Error messages from the channel APIs are
  scrubbed of credential values before they are shown or stored. **If the key is lost, the saved credentials cannot be
  recovered**: set a new key and re-enter them.
- **`manual`**: the account page lists the `npx wrangler secret put CH_…` commands to run.
  For local dev, add the same names to `.dev.vars` and restart. You can **test typed credentials before storing them**.
- **`cloudflare`**: an admin saves credentials from the UI, and the Worker writes them through the Cloudflare API.
  This needs the `CF_API_TOKEN` (Workers Scripts: Edit), `CF_ACCOUNT_ID` and `CF_WORKER_NAME` secrets.
  It is convenient, but a token that can edit the Worker then lives inside the Worker, so decide deliberately.

**Rotating the key** (`d1` backend): run `node scripts/rotate-channel-key.mjs <current version>`. It prints a new key and
the steps: keep the old key as `CHANNEL_SECRETS_KEY_V<old>`, install the new `CHANNEL_SECRETS_KEY`, bump
`CHANNEL_SECRETS_KEY_VERSION`, deploy, then call `POST /api/integrations/secrets/rotate` as an admin (re-encrypts every
row inside the Worker; safe to re-run) and finally delete the old key.

What "Test connection" checks (read-only, safe in dry run):

| Platform | Check |
|---|---|
| Amazon (SP-API) | LWA refresh-token exchange → `GET /sellers/v1/marketplaceParticipations` on the EU endpoint; confirms Amazon.in `A21TJRUUN4KGV`; warns 14 days before the authorization renewal date |
| Flipkart | OAuth client-credentials token (`sandbox` setting switches to the sandbox host) |
| Shopify | Admin API token **or** Client ID + secret (client-credentials grant for Dev Dashboard apps) → GraphQL `shop { name }` |
| Meesho / FirstCry | Import tier: always healthy. API tier: unavailable until partner docs arrive. Bridge: Phase 4 |

A health check runs for every enabled account daily at 09:00 IST (cron `30 3 * * *`).
A failing account shows a red banner on every page, and admins are notified.

## Home dashboard

Like Seller Central's Manage Orders: one box per channel and fulfilment type (Amazon Easy Ship, Self Ship, FBA, later
Flipkart) with **Pending** (payment not confirmed yet), **Unshipped**, **Cancelled** and **Sent** in the last 7 days,
plus **late**, **ship by today** and **ship by tomorrow** (IST). Every number opens exactly those orders on the Orders
page. FBA is shown for information only (Amazon ships it). Below: listings that need a fix (and a red banner for
suppressed listings), returns in the last 30 days, open issues (and how many are due) and failing integrations.

## Orders (Phase 2: read-only intake)

Every **enabled API-tier** Amazon or Flipkart account is synced **every 10 minutes** (cron `*/10`), or with **Sync now** on the
Orders page or the account page. The sync only *reads* from the channels, so it works with dry run on; nothing is written to any channel.

| Channel | What is called (verified against the official docs) |
|---|---|
| Amazon | Orders API **v2026-01-01** `GET /orders/2026-01-01/orders` (searchOrders) with `lastUpdatedAfter` + a stored cursor, `includedData=FULFILLMENT,PROCEEDS,PAYMENT` (+ `BUYER,RECIPIENT` once the account's *Buyer name/address access* is ticked). At most 3 pages (300 orders) per run, because searchOrders refills slowly (0.0056 req/s); a backlog continues on the next run. First sync looks back `integrations.initial_sync_days` (Settings, default 7). |
| Flipkart | `POST /sellers/v3/shipments/filter/` for all open (preDispatch) shipments, held and not held, then `GET /sellers/v3/shipments/{ids}` (25 per call) for new shipments (address) and for shipments that left the open list (shipped/cancelled). Shipments are grouped into one order per Flipkart order id. |

- Statuses are mapped per platform into the SPEC 18 statuses ([src/worker/orders/status.ts](src/worker/orders/status.ts)); the raw channel status is always shown too. An order never moves backwards; channel cancellations always apply.
- **SKU not mapped**: an order line whose channel SKU has no `channel_listings` mapping is flagged red and counted as blocked. Map it inline (Orders → *Map*) or on **Orders → SKU mapping**, which shows coverage % per channel and exact-match suggestions (same SKU or barcode). A mapping applies to all existing unmapped lines and all future orders.
- Banners: orders past dispatch-by (red), due within `ops.due_soon_hours` (red), failing order sync (red). FBA orders are excluded.
- `channel_accounts.last_sync_status` is `ok`, `running`, `not_configured` (credentials missing, no banner) or `error: …`.
- There is no demo data: only orders fetched from the connected accounts are stored and shown. Sample payloads used by the tests live in `tests/fixtures/`.
- Amazon *Test connection* calls the Sellers API; if the app lacks that role (403) it checks the Orders API instead, which is all order intake needs.

To confirm with real accounts (the docs we could read did not settle these, and the code handles them defensively):
Flipkart payment-type field (until confirmed, payment may show "?"), whether Flipkart `priceComponents` are per unit or per line
(treated as per line), how Flipkart's `nextPageUrl` is called (GET), and the Flipkart sandbox host.

## Listings (Listings page)

Everything you have listed on Amazon.in: SKU, ASIN (links to amazon.in), title, image, **status** (Buyable / Not buyable /
**Suppressed**), self-ship or FBA, price, stock, and the **problems Amazon reports** for each listing (errors and warnings,
with the field, e.g. missing brand). Filters: with issues, errors, suppressed, not buyable, **not mapped**. A listing
that is not mapped to a master SKU has a **Map** button with a suggestion (same SKU code, or the same ignoring case,
spaces and `- _ / .`). Suppressed listings show a red banner.

The snapshot is refreshed **daily at 09:00 IST** and with **Sync listings now** (read-only, also in dry run). It uses the
SP-API Listings Items API (`searchListingsItems`), which needs the **Product Listing** role on the app (Seller Central →
Develop Apps → Edit App → add the role, then authorize the app again and paste the new refresh token on the account).
Without the role the sync fails with that message and the previous snapshot stays. The account needs its **Seller ID
(Merchant Token)** set. Flipkart and Shopify listings come later.

## Order page

Click an order id to see it like Seller Central's Order details: **Order summary** (ship by, deliver by, purchase date,
shipping service, fulfilment, sales channel, payment), **Sales proceeds** (items total, tax, grand total), **Order
contents** (per item: Sent / Unshipped, product title linking to amazon.in, ASIN, SKU, master SKU, condition, order item
ID, qty, unit price, item subtotal / tax / total) and **Packages** (ship date, carrier, shipping service, tracking ID,
package status). **Refresh from Amazon** re-reads the order (read-only); orders stored before package details were
requested load them automatically the first time they are opened. Buyer name, full address and phone appear only after
Amazon grants the restricted Direct-to-Consumer Shipping role.

## Approving orders (Orders page)

Tick orders in **Pending approval** (or the box in the header for the whole page) → **Approve selected**. Order Hub first
checks every order and shows the result before anything changes:
- **Will be approved** → moves to *In progress* (approved by you, with time).
- **Goes on hold** (with the reason) → *On hold*: SKU not mapped, COD above the limit, COD to a blocked pincode / phone,
  possible duplicate (same phone + product within 24 h). Each check can be switched off and the COD limit set under
  Settings → Approval.
- **Left as is**: FBA (Amazon ships it), Amazon *Pending* (payment not confirmed yet; it becomes Unshipped on its own),
  already approved / shipped / cancelled.
Past dispatch-by is a warning, not a hold. On the order page: **Approve**, **Put on hold** (reason required), **Release
hold** (note required) and **Undo approval**. Every change is in the order history and the audit log; each bulk approval
is one job.

Approving changes **Order Hub only**. The channel step after it (Amazon Easy Ship pickup slot + label, courier AWB for
Self Ship, Flipkart label) is listed per order but not sent yet; it comes next, starting in dry run.

## Returns (Returns page)

Returns Amazon reports for your orders, last 30 days: **self-ship** returns (coming back to you: reason, Amazon status,
return tracking id, refund) and **FBA** returns (back to Amazon's warehouse: condition/disposition, customer comment).
Each return links to its order; the order moves to *Return requested* (self-ship) or *Returned* (FBA) and the order page
shows a Returns card. Filters: self-ship, FBA, order not in hub; search by order id, SKU, reason or tracking id. **Raise
issue / claim** opens an Issue on the order (use it for SAFE-T or reimbursement claims and keep the case id there).

Refreshed **daily at 09:00 IST** and with **Sync returns now** (read-only). It uses the SP-API Reports API, which needs
the **Amazon Fulfillment** role (FBA returns) and **Inventory and Order Tracking** (self-ship returns) on the app. If Amazon
is still preparing a report the sync says so; press the button again a minute later. The report columns are matched by
name; if Amazon's layout differs the sync fails with the column names it saw (send them over so the mapping can be fixed).

## Reports (Reports page)

The same reports as Seller Central → Inventory → Inventory reports, through the Amazon Reports API. Roles that see it:
admin, manager, accounts (`reports.view`).

- Tabs: **Inventory reports** (Inventory Report, All / Active / Inactive / Cancelled listings…), **Seller fulfilled reports**
  (All Orders by order date or last update, Seller Fulfilled Returns; pick a date range, up to 31 days) and **FBA inventory
  reports** (needs the *Amazon Fulfillment* role on the app; without it the tab says so).
- **Request** asks Amazon to prepare a report. It shows as *In queue* → *Done*, usually within 1–15 minutes; press **Refresh**.
- **Download CSV** saves the report as CSV (opens in Excel and Google Sheets); **.txt** gives Amazon's own tab-separated file. The list shows every report of the last 90 days,
  also ones requested in Seller Central or by the hub's own syncs.
- Requesting a report changes nothing on the Amazon account. Requests and downloads are written to the audit log.

### Google Sheet (FBA stock)

**Send to Google Sheet** (on an *FBA Inventory (Inventory Health)* report, FBA tab) does what used to be done by hand:
download the FBA report and paste it into the sheet's **Amazon FBA Report** tab. The sheet's own formulas then update
Amazon stock, and the reorder desk reads the same tab.

Set up once:

1. Google Sheet → Extensions → Apps Script. Add a file **HubSync** (Script) and paste [apps-script/HubSync.gs](apps-script/HubSync.gs).
2. In Code.gs, inside `doPost`, just above `else throw new Error('Unknown change ...`, add:
   `else if (body.action === 'amazonFbaReport') out = amazonFbaReport(ctx, body);`
3. Deploy → Manage deployments → edit → Version: **New version** → Deploy (the /exec link stays the same).
4. In the hub's `.env`: `SHEET_URL=` the /exec link, `SHEET_TOKEN=` the TOKEN from Apps Script → Project Settings →
   Script properties. Restart the hub. Never paste the token in chat or commit it.

Each send: refuses a report without snapshot-date / asin / units-shipped-t30 / units-shipped-t90; keeps the old tab in
**Amazon FBA Report (previous)**; replaces only the report's own columns (formula columns to the right, after a blank or a
non-Amazon header, stay); writes one line to **Desk log**; and is written to the hub's audit log.
Needs the *Amazon Fulfillment* role on the Amazon app (FBA reports).

## Issues / Tickets (Issues page)

Amazon and Flipkart have no API for seller-support cases, so the team raises the case on the seller panel and tracks it
here. **Issues → New issue**, or **Raise issue** on an order: title, category (order, shipment, return, payment,
listing, inventory, account), priority, marketplace **case id**, owner, **follow-up date** and notes. Status: Open →
Waiting on marketplace / Waiting on us → Resolved / Closed; every change is written to the issue's timeline and the audit
log. Active issues whose follow-up date has passed show an amber banner. Links open the Seller Central case log
(`sellercentral.amazon.in/cu/case-dashboard`). Permissions: admin and manager raise and edit (`issues.manage`), packers
can view (`issues.view`).

## Imports (Import page)

CSV/XLSX is parsed in the browser → column mapping (auto-suggested, then **remembered per type + source**) → server-side
preview with row-level errors → import (all rows, or valid rows only). The original file is kept in R2, and every run is logged.

- **Master SKUs (Stockroom sheet)**: one row per SKU. It can also carry a *kit components* cell
  (`LOCK-W-LOOSE x4 + LOCK-G-LOOSE x4`) and one *channel SKU* column per channel account, so the whole Stockroom sheet goes in at once.
  The Unicommerce *Item Master* export maps itself: `Product Code` → SKU, `Scan Identifier`/`ean` → barcode, `Length/Width/height (mm)` are
  converted to cm (0 = not measured, left empty), `Weight (gms)` → grams, `Enabled` → active. Master SKUs follow Decision 7: no spaces, only
  letters, digits and `- _ / .` (the sheet's instruction row fails with "Spaces not allowed in SKU" and is skipped).
  Add the channel accounts first so their columns can be mapped. Empty cells leave existing values unchanged.
- **Kit / BOM components**: long format (kit, component, qty). Replaces the component list of each kit in the file.
- **Channel SKU mapping**: account (name, platform or a fixed account), channel SKU, master SKU, units per listing, buffer, max.

`samples/stockroom-sample.csv` is a small example with loose pieces, packs of 10/6, a mixed pack and a spare part.

## Safety defaults

- Every channel account starts in **dry run**. Turning it off takes an admin, a successful connection test and a typed
  confirmation (`LIVE <account name>`), and it is audit-logged. In Phase 1 nothing writes to any channel anyway.
- Bridge-tier accounts start **disabled** and can only be enabled once a written-approval reference is recorded (SPEC 8.1).
- **Global kill switch** in Settings → Safety.
- Permissions are enforced on the server (`roles_permissions`). Every change goes to `audit_log`.
- CSRF: every state-changing API call needs the `x-oh-client: 1` header, and the session cookie is HTTP-only + SameSite=Lax.

## Layout

```
migrations/0001_init.sql   full D1 schema (SPEC §16) + seed roles/locations
migrations/0002_channels.sql channel codes/sources, connectors, location map, health checks, sync stats, facility columns on locations
src/shared/                platform definitions, settings schema (used by worker and web)
src/worker/                Hono API: auth, users, settings, catalog, import, integrations, alerts, audit
src/worker/integrations/   adapter contracts (SPEC 5.1), secrets backend, health checks, Amazon + Flipkart order adapters
src/worker/orders/         status mapping, idempotent order upsert, sync engine
src/node/                  Node.js host (Hostinger): SQLite D1 adapter, file storage, migrations, cron, server entry
src/web/                   React app
tests/                     vitest unit tests
scripts/smoke.mjs          Phase 1 acceptance checks
scripts/rotate-channel-key.mjs  new CHANNEL_SECRETS_KEY + rotation steps
scripts/build-node.mjs     bundles src/node/server.ts → dist/node/server.mjs
scripts/package-hostinger.mjs  builds hostinger-deploy/ + .zip
```
