const AppError = require('../utils/AppError');
const defaultStaffModel = require('../models/staffModel');
const defaultAuditService = require('../services/auditService');
const { validateCreateStaff, validateUpdateStaff } = require('../validators/staffValidator');

function createStaffController({
  staffModel = defaultStaffModel,
  auditService = defaultAuditService,
} = {}) {
  async function listStaff(req, res, next) {
    try {
      const { search = '', status = '', department = '' } = req.query;
      const staff = await staffModel.listStaff({ search, status, department });
      res.json({ ok: true, staff });
    } catch (err) {
      next(err);
    }
  }

  async function createStaff(req, res, next) {
    try {
      const payload = validateCreateStaff(req.body);
      const existing = await staffModel.findByPhoneNumber(payload.phoneNumber);
      if (existing) {
        throw new AppError(
          'A staff member with this WhatsApp phone number already exists',
          409,
          'DUPLICATE_PHONE'
        );
      }

      const member = await staffModel.createStaff(payload);

      await auditService.recordAuditLog({
        adminId: req.admin?.id || null,
        action: 'STAFF_CREATE',
        description: `Added authorized staff "${member.name}" (${member.phone_number}, ${member.department})`,
      });

      res.status(201).json({ ok: true, staff: member });
    } catch (err) {
      next(err);
    }
  }

  async function updateStaff(req, res, next) {
    try {
      const staffId = Number(req.params.id);
      if (!Number.isInteger(staffId) || staffId <= 0) {
        throw new AppError('Invalid staff ID', 400, 'VALIDATION_ERROR');
      }

      const existing = await staffModel.findById(staffId);
      if (!existing) {
        throw new AppError('Staff member not found', 404, 'NOT_FOUND');
      }

      const updates = validateUpdateStaff(req.body);

      if (updates.phoneNumber && updates.phoneNumber !== existing.phone_number) {
        const duplicate = await staffModel.findByPhoneNumber(updates.phoneNumber);
        if (duplicate && duplicate.id !== staffId) {
          throw new AppError(
            'Another staff member already uses this WhatsApp phone number',
            409,
            'DUPLICATE_PHONE'
          );
        }
      }

      const updated = await staffModel.updateStaff(staffId, updates);

      await auditService.recordAuditLog({
        adminId: req.admin?.id || null,
        action: 'STAFF_UPDATE',
        description: `Updated staff #${staffId} (${updated.name}, status=${updated.status})`,
      });

      res.json({ ok: true, staff: updated });
    } catch (err) {
      next(err);
    }
  }

  async function deleteStaff(req, res, next) {
    try {
      const staffId = Number(req.params.id);
      if (!Number.isInteger(staffId) || staffId <= 0) {
        throw new AppError('Invalid staff ID', 400, 'VALIDATION_ERROR');
      }

      const existing = await staffModel.findById(staffId);
      if (!existing) {
        throw new AppError('Staff member not found', 404, 'NOT_FOUND');
      }

      const mode = req.query.mode === 'deactivate' ? 'deactivate' : 'delete';

      if (mode === 'deactivate') {
        const deactivated = await staffModel.deactivateStaff(staffId);
        await auditService.recordAuditLog({
          adminId: req.admin?.id || null,
          action: 'STAFF_DEACTIVATE',
          description: `Deactivated staff "${existing.name}" (${existing.phone_number})`,
        });
        return res.json({ ok: true, mode: 'deactivated', staff: deactivated });
      }

      await staffModel.deleteStaff(staffId);
      await auditService.recordAuditLog({
        adminId: req.admin?.id || null,
        action: 'STAFF_DELETE',
        description: `Deleted staff "${existing.name}" (${existing.phone_number})`,
      });

      return res.json({ ok: true, mode: 'deleted', deletedId: staffId });
    } catch (err) {
      return next(err);
    }
  }

  async function getStaffBills(req, res, next) {
    try {
      const staffId = Number(req.params.id);
      if (!Number.isInteger(staffId) || staffId <= 0) {
        throw new AppError('Invalid staff ID', 400, 'VALIDATION_ERROR');
      }

      const member = await staffModel.findById(staffId);
      if (!member) {
        throw new AppError('Staff member not found', 404, 'NOT_FOUND');
      }

      const bills = await staffModel.getStaffBills(staffId, req.query.limit);
      res.json({ ok: true, staff: member, bills });
    } catch (err) {
      next(err);
    }
  }

  return {
    listStaff,
    createStaff,
    updateStaff,
    deleteStaff,
    getStaffBills,
  };
}

module.exports = {
  createStaffController,
};
