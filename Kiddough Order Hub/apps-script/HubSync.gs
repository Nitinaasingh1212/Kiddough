/**
 * Order Hub → Google Sheet: puts Amazon's FBA Inventory report into the "Amazon FBA Report" tab,
 * the same as pasting the downloaded file there by hand. The sheet's formulas then update Amazon stock.
 *
 * Set up (once), in the Google Sheet: Extensions → Apps Script
 *   1. Next to Code.gs: + (Add a file) → Script → name it HubSync → paste this whole file.
 *   2. In Code.gs, inside doPost, add this line just above  else throw new Error('Unknown change ...
 *        else if (body.action === 'amazonFbaReport') out = amazonFbaReport(ctx, body);
 *   3. Deploy → Manage deployments → edit (pencil) → Version: New version → Deploy. The /exec link stays the same.
 *   4. In the Order Hub's .env: SHEET_URL=<the /exec link> and SHEET_TOKEN=<the TOKEN script property>. Restart the hub.
 *
 * What it does on every send (under the same lock as the desk's changes):
 *   - refuses a report without snapshot-date, asin, units-shipped-t30 and units-shipped-t90 (wrong report);
 *   - copies what the tab holds now into "Amazon FBA Report (previous)" (one step back, overwritten each time);
 *   - clears only the report's own columns (A to the last Amazon-style header such as "units-shipped-t30"),
 *     so formula columns you keep to the right of the report, after a blank or a differently named header, stay;
 *   - writes the header and the rows (numbers as numbers, text that starts with = + - @ kept as text);
 *   - adds one line to "Desk log".
 */
const HUB_FBA_NEEDS = ['snapshot-date', 'asin', 'units-shipped-t30', 'units-shipped-t90'];
const HUB_FBA_PREVIOUS = 'Amazon FBA Report (previous)';
const HUB_FBA_MAX_ROWS = 20000;

function amazonFbaReport(ctx, b) {
  const head = (b.headers || []).map(function (h) { return String(h).trim(); });
  const lost = HUB_FBA_NEEDS.filter(function (h) { return head.indexOf(h) < 0; });
  if (lost.length) throw new Error('This is not the FBA Inventory report: it has no ' + lost.join(', ') + ' column. Nothing was changed.');
  const rows = b.rows || [];
  if (!rows.length) throw new Error('The report has no rows. Nothing was changed.');
  if (rows.length > HUB_FBA_MAX_ROWS) throw new Error('The report has ' + rows.length + ' rows (more than ' + HUB_FBA_MAX_ROWS + '). Nothing was changed.');

  const sh = tab(ctx.ss, TABS.amazon);
  // Width of the report already in the tab: the run of Amazon-style headers (lower case, digits, hyphens) from column A.
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const oldHead = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  let oldWidth = 0;
  while (oldWidth < oldHead.length && /^[a-z0-9-]+$/.test(String(oldHead[oldWidth]).trim())) oldWidth++;
  const width = Math.max(oldWidth, head.length);
  const lastRow = sh.getLastRow();
  const oldRows = Math.max(lastRow - 1, 0);

  // One step back, in case the send went wrong.
  if (lastRow >= 1 && oldWidth > 0) {
    const prev = ctx.ss.getSheetByName(HUB_FBA_PREVIOUS) || ctx.ss.insertSheet(HUB_FBA_PREVIOUS);
    prev.clearContents();
    const old = sh.getRange(1, 1, lastRow, oldWidth).getValues();
    prev.getRange(1, 1, old.length, oldWidth).setValues(old);
  }

  if (lastRow >= 1) sh.getRange(1, 1, lastRow, width).clearContent();
  const values = rows.map(function (r) { return head.map(function (_, i) { return hubCell_(r[i]); }); });
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  sh.getRange(2, 1, values.length, head.length).setValues(values);

  ctx.log.push([stamp(ctx), ctx.who, ctx.action, TABS.amazon, String(b.reportId || ''), 'A1:' + colLetter(head.length) + (values.length + 1),
    oldRows + ' rows', values.length + ' rows from Order Hub (Amazon report ' + (b.reportId || '?') + ')']);
  return { rows: values.length, replaced: oldRows };
}

function hubCell_(v) {
  const s = v == null ? '' : String(v).trim();
  if (s === '') return '';
  if (/^-?\d+(\.\d+)?$/.test(s) && s.length < 16) return Number(s);
  if (/^[=+\-@]/.test(s)) return "'" + s;
  return s;
}
