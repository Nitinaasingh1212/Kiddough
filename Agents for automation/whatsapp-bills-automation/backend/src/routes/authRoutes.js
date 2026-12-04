const express = require('express');
const rateLimit = require('express-rate-limit');
const { createAuthController } = require('../controllers/authController');
const { authenticateAdmin } = require('../middleware/authMiddleware');

function createAuthRouter({
  controller = createAuthController(),
  authMiddleware = authenticateAdmin,
  disableRateLimit = process.env.NODE_ENV === 'test',
} = {}) {
  const router = express.Router();

  const loginLimiter = disableRateLimit
    ? (_req, _res, next) => next()
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 15,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          ok: false,
          error: {
            code: 'LOGIN_RATE_LIMITED',
            message: 'Too many login attempts. Please wait 15 minutes and try again.',
          },
        },
      });

  router.post('/login', loginLimiter, controller.login);
  router.post('/logout', (req, res, next) => {
    // Allow logout even if token expired so cookie is always cleared; attach admin if valid
    authMiddleware(req, res, () => controller.logout(req, res, next));
  });
  router.get('/me', authMiddleware, controller.me);
  router.post('/change-password', authMiddleware, controller.changePassword);

  return router;
}

module.exports = createAuthRouter;
