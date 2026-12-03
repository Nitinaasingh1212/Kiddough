(function (root, factory) {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('../core/constants.js')
      : root.SmartFill && root.SmartFill.Constants;
  const api = factory(root, constants);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.PreviewUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (_root, Constants) {
  'use strict';

  const { SAFETY, CONFIDENCE, BRAND } = Constants;

  const PREVIEW_STYLES = `
    :host, .sf-overlay {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
    }
    .sf-panel {
      position: fixed;
      top: 16px;
      right: 16px;
      width: 430px;
      max-width: calc(100vw - 32px);
      max-height: calc(100vh - 32px);
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 14px;
      box-shadow: 0 20px 45px rgba(15, 23, 42, 0.22);
      z-index: 2147483647;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .sf-header {
      background: linear-gradient(135deg, #0f172a, #1e3a8a);
      color: #ffffff;
      padding: 14px 16px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
    }
    .sf-brand { font-size: 14px; font-weight: 700; margin: 0; }
    .sf-tagline { font-size: 11px; color: #cbd5e1; margin: 2px 0 0; }
    .sf-status {
      font-size: 11px;
      font-weight: 600;
      background: rgba(255,255,255,0.16);
      padding: 3px 8px;
      border-radius: 999px;
      white-space: nowrap;
    }
    .sf-meta {
      padding: 10px 16px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      font-size: 12px;
    }
    .sf-meta-row { display: flex; justify-content: space-between; margin-bottom: 4px; gap: 8px; }
    .sf-stats {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
      margin-top: 8px;
    }
    .sf-stat {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 6px 8px;
      text-align: center;
    }
    .sf-stat strong { display: block; font-size: 14px; color: #0f172a; }
    .sf-stat span { font-size: 10px; color: #475569; }
    .sf-body {
      overflow-y: auto;
      padding: 12px 16px;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .sf-field {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 10px;
      background: #ffffff;
    }
    .sf-field.sf-excluded { background: #fef2f2; border-color: #fecaca; }
    .sf-field.sf-confirm { border-color: #fde68a; background: #fffbeb; }
    .sf-field-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
    }
    .sf-field-label { font-size: 12px; font-weight: 600; color: #0f172a; }
    .sf-field-sub { font-size: 11px; color: #64748b; margin-bottom: 6px; }
    .sf-badges { display: flex; gap: 4px; flex-wrap: wrap; }
    .sf-badge {
      font-size: 10px;
      font-weight: 600;
      padding: 2px 6px;
      border-radius: 999px;
    }
    .sf-badge-high { background: #dcfce7; color: #166534; }
    .sf-badge-medium { background: #fef3c7; color: #92400e; }
    .sf-badge-low { background: #f1f5f9; color: #475569; }
    .sf-badge-confirm { background: #ffedd5; color: #9a3412; }
    .sf-badge-excluded { background: #fee2e2; color: #991b1b; }
    .sf-controls { display: flex; align-items: center; gap: 8px; }
    .sf-input {
      flex: 1;
      font-size: 12px;
      padding: 6px 8px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      color: #0f172a;
      background: #ffffff;
    }
    .sf-approve-label {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .sf-footer {
      padding: 10px 14px;
      border-top: 1px solid #e2e8f0;
      background: #f8fafc;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .sf-btn {
      font-size: 11px;
      font-weight: 600;
      padding: 7px 10px;
      border-radius: 8px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #0f172a;
      cursor: pointer;
    }
    .sf-btn-primary {
      background: #1d4ed8;
      border-color: #1d4ed8;
      color: #ffffff;
    }
    .sf-btn:hover { opacity: 0.92; }
    .sf-banner {
      font-size: 11px;
      color: #475569;
      padding: 6px 10px;
      background: #eff6ff;
      border-radius: 8px;
    }
    .sf-section-group-header {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: #1e3a8a;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      border-radius: 8px;
      padding: 6px 10px;
      margin-top: 4px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
  `;

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Builds editable preview state from detected fields, matcher output, and report.
   */
  function createPreviewState(fields, matches, report) {
    const matchMap = new Map();
    for (const m of matches || []) {
      matchMap.set(m.fieldId, m);
    }

    const items = (fields || []).map((field) => {
      const match = matchMap.get(field.id) || {
        fieldId: field.id,
        suggestedValue: null,
        confidence: CONFIDENCE.LOW,
        preApproved: false,
        requiresReview: field.safety === SAFETY.CONFIRM_REQUIRED
      };

      return {
        fieldId: field.id,
        label: field.label,
        type: field.type,
        sectionName: field.sectionName,
        safety: field.safety,
        safetyReason: field.safetyReason,
        supported: field.supported,
        options: Array.isArray(field.options) ? field.options.filter((o) => !o.isPlaceholder) : [],
        confidence: match.confidence || CONFIDENCE.LOW,
        suggestedValue: match.suggestedValue != null ? String(match.suggestedValue) : '',
        // Pre-check only SAFE + HIGH-confidence matched fields in Preview;
        // CONFIRM_REQUIRED banking/legal fields, MEDIUM/LOW matches, and EXCLUDED controls are never pre-checked.
        approved: Boolean(
          field.safety === SAFETY.SAFE &&
            match.confidence === CONFIDENCE.HIGH &&
            match.suggestedValue != null &&
            String(match.suggestedValue).trim() !== '' &&
            (match.preApproved || field.type === 'radio' || field.type === 'checkbox')
        ),
        requiresReview: Boolean(match.requiresReview || field.safety === SAFETY.CONFIRM_REQUIRED),
        reason: match.reason || ''
      };
    });

    return { report, items };
  }

  /**
   * Renders the SmartFill Preview UI into an isolated Shadow DOM (when available) or scoped container.
   */
  function mountPreview(doc, { fields, matches, report, onApproveFill, onRescan, onCancel }) {
    const ownerDoc = doc || document;
    unmountPreview(ownerDoc);

    const state = createPreviewState(fields, matches, report);
    const host = ownerDoc.createElement('div');
    host.id = 'smartfill-preview-root';
    host.setAttribute('data-smartfill-ui', 'true');

    const rootContainer =
      typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'open' }) : host;

    const styleEl = ownerDoc.createElement('style');
    styleEl.textContent = PREVIEW_STYLES;
    rootContainer.appendChild(styleEl);

    const wrapper = ownerDoc.createElement('div');
    wrapper.className = 'sf-overlay';
    rootContainer.appendChild(wrapper);

    function render() {
      const r = state.report || {};
      const matchedEntries = [];
      const remainingSectionMap = new Map();

      state.items.forEach((item, idx) => {
        const hasMatch = item.supported && item.safety !== SAFETY.EXCLUDED && String(item.suggestedValue || '').trim() !== '';
        if (hasMatch) {
          matchedEntries.push({ item, idx });
          return;
        }
        const sec = item.sectionName || 'General';
        if (!remainingSectionMap.has(sec)) remainingSectionMap.set(sec, []);
        remainingSectionMap.get(sec).push({ item, idx });
      });

      const renderCard = ({ item, idx }) => {
        const isExcluded = item.safety === SAFETY.EXCLUDED || !item.supported;
        const isConfirm = item.safety === SAFETY.CONFIRM_REQUIRED;
        const cardClass = isExcluded ? 'sf-field sf-excluded' : isConfirm ? 'sf-field sf-confirm' : 'sf-field';
        const confClass =
          item.confidence === CONFIDENCE.HIGH
            ? 'sf-badge-high'
            : item.confidence === CONFIDENCE.MEDIUM
              ? 'sf-badge-medium'
              : 'sf-badge-low';

        const securityBadge = isExcluded
          ? `<span class="sf-badge sf-badge-excluded">Excluded</span>`
          : isConfirm
            ? `<span class="sf-badge sf-badge-confirm">Confirm Required</span>`
            : '';

        const buildControlInput = () => {
          const selectableOpts = Array.isArray(item.options) ? item.options : [];
          if (selectableOpts.length > 0 && (item.type === 'radio' || item.type === 'select' || item.type === 'custom-dropdown')) {
            const curNorm = String(item.suggestedValue || '').trim().toLowerCase();
            const optsHtml = selectableOpts
              .map((opt) => {
                const label = opt.text || opt.value || '';
                const optVal = opt.text || opt.value || '';
                const isSelected =
                  curNorm !== '' &&
                  (String(opt.text || '').trim().toLowerCase() === curNorm ||
                    String(opt.value || '').trim().toLowerCase() === curNorm);
                return `<option value="${escapeHtml(optVal)}" ${isSelected ? 'selected' : ''}>${escapeHtml(label)}</option>`;
              })
              .join('');
            return `<select class="sf-input" data-sf-input="${idx}"><option value="">-- Choose option --</option>${optsHtml}</select>`;
          }
          return `<input class="sf-input" data-sf-input="${idx}" type="text" value="${escapeHtml(item.suggestedValue)}" placeholder="Enter or review value" />`;
        };

        const controlsHtml = isExcluded
          ? `<div class="sf-field-sub">${escapeHtml(item.safetyReason || 'Excluded for security')}</div>`
          : `<div class="sf-controls">
              ${buildControlInput()}
              <label class="sf-approve-label">
                <input type="checkbox" data-sf-approve="${idx}" ${item.approved ? 'checked' : ''} />
                Approve
              </label>
            </div>`;

        return `
          <div class="${cardClass}" data-sf-field-id="${escapeHtml(item.fieldId)}">
            <div class="sf-field-top">
              <span class="sf-field-label">${escapeHtml(item.label)}</span>
              <div class="sf-badges">
                <span class="sf-badge ${confClass}">${escapeHtml(item.confidence)}</span>
                ${securityBadge}
              </div>
            </div>
            <div class="sf-field-sub">${escapeHtml(item.sectionName)} • ${escapeHtml(item.type)}</div>
            ${controlsHtml}
          </div>
        `;
      };

      const matchedHtml =
        matchedEntries.length > 0
          ? `
            <div class="sf-section-group-header" style="background:#dcfce7;border-color:#86efac;color:#166534;" data-sf-section="Matched From Your Profile">
              <span>Matched From Your Profile (${matchedEntries.length})</span>
              <button type="button" class="sf-btn" style="padding:3px 8px;font-size:10px;" data-sf-approve-matched-top>Approve All Matched</button>
            </div>
            ${matchedEntries.map(renderCard).join('')}
          `
          : '';

      const remainingHtml = Array.from(remainingSectionMap.entries())
        .map(([sectionName, entries]) => `
          <div class="sf-section-group-header" data-sf-section="${escapeHtml(sectionName)}">
            <span>${escapeHtml(sectionName)}</span>
            <span>${entries.length} field(s)</span>
          </div>
          ${entries.map(renderCard).join('')}
        `)
        .join('');

      const itemsHtml = matchedHtml + remainingHtml;

      wrapper.innerHTML = `
        <div class="sf-panel" role="dialog" aria-label="SmartFill Preview">
          <div class="sf-header">
            <div>
              <h2 class="sf-brand">${escapeHtml(BRAND.shortName)} Preview</h2>
              <p class="sf-tagline">${escapeHtml(BRAND.tagline)}</p>
            </div>
            <span class="sf-status" data-sf-status>${escapeHtml(r.status || 'Detected')}</span>
          </div>
          <div class="sf-meta">
            <div class="sf-meta-row"><strong>Website:</strong> <span data-sf-hostname>${escapeHtml(r.hostname || '')}</span></div>
            <div class="sf-meta-row"><strong>Form:</strong> <span data-sf-formname>${escapeHtml(r.formName || '')}</span></div>
            <div class="sf-stats">
              <div class="sf-stat"><strong data-sf-total>${r.totalDetected ?? 0}</strong><span>Detected</span></div>
              <div class="sf-stat"><strong data-sf-supported>${r.supportedCount ?? 0}</strong><span>Supported</span></div>
              <div class="sf-stat"><strong data-sf-unsupported>${r.unsupportedCount ?? 0}</strong><span>Unsupported</span></div>
              <div class="sf-stat"><strong data-sf-high>${r.highConfidenceCount ?? 0}</strong><span>High Match</span></div>
              <div class="sf-stat"><strong data-sf-review>${r.manualReviewCount ?? 0}</strong><span>Manual Review</span></div>
              <div class="sf-stat"><strong data-sf-excluded>${r.sensitiveExcludedCount ?? 0}</strong><span>Excluded</span></div>
            </div>
          </div>
          <div class="sf-body">
            <div class="sf-banner">SmartFill never auto-submits forms, never expands collapsed sections automatically, and never autofills excluded credentials.</div>
            ${r.collapsedSections > 0 ? `<div class="sf-banner" style="background:#fef3c7;color:#92400e;"><strong>${r.collapsedSections} section(s)</strong> are currently collapsed on the page — SmartFill detected all fields without altering your form layout.</div>` : ''}
            ${itemsHtml || '<div class="sf-field-sub">No form fields detected. Click Rescan.</div>'}
          </div>
          <div class="sf-footer">
            <div>
              <button type="button" class="sf-btn" data-sf-rescan>Rescan</button>
              <button type="button" class="sf-btn" data-sf-approve-matched>Approve Matched</button>
              <button type="button" class="sf-btn" data-sf-cancel>Cancel</button>
            </div>
            <button type="button" class="sf-btn sf-btn-primary" data-sf-fill>Fill Approved Fields</button>
          </div>
        </div>
      `;

      wrapper.querySelectorAll('[data-sf-input]').forEach((inputEl) => {
        const updateVal = (e) => {
          const idx = Number(e.target.getAttribute('data-sf-input'));
          if (state.items[idx]) {
            state.items[idx].suggestedValue = e.target.value;
          }
        };
        inputEl.addEventListener('input', updateVal);
        inputEl.addEventListener('change', updateVal);
      });

      wrapper.querySelectorAll('[data-sf-approve]').forEach((cbEl) => {
        cbEl.addEventListener('change', (e) => {
          const idx = Number(e.target.getAttribute('data-sf-approve'));
          if (state.items[idx]) {
            state.items[idx].approved = Boolean(e.target.checked);
          }
        });
      });

      const fillBtn = wrapper.querySelector('[data-sf-fill]');
      if (fillBtn) {
        fillBtn.addEventListener('click', () => {
          if (typeof onApproveFill === 'function') {
            const approvedPayload = state.items.map((item) => ({
              fieldId: item.fieldId,
              value: item.suggestedValue,
              approved: item.approved
            }));
            onApproveFill(approvedPayload);
          }
        });
      }

      const approveAllMatchedHandler = () => {
        state.items.forEach((item) => {
          if (item.supported && item.safety !== SAFETY.EXCLUDED && String(item.suggestedValue || '').trim() !== '') {
            item.approved = true;
          }
        });
        render();
      };

      const approveMatchedBtn = wrapper.querySelector('[data-sf-approve-matched]');
      if (approveMatchedBtn) {
        approveMatchedBtn.addEventListener('click', approveAllMatchedHandler);
      }

      const approveMatchedTopBtn = wrapper.querySelector('[data-sf-approve-matched-top]');
      if (approveMatchedTopBtn) {
        approveMatchedTopBtn.addEventListener('click', approveAllMatchedHandler);
      }

      const rescanBtn = wrapper.querySelector('[data-sf-rescan]');
      if (rescanBtn) {
        rescanBtn.addEventListener('click', () => {
          if (typeof onRescan === 'function') onRescan();
        });
      }

      const cancelBtn = wrapper.querySelector('[data-sf-cancel]');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          unmountPreview(ownerDoc);
          if (typeof onCancel === 'function') onCancel();
        });
      }
    }

    render();
    (ownerDoc.body || ownerDoc.documentElement).appendChild(host);

    return {
      host,
      root: rootContainer,
      state,
      unmount: () => unmountPreview(ownerDoc),
      update: (next) => {
        const updated = createPreviewState(next.fields, next.matches, next.report);
        state.report = updated.report;
        state.items = updated.items;
        render();
      }
    };
  }

  function unmountPreview(doc) {
    const ownerDoc = doc || (typeof document !== 'undefined' ? document : null);
    if (!ownerDoc) return;
    const existing = ownerDoc.getElementById('smartfill-preview-root');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  }

  return {
    createPreviewState,
    mountPreview,
    unmountPreview
  };
});

