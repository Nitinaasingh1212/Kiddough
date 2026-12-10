/**
 * Amazon return requests → the orders sheet (Easyship self-ship phone orders): its own web app, apart from Code.gs.
 *
 * The mail computer (mail-pipeline/returns_sync.py) sends each new "Return authorisation notification" mail here.
 * For each one, under a lock:
 *   1. the token is checked
 *   2. a mail already logged (Return log tab) is skipped, and so is an order already in the Return tab
 *      (the team logs returns by hand too), unless the call says allowRepeat
 *   3. the order is found in orders column D (the text shown, so HYPERLINK cells are found too);
 *      on two rows, the one with the latest date in column C
 *   4. a new row is inserted at the top of Return, under 5 empty rows that are always kept free above the entries
 *      (rows 3 to 7, under the note in row 2; if there are fewer, empty rows are added). It takes the formats and
 *      dropdowns of the entry below it, and is filled from the orders row and the mail (see buildReturn_)
 *   5. optional: the reason and comment are added on a new line in one orders column (script property
 *      ORDERS_COMMENT_COLUMN, e.g. P). Empty = off, and then the orders tab is only read.
 *   6. one line in the Return log tab
 * SAFE-T claim mails (action logClaim) go the same way to the Safetyclaimfuture tab: a new row under its 5 empty
 * top rows for each mail (claim filed, and every status update), with the order id, a status and the claim's details.
 * Nothing is deleted or overwritten: rows are inserted, the orders cell only ever gets a line added.
 * Columns are used by letter, not by header (the headers no longer match what the columns hold).
 *
 * Set up (in the orders Google Sheet): Extensions → Apps Script → a new file ReturnsSync.gs with this text.
 * Project Settings → Script properties: TOKEN = a long random text (the same as ORDERS_SHEET_TOKEN in the
 * mail computer's .env). Deploy → New deployment → Web app, Execute as: Me, Who has access: Anyone.
 * The /exec URL goes in .env as ORDERS_SHEET_URL.
 */

const RS = { orders: 'orders', ret: 'Return', log: 'Return log', insertAt: 3, cols: 18,   // Return: A..R, entries from row 3
  claims: 'Safetyclaimfuture', claimsAt: 2, claimCols: 4,                                    // A order id, B status, C remarks, D notes
  keepBlank: 5 };                                                                            // empty rows kept at the top
const LOG_HEAD = ['When', 'Mail key', 'Order id', 'What', 'Return row', 'orders row', 'Note'];

function doGet() {
  return rsReply_({ ok: true, script: 'ReturnsSync', tabs: [RS.orders, RS.ret, RS.claims, RS.log] });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return rsReply_({ ok: false, error: 'Not JSON.' }); }
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token || b.token !== token) return rsReply_({ ok: false, error: 'Wrong or missing token.' });
  let ss;
  try { ss = rsBook_(); } catch (err) { return rsReply_({ ok: false, error: String(err.message || err) }); }
  try {
    if (b.action === 'preview') return rsReply_(Object.assign({ ok: true }, buildReturn_(ss, b)));   // reads only
    if (b.action !== 'logReturn' && b.action !== 'logClaim') return rsReply_({ ok: false, error: 'Unknown action: ' + b.action });
    const lock = LockService.getDocumentLock();
    if (!lock.tryLock(30000)) return rsReply_({ ok: false, error: 'The sheet is busy. Try again.' });
    try { return rsReply_(Object.assign({ ok: true }, b.action === 'logClaim' ? logClaim_(ss, b) : logReturn_(ss, b))); }
    finally { lock.releaseLock(); }
  } catch (err) {
    return rsReply_({ ok: false, error: String(err && err.message || err) });
  }
}

// The orders sheet: the one this script is attached to (Extensions → Apps Script), or script property SHEET_ID
// (the long id in the sheet's link) for a project made on script.google.com
function rsBook_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('No sheet: open Apps Script from the Google Sheet (Extensions → Apps Script), or set the SHEET_ID script property.');
  return ss;
}

function rsReply_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function tab_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error('No tab named "' + name + '".');
  return sh;
}

function logTab_(ss) {
  let sh = ss.getSheetByName(RS.log);
  if (!sh) { sh = ss.insertSheet(RS.log); sh.appendRow(LOG_HEAD); sh.setFrozenRows(1); }
  return sh;
}

// rows (1-based) of a tab whose column D shows exactly this order id
function findOrder_(sh, orderId) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 4, last - 1, 1).createTextFinder(orderId).matchEntireCell(true).findAll().map(function (r) { return r.getRow(); });
}

// A new row for an entry at the top of a tab: RS.keepBlank empty rows are kept free from firstRow down (the team types
// into them), so empty rows are added when there are fewer; the entry's row is inserted right under them, above the
// newest entry, with that entry's formats and dropdowns. Nothing below moves except down. Returns the new row.
function newTopRow_(sh, firstRow, cols) {
  const width = Math.max(cols, sh.getLastColumn());
  const look = Math.max(0, Math.min(sh.getMaxRows() - firstRow + 1, 200));
  const vals = look ? sh.getRange(firstRow, 1, look, cols).getDisplayValues() : [];
  let blanks = 0;
  while (blanks < vals.length && vals[blanks].every(function (x) { return !String(x).trim(); })) blanks++;
  const hasEntries = blanks < vals.length;
  function looksLikeBelow(row, n) {                       // formats and dropdowns of the entry below
    const below = sh.getRange(row + n, 1, 1, width);
    for (let i = 0; i < n; i++) {
      const dest = sh.getRange(row + i, 1, 1, width);
      below.copyTo(dest, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      below.copyTo(dest, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    }
  }
  if (!hasEntries) {                                      // nothing in the tab yet: the row under the empty ones
    const at = firstRow + RS.keepBlank;
    if (sh.getMaxRows() < at) sh.insertRowsAfter(sh.getMaxRows(), at - sh.getMaxRows());
    return at;
  }
  if (blanks < RS.keepBlank) {
    sh.insertRowsBefore(firstRow, RS.keepBlank - blanks);
    looksLikeBelow(firstRow, RS.keepBlank - blanks);
    blanks = RS.keepBlank;
  }
  const at = firstRow + blanks;                           // the newest entry is here now; the new row goes above it
  sh.insertRowBefore(at);
  looksLikeBelow(at, 1);
  return at;
}

function asTime_(v) { return v instanceof Date ? v.getTime() : 0; }
function txt_(v) { return v == null ? '' : String(v).trim(); }
function joinLines_() { return Array.prototype.slice.call(arguments).map(txt_).filter(String).join('\n'); }

// What would be written, without writing anything
function buildReturn_(ss, b) {
  ['orderId', 'mailKey'].forEach(function (k) { if (!b[k]) throw new Error('Missing ' + k + '.'); });
  const orderId = txt_(b.orderId);
  const ret = tab_(ss, RS.ret), orders = tab_(ss, RS.orders);
  const inReturn = findOrder_(ret, orderId);
  const hits = findOrder_(orders, orderId);
  let row = null, other = [];
  if (hits.length) {
    const rows = hits.map(function (r) { return { r: r, v: orders.getRange(r, 1, 1, RS.cols).getValues()[0] }; });
    rows.sort(function (a, c) { return asTime_(c.v[2]) - asTime_(a.v[2]); });   // latest order date first
    row = rows[0]; other = rows.slice(1).map(function (x) { return x.r; });
  }
  const reason = txt_(b.reason) || 'Reason not given in the mail';
  const v = new Array(RS.cols).fill('');
  const o = row ? row.v : null;
  if (o) {
    v[0] = o[0]; v[1] = o[1]; v[2] = o[2];                  // A State, B City, C Date (the order date)
    v[4] = o[4]; v[5] = o[5]; v[6] = o[6]; v[7] = o[7];      // E Size, F Product, G Name, H Number
    v[8] = o[8];                                             // I measurements / alternate number
    v[9] = joinLines_(o[9], o[10]);                          // J: orders J, then orders K
    v[11] = o[13];                                           // L: orders N (cancellation reason)
    v[16] = o[16]; v[17] = o[17];                            // Q, R (the AWB)
  } else {
    v[2] = b.requestDate ? new Date(b.requestDate + 'T00:00:00') : '';
    v[5] = txt_(b.item).slice(0, 80);
    v[9] = 'order not in orders tab';
  }
  v[3] = '=HYPERLINK("https://sellercentral.amazon.in/orders-v3/order/' + orderId + '", "' + orderId + '")';
  v[10] = 'Open';                                            // K status
  v[12] = joinLines_(reason, b.comment);                     // M Customer Comment; N, O are the team's
  return { orderId: orderId, values: v.map(function (x) { return x instanceof Date ? Utilities.formatDate(x, ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd') : x; }),
    _values: v, ordersRow: row ? row.r : null, otherOrdersRows: other, alreadyInReturn: inReturn,
    commentColumn: PropertiesService.getScriptProperties().getProperty('ORDERS_COMMENT_COLUMN') || '' };
}

function logReturn_(ss, b) {
  const log = logTab_(ss), when = new Date();
  const keys = log.getLastRow() > 1 ? log.getRange(2, 2, log.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  if (keys.indexOf(String(b.mailKey)) >= 0) return { skipped: true, why: 'mail already logged' };
  const p = buildReturn_(ss, b);
  if (p.alreadyInReturn.length && !b.allowRepeat) {
    log.appendRow([when, b.mailKey, p.orderId, 'skipped', '', p.ordersRow || '', 'already in Return tab, row ' + p.alreadyInReturn.join(', ')]);
    return { skipped: true, why: 'already in Return tab', rows: p.alreadyInReturn };
  }
  const ret = tab_(ss, RS.ret);
  const at = newTopRow_(ret, RS.insertAt, RS.cols);          // under the 5 empty rows at the top
  ret.getRange(at, 1, 1, RS.cols).setValues([p._values]);
  // optional: a line added to the orders row (never replacing what is there)
  let added = '';
  const col = p.commentColumn.toUpperCase();
  if (col && p.ordersRow && /^[A-Z]{1,2}$/.test(col)) {
    const cell = tab_(ss, RS.orders).getRange(col + p.ordersRow), now = txt_(cell.getValue()), line = p._values[12];
    if (cell.getFormula()) added = 'orders ' + col + p.ordersRow + ' has a formula, left alone';
    else if (now.indexOf(line) < 0) { cell.setValue(now ? now + '\n' + line : line); added = 'comment added to orders ' + col + p.ordersRow; }
  }
  const note = [p.ordersRow ? '' : 'order not in orders tab', p.otherOrdersRows.length ? 'also on orders row ' + p.otherOrdersRows.join(', ') : '',
    p.alreadyInReturn.length ? 'also in Return row ' + p.alreadyInReturn.map(function (r) { return r + 1; }).join(', ') : '', added].filter(String).join('; ');
  log.appendRow([when, b.mailKey, p.orderId, 'Return row added', at, p.ordersRow || '', note]);
  return { added: true, returnRow: at, ordersRow: p.ordersRow, note: note };
}

// A SAFE-T claim mail → a new row in Safetyclaimfuture (under its 5 empty top rows): one for the claim being filed and
// one for every status update. b: { mailKey (one per claim, kind and day), orderId, claimId, kind: 'filed'|'updated',
// date (yyyy-mm-dd), reason, issue }. Amazon's update mails don't say the new status: the row says to check Seller Central.
function logClaim_(ss, b) {
  ['orderId', 'mailKey', 'claimId'].forEach(function (k) { if (!b[k]) throw new Error('Missing ' + k + '.'); });
  const log = logTab_(ss), when = new Date();
  const keys = log.getLastRow() > 1 ? log.getRange(2, 2, log.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  if (keys.indexOf(String(b.mailKey)) >= 0) return { skipped: true, why: 'mail already logged' };
  const sh = tab_(ss, RS.claims);
  const day = b.date ? Utilities.formatDate(new Date(b.date + 'T12:00:00'), ss.getSpreadsheetTimeZone(), 'd MMM yyyy') : '';
  const filed = b.kind === 'filed';
  const v = [
    txt_(b.orderId),
    filed ? 'Pending' : 'need to check',
    filed ? 'SAFE-T claim ' + b.claimId + ' filed' + (day ? ' on ' + day : '') + ' (from mail)'
          : 'SAFE-T claim ' + b.claimId + ': status changed' + (day ? ' on ' + day : '') + ', see Manage SAFE-T Claims in Seller Central (from mail)',
    filed ? joinLines_(b.reason ? 'Reason: ' + b.reason : '', b.issue ? 'Issue: ' + b.issue : '') : ''
  ];
  const at = newTopRow_(sh, RS.claimsAt, RS.claimCols);
  sh.getRange(at, 1, 1, RS.claimCols).setValues([v]);
  log.appendRow([when, b.mailKey, txt_(b.orderId), filed ? 'SAFE-T claim filed' : 'SAFE-T claim update', RS.claims + ' row ' + at, '', 'claim ' + b.claimId]);
  return { added: true, row: at };
}

// Run from the editor to check the setup: reads the tabs, writes nothing
function testReturnsSetup() {
  const ss = rsBook_();
  Logger.log('sheet: ' + ss.getName());
  Logger.log('orders rows: ' + tab_(ss, RS.orders).getLastRow() + ', Return rows: ' + tab_(ss, RS.ret).getLastRow() +
    ', ' + RS.claims + ' rows: ' + tab_(ss, RS.claims).getLastRow() +
    ', TOKEN set: ' + !!PropertiesService.getScriptProperties().getProperty('TOKEN') +
    ', orders comment column: ' + (PropertiesService.getScriptProperties().getProperty('ORDERS_COMMENT_COLUMN') || 'off'));
}
