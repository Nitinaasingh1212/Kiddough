/*
  Sheet mode: turns the Google Sheet feed (apps-script/Code.gs) into the engine's input.

  The split:
    from the sheet  → her monthly estimate, Lucknow stock, Amazon stock, the quantities in the order
                      columns, Amazon sales and other-channel sales (live, typed by the on-ground team)
    from the desk   → suppliers, lead times, targets, pack sizes, minimums, which order each order
                      column means, open-order arrival dates (js/data.js and Products and rules)
  Rows are matched by the item name in column C of "Final Manage Inventory".
*/
(function (root) {
  'use strict';

  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase(); }
  function num(v) {
    if (v === '' || v == null) return null;
    var n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''));
    return isFinite(n) ? n : null;
  }
  // the calendar date in this browser's time zone (toISOString would shift it to UTC and can lose a day)
  function isoDate(v) {
    if (!v) return null;
    var d = new Date(v);
    if (isNaN(d)) return null;
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function firstBy(rows, col) {
    var m = {};
    (rows || []).slice(1).forEach(function (r) { var k = norm(r[col]); if (k && !(k in m)) m[k] = r; });
    return m;
  }

  // Applies the feed to data in place and returns what happened, for the banner.
  function apply(data, feed) {
    var report = { title: feed.title || 'Google Sheet', readAt: feed.readAt || new Date().toISOString(), matched: 0, missing: [], newRows: [] };
    var plan = firstBy(feed.planning, 2);
    var sales = firstBy(feed.sales, 2);
    var amazon = {}, snapshot = null;
    (feed.amazon || []).forEach(function (r) {
      var a = String(r[1] || '').trim();
      if (a && !amazon[a]) amazon[a] = { t30: num(r[2]) || 0, t90: num(r[3]) || 0 };
      var d = isoDate(r[0]); if (d && (!snapshot || d > snapshot)) snapshot = d;
    });
    var openSale = {};
    (feed.openSale || []).forEach(function (r) { var k = norm(r[0]); if (k && !openSale[k]) openSale[k] = { sep: num(r[1]), now: num(r[2]) }; });

    var cols = data.orderColumns || {};
    var known = {};
    data.products.forEach(function (p) {
      var r = plan[norm(p.name)];
      if (!r) { report.missing.push(p.name); return; }
      known[norm(p.name)] = true;
      report.matched++;
      var c = sales[norm(p.name)] || [];
      var map = cols[p.supplier] || [];
      p.manualMonthly = num(r[4]);
      p.lucknow = num(r[5]) || 0;
      p.amazon = num(r[6]) || 0;
      // Order columns J:M: a number in the sheet wins. Lines the desk made (from a PI mail or a new order)
      // stay while the sheet's cell for that order is still blank.
      var fromSheet = [];
      [9, 10, 11, 12].forEach(function (col, i) {
        var q = num(r[col]);
        if (q > 0 && map[i]) fromSheet.push({ order: map[i], qty: Math.round(q) });
      });
      var inSheet = fromSheet.map(function (l) { return l.order; });
      var kept = (p.onOrder || []).filter(function (l) {
        return inSheet.indexOf(l.order) < 0 && (map.indexOf(l.order) < 0 || l.desk);
      });
      p.onOrder = fromSheet.concat(kept);
      var f = p.asin ? amazon[p.asin] : null;
      p.amazon30 = f ? f.t30 : num(c[7]);
      p.other30 = (p.asin || p.code) ? num(c[8]) : null;
      p.trend = f ? { amazonT30: f.t30, amazonT90: f.t90 } : null;
      var o = openSale[norm(p.asin || p.code || '')];
      p.otherTrend = o ? { sep: o.sep, nov: o.now == null ? null : Math.round(o.now * 10) / 10 } : null;
    });

    // rows that belong to a known supplier but aren't in the product list yet
    var supplierNames = {};
    data.suppliers.forEach(function (s) { supplierNames[norm(s.name)] = true; });
    (feed.planning || []).slice(1).forEach(function (r) {
      var k = norm(r[2]);
      var hasNumbers = r.slice(4, 13).some(function (v) { return num(v) > 0; });
      if (k && hasNumbers && supplierNames[norm(r[0])] && isNaN(Number(r[2])) && !known[k] && report.newRows.indexOf(String(r[2]).trim()) < 0) {
        report.newRows.push(String(r[2]).trim());
      }
    });

    var readDate = isoDate(report.readAt);
    data.sources = [
      { id: 'sheet', name: 'Google Sheet', updated: readDate, time: report.readAt, note: 'Read live from "' + report.title + '"' },
      { id: 'amazon', name: 'Amazon report', updated: snapshot || readDate, note: 'snapshot-date in the Amazon FBA Report tab' }
    ];
    data.sheet = report;
    return report;
  }

  async function fetchFeed(cfg) {
    if (!cfg.sheetUrl) throw new Error('No sheet address yet. Put the Apps Script web app URL in js/config.js as sheetUrl.');
    var url = cfg.sheetUrl + (cfg.sheetUrl.indexOf('?') < 0 ? '?' : '&') + 'token=' + encodeURIComponent(cfg.sheetToken || '') + '&t=' + Date.now();
    var res;
    try {
      res = await fetch(url, { method: 'GET', redirect: 'follow', cache: 'no-store' });
    } catch (e) {
      throw new Error('Could not reach the sheet feed. Check the URL in js/config.js, and that the web app is deployed with access for "Anyone".');
    }
    if (!res.ok) throw new Error('The sheet feed answered ' + res.status + '.');
    var text = await res.text();
    var feed;
    try { feed = JSON.parse(text); }
    catch (e) { throw new Error('The sheet feed did not send data. Usually the web app needs "Who has access: Anyone", or a new deployment version.'); }
    if (!feed.ok) throw new Error(feed.error || 'The sheet feed reported a problem.');
    // signature of the numbers only (readAt changes on every read)
    feed._sig = JSON.stringify([feed.planning, feed.sales, feed.amazon, feed.openSale]);
    return feed;
  }

  root.SheetSync = { apply: apply, fetchFeed: fetchFeed, num: num, norm: norm, localDate: isoDate };
})(window);
