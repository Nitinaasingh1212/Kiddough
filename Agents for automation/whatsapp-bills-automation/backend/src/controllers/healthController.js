const { config } = require('../config/env');
const { checkDatabaseConnection } = require('../config/database');
const { getDriveConfigStatus } = require('../config/googleDrive');

async function getHealth(req, res, next) {
  try {
    const dbStatus = await checkDatabaseConnection();
    const driveStatus = getDriveConfigStatus();

    const whatsappConfigured = Boolean(
      config.whatsapp.accessToken &&
      config.whatsapp.phoneNumberId &&
      config.whatsapp.verifyToken &&
      config.whatsapp.appSecret
    );

    const overallOk = dbStatus.connected;
    const statusCode = req.query.strict === 'true' && !overallOk ? 503 : 200;

    res.status(statusCode).json({
      ok: true,
      service: 'whatsapp-bills-automation-backend',
      status: overallOk ? 'ok' : 'degraded',
      environment: config.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      database: dbStatus,
      integrations: {
        whatsappConfigured,
        googleDriveConfigured: driveStatus.configured,
        redisConfigured: Boolean(config.redisUrl),
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getHealth,
};
