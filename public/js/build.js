/*
  Build order: turns today's approved quantities into the supplier's PO and a suggested PI.

  One row per line of the supplier's PI (public/js/catalogue.js, or the sheet's "Supplier catalogue" tab):
    Suggested   from the reorder maths, in our units (packs)
    PO qty      what we want, in our units. Starts from what was approved on Today's order list
    PI qty      what we expect the supplier to confirm, in the PI's units (pieces for bulk items),
                rounded up to full cartons. Can be changed by hand
    Cartons, CBM, Amount   from the PI qty
  A container meter compares total CBM with the target (Jenny: 30 ± 1) and lists what to add or cut.
  Downloads fill the supplier's own .xlsx (js/xlsxfill.js): the PO with our quantities, the suggested PI
  with full-carton quantities. Drafts are saved to the sheet's "PO builds" tab.
*/
(function (root) {
  'use strict';
  var C;                 // context from app.js: S, API, E, esc, fmt, decision, toast, firstName
  var B = null;          // the build being edited

  function S() { return C.S; }
  function catalogues() { return S().data.catalogue || {}; }
  function cat() { return catalogues()[B.supplier]; }
  function sup(id) { return S().suppliersById[id]; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function niceDate(iso) { var p = iso.split('-'); return p[2] + '-' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+p[1] - 1] + '-' + p[0]; }
  // the date as the supplier's file writes it: Jenny "07-Dec-2026", Sarah "Date:20261207", May a real Excel date
  function fileDate(iso, format) {
    var p = iso.split('-');
    if (format === 'serial') return Math.round((Date.UTC(+p[0], +p[1] - 1, +p[2]) - Date.UTC(1899, 11, 30)) / 86400000);
    if (format === 'Date:YYYYMMDD') return 'Date:' + p[0] + p[1] + p[2];
    return niceDate(iso);
  }
  function round2(x) { return Math.round(x * 100) / 100; }
  function who() { return (cat() && cat().numberFrom) || C.firstName(sup(B.supplier)); }

  // ---------------- the numbers for one line
  // Everything on screen is in our packs. Only the downloaded files are in the supplier's units
  // (pieces for bulk items: a pack of 10 corner guards is 10 pieces on Jenny's PI).
  // A line with no carton size on the PI (Sarah's rods and spare parts, May's holders) isn't rounded to
  // cartons and adds no cartons or CBM.
  function lineFor(x) {
    var r = x.productId ? S().byId[x.productId] : null;
    var po = B.po[x.row] || 0;
    var boxed = x.perCarton > 0, pieces = x.piecesPerUnit || 1;
    var perPacks = boxed ? x.perCarton / pieces : 1;                                       // one carton, in our packs
    var piAuto = po > 0 ? (boxed ? Math.ceil(po / perPacks - 1e-9) * perPacks : po) : 0;     // rounded up to full cartons
    var pi = B.piEdited[x.row] ? (B.pi[x.row] || 0) : piAuto;
    var cartons = boxed ? pi / perPacks : 0;
    return { x: x, r: r, po: po, pi: pi, piAuto: piAuto, cartons: cartons, cbm: cartons * (x.cbm || 0), amount: pi * pieces * (x.price || 0),
      poPieces: po * pieces, piPieces: pi * pieces, perPacks: perPacks, boxed: boxed,
      fractional: boxed && po > 0 && Math.abs(po / perPacks - Math.round(po / perPacks)) > 1e-9 };
  }
  function cartonsText(l) { return !l.pi ? '' : l.boxed ? String(round2(l.cartons)) : '–'; }
  function lines() { return cat().rows.map(lineFor); }
  function totals(ls) {
    var t = { cartons: 0, cbm: 0, amount: 0, lines: 0 };
    ls.forEach(function (l) { if (l.pi > 0) { t.cartons += l.cartons; t.cbm += l.cbm; t.amount += l.amount; t.lines++; } });
    t.deposit = t.amount * 0.3;
    return t;
  }

  // ---------------- starting a build: empty, then filled from what is approved on Today's order list
  function start(supplier) {
    var s = sup(supplier);
    B = { supplier: supplier, id: 'b' + Date.now().toString(36), po: {}, pi: {}, poEdited: {}, piEdited: {}, date: today(),
      poNo: 'KD-PO-' + C.firstName(s).toUpperCase() + (s.nextOrderNo ? '-' + s.nextOrderNo : ''), piNo: '',
      savedAt: null, savedBy: null, openedDraft: null };
  }

  // approved quantities fill PO qty; a row changed by hand on this screen keeps its number
  function followApprovals() {
    cat().rows.forEach(function (x) {
      if (!x.productId || B.poEdited[x.row]) return;
      var d = C.decision(x.productId);
      if (d && d.action === 'approved' && d.qty > 0) B.po[x.row] = d.qty; else delete B.po[x.row];
    });
  }
  function approvedLines() {
    return S().results.filter(function (r) { var d = C.decision(r.id); return r.supplier.id === B.supplier && d && d.action === 'approved' && d.qty > 0; });
  }
  function drafts() {
    return (S().data.builds || []).filter(function (b) { return b.supplier === B.supplier && b.status !== 'replaced'; })
      .sort(function (a, b) { return String(a.savedOn) < String(b.savedOn) ? 1 : -1; });
  }
  function openDraft(id) {
    var d = drafts().filter(function (b) { return b.id === id; })[0];
    if (!d) return;
    start(B.supplier);
    B.id = d.id; B.poNo = d.poNo || B.poNo; B.piNo = d.piNo || B.piNo; B.savedAt = d.savedOn; B.savedBy = d.savedBy; B.openedDraft = d.id;
    if (d.totals && d.totals.date) B.date = d.totals.date;
    cat().rows.forEach(function (x) { if (x.productId) B.poEdited[x.row] = true; });   // the draft's numbers, not today's approvals
    (d.lines || []).forEach(function (l) { B.po[l.row] = l.po || 0; if (l.piEdited) { B.pi[l.row] = l.pi; B.piEdited[l.row] = true; } });
  }

  function draftsHTML() {
    var ds = drafts();
    return '<section class="panel"><h2>Saved drafts</h2><p>Each <b>Save draft</b> keeps the PO and PI quantities in the sheet\'s <b>PO builds</b> tab' +
      (C.API.writes ? '' : ' (in this browser while the site runs on sample data)') + ', so every desk user can open it and the confirmed PI can be compared with it.</p>' +
      (ds.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>PO number</th><th>PI number</th><th>Saved</th><th>By</th><th class="r">Lines</th><th class="r">CBM</th><th class="r">Amount</th><th></th></tr></thead><tbody>' +
        ds.map(function (d) {
          var t = d.totals || {};
          return '<tr' + (d.id === B.openedDraft ? ' class="on"' : '') + '><td>' + C.esc(d.poNo || '') + '</td><td>' + C.esc(d.piNo || '') + '</td><td>' + C.esc(String(d.savedOn || '')) + '</td><td>' + C.esc(d.savedBy || '') +
            '</td><td class="r">' + (d.lines || []).length + '</td><td class="r">' + (t.cbm != null ? t.cbm : '') + '</td><td class="r">' + (t.amount != null ? '$' + C.fmt(t.amount) : '') + '</td>' +
            '<td>' + (d.id === B.openedDraft ? '<span class="prop-why">open now</span>' : '<button type="button" class="btn small" data-act="bo-open" data-build="' + C.esc(d.id) + '">Open</button>') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        : '<p class="note-line">No drafts saved yet for ' + C.esc(C.firstName(sup(B.supplier))) + '.</p>') + '</section>';
  }

  // ---------------- drawing
  function meterHTML(t) {
    var c = cat().container || { cbm: 30, tolerance: 1 }, lo = c.cbm - c.tolerance, hi = c.cbm + c.tolerance;
    var max = Math.max(hi * 1.25, t.cbm * 1.05), pct = function (v) { return Math.min(100, v / max * 100).toFixed(2); };
    var state = t.cbm < lo ? 'under' : t.cbm > hi ? 'over' : 'ok';
    var msg = state === 'ok' ? 'In range: the container is full enough.'
      : state === 'under' ? 'Room for about ' + round2(lo - t.cbm) + ' to ' + round2(hi - t.cbm) + ' CBM more.'
      : 'Over by ' + round2(t.cbm - hi) + ' CBM: cut something.';
    return '<div class="bo-meter ' + state + '">' +
      '<div class="bo-meter-top"><b>' + round2(t.cbm) + ' CBM</b><span>target ' + c.cbm + ' ± ' + c.tolerance + ' CBM · ' + C.fmt(t.cartons) + ' cartons · ' + t.lines + ' lines</span></div>' +
      '<div class="bo-bar" role="img" aria-label="' + round2(t.cbm) + ' of ' + c.cbm + ' CBM"><span class="band" style="left:' + pct(lo) + '%;width:' + (pct(hi) - pct(lo)) + '%"></span>' +
        '<span class="fill" style="width:' + pct(t.cbm) + '%"></span></div>' +
      '<p class="bo-meter-msg">' + C.esc(msg) + '</p></div>';
  }

  function suggestHTML(ls, t) {
    var c = cat().container || { cbm: 30, tolerance: 1 }, lo = c.cbm - c.tolerance, hi = c.cbm + c.tolerance;
    var items = [];
    if (t.cbm < lo) {
      items = ls.filter(function (l) { return l.r && l.r.status !== 'nodata' && l.boxed && l.x.cbm; })
        .sort(function (a, b) { return (a.r.firstOut || '9999') < (b.r.firstOut || '9999') ? -1 : (a.r.firstOut || '9999') > (b.r.firstOut || '9999') ? 1 : (a.r.coverTotal || 0) - (b.r.coverTotal || 0); })
        .slice(0, 6).map(function (l) {
          var add = (l.x.perCarton || 1) / (l.x.piecesPerUnit || 1);
          var when = l.r.firstOut ? 'runs out about ' + C.E.fmtDate(l.r.firstOut) : 'covers ' + C.E.fmtMonths(l.r.coverTotal || 0);
          return '<li><span><b>' + C.esc(l.x.productName) + '</b> ' + C.esc(when) + '. One carton = ' + C.fmt(add) + ' (' + l.x.cbm + ' CBM)</span>' +
            '<button type="button" class="btn small" data-act="bo-carton" data-row="' + l.x.row + '" data-dir="1">Add 1 carton</button></li>';
        });
      return items.length ? '<div class="bo-suggest"><h3>Worth adding, soonest to run out first</h3><ul>' + items.join('') + '</ul></div>' : '';
    }
    if (t.cbm > hi) {
      items = ls.filter(function (l) { return l.po > 0 && l.r && l.boxed && l.x.cbm; })
        .sort(function (a, b) { return (b.r.coverTotal || 0) - (a.r.coverTotal || 0); })
        .slice(0, 6).map(function (l) {
          var cut = (l.x.perCarton || 1) / (l.x.piecesPerUnit || 1);
          return '<li><span><b>' + C.esc(l.x.productName) + '</b> stock covers ' + C.esc(C.E.fmtMonths(l.r.coverTotal || 0)) + '. One carton = ' + C.fmt(cut) + ' (' + l.x.cbm + ' CBM)</span>' +
            '<button type="button" class="btn small" data-act="bo-carton" data-row="' + l.x.row + '" data-dir="-1">Cut 1 carton</button></li>';
        });
      return items.length ? '<div class="bo-suggest"><h3>Can be cut, most stock left first</h3><ul>' + items.join('') + '</ul></div>' : '';
    }
    return '';
  }

  function pcsNote(l) { return l.pi ? '= ' + C.fmt(l.piPieces) + ' pieces on the PI file (' + l.x.piecesPerUnit + ' per pack)' : l.x.piecesPerUnit + ' pieces per pack on the PI file'; }

  function rowHTML(l) {
    var x = l.x, r = l.r, unit = x.piecesPerUnit > 1 ? ' pcs' : '';
    var pill = r ? '<span class="pill st-' + r.status + '">' + C.esc({ runout: 'Will run out', order: 'Order now', ok: 'Enough stock', nodata: 'No sales data' }[r.status]) + '</span>' : '<span class="pill st-nodata">Not on the site</span>';
    return '<tr data-row="' + x.row + '" class="' + (l.pi > 0 ? 'on' : '') + '">' +
      '<td><b>' + C.esc(x.productName || x.item) + '</b><span class="bo-sub">' + C.esc(x.item) + (x.asinFixed ? ' · ASIN corrected' : '') + '</span>' + pill + '</td>' +
      '<td class="r">' + (r ? C.fmt(r.qty) : '–') + '</td>' +
      '<td class="r"><input class="qty-input" type="number" min="0" step="1" inputmode="numeric" data-bo="po" data-row="' + x.row + '" value="' + (l.po || '') + '" aria-label="PO quantity, ' + C.esc(x.productName || x.item) + '"></td>' +
      '<td class="r"><input class="qty-input' + (B.piEdited[x.row] ? ' edited' : '') + '" type="number" min="0" step="1" inputmode="numeric" data-bo="pi" data-row="' + x.row + '" value="' + (l.pi || '') + '" aria-label="PI quantity in packs">' +
        (unit ? '<span class="bo-sub" data-out="pcs">' + pcsNote(l) + '</span>' : '') +
        (l.fractional ? '<span class="bo-sub warn">PO isn\'t whole cartons</span>' : '') + '</td>' +
      '<td class="r" data-out="cartons"' + (l.boxed ? '' : ' title="No carton size on the PI: not rounded, no CBM"') + '>' + cartonsText(l) + '</td>' +
      '<td class="r" data-out="cbm">' + (l.pi ? round2(l.cbm) : '') + '</td>' +
      '<td class="r" data-out="amount">' + (l.pi ? '$' + C.fmt(l.amount) : '') + '</td></tr>';
  }

  function render() {
    var $main = document.getElementById('main');
    var withCat = Object.keys(catalogues()).filter(function (k) { return sup(k); });
    if (!withCat.length) {
      $main.innerHTML = '<section class="day"><h1>Build order</h1><p class="lede">No supplier has a PI catalogue yet. Run tools/make_catalogue.py with the supplier\'s PI file.</p></section>';
      return;
    }
    // #/build?supplier=sarah (the Build order button on a supplier's card) opens that supplier once
    var asked = (/[?&]supplier=([^&]+)/.exec(location.hash) || [])[1];
    if (asked && withCat.indexOf(asked) >= 0 && (!B || B.supplier !== asked)) start(asked);
    if (asked) history.replaceState(null, '', '#/build');
    if (!B || withCat.indexOf(B.supplier) < 0) start(withCat[0]);
    followApprovals();
    var s = sup(B.supplier), ls = lines(), t = totals(ls);
    var approved = approvedLines().length;
    var onPi = cat().rows.map(function (x) { return x.productId; });
    var missing = approvedLines().filter(function (r) { return onPi.indexOf(r.id) < 0; });
    var edited = Object.keys(B.poEdited).length && !B.openedDraft;
    $main.innerHTML =
      '<section class="day"><h1>Build order</h1>' +
        '<p class="lede">Turn the approved quantities into ' + C.esc(C.firstName(s)) + '\'s PO and a suggested PI. PO quantities are in our packs; ' +
        'PI qty is rounded up to full cartons (lines with no carton size on her PI are left as they are). Both downloads are ' + C.esc(C.firstName(s)) + '\'s own file (' + (cat().templateFile
          ? 'her PI ' + C.esc(cat().templateFile.piNo || cat().templateFile.name) + ' from Google Drive, saved ' + C.esc(String(cat().templateFile.savedOn).slice(0, 10))
          : C.esc(cat().source || 'her PI')) + '), filled in' +
        (cat().rows.some(function (x) { return x.piecesPerUnit > 1; }) ? ', in her units: a pack of 10 corner guards is 10 pieces there' : '') + '.</p></section>' +
      '<section class="panel bo-head">' +
        '<div class="bo-fields">' +
          '<label class="field">Supplier<select data-bo="supplier">' + withCat.map(function (k) { return '<option value="' + k + '"' + (k === B.supplier ? ' selected' : '') + '>' + C.esc(sup(k).name) + '</option>'; }).join('') + '</select></label>' +
          '<label class="field">PO number<input type="text" data-bo="poNo" value="' + C.esc(B.poNo) + '"></label>' +
          '<label class="field">PI number (empty: ' + C.esc(who()) + ' gives it)<input type="text" data-bo="piNo" value="' + C.esc(B.piNo) + '" placeholder="leave empty"></label>' +
          '<label class="field">Date<input type="date" data-bo="date" value="' + B.date + '"></label>' +
        '</div>' +
        (B.openedDraft
          ? '<p class="note-line">Showing the saved draft ' + C.esc(B.poNo) + ' (saved ' + C.esc(String(B.savedAt)) + (B.savedBy ? ' by ' + C.esc(B.savedBy) : '') + '). Press <b>Clear</b> to go back to today\'s approved lines.</p>'
          : approved
            ? '<p class="note-line">' + approved + ' line' + (approved > 1 ? 's' : '') + ' approved for ' + C.esc(C.firstName(s)) + ' on Today\'s order list ' + (approved > 1 ? 'are' : 'is') + ' in the PO below. ' +
              'Approve or skip more there and they show here. ' + (edited ? 'You changed some quantities here; <b>Clear</b> puts them back to the approved ones. ' : '') +
              (B.savedAt ? 'Draft saved ' + C.esc(String(B.savedAt)) + (B.savedBy ? ' by ' + C.esc(B.savedBy) : '') + '.' : '') + '</p>'
            : '<div class="todo-line">Nothing approved for ' + C.esc(C.firstName(s)) + ' yet. Approve lines on <a href="#/reorder">Today\'s order list</a> (Approve, or Approve all for ' +
              C.esc(C.firstName(s)) + '), and they appear here with their cartons, CBM and amount. You can also type quantities below.</div>') +
        (missing.length ? '<p class="note-line warn">Approved but not on ' + C.esc(C.firstName(s)) + '\'s PI (needs carton size, CBM and price in the Supplier catalogue): ' + missing.map(function (r) { return C.esc(r.product.name); }).join(', ') + '.</p>' : '') +
        '<div id="bo-meter">' + meterHTML(t) + '</div><div id="bo-suggest">' + suggestHTML(ls, t) + '</div>' +
        '<div class="bo-actions">' +
          '<button type="button" class="btn primary" data-act="bo-save">Save draft</button>' +
          '<button type="button" class="btn" data-act="bo-download" data-kind="po">Download PO (.xlsx)</button>' +
          '<button type="button" class="btn" data-act="bo-download" data-kind="pi">Download suggested PI (.xlsx)</button>' +
          '<button type="button" class="btn quiet" data-act="bo-clear">Clear (back to the approved lines)</button>' +
        '</div><p class="error" id="bo-err" role="alert"></p>' +
      '</section>' +
      '<section class="panel"><div class="table-wrap"><table class="table bo-table"><thead><tr><th>Product</th><th class="r">Suggested</th><th class="r">PO qty</th>' +
        '<th class="r">PI qty</th><th class="r">Cartons</th><th class="r">CBM</th><th class="r">Amount</th></tr></thead><tbody>' +
        ls.filter(function (l) { return l.po > 0 || l.pi > 0; }).map(rowHTML).join('') +
        (ls.some(function (l) { return !(l.po > 0 || l.pi > 0); }) ? '<tr class="bo-split"><td colspan="7">Other items on ' + C.esc(C.firstName(s)) + '\'s PI: type a PO qty to add one</td></tr>' : '') +
        ls.filter(function (l) { return !(l.po > 0 || l.pi > 0); }).map(rowHTML).join('') + '</tbody><tfoot><tr><th>Total</th><td></td><td></td><td></td>' +
        '<td class="r" id="bo-t-cartons">' + round2(t.cartons) + '</td><td class="r" id="bo-t-cbm">' + round2(t.cbm) + '</td><td class="r" id="bo-t-amount">$' + C.fmt(t.amount) +
        '<span class="bo-sub" id="bo-t-deposit">30% deposit $' + C.fmt(t.deposit) + '</span></td></tr></tfoot></table></div></section>' +
      draftsHTML();
  }

  // update numbers in place, so typing isn't interrupted
  function refresh() {
    var ls = lines(), t = totals(ls);
    ls.forEach(function (l) {
      var tr = document.querySelector('.bo-table tr[data-row="' + l.x.row + '"]'); if (!tr) return;
      tr.classList.toggle('on', l.pi > 0);
      var piIn = tr.querySelector('[data-bo="pi"]');
      if (piIn && document.activeElement !== piIn) piIn.value = l.pi || '';
      tr.querySelector('[data-out="cartons"]').textContent = cartonsText(l);
      var pcs = tr.querySelector('[data-out="pcs"]'); if (pcs) pcs.textContent = pcsNote(l);
      tr.querySelector('[data-out="cbm"]').textContent = l.pi ? round2(l.cbm) : '';
      tr.querySelector('[data-out="amount"]').textContent = l.pi ? '$' + C.fmt(l.amount) : '';
    });
    document.getElementById('bo-t-cartons').textContent = round2(t.cartons);
    document.getElementById('bo-t-cbm').textContent = round2(t.cbm);
    document.getElementById('bo-t-amount').firstChild.textContent = '$' + C.fmt(t.amount);
    document.getElementById('bo-t-deposit').textContent = '30% deposit $' + C.fmt(t.deposit);
    document.getElementById('bo-meter').innerHTML = meterHTML(t);
    document.getElementById('bo-suggest').innerHTML = suggestHTML(ls, t);
  }

  function savedLines() {
    return lines().filter(function (l) { return l.po > 0 || l.pi > 0; }).map(function (l) {
      return { row: l.x.row, asin: l.x.asin, productId: l.x.productId, name: l.x.productName || l.x.item, suggested: l.r ? l.r.qty : null,
        po: l.po, poPieces: l.poPieces, pi: l.pi, piPieces: l.piPieces, piEdited: !!B.piEdited[l.x.row], cartons: round2(l.cartons), cbm: round2(l.cbm), amount: round2(l.amount) };
    });
  }

  async function save() {
    var t = totals(lines()), err = document.getElementById('bo-err');
    err.textContent = '';
    try {
      var build = { buildId: B.id, supplier: B.supplier, poNo: B.poNo, piNo: B.piNo, status: 'draft', lines: savedLines(),
        totals: { cartons: round2(t.cartons), cbm: round2(t.cbm), amount: round2(t.amount), date: B.date } };
      if (!build.lines.length) { err.textContent = 'There is nothing to save yet: approve lines on Today\'s order list, or type quantities.'; return; }
      await C.API.saveBuild(build);
      B.savedAt = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); B.savedBy = S().signedIn || null;
      // show it in Saved drafts now, without waiting for the sheet to be read again
      S().data.builds = (S().data.builds || []).filter(function (b) { return b.id !== B.id; }).concat([{ id: B.id, supplier: B.supplier,
        poNo: B.poNo, piNo: B.piNo, lines: build.lines, totals: build.totals, status: 'draft', savedOn: B.savedAt, savedBy: B.savedBy }]);
      C.toast(C.API.writes ? 'Draft saved to the sheet (PO builds tab)' : 'Draft saved in this browser');
      render();
    } catch (e) { err.textContent = 'Not saved: ' + e.message; }
  }

  function loadScript(src) {
    return new Promise(function (ok, bad) {
      if (root.JSZip) return ok();
      var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { bad(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  async function download(kind) {
    var c = cat(), err = document.getElementById('bo-err'), btn = document.querySelector('[data-act="bo-download"][data-kind="' + kind + '"]');
    err.textContent = '';
    var ls = lines().filter(function (l) { return kind === 'po' ? l.po > 0 : l.pi > 0; });
    if (!ls.length) { err.textContent = 'There are no quantities to put on the ' + (kind === 'po' ? 'PO' : 'PI') + ' yet.'; return; }
    btn.disabled = true; var label = btn.textContent; btn.textContent = 'Making the file…';
    try {
      await loadScript('vendor/jszip.min.js');
      // her newest PI saved from New order (Google Drive) if there is one, else the file that came with the site
      var buf;
      if (c.templateFile && C.API.fetchPiFile) buf = await C.API.fetchPiFile(c.templateFile.id);
      else {
        var res = await fetch(c.template, { credentials: 'same-origin' });
        if (!res.ok) throw new Error('Could not load the template (' + res.status + ')');
        buf = await res.arrayBuffer();
      }
      var values = {}, formulas = {}, offFile = [];
      c.rows.forEach(function (x) {
        var l = lineFor(x);
        // a product added from a PI that isn't her template has no row in this file: say so instead of writing it somewhere
        if (x.row >= 900) { if ((kind === 'po' ? l.po : l.pi) > 0) offFile.push(x.productName || x.item); return; }
        values[c.cells.qty + x.row] = kind === 'po' ? (l.poPieces || null) : (l.piPieces || null);
        if (x.asinFixed) values[c.cells.asin + x.row] = x.asin;
      });
      values[c.cells.number] = kind === 'po' ? B.poNo : (B.piNo || null);   // the PI number is the supplier's to give
      values[c.cells.date] = fileDate(B.date, c.dateFormat);
      if (kind === 'po') { values[c.cells.title] = 'PURCHASE ORDER'; values[c.cells.numberLabel] = 'PO No:'; }
      // the templates' totals miss lines: Jenny's the last row, Sarah's the bed rails (row 18 has no qty total), May's the spring
      formulas[c.cells.qty + c.totalsRow] = 'SUM(' + c.cells.qty + c.firstRow + ':' + c.cells.qty + c.lastRow + ')';
      var blob = await root.XlsxFill.fill(buf, { sheet: c.sheet, alsoSheets: c.alsoSheets, values: values, formulas: formulas });
      var name = C.firstName(sup(B.supplier)) + ' ' + (kind === 'po' ? 'PO ' + B.poNo : 'suggested PI' + (B.piNo ? ' ' + B.piNo : '')) + ' ' + B.date + '.xlsx';
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|]+/g, '-');
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      C.toast((kind === 'po' ? 'PO' : 'Suggested PI') + ' downloaded: ' + (ls.length - offFile.length) + ' lines' +
        (offFile.length ? '. Not in her file, add by hand: ' + offFile.join(', ') : ''));
    } catch (e) { err.textContent = 'Could not make the file: ' + e.message; }
    finally { btn.disabled = false; btn.textContent = label; }
  }

  function init(ctx) {
    C = ctx;
    document.addEventListener('input', function (ev) {
      var el = ev.target, k = el.dataset && el.dataset.bo;
      if (!k || !B) return;
      if (k === 'po' || k === 'pi') {
        var row = +el.dataset.row, v = Math.max(0, Math.round(+el.value || 0));
        if (k === 'po') { B.po[row] = v; B.poEdited[row] = true; }
        else { B.pi[row] = v; B.piEdited[row] = el.value !== ''; el.classList.toggle('edited', el.value !== ''); }
        refresh();
      } else if (k === 'poNo' || k === 'piNo' || k === 'date') B[k] = el.value;
    });
    document.addEventListener('change', function (ev) {
      if (ev.target.dataset && ev.target.dataset.bo === 'supplier') { start(ev.target.value); render(); }
    });
    document.addEventListener('click', function (ev) {
      var el = ev.target.closest && ev.target.closest('[data-act^="bo-"]');
      if (!el || !B) return;
      var act = el.dataset.act;
      if (act === 'bo-save') save();
      if (act === 'bo-download') download(el.dataset.kind);
      if (act === 'bo-clear') { start(B.supplier); render(); C.toast('Back to the lines approved on Today\'s order list'); }
      if (act === 'bo-open') { openDraft(el.dataset.build); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      if (act === 'bo-carton') {
        var x = cat().rows.filter(function (r) { return r.row === +el.dataset.row; })[0];
        var step = (x.perCarton || 1) / (x.piecesPerUnit || 1);
        B.po[x.row] = Math.max(0, (B.po[x.row] || 0) + (+el.dataset.dir) * step);
        B.poEdited[x.row] = true;
        delete B.piEdited[x.row];
        render();
      }
    });
  }

  root.BuildOrder = { init: init, render: render, _state: function () { return B; } };
})(window);
