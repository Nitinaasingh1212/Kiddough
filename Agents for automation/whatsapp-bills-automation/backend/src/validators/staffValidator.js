const AppError = require('../utils/AppError');
const { normalizePhoneNumber } = require('../utils/phone');

function validateCreateStaff(body = {}) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const department =
    typeof body.department === 'string' && body.department.trim()
      ? body.department.trim()
      : 'General';
  const status = body.status === 'inactive' ? 'inactive' : 'active';

  if (name.length < 2 || name.length > 120) {
    throw new AppError('Staff name must be between 2 and 120 characters', 400, 'VALIDATION_ERROR');
  }

  if (department.length > 120) {
    throw new AppError('Department must be 120 characters or fewer', 400, 'VALIDATION_ERROR');
  }

  const phoneNumber = normalizePhoneNumber(body.phone_number || body.phoneNumber);

  return {
    name,
    phoneNumber,
    department,
    status,
  };
}

function validateUpdateStaff(body = {}) {
  const updates = {};

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (name.length < 2 || name.length > 120) {
      throw new AppError('Staff name must be between 2 and 120 characters', 400, 'VALIDATION_ERROR');
    }
    updates.name = name;
  }

  if (body.phone_number !== undefined || body.phoneNumber !== undefined) {
    updates.phoneNumber = normalizePhoneNumber(body.phone_number ?? body.phoneNumber);
  }

  if (body.department !== undefined) {
    const department = String(body.department).trim() || 'General';
    if (department.length > 120) {
      throw new AppError('Department must be 120 characters or fewer', 400, 'VALIDATION_ERROR');
    }
    updates.department = department;
  }

  if (body.status !== undefined) {
    if (!['active', 'inactive'].includes(body.status)) {
      throw new AppError("Status must be 'active' or 'inactive'", 400, 'VALIDATION_ERROR');
    }
    updates.status = body.status;
  }

  if (Object.keys(updates).length === 0) {
    throw new AppError('At least one field must be provided to update', 400, 'VALIDATION_ERROR');
  }

  return updates;
}

module.exports = {
  validateCreateStaff,
  validateUpdateStaff,
};
