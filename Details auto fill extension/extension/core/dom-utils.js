(function (root, factory) {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.SmartFill && root.SmartFill.Constants;
  const security =
    typeof module !== 'undefined' && module.exports
      ? require('./security.js')
      : root.SmartFill && root.SmartFill.Security;
  const api = factory(root, constants, security);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.DomUtils = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root, Constants, Security) {
  'use strict';

  const { FIELD_TYPES, SAFETY } = Constants;

  function normalizeWhitespace(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function normalizeForMatch(value) {
    return normalizeWhitespace(value).toLowerCase();
  }

  function stripRequiredMarkers(labelText) {
    return normalizeWhitespace(String(labelText || '').replace(/[\*\u204E]+/g, ' '));
  }

  /**
   * Checks whether an element or any ancestor is hidden (compatible with both Chrome & jsdom).
   */
  function isElementVisible(el, doc) {
    if (!el || el.nodeType !== 1) return false;
    const ownerDoc = doc || el.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const win = ownerDoc && ownerDoc.defaultView ? ownerDoc.defaultView : root;

    let current = el;
    while (current && current.nodeType === 1) {
      if (current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true') {
        return false;
      }
      if (current.tagName === 'DETAILS' && !current.hasAttribute('open')) {
        // Only summary remains visible inside closed <details>
        if (!el.closest('summary')) {
          return false;
        }
      }
      if (current.classList && (current.classList.contains('d-none') || current.classList.contains('hidden') || current.classList.contains('wq-collapsed'))) {
        return false;
      }
      if (current.classList && current.classList.contains('v2-pq-section-content')) {
        const wrap = current.closest('.v2-pq-section-wrap');
        const bar = wrap ? wrap.querySelector(':scope > .v2-pq-section-bar') : null;
        if (bar && bar.classList.contains('v2-pq-collapsed')) {
          return false;
        }
      }
      if (current.classList && current.classList.contains('v2-pq-subsection-content')) {
        const prev = current.previousElementSibling;
        if (prev && prev.classList.contains('v2-pq-subsection-bar') && prev.classList.contains('v2-pq-collapsed')) {
          return false;
        }
      }
      const inlineStyle = current.getAttribute('style') || '';
      if (/display\s*:\s*none/i.test(inlineStyle) || /visibility\s*:\s*hidden/i.test(inlineStyle)) {
        return false;
      }
      if (win && typeof win.getComputedStyle === 'function') {
        try {
          const computed = win.getComputedStyle(current);
          if (computed && (computed.display === 'none' || computed.visibility === 'hidden')) {
            return false;
          }
        } catch (_err) {
          // Ignore detached or restricted elements
        }
      }
      current = current.parentElement;
    }

    return true;
  }

  function escapeCssIdent(value) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(value);
    }
    return String(value).replace(/([^\w-])/g, '\\$1');
  }

  /**
   * Extracts label text, required hint, and nearby description for a control element.
   */
  function extractLabelAndDescription(el, doc) {
    const ownerDoc = doc || el.ownerDocument;
    let label = '';
    let description = '';
    let hasRequiredAsterisk = false;

    const recordLabel = (text) => {
      if (!text) return;
      const cleaned = normalizeWhitespace(text);
      if (!cleaned) return;
      if (/\*/.test(cleaned)) hasRequiredAsterisk = true;
      if (!label) {
        label = stripRequiredMarkers(cleaned);
      }
    };

    // 1. aria-labelledby
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy && ownerDoc) {
      const parts = labelledBy
        .split(/\s+/)
        .map((id) => ownerDoc.getElementById(id))
        .filter(Boolean)
        .map((node) => node.textContent);
      recordLabel(parts.join(' '));
    }

    // 2. Explicit <label for="...">
    const domId = el.getAttribute('id');
    if (!label && domId && ownerDoc) {
      const explicitLabel = ownerDoc.querySelector(`label[for="${escapeCssIdent(domId)}"]`);
      if (explicitLabel) {
        recordLabel(explicitLabel.textContent);
      }
    }

    // 3. Wrapping <label>
    if (!label) {
      const wrappingLabel = el.closest('label');
      if (wrappingLabel) {
        const clone = wrappingLabel.cloneNode(true);
        clone.querySelectorAll('input, select, textarea, button').forEach((n) => n.remove());
        recordLabel(clone.textContent);
      }
    }

    // 4. aria-label
    if (!label) {
      recordLabel(el.getAttribute('aria-label'));
    }

    // 5. Closest field container label / sibling label / table cell header
    if (!label) {
      const container = el.closest('.form-group, .field-group, .form-field, .wq-field, .input-group, tr, [data-field]');
      if (container) {
        const candidate = container.querySelector('label, .field-label, .wq-label, .control-label, th, [data-field-label]');
        if (candidate && !candidate.contains(el)) {
          recordLabel(candidate.textContent);
        } else if (container.tagName === 'TR') {
          const firstCell = container.querySelector('td:first-child, th:first-child');
          if (firstCell && !firstCell.contains(el)) {
            recordLabel(firstCell.textContent);
          }
        }
      }
    }

    // 6. Placeholder or title fallback
    if (!label) {
      recordLabel(el.getAttribute('placeholder') || el.getAttribute('title') || '');
    }

    // Extract description via aria-describedby or sibling helper text
    const describedBy = el.getAttribute('aria-describedby');
    if (describedBy && ownerDoc) {
      description = normalizeWhitespace(
        describedBy
          .split(/\s+/)
          .map((id) => ownerDoc.getElementById(id))
          .filter(Boolean)
          .map((n) => n.textContent)
          .join(' ')
      );
    }

    if (!description) {
      const container = el.closest('.form-group, .field-group, .form-field, .wq-field, [data-field]');
      if (container) {
        const hint = container.querySelector('.help-text, .field-description, .wq-hint, .form-text, small');
        if (hint && !hint.contains(el)) {
          description = normalizeWhitespace(hint.textContent);
        }
      }
    }

    return { label, description, hasRequiredAsterisk };
  }

  function classifyInputElementType(el) {
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea') return FIELD_TYPES.TEXTAREA;
    if (tag === 'select') return FIELD_TYPES.SELECT;

    const rawType = (el.getAttribute('type') || 'text').toLowerCase();
    if (rawType === 'email') return FIELD_TYPES.EMAIL;
    if (rawType === 'tel') return FIELD_TYPES.TEL;
    if (rawType === 'number') return FIELD_TYPES.NUMBER;
    if (rawType === 'date' || rawType === 'datetime-local') return FIELD_TYPES.DATE;
    if (rawType === 'radio') return FIELD_TYPES.RADIO;
    if (rawType === 'checkbox') return FIELD_TYPES.CHECKBOX;
    if (rawType === 'file') return FIELD_TYPES.FILE;
    if (rawType === 'password') return FIELD_TYPES.PASSWORD;
    return FIELD_TYPES.TEXT;
  }

  function extractNativeSelectOptions(selectEl) {
    if (!selectEl || !selectEl.options) return [];
    const results = [];
    for (const opt of Array.from(selectEl.options)) {
      const text = normalizeWhitespace(opt.textContent || opt.label || '');
      const value = opt.value != null ? String(opt.value) : text;
      const isPlaceholder =
        opt.disabled ||
        (value === '' && /^(select|choose|--|\s*$)/i.test(text));
      results.push({
        text,
        value,
        normalizedText: normalizeForMatch(text),
        normalizedValue: normalizeForMatch(value),
        disabled: Boolean(opt.disabled),
        isPlaceholder
      });
    }
    return results;
  }

  /**
   * Matches a desired value against available dropdown options.
   * Uses case-insensitive + whitespace-normalized exact matching and detects ambiguity.
   */
  function matchDropdownOption(options, targetValue) {
    const normalizedTarget = normalizeForMatch(targetValue);
    if (!normalizedTarget) {
      return { matched: false, ambiguous: false, option: null, candidates: [], reason: 'Empty target value' };
    }

    const selectable = (options || []).filter((opt) => !opt.disabled && !opt.isPlaceholder);
    const exactMatches = selectable.filter(
      (opt) => opt.normalizedText === normalizedTarget || opt.normalizedValue === normalizedTarget
    );

    if (exactMatches.length === 1) {
      return {
        matched: true,
        ambiguous: false,
        option: exactMatches[0],
        candidates: exactMatches,
        reason: 'Exact option match'
      };
    }

    if (exactMatches.length > 1) {
      return {
        matched: false,
        ambiguous: true,
        option: null,
        candidates: exactMatches,
        reason: 'Ambiguous exact matches; multiple options share the same text or value'
      };
    }

    // Check partial / code-prefix matches cleanly: accept ONLY if unique code prefix (e.g. "USD" -> "USD - US Dollar")
    const partialMatches = selectable.filter(
      (opt) =>
        (opt.normalizedText && (opt.normalizedText.includes(normalizedTarget) || normalizedTarget.includes(opt.normalizedText))) ||
        (opt.normalizedValue && (opt.normalizedValue.includes(normalizedTarget) || normalizedTarget.includes(opt.normalizedValue)))
    );

    if (partialMatches.length === 1) {
      const single = partialMatches[0];
      const esc = normalizedTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const codePrefixRegex = new RegExp(`^${esc}(\\s*[-:(]|$)`, 'i');
      if (codePrefixRegex.test(single.normalizedText) || codePrefixRegex.test(single.normalizedValue)) {
        return {
          matched: true,
          ambiguous: false,
          option: single,
          candidates: partialMatches,
          reason: 'Unique code-prefix option match'
        };
      }
    }

    if (partialMatches.length > 1) {
      return {
        matched: false,
        ambiguous: true,
        option: null,
        candidates: partialMatches,
        reason: 'Ambiguous partial matches; multiple choices possible'
      };
    }

    return {
      matched: false,
      ambiguous: false,
      option: null,
      candidates: partialMatches,
      reason: 'No exact matching option found'
    };
  }

  function isFieldRequired(el, hasRequiredAsterisk) {
    if (el && (el.hasAttribute('required') || el.getAttribute('aria-required') === 'true')) {
      return true;
    }
    if (hasRequiredAsterisk) return true;
    const container = el && el.closest ? el.closest('.form-group, .field-group, .wq-field, [data-field]') : null;
    if (container && container.querySelector('.required, .required-mark, [data-required="true"]')) {
      return true;
    }
    return false;
  }

  /**
   * Computes a normalized field descriptor with security classification attached.
   */
  function buildFieldDescriptor(raw) {
    const label = normalizeWhitespace(raw.label || '');
    const placeholder = normalizeWhitespace(raw.placeholder || '');
    const description = normalizeWhitespace(raw.description || '');
    const name = raw.name || '';
    const domId = raw.domId || '';
    const ariaLabel = normalizeWhitespace(raw.ariaLabel || '');
    const autocomplete = normalizeWhitespace(raw.autocomplete || '');
    const sectionName = normalizeWhitespace(raw.sectionName || 'General');

    const baseDescriptor = {
      id: raw.id,
      uid: raw.uid,
      element: raw.element || null,
      groupElements: raw.groupElements || null,
      triggerElement: raw.triggerElement || null,
      optionElements: raw.optionElements || null,
      label,
      description,
      type: raw.type || FIELD_TYPES.TEXT,
      inputType: raw.inputType || raw.type || 'text',
      name,
      domId,
      ariaLabel,
      autocomplete,
      placeholder,
      required: Boolean(raw.required),
      visible: raw.visible !== undefined ? Boolean(raw.visible) : true,
      currentValue: raw.currentValue != null ? raw.currentValue : '',
      options: Array.isArray(raw.options) ? raw.options : [],
      sectionName,
      detectionConfidence: typeof raw.detectionConfidence === 'number' ? raw.detectionConfidence : 0.85,
      isSignaturePad: Boolean(raw.isSignaturePad),
      isCaptcha: Boolean(raw.isCaptcha),
      isCrossOriginIframe: Boolean(raw.isCrossOriginIframe),
      sourceAdapter: raw.sourceAdapter || 'generic'
    };

    const sec = Security.classifyFieldSecurity(baseDescriptor);
    const isExcluded = sec.safety === SAFETY.EXCLUDED;
    const supported =
      !isExcluded &&
      baseDescriptor.type !== FIELD_TYPES.FILE &&
      baseDescriptor.type !== FIELD_TYPES.PASSWORD &&
      !baseDescriptor.isCrossOriginIframe &&
      !baseDescriptor.isCaptcha &&
      !baseDescriptor.isSignaturePad;

    return Object.assign(baseDescriptor, {
      safety: sec.safety,
      safetyReason: sec.reason,
      safetyCategory: sec.category,
      safeForAutofill: sec.safeForAutofill,
      supported,
      unsupportedReason: supported ? '' : sec.reason
    });
  }

  return {
    normalizeWhitespace,
    normalizeForMatch,
    stripRequiredMarkers,
    isElementVisible,
    escapeCssIdent,
    extractLabelAndDescription,
    classifyInputElementType,
    extractNativeSelectOptions,
    matchDropdownOption,
    isFieldRequired,
    buildFieldDescriptor
  };
});

