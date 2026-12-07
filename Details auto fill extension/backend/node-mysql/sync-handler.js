'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const Security = require('../../extension/core/security.js');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

function loadEnvFile(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return {};
  const content = fs.readFileSync(envPath, 'utf8');
  const parsed = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim();
    parsed[key] = val;
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
  return parsed;
}

function isProduction() {
  return String(process.env.NODE_ENV || '').toLowerCase() === 'production';
}

function getDbConfig() {
  loadEnvFile();
  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME || '',
    user: process.env.DB_USER || '',
    password: process.env.DB_PASS || '',
    apiToken: process.env.SMARTFILL_API_TOKEN || '',
    // Never in production: behind Hostinger's reverse proxy every request arrives from 127.0.0.1,
    // so the loopback bypass would let anyone skip the token check.
    allowLocalExtensionSync:
      !isProduction() && String(process.env.ALLOW_LOCAL_EXTENSION_SYNC || '').toLowerCase() === 'true'
  };
}

let pool = null;
let schemaInitialized = false;

async function getPool() {
  const cfg = getDbConfig();
  if (!cfg.database || !cfg.user) {
    throw new Error('Missing DB_NAME or DB_USER in .env');
  }
  if (!pool) {
    pool = mysql.createPool({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      waitForConnections: true,
      connectionLimit: 5,
      charset: 'utf8mb4'
    });
  }
  if (!schemaInitialized) {
    await ensureSchema(pool);
    schemaInitialized = true;
  }
  return pool;
}

async function ensureSchema(dbPool) {
  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS smartfill_profiles (
      id VARCHAR(100) NOT NULL,
      profile_name VARCHAR(150) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 0,
      profile_data LONGTEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS smartfill_profile_fields (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      profile_id VARCHAR(100) NOT NULL,
      profile_name VARCHAR(150) NOT NULL,
      field_key VARCHAR(150) NOT NULL,
      field_label VARCHAR(255) NOT NULL,
      field_value TEXT NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_profile_field (profile_id, field_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS smartfill_compatibility_reports (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      hostname VARCHAR(255) NOT NULL,
      form_name VARCHAR(255) NOT NULL,
      adapter_name VARCHAR(64) NOT NULL DEFAULT 'generic',
      total_detected INT NOT NULL DEFAULT 0,
      supported_count INT NOT NULL DEFAULT 0,
      unsupported_count INT NOT NULL DEFAULT 0,
      sensitive_excluded_count INT NOT NULL DEFAULT 0,
      average_confidence DECIMAL(4,2) NOT NULL DEFAULT 0.00,
      status VARCHAR(64) NOT NULL DEFAULT 'Testing Required',
      errors_json LONGTEXT NULL,
      report_json LONGTEXT NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_host_form (hostname, form_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

function compactProfileDataForStorage(cleanData) {
  const compact = {};
  for (const [key, value] of Object.entries(cleanData || {})) {
    if (key === 'customFields') {
      if (Array.isArray(value) && value.length > 0) compact.customFields = value;
      continue;
    }
    if (key === 'hiddenFields') {
      if (Array.isArray(value) && value.length > 0) compact.hiddenFields = value;
      continue;
    }
    if (key === 'fieldLabels') {
      if (value && Object.keys(value).length > 0) compact.fieldLabels = value;
      continue;
    }
    if (typeof value === 'string' && value.trim() === '') continue;
    if (value != null) compact[key] = value;
  }
  return compact;
}

function extractReadableFieldRows(profileId, profileName, cleanData) {
  const rows = [];
  const labelOverrides = (cleanData && cleanData.fieldLabels) || {};
  for (const [key, value] of Object.entries(cleanData || {})) {
    if (key === 'customFields' || key === 'hiddenFields' || key === 'fieldLabels') continue;
    const valStr = value != null ? String(value).trim() : '';
    if (!valStr) continue;
    rows.push({
      profileId,
      profileName,
      fieldKey: key,
      fieldLabel: String(labelOverrides[key] || key),
      fieldValue: valStr
    });
  }
  if (Array.isArray(cleanData && cleanData.customFields)) {
    for (const cf of cleanData.customFields) {
      if (!cf || !cf.label) continue;
      rows.push({
        profileId,
        profileName,
        fieldKey: String(cf.id || cf.label).slice(0, 150),
        fieldLabel: String(cf.label).slice(0, 255),
        fieldValue: String(cf.value || '')
      });
    }
  }
  return rows;
}

async function syncReadableFieldRows(conn, profiles) {
  await conn.execute('DELETE FROM smartfill_profile_fields');
  for (const p of profiles) {
    const rows = extractReadableFieldRows(p.id, p.name, p.data);
    for (const r of rows) {
      await conn.execute(
        `INSERT INTO smartfill_profile_fields (profile_id, profile_name, field_key, field_label, field_value)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           profile_name = VALUES(profile_name),
           field_label = VALUES(field_label),
           field_value = VALUES(field_value)`,
        [r.profileId, r.profileName, r.fieldKey, r.fieldLabel, r.fieldValue]
      );
    }
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(JSON.stringify(payload));
}

function isLoopbackAddress(addr) {
  const ip = String(addr || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function isTrustedLocalOrigin(origin) {
  if (!origin) return true;
  return /^(chrome-extension:\/\/[a-z0-9]+|https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/i.test(origin);
}

function isAuthorized(req, cfg) {
  if (cfg.allowLocalExtensionSync && isLoopbackAddress(req.socket && req.socket.remoteAddress) && isTrustedLocalOrigin(req.headers.origin)) {
    return true;
  }
  const expectedToken = cfg.apiToken;
  if (!expectedToken) return false;
  const auth = req.headers.authorization || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const provided = match[1].trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (_err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function handleSyncRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    res.end();
    return;
  }

  const cfg = getDbConfig();
  if (!cfg.allowLocalExtensionSync && !cfg.apiToken) {
    sendJson(res, 500, { ok: false, error: 'SMARTFILL_API_TOKEN is not configured in .env' });
    return;
  }
  if (!isAuthorized(req, cfg)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Bearer token' });
    return;
  }

  const parsedUrl = new URL(req.url, 'http://127.0.0.1');
  const resource = parsedUrl.searchParams.get('resource') || '';

  try {
    const dbPool = await getPool();

    if (resource === 'health' && req.method === 'GET') {
      await dbPool.query('SELECT 1');
      sendJson(res, 200, { ok: true, database: `connected (${cfg.database})`, timestamp: new Date().toISOString() });
      return;
    }

    if (resource === 'profiles' && req.method === 'GET') {
      const [rows] = await dbPool.query(
        'SELECT id, profile_name, is_active, profile_data, updated_at FROM smartfill_profiles ORDER BY updated_at ASC'
      );
      let activeProfileId = null;
      const profiles = rows.map((row) => {
        let decoded = {};
        try {
          decoded = JSON.parse(row.profile_data || '{}');
        } catch (_err) {
          decoded = {};
        }
        if (Number(row.is_active) === 1) {
          activeProfileId = row.id;
        }
        return {
          id: String(row.id),
          name: String(row.profile_name),
          data: Security.sanitizeProfileForStorage(decoded).sanitized,
          updatedAt: row.updated_at
        };
      });
      if (!activeProfileId && profiles.length > 0) {
        activeProfileId = profiles[0].id;
      }
      sendJson(res, 200, { ok: true, activeProfileId, profiles });
      return;
    }

    if (resource === 'profiles' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body || !Array.isArray(body.profiles)) {
        sendJson(res, 400, { ok: false, error: 'Invalid payload: expected { activeProfileId, profiles }' });
        return;
      }
      const conn = await dbPool.getConnection();
      try {
        await conn.beginTransaction();
        const ids = [];
        const syncedProfiles = [];
        for (const profile of body.profiles) {
          if (!profile || !profile.id) continue;
          const id = String(profile.id).slice(0, 100);
          const name = String(profile.name || 'Default Profile').trim().slice(0, 150) || 'Default Profile';
          const cleanData = Security.sanitizeProfileForStorage(profile.data || {}).sanitized;
          const compactData = compactProfileDataForStorage(cleanData);
          const isActive = id === body.activeProfileId ? 1 : 0;

          await conn.execute(
            `INSERT INTO smartfill_profiles (id, profile_name, is_active, profile_data)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               profile_name = VALUES(profile_name),
               is_active = VALUES(is_active),
               profile_data = VALUES(profile_data)`,
            [id, name, isActive, JSON.stringify(compactData)]
          );
          ids.push(id);
          syncedProfiles.push({ id, name, data: cleanData });
        }

        if (ids.length > 0) {
          const placeholders = ids.map(() => '?').join(',');
          await conn.execute(`DELETE FROM smartfill_profiles WHERE id NOT IN (${placeholders})`, ids);
        }

        await syncReadableFieldRows(conn, syncedProfiles);
        await conn.commit();
        sendJson(res, 200, { ok: true, savedProfiles: ids.length });
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      return;
    }

    if (resource === 'reports' && req.method === 'GET') {
      const [rows] = await dbPool.query(
        'SELECT report_json FROM smartfill_compatibility_reports ORDER BY updated_at DESC LIMIT 50'
      );
      const reports = [];
      for (const row of rows) {
        try {
          reports.push(JSON.parse(row.report_json));
        } catch (_err) {
          // Skip malformed record
        }
      }
      sendJson(res, 200, { ok: true, reports });
      return;
    }

    if (resource === 'reports' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body || !Array.isArray(body.reports)) {
        sendJson(res, 400, { ok: false, error: 'Invalid payload: expected { reports }' });
        return;
      }
      let saved = 0;
      for (const report of body.reports) {
        if (!report || !report.hostname) continue;
        await dbPool.execute(
          `INSERT INTO smartfill_compatibility_reports
             (hostname, form_name, adapter_name, total_detected, supported_count, unsupported_count, sensitive_excluded_count, average_confidence, status, errors_json, report_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             adapter_name = VALUES(adapter_name),
             total_detected = VALUES(total_detected),
             supported_count = VALUES(supported_count),
             unsupported_count = VALUES(unsupported_count),
             sensitive_excluded_count = VALUES(sensitive_excluded_count),
             average_confidence = VALUES(average_confidence),
             status = VALUES(status),
             errors_json = VALUES(errors_json),
             report_json = VALUES(report_json)`,
          [
            String(report.hostname).slice(0, 255),
            String(report.formName || 'Web Form').slice(0, 255),
            String(report.adapterName || 'generic').slice(0, 64),
            Number(report.totalDetected || 0),
            Number(report.supportedCount || 0),
            Number(report.unsupportedCount || 0),
            Number(report.sensitiveExcludedCount || 0),
            Number(report.averageConfidence || 0),
            String(report.status || 'Testing Required').slice(0, 64),
            JSON.stringify(report.errors || []),
            JSON.stringify(report)
          ]
        );
        saved += 1;
      }
      sendJson(res, 200, { ok: true, savedReports: saved });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Unknown resource or HTTP method' });
  } catch (err) {
    const message = err && err.message ? err.message : 'Database sync error';
    if (message === 'Payload too large' || message === 'Invalid JSON body') {
      sendJson(res, 400, { ok: false, error: message });
      return;
    }
    console.error('[smartfill] sync error:', message);
    sendJson(res, 500, { ok: false, error: isProduction() ? 'Database sync error' : message });
  }
}

module.exports = {
  loadEnvFile,
  getDbConfig,
  getPool,
  ensureSchema,
  compactProfileDataForStorage,
  extractReadableFieldRows,
  syncReadableFieldRows,
  handleSyncRequest
};
