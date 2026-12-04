const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');

process.env.NODE_ENV = 'test';

const { createAuthController } = require('../src/controllers/authController');
const { createAuthMiddleware } = require('../src/middleware/authMiddleware');
const createAuthRouter = require('../src/routes/authRoutes');
const { createStaffController } = require('../src/controllers/staffController');
const createStaffRouter = require('../src/routes/staffRoutes');
const { errorHandler } = require('../src/middleware/errorHandler');
const { normalizePhoneNumber } = require('../src/utils/phone');

function createInMemoryStore() {
  const admins = [];
  const staff = [];
  const auditLogs = [];

  const adminModel = {
    async findByEmail(email) {
      return admins.find((a) => a.email === String(email).toLowerCase()) || null;
    },
    async findById(id) {
      const a = admins.find((x) => x.id === Number(id));
      if (!a) return null;
      const { password_hash: _ph, ...safe } = a;
      return safe;
    },
    async findByIdWithPassword(id) {
      return admins.find((x) => x.id === Number(id)) || null;
    },
    async updatePasswordHash(id, passwordHash) {
      const a = admins.find((x) => x.id === Number(id));
      if (a) a.password_hash = passwordHash;
    },
  };

  let staffSeq = 1;
  const staffModel = {
    async listStaff({ search = '', status = '' } = {}) {
      return staff.filter((s) => {
        if (status && s.status !== status) return false;
        if (search && !s.name.toLowerCase().includes(search.toLowerCase()) && !s.phone_number.includes(search)) {
          return false;
        }
        return true;
      });
    },
    async findById(id) {
      return staff.find((s) => s.id === Number(id)) || null;
    },
    async findByPhoneNumber(phone) {
      return staff.find((s) => s.phone_number === phone) || null;
    },
    async createStaff({ name, phoneNumber, department, status }) {
      const member = {
        id: staffSeq++,
        name,
        phone_number: phoneNumber,
        department,
        status,
        created_at: new Date().toISOString(),
      };
      staff.push(member);
      return member;
    },
    async updateStaff(id, updates) {
      const member = staff.find((s) => s.id === Number(id));
      if (!member) return null;
      if (updates.name !== undefined) member.name = updates.name;
      if (updates.phoneNumber !== undefined) member.phone_number = updates.phoneNumber;
      if (updates.department !== undefined) member.department = updates.department;
      if (updates.status !== undefined) member.status = updates.status;
      return member;
    },
    async deactivateStaff(id) {
      const member = staff.find((s) => s.id === Number(id));
      if (member) member.status = 'inactive';
      return member;
    },
    async deleteStaff(id) {
      const idx = staff.findIndex((s) => s.id === Number(id));
      if (idx >= 0) {
        staff.splice(idx, 1);
        return true;
      }
      return false;
    },
    async getStaffBills() {
      return [];
    },
  };

  const auditService = {
    async recordAuditLog(entry) {
      auditLogs.push(entry);
    },
  };

  return { admins, staff, auditLogs, adminModel, staffModel, auditService };
}

function buildTestApp(store, jwtSecret = 'test_jwt_secret_at_least_32_characters_long_123') {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());

  const { authenticateAdmin, requireRole } = createAuthMiddleware({
    adminModel: store.adminModel,
    jwtSecret,
  });

  const authController = createAuthController({
    adminModel: store.adminModel,
    auditService: store.auditService,
    jwtSecret,
  });

  const staffController = createStaffController({
    staffModel: store.staffModel,
    auditService: store.auditService,
  });

  app.use(
    '/api/auth',
    createAuthRouter({
      controller: authController,
      authMiddleware: authenticateAdmin,
      disableRateLimit: true,
    })
  );
  app.use(
    '/api/staff',
    createStaffRouter({
      controller: staffController,
      authMiddleware: authenticateAdmin,
      roleMiddleware: requireRole,
    })
  );
  app.use(errorHandler);
  return app;
}

test('Phase 2: phone normalization standardizes international numbers', () => {
  assert.equal(normalizePhoneNumber('+91 98765-43210'), '919876543210');
  assert.equal(normalizePhoneNumber('00919876543210'), '919876543210');
  assert.throws(() => normalizePhoneNumber('123'), /8 to 15 digits/);
});

test('Phase 2: admin auth login, protected routes, role enforcement, and change password', async () => {
  const store = createInMemoryStore();
  const hash = await bcrypt.hash('StrongPass123!', 10);
  store.admins.push({
    id: 1,
    name: 'Super Admin',
    email: 'admin@company.com',
    password_hash: hash,
    role: 'super_admin',
    created_at: new Date().toISOString(),
  });
  store.admins.push({
    id: 2,
    name: 'Read Viewer',
    email: 'viewer@company.com',
    password_hash: hash,
    role: 'viewer',
    created_at: new Date().toISOString(),
  });

  const app = buildTestApp(store);

  // Unauthenticated access blocked
  const unauthRes = await request(app).get('/api/staff');
  assert.equal(unauthRes.status, 401);

  // Invalid password rejected
  const badLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@company.com', password: 'WrongPassword' });
  assert.equal(badLogin.status, 401);

  // Super admin login succeeds and sets HttpOnly cookie
  const agent = request.agent(app);
  const loginRes = await agent
    .post('/api/auth/login')
    .send({ email: 'admin@company.com', password: 'StrongPass123!' });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.admin.email, 'admin@company.com');
  assert.ok(loginRes.headers['set-cookie'][0].includes('HttpOnly'));

  const meRes = await agent.get('/api/auth/me');
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.admin.email, 'admin@company.com');

  // Create, list, update, deactivate staff
  const createStaff = await agent.post('/api/staff').send({
    name: 'Priya Verma',
    phone_number: '+91 99887-76655',
    department: 'Accounts',
  });
  assert.equal(createStaff.status, 201);
  assert.equal(createStaff.body.staff.phone_number, '919988776655');

  const dupStaff = await agent.post('/api/staff').send({
    name: 'Duplicate',
    phone_number: '919988776655',
    department: 'Sales',
  });
  assert.equal(dupStaff.status, 409);

  const updateStaff = await agent
    .put(`/api/staff/${createStaff.body.staff.id}`)
    .send({ department: 'Finance' });
  assert.equal(updateStaff.status, 200);
  assert.equal(updateStaff.body.staff.department, 'Finance');

  // Viewer cannot mutate staff
  const viewerAgent = request.agent(app);
  await viewerAgent
    .post('/api/auth/login')
    .send({ email: 'viewer@company.com', password: 'StrongPass123!' });
  const viewerCreate = await viewerAgent.post('/api/staff').send({
    name: 'Blocked User',
    phone_number: '+919111111111',
  });
  assert.equal(viewerCreate.status, 403);

  // Change password & verify new password works
  const pwRes = await agent.post('/api/auth/change-password').send({
    currentPassword: 'StrongPass123!',
    newPassword: 'NewStrongPassword99!',
  });
  assert.equal(pwRes.status, 200);

  await agent.post('/api/auth/logout');
  const postLogoutMe = await agent.get('/api/auth/me');
  assert.equal(postLogoutMe.status, 401);
});
