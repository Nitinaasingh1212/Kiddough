/**
 * @OnlyCurrentDoc
 *
 * KidDough reorder desk: a read-only feed of this Google Sheet for the website.
 *
 * The website calls this script's web app URL every couple of minutes and gets back only the
 * columns the reorder engine needs. The script can't change the sheet, and @OnlyCurrentDoc
 * limits it to this one spreadsheet.
 *
 * Set up (once):
 *   1. In the Google Sheet: Extensions → Apps Script. Replace everything in Code.gs with this file.
 *   2. Change TOKEN below to a long random string, and put the same string in js/config.js.
 *   3. Deploy → New deployment → type "Web app".
 *        Execute as: Me.  Who has access: Anyone.  Deploy, then allow access when Google asks.
 *   4. Copy the web app URL (it ends in /exec) into js/config.js as sheetUrl.
 * After editing this file later: Deploy → Manage deployments → edit (pencil) → Version: New version → Deploy.
 * The URL stays the same.
 */

const TOKEN = 'CHANGE-ME-to-a-long-random-string';

// Tab names, as they appear in the sheet.
const TABS = {
  planning: 'Final Manage Inventory',        // A:M  supplier, from, item, asin, monthly estimate, Lucknow, Amazon, …, order 23–26
  sales: 'Copy of Final Manage Inventory',   // A:I  … Amazon sale (H), daily open sale (I)
  amazon: 'Amazon FBA Report',               // picked by header: snapshot-date, asin, units-shipped-t30, units-shipped-t90
  openSale: 'Daily Open Sale'                // from row 2: B (code), BO (September sale), EB (this month so far, scaled to 30 days)
};

function doGet(e) {
  try {
    if (!e || !e.parameter || e.parameter.token !== TOKEN) {
      return reply({ ok: false, error: 'Wrong or missing token. Check that js/config.js has the same sheetToken as TOKEN in Code.gs.' });
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const planning = firstColumns(tab(ss, TABS.planning), 13);
    const sales = firstColumns(tab(ss, TABS.sales), 9);

    const amazonValues = tab(ss, TABS.amazon).getDataRange().getValues();
    const head = amazonValues[0].map(function (h) { return String(h).trim(); });
    const wanted = ['snapshot-date', 'asin', 'units-shipped-t30', 'units-shipped-t90'];
    const idx = wanted.map(function (h) { return head.indexOf(h); });
    const lost = wanted.filter(function (h, i) { return idx[i] < 0; });
    if (lost.length) throw new Error('The "' + TABS.amazon + '" tab has no column called: ' + lost.join(', ') + '.');
    const amazon = amazonValues.slice(1)
      .filter(function (r) { return r[idx[1]]; })
      .map(function (r) { return idx.map(function (i) { return r[i]; }); });

    const os = tab(ss, TABS.openSale);
    const last = os.getLastRow();
    let openSale = [];
    if (last >= 2) {
      const codes = os.getRange('B2:B' + last).getValues();
      const sep = os.getRange('BO2:BO' + last).getValues();
      const now = os.getRange('EB2:EB' + last).getValues();
      openSale = codes.map(function (r, i) { return [r[0], sep[i][0], now[i][0]]; }).filter(function (r) { return r[0]; });
    }

    return reply({
      ok: true,
      title: ss.getName(),
      readAt: new Date().toISOString(),
      timeZone: ss.getSpreadsheetTimeZone(),
      planning: planning,
      sales: sales,
      amazon: amazon,
      openSale: openSale
    });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  }
}

function tab(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error('No tab called "' + name + '" in this sheet. Rename it back, or change TABS in Code.gs.');
  return sh;
}

function firstColumns(sh, count) {
  const rows = sh.getLastRow();
  return rows ? sh.getRange(1, 1, rows, count).getValues() : [];
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Run this once from the editor (select testFeed, press Run) to check the feed before deploying.
function testFeed() {
  const out = JSON.parse(doGet({ parameter: { token: TOKEN } }).getContent());
  Logger.log(out.ok ? ('OK: ' + out.planning.length + ' planning rows, ' + out.amazon.length + ' Amazon rows, ' +
    out.openSale.length + ' open-sale rows') : ('Problem: ' + out.error));
}
