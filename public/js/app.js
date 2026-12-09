/*
  Screens for the reorder desk. Four views, switched by the URL hash:
    #/reorder   today's order list (approve, change, skip)
    #/orders    open supplier orders and their stage
    #/mail      mails filed by order / invoice / AWB number, proposing updates
    #/settings  suppliers, products, rules and data uploads
  All numbers come from js/engine.js; all saving goes through js/api.js.
*/
(function () {
  'use strict';

  var E = window.ReorderEngine;
  var API = window.ReorderAPI;
  var $main = document.getElementById('main');
  var $dialog = document.getElementById('draft-dialog');

  var S = {
    data: null, results: [], byId: {}, suppliersById: {}, ordersById: {},
    view: 'reorder', filter: 'need', search: '', productSearch: '',
    expanded: {}, edits: {}, reasonFor: {}, errors: {}, editingOrder: null, settingsError: '',
    folderFiles: {}, folderLists: {}, folderNames: {}, linkingFolder: null
  };

  var STATUS = { runout: 'Will run out', order: 'Order now', ok: 'Enough stock', nodata: 'No sales data' };
  var FILTERS = [
    ['need', 'Needs ordering', function (r) { return r.status === 'runout' || r.status === 'order'; }],
    ['runout', 'Will run out', function (r) { return r.status === 'runout'; }],
    ['order', 'Order now', function (r) { return r.status === 'order'; }],
    ['ok', 'Enough stock', function (r) { return r.status === 'ok'; }],
    ['nodata', 'No sales data', function (r) { return r.status === 'nodata'; }],
    ['all', 'All products', function () { return true; }]
  ];
  var REASONS_CHANGE = ['Demand going up', 'Demand going down', 'Fill the container', 'Supplier minimum', 'Cash this month', 'Other'];
  var REASONS_SKIP = ['Order with the next container', 'Product being stopped', 'Stock count looks wrong', 'Already ordered outside this list', 'Other'];
  var DOCS = [['insurance', 'Insurance'], ['hdfc', 'HDFC compliance'], ['tlx', 'TLX'], ['pl', 'Packing list'], ['boe', 'BOE'], ['ewaybill', 'E-way bill']];

  // ---------- helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(n) { return n == null ? '' : E.fmt(n); }
  function fmtUsd(n) { return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function todayIso() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function usd(n) { return n == null ? '' : '$' + Math.round(n).toLocaleString('en-IN'); }
  function daysBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
  function longDate(iso) {
    return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  }
  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  function firstName(sup) { return sup.name.split(' (')[0]; }
  function orderLabel(o) { return /order/i.test(o.no) ? o.no : o.no + ' order'; }
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 3200);
  }
  function decision(id) { return S.data.decisions[id]; }
  function chosenQty(r) {
    var d = decision(r.id);
    if (d) return d.action === 'approved' ? d.qty : 0;
    return S.edits[r.id] != null ? S.edits[r.id] : r.qty;
  }

  // ---------- boot ----------
  async function boot() {
    try {
      S.data = await API.load();
    } catch (e) {
      $main.innerHTML = API.mode === 'sheet'
        ? '<div class="empty"><h2>Could not read the Google Sheet</h2><p>' + esc(e.message) + '</p>' +
          '<p class="note-line">Check: the web app URL and token in js/config.js, “Who has access: Anyone” on the deployment, ' +
          'and that you deployed a new version after editing Code.gs. To show the sample instead, set mode to \'sample\' in js/config.js.</p></div>'
        : '<div class="empty"><h2>Could not load today\'s numbers</h2><p>' + esc(e.message) +
          ' Check that the server is running and REORDER_API_BASE in index.html points to it.</p></div>';
      return;
    }
    prepare();
    recompute();
    renderChrome();
    if (window.BuildOrder) window.BuildOrder.init({ S: S, API: API, E: E, esc: esc, fmt: fmt, decision: decision, toast: toast, firstName: firstName });
    if (window.NewOrder) window.NewOrder.init({ S: S, API: API, E: E, esc: esc, fmt: fmt, toast: toast, firstName: firstName, ordinal: ordinal,
      orderLabel: orderLabel, conflictText: conflictText, recompute: recompute, render: render, renderOrders: renderOrders });
    window.addEventListener('hashchange', route);
    route();
    if (API.mode === 'sheet') {
      var secs = Math.max(30, Number(API.config.refreshSeconds) || 120);
      setInterval(function () { readSheet(false); }, secs * 1000);
    }
    if (API.writes) {
      API.whoAmI().then(function (email) { S.signedIn = email; renderChrome(); });
      // after every change written to the sheet, read it back so everyone's view is the sheet's
      window.addEventListener('sheet-written', function () { setTimeout(function () { readSheet('quiet'); }, 300); });
      if (S.data.mailSync && S.data.mailSync.pending) watchMailSync();   // someone already asked for a mail check
    }
  }

  function prepare() {
    S.data.decisions = S.data.decisions || {};
    S.data.mailState = S.data.mailState || {};
    S.data.returns = S.data.returns || [];
    S.data.mails.forEach(function (m) { var st = S.data.mailState[m.id]; if (st && st.ref) m.ref = st.ref; if (st && st.proposals) m.proposals = st.proposals; });
  }

  // A write the sheet refused: drop what the screen already showed and load the sheet's version again.
  async function reloadFromSheet() {
    try { S.data = await API.load(); prepare(); recompute(); renderChrome(); render(); }
    catch (e) { S.sheetError = { message: e.message, at: new Date().toISOString() }; renderChrome(); }
  }
  function conflictText(e) {
    var list = (e.conflicts || []).join('; ');
    return e.message + (list ? ' ' + list + (/[.!?]$/.test(list) ? '' : '.') : '');
  }

  // ---------- sheet mode: read again every couple of minutes ----------
  function clock(iso) { return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function userBusy() {
    var a = document.activeElement;
    // only typing holds a redraw back: a dropdown, tick box or button that kept the focus must not freeze the screen
    // (it did: the Mails list stayed on old mails while the header said it had read the new ones)
    return $dialog.open || !!(a && (a.tagName === 'TEXTAREA' ||
      (a.tagName === 'INPUT' && !/^(search|checkbox|radio|file|button|submit)$/.test(a.type))));
  }
  async function readSheet(manual) {
    if (S.reading) return;
    S.reading = true;
    try {
      var feed = await API.readSheet();
      S.sheetError = null;
      if (feed._sig === S.data.sheetSig) {
        S.data.sheet.readAt = feed.readAt;
        if (feed.mailSync) S.data.mailSync = feed.mailSync;   // when the mail computer last looked in
        S.data.sources.forEach(function (src) { if (src.id === 'sheet') { src.time = feed.readAt; src.updated = window.SheetSync.localDate(feed.readAt); } });
        renderChrome();
        if (manual === true) toast('No changes in the sheet. Read at ' + clock(feed.readAt) + '.');
        return;
      }
      window.SheetSync.apply(S.data, feed);
      S.data.sheetSig = feed._sig;
      recompute(); renderChrome();
      if (userBusy()) S.pendingRender = true; else render();
      if (manual !== 'quiet') toast('The sheet changed. Numbers updated at ' + clock(feed.readAt) + '.');
    } catch (e) {
      S.sheetError = { message: e.message, at: new Date().toISOString() };
      renderChrome();
      if (manual) toast('Could not read the sheet: ' + e.message);
    } finally { S.reading = false; }
  }
  document.addEventListener('focusout', function () {
    setTimeout(function () { if (S.pendingRender && !userBusy()) { S.pendingRender = false; render(); } }, 60);
  });

  function recompute() {
    S.suppliersById = {}; S.data.suppliers.forEach(function (s) { S.suppliersById[s.id] = s; });
    S.ordersById = {}; S.data.orders.forEach(function (o) { S.ordersById[o.id] = o; });
    // a mail with a PI number that an order now has (linked a moment ago): show it under that order straight away;
    // the mail pipeline files it there for good on its next run
    var byRef = {};
    S.data.orders.forEach(function (o) { if (hasNumber(o.ref)) byRef[String(o.ref).toUpperCase()] = o; });
    (S.data.mails || []).forEach(function (m) {
      var o = m.ref && m.ref.type === 'newOrder' ? byRef[String(m.ref.value).toUpperCase()] : null;
      if (o) m.ref = { type: 'order', value: o.ref, link: o.id };
    });
    S.results = E.computeAll(S.data);
    S.byId = {}; S.results.forEach(function (r) { S.byId[r.id] = r; });
  }

  function renderChrome() {
    var asOf = S.data.asOf;
    document.getElementById('freshness').innerHTML = S.data.sources.map(function (s) {
      var age = daysBetween(s.updated, asOf);
      var when = s.time ? 'read ' + clock(s.time) : E.fmtDate(s.updated);
      return '<li class="' + (age > 2 ? 'stale' : '') + '" title="' + esc(s.note) + (age > 2 ? ', ' + age + ' days old' : '') + '">' +
        esc(s.name) + ' <b>' + esc(when) + '</b></li>';
    }).join('');
    var acct = document.getElementById('account');
    acct.hidden = !S.signedIn;
    acct.innerHTML = S.signedIn ? '<span>Signed in as <b>' + esc(S.signedIn) + '</b></span><a href="/logout">Sign out</a>' : '';
    var b = document.getElementById('mode-banner');
    if (API.mode === 'sheet') {
      var sh = S.data.sheet || {};
      b.hidden = false;
      b.classList.toggle('bad', !!S.sheetError);
      b.innerHTML = (S.sheetError
        ? '<span><b>Could not read the sheet at ' + esc(clock(S.sheetError.at)) + '.</b> ' + esc(S.sheetError.message) +
          ' Showing the numbers read at ' + esc(clock(sh.readAt)) + '.</span>'
        : '<span>Simulation: numbers are read live from “' + esc(sh.title) + '”, last read at ' + esc(clock(sh.readAt)) + '. ' +
          (API.writes
            ? (S.signedIn ? 'Order updates you save are written to the sheet as ' + esc(S.signedIn) + '. Approvals stay in this browser.'
                          : '<b>Not signed in, so order updates can’t be written to the sheet.</b> Reload the page to sign in.')
            : 'Approvals and order updates stay in this browser.') +
          (sh.newRows && sh.newRows.length ? ' <b>' + sh.newRows.length + ' sheet row' + (sh.newRows.length > 1 ? 's aren’t' : ' isn’t') +
            ' in the product list yet:</b> ' + esc(sh.newRows.slice(0, 4).join(', ')) + (sh.newRows.length > 4 ? '…' : '') + '.' : '') +
          (sh.missing && sh.missing.length ? ' ' + sh.missing.length + ' products weren’t found in the sheet.' : '') + '</span>') +
        '<button type="button" data-act="read-sheet">Read the sheet now</button>' +
        '<button type="button" data-act="reset-sample">Clear approvals</button>';
    } else if (API.mode === 'sample') {
      b.hidden = false;
      b.innerHTML = '<span>Sample data from your inventory sheet as of ' + esc(longDate(asOf)) +
        '. Approvals and changes stay in this browser and no mail is sent.</span>' +
        '<button type="button" data-act="reset-sample">Reset sample data</button>';
    }
  }

  function route() {
    var v = (location.hash.replace(/^#\/?/, '') || 'reorder').split('?')[0];
    if (['reorder', 'orders', 'mail', 'build', 'settings'].indexOf(v) < 0) v = 'reorder';
    S.view = v;
    document.querySelectorAll('.tabs a').forEach(function (a) {
      if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    render();
    $main.focus({ preventScroll: true });
  }

  function render() {
    ({ reorder: renderReorder, orders: renderOrders, mail: renderMail, settings: renderSettings,
       build: function () { window.BuildOrder.render(); } })[S.view]();
    updateCounts();
  }

  function updateCounts() {
    var open = S.results.filter(function (r) { return (r.status === 'runout' || r.status === 'order') && !decision(r.id); });
    var hot = open.some(function (r) { return r.status === 'runout'; });
    var c1 = document.getElementById('count-reorder');
    c1.textContent = open.length || ''; c1.classList.toggle('hot', hot);
    document.getElementById('count-orders').textContent = S.data.orders.length || '';
    var pendingMail = S.data.mails.filter(function (m) { return !mailDone(m); }).length;
    document.getElementById('count-mail').textContent = pendingMail || '';
  }

  // =====================================================================
  // Today's order list
  // =====================================================================
  function renderReorder() {
    var res = S.results;
    var need = res.filter(FILTERS[0][2]);
    var runout = res.filter(function (r) { return r.status === 'runout'; });
    var approved = res.filter(function (r) { var d = decision(r.id); return d && d.action === 'approved'; }).length;
    var skipped = res.filter(function (r) { var d = decision(r.id); return d && d.action === 'skipped'; }).length;
    var nSup = new Set(need.map(function (r) { return r.supplier.id; })).size;

    var lede = need.length
      ? '<strong>' + need.length + ' products need ordering</strong> across ' + nSup + ' suppliers. ' +
        (runout.length ? '<strong>' + runout.length + '</strong> will run out before new stock can land.' : '')
      : 'Nothing needs ordering today.';
    if (approved || skipped) lede += ' You have approved ' + approved + ' and skipped ' + skipped + '.';

    $main.innerHTML =
      '<section class="day">' +
        '<div class="day-top"><h1>' + esc(longDate(S.data.asOf)) + '</h1>' +
          '<label class="field search"><span class="sr-only">Find a product</span>' +
          '<input type="search" id="line-search" placeholder="Find a product or ASIN" value="' + esc(S.search) + '"></label></div>' +
        '<p class="lede">' + lede + '</p>' +
        '<div class="filters" role="group" aria-label="Show">' + FILTERS.map(function (f) {
          var n = res.filter(f[2]).length;
          return '<button type="button" class="chip" data-filter="' + f[0] + '" aria-pressed="' + (S.filter === f[0]) + '">' +
            esc(f[1]) + ' <span class="n">' + n + '</span></button>';
        }).join('') + '</div>' +
      '</section>' +
      '<div class="legend" aria-label="How to read the bars">' +
        '<span><i class="sw stock"></i>In stock now</span>' +
        '<span><i class="sw incoming"></i>Already ordered, placed at its arrival</span>' +
        '<span><i class="sw gap"></i>No stock</span>' +
        '<span><i class="sw new"></i>This order, if approved</span>' +
        '<span><i class="sw lead"></i>Where an order placed today lands</span>' +
      '</div>' +
      '<div id="supplier-list"></div>';
    renderSupplierList();
  }

  function visibleRows() {
    var f = FILTERS.filter(function (x) { return x[0] === S.filter; })[0][2];
    var q = searchText();
    return S.results.filter(function (r) {
      // a search looks through every product, whichever filter is on, so a product that moved
      // to another filter (say Enough stock, after a sheet change) is still found
      if (q) {
        var p = r.product;
        return [p.name, p.asin, p.code].some(function (v) { return v && String(v).replace(/\s+/g, ' ').toLowerCase().indexOf(q) >= 0; });
      }
      // decided lines stay visible under "Needs ordering" so she can undo them
      return f(r) || (S.filter === 'need' && !!decision(r.id));
    });
  }
  function searchText() { return S.search.replace(/\s+/g, ' ').trim().toLowerCase(); }

  var pendingRender = null;
  function scheduleRender() {
    clearTimeout(pendingRender);
    pendingRender = setTimeout(function () { renderSupplierList(); updateCounts(); }, 350);
  }

  function renderSupplierList() {
    clearTimeout(pendingRender);
    var box = document.getElementById('supplier-list');
    if (!box) return;
    var a = document.activeElement, keep = a && a.dataset ? { act: a.dataset.act, id: a.dataset.id, sup: a.dataset.sup } : null;
    renderSupplierListInner(box);
    if (keep && (keep.id || keep.sup)) {
      var sel = '[data-act="' + keep.act + '"]' + (keep.id ? '[data-id="' + keep.id + '"]' : '') + (keep.sup ? '[data-sup="' + keep.sup + '"]' : '');
      var back = box.querySelector(sel); if (back) back.focus({ preventScroll: true });
    }
  }

  function renderSupplierListInner(box) {
    var rows = visibleRows();
    var searching = !!searchText();
    var filterName = FILTERS.filter(function (x) { return x[0] === S.filter; })[0][1];
    document.querySelectorAll('.filters .chip').forEach(function (c) { c.classList.toggle('dim', searching); });
    if (!rows.length) {
      box.innerHTML = searching
        ? '<div class="empty"><h2>No product matches “' + esc(S.search.trim()) + '”</h2><p>Search looks at every product name, ASIN and code.</p></div>'
        : '<div class="empty"><h2>No products match</h2><p>Try another filter.</p></div>';
      return;
    }
    var note = searching
      ? '<p class="search-note">' + rows.length + ' of all ' + S.results.length + ' products match. Clear the search to go back to <b>' + esc(filterName) + '</b>.</p>'
      : '';
    var groups = {};
    rows.forEach(function (r) { (groups[r.supplier.id] = groups[r.supplier.id] || []).push(r); });
    var order = Object.keys(groups).sort(function (a, b) {
      var ra = groups[a].filter(function (r) { return r.status === 'runout'; }).length;
      var rb = groups[b].filter(function (r) { return r.status === 'runout'; }).length;
      return rb - ra || groups[b].length - groups[a].length;
    });
    var c = collapsedSet(), nHidden = order.filter(function (sid) { return c[sid]; }).length;
    var bar = order.length > 1 ? '<div class="sup-bar">' +
      (nHidden < order.length ? '<button type="button" class="btn quiet small" data-act="sup-all" data-hide="1">Collapse all suppliers</button>' : '') +
      (nHidden ? '<button type="button" class="btn quiet small" data-act="sup-all" data-hide="0">Expand all (' + nHidden + ' hidden)</button>' : '') +
      '</div>' : '';
    box.innerHTML = note + bar + order.map(function (sid) { return supplierBlock(S.suppliersById[sid], groups[sid]); }).join('');
  }

  function supplierTotals(sup) {
    var lines = S.results.filter(function (r) {
      var d = decision(r.id);
      if (r.supplier.id !== sup.id) return false;
      if (d) return d.action === 'approved';
      return (r.status === 'runout' || r.status === 'order') && chosenQty(r) > 0;
    });
    var pcs = 0, ctn = 0, ctnKnown = true, val = 0, valKnown = false, noPrice = 0, approved = 0;
    lines.forEach(function (r) {
      var q = chosenQty(r); pcs += q;
      if (r.product.cartonQty) ctn += Math.ceil(q / r.product.cartonQty); else ctnKnown = false;
      if (r.product.priceUsd) { val += q * r.product.priceUsd; valKnown = true; } else noPrice++;
      if (decision(r.id)) approved++;
    });
    return { lines: lines.length, pcs: pcs, ctn: ctn, ctnKnown: ctnKnown, val: val, valKnown: valKnown, noPrice: noPrice, approved: approved };
  }

  function axisHTML(sup) {
    var H = S.data.rules.horizonMonths || 6, asOf = S.data.asOf, ticks = '';
    var d = new Date(asOf + 'T00:00:00Z');
    for (var i = 1; i <= H; i++) {
      var first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1)).toISOString().slice(0, 10);
      var m = E.monthsBetween(asOf, first);
      if (m >= H) break;
      ticks += '<span class="tick" style="left:' + (m / H * 100).toFixed(2) + '%">' +
        new Date(first + 'T00:00:00Z').toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) + '</span>';
    }
    var lp = Math.min(96, Math.max(4, sup.leadMonths / H * 100));
    return '<div class="axis">' + ticks + '<span class="lead-label" style="left:' + lp.toFixed(2) + '%">Order today lands ' +
      E.fmtDate(E.addMonths(asOf, sup.leadMonths)) + '</span></div>';
  }

  // Hidden suppliers (folded to their header), remembered in this browser
  function collapsedSet() {
    if (!S.collapsed) { try { S.collapsed = JSON.parse(localStorage.getItem('reorder.collapsed') || '{}') || {}; } catch (e) { S.collapsed = {}; } }
    return S.collapsed;
  }
  function saveCollapsed() { try { localStorage.setItem('reorder.collapsed', JSON.stringify(S.collapsed || {})); } catch (e) { /* private mode */ } }

  function toggleSupplier(sid) {
    var c = collapsedSet();
    var hiding = !c[sid];
    if (hiding) c[sid] = true; else delete c[sid];
    saveCollapsed();
    renderSupplierList();
    var me = document.querySelector('section.supplier[data-sup="' + sid + '"]');
    if (hiding && me) {   // hidden: go on to the next supplier
      var next = me.nextElementSibling;
      while (next && !next.matches('section.supplier')) next = next.nextElementSibling;
      (next || me).scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function setAllCollapsed(hide) {
    S.collapsed = {};
    if (hide) visibleRows().forEach(function (r) { S.collapsed[r.supplier.id] = true; });
    saveCollapsed();
    renderSupplierList();
  }

  function approvedLines(sid) {
    return S.results.filter(function (r) { var d = decision(r.id); return r.supplier.id === sid && d && d.action === 'approved'; });
  }

  function clearApproved(sid) {
    var lines = approvedLines(sid), sup = S.suppliersById[sid];
    if (!lines.length) return;
    if (!window.confirm('Clear all ' + lines.length + ' approved line' + (lines.length > 1 ? 's' : '') + ' for ' + sup.name + '?\nThey go back to the suggested quantities. Skipped lines stay skipped.')) return;
    lines.forEach(function (r) {
      var before = S.data.decisions[r.id];
      delete S.data.decisions[r.id];
      API.saveDecision({ productId: r.id, supplier: sid, action: 'undo', at: new Date().toISOString() })
        .catch(function (e) { S.data.decisions[r.id] = before; renderSupplierList(); updateCounts(); toast('Not cleared: ' + e.message); });
    });
    renderSupplierList(); updateCounts();
    toast('Cleared ' + lines.length + ' approved line' + (lines.length > 1 ? 's' : '') + ' for ' + firstName(sup) + '.');
  }

  function supplierBlock(sup, rows) {
    var t = supplierTotals(sup);
    var hidden = !!collapsedSet()[sup.id];
    var nApproved = approvedLines(sup.id).length;
    return '<section class="supplier' + (hidden ? ' collapsed' : '') + '" data-sup="' + sup.id + '" aria-labelledby="sup-' + sup.id + '">' +
      '<header class="supplier-head">' +
        '<div><h2 id="sup-' + sup.id + '"><button type="button" class="sup-toggle" data-act="sup-toggle" data-sup="' + sup.id + '" aria-expanded="' + !hidden + '"' +
          ' title="' + (hidden ? 'Show' : 'Hide') + ' ' + esc(firstName(sup)) + '\'s ' + rows.length + ' lines">' +
          '<span class="chev" aria-hidden="true">▾</span>' + esc(sup.name) +
          (hidden ? '<span class="sup-count">' + rows.length + ' line' + (rows.length > 1 ? 's' : '') + ' hidden' + (nApproved ? ', ' + nApproved + ' approved' : '') + '</span>' : '') +
          '</button></h2>' +
          '<p>' + esc(sup.origin) + '. ' + esc(sup.makes || '') + '. Orders take about ' + E.fmtMonths(sup.leadMonths) +
          ' to land; target is ' + E.fmtMonths(sup.targetMonths) + ' of stock.</p>' +
          (sup.note ? '<p class="error">' + esc(sup.note) + '</p>' : '') + '</div>' +
        '<dl class="totals">' +
          '<div><dt>Lines to order</dt><dd>' + t.lines + '</dd></div>' +
          '<div><dt>Pieces</dt><dd>' + fmt(t.pcs) + '</dd></div>' +
          '<div><dt>Cartons</dt><dd>' + (t.pcs ? (t.ctnKnown ? '' : 'at least ') + fmt(t.ctn) : '0') + '</dd></div>' +
          '<div><dt>Value</dt><dd>' + (t.valKnown ? 'about ' + usd(t.val) : 'no prices') + '</dd>' +
            (t.valKnown && t.noPrice ? '<span class="sub">' + t.noPrice + ' line' + (t.noPrice > 1 ? 's' : '') + ' without a price</span>' : '') + '</div>' +
        '</dl>' +
        '<div class="supplier-actions">' +
          '<button type="button" class="btn" data-act="approve-all" data-sup="' + sup.id + '">Approve all</button>' +
          '<button type="button" class="btn primary" data-act="draft" data-sup="' + sup.id + '"' + (t.approved ? '' : ' disabled') + '>' +
            'Create order draft' + (t.approved ? ' (' + t.approved + ')' : '') + '</button>' +
          (S.data.catalogue && S.data.catalogue[sup.id] ? '<a class="btn" href="#/build?supplier=' + sup.id + '" title="PO and suggested PI in ' + esc(firstName(sup)) + '\'s own file">Build order</a>' : '') +
          (nApproved ? '<button type="button" class="btn quiet" data-act="clear-approved" data-sup="' + sup.id + '" title="Undo every approval for ' +
            esc(firstName(sup)) + '">Clear approved (' + nApproved + ')</button>' : '') +
        '</div>' +
      '</header>' +
      (hidden ? '' :
        '<div class="cols" aria-hidden="true"><span>Product</span><span class="r">Sale a month</span><span class="r">In stock</span>' +
          '<span class="r">On order</span>' + axisHTML(sup) + '<span class="r">Order qty</span><span></span></div>' +
        rows.map(lineHTML).join('')) +
    '</section>';
  }

  function runwayHTML(r, qty, d) {
    if (!r.timeline) return '<p class="runway-note">Add a sales estimate in Products and rules to see this timeline.</p>';
    var H = S.data.rules.horizonMonths || 6, tl = r.timeline, per = r.demand.perMonth;
    function pct(m) { return Math.max(0, Math.min(100, m / H * 100)); }
    var segs = tl.segs.map(function (s) { return { kind: s.kind, from: s.from, to: s.to, order: s.order, qty: s.qty }; })
      .concat(tl.gaps.map(function (g) { return { kind: 'gap', from: g.from, to: g.to }; }));
    if (qty > 0) {
      if (r.lead > tl.coverEnd + 0.01) segs.push({ kind: 'gap', from: tl.coverEnd, to: r.lead });
      var start = Math.max(tl.coverEnd, r.lead);
      segs.push({ kind: 'new', from: start, to: start + qty / per });
    } else if (r.status !== 'ok' && tl.coverEnd < H) {
      segs.push({ kind: 'gap', from: tl.coverEnd, to: H });
    }
    var label = 'Stock lasts until about ' + E.fmtDate(E.addMonths(S.data.asOf, tl.segs[0].to)) +
      (r.incoming.length ? ', then ' + r.incoming.length + ' shipment' + (r.incoming.length > 1 ? 's' : '') : '') +
      (r.firstOut ? '. Runs out around ' + E.fmtDate(r.firstOut) : '') + '.';
    var html = segs.filter(function (s) { return s.to > s.from + 0.001 && s.from < H; }).map(function (s) {
      var o = s.order ? S.ordersById[s.order] : null;
      var pcs = s.qty ? ': ' + E.fmt(s.qty) + (s.qty === 1 ? ' piece' : ' pieces') : '';
      var title = s.kind === 'stock' ? 'In stock now' : s.kind === 'incoming' ? (o ? orderLabel(o) + pcs + ', lands ' + E.fmtDate(o.eta) : 'On order' + pcs)
        : s.kind === 'gap' ? 'No stock' : 'This order';
      return '<span class="seg ' + s.kind + '" style="left:' + pct(s.from).toFixed(2) + '%;width:' + (pct(s.to) - pct(s.from)).toFixed(2) + '%" title="' + esc(title) + '"></span>';
    }).join('');
    var note, bad = false;
    if (r.status === 'runout') { note = 'Runs out about ' + E.fmtDate(r.firstOut) + '. About ' + r.outDays + ' days with no stock.'; bad = true; }
    else if (r.status === 'order') note = 'Covers ' + E.fmtMonths(r.coverTotal) + ', below the ' + E.fmtMonths(r.target) + ' target.';
    else note = 'Covers ' + E.fmtMonths(r.coverTotal) + '.' + (r.nextDue ? ' Next order due about ' + E.fmtDate(r.nextDue) + '.' : '');
    if (d && d.action === 'skipped') note = 'Skipped: ' + d.reason + '.';
    return '<div class="runway-wrap"><div class="runway" role="img" aria-label="' + esc(label) + '" style="--m:' + (100 / H).toFixed(4) + '%">' + html +
      '<i class="lead-mark" style="left:' + pct(r.lead).toFixed(2) + '%"></i></div></div>' +
      '<p class="runway-note' + (bad ? ' bad' : '') + '">' + esc(note) + '</p>';
  }

  // Under "Why this number": the sales behind "Sale a month", month by month where the sheet has them
  function saleHistoryHTML(r) {
    var h = r.product.saleHistory || {}, a = h.amazon, open = (h.open || []).slice(-6);
    var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var rows = '';
    if (a && a.t30 != null) {
      var cells = [['Last 7 days', a.t7], ['Last 30 days', a.t30]];
      if (a.t60 != null) cells.push(['31 to 60 days ago', Math.max(0, a.t60 - a.t30)]);
      if (a.t90 != null) cells.push(a.t60 != null ? ['61 to 90 days ago', Math.max(0, a.t90 - a.t60)] : ['Last 90 days', a.t90]);
      rows += '<tr><th scope="row">Amazon (FBA report)</th>' + cells.filter(function (c) { return c[1] != null; }).map(function (c) {
        return '<td><span class="sub">' + c[0] + '</span>' + fmt(c[1]) + '</td>'; }).join('') + '</tr>';
    }
    if (open.length) {
      rows += '<tr><th scope="row">Daily open sale (other channels)</th>' + open.map(function (m) {
        var y = Number(m.month.slice(0, 4)), mo = Number(m.month.slice(5, 7));
        var full = new Date(Date.UTC(y, mo, 0)).getUTCDate();
        return '<td><span class="sub">' + MON[mo - 1] + (m.days < full ? ' (' + m.days + ' days)' : '') + '</span>' + fmt(m.qty) + '</td>'; }).join('') + '</tr>';
    }
    var buf = Math.round(((S.data.rules || {}).salesBuffer || 0) * 100);
    return '<div class="sale-hist"><h4>Sale history</h4>' + (rows ? '<table>' + rows + '</table>' : '') +
      '<p class="note-line">"Sale a month" looks at the last 30 days only: Amazon\'s last 30 days plus other channels\' last 30 days, plus ' + buf +
      '%. If your own estimate is higher, the estimate is used. "Rising" or "Slowing" compares the last 30 days with the 90-day average on Amazon and with September on other channels.</p></div>';
  }

  function lineHTML(r) {
    var p = r.product, d = decision(r.id), qty = chosenQty(r);
    var edited = !d && S.edits[r.id] != null && S.edits[r.id] !== r.qty;
    var exp = !!S.expanded[r.id], wid = 'why-' + r.id;
    var tr = r.trend && r.trend.label !== 'steady'
      ? '<span class="trend ' + r.trend.label + '">' + (r.trend.label === 'rising' ? 'Rising ' : 'Slowing ') + Math.abs(r.trend.pct) + '%</span>' : '';
    var showQty = d ? (d.action === 'approved' ? d.qty : 0) : qty;
    var nCtn = p.cartonQty && showQty ? Math.ceil(showQty / p.cartonQty) : 0;
    var unit = nCtn ? fmt(nCtn) + (nCtn === 1 ? ' carton' : ' cartons') : (r.roundNote && !edited ? 'packs of ' + p.roundTo : '');
    var val = p.priceUsd && showQty ? usd(showQty * p.priceUsd) : '';

    var actions;
    if (d) {
      actions = '<div><p class="done-note ' + d.action + '">' + (d.action === 'approved' ? 'Approved ' + fmt(d.qty) : 'Skipped') + '</p>' +
        '<div class="act"><button type="button" class="btn quiet small" data-act="undo" data-id="' + r.id + '">Undo</button></div></div>';
    } else {
      actions = '<div class="act">' +
        '<button type="button" class="btn approve small" data-act="approve" data-id="' + r.id + '">Approve</button>' +
        '<button type="button" class="btn small" data-act="skip" data-id="' + r.id + '">Skip</button></div>';
    }

    var why = '';
    if (exp) {
      var form = '';
      var mode = S.reasonFor[r.id];
      if (mode && !d) {
        var list = mode === 'skip' ? REASONS_SKIP : REASONS_CHANGE;
        form = '<div class="reason-form">' +
          '<label class="field">' + (mode === 'skip' ? 'Why skip this line?' : 'Why change from ' + fmt(r.qty) + ' to ' + fmt(qty) + '?') +
            '<select data-reason="' + r.id + '"><option value="">Choose a reason</option>' +
            list.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('') + '</select></label>' +
          '<label class="field grow">Note (optional)<input type="text" data-note="' + r.id + '" placeholder="For example: container is 2 CBM short"></label>' +
          '<button type="button" class="btn ' + (mode === 'skip' ? '' : 'approve') + '" data-act="' + (mode === 'skip' ? 'confirm-skip' : 'confirm-change') + '" data-id="' + r.id + '">' +
            (mode === 'skip' ? 'Skip line' : 'Approve ' + fmt(qty)) + '</button>' +
          '<button type="button" class="btn quiet" data-act="cancel-reason" data-id="' + r.id + '">Cancel</button>' +
          '</div>';
      }
      why = '<div class="why" id="' + wid + '"><ol>' + r.why.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ol>' + saleHistoryHTML(r) +
        (S.errors[r.id] ? '<p class="error" role="alert">' + esc(S.errors[r.id]) + '</p>' : '') + form +
        (d && d.reason ? '<p class="note-line">Reason: ' + esc(d.reason) + (d.note ? '. ' + esc(d.note) : '') + '</p>' : '') + '</div>';
    }

    return '<article class="line' + (d ? ' decided' : '') + '" data-line="' + r.id + '">' +
      '<div><button type="button" class="name-btn" data-act="toggle" data-id="' + r.id + '" aria-expanded="' + exp + '" aria-controls="' + wid + '">' + esc(p.name) + '</button>' +
        '<span class="sub">' + esc(p.asin || p.code || 'No ASIN') + '</span>' +
        '<span class="pill st-' + r.status + '">' + STATUS[r.status] + '</span></div>' +
      '<div class="r" data-label="Sale a month"><span class="big">' + (r.demand.perMonth ? fmt(r.demand.perMonth) : 'n/a') + '</span>' + tr + '</div>' +
      '<div class="r" data-label="In stock"><span class="big">' + fmt(r.stock.raw) + '</span><span class="sub">Lko ' + fmt(r.stock.lucknow) + ', Amz ' + fmt(r.stock.amazon) + '</span></div>' +
      '<div class="r" data-label="On order"><span class="big">' + fmt(r.pipeline) + '</span><span class="sub">' +
        (r.incoming.length ? r.incoming.length + ' order' + (r.incoming.length > 1 ? 's' : '') : 'None') + '</span></div>' +
      '<div>' + runwayHTML(r, showQty, d) + '</div>' +
      '<div class="qty-cell" data-label="Order qty">' + (d
        ? '<span class="big">' + fmt(showQty) + '</span>'
        : '<label class="sr-only" for="q-' + r.id + '">Order quantity for ' + esc(p.name) + '</label>' +
          '<input id="q-' + r.id + '" class="qty-input' + (edited ? ' changed' : '') + '" type="number" min="0" step="' + (p.roundTo || 1) + '" inputmode="numeric" value="' + qty + '" data-act="qty" data-id="' + r.id + '">') +
        '<span class="sub">' + esc([unit, val].filter(Boolean).join(', ')) + (edited ? ' (suggested ' + fmt(r.qty) + ')' : '') + '</span></div>' +
      actions + why +
    '</article>';
  }

  function rerenderLine(id) {
    var el = $main.querySelector('[data-line="' + id + '"]');
    if (!el) return renderSupplierList();
    // totals in the supplier header change too, so redraw the whole supplier block
    renderSupplierList();
    updateCounts();
  }

  async function saveDecision(dec) {
    var before = S.data.decisions[dec.productId];
    if (dec.action === 'undo') delete S.data.decisions[dec.productId];
    else S.data.decisions[dec.productId] = dec;
    delete S.reasonFor[dec.productId]; delete S.errors[dec.productId];
    rerenderLine(dec.productId);
    try { await API.saveDecision(dec); }
    catch (e) {
      if (before) S.data.decisions[dec.productId] = before; else delete S.data.decisions[dec.productId];
      rerenderLine(dec.productId);
      toast('Not saved: ' + e.message);
    }
  }

  function approve(id) {
    var r = S.byId[id], qty = S.edits[id] != null ? S.edits[id] : r.qty;
    if (!(qty > 0)) {
      S.errors[id] = 'Enter a quantity above 0, or skip this line.'; S.expanded[id] = true; rerenderLine(id); return;
    }
    if (qty !== r.qty) {
      S.reasonFor[id] = 'change'; S.expanded[id] = true; delete S.errors[id]; rerenderLine(id);
      var sel = $main.querySelector('[data-reason="' + id + '"]'); if (sel) sel.focus();
      return;
    }
    saveDecision({ productId: id, supplier: r.supplier.id, action: 'approved', qty: qty, suggested: r.qty, reason: null, at: new Date().toISOString() });
    toast('Approved ' + fmt(qty) + ' ' + r.product.name);
  }

  function confirmReason(id, mode) {
    var r = S.byId[id];
    var sel = $main.querySelector('[data-reason="' + id + '"]');
    var note = $main.querySelector('[data-note="' + id + '"]');
    if (!sel || !sel.value) {
      S.errors[id] = mode === 'skip' ? 'Choose why you are skipping this line.' : 'Choose why you changed the quantity.';
      rerenderLine(id);
      var s2 = $main.querySelector('[data-reason="' + id + '"]'); if (s2) s2.focus();
      return;
    }
    var qty = mode === 'skip' ? 0 : (S.edits[id] != null ? S.edits[id] : r.qty);
    saveDecision({
      productId: id, supplier: r.supplier.id, action: mode === 'skip' ? 'skipped' : 'approved', qty: qty, suggested: r.qty,
      reason: sel.value, note: note ? note.value.trim() : '', at: new Date().toISOString()
    });
    toast(mode === 'skip' ? 'Skipped ' + r.product.name : 'Approved ' + fmt(qty) + ' ' + r.product.name);
  }

  function approveAll(sid) {
    var n = 0, needReason = 0;
    S.results.forEach(function (r) {
      if (r.supplier.id !== sid || decision(r.id)) return;
      if (r.status !== 'runout' && r.status !== 'order') return;
      var qty = S.edits[r.id] != null ? S.edits[r.id] : r.qty;
      if (!(qty > 0)) return;
      if (qty !== r.qty) { needReason++; return; }
      var dec = { productId: r.id, supplier: sid, action: 'approved', qty: qty, suggested: r.qty, reason: null, at: new Date().toISOString() };
      S.data.decisions[r.id] = dec; API.saveDecision(dec).catch(function (e) { toast('Not saved: ' + e.message); });
      n++;
    });
    renderSupplierList(); updateCounts();
    toast('Approved ' + n + ' line' + (n === 1 ? '' : 's') + ' for ' + firstName(S.suppliersById[sid]) + '.' +
      (needReason ? ' ' + needReason + ' changed line' + (needReason > 1 ? 's need' : ' needs') + ' a reason first.' : ''));
  }

  // ---------- order draft ----------
  function draftFor(sid) {
    var sup = S.suppliersById[sid];
    var lines = S.results.filter(function (r) { var d = decision(r.id); return r.supplier.id === sid && d && d.action === 'approved'; })
      .map(function (r) { return { r: r, qty: decision(r.id).qty }; });
    var no = sup.nextOrderNo ? ordinal(sup.nextOrderNo) + ' order' : 'next order';
    var width = Math.max.apply(null, lines.map(function (l) { return l.r.product.name.length; }).concat([10])) + 2;
    var pcs = 0, ctn = 0;
    var body = 'Hi ' + firstName(sup) + ',\n\nPlease share the PI for our ' + no + ':\n\n' +
      lines.map(function (l) {
        pcs += l.qty;
        var c = l.r.product.cartonQty ? Math.ceil(l.qty / l.r.product.cartonQty) : null;
        if (c) ctn += c;
        var name = l.r.product.name; while (name.length < width) name += ' ';
        var q = fmt(l.qty); while (q.length < 8) q = ' ' + q;
        return '  ' + name + q + ' pcs' + (c ? '   (' + c + (c === 1 ? ' carton)' : ' cartons)') : '');
      }).join('\n') +
      '\n\nTotal: ' + fmt(pcs) + ' pcs' + (ctn ? ', about ' + fmt(ctn) + ' cartons' : '') + '.\n' +
      (sup.origin === 'China' && S.data.checklist.length ? '\nPlease follow our packing checklist:\n' + S.data.checklist.map(function (c) { return '- ' + c; }).join('\n') + '\n' : '') +
      '\nThanks,\nKidDough';
    return { sup: sup, lines: lines, subject: 'KidDough ' + no, body: body, pcs: pcs, ctn: ctn };
  }

  function openDraft(sid) {
    var d = draftFor(sid);
    if (!d.lines.length) { toast('Approve at least one line for ' + firstName(d.sup) + ' first.'); return; }
    $dialog.innerHTML =
      '<div class="dlg-head"><div><h2 id="draft-title">Order draft for ' + esc(d.sup.name) + '</h2>' +
        '<p>' + d.lines.length + ' approved lines, ' + fmt(d.pcs) + ' pieces. Saving puts it in Gmail Drafts; you send it yourself.</p></div>' +
        '<button type="button" class="btn quiet" data-act="close-draft" aria-label="Close">Close</button></div>' +
      '<div class="dlg-body">' +
        '<label class="field">To<input type="email" id="draft-to" value="' + esc(d.sup.email || '') + '" placeholder="Add ' + esc(firstName(d.sup)) + '\'s email in Products and rules"></label>' +
        '<label class="field">Subject<input type="text" id="draft-subject" value="' + esc(d.subject) + '"></label>' +
        '<div class="field">Message<pre class="mail-preview" id="draft-body" contenteditable="true" spellcheck="false">' + esc(d.body) + '</pre></div>' +
        '<p class="error" id="draft-error" role="alert"></p>' +
      '</div>' +
      '<div class="dlg-foot"><button type="button" class="btn" data-act="copy-draft">Copy text</button>' +
        '<button type="button" class="btn primary" data-act="save-draft" data-sup="' + d.sup.id + '">Save as Gmail draft</button></div>';
    $dialog.showModal();
  }

  async function saveDraft(sid) {
    var d = draftFor(sid);
    var to = document.getElementById('draft-to').value.trim();
    var err = document.getElementById('draft-error');
    if (!to) { err.textContent = 'Add the supplier\'s email before saving the draft.'; document.getElementById('draft-to').focus(); return; }
    err.textContent = '';
    var payload = {
      supplier: sid, to: to, subject: document.getElementById('draft-subject').value, body: document.getElementById('draft-body').innerText,
      lines: d.lines.map(function (l) { return { productId: l.r.id, qty: l.qty }; })
    };
    try {
      await API.createOrderDraft(payload);
      $dialog.close();
      toast(API.mode === 'sample' ? 'Saved as a draft (sample mode, nothing went to Gmail)' : 'Saved as Gmail draft');
    } catch (e) { err.textContent = 'Not saved: ' + e.message; }
  }

  // =====================================================================
  // Open orders
  // =====================================================================
  function renderOrders() {
    var bySup = {};
    S.data.orders.forEach(function (o) { (bySup[o.supplier] = bySup[o.supplier] || []).push(o); });
    var linesByOrder = {};
    S.data.products.forEach(function (p) { (p.onOrder || []).forEach(function (l) { (linesByOrder[l.order] = linesByOrder[l.order] || []).push({ productId: p.id, name: p.name, qty: l.qty, lucknow: p.lucknow || 0, desk: !!l.desk }); }); });
    var NO = window.NewOrder;
    $main.innerHTML = '<section class="day day-actions"><div><h1>Open orders</h1><p class="lede">Every supplier order not yet in Lucknow. The arrival dates here decide where shipments sit on the order list bars.</p></div>' +
        (NO && !NO.isOpen() ? NO.buttonHTML() : '') + '</section>' + (NO ? NO.panelHTML() : '') +
      S.data.suppliers.filter(function (s) { return bySup[s.id]; }).map(function (sup) {
        return '<section class="order-group"><h2>' + esc(sup.name) + '</h2>' +
          bySup[sup.id].sort(function (a, b) { return a.eta < b.eta ? -1 : 1; }).map(function (o) { return orderHTML(o, sup, linesByOrder[o.id] || []); }).join('') +
        '</section>';
      }).join('');
  }

  // The bank's payment form for the 1st request letter (advance) and 2nd request letter (balance), China orders only.
  // Both show until the balance is paid; the one due now (by the order's stage) is the dark button.
  function payLinksHTML(o, sup, stages) {
    if (sup.origin !== 'China') return '';
    var cfg = window.REORDER_CONFIG || {};
    var own = (cfg.paymentLinks || {})[sup.id] || {};
    var first = own.first || cfg.paymentLink, second = own.second || cfg.paymentLink;
    if (!first && !second) return '';
    var advance = stages.indexOf('Advance paid'), balance = stages.indexOf('Balance paid');
    if (balance >= 0 && o.stage >= balance) return '';
    var due = advance >= 0 && o.stage < advance ? 'first' : 'second';
    // For the SmartFill extension: which letter, supplier and PI, so the bank form opens filled with the right profile
    function keys(s) { return [s.id].concat(String(s.name).toLowerCase().split(/[^a-z0-9]+/)).filter(function (k, i, a) { return k && k.length > 1 && a.indexOf(k) === i; }); }
    var allKeys = [];
    S.data.suppliers.forEach(function (s) { keys(s).forEach(function (k) { if (allKeys.indexOf(k) < 0) allKeys.push(k); }); });
    function smartfill(which) {
      return ' data-smartfill-letter="' + (which === 'first' ? 1 : 2) + '" data-smartfill-supplier="' + esc(sup.id) + '"' +
        ' data-smartfill-supplier-name="' + esc(sup.name) + '" data-smartfill-supplier-keys="' + esc(keys(sup).join(',')) + '"' +
        ' data-smartfill-all-supplier-keys="' + esc(allKeys.join(',')) + '"' +
        (hasNumber(o.ref) ? ' data-smartfill-pi="' + esc(o.ref) + '"' : '') +
        (own[which + 'Profile'] ? ' data-smartfill-profile="' + esc(own[which + 'Profile']) + '"' : '');
    }
    function link(url, which, text, title) {
      return url ? '<button type="button" class="btn small pay-link' + (due === which ? ' primary' : '') + '" data-act="pay-open" data-id="' + esc(o.id) + '"' +
        ' data-letter="' + (which === 'first' ? 1 : 2) + '" title="' + esc(title + ' for ' + sup.name + (hasNumber(o.ref) ? ', PI ' + o.ref : '') +
        '. Check the amount, then open the HDFC form.') + '">' + text + ' ↗</button>' : '';
    }
    S.payLinks = S.payLinks || {};
    S.payLinks[o.id] = { first: first, second: second, attrs: { first: smartfill('first'), second: smartfill('second') } };
    return link(first, 'first', '1st request letter', 'Pay the advance') + link(second, 'second', '2nd request letter', 'Pay the balance');
  }

  // ---------- Request letter dialog: the order's numbers for the bank form ----------
  // PI amount = the PI's own total (read from the PI on New order / Update PI), else the order's quantities × the supplier's
  // PI prices (catalogue), like Build order.
  // 1st letter: the advance (30%) of the PI total; opening the HDFC form records it on the order (Advance paid).
  // 2nd letter: the PI total as it is now less the advance actually paid, so a PI that changed after the advance is settled here.
  // Goods Description is always "Baby Products".
  var GOODS = 'Baby Products';
  function piAmountFor(o) {
    var cat = (S.data.catalogue || {})[o.supplier];
    var rowBy = {};
    if (cat) cat.rows.forEach(function (x) { if (x.productId) rowBy[x.productId] = x; });
    var amount = 0, priced = 0, total = 0;
    S.data.products.forEach(function (p) {
      (p.onOrder || []).forEach(function (l) {
        if (l.order !== o.id || !(l.qty > 0)) return;
        total++;
        var x = rowBy[p.id];
        if (x && x.price > 0) { amount += l.qty * (x.piecesPerUnit || 1) * x.price; priced++; }
      });
    });
    return { amount: Math.round(amount * 100) / 100, priced: priced, lines: total };
  }

  function usdWords(v) {
    var ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen',
      'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    var tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    function upTo999(n) {
      var out = [];
      if (n >= 100) { out.push(ones[Math.floor(n / 100)] + ' Hundred'); n %= 100; }
      if (n >= 20) { out.push(tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '')); } else if (n) { out.push(ones[n]); }
      return out.join(' ');
    }
    function whole(n) {
      if (!n) return 'Zero';
      var parts = [], units = [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand']];
      units.forEach(function (u) { if (n >= u[0]) { parts.push(upTo999(Math.floor(n / u[0])) + ' ' + u[1]); n %= u[0]; } });
      if (n) parts.push(upTo999(n));
      return parts.join(' ');
    }
    var cents = Math.round((Number(v) || 0) * 100), d = Math.floor(cents / 100), c = cents % 100;
    // the way the bank form is filled: "Five Thousand One Hundred Fifty Four dollars and Forty Eight cents Only"
    return whole(d) + (d === 1 ? ' dollar' : ' dollars') + (c ? ' and ' + whole(c) + (c === 1 ? ' cent' : ' cents') : '') + ' Only';
  }

  function money(v) { return (Math.round((Number(v) || 0) * 100) / 100).toFixed(2); }

  // Expected date of despatch on the request letter: always one month after the PI date (31 Jan -> 28 Feb)
  function monthAfter(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    var y = +m[1], mo = +m[2] + 1, d = +m[3];
    if (mo > 12) { mo = 1; y++; }
    d = Math.min(d, new Date(Date.UTC(y, mo, 0)).getUTCDate());
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function openPay(orderId, letter) {
    var o = S.data.orders.find(function (x) { return x.id === orderId; });
    var sup = o && S.data.suppliers.find(function (s) { return s.id === o.supplier; });
    var links = S.payLinks && S.payLinks[orderId];
    if (!o || !sup || !links) return;
    var which = letter === 2 ? 'second' : 'first';
    var pa = o.piTotal > 0 ? { amount: o.piTotal, fromPi: true } : piAmountFor(o);
    var pct = (((window.REORDER_CONFIG || {}).paymentLinks || {})[sup.id] || {}).advancePercent || 30;
    var adv = o.advanceUsd > 0 ? o.advanceUsd : null;
    var remit = letter === 2 ? (adv != null ? pa.amount - adv : pa.amount * (1 - pct / 100)) : pa.amount * pct / 100;
    var note = pa.fromPi ? 'The PI\'s total' + (o.piDate ? ' (PI of ' + E.fmtDate(o.piDate) + ')' : '') + ', as read from the PI file.'
      : pa.lines ? (pa.priced === pa.lines ? 'From this order\'s ' + pa.lines + ' lines × ' + esc(firstName(sup)) + '\'s PI prices (upload the PI with Update PI to use its own total).'
        : 'Only ' + pa.priced + ' of ' + pa.lines + ' lines have a PI price, so check this against the PI.')
      : 'This order has no product quantities here: type the PI amount.';
    var advNote = letter !== 2 ? 'Opening the HDFC form records this advance on the order, so the 2nd letter asks for the rest.'
      : adv != null ? 'Advance paid' + (o.advanceOn ? ' on ' + E.fmtDate(o.advanceOn) : '') + ': $' + fmtUsd(adv) + '. The balance is the PI total less this' +
          (Math.abs(adv - pa.amount * pct / 100) > 1 ? ' (the PI total has changed since the advance, so the difference is settled here).' : '.')
      : 'No advance is recorded for this order, so ' + pct + '% of the PI total is taken as paid. Type what was actually paid.';
    $dialog.innerHTML =
      '<div class="dlg-head"><div><h2 id="draft-title">' + (letter === 2 ? '2nd' : '1st') + ' request letter: ' + esc(sup.name) + ', ' + esc(orderLabel(o)) + '</h2>' +
        '<p>' + (letter === 2 ? 'Balance payment.' : 'Advance payment.') + ' Check the numbers, then open the HDFC form: SmartFill fills these into it (and your saved profile fills the rest).</p></div>' +
        '<button type="button" class="btn quiet" data-act="close-draft" aria-label="Close">Close</button></div>' +
      '<div class="dlg-body pay-form" data-order="' + esc(o.id) + '" data-letter="' + letter + '" data-hsn="' + esc(((window.REORDER_CONFIG || {}).hsnCodes || {})[sup.id] || '') + '">' +
        '<label class="field">PI number (Invoice Number)<input type="text" id="pay-pi" value="' + esc(hasNumber(o.ref) ? o.ref : '') + '"></label>' +
        '<label class="field">PI amount, USD (Amount)<input type="number" step="0.01" min="0" id="pay-pi-amount" value="' + (pa.amount ? money(pa.amount) : '') + '"></label>' +
        '<p class="note-line">' + note + '</p>' +
        (letter === 2
          ? '<label class="field">Advance paid, USD<input type="number" step="0.01" min="0" id="pay-adv" value="' + money(adv != null ? adv : pa.amount * pct / 100) + '"></label>'
          : '<label class="field">Advance %<input type="number" step="1" min="0" max="100" id="pay-pct" value="' + pct + '"></label>') +
        '<p class="note-line">' + advNote + '</p>' +
        '<label class="field">' + (letter === 2 ? 'Balance to remit' : 'Advance to remit') + ', USD (Total Amount to be remitted / Amount of Remittance)' +
          '<input type="number" step="0.01" min="0" id="pay-remit" value="' + (remit ? money(remit) : '') + '"></label>' +
        '<p class="note-line" id="pay-words">' + (remit ? esc(usdWords(remit)) : '') + '</p>' +
        '<label class="field">Goods Description<input type="text" id="pay-goods" value="' + GOODS + '"></label>' +
        '<label class="field">PI date (pick it on the form by hand)<input type="date" id="pay-pi-date" value="' + esc(o.piDate || '') + '"></label>' +
        '<label class="field">Expected date of despatch: PI date + 1 month (pick it on the form by hand)<input type="date" id="pay-despatch" value="' + esc(monthAfter(o.piDate) || o.completion || '') + '"></label>' +
        '<p class="error" id="pay-error" role="alert"></p>' +
      '</div>' +
      '<div class="dlg-foot"><button type="button" class="btn" data-act="pay-copy">Copy details</button>' +
        '<a class="btn primary pay-go"' + links.attrs[which] + ' href="' + esc(links[which]) + '" target="_blank" rel="noopener" data-act="pay-go">Open HDFC form ↗</a></div>';
    $dialog.showModal();
    payUpdate('init');
  }

  // keeps the remit amount, the words and the link's data for SmartFill in step with what is typed
  function payUpdate(changed) {
    var box = $dialog.querySelector('.pay-form');
    if (!box) return;
    var letter = Number(box.dataset.letter);
    var v = function (id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; };
    var piAmt = parseFloat(v('pay-pi-amount')) || 0, pct = parseFloat(v('pay-pct')), adv = parseFloat(v('pay-adv')) || 0;
    if (changed === 'pay-despatch') box.dataset.despatchTyped = '1';
    if (changed === 'pay-pi-date' && !box.dataset.despatchTyped) document.getElementById('pay-despatch').value = monthAfter(v('pay-pi-date'));
    if (changed === 'pay-pi-amount' || changed === 'pay-pct' || changed === 'pay-adv') {
      var r = letter === 2 ? piAmt - adv : piAmt * (pct || 0) / 100;
      document.getElementById('pay-remit').value = r > 0 ? money(r) : '';
    }
    var remit = parseFloat(v('pay-remit')) || 0;
    document.getElementById('pay-words').textContent = remit ? usdWords(remit) : '';
    var order = {
      letter: letter, pi: v('pay-pi'), piAmount: piAmt ? money(piAmt) : '', remit: remit ? money(remit) : '',
      remitWords: remit ? usdWords(remit) : '', goods: v('pay-goods') || GOODS, piDate: v('pay-pi-date'), despatch: v('pay-despatch'),
      hsn: box.dataset.hsn || '', advance: letter === 2 && adv ? money(adv) : ''
    };
    var go = $dialog.querySelector('.pay-go');
    go.setAttribute('data-smartfill-order', JSON.stringify(order));
    if (order.pi) go.setAttribute('data-smartfill-pi', order.pi);
    document.getElementById('pay-error').textContent = remit ? '' : 'Enter the amount to remit.';
    return order;
  }

  $dialog.addEventListener('input', function (ev) { if (ev.target.closest('.pay-form')) payUpdate(ev.target.id); });

  // 1st letter: the advance is recorded on the order (Advance paid USD / on), for the 2nd letter. 2nd letter: a note.
  // The PI total typed in the dialog is kept too when the order had none.
  async function recordPay(orderId, p) {
    var o = S.ordersById[orderId];
    if (!o || !(parseFloat(p.remit) > 0)) return;
    var before = JSON.parse(JSON.stringify(o)), patch = {}, amt = Math.round(parseFloat(p.remit) * 100) / 100;
    if (p.letter === 1) {
      if (o.advanceUsd === amt && o.advanceOn) return;
      patch.advanceUsd = amt; patch.advanceOn = todayIso();
      patch.log = (o.log || []).concat(['1st request letter: advance $' + fmtUsd(amt) + ' (HDFC form opened ' + E.fmtDate(patch.advanceOn) + ')']);
    } else {
      var line = '2nd request letter: balance $' + fmtUsd(amt) + ' (HDFC form opened ' + E.fmtDate(todayIso()) + ')';
      if ((o.log || []).indexOf(line) >= 0) return;
      patch.log = (o.log || []).concat([line]);
    }
    var piAmt = Math.round((parseFloat(p.piAmount) || 0) * 100) / 100;
    if (piAmt > 0 && !(o.piTotal > 0)) patch.piTotal = piAmt;
    Object.assign(o, patch);
    try { await API.updateOrder(orderId, patch, before); toast((p.letter === 1 ? 'Advance $' + fmtUsd(amt) + ' recorded on ' : '2nd letter noted on ') + orderLabel(o) + (API.writes ? ' in the sheet.' : '.')); }
    catch (e) { Object.keys(patch).forEach(function (k) { o[k] = before[k]; }); toast('Not recorded on the order: ' + conflictText(e)); }
    renderOrders();
  }

  function payText() {
    var o = payUpdate('copy');
    return ['Invoice Number: ' + o.pi, 'Invoice Date: ' + o.piDate, 'Amount (PI): ' + o.piAmount, 'Total Amount to be remitted: ' + o.remit,
      'In words: ' + o.remitWords, 'Amount of Remittance: ' + o.remit, 'Part Payment done earlier: ' + (o.letter === 2 ? 'Yes' : 'No'),
      'Goods Description: ' + o.goods, 'HSN Code: ' + o.hsn, 'Expected Date of Despatch: ' + o.despatch, 'Special Ref in SWIFT: ' + o.pi]
      .concat(o.letter === 2 ? ['Currency of Remittance: USD', 'Amount of Remittance (advance paid): ' + o.advance] : []).join('\n');
  }

  function orderHTML(o, sup, lines) {
    var stages = S.data.stages[sup.origin] || S.data.stages.China;
    var days = daysBetween(S.data.asOf, o.eta);
    var editing = S.editingOrder === o.id;
    var docs = DOCS.filter(function (x) { return o.docs && x[0] in o.docs; });
    var form = '';
    if (editing) {
      form = '<div class="order-form">' +
        '<label class="field">Stage<select id="of-stage">' + stages.map(function (s, i) { return '<option value="' + i + '"' + (i === o.stage ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field">Expected in Lucknow<input type="date" id="of-eta" value="' + esc(o.eta) + '"></label>' +
        '<label class="field grow" style="flex:1;min-width:240px">Next step<input type="text" id="of-pending" value="' + esc(o.pending || '') + '"></label>' +
        '<label class="field">Order completion<input type="date" id="of-completion" value="' + esc(o.completion || '') + '" title="When the supplier says the goods will be ready"></label>' +
        '<label class="field">Balance due by<input type="date" id="of-balance" value="' + esc(o.balanceDue || '') + '" title="The deadline for the balance payment (2nd request letter)"></label>' +
        (sup.origin === 'China' ? '<label class="field">PI total, USD<input type="number" min="0" step="0.01" id="of-pitotal" value="' + (o.piTotal != null ? esc(o.piTotal) : '') + '"></label>' +
          '<label class="field">Advance paid, USD<input type="number" min="0" step="0.01" id="of-adv" value="' + (o.advanceUsd != null ? esc(o.advanceUsd) : '') + '" title="Recorded when the 1st request letter\'s HDFC form is opened"></label>' +
          '<label class="field">Advance paid on<input type="date" id="of-advon" value="' + esc(o.advanceOn || '') + '"></label>' : '') +
        '<label class="field grow" style="flex:1 1 100%">Description (added to the tracking notes, with today\'s date)' +
          '<textarea id="of-desc" rows="2" placeholder="For example: 1st request letter given to the bank. Balance to be paid before booking."></textarea></label>' +
        (docs.length ? '<div class="checks" role="group" aria-label="Documents received">' + docs.map(function (x) {
          return '<label><input type="checkbox" data-doc="' + x[0] + '"' + (o.docs[x[0]] ? ' checked' : '') + '> ' + esc(x[1]) + '</label>';
        }).join('') + '</div>' : '') +
        '<button type="button" class="btn primary" data-act="save-order" data-id="' + o.id + '">Save update</button>' +
        '<button type="button" class="btn quiet" data-act="cancel-order">Cancel</button></div>';
    }
    return '<article class="order" id="order-' + o.id + '">' +
      '<div class="order-top"><h3>' + esc(orderLabel(o)) + '<span class="ref">' + esc(hasNumber(o.ref) ? o.ref : 'no PI number yet') + '</span></h3>' +
        '<p class="eta">Lands in Lucknow about <b>' + E.fmtDate(o.eta) + '</b> (' + (days >= 0 ? 'in ' + days + ' days' : Math.abs(days) + ' days late') + ')' +
        (o.cartons ? '. ' + fmt(o.cartons) + ' cartons' + (o.cbm ? ', ' + o.cbm + ' CBM' : '') : '') + '</p>' +
        (o.completion || o.balanceDue ? '<p class="eta">' + (o.completion ? 'Order completion <b>' + E.fmtDate(o.completion) + '</b>' : '') +
          (o.completion && o.balanceDue ? ' · ' : '') + (o.balanceDue ? 'Balance due by <b>' + E.fmtDate(o.balanceDue) + '</b>' : '') + '</p>' : '') + '</div>' +
      '<ol class="stages" aria-label="Progress">' + stages.map(function (s, i) {
        return '<li class="' + (i < o.stage ? 'done' : i === o.stage ? 'now' : '') + '"' + (i === o.stage ? ' aria-current="step"' : '') + '>' + esc(s) + '</li>';
      }).join('') + '</ol>' +
      (docs.length ? '<div class="docs">' + docs.map(function (x) {
        return '<span class="doc' + (o.docs[x[0]] ? ' have' : '') + '">' + esc(x[1]) + (o.docs[x[0]] ? ' received' : ' pending') + '</span>';
      }).join('') + '</div>' : '') +
      (o.pending ? '<p class="next"><b>Next:</b> ' + esc(o.pending) + '</p>' : '') +
      (o.log && o.log.length ? '<p class="note-line">' + esc(o.log.join('. ')) + '.</p>' : '') +
      folderLineHTML(o, sup) + deskLinesHTML(o, sup) +
      (o.noLines
        ? '<p class="note-line">The planning sheet has no product quantities for this order, so it is not counted as on order yet.</p>'
        : lines.length ? '<details><summary>Products in this order (' + lines.length + ')</summary><ul>' +
            lines.map(function (l) { return '<li>' + esc(l.name) + ': ' + fmt(l.qty) + '</li>'; }).join('') + '</ul></details>' : '') +
      (S.arrivingOrder === o.id ? arrivalHTML(o, lines)
        : editing ? form
        : S.piUpload && S.piUpload.orderId === o.id ? piUploadHTML(o, lines)
        : '<div class="order-actions"><button type="button" class="btn small" data-act="edit-order" data-id="' + o.id + '">Update status</button>' +
          '<button type="button" class="btn small" data-act="pi-open" data-id="' + o.id + '">Update PI / PL</button>' +
          payLinksHTML(o, sup, stages) +
          (API.writes && lines.some(function (l) { return !l.desk; })
            ? '<button type="button" class="btn small" data-act="arrive-order" data-id="' + o.id + '">Mark arrived in Lucknow</button>' : '') +
          (o.inSheet && o.inSheet.by ? '<span class="note-line">Last saved to the sheet by ' + esc(o.inSheet.by) + (o.inSheet.on ? ', ' + esc(o.inSheet.on) : '') + '</span>' : '') +
          '</div>') +
    '</article>';
  }

  // ---------- An order whose quantities are in Desk order lines (no free order column in the sheet when it was made) ----------
  function deskLinesHTML(o, sup) {
    if (!API.writes || !(S.data.deskLineOrders || {})[o.id]) return '';
    var free = API.freeSlotFor ? API.freeSlotFor(o) : null;
    return '<p class="note-line warn">' + esc(firstName(sup)) + '\'s four order columns in the sheet were all in use, so this order\'s quantities are kept in the ' +
      '<b>Desk order lines</b> tab. They count on the order list as usual. ' +
      (free != null ? 'A column is free now: <button type="button" class="btn small" data-act="to-column" data-id="' + esc(o.id) + '">Put in an order column</button>'
        : 'When one of her orders arrives (Mark arrived in Lucknow), put this one in its column from here.') + '</p>';
  }
  async function moveToColumn(id) {
    var o = S.ordersById[id];
    var lines = [];
    S.data.products.forEach(function (p) { (p.onOrder || []).forEach(function (l) { if (l.order === id && l.qty > 0) lines.push({ productId: p.id, qty: l.qty }); }); });
    try {
      var out = await API.moveToColumn(o, lines);
      toast(orderLabel(o) + ': ' + lines.length + ' quantities put in column ' + (out && out.column ? out.column : '') + ' of the sheet.');
      reloadFromSheet();
    } catch (e) { toast('Not moved: ' + conflictText(e)); }
  }

  // ---------- The order's folder in Google Drive (Direct imports / supplier / her folder for this order) ----------
  function driveFolderUrl(id) { return 'https://drive.google.com/drive/folders/' + encodeURIComponent(id); }
  function supplierFolder(supId) { return (S.data.deskSettings || {})['folder:' + supId] || ''; }
  function orderNoIn(name) { return window.NewOrder ? window.NewOrder.orderNoIn(name) : ''; }
  function folderLineHTML(o, sup) {
    if (o.folder) {
      var ff = S.folderFiles[o.id];
      return '<div class="folder-line"><a class="btn small" href="' + esc(driveFolderUrl(o.folder)) + '" target="_blank" rel="noopener">Open folder ↗</a>' +
        (API.writes ? (ff && ff.files ? '' : '<button type="button" class="btn small quiet" data-act="folder-files" data-id="' + esc(o.id) + '">' + (ff && ff.loading ? 'Reading the folder…' : 'Show its files') + '</button>') : '') +
        (API.writes ? '<button type="button" class="btn small quiet" data-act="folder-unlink" data-id="' + esc(o.id) + '" title="Only the link is removed: the folder and its files stay in Google Drive">Remove linked folder</button>' : '') +
        (ff && ff.error ? '<span class="error">' + esc(ff.error) + '</span>' : '') +
        (ff && ff.files ? '<details open><summary>' + esc(ff.name || 'Folder') + ': ' + ff.files.length + ' file' + (ff.files.length === 1 ? '' : 's') + '</summary><ul class="folder-files">' +
          ff.files.map(function (f) { return '<li><a href="' + esc(f.url) + '" target="_blank" rel="noopener">' + esc(f.name) + '</a> <span class="sub">' + esc(String(f.updated).slice(0, 10)) + '</span></li>'; }).join('') +
          '</ul></details>' : '') + '</div>';
    }
    if (!API.writes || sup.origin !== 'China') return '';
    if (S.linkingFolder !== o.id) return '<div class="folder-line"><span class="note-line">No Google Drive folder linked.</span> <button type="button" class="btn small" data-act="folder-link" data-id="' + esc(o.id) + '">Link folder</button></div>';
    var pasteBox = '<div class="folder-line"><label class="field grow">' + (supplierFolder(sup.id) ? 'Or paste the folder\'s link' : 'Paste the link of this order\'s folder in Google Drive') +
      '<input type="text" id="fl-link-' + esc(o.id) + '" placeholder="https://drive.google.com/drive/folders/…"></label>' +
      '<button type="button" class="btn small primary" data-act="folder-link-save" data-id="' + esc(o.id) + '">Link</button>' +
      '<button type="button" class="btn small quiet" data-act="folder-link-cancel">Cancel</button></div>';
    if (!supplierFolder(sup.id)) return pasteBox;
    var L = S.folderLists[sup.id];
    if (!L || L.loading) return '<p class="note-line">Reading ' + esc(firstName(sup)) + '\'s folders…</p>';
    if (L.error) return '<p class="error">' + esc(L.error) + '</p>';
    var taken = {}; S.data.orders.forEach(function (x) { if (x.folder && x.id !== o.id) taken[x.folder] = true; });
    var free = L.folders.filter(function (f) { return !taken[f.id]; });
    var guess = free.filter(function (f) { return o.no && orderNoIn(f.name) === String(o.no); })[0];
    return '<div class="folder-line"><label class="field grow">Folder for ' + esc(orderLabel(o)) + '<select id="fl-pick-' + esc(o.id) + '"><option value="">Pick a folder</option>' +
      free.map(function (f) { return '<option value="' + esc(f.id) + '"' + (guess && guess.id === f.id ? ' selected' : '') + '>' + esc(f.name) + '</option>'; }).join('') + '</select></label>' +
      '<button type="button" class="btn small primary" data-act="folder-link-save" data-id="' + esc(o.id) + '">Link</button>' +
      '<button type="button" class="btn small quiet" data-act="folder-link-cancel">Cancel</button>' +
      (guess ? '<span class="note-line">' + esc(guess.name) + ' is named for this order: check it is the right one.</span>' : '') + '</div>' + pasteBox;
  }
  async function loadFolderList(supId) {
    S.folderLists[supId] = { loading: true }; renderOrders();
    try { var out = await API.driveRead('folders', supplierFolder(supId)); S.folderLists[supId] = { folders: out.folders || [] }; }
    catch (e) { S.folderLists[supId] = { error: 'Could not list the folders: ' + e.message }; }
    renderOrders();
  }
  async function loadFolderFiles(id) {
    var o = S.ordersById[id]; if (!o || !o.folder) return;
    S.folderFiles[id] = { loading: true }; renderOrders();
    try { var out = await API.driveRead('files', o.folder); S.folderFiles[id] = { name: out.name, files: out.files || [] }; }
    catch (e) { S.folderFiles[id] = { error: e.message }; }
    renderOrders();
  }
  async function linkFolder(id) {
    var o = S.ordersById[id], sel = document.getElementById('fl-pick-' + id), link = document.getElementById('fl-link-' + id);
    if (!o) return;
    var fid = '', f = null;
    if (link && link.value.trim()) {                     // a pasted link wins over the list
      fid = folderId(link.value);
      if (!fid) { toast('That is not a Google Drive folder link.'); return; }
      try { f = await API.driveRead('folder', fid); } catch (e) { toast('Could not open that folder: ' + e.message); return; }
    } else if (sel && sel.value) {
      fid = sel.value;
      f = ((S.folderLists[o.supplier] || {}).folders || []).filter(function (x) { return x.id === fid; })[0];
    }
    if (!fid) { toast('Pick the folder, or paste its link.'); return; }
    var other = S.data.orders.filter(function (x) { return x.folder === fid && x.id !== id; })[0];
    if (other) { toast((f ? f.name : 'That folder') + ' is already the folder of ' + orderLabel(other) + '.'); return; }
    var before = JSON.parse(JSON.stringify(o)), patch = { folder: fid, log: (o.log || []).concat(['Linked to the Drive folder ' + (f ? f.name : fid)]) };
    try {
      await API.updateOrder(id, patch, before);
      Object.assign(o, patch); S.linkingFolder = null; renderOrders();
      toast(orderLabel(o) + ' linked to ' + (f ? f.name : 'the folder') + '. Mail documents for it go there from now on.');
    } catch (e) { toast('Not linked: ' + conflictText(e)); }
  }

  // Removes only the order's link to its folder (wrong folder, or to link another): the folder and its files stay in Drive.
  // The old link stays in the Change log and the order's tracking, so it can be linked again.
  async function unlinkFolder(id) {
    var o = S.ordersById[id];
    if (!o || !o.folder) return;
    var ff = S.folderFiles[id], name = ff && ff.name ? ff.name : 'its Drive folder';
    if (!window.confirm('Remove the link between ' + orderLabel(o) + ' and ' + name + '?\n\nThe folder and its files stay in Google Drive; only the link is removed. You can link a folder again afterwards.')) return;
    var before = JSON.parse(JSON.stringify(o));
    var patch = { folder: '', log: (o.log || []).concat(['Drive folder link removed (' + (ff && ff.name ? ff.name + ', ' : '') + driveFolderUrl(o.folder) + ')']) };
    try {
      await API.updateOrder(id, patch, before);
      Object.assign(o, patch); delete S.folderFiles[id]; renderOrders();
      toast(orderLabel(o) + ': folder link removed. Nothing was deleted in Drive.');
    } catch (e) { toast('Link not removed: ' + conflictText(e)); }
  }

  // Products and rules: each China supplier's folder in Direct imports (her order folders are inside it)
  function folderId(v) {
    v = String(v || '').trim();
    var m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(v) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(v) || /^([A-Za-z0-9_-]{10,})$/.exec(v);
    return m ? m[1] : '';
  }
  function folderSettingsHTML() {
    var sugg = (window.REORDER_CONFIG || {}).driveFolders || {};
    var china = S.data.suppliers.filter(function (s) { return s.origin === 'China'; });
    return '<section class="panel"><h2>Order folders in Google Drive</h2>' +
      '<p>Each supplier\'s folder in Direct imports. The folders you make inside it for each order are offered on New order and Link folder; the PI, PL and mail documents of an order go into its folder. ' +
        'The site only adds files: it never makes, renames, moves or deletes a folder or file.' + (API.writes ? '' : ' (Needs the live sheet: on sample data this is kept in this browser.)') + '</p>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>Supplier</th><th>Folder link or id</th><th></th></tr></thead><tbody>' +
      china.map(function (s) {
        var saved = supplierFolder(s.id), v = saved || sugg[s.id] || '', nm = S.folderNames[s.id];
        return '<tr><td>' + esc(s.name) + '</td><td><input type="text" style="width:100%;min-width:260px" id="fs-' + esc(s.id) + '" value="' + esc(v) + '" placeholder="https://drive.google.com/drive/folders/…">' +
          '<span class="sub">' + (saved ? 'Saved' + (nm ? ': ' + esc(nm) : '') + ' · <a href="' + esc(driveFolderUrl(saved)) + '" target="_blank" rel="noopener">open</a>' : v ? 'Suggested, not saved yet' : 'Not set') + '</span></td>' +
          '<td><button type="button" class="btn small' + (saved ? '' : ' primary') + '" data-act="folder-setting" data-sup="' + esc(s.id) + '">Save</button></td></tr>';
      }).join('') + '</tbody></table></div></section>';
  }
  async function saveFolderSetting(supId, el) {
    var input = document.getElementById('fs-' + supId), id = folderId(input && input.value);
    if (!id) { toast('Paste the folder\'s link from Google Drive (or its id).'); return; }
    try {
      var out = await API.setSetting('folder:' + supId, id);
      S.data.deskSettings = S.data.deskSettings || {}; S.data.deskSettings['folder:' + supId] = id;
      if (out && out.name) S.folderNames[supId] = out.name;
      delete S.folderLists[supId];
      renderSettings();
      toast(firstName(S.suppliersById[supId]) + '\'s order folders: ' + (out && out.name ? out.name : id) + (API.writes ? ', saved to the sheet.' : '.'));
    } catch (e) { toast('Not saved: ' + conflictText(e)); }
  }

  // ---------- Update PI / PL: the supplier's .xlsx gives the PI number and the products ----------
  // (they change, for example at the port). Bulk items are converted to our packs, as everywhere on the site.
  function piUploadHTML(o, lines) {
    var up = S.piUpload, html = '<div class="order-form pi-upload">' +
      '<p class="note-line">Upload the supplier\'s PI or packing list (.xlsx). The PI number and the products are read from it and compared with what is on file; nothing changes until you press Save.</p>' +
      '<label class="field">This file is the<select id="pu-kind"><option value="pi"' + (up.kind === 'pl' ? '' : ' selected') + '>PI (proforma invoice)</option>' +
        '<option value="pl"' + (up.kind === 'pl' ? ' selected' : '') + '>Packing list</option></select></label>' +
      '<label class="field">File (.xlsx)<input type="file" accept=".xlsx,.xlsm" data-piupload="' + o.id + '"></label>';
    if (up.reading) html += '<p class="note-line">Reading ' + esc(up.fileName) + '…</p>';
    if (up.error) html += '<p class="error">' + esc(up.error) + '</p>';
    if (up.lines) {
      var now = {}; lines.forEach(function (l) { if (!l.desk) now[l.productId] = (now[l.productId] || 0) + l.qty; });
      var inFile = {}; up.lines.forEach(function (l) { inFile[l.productId] = (inFile[l.productId] || 0) + l.qty; });
      var ids = Object.keys(now).concat(Object.keys(inFile).filter(function (k) { return !(k in now); }));
      var changed = ids.filter(function (k) { return (now[k] || 0) !== (inFile[k] || 0); }).length;
      html += '<p class="note-line"><b>' + esc(up.fileName) + '</b>: ' + up.lines.length + ' products' + (up.unmatched.length ? ', ' + up.unmatched.length + ' not on the site' : '') + '.</p>';
      if (up.number) {
        html += up.number === o.ref ? '<p class="note-line">PI number in the file: <b>' + esc(up.number) + '</b>, same as on file.</p>'
          : '<label class="check"><input type="checkbox" id="pu-useno" checked> Change the PI number from <b>' + esc(hasNumber(o.ref) ? o.ref : 'none') + '</b> to <b>' + esc(up.number) +
            '</b> (mails with the old number still file under this order)</label>';
      }
      if (up.kind === 'pi' && up.piTotal != null) {
        var adv = o.advanceUsd;
        html += '<label class="field">PI total, USD' + (o.piTotal != null ? ' (on file: $' + fmtUsd(o.piTotal) + ')' : '') +
          '<input type="number" min="0" step="0.01" id="pu-total" value="' + esc(up.piTotal) + '"></label>' +
          (adv ? '<p class="note-line">The advance of $' + fmtUsd(adv) + (o.advanceOn ? ' paid on ' + E.fmtDate(o.advanceOn) : '') +
            ' stays as it is; the 2nd request letter asks for the new total less that advance (about $' + fmtUsd(Math.max(0, up.piTotal - adv)) + ').</p>'
            : '<p class="note-line">No advance is recorded yet, so the 1st request letter will use this total.</p>');
      }
      if (up.kind === 'pl') html += '<label class="check"><input type="checkbox" id="pu-useqty"' + (changed ? ' checked' : '') + '> Also update the quantities from the packing list</label>' +
        '<p class="note-line">The packing list will be marked received.</p>';
      html += '<div class="table-wrap"><table class="table"><thead><tr><th>Product</th><th class="r">On order now</th><th class="r">In this file</th><th class="r">Change</th></tr></thead><tbody>' +
        ids.map(function (k) {
          var p = productById(k), a = now[k] || 0, b = inFile[k] || 0;
          return '<tr' + (a !== b ? ' class="diff"' : '') + '><td>' + esc(p ? p.name : k) + '</td><td class="r">' + fmt(a) + '</td><td class="r">' + fmt(b) + '</td><td class="r">' +
            (a === b ? '' : (b > a ? '+' : '') + fmt(b - a)) + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (up.unmatched.length ? '<p class="note-line warn">Not on the site, so not counted: ' + esc(up.unmatched.join(', ')) + '</p>' : '') +
        '<p class="note-line">' + (changed ? changed + ' product' + (changed > 1 ? 's' : '') + ' change. Products on file but not in this file are set to 0.' : 'Quantities are the same as on file.') + '</p>';
    }
    if (up.lines && API.writes && o.folder) html += '<label class="check"><input type="checkbox" id="pu-drive" checked> Add this file to the order\'s folder in Google Drive (if it isn\'t there already)</label>';
    else if (up.lines && API.writes) html += '<p class="note-line">This order has no Google Drive folder linked yet (Link folder on the order), so the file is not saved there.</p>';
    html += '<p class="error" id="pu-err" role="alert"></p><div class="order-actions">' +
      (up.lines ? '<button type="button" class="btn primary" data-act="pi-save" data-id="' + o.id + '">Save to the order</button>' : '') +
      '<button type="button" class="btn quiet" data-act="pi-cancel">Cancel</button></div></div>';
    return html;
  }

  // A PI in the supplier's own layout (catalogue: qty and item columns, number cell). Each catalogue line is
  // found on its template row if the item text is the same there, else on the only row with that text.
  // null when too few lines are found: the file isn't in this supplier's layout.
  function catalogueLines(rows, cat) {
    if (!cat || !cat.cells || !cat.cells.item || !cat.cells.qty) return null;
    var low = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase(); };
    var colIdx = function (letters) { var n = 0; for (var i = 0; i < letters.length; i++) n = n * 26 + letters.charCodeAt(i) - 64; return n - 1; };
    var qc = colIdx(cat.cells.qty), ic = colIdx(cat.cells.item), byText = {}, found = 0, lines = [], unmatched = [];
    rows.forEach(function (r, i) { var t = low((r || [])[ic]); if (t) (byText[t] = byText[t] || []).push(i); });
    cat.rows.forEach(function (x) {
      var t = low(x.item);
      var i = low((rows[x.row - 1] || [])[ic]) === t ? x.row - 1 : (byText[t] || []).length === 1 ? byText[t][0] : -1;
      if (i < 0) return;
      found++;
      var q = Number((rows[i] || [])[qc]);
      if (!(q > 0)) return;
      if (!x.productId) { unmatched.push(x.item); return; }
      lines.push({ productId: x.productId, qty: Math.round(q / (x.piecesPerUnit || 1)), fileQty: q });
    });
    if (found < Math.max(3, cat.rows.length / 2)) return null;
    var m = /^([A-Z]+)(\d+)$/.exec(cat.cells.number || ''), number = m ? (rows[+m[2] - 1] || [])[colIdx(m[1])] : null;
    return { lines: lines, unmatched: unmatched, number: number != null && String(number).trim() ? String(number).trim() : null };
  }

  async function readPiFile(id, file) {
    var o = S.ordersById[id], kind = (document.getElementById('pu-kind') || {}).value || 'pi';
    S.piUpload = { orderId: id, kind: kind, fileName: file.name, reading: true };
    renderOrders();
    try {
      if (!window.JSZip) await new Promise(function (ok, bad) { var s = document.createElement('script'); s.src = 'vendor/jszip.min.js'; s.onload = ok; s.onerror = bad; document.head.appendChild(s); });
      var rows = await window.XlsxFill.read(await file.arrayBuffer());
      var facts = window.NewOrder ? window.NewOrder.facts(rows, o.supplier) : {};
      var low = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase(); };
      var hi = -1, cA = -1, cQ = -1, cI = -1;
      for (var i = 0; i < Math.min(rows.length, 30) && hi < 0; i++) {
        var r = (rows[i] || []).map(low), a = r.indexOf('asin');
        var q = r.findIndex(function (x) { return /^(total qty|total quantity|qty|quantity|pcs|total pcs)\b/.test(x) && !/per carton|per ctn/.test(x); });
        if (a >= 0 && q >= 0) { hi = i; cA = a; cQ = q; cI = r.indexOf('item'); }
      }
      if (hi < 0) {
        // no ASIN column: Sarah's and May's files. Read them by their own layout (js/catalogue.js)
        var byLayout = catalogueLines(rows, (S.data.catalogue || {})[o.supplier]);
        if (!byLayout && window.NewOrder) byLayout = window.NewOrder.orderLinesOf(rows, o.supplier);   // read by its header row
        if (!byLayout) throw new Error('No header row with "ASIN" and a quantity column (like "Total QTY") in the first sheet, and it isn\'t in ' + firstName(S.suppliersById[o.supplier]) + '\'s PI layout either.');
        if (!byLayout.lines.length) throw new Error('It is ' + firstName(S.suppliersById[o.supplier]) + '\'s PI layout, but no line on the site has a quantity in it.');
        S.piUpload = { orderId: id, kind: kind, fileName: file.name, file: file, number: byLayout.number, lines: byLayout.lines, unmatched: byLayout.unmatched, piTotal: facts.total };
        renderOrders();
        return;
      }
      var number = null;
      for (var j = 0; j < hi && !number; j++) {
        (rows[j] || []).forEach(function (v, c) {
          if (number || !/(invoice|pi|proforma)\s*(no|number|#)/i.test(String(v || ''))) return;
          var after = String(v).split(/[:#]/).slice(1).join(':').trim();
          number = after || String(((rows[j] || []).slice(c + 1).filter(function (x) { return x != null && String(x).trim(); })[0]) || '').trim() || null;
        });
      }
      var cat = (S.data.catalogue || {})[o.supplier], byRow = {}, byAsin = {};
      (cat ? cat.rows : []).forEach(function (x) { byRow[x.row] = x; (byAsin[x.asin] = byAsin[x.asin] || []).push(x); });
      var lines = [], unmatched = [];
      for (var k = hi + 1; k < rows.length; k++) {
        var row = rows[k] || [], asin = row[cA] != null ? String(row[cA]).trim() : '', qty = Number(row[cQ]);
        if (!asin && row.some(function (v) { return /^total/i.test(String(v || '')); })) break;
        if (!asin || !(qty > 0)) continue;
        var item = low(row[cI >= 0 ? cI : 1]);
        var c = byRow[k + 1] && (low(byRow[k + 1].item) === item || byRow[k + 1].asin === asin) ? byRow[k + 1]
          : (byAsin[asin] || []).length === 1 ? byAsin[asin][0] : (byAsin[asin] || []).filter(function (x) { return low(x.item) === item; })[0];
        var pid = c && c.productId, pieces = (c && c.piecesPerUnit) || 1;
        if (!pid) { var p = S.data.products.filter(function (x) { return x.asin === asin && x.supplier === o.supplier; })[0]; pid = p && p.id; pieces = 1; }
        if (!pid) { unmatched.push((row[cI >= 0 ? cI : 1] || asin) + ''); continue; }
        lines.push({ productId: pid, qty: Math.round(qty / pieces), fileQty: qty });
      }
      if (!lines.length) throw new Error('Found the header row but no products with a quantity under it.');
      S.piUpload = { orderId: id, kind: kind, fileName: file.name, file: file, number: number, lines: lines, unmatched: unmatched, piTotal: facts.total };
    } catch (e) {
      S.piUpload = { orderId: id, kind: kind, fileName: file.name, error: 'Could not read ' + file.name + ': ' + e.message };
    }
    renderOrders();
  }

  async function savePiFile(id) {
    var o = S.ordersById[id], up = S.piUpload, err = document.getElementById('pu-err');
    var useNo = document.getElementById('pu-useno'), useQty = up.kind === 'pi' || (document.getElementById('pu-useqty') || {}).checked;
    var before = JSON.parse(JSON.stringify(o)), patch = {};
    if (useQty) {
      var seen = {}, want = {};
      S.data.products.forEach(function (p) { (p.onOrder || []).forEach(function (l) { if (l.order === id && !l.desk) seen[p.id] = (seen[p.id] || 0) + l.qty; }); });
      up.lines.forEach(function (l) { want[l.productId] = (want[l.productId] || 0) + l.qty; });
      Object.keys(seen).forEach(function (k) { if (!(k in want)) want[k] = 0; });   // dropped from the product list
      patch.lines = Object.keys(want).map(function (k) { return { productId: k, qty: want[k] }; });
      patch.linesSeen = seen;
    }
    if (useNo && useNo.checked && up.number && up.number !== o.ref) {
      patch.ref = up.number;
      patch.earlierRefs = (o.earlierRefs || []).concat(hasNumber(o.ref) ? [o.ref] : []);
      o.ref = up.number;
    }
    if (up.kind === 'pl') { patch.docs = Object.assign({}, o.docs); patch.docs.pl = true; }
    var totalEl = document.getElementById('pu-total'), newTotal = totalEl && totalEl.value !== '' ? Math.round(Number(totalEl.value) * 100) / 100 : null;
    if (newTotal != null && isFinite(newTotal) && newTotal !== o.piTotal) patch.piTotal = newTotal;
    patch.log = (o.log || []).concat([(up.kind === 'pl' ? 'Packing list' : 'PI') + ' updated from ' + up.fileName + (useQty ? ' (' + up.lines.length + ' products)' : '') +
      (patch.piTotal != null ? ', PI total $' + fmtUsd(patch.piTotal) + (o.piTotal != null ? ' (was $' + fmtUsd(o.piTotal) + ')' : '') + (o.advanceUsd ? ' after the advance was paid' : '') : '')]);
    try {
      await API.updateOrder(id, patch, before);
      if (patch.lines) patch.lines.forEach(function (l) {
        var p = productById(l.productId); if (!p) return;
        p.onOrder = (p.onOrder || []).filter(function (x) { return x.order !== id; }).concat(l.qty ? [{ order: id, qty: l.qty }] : []);
      });
      if (patch.earlierRefs) o.earlierRefs = patch.earlierRefs;
      if (patch.docs) o.docs = patch.docs;
      if (patch.piTotal != null) o.piTotal = patch.piTotal;
      o.log = patch.log;
      var drive = document.getElementById('pu-drive'), driveNote = '';
      if (drive && drive.checked && up.file && o.folder) {
        try {
          var data = await new Promise(function (ok, bad) { var fr = new FileReader(); fr.onload = function () { ok(String(fr.result).split(',')[1] || ''); }; fr.onerror = bad; fr.readAsDataURL(up.file); });
          var saved = await API.saveToFolder({ folderId: o.folder, orderId: o.id, fileName: up.fileName, data: data, from: 'website',
            mimeType: up.file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
          driveNote = saved && saved.skipped ? ' The file was already in the order\'s folder.' : ' Added to the order\'s folder in Google Drive.';
          delete S.folderFiles[o.id];
        } catch (e) { driveNote = ' NOT added to the order\'s folder: ' + e.message; }
      }
      S.piUpload = null; recompute(); render();
      toast(orderLabel(o) + ' updated from ' + up.fileName + (patch.ref ? '. PI number is now ' + patch.ref : '') + (API.writes ? '. Written to the sheet.' : '') + driveNote);
    } catch (e) { o.ref = before.ref; if (err) err.textContent = 'Not saved: ' + conflictText(e); }
  }

  // The order reached Lucknow: she types what was counted, then the sheet adds it to Current in lko,
  // clears the order column, and the order moves to the archive tabs.
  function arrivalHTML(o, lines) {
    var rows = lines.filter(function (l) { return !l.desk; });
    return '<form class="order-form arrival" data-arrival="' + o.id + '" novalidate>' +
      '<p class="note-line">Type what was counted in Lucknow. Each count is added to “Current in lko” in the sheet and the order column is cleared. ' +
        'Then the order moves to the archive tabs.</p>' +
      '<table class="arrival-table"><thead><tr><th scope="col">Product</th><th scope="col" class="num">On order</th><th scope="col" class="num">In Lucknow now</th><th scope="col" class="num">Counted</th></tr></thead><tbody>' +
      rows.map(function (l) {
        return '<tr><th scope="row">' + esc(l.name) + '</th><td class="num">' + fmt(l.qty) + '</td><td class="num">' + fmt(l.lucknow) + '</td>' +
          '<td class="num"><input type="number" min="0" step="1" inputmode="numeric" value="' + l.qty + '" data-count="' + esc(l.productId) + '" data-ordered="' + l.qty + '" data-lko="' + l.lucknow + '" aria-label="Counted, ' + esc(l.name) + '"></td></tr>';
      }).join('') + '</tbody></table>' +
      '<label class="field grow">Note for order tracking (optional)<input type="text" id="arr-note" placeholder="For example: 2 cartons damaged"></label>' +
      '<p class="error" id="arr-err-' + o.id + '" role="alert"></p>' +
      '<div class="order-actions"><button type="button" class="btn primary" data-act="confirm-arrival" data-id="' + o.id + '">Add to Lucknow stock and archive</button>' +
      '<button type="button" class="btn quiet" data-act="cancel-arrival">Cancel</button></div></form>';
  }

  async function confirmArrival(id) {
    var o = S.ordersById[id];
    var err = document.getElementById('arr-err-' + id);
    var inputs = Array.prototype.slice.call($main.querySelectorAll('[data-arrival="' + id + '"] [data-count]'));
    var bad = inputs.filter(function (i) { return i.value === '' || !(Number(i.value) >= 0) || Math.floor(Number(i.value)) !== Number(i.value); });
    if (bad.length) { err.textContent = 'Enter a whole number, 0 or more, for every product.'; bad[0].focus(); return; }
    var items = inputs.map(function (i) { return { productId: i.dataset.count, ordered: Number(i.dataset.ordered), counted: Number(i.value), lucknow: Number(i.dataset.lko) }; });
    var note = (document.getElementById('arr-note') || {}).value || '';
    var btn = $main.querySelector('[data-act="confirm-arrival"][data-id="' + id + '"]');
    btn.disabled = true; btn.textContent = 'Writing to the sheet…'; err.textContent = '';
    try {
      var out = await API.markArrived(id, items, note.trim());
      S.arrivingOrder = null;
      var total = items.reduce(function (s, it) { return s + it.counted; }, 0);
      toast(orderLabel(o) + ' archived. ' + fmt(total) + ' pieces added to Lucknow stock for ' + items.length + ' products.' +
        (out.left && out.left.length ? ' Left in the sheet to count by hand: ' + out.left.join(', ') + '.' : ''));
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Add to Lucknow stock and archive';
      err.textContent = (e.conflicts && e.conflicts.length ? '' : 'Nothing was written. ') + conflictText(e);
    }
  }

  async function saveOrder(id) {
    var o = S.ordersById[id];
    var patch = {
      stage: parseInt(document.getElementById('of-stage').value, 10),
      eta: document.getElementById('of-eta').value || o.eta,
      pending: document.getElementById('of-pending').value.trim(),
      docs: Object.assign({}, o.docs)
    };
    $main.querySelectorAll('#order-' + id + ' [data-doc]').forEach(function (c) { patch.docs[c.dataset.doc] = c.checked; });
    var comp = document.getElementById('of-completion').value, bal = document.getElementById('of-balance').value;
    var desc = document.getElementById('of-desc').value.trim();
    if (comp !== (o.completion || '')) patch.completion = comp;
    if (bal !== (o.balanceDue || '')) patch.balanceDue = bal;
    var numVal = function (elId) { var el = document.getElementById(elId); return el && el.value !== '' ? Math.round(Number(el.value) * 100) / 100 : null; };
    var pt = numVal('of-pitotal'), av = numVal('of-adv'), avOn = (document.getElementById('of-advon') || {}).value;
    if (pt != null && pt !== o.piTotal) patch.piTotal = pt;
    if (av != null && av !== o.advanceUsd) patch.advanceUsd = av;
    if (avOn && avOn !== (o.advanceOn || '')) patch.advanceOn = avOn;
    if (desc) patch.log = (o.log || []).concat([desc]);
    var before = JSON.parse(JSON.stringify(o));
    Object.assign(o, patch);
    S.editingOrder = null; recompute(); render();
    try { await API.updateOrder(id, patch, before); toast(API.writes ? 'Saved to the sheet: ' + orderLabel(o) : 'Updated ' + orderLabel(o)); }
    catch (e) { toast('Not saved: ' + conflictText(e)); if (API.writes) reloadFromSheet(); }
  }

  // =====================================================================
  // Mails: filed by order / invoice / AWB number, each one proposing updates to what it links to
  // =====================================================================
  var REF_KIND = { order: 'Order', newOrder: 'New PI', awb: 'AWB', amazonOrder: 'Amazon order', fbaShipment: 'FBA shipment', removalOrder: 'Removal order' };
  var PROP_TAG = { stage: 'Stage', eta: 'Arrival date', log: 'Tracking note', doc: 'Document', qty: 'PI quantities', newOrder: 'New order', rto: 'RTO status', completion: 'Completion date' };

  function mailById(id) { return S.data.mails.filter(function (m) { return m.id === id; })[0]; }
  function productById(id) { return S.data.products.filter(function (p) { return p.id === id; })[0]; }
  function returnById(id) { return (S.data.returns || []).filter(function (x) { return x.id === id; })[0]; }
  function mstate(m) { return S.data.mailState[m.id] || {}; }
  // a suggestion that is already true of the order: the stage is reached, or the note is already there
  function settled(p, o) {
    if (!o) return false;
    if (p.kind === 'stage') return o.stage >= propStage(p, o);
    if (p.kind === 'completion') return o.completion === p.date;
    if (p.kind === 'log') return (o.log || []).indexOf(p.text) >= 0;
    return false;
  }

  // a stage proposal's stage in this order's stage list (by name, so adding a stage never shifts it)
  function propStage(p, o) {
    if (!p.stageName || !o) return p.stage;
    var i = stagesFor(o).indexOf(p.stageName);
    return i >= 0 ? i : p.stage;
  }

  // which of the views a mail is in: needs you, updated by mail (and nothing left to do), or filed / handled
  // ---------- "Check mail now": the mail computer (mail-pipeline/watch.py) looks for the request every minute,
  // then fetches the mailbox and syncs. The request and how it went are kept by the sheet script.
  function mailSyncHTML() {
    if (!API.writes) return '';
    var ms = S.data.mailSync || {}, req = ms.request || {};
    var hhmm = function (s) { return esc(String(s || '').slice(11, 16)); };
    var seen = ms.watchSeenMs ? Math.round((Date.now() - ms.watchSeenMs) / 60000) : null;
    var asleep = seen == null || seen > 5;
    var asleepText = seen == null
      ? 'The mail computer hasn\'t looked in yet: on it, start mail-pipeline\\start-mail-sync.bat.'
      : 'The mail computer last looked in ' + seen + ' minutes ago: is start-mail-sync.bat still running there?';
    var text, warn = false;
    if (ms.pending && req.status === 'running') text = 'Checking the mailbox now (asked by ' + esc(req.by) + ' at ' + hhmm(req.at) + '). New mails show here in a minute or two.';
    else if (ms.pending) {
      text = 'Asked by ' + esc(req.by) + ' at ' + hhmm(req.at) + '. Waiting for the mail computer to pick it up: it looks every minute.';
      if (asleep) { warn = true; text += ' ' + asleepText; }
    } else if (req.status === 'failed' && req.id > (ms.syncedMs || 0)) {
      warn = true;
      text = 'The check asked at ' + hhmm(req.at) + ' failed: ' + esc(req.error || 'no reason given') + '. Details are in mail-pipeline/out/watch.log on the mail computer.';
    } else {
      text = (ms.syncedAt ? 'Last read from the mailbox at ' + hhmm(ms.syncedAt) + ' on ' + esc(E.fmtDate(ms.syncedAt.slice(0, 10))) + '.' : 'Not read from the mailbox yet.') +
        (asleep ? ' ' + asleepText : ' The mail computer also reads it by itself every 10 minutes.');
      warn = asleep;
    }
    return '<div class="mail-sync' + (warn ? ' warn' : '') + '"><button type="button" class="btn small" data-act="mail-sync"' + (ms.pending ? ' disabled' : '') + '>' +
      (ms.pending ? 'Checking…' : 'Check mail now') + '</button><span>' + text + '</span></div>';
  }

  async function requestMailSync() {
    try {
      var out = await API.requestMailSync();
      if (out.mailSync) S.data.mailSync = out.mailSync;
      toast(out.already ? 'Already asked: waiting for the mail computer' : 'Asked the mail computer to check the mailbox now');
      watchMailSync();
      if (S.view === 'mail') renderMail();
    } catch (e) { toast('Could not ask for a mail check: ' + e.message); }
  }

  // while a check is waiting: read the sheet every 15 seconds (for up to 10 minutes), so the new mails show soon
  function watchMailSync() {
    clearInterval(S.mailSyncTimer);
    var until = Date.now() + 10 * 60000;
    S.mailSyncTimer = setInterval(function () {
      if (Date.now() > until) { clearInterval(S.mailSyncTimer); S.mailSyncTimer = null; return; }
      readSheet('quiet').then(function () {
        var ms = S.data.mailSync || {};
        if (ms.pending || !S.mailSyncTimer) return;
        clearInterval(S.mailSyncTimer); S.mailSyncTimer = null;
        var req = ms.request || {};
        toast(req.status === 'failed' && req.id > (ms.syncedMs || 0) ? 'The mail check failed: ' + (req.error || 'see watch.log') : 'Mailbox checked. Mails updated' + (ms.syncedAt ? ' at ' + ms.syncedAt.slice(11, 16) : '') + '.');
        if (S.view === 'mail') renderMail();
      });
    }, 15000);
  }

  function mailBucket(m) { return !mailDone(m) ? 'todo' : (m.auto && m.auto.length ? 'auto' : 'done'); }

  // handled: marked so, or every proposal decided (or applied from the mail, or already true), or filed with nothing to do
  function mailDone(m) {
    var st = mstate(m);
    if (st.done) return true;
    if (!m.proposals.length) return !!(m.ref && m.ref.value) && m.status !== 'needs_review';
    var o = m.ref && m.ref.type === 'order' ? S.ordersById[m.ref.link] : null;
    return m.proposals.every(function (p, i) { return (st.props && st.props[i]) || settled(p, o); });
  }
  function propState(m, i) { var st = mstate(m); return st.props ? st.props[i] : null; }
  function stagesFor(o) { var sup = S.suppliersById[o.supplier]; return S.data.stages[(sup && sup.origin) || 'China'] || S.data.stages.China; }
  function catName(id) { var c = (S.data.mailCategories || []).filter(function (x) { return x[0] === id; })[0]; return c ? c[1] : id; }
  function groupKey(m) { return m.ref && m.ref.value ? m.ref.type + ':' + m.ref.value : 'none:' + m.id; }
  function when(iso) { return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }

  function groupHead(m) {
    var r = m.ref;
    if (!r || !r.value) return { title: 'No reference number', sub: 'Link it to an order to file it', warn: true };
    if (r.type === 'order') {
      var o = S.ordersById[r.link];
      return { title: r.value, sub: o ? firstName(S.suppliersById[o.supplier]) + ', ' + orderLabel(o) : 'Order not found in tracking', warn: !o };
    }
    if (r.type === 'newOrder') return { title: r.value, sub: 'New PI, not in order tracking yet', warn: true };
    if (r.type !== 'awb' && r.type !== 'amazonOrder') return { title: (REF_KIND[r.type] || r.type) + ' ' + r.value, sub: m.returnStatus || '' };
    var rec = returnById(r.link);
    if (!rec && m.returnStatus) return { title: REF_KIND[r.type] + ' ' + r.value, sub: m.returnStatus };
    return { title: REF_KIND[r.type] + ' ' + r.value, sub: rec ? 'In the RTO list, ' + rec.courier : 'Not in the RTO list yet' };
  }

  function renderMail() {
    // keep a reply being typed when the screen redraws (the sheet is read again every two minutes)
    var typed = S.replyOpen && document.getElementById('reply-body')
      ? ['reply-to', 'reply-cc', 'reply-subject', 'reply-body'].map(function (k) { return document.getElementById(k).value; }) : null;
    // and where the list and the open mail were scrolled to
    var list = $main.querySelector('.mail-list'), panel = $main.querySelector('.mail-panel');
    var listTop = list ? list.scrollTop : 0, panelTop = panel ? panel.scrollTop : 0, wasSel = S.mailSel;
    renderMailInner();
    if (typed && document.getElementById('reply-body')) ['reply-to', 'reply-cc', 'reply-subject', 'reply-body'].forEach(function (k, i) { document.getElementById(k).value = typed[i]; });
    list = $main.querySelector('.mail-list'); panel = $main.querySelector('.mail-panel');
    if (list) list.scrollTop = listTop;
    if (panel) panel.scrollTop = S.mailSel === wasSel ? panelTop : 0;
  }

  // a new type, view or filter: the list starts from the top again
  function renderMailTop() {
    renderMail();
    var list = $main.querySelector('.mail-list'), panel = $main.querySelector('.mail-panel');
    if (list) list.scrollTop = 0;
    if (panel) panel.scrollTop = 0;
  }

  function renderMailInner() {
    var cats = S.data.mailCategories || [];
    var cat = S.mailCat || 'all', q = (S.mailSearch || '').trim().toLowerCase();
    var view = S.mailShow || (daily(cat) || !S.data.mailsFromSheet ? 'all' : 'todo');   // courier notices: all of them, by day
    var status = daily(cat) ? (S.mailStatus || '') : '';
    var from = S.mailFrom || '', within = S.mailWhen || '';
    var since = within ? new Date(Date.now() - (+within) * 86400000) : null;
    if (since && within === '1') since.setHours(0, 0, 0, 0);
    var inCat = S.data.mails.filter(function (m) {
      if (cat !== 'all' && m.category !== cat) return false;
      if (from && m.from !== from) return false;
      if (status && (m.returnStatus || 'Other') !== status) return false;
      if (since && new Date(m.received) < since) return false;
      if (!q) return true;
      return (m.subject + ' ' + m.from + ' ' + (m.ref.value || '') + ' ' + m.snippet + ' ' + (m.returnStatus || '')).toLowerCase().indexOf(q) >= 0;
    });
    var count = { todo: 0, auto: 0, done: 0 };
    inCat.forEach(function (m) { count[mailBucket(m)]++; });
    var shown = view === 'all' ? inCat : inCat.filter(function (m) { return mailBucket(m) === view; });
    var senders = {};
    S.data.mails.forEach(function (m) { senders[m.from] = (senders[m.from] || 0) + 1; });
    var senderList = Object.keys(senders).sort(function (a, b) { return senders[b] - senders[a]; }).slice(0, 25);
    // courier and Amazon notices: by day, newest first; everything else by the number it mentions
    var byDay = daily(cat);
    var groups = {}, keys = [];
    shown.forEach(function (m) { var k = byDay ? 'day:' + String(m.received || '').slice(0, 10) : groupKey(m); if (!groups[k]) { groups[k] = []; keys.push(k); } groups[k].push(m); });
    keys.forEach(function (k) { groups[k].sort(function (a, b) { return a.received < b.received ? 1 : -1; }); });
    keys.sort(byDay ? function (a, b) { return a < b ? 1 : -1; } : function (a, b) {
      var ha = groupHead(groups[a][0]).warn ? 0 : 1, hb = groupHead(groups[b][0]).warn ? 0 : 1;
      var da = groups[a].every(mailDone) ? 1 : 0, db = groups[b].every(mailDone) ? 1 : 0;
      return (da - db) || (ha - hb) || (groups[a][0].received < groups[b][0].received ? 1 : -1);
    });
    if (!S.mailSel || !shown.some(function (m) { return m.id === S.mailSel; })) {
      var first = null;
      keys.some(function (k) { return groups[k].some(function (m) { if (!mailDone(m) && m.proposals.length) { first = m; return true; } return false; }); });
      S.mailSel = first ? first.id : (shown[0] && shown[0].id);
    }
    var undone = function (c) { return S.data.mails.filter(function (m) { return (c === 'all' || m.category === c) && !mailDone(m); }).length; };
    var MAX_GROUPS = 250, more = keys.length - MAX_GROUPS;
    var VIEWS = [['todo', 'Needs you', count.todo], ['auto', 'Updated by mail', count.auto], ['done', 'Filed / handled', count.done], ['all', 'All', inCat.length]];
    var EMPTY = { todo: ['Nothing needs you here', 'Every mail of this kind is handled, filed, or applied by itself.'],
      auto: ['No automatic updates here', 'When a forwarder\'s mail proves a booking, sailing, arrival or a document, the order is updated by itself and the mail shows here.'],
      done: ['Nothing filed yet', 'Mails you mark handled, and notices that need nothing, show here.'], all: ['No mail here', 'Mails of this type will show up here as they arrive.'] };

    $main.innerHTML =
      '<section class="day"><h1>Mails</h1><p class="lede">Each mail is filed under the order, invoice, AWB or Amazon order number it mentions. ' +
        (S.data.mailsFromSheet
          ? 'Mails that prove a step (booking, sailing, arrival, a document) update the order by themselves; the rest wait for you to accept.' +
            (S.data.mailsSyncedAt ? ' Read from the ops mailbox at ' + esc(S.data.mailsSyncedAt.slice(11, 16)) + ' on ' + esc(E.fmtDate(S.data.mailsSyncedAt.slice(0, 10))) + '.' : '')
          : 'Accept what was found and the record it links to is updated. Nothing changes until you do.') +
        (API.mode === 'sample' ? ' These mails are examples.' : '') + '</p>' + mailSyncHTML() + '</section>' +
      '<div class="maildesk">' +
        '<nav class="mail-cats" aria-label="Mail types">' +
          [['all', 'All mail']].concat(cats).map(function (c) {
            return '<button type="button" data-act="mail-cat" data-cat="' + c[0] + '" aria-pressed="' + (cat === c[0]) + '">' +
              '<span>' + esc(c[1]) + '</span><span class="n">' + (undone(c[0]) || '') + '</span></button>';
          }).join('') +
          '<p class="cats-note">Numbers show mails still to handle.</p>' +
        '</nav>' +
        '<div class="mail-list">' +
          '<label class="field"><span class="sr-only">Search mail</span><input type="search" id="mail-search" placeholder="Search by number, sender or word" value="' + esc(S.mailSearch || '') + '"></label>' +
          '<div class="mail-show" role="group" aria-label="Show">' + VIEWS.map(function (v) {
            return '<button type="button" class="chip" data-act="mail-show" data-show="' + v[0] + '" aria-pressed="' + (view === v[0]) + '">' + v[1] + ' <span class="n">' + v[2] + '</span></button>';
          }).join('') + '</div>' +
          '<div class="mail-filters">' +
            '<label class="field">From<select data-mailfilter="from"><option value="">Anyone</option>' + senderList.map(function (s) {
              return '<option value="' + esc(s) + '"' + (s === from ? ' selected' : '') + '>' + esc(s) + ' (' + senders[s] + ')</option>'; }).join('') + '</select></label>' +
            '<label class="field">When<select data-mailfilter="when">' + [['', 'Any time'], ['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']].map(function (w) {
              return '<option value="' + w[0] + '"' + (w[0] === within ? ' selected' : '') + '>' + w[1] + '</option>'; }).join('') + '</select></label>' +
            (daily(cat) ? '<label class="field">Courier / Amazon status<select data-mailfilter="status"><option value="">Any</option>' + statusOptions(cat).map(function (o) {
              return '<option value="' + esc(o[0]) + '"' + (o[0] === status ? ' selected' : '') + '>' + esc(o[0]) + ' (' + o[1] + ')</option>'; }).join('') + '</select></label>' : '') +
            (from || within || q || status || cat !== 'all' ? '<button type="button" class="btn quiet small" data-act="mail-clear">Clear filters</button>' : '') +
          '</div>' +
          (keys.length ? keys.slice(0, MAX_GROUPS).map(function (k) { return mailGroupHTML(groups[k]); }).join('') +
              (more > 0 ? '<p class="note-line">Showing the first ' + MAX_GROUPS + ' of ' + keys.length + ' numbers. Search, or pick a type on the left, to narrow it down.</p>' : '')
            : '<div class="empty"><h2>' + EMPTY[view][0] + '</h2><p>' + EMPTY[view][1] + '</p></div>') +
        '</div>' +
        '<aside class="mail-panel" aria-label="Selected mail">' + (S.mailSel ? mailPanelHTML(mailById(S.mailSel)) : '') + '</aside>' +
      '</div>';
  }

  function daily(cat) { return cat === 'delivery' || cat === 'returns'; }
  function statusOptions(cat) {
    var n = {};
    S.data.mails.forEach(function (m) { if (m.category === cat) { var s = m.returnStatus || 'Other'; n[s] = (n[s] || 0) + 1; } });
    return Object.keys(n).sort(function (a, b) { return n[b] - n[a]; }).map(function (s) { return [s, n[s]]; });
  }
  function dayHead(list) {
    var d = String(list[0].received || '').slice(0, 10), t = new Date(), y = new Date(Date.now() - 86400000);
    var iso = function (x) { return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
    var title = d === iso(t) ? 'Today' : d === iso(y) ? 'Yesterday' : new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    var by = {};
    list.forEach(function (m) { var s = m.returnStatus || 'Other'; by[s] = (by[s] || 0) + 1; });
    var sub = list.length + ' mail' + (list.length > 1 ? 's' : '') + ': ' + Object.keys(by).sort(function (a, b) { return by[b] - by[a]; })
      .map(function (s) { return by[s] + ' ' + s; }).join(', ');
    return { title: title, sub: sub, warn: false };
  }

  function mailGroupHTML(list) {
    var h = daily(S.mailCat || 'all') ? dayHead(list) : groupHead(list[0]);
    return '<section class="mgroup' + (h.warn ? ' warn' : '') + '">' +
      '<header class="mgroup-head"><b>' + esc(h.title) + '</b><span>' + esc(h.sub) + '</span></header>' +
      list.map(function (m) {
        var tags = m.proposals.filter(function (p) { var oo = m.ref.type === 'order' ? S.ordersById[m.ref.link] : null; return !settled(p, oo); })
          .map(function (p) { return '<span class="tag">' + esc(PROP_TAG[p.kind]) + '</span>'; }).join('');
        return '<button type="button" class="mrow' + (m.id === S.mailSel ? ' active' : '') + (mailDone(m) ? ' done' : '') + '" data-act="mail-open" data-id="' + m.id + '"' +
          (m.id === S.mailSel ? ' aria-current="true"' : '') + '>' +
          '<span class="dot" aria-hidden="true"></span><span class="mfrom">' + esc(m.from) + '</span><span class="mtime">' + esc(when(m.received)) + '</span>' +
          '<span class="msub">' + esc(m.subject) + '</span>' +
          '<span class="mtags"><span class="tag cat">' + esc(catName(m.category)) + '</span>' + tags + (mailDone(m) ? '<span class="tag">Handled</span>' : '') + '</span>' +
        '</button>';
      }).join('') +
    '</section>';
  }

  function propHTML(m, p, i, o) {
    var st = propState(m, i), what = '', extra = '';
    var stages = o ? stagesFor(o) : null;
    if (p.kind === 'stage' && o && o.stage >= propStage(p, o) && !st) st = 'same';
    if (p.kind === 'log' && o && (o.log || []).indexOf(p.text) >= 0 && !st) st = 'noted';
    if (p.kind === 'stage') what = 'Move to “' + (p.stageName || stages[p.stage]) + '”' + (o ? ' (now “' + stages[o.stage] + '”)' : '');
    if (p.kind === 'completion') {
      what = 'Order completion date' + (o && o.completion ? ' (now ' + E.fmtDate(o.completion) + ')' : '');
      if (!st) extra = '<input type="date" data-prop-input="' + m.id + '-' + i + '" value="' + esc(p.date) + '" aria-label="Order completion date">';
      else what += ': ' + E.fmtDate(p.date);
    }
    if (p.kind === 'eta') {
      what = 'Expected in Lucknow' + (o ? ' (now ' + E.fmtDate(o.eta) + ')' : '');
      if (!st) extra = '<input type="date" data-prop-input="' + m.id + '-' + i + '" value="' + esc(p.eta) + '" aria-label="Expected in Lucknow">';
      else what += ': ' + E.fmtDate(p.eta);
    }
    if (p.kind === 'log') {
      what = 'Add to the tracking notes';
      if (!st) extra = '<input type="text" data-prop-input="' + m.id + '-' + i + '" value="' + esc(p.text) + '" aria-label="Tracking note">';
      else what += ': ' + p.text;
    }
    if (p.kind === 'doc') what = 'Mark ' + DOCS.filter(function (d) { return d[0] === p.doc; })[0][1] + ' received';
    if (p.kind === 'newOrder') {
      var sup = S.suppliersById[p.supplier];
      var approvedN = S.results.filter(function (r) { var d = decision(r.id); return r.supplier.id === p.supplier && d && d.action === 'approved'; }).length;
      what = 'Create ' + firstName(sup) + '\'s ' + p.no + ' order (' + p.ref + ') in order tracking';
      extra = '<span class="prop-why">' + (approvedN ? 'Your ' + approvedN + ' approved ' + firstName(sup) + ' lines from today will be counted as on order.' :
        'No ' + firstName(sup) + ' lines approved today. Approve them on the order list first, or add the quantities from the PI later.') + '</span>';
    }
    if (p.kind === 'rto') { var rec = returnById(m.ref.link); what = 'Set RTO status to “' + p.status + '”' + (rec ? ' (now ' + (rec.status ? '“' + rec.status + '”' : 'empty') + ')' : ''); }
    if (p.kind === 'qty') {
      var diff = 0;
      var rows = p.lines.map(function (l) {
        var prod = productById(l.productId);
        var line = prod && (prod.onOrder || []).filter(function (x) { return o && x.order === o.id; })[0];
        var onFile = line ? line.qty : 0, changed = onFile !== l.qty;
        if (changed) diff++;
        return '<tr><td>' + esc(l.name) + '</td><td class="r">' + (onFile ? fmt(onFile) : 'none') + '</td><td class="r' + (changed ? ' diff' : '') + '">' + fmt(l.qty) + '</td></tr>';
      }).join('');
      what = 'Quantities from the PI' + (diff ? ': ' + diff + ' differ from what is on file' : ': all match what is on file');
      extra = '<table class="qtytable"><thead><tr><th>Product</th><th class="r">On file</th><th class="r">In PI</th></tr></thead><tbody>' + rows + '</tbody></table>';
    }
    return '<div class="prop' + (st ? ' ' + st : '') + '">' +
      '<div class="prop-top"><span class="prop-what">' + esc(what) + '</span><span class="by ' + p.by + '">' + (p.by === 'ai' ? 'Read by AI' : 'Found by rule') + '</span></div>' +
      '<span class="prop-why">' + esc(p.why) + '</span>' + extra +
      '<div class="prop-act">' + (st
        ? '<span class="done-note ' + (st === 'accepted' || st === 'auto' ? 'approved' : 'skipped') + '">' +
            (st === 'accepted' ? 'Accepted' : st === 'auto' ? 'Applied automatically from this mail' : st === 'same' ? 'Already at this stage, nothing to change'
              : st === 'noted' ? 'Already in the tracking notes, nothing to add' : 'Rejected') + '</span>'
        : '<button type="button" class="btn approve small" data-act="prop-accept" data-id="' + m.id + '" data-i="' + i + '">Accept</button>' +
          '<button type="button" class="btn small" data-act="prop-reject" data-id="' + m.id + '" data-i="' + i + '">Reject</button>') + '</div>' +
      '<p class="error" id="prop-err-' + m.id + '-' + i + '" role="alert"></p>' +
    '</div>';
  }

  function linkedHTML(m) {
    var r = m.ref;
    if (r && r.type === 'order' && S.ordersById[r.link]) {
      var o = S.ordersById[r.link], sup = S.suppliersById[o.supplier], stages = stagesFor(o);
      var lines = S.data.products.filter(function (p) { return (p.onOrder || []).some(function (l) { return l.order === o.id; }); });
      var urgent = lines.filter(function (p) { var x = S.byId[p.id]; return x && x.status === 'runout'; }).length;
      var docs = DOCS.filter(function (x) { return o.docs && x[0] in o.docs; });
      return '<section class="card"><h3>Linked order: ' + esc(firstName(sup) + ', ' + orderLabel(o)) + ' <span class="ref">' + esc(hasNumber(o.ref) ? o.ref : 'no PI number yet') + '</span></h3>' +
        '<div class="stagebar" role="img" aria-label="Stage ' + (o.stage + 1) + ' of ' + stages.length + ': ' + esc(stages[o.stage]) + '">' +
          stages.map(function (s, i) { return '<span class="' + (i < o.stage ? 'done' : i === o.stage ? 'now' : '') + '" title="' + esc(s) + '"></span>'; }).join('') + '</div>' +
        '<p class="note-line">Now: <b>' + esc(stages[o.stage]) + '</b>' + (stages[o.stage + 1] ? '. Next: ' + esc(stages[o.stage + 1]) : '') +
          '. Lands in Lucknow about <b>' + E.fmtDate(o.eta) + '</b>.</p>' +
        (docs.length ? '<div class="docs">' + docs.map(function (x) { return '<span class="doc' + (o.docs[x[0]] ? ' have' : '') + '">' + esc(x[1]) + '</span>'; }).join('') + '</div>' : '') +
        '<div><p class="note-line">Tracking notes ' + (hasNumber(o.ref)
            ? '(each accepted note is also added, with the date, to this order\'s Status cell in the sheet\'s order tracking tab)'
            : '(kept in the Desk orders tab only: the order tracking tab finds orders by PI number, and this one has none yet. Link a mail with its PI number to give it one)') +
          '</p><ol class="log">' + ((o.log || []).length ? o.log.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') : '<li>None yet</li>') + '</ol></div>' +
        (o.pending ? '<p class="next"><b>Next step:</b> ' + esc(o.pending) + '</p>' : '') +
        '<p class="note-line">' + (lines.length
          ? 'Counted as on order for ' + lines.length + ' products on the order list' + (urgent ? ', ' + urgent + ' of them marked “Will run out”' : '') + '. A new arrival date moves their bars.'
          : 'No product quantities on this order yet, so the order list doesn’t count it.') + '</p>' +
        '<div class="prop-act"><a class="btn small" href="#/orders">Open in Open orders</a><a class="btn small" href="#/reorder">See the order list</a></div>' +
      '</section>';
    }
    if (r && (r.type === 'awb' || r.type === 'amazonOrder')) {
      var rec = returnById(r.link);
      return '<section class="card"><h3>Linked return</h3>' + (rec
        ? '<dl class="kv"><dt>AWB</dt><dd>' + esc(rec.awb) + '</dd><dt>Courier</dt><dd>' + esc(rec.courier) + '</dd><dt>Amazon order</dt><dd>' + esc(rec.amazonOrder) +
          '</dd><dt>Status</dt><dd>' + esc(rec.status || 'empty') + '</dd></dl>'
        : '<p class="note-line">This number is not in the RTO list yet.</p>') + '</section>';
    }
    if (r && r.type === 'newOrder' && m.proposals.some(function (p) { return p.kind === 'newOrder'; })) {
      return '<section class="card"><h3>Not in order tracking yet</h3><p class="note-line">Accepting “New order” adds ' + esc(r.value) +
        ' to Open orders, so later mails with this number file under it automatically.</p></section>';
    }
    if (r && r.value && r.type !== 'newOrder') return '';
    var isPi = r && r.type === 'newOrder', supId = isPi ? r.supplier : null, sup = supId ? S.suppliersById[supId] : null;
    // that supplier's orders first, and the one with no PI number yet chosen for you
    var list = S.data.orders.slice().sort(function (a, b) { return (b.supplier === supId) - (a.supplier === supId); });
    var pick = isPi ? list.filter(function (x) { return x.supplier === supId && !hasNumber(x.ref); })[0] : null;
    return '<section class="card"><h3>' + (isPi ? 'PI ' + esc(r.value) + ' is not in order tracking yet' : 'Link this mail') + '</h3><p class="note-line">' + (isPi
        ? 'Either it is ' + (sup ? esc(firstName(sup)) + '\'s ' : 'an ') + 'order that is open but has no PI number yet: link it, and the order takes this number (it gets its row in order tracking, and later mails file under it by themselves). Or it is a new order: create it.'
        : 'No order, invoice, AWB or Amazon order number was found. Choose the order it belongs to.') + '</p>' +
      '<label class="field">Order<select data-link="' + m.id + '"><option value="">Choose an order</option>' +
      list.map(function (x) {
        return '<option value="' + x.id + '"' + (pick && pick.id === x.id ? ' selected' : '') + '>' + esc(firstName(S.suppliersById[x.supplier]) + ', ' + orderLabel(x) +
          (hasNumber(x.ref) ? ' (' + x.ref + ')' : ' (no PI number yet)')) + '</option>';
      }).join('') + '</select></label>' +
      '<p class="error" id="link-err-' + m.id + '" role="alert"></p>' +
      '<div class="prop-act"><button type="button" class="btn primary small" data-act="link-mail" data-id="' + m.id + '">Link to this order</button>' +
        (isPi && sup ? '<button type="button" class="btn small" data-act="pi-new-order" data-id="' + m.id + '">Create a new order for PI ' + esc(r.value) + '</button>' : '') + '</div></section>';
  }

  function mailPanelHTML(m) {
    if (!m) return '';
    var words = m.found.concat(m.ref.value ? [m.ref.value] : []);
    var o = m.ref && m.ref.type === 'order' ? S.ordersById[m.ref.link] : null;
    var props = m.proposals.map(function (p, i) { return propHTML(m, p, i, o); }).join('');
    return todoHTML(m, o) +
      '<section class="card mail-read">' +
        '<p class="mail-meta">' + esc(m.from) + ', ' + esc(when(m.received)) + '. ' + esc(catName(m.category)) + '</p>' +
        '<h2>' + highlight(m.subject, words) + '</h2><p>' + highlight(m.snippet, words) + '</p>' +
        (m.attachments.length ? '<div class="attach">' + m.attachments.map(function (a) { return '<span>' + esc(a) + '</span>'; }).join('') + '</div>' : '') +
        (m.ref.value ? '<p class="note-line">Filed under ' + esc(REF_KIND[m.ref.type] || m.ref.type) + ' <b>' + esc(m.ref.value) + '</b>, found in the ' + (m.subject.indexOf(m.ref.value) >= 0 ? 'subject' : 'mail') + '.</p>' : '') +
        (m.returnStatus ? '<p class="note-line">Courier / Amazon status: <b>' + esc(m.returnStatus) + '</b></p>' : '') +
        (m.status === 'needs_review' && m.why ? '<p class="note-line">Needs a look: ' + esc(m.why) + '</p>' : '') +
        replyHTML(m) +
      '</section>' +
      (props ? '<section class="card"><h3>Found in this mail</h3>' + props +
        (!mailDone(m) ? '<div class="prop-act"><button type="button" class="btn quiet small" data-act="mail-done" data-id="' + m.id + '">Mark mail as handled</button></div>' : '') +
        '</section>'
        : (!mailDone(m) ? '<section class="card"><div class="prop-act"><button type="button" class="btn quiet small" data-act="mail-done" data-id="' + m.id + '">Mark mail as handled</button></div></section>' : '')) +
      linkedHTML(m);
  }

  // one plain sentence on top of every mail: what, if anything, she needs to do
  function todoHTML(m, o) {
    var st = mstate(m), pending = m.proposals.filter(function (p, i) { return !(st.props && st.props[i]) && !settled(p, o); }).length;
    var autoN = (m.auto || []).length, cls = 'todo-line', text;
    if (st.done && !pending) { cls += ' ok'; text = 'Handled. Nothing more to do.'; }
    else if (pending) text = 'Check the ' + (pending === 1 ? 'suggestion' : pending + ' suggestions') + ' below: Accept what is right, Reject the rest.' + (autoN ? ' ' + autoN + ' already applied from this mail.' : '');
    else if (autoN) { cls += ' ok'; text = 'Nothing to do: ' + (o ? orderLabel(o) : 'the order') + ' was updated from this mail by itself.'; }
    else if (m.ref && m.ref.type === 'newOrder' && !m.proposals.length) text = 'This PI number is not in order tracking. Link the mail to its order below, or mark it handled.';
    else if (!m.ref || !m.ref.value) text = 'No order or number found. Link it to an order below, reply, or mark it handled if it needs nothing.';
    else if (o) { cls += ' ok'; text = 'Nothing to do: filed under ' + firstName(S.suppliersById[o.supplier]) + ', ' + orderLabel(o) + (hasNumber(o.ref) ? ' (' + o.ref + ')' : '') + '.'; }
    else { cls += ' ok'; text = 'Nothing to do: filed under ' + (REF_KIND[m.ref.type] || m.ref.type) + ' ' + m.ref.value + (m.returnStatus ? ' (' + m.returnStatus + ')' : '') + '.'; }
    return '<p class="' + cls + '">' + esc(text) + '</p>';
  }

  // replies: typed here, saved as a Gmail draft in the ops mailbox by the mail pipeline; she sends from Gmail
  function repliesOf(m) { return (S.data.replies || []).filter(function (r) { return r.mailId === m.id; }); }
  function replyHTML(m) {
    var can = API.writes && S.data.mailsFromSheet;
    var hist = repliesOf(m).map(function (r) {
      var s = String(r.status), cls = s === 'draft saved' ? 'approved' : s === 'failed' ? 'bad' : '';
      var what = s === 'draft saved' ? 'Draft saved in Gmail' + (r.doneOn ? ' at ' + String(r.doneOn).slice(11, 16) : '') + '. Open Gmail → Drafts to check and send it.'
        : s === 'failed' ? 'Could not save the draft: ' + r.note : 'Waiting to be saved as a Gmail draft (within a minute while the mail sync runs).';
      return '<li><span class="done-note ' + cls + '">' + esc(what) + '</span> <span class="prop-why">Reply to ' + esc(r.to) + ' by ' + esc(r.by) + '</span></li>';
    }).join('');
    var open = S.replyOpen === m.id;
    var head = '<div class="reply-head">' + (hist ? '<ul class="reply-hist">' + hist + '</ul>' : '') +
      (can && !open ? '<button type="button" class="btn small" data-act="reply-open" data-id="' + m.id + '">Reply</button>' : '') +
      (!can ? '<span class="prop-why">Replies work on the live site, with the mail sync running.</span>' : '') + '</div>';
    if (!open) return head;
    var to = m.replyTo || '', subj = /^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject;
    var greet = S.suppliersById && Object.keys(S.suppliersById).map(function (k) { return S.suppliersById[k]; })
      .filter(function (s) { return s.name === m.from; })[0];
    var body = 'Dear ' + (greet ? firstName(greet) : (m.from || '').split(/[\s<@]/)[0] || 'Sir/Madam') + ',\n\n\n\nRegards,\nKidDough team';
    return head + '<div class="reply-box">' +
      '<label class="field">To<input type="email" id="reply-to" value="' + esc(to) + '"></label>' +
      '<label class="field">Cc<input type="text" id="reply-cc" placeholder="optional"></label>' +
      '<label class="field">Subject<input type="text" id="reply-subject" value="' + esc(subj) + '"></label>' +
      '<label class="field">Message<textarea id="reply-body" rows="8">' + esc(body) + '</textarea></label>' +
      '<p class="prop-why">This is saved as a draft in the ops mailbox (Gmail → Drafts), in the same thread as this mail. Nothing is sent until someone presses Send in Gmail.</p>' +
      '<p class="error" id="reply-err" role="alert"></p>' +
      '<div class="prop-act"><button type="button" class="btn primary small" data-act="reply-send" data-id="' + m.id + '">Save as Gmail draft</button>' +
      '<button type="button" class="btn small" data-act="reply-cancel">Cancel</button></div></div>';
  }

  async function sendReply(id) {
    var m = mailById(id), err = document.getElementById('reply-err');
    var r = { mailId: id, to: document.getElementById('reply-to').value.trim(), cc: document.getElementById('reply-cc').value.trim(),
      subject: document.getElementById('reply-subject').value.trim(), body: document.getElementById('reply-body').value };
    if (!/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(r.to)) { err.textContent = 'Enter the address to reply to.'; return; }
    if (!r.body.trim()) { err.textContent = 'Write the message first.'; return; }
    try {
      var out = await API.queueReply(r);
      S.data.replies = (S.data.replies || []).concat([{ id: out.replyId, mailId: id, to: r.to, subject: r.subject, by: S.signedIn || 'you', status: 'queued' }]);
      S.replyOpen = null;
      renderMail();
      toast('Reply queued. It appears in Gmail Drafts within a minute; open Gmail to send it.');
    } catch (e) { err.textContent = 'Not saved: ' + e.message; }
  }

  function highlight(text, words) {
    var out = esc(text);
    words.filter(Boolean).sort(function (a, b) { return b.length - a.length; }).forEach(function (w) {
      var re = new RegExp('(' + esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![^<]*>)', 'ig');
      out = out.replace(re, '<mark>$1</mark>');
    });
    return out;
  }

  function setPropState(m, i, val) {
    var st = S.data.mailState[m.id] = Object.assign({ props: {} }, S.data.mailState[m.id] || {});
    st.props = Object.assign({}, st.props); st.props[i] = val;
    var o = m.ref && m.ref.type === 'order' ? S.ordersById[m.ref.link] : null;
    if (m.proposals.every(function (p, j) { return st.props[j] || settled(p, o); })) st.done = true;
    return API.setMailState(m.id, st);
  }

  async function acceptProp(id, i) {
    var m = mailById(id), p = m.proposals[i], o = m.ref.type === 'order' ? S.ordersById[m.ref.link] : null;
    var err = document.getElementById('prop-err-' + id + '-' + i);
    var input = $main.querySelector('[data-prop-input="' + id + '-' + i + '"]');
    var patch = null, msg = 'Saved';
    try {
      if (p.kind === 'stage') { var si = propStage(p, o); patch = { stage: si }; msg = orderLabel(o) + ' moved to ' + stagesFor(o)[si]; }
      if (p.kind === 'completion') {
        var cd = input && input.value; if (!cd) { err.textContent = 'Enter the completion date first.'; return; }
        p.date = cd; patch = { completion: cd }; msg = orderLabel(o) + ': order completion ' + E.fmtDate(cd);
      }
      if (p.kind === 'eta') {
        var v = input && input.value; if (!v) { err.textContent = 'Enter the expected date first.'; return; }
        p.eta = v; patch = { eta: v }; msg = orderLabel(o) + ' now lands about ' + E.fmtDate(v) + '. The order list bars moved.';
      }
      if (p.kind === 'log') {
        var t = input && input.value.trim(); if (!t) { err.textContent = 'Write the note first, or reject it.'; return; }
        p.text = t;
        if ((o.log || []).indexOf(t) >= 0) msg = 'Already in ' + orderLabel(o) + '\'s tracking notes, not added twice';
        else { patch = { log: (o.log || []).concat([t]) }; msg = 'Note added to ' + orderLabel(o) + (hasNumber(o.ref) ? ' and to order tracking' : ''); }
      }
      if (p.kind === 'doc') { patch = { docs: Object.assign({}, o.docs) }; patch.docs[p.doc] = true; msg = DOCS.filter(function (d) { return d[0] === p.doc; })[0][1] + ' marked received'; }
      if (p.kind === 'qty') {
        var seen = {}, beforeQ = JSON.parse(JSON.stringify(o));
        p.lines.forEach(function (l) {
          var pr = productById(l.productId), cur = pr && (pr.onOrder || []).filter(function (x) { return x.order === o.id && !x.desk; })[0];
          seen[l.productId] = cur ? cur.qty : 0;
        });
        p.lines.forEach(function (l) {
          var prod = productById(l.productId); if (!prod) return;
          prod.onOrder = prod.onOrder || [];
          var line = prod.onOrder.filter(function (x) { return x.order === o.id; })[0];
          if (line) { line.qty = l.qty; line.desk = true; } else prod.onOrder.push({ order: o.id, qty: l.qty, desk: true });
        });
        await API.updateOrder(o.id, { lines: p.lines.map(function (l) { return { productId: l.productId, qty: l.qty }; }), linesSeen: seen }, beforeQ);
        msg = 'PI quantities saved to ' + orderLabel(o) + '. The order list now counts them.';
      }
      if (p.kind === 'newOrder') {
        var sup = S.suppliersById[p.supplier];
        var order = { id: p.supplier + '-' + String(p.no).replace(/\D/g, ''), supplier: p.supplier, no: p.no, ref: p.ref, stage: 0,
          eta: E.addMonths(S.data.asOf, sup.leadMonths), docs: { insurance: false, hdfc: false, tlx: false, pl: false, boe: false, ewaybill: false },
          pending: 'Check PI quantities and prices against the approved list', log: ['PI received ' + E.fmtDate(m.received.slice(0, 10))] };
        var lines = S.results.filter(function (r) { var d = decision(r.id); return r.supplier.id === p.supplier && d && d.action === 'approved'; })
          .map(function (r) { return { productId: r.id, qty: decision(r.id).qty }; });
        S.data.orders.push(order);
        lines.forEach(function (l) { var prod = productById(l.productId); prod.onOrder = (prod.onOrder || []).concat([{ order: order.id, qty: l.qty, desk: true }]); });
        if (sup.nextOrderNo) sup.nextOrderNo++;
        m.ref = { type: 'order', value: p.ref, link: order.id };
        S.data.mailState[m.id] = Object.assign(S.data.mailState[m.id] || {}, { ref: m.ref });
        await API.createOrder(order, lines);
        msg = firstName(sup) + '\'s ' + p.no + ' order created' + (lines.length ? ' with ' + lines.length + ' lines on order' : '');
      }
      if (p.kind === 'rto') {
        var rec = returnById(m.ref.link); rec.status = p.status;
        await API.updateReturn(rec.id, { status: p.status }); msg = 'RTO status updated for ' + m.ref.value;
      }
      if (patch) { var before = JSON.parse(JSON.stringify(o)); Object.assign(o, patch); await API.updateOrder(o.id, patch, before); }
      await setPropState(m, i, 'accepted');
      recompute(); renderMail(); updateCounts(); toast(API.writes ? msg + ' Written to the sheet.' : msg);
    } catch (e) {
      if (API.writes) { await reloadFromSheet(); err = document.getElementById('prop-err-' + id + '-' + i); }
      if (err) err.textContent = 'Not saved: ' + conflictText(e); else toast('Not saved: ' + conflictText(e));
    }
  }

  async function rejectProp(id, i) {
    var m = mailById(id);
    await setPropState(m, i, 'rejected'); renderMail(); updateCounts();
  }

  async function markMailDone(id) {
    var m = mailById(id);
    S.data.mailState[id] = Object.assign({ props: {} }, S.data.mailState[id] || {}, { done: true });
    await API.setMailState(id, S.data.mailState[id]); renderMail(); updateCounts(); toast('Mail marked as handled');
  }

  function hasNumber(ref) { return /\d/.test(String(ref || '')); }
  function ordinal(n) { var t = n % 100; return n + (t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')); }

  async function linkMail(id) {
    var sel = $main.querySelector('[data-link="' + id + '"]');
    if (!sel || !sel.value) { document.getElementById('link-err-' + id).textContent = 'Choose the order this mail belongs to.'; return; }
    var m = mailById(id), o = S.ordersById[sel.value];
    // a mail with a PI number linked to an order that has none yet: the order takes the number, so it gets its row in
    // "order tracking" and later mails with this number file under it (and update it) by themselves
    var pi = m.ref && m.ref.type === 'newOrder' ? m.ref.value : null;
    if (pi && !hasNumber(o.ref)) {
      var before = JSON.parse(JSON.stringify(o));
      o.ref = pi;
      var note = 'PI ' + pi + ' linked from a mail of ' + E.fmtDate(m.received.slice(0, 10));
      m.ref = { type: 'order', value: pi, link: o.id };
      S.data.mailState[id] = Object.assign(S.data.mailState[id] || {}, { ref: m.ref });
      try {
        await API.updateOrder(o.id, { log: (o.log || []).concat([note]) }, before);
        o.log = (o.log || []).concat([note]);
        await API.setMailState(id, S.data.mailState[id]);
        recompute(); renderMail();
        toast(firstName(S.suppliersById[o.supplier]) + '\'s ' + orderLabel(o) + ' now has PI ' + pi + (API.writes ? ': it has a row in order tracking, and later mails with this number file under it by themselves.' : '.'));
      } catch (e) { o.ref = before.ref; toast('Not saved: ' + conflictText(e)); renderMail(); }
      return;
    }
    if (pi && hasNumber(o.ref) && o.ref !== pi) toast('Note: ' + orderLabel(o) + ' already has PI ' + o.ref + '. This mail is filed under it, but the order keeps its number.');
    m.ref = { type: 'order', value: o.ref, link: o.id };
    if (!m.proposals.length && /packing list|\bPL\b/i.test(m.subject + ' ' + m.attachments.join(' '))) {
      m.proposals = [
        { kind: 'doc', doc: 'pl', by: 'rule', why: '“packing list” in the subject' },
        { kind: 'log', text: 'Packing list received ' + E.fmtDate(m.received.slice(0, 10)), by: 'rule', why: 'mail date' }
      ];
    }
    S.data.mailState[id] = Object.assign(S.data.mailState[id] || {}, { ref: m.ref, proposals: m.proposals });
    renderMail();
    try { await API.setMailState(id, S.data.mailState[id]); toast('Filed under ' + firstName(S.suppliersById[o.supplier]) + ', ' + orderLabel(o) + '.'); }
    catch (e) { toast('Not saved: ' + e.message); }
  }

  // a forwarder's mail with a PI number that no order has: make a new order for it (same as accepting "New order")
  async function newOrderFromPi(id) {
    var m = mailById(id), pi = m.ref.value, sup = S.suppliersById[m.ref.supplier];
    var err = document.getElementById('link-err-' + id);
    if (!sup) { err.textContent = 'Could not tell which supplier this PI is from. Link it to an order instead.'; return; }
    var no = sup.nextOrderNo ? ordinal(sup.nextOrderNo) : 'PI ' + pi;
    var order = { id: sup.id + '-' + pi.toLowerCase().replace(/[^a-z0-9]/g, ''), supplier: sup.id, no: no, ref: pi, stage: 0,
      eta: E.addMonths(S.data.asOf, sup.leadMonths), docs: { insurance: false, hdfc: false, tlx: false, pl: false, boe: false, ewaybill: false },
      pending: 'Set the stage it is at now (Update status on Open orders)', log: ['PI ' + pi + ', from a mail of ' + E.fmtDate(m.received.slice(0, 10))] };
    try {
      await API.createOrder(order, []);
      S.data.orders.push(order);
      if (sup.nextOrderNo) sup.nextOrderNo++;
      m.ref = { type: 'order', value: pi, link: order.id };
      S.data.mailState[id] = Object.assign(S.data.mailState[id] || {}, { ref: m.ref });
      await API.setMailState(id, S.data.mailState[id]);
      recompute(); renderMail();
      toast(firstName(sup) + '\'s order for PI ' + pi + ' created. Set its stage on Open orders; later mails with this number file under it by themselves.');
    } catch (e) { if (err) err.textContent = 'Not created: ' + conflictText(e); }
  }

  // =====================================================================
  // Products and rules
  // =====================================================================
  function renderSettings() {
    var R = S.data.rules;
    var q = S.productSearch.trim().toLowerCase();
    var prods = S.data.products;
    $main.innerHTML = '<section class="day"><h1>Products and rules</h1><p class="lede">The numbers the order list works from. Change them here and the list updates straight away.</p></section>' +

      '<section class="panel"><h2>Rules</h2><p>Applied to every product.</p><div class="rules">' +
        '<label class="field">Safety cut on stock (%)<input type="number" min="0" max="50" step="1" data-rule="stockSafetyCut" value="' + Math.round(R.stockSafetyCut * 100) + '"></label>' +
        '<label class="field">Extra on recent sales (%)<input type="number" min="0" max="100" step="1" data-rule="salesBuffer" value="' + Math.round(R.salesBuffer * 100) + '"></label>' +
        '<label class="field">Months shown on the bars<input type="number" min="3" max="12" step="1" data-rule="horizonMonths" value="' + (R.horizonMonths || 6) + '"></label>' +
      '</div></section>' +

      '<section class="panel"><h2>Suppliers</h2><p>Lead time is how long an order takes from placing it to reaching Lucknow. Target is how many months of stock an order should bring you up to.</p>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>Supplier</th><th>From</th><th>Lead time (months)</th><th>Target (months)</th><th>Order email</th></tr></thead><tbody>' +
      S.data.suppliers.map(function (s) {
        return '<tr><td>' + esc(s.name) + (s.note ? '<span class="warn">' + esc(s.note) + '</span>' : '') + '</td>' +
          '<td><select data-sup="' + s.id + '" data-k="origin"><option' + (s.origin === 'China' ? ' selected' : '') + '>China</option><option' + (s.origin === 'India' ? ' selected' : '') + '>India</option></select></td>' +
          '<td><input type="number" min="0.5" step="0.5" data-sup="' + s.id + '" data-k="leadMonths" value="' + s.leadMonths + '"></td>' +
          '<td><input type="number" min="0.5" step="0.1" data-sup="' + s.id + '" data-k="targetMonths" value="' + s.targetMonths + '">' + ownTargetsNote(s) + '</td>' +
          '<td><input type="email" data-sup="' + s.id + '" data-k="email" value="' + esc(s.email || '') + '" placeholder="name@supplier.com"></td></tr>';
      }).join('') + '</tbody></table></div></section>' +

      folderSettingsHTML() +
      (window.NewOrder ? window.NewOrder.addProductHTML() : '') +
      '<section class="panel"><h2>Products</h2><p>Leave a box empty to use the supplier\'s setting. Use "Demand change" for a temporary rise or fall, such as bed rails +20% until 31 Jan.</p>' +
      '<label class="field search" style="margin-bottom:10px"><span class="sr-only">Find a product</span><input type="search" id="product-search" placeholder="Find a product" value="' + esc(S.productSearch) + '"></label>' +
      '<div class="table-wrap"><table class="table"><thead><tr><th>Product</th><th>Supplier</th><th>Your estimate a month</th><th>Pack multiple</th><th>Minimum</th><th>Target (months)</th><th>Demand change (%)</th><th>Until</th><th>Active</th></tr></thead><tbody>' +
      prods.map(function (p) {
        var o = p.override || {};
        var key = (p.name + ' ' + (p.asin || '')).toLowerCase();
        return '<tr data-name="' + esc(key) + '"' + (q && key.indexOf(q) < 0 ? ' hidden' : '') + '><td>' + esc(p.name) + '<span class="sub">' + esc(p.asin || p.code || '') + '</span></td><td>' + esc(firstName(S.suppliersById[p.supplier])) + '</td>' +
          '<td><input type="number" min="0" data-prod="' + p.id + '" data-k="manualMonthly" value="' + (p.manualMonthly == null ? '' : p.manualMonthly) + '"' +
            (API.mode === 'sheet' ? ' readonly title="Comes from the Google Sheet. Change it there."' : '') + '></td>' +
          '<td><input type="number" min="1" data-prod="' + p.id + '" data-k="roundTo" value="' + (p.roundTo || '') + '"></td>' +
          '<td><input type="number" min="1" data-prod="' + p.id + '" data-k="minQty" value="' + (p.minQty || '') + '"></td>' +
          '<td><input type="number" min="0.5" step="0.1" data-prod="' + p.id + '" data-k="targetMonths" value="' + (p.targetMonths || '') + '"></td>' +
          '<td><input type="number" step="5" data-prod="' + p.id + '" data-k="pct" value="' + (o.pct || '') + '"></td>' +
          '<td><input type="date" data-prod="' + p.id + '" data-k="until" value="' + esc(o.until || '') + '"></td>' +
          '<td><input type="checkbox" data-prod="' + p.id + '" data-k="active"' + (p.active === false ? '' : ' checked') + ' aria-label="' + esc(p.name) + ' is active"></td></tr>';
      }).join('') + '</tbody></table></div></section>' +

      (API.mode === 'sheet'
        ? '<section class="panel"><h2>Where the numbers come from</h2><p>Simulation mode: estimates, stock, order quantities and sales are read from the Google Sheet “' +
          esc((S.data.sheet || {}).title) + '” every ' + Math.max(30, Number(API.config.refreshSeconds) || 120) +
          ' seconds. Change them in the sheet, not here. Lead times, targets, pack sizes and arrival dates stay on this page.</p></section>'
        : '<section class="panel"><h2>Data uploads</h2><p>Until the Amazon report is fetched automatically, upload the latest file here. The order list uses the newest upload.</p><div class="sources">' +
      S.data.sources.map(function (s) {
        return '<div class="source"><div><b>' + esc(s.name) + '</b><span class="sub">' + esc(s.note) + '</span></div>' +
          '<span>Last updated ' + E.fmtDate(s.updated) + ' (' + daysBetween(s.updated, S.data.asOf) + (daysBetween(s.updated, S.data.asOf) === 1 ? ' day' : ' days') + ' before today)</span>' +
          '<label class="btn small">Upload file<input type="file" class="sr-only" accept=".csv,.txt,.tsv,.xlsx" data-upload="' + s.id + '"></label></div>';
      }).join('') + '</div></section>') +

      '<div class="save-bar"><p class="error" role="alert" style="margin-right:auto">' + esc(S.settingsError) + '</p>' +
        '<button type="button" class="btn primary" data-act="save-settings">Save changes</button></div>';
  }

  // A product's own target wins over its supplier's, so say so next to the supplier's target
  function ownTargetsNote(s) {
    var own = S.data.products.filter(function (p) { return p.supplier === s.id && p.targetMonths; });
    if (!own.length) return '';
    return '<span class="sub own-targets" data-own="' + s.id + '">' + own.length + ' product' + (own.length > 1 ? 's use their' : ' uses its') +
      ' own target (Products, below), so this one doesn\'t apply to ' + (own.length > 1 ? 'them' : 'it') + '. ' +
      '<button type="button" class="btn quiet small" data-act="use-sup-target" data-sup="' + s.id + '">Use ' + s.targetMonths + ' for all</button></span>';
  }

  // empties the product targets of one supplier on screen; Save changes stores it
  function useSupplierTarget(sid) {
    var n = 0;
    S.data.products.forEach(function (p) {
      if (p.supplier !== sid) return;
      var i = $main.querySelector('input[data-prod="' + p.id + '"][data-k="targetMonths"]');
      if (i && i.value) { i.value = ''; i.classList.add('changed'); n++; }
    });
    var note = $main.querySelector('[data-own="' + sid + '"]');
    if (note) note.textContent = n + ' product target' + (n === 1 ? '' : 's') + ' cleared. Press Save changes.';
    toast('Cleared ' + n + ' product target' + (n === 1 ? '' : 's') + ' for ' + firstName(S.suppliersById[sid]) + '. Press Save changes.');
  }

  function num(v) { if (v === '' || v == null) return null; var n = Number(v); return isFinite(n) ? n : null; }

  async function saveSettings() {
    var R = S.data.rules, bad = false;
    $main.querySelectorAll('[data-rule]').forEach(function (i) {
      var v = num(i.value); if (v == null) { bad = true; return; }
      R[i.dataset.rule] = i.dataset.rule === 'horizonMonths' ? Math.round(v) : v / 100;
    });
    $main.querySelectorAll('[data-sup]').forEach(function (i) {
      if (i.tagName === 'BUTTON') return;
      var s = S.suppliersById[i.dataset.sup], k = i.dataset.k;
      if (k === 'origin' || k === 'email') { s[k] = i.value.trim(); return; }
      var v = num(i.value); if (!(v > 0)) { bad = true; return; } s[k] = v;
    });
    var byId = {}; S.data.products.forEach(function (p) { byId[p.id] = p; });
    $main.querySelectorAll('[data-prod]').forEach(function (i) {
      var p = byId[i.dataset.prod], k = i.dataset.k;
      if (k === 'active') { p.active = i.checked; return; }
      if (k === 'pct' || k === 'until') {
        p.override = p.override || {};
        p.override[k] = k === 'pct' ? num(i.value) : (i.value || null);
        if (!p.override.pct) p.override = null;
        return;
      }
      p[k] = num(i.value);
    });
    if (bad) { S.settingsError = 'Every rule, lead time and target needs a number above 0.'; renderSettings(); return; }
    S.settingsError = '';
    recompute(); updateCounts();
    // the "N products use their own target" notes follow what was just saved
    $main.querySelectorAll('input[data-sup][data-k="targetMonths"]').forEach(function (i) {
      var old = i.parentNode.querySelector('.own-targets'); if (old) old.remove();
      i.insertAdjacentHTML('afterend', ownTargetsNote(S.suppliersById[i.dataset.sup]));
    });
    try {
      await API.saveSettings({ rules: R, suppliers: S.data.suppliers, products: S.data.products });
      toast('Changes saved. The order list now uses them.');
    } catch (e) { toast('Not saved: ' + e.message); }
  }

  async function upload(sourceId, file) {
    var src = S.data.sources.filter(function (s) { return s.id === sourceId; })[0];
    try {
      var res = await API.upload(sourceId, file);
      if (res && res.updated) src.updated = res.updated;
      renderChrome(); renderSettings();
      toast('Uploaded ' + file.name + ' for ' + src.name + (API.mode === 'sample' ? ' (sample mode, numbers unchanged)' : ''));
    } catch (e) { toast('Upload failed: ' + e.message); }
  }

  // =====================================================================
  // Events
  // =====================================================================
  // a button that writes to the sheet: shows "Saving…" and takes no more clicks until the sheet answers (2 to 4 seconds)
  function busy(el, work) {
    var label = el.textContent;
    el.dataset.busy = '1'; el.disabled = true; el.textContent = 'Saving…';
    Promise.resolve(work).catch(function () {}).then(function () {
      if (document.body.contains(el)) { delete el.dataset.busy; el.disabled = false; el.textContent = label; }
    });
  }

  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-act], [data-filter]');
    if (!el) return;
    if (el.dataset.filter) { S.filter = el.dataset.filter; S.search = ''; renderReorder(); return; }
    var id = el.dataset.id, sid = el.dataset.sup;
    if (el.dataset.busy) return;   // still saving the first click
    switch (el.dataset.act) {
      case 'toggle': S.expanded[id] = !S.expanded[id]; rerenderLine(id); break;
      case 'approve': approve(id); break;
      case 'skip': S.reasonFor[id] = 'skip'; S.expanded[id] = true; delete S.errors[id]; rerenderLine(id);
        var sel = $main.querySelector('[data-reason="' + id + '"]'); if (sel) sel.focus(); break;
      case 'confirm-skip': confirmReason(id, 'skip'); break;
      case 'confirm-change': confirmReason(id, 'change'); break;
      case 'cancel-reason': delete S.reasonFor[id]; delete S.errors[id]; rerenderLine(id); break;
      case 'undo': saveDecision({ productId: id, action: 'undo' }); break;
      case 'approve-all': approveAll(sid); break;
      case 'sup-toggle': toggleSupplier(sid); break;
      case 'sup-all': setAllCollapsed(el.dataset.hide === '1'); break;
      case 'clear-approved': clearApproved(sid); break;
      case 'draft': openDraft(sid); break;
      case 'close-draft': $dialog.close(); break;
      case 'copy-draft':
        var txt = document.getElementById('draft-subject').value + '\n\n' + document.getElementById('draft-body').innerText;
        (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject(new Error('blocked')))
          .then(function () { toast('Copied'); }, function () { toast('Copy is blocked here. Select the text and copy it.'); });
        break;
      case 'save-draft': saveDraft(sid); break;
      case 'pay-open': openPay(id, Number(el.dataset.letter) === 2 ? 2 : 1); break;
      case 'pay-copy':
        (navigator.clipboard ? navigator.clipboard.writeText(payText()) : Promise.reject(new Error('blocked')))
          .then(function () { toast('Copied'); }, function () { toast('Copy is blocked here. Select the text and copy it.'); });
        break;
      case 'pay-go':   // the link opens the bank form itself (and SmartFill reads its data first); record the advance, close the dialog
        var po = payUpdate('go'), pbox = $dialog.querySelector('.pay-form');
        if (po && pbox) recordPay(pbox.dataset.order, po);
        setTimeout(function () { $dialog.close(); }, 300);
        break;
      case 'edit-order': S.editingOrder = id; renderOrders(); break;
      case 'cancel-order': S.editingOrder = null; renderOrders(); break;
      case 'save-order': busy(el, saveOrder(id)); break;
      case 'arrive-order': S.arrivingOrder = id; S.editingOrder = null; renderOrders(); var f0 = $main.querySelector('[data-arrival] input'); if (f0) f0.focus(); break;
      case 'cancel-arrival': S.arrivingOrder = null; renderOrders(); break;
      case 'confirm-arrival': busy(el, confirmArrival(id)); break;
      case 'mail-cat': S.mailCat = el.dataset.cat; S.mailSel = null; S.mailShow = null; S.mailStatus = ''; renderMailTop(); break;
      case 'mail-show': S.mailShow = el.dataset.show; S.mailSel = null; renderMailTop(); break;
      case 'mail-sync': busy(el, requestMailSync()); break;
      case 'mail-clear': S.mailFrom = ''; S.mailWhen = ''; S.mailSearch = ''; S.mailStatus = ''; S.mailCat = 'all'; S.mailShow = null; S.mailSel = null; renderMailTop(); break;
      case 'reply-open': S.replyOpen = id; renderMail(); var rb = document.getElementById('reply-body'); if (rb) { rb.focus(); rb.setSelectionRange(rb.value.indexOf('\n\n') + 2, rb.value.indexOf('\n\n') + 2); } break;
      case 'reply-cancel': S.replyOpen = null; renderMail(); break;
      case 'reply-send': busy(el, sendReply(id)); break;
      case 'pi-new-order': busy(el, newOrderFromPi(id)); break;
      case 'folder-files': loadFolderFiles(id); break;
      case 'to-column': busy(el, moveToColumn(id)); break;
      case 'folder-link': S.linkingFolder = id; var lo = S.ordersById[id]; if (lo && !S.folderLists[lo.supplier]) loadFolderList(lo.supplier); else renderOrders(); break;
      case 'folder-link-cancel': S.linkingFolder = null; renderOrders(); break;
      case 'folder-link-save': busy(el, linkFolder(id)); break;
      case 'folder-unlink': busy(el, unlinkFolder(id)); break;
      case 'folder-setting': busy(el, saveFolderSetting(el.dataset.sup, el)); break;
      case 'pi-open': S.piUpload = { orderId: id, kind: 'pi' }; S.editingOrder = null; renderOrders(); break;
      case 'pi-cancel': S.piUpload = null; renderOrders(); break;
      case 'pi-save': busy(el, savePiFile(id)); break;
      case 'mail-open': S.mailSel = id; renderMail(); var pn = $main.querySelector('.mail-panel'); if (pn && window.innerWidth < 1180) pn.scrollIntoView({ behavior: 'smooth' }); break;
      case 'prop-accept': busy(el, acceptProp(id, parseInt(el.dataset.i, 10))); break;
      case 'prop-reject': busy(el, rejectProp(id, parseInt(el.dataset.i, 10))); break;
      case 'mail-done': busy(el, markMailDone(id)); break;
      case 'link-mail': busy(el, linkMail(id)); break;
      case 'save-settings': saveSettings(); break;
      case 'use-sup-target': useSupplierTarget(sid); break;
      case 'read-sheet': readSheet(true); break;
      case 'reset-sample':
        API.resetSample().then(function () { location.reload(); }); break;
    }
  });

  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.dataset && t.dataset.act === 'qty') {
      var id = t.dataset.id, r = S.byId[id], v = Math.max(0, Math.round(Number(t.value) || 0));
      if (v === r.qty) delete S.edits[id]; else S.edits[id] = v;
      if (S.reasonFor[id] === 'change' && v === r.qty) delete S.reasonFor[id];
      t.classList.toggle('changed', v !== r.qty);
      // redraw a moment later, so a click on Approve right after typing still lands
      scheduleRender();
    }
    if (t.dataset && t.dataset.upload && t.files && t.files[0]) upload(t.dataset.upload, t.files[0]);
    if (t.dataset && t.dataset.piupload && t.files && t.files[0]) readPiFile(t.dataset.piupload, t.files[0]);
    if (t.id === 'pu-kind' && S.piUpload) S.piUpload.kind = t.value;
    if (t.dataset && t.dataset.mailfilter) {
      if (t.dataset.mailfilter === 'from') S.mailFrom = t.value; else if (t.dataset.mailfilter === 'status') S.mailStatus = t.value; else S.mailWhen = t.value;
      S.mailSel = null; renderMailTop();
    }
  });

  document.addEventListener('input', function (ev) {
    if (ev.target.id === 'line-search') { S.search = ev.target.value; renderSupplierList(); }
    if (ev.target.id === 'mail-search') {
      S.mailSearch = ev.target.value; var pos = ev.target.selectionStart; renderMail();
      var ms = document.getElementById('mail-search'); ms.focus(); ms.setSelectionRange(pos, pos);
    }
    if (ev.target.id === 'product-search') {
      // hide rows instead of redrawing, so unsaved edits in the table are kept
      S.productSearch = ev.target.value;
      var q = S.productSearch.trim().toLowerCase();
      $main.querySelectorAll('tr[data-name]').forEach(function (tr) { tr.hidden = !!q && tr.dataset.name.indexOf(q) < 0; });
    }
  });

  $dialog.addEventListener('click', function (ev) { if (ev.target === $dialog) $dialog.close(); });

  boot();
})();
