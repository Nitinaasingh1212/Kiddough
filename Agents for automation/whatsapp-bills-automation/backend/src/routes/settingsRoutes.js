const express = require('express');
const { createSettingsController } = require('../controllers/settingsController');
const { authenticateAdmin, requireRole } = require('../middleware/authMiddleware');

function createSettingsRouter({
  controller = createSettingsController(),
  authMiddleware = authenticateAdmin,
  roleMiddleware = requireRole,
} = {}) {
  const router = express.Router();

  router.use(authMiddleware);

  router.get('/', controller.getSettings);
  router.put('/', roleMiddleware('super_admin', 'admin'), controller.updateSettings);

  return router;
}

module.exports = createSettingsRouter;
