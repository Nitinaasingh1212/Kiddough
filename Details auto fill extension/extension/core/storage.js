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
  root.SmartFill.Storage = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (root, Constants, Security) {
  'use strict';

  const { STORAGE_KEYS } = Constants;

  /**
   * Empty profile schema: no personal information is ever hardcoded.
   */
  const DEFAULT_PROFILE = {
    applicantName: '',
    companyName: '',
    contactPerson: '',
    email: '',
    phone: '',
    mobile: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
    customerId: '',
    panNumber: '',
    gstin: '',
    iecCode: '',
    adCode: '',
    accountNumber: '',
    accountType: '',
    accountConstitution: '',
    applicationType: '',
    underlyingImport: '',
    typeOfGoods: '',
    tradeDeskName: '',
    purposeCode: '',
    beneficiaryName: '',
    beneficiaryAddress: '',
    beneficiaryCountry: '',
    beneficiaryBankName: '',
    beneficiaryBankAddress: '',
    swiftCode: '',
    abaRoutingCode: '',
    beneficiaryAccountNumber: '',
    correspondentBankName: '',
    correspondentSwiftCode: '',
    foreignBankCharges: '',
    currency: '',
    remittanceAmount: '',
    remittanceAmountWords: '',
    shippingCompany: '',
    portOfLoading: '',
    portOfDischarge: '',
    countryOfOrigin: '',
    modeOfShipment: '',
    transportDocNumber: '',
    shipmentDate: '',
    invoiceNumber: '',
    invoiceDate: '',
    invoiceAmount: '',
    incoterms: '',
    goodsDescription: '',
    hsnCode: '',
    quantity: '',
    unit: '',
    exchangeRate: '',
    forwardContractNumber: '',
    hiddenFields: [],
    fieldLabels: {},
    customFields: []
  };

  const memoryFallback = new Map();

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function hasLocalStorage() {
    try {
      return typeof root !== 'undefined' && typeof root.localStorage !== 'undefined';
    } catch (_err) {
      return false;
    }
  }

  async function rawGet(key, defaultValue) {
    if (hasChromeStorage()) {
      return new Promise((resolve) => {
        chrome.storage.local.get([key], (result) => {
          resolve(result && result[key] !== undefined ? result[key] : defaultValue);
        });
      });
    }
    if (hasLocalStorage()) {
      try {
        const serialized = root.localStorage.getItem(key);
        return serialized !== null ? JSON.parse(serialized) : defaultValue;
      } catch (_err) {
        return defaultValue;
      }
    }
    return memoryFallback.has(key) ? memoryFallback.get(key) : defaultValue;
  }

  async function rawSet(key, value) {
    if (hasChromeStorage()) {
      return new Promise((resolve, reject) => {
        chrome.storage.local.set({ [key]: value }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve(value);
        });
      });
    }
    if (hasLocalStorage()) {
      try {
        root.localStorage.setItem(key, JSON.stringify(value));
      } catch (_err) {
        memoryFallback.set(key, value);
      }
      return value;
    }
    memoryFallback.set(key, value);
    return value;
  }

  function normalizeProfileData(raw) {
    const merged = Object.assign({}, DEFAULT_PROFILE, raw || {});
    merged.hiddenFields = Array.isArray(merged.hiddenFields) ? merged.hiddenFields.slice() : [];
    merged.fieldLabels = merged.fieldLabels && typeof merged.fieldLabels === 'object' ? Object.assign({}, merged.fieldLabels) : {};
    merged.customFields = Array.isArray(merged.customFields) ? merged.customFields : [];
    return merged;
  }

  async function getProfilesState() {
    const storedCollection = await rawGet(STORAGE_KEYS.PROFILES, null);
    if (storedCollection && Array.isArray(storedCollection.profiles) && storedCollection.profiles.length > 0) {
      const profiles = storedCollection.profiles.map((p) => ({
        id: String(p.id),
        name: String(p.name || 'Default Profile'),
        data: normalizeProfileData(p.data)
      }));
      const activeExists = profiles.some((p) => p.id === storedCollection.activeProfileId);
      return {
        activeProfileId: activeExists ? storedCollection.activeProfileId : profiles[0].id,
        profiles
      };
    }

    // Migrate existing single profile cleanly
    const legacy = await rawGet(STORAGE_KEYS.PROFILE, {});
    const initial = {
      activeProfileId: 'default',
      profiles: [
        {
          id: 'default',
          name: 'Default Profile',
          data: normalizeProfileData(legacy)
        }
      ]
    };
    await rawSet(STORAGE_KEYS.PROFILES, initial);
    return initial;
  }

  async function saveProfilesState(state) {
    const active = state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0];
    await rawSet(STORAGE_KEYS.PROFILES, state);
    if (active) {
      await rawSet(STORAGE_KEYS.PROFILE, active.data);
    }
    return state;
  }

  async function getProfile() {
    const state = await getProfilesState();
    const active = state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0];
    return normalizeProfileData(active ? active.data : {});
  }

  async function saveProfile(profileInput, profileName) {
    const state = await getProfilesState();
    const merged = normalizeProfileData(profileInput);
    const { sanitized, strippedKeys } = Security.sanitizeProfileForStorage(merged);
    const activeIndex = state.profiles.findIndex((p) => p.id === state.activeProfileId);
    if (activeIndex >= 0) {
      state.profiles[activeIndex].data = sanitized;
      if (profileName && String(profileName).trim()) {
        state.profiles[activeIndex].name = String(profileName).trim();
      }
    }
    await saveProfilesState(state);
    return { profile: sanitized, strippedKeys, state };
  }

  async function clearProfile() {
    const empty = normalizeProfileData({});
    await saveProfile(empty);
    return empty;
  }

  async function setActiveProfile(profileId) {
    const state = await getProfilesState();
    if (state.profiles.some((p) => p.id === profileId)) {
      state.activeProfileId = profileId;
      await saveProfilesState(state);
    }
    return state;
  }

  async function createProfile(name, initialData) {
    const state = await getProfilesState();
    const id = `profile_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const { sanitized } = Security.sanitizeProfileForStorage(normalizeProfileData(initialData));
    const cleanName = String(name || `Profile ${state.profiles.length + 1}`).trim();
    state.profiles.push({ id, name: cleanName, data: sanitized });
    state.activeProfileId = id;
    await saveProfilesState(state);
    return state;
  }

  async function renameProfile(profileId, newName) {
    const state = await getProfilesState();
    const cleanName = String(newName || '').trim();
    if (!cleanName) return state;
    const target = state.profiles.find((p) => p.id === profileId);
    if (target) {
      target.name = cleanName;
      await saveProfilesState(state);
    }
    return state;
  }

  async function deleteProfile(profileId) {
    const state = await getProfilesState();
    if (state.profiles.length <= 1) {
      state.profiles = [{ id: 'default', name: 'Default Profile', data: normalizeProfileData({}) }];
      state.activeProfileId = 'default';
      await saveProfilesState(state);
      return state;
    }
    state.profiles = state.profiles.filter((p) => p.id !== profileId);
    if (!state.profiles.some((p) => p.id === state.activeProfileId)) {
      state.activeProfileId = state.profiles[0].id;
    }
    await saveProfilesState(state);
    return state;
  }

  async function getCompatibilityReports() {
    const reports = await rawGet(STORAGE_KEYS.REPORTS, []);
    return Array.isArray(reports) ? reports : [];
  }

  async function saveCompatibilityReport(report) {
    if (!report || !report.hostname) return [];
    const reports = await getCompatibilityReports();
    const key = `${report.hostname}::${report.formName || 'Unknown Form'}`;
    const next = reports.filter((item) => `${item.hostname}::${item.formName || 'Unknown Form'}` !== key);
    next.unshift(report);
    const trimmed = next.slice(0, 50);
    await rawSet(STORAGE_KEYS.REPORTS, trimmed);
    return trimmed;
  }

  async function clearCompatibilityReports() {
    await rawSet(STORAGE_KEYS.REPORTS, []);
    return [];
  }

  async function replaceAllCompatibilityReports(reports) {
    const clean = Array.isArray(reports) ? reports.slice(0, 50) : [];
    await rawSet(STORAGE_KEYS.REPORTS, clean);
    return clean;
  }

  async function getSyncConfig() {
    const cfg = await rawGet(STORAGE_KEYS.REMOTE_SYNC, {});
    const merged = Object.assign(
      {
        apiUrl: Constants.DEFAULT_DATABASE_API_URL || 'http://127.0.0.1:4173/api/sync',
        apiToken: '',
        autoSync: true,
        lastSyncedAt: ''
      },
      cfg || {}
    );
    if (!merged.apiToken && Constants.DEFAULT_DATABASE_API_TOKEN) {
      merged.apiToken = Constants.DEFAULT_DATABASE_API_TOKEN;
    }
    return merged;
  }

  async function saveSyncConfig(configInput) {
    const current = await getSyncConfig();
    const next = Object.assign({}, current, configInput || {});
    next.apiUrl = String(next.apiUrl || '').trim();
    next.apiToken = String(next.apiToken || '').trim();
    next.autoSync = Boolean(next.autoSync);
    await rawSet(STORAGE_KEYS.REMOTE_SYNC, next);
    return next;
  }

  return {
    DEFAULT_PROFILE,
    getProfilesState,
    saveProfilesState,
    setActiveProfile,
    createProfile,
    renameProfile,
    deleteProfile,
    getProfile,
    saveProfile,
    clearProfile,
    getCompatibilityReports,
    saveCompatibilityReport,
    clearCompatibilityReports,
    replaceAllCompatibilityReports,
    getSyncConfig,
    saveSyncConfig
  };
});

