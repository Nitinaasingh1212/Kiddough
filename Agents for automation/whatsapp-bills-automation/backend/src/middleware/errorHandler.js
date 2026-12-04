const AppError = require('../utils/AppError');
const logger = require('../utils/logger');

function notFoundHandler(req, res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404, 'ROUTE_NOT_FOUND'));
}

function errorHandler(err, req, res, _next) {
  const statusCode = err.statusCode || 500;
  const code = err.code || (statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');

  logger.error('Request error handled', {
    method: req.method,
    path: req.originalUrl,
    statusCode,
    code,
    error: err.message,
  });

  const payload = {
    ok: false,
    error: {
      code,
      message:
        statusCode >= 500 && process.env.NODE_ENV === 'production'
          ? 'An unexpected server error occurred'
          : err.message,
    },
  };

  if (err.details && statusCode < 500) {
    payload.error.details = err.details;
  }

  res.status(statusCode).json(payload);
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
