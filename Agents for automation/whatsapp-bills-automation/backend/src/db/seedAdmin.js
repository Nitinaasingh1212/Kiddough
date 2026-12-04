const bcrypt = require('bcrypt');
const { config } = require('../config/env');
const { query, closePool } = require('../config/database');
const { mutateState, nextId } = require('./localFileStore');
const logger = require('../utils/logger');

const BCRYPT_ROUNDS = 12;

async function seedAdmin({
  name = process.env.SEED_ADMIN_NAME || 'System Administrator',
  email = process.env.SEED_ADMIN_EMAIL,
  password = process.env.SEED_ADMIN_PASSWORD,
  role = 'super_admin',
} = {}) {
  if (!email || !password) {
    throw new Error(
      'SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD environment variables are required to seed an admin user.'
    );
  }

  if (String(password).length < 8) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 8 characters long.');
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const passwordHash = await bcrypt.hash(String(password), BCRYPT_ROUNDS);

  if (config.storageMode === 'local') {
    const res = mutateState((state) => {
      const now = new Date().toISOString();
      const existing = state.admins.find((a) => a.email === normalizedEmail);
      if (existing) {
        existing.name = name.trim();
        existing.password_hash = passwordHash;
        existing.role = role;
        existing.updated_at = now;
        return { action: 'updated', adminId: existing.id, email: normalizedEmail };
      }

      const id = nextId(state, 'admins');
      state.admins.push({
        id,
        name: name.trim(),
        email: normalizedEmail,
        password_hash: passwordHash,
        role,
        created_at: now,
        updated_at: now,
      });
      return { action: 'created', adminId: id, email: normalizedEmail };
    });

    logger.info('Seeded local storage admin account', res);
    return res;
  }

  const existing = await query('SELECT id, email FROM admins WHERE email = ? LIMIT 1', [
    normalizedEmail,
  ]);

  if (existing.length > 0) {
    await query('UPDATE admins SET name = ?, password_hash = ?, role = ? WHERE id = ?', [
      name.trim(),
      passwordHash,
      role,
      existing[0].id,
    ]);
    logger.info('Updated existing admin account', { adminId: existing[0].id, email: normalizedEmail });
    return { action: 'updated', adminId: existing[0].id, email: normalizedEmail };
  }

  const result = await query(
    'INSERT INTO admins (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
    [name.trim(), normalizedEmail, passwordHash, role]
  );

  logger.info('Created initial admin account', { adminId: result.insertId, email: normalizedEmail });
  return { action: 'created', adminId: result.insertId, email: normalizedEmail };
}

if (require.main === module) {
  seedAdmin()
    .then(async (res) => {
      logger.info('Admin seed completed', res);
      await closePool();
      process.exit(0);
    })
    .catch(async (err) => {
      logger.error('Admin seed failed', { error: err.message });
      await closePool();
      process.exit(1);
    });
}

module.exports = {
  seedAdmin,
  BCRYPT_ROUNDS,
};
