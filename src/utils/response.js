import { env } from '../config/env.js';

export const sendSuccess = (res, data, statusCode = 200) => {
  return res.status(statusCode).json({
    success: true,
    source: env.appName,
    data,
  });
};

export const sendError = (res, statusCode, code, message, details = null) => {
  const payload = {
    success: false,
    source: env.appName,
    error: { code, message },
  };
  if (details !== null && details !== undefined) {
    payload.error.details = details;
  }
  return res.status(statusCode).json(payload);
};
