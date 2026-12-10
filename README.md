# KidDough reorder desk

A website for the person who places supplier orders. Every morning it shows what to order from each supplier, why, and when stock runs out. She approves, changes or skips each line, and the approved lines become an order mail draft. Two more screens track open orders and match supplier mails to them.

It reads the Google Sheet the on-ground team keeps, and writes the desk's order updates back to it. The site is plain HTML, CSS and JavaScript with no build step, served by a small Cloudflare Worker.

## Files

| File | What it does |
|---|---|
| `public/index.html` | The page shell: top bar, tabs, dialog. |
| `public/css/styles.css` | All styling. Colours are at the top (`--kraft`, `--sea`, …). |
| `public/js/config.js` | Which mode the site runs in. The only file you edit to switch. |
| `public/js/engine.js` | The reorder calculation. Runs in the browser and in Node, so a server can send the daily email with the same numbers. |
| `public/js/api.js` | The only place that talks to a server: sample data, the sheet through the Worker, or a future API. |
| `public/js/sheet.js` | Turns the rows from the Google Sheet into stock, sales and open orders. |
| `public/js/app.js` | The screens and their buttons. |
| `public/js/build.js` | The Build order screen: PO and suggested PI from the approved quantities. |
| `public/js/neworder.js` | **New order from a PI** (Open orders) and **Add a product** (Products and rules). |
| `public/js/catalogue.js` | Each supplier's PI lines (carton size, CBM, price, pieces per pack), made by `tools/make_catalogue.py`. |
| `public/js/xlsxfill.js` | Fills the supplier's own .xlsx in the browser without changing anything else in it. Uses `public/vendor/jszip.min.js`. |
| `public/templates/jenny-pi.xlsx` | Jenny's PI file, used for both the PO and the suggested PI. |
| `public/js/data.js` | Products, suppliers, rules, order stages and sample mails, built from her inventory sheet on 1 Dec 2026. |
| `mail-pipeline/` | Reads the ops mailbox (read-only), sorts the mails, updates orders from them, and turns replies into Gmail drafts. See its README. |
| `tools/` | `make_catalogue.py` (PI file → catalogue), `import_catalogue.py` (catalogue → the sheet's Supplier catalogue tab). |
| `worker/index.js` | The Cloudflare Worker: serves `public/`, reads and writes the sheet, keeps the sheet's token secret, and checks who is signed in. |
| `wrangler.jsonc` | Cloudflare's settings for the Worker. Cloudflare reads it on every push to `main`. |
| `apps-script/Code.gs` | The script inside the Google Sheet: hands the numbers to the Worker and makes the changes it is sent. |

## Try it

Sample mode needs nothing: set `mode: 'sample'` in `public/js/config.js`, then serve the folder:

```
cd public && python3 -m http.server 8000      # then open http://localhost:8000
```

To run the Worker on your laptop as it runs on Cloudflare, create `.dev.vars` next to `wrangler.jsonc` with `SHEET_URL=…`, `SHEET_TOKEN=…` and `DESK_USERS=name:password`, then run `npx wrangler dev` and sign in. `.dev.vars` is git-ignored; keep it that way.

## Screens

1. **Today's order list** (`#/reorder`): products grouped by supplier, most urgent first. Each line has a timeline bar:
   - kraft brown: stock on hand
   - blue: shipments already ordered, placed at their arrival date
   - red hatching: no stock
   - green stripes: this order, if approved
   - black line: where an order placed today would land

   She can approve a line, change the quantity (a reason is required), or skip it (also with a reason). "Approve all" covers every unchanged line for that supplier. Supplier headers can be collapsed to move through the list, and "Clear approved" removes all approvals for one supplier after confirmation. "Create order draft" opens the mail to the supplier, with the China packing checklist included.
2. **Open orders** (`#/orders`): every supplier order with its stage (PI confirmed → … → In Lucknow), the documents received, the next step, and the expected arrival date. The arrival dates set where shipments sit on the order list bars.
3. **Mails** (`#/mail`): three columns.
   - Left: mail types (supplier orders, shipping and customs, payments, warehouse, delivery issues, return authorisation), with counts still to handle.
   - Middle: mails filed under the number they mention: PI or invoice number, AWB, or Amazon order ID. Mails with no number, or a new PI number, sit at the top.
   - Right: the selected mail, what was found in it, and the record it links to.

   Each finding is a proposal she accepts or rejects: a new stage, an arrival date, a tracking note, a document received, PI quantities, a new order, or an RTO status. It is tagged "Found by rule" or "Read by AI". Accepting one updates the linked order, and the order list recalculates at once.

   With the mail pipeline running, these are the real ops mailbox. Four views: **Needs you** (suggestions to accept, mails to link), **Updated by mail** (an order moved on by itself from a forwarder's mail), **Filed / handled**, and **All**; plus filters by sender and by date. Every mail starts with one line saying what, if anything, to do. **Reply** saves a reply as a Gmail draft in the same thread; she sends it from Gmail.
4. **Build order** (`#/build`): one row per line of the supplier's PI. PO qty starts from what was approved on Today's order list (in our packs); PI qty is in the PI's units (pieces for bulk items), rounded up to full cartons, and can be changed. A meter compares total CBM with the container target (Jenny: 30 ± 1) and lists what to add (soonest to run out first) or cut (most stock left first). **Download PO** and **Download suggested PI** fill Jenny's own file: her pictures, formulas, totals and stamp stay; the quantity, number, date and two corrected ASINs are filled in, and the total now includes the last row. **Save draft** keeps it in the sheet's PO builds tab, so PO, suggested PI and the confirmed PI can be compared.
5. **Products and rules** (`#/settings`): supplier lead times and targets, per-product overrides, temporary demand changes, and file uploads. **Order folders in Google Drive**: each China supplier's folder in Direct imports (paste its link and press Save; the four known ones are filled in as suggestions). **Add a product** adds a row at the end of the supplier's rows in Final Manage Inventory (and its sales copy), with the row above's formulas, plus a row in **Desk products** with its pack size and price.

**New order from a PI** (Open orders): first make the order's folder in Google Drive yourself (Direct imports → the supplier's folder → your folder for this order, named as you always do). Then pick the supplier, upload the confirmed PI (.xlsx) and pick that folder, or paste its link (works even before the supplier's Direct imports folder is set; the folder it sits in can then be remembered as hers). If the PI's company name is another supplier's, the panel says so and offers to read it as hers. New products without an ASIN can get a temporary ID (TMP-SARAH-1…), to be replaced by the real ASIN in column B later (the one named for the next order, like "26th", is picked for you; the order number is taken from the folder's name). The PI number, PI date and PI total (the PI's Total row, checked against its lines) are read from the file; **Expected in Lucknow** is the PI date plus the supplier's lead time. The quantities, and each line's qty per carton, CBM per carton and price are read from the file by its header row, so Jenny's, Sarah's and May's layouts all work, with or without an ASIN column. Lines are matched to her catalogue by item text (allowing small differences such as "bedrail grey" / "grey bed rail"), then by ASIN. Lines new on the PI can be ticked to be added as products. **Create order** then: adds the ticked products, puts the PI's carton sizes, CBM and prices on her Build order lines (the **Supplier catalogue** tab; a new product gets a line from row 900, counted in Build order but left out of the downloads), creates the order like an accepted PI mail (linked to the folder, with the PI date and total), and adds the PI file to the folder.

**No free order column**: each supplier has four order columns (J:M) in Final Manage Inventory. When all four hold open orders, New order still makes the order: its quantities go to the **Desk order lines** tab (rows are only added; the newest row of an item counts) and count on the order list as usual; order tracking gets the line as always. When one of her orders arrives, **Put in an order column** on the order card writes them into the freed column (only into an empty one). No column is ever added to her sheet.

**The order's folder**: each order card has **Open folder** and **Show its files**. An order made before this (or without a folder) has **Link folder**: pick its folder from the supplier's folders (the one named for the order is suggested; check it). **Update PI / PL** adds the uploaded file to the folder, and Update PI also updates the PI total. The mail computer (`sync.py`) adds the attachments of every mail filed under an order to its folder, except small pictures (logos, signatures) and files the folder already has (same name and size). **The site and the mail computer only add files to Google Drive: they never make, rename, move or delete a folder or a file.**

**Request letters** (China orders): the PI amount is the PI's own total when it was read from the PI (else the order's quantities × her PI prices). Goods Description is always **Baby Products**. 1st letter: 30% of the PI total; pressing **Open HDFC form** records that advance on the order (Advance paid, and the date; correct them in Update status if needed). 2nd letter: the PI total as it is now less the advance actually paid. So a PI that changes before the 1st letter needs nothing special, and a PI that changes after it is settled in the 2nd letter (Update PI with the new PI updates the total; the dialog says when the total has changed since the advance).

**Sale history** (under "Why this number" on each line): Amazon's last 7 / 30 / 31 to 60 / 61 to 90 days from the FBA report, and other channels month by month from the Daily Open Sale tab. "Sale a month" itself uses the last 30 days only (Amazon + other channels, plus the sales buffer), or her estimate if that is higher.

## The calculation (js/engine.js)

For each product:

1. **Sale a month**: the higher of her estimate and the last 30 days (Amazon + other channels), plus 10%. Then any temporary change she sets, such as +20% until 31 Jan.
2. **Usable stock**: (Lucknow + Amazon) minus a 10% safety cut.
3. **On order**: every open order line for the product, each with its arrival date.
4. **Order quantity**: target months × sale a month − usable stock − on order. Never below 0. Rounded to the pack multiple and raised to any minimum.
5. **Status**:
   - "Will run out": stock runs out before an order placed today can land, or there is a gap before an ordered shipment arrives.
   - "Order now": total cover is below the target.
   - Otherwise "Enough stock", with the date the next order is due.

Lead time and target are set per supplier and can be overridden per product.

## Simulation website (Google Sheet)

The site reads the Google Sheet through the Worker every two minutes, so a change the ground team makes shows up on the site with no copying. When someone on the desk saves an order update on the site, it is written back to the sheet under their name.

| Comes from the Google Sheet | Still comes from `data.js` |
|---|---|
| Lucknow stock, Amazon stock, her estimate a month (Final Manage Inventory) | Products and their pack sizes, minimums and overrides |
| Quantities in the four order columns J to M (Final Manage Inventory) | Suppliers, lead times and targets |
| Last 30 days of sales (Copy of Final Manage Inventory, Amazon FBA Report) | Sample mails and returns |
| Sales trend (Amazon FBA Report, Daily Open Sale) | |
| Open orders' stage, expected date, next step, documents and notes (Desk orders tab) | |

Approvals on the order list and mail states still stay in each browser.

### What the website writes to the sheet

| On the website | In the Google Sheet |
|---|---|
| Accept a mail with a new PI (Mails) | The approved quantities go into a free order column (J to M) for that supplier, and its title becomes "order 26". A row "26th/JC20261201AN" is added to **order tracking**, and a row to **Desk orders**. |
| Update status, or accept a stage, date, document or note from a mail | A dated line is added to the order's Status cell in **order tracking**, for example "- 2 Dec: Stage: Booked. Expected in Lucknow 20 Jan (snuggles, website)". Her notes above it stay as they are. **Desk orders** gets the new stage and date. |
| Accept PI quantities from a mail | The quantities in that order's column, if the cells still hold what the website saw. |
| Mark arrived in Lucknow (Open orders) | She types what was counted. Each count is added to **Current in lko**, the order column is cleared, and the order moves to the archive tabs. |

Nothing is deleted. A finished order moves, unchanged, from **order tracking** to **order tracking archive**, and from **Desk orders** to **Desk orders archive**, with who archived it, when, and what was counted. Rows in the same order column that the website doesn't know about are left in place and named in the message, for the team to count by hand.

Safety checks:
- **One change at a time.** Writes take a lock, so two people can't write over each other.
- **Check before writing.** The website sends the values it saw. If the sheet changed in the meantime, nothing is written and the message says which cells changed. This is what stops an arrival being added twice when the ground team has already typed the new Lucknow total.
- **Rows are found by name, not position.** Items are matched by column C within the supplier's own rows, and orders by PI number or order number. Inserting or sorting rows is safe.
- **Formulas stay hers.** The script never writes to H, I or N.
- **Everything is logged.** Every changed cell goes to the **Desk log** tab: when, who, which cell, old value, new value. Google's File → Version history is a second safety net.

### Step 1: put the script in the sheet

1. Open the Google Sheet, then **Extensions → Apps Script**. Replace everything in Code.gs with `apps-script/Code.gs`.
2. **Project Settings** (gear icon) → **Script properties** → **Add script property**: `TOKEN` = a long random text, for example from `openssl rand -hex 24`. Keeping it there means pasting a newer Code.gs never resets it.
3. Save, choose `testFeed` in the toolbar and press **Run**. The log should say "OK:" with the number of rows it read.
4. The first time: **Deploy → New deployment → Web app**. Execute as: **Me**. Who has access: **Anyone**. Copy the web app URL (it ends in `/exec`).
   After that, to update it: **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**. The URL stays the same. Saving alone does not change the running copy.
5. **File → Settings → Time zone**: (GMT+05:30) India Standard Time, so dates in the notes are right.

The script adds four tabs the first time it needs them: Desk orders, Desk orders archive, order tracking archive and Desk log; and Desk products, Desk settings (the suppliers' Drive folders) and Order files (every file added to an order folder) once those are used.

Google Drive needs Drive access: the first time after pasting this version, Google asks to authorize again (Review permissions → the account → Allow). Deploy it from the account that is Editor on **Direct imports** (the ops mailbox account), with Execute as: **Me**, so the files are added as that account. It only reads folders and adds files; a folder must be a supplier folder saved on Products and rules, or directly inside one.

### Step 2: host it on Cloudflare

1. **Workers & Pages → Create → Import a repository**, and pick this repo. Cloudflare reads `wrangler.jsonc`, and every push to `main` redeploys. If a build fails, check **Settings → Build** has the deploy command `npx wrangler deploy`.
2. **Settings → Variables and Secrets**, add three of type **Secret**:
   - `SHEET_URL`: the web app URL from step 1
   - `SHEET_TOKEN`: the same text as `TOKEN` in the script properties
   - `DESK_USERS`: who may sign in, as `name:password`, several separated by commas (`anubhav:pw1, priya:pw2`). A password can't contain a comma.
3. **Domains** tab: turn on `workers.dev`. That address is the site.

Every page and every `/api` address needs a sign-in. Signing in keeps that browser signed in for 30 days; **Sign out** is in the top bar. Order updates are written to the sheet under the name used to sign in. To add a person, change a password, or lock someone out, edit `DESK_USERS`: changing a person's password signs them out everywhere.

Optional: Cloudflare Access can sign people in instead, or as well. Turn it on in the **Access** tab, then add `ACCESS_TEAM_DOMAIN` (for example `yourteam.cloudflareaccess.com`) and `ACCESS_AUD` (the Audience tag, under Zero Trust → Access → Applications) as secrets. The Worker only accepts Access sign-ins with both set, because it checks Cloudflare's signed token; the email header alone can be faked.

`public/js/config.js` stays as it is: `mode: 'sheet'`, `apiBase: '/api'`. Keep `asOf: '2026-12-01'` while running the Simulation tests, then set it to `null` to use today's date.

### Reading straight from the script (no Worker)

To try the files on a laptop without Cloudflare, set `apiBase: ''` and fill in `sheetUrl` and `sheetToken` in `config.js`. This only reads, and the token is visible to anyone who can open the page, so don't host it that way.

## Going live

1. Build the endpoints below on your server.
2. In `public/index.html`, uncomment the line `window.REORDER_API_BASE = 'https://…/api';`.
3. Remove `js/data.js` from `public/index.html`.

Cookies are sent with every request (`credentials: 'include'`), so a normal session login on the same domain works. The login screen itself is not part of this frontend.

### Endpoints

| Method and path | Body | Returns |
|---|---|---|
| `GET /reorder-data` | | Everything the screens need (shape below) |
| `POST /decisions` | `{ productId, supplier, action: "approved" \| "skipped" \| "undo", qty, suggested, reason, note, at }` | `{ ok }` |
| `POST /order-drafts` | `{ supplier, to, subject, body, lines: [{ productId, qty }] }` | `{ ok, id }`. Create a Gmail draft here; don't send it. |
| `PATCH /orders/:id` | any of `{ stage, eta, pending, docs, log, lines: [{ productId, qty }] }` | `{ ok }`. `lines` replaces that order's quantities. |
| `POST /orders` | `{ order: { id, supplier, no, ref, stage, eta, docs, pending, log }, lines: [{ productId, qty }] }` | `{ ok, id }`. Used when a new PI number arrives. |
| `PATCH /returns/:id` | `{ status, comment }` | `{ ok }` |
| `POST /mail-matches/:id` | `{ props: { [index]: "accepted" \| "rejected" }, done, ref?, proposals? }` | `{ ok }` |
| `PUT /settings` | `{ rules, suppliers, products }` | `{ ok }` |
| `POST /uploads/:sourceId` | multipart `file` (`amazon`, `lucknow` or `other`) | `{ ok, updated: "YYYY-MM-DD", rows }` |

Errors: reply with a non-2xx status and `{ "error": "plain sentence the user can act on" }`. The screen shows that sentence.

### Shape of `GET /reorder-data`

```js
{
  asOf: "2026-12-01",
  sources:   [{ id, name, updated, note }],
  rules:     { stockSafetyCut: 0.10, salesBuffer: 0.10, horizonMonths: 6 },
  stages:    { China: ["PI confirmed", …, "In Lucknow"], India: ["Order placed", "Dispatched", "In Lucknow"] },
  suppliers: [{ id, name, makes, origin: "China"|"India", leadMonths, targetMonths, email, nextOrderNo, note }],
  products:  [{ id, name, supplier, asin, code,
                manualMonthly, amazon30, other30,                  // sales
                trend: { amazonT30, amazonT90 }, otherTrend: { sep, nov },
                lucknow, amazon,                                     // stock counts
                onOrder: [{ order, qty }],                           // links to orders[].id
                priceUsd, roundTo, cartonQty, minQty, targetMonths,  // optional overrides
                override: { pct, until } | null, active }],
  orders:    [{ id, supplier, no, ref, stage, eta, docs: { insurance, hdfc, tlx, pl, boe, ewaybill }, pending, log: [], cartons, cbm }],
  mailCategories: [["supplier", "Supplier orders"], ["shipping", "Shipping and customs"], …],
  mails:     [{ id, category, from, subject, received, snippet, attachments: [],
                ref: { type: "order"|"newOrder"|"awb"|"amazonOrder"|null, value, link },  // link = orders[].id or returns[].id
                found: ["ETD 28 Nov", …],                                                   // words to highlight
                proposals: [{ kind: "stage"|"eta"|"log"|"doc"|"qty"|"newOrder"|"rto", by: "rule"|"ai", why, … }] }],
  returns:   [{ id, awb, courier, amazonOrder, status, comment }],
  checklist: ["thankyou card inside booklet", …],
  decisions: { [productId]: {…} },   // today's decisions so far
  mailState: { [mailId]: {…} }
}
```

## What the server needs to do

- **Imports.** Read the Amazon FBA inventory report (units-shipped-t30, available, fc-transfer, inbound-shipped), the Lucknow stock count, and other-channel sales.
- **Daily run, for example 9:00.** Build the data above, call `computeAll(data)` from `engine.js` in Node, and email her the lines with status `runout` or `order`, grouped by supplier, with a link to the site.
- **Mail matching, for example every 15 minutes.** Read new mails from Gmail and give each one a type based on its sender and Gmail label. Then find its reference with simple patterns:

  | Reference | Pattern |
  |---|---|
  | Jenny | `JC\d{6,8}(AN\|-\d+)?` |
  | May | `SH-JL-M-\d{8}` |
  | Sarah | `POCB\d{7}` |
  | AWB | 11–15 characters |
  | Amazon order | `\d{3}-\d{7}-\d{7}` |

  Turn keywords and dates into proposals, for example "ETD 28 Nov" becomes a stage and a note, and "telex" becomes TLX received. All of this is rules and needs no AI.
- **Optional AI step.** For an attached PI or packing list, read the item lines and match them to product names, which gives a `qty` proposal with `by: "ai"`. AI output is only ever a proposal. Nothing is written until she accepts it.
- **Order drafts.** When she saves a draft, create it in Gmail. She sends it herself.

## About the sample data

- **Source tabs.** Products, monthly estimates, stock and on-order quantities come from the `Final Manage Inventory` tab. Last-30-day sales come from the Amazon report (27 Nov) and the `Copy of Final Manage Inventory` tab. Pack multiples come from the rounding in her formulas.
- **Order matching.** Her order columns (order 23, 24…) don't carry order numbers, so I matched them to the latest open orders in the tracking tab: Jenny 23rd–25th, Sarah 30th–33rd, May 16th–17th. Sarah's 28th and 29th and May's 15th are listed but have no quantities. Check these matches.
- **Arrival dates.** These are estimated from the status notes in the tracking tab.
- **Indian suppliers.** They use a 2-month lead time and a 2.5-month target. Her sheet used 4.5 months, so change it back in Products and rules if that was intentional.
- **Grey bed rails 7ft.** This row had no code, so its sales lookup was ignored.
- **Mails.** The 11 mails are made-up examples showing how matching works. The order numbers, AWBs and Amazon order IDs in them come from your tracking and RTO tabs.
