const { config } = require('../config/env');
const { query } = require('../config/database');
const { mutateState, nextId } = require('../db/localFileStore');

async function enqueueJob({
  billId,
  whatsappMessageId,
  mediaId,
  payload,
  maxAttempts = 5,
}) {
  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const existing = state.bill_jobs.find((j) => j.whatsapp_message_id === whatsappMessageId);
      if (existing) return existing;

      const now = new Date().toISOString();
      const job = {
        id: nextId(state, 'bill_jobs'),
        bill_id: billId,
        whatsapp_message_id: whatsappMessageId,
        media_id: mediaId,
        payload_json: payload,
        status: 'QUEUED',
        attempts: 0,
        max_attempts: maxAttempts,
        next_run_at: now,
        locked_at: null,
        last_error: null,
        created_at: now,
        updated_at: now,
      };
      state.bill_jobs.push(job);
      return job;
    });
  }

  await query(
    `INSERT IGNORE INTO bill_jobs
      (bill_id, whatsapp_message_id, media_id, payload_json, status, attempts, max_attempts, next_run_at)
     VALUES (?, ?, ?, ?, 'QUEUED', 0, ?, UTC_TIMESTAMP())`,
    [billId, whatsappMessageId, mediaId, JSON.stringify(payload), maxAttempts]
  );

  const rows = await query('SELECT * FROM bill_jobs WHERE whatsapp_message_id = ? LIMIT 1', [
    whatsappMessageId,
  ]);
  return rows[0] || null;
}

async function claimNextDueJob() {
  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const nowMs = Date.now();
      const due = state.bill_jobs
        .filter((j) => j.status === 'QUEUED' && new Date(j.next_run_at).getTime() <= nowMs)
        .sort((a, b) => new Date(a.next_run_at) - new Date(b.next_run_at) || a.id - b.id);

      const job = due[0];
      if (!job) return null;

      job.status = 'PROCESSING';
      job.locked_at = new Date().toISOString();
      job.attempts = Number(job.attempts || 0) + 1;
      job.updated_at = job.locked_at;
      return job;
    });
  }

  const candidates = await query(
    `SELECT id FROM bill_jobs
     WHERE status = 'QUEUED' AND next_run_at <= UTC_TIMESTAMP()
     ORDER BY next_run_at ASC, id ASC
     LIMIT 5`
  );

  for (const candidate of candidates) {
    const updateRes = await query(
      `UPDATE bill_jobs
       SET status = 'PROCESSING', locked_at = UTC_TIMESTAMP(), attempts = attempts + 1
       WHERE id = ? AND status = 'QUEUED'`,
      [candidate.id]
    );

    if (updateRes.affectedRows === 1) {
      const rows = await query('SELECT * FROM bill_jobs WHERE id = ? LIMIT 1', [candidate.id]);
      return rows[0] || null;
    }
  }

  return null;
}

async function markCompleted(jobId) {
  if (config.storageMode === 'local') {
    mutateState((state) => {
      const job = state.bill_jobs.find((j) => j.id === Number(jobId));
      if (job) {
        job.status = 'COMPLETED';
        job.locked_at = null;
        job.last_error = null;
        job.updated_at = new Date().toISOString();
      }
    });
    return;
  }

  await query(
    "UPDATE bill_jobs SET status = 'COMPLETED', locked_at = NULL, last_error = NULL WHERE id = ?",
    [jobId]
  );
}

async function scheduleRetry(jobId, errorMessage, delaySeconds) {
  const safeDelay = Math.max(Number(delaySeconds) || 60, 5);

  if (config.storageMode === 'local') {
    mutateState((state) => {
      const job = state.bill_jobs.find((j) => j.id === Number(jobId));
      if (job) {
        job.status = 'QUEUED';
        job.locked_at = null;
        job.last_error = String(errorMessage).slice(0, 2000);
        job.next_run_at = new Date(Date.now() + safeDelay * 1000).toISOString();
        job.updated_at = new Date().toISOString();
      }
    });
    return;
  }

  await query(
    `UPDATE bill_jobs
     SET status = 'QUEUED',
         locked_at = NULL,
         last_error = ?,
         next_run_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND)
     WHERE id = ?`,
    [String(errorMessage).slice(0, 2000), safeDelay, jobId]
  );
}

async function markPermanentFailure(jobId, errorMessage) {
  if (config.storageMode === 'local') {
    mutateState((state) => {
      const job = state.bill_jobs.find((j) => j.id === Number(jobId));
      if (job) {
        job.status = 'FAILED';
        job.locked_at = null;
        job.last_error = String(errorMessage).slice(0, 2000);
        job.updated_at = new Date().toISOString();
      }
    });
    return;
  }

  await query(
    `UPDATE bill_jobs
     SET status = 'FAILED',
         locked_at = NULL,
         last_error = ?
     WHERE id = ?`,
    [String(errorMessage).slice(0, 2000), jobId]
  );
}

async function requeueByBillId(billId) {
  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const job = state.bill_jobs.find((j) => j.bill_id === Number(billId));
      if (!job) return false;
      const now = new Date().toISOString();
      job.status = 'QUEUED';
      job.attempts = 0;
      job.locked_at = null;
      job.next_run_at = now;
      job.updated_at = now;
      return true;
    });
  }

  const res = await query(
    `UPDATE bill_jobs
     SET status = 'QUEUED',
         attempts = 0,
         locked_at = NULL,
         next_run_at = UTC_TIMESTAMP()
     WHERE bill_id = ?`,
    [billId]
  );
  return res.affectedRows > 0;
}

async function recoverStaleProcessingJobs(lockTimeoutMinutes = 5) {
  const safeMinutes = Math.max(Number(lockTimeoutMinutes) || 5, 1);

  if (config.storageMode === 'local') {
    return mutateState((state) => {
      const cutoff = Date.now() - safeMinutes * 60000;
      let count = 0;
      for (const job of state.bill_jobs) {
        if (
          job.status === 'PROCESSING' &&
          job.locked_at &&
          new Date(job.locked_at).getTime() < cutoff
        ) {
          job.status = 'QUEUED';
          job.locked_at = null;
          job.next_run_at = new Date().toISOString();
          count += 1;
        }
      }
      return count;
    });
  }

  const res = await query(
    `UPDATE bill_jobs
     SET status = 'QUEUED', locked_at = NULL, next_run_at = UTC_TIMESTAMP()
     WHERE status = 'PROCESSING'
       AND locked_at IS NOT NULL
       AND locked_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MINUTE)`,
    [safeMinutes]
  );
  return res.affectedRows || 0;
}

module.exports = {
  enqueueJob,
  claimNextDueJob,
  markCompleted,
  scheduleRetry,
  markPermanentFailure,
  requeueByBillId,
  recoverStaleProcessingJobs,
};
