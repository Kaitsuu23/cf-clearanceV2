import { solveTurnstileMin, solveTurnstileMax } from '../services/turnstileService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

/**
 * POST /api/turnstile/min
 * Body: { url, sitekey, timeoutMs? }
 */
export const handleTurnstileMin = asyncHandler(async (req, res) => {
  const { url, sitekey, timeoutMs } = req.body;
  const data = await solveTurnstileMin(url, sitekey, timeoutMs ? { timeoutMs } : {});
  return sendSuccess(res, data);
});

/**
 * POST /api/turnstile/max
 * Body: { url, timeoutMs? }
 */
export const handleTurnstileMax = asyncHandler(async (req, res) => {
  const { url, timeoutMs } = req.body;
  const data = await solveTurnstileMax(url, timeoutMs ? { timeoutMs } : {});
  return sendSuccess(res, data);
});
