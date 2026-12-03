(function (root, factory) {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.SmartFill && root.SmartFill.Constants;
  const domUtils =
    typeof module !== 'undefined' && module.exports
      ? require('./dom-utils.js')
      : root.SmartFill && root.SmartFill.DomUtils;
  const security =
    typeof module !== 'undefined' && module.exports
      ? require('./security.js')
      : root.SmartFill && root.SmartFill.Security;
  const api = factory(root, constants, domUtils, security);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.AutofillEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root, Constants, DomUtils, Security) {
  'use strict';

  const { FIELD_TYPES, SAFETY } = Constants;

  /**
   * Sets value on native & React-controlled inputs/textareas/selects via native property descriptor.
   */
  function setNativeControlValue(el, value) {
    const win = el && el.ownerDocument && el.ownerDocument.defaultView ? el.ownerDocument.defaultView : root;
    const tag = (el.tagName || '').toLowerCase();

    let proto = null;
    if (tag === 'input' && win && win.HTMLInputElement) {
      proto = win.HTMLInputElement.prototype;
    } else if (tag === 'textarea' && win && win.HTMLTextAreaElement) {
      proto = win.HTMLTextAreaElement.prototype;
    } else if (tag === 'select' && win && win.HTMLSelectElement) {
      proto = win.HTMLSelectElement.prototype;
    }

    const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function dispatchFormEvents(el, eventNames) {
    const win = el && el.ownerDocument && el.ownerDocument.defaultView ? el.ownerDocument.defaultView : root;
    const EventCtor = win && win.Event ? win.Event : Event;
    for (const name of eventNames) {
      try {
        el.dispatchEvent(new EventCtor(name, { bubbles: true, cancelable: true }));
      } catch (_err) {
        // Fallback for non-standard environments
      }
    }
  }

  function fillTextOrInput(field, value) {
    const el = field.element;
    if (!el) return { filled: false, reason: 'Missing DOM element' };
    setNativeControlValue(el, String(value));
    const events = field.type === FIELD_TYPES.TEL ? ['input', 'change', 'blur'] : ['input', 'change'];
    dispatchFormEvents(el, events);
    return { filled: true, reason: 'Updated input value' };
  }

  function fillNativeSelect(field, value) {
    const el = field.element;
    if (!el) return { filled: false, reason: 'Missing select element' };
    const options = DomUtils.extractNativeSelectOptions(el);
    const match = DomUtils.matchDropdownOption(options, value);
    if (!match.matched) {
      return { filled: false, ambiguous: match.ambiguous, reason: match.reason };
    }
    setNativeControlValue(el, match.option.value);
    dispatchFormEvents(el, ['input', 'change']);
    return { filled: true, selectedOption: match.option.text, reason: 'Updated select value' };
  }

  function extractLiveCustomDropdownOptions(rootEl) {
    if (!rootEl) return [];
    const optsContainer = rootEl.querySelector('.v2-pq-query-options');
    const nodes = optsContainer
      ? Array.from(optsContainer.children).filter(
          (child) => !child.classList.contains('v2-pq-query-loading') && !child.classList.contains('v2-pq-query-empty')
        )
      : Array.from(
          rootEl.querySelectorAll('[role="option"], .dropdown-option, .wq-dropdown-option, .select-option, li[data-value]')
        );

    return nodes.map((optEl) => {
      const text = DomUtils.normalizeWhitespace(optEl.textContent || optEl.getAttribute('data-label') || '');
      const value = optEl.getAttribute('data-value') != null ? String(optEl.getAttribute('data-value')) : text;
      return {
        text,
        value,
        normalizedText: DomUtils.normalizeForMatch(text),
        normalizedValue: DomUtils.normalizeForMatch(value),
        disabled: optEl.getAttribute('aria-disabled') === 'true' || optEl.classList.contains('disabled'),
        element: optEl
      };
    });
  }

  function fillCustomDropdown(field, value) {
    const rootEl = field.element;
    if (!rootEl) return { filled: false, reason: 'Missing custom dropdown element' };

    const liveOptions = extractLiveCustomDropdownOptions(rootEl);
    const optionsToCheck = liveOptions.length > 0 ? liveOptions : field.options || [];
    const match = DomUtils.matchDropdownOption(optionsToCheck, value);
    if (!match.matched) {
      return { filled: false, ambiguous: match.ambiguous, reason: match.reason };
    }

    const chosenOption = match.option;
    const answerArea = rootEl.closest ? rootEl.closest('.v2-pq-answer-area') : null;
    const hiddenInput =
      rootEl.querySelector('input[type="hidden"]') ||
      (answerArea ? answerArea.querySelector(':scope > input[type="hidden"]') : null);
    const searchInput = rootEl.querySelector(
      'input[type="search"], input.v2-pq-query-search, input.dropdown-search, input[role="combobox"], input[type="text"]'
    );
    const displayTextEl = rootEl.querySelector('.v2-pq-query-text');

    // Click option element if present to let framework handlers update internal state
    if (chosenOption.element && typeof chosenOption.element.click === 'function') {
      chosenOption.element.click();
    }

    if (hiddenInput) {
      setNativeControlValue(hiddenInput, chosenOption.value);
      dispatchFormEvents(hiddenInput, ['input', 'change']);
    }

    if (searchInput) {
      setNativeControlValue(searchInput, chosenOption.text);
      dispatchFormEvents(searchInput, ['input', 'change']);
    }

    if (displayTextEl) {
      displayTextEl.textContent = chosenOption.text;
    }

    rootEl.setAttribute('data-value', chosenOption.value);
    dispatchFormEvents(rootEl, ['change']);
    return { filled: true, selectedOption: chosenOption.text, reason: 'Selected custom dropdown option' };
  }

  function fillRadioGroup(field, value, approved) {
    if (!approved) {
      return { filled: false, reason: 'Radio selection requires explicit user approval' };
    }
    const groupEls = field.groupElements || (field.element ? [field.element] : []);
    if (groupEls.length === 0) return { filled: false, reason: 'Missing radio elements' };

    const match = DomUtils.matchDropdownOption(field.options || [], value);
    if (!match.matched || !match.option || !match.option.element) {
      return { filled: false, ambiguous: match.ambiguous, reason: match.reason || 'No matching radio option' };
    }

    const targetRadio = match.option.element;
    if (!targetRadio.checked && typeof targetRadio.click === 'function') {
      targetRadio.click();
    }
    targetRadio.checked = true;
    dispatchFormEvents(targetRadio, ['input', 'change']);
    return { filled: true, selectedOption: match.option.text, reason: 'Selected radio option after approval' };
  }

  function fillCheckbox(field, value, approved) {
    if (!approved) {
      return { filled: false, reason: 'Checkbox selection requires explicit user approval' };
    }

    // Checkbox group
    if (Array.isArray(field.groupElements) && field.groupElements.length > 0) {
      const targetValues = Array.isArray(value)
        ? value
        : String(value)
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean);

      let updatedCount = 0;
      for (const targetVal of targetValues) {
        const match = DomUtils.matchDropdownOption(field.options || [], targetVal);
        if (match.matched && match.option && match.option.element) {
          const cb = match.option.element;
          if (!cb.checked && typeof cb.click === 'function') {
            cb.click();
          }
          cb.checked = true;
          dispatchFormEvents(cb, ['input', 'change']);
          updatedCount += 1;
        }
      }
      return updatedCount > 0
        ? { filled: true, reason: `Updated ${updatedCount} checkbox option(s)` }
        : { filled: false, reason: 'No matching checkbox options found' };
    }

    // Single checkbox
    const el = field.element;
    if (!el) return { filled: false, reason: 'Missing checkbox element' };
    const shouldCheck = value === true || /^(true|yes|1|on|checked)$/i.test(String(value));
    if (Boolean(el.checked) !== shouldCheck && typeof el.click === 'function') {
      el.click();
    }
    el.checked = shouldCheck;
    dispatchFormEvents(el, ['input', 'change']);
    return { filled: true, reason: `Checkbox set to ${shouldCheck}` };
  }

  /**
   * Executes autofill strictly for user-approved, safe fields.
   * Never submits forms, never uploads files, and never fills excluded fields.
   */
  function applyApprovedAutofill(fields, approvedItems) {
    const fieldById = new Map();
    for (const field of fields || []) {
      fieldById.set(field.id, field);
    }

    const results = [];

    for (const item of approvedItems || []) {
      const field = fieldById.get(item.fieldId);
      if (!field) {
        results.push({ fieldId: item.fieldId, filled: false, skipped: true, reason: 'Field not found' });
        continue;
      }

      if (!item.approved) {
        results.push({ fieldId: field.id, filled: false, skipped: true, reason: 'Not approved by user' });
        continue;
      }

      // Re-verify security rules right before writing to DOM
      const securityCheck = Security.classifyFieldSecurity(field);
      if (securityCheck.safety === SAFETY.EXCLUDED || !field.supported) {
        results.push({
          fieldId: field.id,
          filled: false,
          blocked: true,
          reason: securityCheck.reason || 'Blocked by SmartFill security policy'
        });
        continue;
      }

      if (field.type === FIELD_TYPES.FILE || field.type === FIELD_TYPES.PASSWORD) {
        results.push({ fieldId: field.id, filled: false, blocked: true, reason: 'Control type is never automated' });
        continue;
      }

      if (item.value === undefined || item.value === null || String(item.value).trim() === '') {
        results.push({ fieldId: field.id, filled: false, skipped: true, reason: 'Empty value' });
        continue;
      }

      let outcome;
      switch (field.type) {
        case FIELD_TYPES.SELECT:
          outcome = fillNativeSelect(field, item.value);
          break;
        case FIELD_TYPES.CUSTOM_DROPDOWN:
          outcome = fillCustomDropdown(field, item.value);
          break;
        case FIELD_TYPES.RADIO:
          outcome = fillRadioGroup(field, item.value, item.approved);
          break;
        case FIELD_TYPES.CHECKBOX:
          outcome = fillCheckbox(field, item.value, item.approved);
          break;
        case FIELD_TYPES.TEXT:
        case FIELD_TYPES.EMAIL:
        case FIELD_TYPES.TEL:
        case FIELD_TYPES.NUMBER:
        case FIELD_TYPES.DATE:
        case FIELD_TYPES.TEXTAREA:
          outcome = fillTextOrInput(field, item.value);
          break;
        default:
          outcome = { filled: false, reason: `Unsupported control type: ${field.type}` };
      }

      results.push(Object.assign({ fieldId: field.id, label: field.label }, outcome));
    }

    return {
      filledCount: results.filter((r) => r.filled).length,
      skippedCount: results.filter((r) => r.skipped).length,
      blockedCount: results.filter((r) => r.blocked).length,
      results
    };
  }

  /**
   * Async fill variant that opens lazy-loaded Wooqer `.v2-pq-query-wrap` dropdowns to load options
   * before selecting an exact non-ambiguous option.
   */
  async function fillCustomDropdownAsync(field, value) {
    const syncOutcome = fillCustomDropdown(field, value);
    if (syncOutcome.filled || syncOutcome.ambiguous) {
      return syncOutcome;
    }

    const rootEl = field.element;
    const triggerEl =
      field.triggerElement ||
      (rootEl && rootEl.querySelector('.v2-pq-query-field, .dropdown-trigger, [role="combobox"]'));

    if (!rootEl || !triggerEl || typeof triggerEl.click !== 'function') {
      return syncOutcome;
    }

    triggerEl.click();

    for (let attempt = 0; attempt < 15; attempt++) {
      const liveOptions = extractLiveCustomDropdownOptions(rootEl);
      if (liveOptions.length > 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const retryOutcome = fillCustomDropdown(field, value);
    const ddPanel = rootEl.querySelector('.v2-pq-query-dropdown');
    if (ddPanel && ddPanel.style && ddPanel.style.display !== 'none') {
      ddPanel.style.display = 'none';
    }
    return retryOutcome;
  }

  async function applyApprovedAutofillAsync(fields, approvedItems) {
    const syncResult = applyApprovedAutofill(fields, approvedItems);
    const fieldById = new Map((fields || []).map((f) => [f.id, f]));
    const itemById = new Map((approvedItems || []).map((i) => [i.fieldId, i]));

    for (let i = 0; i < syncResult.results.length; i++) {
      const res = syncResult.results[i];
      if (res.filled || res.blocked || res.skipped || res.ambiguous) continue;
      const field = fieldById.get(res.fieldId);
      const item = itemById.get(res.fieldId);
      if (field && item && field.type === FIELD_TYPES.CUSTOM_DROPDOWN) {
        const asyncOutcome = await fillCustomDropdownAsync(field, item.value);
        syncResult.results[i] = Object.assign({ fieldId: field.id, label: field.label }, asyncOutcome);
      }
    }

    return {
      filledCount: syncResult.results.filter((r) => r.filled).length,
      skippedCount: syncResult.results.filter((r) => r.skipped).length,
      blockedCount: syncResult.results.filter((r) => r.blocked).length,
      results: syncResult.results
    };
  }

  return {
    setNativeControlValue,
    applyApprovedAutofill,
    applyApprovedAutofillAsync
  };
});

