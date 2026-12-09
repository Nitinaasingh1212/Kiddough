/**
 * (No @OnlyCurrentDoc: order documents are filed into the order folders in Google Drive, under each supplier's folder in
 *  "Direct imports". Deploy as an account with edit access there. Nothing in Drive is ever deleted, renamed, moved or
 *  overwritten: files are only added, and a file already in the folder (same name and size) is not added again.)
 *
 * KidDough reorder desk: the link between this Google Sheet and the website.
 *
 *   Reading (doGet): the website reads the columns it needs every couple of minutes.
 *   Writing (doPost): when someone on the desk approves a change on the website, it is written here.
 *     Every write is checked first (the cell must still hold what the website saw), done under a lock,
 *     and recorded in the "Desk log" tab: when, who, which cell, old value, new value.
 *     Nothing is deleted. A finished order moves to the archive tabs.
 *
 *   Tabs this script adds the first time it needs them:
 *     Desk orders            one row per open order the website manages: stage, expected date, next step
 *     Desk orders archive    orders that arrived in Lucknow (or were closed), with who and when
 *     order tracking archive the matching rows moved out of "order tracking", unchanged
 *     Desk log               every change the website (or the mail pipeline, as "mail") made
 *     Desk mails             the ops mailbox's mails, sorted by mail-pipeline/sync.py, with what the desk did with each
 *     Desk replies           replies typed on the website; the mail pipeline saves each one as a Gmail draft
 *     Supplier catalogue     one row per line of a supplier's PI (carton size, CBM, price); the desk can edit it
 *     PO builds              PO and suggested PI quantities saved from the Build order screen
 *     Desk products          products added on the website (Products and rules), with pack size and price
 *     Desk settings          settings every desk user shares, e.g. each supplier's order folder in Google Drive
 *     Order files            every file the website or the mail computer put into an order's Drive folder
 *
 *   "Check mail now" on the Mails screen: kept in the script properties (not a tab). The mail computer
 *   (mail-pipeline/watch.py) asks for ?only=mailsync every minute and runs the mail fetch and sync when asked.
 *
 * Set up (once):
 *   1. In the Google Sheet: Extensions → Apps Script. Replace everything in Code.gs with this file.
 *   2. Project Settings (gear icon) → Script properties → Add script property:
 *        Property: TOKEN    Value: a long random text. Put the same text in the Cloudflare Worker as SHEET_TOKEN.
 *      (Keeping it here means pasting a newer Code.gs never resets it.)
 *   3. Deploy → New deployment → type "Web app". Execute as: Me. Who has access: Anyone.
 *      Copy the web app URL (it ends in /exec) into the Worker as SHEET_URL.
 * After editing this file later: Deploy → Manage deployments → edit (pencil) → Version: New version → Deploy.
 * The URL stays the same. If Google asks to authorize again (for example for Google Drive), allow it.
 */

// Only used if there is no TOKEN script property (step 2 above).
const TOKEN = 'CHANGE-ME-to-a-long-random-string';

// Tab names, as they appear in the sheet.
const TABS = {
  planning: 'Final Manage Inventory',        // A:M  supplier, from, item, asin, monthly estimate, Lucknow, Amazon, …, 4 order columns
  sales: 'Copy of Final Manage Inventory',   // A:I  … Amazon sale (H), daily open sale (I)
  amazon: 'Amazon FBA Report',               // picked by header: snapshot-date, asin, units-shipped-t30, units-shipped-t90
  openSale: 'Daily Open Sale',               // from row 2: B (code), BO (September sale), EB (this month so far, scaled to 30 days)
  tracking: 'order tracking',                // A supplier, B order/invoice number, D status notes
  deskOrders: 'Desk orders',
  deskArchive: 'Desk orders archive',
  trackingArchive: 'order tracking archive',
  log: 'Desk log',
  mails: 'Desk mails',                       // written by the mail pipeline (mail-pipeline/sync.py), read by the Mails screen
  replies: 'Desk replies',                   // replies typed on the website; the mail pipeline saves each as a Gmail draft
  catalogue: 'Supplier catalogue',           // one row per line of a supplier's PI: carton size, CBM, price (tools/import_catalogue.py)
  builds: 'PO builds',                       // PO / suggested PI quantities saved from the Build order screen
  deskProducts: 'Desk products',             // products added on the website
  deskSettings: 'Desk settings',             // shared settings: supplier folders in Google Drive
  orderFiles: 'Order files',                // files put into order folders in Google Drive
  deskLines: 'Desk order lines'              // quantities of an order that has no free order column (J:M) yet; rows only added
};
const LINE_HEAD = ['Order id', 'Supplier', 'Item', 'Qty', 'Added on', 'Added by', 'Note'];

// Columns of "Final Manage Inventory" (1 = A). The four order columns are J, K, L, M.
// H, I and N hold her formulas: this script never writes to them.
const COL = { supplier: 1, item: 3, lucknow: 6, firstOrder: 10, orderSlots: 4 };
const TRACK_STATUS = 4;   // column D of "order tracking"

const DESK_HEAD = ['Order id', 'Supplier', 'Order no', 'Ref', 'Order column', 'Stage', 'Expected in Lucknow',
  'Next step', 'Documents', 'Notes', 'Updated on', 'Updated by',
  // added 3 Dec 2026 (after the first twelve, so older rows keep their places)
  'Earlier PI numbers', 'Order completion', 'Balance due by',
  // added 9 Dec 2026: the order's folder in Google Drive, the PI's date and total, and the advance actually paid
  'Drive folder', 'PI date', 'PI total USD', 'Advance paid USD', 'Advance paid on'];
const DESK_BASE = 12;   // the first twelve columns, as the archive tab has them
const ARCHIVE_HEAD = DESK_HEAD.slice(0, DESK_BASE).concat(['Archived on', 'Archived by', 'Why', 'Received']).concat(DESK_HEAD.slice(DESK_BASE));
const LOG_HEAD = ['When', 'Who', 'Change', 'Tab', 'Row', 'Column', 'Old', 'New'];
// One row per mail. Columns A to N and R come from the mail pipeline; O to Q are the desk's (handled, accepted, linked).
const MAIL_HEAD = ['Mail id', 'Received', 'Category', 'From', 'Subject', 'Snippet', 'Attachments', 'Ref', 'Found',
  'Proposals', 'Status', 'Why', 'Courier status', 'Applied from mail', 'Desk state', 'Desk updated on', 'Desk updated by', 'Reply to'];
const MAIL_DESK_COL = 15;   // O: Desk state
const MAIL_REPLYTO_COL = 18; // R: the sender's address, for replies
const REPLY_HEAD = ['Reply id', 'Mail id', 'To', 'Cc', 'Subject', 'Body', 'Requested by', 'Requested on', 'Status', 'Note', 'Done on'];
const CAT_HEAD = ['Supplier', 'PI row', 'No', 'Item', 'Description', 'ASIN', 'Product id', 'Qty per carton', 'Pieces per our unit',
  'Carton size', 'CBM per carton', 'N.W', 'G.W', 'Unit price USD', 'Note'];
const BUILD_HEAD = ['Build id', 'Supplier', 'Saved on', 'Saved by', 'PO no', 'PI no', 'Lines', 'Totals', 'Status'];
const SETTING_HEAD = ['Key', 'Value', 'Note', 'Updated on', 'Updated by'];
const FILE_HEAD = ['File id', 'Order id', 'Folder id', 'File name', 'Size', 'From', 'Mail id', 'Drive link', 'Saved on', 'Saved by'];
const PRODUCT_HEAD = ['Product id', 'Supplier id', 'Supplier', 'Item (column C)', 'ASIN', 'Pack / carton qty', 'Round to', 'Price USD',
  'Minimum', 'Added on', 'Added by'];

// =====================================================================================
// Reading
// =====================================================================================
function doGet(e) {
  try {
    if (!e || !e.parameter || e.parameter.token !== token_()) {
      return reply({ ok: false, error: 'Wrong or missing token. The Worker\'s SHEET_TOKEN must match TOKEN in the script properties.' });
    }
    // ?only=mailsync: the small status the mail computer (mail-pipeline/watch.py) asks for every minute,
    // to see whether someone pressed "Check mail now" on the website
    if (e.parameter.only === 'mailsync') {
      if (e.parameter.from === 'watch') PropertiesService.getScriptProperties().setProperty('MAIL_WATCH_SEEN', String(Date.now()));
      return reply({ ok: true, mailSync: mailSyncState_() });
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    // ?only=drive&what=folders|files|folder&id=…: what is in a supplier's or an order's folder (read only)
    if (e.parameter.only === 'drive') return reply(driveRead(ss, e.parameter.what, e.parameter.id));

    const planning = firstColumns(tab(ss, TABS.planning), 13);
    const sales = firstColumns(tab(ss, TABS.sales), 9);

    const amazonValues = tab(ss, TABS.amazon).getDataRange().getValues();
    const head = amazonValues[0].map(function (h) { return String(h).trim(); });
    const wanted = ['snapshot-date', 'asin', 'units-shipped-t30', 'units-shipped-t90'];
    const idx = wanted.map(function (h) { return head.indexOf(h); });
    const lost = wanted.filter(function (h, i) { return idx[i] < 0; });
    if (lost.length) throw new Error('The "' + TABS.amazon + '" tab has no column called: ' + lost.join(', ') + '.');
    // optional, for the sale history on the website: 7 and 60 days (columns 5 and 6 of each row, blank if missing)
    const extra = ['units-shipped-t7', 'units-shipped-t60'].map(function (h) { return head.indexOf(h); });
    const amazon = amazonValues.slice(1)
      .filter(function (r) { return r[idx[1]]; })
      .map(function (r) { return idx.concat(extra).map(function (i) { return i < 0 ? '' : r[i]; }); });

    const os = tab(ss, TABS.openSale);
    const last = os.getLastRow();
    let openSale = [];
    if (last >= 2) {
      const codes = os.getRange('B2:B' + last).getValues();
      const sep = os.getRange('BO2:BO' + last).getValues();
      const now = os.getRange('EB2:EB' + last).getValues();
      openSale = codes.map(function (r, i) { return [r[0], sep[i][0], now[i][0]]; }).filter(function (r) { return r[0]; });
    }

    const tz = ss.getSpreadsheetTimeZone();
    const openSaleMonths = openSaleByMonth(os, tz);
    return reply({
      ok: true,
      title: ss.getName(),
      readAt: new Date().toISOString(),
      timeZone: tz,
      planning: planning,
      sales: sales,
      amazon: amazon,
      openSale: openSale,
      openSaleMonths: openSaleMonths,
      deskOrders: readDeskOrders(ss, tz),
      archived: readArchivedIds(ss),
      mails: readMails(ss),
      mailsSyncedAt: PropertiesService.getScriptProperties().getProperty('MAILS_SYNCED_AT') || null,
      mailSync: mailSyncState_(),
      replies: readTable(ss, TABS.replies, REPLY_HEAD, ['id', 'mailId', 'to', 'cc', 'subject', 'body', 'by', 'on', 'status', 'note', 'doneOn']),
      catalogue: readTable(ss, TABS.catalogue, CAT_HEAD, ['supplier', 'row', 'no', 'item', 'desc', 'asin', 'productId', 'perCarton',
        'piecesPerUnit', 'cartonSize', 'cbm', 'nw', 'gw', 'price', 'note']),
      deskSettings: readSettings(ss),
      deskLines: readTable(ss, TABS.deskLines, LINE_HEAD, ['orderId', 'supplier', 'item', 'qty', 'addedOn', 'addedBy', 'note']),
      orderFiles: readTable(ss, TABS.orderFiles, FILE_HEAD, ['id', 'orderId', 'folderId', 'name', 'size', 'from', 'mailId', 'url', 'savedOn', 'savedBy']),
      deskProducts: readTable(ss, TABS.deskProducts, PRODUCT_HEAD, ['id', 'supplierId', 'supplier', 'name', 'asin', 'cartonQty', 'roundTo', 'priceUsd',
        'minQty', 'addedOn', 'addedBy']),
      builds: readTable(ss, TABS.builds, BUILD_HEAD, ['id', 'supplier', 'savedOn', 'savedBy', 'poNo', 'piNo', 'lines', 'totals', 'status'])
        .map(function (b) { b.lines = parseJson(b.lines, []); b.totals = parseJson(b.totals, {}); return b; })
    });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  }
}

// "Daily Open Sale": one column per day, a date in row 1 (the monthly total columns between them have text there).
// Adds the days up by calendar month, for each code in column B: { months: ['2026-08', …], days: [31, …], rows: [[code, [qty, …]], …] }.
// days = how many day columns that month has so far, so a month still running can be shown as part of a month.
function openSaleByMonth(sh, tz) {
  const lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 3) return null;
  const head = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  const months = [], days = [], colMonth = [];
  head.forEach(function (h, c) {
    if (!(h instanceof Date) || c < 2) { colMonth.push(-1); return; }
    const key = Utilities.formatDate(h, tz, 'yyyy-MM');
    let m = months.indexOf(key);
    if (m < 0) { months.push(key); days.push(0); m = months.length - 1; }
    days[m]++;
    colMonth.push(m);
  });
  if (!months.length) return null;
  const vals = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const rows = [];
  vals.forEach(function (r) {
    const code = String(r[1] || '').trim();
    if (!code) return;
    const sums = months.map(function () { return 0; });
    r.forEach(function (v, c) { const m = colMonth[c]; if (m >= 0 && typeof v === 'number' && isFinite(v)) sums[m] += v; });
    rows.push([code, sums.map(function (x) { return Math.round(x * 10) / 10; })]);
  });
  return { months: months, days: days, rows: rows };
}

function readDeskOrders(ss, tz) {
  const sh = ss.getSheetByName(TABS.deskOrders);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, DESK_HEAD.length).getValues()
    .filter(function (r) { return String(r[0]).trim(); })
    .map(function (r) {
      return {
        id: String(r[0]).trim(), supplier: String(r[1]), no: String(r[2]), ref: String(r[3]),
        slot: slotIndex(r[4]), stage: String(r[5]), eta: dateText(r[6], tz), pending: String(r[7]),
        docs: parseJson(r[8], null), log: parseJson(r[9], null),
        updatedOn: dateText(r[10], tz, true), updatedBy: String(r[11]),
        earlierRefs: String(r[12] || '').split(',').map(function (s) { return s.trim(); }).filter(String),
        completion: dateText(r[13], tz), balanceDue: dateText(r[14], tz),
        folder: String(r[15] || '').trim(), piDate: dateText(r[16], tz), piTotal: num(r[17]),
        advanceUsd: num(r[18]), advanceOn: dateText(r[19], tz)
      };
    });
}

// null when the tab doesn't exist yet, so the website keeps its sample mails until the first sync
function readMails(ss) {
  const sh = ss.getSheetByName(TABS.mails);
  if (!sh) return null;
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, MAIL_HEAD.length).getValues()
    .filter(function (r) { return String(r[0]).trim(); })
    .map(function (r) {
      return {
        id: String(r[0]).trim(), received: String(r[1]), category: String(r[2]), from: String(r[3]), subject: String(r[4]),
        snippet: String(r[5]), attachments: parseJson(r[6], []), ref: parseJson(r[7], { type: null, value: null, link: null }),
        found: parseJson(r[8], []), proposals: parseJson(r[9], []), status: String(r[10]), why: String(r[11]),
        returnStatus: String(r[12] || ''), auto: parseJson(r[13], []), desk: parseJson(r[14], null),
        replyTo: String(r[17] || '')
      };
    });
}

// A tab as a list of objects with the given keys; [] when the tab doesn't exist yet. Dates come back as text.
function readTable(ss, name, head, keys) {
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const tz = ss.getSpreadsheetTimeZone();
  return sh.getRange(2, 1, sh.getLastRow() - 1, head.length).getValues()
    .filter(function (r) { return String(r[0]).trim(); })
    .map(function (r) {
      const o = {};
      keys.forEach(function (k, i) { o[k] = r[i] instanceof Date ? dateText(r[i], tz, true) : r[i]; });
      return o;
    });
}

function readArchivedIds(ss) {
  const sh = ss.getSheetByName(TABS.deskArchive);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues()
    .map(function (r) { return String(r[0]).trim(); }).filter(String);
}

// =====================================================================================
// Writing
// =====================================================================================
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); }
  catch (err) { return reply({ ok: false, error: 'The change was not sent as JSON.' }); }
  if (!body || body.token !== token_()) {
    return reply({ ok: false, error: 'Wrong or missing token. The Worker\'s SHEET_TOKEN must match TOKEN in the script properties.' });
  }
  const who = String(body.by || '').trim();
  if (!who) return reply({ ok: false, error: 'No signed-in person came with this change, so it was not written.' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return reply({ ok: false, error: 'The sheet is busy with another change. Try again in a few seconds.' });
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ctx = { ss: ss, who: who, short: who.split('@')[0], now: new Date(), tz: ss.getSpreadsheetTimeZone(), log: [], action: body.action,
    source: body.source === 'mail' ? 'mail' : 'website' };
  try {
    let out;
    if (body.action === 'newOrder') out = newOrder(ctx, body);
    else if (body.action === 'updateOrder') out = updateOrder(ctx, body);
    else if (body.action === 'arrived') out = arrived(ctx, body);
    else if (body.action === 'syncMails') out = syncMails(ctx, body);
    else if (body.action === 'mailState') out = mailState(ctx, body);
    else if (body.action === 'queueReply') out = queueReply(ctx, body);
    else if (body.action === 'replyStatus') out = replyStatus(ctx, body);
    else if (body.action === 'setCatalogue') out = setCatalogue(ctx, body);
    else if (body.action === 'saveBuild') out = saveBuild(ctx, body);
    else if (body.action === 'saveToFolder') out = saveToFolder(ctx, body);
    else if (body.action === 'setSetting') out = setSetting(ctx, body);
    else if (body.action === 'moveToColumn') out = moveToColumn(ctx, body);
    else if (body.action === 'addProduct') out = addProduct(ctx, body);
    else if (body.action === 'requestMailSync') out = requestMailSync(ctx, body);
    else if (body.action === 'mailSyncStatus') out = mailSyncStatus(ctx, body);
    else throw new Error('Unknown change "' + body.action + '".');
    return reply(Object.assign({ ok: true, changed: ctx.log.length }, out));
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err), conflicts: err.conflicts || undefined });
  } finally {
    try { writeLog(ctx); SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}

// From the mail pipeline: adds or refreshes rows in "Desk mails", one per mail, in a single write.
// Columns A to M are the pipeline's; the desk's columns (handled, accepted, linked) are never overwritten.
function syncMails(ctx, b) {
  const sh = ensureTab(ctx.ss, TABS.mails, MAIL_HEAD, [1, 2]);
  const width = MAIL_HEAD.length, pipe = MAIL_DESK_COL - 1;
  const last = sh.getLastRow();
  const rows = last >= 2 ? sh.getRange(2, 1, last - 1, width).getValues() : [];
  const at = {};
  rows.forEach(function (r, i) { if (String(r[0]).trim()) at[String(r[0]).trim()] = i; });
  let added = 0, updated = 0;
  (b.mails || []).forEach(function (m) {
    const vals = [m.id, m.received || '', m.category || '', m.from || '', m.subject || '', m.snippet || '',
      JSON.stringify(m.attachments || []), JSON.stringify(m.ref || {}), JSON.stringify(m.found || []),
      JSON.stringify(m.proposals || []), m.status || '', m.why || '', m.returnStatus || '', JSON.stringify(m.auto || [])];
    const replyTo = m.replyTo || '';
    if (at[m.id] != null) {
      const r = rows[at[m.id]];
      while (r.length < width) r.push('');
      if (vals.some(function (v, i) { return String(r[i]) !== String(v); }) || String(r[MAIL_REPLYTO_COL - 1]) !== replyTo) {
        for (let i = 0; i < pipe; i++) r[i] = vals[i];
        r[MAIL_REPLYTO_COL - 1] = replyTo;
        updated++;
      }
    } else {
      at[m.id] = rows.length;
      rows.push(vals.concat(['', '', '', replyTo]));
      added++;
    }
  });
  rows.forEach(function (r) { while (r.length < width) r.push(''); });
  sh.getRange(1, 1, 1, width).setValues([MAIL_HEAD]);   // tabs made before a column was added get its title
  if (rows.length) sh.getRange(2, 1, rows.length, width).setValues(rows);
  const when = stamp(ctx);
  PropertiesService.getScriptProperties().setProperties({ MAILS_SYNCED_AT: when, MAILS_SYNCED_MS: String(Date.now()) });
  if (added || updated) ctx.log.push([when, ctx.who, ctx.action, TABS.mails, '', '', '', added + ' added, ' + updated + ' updated']);
  return { added: added, updated: updated, total: rows.length };
}

// "Check mail now" on the website. The mail computer (mail-pipeline/watch.py) looks for this every minute,
// fetches the mailbox and syncs straight away, and tells the sheet how it went (mailSyncStatus).
// A request is waiting until a sync of the mails finishes after it, or the mail computer says it failed.
function mailSyncState_() {
  const p = PropertiesService.getScriptProperties();
  const req = parseJson(p.getProperty('MAIL_SYNC_REQUEST'), null);
  const syncedMs = Number(p.getProperty('MAILS_SYNCED_MS') || 0);
  return {
    syncedAt: p.getProperty('MAILS_SYNCED_AT') || null,
    syncedMs: syncedMs || null,
    watchSeenMs: Number(p.getProperty('MAIL_WATCH_SEEN') || 0) || null,
    request: req,
    pending: !!(req && req.id > syncedMs && req.status !== 'failed')
  };
}

function requestMailSync(ctx, b) {
  const now = mailSyncState_();
  if (now.pending) return { mailSync: now, already: true };
  const req = { id: Date.now(), at: stamp(ctx), by: ctx.who, status: 'asked' };
  PropertiesService.getScriptProperties().setProperty('MAIL_SYNC_REQUEST', JSON.stringify(req));
  ctx.log.push([req.at, ctx.who, ctx.action, TABS.mails, '', '', '', 'asked the mail computer to check the mailbox now']);
  return { mailSync: mailSyncState_() };
}

// From the mail computer: 'running' when it starts on a request, 'failed' (with why) if the fetch or sync failed
function mailSyncStatus(ctx, b) {
  need(b, ['id', 'status']);
  const p = PropertiesService.getScriptProperties();
  const req = parseJson(p.getProperty('MAIL_SYNC_REQUEST'), null);
  if (!req || String(req.id) !== String(b.id)) return { stale: true, mailSync: mailSyncState_() };
  req.status = String(b.status);
  req.error = String(b.error || '').slice(0, 300);
  req.statusAt = stamp(ctx);
  p.setProperty('MAIL_SYNC_REQUEST', JSON.stringify(req));
  if (req.status === 'failed') ctx.log.push([req.statusAt, ctx.who, ctx.action, TABS.mails, '', '', '', 'mail check failed: ' + req.error]);
  return { mailSync: mailSyncState_() };
}

// From the website: a reply typed by a desk user. The mail pipeline picks up "queued" rows and saves each one
// as a Gmail draft in the ops mailbox, threaded under the original mail; she sends it from Gmail.
function queueReply(ctx, b) {
  need(b, ['mailId', 'to', 'subject', 'body']);
  if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(String(b.to).trim())) throw new Error('The To address doesn\'t look like an email address.');
  const sh = ensureTab(ctx.ss, TABS.replies, REPLY_HEAD, [1, 2]);
  const id = 'r' + ctx.now.getTime().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  sh.getRange(sh.getLastRow() + 1, 1, 1, REPLY_HEAD.length).setValues([[id, b.mailId, String(b.to).trim(), String(b.cc || '').trim(),
    String(b.subject).slice(0, 300), String(b.body).slice(0, 20000), ctx.who, stamp(ctx), 'queued', '', '']]);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.replies, id, '', '', 'reply to ' + b.to + ' queued']);
  return { replyId: id };
}

// From the mail pipeline: what happened to a queued reply (draft saved, or why not).
function replyStatus(ctx, b) {
  need(b, ['replyId', 'status']);
  const sh = ctx.ss.getSheetByName(TABS.replies);
  const row = sh ? findRow(sh, 1, b.replyId) : 0;
  if (!row) throw new Error('No reply ' + b.replyId + ' in the Desk replies tab.');
  sh.getRange(row, 9, 1, 3).setValues([[b.status, String(b.note || ''), stamp(ctx)]]);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.replies, b.replyId, 'I' + row, 'queued', b.status]);
  return { replyId: b.replyId };
}

// From tools/import_catalogue.py: adds a supplier's PI lines, or refreshes them when replace is true.
// Without replace, rows already in the tab are kept as the desk edited them.
function setCatalogue(ctx, b) {
  need(b, ['supplier', 'rows']);
  const sh = ensureTab(ctx.ss, TABS.catalogue, CAT_HEAD, [1, 3, 6, 7, 10]);
  const last = sh.getLastRow();
  const rows = last >= 2 ? sh.getRange(2, 1, last - 1, CAT_HEAD.length).getValues() : [];
  const at = {};
  rows.forEach(function (r, i) { at[String(r[0]) + '|' + String(r[1])] = i; });
  let added = 0, replaced = 0;
  b.rows.forEach(function (x) {
    const vals = [b.supplier, x.row, x.no || '', x.item || '', x.desc || '', x.asin || '', x.productId || '', x.perCarton || '',
      x.piecesPerUnit || 1, x.cartonSize || '', x.cbm || '', x.nw || '', x.gw || '', x.price || '', x.note || ''];
    const k = b.supplier + '|' + x.row;
    if (at[k] == null) { at[k] = rows.length; rows.push(vals); added++; }
    else if (b.replace) { rows[at[k]] = vals; replaced++; }
  });
  if (rows.length) sh.getRange(2, 1, rows.length, CAT_HEAD.length).setValues(rows);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.catalogue, b.supplier, '', '', added + ' added, ' + replaced + ' replaced']);
  return { added: added, replaced: replaced };
}

// ---------- Google Drive: order folders under each supplier's folder in "Direct imports" ----------
// Only ever adds. Never deletes, renames, moves or overwrites a file or folder.

// Desk settings as { key: value }
function readSettings(ss) {
  const out = {};
  readTable(ss, TABS.deskSettings, SETTING_HEAD, ['key', 'value']).forEach(function (r) { out[String(r.key)] = String(r.value); });
  return out;
}

// One shared setting, e.g. folder:jenny = the Drive folder id of Jenny's order folders. A changed value replaces the old
// one in this tab (the Desk log keeps the old value).
function setSetting(ctx, b) {
  need(b, ['key']);
  const key = String(b.key), value = String(b.value == null ? '' : b.value).trim();
  if (!/^[a-z]+:[a-z0-9_-]+$/i.test(key)) throw new Error('Not a setting name: ' + key);
  let note = '';
  if (/^folder:/.test(key) && value) {
    const f = DriveApp.getFolderById(value);          // throws if this account can't open it
    note = f.getName();
  }
  const sh = ensureTab(ctx.ss, TABS.deskSettings, SETTING_HEAD, [1, 2]);
  const row = findRow(sh, 1, key);
  const old = row ? String(sh.getRange(row, 2).getValue()) : '';
  const vals = [[key, value, note, stamp(ctx), ctx.who]];
  if (row) sh.getRange(row, 1, 1, SETTING_HEAD.length).setValues(vals);
  else sh.appendRow(vals[0]);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.deskSettings, key, '', old, value]);
  return { key: key, value: value, name: note };
}

// The supplier folders the desk set (folder:<supplier id> in Desk settings)
function supplierFolderIds_(ss) {
  const s = readSettings(ss), ids = {};
  Object.keys(s).forEach(function (k) { if (/^folder:/.test(k) && s[k]) ids[s[k]] = k.slice(7); });
  return ids;
}

// An order folder may only be one directly inside a supplier folder the desk set, or one the desk linked to an order
// (its link pasted on New order / Link folder): nothing gets written anywhere else.
function checkOrderFolder_(ss, folderId) {
  const parents = supplierFolderIds_(ss);
  const folder = DriveApp.getFolderById(folderId);
  const it = folder.getParents();
  while (it.hasNext()) if (parents[it.next().getId()]) return folder;
  const linked = readDeskOrders(ss, ss.getSpreadsheetTimeZone()).some(function (o) { return o.folder === folderId; });
  if (linked) return folder;
  throw new Error('"' + folder.getName() + '" is not inside a supplier folder set on Products and rules, nor linked to an order, so nothing was saved there.');
}

// Read only. what=folder: a folder's name. what=folders: the order folders in a supplier folder, newest first.
// what=files: the files in an order folder.
function driveRead(ss, what, id) {
  if (!id || !/^[A-Za-z0-9_-]{10,100}$/.test(id)) return { ok: false, error: 'No folder id.' };
  try {
    if (what === 'folder') {             // a pasted link: its name, and the folder it is in (the supplier's folder)
      const f = DriveApp.getFolderById(id), ps = f.getParents(), p = ps.hasNext() ? ps.next() : null;
      return { ok: true, id: id, name: f.getName(), url: f.getUrl(), parentId: p ? p.getId() : '', parentName: p ? p.getName() : '' };
    }
    if (what === 'folders') {
      if (!supplierFolderIds_(ss)[id]) return { ok: false, error: 'That folder is not a supplier folder set on Products and rules.' };
      const list = [], it = DriveApp.getFolderById(id).getFolders();
      while (it.hasNext()) {
        const f = it.next();
        list.push({ id: f.getId(), name: f.getName(), created: f.getDateCreated().toISOString(), updated: f.getLastUpdated().toISOString(), url: f.getUrl() });
      }
      list.sort(function (a, b) { return a.created < b.created ? 1 : -1; });
      return { ok: true, folders: list };
    }
    if (what === 'files') {
      const folder = checkOrderFolder_(ss, id), list = [], it = folder.getFiles();
      while (it.hasNext()) {
        const f = it.next();
        list.push({ id: f.getId(), name: f.getName(), size: f.getSize(), updated: f.getLastUpdated().toISOString(), url: f.getUrl() });
      }
      list.sort(function (a, b) { return a.updated < b.updated ? 1 : -1; });
      return { ok: true, name: folder.getName(), url: folder.getUrl(), files: list };
    }
    return { ok: false, error: 'Ask for folder, folders or files.' };
  } catch (err) {
    return { ok: false, error: 'Google Drive: ' + String(err && err.message || err) };
  }
}

// A document for an order (the PI or PL uploaded on the website, or a mail's attachment from the mail computer):
// added to the order's folder, unless a file with the same name and size is already there. Listed in Order files.
function saveToFolder(ctx, b) {
  need(b, ['folderId', 'fileName', 'data']);
  const folder = checkOrderFolder_(ctx.ss, b.folderId);
  const bytes = Utilities.base64Decode(b.data);
  const name = String(b.fileName).replace(/[\\/]+/g, '-').slice(0, 200);
  const same = folder.getFilesByName(name);
  while (same.hasNext()) {
    const f = same.next();
    if (f.getSize() === bytes.length) return { skipped: true, fileId: f.getId(), url: f.getUrl(), why: 'already in the folder' };
  }
  const file = folder.createFile(Utilities.newBlob(bytes, b.mimeType || MimeType.PLAIN_TEXT, name));
  const sh = ensureTab(ctx.ss, TABS.orderFiles, FILE_HEAD, [1, 2, 3, 7]);
  sh.appendRow([file.getId(), b.orderId || '', b.folderId, name, bytes.length, b.from || 'website', b.mailId || '', file.getUrl(), stamp(ctx), ctx.who]);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.orderFiles, b.orderId || name, folder.getName(), '', name]);
  return { skipped: false, fileId: file.getId(), url: file.getUrl() };
}

// A product added on Products and rules: a new row at the end of the supplier's rows in "Final Manage Inventory"
// (and in "Copy of Final Manage Inventory", where the sales are), with the formulas of the row above copied down;
// and a row in Desk products with what only the website uses (pack size, price).
function addProduct(ctx, b) {
  need(b, ['productId', 'supplierId', 'supplier', 'name']);
  const sec = section(ctx.ss, b.supplier);
  const want = norm(b.name);
  if (sec.rows.some(function (row) { return norm(sec.values[row - 1][COL.item - 1]) === want; })) {
    throw new Error('"' + b.name + '" is already under ' + b.supplier + ' in ' + TABS.planning + '.');
  }
  const typed = {};
  typed[COL.item] = String(b.name).trim();
  if (b.asin) typed[4] = String(b.asin).trim();
  if (b.monthly != null && b.monthly !== '') typed[5] = num(b.monthly);
  typed[COL.lucknow] = 0;
  const planRow = insertBelow_(ctx, sec.sh, sec.rows[sec.rows.length - 1], typed);

  let salesRow = null;
  const sales = ctx.ss.getSheetByName(TABS.sales);
  if (sales && sales.getLastRow() >= 2) {
    const first = sec.values[sec.rows[0] - 1][COL.supplier - 1];
    const col = sales.getRange(1, 1, sales.getLastRow(), 1).getValues();
    let lastOf = 0;
    col.forEach(function (r, i) { if (norm(r[0]) === norm(first)) lastOf = i + 1; });
    if (lastOf) {
      const t2 = {}; t2[3] = String(b.name).trim(); if (b.asin) t2[4] = String(b.asin).trim();
      salesRow = insertBelow_(ctx, sales, lastOf, t2);
    }
  }

  const sh = ensureTab(ctx.ss, TABS.deskProducts, PRODUCT_HEAD, [1, 5]);
  if (findRow(sh, 1, b.productId)) throw new Error('A product with id ' + b.productId + ' is already in Desk products.');
  sh.appendRow([b.productId, b.supplierId, b.supplier, String(b.name).trim(), b.asin || '', num(b.cartonQty) || '', num(b.roundTo) || '',
    num(b.priceUsd) || '', num(b.minQty) || '', stamp(ctx), ctx.who]);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.planning, b.name, 'row ' + planRow, '', 'new product']);
  return { row: planRow, salesRow: salesRow };
}

// A new row under `row`: the row's supplier columns (A, B) and formulas copied, then the typed values (column number → value).
// Typed values never go over a formula.
function insertBelow_(ctx, sh, row, typed) {
  const width = sh.getLastColumn();
  sh.insertRowAfter(row);
  const src = sh.getRange(row, 1, 1, width), dst = sh.getRange(row + 1, 1, 1, width);
  const f = src.getFormulasR1C1()[0], v = src.getValues()[0];
  const out = dst.getValues()[0];
  for (let c = 0; c < width; c++) {
    if (f[c]) out[c] = f[c];
    else if (c < 2) out[c] = v[c];          // supplier name, from
    else out[c] = '';
  }
  Object.keys(typed).forEach(function (k) { const c = Number(k) - 1; if (!f[c]) out[c] = typed[k]; });
  dst.setFormulasR1C1([out.map(function (x, c) { return f[c] ? x : ''; })]);
  out.forEach(function (x, c) { if (!f[c] && x !== '' && x != null) sh.getRange(row + 1, c + 1).setValue(x); });
  return row + 1;
}

// From the Build order screen: a PO / suggested PI, saved so PO, suggested PI and confirmed PI can be compared later.
function saveBuild(ctx, b) {
  need(b, ['buildId', 'supplier', 'lines']);
  const sh = ensureTab(ctx.ss, TABS.builds, BUILD_HEAD, [1, 5, 6]);
  const row = findRow(sh, 1, b.buildId) || sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, BUILD_HEAD.length).setValues([[b.buildId, b.supplier, stamp(ctx), ctx.who, b.poNo || '', b.piNo || '',
    JSON.stringify(b.lines), JSON.stringify(b.totals || {}), b.status || 'draft']]);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.builds, b.buildId, 'row ' + row, '', (b.lines || []).length + ' lines, ' + (b.status || 'draft')]);
  return { buildId: b.buildId };
}

// From the website: a desk user marked a mail handled, accepted or rejected a proposal, or linked it to an order.
function mailState(ctx, b) {
  need(b, ['mailId']);
  const sh = ctx.ss.getSheetByName(TABS.mails);
  const row = sh ? findRow(sh, 1, b.mailId) : 0;
  if (!row) throw new Error('This mail is not in the Desk mails tab any more. Read the sheet again.');
  const cell = sh.getRange(row, MAIL_DESK_COL);
  const old = String(cell.getValue() || '');
  const value = JSON.stringify(b.state || {});
  if (old !== value) {
    sh.getRange(row, MAIL_DESK_COL, 1, 3).setValues([[value, stamp(ctx), ctx.who]]);
    ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.mails, b.mailId, 'O' + row, old, value]);
  }
  return { mailId: b.mailId };
}

// A new supplier order, from an accepted PI mail: quantities into a free order column,
// a row in "order tracking", and a row in "Desk orders".
function newOrder(ctx, b) {
  need(b, ['orderId', 'supplier', 'orderNo']);
  const n = leadingInt(b.orderNo);
  const desk = ensureTab(ctx.ss, TABS.deskOrders, DESK_HEAD, [7]);
  if (findRow(desk, 1, b.orderId)) throw new Error(b.supplier + '\'s ' + b.orderNo + ' order is already in the Desk orders tab.');
  if (b.slot == null || b.slot === '') {
    // all four order columns are in use: the quantities go to Desk order lines until a column is free (moveToColumn)
    const added = addDeskLines_(ctx, b, b.lines || [], 'PI received, no free order column');
    upsertDeskOrder(ctx, desk, b, { stage: b.stage, eta: b.eta, pending: b.pending, docs: b.docs, log: b.log,
      folder: b.folder, piDate: b.piDate, piTotal: b.piTotal });
    const tracking = addTrackingLine(ctx, b, (b.trackingLine || 'PI received, order added from the website') +
      '. No free order column in the sheet yet: quantities kept in Desk order lines');
    return { column: null, lines: added, tracking: tracking };
  }

  const sec = section(ctx.ss, b.supplier);
  const col = slotColumn(b.slot);
  const used = sec.rows.filter(function (row) { return num(sec.values[row - 1][col - 1]) > 0; });
  if (used.length) {
    throw conflict('The ' + label(sec, col) + ' column for ' + b.supplier + ' already has quantities. Mark that order arrived first, or clear the column in the sheet.',
      used.slice(0, 5).map(function (row) { return sec.values[row - 1][COL.item - 1] + ': ' + sec.values[row - 1][col - 1]; }));
  }
  const lines = (b.lines || []).map(function (l) { return { row: itemRow(sec, l.item), item: l.item, qty: Math.round(num(l.qty) || 0) }; })
    .filter(function (l) { return l.qty > 0; });

  if (n) setCell(ctx, sec.sh, sec.head, col, 'order ' + n, '(titles above ' + b.supplier + ')');
  lines.forEach(function (l) { setCell(ctx, sec.sh, l.row, col, l.qty, l.item); });

  upsertDeskOrder(ctx, desk, b, { stage: b.stage, eta: b.eta, pending: b.pending, docs: b.docs, log: b.log,
    folder: b.folder, piDate: b.piDate, piTotal: b.piTotal });
  const tracking = addTrackingLine(ctx, b, b.trackingLine || 'PI received, order added from the website');
  return { column: colLetter(col), lines: lines.length, tracking: tracking };
}

// Quantities of an order with no order column: one row each in Desk order lines (the newest row of an item counts)
function addDeskLines_(ctx, b, lines, note) {
  const sh = ensureTab(ctx.ss, TABS.deskLines, LINE_HEAD, [1]);
  const rows = lines.map(function (l) { return [b.orderId, b.supplier, l.item, Math.round(num(l.qty) || 0), stamp(ctx), ctx.who, note || '']; })
    .filter(function (r) { return r[2]; });
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, LINE_HEAD.length).setValues(rows);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.deskLines, b.orderId, '', '', rows.length + ' lines']);
  return rows.length;
}

// An order kept in Desk order lines gets a free order column: its quantities are written there (only into an empty column)
function moveToColumn(ctx, b) {
  need(b, ['orderId', 'supplier', 'orderNo', 'slot', 'lines']);
  const sec = section(ctx.ss, b.supplier);
  const col = slotColumn(b.slot);
  const used = sec.rows.filter(function (row) { return num(sec.values[row - 1][col - 1]) > 0; });
  if (used.length) {
    throw conflict('The ' + label(sec, col) + ' column for ' + b.supplier + ' already has quantities, so nothing was moved.',
      used.slice(0, 5).map(function (row) { return sec.values[row - 1][COL.item - 1] + ': ' + sec.values[row - 1][col - 1]; }));
  }
  const n = leadingInt(b.orderNo);
  const lines = b.lines.map(function (l) { return { row: itemRow(sec, l.item), item: l.item, qty: Math.round(num(l.qty) || 0) }; })
    .filter(function (l) { return l.qty > 0; });
  if (n) setCell(ctx, sec.sh, sec.head, col, 'order ' + n, '(titles above ' + b.supplier + ')');
  lines.forEach(function (l) { setCell(ctx, sec.sh, l.row, col, l.qty, l.item); });
  const desk = ensureTab(ctx.ss, TABS.deskOrders, DESK_HEAD, [7]);
  upsertDeskOrder(ctx, desk, b, {});
  const tracking = addTrackingLine(ctx, b, 'Quantities put in the ' + label(sec, col) + ' order column');
  return { column: colLetter(col), lines: lines.length, tracking: tracking };
}

// Stage, expected date, next step, documents, notes, and optionally PI quantities for an order already there.
function updateOrder(ctx, b) {
  need(b, ['orderId', 'supplier']);
  let lines = [];
  if (b.lines && b.lines.length && (b.slot == null || b.slot === '')) {
    lines = b.lines;                                   // no order column yet: the new quantities are added to Desk order lines
    addDeskLines_(ctx, b, b.lines, 'Updated quantities');
  } else if (b.lines && b.lines.length) {
    const sec = section(ctx.ss, b.supplier);
    const col = slotColumn(b.slot);
    const clashes = [];
    lines = b.lines.map(function (l) {
      const row = itemRow(sec, l.item);
      const now = num(sec.values[row - 1][col - 1]) || 0;
      if (l.seen != null && now !== (num(l.seen) || 0)) clashes.push(l.item + ': the website saw ' + (num(l.seen) || 0) + ', the sheet now has ' + now);
      return { row: row, item: l.item, qty: Math.round(num(l.qty) || 0) };
    });
    if (clashes.length) throw conflict('Someone changed these quantities in the sheet after you looked. Nothing was written. Read the sheet again and check.', clashes);
    lines.forEach(function (l) { setCell(ctx, sec.sh, l.row, col, l.qty || '', l.item); });
  }
  const desk = ensureTab(ctx.ss, TABS.deskOrders, DESK_HEAD, [7]);
  // stageSeen: the stage the sender saw. If the desk moved the order since, nothing is written (used by the mail pipeline).
  if (b.stageSeen != null) {
    const r = findRow(desk, 1, b.orderId);
    const now = r ? String(desk.getRange(r, 6).getValue()) : '';
    if (now && now !== String(b.stageSeen)) {
      throw conflict('The order moved on since this mail was read, so nothing was written.', [b.orderId + ': ' + b.stageSeen + ' → now ' + now]);
    }
  }
  upsertDeskOrder(ctx, desk, b, b.fields || {});
  const tracking = b.line ? addTrackingLine(ctx, b, b.line) : null;
  return { lines: lines.length, tracking: tracking };
}

// The order reached Lucknow and was counted: add the counted quantities to "Current in lko",
// clear the order column, then move the order to the archive tabs.
function arrived(ctx, b) {
  need(b, ['orderId', 'supplier', 'slot', 'items']);
  const sec = section(ctx.ss, b.supplier);
  const col = slotColumn(b.slot);
  const clashes = [];
  const items = b.items.map(function (it) {
    const row = itemRow(sec, it.item);
    const r = sec.values[row - 1];
    const ordered = num(r[col - 1]) || 0, lko = num(r[COL.lucknow - 1]) || 0, counted = Math.round(num(it.counted));
    if (!(counted >= 0)) clashes.push(it.item + ': enter the counted quantity (0 or more)');
    if (it.ordered != null && ordered !== (num(it.ordered) || 0)) clashes.push(it.item + ': on order was ' + (num(it.ordered) || 0) + ' on the website, the sheet now has ' + ordered);
    if (it.lkoSeen != null && lko !== (num(it.lkoSeen) || 0)) clashes.push(it.item + ': Current in lko was ' + (num(it.lkoSeen) || 0) + ' on the website, the sheet now has ' + lko + '. Check it doesn\'t already include this delivery.');
    return { row: row, item: it.item, ordered: ordered, lko: lko, counted: counted };
  });
  if (clashes.length) throw conflict('The sheet changed since you opened this, so nothing was written.', clashes);

  // rows in the same order column the website doesn't know about stay for the team to count by hand
  const listed = {}; items.forEach(function (it) { listed[it.row] = true; });
  const left = sec.rows.filter(function (row) { return !listed[row] && num(sec.values[row - 1][col - 1]) > 0; })
    .map(function (row) { return sec.values[row - 1][COL.item - 1] + ': ' + sec.values[row - 1][col - 1]; });

  items.forEach(function (it) {
    setCell(ctx, sec.sh, it.row, COL.lucknow, it.lko + it.counted, it.item);
    setCell(ctx, sec.sh, it.row, col, '', it.item);
  });
  if (!left.length) setCell(ctx, sec.sh, sec.head, col, 'order ', '(titles above ' + b.supplier + ')');

  const received = items.map(function (it) { return it.item + ' ' + it.counted + (it.counted !== it.ordered ? ' (ordered ' + it.ordered + ')' : ''); }).join('; ');
  const total = items.reduce(function (s, it) { return s + it.counted; }, 0);
  addTrackingLine(ctx, b, 'Reached Lucknow, ' + total + ' pieces counted' + (b.note ? '. ' + b.note : ''));
  const movedTracking = archiveTracking(ctx, b);
  archiveDeskOrder(ctx, b, 'Arrived in Lucknow', received);
  return { archived: b.orderId, left: left, trackingArchived: movedTracking };
}

// ---------- the pieces ----------
function section(ss, supplier) {
  const sh = tab(ss, TABS.planning);
  const last = sh.getLastRow();
  const values = sh.getRange(1, 1, last, COL.firstOrder + COL.orderSlots - 1).getValues();
  const want = norm(supplier);
  const rows = [];
  values.forEach(function (r, i) { if (norm(r[COL.supplier - 1]) === want) rows.push(i + 1); });
  if (!rows.length) throw new Error('No rows for "' + supplier + '" in column A of ' + TABS.planning + '.');
  let head = 0;
  for (let row = rows[0] - 1; row >= 1 && !head; row--) {
    const r = values[row - 1];
    for (let c = 0; c < COL.orderSlots; c++) if (/^\s*order/i.test(String(r[COL.firstOrder - 1 + c]))) { head = row; break; }
  }
  if (!head) throw new Error('Could not find the order column titles (order 23, order 24, …) above ' + supplier + '\'s rows.');
  return { sh: sh, values: values, rows: rows, head: head };
}

function itemRow(sec, item) {
  const want = norm(item);
  const hits = sec.rows.filter(function (row) { return norm(sec.values[row - 1][COL.item - 1]) === want; });
  if (!hits.length) throw new Error('"' + item + '" is not in column C under ' + sec.values[sec.rows[0] - 1][0] + '. Was it renamed in the sheet?');
  if (hits.length > 1) throw new Error('"' + item + '" is in the sheet twice (rows ' + hits.join(' and ') + '). Remove one first.');
  return hits[0];
}

function label(sec, col) { return String(sec.values[sec.head - 1][col - 1]).trim() || colLetter(col); }

function setCell(ctx, sh, row, col, value, key) {
  const cell = sh.getRange(row, col);
  const old = cell.getValue();
  if (String(old) === String(value)) return;
  cell.setValue(value);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, sh.getName(), key || ('row ' + row), colLetter(col) + row, old, value]);
}

function upsertDeskOrder(ctx, sh, b, f) {
  const row = findRow(sh, 1, b.orderId);
  const before = row ? sh.getRange(row, 1, 1, DESK_HEAD.length).getValues()[0] : DESK_HEAD.map(function () { return ''; });
  const next = before.slice();
  next[0] = b.orderId; next[1] = b.supplier;
  if (b.orderNo != null) next[2] = b.orderNo;
  if (b.ref != null) next[3] = b.ref;
  if (b.slot != null) next[4] = colLetter(slotColumn(b.slot));
  if (f.stage != null) next[5] = f.stage;
  if (f.eta != null) next[6] = f.eta;
  if (f.pending != null) next[7] = f.pending;
  if (f.docs != null) next[8] = JSON.stringify(f.docs);
  if (f.log != null) next[9] = JSON.stringify(f.log);
  next[10] = stamp(ctx); next[11] = ctx.who;
  while (next.length < DESK_HEAD.length) next.push('');
  if (f.earlierRefs != null) next[12] = [].concat(f.earlierRefs).join(', ');
  if (f.completion != null) next[13] = f.completion;
  if (f.balanceDue != null) next[14] = f.balanceDue;
  if (f.folder != null) next[15] = f.folder;
  if (f.piDate != null) next[16] = f.piDate;
  if (f.piTotal != null) next[17] = f.piTotal;
  if (f.advanceUsd != null) next[18] = f.advanceUsd;
  if (f.advanceOn != null) next[19] = f.advanceOn;
  const at = row || sh.getLastRow() + 1;
  if (sh.getLastColumn() < DESK_HEAD.length) sh.getRange(1, 1, 1, DESK_HEAD.length).setValues([DESK_HEAD]);   // titles for new columns
  sh.getRange(at, 1, 1, DESK_HEAD.length).setValues([next]);
  for (let i = 0; i < DESK_HEAD.length; i++) {
    if (i === 10 || i === 11) continue;
    if (String(before[i] == null ? '' : before[i]) !== String(next[i])) ctx.log.push([stamp(ctx), ctx.who, ctx.action, sh.getName(), b.orderId, DESK_HEAD[i], before[i], next[i]]);
  }
}

// Adds "- 2 Dec: <text> (name)" to the order's Status cell, or a new row when the order isn't there yet.
function addTrackingLine(ctx, b, text) {
  const n = leadingInt(b.orderNo);
  if (!n && !b.ref) return null;                     // orders with no number (open India orders) aren't tracked there
  const sh = tab(ctx.ss, TABS.tracking);
  const line = '- ' + Utilities.formatDate(ctx.now, ctx.tz, 'd MMM') + ': ' + text + (ctx.source === 'mail' ? ' (from mail)' : ' (' + ctx.short + ', website)');
  const row = findTracking(sh, b);
  if (row) {
    const cell = sh.getRange(row, TRACK_STATUS);
    const old = String(cell.getValue() || '');
    const value = old ? old.replace(/\s+$/, '') + '\n' + line : line;
    cell.setValue(value);
    ctx.log.push([stamp(ctx), ctx.who, ctx.action, sh.getName(), String(sh.getRange(row, 2).getValue()), 'D' + row, '(added a line)', line]);
    return { row: row, newRow: false };
  }
  const number = (n ? ordinal(n) : '') + (n && b.ref ? '/' : '') + (b.ref || '');
  const at = sh.getLastRow() + 1;
  sh.getRange(at, 1, 1, TRACK_STATUS).setValues([[trackingName(sh, b.supplier), number, '', line]]);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, sh.getName(), number, 'row ' + at, '', '(new row)']);
  return { row: at, newRow: true };
}

function findTracking(sh, b) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const vals = sh.getRange(1, 1, last, 2).getValues();
  const first = firstWord(b.supplier), n = leadingInt(b.orderNo), ref = norm(b.ref);
  const mine = [];
  for (let i = 1; i < vals.length; i++) if (firstWord(vals[i][0]) === first) mine.push(i);
  for (let k = 0; k < mine.length; k++) if (ref && norm(vals[mine[k]][1]).indexOf(ref) >= 0) return mine[k] + 1;
  for (let k = 0; k < mine.length; k++) if (n && leadingInt(vals[mine[k]][1]) === n) return mine[k] + 1;
  // the tracking tab may name the supplier differently (Sasa / Elsababy): fall back to the PI number alone
  if (ref && ref.length >= 6) for (let i = 1; i < vals.length; i++) if (norm(vals[i][1]).indexOf(ref) >= 0) return i + 1;
  return 0;
}

function trackingName(sh, supplier) {
  const last = sh.getLastRow();
  if (last >= 2) {
    const names = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < names.length; i++) if (firstWord(names[i][0]) === firstWord(supplier)) return names[i][0];
  }
  return supplier;
}

// Moves the order's "order tracking" row, unchanged, to "order tracking archive" (with when and who in front).
function archiveTracking(ctx, b) {
  const sh = tab(ctx.ss, TABS.tracking);
  const row = findTracking(sh, b);
  if (!row) return false;
  const width = Math.max(sh.getLastColumn(), TRACK_STATUS);
  const head = sh.getRange(1, 1, 1, width).getValues()[0];
  const values = sh.getRange(row, 1, 1, width).getValues()[0];
  const arch = ensureTab(ctx.ss, TABS.trackingArchive, ['Archived on', 'Archived by'].concat(head), []);
  arch.getRange(arch.getLastRow() + 1, 1, 1, width + 2).setValues([[stamp(ctx), ctx.who].concat(values)]);
  sh.deleteRow(row);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, sh.getName(), String(values[1]), 'row ' + row, '(row)', 'moved to ' + TABS.trackingArchive]);
  return true;
}

function archiveDeskOrder(ctx, b, why, received) {
  const desk = ensureTab(ctx.ss, TABS.deskOrders, DESK_HEAD, [7]);
  const arch = ensureTab(ctx.ss, TABS.deskArchive, ARCHIVE_HEAD, [7]);
  const row = findRow(desk, 1, b.orderId);
  let values;
  if (row) {
    values = desk.getRange(row, 1, 1, DESK_HEAD.length).getValues()[0];
  } else {
    values = [b.orderId, b.supplier, b.orderNo || '', b.ref || '', colLetter(slotColumn(b.slot))];
  }
  while (values.length < DESK_HEAD.length) values.push('');
  if (arch.getLastColumn() < ARCHIVE_HEAD.length) arch.getRange(1, 1, 1, ARCHIVE_HEAD.length).setValues([ARCHIVE_HEAD]);   // titles for new columns
  arch.getRange(arch.getLastRow() + 1, 1, 1, ARCHIVE_HEAD.length).setValues([
    values.slice(0, DESK_BASE).concat([stamp(ctx), ctx.who, why, received]).concat(values.slice(DESK_BASE))]);
  if (row) desk.deleteRow(row);
  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.deskOrders, b.orderId, row ? 'row ' + row : '', '(open)', 'moved to ' + TABS.deskArchive]);
}

function writeLog(ctx) {
  if (!ctx.log.length) return;
  const sh = ensureTab(ctx.ss, TABS.log, LOG_HEAD, []);
  sh.getRange(sh.getLastRow() + 1, 1, ctx.log.length, LOG_HEAD.length).setValues(ctx.log.map(function (r) {
    return r.map(function (v) { return v === null || v === undefined ? '' : (typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v); });
  }));
}

// ---------- helpers ----------
function token_() {
  const p = PropertiesService.getScriptProperties().getProperty('TOKEN');
  return p || TOKEN;
}

function tab(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error('No tab called "' + name + '" in this sheet. Rename it back, or change TABS in Code.gs.');
  return sh;
}

// textColumns: 1-based columns to keep as plain text (so 2027-01-05 stays a date written as text)
function ensureTab(ss, name, head, textColumns) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]);
    sh.setFrozenRows(1);
    (textColumns || []).forEach(function (c) { sh.getRange(1, c, 1000, 1).setNumberFormat('@'); });
  } else if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, head.length).setValues([head]);
  }
  return sh;
}

function findRow(sh, col, key) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const vals = sh.getRange(2, col, last - 1, 1).getValues();
  for (let i = 0; i < vals.length; i++) if (String(vals[i][0]).trim() === String(key).trim()) return i + 2;
  return 0;
}

function firstColumns(sh, count) {
  const rows = sh.getLastRow();
  return rows ? sh.getRange(1, 1, rows, count).getValues() : [];
}

function need(b, keys) {
  const lost = keys.filter(function (k) { return b[k] === undefined || b[k] === null || b[k] === ''; });
  if (lost.length) throw new Error('The website did not send: ' + lost.join(', ') + '.');
}

function conflict(message, list) { const e = new Error(message); e.conflicts = list; return e; }

function slotColumn(slot) {
  const s = Number(slot);
  if (!(s >= 0 && s < COL.orderSlots) || Math.floor(s) !== s) throw new Error('Order column number must be 0 to ' + (COL.orderSlots - 1) + '.');
  return COL.firstOrder + s;
}
function slotIndex(v) {
  const s = String(v || '').trim().toUpperCase();
  if (!s) return null;
  const i = s.charCodeAt(0) - 64 - COL.firstOrder;
  return i >= 0 && i < COL.orderSlots ? i : null;
}
function colLetter(col) { let s = ''; while (col > 0) { const m = (col - 1) % 26; s = String.fromCharCode(65 + m) + s; col = Math.floor((col - 1) / 26); } return s; }
function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase(); }
function firstWord(s) { return norm(s).split(/[\s(]/)[0]; }
function num(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''));
  return isFinite(n) ? n : null;
}
function leadingInt(s) { const m = String(s || '').match(/^\s*(\d+)/); return m ? parseInt(m[1], 10) : null; }
function ordinal(n) { const t = n % 100; return n + (t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')); }
function stamp(ctx) { return Utilities.formatDate(ctx.now, ctx.tz, 'yyyy-MM-dd HH:mm'); }
function dateText(v, tz, withTime) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, withTime ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd');
  return String(v || '').trim();
}
function parseJson(v, fallback) { try { return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } }

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Run this once from the editor (select testFeed, press Run) to check the feed before deploying.
function testFeed() {
  const out = JSON.parse(doGet({ parameter: { token: token_() } }).getContent());
  Logger.log(out.ok ? ('OK: ' + out.planning.length + ' planning rows, ' + out.amazon.length + ' Amazon rows, ' +
    out.openSale.length + ' open-sale rows, ' + out.deskOrders.length + ' desk orders') : ('Problem: ' + out.error));
}

// Run once from the editor after pasting this version: Google asks for Google Drive access (Allow), and the log shows
// whether this account can open Sarah's folder in Direct imports. Reads only.
function testDrive() {
  const id = readSettings(SpreadsheetApp.getActiveSpreadsheet())['folder:sarah'] || '128hAzS5DMdr8vvgmDKe7TQgqh1VAnNFR';
  const f = DriveApp.getFolderById(id), it = f.getFolders();
  let n = 0;
  while (it.hasNext() && n < 100) { it.next(); n++; }
  Logger.log('Drive OK as ' + Session.getEffectiveUser().getEmail() + ': "' + f.getName() + '" has ' + n + ' order folders.');
}
