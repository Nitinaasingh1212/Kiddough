(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SmartFill = root.SmartFill || {};
  root.SmartFill.Constants = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const BRAND = {
    name: 'SmartFill – Universal Smart Autofill',
    shortName: 'SmartFill',
    tagline: 'One Profile. Every Form.',
    version: '1.0.0'
  };

  const CONFIDENCE = {
    HIGH: 'high',
    MEDIUM: 'medium',
    LOW: 'low'
  };

  const SAFETY = {
    SAFE: 'safe',
    CONFIRM_REQUIRED: 'confirm_required',
    EXCLUDED: 'excluded'
  };

  const ADAPTER_STATUS = {
    COMPATIBLE: 'Compatible',
    PARTIALLY_COMPATIBLE: 'Partially Compatible',
    UNSUPPORTED: 'Unsupported',
    TESTING_REQUIRED: 'Testing Required'
  };

  const FIELD_TYPES = {
    TEXT: 'text',
    EMAIL: 'email',
    TEL: 'tel',
    NUMBER: 'number',
    TEXTAREA: 'textarea',
    SELECT: 'select',
    CUSTOM_DROPDOWN: 'custom-dropdown',
    RADIO: 'radio',
    CHECKBOX: 'checkbox',
    DATE: 'date',
    FILE: 'file',
    PASSWORD: 'password',
    DYNAMIC: 'dynamic'
  };

  const STORAGE_KEYS = {
    PROFILE: 'smartfill_user_profile',
    PROFILES: 'smartfill_profiles_collection',
    REPORTS: 'smartfill_compatibility_reports',
    SETTINGS: 'smartfill_settings',
    REMOTE_SYNC: 'smartfill_remote_sync_config'
  };

  const TARGET_DOMAINS = {
    HDFC_WOOQER: 'hdfcbankvl.wooqer.com'
  };

  const DEFAULT_DATABASE_API_URL = 'http://127.0.0.1:4173/api/sync';
  // Filled in by scripts/build-hostinger.ps1 for production builds; empty in source.
  const DEFAULT_DATABASE_API_TOKEN = '';

  return {
    BRAND,
    CONFIDENCE,
    SAFETY,
    ADAPTER_STATUS,
    FIELD_TYPES,
    STORAGE_KEYS,
    TARGET_DOMAINS,
    DEFAULT_DATABASE_API_URL,
    DEFAULT_DATABASE_API_TOKEN
  };
});

