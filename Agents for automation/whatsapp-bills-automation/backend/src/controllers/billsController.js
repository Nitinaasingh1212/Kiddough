const AppError = require('../utils/AppError');
const defaultBillModel = require('../models/billModel');
const defaultJobModel = require('../models/jobModel');
const defaultAuditService = require('../services/auditService');
const { defaultGoogleDriveService } = require('../services/googleDriveService');
const { defaultWorker } = require('../jobs/billQueueWorker');

function createBillsController({
  billModel = defaultBillModel,
  jobModel = defaultJobModel,
  auditService = defaultAuditService,
  googleDriveService = defaultGoogleDriveService,
  worker = defaultWorker,
} = {}) {
  async function listBills(req, res, next) {
    try {
      const result = await billModel.listBills(req.query);
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  async function getBillById(req, res, next) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError('Invalid bill ID', 400, 'VALIDATION_ERROR');
      }

      const bill = await billModel.findById(id);
      if (!bill) {
        throw new AppError('Bill not found', 404, 'NOT_FOUND');
      }

      res.json({ ok: true, bill });
    } catch (err) {
      next(err);
    }
  }

  async function getDriveLink(req, res, next) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError('Invalid bill ID', 400, 'VALIDATION_ERROR');
      }

      const bill = await billModel.findById(id);
      if (!bill) {
        throw new AppError('Bill not found', 404, 'NOT_FOUND');
      }

      if (!bill.google_drive_file_id || !bill.google_drive_url) {
        throw new AppError(
          'This bill has not been uploaded to Google Drive yet',
          404,
          'DRIVE_FILE_UNAVAILABLE'
        );
      }

      await auditService.recordAuditLog({
        adminId: req.admin?.id || null,
        action: 'BILL_DRIVE_LINK_VIEW',
        description: `Accessed Drive link for ${bill.bill_reference || `bill #${bill.id}`}`,
      });

      res.json({
        ok: true,
        billId: bill.id,
        billReference: bill.bill_reference,
        googleDriveFileId: bill.google_drive_file_id,
        googleDriveUrl: bill.google_drive_url,
      });
    } catch (err) {
      next(err);
    }
  }

  async function downloadBillFile(req, res, next) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError('Invalid bill ID', 400, 'VALIDATION_ERROR');
      }

      const bill = await billModel.findById(id);
      if (!bill) {
        throw new AppError('Bill not found', 404, 'NOT_FOUND');
      }

      if (!bill.google_drive_file_id) {
        throw new AppError(
          'No uploaded Drive file is available to download',
          404,
          'DRIVE_FILE_UNAVAILABLE'
        );
      }

      const { metadata, stream } = await googleDriveService.downloadDriveFileStream(
        bill.google_drive_file_id
      );

      const safeFilename = String(
        bill.stored_filename || bill.original_filename || metadata.name || `bill-${bill.id}`
      ).replace(/["\r\n]/g, '_');

      await auditService.recordAuditLog({
        adminId: req.admin?.id || null,
        action: 'BILL_DOWNLOAD',
        description: `Downloaded file for ${bill.bill_reference || `bill #${bill.id}`}`,
      });

      res.setHeader('Content-Type', bill.mime_type || metadata.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');

      stream.on('error', next);
      stream.pipe(res);
    } catch (err) {
      next(err);
    }
  }

  async function retryBillUpload(req, res, next) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError('Invalid bill ID', 400, 'VALIDATION_ERROR');
      }

      const bill = await billModel.findById(id);
      if (!bill) {
        throw new AppError('Bill not found', 404, 'NOT_FOUND');
      }

      if (bill.status === 'UPLOADED') {
        throw new AppError('This bill has already been uploaded', 400, 'ALREADY_UPLOADED');
      }

      if (bill.status === 'REJECTED') {
        throw new AppError(
          'Rejected bills from unauthorized senders or unsupported files cannot be retried',
          400,
          'RETRY_NOT_ALLOWED'
        );
      }

      const requeued = await jobModel.requeueByBillId(bill.id);
      if (!requeued) {
        throw new AppError(
          'No background job record exists to retry this bill',
          404,
          'JOB_NOT_FOUND'
        );
      }

      const updatedBill = await billModel.updateBill(bill.id, {
        status: 'QUEUED',
        error_message: null,
        retry_count: Number(bill.retry_count || 0) + 1,
        last_retry_at: new Date(),
      });

      await auditService.recordAuditLog({
        adminId: req.admin?.id || null,
        action: 'BILL_RETRY',
        description: `Manually queued retry #${updatedBill.retry_count} for ${bill.bill_reference || `bill #${bill.id}`}`,
      });

      if (worker && typeof worker.triggerSoon === 'function') {
        worker.triggerSoon();
      }

      res.json({
        ok: true,
        message: 'Bill queued for retry',
        bill: updatedBill,
      });
    } catch (err) {
      next(err);
    }
  }

  return {
    listBills,
    getBillById,
    getDriveLink,
    downloadBillFile,
    retryBillUpload,
  };
}

module.exports = {
  createBillsController,
};
