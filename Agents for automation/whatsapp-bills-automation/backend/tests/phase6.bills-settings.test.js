const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');

process.env.NODE_ENV = 'test';

const { createBillsController } = require('../src/controllers/billsController');
const { createDashboardController } = require('../src/controllers/dashboardController');
const { createSettingsController } = require('../src/controllers/settingsController');
const createBillsRouter = require('../src/routes/billsRoutes');
const createDashboardRouter = require('../src/routes/dashboardRoutes');
const createSettingsRouter = require('../src/routes/settingsRoutes');
const { errorHandler } = require('../src/middleware/errorHandler');

function mockAuth(role = 'admin') {
  return (req, _res, next) => {
    req.admin = { id: 1, name: 'Admin', email: 'admin@test.com', role };
    next();
  };
}

function mockRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.admin?.role)) {
      return res.status(403).json({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    return next();
  };
}

test('Phase 6 & 7: Failed upload retry, Drive link access, DB error handling, and settings updates', async () => {
  const bills = [
    {
      id: 1,
      bill_reference: 'BILL-1001',
      status: 'FAILED',
      retry_count: 0,
      google_drive_file_id: null,
      google_drive_url: null,
    },
    {
      id: 2,
      bill_reference: 'BILL-1002',
      status: 'UPLOADED',
      google_drive_file_id: 'drv-2',
      google_drive_url: 'https://drive.google.com/file/d/drv-2/view',
    },
  ];
  let requeuedBillId = null;
  let workerTriggered = false;
  const settingsStore = {
    whatsapp_phone_number_id: '111',
    meta_graph_version: 'v21.0',
    google_drive_folder_id: 'root',
    google_drive_destination_folder: 'Business Bills',
    max_file_size_mb: 15,
    allowed_mime_types: ['application/pdf'],
    require_registered_staff: true,
    enable_whatsapp_confirmations: false,
  };

  const billModel = {
    async listBills() {
      return { items: bills, pagination: { page: 1, limit: 25, total: 2, totalPages: 1 } };
    },
    async findById(id) {
      return bills.find((b) => b.id === Number(id)) || null;
    },
    async updateBill(id, fields) {
      const b = bills.find((x) => x.id === Number(id));
      Object.assign(b, fields);
      return b;
    },
    async getDashboardStats() {
      throw new Error('Simulated MySQL connection drop');
    },
  };

  const app = express();
  app.use(express.json());

  const billsController = createBillsController({
    billModel,
    jobModel: {
      async requeueByBillId(billId) {
        requeuedBillId = billId;
        return true;
      },
    },
    auditService: { async recordAuditLog() {} },
    worker: {
      triggerSoon() {
        workerTriggered = true;
      },
    },
  });

  const dashboardController = createDashboardController({ billModel });
  const settingsController = createSettingsController({
    settingsModel: {
      async getRuntimeSettings() {
        return settingsStore;
      },
      async upsertSettings(updates) {
        Object.assign(settingsStore, updates);
        return settingsStore;
      },
    },
    auditService: { async recordAuditLog() {} },
  });

  app.use(
    '/api/bills',
    createBillsRouter({
      controller: billsController,
      authMiddleware: mockAuth('admin'),
      roleMiddleware: mockRole,
    })
  );
  app.use(
    '/api/dashboard',
    createDashboardRouter({
      controller: dashboardController,
      authMiddleware: mockAuth('admin'),
    })
  );
  app.use(
    '/api/settings',
    createSettingsRouter({
      controller: settingsController,
      authMiddleware: mockAuth('admin'),
      roleMiddleware: mockRole,
    })
  );
  app.use(errorHandler);

  // Retry failed upload
  const retryRes = await request(app).post('/api/bills/1/retry');
  assert.equal(retryRes.status, 200);
  assert.equal(requeuedBillId, 1);
  assert.equal(workerTriggered, true);
  assert.equal(retryRes.body.bill.status, 'QUEUED');
  assert.equal(retryRes.body.bill.retry_count, 1);

  // Authorized drive link endpoint
  const driveLinkRes = await request(app).get('/api/bills/2/drive-link');
  assert.equal(driveLinkRes.status, 200);
  assert.equal(driveLinkRes.body.googleDriveFileId, 'drv-2');

  // Database failure returns structured 500 JSON
  const dbErrRes = await request(app).get('/api/dashboard/stats');
  assert.equal(dbErrRes.status, 500);
  assert.equal(dbErrRes.body.ok, false);

  // Settings update validation & persistence
  const badSettings = await request(app)
    .put('/api/settings')
    .send({ meta_graph_version: 'invalid-version' });
  assert.equal(badSettings.status, 400);

  const okSettings = await request(app)
    .put('/api/settings')
    .send({ max_file_size_mb: 20, enable_whatsapp_confirmations: true });
  assert.equal(okSettings.status, 200);
  assert.equal(okSettings.body.settings.max_file_size_mb, 20);
  assert.equal(okSettings.body.settings.enable_whatsapp_confirmations, true);
});
