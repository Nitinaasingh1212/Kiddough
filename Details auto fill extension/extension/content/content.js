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
    PreviewUI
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
    const detection = FieldDetector.detectForm(document, {
      url: window.location.href,
      // Read fields inside collapsed accordions without expanding or mutating the page's UI state
      includeHidden: true
    });

    const matches = Matcher.matchAllFields(detection.fields, profile);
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
    if (!a || !hasRuntime()) return;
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
    } catch (_err) {
      // extension reloaded: the link still opens, just without the autofill
    }
  }
  document.addEventListener('click', armFromLink, true);
  document.addEventListener('auxclick', armFromLink, true);   // middle-click opens it in a new tab too

  function notice(text, isProblem) {
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.textContent = text;
    box.style.cssText = 'position:fixed;z-index:2147483647;top:16px;left:50%;transform:translateX(-50%);max-width:560px;' +
      'padding:10px 16px;border-radius:8px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);' +
      (isProblem ? 'background:#7a2e0e;color:#fff;' : 'background:#1f2a44;color:#fff;');
    (document.body || document.documentElement).appendChild(box);
    setTimeout(() => box.remove(), isProblem ? 15000 : 8000);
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
    if (!res.profile) {
      notice('SmartFill: no profile found for the ' + what + '. Name one "Request letter ' + p.letter + '" (or "' +
        (p.supplierName ? p.supplierName.split(' ')[0] + ' ' : '') + 'request letter ' + p.letter + '") in the SmartFill dashboard. ' +
        'Profiles now: ' + ((res.names || []).join(', ') || 'none') + '.', true);
      return;
    }
    profileOverride = res.profile.data;
    // the form loads its questions after the page: wait (up to 30 s) until fields show up
    let fields = 0;
    for (let i = 0; i < 30; i++) {
      const det = FieldDetector.detectForm(document, { url: window.location.href, includeHidden: true });
      fields = (det.fields || []).filter((f) => f.supported).length;
      if (fields > 0) break;
      await sleep(1000);
    }
    if (!fields) {
      notice('SmartFill: the form did not load its fields, so nothing was filled. Use the SmartFill button once the form shows.', true);
      return;
    }
    await sleep(800);   // let the last questions render
    ensureObserver();
    const out = await oneClickAutofillSafe();
    const o = p.order || {};
    const byHand = [o.piDate ? 'Invoice Date ' + o.piDate : '', o.despatch ? 'Expected Date of Despatch ' + o.despatch : ''].filter(Boolean);
    notice('SmartFill: ' + what + ' with profile "' + res.profile.name + '"' +
      (res.fallback ? ' (no "Request letter ' + p.letter + '" profile, so the active one)' : '') + (o.remit ? ', USD ' + o.remit : '') + '. Filled ' + (out.filledCount || 0) + ' field(s)' +
      (out.confirmPendingCount ? '; ' + out.confirmPendingCount + ' field(s) wait for your approval in the preview' : '') +
      (byHand.length ? '. Pick by hand: ' + byHand.join(', ') : '') + '.');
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

  SmartFill.ContentController = {
    runScanAndMatch,
    openPreview,
    oneClickAutofillSafe
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
