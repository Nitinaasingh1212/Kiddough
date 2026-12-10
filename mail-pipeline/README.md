# Mail pipeline

Reads the ops mailbox, saves attachments, and sorts each mail with plain rules (no AI): which supplier, forwarder, bank, courier or Amazon it is from, what it is about, which order, PI, AWB or Amazon order it belongs to, and what the reorder desk could update from it.

**It only reads the mailbox.** Folders are opened read-only and mails are fetched without marking them read. `inbox.py` also refuses every IMAP command that could change anything (marking, moving, labelling, deleting, drafts). Nothing is sent.

## Run it

Settings come from `.env` in the project folder: `MAIL_ADDRESS`, and the app password as `MAIL_PASSWORD` (or `GMAIL_APP_PASSWORD`).

```
py run.py --folders           # folders and how many mails each holds
py run.py                     # last 30 days of INBOX, skipping Gmail's Promotions and Social
py run.py --days 90           # a longer window; mails already fetched are skipped
py run.py --reclassify        # run the rules again after changing rules.py
py test_rules.py              # checks the rules and the read-only guard, without the mailbox
```

## Putting mails on the website and updating orders: `sync.py`

```
py run.py                 # fetch new mail (read-only)
py sync.py                # dry run: what it would write
py sync.py --apply        # write: mails into the sheet's "Desk mails" tab, and the automatic order updates
```

`sync.py` needs `SHEET_URL` and `SHEET_TOKEN` (the same values as the Cloudflare Worker's secrets) in `.env`, and the Code.gs with Desk mails support deployed. The website's Mails screen then shows these mails to every desk user; handled, accepted and rejected are saved in the sheet.

Who moves an order on:

| Step | Updated by |
|---|---|
| PI confirmed, advance paid, goods ready, balance paid | The desk, on the website (these come by call or WhatsApp). A bank mail only proposes "Balance paid". |
| Booked, Sailed, At Indian port, At ICD (China); Dispatched (India) | **Automatically** from the forwarder's mail, only forwards, never back |
| Documents (telex, packing list, BOE, insurance, e-way bill) | **Automatically** when the mail has the document attached |
| Dated history lines ("ETD 7 Dec", "Arrived Mundra 23 Nov") | **Automatically** |
| Expected in Lucknow | **Automatically** from a forwarder's ETA; proposed from anyone else |
| New order from a PI, In Lucknow (needs the count) | The desk accepts on the Mails screen |

Automatic changes are written exactly like a desk change (Desk orders tab, a dated line ending "(from mail)" in order tracking, every cell in the Desk log under "mail") and the mail shows "Applied automatically from this mail". Only mails from the last 7 days are applied (`--auto-days`). If the desk moved the order since the mail was read, nothing is written. Each change is applied once: `mail.db` remembers it.

## Keeping it running: `watch.py`

```
start-mail-sync.bat           # Windows: double-click; leave the window open (close it to stop)
py watch.py                   # same thing from a terminal: every 10 minutes fetch + sync, every minute replies
py watch.py --every 5         # fetch every 5 minutes
py watch.py --once            # one round, for Task Scheduler or cron
```

What it did goes to `out/watch.log`. Only one copy runs at a time (`watch.lock`).

To start it when Windows starts: Task Scheduler → Create Basic Task → "When I log on" → Start a program → `start-mail-sync.bat`.

On the VPS (Linux), either a service:

```
# /etc/systemd/system/kiddough-mail.service
[Service]
WorkingDirectory=/opt/kiddough/mail-pipeline
ExecStart=/usr/bin/python3 watch.py
Restart=always
[Install]
WantedBy=multi-user.target
```

or cron: `* * * * * cd /opt/kiddough/mail-pipeline && python3 watch.py --once` (fetch every minute) or with `--once` every 10 minutes plus `outbox.py --apply` every minute.

### On web hosting (cron only, e.g. Hostinger Business Web Hosting)

Web hosting doesn't keep a program running, so cron starts `cron-tick.sh` (`watch.py --tick`) every minute. Each run
turns website replies into Gmail drafts, fetches and syncs when the last fetch is 10 minutes old or "Check mail now"
was pressed, and stops at once if the previous run is still busy (a run holding the lock over 30 minutes is taken to
be stuck). Each run loads the code afresh, so updated files take effect at the next minute.

```
# hPanel → Advanced → Cron Jobs, every minute (* * * * *):
/bin/sh /home/USER/mailsync/mail-pipeline/cron-tick.sh
```

Layout on the hosting, outside the website folders: `~/mailsync/` holds `mail-pipeline/` (code, `mail.db`,
`attachments/`, `out/`), `public/js/data.js` and `catalogue.js` (the rules read them), and `.env` (chmod 600) with the
mail login, `SHEET_URL` / `SHEET_TOKEN` and `ORDERS_SHEET_URL` / `ORDERS_SHEET_TOKEN`. Python libraries:
`python3 -m pip install --user pdfplumber openpyxl`. Run only one copy: close the Windows window for good.

Code updates: `~/mailsync` is a sparse git copy of this repo (`mail-pipeline/` and `public/js/`), read with a
read-only GitHub deploy key (`core.sshCommand` points at `~/.ssh/github_deploy_kiddough`). `cron-tick.sh` pulls about
once an hour, between rounds; a failed pull is noted in `out/cron-errors.log`. Never edit code on the hosting: a pull
stops while a tracked file differs. `mail.db`, `attachments/`, `out/` and `.env` are git-ignored, so pulls leave them.

## Replies from the website: `outbox.py`

On the Mails screen, **Reply** opens a box with the sender's address and "Re: subject" filled in. **Save as Gmail draft** puts it in the sheet's "Desk replies" tab; within a minute `outbox.py` (run by `watch.py`) saves it as a draft in the ops mailbox, in the same Gmail thread as the original mail, and the website shows "Draft saved in Gmail". She opens Gmail → Drafts, checks it and presses Send. **Nothing is ever sent by the pipeline.** The only thing it may add to the mailbox is a draft (`inbox.DraftIMAP` refuses everything else).

## Confirmed PIs: `pi_reader.py`

When a supplier's mail (linked to an order or a new PI) has an .xlsx in their PI layout (a header row with "ASIN" and "Total QTY"), its lines become a **PI quantities** proposal on the Mails screen, converted to our units (1,500 corner-guard pieces = 150 packs of 10). It is matched through `public/js/catalogue.js`, so it needs no AI. Accepting it sets the order's quantities.

## What it writes (all on this computer, all git-ignored)

| File | Holds |
|---|---|
| `mail.db` | Every mail fetched, its attachments and how it was classified. A mail is never fetched twice. |
| `attachments/YYYY-MM/` | The attachment files. Text from PDFs and Excel files is also kept in `mail.db`. |
| `out/mails.csv` | One row per mail, to open in Excel. |
| `out/mails.json` | The relevant mails in the shape the website's Mails screen uses. |

## Files

| File | Does |
|---|---|
| `inbox.py` | Read-only IMAP: log in, list folders, search, fetch. |
| `store.py` | The SQLite tables. |
| `rules.py` | The classification rules. Suppliers, open orders and stages come from `public/js/data.js`. |
| `run.py` | Fetch → save attachments → read PDF and Excel text → classify → report. |
| `sync.py` | Mails into the sheet for the website, and the automatic order updates. |
| `outbox.py` | Replies typed on the website → Gmail drafts (never sent). |
| `pi_reader.py` | Quantities from a supplier's PI file → a PI quantities proposal. |
| `watch.py`, `start-mail-sync.bat` | Keep all of it running. |
| `senders.local.json` | Optional: tie sender addresses to a supplier or forwarder, e.g. `{"@dpworldwidelogistics.com": {"kind": "forwarder", "name": "DP Worldwide"}}`. |

## Status of each mail

- **proposal**: linked to an order or number, and the rules found something to update (stage, ETA, document, history line, new order, return).
- **filed**: linked to an order or number, nothing to update.
- **needs review**: about the desk's work but no order, PI, AWB or Amazon number was found, or a PI number isn't in order tracking, or two PI numbers disagree.
- **ignored**: not about suppliers, shipping, payments, stock, deliveries or returns.

## Amazon return requests → the orders sheet (returns_sync.py)

Each "Return authorisation notification for Order …" mail becomes a row at the top of the orders sheet's **Return** tab
(under the note in row 2 and 5 empty rows that are always kept free for the team; a new row is inserted for every
entry, above the newest), filled from the order's row in the **orders** tab: A–C, E–I, J (orders J then K), L (orders N),
Q, R, D as a Seller Central link, K "Open", and M = Amazon's return reason, then the customer's comment. N and O are
left for the team. Refund and courier mails make no rows. Each mail is logged in a **Return log** tab.

SAFE-T claim mails become rows in the **Safetyclaimfuture** tab the same way (under its 5 empty top rows): one when a claim
is filed (A order id, B "Pending", C the claim number and date, D Amazon's reason and issue) and one for each status
update, at most one a day per claim (B "need to check", C "status changed, see Manage SAFE-T Claims in Seller Central":
Amazon's update mails don't say the new status).

Set up once:
1. In the orders Google Sheet: Extensions → Apps Script → new file `ReturnsSync.gs` with `apps-script/ReturnsSync.gs`.
   Script properties: `TOKEN` = a long random text. Run `testReturnsSetup` once (it only reads). Deploy → New deployment →
   Web app, Execute as: Me, Who has access: Anyone.
2. In `.env` here: `ORDERS_SHEET_URL=` the /exec URL, `ORDERS_SHEET_TOKEN=` the same text as TOKEN.
3. `py returns_sync.py` (dry run) lists what it would send; `--xlsx export.xlsx` shows the rows next to the team's own.
4. `watch.py` runs `returns_sync.py --apply` after each mail sync. The first `--apply` run starts from that day, so returns
   the team already logged by hand are not sent; an order already in the Return tab is skipped and noted in Return log.

Optional: script property `ORDERS_COMMENT_COLUMN` (for example `Q`) adds the reason and comment on a new line in that
column of the orders row. Off when empty: then the orders tab is only read.
