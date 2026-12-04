const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const DEFAULT_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
];

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).trim().toLowerCase() === 'true';
}

function parseNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseCsv(value, fallback = []) {
  if (!value || !String(value).trim()) return fallback;
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function loadConfig(envSource = process.env) {
  const nodeEnv = envSource.NODE_ENV || 'development';

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test',
    storageMode:
      nodeEnv === 'production'
        ? 'mysql'
        : String(envSource.STORAGE_MODE || 'mysql').trim().toLowerCase(),
    port: parseNumber(envSource.PORT, 5000),
    frontendUrl: envSource.FRONTEND_URL || 'http://localhost:5173',
    serveFrontend: parseBoolean(envSource.SERVE_FRONTEND, false),
    workerPollMs: parseNumber(envSource.WORKER_POLL_MS, 5000),
    db: {
      host: envSource.DB_HOST || 'localhost',
      port: parseNumber(envSource.DB_PORT, 3306),
      name: envSource.DB_NAME || 'whatsapp_bills_db',
      user: envSource.DB_USER || 'root',
      password: envSource.DB_PASSWORD || '',
      connectionLimit: parseNumber(envSource.DB_POOL_LIMIT, 10),
    },
    auth: {
      jwtSecret: envSource.JWT_SECRET || '',
      jwtExpiresIn: envSource.JWT_EXPIRES_IN || '8h',
      cookieSecure: parseBoolean(envSource.COOKIE_SECURE, nodeEnv === 'production'),
    },
    whatsapp: {
      accessToken: envSource.WHATSAPP_ACCESS_TOKEN || '',
      phoneNumberId: envSource.WHATSAPP_PHONE_NUMBER_ID || '',
      verifyToken: envSource.WHATSAPP_VERIFY_TOKEN || '',
      appSecret: envSource.META_APP_SECRET || '',
      graphVersion: envSource.META_GRAPH_VERSION || 'v21.0',
      enableConfirmations: parseBoolean(envSource.ENABLE_WHATSAPP_CONFIRMATIONS, false),
    },
    googleDrive: {
      rootFolderId: envSource.GOOGLE_DRIVE_FOLDER_ID || '',
      serviceAccountJson: envSource.GOOGLE_SERVICE_ACCOUNT_JSON || '',
    },
    uploads: {
      maxFileSizeMb: parseNumber(envSource.MAX_FILE_SIZE_MB, 15),
      allowedMimeTypes: parseCsv(envSource.ALLOWED_MIME_TYPES, DEFAULT_ALLOWED_MIME_TYPES),
      allowedSenders: parseCsv(envSource.ALLOWED_SENDERS, []),
      requireRegisteredStaff: parseBoolean(envSource.REQUIRE_REGISTERED_STAFF, true),
    },
    redisUrl: envSource.REDIS_URL || '',
  };
}

function validateEnv(config = loadConfig(), options = {}) {
  const { strict = config.isProduction } = options;
  const errors = [];
  const warnings = [];

  if (!config.db.host) errors.push('DB_HOST is required');
  if (!config.db.name) errors.push('DB_NAME is required');
  if (!config.db.user) errors.push('DB_USER is required');

  if (!config.auth.jwtSecret) {
    const msg = 'JWT_SECRET is missing';
    if (strict) errors.push(msg);
    else warnings.push(`${msg} (required before enabling admin auth in Phase 2+)`);
  } else if (config.auth.jwtSecret.length < 32) {
    const msg = 'JWT_SECRET should be at least 32 characters long';
    if (strict) errors.push(msg);
    else warnings.push(msg);
  }

  const integrationVars = [
    ['WHATSAPP_ACCESS_TOKEN', config.whatsapp.accessToken],
    ['WHATSAPP_PHONE_NUMBER_ID', config.whatsapp.phoneNumberId],
    ['WHATSAPP_VERIFY_TOKEN', config.whatsapp.verifyToken],
    ['META_APP_SECRET', config.whatsapp.appSecret],
    ['GOOGLE_DRIVE_FOLDER_ID', config.googleDrive.rootFolderId],
    ['GOOGLE_SERVICE_ACCOUNT_JSON', config.googleDrive.serviceAccountJson],
  ];

  for (const [key, val] of integrationVars) {
    if (!val) {
      warnings.push(`${key} is not configured yet`);
    }
  }

  if (errors.length > 0) {
    const error = new Error(`Environment validation failed: ${errors.join('; ')}`);
    error.validationErrors = errors;
    throw error;
  }

  return { valid: true, errors, warnings };
}

const config = loadConfig();

module.exports = {
  config,
  loadConfig,
  validateEnv,
  DEFAULT_ALLOWED_MIME_TYPES,
};
