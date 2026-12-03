(function (root, factory) {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.SmartFill && root.SmartFill.Constants;
  const api = factory(constants);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.CompatibilityReport = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Constants) {
  'use strict';

  const { ADAPTER_STATUS, CONFIDENCE, SAFETY, TARGET_DOMAINS } = Constants;

  /**
   * Computes adapter compatibility status from detection & verification results.
   */
  function computeAdapterStatus({
    totalDetected,
    supportedCount,
    unsupportedCount,
    errors,
    isLiveVerified,
    hostname,
    adapterName
  }) {
    if (totalDetected === 0 || supportedCount === 0) {
      return ADAPTER_STATUS.UNSUPPORTED;
    }

    // Never claim live compatibility for HDFC/Wooqer until verified in an authorized live environment
    const isTargetBankingDomain =
      hostname && (hostname === TARGET_DOMAINS.HDFC_WOOQER || hostname.endsWith('.wooqer.com'));
    if ((isTargetBankingDomain || adapterName === 'wooqer') && !isLiveVerified) {
      return ADAPTER_STATUS.TESTING_REQUIRED;
    }

    if ((errors && errors.length > 0) || unsupportedCount > 0) {
      return ADAPTER_STATUS.PARTIALLY_COMPATIBLE;
    }

    return ADAPTER_STATUS.COMPATIBLE;
  }

  /**
   * Generates a structured Website Compatibility Report.
   */
  function buildReport({
    hostname = 'unknown',
    formName = 'Detected Web Form',
    adapterName = 'generic',
    fields = [],
    matches = [],
    errors = [],
    sections = [],
    isLiveVerified = false,
    timestamp = new Date().toISOString()
  }) {
    const matchByFieldId = new Map();
    for (const match of matches) {
      matchByFieldId.set(match.fieldId, match);
    }

    let supportedCount = 0;
    let unsupportedCount = 0;
    let highConfidenceCount = 0;
    let manualReviewCount = 0;
    let sensitiveExcludedCount = 0;
    let confidenceSum = 0;
    let confidenceItems = 0;

    for (const field of fields) {
      const match = matchByFieldId.get(field.id);
      if (field.safety === SAFETY.EXCLUDED) {
        sensitiveExcludedCount += 1;
      }

      if (field.supported) {
        supportedCount += 1;
      } else {
        unsupportedCount += 1;
      }

      if (typeof field.detectionConfidence === 'number') {
        confidenceSum += field.detectionConfidence;
        confidenceItems += 1;
      }

      if (!match || field.safety === SAFETY.EXCLUDED) {
        continue;
      }

      if (field.safety === SAFETY.CONFIRM_REQUIRED || match.confidence === CONFIDENCE.MEDIUM) {
        manualReviewCount += 1;
      } else if (match.confidence === CONFIDENCE.HIGH && match.suggestedValue !== null && match.suggestedValue !== '') {
        highConfidenceCount += 1;
      }
    }

    const totalDetected = fields.length;
    const averageConfidence =
      confidenceItems > 0 ? Number((confidenceSum / confidenceItems).toFixed(2)) : 0;

    const status = computeAdapterStatus({
      totalDetected,
      supportedCount,
      unsupportedCount,
      errors,
      isLiveVerified,
      hostname,
      adapterName
    });

    return {
      hostname,
      formName,
      adapterName,
      totalDetected,
      supportedCount,
      unsupportedCount,
      highConfidenceCount,
      manualReviewCount,
      sensitiveExcludedCount,
      sectionsDetected: sections.length,
      collapsedSections: sections.filter((s) => !s.expanded).length,
      errors: Array.isArray(errors) ? errors.slice() : [],
      averageConfidence,
      status,
      isLiveVerified: Boolean(isLiveVerified),
      timestamp
    };
  }

  return {
    computeAdapterStatus,
    buildReport
  };
});

