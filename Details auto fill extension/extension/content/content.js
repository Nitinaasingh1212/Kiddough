(function (root) {
  'use strict';

  if (root.__smartfillContentInitialized) {
    return;
  }
  root.__smartfillContentInitialized = true;

  const SmartFill = root.SmartFill || {};
  const {
    Constants,
    FieldDetector,
    WooqerAdapter,
    Matcher,
    AutofillEngine,
    CompatibilityReport,
    Storage,
    PreviewUI,
    HdfcPlan,
    DomUtils
  } = SmartFill;

  const { SAFETY, CONFIDENCE } = Constants || {
    SAFETY: { SAFE: 'safe', CONFIRM_REQUIRED: 'confirm_required', EXCLUDED: 'excluded' },
    CONFIDENCE: { HIGH: 'high', MEDIUM: 'medium', LOW: 'low' }
  };

  let lastDetection = null;
  let lastMatches = [];
  let lastReport = null;
  let previewHandle = null;
  let observerHandle = null;

  // Set when this tab was opened from a "request letter" button: the profile chosen for it, used instead of the active one
  let profileOverride = null;
  // and the letter's numbers from the reorder desk: { letter: 1|2, order: {...} }
  let letterContext = null;

  /** On the HDFC import form: keep only the questions KidDough fills, each with its answer (fixed, the order's, or the profile's). */
  function applyHdfcPlan(detection, matches, profile) {
    if (!HdfcPlan || !HdfcPlan.isHdfcImportForm(detection)) return { detection, matches };
    const letter = letterContext ? letterContext.letter : null;
    const order = letterContext ? letterContext.order : null;
    const byId = new Map(matches.map((m) => [m.fieldId, m]));
    const fields = [];
    const kept = [];
    for (const field of detection.fields) {
      const q = HdfcPlan.questionFor(field, letter);
      if (!q) continue;
      field.hdfcQuestion = q;
      fields.push(field);
      const m = Object.assign({}, byId.get(field.id) || { fieldId: field.id });
      const answer = q.byHand ? '' : HdfcPlan.answerFor(q, order, profile);
      if (answer) {
        m.suggestedValue = answer;
        m.confidence = CONFIDENCE.HIGH;
        m.reason = 'HDFC request letter answer (' + q.no + ')';
      }
      if (q.byHand) {
        m.suggestedValue = null;
        m.reason = 'Pick it on the form by hand';
      }
      kept.push(m);
    }
    return { detection: Object.assign({}, detection, { fields }), matches: kept };
  }

  async function getFreshProfile() {
    if (profileOverride) return profileOverride;
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      try {
        const bgRes = await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'GET_PROFILE' }, (res) => {
            if (chrome.runtime.lastError || !res || !res.ok) {
              resolve(null);
              return;
            }
            resolve(res.profile);
          });
        });
        if (bgRes) return bgRes;
      } catch (_err) {
        // Fall back to local storage
      }
    }
    return Storage.getProfile();
  }

  async function runScanAndMatch() {
    if (!FieldDetector || !Matcher || !CompatibilityReport || !Storage) {
      return null;
    }

    const profile = await getFreshProfile();
    let detection = FieldDetector.detectForm(document, {
      url: window.location.href,
      // Read fields inside collapsed accordions without expanding or mutating the page's UI state
      includeHidden: true
    });

    const planned = applyHdfcPlan(detection, Matcher.matchAllFields(detection.fields, profile), profile);
    detection = planned.detection;
    const matches = planned.matches;
    const report = CompatibilityReport.buildReport({
      hostname: window.location.hostname || 'local-file',
      formName: detection.formName,
      adapterName: detection.adapterName,
      fields: detection.fields,
      matches,
      errors: detection.errors,
      sections: detection.sections,
      isLiveVerified: false
    });

    lastDetection = detection;
    lastMatches = matches;
    lastReport = report;

    await Storage.saveCompatibilityReport(report);
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      try {
        chrome.runtime.sendMessage({ type: 'SAVE_REPORT', report });
        chrome.runtime.sendMessage({ type: 'REPORT_UPDATED', report });
      } catch (_err) {
        // Ignore when popup/background listener is inactive
      }
    }

    if (previewHandle) {
      previewHandle.update({
        fields: detection.fields,
        matches,
        report
      });
    }

    return { detection, matches, report };
  }

  function ensureObserver() {
    if (observerHandle) return;
    if (WooqerAdapter && WooqerAdapter.matches(document, window.location.href)) {
      observerHandle = WooqerAdapter.observe(document, () => {
        runScanAndMatch();
      });
    }
  }

  async function openPreview(existingResult) {
    const result = existingResult || (await runScanAndMatch());
    if (!result || !PreviewUI) return null;

    previewHandle = PreviewUI.mountPreview(document, {
      fields: result.detection.fields,
      matches: result.matches,
      report: result.report,
      onApproveFill: async (approvedItems) => {
        if (!lastDetection || !AutofillEngine) return;
        const fillResult = AutofillEngine.applyApprovedAutofillAsync
          ? await AutofillEngine.applyApprovedAutofillAsync(lastDetection.fields, approvedItems)
          : AutofillEngine.applyApprovedAutofill(lastDetection.fields, approvedItems);
        runScanAndMatch();
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          try {
            chrome.runtime.sendMessage({ type: 'AUTOFILL_COMPLETED', fillResult });
          } catch (_err) {
            // Ignore
          }
        }
      },
      onRescan: () => {
        runScanAndMatch();
      },
      onCancel: () => {
        previewHandle = null;
      }
    });

    return result.report;
  }

  /**
   * One-click autofill for user-triggered safe high-confidence fields.
   * Never fills excluded fields and opens Preview if confirm-required banking/legal fields need approval.
   */
  async function oneClickAutofillSafe() {
    const result = await runScanAndMatch();
    if (!result || !AutofillEngine) return { ok: false, filledCount: 0, confirmPendingCount: 0 };

    const fieldById = new Map(result.detection.fields.map((f) => [f.id, f]));
    const safeApprovedItems = [];
    let confirmPendingCount = 0;

    for (const match of result.matches) {
      const field = fieldById.get(match.fieldId);
      if (!field || !field.supported || field.safety === SAFETY.EXCLUDED) continue;
      if (match.suggestedValue == null || String(match.suggestedValue).trim() === '') continue;

      if (match.preApproved && field.safety === SAFETY.SAFE && match.confidence === CONFIDENCE.HIGH) {
        safeApprovedItems.push({
          fieldId: field.id,
          value: match.suggestedValue,
          approved: true
        });
      } else if (field.safety === SAFETY.CONFIRM_REQUIRED || match.requiresReview) {
        confirmPendingCount += 1;
      }
    }

    const fillResult =
      safeApprovedItems.length > 0
        ? AutofillEngine.applyApprovedAutofillAsync
          ? await AutofillEngine.applyApprovedAutofillAsync(result.detection.fields, safeApprovedItems)
          : AutofillEngine.applyApprovedAutofill(result.detection.fields, safeApprovedItems)
        : { filledCount: 0, skippedCount: 0, blockedCount: 0, results: [] };

    if (confirmPendingCount > 0 || safeApprovedItems.length === 0) {
      await openPreview(result);
    }

    return {
      ok: true,
      filledCount: fillResult.filledCount,
      confirmPendingCount,
      report: result.report
    };
  }

  /** Does the field already hold this answer? (So a later pass leaves it alone.) */
  function holds(field, value) {
    const want = DomUtils.normalizeForMatch(value);
    if (field.type === 'radio' || field.type === 'checkbox') {
      const m = DomUtils.matchDropdownOption(field.options || [], value);
      if (m.matched && m.option && m.option.element) return Boolean(m.option.element.checked);
      return false;
    }
    if (field.type === 'custom-dropdown') {
      const cur = DomUtils.normalizeForMatch(field.currentValue);
      return Boolean(cur) && (cur === want || cur.includes(want) || want.includes(cur));
    }
    const el = field.element;
    return Boolean(el && 'value' in el && DomUtils.normalizeForMatch(el.value) === want);
  }

  /**
   * Request letter: fill every kept question in one go (she checked the numbers on the reorder desk; nothing is submitted).
   * Some questions only show once another is answered (11.1 opens 11.2 to 11.5, 7.5 = Yes opens 7.6 to 7.8),
   * so it looks again a few times and fills what has appeared.
   */
  async function letterFill() {
    const done = new Set();
    let filled = 0;
    let result = null;
    for (let pass = 0; pass < 4; pass++) {
      result = await runScanAndMatch();
      if (!result) break;
      const byId = new Map(result.detection.fields.map((f) => [f.id, f]));
      const items = [];
      for (const m of result.matches) {
        const f = byId.get(m.fieldId);
        if (!f || !f.supported || m.suggestedValue == null || String(m.suggestedValue).trim() === '') continue;
        const key = f.hdfcQuestion ? f.hdfcQuestion.no + '|' + f.label : f.id;
        if (holds(f, m.suggestedValue)) { done.add(key); continue; }
        items.push({ fieldId: f.id, value: m.suggestedValue, approved: true, key });
      }
      if (!items.length) break;
      const out = await AutofillEngine.applyApprovedAutofillAsync(result.detection.fields, items);
      out.results.forEach((r, i) => { if (r.filled && !done.has(items[i].key)) { done.add(items[i].key); filled++; } });
      await sleep(1200);   // let the questions that depend on these show up
    }
    // what is still empty: by-hand questions, and kept questions with no answer or that would not take one
    const left = [];
    if (result) {
      const byId = new Map(result.detection.fields.map((f) => [f.id, f]));
      for (const m of result.matches) {
        const f = byId.get(m.fieldId);
        const q = f && f.hdfcQuestion;
        if (!q) continue;
        if (q.byHand) continue;
        if (m.suggestedValue && holds(f, m.suggestedValue)) continue;
        if (!m.suggestedValue && String(f.currentValue || (f.element && f.element.value) || '').trim()) continue;
        left.push(q.no + ' ' + f.label.slice(0, 60));
      }
    }
    return { filled, left };
  }

  // ---------------------------------------------------------------------------------------------
  // KidDough reorder desk: "1st request letter" / "2nd request letter" links carry data-smartfill-letter.
  // Clicking one arms an autofill in the background; the bank form tab it opens takes it (below).
  // ---------------------------------------------------------------------------------------------
  function hasRuntime() {
    return typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage;
  }

  function splitKeys(s) {
    return String(s || '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);
  }

  function armFromLink(event) {
    const a = event.target && event.target.closest ? event.target.closest('a[data-smartfill-letter]') : null;
    if (!a) return;
    // After SmartFill is reloaded or updated, Chrome cuts off the copy running in tabs that were already open: the click
    // would arm nothing and the bank form would open empty. Say so instead of opening it.
    if (!hasRuntime() || !chrome.runtime.id) {
      event.preventDefault();
      event.stopPropagation();
      notice('SmartFill was updated or reloaded, so this page lost touch with it. Refresh this page (F5), then click "' +
        (a.textContent || 'Open HDFC form').trim() + '" again.', true);
      return;
    }
    const d = a.dataset;
    let order = null;
    try {
      order = d.smartfillOrder ? JSON.parse(d.smartfillOrder) : null;   // amounts, PI number, goods from the reorder desk
    } catch (_err) {
      order = null;
    }
    try {
      chrome.runtime.sendMessage({
        type: 'ARM_AUTOFILL',
        pending: {
          letter: Number(d.smartfillLetter) === 2 ? 2 : 1,
          url: a.href,
          supplier: d.smartfillSupplier || '',
          supplierName: d.smartfillSupplierName || '',
          supplierKeys: splitKeys(d.smartfillSupplierKeys),
          allSupplierKeys: splitKeys(d.smartfillAllSupplierKeys),
          pi: d.smartfillPi || '',
          profileName: d.smartfillProfile || '',
          order,
          from: window.location.hostname
        }
      });
      notice('SmartFill: ready for the ' + (Number(d.smartfillLetter) === 2 ? '2nd' : '1st') + ' request letter. It fills the HDFC form when it opens in the new tab.');
    } catch (_err) {
      event.preventDefault();
      notice('SmartFill was updated or reloaded, so this page lost touch with it. Refresh this page (F5), then click the button again.', true);
    }
  }
  document.addEventListener('click', armFromLink, true);
  document.addEventListener('auxclick', armFromLink, true);   // middle-click opens it in a new tab too

  function notice(text, isProblem, sticky) {
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.setAttribute('data-smartfill-ui', 'true');
    box.style.whiteSpace = 'pre-line';
    box.textContent = text;
    if (sticky) {
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = 'OK';
      x.style.cssText = 'margin-left:12px;padding:2px 12px;border:0;border-radius:6px;background:#fff;color:#1f2a44;cursor:pointer;font:inherit;';
      x.addEventListener('click', () => box.remove());
      box.appendChild(x);
    }
    box.style.cssText = 'position:fixed;z-index:2147483647;top:16px;left:50%;transform:translateX(-50%);max-width:560px;' +
      'padding:10px 16px;border-radius:8px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);' +
      (isProblem ? 'background:#7a2e0e;color:#fff;' : 'background:#1f2a44;color:#fff;');
    (document.body || document.documentElement).appendChild(box);
    if (!sticky) setTimeout(() => box.remove(), isProblem ? 15000 : 8000);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** On the bank form: if a request-letter button opened this tab, fill it with that letter's profile. */
  async function runPendingAutofill() {
    if (!hasRuntime() || !chrome.storage || !chrome.storage.local) return;
    const armed = await new Promise((resolve) => {
      try {
        chrome.storage.local.get(['smartfill_pending_autofill'], (r) => resolve(r && r.smartfill_pending_autofill));
      } catch (_err) {
        resolve(null);
      }
    });
    if (!armed) return;                     // the usual case: nothing armed, don't wake the background
    // Take it only on the form itself: the bank's link can pass through other pages (a login step) first, and those
    // leave it armed for the page that shows the form. The form loads its questions after the page: wait up to 45 s.
    const isForm = () => {
      const det = FieldDetector.detectForm(document, { url: window.location.href, includeHidden: true });
      return HdfcPlan ? HdfcPlan.isHdfcImportForm(det) : (det.fields || []).filter((f) => f.supported).length > 0;
    };
    let ready = false;
    for (let i = 0; i < 45 && !ready; i++) {
      ready = isForm();
      if (!ready) await sleep(1000);
    }
    if (!ready) return;
    const res = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'TAKE_PENDING_AUTOFILL', url: window.location.href }, (r) => {
          resolve(chrome.runtime.lastError ? null : r);
        });
      } catch (_err) {
        resolve(null);
      }
    });
    if (!res || !res.ok || !res.pending) return;
    const p = res.pending;
    const what = (p.letter === 2 ? '2nd' : '1st') + ' request letter' + (p.supplierName ? ' for ' + p.supplierName : '') + (p.pi ? ' (PI ' + p.pi + ')' : '');
    notice('SmartFill: filling the ' + what + '…');
    if (!res.profile) {
      notice('SmartFill: no profile found for the ' + what + '. Name one "Request letter ' + p.letter + '" (or "' +
        (p.supplierName ? p.supplierName.split(' ')[0] + ' ' : '') + 'request letter ' + p.letter + '") in the SmartFill dashboard. ' +
        'Profiles now: ' + ((res.names || []).join(', ') || 'none') + '.', true);
      return;
    }
    profileOverride = res.profile.data;
    const o = Object.assign({}, p.order || {});
    o.partPayment = p.letter === 2 ? 'Yes' : 'No';
    if (!o.pi && p.pi) o.pi = p.pi;
    letterContext = { letter: p.letter === 2 ? 2 : 1, order: o };
    await sleep(800);   // let the last questions render
    ensureObserver();
    const out = await letterFill();
    const fmt = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('-') : iso || '');
    const todo = [
      '7.2 Invoice Date: ' + (fmt(o.piDate) || 'the PI date'),
      '6.1 Expected Date of Despatch: ' + (fmt(o.despatch) || 'PI date + 1 month'),
      p.letter === 2 ? '7.6 (part payment details)' : '',
      'Attach the PI (3.1.1 and 7.1)'
    ].filter(Boolean).concat(out.left);
    notice('SmartFill: ' + what + ' with profile "' + res.profile.name + '"' + (o.remit ? ', USD ' + o.remit : '') +
      '. Filled ' + out.filled + ' answer(s).\nLeft for you:\n• ' + todo.join('\n• ') +
      '\nThen check the form and e-sign. SmartFill never submits.', false, true);
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || !message.type) return false;

      if (message.type === 'SCAN_FORM') {
        ensureObserver();
        runScanAndMatch()
          .then((res) => sendResponse({ ok: true, report: res ? res.report : null }))
          .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true;
      }

      if (message.type === 'OPEN_PREVIEW') {
        ensureObserver();
        openPreview()
          .then((report) => sendResponse({ ok: true, report }))
          .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true;
      }

      if (message.type === 'ONE_CLICK_SAFE_AUTOFILL') {
        ensureObserver();
        oneClickAutofillSafe()
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true;
      }

      if (message.type === 'GET_STATUS') {
        sendResponse({
          ok: true,
          report: lastReport,
          isWooqer: Boolean(WooqerAdapter && WooqerAdapter.matches(document, window.location.href))
        });
        return false;
      }

      return false;
    });
  }

  function start() {
    ensureObserver();
    if (WooqerAdapter && WooqerAdapter.matches(document, window.location.href)) {
      runScanAndMatch();
    }
    // only top-level pages take a pending request-letter fill (the background also checks it's the form the button opened)
    if (root === root.top) runPendingAutofill().catch(() => {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }

  /** A request letter fill with a given profile and order (what the request-letter button does), for tests. */
  async function fillRequestLetter(letter, order, profile) {
    profileOverride = profile;
    letterContext = { letter: letter === 2 ? 2 : 1, order: Object.assign({ partPayment: letter === 2 ? 'Yes' : 'No' }, order || {}) };
    return letterFill();
  }

  SmartFill.ContentController = {
    runScanAndMatch,
    openPreview,
    oneClickAutofillSafe,
    fillRequestLetter
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
