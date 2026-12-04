const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const AppError = require('../utils/AppError');
const { config } = require('../config/env');
const defaultAdminModel = require('../models/adminModel');
const defaultAuditService = require('../services/auditService');
const { validateLoginInput, validateChangePasswordInput } = require('../validators/authValidator');
const { AUTH_COOKIE_NAME } = require('../middleware/authMiddleware');
const { BCRYPT_ROUNDS } = require('../db/seedAdmin');

function getCookieMaxAgeMs(expiresIn = config.auth.jwtExpiresIn) {
  const match = String(expiresIn).trim().match(/^(\d+)([smhd])$/i);
  if (!match) return 8 * 60 * 60 * 1000;
  const val = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return val * multipliers[unit];
}

function getCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.auth.cookieSecure,
    path: '/',
    maxAge: getCookieMaxAgeMs(),
  };
}

function createAuthController({
  adminModel = defaultAdminModel,
  auditService = defaultAuditService,
  jwtSecret,
} = {}) {
  async function login(req, res, next) {
    try {
      const secret = jwtSecret || config.auth.jwtSecret;
      if (!secret) {
        throw new AppError('JWT_SECRET is not configured on the server', 500, 'AUTH_MISCONFIGURED');
      }

      const { email, password } = validateLoginInput(req.body);
      const admin = await adminModel.findByEmail(email);

      if (!admin) {
        throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
      }

      const passwordMatches = await bcrypt.compare(password, admin.password_hash);
      if (!passwordMatches) {
        throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
      }

      const token = jwt.sign(
        {
          sub: admin.id,
          role: admin.role,
          email: admin.email,
        },
        secret,
        { expiresIn: config.auth.jwtExpiresIn }
      );

      await auditService.recordAuditLog({
        adminId: admin.id,
        action: 'ADMIN_LOGIN',
        description: `Admin ${admin.email} logged in`,
      });

      res.cookie(AUTH_COOKIE_NAME, token, getCookieOptions());
      res.json({
        ok: true,
        admin: {
          id: admin.id,
          name: admin.name,
          email: admin.email,
          role: admin.role,
          created_at: admin.created_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  async function logout(req, res, next) {
    try {
      if (req.admin) {
        await auditService.recordAuditLog({
          adminId: req.admin.id,
          action: 'ADMIN_LOGOUT',
          description: `Admin ${req.admin.email} logged out`,
        });
      }

      res.clearCookie(AUTH_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.auth.cookieSecure,
        path: '/',
      });

      res.json({ ok: true, message: 'Logged out successfully' });
    } catch (err) {
      next(err);
    }
  }

  async function me(req, res, next) {
    try {
      res.json({
        ok: true,
        admin: req.admin,
        session: req.authSession || null,
      });
    } catch (err) {
      next(err);
    }
  }

  async function changePassword(req, res, next) {
    try {
      const { currentPassword, newPassword } = validateChangePasswordInput(req.body);
      const adminRecord = await adminModel.findByIdWithPassword(req.admin.id);

      if (!adminRecord) {
        throw new AppError('Admin account not found', 404, 'NOT_FOUND');
      }

      const isValid = await bcrypt.compare(currentPassword, adminRecord.password_hash);
      if (!isValid) {
        throw new AppError('Current password is incorrect', 401, 'INVALID_CREDENTIALS');
      }

      const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
      await adminModel.updatePasswordHash(adminRecord.id, newHash);

      await auditService.recordAuditLog({
        adminId: adminRecord.id,
        action: 'ADMIN_CHANGE_PASSWORD',
        description: `Admin ${adminRecord.email} changed account password`,
      });

      res.json({
        ok: true,
        message: 'Password updated successfully',
      });
    } catch (err) {
      next(err);
    }
  }

  return {
    login,
    logout,
    me,
    changePassword,
  };
}

module.exports = {
  createAuthController,
  getCookieOptions,
};
