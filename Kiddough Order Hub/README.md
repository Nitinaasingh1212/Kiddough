# KidDough Order Hub

Internal commerce operations platform: every sales channel, one place to approve and process orders.
The full specification is in [SPEC.md](SPEC.md). The build goes phase by phase (SPEC §27).

**Status: Phase 1 (Foundation) is built. Phase 2 is in progress: Amazon + Flipkart order intake is built**
(the unified Orders page, SKU-mapping flags and coverage, SLA banners). Still to come in Phase 2: Shopify intake, Meesho/FirstCry order import, listing sync, push notifications.

**Channels module** ([CHANNELS_SPEC.md](CHANNELS_SPEC.md), plan in [NEXT_STEPS.md](NEXT_STEPS.md)): Steps 1–2 are done.
`migrations/0002_channels.sql` adds channel codes, connectors, location → facility maps, health checks and sync stats.
Channel credentials saved from the UI are now stored **encrypted in D1** (see Channel credentials). The new Channels screens come in Steps 3–4.

## Stack

Cloudflare Workers + Hono · D1 · R2 · Cron Triggers · React + Vite 7 + Tailwind 4 (served as Worker static assets).

> Vite is pinned to 7 and wrangler to 4.170.0 on purpose. This Windows PC's Application Control policy blocks the
> native binaries of Vite 8 (rolldown) and of very new `workerd` builds. `ws` is overridden to a patched version.
> `npm audit` reports 0 vulnerabilities. Try newer versions once the policy allows them.

## Local setup

```bash
npm install                      # if npm asks, approve install scripts for esbuild and workerd
cp .dev.vars.example .dev.vars   # then set PIN_PEPPER (long random), SETUP_TOKEN and CHANNEL_SECRETS_KEY (openssl rand -base64 32)
npm run db:migrate:local         # creates the local D1 database
npm run dev -- --port 5180       # app + API on http://localhost:5180
```

Open the app. On an empty database, the login screen asks for the **setup token** (`SETUP_TOKEN`) and creates the first admin.
**Local testing:** in dev builds only, the login page keeps a saved login (`oh:devLogin` in localStorage, default
`Admin` / `1234`) and shows a one-click "Log in as Admin" button. Production builds never store a PIN.
After that, staff log in with **name + PIN**. Five wrong PINs lock the user for 15 minutes; an admin can unlock them in Users.

| Command | What it does |
|---|---|
| `npm test` | Unit tests (import parsing/validation, migrations applied to SQLite with existing data, credential encryption + "no secret leaves the server" route tests, PIN hashing, permissions, settings, platforms, order status mapping, Amazon/Flipkart normalizers and their HTTP calls against a mocked fetch) |
| `npm run smoke -- http://localhost:5180 <SETUP_TOKEN>` | Phase 1 acceptance checks against a running dev server (**creates test data**: use a fresh local DB) |
| `npm run typecheck` | TypeScript, worker + web |
| `npm run build` | Production build into `dist/` |

To reset local data, stop the dev server, delete `.wrangler/state`, then run `npm run db:migrate:local`.
After pulling a new migration, run `npm run db:migrate:local` again: migrations are additive and keep existing data.

## Deploy (Workers Paid plan)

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
- **Local demo data** (dev only): Orders → *Load demo orders* creates two **disabled** accounts (*Demo Amazon*, *Demo Flipkart*) and runs
  sample payloads through the real normalizers. *Remove demo* deletes them again. The endpoint refuses unless `APP_ENV=development`,
  so set `APP_ENV=production` before deploying.

To confirm with real accounts (the docs we could read did not settle these, and the code handles them defensively):
Flipkart payment-type field (until confirmed, payment may show "?"), whether Flipkart `priceComponents` are per unit or per line
(treated as per line), how Flipkart's `nextPageUrl` is called (GET), and the Flipkart sandbox host.

## Imports (Import page)

CSV/XLSX is parsed in the browser → column mapping (auto-suggested, then **remembered per type + source**) → server-side
preview with row-level errors → import (all rows, or valid rows only). The original file is kept in R2, and every run is logged.

- **Master SKUs (Stockroom sheet)**: one row per SKU. It can also carry a *kit components* cell
  (`LOCK-W-LOOSE x4 + LOCK-G-LOOSE x4`) and one *channel SKU* column per channel account, so the whole Stockroom sheet goes in at once.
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
src/web/                   React app
tests/                     vitest unit tests
scripts/smoke.mjs          Phase 1 acceptance checks
scripts/rotate-channel-key.mjs  new CHANNEL_SECRETS_KEY + rotation steps
```
