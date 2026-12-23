import { getStats } from '../utils/browserPool.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { env } from '../config/env.js';

const formatTimestamp = (date = new Date()) =>
  `${date.toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' })} WIB`;

export const getHealth = asyncHandler(async (_req, res) => {
  const pool = getStats();
  return sendSuccess(res, {
    status: 'ok',
    environment: env.nodeEnv,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: formatTimestamp(),
    browser: pool,
  });
});
