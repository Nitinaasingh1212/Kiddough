/*
  Fills cells in an existing .xlsx without rebuilding it, so the supplier's pictures, stamp, styles and
  formulas stay exactly as they were. Only the worksheet XML (and calcPr in workbook.xml) is touched.

    XlsxFill.fill(arrayBuffer, {
      sheet: 'xl/worksheets/sheet1.xml',
      values:   { G7: 120, Q3: 'KD-PO-26', E13: 'B0BXLSF4FY' },   // numbers or text
      formulas: { G49: 'SUM(G7:G48)' },                          // replace a formula
      alsoSheets: ['xl/worksheets/sheet2.xml']                   // other sheets whose formulas read this one (May's PL tab)
    }) → Promise<Blob>

  Every formula's saved result is worked out again (+ - * /, SUM of a range, shared formulas, references to
  another sheet like PI!F14), so the totals show correctly even in a viewer that doesn't recalculate; Excel
  also recalculates on opening. A formula it can't work out (text joins, IF, ROUND…) keeps its saved result.
  Needs JSZip (vendor/jszip.min.js). Works in the browser and in Node (pass JSZip in as root.JSZip).
*/
(function (root) {
  'use strict';

  var CELL_RE = /<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;

  function colNum(s) { var n = 0; for (var i = 0; i < s.length; i++) n = n * 26 + s.charCodeAt(i) - 64; return n; }
  function colName(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function xmlEsc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function attr(attrs, name) { var m = new RegExp('\\b' + name + '="([^"]*)"').exec(attrs || ''); return m ? m[1] : null; }

  // Shifts the relative references in a shared formula from its first cell to another cell.
  function shift(formula, dRow, dCol) {
    return formula.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(])/g, function (all, ca, col, ra, row) {
      return ca + (ca ? col : colName(colNum(col) + dCol)) + ra + (ra ? row : String(+row + dRow));
    });
  }

  // A small evaluator: numbers, cell references (also on another sheet: PI!F14, 'My sheet'!A1), + - * / and
  // brackets, SUM(range or cells). get(ref, sheetName, inRange) gives a cell's number; it may throw (a text cell
  // used in a sum, a sheet that isn't loaded), and then the formula can't be worked out.
  function evaluate(expr, get) {
    var s = expr.replace(/\$/g, ''), i = 0;
    function ws() { while (s[i] === ' ') i++; }
    function sheetPrefix() {
      var m = /^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!/.exec(s.slice(i));
      if (!m) return null;
      i += m[0].length;
      return m[1] != null ? m[1].replace(/''/g, "'") : m[2];
    }
    function primary() {
      ws();
      if (s[i] === '(') { i++; var v = sum(); ws(); i++; return v; }
      if (s[i] === '-') { i++; return -primary(); }
      var fn = /^([A-Z]+)\(/.exec(s.slice(i));
      if (fn && fn[1] === 'SUM') {
        i += 4; var total = 0;
        while (true) {
          ws();
          var back = i, sh = sheetPrefix();
          var rng = /^([A-Z]+)(\d+):([A-Z]+)(\d+)/.exec(s.slice(i));
          if (rng) {
            i += rng[0].length;
            for (var r = +rng[2]; r <= +rng[4]; r++) for (var c = colNum(rng[1]); c <= colNum(rng[3]); c++) total += get(colName(c) + r, sh, true);
          } else { i = back; total += sum(); }
          ws();
          if (s[i] === ',') { i++; continue; }
          i++; break;   // ')'
        }
        return total;
      }
      var sheet = sheetPrefix();
      var ref = /^([A-Z]+\d+)/.exec(s.slice(i));
      if (ref) { i += ref[0].length; return get(ref[1], sheet); }
      if (sheet != null) throw new Error('Cannot work out formula: ' + expr);
      var n = /^(\d+(?:\.\d+)?)/.exec(s.slice(i));
      if (n) { i += n[0].length; return parseFloat(n[1]); }
      throw new Error('Cannot work out formula: ' + expr);
    }
    function product() {
      var v = primary();
      for (;;) { ws(); var op = s[i]; if (op !== '*' && op !== '/') return v; i++; var w = primary(); v = op === '*' ? v * w : (w ? v / w : 0); }
    }
    function sum() {
      var v = product();
      for (;;) { ws(); var op = s[i]; if (op !== '+' && op !== '-') return v; i++; var w = product(); v = op === '+' ? v + w : v - w; }
    }
    return sum();
  }

  function cellXml(ref, attrs, value) {
    var a = (attrs || '').replace(/\s*\bt="[^"]*"/, '');
    if (value === null || value === undefined || value === '') return '<c r="' + ref + '"' + a + '/>';
    if (typeof value === 'number') return '<c r="' + ref + '"' + a + '><v>' + value + '</v></c>';
    return '<c r="' + ref + '"' + a + ' t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(value) + '</t></is></c>';
  }

  // Every cell of one worksheet: numbers, text cells, formulas (shared ones expanded) and their saved results.
  function parseSheet(xml) {
    var nums = {}, texts = {}, cached = {}, cells = [], masters = {};
    xml.replace(CELL_RE, function (all, col, row, attrs, inner) {
      var ref = col + row, t = attr(attrs, 't');
      var f = /<f([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(inner || '');
      var v = /<v>([^<]*)<\/v>/.exec(inner || '');
      var isText = t === 's' || t === 'str' || t === 'inlineStr' || t === 'e' || t === 'b';
      if (f) {
        var si = attr(f[1], 'si'), text = f[2] ? unxml(f[2]) : null;
        if (si != null && text) masters[si] = { text: text, row: +row, col: colNum(col) };
        cells.push({ ref: ref, row: +row, col: colNum(col), si: si, text: text });
        if (v && !isText) cached[ref] = parseFloat(v[1]) || 0;
      } else if (v && !isText) nums[ref] = parseFloat(v[1]) || 0;
      else if (isText && (v || t === 'inlineStr')) texts[ref] = true;
      return all;
    });
    var formulaOf = {};
    cells.forEach(function (c) {
      var text = c.text;
      if (!text && c.si != null && masters[c.si]) text = shift(masters[c.si].text, c.row - masters[c.si].row, c.col - masters[c.si].col);
      if (text) formulaOf[c.ref] = text;
    });
    return { nums: nums, texts: texts, cached: cached, formulaOf: formulaOf };
  }

  // [{ name, path }] of the workbook's sheets, in their order
  async function sheetList(zip) {
    var wb = await zip.file('xl/workbook.xml').async('string');
    var relsFile = zip.file('xl/_rels/workbook.xml.rels'), rels = relsFile ? await relsFile.async('string') : '';
    var out = [];
    wb.replace(/<sheet\b([^>]*)\/?>/g, function (all, a) {
      var name = unxml(attr(a, 'name') || ''), rid = (/\br:id="([^"]+)"/.exec(a) || [])[1];
      var target = rid ? (new RegExp('Id="' + rid + '"[^>]*Target="([^"]+)"').exec(rels) || new RegExp('Target="([^"]+)"[^>]*Id="' + rid + '"').exec(rels) || [])[1] : null;
      if (target) out.push({ name: name, path: target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '') });
      return all;
    });
    return out;
  }

  async function fill(buffer, opts) {
    var JSZip = root.JSZip;
    var zip = await JSZip.loadAsync(buffer, { createFolders: false });
    var path = opts.sheet || 'xl/worksheets/sheet1.xml';
    var paths = [path].concat((opts.alsoSheets || []).filter(function (p) { return p !== path && zip.file(p); }));
    var values = opts.values || {}, formulas = opts.formulas || {};
    var xmls = {};
    for (var k = 0; k < paths.length; k++) xmls[paths[k]] = await zip.file(paths[k]).async('string');

    // 1. the cells we write (all in the main sheet)
    xmls[path] = xmls[path].replace(CELL_RE, function (all, col, row, attrs, inner) {
      var ref = col + row;
      if (ref in values) return cellXml(ref, attrs, values[ref]);
      if (ref in formulas) return '<c r="' + ref + '"' + attrs.replace(/\s*\bt="[^"]*"/, '') + '><f>' + xmlEsc(formulas[ref]) + '</f><v>0</v></c>';
      return all;
    });

    // 2. read every cell of each sheet
    var model = {}, byName = {};
    paths.forEach(function (p) { model[p] = parseSheet(xmls[p]); });
    (await sheetList(zip)).forEach(function (s) { byName[s.name] = s.path; });

    // 3. work out each formula (with memo, so order doesn't matter). One that can't be worked out keeps its
    //    saved result, and formulas using it carry on with that result.
    var done = {}, busy = {}, failed = {};
    function getter(p) {
      return function get(ref, sheetName, inRange) {
        if (sheetName != null) {
          var q = byName[sheetName];
          if (!q || !model[q]) throw new Error('Sheet not loaded: ' + sheetName);
          return getter(q)(ref, null, inRange);
        }
        var m = model[p], id = p + '!' + ref;
        if (id in done) return done[id];
        if (!(ref in m.formulaOf)) {
          if (m.texts[ref]) { if (inRange) return 0; throw new Error('Text in ' + ref); }   // SUM skips text, like Excel
          return m.nums[ref] || 0;
        }
        if (!(id in failed)) {
          if (busy[id]) throw new Error('Circular reference at ' + ref);
          busy[id] = true;
          try {
            var v = Math.round(evaluate(m.formulaOf[ref], get) * 1e9) / 1e9;
            done[id] = v;
            return v;
          } catch (e) { failed[id] = e; }
          finally { busy[id] = false; }
        }
        if (ref in m.cached) return m.cached[ref];
        if (inRange) return 0;
        throw failed[id];
      };
    }
    // a formula that only points at a cell we wrote text into (May's PL tab: =PI!G4, the PI number) shows that text
    var texts = {};
    paths.forEach(function (p) {
      var get = getter(p);
      Object.keys(model[p].formulaOf).forEach(function (ref) {
        try { get(ref); } catch (e) {
          var m = /^\s*(?:'((?:[^']|'')+)'!|([A-Za-z_][A-Za-z0-9_.]*)!)?\$?([A-Z]+)\$?(\d+)\s*$/.exec(model[p].formulaOf[ref]);
          var name = m && (m[1] != null ? m[1].replace(/''/g, "'") : m[2]), from = m ? (name != null ? byName[name] : p) : null;
          var v = m ? values[m[3] + m[4]] : undefined;
          if (from === path && (typeof v === 'string' || v === null)) texts[p + '!' + ref] = v || '';   // null: the cell was emptied
        }
      });
    });

    // 4. save the results inside the formula cells
    var results = {};
    paths.forEach(function (p) {
      xmls[p] = xmls[p].replace(CELL_RE, function (all, col, row, attrs, inner) {
        var ref = col + row, id = p + '!' + ref;
        if (id in texts && inner && inner.indexOf('<f') >= 0) {
          var f = /<f[\s\S]*?(?:\/>|<\/f>)/.exec(inner)[0];
          return '<c r="' + ref + '"' + attrs.replace(/\s*\bt="[^"]*"/, '') + ' t="str">' + f + '<v>' + xmlEsc(texts[id]) + '</v></c>';
        }
        if (!(id in done) || !inner || inner.indexOf('<f') < 0) return all;
        var a = attrs.replace(/\s*\bt="[^"]*"/, '');   // a number now, even where a text result was saved
        var newInner = /<v>[^<]*<\/v>/.test(inner) ? inner.replace(/<v>[^<]*<\/v>/, '<v>' + done[id] + '</v>') : inner + '<v>' + done[id] + '</v>';
        return '<c r="' + ref + '"' + a + '>' + newInner + '</c>';
      });
      zip.file(p, xmls[p], { createFolders: false });
    });
    Object.keys(done).forEach(function (id) { if (id.indexOf(path + '!') === 0) results[id.slice(path.length + 1)] = done[id]; else results[id] = done[id]; });

    // 5. ask Excel to recalculate everything on opening
    var wbPath = 'xl/workbook.xml', wb = await zip.file(wbPath).async('string');
    wb = /<calcPr\b[^>]*\/>/.test(wb) ? wb.replace(/<calcPr\b([^>]*?)\s*\/>/, function (m, a) { return '<calcPr' + a.replace(/\s*fullCalcOnLoad="[^"]*"/, '') + ' fullCalcOnLoad="1"/>'; })
      : wb.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
    zip.file(wbPath, wb, { createFolders: false });

    var out = await zip.generateAsync({ type: typeof document !== 'undefined' ? 'blob' : 'nodebuffer', compression: 'DEFLATE',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    out.results = results;   // main sheet's cells by ref ("F26"), other sheets' as "xl/worksheets/sheet2.xml!F26"
    return out;
  }

  // Reads the first sheet of an .xlsx into rows: [[A1, B1, …], [A2, B2, …]]. Numbers come back as numbers,
  // text as text, a formula as its saved result. Used for "Update PI / PL" on Open orders.
  async function read(buffer) {
    var JSZip = root.JSZip;
    var zip = await JSZip.loadAsync(buffer);
    var shared = [];
    var ss = zip.file('xl/sharedStrings.xml');
    if (ss) {
      var sx = await ss.async('string');
      sx.replace(/<si>([\s\S]*?)<\/si>/g, function (all, inner) {
        var t = ''; inner.replace(/<t[^>]*>([\s\S]*?)<\/t>/g, function (a, x) { t += x; return a; });
        shared.push(unxml(t)); return all;
      });
    }
    var wb = await zip.file('xl/workbook.xml').async('string');
    var rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    var rid = (/<sheet\b[^>]*r:id="([^"]+)"/.exec(wb) || [])[1];
    var target = rid ? (new RegExp('Id="' + rid + '"[^>]*Target="([^"]+)"').exec(rels) || new RegExp('Target="([^"]+)"[^>]*Id="' + rid + '"').exec(rels) || [])[1] : null;
    var path = target ? (target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '')) : 'xl/worksheets/sheet1.xml';
    var xml = await zip.file(path).async('string');
    var rows = [];
    xml.replace(CELL_RE, function (all, col, row, attrs, inner) {
      var t = attr(attrs, 't'), v = /<v>([^<]*)<\/v>/.exec(inner || ''), val = null;
      if (t === 's' && v) val = shared[+v[1]];
      else if (t === 'inlineStr') { var it = ''; (inner || '').replace(/<t[^>]*>([\s\S]*?)<\/t>/g, function (a, x) { it += x; return a; }); val = unxml(it); }
      else if (t === 'str' && v) val = unxml(v[1]);
      else if (t === 'b' && v) val = v[1] === '1';
      else if (v) val = isFinite(+v[1]) ? +v[1] : v[1];
      if (val === null || val === '') return all;
      var r = +row - 1, c = colNum(col) - 1;
      while (rows.length <= r) rows.push([]);
      rows[r][c] = val;
      return all;
    });
    return rows;
  }
  function unxml(s) { return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }

  root.XlsxFill = { fill: fill, read: read, evaluate: evaluate, shift: shift };
})(typeof window !== 'undefined' ? window : globalThis);
