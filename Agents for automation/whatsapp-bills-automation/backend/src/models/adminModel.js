const { config } = require('../config/env');
const { query } = require('../config/database');
const { readState, mutateState } = require('../db/localFileStore');

async function findByEmail(email) {
  const normalized = String(email).trim().toLowerCase();
  if (config.storageMode === 'local') {
    const state = readState();
    return state.admins.find((a) => a.email === normalized) || null;
  }

  const rows = await query(
    'SELECT id, name, email, password_hash, role, created_at, updated_at FROM admins WHERE email = ? LIMIT 1',
    [normalized]
  );
  return rows[0] || null;
}

async function findById(id) {
  if (config.storageMode === 'local') {
    const state = readState();
    const admin = state.admins.find((a) => a.id === Number(id));
    if (!admin) return null;
    const { password_hash: _ph, ...safe } = admin;
    return safe;
  }

  const rows = await query(
    'SELECT id, name, email, role, created_at, updated_at FROM admins WHERE id = ? LIMIT 1',
    [id]
  );
  return rows[0] || null;
}

async function findByIdWithPassword(id) {
  if (config.storageMode === 'local') {
    const state = readState();
    return state.admins.find((a) => a.id === Number(id)) || null;
  }

  const rows = await query(
    'SELECT id, name, email, password_hash, role, created_at, updated_at FROM admins WHERE id = ? LIMIT 1',
    [id]
  );
  return rows[0] || null;
}

async function updatePasswordHash(id, passwordHash) {
  if (config.storageMode === 'local') {
    mutateState((state) => {
      const admin = state.admins.find((a) => a.id === Number(id));
      if (admin) {
        admin.password_hash = passwordHash;
        admin.updated_at = new Date().toISOString();
      }
    });
    return;
  }

  await query('UPDATE admins SET password_hash = ? WHERE id = ?', [passwordHash, id]);
}

async function countAdmins() {
  if (config.storageMode === 'local') {
    return readState().admins.length;
  }

  const rows = await query('SELECT COUNT(*) AS total FROM admins');
  return Number(rows[0]?.total || 0);
}

module.exports = {
  findByEmail,
  findById,
  findByIdWithPassword,
  updatePasswordHash,
  countAdmins,
};
