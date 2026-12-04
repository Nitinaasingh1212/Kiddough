const AppError = require('../utils/AppError');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateLoginInput(body = {}) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !EMAIL_REGEX.test(email)) {
    throw new AppError('Valid email address is required', 400, 'VALIDATION_ERROR');
  }

  if (!password) {
    throw new AppError('Password is required', 400, 'VALIDATION_ERROR');
  }

  return { email, password };
}

function validateChangePasswordInput(body = {}) {
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!currentPassword) {
    throw new AppError('Current password is required', 400, 'VALIDATION_ERROR');
  }

  if (newPassword.length < 8) {
    throw new AppError('New password must be at least 8 characters long', 400, 'VALIDATION_ERROR');
  }

  if (currentPassword === newPassword) {
    throw new AppError(
      'New password must be different from current password',
      400,
      'VALIDATION_ERROR'
    );
  }

  return { currentPassword, newPassword };
}

module.exports = {
  validateLoginInput,
  validateChangePasswordInput,
};
