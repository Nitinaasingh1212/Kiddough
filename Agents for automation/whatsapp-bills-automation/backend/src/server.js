const { config, validateEnv } = require('./config/env');
const { checkDatabaseConnection, closePool } = require('./config/database');
const logger = require('./utils/logger');
const { createApp } = require('./app');
const { defaultWorker } = require('./jobs/billQueueWorker');

async function startServer() {
  const validation = validateEnv(config);
  if (validation.warnings.length > 0) {
    logger.warn('Startup environment warnings', { warnings: validation.warnings });
  }

  const dbStatus = await checkDatabaseConnection();
  if (dbStatus.connected) {
    logger.info('MySQL database connection verified', { latencyMs: dbStatus.latencyMs });
  } else {
    logger.warn('MySQL database is not reachable at startup; continuing in degraded mode', {
      reason: dbStatus.error,
    });
  }

  await defaultWorker.start();

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info('WhatsApp Bills Automation backend listening', {
      port: config.port,
      nodeEnv: config.nodeEnv,
    });
  });

  const shutdown = async (signal) => {
    logger.info('Shutdown signal received', { signal });
    defaultWorker.stop();
    server.close(async () => {
      await closePool();
      logger.info('HTTP server, queue worker, and MySQL pool closed');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return { app, server };
}

if (require.main === module) {
  startServer().catch((err) => {
    logger.error('Fatal startup error', { error: err.message });
    process.exit(1);
  });
}

module.exports = {
  startServer,
};
