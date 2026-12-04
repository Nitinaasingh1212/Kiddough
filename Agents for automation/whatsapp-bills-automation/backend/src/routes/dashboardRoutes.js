const express = require('express');
const { createDashboardController } = require('../controllers/dashboardController');
const { authenticateAdmin } = require('../middleware/authMiddleware');

function createDashboardRouter({
  controller = createDashboardController(),
  authMiddleware = authenticateAdmin,
} = {}) {
  const router = express.Router();

  router.use(authMiddleware);

  router.get('/stats', controller.getStats);
  router.get('/activity', controller.getActivity);
  router.get('/analytics', controller.getAnalytics);

  return router;
}

module.exports = createDashboardRouter;
