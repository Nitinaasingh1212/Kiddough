const logger = require('../utils/logger');
const { defaultWhatsappService } = require('./whatsappService');

function createNotificationService({ whatsappService = defaultWhatsappService } = {}) {
  async function notifyUploadSuccess({ to, filename, billReference, settings }) {
    if (!settings?.enable_whatsapp_confirmations) {
      return { sent: false, skipped: true };
    }

    const message = [
      'Your bill has been received and saved successfully.',
      '',
      `File: ${filename}`,
      'Status: Uploaded',
      `Reference: ${billReference}`,
    ].join('\n');

    try {
      return await whatsappService.sendTextMessage(to, message, {
        phoneNumberId: settings.whatsapp_phone_number_id,
        graphVersion: settings.meta_graph_version,
      });
    } catch (err) {
      logger.warn('Failed to send WhatsApp upload confirmation', {
        to,
        billReference,
        error: err.message,
      });
      return { sent: false, error: err.message };
    }
  }

  async function notifyUploadFailure({ to, billReference, settings }) {
    if (!settings?.enable_whatsapp_confirmations) {
      return { sent: false, skipped: true };
    }

    const message =
      'Your bill could not be saved. Please contact the administrator or resend the document.';

    try {
      return await whatsappService.sendTextMessage(to, message, {
        phoneNumberId: settings.whatsapp_phone_number_id,
        graphVersion: settings.meta_graph_version,
      });
    } catch (err) {
      logger.warn('Failed to send WhatsApp failure notification', {
        to,
        billReference,
        error: err.message,
      });
      return { sent: false, error: err.message };
    }
  }

  return {
    notifyUploadSuccess,
    notifyUploadFailure,
  };
}

const defaultNotificationService = createNotificationService();

module.exports = {
  createNotificationService,
  defaultNotificationService,
};
