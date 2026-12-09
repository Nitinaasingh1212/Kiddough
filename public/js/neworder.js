/*
  New order from a PI (Open orders) and Add a product (Products and rules).

  New order: the desk picks the supplier and uploads her PI (.xlsx). The file is read in the browser:
    - the PI number (asked for, filled from the file when it has one) and each product's quantity
    - the lines Build order works from (qty per carton, CBM per carton, price): what changed since the last PI,
      and lines that are new on this PI. A new line can be added as a product on the spot.
  Create order then, in this order (each step only after the one before worked):
    1. saves the PI to Google Drive (Kiddough PIs / supplier) and lists it in the sheet's PI files tab;
       marked Template, Build order fills this file for her from now on
    2. adds the new products (a row in Final Manage Inventory and in Desk products)
    3. writes the PI's lines to the Supplier catalogue tab (Build order: CBM, cartons, price)
    4. creates the order: quantities into a free order column, a row in order tracking and in Desk orders

  Two PI layouts are read:
    with an ASIN column (Jenny's): every line is read by its header (QTY PER CARTON, CBM per carton, unit price…),
      and her catalogue is made again from the file, so new lines and moved rows are taken as they are;
      that needs the file to be her template from now on (step 1)
    without ASINs (Sarah's, May's): each catalogue line is found by its item text (js/catalogue.js layout);
      price, and cartons and CBM where the PI has those columns, are updated on the same rows
*/
(function (root) {
  'use strict';

  var C;          // the app's helpers, from init()
  var N = null;   // the open New order panel

  function S() { return C.S; }
  function esc(s) { return C.esc(s); }
  function low(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toLowerCase(); }
  function clean(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
  function num(v) { if (v === '' || v == null) return null; var n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, '')); return isFinite(n) ? n : null; }
  function colIdx(letters) { var n = 0; for (var i = 0; i < letters.length; i++) n = n * 26 + letters.charCodeAt(i) - 64; return n - 1; }
  function r4(x) { return x == null ? null : Math.round(x * 10000) / 10000; }
  function slug(s) { return low(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'product'; }
  function sup(id) { return S().suppliersById[id]; }
  function productById(id) { return S().data.products.filter(function (p) { return p.id === id; })[0]; }
  // saving to Google Drive (and so a PI as Build order template) only when switched on in js/config.js
  function drive() { return !!(C.API.writes && (root.REORDER_CONFIG || {}).driveSave); }
  function nextOrderNo(s) { return s.nextOrderNo ? C.ordinal(s.nextOrderNo) : ''; }

  async function loadJsZip() {
    if (root.JSZip) return;
    await new Promise(function (ok, bad) { var s = document.createElement('script'); s.src = 'vendor/jszip.min.js'; s.onload = ok; s.onerror = bad; document.head.appendChild(s); });
  }

  // ------------------------------------------------------------------ reading the PI
  // The PI number: the cell the supplier's layout names, else the cell after "Invoice No" / "PI No" near the top.
  function piNumber(rows, cat, stop) {
    if (cat && cat.cells && cat.cells.number) {
      var m = /^([A-Z]+)(\d+)$/.exec(cat.cells.number);
      var v = m ? (rows[+m[2] - 1] || [])[colIdx(m[1])] : null;
      if (v != null && clean(v) && /\d/.test(String(v))) return clean(v);
    }
    var number = null;
    for (var j = 0; j < Math.min(stop || 15, rows.length) && !number; j++) {
      (rows[j] || []).forEach(function (v, c) {
        if (number || !/(invoice|inv|pi|proforma)\.?\s*(no|number|#)/i.test(String(v || ''))) return;
        var after = String(v).split(/[:#]/).slice(1).join(':').trim();
        number = after || clean(((rows[j] || []).slice(c + 1).filter(function (x) { return x != null && clean(x); })[0]) || '') || null;
      });
    }
    return number && /\d/.test(number) ? number.replace(/^(date)\b.*$/i, '') || null : null;
  }

  // Item texts change a little from PI to PI ("1.65M(5.5ft) bedrail grey" / "1.65M(5.5ft）grey bed rail"):
  // compared as words, with sizes as numbers (2M = 2.0M), and size in feet and colour must agree.
  var COLOURS = { grey: 1, white: 1, brown: 1, black: 1, ivory: 1, wood: 1, off: 1, transparent: 1 };
  var STOP = { in: 1, of: 1, the: 1, for: 1, and: 1, with: 1, a: 1 };
  function words(s) {
    var x = low(s).replace(/[（）()\[\]【】,，:：\-–—\/+]/g, ' ').replace(/bedrail/g, 'bed rail').replace(/gray/g, 'grey').replace(/(\d)\.(?!\d)/g, '$1');
    var out = {};
    x.split(/[^a-z0-9.]+/).forEach(function (w) {
      if (!w || STOP[w]) return;
      var m = /^(\d+(?:\.\d+)?)([a-z]*)$/.exec(w);
      out[m ? parseFloat(m[1]) + m[2] : w] = true;
    });
    return out;
  }
  function similar(a, b) {
    var A = words(a), B = words(b), ka = Object.keys(A), kb = Object.keys(B);
    var ft = function (K) { return K.filter(function (w) { return /^\d+(\.\d+)?ft$/.test(w); }).sort().join(); };
    var col = function (K) { return K.filter(function (w) { return COLOURS[w]; }).sort().join(); };
    if (ft(ka) && ft(kb) && ft(ka) !== ft(kb)) return 0;
    if (col(ka) && col(kb) && col(ka) !== col(kb)) return 0;
    var both = ka.filter(function (w) { return B[w]; }).length;
    return both / (ka.length + kb.length - both || 1);
  }
  // the best of list for text, if it is clearly the best (score 0.6 or more, and ahead of the next one)
  function bestMatch(text, list, textOf) {
    var scored = list.map(function (x) { return { x: x, s: similar(text, textOf(x)) }; }).sort(function (a, b) { return b.s - a.s; });
    if (!scored.length || scored[0].s < 0.6 || (scored[1] && scored[1].s > scored[0].s - 0.1)) return null;
    return scored[0].x;
  }

  // Every PI is read by its header row: the row with an item column (Item / Description of goods / Commodities) and a
  // quantity column (Total QTY / QTY / QTY/PCS). Each line is matched to her catalogue line by its item text, else its ASIN.
  // Qty per carton and CBM per carton come from their own columns, or from total cartons and total CBM.
  function readPi(rows, s, cat) {
    var hi = -1, H = null;
    for (var i = 0; i < Math.min(rows.length, 40) && hi < 0; i++) {
      var r = (rows[i] || []).map(low);
      var find = function (re, not) { return r.findIndex(function (x) { return re.test(x) && !(not && not.test(x)); }); };
      var q = find(/^(total qty|total quantity|qty|quantity|pcs|total pcs)\b/, /per\s*(carton|ctn)/);
      var it = find(/^item\b|description of goods|^commodit/);
      if (q < 0 || it < 0) continue;
      hi = i;
      H = { qty: q, item: it, asin: r.indexOf('asin'), no: find(/^no\.?$/), desc: find(/product\s*description|^description$/),
        perCarton: find(/per\s*(carton|ctn)/, /cbm|weight|price/), cartonSize: find(/carton\s*size|meas/),
        cbmPer: find(/cbm\s*per/), cbmTotal: find(/^cbm$|total\s*cbm/), cartons: find(/^cartons?\b|^ctns?\b|total\s*ctns|total\s*cartons/, /size|per/),
        nw: find(/^n\.?\s*w/), gw: find(/^g\.?\s*w/), price: find(/unit\s*price|^fob|^price/, /total|amount/) };
    }
    if (hi < 0) return null;
    var old = cat ? cat.rows : [], used = {}, byText = {}, byAsin = {};
    old.forEach(function (x) { (byText[low(x.item)] = byText[low(x.item)] || []).push(x); if (x.asin) (byAsin[x.asin] = byAsin[x.asin] || []).push(x); });
    var free = function (list) { return (list || []).filter(function (x) { return !used[x.row]; }); };
    var out = [];
    for (var k = hi + 1; k < Math.min(rows.length, hi + 250); k++) {
      var row = rows[k] || [];
      var item = clean(row[H.item]), asin = H.asin >= 0 ? clean(row[H.asin]) : '';
      var qty = num(row[H.qty]), price = H.price >= 0 ? num(row[H.price]) : null, per = H.perCarton >= 0 ? num(row[H.perCarton]) : null;
      if (!item || /\btotal\b/i.test(item) || (qty == null && price == null && per == null)) continue;   // subtotals, bank details, notes
      var was = free(byText[low(item)])[0] || (asin && free(byAsin[asin]).length === 1 ? free(byAsin[asin])[0] : null) ||
        bestMatch(item, free(old), function (x) { return x.item; });
      if (was) used[was.row] = true;
      var pid = was && was.productId;
      if (!pid && asin) { var p = S().data.products.filter(function (x) { return x.asin === asin && x.supplier === s.id; })[0]; pid = p && p.id; }
      // not on her catalogue, but maybe a product the site already has (added before it was on a PI)
      if (!pid && !was) {
        var taken = {}; out.forEach(function (y) { if (y.productId) taken[y.productId] = true; });
        var sp = bestMatch(item, S().data.products.filter(function (x) { return x.supplier === s.id && !taken[x.id]; }), function (x) { return x.name; });
        pid = sp && sp.id;
      }
      var ctn = H.cartons >= 0 ? num(row[H.cartons]) : null;
      var cbm = H.cbmPer >= 0 ? num(row[H.cbmPer]) : (H.cbmTotal >= 0 && ctn > 0 ? r4(num(row[H.cbmTotal]) / ctn) : null);
      if (per == null && qty > 0 && ctn > 0) per = r4(qty / ctn);
      var fixed = !!(was && was.asinFixed && was.asin && was.asin !== asin);
      out.push({
        row: k + 1, no: H.no >= 0 ? clean(row[H.no]).replace(/\.0$/, '') : '', item: item, desc: H.desc >= 0 ? clean(row[H.desc]) : (was ? was.desc || '' : ''),
        asin: fixed ? was.asin : (asin || (was ? was.asin : null) || null), asinFixed: fixed, productId: pid || null,
        productName: pid && productById(pid) ? productById(pid).name : null,
        perCarton: per != null ? per : (was ? was.perCarton : null), piecesPerUnit: (was && was.piecesPerUnit) || 1,
        cartonSize: H.cartonSize >= 0 ? clean(row[H.cartonSize]) : (was ? was.cartonSize || '' : ''),
        cbm: cbm != null ? cbm : (was ? was.cbm : null),
        nw: H.nw >= 0 ? num(row[H.nw]) : (was ? was.nw : null), gw: H.gw >= 0 ? num(row[H.gw]) : (was ? was.gw : null),
        price: price != null ? price : (was ? was.price : null), fileQty: qty || 0, was: was || null
      });
    }
    if (!out.length) return null;
    // Can this file be her template? Its quantity (and ASIN) column must be where Build order writes them.
    var cells = (cat && cat.cells) || {};
    var compat = !!cat && (!cells.qty || colIdx(cells.qty) === H.qty) && (!cells.asin || colIdx(cells.asin) === H.asin) && (!cells.item || colIdx(cells.item) === H.item);
    var dropped = old.filter(function (x) { return !used[x.row]; });
    // and it must have every line she has now: a PI with only the ordered lines would drop the rest from Build order
    return { rows: out, dropped: dropped, compat: compat && !dropped.length, columnsOk: compat,
      layout: H, moved: out.some(function (y) { return y.was && y.was.row !== y.row; }) };
  }

  // The catalogue lines to write. template: the lines as they sit in this file (it is her template from now on).
  // Otherwise her lines stay on their template rows with the PI's numbers, and a new product added from this PI gets a
  // line off the template (row 900 on), so Build order counts its cartons and CBM; the downloads leave it out.
  function catalogueRows(P, cat, template) {
    var strip = function (y) { var x = Object.assign({}, y); delete x.was; delete x.fileQty; return x; };
    if (template) return P.rows.map(strip);
    var by = {}; P.rows.forEach(function (y) { if (y.was) by[y.was.row] = y; });
    var rows = cat.rows.map(function (x) {
      var y = by[x.row]; if (!y) return Object.assign({}, x);
      return Object.assign({}, x, { perCarton: y.perCarton, cbm: y.cbm, price: y.price, cartonSize: y.cartonSize || x.cartonSize, nw: y.nw, gw: y.gw });
    });
    var next = Math.max(899, Math.max.apply(null, cat.rows.map(function (x) { return x.row; }).concat([0])));
    P.rows.forEach(function (y) { if (!y.was && y.productId) rows.push(Object.assign(strip(y), { row: ++next })); });
    return rows;
  }

  // What changed on the catalogue lines, for the panel
  function changes(P) {
    var list = [];
    P.rows.forEach(function (y) {
      var x = y.was;
      if (!x) { list.push({ kind: 'new', y: y }); return; }
      var d = [];
      [['perCarton', 'qty per carton'], ['cbm', 'CBM per carton'], ['price', 'price']].forEach(function (f) {
        var a = x[f[0]], b = y[f[0]];
        if (b != null && (a == null || Math.abs(a - b) > 1e-6)) d.push({ what: f[1], from: a, to: b });
      });
      if (d.length) list.push({ kind: 'changed', y: y, d: d });
    });
    P.dropped.forEach(function (x) { list.push({ kind: 'dropped', x: x }); });
    return list;
  }

  async function readFile(file) {
    var s = sup(N.supplier), cat = (S().data.catalogue || {})[N.supplier];
    N.fileName = file.name; N.file = file; N.reading = true; N.error = null; N.parsed = null;
    rerender();
    try {
      await loadJsZip();
      var rows = await root.XlsxFill.read(await file.arrayBuffer());
      var parsed = readPi(rows, s, cat);
      if (!parsed) throw new Error('No header row with an item column (Item, Description of goods) and a quantity column (Total QTY, QTY) in the first sheet.');
      parsed.number = piNumber(rows, cat, 15);
      parsed.changes = changes(parsed);
      parsed.newItems = parsed.rows.filter(function (y) { return !y.productId && y.fileQty > 0; });
      N.parsed = parsed;
      N.number = parsed.number || '';
      N.add = {};
      parsed.newItems.forEach(function (y) { N.add[y.row] = { on: false, name: clean(y.item).slice(0, 60), monthly: '' }; });
      N.useCat = !!cat;
      N.saveDrive = drive();
      N.template = parsed.compat && drive();
    } catch (e) {
      N.error = 'Could not read ' + file.name + ': ' + e.message;
    }
    N.reading = false;
    rerender();
  }

  // ------------------------------------------------------------------ the panel
  function buttonHTML() {
    return '<button type="button" class="btn primary" data-act="no-open">New order from a PI</button>';
  }

  function panelHTML() {
    if (!N) return '';
    var sups = S().data.suppliers, s = sup(N.supplier), cat = (S().data.catalogue || {})[N.supplier];
    var html = '<section class="panel new-order" aria-labelledby="no-title"><h2 id="no-title">New order from a PI</h2>' +
      '<p class="note-line">Upload the supplier\'s PI (.xlsx). Its PI number and quantities make the order; its carton sizes, CBM and prices update Build order. Nothing is written until you press Create order.</p>' +
      '<div class="no-fields">' +
        '<label class="field">Supplier<select data-no="supplier">' + sups.map(function (x) {
          return '<option value="' + esc(x.id) + '"' + (x.id === N.supplier ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field">PI file (.xlsx)<input type="file" accept=".xlsx,.xlsm" data-no="file"></label>' +
      '</div>';
    if (N.reading) html += '<p class="note-line">Reading ' + esc(N.fileName) + '…</p>';
    if (N.error) html += '<p class="error">' + esc(N.error) + '</p>';
    var P = N.parsed;
    if (P) {
      var lines = orderLines();
      html += '<div class="no-fields">' +
          '<label class="field">PI number' + (P.number ? '' : ' (not found in the file: type it)') + '<input type="text" data-no="number" value="' + esc(N.number) + '" required></label>' +
          '<label class="field">Order<input type="text" data-no="orderNo" value="' + esc(N.orderNo != null ? N.orderNo : nextOrderNo(s)) + '" placeholder="for example 26th"></label>' +
          '<label class="field">Expected in Lucknow<input type="date" data-no="eta" value="' + esc(N.eta || C.E.addMonths(S().data.asOf, s.leadMonths)) + '"></label>' +
        '</div>' +
        '<h3>On this PI</h3><div class="table-wrap"><table class="table"><thead><tr><th>Product</th><th class="r">Qty (our packs)</th><th class="r">On the PI</th></tr></thead><tbody>' +
        lines.map(function (l) {
          return '<tr><td>' + esc(l.name) + (l.isNew ? ' <span class="tag">new</span>' : '') + '</td><td class="r">' + C.fmt(l.qty) + '</td><td class="r">' + C.fmt(l.fileQty) + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (lines.length ? '' : '<p class="note-line warn">No line with a quantity is on the site yet.</p>');

      if (P.newItems.length) {
        html += '<h3>New on this PI</h3><p class="note-line">Not on the site yet. Tick the ones to add as products (a row under ' + esc(C.firstName(s)) +
          ' in Final Manage Inventory): they are part of this order, with their carton size, CBM and price. Unticked ones are left out of the order.</p><div class="no-new">' +
          P.newItems.map(function (y) {
            var a = N.add[y.row];
            return '<div class="no-new-row"><label class="check"><input type="checkbox" data-no-add="' + y.row + '"' + (a.on ? ' checked' : '') + '> Add</label>' +
              '<label class="field grow">Name (column C)<input type="text" data-no-name="' + y.row + '" value="' + esc(a.name) + '"></label>' +
              '<label class="field">Sale a month (estimate)<input type="number" min="0" step="1" data-no-monthly="' + y.row + '" value="' + esc(a.monthly) + '"></label>' +
              '<span class="sub">PI: ' + esc(y.item) + (y.asin ? ', ' + esc(y.asin) : '') + ', ' + C.fmt(y.fileQty) + ' pcs' +
                (y.perCarton ? ', ' + y.perCarton + ' per carton' : '') + (y.cbm ? ', ' + y.cbm + ' CBM per carton' : '') + (y.price ? ', $' + y.price : '') + '</span></div>';
          }).join('') + '</div>';
      }

      if (cat) {
        var ch = P.changes, nCh = ch.filter(function (c) { return c.kind === 'changed'; }).length,
          nNew = ch.filter(function (c) { return c.kind === 'new'; }).length, nDrop = ch.filter(function (c) { return c.kind === 'dropped'; }).length;
        html += '<h3>Build order lines (' + esc(C.firstName(s)) + '\'s catalogue)</h3>' +
          '<p class="note-line">' + (ch.length ? [nCh && nCh + ' changed (carton qty, CBM or price)', nNew && nNew + ' new', nDrop && nDrop + ' not on this PI (kept as they are)'].filter(Boolean).join(', ') + '.'
            : 'Carton sizes, CBM and prices are the same as on file.') + '</p>' +
          (ch.length ? '<details class="no-changes"><summary>Show the changes</summary><ul>' + ch.map(function (c) {
            if (c.kind === 'new') return '<li><b>New:</b> ' + esc(c.y.item) + (c.y.perCarton ? ', ' + c.y.perCarton + ' per carton' : '') + (c.y.cbm ? ', ' + c.y.cbm + ' CBM' : '') + (c.y.price ? ', $' + c.y.price : '') + '</li>';
            if (c.kind === 'dropped') return '<li><b>Not on this PI (kept):</b> ' + esc(c.x.item) + '</li>';
            return '<li>' + esc(c.y.productName || c.y.item) + ': ' + c.d.map(function (d) { return d.what + ' ' + (d.from == null ? 'none' : d.from) + ' → ' + d.to; }).join(', ') + '</li>';
          }).join('') + '</ul></details>' : '') +
          '<label class="check"><input type="checkbox" data-no="useCat"' + (N.useCat ? ' checked' : '') + '> Update Build order from this PI (carton sizes, CBM, prices' +
            (P.newItems.length ? ', and the new products added above' : '') + ')</label>';
      }

      html += (!drive() ? '' : '<h3>Google Drive</h3>' + (C.API.writes
        ? '<label class="check"><input type="checkbox" data-no="saveDrive"' + (N.saveDrive ? ' checked' : '') + '> Save this PI to Google Drive (Kiddough PIs / ' + esc(s.name) + ')</label>' +
          (cat ? '<label class="check"><input type="checkbox" data-no="template"' + (N.template ? ' checked' : '') + (N.saveDrive && N.useCat && P.compat ? '' : ' disabled') +
            '> Use it as ' + esc(C.firstName(s)) + '\'s template in Build order (PO and suggested PI downloads fill this file, new lines included)</label>' +
            (P.compat ? '' : '<p class="note-line">' + (P.columnsOk
                ? 'It doesn\'t have all of ' + esc(C.firstName(s)) + '\'s ' + cat.rows.length + ' lines (' + P.dropped.length + ' missing), so it can\'t be the template: Build order would lose them.'
                : 'Its columns are not where ' + esc(C.firstName(s)) + '\'s template has them (quantity in column ' + String.fromCharCode(65 + P.layout.qty) +
                  ', the template\'s in column ' + esc((cat.cells || {}).qty || '?') + '), so it can\'t be the template.') +
              ' Its numbers still update Build order on her current template; a new product from it is counted there but left out of the downloads.</p>') : '')
        : '<p class="note-line">Saving to Google Drive needs the live sheet (the site through the Worker).</p>'));

      html += '<p class="error" id="no-err" role="alert"></p><div class="order-actions">' +
        '<button type="button" class="btn primary" data-act="no-create">Create order</button>' +
        '<button type="button" class="btn quiet" data-act="no-cancel">Cancel</button></div>';
    } else {
      html += '<div class="order-actions"><button type="button" class="btn quiet" data-act="no-cancel">Cancel</button></div>';
    }
    return html + '</section>';
  }

  // the order's lines: products already on the site, plus the new ones ticked to add
  function orderLines() {
    var P = N.parsed, by = {}, out = [];
    P.rows.forEach(function (y) {
      if (!(y.fileQty > 0)) return;
      var a = N.add[y.row];
      var pid = y.productId || (a && a.on && clean(a.name) ? 'new:' + y.row : null);
      if (!pid) return;
      var qty = Math.round(y.fileQty / (y.piecesPerUnit || 1));
      if (by[pid]) { by[pid].qty += qty; by[pid].fileQty += y.fileQty; return; }
      by[pid] = { pid: pid, row: y.row, name: y.productId ? (productById(y.productId) || {}).name || y.item : clean(a.name), qty: qty, fileQty: y.fileQty, isNew: !y.productId };
      out.push(by[pid]);
    });
    return out;
  }

  function rerender() { if (S().view === 'orders') C.renderOrders(); }

  function fileBase64(file) {
    return new Promise(function (ok, bad) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { bad(new Error('Could not read the file.')); };
      r.readAsDataURL(file);
    });
  }

  function uniqueId(base) {
    var id = base, n = 2;
    while (productById(id)) id = base + '-' + n++;
    return id;
  }

  async function create() {
    var err = document.getElementById('no-err'), btn = document.querySelector('[data-act="no-create"]');
    var s = sup(N.supplier), P = N.parsed, cat = (S().data.catalogue || {})[N.supplier];
    var number = clean(N.number), orderNo = clean(N.orderNo != null ? N.orderNo : nextOrderNo(s));
    var eta = N.eta || C.E.addMonths(S().data.asOf, s.leadMonths);
    var fail = function (m) { err.textContent = m; };
    if (!number) return fail('Type the PI number.');
    if (!orderNo) return fail('Type the order (for example ' + (s.nextOrderNo ? C.ordinal(s.nextOrderNo) : '26th') + ').');
    var same = S().data.orders.filter(function (o) { return String(o.ref || '').toUpperCase() === number.toUpperCase(); })[0];
    if (same) return fail('There is already an order with PI ' + number + ' (' + C.orderLabel(same) + '). Use Update PI on that order instead.');
    var adds = P.newItems.filter(function (y) { return N.add[y.row] && N.add[y.row].on; });
    var badName = adds.filter(function (y) { return !clean(N.add[y.row].name); })[0];
    if (badName) return fail('Give "' + badName.item + '" a name, or untick it.');
    var names = {};
    S().data.products.forEach(function (p) { if (p.supplier === s.id) names[low(p.name)] = true; });
    var clash = adds.filter(function (y) { return names[low(N.add[y.row].name)]; })[0];
    if (clash) return fail('"' + N.add[clash.row].name + '" is already a product of ' + C.firstName(s) + '. Pick another name, or untick it.');
    var useCat = !!(cat && N.useCat);
    var asTemplate = !!(useCat && N.saveDrive && N.template && P.compat && drive());
    var lines = orderLines();
    if (!lines.length) return fail('No line on this PI has a quantity for a product on the site.');

    btn.disabled = true; var label = btn.textContent;
    var done = [];
    var step = function (t) { btn.textContent = t; };
    try {
      // 1. Google Drive
      var saved = null;
      if (N.saveDrive && drive()) {
        step('Saving the PI to Google Drive…');
        saved = await C.API.savePiFile({ supplierId: s.id, supplier: s.name, piNo: number, orderId: s.id + '-' + slug(number).replace(/-/g, ''),
          fileName: N.fileName, data: await fileBase64(N.file), template: false });
        done.push('PI saved to Google Drive');
      }
      // 2. new products
      var newIds = {};
      for (var i = 0; i < adds.length; i++) {
        var y = adds[i], a = N.add[y.row], pieces = y.piecesPerUnit || 1;
        var id = uniqueId(slug(a.name));
        step('Adding ' + a.name + '…');
        var rec = { productId: id, supplierId: s.id, supplier: s.name, name: clean(a.name), asin: y.asin || '', monthly: num(a.monthly),
          cartonQty: y.perCarton ? Math.round(y.perCarton / pieces) : null, roundTo: y.perCarton ? Math.round(y.perCarton / pieces) : null,
          priceUsd: y.price ? Math.round(y.price * pieces * 100) / 100 : null };
        await C.API.addProduct(rec);
        S().data.products.push(root.ReorderNewProduct(rec));
        newIds[y.row] = id;
        y.productId = id; y.productName = rec.name;
        done.push(rec.name + ' added');
      }
      // 3. Build order lines
      if (useCat) {
        step('Updating Build order…');
        var rows = catalogueRows(P, cat, asTemplate && !!saved);
        // the lines and the Template mark go in one write, so Build order never fills a file its lines don't fit
        await C.API.setCatalogue(s.id, rows, true, asTemplate && saved ? saved.fileId : null);
        cat.rows = rows.map(function (x) { return Object.assign({}, x); }).sort(function (a, b) { return a.row - b.row; });
        if (asTemplate && saved) {
          cat.templateFile = { id: saved.fileId, name: N.fileName, piNo: number, savedOn: new Date().toISOString().slice(0, 16).replace('T', ' '), url: saved.url };
          var inFile = cat.rows.filter(function (x) { return x.row < 900; });
          cat.firstRow = inFile[0].row; cat.lastRow = inFile[inFile.length - 1].row; cat.totalsRow = cat.lastRow + 1;
        }
        done.push('Build order updated');
      }
      // 4. the order
      step('Creating the order…');
      var order = { id: s.id + '-' + slug(number).replace(/-/g, ''), supplier: s.id, no: orderNo, ref: number, stage: 0, eta: eta,
        docs: { insurance: false, hdfc: false, tlx: false, pl: false, boe: false, ewaybill: false },
        pending: 'Set the stage it is at now (Update status)', log: ['PI ' + number + ' uploaded on the website (' + N.fileName + ')'] };
      var ol = lines.map(function (l) { return { productId: l.isNew ? newIds[l.row] : l.pid, qty: l.qty }; }).filter(function (l) { return l.productId && l.qty > 0; });
      await C.API.createOrder(order, ol);
      S().data.orders.push(order);
      ol.forEach(function (l) { var p = productById(l.productId); if (p) p.onOrder = (p.onOrder || []).concat([{ order: order.id, qty: l.qty, desk: true }]); });
      if (s.nextOrderNo && /^\d+/.test(orderNo) && parseInt(orderNo, 10) >= s.nextOrderNo) s.nextOrderNo = parseInt(orderNo, 10) + 1;
      N = null;
      C.recompute(); C.render();
      C.toast(C.firstName(s) + '\'s ' + C.orderLabel(order) + ' created for PI ' + number + ' with ' + ol.length + ' products' +
        (done.length ? ' (' + done.join(', ') + ')' : '') + (C.API.writes ? '. Written to the sheet.' : '.'));
    } catch (e) {
      btn.disabled = false; btn.textContent = label;
      fail((done.length ? 'Done so far: ' + done.join(', ') + '. Then: ' : 'Nothing was written. ') + C.conflictText(e));
      if (done.length) C.recompute();
    }
  }

  // ------------------------------------------------------------------ Products and rules: add a product
  function addProductHTML() {
    var sups = S().data.suppliers;
    return '<section class="panel add-product"><h2>Add a product</h2>' +
      '<p>' + (C.API.writes ? 'Adds a row at the end of the supplier\'s rows in Final Manage Inventory (and in its sales copy), with the formulas of the row above, so it is on the order list from now on.'
        : 'On sample data the product is kept in this browser only.') + '</p>' +
      '<div class="no-fields">' +
        '<label class="field">Supplier<select id="ap-supplier">' + sups.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field grow">Name (as in column C of the sheet)<input type="text" id="ap-name"></label>' +
        '<label class="field">ASIN<input type="text" id="ap-asin" placeholder="optional"></label>' +
        '<label class="field">Sale a month (estimate)<input type="number" min="0" step="1" id="ap-monthly"></label>' +
        '<label class="field">Packs per carton<input type="number" min="1" step="1" id="ap-carton"></label>' +
        '<label class="field">Price a pack, USD<input type="number" min="0" step="0.01" id="ap-price"></label>' +
      '</div><p class="error" id="ap-err" role="alert"></p>' +
      '<div class="order-actions"><button type="button" class="btn primary" data-act="ap-add">Add product</button></div></section>';
  }

  async function addProduct() {
    var v = function (id) { return (document.getElementById(id) || {}).value || ''; };
    var err = document.getElementById('ap-err'), btn = document.querySelector('[data-act="ap-add"]');
    var s = sup(v('ap-supplier')), name = clean(v('ap-name'));
    err.textContent = '';
    if (!s) { err.textContent = 'Pick the supplier.'; return; }
    if (!name) { err.textContent = 'Type the product name as it is in column C of the sheet.'; return; }
    if (S().data.products.some(function (p) { return p.supplier === s.id && low(p.name) === low(name); })) { err.textContent = '"' + name + '" is already a product of ' + C.firstName(s) + '.'; return; }
    var carton = num(v('ap-carton'));
    var rec = { productId: uniqueId(slug(name)), supplierId: s.id, supplier: s.name, name: name, asin: clean(v('ap-asin')), monthly: num(v('ap-monthly')),
      cartonQty: carton, roundTo: carton, priceUsd: num(v('ap-price')) };
    btn.disabled = true;
    try {
      var out = await C.API.addProduct(rec);
      S().data.products.push(root.ReorderNewProduct(rec));
      C.recompute(); C.render();
      C.toast(name + ' added for ' + C.firstName(s) + (out && out.row ? ', row ' + out.row + ' of Final Manage Inventory' : '') + '. Its stock and sales come from the sheet from now on.');
    } catch (e) { btn.disabled = false; err.textContent = 'Not added: ' + C.conflictText(e); }
  }

  // ------------------------------------------------------------------ events
  function init(ctx) {
    C = ctx;
    document.addEventListener('click', function (ev) {
      var el = ev.target.closest && ev.target.closest('[data-act^="no-"], [data-act="ap-add"]');
      if (!el) return;
      var act = el.dataset.act;
      if (act === 'no-open') {
        var china = S().data.suppliers.filter(function (x) { return (S().data.catalogue || {})[x.id]; })[0] || S().data.suppliers[0];
        N = { supplier: china.id }; rerender();
        var p = document.querySelector('.new-order'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      if (act === 'no-cancel') { N = null; rerender(); }
      if (act === 'no-create') create();
      if (act === 'ap-add') addProduct();
    });
    document.addEventListener('change', function (ev) {
      var el = ev.target;
      if (!N || !el.closest || !el.closest('.new-order')) return;
      var k = el.dataset.no;
      if (k === 'supplier') { N = { supplier: el.value }; rerender(); }
      else if (k === 'file' && el.files && el.files[0]) readFile(el.files[0]);
      else if (k === 'useCat' || k === 'saveDrive' || k === 'template') {
        N[k] = el.checked;
        if ((k === 'saveDrive' || k === 'useCat') && !el.checked) N.template = false;
        rerender();
      } else if (el.dataset.noAdd) { N.add[el.dataset.noAdd].on = el.checked; rerender(); }
    });
    document.addEventListener('input', function (ev) {
      var el = ev.target;
      if (!N || !el.closest || !el.closest('.new-order')) return;
      var k = el.dataset.no;
      if (k === 'number' || k === 'orderNo' || k === 'eta') N[k] = el.value;
      if (el.dataset.noName) N.add[el.dataset.noName].name = el.value;
      if (el.dataset.noMonthly) N.add[el.dataset.noMonthly].monthly = el.value;
    });
  }

  root.NewOrder = { init: init, panelHTML: panelHTML, buttonHTML: buttonHTML, addProductHTML: addProductHTML, isOpen: function () { return !!N; }, readFile: readFile, _state: function () { return N; } };
})(window);
