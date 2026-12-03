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
  root.SmartFill.FieldDetector = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root, Constants, DomUtils, Security) {
  'use strict';

  const { FIELD_TYPES } = Constants;
  const adapters = [];

  function registerAdapter(adapter) {
    if (!adapter || !adapter.name) return;
    const existingIndex = adapters.findIndex((a) => a.name === adapter.name);
    if (existingIndex >= 0) {
      adapters[existingIndex] = adapter;
    } else {
      adapters.push(adapter);
    }
    adapters.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  }

  function getAdapters() {
    return adapters.slice();
  }

  function resolveAdapter(doc, url) {
    for (const adapter of adapters) {
      try {
        if (typeof adapter.matches === 'function' && adapter.matches(doc, url)) {
          return adapter;
        }
      } catch (_err) {
        // Ignore faulty matcher check and continue
      }
    }
    return null;
  }

  function isInsideSmartFillUi(el) {
    return Boolean(el && el.closest && el.closest('#smartfill-preview-root, [data-smartfill-ui="true"]'));
  }

  function findSectionName(el) {
    const section = el.closest('[data-section-name], [data-section], fieldset, section, .accordion-item, .wq-section');
    if (section) {
      const explicit = section.getAttribute('data-section-name');
      if (explicit) return DomUtils.normalizeWhitespace(explicit);
      const heading = section.querySelector('legend, summary, .accordion-header, .section-title, h1, h2, h3, h4');
      if (heading && !heading.contains(el)) {
        return DomUtils.normalizeWhitespace(heading.textContent);
      }
    }
    return 'General';
  }

  /**
   * Generic field scanner for standard HTML forms and fallback scanning alongside adapters.
   */
  function detectGenericFields(doc, options = {}) {
    const ownerDoc = doc || (typeof document !== 'undefined' ? document : null);
    if (!ownerDoc) return { formName: 'Unknown Form', sections: [], fields: [], errors: [] };

    const includeHidden = Boolean(options.includeHidden);
    const seenNodes = options.seenNodes || new WeakSet();
    const seenKeys = options.seenKeys || new Set();
    const fields = [];
    const errors = [];
    let counter = options.startIndex || 1;

    const controls = Array.from(
      ownerDoc.querySelectorAll('input, textarea, select')
    ).filter((el) => !isInsideSmartFillUi(el));

    // Group radio buttons & multi-checkbox groups by name
    const radioGroups = new Map();
    const checkboxGroups = new Map();

    for (const el of controls) {
      const typeAttr = (el.getAttribute('type') || '').toLowerCase();
      if (typeAttr === 'hidden' || typeAttr === 'submit' || typeAttr === 'button' || typeAttr === 'reset') {
        continue;
      }
      if (seenNodes.has(el)) continue;

      const visible = DomUtils.isElementVisible(el, ownerDoc);
      if (!includeHidden && !visible) continue;

      if (el.tagName === 'INPUT' && typeAttr === 'radio') {
        const groupName = el.getAttribute('name') || `__radio_${counter}`;
        if (!radioGroups.has(groupName)) radioGroups.set(groupName, []);
        radioGroups.get(groupName).push(el);
        continue;
      }

      if (el.tagName === 'INPUT' && typeAttr === 'checkbox') {
        const groupName = el.getAttribute('name');
        if (groupName && ownerDoc.querySelectorAll(`input[type="checkbox"][name="${DomUtils.escapeCssIdent(groupName)}"]`).length > 1) {
          if (!checkboxGroups.has(groupName)) checkboxGroups.set(groupName, []);
          checkboxGroups.get(groupName).push(el);
          continue;
        }
      }

      const fieldType = DomUtils.classifyInputElementType(el);
      const { label, description, hasRequiredAsterisk } = DomUtils.extractLabelAndDescription(el, ownerDoc);
      const sectionName = findSectionName(el);
      const domId = el.getAttribute('id') || '';
      const name = el.getAttribute('name') || '';
      const dedupKey = `${sectionName}::${fieldType}::${domId || name || label || counter}`;
      if (seenKeys.has(dedupKey)) continue;

      seenNodes.add(el);
      seenKeys.add(dedupKey);

      const optionsList = fieldType === FIELD_TYPES.SELECT ? DomUtils.extractNativeSelectOptions(el) : [];
      const currentValue =
        fieldType === FIELD_TYPES.CHECKBOX
          ? Boolean(el.checked)
          : el.value != null
            ? String(el.value)
            : '';

      fields.push(
        DomUtils.buildFieldDescriptor({
          id: `gf_${counter++}`,
          uid: dedupKey,
          element: el,
          label: label || name || domId || `Field ${counter}`,
          description,
          type: fieldType,
          inputType: typeAttr || el.tagName.toLowerCase(),
          name,
          domId,
          ariaLabel: el.getAttribute('aria-label') || '',
          autocomplete: el.getAttribute('autocomplete') || '',
          placeholder: el.getAttribute('placeholder') || '',
          required: DomUtils.isFieldRequired(el, hasRequiredAsterisk),
          visible,
          currentValue,
          options: optionsList,
          sectionName,
          detectionConfidence: label ? 0.9 : 0.72,
          sourceAdapter: 'generic'
        })
      );
    }

    // Build Radio Group descriptors
    for (const [groupName, groupEls] of radioGroups.entries()) {
      if (groupEls.every((el) => seenNodes.has(el))) continue;
      const firstEl = groupEls[0];
      const sectionName = findSectionName(firstEl);
      const dedupKey = `${sectionName}::radio::${groupName}`;
      if (seenKeys.has(dedupKey)) continue;

      groupEls.forEach((el) => seenNodes.add(el));
      seenKeys.add(dedupKey);

      const groupContainer = firstEl.closest('fieldset, .radio-group, [role="radiogroup"], .form-group, .wq-field');
      let groupLabel = '';
      if (groupContainer) {
        const legend = groupContainer.querySelector('legend, .field-label, .wq-label, label.group-label');
        if (legend) groupLabel = DomUtils.stripRequiredMarkers(legend.textContent);
      }
      if (!groupLabel) {
        groupLabel = groupName.replace(/[_-]+/g, ' ');
      }

      const optionsList = groupEls.map((el) => {
        const meta = DomUtils.extractLabelAndDescription(el, ownerDoc);
        const text = meta.label || el.value || '';
        return {
          text,
          value: el.value || text,
          normalizedText: DomUtils.normalizeForMatch(text),
          normalizedValue: DomUtils.normalizeForMatch(el.value || text),
          disabled: Boolean(el.disabled),
          element: el
        };
      });

      const checkedEl = groupEls.find((el) => el.checked);
      fields.push(
        DomUtils.buildFieldDescriptor({
          id: `gf_${counter++}`,
          uid: dedupKey,
          element: firstEl,
          groupElements: groupEls,
          label: groupLabel,
          description: '',
          type: FIELD_TYPES.RADIO,
          inputType: 'radio',
          name: groupName,
          domId: firstEl.getAttribute('id') || '',
          ariaLabel: groupContainer ? groupContainer.getAttribute('aria-label') || '' : '',
          required: groupEls.some((el) => DomUtils.isFieldRequired(el, false)),
          visible: groupEls.some((el) => DomUtils.isElementVisible(el, ownerDoc)),
          currentValue: checkedEl ? checkedEl.value : '',
          options: optionsList,
          sectionName,
          detectionConfidence: 0.88,
          sourceAdapter: 'generic'
        })
      );
    }

    // Build Checkbox Group descriptors
    for (const [groupName, groupEls] of checkboxGroups.entries()) {
      if (groupEls.every((el) => seenNodes.has(el))) continue;
      const firstEl = groupEls[0];
      const sectionName = findSectionName(firstEl);
      const dedupKey = `${sectionName}::checkbox-group::${groupName}`;
      if (seenKeys.has(dedupKey)) continue;

      groupEls.forEach((el) => seenNodes.add(el));
      seenKeys.add(dedupKey);

      const groupContainer = firstEl.closest('fieldset, .checkbox-group, [role="group"], .form-group, .wq-field');
      let groupLabel = '';
      if (groupContainer) {
        const legend = groupContainer.querySelector('legend, .field-label, .wq-label, label.group-label');
        if (legend) groupLabel = DomUtils.stripRequiredMarkers(legend.textContent);
      }

      const optionsList = groupEls.map((el) => {
        const meta = DomUtils.extractLabelAndDescription(el, ownerDoc);
        const text = meta.label || el.value || '';
        return {
          text,
          value: el.value || text,
          normalizedText: DomUtils.normalizeForMatch(text),
          normalizedValue: DomUtils.normalizeForMatch(el.value || text),
          disabled: Boolean(el.disabled),
          element: el
        };
      });

      const checkedValues = groupEls.filter((el) => el.checked).map((el) => el.value || 'on');
      fields.push(
        DomUtils.buildFieldDescriptor({
          id: `gf_${counter++}`,
          uid: dedupKey,
          element: firstEl,
          groupElements: groupEls,
          label: groupLabel || groupName.replace(/[_-]+/g, ' '),
          description: '',
          type: FIELD_TYPES.CHECKBOX,
          inputType: 'checkbox-group',
          name: groupName,
          domId: firstEl.getAttribute('id') || '',
          required: groupEls.some((el) => DomUtils.isFieldRequired(el, false)),
          visible: groupEls.some((el) => DomUtils.isElementVisible(el, ownerDoc)),
          currentValue: checkedValues,
          options: optionsList,
          sectionName,
          detectionConfidence: 0.86,
          sourceAdapter: 'generic'
        })
      );
    }

    // Check cross-origin protected iframes without probing inside them
    const currentOrigin = ownerDoc.location ? ownerDoc.location.origin : '';
    const iframes = Array.from(ownerDoc.querySelectorAll('iframe')).filter((el) => !isInsideSmartFillUi(el));
    for (const iframeEl of iframes) {
      if (Security.isProtectedCrossOriginFrame(iframeEl, currentOrigin)) {
        const src = iframeEl.getAttribute('src') || 'cross-origin-iframe';
        const dedupKey = `iframe::${src}`;
        if (!seenKeys.has(dedupKey)) {
          seenKeys.add(dedupKey);
          fields.push(
            DomUtils.buildFieldDescriptor({
              id: `gf_${counter++}`,
              uid: dedupKey,
              element: iframeEl,
              label: iframeEl.getAttribute('title') || 'Protected Cross-Origin Frame',
              type: FIELD_TYPES.DYNAMIC,
              inputType: 'iframe',
              sectionName: findSectionName(iframeEl),
              isCrossOriginIframe: true,
              detectionConfidence: 1.0,
              sourceAdapter: 'generic'
            })
          );
        }
      }
    }

    const headingEl = ownerDoc.querySelector('h1, .form-title, [data-form-title]');
    const formName = headingEl
      ? DomUtils.normalizeWhitespace(headingEl.textContent)
      : ownerDoc.title || 'Web Form';

    return {
      adapterName: 'generic',
      formName,
      sections: [],
      fields,
      errors
    };
  }

  /**
   * Unified detection pipeline: runs active platform adapter (if matched) and merges
   * with generic field detector without duplicates.
   */
  function detectForm(doc, options = {}) {
    const ownerDoc = doc || (typeof document !== 'undefined' ? document : null);
    const url = options.url || (ownerDoc && ownerDoc.location ? ownerDoc.location.href : '');
    const seenNodes = new WeakSet();
    const seenKeys = new Set();

    const activeAdapter = resolveAdapter(ownerDoc, url);
    let adapterResult = {
      adapterName: 'generic',
      formName: '',
      sections: [],
      fields: [],
      errors: []
    };

    if (activeAdapter && typeof activeAdapter.detect === 'function') {
      try {
        adapterResult = activeAdapter.detect(ownerDoc, Object.assign({}, options, { seenNodes, seenKeys })) || adapterResult;
      } catch (err) {
        adapterResult.errors = [err && err.message ? err.message : 'Adapter detection error'];
      }
    }

    // Run generic detector alongside adapter to catch any standard controls missed by adapter,
    // sharing seenNodes & seenKeys so zero duplicates are created.
    const genericResult = detectGenericFields(ownerDoc, {
      includeHidden: Boolean(options.includeHidden),
      seenNodes,
      seenKeys,
      startIndex: (adapterResult.fields ? adapterResult.fields.length : 0) + 1
    });

    const combinedFields = []
      .concat(adapterResult.fields || [])
      .concat(genericResult.fields || []);

    const formName = adapterResult.formName || genericResult.formName || 'Web Form';
    const errors = []
      .concat(adapterResult.errors || [])
      .concat(genericResult.errors || []);

    return {
      adapter: activeAdapter,
      adapterName: activeAdapter ? activeAdapter.name : 'generic',
      formName,
      sections: adapterResult.sections || [],
      fields: combinedFields,
      errors
    };
  }

  return {
    registerAdapter,
    getAdapters,
    resolveAdapter,
    detectGenericFields,
    detectForm
  };
});

