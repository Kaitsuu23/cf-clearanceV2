import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { sendError } from '../utils/response.js';

export const notFoundHandler = (req, res) => {
  return sendError(
    res,
    404,
    'NOT_FOUND',
    `Route ${req.method} ${req.originalUrl} not found.`
  );
};

export const errorHandler = (err, req, res, _next) => {
  const statusCode = err.statusCode || 500;
  const code = err.code || 'INTERNAL_SERVER_ERROR';
  const message = err.isOperational
    ? err.message
    : 'An unexpected internal server error occurred.';

  logger.error(`${req.method} ${req.originalUrl} failed: ${err.message}`, {
    statusCode,
    code,
    ...(env.nodeEnv === 'development' && { stack: err.stack }),
  });

  const details =
    err.details ||
    (env.nodeEnv === 'development' && !err.isOperational ? { raw: err.message } : null);

  return sendError(res, statusCode, code, message, details);
};
