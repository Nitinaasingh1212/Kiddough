'use strict';

/**
 * SmartFill Sync API – production entry point (Hostinger Node.js hosting / VPS).
 *
 *   GET  /                      -> service info (no auth)
 *   *    /api/sync?resource=... -> sync API (Bearer token)
 *
 * Config comes from environment variables (hPanel) or a .env file next to this file.
 */

const http = require('http');
const { handleSyncRequest, loadEnvFile } = require('./backend/node-mysql/sync-handler.js');

loadEnvFile();
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';

const PORT = Number(process.env.PORT || 3000);

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0].replace(/\/+$/, '') || '/';

  if (reqPath === '/api/sync') {
    handleSyncRequest(req, res);
    return;
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (reqPath === '/' && req.method === 'GET') {
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true, service: 'smartfill-sync-api', endpoint: '/api/sync' }));
    return;
  }
  res.writeHead(404);
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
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
