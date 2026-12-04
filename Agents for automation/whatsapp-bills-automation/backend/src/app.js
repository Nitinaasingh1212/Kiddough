const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const { config } = require('./config/env');
const requestLogger = require('./middleware/requestLogger');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const healthRoutes = require('./routes/healthRoutes');
const createAuthRouter = require('./routes/authRoutes');
const createStaffRouter = require('./routes/staffRoutes');
const createBillsRouter = require('./routes/billsRoutes');
const createDashboardRouter = require('./routes/dashboardRoutes');
const createSettingsRouter = require('./routes/settingsRoutes');
const createWebhookRouter = require('./routes/webhookRoutes');

function createApp(customRouters = {}) {
  const app = express();

  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: config.frontendUrl,
      credentials: true,
    })
  );
  app.use(cookieParser());

  // Preserve rawBody for Meta X-Hub-Signature-256 verification on /webhook
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        if (req.originalUrl && req.originalUrl.startsWith('/webhook')) {
          req.rawBody = buf;
        }
      },
    })
  );
  app.use(express.urlencoded({ extended: true }));

  if (!config.isTest) {
    app.use(requestLogger);
  }

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      ok: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests, please try again later.',
      },
    },
  });

  if (!config.isTest) {
    app.use('/api', apiLimiter);
  }

  app.use('/', healthRoutes);
  app.use('/webhook', customRouters.webhookRouter || createWebhookRouter());
  app.use('/api/auth', customRouters.authRouter || createAuthRouter());
  app.use('/api/staff', customRouters.staffRouter || createStaffRouter());
  app.use('/api/bills', customRouters.billsRouter || createBillsRouter());
  app.use('/api/dashboard', customRouters.dashboardRouter || createDashboardRouter());
  app.use('/api/settings', customRouters.settingsRouter || createSettingsRouter());

  app.get('/api/status', (_req, res) => {
    res.json({
      ok: true,
      service: 'whatsapp-bills-automation-backend',
      version: '1.0.0',
      message: 'WhatsApp Bills Automation API online',
    });
  });

  if (config.serveFrontend) {
    const distDir = path.resolve(__dirname, '../../frontend/dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (
          req.path.startsWith('/api') ||
          req.path.startsWith('/webhook') ||
          req.path === '/health'
        ) {
          return next();
        }
        return res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = {
  createApp,
};
