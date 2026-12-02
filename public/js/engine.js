/*
  Reorder engine. Plain JavaScript, no libraries.
  Works in the browser (window.ReorderEngine) and in Node (require('./engine.js')),
  so the backend can send the daily email with exactly the numbers the screen shows.

  Logic, per product:
    1. Sale a month   = higher of (her estimate) and (Amazon last 30 days + other channels last 30 days) x (1 + sales buffer)
                        then any temporary demand change she set (for example bed rails +20% until 31 Jan).
    2. Usable stock   = (Lucknow + Amazon) x (1 - safety cut)
    3. On order       = every open supplier order line for this product, with its expected arrival date
    4. Order quantity = target months x sale a month - (usable stock + on order), never below 0,
                        then rounded to the pack multiple and raised to any minimum.
    5. Timeline       = stock is used first, then each shipment in order of arrival. A gap means no stock.
    6. Status         = "runout" if stock runs out before an order placed today could land, or there is a gap
                        before a shipment already ordered lands; "order" if total cover is below target;
                        otherwise "ok".
*/
(function (root) {
  'use strict';

  var DAYS_PER_MONTH = 30.4;
  var DAY_MS = 86400000;

  function monthsBetween(fromISO, toISO) {
    return (Date.parse(toISO) - Date.parse(fromISO)) / DAY_MS / DAYS_PER_MONTH;
  }
  function addMonths(iso, months) {
    return new Date(Date.parse(iso) + months * DAYS_PER_MONTH * DAY_MS).toISOString().slice(0, 10);
  }
  function fmt(n) {
    return Math.round(n).toLocaleString('en-IN');
  }
  function fmtMonths(m) {
    if (!isFinite(m)) return 'no limit';
    return (Math.round(m * 10) / 10).toLocaleString('en-IN') + (Math.abs(m - 1) < 0.05 ? ' month' : ' months');
  }
  function fmtDate(iso) {
    var d = new Date(iso + 'T00:00:00Z');
    return d.getUTCDate() + ' ' + d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  }

  function demandFor(p, rules, asOf) {
    var calc = ((p.amazon30 || 0) + (p.other30 || 0)) * (1 + rules.salesBuffer);
    var manual = p.manualMonthly || 0;
    var base = Math.max(manual, calc);
    var override = null;
    if (p.override && p.override.pct && (!p.override.until || p.override.until >= asOf)) {
      override = p.override;
      base = base * (1 + p.override.pct / 100);
    }
    return {
      perMonth: Math.round(base),
      manual: manual,
      calc: Math.round(calc),
      amazon30: p.amazon30 || 0,
      other30: Math.round(p.other30 || 0),
      source: manual >= calc ? 'estimate' : 'recent',
      override: override
    };
  }

  function trendFor(p) {
    var recent = 0, earlier = 0, have = false;
    if (p.trend && p.trend.amazonT90) {
      recent += p.trend.amazonT30;
      earlier += p.trend.amazonT90 / 3;
      have = true;
    }
    if (p.otherTrend && p.otherTrend.sep && p.otherTrend.nov != null) {
      recent += p.otherTrend.nov;
      earlier += p.otherTrend.sep;
      have = true;
    }
    if (!have || earlier < 10) return null;
    var ratio = recent / earlier;
    return {
      ratio: ratio,
      label: ratio >= 1.25 ? 'rising' : ratio <= 0.75 ? 'slowing' : 'steady',
      pct: Math.round((ratio - 1) * 100)
    };
  }

  function roundQty(raw, p) {
    if (raw <= 0) return { qty: 0, note: null };
    var q = raw, note = null;
    if (p.roundTo) {
      q = Math.max(p.roundTo, Math.round(raw / p.roundTo) * p.roundTo);
      if (q !== raw) note = 'rounded to ' + fmt(q) + ' (packs of ' + p.roundTo + ')';
    }
    if (p.minQty && q < p.minQty) {
      q = p.minQty;
      note = 'raised to the minimum of ' + p.minQty;
    }
    return { qty: q, note: note };
  }

  function buildTimeline(usable, perMonth, incoming, leadMonths, newQty) {
    var segs = [], gaps = [];
    var end = usable / perMonth;
    segs.push({ kind: 'stock', from: 0, to: end });
    incoming.forEach(function (s) {
      if (s.etaM > end + 0.01) gaps.push({ from: end, to: s.etaM, before: s.order });
      var start = Math.max(end, s.etaM);
      var to = start + s.qty / perMonth;
      segs.push({ kind: 'incoming', from: start, to: to, order: s.order, qty: s.qty });
      end = to;
    });
    var coverEnd = end, newGap = null, newSeg = null;
    if (newQty > 0) {
      if (leadMonths > end + 0.01) newGap = { from: end, to: leadMonths };
      var start = Math.max(end, leadMonths);
      newSeg = { kind: 'new', from: start, to: start + newQty / perMonth };
    }
    return { segs: segs, gaps: gaps, coverEnd: coverEnd, newGap: newGap, newSeg: newSeg };
  }

  /*
    product  : one product record (see js/data.js)
    supplier : its supplier record { leadMonths, targetMonths, ... }
    ctx      : { rules, ordersById, asOf }
  */
  function compute(product, supplier, ctx) {
    var rules = ctx.rules, asOf = ctx.asOf;
    var d = demandFor(product, rules, asOf);
    var lead = supplier.leadMonths;
    var target = product.targetMonths || supplier.targetMonths;
    var rawStock = (product.lucknow || 0) + (product.amazon || 0);
    var usable = Math.round(rawStock * (1 - rules.stockSafetyCut));

    var incoming = (product.onOrder || []).map(function (l) {
      var o = ctx.ordersById[l.order] || {};
      var eta = o.eta || addMonths(asOf, lead);
      return { order: l.order, no: o.no || l.order, ref: o.ref || '', qty: l.qty, eta: eta, etaM: Math.max(0, monthsBetween(asOf, eta)) };
    }).sort(function (a, b) { return a.etaM - b.etaM; });
    var pipeline = incoming.reduce(function (s, l) { return s + l.qty; }, 0);

    var base = {
      id: product.id, product: product, supplier: supplier,
      demand: d, trend: trendFor(product),
      stock: { lucknow: product.lucknow || 0, amazon: product.amazon || 0, raw: rawStock, usable: usable },
      incoming: incoming, pipeline: pipeline, lead: lead, target: target
    };

    if (!d.perMonth) {
      return Object.assign(base, {
        status: 'nodata', qty: 0, rawQty: 0, cartons: null, valueUsd: null, timeline: null,
        coverNow: null, coverTotal: null, firstOut: null, outDays: 0,
        why: ['No sales yet and no estimate, so there is nothing to work from. Add an estimate in Products & rules.']
      });
    }

    var need = target * d.perMonth - (usable + pipeline);
    var rawQty = Math.max(0, Math.round(need));
    var r = roundQty(rawQty, product);
    var qty = r.qty;
    var tl = buildTimeline(usable, d.perMonth, incoming, lead, qty);

    var coverNow = usable / d.perMonth;
    var coverTotal = (usable + pipeline) / d.perMonth;
    var gapBeforeLead = tl.gaps.filter(function (g) { return g.from < lead; });
    var status;
    if (gapBeforeLead.length || tl.coverEnd < lead - 0.01) status = 'runout';
    else if (coverTotal < target - 0.05) status = 'order';
    else status = 'ok';
    if (status !== 'ok' && qty === 0) status = 'ok';

    var allGaps = tl.gaps.slice();
    if (tl.newGap) allGaps.push(tl.newGap);
    var firstOutM = allGaps.length ? allGaps[0].from : null;
    var outDays = Math.round(allGaps.reduce(function (s, g) { return s + Math.max(0, g.to - g.from); }, 0) * DAYS_PER_MONTH);
    // For lines with enough stock: the day cover drops to the target, which is when the next order is due.
    var nextDue = status === 'ok' && isFinite(coverTotal) ? addMonths(asOf, Math.max(0, coverTotal - target)) : null;

    // Plain-language reasons, shown under "Why this number" and used in the daily email.
    var why = [];
    var saleLine = 'Sells about ' + fmt(d.perMonth) + ' a month. ';
    if (d.source === 'estimate') {
      saleLine += 'That is your estimate; the last 30 days came to ' + fmt(d.calc) +
        ' (Amazon ' + fmt(d.amazon30) + ', other channels ' + fmt(d.other30) + ', plus ' + Math.round(rules.salesBuffer * 100) + '%).';
    } else {
      saleLine += 'That is the last 30 days: Amazon ' + fmt(d.amazon30) + ' + other channels ' + fmt(d.other30) +
        ', plus ' + Math.round(rules.salesBuffer * 100) + '%. Your estimate was ' + fmt(d.manual) + '.';
    }
    if (d.override) saleLine += ' Includes your ' + (d.override.pct > 0 ? '+' : '') + d.override.pct + '% change' + (d.override.until ? ' until ' + fmtDate(d.override.until) : '') + '.';
    why.push(saleLine);
    why.push('In stock ' + fmt(rawStock) + ' (Lucknow ' + fmt(product.lucknow || 0) + ', Amazon ' + fmt(product.amazon || 0) +
      '), counted as ' + fmt(usable) + ' after the ' + Math.round(rules.stockSafetyCut * 100) + '% safety cut.');
    if (incoming.length) {
      why.push('On order ' + fmt(pipeline) + ': ' + incoming.map(function (l) {
        var label = /order/i.test(l.no) ? l.no.toLowerCase() : l.no + ' order';
        return label + ' ' + fmt(l.qty) + ' (lands about ' + fmtDate(l.eta) + ')';
      }).join(', ') + '.');
    } else {
      why.push('Nothing on order.');
    }
    why.push('Stock plus orders covers ' + fmtMonths(coverTotal) + '. ' + supplier.name.split(' (')[0] +
      ' orders take about ' + fmtMonths(lead) + ' to land.');
    if (firstOutM != null && firstOutM < (rules.horizonMonths || 6)) {
      why.push('Runs out around ' + fmtDate(addMonths(asOf, firstOutM)) + ', with about ' + outDays + ' days of no stock in the next ' + (rules.horizonMonths || 6) + ' months.');
    }
    if (rawQty > 0) {
      why.push('Target ' + fmtMonths(target) + ' = ' + fmt(target * d.perMonth) + '. ' + fmt(target * d.perMonth) + ' − ' + fmt(usable) +
        ' − ' + fmt(pipeline) + ' = ' + fmt(rawQty) + (r.note ? ', ' + r.note : '') + '.');
    } else {
      why.push('Stock plus orders already reach the ' + fmtMonths(target) + ' target, so nothing to order now' +
        (nextDue ? '. Next order due around ' + fmtDate(nextDue) + '.' : '.'));
    }

    return Object.assign(base, {
      status: status, qty: qty, rawQty: rawQty, roundNote: r.note,
      cartons: product.cartonQty && qty ? Math.ceil(qty / product.cartonQty) : null,
      valueUsd: product.priceUsd && qty ? qty * product.priceUsd : null,
      timeline: tl, coverNow: coverNow, coverTotal: coverTotal,
      firstOut: firstOutM != null ? addMonths(asOf, firstOutM) : null, outDays: outDays, nextDue: nextDue,
      why: why
    });
  }

  var STATUS_ORDER = { runout: 0, order: 1, nodata: 2, ok: 3 };

  function computeAll(data) {
    var suppliersById = {}, ordersById = {};
    data.suppliers.forEach(function (s) { suppliersById[s.id] = s; });
    data.orders.forEach(function (o) { ordersById[o.id] = o; });
    var ctx = { rules: data.rules, ordersById: ordersById, asOf: data.asOf };
    var results = data.products
      .filter(function (p) { return p.active !== false && suppliersById[p.supplier]; })
      .map(function (p) { return compute(p, suppliersById[p.supplier], ctx); });
    results.sort(function (a, b) {
      var s = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      if (s) return s;
      var fa = a.firstOut || '9999', fb = b.firstOut || '9999';
      if (fa !== fb) return fa < fb ? -1 : 1;
      return (a.coverTotal || 0) - (b.coverTotal || 0);
    });
    return results;
  }

  var api = {
    compute: compute, computeAll: computeAll,
    monthsBetween: monthsBetween, addMonths: addMonths, fmt: fmt, fmtDate: fmtDate, fmtMonths: fmtMonths,
    DAYS_PER_MONTH: DAYS_PER_MONTH
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReorderEngine = api;
})(typeof window !== 'undefined' ? window : this);
