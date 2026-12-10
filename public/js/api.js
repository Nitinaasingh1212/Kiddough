/*
  API layer. Every screen talks to the server only through these functions.

  Sample mode (default): data comes from js/data.js and changes are kept in this browser only.
  Live mode: set window.REORDER_API_BASE before this file loads, for example in index.html:
      <script>window.REORDER_API_BASE = 'https://reorder.kiddough.in/api';</script>
  and build the endpoints listed in README.md on your server.
*/
(function (root) {
  'use strict';

  var BASE = root.REORDER_API_BASE || null;
  var STORE_KEY = 'kd-reorder-desk-v1';

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function wait(v) { return new Promise(function (res) { setTimeout(function () { res(v); }, 120); }); }

  function readStore() {
    try { return JSON.parse(root.localStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; }
  }
  function writeStore(s) {
    try { root.localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch (e) { /* storage blocked: keep in memory only */ }
  }

  async function http(method, path, body, isForm) {
    var opts = { method: method, credentials: 'include', headers: {} };
    if (body !== undefined) {
      if (isForm) opts.body = body;
      else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    }
    var res = await fetch(BASE + path, opts);
    if (!res.ok) {
      var msg = 'The server answered ' + res.status + ' for ' + path + '.';
      try { var j = await res.json(); if (j && j.error) msg = j.error; } catch (e) { /* not JSON */ }
      throw new Error(msg);
    }
    return res.status === 204 ? null : res.json();
  }

  // Only these fields are settings (Products and rules page). Saved copies of stock, sales or on-order numbers
  // would go stale, so they are never stored or read back.
  var SUPPLIER_KEYS = ['origin', 'leadMonths', 'targetMonths', 'email'];
  var PRODUCT_KEYS = ['manualMonthly', 'roundTo', 'minQty', 'targetMonths', 'override', 'active'];
  function pick(x, keys) {
    var o = {};
    keys.forEach(function (k) { if (x && Object.prototype.hasOwnProperty.call(x, k)) o[k] = x[k]; });
    return o;
  }

  // Settings saved in this browser before 8 Dec 2026: China suppliers move to a 4.4-month target, and their
  // products drop their own targets so the supplier's target applies (they were why a supplier change did nothing).
  var SETTINGS_VERSION = 2;
  function migrateStore(s, d) {
    if (s.settingsVersion === SETTINGS_VERSION || !(s.suppliers || s.products)) return;
    var china = {};
    d.suppliers.forEach(function (x) { var o = (s.suppliers && s.suppliers[x.id] && s.suppliers[x.id].origin) || x.origin; if (o === 'China') china[x.id] = true; });
    if (s.suppliers) Object.keys(s.suppliers).forEach(function (id) { if (china[id]) s.suppliers[id].targetMonths = 4.4; });
    if (s.products) Object.keys(s.products).forEach(function (id) {
      var p = s.products[id], base = d.products.filter(function (x) { return x.id === id; })[0];
      if (p && china[(base && base.supplier) || p.supplier]) p.targetMonths = null;
    });
    s.settingsVersion = SETTINGS_VERSION;
    writeStore(s);
  }

  // a product added on Products and rules, as js/data.js has them
  function newProductRecord(p) {
    var n = function (v) { var x = Number(v); return v === '' || v == null || !isFinite(x) ? null : x; };
    return { id: p.productId, supplier: p.supplierId, name: String(p.name).trim(), asin: p.asin || null, code: null,
      manualMonthly: n(p.monthly), roundTo: n(p.roundTo) || n(p.cartonQty), cartonQty: n(p.cartonQty), priceUsd: n(p.priceUsd), minQty: n(p.minQty),
      targetMonths: null, override: null, active: true, lucknow: 0, amazon: 0, amazon30: 0, other30: 0, onOrder: [], addedOnDesk: true };
  }
  root.ReorderNewProduct = newProductRecord;

  // ---- sample mode ----
  var mock = {
    load: function () {
      var d = clone(root.SAMPLE_DATA);
      var s = readStore();
      migrateStore(s, d);
      if (s.rules) d.rules = s.rules;
      if (s.newProducts) d.products = d.products.concat(s.newProducts.filter(function (np) { return !d.products.some(function (x) { return x.id === np.id; }); }));
      if (s.suppliers) d.suppliers = d.suppliers.map(function (x) { return Object.assign(x, pick(s.suppliers[x.id], SUPPLIER_KEYS)); });
      if (s.products) d.products = d.products.map(function (x) { return Object.assign(x, pick(s.products[x.id], PRODUCT_KEYS)); });
      if (s.newOrders) d.orders = d.orders.concat(s.newOrders);
      if (s.orders) d.orders = d.orders.map(function (x) { return Object.assign(x, s.orders[x.id] || {}); });
      if (s.orderLines) Object.keys(s.orderLines).forEach(function (oid) {
        s.orderLines[oid].forEach(function (l) {
          var p = d.products.filter(function (x) { return x.id === l.productId; })[0]; if (!p) return;
          p.onOrder = (p.onOrder || []).filter(function (x) { return x.order !== oid; }).concat([{ order: oid, qty: l.qty, desk: true }]);
        });
      });
      if (s.returns) d.returns = (d.returns || []).map(function (x) { return Object.assign(x, s.returns[x.id] || {}); });
      d.decisions = s.decisions || {};
      d.mailState = s.mailState || {};
      d.drafts = s.drafts || [];
      d.catalogue = clone(root.SUPPLIER_CATALOGUE || {});
      if (s.catalogue) Object.keys(s.catalogue).forEach(function (k) { if (d.catalogue[k]) d.catalogue[k].rows = s.catalogue[k]; });
      d.deskSettings = s.deskSettings || {};
      d.orderFiles = [];
      d.builds = s.builds || [];
      d.replies = [];
      return wait(d);
    },
    saveDecision: function (dec) {
      var s = readStore(); s.decisions = s.decisions || {};
      if (dec.action === 'undo') delete s.decisions[dec.productId];
      else s.decisions[dec.productId] = dec;
      writeStore(s); return wait({ ok: true });
    },
    createOrderDraft: function (draft) {
      var s = readStore(); s.drafts = s.drafts || [];
      draft.id = 'draft-' + Date.now(); s.drafts.push(draft);
      writeStore(s); return wait({ ok: true, id: draft.id });
    },
    updateOrder: function (id, patch) {
      var s = readStore(); s.orders = s.orders || {};
      var rest = Object.assign({}, patch); delete rest.lines;
      s.orders[id] = Object.assign(s.orders[id] || {}, rest);
      if (patch.lines) { s.orderLines = s.orderLines || {}; s.orderLines[id] = patch.lines; }
      writeStore(s); return wait({ ok: true });
    },
    createOrder: function (order, lines) {
      var s = readStore(); s.newOrders = (s.newOrders || []).concat([order]);
      s.orderLines = s.orderLines || {}; s.orderLines[order.id] = lines;
      writeStore(s); return wait({ ok: true, id: order.id });
    },
    updateReturn: function (id, patch) {
      var s = readStore(); s.returns = s.returns || {};
      s.returns[id] = Object.assign(s.returns[id] || {}, patch);
      writeStore(s); return wait({ ok: true });
    },
    setMailState: function (id, state) {
      var s = readStore(); s.mailState = s.mailState || {};
      s.mailState[id] = state; writeStore(s); return wait({ ok: true });
    },
    saveBuild: function (b) {
      var s = readStore();
      s.builds = (s.builds || []).filter(function (x) { return x.id !== b.buildId; }).concat([{ id: b.buildId, supplier: b.supplier, poNo: b.poNo,
        piNo: b.piNo, lines: b.lines, totals: b.totals, status: b.status, savedOn: new Date().toLocaleString('en-GB'), savedBy: null }]);
      writeStore(s); return wait({ ok: true });
    },
    queueReply: function () { return Promise.reject(new Error('Replies need the live sheet and the mail pipeline.')); },
    // p: { productId, supplierId, supplier, name, asin, monthly, cartonQty, roundTo, priceUsd, minQty }
    addProduct: function (p) {
      var s = readStore();
      s.newProducts = (s.newProducts || []).filter(function (x) { return x.id !== p.productId; }).concat([newProductRecord(p)]);
      writeStore(s); return wait({ ok: true });
    },
    // rows: the supplier's catalogue lines; replaceAll: these are all of them now (a new PI is her template)
    setCatalogue: function (supplier, rows) {
      var s = readStore(); s.catalogue = s.catalogue || {};
      var cur = s.catalogue[supplier] || clone(((root.SUPPLIER_CATALOGUE || {})[supplier] || {}).rows || []);
      rows.forEach(function (x) { cur = cur.filter(function (y) { return y.row !== x.row; }).concat([x]); });
      s.catalogue[supplier] = cur.sort(function (a, b) { return a.row - b.row; });
      writeStore(s); return wait({ ok: true });
    },
    driveRead: function () { return Promise.reject(new Error('Google Drive needs the live sheet (the site through the Worker).')); },
    saveToFolder: function () { return Promise.reject(new Error('Google Drive needs the live sheet (the site through the Worker).')); },
    // shared settings (supplier folders): in this browser on sample data
    setSetting: function (key, value) {
      var s = readStore(); s.deskSettings = s.deskSettings || {}; s.deskSettings[key] = value; writeStore(s);
      return wait({ ok: true, key: key, value: value, name: '' });
    },
    saveSettings: function (payload) {
      var s = readStore();
      s.rules = payload.rules;
      s.suppliers = {}; payload.suppliers.forEach(function (x) { s.suppliers[x.id] = pick(x, SUPPLIER_KEYS); });
      s.products = {}; payload.products.forEach(function (x) { s.products[x.id] = Object.assign({ supplier: x.supplier }, pick(x, PRODUCT_KEYS)); });
      s.settingsVersion = SETTINGS_VERSION;
      writeStore(s); return wait({ ok: true });
    },
    upload: function (sourceId, file) {
      return wait({ ok: true, updated: new Date().toISOString().slice(0, 10), rows: null, name: file && file.name });
    },
    resetSample: function () {
      try { root.localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ }
      return wait({ ok: true });
    }
  };

  // ---- live mode ----
  var live = {
    load: function () { return http('GET', '/reorder-data'); },
    saveDecision: function (dec) { return http('POST', '/decisions', dec); },
    createOrderDraft: function (draft) { return http('POST', '/order-drafts', draft); },
    updateOrder: function (id, patch) { return http('PATCH', '/orders/' + encodeURIComponent(id), patch); },
    createOrder: function (order, lines) { return http('POST', '/orders', { order: order, lines: lines }); },
    updateReturn: function (id, patch) { return http('PATCH', '/returns/' + encodeURIComponent(id), patch); },
    setMailState: function (id, state) { return http('POST', '/mail-matches/' + encodeURIComponent(id), state); },
    saveSettings: function (payload) { return http('PUT', '/settings', payload); },
    upload: function (sourceId, file) {
      var f = new FormData(); f.append('file', file);
      return http('POST', '/uploads/' + encodeURIComponent(sourceId), f, true);
    },
    resetSample: function () { return Promise.resolve({ ok: true }); }
  };

  // ---- sheet mode: numbers from the Google Sheet, everything else as in sample mode ----
  // With apiBase set (the Cloudflare Worker), order changes are also written back to the sheet:
  // a new order from a PI mail, stage / date / next step / documents / notes, PI quantities, and arrivals.
  var CFG = root.REORDER_CONFIG || {};
  var WRITES = !!CFG.apiBase && CFG.writeBack !== false;
  var DOC_NAMES = { insurance: 'Insurance', hdfc: 'HDFC compliance', tlx: 'TLX', pl: 'Packing list', boe: 'BOE', ewaybill: 'E-way bill' };
  var lastData = null;

  async function sheetWrite(action, payload) {
    var res, out;
    try {
      res = await fetch(CFG.apiBase + '/write', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ action: action }, payload))
      });
    } catch (e) { throw new Error('Could not reach the Worker, so the sheet was not changed.'); }
    try { out = await res.json(); } catch (e) { throw new Error('The Worker answered ' + res.status + ' without data, so the sheet may not have changed. Read the sheet again.'); }
    if (!out.ok) {
      var err = new Error(out.error || 'The sheet did not take the change.');
      err.conflicts = out.conflicts || [];
      throw err;
    }
    root.dispatchEvent(new CustomEvent('sheet-written', { detail: out }));
    return out;
  }

  function supplierOf(o) { return lastData.suppliers.filter(function (s) { return s.id === o.supplier; })[0]; }
  function slotsOf(supId) { return ((lastData.orderSlots || lastData.orderColumns || {})[supId] || [null, null, null, null]).slice(0, 4); }
  function orderExists(id) { return lastData.orders.some(function (o) { return o.id === id; }); }
  function orderCtx(o) {
    var i = slotsOf(o.supplier).indexOf(o.id);
    return { orderId: o.id, supplier: supplierOf(o).name, orderNo: o.no, ref: o.ref, slot: i >= 0 ? i : null };
  }
  // the column for a new order: one already labelled for it, else one no open order uses
  function freeSlot(o) {
    var slots = slotsOf(o.supplier), i = slots.indexOf(o.id);
    if (i >= 0) return i;
    for (i = 0; i < slots.length; i++) if (!slots[i] || !orderExists(slots[i])) return i;
    return null;
  }
  function stageName(o, stage) {
    var sup = supplierOf(o);
    var st = lastData.stages[(sup && sup.origin) || 'China'] || lastData.stages.China;
    return st[stage];
  }
  function itemName(productId) {
    var p = lastData.products.filter(function (x) { return x.id === productId; })[0];
    return p ? p.name : productId;
  }
  // one readable line for her Status notes in "order tracking"
  function describe(o, patch, before) {
    var parts = [], E = root.ReorderEngine;
    if (patch.ref && before.ref && patch.ref !== before.ref && /\d/.test(before.ref)) parts.push('PI number changed from ' + before.ref + ' to ' + patch.ref);
    if ('stage' in patch && patch.stage !== before.stage) parts.push('Stage: ' + stageName(o, patch.stage));
    if (patch.completion && patch.completion !== before.completion) parts.push('Order completion ' + root.ReorderEngine.fmtDate(patch.completion));
    if (patch.balanceDue && patch.balanceDue !== before.balanceDue) parts.push('Balance due by ' + root.ReorderEngine.fmtDate(patch.balanceDue));
    if (patch.eta && patch.eta !== before.eta) parts.push('Expected in Lucknow ' + E.fmtDate(patch.eta));
    if ('pending' in patch && patch.pending && patch.pending !== before.pending) parts.push('Next: ' + patch.pending);
    if (patch.docs) Object.keys(patch.docs).forEach(function (k) {
      if (patch.docs[k] && !(before.docs || {})[k]) parts.push((DOC_NAMES[k] || k) + ' received');
    });
    if (patch.log) patch.log.slice((before.log || []).length).forEach(function (t) { parts.push(t); });
    if (patch.lines) parts.push('PI quantities updated for ' + patch.lines.length + ' products');
    if (patch.piTotal != null && patch.piTotal !== before.piTotal) parts.push('PI total $' + patch.piTotal);
    if (patch.advanceUsd != null && patch.advanceUsd !== before.advanceUsd) parts.push('Advance paid $' + patch.advanceUsd + (patch.advanceOn ? ' on ' + root.ReorderEngine.fmtDate(patch.advanceOn) : ''));
    return parts.join('. ');
  }

  var sheet = Object.assign({}, mock, {
    load: async function () {
      var d = await mock.load();
      d.asOf = CFG.asOf || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      var feed = await root.SheetSync.fetchFeed(CFG);
      root.SheetSync.apply(d, feed);
      d.sheetSig = feed._sig;
      lastData = d;
      return d;
    },
    readSheet: function () { return root.SheetSync.fetchFeed(CFG); },
    writes: WRITES,
    whoAmI: async function () {
      if (!WRITES) return null;
      try { var r = await fetch(CFG.apiBase + '/me', { credentials: 'same-origin', cache: 'no-store' }); var j = await r.json(); return j.ok ? j.email : null; }
      catch (e) { return null; }
    },
    // before: a copy of the order as it was before the patch, so the tracking line says what changed
    updateOrder: async function (id, patch, before) {
      if (!WRITES) return mock.updateOrder(id, patch);
      var o = lastData.orders.filter(function (x) { return x.id === id; })[0];
      before = before || {};
      var line = describe(o, patch, before);
      var fields = {};
      if ('stage' in patch) fields.stage = stageName(o, patch.stage);
      ['eta', 'pending', 'docs', 'log', 'completion', 'balanceDue', 'earlierRefs', 'folder', 'piDate', 'piTotal', 'advanceUsd', 'advanceOn'].forEach(function (k) { if (k in patch) fields[k] = patch[k]; });
      var payload = Object.assign(orderCtx(o), { fields: fields, line: line });
      if (patch.lines) {
        payload.lines = patch.lines.map(function (l) {
          return { item: itemName(l.productId), qty: l.qty, seen: patch.linesSeen ? patch.linesSeen[l.productId] : undefined };
        });
      }
      return sheetWrite('updateOrder', payload);
    },
    createOrder: async function (order, lines) {
      if (!WRITES) return mock.createOrder(order, lines);
      // no free order column (all four in use): the order is made, its quantities kept in Desk order lines
      var slot = freeSlot(order), E = root.ReorderEngine;
      var money = function (v) { return '$' + (Math.round(v * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
      var what = ['PI ' + (order.ref || '') + (order.piDate ? ' of ' + E.fmtDate(order.piDate) : '') + ' received',
        lines.length ? lines.length + ' products' : '', order.piTotal ? 'total ' + money(order.piTotal) : '',
        order.eta ? 'expected in Lucknow ' + E.fmtDate(order.eta) : ''].filter(Boolean).join(', ');
      return sheetWrite('newOrder', Object.assign(orderCtx(order), {
        slot: slot,
        stage: stageName(order, order.stage || 0), eta: order.eta, pending: order.pending, docs: order.docs, log: order.log,
        folder: order.folder || '', piDate: order.piDate || '', piTotal: order.piTotal != null ? order.piTotal : '',
        lines: lines.map(function (l) { return { item: itemName(l.productId), qty: l.qty }; }),
        trackingLine: what + '. Order added from the website'
      }));
    },
    // the order column a new order would get, or null when all four are in use
    freeSlotFor: function (order) { return WRITES ? freeSlot(order) : 0; },
    // an order kept in Desk order lines moves into a free order column
    moveToColumn: function (order, lines) {
      if (!WRITES) return Promise.reject(new Error('Order columns need the live sheet.'));
      var slot = freeSlot(order);
      if (slot == null) return Promise.reject(new Error('All four order columns for ' + supplierOf(order).name + ' are still in use.'));
      return sheetWrite('moveToColumn', Object.assign(orderCtx(order), { slot: slot,
        lines: lines.map(function (l) { return { item: itemName(l.productId), qty: l.qty }; }) }));
    },
    // Build order drafts: into the PO builds tab
    saveBuild: function (b) { return WRITES ? sheetWrite('saveBuild', b) : mock.saveBuild(b); },
    // a new row in Final Manage Inventory (and its sales copy) plus a Desk products row
    addProduct: function (p) { return WRITES ? sheetWrite('addProduct', p) : mock.addProduct(p); },
    // the Supplier catalogue tab: the lines Build order works from (carton size, CBM, price)
    // her lines are replaced by row number; rows the tab doesn't have yet are added. No row is removed.
    setCatalogue: function (supplier, rows) {
      if (!WRITES) return mock.setCatalogue(supplier, rows);
      return sheetWrite('setCatalogue', { supplier: supplier, rows: rows, replace: true });
    },
    // Google Drive, read only: what = 'folder' (its name), 'folders' (order folders in a supplier folder), 'files' (in an order folder)
    driveRead: async function (what, id) {
      if (!WRITES) return mock.driveRead(what, id);
      var res = await fetch(CFG.apiBase + '/drive?what=' + encodeURIComponent(what) + '&id=' + encodeURIComponent(id), { credentials: 'same-origin', cache: 'no-store' });
      var out; try { out = await res.json(); } catch (e) { throw new Error('The Worker answered ' + res.status + ' without data.'); }
      if (!out.ok) throw new Error(out.error || 'Could not read Google Drive.');
      return out;
    },
    // f: { folderId, orderId, fileName, data (base64), mimeType, from }. Added only if the folder doesn't have it (same name and size).
    saveToFolder: function (f) { return WRITES ? sheetWrite('saveToFolder', f) : mock.saveToFolder(f); },
    setSetting: function (key, value) { return WRITES ? sheetWrite('setSetting', { key: key, value: value }) : mock.setSetting(key, value); },
    // a reply typed on the Mails screen: queued in the Desk replies tab; the mail pipeline saves it as a Gmail draft
    queueReply: function (r) {
      if (!WRITES || !(lastData && lastData.mailsFromSheet)) return mock.queueReply(r);
      return sheetWrite('queueReply', r);
    },
    // "Check mail now": asks the mail computer (mail-pipeline/watch.py) to fetch and sync at once
    requestMailSync: function () {
      if (!WRITES) return Promise.reject(new Error('Checking the mailbox from here needs the live sheet (the Worker).'));
      return sheetWrite('requestMailSync', {});
    },
    // handled / accepted / rejected / linked: into the Desk mails tab, so every desk user sees it
    setMailState: async function (id, state) {
      if (!WRITES || !(lastData && lastData.mailsFromSheet)) return mock.setMailState(id, state);
      var clean = JSON.parse(JSON.stringify(state || {}));
      Object.keys(clean.props || {}).forEach(function (i) { if (clean.props[i] === 'auto') delete clean.props[i]; });
      return sheetWrite('mailState', { mailId: id, state: clean });
    },
    // items: [{ productId, ordered, counted, lucknow }] as the person saw them
    markArrived: async function (id, items, note) {
      var o = lastData.orders.filter(function (x) { return x.id === id; })[0];
      var ctx = orderCtx(o);
      if (ctx.slot == null) throw new Error('This order has no order column in the sheet, so there is nothing to move into Lucknow stock.');
      return sheetWrite('arrived', Object.assign(ctx, {
        note: note || '',
        items: items.map(function (it) { return { item: itemName(it.productId), ordered: it.ordered, counted: it.counted, lkoSeen: it.lucknow }; })
      }));
    }
  });

  var mode = BASE ? 'live' : (CFG.mode === 'sheet' ? 'sheet' : 'sample');
  root.ReorderAPI = mode === 'live' ? live : mode === 'sheet' ? sheet : mock;
  root.ReorderAPI.mode = mode;
  root.ReorderAPI.config = CFG;
  root.ReorderAPI.writes = mode === 'sheet' && WRITES;
})(window);
