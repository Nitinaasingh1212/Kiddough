const { config } = require('../config/env');
const logger = require('../utils/logger');
const { tryNormalizePhoneNumber } = require('../utils/phone');
const defaultStaffModel = require('../models/staffModel');
const defaultBillModel = require('../models/billModel');
const defaultWebhookEventModel = require('../models/webhookEventModel');
const defaultJobModel = require('../models/jobModel');
const defaultSettingsModel = require('../models/settingsModel');
const {
  extractIncomingMessages,
  defaultWhatsappService,
} = require('./whatsappService');
const { defaultGoogleDriveService } = require('./googleDriveService');
const { defaultNotificationService } = require('./notificationService');

function computeBackoffSeconds(attemptNumber) {
  return Math.min(60 * Math.pow(2, Math.max(Number(attemptNumber || 1) - 1, 0)), 3600);
}

function createBillService({
  staffModel = defaultStaffModel,
  billModel = defaultBillModel,
  webhookEventModel = defaultWebhookEventModel,
  jobModel = defaultJobModel,
  settingsModel = defaultSettingsModel,
  whatsappService = defaultWhatsappService,
  googleDriveService = defaultGoogleDriveService,
  notificationService = defaultNotificationService,
} = {}) {
  async function authorizeSender(senderNumber, settings) {
    const normalized = tryNormalizePhoneNumber(senderNumber);
    if (!normalized) {
      return { authorized: false, staff: null, reason: 'Invalid sender phone number' };
    }

    const staff = await staffModel.findByPhoneNumber(normalized);
    if (staff) {
      if (staff.status !== 'active') {
        return {
          authorized: false,
          staff,
          reason: `Staff member ${staff.name} is marked inactive`,
        };
      }
      return { authorized: true, staff };
    }

    const allowEnvList = (config.uploads.allowedSenders || [])
      .map((s) => tryNormalizePhoneNumber(s))
      .filter(Boolean);

    if (!settings.require_registered_staff && allowEnvList.includes(normalized)) {
      return {
        authorized: true,
        staff: {
          id: null,
          name: `Authorized-${normalized}`,
          phone_number: normalized,
          department: 'External',
        },
      };
    }

    return {
      authorized: false,
      staff: null,
      reason: 'Sender number is not registered as an active authorized staff member',
    };
  }

  async function handleIncomingWebhook(payload, { onJobQueued } = {}) {
    const messages = extractIncomingMessages(payload);
    const settings = await settingsModel.getRuntimeSettings();
    const results = [];

    for (const msg of messages) {
      if (!msg.whatsappMessageId) continue;

      const eventInsert = await webhookEventModel.createIfNotExists({
        eventId: msg.whatsappMessageId,
        eventType: msg.messageType,
        senderNumber: msg.senderNumber,
        payloadSummary: {
          messageType: msg.messageType,
          hasMedia: Boolean(msg.mediaId),
          mimeType: msg.mimeType,
          filename: msg.originalFilename,
        },
        processingStatus: 'RECEIVED',
      });

      if (!eventInsert.inserted) {
        logger.info('Duplicate webhook event skipped', {
          whatsappMessageId: msg.whatsappMessageId,
        });
        results.push({
          whatsappMessageId: msg.whatsappMessageId,
          outcome: 'DUPLICATE',
        });
        continue;
      }

      const auth = await authorizeSender(msg.senderNumber, settings);
      if (!auth.authorized) {
        await webhookEventModel.updateStatus(msg.whatsappMessageId, 'REJECTED', auth.reason);

        if (msg.mediaId) {
          await billModel.createBillRecord({
            whatsappMessageId: msg.whatsappMessageId,
            staffId: auth.staff?.id || null,
            senderNumber: msg.senderNumber,
            originalFilename: msg.originalFilename,
            mimeType: msg.mimeType,
            status: 'REJECTED',
            errorMessage: auth.reason,
            receivedAt: msg.receivedAt,
          });
        }

        logger.warn('Rejected incoming WhatsApp message from unauthorized sender', {
          whatsappMessageId: msg.whatsappMessageId,
          senderNumber: msg.senderNumber,
          reason: auth.reason,
        });

        results.push({
          whatsappMessageId: msg.whatsappMessageId,
          outcome: 'REJECTED',
          reason: auth.reason,
        });
        continue;
      }

      const isSupportedType = ['document', 'image'].includes(msg.messageType) && Boolean(msg.mediaId);
      const allowedMimes = (settings.allowed_mime_types || []).map((m) => m.toLowerCase());
      const mimeAllowed = msg.mimeType && allowedMimes.includes(msg.mimeType.toLowerCase());

      if (!isSupportedType || !mimeAllowed) {
        const reason = !isSupportedType
          ? `Unsupported WhatsApp message type: ${msg.messageType}`
          : `Unsupported file MIME type: ${msg.mimeType || 'unknown'}`;

        await webhookEventModel.updateStatus(msg.whatsappMessageId, 'REJECTED', reason);
        await billModel.createBillRecord({
          whatsappMessageId: msg.whatsappMessageId,
          staffId: auth.staff?.id || null,
          senderNumber: msg.senderNumber,
          originalFilename: msg.originalFilename,
          mimeType: msg.mimeType,
          status: 'REJECTED',
          errorMessage: reason,
          receivedAt: msg.receivedAt,
        });

        results.push({
          whatsappMessageId: msg.whatsappMessageId,
          outcome: 'REJECTED',
          reason,
        });
        continue;
      }

      const created = await billModel.createBillRecord({
        whatsappMessageId: msg.whatsappMessageId,
        staffId: auth.staff?.id || null,
        senderNumber: msg.senderNumber,
        originalFilename: msg.originalFilename,
        mimeType: msg.mimeType,
        status: 'QUEUED',
        receivedAt: msg.receivedAt,
      });

      if (!created.created) {
        await webhookEventModel.updateStatus(
          msg.whatsappMessageId,
          'DUPLICATE',
          'Bill already recorded for this WhatsApp message ID'
        );
        results.push({
          whatsappMessageId: msg.whatsappMessageId,
          outcome: 'DUPLICATE',
          billId: created.billId,
        });
        continue;
      }

      const job = await jobModel.enqueueJob({
        billId: created.billId,
        whatsappMessageId: msg.whatsappMessageId,
        mediaId: msg.mediaId,
        payload: {
          billId: created.billId,
          billReference: created.billReference,
          whatsappMessageId: msg.whatsappMessageId,
          mediaId: msg.mediaId,
          senderNumber: msg.senderNumber,
          staffName: auth.staff?.name || msg.contactName || msg.senderNumber,
          originalFilename: msg.originalFilename,
          mimeType: msg.mimeType,
          receivedAt: msg.receivedAt.toISOString(),
        },
      });

      await webhookEventModel.updateStatus(msg.whatsappMessageId, 'QUEUED', null);

      if (typeof onJobQueued === 'function') {
        onJobQueued(job);
      }

      results.push({
        whatsappMessageId: msg.whatsappMessageId,
        outcome: 'QUEUED',
        billId: created.billId,
        billReference: created.billReference,
      });
    }

    return results;
  }

  async function processJob(job) {
    const payload =
      typeof job.payload_json === 'string' ? JSON.parse(job.payload_json) : job.payload_json;
    const bill = await billModel.findById(job.bill_id);

    if (!bill) {
      await jobModel.markPermanentFailure(job.id, 'Associated bill record was deleted');
      return { status: 'FAILED', reason: 'Bill missing' };
    }

    if (bill.status === 'UPLOADED' && bill.google_drive_file_id) {
      await jobModel.markCompleted(job.id);
      return { status: 'UPLOADED', deduplicated: true, billId: bill.id };
    }

    await billModel.updateBill(bill.id, {
      status: 'PROCESSING',
      error_message: null,
    });

    const settings = await settingsModel.getRuntimeSettings();

    try {
      const mediaInfo = await whatsappService.getMediaInfo(job.media_id, {
        graphVersion: settings.meta_graph_version,
      });

      const resolvedMime = (mediaInfo.mimeType || bill.mime_type || '').toLowerCase();
      const allowedMimes = (settings.allowed_mime_types || []).map((m) => m.toLowerCase());
      if (!allowedMimes.includes(resolvedMime)) {
        const mimeErr = new Error(`Unsupported file MIME type: ${resolvedMime || 'unknown'}`);
        mimeErr.permanent = true;
        throw mimeErr;
      }

      const maxBytes = Number(settings.max_file_size_mb || 15) * 1024 * 1024;
      if (mediaInfo.fileSize && mediaInfo.fileSize > maxBytes) {
        const sizeErr = new Error(
          `File size (${Math.round(mediaInfo.fileSize / (1024 * 1024))} MB) exceeds limit of ${settings.max_file_size_mb} MB`
        );
        sizeErr.permanent = true;
        throw sizeErr;
      }

      const downloaded = await whatsappService.downloadMedia(mediaInfo.url, { maxBytes });

      const driveResult = await googleDriveService.uploadBillFile({
        buffer: downloaded.buffer,
        filename: bill.original_filename || payload.originalFilename,
        mimeType: resolvedMime,
        receivedAt: bill.received_at || payload.receivedAt,
        staffName: bill.staff_name || payload.staffName || bill.sender_number,
        senderNumber: bill.sender_number,
        whatsappMessageId: bill.whatsapp_message_id,
        billReference: bill.bill_reference,
        rootFolderId: settings.google_drive_folder_id || config.googleDrive.rootFolderId,
        destinationFolder: settings.google_drive_destination_folder || 'Business Bills',
      });

      const updatedBill = await billModel.updateBill(bill.id, {
        stored_filename: driveResult.storedFilename,
        file_size: downloaded.byteLength,
        mime_type: resolvedMime,
        google_drive_file_id: driveResult.fileId,
        google_drive_url: driveResult.webViewLink,
        status: 'UPLOADED',
        error_message: null,
        uploaded_at: new Date(),
      });

      await jobModel.markCompleted(job.id);
      await webhookEventModel.updateStatus(bill.whatsapp_message_id, 'PROCESSED', null);

      await notificationService.notifyUploadSuccess({
        to: bill.sender_number,
        filename: driveResult.storedFilename,
        billReference: bill.bill_reference,
        settings,
      });

      logger.info('Processed bill upload to Google Drive', {
        billId: bill.id,
        billReference: bill.bill_reference,
        driveFileId: driveResult.fileId,
        folderPath: driveResult.folderPath,
      });

      return { status: 'UPLOADED', bill: updatedBill };
    } catch (err) {
      const attempts = Number(job.attempts || 1);
      const maxAttempts = Number(job.max_attempts || 5);
      const isPermanent = Boolean(err.permanent) || attempts >= maxAttempts;

      if (isPermanent) {
        await billModel.updateBill(bill.id, {
          status: 'FAILED',
          error_message: err.message,
        });
        await jobModel.markPermanentFailure(job.id, err.message);
        await webhookEventModel.updateStatus(bill.whatsapp_message_id, 'FAILED', err.message);

        await notificationService.notifyUploadFailure({
          to: bill.sender_number,
          billReference: bill.bill_reference,
          settings,
        });

        logger.error('Bill job failed permanently', {
          billId: bill.id,
          jobId: job.id,
          attempts,
          error: err.message,
        });

        return { status: 'FAILED', permanent: true, error: err.message };
      }

      const delaySeconds = computeBackoffSeconds(attempts);
      await billModel.updateBill(bill.id, {
        status: 'QUEUED',
        error_message: `Attempt ${attempts}/${maxAttempts} failed: ${err.message}. Retrying in ${delaySeconds}s.`,
      });
      await jobModel.scheduleRetry(job.id, err.message, delaySeconds);

      logger.warn('Bill job scheduled for retry', {
        billId: bill.id,
        jobId: job.id,
        attempts,
        delaySeconds,
        error: err.message,
      });

      return { status: 'RETRY_SCHEDULED', delaySeconds, error: err.message };
    }
  }

  return {
    authorizeSender,
    handleIncomingWebhook,
    processJob,
  };
}

const defaultBillService = createBillService();

module.exports = {
  computeBackoffSeconds,
  createBillService,
  defaultBillService,
};
