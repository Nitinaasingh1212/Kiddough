const jwt = require('jsonwebtoken');
const AppError = require('../utils/AppError');
const { config } = require('../config/env');
const defaultAdminModel = require('../models/adminModel');

const AUTH_COOKIE_NAME = 'wa_bills_token';

function extractTokenFromRequest(req) {
  if (req.cookies && req.cookies[AUTH_COOKIE_NAME]) {
    return req.cookies[AUTH_COOKIE_NAME];
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  return null;
}

function createAuthMiddleware({ adminModel = defaultAdminModel, jwtSecret } = {}) {
  async function authenticateAdmin(req, _res, next) {
    try {
      const secret = jwtSecret || config.auth.jwtSecret;
      if (!secret) {
        throw new AppError('Server authentication secret is not configured', 500, 'AUTH_MISCONFIGURED');
      }

      const token = extractTokenFromRequest(req);
      if (!token) {
        throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
      }

      let decoded;
      try {
        decoded = jwt.verify(token, secret);
      } catch (err) {
        throw new AppError('Session expired or invalid token', 401, 'INVALID_TOKEN');
      }

      const admin = await adminModel.findById(decoded.sub);
      if (!admin) {
        throw new AppError('Authenticated account no longer exists', 401, 'UNAUTHORIZED');
      }

      req.admin = admin;
      req.authSession = {
        issuedAt: decoded.iat ? new Date(decoded.iat * 1000).toISOString() : null,
        expiresAt: decoded.exp ? new Date(decoded.exp * 1000).toISOString() : null,
      };
      next();
    } catch (err) {
      next(err);
    }
  }

  function requireRole(...allowedRoles) {
    return (req, _res, next) => {
      if (!req.admin) {
        return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      }
      if (!allowedRoles.includes(req.admin.role)) {
        return next(
          new AppError('You do not have permission to perform this action', 403, 'FORBIDDEN')
        );
      }
      return next();
    };
  }

  return {
    authenticateAdmin,
    requireRole,
  };
}

const defaultMiddleware = createAuthMiddleware();

module.exports = {
  AUTH_COOKIE_NAME,
  extractTokenFromRequest,
  createAuthMiddleware,
  authenticateAdmin: defaultMiddleware.authenticateAdmin,
  requireRole: defaultMiddleware.requireRole,
};
