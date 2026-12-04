const mysql = require('mysql2/promise');
const { config } = require('./env');
const logger = require('../utils/logger');
const { readState } = require('../db/localFileStore');

let pool = null;

function createPool(dbConfig = config.db) {
  return mysql.createPool({
    host: dbConfig.host,
    port: dbConfig.port,
    database: dbConfig.name,
    user: dbConfig.user,
    password: dbConfig.password,
    waitForConnections: true,
    connectionLimit: dbConfig.connectionLimit || 10,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    timezone: 'Z',
  });
}

function getPool() {
  if (!pool) {
    pool = createPool();
  }
  return pool;
}

async function query(sql, params = []) {
  const [rows] = await getPool().execute(sql, params);
  return rows;
}

async function withTransaction(work) {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function checkDatabaseConnection() {
  if (config.storageMode === 'local') {
    const start = Date.now();
    readState();
    return {
      connected: true,
      mode: 'local-file',
      latencyMs: Date.now() - start,
    };
  }

  try {
    const start = Date.now();
    await getPool().query('SELECT 1 AS ok');
    return {
      connected: true,
      mode: 'mysql',
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    logger.warn('Database health check failed', { error: err.message, code: err.code });
    return {
      connected: false,
      mode: 'mysql',
      error: err.code || err.message,
    };
  }
}

async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  createPool,
  getPool,
  query,
  withTransaction,
  checkDatabaseConnection,
  closePool,
};
