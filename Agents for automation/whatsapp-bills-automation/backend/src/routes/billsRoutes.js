const express = require('express');
const { createBillsController } = require('../controllers/billsController');
const { authenticateAdmin, requireRole } = require('../middleware/authMiddleware');

function createBillsRouter({
  controller = createBillsController(),
  authMiddleware = authenticateAdmin,
  roleMiddleware = requireRole,
} = {}) {
  const router = express.Router();

  router.use(authMiddleware);

  router.get('/', controller.listBills);
  router.get('/:id', controller.getBillById);
  router.get('/:id/drive-link', controller.getDriveLink);
  router.get('/:id/download', controller.downloadBillFile);
  router.post('/:id/retry', roleMiddleware('super_admin', 'admin'), controller.retryBillUpload);

  return router;
}

module.exports = createBillsRouter;
