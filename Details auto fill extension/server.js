'use strict';

/**
 * SmartFill Sync API + web dashboard – production entry point (Hostinger Node.js hosting / VPS).
 *
 *   GET  /                      -> redirects to the dashboard
 *   GET  /dashboard/...         -> SmartFill dashboard (static; data needs the API token)
 *   GET  /core/..., /assets/... -> scripts and icons the dashboard loads
 *   GET  /health                -> service info (no auth)
 *   *    /api/sync?resource=... -> sync API (Bearer token)
 *
 * Config comes from environment variables (hPanel) or a .env file next to this file.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { handleSyncRequest, loadEnvFile } = require('./backend/node-mysql/sync-handler.js');

loadEnvFile();
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';

const PORT = Number(process.env.PORT || 3000);
const EXTENSION_ROOT = path.join(__dirname, 'extension');
const STATIC_DIRS = ['dashboard', 'core', 'assets'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function serveStatic(reqPath, res) {
  let rel = decodeURIComponent(reqPath);
  if (rel === '/dashboard') {
    // trailing slash matters: index.html loads styles.css and ../core/*.js relative to it
    res.writeHead(301, { Location: '/dashboard/' });
    res.end();
    return true;
  }
  if (rel === '/dashboard/') rel = '/dashboard/index.html';

  const topDir = rel.split('/')[1];
  if (!STATIC_DIRS.includes(topDir)) return false;

  const resolved = path.resolve(EXTENSION_ROOT, '.' + rel);
  if (!resolved.startsWith(EXTENSION_ROOT + path.sep)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden' });
    return true;
  }

  fs.readFile(resolved, (err, data) => {
    if (err) {
      sendJson(res, 404, { ok: false, error: 'Not found' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(resolved)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(data);
  });
  return true;
}

const server = http.createServer((req, res) => {
  const rawPath = (req.url || '/').split('?')[0];
  const reqPath = rawPath.replace(/\/+$/, '') || '/';

  if (reqPath === '/api/sync') {
    handleSyncRequest(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  if (reqPath === '/') {
    res.writeHead(302, { Location: '/dashboard/' });
    res.end();
    return;
  }

  if (reqPath === '/health') {
    sendJson(res, 200, { ok: true, service: 'smartfill-sync-api', endpoint: '/api/sync' });
    return;
  }

  try {
    if (serveStatic(rawPath, res)) return;
  } catch (_err) {
    sendJson(res, 400, { ok: false, error: 'Bad request' });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, () => {
  console.log(`SmartFill Sync API listening on port ${PORT} (${process.env.NODE_ENV})`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
