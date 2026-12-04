const AppError = require('../utils/AppError');
const { config } = require('../config/env');
const logger = require('../utils/logger');
const { verifyWebhookSignature } = require('../services/whatsappService');
const { defaultBillService } = require('../services/billService');
const { defaultWorker } = require('../jobs/billQueueWorker');

function createWebhookController({
  billService = defaultBillService,
  worker = defaultWorker,
  verifyToken,
  appSecret,
} = {}) {
  function verifyWebhook(req, res, next) {
    try {
      const mode = req.query['hub.mode'];
      const token = req.query['hub.verify_token'];
      const challenge = req.query['hub.challenge'];
      const expectedToken = verifyToken || config.whatsapp.verifyToken;

      if (!expectedToken) {
        throw new AppError(
          'WHATSAPP_VERIFY_TOKEN is not configured on the server',
          500,
          'WEBHOOK_MISCONFIGURED'
        );
      }

      if (mode === 'subscribe' && token === expectedToken) {
        logger.info('WhatsApp webhook verification succeeded');
        return res.status(200).send(String(challenge || ''));
      }

      logger.warn('WhatsApp webhook verification failed', { mode });
      return res.status(403).json({
        ok: false,
        error: {
          code: 'WEBHOOK_VERIFICATION_FAILED',
          message: 'Webhook verification token mismatch',
        },
      });
    } catch (err) {
      return next(err);
    }
  }

  async function receiveWebhook(req, res, next) {
    try {
      const secret = appSecret !== undefined ? appSecret : config.whatsapp.appSecret;
      const signature = req.headers['x-hub-signature-256'];
      const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');

      if (!verifyWebhookSignature(rawBody, signature, secret)) {
        logger.warn('Rejected webhook with invalid X-Hub-Signature-256');
        return res.status(401).json({
          ok: false,
          error: {
            code: 'INVALID_WEBHOOK_SIGNATURE',
            message: 'Invalid webhook signature',
          },
        });
      }

      if (req.body?.object && req.body.object !== 'whatsapp_business_account') {
        return res.status(200).json({ ok: true, ignored: true });
      }

      const results = await billService.handleIncomingWebhook(req.body, {
        onJobQueued: () => {
          if (worker && typeof worker.triggerSoon === 'function') {
            worker.triggerSoon();
          }
        },
      });

      return res.status(200).json({
        ok: true,
        processed: results,
      });
    } catch (err) {
      return next(err);
    }
  }

  return {
    verifyWebhook,
    receiveWebhook,
  };
}

module.exports = {
  createWebhookController,
};
