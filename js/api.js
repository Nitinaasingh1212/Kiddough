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

  // ---- sample mode ----
  var mock = {
    load: function () {
      var d = clone(root.SAMPLE_DATA);
      var s = readStore();
      if (s.rules) d.rules = s.rules;
      if (s.suppliers) d.suppliers = d.suppliers.map(function (x) { return Object.assign(x, s.suppliers[x.id] || {}); });
      if (s.products) d.products = d.products.map(function (x) { return Object.assign(x, s.products[x.id] || {}); });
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
    saveSettings: function (payload) {
      var s = readStore();
      s.rules = payload.rules;
      s.suppliers = {}; payload.suppliers.forEach(function (x) { s.suppliers[x.id] = x; });
      s.products = {}; payload.products.forEach(function (x) { s.products[x.id] = x; });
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
  var CFG = root.REORDER_CONFIG || {};
  var sheet = Object.assign({}, mock, {
    load: async function () {
      var d = await mock.load();
      d.asOf = CFG.asOf || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      var feed = await root.SheetSync.fetchFeed(CFG);
      root.SheetSync.apply(d, feed);
      d.sheetSig = feed._sig;
      return d;
    },
    readSheet: function () { return root.SheetSync.fetchFeed(CFG); }
  });

  var mode = BASE ? 'live' : (CFG.mode === 'sheet' ? 'sheet' : 'sample');
  root.ReorderAPI = mode === 'live' ? live : mode === 'sheet' ? sheet : mock;
  root.ReorderAPI.mode = mode;
  root.ReorderAPI.config = CFG;
})(window);
