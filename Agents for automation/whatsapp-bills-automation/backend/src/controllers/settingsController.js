const AppError = require('../utils/AppError');
const { config } = require('../config/env');
const { getDriveConfigStatus } = require('../config/googleDrive');
const defaultSettingsModel = require('../models/settingsModel');
const defaultAuditService = require('../services/auditService');

function createSettingsController({
  settingsModel = defaultSettingsModel,
  auditService = defaultAuditService,
} = {}) {
  async function getSettings(_req, res, next) {
    try {
      const settings = await settingsModel.getRuntimeSettings();
      const driveStatus = getDriveConfigStatus();

      res.json({
        ok: true,
        settings,
        credentialsStatus: {
          hasWhatsappAccessToken: Boolean(config.whatsapp.accessToken),
          hasMetaAppSecret: Boolean(config.whatsapp.appSecret),
          hasVerifyToken: Boolean(config.whatsapp.verifyToken),
          hasGoogleServiceAccount: driveStatus.hasCredentials,
          serviceAccountClientEmail: driveStatus.clientEmail || null,
          redisConfigured: Boolean(config.redisUrl),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  async function updateSettings(req, res, next) {
    try {
      const body = req.body || {};
      const updates = {};

      if (body.whatsapp_phone_number_id !== undefined) {
        updates.whatsapp_phone_number_id = String(body.whatsapp_phone_number_id).trim();
      }
      if (body.meta_graph_version !== undefined) {
        const v = String(body.meta_graph_version).trim();
        if (!/^v\d+\.\d+$/.test(v)) {
          throw new AppError(
            'Meta Graph API version must match format v21.0',
            400,
            'VALIDATION_ERROR'
          );
        }
        updates.meta_graph_version = v;
      }
      if (body.google_drive_folder_id !== undefined) {
        updates.google_drive_folder_id = String(body.google_drive_folder_id).trim();
      }
      if (body.google_drive_destination_folder !== undefined) {
        updates.google_drive_destination_folder = String(
          body.google_drive_destination_folder
        ).trim();
      }
      if (body.max_file_size_mb !== undefined) {
        const n = Number(body.max_file_size_mb);
        if (!Number.isFinite(n) || n < 1 || n > 100) {
          throw new AppError(
            'max_file_size_mb must be between 1 and 100 MB',
            400,
            'VALIDATION_ERROR'
          );
        }
        updates.max_file_size_mb = n;
      }
      if (body.allowed_mime_types !== undefined) {
        const list = Array.isArray(body.allowed_mime_types)
          ? body.allowed_mime_types
          : String(body.allowed_mime_types).split(',');
        const cleaned = list.map((m) => String(m).trim().toLowerCase()).filter(Boolean);
        if (cleaned.length === 0) {
          throw new AppError(
            'At least one allowed MIME type is required',
            400,
            'VALIDATION_ERROR'
          );
        }
        updates.allowed_mime_types = cleaned;
      }
      if (body.require_registered_staff !== undefined) {
        updates.require_registered_staff = Boolean(body.require_registered_staff);
      }
      if (body.enable_whatsapp_confirmations !== undefined) {
        updates.enable_whatsapp_confirmations = Boolean(body.enable_whatsapp_confirmations);
      }

      if (Object.keys(updates).length === 0) {
        throw new AppError('No valid settings fields provided', 400, 'VALIDATION_ERROR');
      }

      const settings = await settingsModel.upsertSettings(updates, req.admin?.id || null);

      await auditService.recordAuditLog({
        adminId: req.admin?.id || null,
        action: 'SETTINGS_UPDATE',
        description: `Updated runtime settings keys: ${Object.keys(updates).join(', ')}`,
      });

      res.json({ ok: true, settings });
    } catch (err) {
      next(err);
    }
  }

  return {
    getSettings,
    updateSettings,
  };
}

module.exports = {
  createSettingsController,
};
