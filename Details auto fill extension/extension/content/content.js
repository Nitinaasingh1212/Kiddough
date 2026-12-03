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

  async function getFreshProfile() {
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      ensureObserver();
      if (WooqerAdapter && WooqerAdapter.matches(document, window.location.href)) {
        runScanAndMatch();
      }
    });
  } else {
    ensureObserver();
    if (WooqerAdapter && WooqerAdapter.matches(document, window.location.href)) {
      runScanAndMatch();
    }
  }

  SmartFill.ContentController = {
    runScanAndMatch,
    openPreview,
    oneClickAutofillSafe
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
