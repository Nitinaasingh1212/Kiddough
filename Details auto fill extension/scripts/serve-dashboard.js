'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { handleSyncRequest } = require('../backend/node-mysql/sync-handler.js');

const EXTENSION_ROOT = path.resolve(__dirname, '..', 'extension');
const MOCKS_ROOT = path.resolve(__dirname, '..', 'tests', 'mocks');
const PORT = Number(process.env.PORT || 4173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
};

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];
  if (reqPath === '/api/sync') {
    handleSyncRequest(req, res);
    return;
  }

  let baseRoot = EXTENSION_ROOT;
  let relativePath = reqPath === '/' ? '/dashboard/index.html' : reqPath;

  if (reqPath.startsWith('/mock/')) {
    baseRoot = MOCKS_ROOT;
    relativePath = reqPath.slice('/mock'.length);
  }

  const resolved = path.resolve(baseRoot, '.' + relativePath);

  if (!resolved.startsWith(baseRoot)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SmartFill Dashboard running at http://127.0.0.1:${PORT}/dashboard/index.html`);
});

