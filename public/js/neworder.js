/*
  New order from a PI (Open orders) and Add a product (Products and rules).

  New order: the desk has the confirmed PI and has made the order's folder in Google Drive herself
  (Direct imports / supplier / her folder for this order). On the site she picks the supplier, uploads the PI (.xlsx)
  and picks that folder. The file is read in the browser:
    - the PI number, the PI date and the PI total, and each product's quantity
    - the lines Build order works from (qty per carton, CBM per carton, price): what changed since the last PI,
      and lines that are new on this PI. A new line can be added as a product on the spot.
  Create order then, in this order (each step only after the one before worked):
    1. adds the new products (a row in Final Manage Inventory and in Desk products)
    2. writes the PI's numbers to the Supplier catalogue tab (Build order: CBM, cartons, price)
    3. creates the order: quantities into a free order column, a row in order tracking and in Desk orders,
       linked to the folder, with the PI date and total; expected in Lucknow = PI date + the supplier's lead time
    4. adds the PI file to the order's folder (unless a file of the same name and size is there already)
  Google Drive is only ever added to: no folder is made, and nothing in it is renamed, moved or deleted.

  Every PI is read by its header row (Item / Description of goods, Total QTY / QTY…); each line is matched to the
  supplier's catalogue line by its item text, else its ASIN, else the closest item text.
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
  // the supplier's folder in Direct imports (set on Products and rules), whose subfolders are her order folders
  function parentFolder(id) { return ((S().data.deskSettings || {})['folder:' + id]) || ''; }
  function canDrive(id) { return !!(C.API.writes && parentFolder(id)); }
  // "26th order Jenny" -> "26th"
  function orderNoIn(name) { var m = /(\d+)\s*(st|nd|rd|th)\b/i.exec(name || ''); return m ? C.ordinal(parseInt(m[1], 10)) : ''; }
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

  // The PI date: the cell after "Date" near the top ("Date:" then a date cell, or "Date:20261021" in one cell).
  function isoDate(v) {
    if (v == null || v === '') return null;
    var p = function (y, m, d) {
      y = +y; m = +m; d = +d;
      if (y < 100) y += 2000;
      if (!(y > 2000 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
      return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    };
    if (typeof v === 'number') {
      if (v > 20000101 && v < 21000101) return p(Math.floor(v / 10000), Math.floor(v / 100) % 100, v % 100);
      if (v > 36000 && v < 73000) { var d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000); return d.toISOString().slice(0, 10); }
      return null;
    }
    var s = clean(v), m;
    if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return p(m[1], m[2], m[3]);
    if ((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/.exec(s))) return p(m[1], m[2], m[3]);
    if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/.exec(s))) return p(m[3], m[2], m[1]);   // day first, as in India and China
    var MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    if ((m = /^(\d{1,2})(?:st|nd|rd|th)?[\s\-.,]*([a-z]{3})[a-z]*\.?[\s\-.,]*(\d{2,4})$/i.exec(s)) && MON[m[2].toLowerCase()]) return p(m[3], MON[m[2].toLowerCase()], m[1]);
    if ((m = /^([a-z]{3})[a-z]*\.?[\s\-.,]*(\d{1,2})(?:st|nd|rd|th)?[\s\-.,]*(\d{2,4})$/i.exec(s)) && MON[m[1].toLowerCase()]) return p(m[3], MON[m[1].toLowerCase()], m[2]);
    return null;
  }
  function piDate(rows, stop) {
    for (var j = 0; j < Math.min(stop || 15, rows.length); j++) {
      var row = rows[j] || [];
      for (var c = 0; c < row.length; c++) {
        var v = row[c];
        if (typeof v !== 'string' || !/^\s*(pi\s*|invoice\s*)?date\b/i.test(v)) continue;
        var after = v.replace(/^\s*(pi\s*|invoice\s*)?date\s*[:：]?\s*/i, '');
        var d = isoDate(after);
        if (d) return d;
        var next = row.slice(c + 1).filter(function (x) { return x != null && clean(x); })[0];
        d = isoDate(next);
        if (d) return d;
      }
    }
    return null;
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
        nw: find(/^n\.?\s*w/), gw: find(/^g\.?\s*w/), price: find(/unit\s*price|^fob|^price/, /total|amount/),
        amount: find(/amount|total\s*(price|value|usd)/) };
    }
    if (hi < 0) return null;
    var old = cat ? cat.rows : [], used = {}, byText = {}, byAsin = {};
    old.forEach(function (x) { (byText[low(x.item)] = byText[low(x.item)] || []).push(x); if (x.asin) (byAsin[x.asin] = byAsin[x.asin] || []).push(x); });
    var free = function (list) { return (list || []).filter(function (x) { return !used[x.row]; }); };
    var out = [], totalRow = null;
    for (var k = hi + 1; k < Math.min(rows.length, hi + 250); k++) {
      var row = rows[k] || [];
      var item = clean(row[H.item]), asin = H.asin >= 0 ? clean(row[H.asin]) : '';
      var qty = num(row[H.qty]), price = H.price >= 0 ? num(row[H.price]) : null, per = H.perCarton >= 0 ? num(row[H.perCarton]) : null;
      // the PI's grand total: the biggest amount on a "Total" row (a "bed rail total" subtotal is smaller)
      if (H.amount >= 0 && row.some(function (x) { return typeof x === 'string' && /\btotal\b/i.test(x); })) {
        var tot = num(row[H.amount]);
        if (tot > 0 && (totalRow == null || tot > totalRow)) totalRow = tot;
      }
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
        price: price != null ? price : (was ? was.price : null), fileQty: qty || 0, was: was || null,
        amount: H.amount >= 0 && num(row[H.amount]) != null ? num(row[H.amount]) : (qty > 0 && price != null ? Math.round(qty * price * 100) / 100 : null)
      });
    }
    if (!out.length) return null;
    var dropped = old.filter(function (x) { return !used[x.row]; });
    var sum = Math.round(out.reduce(function (a, y) { return a + (y.amount || 0); }, 0) * 100) / 100;
    return { rows: out, dropped: dropped, layout: H, total: totalRow ? Math.round(totalRow * 100) / 100 : (sum || null), lineSum: sum };
  }

  // The catalogue lines to write: her lines stay on their template rows with the PI's numbers, and a new product added
  // from this PI gets a line off the template (row 900 on), so Build order counts its cartons and CBM; the downloads leave it out.
  function catalogueRows(P, cat) {
    var strip = function (y) { var x = Object.assign({}, y); delete x.was; delete x.fileQty; delete x.amount; return x; };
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
      var other = supplierInFile(rows);
      parsed.otherSupplier = other && other.id !== s.id ? other : null;
      parsed.number = piNumber(rows, cat, 15);
      parsed.date = piDate(rows, 15);
      parsed.changes = changes(parsed);
      parsed.newItems = parsed.rows.filter(function (y) { return !y.productId && y.fileQty > 0; });
      N.parsed = parsed;
      N.number = parsed.number || '';
      N.add = {};
      parsed.newItems.forEach(function (y) { N.add[y.row] = { on: false, name: clean(y.item).slice(0, 60), monthly: '', asin: y.asin || '' }; });
      N.piDate = parsed.date || '';
      N.piTotal = parsed.total != null ? String(parsed.total) : '';
      if (parsed.date && !N.etaTyped) N.eta = C.E.addMonths(parsed.date, s.leadMonths);
      N.useCat = !!cat;
    } catch (e) {
      N.error = 'Could not read ' + file.name + ': ' + e.message;
    }
    N.reading = false;
    rerender();
  }

  // Her order folders in the supplier's Direct imports folder, newest first. The one named for the next order is picked.
  async function loadFolders() {
    var id = N.supplier, s = sup(id);
    N.folders = null; N.folderErr = null;
    if (!canDrive(id)) return;
    N.foldersLoading = true; rerender();
    try {
      var out = await C.API.driveRead('folders', parentFolder(id));
      if (!N || N.supplier !== id) return;
      N.folders = out.folders || [];
      if (!N.folder) {
        var want = nextOrderNo(s);
        var hit = want && N.folders.filter(function (f) { return orderNoIn(f.name) === want; })[0];
        if (hit) N.folder = hit.id;
      }
    } catch (e) {
      if (N && N.supplier === id) N.folderErr = 'Could not list the folders: ' + e.message;
    }
    if (N && N.supplier === id) { N.foldersLoading = false; rerender(); }
  }
  function folderById(id) {
    if (N && N.pasted && N.pasted.id === id) return N.pasted;
    return ((N && N.folders) || []).filter(function (f) { return f.id === id; })[0];
  }
  // a Drive folder link (or a bare id) → the id
  function linkId(v) {
    v = String(v || '').trim();
    var m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(v) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(v) || /^([A-Za-z0-9_-]{10,})$/.exec(v);
    return m ? m[1] : '';
  }
  // The order folder's link pasted by the desk: its name and the folder it is in are read (read only)
  async function pasteFolder(v) {
    var id = linkId(v), supId = N.supplier;
    N.pasteErr = null; N.pasted = null;
    if (!v.trim()) { rerender(); return; }
    if (!id) { N.pasteErr = 'That is not a Google Drive folder link.'; rerender(); return; }
    N.pasting = true; rerender();
    try {
      var f = await C.API.driveRead('folder', id);
      if (!N || N.supplier !== supId) return;
      N.pasted = { id: f.id, name: f.name, url: f.url || ('https://drive.google.com/drive/folders/' + f.id), parentId: f.parentId, parentName: f.parentName };
      N.folder = f.id;
      N.remember = !parentFolder(supId) && !!f.parentId && !wrongPlace(N.pasted, sup(supId));
    } catch (e) { if (N) N.pasteErr = 'Could not open that folder: ' + e.message; }
    if (N) { N.pasting = false; rerender(); }
  }
  // another supplier whose name (first name or company) is in the folder's own folder name, and this one's isn't
  function wrongPlace(f, s) {
    var words = function (x) { return low(x.name).replace(/[()]/g, ' ').split(/\s+/).filter(function (w) { return w.length > 2; }); };
    var p = low(f.parentName || '');
    if (!p || words(s).some(function (w) { return p.indexOf(w) >= 0; })) return null;
    return S().data.suppliers.filter(function (x) { return x.id !== s.id && words(x).some(function (w) { return p.indexOf(w) >= 0; }); })[0] || null;
  }
  // the PI's company (top rows) against the suppliers' names: "Jiacheng", "Xiuyuan", "Jinlang", "Elsa Baby"
  function supplierInFile(rows) {
    var top = low((rows.slice(0, 8) || []).map(function (r) { return (r || []).join(' '); }).join(' '));
    var hit = S().data.suppliers.filter(function (s) {
      var m = /\(([^)]+)\)/.exec(s.name || '');
      return m && low(m[1]).split(/\s+/).some(function (w) { return w.length > 3 && top.indexOf(w) >= 0; });
    });
    return hit.length === 1 ? hit[0] : null;
  }

  // For Update PI: the PI date and total of a file, read the same way as here
  function facts(rows, supplierId) {
    var P = readPi(rows, sup(supplierId), (S().data.catalogue || {})[supplierId]);
    return { date: piDate(rows, 15), total: P ? P.total : null, lineSum: P ? P.lineSum : null };
  }
  // For Update PI, when the file is in no layout it knows: the products and quantities, read by the header row like here
  function orderLinesOf(rows, supplierId) {
    var cat = (S().data.catalogue || {})[supplierId], P = readPi(rows, sup(supplierId), cat);
    if (!P) return null;
    var lines = [], unmatched = [];
    P.rows.forEach(function (y) {
      if (!(y.fileQty > 0)) return;
      if (!y.productId) { unmatched.push(y.item); return; }
      lines.push({ productId: y.productId, qty: Math.round(y.fileQty / (y.piecesPerUnit || 1)), fileQty: y.fileQty });
    });
    return { lines: lines, unmatched: unmatched, number: piNumber(rows, cat, 15) };
  }

  // ------------------------------------------------------------------ the panel
  function buttonHTML() {
    return '<button type="button" class="btn primary" data-act="no-open">New order from a PI</button>';
  }

  function panelHTML() {
    if (!N) return '';
    var sups = S().data.suppliers, s = sup(N.supplier), cat = (S().data.catalogue || {})[N.supplier];
    var html = '<section class="panel new-order" aria-labelledby="no-title"><h2 id="no-title">New order from a PI</h2>' +
      '<p class="note-line">Upload the confirmed PI (.xlsx) and pick the order\'s folder in Google Drive. Its PI number, date and quantities make the order; its carton sizes, CBM and prices update Build order; the PI is added to the folder. Nothing is written until you press Create order.</p>' +
      '<div class="no-fields">' +
        '<label class="field">Supplier<select data-no="supplier">' + sups.map(function (x) {
          return '<option value="' + esc(x.id) + '"' + (x.id === N.supplier ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field">PI file (.xlsx)<input type="file" accept=".xlsx,.xlsm" data-no="file"></label>' +
      '</div>';
    if (N.reading) html += '<p class="note-line">Reading ' + esc(N.fileName) + '…</p>';
    if (N.error) html += '<p class="error">' + esc(N.error) + '</p>';
    var P = N.parsed;
    if (P && P.otherSupplier) html += '<p class="note-line warn">This PI looks like ' + esc(P.otherSupplier.name) + '\'s (her company name is at the top of the file), but ' +
      esc(s.name) + ' is picked. <button type="button" class="btn small" data-act="no-switch" data-sup="' + esc(P.otherSupplier.id) + '">Read it as ' + esc(C.firstName(P.otherSupplier)) + '\'s PI</button></p>';
    if (P) {
      var lines = orderLines();
      html += folderHTML(s) + '<div class="no-fields">' +
          '<label class="field">PI number' + (P.number ? '' : ' (not found in the file: type it)') + '<input type="text" data-no="number" value="' + esc(N.number) + '" required></label>' +
          '<label class="field">PI date' + (P.date ? '' : ' (not found: type it)') + '<input type="date" data-no="piDate" value="' + esc(N.piDate) + '"></label>' +
          '<label class="field">PI total, USD<input type="number" min="0" step="0.01" data-no="piTotal" value="' + esc(N.piTotal) + '"></label>' +
          '<label class="field">Order<input type="text" data-no="orderNo" value="' + esc(orderNoNow(s)) + '" placeholder="for example 26th"></label>' +
          '<label class="field">Expected in Lucknow<input type="date" data-no="eta" value="' + esc(etaNow(s)) + '"></label>' +
        '</div>' +
        '<p class="note-line">Expected in Lucknow is the PI date plus ' + esc(C.firstName(s)) + '\'s ' + s.leadMonths + ' months; change it if she has given a date.' +
          (P.total != null && P.lineSum && Math.abs(P.total - P.lineSum) > 0.5 ? ' The PI\'s Total row says $' + C.fmt(P.total) + ', its lines add up to $' + C.fmt(P.lineSum) + ': check which is right.' : '') +
          ' The PI total is what the request letters are worked out from.</p>' +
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
              '<label class="field">ASIN or temporary ID<input type="text" data-no-asin="' + y.row + '" value="' + esc(a.asin) + '" placeholder="optional"></label>' +
              '<span class="sub">PI: ' + esc(y.item) + (y.asin ? ', ' + esc(y.asin) : '') + ', ' + C.fmt(y.fileQty) + ' pcs' +
                (y.perCarton ? ', ' + y.perCarton + ' per carton' : '') + (y.cbm ? ', ' + y.cbm + ' CBM per carton' : '') + (y.price ? ', $' + y.price : '') + '</span></div>';
          }).join('') + '</div>' +
          (P.newItems.some(function (y) { return !N.add[y.row].asin; })
            ? '<p class="note-line">No ASIN yet? <button type="button" class="btn small quiet" data-act="no-tempids">Give temporary IDs</button> (like TMP-' + esc(s.id.toUpperCase()) +
              '-1) to the ticked ones without one, so you can find them in the sheet; put the real ASIN in column B when Amazon gives it.</p>' : '');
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


      html += '<p class="error" id="no-err" role="alert"></p><div class="order-actions">' +
        '<button type="button" class="btn primary" data-act="no-create">Create order</button>' +
        '<button type="button" class="btn quiet" data-act="no-cancel">Cancel</button></div>';
    } else {
      html += '<div class="order-actions"><button type="button" class="btn quiet" data-act="no-cancel">Cancel</button></div>';
    }
    return html + '</section>';
  }

  function orderNoNow(s) {
    if (N.orderNo != null) return N.orderNo;
    var f = folderById(N.folder);
    return (f && orderNoIn(f.name)) || nextOrderNo(s);
  }
  function etaNow(s) { return N.eta || C.E.addMonths(N.piDate || S().data.asOf, s.leadMonths); }

  // The order's folder: one of the folders she made in the supplier's Direct imports folder
  function folderHTML(s) {
    var h = '<h3>Order folder in Google Drive</h3>';
    if (!C.API.writes) return h + '<p class="note-line">Linking the order\'s Drive folder needs the live sheet (the site through the Worker). The order is made without one.</p>';
    var paste = '<div class="no-fields"><label class="field grow">' + (parentFolder(s.id) ? 'Or paste the order folder\'s link' : 'Paste the link of the folder you made for this order') +
      '<input type="text" data-no="folderLink" value="' + esc(N.folderLink || '') + '" placeholder="https://drive.google.com/drive/folders/…"></label></div>' +
      (N.pasting ? '<p class="note-line">Opening the folder…</p>' : '') + (N.pasteErr ? '<p class="error">' + esc(N.pasteErr) + '</p>' : '');
    var picked = function () {
      var f = folderById(N.folder);
      if (!f) return '';
      return '<p class="note-line">The PI is added to <a href="' + esc(f.url) + '" target="_blank" rel="noopener">' + esc(f.name) + '</a>' + (f.parentName ? ' (in ' + esc(f.parentName) + ')' : '') +
        ', and mail documents for this order go there too.</p>' +
        (N.pasted && N.pasted.id === f.id && wrongPlace(f, s) ? '<p class="note-line warn">' + esc(f.name) + ' is in ' + esc(f.parentName) + ', which looks like ' +
          esc(wrongPlace(f, s).name) + '\'s folder, not ' + esc(C.firstName(s)) + '\'s. Check the link.</p>' : '') +
        (N.pasted && N.pasted.id === f.id && f.parentId && f.parentId !== parentFolder(s.id)
          ? '<label class="check"><input type="checkbox" data-no="remember"' + (N.remember ? ' checked' : '') + '> Remember <b>' + esc(f.parentName) + '</b> as ' + esc(C.firstName(s)) +
            '\'s folder in Direct imports, so her next orders\' folders are listed here' + (parentFolder(s.id) ? ' (instead of the one set now)' : '') + '</label>' : '');
    };
    if (!parentFolder(s.id)) return h + paste + picked();
    if (N.foldersLoading) return h + '<p class="note-line">Reading ' + esc(C.firstName(s)) + '\'s folders…</p>' + paste + picked();
    if (N.folderErr) return h + '<p class="error">' + esc(N.folderErr) + '</p><button type="button" class="btn quiet" data-act="no-folders">Try again</button>' + paste + picked();
    var list = N.folders || [];
    if (!list.length) return h + '<p class="note-line warn">No folder in ' + esc(C.firstName(s)) + '\'s Direct imports folder yet. Make the order\'s folder in Drive, then <button type="button" class="btn quiet" data-act="no-folders">Read the folders again</button></p>' + paste + picked();
    return h + '<div class="no-fields"><label class="field grow">Folder (newest first)<select data-no="folder"><option value="">Pick the folder you made for this order</option>' +
      list.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === N.folder ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') +
      (N.pasted && !list.some(function (x) { return x.id === N.pasted.id; }) ? '<option value="' + esc(N.pasted.id) + '"' + (N.folder === N.pasted.id ? ' selected' : '') + '>' + esc(N.pasted.name) + ' (pasted link)</option>' : '') +
      '</select></label><button type="button" class="btn quiet" data-act="no-folders">Read the folders again</button></div>' + paste + picked();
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
    var number = clean(N.number), orderNo = clean(orderNoNow(s));
    var eta = etaNow(s), piTotal = num(N.piTotal), folder = folderById(N.folder);
    var fail = function (m) { err.textContent = m; };
    if (!number) return fail('Type the PI number.');
    if (!N.piDate) return fail('Type the PI date.');
    if (C.API.writes && !folder && (N.folderLink || (canDrive(s.id) && N.folders && N.folders.length)))
      return fail(N.folderLink ? 'The pasted folder link could not be opened: fix it or clear it.' : 'Pick the order\'s folder in Google Drive, or paste its link.');
    var linked = S().data.orders.filter(function (o) { return folder && o.folder === folder.id; })[0];
    if (linked) return fail(folder.name + ' is already the folder of ' + C.firstName(sup(linked.supplier) || s) + '\'s ' + C.orderLabel(linked) + '.');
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
    var lines = orderLines();
    if (!lines.length) return fail('No line on this PI has a quantity for a product on the site.');

    btn.disabled = true; var label = btn.textContent;
    var done = [];
    var step = function (t) { btn.textContent = t; };
    try {
      // 0. the pasted folder's parent remembered as her folder in Direct imports (a shared setting, only if ticked)
      if (folder && N.pasted && N.pasted.id === folder.id && N.remember && folder.parentId) {
        step('Remembering ' + folder.parentName + '…');
        await C.API.setSetting('folder:' + s.id, folder.parentId);
        S().data.deskSettings = S().data.deskSettings || {}; S().data.deskSettings['folder:' + s.id] = folder.parentId;
        done.push(folder.parentName + ' remembered as ' + C.firstName(s) + '\'s folder');
      }
      // 1. new products
      var newIds = {};
      for (var i = 0; i < adds.length; i++) {
        var y = adds[i], a = N.add[y.row], pieces = y.piecesPerUnit || 1;
        var id = uniqueId(slug(a.name));
        step('Adding ' + a.name + '…');
        var rec = { productId: id, supplierId: s.id, supplier: s.name, name: clean(a.name), asin: clean(a.asin) || y.asin || '', monthly: num(a.monthly),
          cartonQty: y.perCarton ? Math.round(y.perCarton / pieces) : null, roundTo: y.perCarton ? Math.round(y.perCarton / pieces) : null,
          priceUsd: y.price ? Math.round(y.price * pieces * 100) / 100 : null };
        await C.API.addProduct(rec);
        S().data.products.push(root.ReorderNewProduct(rec));
        newIds[y.row] = id;
        y.productId = id; y.productName = rec.name;
        done.push(rec.name + ' added');
      }
      // 2. Build order lines (her lines keep their rows; the PI's numbers go on them)
      if (useCat) {
        step('Updating Build order…');
        var rows = catalogueRows(P, cat);
        await C.API.setCatalogue(s.id, rows);
        cat.rows = rows.map(function (x) { return Object.assign({}, x); }).sort(function (a, b) { return a.row - b.row; });
        done.push('Build order updated');
      }
      // 3. the order
      step('Creating the order…');
      var order = { id: s.id + '-' + slug(number).replace(/-/g, ''), supplier: s.id, no: orderNo, ref: number, stage: 0, eta: eta,
        docs: { insurance: false, hdfc: false, tlx: false, pl: false, boe: false, ewaybill: false },
        pending: 'Set the stage it is at now (Update status)', log: ['PI ' + number + ' of ' + C.E.fmtDate(N.piDate) + ' uploaded on the website (' + N.fileName + ')'],
        piDate: N.piDate };
      if (piTotal != null) order.piTotal = piTotal;
      if (folder) order.folder = folder.id;
      var ol = lines.map(function (l) { return { productId: l.isNew ? newIds[l.row] : l.pid, qty: l.qty }; }).filter(function (l) { return l.productId && l.qty > 0; });
      var noColumn = C.API.freeSlotFor && C.API.writes && C.API.freeSlotFor(order) == null;
      await C.API.createOrder(order, ol);
      if (noColumn) { S().data.deskLineOrders = S().data.deskLineOrders || {}; S().data.deskLineOrders[order.id] = true; }
      S().data.orders.push(order);
      ol.forEach(function (l) { var p = productById(l.productId); if (p) p.onOrder = (p.onOrder || []).concat([{ order: order.id, qty: l.qty, desk: true }]); });
      if (s.nextOrderNo && /^\d+/.test(orderNo) && parseInt(orderNo, 10) >= s.nextOrderNo) s.nextOrderNo = parseInt(orderNo, 10) + 1;
      done.push('order created');
      // 4. the PI into the order's folder (the order is made even if this fails: it can be added again from the order)
      var fileNote = '';
      if (folder) {
        step('Adding the PI to ' + folder.name + '…');
        try {
          var saved = await C.API.saveToFolder({ folderId: folder.id, orderId: order.id, fileName: N.fileName, data: await fileBase64(N.file),
            mimeType: N.file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', from: 'website' });
          fileNote = saved && saved.skipped ? ' The PI was already in ' + folder.name + '.' : ' PI added to ' + folder.name + '.';
        } catch (e2) { fileNote = ' The PI was NOT added to ' + folder.name + ' (' + C.conflictText(e2) + '): put it there by hand.'; }
      }
      N = null;
      C.recompute(); C.render();
      C.toast(C.firstName(s) + '\'s ' + C.orderLabel(order) + ' created for PI ' + number + ' with ' + ol.length + ' products' +
        (done.length > 1 ? ' (' + done.slice(0, -1).join(', ') + ')' : '') + (C.API.writes ? '. Written to the sheet' +
          (noColumn ? ' (all four order columns are in use: its quantities are in the Desk order lines tab until one is free)' : '') + '.' : '.') + fileNote);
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
        N = { supplier: china.id }; rerender(); loadFolders();
        var p = document.querySelector('.new-order'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      if (act === 'no-cancel') { N = null; rerender(); }
      if (act === 'no-folders' && N) loadFolders();
      if (act === 'no-switch' && N && N.file) { var f0 = N.file; N = { supplier: el.dataset.sup }; rerender(); loadFolders(); readFile(f0); }
      if (act === 'no-tempids' && N && N.parsed) {
        var sid = N.supplier.toUpperCase(), used = {}, n = 0;
        S().data.products.forEach(function (p) { if (p.asin) used[p.asin] = true; });
        N.parsed.newItems.forEach(function (y) {
          var a = N.add[y.row];
          if (!a.on || a.asin) return;
          do { n++; } while (used['TMP-' + sid + '-' + n]);
          a.asin = 'TMP-' + sid + '-' + n; used[a.asin] = true;
        });
        if (!n) C.toast('Tick the products to add first: only ticked ones without an ASIN get one.');
        rerender();
      }
      if (act === 'no-create') create();
      if (act === 'ap-add') addProduct();
    });
    document.addEventListener('change', function (ev) {
      var el = ev.target;
      if (!N || !el.closest || !el.closest('.new-order')) return;
      var k = el.dataset.no;
      if (k === 'supplier') { N = { supplier: el.value }; rerender(); loadFolders(); }
      else if (k === 'file' && el.files && el.files[0]) readFile(el.files[0]);
      else if (k === 'folder') { N.folder = el.value; rerender(); }
      else if (k === 'folderLink') { N.folderLink = el.value; pasteFolder(el.value); }
      else if (k === 'remember') { N.remember = el.checked; }
      else if (k === 'piDate') { N.piDate = el.value; if (!N.etaTyped && el.value) N.eta = C.E.addMonths(el.value, sup(N.supplier).leadMonths); rerender(); }
      else if (k === 'useCat') { N[k] = el.checked; rerender(); }
      else if (el.dataset.noAdd) { N.add[el.dataset.noAdd].on = el.checked; rerender(); }
    });
    document.addEventListener('input', function (ev) {
      var el = ev.target;
      if (!N || !el.closest || !el.closest('.new-order')) return;
      var k = el.dataset.no;
      if (k === 'number' || k === 'orderNo' || k === 'eta' || k === 'piTotal') N[k] = el.value;
      if (k === 'eta') N.etaTyped = true;
      if (el.dataset.noName) N.add[el.dataset.noName].name = el.value;
      if (el.dataset.noMonthly) N.add[el.dataset.noMonthly].monthly = el.value;
      if (el.dataset.noAsin) N.add[el.dataset.noAsin].asin = el.value;
    });
  }

  root.NewOrder = { init: init, panelHTML: panelHTML, buttonHTML: buttonHTML, addProductHTML: addProductHTML, isOpen: function () { return !!N; }, readFile: readFile, isoDate: isoDate, facts: facts, orderLinesOf: orderLinesOf, orderNoIn: orderNoIn, _state: function () { return N; } };
})(window);
