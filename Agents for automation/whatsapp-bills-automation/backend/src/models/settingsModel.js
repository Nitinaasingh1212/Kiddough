const { config, DEFAULT_ALLOWED_MIME_TYPES } = require('../config/env');
const { query } = require('../config/database');
const { readState, mutateState } = require('../db/localFileStore');

const ALLOWED_SETTING_KEYS = [
  'whatsapp_phone_number_id',
  'meta_graph_version',
  'google_drive_folder_id',
  'google_drive_destination_folder',
  'max_file_size_mb',
  'allowed_mime_types',
  'require_registered_staff',
  'enable_whatsapp_confirmations',
];

function getDefaultRuntimeSettings() {
  return {
    whatsapp_phone_number_id: config.whatsapp.phoneNumberId || '',
    meta_graph_version: config.whatsapp.graphVersion || 'v21.0',
    google_drive_folder_id: config.googleDrive.rootFolderId || '',
    google_drive_destination_folder: 'Business Bills',
    max_file_size_mb: Number(config.uploads.maxFileSizeMb || 15),
    allowed_mime_types: [...(config.uploads.allowedMimeTypes || DEFAULT_ALLOWED_MIME_TYPES)],
    require_registered_staff: Boolean(config.uploads.requireRegisteredStaff),
    enable_whatsapp_confirmations: Boolean(config.whatsapp.enableConfirmations),
  };
}

function parseSettingValue(key, rawValue, defaults) {
  if (rawValue === undefined || rawValue === null) return defaults[key];
  if (key === 'max_file_size_mb') {
    const n = Number(rawValue);
    return Number.isFinite(n) && n > 0 ? n : defaults[key];
  }
  if (key === 'allowed_mime_types') {
    if (Array.isArray(rawValue)) return rawValue;
    return String(rawValue)
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }
  if (key === 'require_registered_staff' || key === 'enable_whatsapp_confirmations') {
    return String(rawValue).trim().toLowerCase() === 'true';
  }
  return String(rawValue);
}

async function getRuntimeSettings() {
  const defaults = getDefaultRuntimeSettings();

  if (config.storageMode === 'local') {
    const saved = readState().system_settings || {};
    const merged = { ...defaults };
    for (const key of ALLOWED_SETTING_KEYS) {
      if (saved[key] !== undefined) {
        merged[key] = parseSettingValue(key, saved[key], defaults);
      }
    }
    return merged;
  }

  try {
    const rows = await query('SELECT setting_key, setting_value FROM system_settings');
    const merged = { ...defaults };
    for (const row of rows) {
      if (ALLOWED_SETTING_KEYS.includes(row.setting_key)) {
        merged[row.setting_key] = parseSettingValue(row.setting_key, row.setting_value, defaults);
      }
    }
    return merged;
  } catch {
    return defaults;
  }
}

async function upsertSettings(updates, adminId = null) {
  if (config.storageMode === 'local') {
    mutateState((state) => {
      for (const key of ALLOWED_SETTING_KEYS) {
        if (updates[key] === undefined) continue;
        state.system_settings[key] = Array.isArray(updates[key])
          ? updates[key].join(',')
          : String(updates[key]);
      }
    });
    return getRuntimeSettings();
  }

  for (const key of ALLOWED_SETTING_KEYS) {
    if (updates[key] === undefined) continue;
    const serialized = Array.isArray(updates[key]) ? updates[key].join(',') : String(updates[key]);

    await query(
      `INSERT INTO system_settings (setting_key, setting_value, updated_by)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
      [key, serialized, adminId]
    );
  }

  return getRuntimeSettings();
}

module.exports = {
  ALLOWED_SETTING_KEYS,
  getDefaultRuntimeSettings,
  getRuntimeSettings,
  upsertSettings,
};
