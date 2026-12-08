(function (root, factory) {
  const constants =
    typeof module !== 'undefined' && module.exports
      ? require('../core/constants.js')
      : root.SmartFill && root.SmartFill.Constants;
  const security =
    typeof module !== 'undefined' && module.exports
      ? require('../core/security.js')
      : root.SmartFill && root.SmartFill.Security;
  const storage =
    typeof module !== 'undefined' && module.exports
      ? require('../core/storage.js')
      : root.SmartFill && root.SmartFill.Storage;
  const remoteSync =
    typeof module !== 'undefined' && module.exports
      ? require('../core/remote-sync.js')
      : root.SmartFill && root.SmartFill.RemoteSync;

  const api = factory(root, constants, security, storage, remoteSync);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.Dashboard = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root, Constants, Security, Storage, RemoteSync) {
  'use strict';

  const { ADAPTER_STATUS } = Constants;

  const PROFILE_FIELD_LABELS = {
    applicantName: 'Applicant Name',
    companyName: 'Company / Entity Name',
    contactPerson: 'Contact Person',
    email: 'Email Address',
    phone: 'Telephone Number',
    mobile: 'Mobile Number',
    addressLine1: 'Address Line 1',
    addressLine2: 'Address Line 2',
    city: 'City',
    state: 'State / Province',
    postalCode: 'Postal / PIN Code',
    country: 'Country',
    customerId: 'Customer ID / CIF',
    panNumber: 'PAN Number',
    gstin: 'GSTIN',
    iecCode: 'IEC Code',
    adCode: 'AD Code',
    accountNumber: 'Debit Account Number',
    accountType: 'Account Type',
    accountConstitution: 'Account Constitution',
    applicationType: 'Application Type',
    underlyingImport: 'Underlying Import (Goods / Service)',
    typeOfGoods: 'Type of Goods (Raw Material / Capital Goods)',
    tradeDeskName: 'Trade Desk Name',
    purposeCode: 'RBI Purpose Code',
    beneficiaryName: 'Beneficiary Name',
    beneficiaryAddress: 'Beneficiary Address',
    beneficiaryCountry: 'Beneficiary Country',
    beneficiaryBankName: 'Beneficiary Bank Name',
    beneficiaryBankAddress: 'Beneficiary Bank Address',
    swiftCode: 'SWIFT / BIC Code',
    abaRoutingCode: 'ABA / Routing / Sort Code',
    beneficiaryAccountNumber: 'Beneficiary Account / IBAN',
    correspondentBankName: 'Correspondent Bank Name',
    correspondentSwiftCode: 'Correspondent SWIFT Code',
    foreignBankCharges: 'Foreign Bank Charges (OUR/BEN/SHA)',
    currency: 'Currency',
    remittanceAmount: 'Remittance Amount',
    remittanceAmountWords: 'Remittance Amount (In Words)',
    shippingCompany: 'Shipping Company / Airlines',
    portOfLoading: 'Port of Loading',
    portOfDischarge: 'Port of Discharge',
    countryOfOrigin: 'Country of Origin',
    modeOfShipment: 'Mode of Shipment',
    transportDocNumber: 'Bill of Lading / AWB No',
    shipmentDate: 'Shipment Date',
    invoiceNumber: 'Invoice Number',
    invoiceDate: 'Invoice Date',
    invoiceAmount: 'Invoice Amount',
    incoterms: 'Incoterms',
    goodsDescription: 'Description of Goods',
    hsnCode: 'HSN Code',
    quantity: 'Quantity',
    unit: 'Unit of Measurement',
    exchangeRate: 'Exchange Rate',
    forwardContractNumber: 'Forward Contract Number'
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getStatusClass(status) {
    if (status === ADAPTER_STATUS.COMPATIBLE) return 'status-compatible';
    if (status === ADAPTER_STATUS.PARTIALLY_COMPATIBLE) return 'status-partial';
    if (status === ADAPTER_STATUS.TESTING_REQUIRED) return 'status-testing';
    return 'status-unsupported';
  }

  function renderReportsSummaryHtml(reports) {
    const list = reports || [];
    const totalSites = list.length;
    const totalFields = list.reduce((sum, r) => sum + (r.totalDetected || 0), 0);
    const totalSupported = list.reduce((sum, r) => sum + (r.supportedCount || 0), 0);
    const totalExcluded = list.reduce((sum, r) => sum + (r.sensitiveExcludedCount || 0), 0);

    return `
      <div class="summary-card"><strong>${totalSites}</strong><span>Scanned Forms</span></div>
      <div class="summary-card"><strong>${totalFields}</strong><span>Total Detected Fields</span></div>
      <div class="summary-card"><strong>${totalSupported}</strong><span>Supported Fields</span></div>
      <div class="summary-card"><strong>${totalExcluded}</strong><span>Sensitive Fields Excluded</span></div>
    `;
  }

  function renderReportsTableRowsHtml(reports) {
    const list = reports || [];
    if (list.length === 0) {
      return `<tr><td colspan="9" class="muted">No compatibility reports recorded yet. Open a form and run SmartFill Scan to record a report.</td></tr>`;
    }

    return list
      .map((r) => {
        const errorText = r.errors && r.errors.length > 0 ? r.errors.join('; ') : 'None';
        const statusClass = getStatusClass(r.status);
        return `
          <tr>
            <td><strong>${escapeHtml(r.hostname)}</strong></td>
            <td>${escapeHtml(r.formName)}</td>
            <td>${escapeHtml(r.totalDetected)}</td>
            <td>${escapeHtml(r.supportedCount)}</td>
            <td>${escapeHtml(r.unsupportedCount)}</td>
            <td>${escapeHtml(r.sensitiveExcludedCount)}</td>
            <td>${escapeHtml(errorText)}</td>
            <td>${escapeHtml(r.averageConfidence)}</td>
            <td><span class="status-pill ${statusClass}">${escapeHtml(r.status)}</span></td>
          </tr>
        `;
      })
      .join('');
  }

  function initDashboard(doc) {
    const ownerDoc = doc || (typeof document !== 'undefined' ? document : null);
    if (!ownerDoc) return;

    // Website mode only: add the Database Sync tab so the user can enter the API token once.
    const isHostedWeb = Boolean(hostedApiUrl());
    const syncTemplate = ownerDoc.getElementById('sync-panel-template');
    const tabNav = ownerDoc.querySelector('.tabs');
    const mainEl = ownerDoc.querySelector('main');
    if (isHostedWeb && syncTemplate && tabNav && mainEl && !ownerDoc.getElementById('tab-sync')) {
      mainEl.appendChild(syncTemplate.content.cloneNode(true));
      const syncTabBtn = ownerDoc.createElement('button');
      syncTabBtn.className = 'tab';
      syncTabBtn.type = 'button';
      syncTabBtn.setAttribute('data-tab', 'sync');
      syncTabBtn.textContent = 'Database Sync';
      tabNav.appendChild(syncTabBtn);
    }

    const tabs = ownerDoc.querySelectorAll('.tab');
    const panels = ownerDoc.querySelectorAll('.tab-panel');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((t) => t.classList.remove('active'));
        panels.forEach((p) => p.classList.remove('active'));
        tab.classList.add('active');
        const target = ownerDoc.getElementById(`tab-${tab.getAttribute('data-tab')}`);
        if (target) target.classList.add('active');
      });
    });

    const summaryEl = ownerDoc.getElementById('report-summary-cards');
    const tbodyEl = ownerDoc.getElementById('reports-tbody');
    const profileFormEl = ownerDoc.getElementById('profile-form');
    const profileSelectorEl = ownerDoc.getElementById('profile-selector');
    const profileNameInputEl = ownerDoc.getElementById('profile-name-input');
    const newProfileBtn = ownerDoc.getElementById('btn-new-profile');
    const deleteProfileBtn = ownerDoc.getElementById('btn-delete-profile');
    const restoreDefaultsBtn = ownerDoc.getElementById('btn-restore-defaults');
    const newDetailLabelEl = ownerDoc.getElementById('new-detail-label');
    const newDetailValueEl = ownerDoc.getElementById('new-detail-value');
    const addDetailBtn = ownerDoc.getElementById('btn-add-detail');
    const customFieldsListEl = ownerDoc.getElementById('custom-fields-list');
    const toastEl = ownerDoc.getElementById('profile-toast');
    const dbStatusBadgeEl = ownerDoc.getElementById('db-status-badge');
    const excludedListEl = ownerDoc.getElementById('excluded-rules-list');
    const confirmListEl = ownerDoc.getElementById('confirm-rules-list');

    let currentCustomFields = [];
    let currentHiddenFields = [];
    let currentFieldLabels = {};
    let userHasEdited = false;

    function canUseLiveDbBridge() {
      const isNodeRuntime = typeof process !== 'undefined' && process.versions && process.versions.node;
      return !isNodeRuntime && typeof RemoteSync !== 'undefined' && RemoteSync !== null;
    }

    function updateDbBadge(connected, label) {
      if (!dbStatusBadgeEl) return;
      dbStatusBadgeEl.className = `status-pill ${connected ? 'status-compatible' : 'status-partial'}`;
      dbStatusBadgeEl.textContent = label || (connected ? 'Hostinger DB: Connected' : 'Local Storage Only');
    }

    function showBannerToast(targetEl, message, isError = false) {
      if (!targetEl) return;
      targetEl.textContent = message;
      targetEl.classList.toggle('toast-error', Boolean(isError));
      targetEl.hidden = false;
      setTimeout(() => {
        targetEl.hidden = true;
      }, 3500);
    }

    function showToast(message, isError = false) {
      showBannerToast(toastEl, message, isError);
    }

    async function syncFromHostingerDb() {
      if (!canUseLiveDbBridge()) {
        updateDbBadge(false, 'Local Storage');
        return;
      }
      const cfg = await Storage.getSyncConfig();
      const health = await RemoteSync.testConnection(cfg);
      updateSyncBadge(health.ok, health.ok ? 'Connected' : health.error);
      if (!health.ok) {
        updateDbBadge(false, cfg.apiToken ? 'DB Offline (Local Cache)' : 'DB: Token needed (Database Sync tab)');
        return;
      }
      const pullRes = await RemoteSync.pullAll(cfg);
      updateDbBadge(true, 'Hostinger DB: Connected');
      if (!userHasEdited && pullRes.ok && (pullRes.pulledProfiles > 0 || pullRes.pulledReports > 0)) {
        await loadProfile();
        await loadReports();
      }
    }

    async function loadReports() {
      const reports = await Storage.getCompatibilityReports();
      if (summaryEl) summaryEl.innerHTML = renderReportsSummaryHtml(reports);
      if (tbodyEl) tbodyEl.innerHTML = renderReportsTableRowsHtml(reports);
    }

    function renderCustomFields() {
      if (!customFieldsListEl) return;
      if (currentCustomFields.length === 0) {
        customFieldsListEl.innerHTML = '<p class="muted">No custom details added yet.</p>';
        return;
      }

      customFieldsListEl.innerHTML = currentCustomFields
        .map((cf, index) => `
          <div class="custom-detail-row" data-cf-index="${index}">
            <input type="text" data-cf-label="${index}" value="${escapeHtml(cf.label)}" placeholder="Detail label" />
            <input type="text" data-cf-value="${index}" value="${escapeHtml(cf.value)}" placeholder="Detail value" />
            <button type="button" class="btn btn-danger" data-cf-delete="${index}">Delete</button>
          </div>
        `)
        .join('');

      customFieldsListEl.querySelectorAll('[data-cf-label]').forEach((input) => {
        input.addEventListener('input', (e) => {
          const idx = Number(e.target.getAttribute('data-cf-label'));
          if (currentCustomFields[idx]) currentCustomFields[idx].label = e.target.value;
        });
      });

      customFieldsListEl.querySelectorAll('[data-cf-value]').forEach((input) => {
        input.addEventListener('input', (e) => {
          const idx = Number(e.target.getAttribute('data-cf-value'));
          if (currentCustomFields[idx]) currentCustomFields[idx].value = e.target.value;
        });
      });

      customFieldsListEl.querySelectorAll('[data-cf-delete]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          const idx = Number(e.target.getAttribute('data-cf-delete'));
          currentCustomFields.splice(idx, 1);
          renderCustomFields();
          await persistCurrentProfile('Custom detail deleted.');
        });
      });
    }

    function collectProfileFormValues() {
      const nextProfile = {};
      if (profileFormEl) {
        profileFormEl.querySelectorAll('input[name]').forEach((input) => {
          nextProfile[input.name] = input.value;
        });
        profileFormEl.querySelectorAll('[data-label-key]').forEach((labelInput) => {
          const key = labelInput.getAttribute('data-label-key');
          const defaultLabel = PROFILE_FIELD_LABELS[key] || key;
          const edited = String(labelInput.value || '').trim();
          if (edited && edited !== defaultLabel) {
            currentFieldLabels[key] = edited;
          } else {
            delete currentFieldLabels[key];
          }
        });
      }
      for (const hiddenKey of currentHiddenFields) {
        nextProfile[hiddenKey] = '';
      }
      nextProfile.hiddenFields = currentHiddenFields.slice();
      nextProfile.fieldLabels = Object.assign({}, currentFieldLabels);
      nextProfile.customFields = currentCustomFields.map((cf) => ({
        id: cf.id,
        label: String(cf.label || '').trim(),
        value: String(cf.value || '').trim()
      }));
      return nextProfile;
    }

    async function persistCurrentProfile(successMsg) {
      const nextProfile = collectProfileFormValues();
      const profileName = profileNameInputEl ? profileNameInputEl.value : '';
      const result = await Storage.saveProfile(nextProfile, profileName);
      if (result.strippedKeys && result.strippedKeys.length > 0) {
        await loadProfile();
        showToast(`Blocked sensitive keys (${result.strippedKeys.join(', ')}); remaining details saved.`, true);
        return;
      }
      await loadProfileToolbarOnly();
      if (canUseLiveDbBridge()) {
        const syncCfg = await Storage.getSyncConfig();
        const syncRes = await RemoteSync.pushAll(syncCfg);
        if (syncRes.ok) {
          updateDbBadge(true, 'Hostinger DB: Connected');
          showToast((successMsg || 'Profile saved.') + ' Synced to Hostinger DB.');
          return;
        }
        updateDbBadge(false, 'DB Offline (Local Cache)');
      }
      showToast(successMsg || 'Profile saved locally.');
    }

    async function loadProfileToolbarOnly() {
      if (typeof Storage.getProfilesState !== 'function') return;
      const state = await Storage.getProfilesState();
      if (profileSelectorEl) {
        profileSelectorEl.innerHTML = state.profiles
          .map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === state.activeProfileId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
          .join('');
      }
      const active = state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0];
      if (profileNameInputEl && active) {
        profileNameInputEl.value = active.name;
      }
    }

    async function loadProfile() {
      await loadProfileToolbarOnly();
      const profile = await Storage.getProfile();
      currentHiddenFields = Array.isArray(profile.hiddenFields) ? profile.hiddenFields.slice() : [];
      currentFieldLabels = profile.fieldLabels && typeof profile.fieldLabels === 'object' ? Object.assign({}, profile.fieldLabels) : {};
      currentCustomFields = Array.isArray(profile.customFields)
        ? profile.customFields.map((cf) => ({ id: cf.id, label: cf.label, value: cf.value }))
        : [];

      const hiddenSet = new Set(currentHiddenFields);

      if (profileFormEl) {
        const visibleKeys = Object.keys(Storage.DEFAULT_PROFILE).filter(
          (key) => key !== 'customFields' && key !== 'hiddenFields' && key !== 'fieldLabels' && !hiddenSet.has(key)
        );

        profileFormEl.innerHTML =
          visibleKeys.length === 0
            ? '<p class="muted">All default fields are hidden. Click <strong>Restore Default Fields</strong> or add new fields above.</p>'
            : visibleKeys
                .map((key) => {
                  const label = currentFieldLabels[key] || PROFILE_FIELD_LABELS[key] || key;
                  const val = profile[key] || '';
                  return `
                    <div class="field-control" data-field-card="${escapeHtml(key)}">
                      <div class="field-card-top">
                        <input class="field-label-input" data-label-key="${escapeHtml(key)}" type="text" value="${escapeHtml(label)}" aria-label="Edit field label" />
                        <div class="field-card-actions">
                          <button type="button" class="btn-mini" data-clear-field="pf-${escapeHtml(key)}" title="Clear value">Clear</button>
                          <button type="button" class="btn-mini btn-mini-danger" data-delete-field="${escapeHtml(key)}" title="Delete field">Delete</button>
                        </div>
                      </div>
                      <input id="pf-${escapeHtml(key)}" name="${escapeHtml(key)}" type="text" value="${escapeHtml(val)}" placeholder="Enter value" />
                    </div>
                  `;
                })
                .join('');

        profileFormEl.querySelectorAll('[data-clear-field]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const target = ownerDoc.getElementById(btn.getAttribute('data-clear-field'));
            if (target) {
              target.value = '';
              target.focus();
            }
          });
        });

        profileFormEl.querySelectorAll('[data-delete-field]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const key = btn.getAttribute('data-delete-field');
            if (!currentHiddenFields.includes(key)) {
              currentHiddenFields.push(key);
            }
            const input = ownerDoc.getElementById(`pf-${key}`);
            if (input) input.value = '';
            const card = profileFormEl.querySelector(`[data-field-card="${key}"]`);
            if (card) card.remove();
            await persistCurrentProfile(`Deleted "${currentFieldLabels[key] || PROFILE_FIELD_LABELS[key] || key}".`);
            if (profileFormEl.querySelectorAll('[data-field-card]').length === 0) {
              await loadProfile();
            }
          });
        });
      }

      renderCustomFields();
    }

    function loadSecurityRules() {
      if (excludedListEl) {
        excludedListEl.innerHTML = Security.EXCLUDED_PATTERNS.map((r) => `<li>${escapeHtml(r.reason)}</li>`).join('');
      }
      if (confirmListEl) {
        confirmListEl.innerHTML = Security.CONFIRM_REQUIRED_PATTERNS.map((r) => `<li>${escapeHtml(r.category)}</li>`).join('');
      }
    }

    async function pushCurrentStateSilently() {
      if (!canUseLiveDbBridge()) return;
      const syncCfg = await Storage.getSyncConfig();
      const syncRes = await RemoteSync.pushAll(syncCfg);
      updateDbBadge(syncRes.ok, syncRes.ok ? 'Hostinger DB: Connected' : 'DB Offline (Local Cache)');
    }

    if (profileSelectorEl) {
      profileSelectorEl.addEventListener('change', async (e) => {
        await Storage.setActiveProfile(e.target.value);
        await loadProfile();
        await pushCurrentStateSilently();
      });
    }

    if (newProfileBtn) {
      newProfileBtn.addEventListener('click', async () => {
        const state = await Storage.getProfilesState();
        const nextName = `Profile ${state.profiles.length + 1}`;
        await Storage.createProfile(nextName, {});
        await loadProfile();
        await pushCurrentStateSilently();
        showToast(`Created "${nextName}".`);
      });
    }

    if (deleteProfileBtn) {
      deleteProfileBtn.addEventListener('click', async () => {
        const state = await Storage.getProfilesState();
        const active = state.profiles.find((p) => p.id === state.activeProfileId);
        await Storage.deleteProfile(state.activeProfileId);
        await loadProfile();
        await pushCurrentStateSilently();
        showToast(
          state.profiles.length <= 1
            ? 'Reset default profile.'
            : `Deleted "${active ? active.name : 'profile'}".`
        );
      });
    }

    if (addDetailBtn) {
      addDetailBtn.addEventListener('click', async () => {
        userHasEdited = true;
        const label = newDetailLabelEl ? newDetailLabelEl.value.trim() : '';
        const value = newDetailValueEl ? newDetailValueEl.value.trim() : '';
        if (!label) {
          showToast('Please enter a detail label first.', true);
          return;
        }
        if (Security.isForbiddenCredentialName && Security.isForbiddenCredentialName(label)) {
          showToast(`"${label}" is excluded by banking security rules and cannot be saved.`, true);
          return;
        }
        currentCustomFields.push({
          id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          label,
          value
        });
        if (newDetailLabelEl) newDetailLabelEl.value = '';
        if (newDetailValueEl) newDetailValueEl.value = '';
        renderCustomFields();
        await persistCurrentProfile(`Added "${label}".`);
      });
    }

    if (restoreDefaultsBtn) {
      restoreDefaultsBtn.addEventListener('click', async () => {
        currentHiddenFields = [];
        const nextProfile = collectProfileFormValues();
        nextProfile.hiddenFields = [];
        await Storage.saveProfile(nextProfile, profileNameInputEl ? profileNameInputEl.value : '');
        await loadProfile();
        showToast('All default fields restored.');
      });
    }

    const saveBtn = ownerDoc.getElementById('btn-save-profile');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        userHasEdited = true;
        return persistCurrentProfile('Profile saved locally.');
      });
    }

    const clearProfileBtn = ownerDoc.getElementById('btn-clear-profile');
    if (clearProfileBtn) {
      clearProfileBtn.addEventListener('click', async () => {
        await Storage.clearProfile();
        await loadProfile();
        showToast('All fields cleared.');
      });
    }

    const refreshReportsBtn = ownerDoc.getElementById('btn-refresh-reports');
    if (refreshReportsBtn) {
      refreshReportsBtn.addEventListener('click', loadReports);
    }

    const clearReportsBtn = ownerDoc.getElementById('btn-clear-reports');
    if (clearReportsBtn) {
      clearReportsBtn.addEventListener('click', async () => {
        await Storage.clearCompatibilityReports();
        await loadReports();
      });
    }

    const exportBtn = ownerDoc.getElementById('btn-export-reports');
    if (exportBtn) {
      exportBtn.addEventListener('click', async () => {
        const reports = await Storage.getCompatibilityReports();
        const blob = new Blob([JSON.stringify(reports, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = ownerDoc.createElement('a');
        link.href = url;
        link.download = 'smartfill-compatibility-reports.json';
        link.click();
        URL.revokeObjectURL(url);
      });
    }

    // ---------- Database Sync tab ----------
    const syncForm = ownerDoc.getElementById('sync-form');
    const syncUrlEl = ownerDoc.getElementById('sync-api-url');
    const syncTokenEl = ownerDoc.getElementById('sync-api-token');
    const syncLastEl = ownerDoc.getElementById('sync-last');
    const syncToastEl = ownerDoc.getElementById('sync-toast');
    const syncBadgeEl = ownerDoc.getElementById('sync-status-badge');

    function updateSyncBadge(connected, label) {
      if (!syncBadgeEl) return;
      syncBadgeEl.className = `status-pill ${connected ? 'status-compatible' : 'status-partial'}`;
      syncBadgeEl.textContent = connected ? 'Connected' : label || 'Not connected';
    }

    function isLocalApiUrl(url) {
      try {
        const host = new URL(url).hostname;
        return host === '127.0.0.1' || host === 'localhost';
      } catch (_err) {
        return true;
      }
    }

    // When the dashboard is served by the sync server itself (website), the API is on the same origin.
    function hostedApiUrl() {
      const loc = root.location;
      if (!loc || (loc.protocol !== 'https:' && loc.protocol !== 'http:')) return '';
      if (loc.hostname === '127.0.0.1' || loc.hostname === 'localhost') return '';
      return `${loc.origin}/api/sync`;
    }

    async function prepareSyncConfig() {
      if (!canUseLiveDbBridge()) return;
      const cfg = await Storage.getSyncConfig();
      const hosted = hostedApiUrl();
      if (hosted && (!cfg.apiUrl || isLocalApiUrl(cfg.apiUrl))) {
        await Storage.saveSyncConfig({ apiUrl: hosted });
      }
      await fillSyncForm();
      if (isHostedWeb && !cfg.apiToken) {
        const syncTab = ownerDoc.querySelector('.tab[data-tab="sync"]');
        if (syncTab) syncTab.click();
        showBannerToast(syncToastEl, 'Enter your API token to load your saved profiles from the database.');
      }
    }

    async function fillSyncForm() {
      const cfg = await Storage.getSyncConfig();
      if (syncUrlEl) syncUrlEl.value = cfg.apiUrl || '';
      if (syncTokenEl) syncTokenEl.value = cfg.apiToken || '';
      if (syncLastEl) syncLastEl.textContent = cfg.lastSyncedAt ? `Last synced: ${new Date(cfg.lastSyncedAt).toLocaleString()}` : 'Not synced yet.';
    }

    function readSyncForm() {
      return {
        apiUrl: syncUrlEl ? syncUrlEl.value.trim() : '',
        apiToken: syncTokenEl ? syncTokenEl.value.trim() : ''
      };
    }

    async function runSyncAction(action) {
      if (!canUseLiveDbBridge()) return;
      const formCfg = readSyncForm();
      const checked = RemoteSync.validateSyncConfig(formCfg);
      if (!checked.valid) {
        updateSyncBadge(false, 'Not connected');
        showBannerToast(syncToastEl, checked.error, true);
        return;
      }
      const cfg = Object.assign(await Storage.getSyncConfig(), formCfg);

      const health = await RemoteSync.testConnection(cfg);
      updateSyncBadge(health.ok, health.ok ? 'Connected' : 'Not connected');
      updateDbBadge(health.ok, health.ok ? 'Hostinger DB: Connected' : 'DB Offline (Local Cache)');
      if (!health.ok) {
        showBannerToast(syncToastEl, `Connection failed: ${health.error}`, true);
        return;
      }

      if (action === 'test') {
        showBannerToast(syncToastEl, `Connected: ${health.database}`);
        return;
      }

      await Storage.saveSyncConfig(formCfg);
      if (action === 'push') {
        const res = await RemoteSync.pushAll(cfg);
        showBannerToast(syncToastEl, res.ok ? `Pushed ${res.savedProfiles} profile(s) and ${res.savedReports} report(s).` : res.error, !res.ok);
      } else {
        const res = await RemoteSync.pullAll(cfg);
        if (res.ok) {
          await loadProfile();
          await loadReports();
        }
        const verb = action === 'save' ? 'Saved & connected. Pulled' : 'Pulled';
        showBannerToast(syncToastEl, res.ok ? `${verb} ${res.pulledProfiles} profile(s) and ${res.pulledReports} report(s).` : res.error, !res.ok);
      }
      await fillSyncForm();
    }

    if (syncForm) {
      syncForm.addEventListener('submit', (e) => {
        e.preventDefault();
        runSyncAction('save');
      });
    }
    [['btn-sync-test', 'test'], ['btn-sync-pull', 'pull'], ['btn-sync-push', 'push']].forEach(([id, action]) => {
      const btn = ownerDoc.getElementById(id);
      if (btn) btn.addEventListener('click', () => runSyncAction(action));
    });

    loadReports();
    loadProfile();
    loadSecurityRules();
    prepareSyncConfig().then(syncFromHostingerDb);
  }

  if (typeof document !== 'undefined' && document.getElementById('reports-tbody')) {
    initDashboard(document);
  }

  return {
    PROFILE_FIELD_LABELS,
    getStatusClass,
    renderReportsSummaryHtml,
    renderReportsTableRowsHtml,
    initDashboard
  };
});

