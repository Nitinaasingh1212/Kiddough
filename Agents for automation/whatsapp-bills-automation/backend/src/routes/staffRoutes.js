const express = require('express');
const { createStaffController } = require('../controllers/staffController');
const { authenticateAdmin, requireRole } = require('../middleware/authMiddleware');

function createStaffRouter({
  controller = createStaffController(),
  authMiddleware = authenticateAdmin,
  roleMiddleware = requireRole,
} = {}) {
  const router = express.Router();

  router.use(authMiddleware);

  router.get('/', controller.listStaff);
  router.get('/:id/bills', controller.getStaffBills);
  router.post('/', roleMiddleware('super_admin', 'admin'), controller.createStaff);
  router.put('/:id', roleMiddleware('super_admin', 'admin'), controller.updateStaff);
  router.delete('/:id', roleMiddleware('super_admin', 'admin'), controller.deleteStaff);

  return router;
}

module.exports = createStaffRouter;
