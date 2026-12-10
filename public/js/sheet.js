/*
  Sheet mode: turns the Google Sheet feed (apps-script/Code.gs) into the engine's input.

  The split:
    from the sheet  → her monthly estimate, Lucknow stock, Amazon stock, the quantities in the order
                      columns, Amazon sales and other-channel sales (live, typed by the on-ground team)
    from the desk   → suppliers, lead times, targets, pack sizes, minimums (js/data.js and Products and rules)
    from both       → open orders: js/data.js to start with, then the Desk orders and archive tabs that the
                      website writes (stage, expected date, which order column each order uses)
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

  // Which order each of a supplier's four order columns (J:M) holds right now. Starts from js/data.js,
  // then follows the sheet: archived orders free their column, and the Desk orders tab (written by the
  // website) says which column a new order went into. Also brings each order's stage, date, next step,
  // documents and notes from the Desk orders tab, so every desk user sees the same.
  function orderSlots(data, feed) {
    var cols = {};
    Object.keys(data.orderColumns || {}).forEach(function (k) { cols[k] = (data.orderColumns[k] || []).slice(); });
    var archived = {};
    (feed.archived || []).forEach(function (id) { archived[id] = true; });
    data.orders = data.orders.filter(function (o) { return !archived[o.id]; });
    Object.keys(cols).forEach(function (k) { cols[k] = cols[k].map(function (id) { return archived[id] ? null : id; }); });

    var supByName = {};
    data.suppliers.forEach(function (s) { supByName[norm(s.name)] = s; });
    (feed.deskOrders || []).forEach(function (d) {
      var sup = supByName[norm(d.supplier)];
      if (!sup || archived[d.id]) return;
      var o = data.orders.filter(function (x) { return x.id === d.id; })[0];
      if (!o) {
        o = { id: d.id, supplier: sup.id, no: d.no, ref: d.ref, stage: 0,
          eta: d.eta || root.ReorderEngine.addMonths(data.asOf, sup.leadMonths),
          docs: { insurance: false, hdfc: false, tlx: false, pl: false, boe: false, ewaybill: false }, pending: '', log: [] };
        data.orders.push(o);
      }
      if (d.no) o.no = d.no;
      if (d.ref) o.ref = d.ref;
      var stages = (data.stages || {})[sup.origin] || (data.stages || {}).China || [];
      var si = stages.indexOf(d.stage);
      if (si >= 0) o.stage = si;
      if (d.eta) o.eta = d.eta;
      if (d.pending) o.pending = d.pending;
      if (d.docs) o.docs = d.docs;
      if (d.log) o.log = d.log;
      if (d.completion) o.completion = d.completion;
      if (d.balanceDue) o.balanceDue = d.balanceDue;
      if (d.earlierRefs && d.earlierRefs.length) o.earlierRefs = d.earlierRefs;
      if (d.folder) o.folder = d.folder;                 // its folder in Google Drive
      if (d.piDate) o.piDate = d.piDate;
      if (d.piTotal != null) o.piTotal = d.piTotal;      // the PI's own total, for the request letters
      if (d.advanceUsd != null) o.advanceUsd = d.advanceUsd;
      if (d.advanceOn) o.advanceOn = d.advanceOn;
      o.inSheet = { by: d.updatedBy, on: d.updatedOn };
      if (d.slot != null) {
        var c = cols[sup.id] = (cols[sup.id] || [null, null, null, null]).map(function (x) { return x === d.id ? null : x; });
        c[d.slot] = d.id;
      }
    });
    data.orderSlots = cols;
    return cols;
  }

  // An order column (J:M) with quantities in her sheet that no order the website knows uses: shown as an order
  // "found in the sheet" (e.g. Sasa's "order 4th"), so its quantities count as on order and a mail with its PI
  // number can be linked to it. Linking gives it the number and a row in order tracking.
  function sheetOrders(data, feed, cols) {
    var rows = feed.planning || [], added = [];
    var known = {}; data.orders.forEach(function (o) { known[o.id] = true; });
    data.suppliers.forEach(function (sup) {
      var mine = [];
      rows.forEach(function (r, i) { if (norm(r[0]) === norm(sup.name)) mine.push(i); });
      if (!mine.length) return;
      var titles = null;
      for (var i = mine[0] - 1; i >= 0 && !titles; i--) {
        if ([9, 10, 11, 12].some(function (c) { return /^\s*order/i.test(String(rows[i][c] || '')); })) titles = rows[i];
      }
      var map = cols[sup.id] = cols[sup.id] || [null, null, null, null];
      [9, 10, 11, 12].forEach(function (col, k) {
        if (map[k] && known[map[k]]) return;
        if (!mine.some(function (i) { return num(rows[i][col]) > 0; })) return;
        var letter = 'JKLM'[k], title = titles ? String(titles[col] || '').trim() : '';
        var no = title.replace(/^order\s*/i, '').trim() || 'column ' + letter;
        var id = sup.id + '-col' + letter.toLowerCase();
        if (!known[id]) {
          data.orders.push({ id: id, supplier: sup.id, no: no, ref: '', stage: 0, foundInSheet: letter,
            eta: root.ReorderEngine.addMonths(data.asOf, sup.leadMonths), docs: {}, log: [],
            pending: 'Found in the sheet (column ' + letter + (title ? ', "' + title + '"' : '') + '). Link a mail with its PI number to set it up, and set its stage.' });
          known[id] = true;
          added.push(sup.name + ' ' + (title || 'column ' + letter));
        }
        map[k] = id;
      });
    });
    return added;
  }

  // Applies the feed to data in place and returns what happened, for the banner.
  function apply(data, feed) {
    var report = { title: feed.title || 'Google Sheet', readAt: feed.readAt || new Date().toISOString(), matched: 0, missing: [], newRows: [] };
    var plan = firstBy(feed.planning, 2);
    var sales = firstBy(feed.sales, 2);
    var amazon = {}, snapshot = null;
    (feed.amazon || []).forEach(function (r) {
      var a = String(r[1] || '').trim();
      if (a && !amazon[a]) amazon[a] = { t30: num(r[2]) || 0, t90: num(r[3]) || 0, t7: num(r[4]), t60: num(r[5]) };
      var d = isoDate(r[0]); if (d && (!snapshot || d > snapshot)) snapshot = d;
    });
    var openSale = {};
    (feed.openSale || []).forEach(function (r) { var k = norm(r[0]); if (k && !openSale[k]) openSale[k] = { sep: num(r[1]), now: num(r[2]) }; });
    // month by month from the "Daily Open Sale" tab (newer Code.gs only)
    var osm = feed.openSaleMonths, openMonths = {};
    if (osm && Array.isArray(osm.rows)) osm.rows.forEach(function (r) {
      var k = norm(r[0]);
      if (k && !openMonths[k]) openMonths[k] = osm.months.map(function (m, i) { return { month: m, qty: num((r[1] || [])[i]) || 0, days: osm.days[i] }; });
    });

    // products added on the website (Desk products tab), so they are on the list like the ones in js/data.js
    (feed.deskProducts || []).forEach(function (r) {
      var id = String(r.id || '').trim();
      if (!id || data.products.some(function (x) { return x.id === id; })) return;
      if (!data.suppliers.some(function (s) { return s.id === r.supplierId; })) return;
      data.products.push(root.ReorderNewProduct({ productId: id, supplierId: r.supplierId, name: r.name, asin: r.asin,
        cartonQty: r.cartonQty, roundTo: r.roundTo, priceUsd: r.priceUsd, minQty: r.minQty }));
    });

    var cols = orderSlots(data, feed);
    var found = sheetOrders(data, feed, cols);
    if (found.length) report.foundOrders = found;
    var archived = {};
    (feed.archived || []).forEach(function (id) { archived[id] = true; });
    // orders with no order column (all four were in use): their quantities from Desk order lines, the newest row of each item
    var inColumn = {};
    Object.keys(cols).forEach(function (k) { (cols[k] || []).forEach(function (id) { if (id) inColumn[id] = true; }); });
    var deskQty = {};
    (feed.deskLines || []).forEach(function (r) {
      var id = String(r.orderId || '').trim();
      if (!id || inColumn[id] || archived[id]) return;
      (deskQty[norm(r.item)] = deskQty[norm(r.item)] || {})[id] = Math.round(num(r.qty) || 0);
    });
    data.deskLineOrders = {};
    Object.keys(deskQty).forEach(function (k) { Object.keys(deskQty[k]).forEach(function (id) { data.deskLineOrders[id] = true; }); });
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
        return !archived[l.order] && inSheet.indexOf(l.order) < 0 && (map.indexOf(l.order) < 0 || l.desk);
      });
      p.onOrder = fromSheet.concat(kept);
      var dq = deskQty[norm(p.name)];
      if (dq) {
        p.onOrder = p.onOrder.filter(function (l) { return !(l.order in dq); });
        Object.keys(dq).forEach(function (id) { if (dq[id] > 0) p.onOrder.push({ order: id, qty: dq[id], desk: true }); });
      }
      var f = p.asin ? amazon[p.asin] : null;
      p.amazon30 = f ? f.t30 : num(c[7]);
      p.other30 = (p.asin || p.code) ? num(c[8]) : null;
      p.trend = f ? { amazonT30: f.t30, amazonT90: f.t90 } : null;
      var o = openSale[norm(p.asin || p.code || '')];
      p.otherTrend = o ? { sep: o.sep, nov: o.now == null ? null : Math.round(o.now * 10) / 10 } : null;
      // for "Sale history" under the line: what the Amazon report and the Daily Open Sale tab hold
      p.saleHistory = {
        amazon: f ? { t7: f.t7, t30: f.t30, t60: f.t60, t90: f.t90 } : null,
        open: openMonths[norm(p.asin || p.code || '')] || null,
        other30: p.other30
      };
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

    // Mails: from the "Desk mails" tab once the mail pipeline has synced (feed.mails is null before that,
    // and the sample mails stay). Handled / accepted / rejected come from the sheet, so every desk user sees the same.
    if (Array.isArray(feed.mails)) {
      data.mails = feed.mails.map(function (m) {
        return { id: m.id, category: m.category, from: m.from, subject: m.subject, received: m.received, snippet: m.snippet,
          attachments: m.attachments || [], ref: m.ref || { type: null, value: null, link: null }, found: m.found || [],
          proposals: m.proposals || [], status: m.status, why: m.why, returnStatus: m.returnStatus || '', auto: m.auto || [],
          replyTo: m.replyTo || '' };
      });
      data.mailState = {};
      feed.mails.forEach(function (m) {
        var st = m.desk ? JSON.parse(JSON.stringify(m.desk)) : {};
        st.props = st.props || {};
        (m.auto || []).forEach(function (i) { if (!st.props[i]) st.props[i] = 'auto'; });   // applied by the mail pipeline
        data.mailState[m.id] = st;
      });
      data.mailsFromSheet = true;
      data.mailsSyncedAt = feed.mailsSyncedAt || null;
    }

    // Build order: the catalogue from js/catalogue.js, with the sheet's "Supplier catalogue" tab winning where it has a row
    // (New order writes a PI's carton sizes, CBM and prices there).
    data.catalogue = JSON.parse(JSON.stringify(root.SUPPLIER_CATALOGUE || {}));
    (feed.catalogue || []).forEach(function (r) {
      var c = data.catalogue[r.supplier];
      if (!c) return;
      var x = c.rows.filter(function (y) { return y.row === Number(r.row); })[0];
      if (!x) { x = { row: Number(r.row) }; c.rows.push(x); }
      ['no', 'item', 'desc', 'asin', 'productId', 'cartonSize'].forEach(function (k) { if (r[k] !== '' && r[k] != null) x[k] = String(r[k]); });
      ['perCarton', 'piecesPerUnit', 'cbm', 'nw', 'gw', 'price'].forEach(function (k) { if (r[k] !== '' && r[k] != null && isFinite(Number(r[k]))) x[k] = Number(r[k]); });
      if (x.productId) { var p = data.products.filter(function (q) { return q.id === x.productId; })[0]; if (p) x.productName = p.name; }
    });
    Object.keys(data.catalogue).forEach(function (k) {
      var c = data.catalogue[k];
      c.rows.sort(function (a, b) { return a.row - b.row; });   // lines from row 900 on: products added from a PI, not in her template file
    });
    data.deskSettings = feed.deskSettings || data.deskSettings || {};   // shared: each supplier's order folder in Google Drive
    data.orderFiles = Array.isArray(feed.orderFiles) ? feed.orderFiles : (data.orderFiles || []);
    data.mailSync = feed.mailSync || null;   // "Check mail now": the request waiting for the mail computer, if any
    if (Array.isArray(feed.builds)) data.builds = feed.builds;
    if (Array.isArray(feed.replies)) data.replies = feed.replies;

    var readDate = isoDate(report.readAt);
    data.sources = [
      { id: 'sheet', name: 'Google Sheet', updated: readDate, time: report.readAt, note: 'Read live from "' + report.title + '"' },
      { id: 'amazon', name: 'Amazon report', updated: snapshot || readDate, note: 'snapshot-date in the Amazon FBA Report tab' }
    ];
    data.sheet = report;
    return report;
  }

  // Through the Cloudflare Worker (apiBase, the token stays on the Worker), or straight from the
  // Apps Script web app (sheetUrl + sheetToken, read-only).
  async function fetchFeed(cfg) {
    var url, viaWorker = !!cfg.apiBase;
    if (viaWorker) url = cfg.apiBase + '/sheet?t=' + Date.now();
    else if (cfg.sheetUrl) url = cfg.sheetUrl + (cfg.sheetUrl.indexOf('?') < 0 ? '?' : '&') + 'token=' + encodeURIComponent(cfg.sheetToken || '') + '&t=' + Date.now();
    else throw new Error('No sheet address yet. Set apiBase (with the Worker) or sheetUrl in js/config.js.');
    var res;
    try {
      res = await fetch(url, viaWorker ? { cache: 'no-store', credentials: 'same-origin' } : { method: 'GET', redirect: 'follow', cache: 'no-store' });
    } catch (e) {
      throw new Error(viaWorker
        ? 'Could not reach the Worker at ' + cfg.apiBase + '. If you opened the files without the Worker, set apiBase to \'\' in js/config.js.'
        : 'Could not reach the sheet feed. Check the URL in js/config.js, and that the web app is deployed with access for "Anyone".');
    }
    var text = await res.text();
    var feed;
    try { feed = JSON.parse(text); }
    catch (e) {
      throw new Error(viaWorker
        ? 'The Worker did not send data (status ' + res.status + '). If Cloudflare Access asked you to sign in, reload the page.'
        : 'The sheet feed did not send data. Usually the web app needs "Who has access: Anyone", or a new deployment version.');
    }
    if (!feed.ok) throw new Error(feed.error || 'The sheet feed reported a problem.');
    // signature of what the website uses (readAt changes on every read)
    feed._sig = JSON.stringify([feed.planning, feed.sales, feed.amazon, feed.openSale, feed.openSaleMonths || null, feed.deskOrders || [], feed.archived || [],
      feed.mails || [], feed.mailsSyncedAt || '', feed.replies || [], feed.catalogue || [], feed.builds || [],
      feed.deskProducts || [], feed.deskSettings || {}, feed.orderFiles || [],
      // not watchSeenMs: it changes every minute and would redraw the screen each time
      feed.mailSync ? [feed.mailSync.pending, feed.mailSync.request] : null]);
    return feed;
  }

  root.SheetSync = { apply: apply, fetchFeed: fetchFeed, num: num, norm: norm, localDate: isoDate };
})(window);
