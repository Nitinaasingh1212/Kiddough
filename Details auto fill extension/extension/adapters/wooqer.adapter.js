(function (root, factory) {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('../core/constants.js')
      : root.SmartFill && root.SmartFill.Constants;
  const domUtils =
    typeof module !== 'undefined' && module.exports
      ? require('../core/dom-utils.js')
      : root.SmartFill && root.SmartFill.DomUtils;
  const fieldDetector =
    typeof module !== 'undefined' && module.exports
      ? require('../core/field-detector.js')
      : root.SmartFill && root.SmartFill.FieldDetector;

  const adapter = factory(root, constants, domUtils);
  if (fieldDetector && typeof fieldDetector.registerAdapter === 'function') {
    fieldDetector.registerAdapter(adapter);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = adapter;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.WooqerAdapter = adapter;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (_root, Constants, DomUtils) {
  'use strict';

  const { FIELD_TYPES, TARGET_DOMAINS } = Constants;

  const KNOWN_HDFC_SECTIONS = [
    'Application Type',
    'Customer Information',
    'Transaction Details',
    'Beneficiary/Bank Details',
    'Foreign Bank Charges',
    'Shipment Details',
    'Invoice Details',
    'Detail of Goods and HSN Code',
    'Exchange Rate Details',
    'Declaration',
    'Account Constitution and e-Signature',
    'HDFC Bank Privacy Policy'
  ];

  function isInsideSmartFillUi(el) {
    return Boolean(el && el.closest && el.closest('#smartfill-preview-root, [data-smartfill-ui="true"]'));
  }

  function stripHtmlTags(htmlText) {
    if (!htmlText) return '';
    return DomUtils.normalizeWhitespace(String(htmlText).replace(/<[^>]*>/g, ' '));
  }

  /**
   * Identifies Wooqer-hosted pages or Wooqer v1/v2 form DOMs without hardcoding a single template.
   */
  function matches(doc, url) {
    try {
      const targetUrl = url || (doc && doc.location ? doc.location.href : '');
      if (targetUrl) {
        const parsed = new URL(targetUrl, 'https://localhost');
        const host = parsed.hostname.toLowerCase();
        if (host === TARGET_DOMAINS.HDFC_WOOQER || host.endsWith('.wooqer.com') || host === 'wooqer.com') {
          return true;
        }
      }
    } catch (_err) {
      // Fall back to DOM signature detection
    }

    if (!doc) return false;
    return Boolean(
      doc.querySelector(
        '[data-wooqer], [data-wq-form], .wooqer-form, .wq-accordion, .wq-section, #v2PqContainer, #v2PqReportForm, .v2-pq-container, .v2-pq-section-wrap, meta[name*="wooqer" i]'
      )
    );
  }

  function detectFormName(doc) {
    if (!doc) return 'Wooqer Form';
    const titleEl = doc.querySelector(
      '.v2-pq-title, [data-form-title], .wq-form-title, .form-header h1, .form-header h2, main h1, h1'
    );
    if (titleEl && !isInsideSmartFillUi(titleEl)) {
      const text = DomUtils.normalizeWhitespace(titleEl.textContent);
      if (text) return text;
    }
    return DomUtils.normalizeWhitespace(doc.title) || 'Wooqer Form';
  }

  /**
   * Determines whether an accordion section is currently expanded without mutating the DOM.
   */
  function isSectionExpanded(sectionEl, triggerEl, bodyEl) {
    if (!sectionEl) return true;
    if (sectionEl.tagName === 'DETAILS') {
      return sectionEl.hasAttribute('open');
    }

    // Wooqer v2 questionnaire section bar holds `.v2-pq-collapsed`
    const v2Bar = sectionEl.querySelector(':scope > .v2-pq-section-bar');
    if (v2Bar) {
      return !v2Bar.classList.contains('v2-pq-collapsed');
    }

    const triggerExpanded = triggerEl ? triggerEl.getAttribute('aria-expanded') : null;
    if (triggerExpanded === 'true') return true;
    if (triggerExpanded === 'false') return false;

    const sectionExpanded = sectionEl.getAttribute('aria-expanded') || sectionEl.getAttribute('data-expanded');
    if (sectionExpanded === 'true') return true;
    if (sectionExpanded === 'false') return false;

    if (sectionEl.classList.contains('collapsed') || sectionEl.classList.contains('wq-collapsed')) {
      return false;
    }
    if (sectionEl.classList.contains('expanded') || sectionEl.classList.contains('open') || sectionEl.classList.contains('show')) {
      return true;
    }

    if (bodyEl) {
      return DomUtils.isElementVisible(bodyEl, sectionEl.ownerDocument);
    }

    return DomUtils.isElementVisible(sectionEl, sectionEl.ownerDocument);
  }

  /**
   * Detects accordion and form sections flexibly across Wooqer v1/v2 markup patterns.
   */
  function detectSections(doc) {
    if (!doc) return [];
    const candidateSelectors = [
      '.v2-pq-section-wrap',
      '[data-wq-section]',
      '[data-section]',
      '.wq-accordion-item',
      '.accordion-item',
      '.wq-section',
      '.form-section',
      'details.accordion, details[data-section], details',
      'section[aria-label], section[data-section-name]'
    ];

    const seenContainers = new Set();
    const sections = [];

    for (const selector of candidateSelectors) {
      for (const el of Array.from(doc.querySelectorAll(selector))) {
        if (isInsideSmartFillUi(el) || seenContainers.has(el)) continue;
        if (el.closest('[data-field], .wq-field, .v2-pq-question')) continue;
        seenContainers.add(el);

        const v2TitleEl = el.querySelector(':scope > .v2-pq-section-bar .v2-pq-section-name');
        const triggerEl = el.querySelector(
          'summary, [aria-expanded], .v2-pq-section-collapse-toggle, .accordion-header, .accordion-trigger, .wq-accordion-header, .section-header, h2, h3'
        );
        const bodyEl = el.querySelector(
          ':scope > .v2-pq-section-content, .accordion-body, .accordion-content, .wq-accordion-body, .section-body, .panel-body, [role="region"]'
        );

        const explicitName = el.getAttribute('data-section-name') || el.getAttribute('aria-label');
        const headingText = v2TitleEl
          ? DomUtils.normalizeWhitespace(v2TitleEl.textContent)
          : triggerEl
            ? DomUtils.normalizeWhitespace(triggerEl.textContent)
            : '';
        const title = DomUtils.normalizeWhitespace(explicitName || headingText || `Section ${sections.length + 1}`)
          .replace(/^\d+[\.\)]\s*/, '');

        const expanded = isSectionExpanded(el, triggerEl, bodyEl);
        const isKnownHdfcSection = KNOWN_HDFC_SECTIONS.some(
          (known) => DomUtils.normalizeForMatch(known) === DomUtils.normalizeForMatch(title)
        );

        sections.push({
          index: sections.length + 1,
          title,
          element: el,
          bodyElement: bodyEl || el,
          expanded,
          isKnownHdfcSection
        });
      }
    }

    return sections;
  }

  function findContainingSectionTitle(el, sections) {
    for (const section of sections) {
      if (section.element && section.element.contains(el)) {
        return section.title;
      }
    }
    if (el && el.closest && el.closest('#v2PubUserInfo, .v2-pub-userinfo')) {
      return 'Customer Contact';
    }
    const fallback = el.closest('[data-section-name], fieldset');
    if (fallback) {
      const explicit = fallback.getAttribute('data-section-name');
      if (explicit) return DomUtils.normalizeWhitespace(explicit);
      const legend = fallback.querySelector('legend, h2, h3');
      if (legend) return DomUtils.normalizeWhitespace(legend.textContent);
    }
    return 'General';
  }

  /**
   * Detects Wooqer v2 `.v2-pq-question` blocks (radios, checkboxes, short inputs, dates, textareas, query dropdowns, attachments, comments).
   */
  function detectWooqerV2Questions(doc, sections, seenNodes, seenKeys, startIndex, includeHidden) {
    const fields = [];
    let counter = startIndex;

    const questions = Array.from(doc.querySelectorAll('.v2-pq-question')).filter((el) => !isInsideSmartFillUi(el));
    for (const qEl of questions) {
      const visible = DomUtils.isElementVisible(qEl, doc);
      if (!includeHidden && !visible) continue;

      const qid = qEl.getAttribute('data-qid') || String(counter);
      const qTextEl = qEl.querySelector('.v2-pq-q-text');
      const qLabel = qTextEl ? DomUtils.normalizeWhitespace(qTextEl.textContent) : '';
      const infoEl = qEl.querySelector('.v2-pq-q-info-icon');
      const description = infoEl ? stripHtmlTags(infoEl.getAttribute('data-instructions') || infoEl.getAttribute('title')) : '';
      const required = qEl.getAttribute('data-mandatory') === 'true';
      const sectionName = findContainingSectionTitle(qEl, sections);

      // 1. Wooqer v2 Searchable Query Dropdown (.v2-pq-query-wrap)
      const queryWrap = qEl.querySelector('.v2-pq-query-wrap');
      if (queryWrap && !seenNodes.has(queryWrap)) {
        const hiddenInput = qEl.querySelector(`input[type="hidden"][name="qt${qid}"], .v2-pq-answer-area > input[type="hidden"]`);
        const searchInput = queryWrap.querySelector('.v2-pq-query-search');
        const triggerEl = queryWrap.querySelector('.v2-pq-query-field');
        const optsContainer = queryWrap.querySelector('.v2-pq-query-options');

        seenNodes.add(queryWrap);
        if (hiddenInput) seenNodes.add(hiddenInput);
        if (searchInput) seenNodes.add(searchInput);
        if (triggerEl) seenNodes.add(triggerEl);

        const optionNodes = optsContainer
          ? Array.from(optsContainer.children).filter(
              (child) => !child.classList.contains('v2-pq-query-loading') && !child.classList.contains('v2-pq-query-empty')
            )
          : [];

        const options = optionNodes.map((optEl) => {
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

        const name = queryWrap.getAttribute('data-input-name') || (hiddenInput ? hiddenInput.getAttribute('name') : '') || `qt${qid}`;
        const domId = hiddenInput ? hiddenInput.getAttribute('id') || '' : queryWrap.getAttribute('id') || '';
        const dedupKey = `${sectionName}::v2-query::${qid}::${name}`;
        if (!seenKeys.has(dedupKey)) {
          seenKeys.add(dedupKey);
          const selectedTextEl = queryWrap.querySelector('.v2-pq-query-text');
          const rawTriggerText = selectedTextEl ? DomUtils.normalizeWhitespace(selectedTextEl.textContent) : '';
          const currentValue =
            (hiddenInput && hiddenInput.value) ||
            (rawTriggerText && !/^select from list$/i.test(rawTriggerText) ? rawTriggerText : '');

          fields.push(
            DomUtils.buildFieldDescriptor({
              id: `wq_${counter++}`,
              uid: dedupKey,
              element: queryWrap,
              triggerElement: triggerEl,
              optionElements: optionNodes,
              label: qLabel || name,
              description,
              type: FIELD_TYPES.CUSTOM_DROPDOWN,
              inputType: 'v2-pq-query-dropdown',
              name,
              domId,
              placeholder: searchInput ? searchInput.getAttribute('placeholder') || '' : '',
              required,
              visible,
              currentValue,
              options,
              sectionName,
              detectionConfidence: qLabel ? 0.96 : 0.8,
              sourceAdapter: 'wooqer'
            })
          );
        }
      }

      // 2. Answer Area standard controls (radio cards, checkbox cards, text inputs, dates, textareas, selects)
      const answerArea = qEl.querySelector('.v2-pq-answer-area');
      if (answerArea) {
        const radios = Array.from(answerArea.querySelectorAll('input[type="radio"]')).filter((el) => !seenNodes.has(el));
        if (radios.length > 0) {
          radios.forEach((el) => seenNodes.add(el));
          const groupName = radios[0].getAttribute('name') || `qt${qid}`;
          const dedupKey = `${sectionName}::v2-radio::${qid}::${groupName}`;
          if (!seenKeys.has(dedupKey)) {
            seenKeys.add(dedupKey);
            const optionsList = radios.map((el) => {
              const card = el.closest('.v2-pq-answer-card, label');
              const textSpan = card ? card.querySelector('.v2-pq-answer-text') : null;
              const text = textSpan
                ? DomUtils.normalizeWhitespace(textSpan.textContent)
                : DomUtils.extractLabelAndDescription(el, doc).label || el.value || '';
              return {
                text,
                value: el.value || text,
                normalizedText: DomUtils.normalizeForMatch(text),
                normalizedValue: DomUtils.normalizeForMatch(el.value || text),
                disabled: Boolean(el.disabled),
                element: el
              };
            });
            const checkedEl = radios.find((el) => el.checked);
            fields.push(
              DomUtils.buildFieldDescriptor({
                id: `wq_${counter++}`,
                uid: dedupKey,
                element: radios[0],
                groupElements: radios,
                label: qLabel || groupName,
                description,
                type: FIELD_TYPES.RADIO,
                inputType: 'radio',
                name: groupName,
                domId: radios[0].getAttribute('id') || '',
                required,
                visible,
                currentValue: checkedEl ? checkedEl.value : '',
                options: optionsList,
                sectionName,
                detectionConfidence: qLabel ? 0.96 : 0.82,
                sourceAdapter: 'wooqer'
              })
            );
          }
        }

        const checkboxes = Array.from(answerArea.querySelectorAll('input[type="checkbox"]')).filter((el) => !seenNodes.has(el));
        if (checkboxes.length > 0) {
          checkboxes.forEach((el) => seenNodes.add(el));
          const groupName = checkboxes[0].getAttribute('name') || `qt${qid}`;
          const dedupKey = `${sectionName}::v2-checkbox::${qid}::${groupName}`;
          if (!seenKeys.has(dedupKey)) {
            seenKeys.add(dedupKey);
            const optionsList = checkboxes.map((el) => {
              const card = el.closest('.v2-pq-answer-card, label');
              const textSpan = card ? card.querySelector('.v2-pq-answer-text') : null;
              const text = textSpan
                ? DomUtils.normalizeWhitespace(textSpan.textContent)
                : DomUtils.extractLabelAndDescription(el, doc).label || el.value || '';
              return {
                text,
                value: el.value || text,
                normalizedText: DomUtils.normalizeForMatch(text),
                normalizedValue: DomUtils.normalizeForMatch(el.value || text),
                disabled: Boolean(el.disabled),
                element: el
              };
            });
            const checkedValues = checkboxes.filter((el) => el.checked).map((el) => el.value || 'on');
            fields.push(
              DomUtils.buildFieldDescriptor({
                id: `wq_${counter++}`,
                uid: dedupKey,
                element: checkboxes.length === 1 ? checkboxes[0] : checkboxes[0],
                groupElements: checkboxes.length > 1 ? checkboxes : null,
                label: qLabel || groupName,
                description,
                type: FIELD_TYPES.CHECKBOX,
                inputType: checkboxes.length > 1 ? 'checkbox-group' : 'checkbox',
                name: groupName,
                domId: checkboxes[0].getAttribute('id') || '',
                required,
                visible,
                currentValue: checkboxes.length > 1 ? checkedValues : Boolean(checkboxes[0].checked),
                options: optionsList,
                sectionName,
                detectionConfidence: qLabel ? 0.95 : 0.82,
                sourceAdapter: 'wooqer'
              })
            );
          }
        }

        const directControls = Array.from(
          answerArea.querySelectorAll('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]), textarea, select')
        ).filter((el) => !seenNodes.has(el));

        for (const el of directControls) {
          seenNodes.add(el);
          const isDateInput = el.classList.contains('v2-pq-date-input') || el.getAttribute('type') === 'date';
          const fieldType = isDateInput ? FIELD_TYPES.DATE : DomUtils.classifyInputElementType(el);
          const name = el.getAttribute('name') || `qt${qid}`;
          const domId = el.getAttribute('id') || '';
          const dedupKey = `${sectionName}::v2-${fieldType}::${qid}::${domId || name}`;
          if (seenKeys.has(dedupKey)) continue;
          seenKeys.add(dedupKey);

          const optionsList = fieldType === FIELD_TYPES.SELECT ? DomUtils.extractNativeSelectOptions(el) : [];
          fields.push(
            DomUtils.buildFieldDescriptor({
              id: `wq_${counter++}`,
              uid: dedupKey,
              element: el,
              label: qLabel || el.getAttribute('placeholder') || name,
              description,
              type: fieldType,
              inputType: isDateInput ? 'v2-pq-date' : el.getAttribute('type') || el.tagName.toLowerCase(),
              name,
              domId,
              ariaLabel: el.getAttribute('aria-label') || '',
              autocomplete: el.getAttribute('autocomplete') || '',
              placeholder: el.getAttribute('placeholder') || '',
              required,
              visible,
              currentValue: el.value != null ? String(el.value) : '',
              options: optionsList,
              sectionName,
              detectionConfidence: qLabel ? 0.96 : 0.78,
              sourceAdapter: 'wooqer'
            })
          );
        }
      }

      // 3. Per-question Attachment file input (explicitly excluded/unsupported)
      const fileInputs = Array.from(qEl.querySelectorAll('input[type="file"].v2-pq-file-input, .v2-pq-attach-section input[type="file"]'))
        .filter((el) => !seenNodes.has(el));
      for (const fileEl of fileInputs) {
        seenNodes.add(fileEl);
        const domId = fileEl.getAttribute('id') || '';
        const dedupKey = `${sectionName}::v2-file::${qid}::${domId}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);
        fields.push(
          DomUtils.buildFieldDescriptor({
            id: `wq_${counter++}`,
            uid: dedupKey,
            element: fileEl,
            label: qLabel ? `Attachment: ${qLabel}` : 'Attachment Upload',
            type: FIELD_TYPES.FILE,
            inputType: 'file',
            name: fileEl.getAttribute('name') || '',
            domId,
            required: false,
            visible,
            sectionName,
            detectionConfidence: 0.95,
            sourceAdapter: 'wooqer'
          })
        );
      }

      // 4. Optional per-question Comments box (prevent matching as primary question field)
      const commentInputs = Array.from(qEl.querySelectorAll('.v2-pq-comment-input')).filter((el) => !seenNodes.has(el));
      for (const commentEl of commentInputs) {
        seenNodes.add(commentEl);
        const name = commentEl.getAttribute('name') || `co${qid}`;
        const domId = commentEl.getAttribute('id') || '';
        const dedupKey = `${sectionName}::v2-comment::${qid}::${domId || name}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);
        fields.push(
          DomUtils.buildFieldDescriptor({
            id: `wq_${counter++}`,
            uid: dedupKey,
            element: commentEl,
            label: qLabel ? `Comments (${qLabel})` : 'Comments',
            type: FIELD_TYPES.TEXTAREA,
            inputType: 'comment',
            name,
            domId,
            placeholder: commentEl.getAttribute('placeholder') || 'Comments',
            required: false,
            visible,
            currentValue: commentEl.value != null ? String(commentEl.value) : '',
            sectionName,
            detectionConfidence: 0.9,
            sourceAdapter: 'wooqer'
          })
        );
      }
    }

    return { fields, nextIndex: counter };
  }

  /**
   * Detects custom / searchable dropdown widgets (combobox, listbox, select2, wq-dropdown).
   */
  function detectCustomDropdowns(doc, sections, seenNodes, seenKeys, startIndex) {
    const fields = [];
    let counter = startIndex;

    const dropdownContainers = Array.from(
      doc.querySelectorAll(
        '[data-custom-dropdown], .wq-dropdown, .custom-dropdown, .searchable-select, [role="combobox"]'
      )
    ).filter((el) => !isInsideSmartFillUi(el));

    for (const container of dropdownContainers) {
      if (seenNodes.has(container)) continue;

      const rootEl = container.closest('[data-custom-dropdown], .wq-dropdown, .custom-dropdown, .searchable-select') || container;
      if (seenNodes.has(rootEl)) continue;

      const visible = DomUtils.isElementVisible(rootEl, doc);
      if (!visible) continue;

      const triggerEl =
        rootEl.querySelector('[role="combobox"], .dropdown-trigger, .select-trigger, button.dropdown-toggle, input.dropdown-search') ||
        rootEl;

      const searchInput = rootEl.querySelector('input[type="search"], input.dropdown-search, input[role="combobox"], input[type="text"]');
      const hiddenInput = rootEl.querySelector('input[type="hidden"]');
      const optionNodes = Array.from(
        rootEl.querySelectorAll('[role="option"], .dropdown-option, .wq-dropdown-option, .select-option, li[data-value]')
      );

      seenNodes.add(rootEl);
      if (triggerEl) seenNodes.add(triggerEl);
      if (searchInput) seenNodes.add(searchInput);
      if (hiddenInput) seenNodes.add(hiddenInput);

      const metaTarget = searchInput || triggerEl || rootEl;
      const meta = DomUtils.extractLabelAndDescription(metaTarget, doc);
      const containerLabelEl = rootEl.closest('.form-group, .wq-field, [data-field]')
        ? rootEl.closest('.form-group, .wq-field, [data-field]').querySelector('label, .wq-label, .field-label')
        : null;

      const label =
        meta.label ||
        (containerLabelEl ? DomUtils.stripRequiredMarkers(containerLabelEl.textContent) : '') ||
        DomUtils.normalizeWhitespace(rootEl.getAttribute('data-label') || rootEl.getAttribute('aria-label') || '');

      const sectionName = findContainingSectionTitle(rootEl, sections);
      const name =
        rootEl.getAttribute('data-name') ||
        (hiddenInput ? hiddenInput.getAttribute('name') : '') ||
        (searchInput ? searchInput.getAttribute('name') : '') ||
        '';
      const domId = rootEl.getAttribute('id') || (searchInput ? searchInput.getAttribute('id') : '') || '';
      const dedupKey = `${sectionName}::custom-dropdown::${domId || name || label || counter}`;

      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      const options = optionNodes.map((optEl) => {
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

      const selectedOpt = optionNodes.find(
        (optEl) => optEl.getAttribute('aria-selected') === 'true' || optEl.classList.contains('selected')
      );
      const currentValue =
        (hiddenInput && hiddenInput.value) ||
        (selectedOpt && (selectedOpt.getAttribute('data-value') || DomUtils.normalizeWhitespace(selectedOpt.textContent))) ||
        (searchInput && searchInput.value) ||
        DomUtils.normalizeWhitespace(rootEl.getAttribute('data-value') || '');

      fields.push(
        DomUtils.buildFieldDescriptor({
          id: `wq_${counter++}`,
          uid: dedupKey,
          element: rootEl,
          triggerElement: triggerEl,
          optionElements: optionNodes,
          label: label || name || domId || `Dropdown ${counter}`,
          description: meta.description,
          type: FIELD_TYPES.CUSTOM_DROPDOWN,
          inputType: searchInput ? 'searchable-dropdown' : 'custom-dropdown',
          name,
          domId,
          ariaLabel: rootEl.getAttribute('aria-label') || (triggerEl ? triggerEl.getAttribute('aria-label') || '' : ''),
          placeholder: searchInput ? searchInput.getAttribute('placeholder') || '' : rootEl.getAttribute('data-placeholder') || '',
          required:
            rootEl.getAttribute('data-required') === 'true' ||
            rootEl.getAttribute('aria-required') === 'true' ||
            DomUtils.isFieldRequired(metaTarget, meta.hasRequiredAsterisk),
          visible: true,
          currentValue,
          options,
          sectionName,
          detectionConfidence: label ? 0.92 : 0.75,
          sourceAdapter: 'wooqer'
        })
      );
    }

    return { fields, nextIndex: counter };
  }

  /**
   * Detects non-standard dynamic controls such as signature pads and CAPTCHA widgets.
   */
  function detectSpecialExcludedWidgets(doc, sections, seenNodes, seenKeys, startIndex) {
    const fields = [];
    let counter = startIndex;

    const specialNodes = Array.from(
      doc.querySelectorAll(
        '[data-signature-pad], .signature-pad, canvas[id*="sign" i], [data-captcha], .g-recaptcha, .h-captcha, .cf-turnstile'
      )
    ).filter((el) => !isInsideSmartFillUi(el));

    for (const el of specialNodes) {
      if (seenNodes.has(el) || !DomUtils.isElementVisible(el, doc)) continue;
      seenNodes.add(el);

      const isCaptcha =
        el.hasAttribute('data-captcha') ||
        el.classList.contains('g-recaptcha') ||
        el.classList.contains('h-captcha') ||
        el.classList.contains('cf-turnstile');

      const sectionName = findContainingSectionTitle(el, sections);
      const label = isCaptcha ? 'CAPTCHA Verification' : 'Electronic Signature Pad';
      const dedupKey = `${sectionName}::special::${el.id || label}::${counter}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      fields.push(
        DomUtils.buildFieldDescriptor({
          id: `wq_${counter++}`,
          uid: dedupKey,
          element: el,
          label,
          type: FIELD_TYPES.DYNAMIC,
          inputType: isCaptcha ? 'captcha' : 'signature-pad',
          domId: el.getAttribute('id') || '',
          sectionName,
          isCaptcha,
          isSignaturePad: !isCaptcha,
          detectionConfidence: 0.98,
          sourceAdapter: 'wooqer'
        })
      );
    }

    return { fields, nextIndex: counter };
  }

  /**
   * Primary Wooqer detection entry point.
   */
  function detect(doc, options = {}) {
    const ownerDoc = doc || (typeof document !== 'undefined' ? document : null);
    if (!ownerDoc) {
      return { adapterName: 'wooqer', formName: 'Wooqer Form', sections: [], fields: [], errors: ['No document available'] };
    }

    const seenNodes = options.seenNodes || new WeakSet();
    const seenKeys = options.seenKeys || new Set();
    const includeHidden = Boolean(options.includeHidden);
    const errors = [];

    const formName = detectFormName(ownerDoc);
    const sections = detectSections(ownerDoc);
    const fields = [];
    let counter = 1;

    // 1. Detect Wooqer v2 question blocks (.v2-pq-question) first
    const v2Res = detectWooqerV2Questions(ownerDoc, sections, seenNodes, seenKeys, counter, includeHidden);
    fields.push(...v2Res.fields);
    counter = v2Res.nextIndex;

    // 2. Detect composite custom/searchable dropdowns (.wq-dropdown / [role="combobox"])
    const customDropdownRes = detectCustomDropdowns(ownerDoc, sections, seenNodes, seenKeys, counter);
    fields.push(...customDropdownRes.fields);
    counter = customDropdownRes.nextIndex;

    // 3. Detect special excluded widgets (signature pads, CAPTCHAs)
    const specialRes = detectSpecialExcludedWidgets(ownerDoc, sections, seenNodes, seenKeys, counter);
    fields.push(...specialRes.fields);
    counter = specialRes.nextIndex;

    // 4. Detect remaining standard & dynamic controls (e.g., #v2PubUserInfo Email/Phone or v1 Wooqer fields)
    const controls = Array.from(
      ownerDoc.querySelectorAll('input, textarea, select')
    ).filter((el) => !isInsideSmartFillUi(el));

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
        const groupName = el.getAttribute('name') || `__wq_radio_${counter}`;
        if (!radioGroups.has(groupName)) radioGroups.set(groupName, []);
        radioGroups.get(groupName).push(el);
        continue;
      }

      if (el.tagName === 'INPUT' && typeAttr === 'checkbox') {
        const groupName = el.getAttribute('name');
        const sameNameCount = groupName
          ? ownerDoc.querySelectorAll(`input[type="checkbox"][name="${DomUtils.escapeCssIdent(groupName)}"]`).length
          : 0;
        if (sameNameCount > 1) {
          if (!checkboxGroups.has(groupName)) checkboxGroups.set(groupName, []);
          checkboxGroups.get(groupName).push(el);
          continue;
        }
      }

      const fieldType = DomUtils.classifyInputElementType(el);
      const { label, description, hasRequiredAsterisk } = DomUtils.extractLabelAndDescription(el, ownerDoc);
      const sectionName = findContainingSectionTitle(el, sections);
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
          id: `wq_${counter++}`,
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
          detectionConfidence: label ? 0.94 : 0.74,
          sourceAdapter: 'wooqer'
        })
      );
    }

    for (const [groupName, groupEls] of radioGroups.entries()) {
      const firstEl = groupEls[0];
      const sectionName = findContainingSectionTitle(firstEl, sections);
      const dedupKey = `${sectionName}::radio::${groupName}`;
      if (seenKeys.has(dedupKey)) continue;

      groupEls.forEach((el) => seenNodes.add(el));
      seenKeys.add(dedupKey);

      const container = firstEl.closest('fieldset, .radio-group, [role="radiogroup"], .wq-field, .form-group');
      let groupLabel = '';
      if (container) {
        const titleNode = container.querySelector('legend, .wq-label, .field-label, label.group-label');
        if (titleNode) groupLabel = DomUtils.stripRequiredMarkers(titleNode.textContent);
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
          id: `wq_${counter++}`,
          uid: dedupKey,
          element: firstEl,
          groupElements: groupEls,
          label: groupLabel || groupName.replace(/[_-]+/g, ' '),
          type: FIELD_TYPES.RADIO,
          inputType: 'radio',
          name: groupName,
          domId: firstEl.getAttribute('id') || '',
          required: groupEls.some((el) => DomUtils.isFieldRequired(el, false)),
          visible: groupEls.some((el) => DomUtils.isElementVisible(el, ownerDoc)),
          currentValue: checkedEl ? checkedEl.value : '',
          options: optionsList,
          sectionName,
          detectionConfidence: 0.9,
          sourceAdapter: 'wooqer'
        })
      );
    }

    for (const [groupName, groupEls] of checkboxGroups.entries()) {
      const firstEl = groupEls[0];
      const sectionName = findContainingSectionTitle(firstEl, sections);
      const dedupKey = `${sectionName}::checkbox-group::${groupName}`;
      if (seenKeys.has(dedupKey)) continue;

      groupEls.forEach((el) => seenNodes.add(el));
      seenKeys.add(dedupKey);

      const container = firstEl.closest('fieldset, .checkbox-group, [role="group"], .wq-field, .form-group');
      let groupLabel = '';
      if (container) {
        const titleNode = container.querySelector('legend, .wq-label, .field-label, label.group-label');
        if (titleNode) groupLabel = DomUtils.stripRequiredMarkers(titleNode.textContent);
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
          id: `wq_${counter++}`,
          uid: dedupKey,
          element: firstEl,
          groupElements: groupEls,
          label: groupLabel || groupName.replace(/[_-]+/g, ' '),
          type: FIELD_TYPES.CHECKBOX,
          inputType: 'checkbox-group',
          name: groupName,
          domId: firstEl.getAttribute('id') || '',
          required: groupEls.some((el) => DomUtils.isFieldRequired(el, false)),
          visible: groupEls.some((el) => DomUtils.isElementVisible(el, ownerDoc)),
          currentValue: checkedValues,
          options: optionsList,
          sectionName,
          detectionConfidence: 0.88,
          sourceAdapter: 'wooqer'
        })
      );
    }

    return {
      adapterName: 'wooqer',
      formName,
      sections,
      fields,
      errors
    };
  }

  /**
   * Efficient debounced MutationObserver for accordion expansion & dynamically added fields.
   */
  function observe(doc, onUpdate, options = {}) {
    const ownerDoc = doc || (typeof document !== 'undefined' ? document : null);
    const win = ownerDoc && ownerDoc.defaultView ? ownerDoc.defaultView : _root;
    const ObserverCtor =
      (win && win.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    if (!ownerDoc || !ObserverCtor) {
      return { disconnect: function () {} };
    }

    const rootNode =
      options.root ||
      ownerDoc.querySelector('#v2PqContainer, #v2PqReportForm, [data-wq-form], .wooqer-form, form, main') ||
      ownerDoc.body ||
      ownerDoc.documentElement;

    const debounceMs = typeof options.debounceMs === 'number' ? options.debounceMs : 120;
    let timerId = null;

    const scheduleUpdate = () => {
      if (timerId) clearTimeout(timerId);
      timerId = setTimeout(() => {
        timerId = null;
        if (typeof onUpdate === 'function') {
          onUpdate();
        }
      }, debounceMs);
    };

    const observer = new ObserverCtor((mutations) => {
      let relevant = false;
      for (const mutation of mutations) {
        if (isInsideSmartFillUi(mutation.target)) continue;
        if (mutation.type === 'childList') {
          if (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0) {
            relevant = true;
            break;
          }
        } else if (mutation.type === 'attributes') {
          relevant = true;
          break;
        }
      }
      if (relevant) {
        scheduleUpdate();
      }
    });

    observer.observe(rootNode, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-expanded', 'open', 'hidden', 'class', 'style', 'aria-hidden', 'data-mandatory']
    });

    return {
      disconnect() {
        if (timerId) clearTimeout(timerId);
        observer.disconnect();
      }
    };
  }

  return {
    name: 'wooqer',
    priority: 100,
    KNOWN_HDFC_SECTIONS,
    matches,
    detectFormName,
    detectSections,
    detect,
    observe
  };
});
