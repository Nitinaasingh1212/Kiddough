const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

process.env.NODE_ENV = 'test';

const { loadConfig, validateEnv } = require('../src/config/env');
const logger = require('../src/utils/logger');
const { parseServiceAccountCredentials } = require('../src/config/googleDrive');
const { createApp } = require('../src/app');
const { closePool } = require('../src/config/database');

test('Phase 1: validateEnv rejects missing JWT_SECRET in strict production mode', () => {
  const cfg = loadConfig({
    NODE_ENV: 'production',
    DB_HOST: 'localhost',
    DB_NAME: 'whatsapp_bills_db',
    DB_USER: 'root',
    JWT_SECRET: '',
  });

  assert.throws(() => validateEnv(cfg, { strict: true }), /JWT_SECRET is missing/);
});

test('Phase 1: validateEnv succeeds with required fields and valid JWT_SECRET', () => {
  const cfg = loadConfig({
    NODE_ENV: 'production',
    DB_HOST: 'localhost',
    DB_NAME: 'whatsapp_bills_db',
    DB_USER: 'root',
    JWT_SECRET: 'a_very_secure_test_secret_key_over_32_characters_long',
  });

  const result = validateEnv(cfg, { strict: true });
  assert.equal(result.valid, true);
});

test('Phase 1: logger redacts sensitive keys recursively', () => {
  const sanitized = logger.sanitizeValue({
    whatsappAccessToken: 'secret-token-123',
    nested: {
      dbPassword: 'super-secret-password',
      private_key: '-----BEGIN PRIVATE KEY-----',
      safeField: 'visible-value',
    },
  });

  assert.equal(sanitized.whatsappAccessToken, '[REDACTED]');
  assert.equal(sanitized.nested.dbPassword, '[REDACTED]');
  assert.equal(sanitized.nested.private_key, '[REDACTED]');
  assert.equal(sanitized.nested.safeField, 'visible-value');
});

test('Phase 1: parseServiceAccountCredentials supports JSON and base64 JSON', () => {
  const sample = { client_email: 'bot@example.iam.gserviceaccount.com', private_key: 'key' };
  const fromJson = parseServiceAccountCredentials(JSON.stringify(sample));
  assert.equal(fromJson.client_email, sample.client_email);

  const encoded = Buffer.from(JSON.stringify(sample), 'utf8').toString('base64');
  const fromBase64 = parseServiceAccountCredentials(encoded);
  assert.equal(fromBase64.client_email, sample.client_email);
});

test('Phase 1: GET /health and GET /api/status respond cleanly', async () => {
  const app = createApp();

  const healthRes = await request(app).get('/health');
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.body.ok, true);
  assert.equal(healthRes.body.service, 'whatsapp-bills-automation-backend');
  assert.ok(['ok', 'degraded'].includes(healthRes.body.status));
  assert.equal(typeof healthRes.body.database.connected, 'boolean');

  const statusRes = await request(app).get('/api/status');
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.body.ok, true);
  assert.equal(statusRes.body.service, 'whatsapp-bills-automation-backend');

  const notFoundRes = await request(app).get('/api/does-not-exist');
  assert.equal(notFoundRes.status, 404);
  assert.equal(notFoundRes.body.ok, false);
  assert.equal(notFoundRes.body.error.code, 'ROUTE_NOT_FOUND');

  await closePool();
});
