const { config } = require('../config/env');
const { query } = require('../config/database');
const { readState, mutateState, nextId } = require('../db/localFileStore');

async function findByEventId(eventId) {
  if (config.storageMode === 'local') {
    return readState().webhook_events.find((e) => e.event_id === eventId) || null;
  }

  const rows = await query(
    'SELECT id, event_id, event_type, sender_number, payload_summary, processing_status, error_message, created_at FROM webhook_events WHERE event_id = ? LIMIT 1',
    [eventId]
  );
  return rows[0] || null;
}

async function createIfNotExists({
  eventId,
  eventType,
  senderNumber = null,
  payloadSummary = {},
  processingStatus = 'RECEIVED',
  errorMessage = null,
}) {
  if (config.storageMode === 'local') {
    return mutateState((state) => {
      if (state.webhook_events.some((e) => e.event_id === eventId)) {
        return { inserted: false, id: null };
      }
      const id = nextId(state, 'webhook_events');
      state.webhook_events.push({
        id,
        event_id: eventId,
        event_type: eventType,
        sender_number: senderNumber,
        payload_summary: payloadSummary,
        processing_status: processingStatus,
        error_message: errorMessage,
        created_at: new Date().toISOString(),
      });
      return { inserted: true, id };
    });
  }

  const result = await query(
    `INSERT IGNORE INTO webhook_events
      (event_id, event_type, sender_number, payload_summary, processing_status, error_message)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      eventId,
      eventType,
      senderNumber,
      JSON.stringify(payloadSummary),
      processingStatus,
      errorMessage,
    ]
  );

  return {
    inserted: result.affectedRows > 0,
    id: result.insertId || null,
  };
}

async function updateStatus(eventId, processingStatus, errorMessage = null) {
  if (config.storageMode === 'local') {
    mutateState((state) => {
      const ev = state.webhook_events.find((e) => e.event_id === eventId);
      if (ev) {
        ev.processing_status = processingStatus;
        ev.error_message = errorMessage;
      }
    });
    return;
  }

  await query(
    'UPDATE webhook_events SET processing_status = ?, error_message = ? WHERE event_id = ?',
    [processingStatus, errorMessage, eventId]
  );
}

async function listRecentEvents({ status = '', limit = 50 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);

  if (config.storageMode === 'local') {
    return readState()
      .webhook_events.filter((e) => !status || e.processing_status === status)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, safeLimit);
  }

  const conditions = [];
  const params = [];

  if (status) {
    conditions.push('processing_status = ?');
    params.push(status);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return query(
    `SELECT id, event_id, event_type, sender_number, payload_summary, processing_status, error_message, created_at
     FROM webhook_events
     ${whereSql}
     ORDER BY created_at DESC
     LIMIT ${safeLimit}`,
    params
  );
}

module.exports = {
  findByEventId,
  createIfNotExists,
  updateStatus,
  listRecentEvents,
};
