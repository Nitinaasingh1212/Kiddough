const { config } = require('../config/env');
const { query } = require('../config/database');
const { mutateState, nextId } = require('../db/localFileStore');
const logger = require('../utils/logger');

async function recordAuditLog({ adminId = null, action, description }, executor = query) {
  try {
    if (config.storageMode === 'local') {
      mutateState((state) => {
        state.audit_logs.push({
          id: nextId(state, 'audit_logs'),
          admin_id: adminId,
          action: String(action).slice(0, 100),
          description: String(description),
          created_at: new Date().toISOString(),
        });
      });
      return;
    }

    await executor('INSERT INTO audit_logs (admin_id, action, description) VALUES (?, ?, ?)', [
      adminId,
      String(action).slice(0, 100),
      String(description),
    ]);
  } catch (err) {
    logger.warn('Failed to write audit log', { action, error: err.message });
  }
}

module.exports = {
  recordAuditLog,
};
