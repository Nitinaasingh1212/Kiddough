const logger = require('../utils/logger');
const { config } = require('../config/env');
const defaultJobModel = require('../models/jobModel');
const { defaultBillService } = require('../services/billService');

function createBillQueueWorker({
  jobModel = defaultJobModel,
  billService = defaultBillService,
  pollIntervalMs = 5000,
} = {}) {
  let timer = null;
  let running = false;
  let activeCycle = false;

  async function processNextOnce() {
    if (activeCycle) return false;
    activeCycle = true;
    try {
      const job = await jobModel.claimNextDueJob();
      if (!job) return false;
      await billService.processJob(job);
      return true;
    } catch (err) {
      logger.error('Queue worker iteration error', { error: err.message });
      return false;
    } finally {
      activeCycle = false;
    }
  }

  async function drainDueJobs(maxIterations = 10) {
    let processedCount = 0;
    while (processedCount < maxIterations) {
      const didWork = await processNextOnce();
      if (!didWork) break;
      processedCount += 1;
    }
    return processedCount;
  }

  function triggerSoon() {
    if (!running) return;
    setImmediate(() => {
      drainDueJobs(5).catch((err) => {
        logger.error('Immediate queue drain error', { error: err.message });
      });
    });
  }

  async function start() {
    if (running) return;
    running = true;

    try {
      const recovered = await jobModel.recoverStaleProcessingJobs(5);
      if (recovered > 0) {
        logger.info('Recovered stale processing bill jobs on startup', { count: recovered });
      }
    } catch (err) {
      logger.warn('Could not recover stale jobs on startup (DB may be initializing)', {
        error: err.message,
      });
    }

    if (config.redisUrl) {
      logger.info(
        'REDIS_URL is configured; using persistent MySQL bill_jobs queue as primary durable state'
      );
    }

    timer = setInterval(() => {
      drainDueJobs(5).catch((err) => {
        logger.error('Scheduled queue drain error', { error: err.message });
      });
    }, pollIntervalMs);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function stop() {
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    processNextOnce,
    drainDueJobs,
    triggerSoon,
  };
}

const defaultWorker = createBillQueueWorker();

module.exports = {
  createBillQueueWorker,
  defaultWorker,
};
