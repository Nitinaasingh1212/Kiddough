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
  root.SmartFill.Security = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Constants) {
  'use strict';

  const { SAFETY, FIELD_TYPES } = Constants;

  /**
   * Strictly prohibited field patterns: never autofill, never automate, never persist in profile.
   */
  const EXCLUDED_PATTERNS = [
    { reason: 'Banking password / passcode', regex: /\b(password|passwd|passcode|login\s*pin|netbanking\s*pin|secret\s*key)\b/i },
    { reason: 'One-Time Password (OTP / 2FA)', regex: /\b(otp|one[\s-]*time\s*password|verification\s*code|2fa|mfa|sms\s*code|auth\s*code)\b/i },
    { reason: 'UPI PIN / MPIN', regex: /\b(upi\s*pin|mpin|m-pin|vpa\s*pin)\b/i },
    { reason: 'ATM / Card PIN', regex: /\b(atm\s*pin|debit\s*pin|credit\s*pin|card\s*pin)\b/i },
    { reason: 'Card CVV / CVC', regex: /\b(cvv|cvc|cvv2|security\s*code|card\s*verification)\b/i },
    { reason: 'Payment authentication', regex: /\b(payment\s*auth|3d\s*secure|authorize\s*payment|card\s*number|expiry\s*date)\b/i },
    { reason: 'E-Signature / Digital Signature', regex: /\b(e[\s-]*sign|esign|e[\s-]*signature|digital\s*signature|dsc|aadhaar\s*esign|signature\s*pad|draw\s*signature)\b/i },
    { reason: 'CAPTCHA / Anti-bot challenge', regex: /\b(captcha|recaptcha|hcaptcha|turnstile|verify\s*you\s*are\s*human)\b/i },
    { reason: 'Document / File upload control', regex: /\b(upload\s*document|attach\s*file|file\s*upload|supporting\s*document)\b/i }
  ];

  /**
   * Sensitive banking & trade fields requiring explicit field-by-field user confirmation.
   * Never auto-approved and never inferred via AI.
   */
  const CONFIRM_REQUIRED_PATTERNS = [
    { category: 'IEC Code', regex: /\b(iec|importer\s*exporter\s*code|iec\s*code|iec\s*number)\b/i },
    { category: 'Beneficiary Information', regex: /\b(beneficiary|payee|remittee|foreign\s*supplier|exporter\s*name|exporter\s*address)\b/i },
    { category: 'Bank Information', regex: /\b(beneficiary\s*bank|correspondent\s*bank|intermediary\s*bank|bank\s*name|bank\s*address|bank\s*branch|ifsc|aba|routing\s*code|sort\s*code|ad\s*code|bank\s*guarantee|fbg|bank\s*bill\s*ref)\b/i },
    { category: 'SWIFT / BIC Code', regex: /\b(swift|swift\s*code|bic|bic\s*code)\b/i },
    { category: 'Account Selection', regex: /\b(account\s*no|account\s*number|debit\s*account|account\s*selection|account\s*to\s*be\s*debited|account\s*type|account\s*constitution|spfc\s*account|iban|cif|customer\s*id|eefc\s*a\/c|inr\s*a\/c)\b/i },
    { category: 'Remittance Amount', regex: /\b(remittance\s*amount|remit\s*amount|amount\s*to\s*be\s*remitted|amount\s*of\s*remittance|amount\s*to\s*be\s*debited|transaction\s*amount|invoice\s*amount|bill\s*amount|total\s*amount|foreign\s*amount|inr\s*equivalent)\b/i },
    { category: 'Currency', regex: /\b(currency|remittance\s*currency|invoice\s*currency|ccy)\b/i },
    { category: 'Exchange Rate Details', regex: /\b(exchange\s*rate|fx\s*rate|forex\s*rate|forward\s*contract|booking\s*rate|card\s*rate)\b/i },
    { category: 'Import Declaration', regex: /\b(declaration|fema|rbi\s*guideline|i\s*hereby\s*declare|we\s*hereby\s*declare|confirm\s*declaration|purpose\s*code)\b/i },
    { category: 'Legal Undertaking', regex: /\b(undertaking|indemnity|terms\s*and\s*conditions|privacy\s*policy|consent|legal\s*agreement|authorized\s*signatory)\b/i }
  ];

  const FORBIDDEN_PROFILE_KEYS = [
    'password',
    'passwd',
    'passcode',
    'otp',
    'pin',
    'mpin',
    'upipin',
    'atmpin',
    'cvv',
    'cvc',
    'signature',
    'esign',
    'captcha',
    'secret',
    'token'
  ];

  function buildFieldMetadataText(field) {
    return [
      field.label,
      field.name,
      field.domId,
      field.placeholder,
      field.ariaLabel,
      field.autocomplete,
      field.description
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/[_-]+/g, ' ')
      .trim();
  }

  /**
   * Classifies a detected field into SAFE, CONFIRM_REQUIRED, or EXCLUDED.
   */
  function classifyFieldSecurity(field) {
    if (!field) {
      return { safety: SAFETY.EXCLUDED, reason: 'Invalid field descriptor', category: 'Invalid', safeForAutofill: false };
    }

    if (field.type === FIELD_TYPES.PASSWORD || field.inputType === 'password') {
      return {
        safety: SAFETY.EXCLUDED,
        reason: 'Password fields are strictly excluded from autofill',
        category: 'Banking password / passcode',
        safeForAutofill: false
      };
    }

    if (field.type === FIELD_TYPES.FILE || field.inputType === 'file') {
      return {
        safety: SAFETY.EXCLUDED,
        reason: 'File upload controls are never automated',
        category: 'Document / File upload control',
        safeForAutofill: false
      };
    }

    if (field.isCrossOriginIframe || field.isSignaturePad || field.isCaptcha) {
      return {
        safety: SAFETY.EXCLUDED,
        reason: field.isCrossOriginIframe
          ? 'Cross-origin protected iframe is excluded'
          : field.isCaptcha
            ? 'CAPTCHA challenges are never automated'
            : 'E-signature controls are strictly excluded',
        category: 'Protected / Excluded Control',
        safeForAutofill: false
      };
    }

    const text = buildFieldMetadataText(field);

    // HDFC 11.1 "Criteria for Esign" only picks how the form will be signed (Aadhaar-linked mobile or wet signature):
    // choosing it signs nothing, and the signing itself stays with the signatory.
    if (field.type === FIELD_TYPES.RADIO && /^\s*criteria\s*for\s*e[\s-]*sign\s*\*?\s*$/i.test(String(field.label || ''))) {
      return {
        safety: SAFETY.CONFIRM_REQUIRED,
        reason: 'Choosing the e-sign method signs nothing; the signatory still signs on the bank form',
        category: 'E-Signature method choice',
        safeForAutofill: true
      };
    }

    for (const rule of EXCLUDED_PATTERNS) {
      if (rule.regex.test(text)) {
        return {
          safety: SAFETY.EXCLUDED,
          reason: `${rule.reason} is strictly excluded from autofill`,
          category: rule.reason,
          safeForAutofill: false
        };
      }
    }

    // Check section-level exclusions only when the field itself is an e-sign control/token (not person name fields like Karta Aadhaar)
    if (
      field.sectionName &&
      /e[\s-]*signature|signature/i.test(field.sectionName) &&
      /\b(e[\s-]*sign|esign|signature|dsc|criteria\s*for\s*esign|esign\s*token|aadhaar\s*esign)\b/i.test(text)
    ) {
      return {
        safety: SAFETY.EXCLUDED,
        reason: 'E-signature controls are strictly excluded from autofill',
        category: 'E-Signature / Digital Signature',
        safeForAutofill: false
      };
    }

    for (const rule of CONFIRM_REQUIRED_PATTERNS) {
      if (rule.regex.test(text)) {
        return {
          safety: SAFETY.CONFIRM_REQUIRED,
          reason: `${rule.category} requires explicit field-by-field user confirmation`,
          category: rule.category,
          safeForAutofill: true
        };
      }
    }

    // Legal/declaration sections require explicit confirmation even if field label is generic (e.g., "I Agree")
    if (field.sectionName && /\b(declaration|undertaking|privacy\s*policy|account\s*constitution)\b/i.test(field.sectionName)) {
      return {
        safety: SAFETY.CONFIRM_REQUIRED,
        reason: 'Financial/legal section requires explicit field-by-field user confirmation',
        category: 'Import Declaration / Legal Undertaking',
        safeForAutofill: true
      };
    }

    return {
      safety: SAFETY.SAFE,
      reason: 'Standard non-sensitive profile field',
      category: 'Standard',
      safeForAutofill: true
    };
  }

  function tokenizeForSecurityCheck(nameOrLabel) {
    return String(nameOrLabel || '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function isForbiddenCredentialName(nameOrLabel) {
    const raw = String(nameOrLabel || '').trim();
    if (!raw) return false;

    if (EXCLUDED_PATTERNS.some((rule) => rule.regex.test(raw))) {
      return true;
    }

    const spaced = tokenizeForSecurityCheck(raw);
    if (!spaced) return false;

    // Allow harmless address/shipment/role terms that contain substrings like "pin" or "sign"
    if (/\b(shipping|postal\s*pin|pin\s*code|pincode|designation|signatory)\b/i.test(spaced)) {
      return false;
    }

    const forbiddenWordPatterns = [
      /\b(password|passwd|passcode)\b/,
      /\b(otp|2fa|mfa)\b/,
      /\b(mpin|upipin|atmpin|pin)\b/,
      /\b(cvv|cvc|cvv2)\b/,
      /\b(signature|esign|esignature)\b/,
      /\b(captcha|recaptcha|hcaptcha|turnstile)\b/,
      /\b(secret|token)\b/
    ];

    return forbiddenWordPatterns.some((re) => re.test(spaced));
  }

  /**
   * Strips any forbidden credential keys before saving a SmartFill profile.
   */
  function sanitizeProfileForStorage(profile) {
    if (!profile || typeof profile !== 'object') return { sanitized: {}, strippedKeys: [] };
    const sanitized = {};
    const strippedKeys = [];

    for (const [key, value] of Object.entries(profile)) {
      if (key === 'customFields') {
        const list = Array.isArray(value) ? value : [];
        const cleanCustom = [];
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const label = String(item.label || '').trim();
          const val = item.value != null ? String(item.value).trim() : '';
          if (!label) continue;
          if (isForbiddenCredentialName(label)) {
            strippedKeys.push(label);
            continue;
          }
          cleanCustom.push({
            id: String(item.id || `cf_${cleanCustom.length + 1}`),
            label,
            value: val
          });
        }
        sanitized.customFields = cleanCustom;
        continue;
      }

      if (key === 'hiddenFields') {
        sanitized.hiddenFields = Array.isArray(value)
          ? Array.from(new Set(value.map((k) => String(k).trim()).filter(Boolean)))
          : [];
        continue;
      }

      if (key === 'fieldLabels') {
        const cleanLabels = {};
        if (value && typeof value === 'object') {
          for (const [fKey, fLabel] of Object.entries(value)) {
            const trimmed = String(fLabel || '').trim();
            if (trimmed && !isForbiddenCredentialName(trimmed)) {
              cleanLabels[fKey] = trimmed;
            }
          }
        }
        sanitized.fieldLabels = cleanLabels;
        continue;
      }

      if (isForbiddenCredentialName(key)) {
        strippedKeys.push(key);
        continue;
      }
      sanitized[key] = typeof value === 'string' ? value.trim() : value;
    }

    return { sanitized, strippedKeys };
  }

  /**
   * Validates whether a cross-origin iframe should be left untouched.
   */
  function isProtectedCrossOriginFrame(iframeEl, currentOrigin) {
    if (!iframeEl) return false;
    try {
      const src = iframeEl.getAttribute('src') || '';
      if (!src || src === 'about:blank') return false;
      const resolved = new URL(src, currentOrigin || 'https://localhost');
      if (currentOrigin && resolved.origin !== currentOrigin) {
        return true;
      }
      // Accessing contentDocument throws SecurityError on cross-origin frames
      void iframeEl.contentDocument;
      return false;
    } catch (_err) {
      return true;
    }
  }

  return {
    EXCLUDED_PATTERNS,
    CONFIRM_REQUIRED_PATTERNS,
    FORBIDDEN_PROFILE_KEYS,
    isForbiddenCredentialName,
    classifyFieldSecurity,
    sanitizeProfileForStorage,
    isProtectedCrossOriginFrame
  };
});
