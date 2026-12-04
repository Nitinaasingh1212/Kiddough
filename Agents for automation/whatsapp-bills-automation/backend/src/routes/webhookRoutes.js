const express = require('express');
const { createWebhookController } = require('../controllers/webhookController');

function createWebhookRouter({ controller = createWebhookController() } = {}) {
  const router = express.Router();

  router.get('/', controller.verifyWebhook);
  router.post('/', controller.receiveWebhook);

  return router;
}

module.exports = createWebhookRouter;
