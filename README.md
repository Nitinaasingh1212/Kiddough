# KidDough reorder desk (frontend)

A static website for the person who places supplier orders. Every morning it shows what to order from each supplier, why, and when stock runs out. She approves, changes or skips each line, and the approved lines become an order mail draft. Two more screens track open orders and match supplier mails to them.

No framework and no build step: plain HTML, CSS and JavaScript. Put the folder on any web server.

## Files

| File | What it does |
|---|---|
| `index.html` | The page shell: top bar, tabs, dialog. Set `REORDER_API_BASE` here for live mode. |
| `css/styles.css` | All styling. Colours are at the top (`--kraft`, `--sea`, …). |
| `js/engine.js` | The reorder calculation. Runs in the browser and in Node, so your server can send the daily email with the same numbers. |
| `js/config.js` | Which mode the site runs in, plus the Google Sheet link and token for the simulation. The only file you edit to switch modes. |
| `js/api.js` | The only place that talks to the server. Sample mode uses `data.js`; sheet mode reads the Google Sheet; live mode calls your API. |
| `js/sheet.js` | Sheet mode: turns the rows from the Google Sheet into stock, sales and open-order numbers. |
| `js/app.js` | The four screens and their buttons. |
| `js/data.js` | Sample data built from your inventory sheet on 1 Dec 2026: products, suppliers, rules, order stages and mails. Sheet mode still uses it for everything the sheet does not hold. |
| `apps-script/Code.gs` | The small script that goes inside the Google Sheet and hands its numbers to the website. |

## Try it

Open `index.html` in a browser, or serve the folder:

```
python3 -m http.server 8000      # then open http://localhost:8000
```

In sample mode, approvals and changes are kept in that browser only. Use "Reset sample data" in the yellow bar to start again.

## Screens

1. **Today's order list** (`#/reorder`): products grouped by supplier, most urgent first. Each line has a timeline bar:
   - kraft brown: stock on hand
   - blue: shipments already ordered, placed at their arrival date
   - red hatching: no stock
   - green stripes: this order, if approved
   - black line: where an order placed today would land

   She can approve a line, change the quantity (a reason is required), or skip it (also with a reason). "Approve all" covers every unchanged line for that supplier. "Create order draft" opens the mail to the supplier, with the China packing checklist included.
2. **Open orders** (`#/orders`): every supplier order with its stage (PI confirmed → … → In Lucknow), the documents received, the next step, and the expected arrival date. The arrival dates set where shipments sit on the order list bars.
3. **Mails** (`#/mail`): three columns.
   - Left: mail types (supplier orders, shipping and customs, payments, warehouse, delivery issues, return authorisation), with counts still to handle.
   - Middle: mails filed under the number they mention: PI or invoice number, AWB, or Amazon order ID. Mails with no number, or a new PI number, sit at the top.
   - Right: the selected mail, what was found in it, and the record it links to.

   Each finding is a proposal she accepts or rejects: a new stage, an arrival date, a tracking note, a document received, PI quantities, a new order, or an RTO status. It is tagged "Found by rule" or "Read by AI". Accepting one updates the linked order, and the order list recalculates at once.
4. **Products and rules** (`#/settings`): supplier lead times and targets, per-product overrides, temporary demand changes, and file uploads.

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

In sheet mode the site reads the numbers straight from the Google Sheet, so a change the ground team makes in the sheet shows on the site within two minutes, with no copying.

| Comes from the Google Sheet | Still comes from `data.js` |
|---|---|
| Lucknow stock, Amazon stock, your estimate a month (Final Manage Inventory) | Products and their pack sizes, minimums and overrides |
| Ordered quantities in the four order columns (Final Manage Inventory) | Suppliers, lead times and targets |
| Last 30 days of sales (Copy of Final Manage Inventory, Amazon FBA Report) | Order stages and arrival dates, mails, returns |
| Sales trend (Amazon FBA Report, Daily Open Sale) | |

Approvals, changes and skips stay in the browser, as in sample mode.

### Step 1: put the script in the sheet (5 minutes)

1. Open the Google Sheet, then **Extensions → Apps Script**.
2. Delete what is there, paste all of `apps-script/Code.gs`, and change `TOKEN` to a long random text (for example from `openssl rand -hex 16`).
3. Save, choose `testFeed` in the toolbar and press **Run**. Allow the access it asks for. The log should say "OK:" with the number of rows it read.
4. **Deploy → New deployment → Web app**. Execute as: **Me**. Who has access: **Anyone**. Copy the web app URL (it ends in `/exec`).
5. In the sheet, **File → Settings → Time zone**: pick (GMT+05:30) India Standard Time, so the read times are right.

If you edit `Code.gs` later, use **Deploy → Manage deployments → Edit → Version: New version**. Saving alone does not change the running copy, and a new deployment gives a new URL.

### Step 2: point the site at it

In `js/config.js`:

```js
mode: 'sheet',
sheetUrl: 'https://script.google.com/macros/s/…/exec',
sheetToken: 'the same text as TOKEN in Code.gs',
refreshSeconds: 120,
asOf: '2026-12-01'   // keep this while running the Simulation tests; set to null to use today's date
```

Open the site. The yellow bar at the top says when the sheet was last read and lists any rows in the sheet that the site doesn't know yet. "Read the sheet now" reads it at once.

### Step 3: host it

The site is plain files, so any static host works. What matters is who can see it: `data.js` holds the client's product list and numbers, and `config.js` holds the sheet link and token. Anyone who can open the site can read both.

| Option | Repo | Who can open the site | Cost |
|---|---|---|---|
| **Cloudflare Pages + Cloudflare Access** (recommended) | Private | Only the email addresses you allow (they get a one-time code) | Free up to 50 users |
| Netlify | Private | Anyone with the link; a site password needs the Pro plan | Free without a password |
| GitHub Pages | Public on GitHub Free, private on GitHub Pro | Anyone with the link | Free / Pro |

For Cloudflare: push the folder to a private GitHub repo, then **Workers & Pages → Create → Pages → Connect to Git**, pick the repo, leave the build command empty and set the output folder to `/`. Every push to `main` redeploys. Then follow Cloudflare's "Enable Access on your *.pages.dev domain" steps and allow only your team's emails.

The token stops casual reads of the script URL, but it is not a login. For real client data, keep the site behind Access, and move to the server set-up below when you go live.

## Going live

1. Build the endpoints below on your server.
2. In `index.html`, uncomment the line `window.REORDER_API_BASE = 'https://…/api';`.
3. Remove `js/data.js` from `index.html`.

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
