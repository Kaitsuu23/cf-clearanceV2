import { getWafSession, getPageSource } from '../services/bypassService.js';
import { fetchWithSession } from '../services/cycleTlsClient.js';
import { invalidateSession, listSessions } from '../services/sessionCache.js';
import { getStats } from '../utils/browserPool.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

/**
 * POST /api/waf-session
 * Body: { url, timeoutMs?, force? }
 */
export const handleWafSession = asyncHandler(async (req, res) => {
  const { url, timeoutMs, force } = req.body;
  const data = await getWafSession(url, {
    ...(timeoutMs ? { timeoutMs } : {}),
    force: force === true,
  });
  return sendSuccess(res, data);
});

/**
 * POST /api/source
 * Body: { url, timeoutMs? }
 */
export const handleSource = asyncHandler(async (req, res) => {
  const { url, timeoutMs } = req.body;
  const data = await getPageSource(url, timeoutMs ? { timeoutMs } : {});
  return sendSuccess(res, data);
});

/**
 * POST /api/fetch
 * Body: { url, cookies?, headers?, userAgent?, method?, body?, autoSession? }
 *
 * autoSession: true (default) → ambil session dari cache / bypass dulu.
 *   - Kalau hasil 403: invalidate cache, bypass ulang, retry sekali.
 * autoSession: false → pakai cookies dari body langsung (manual).
 */
export const handleFetch = asyncHandler(async (req, res) => {
  const {
    url,
    cookies: manualCookies,
    headers: manualHeaders,
    userAgent: manualUa,
    method,
    body,
    ja3,
    autoSession = true,
  } = req.body;

  if (!autoSession) {
    const data = await fetchWithSession(url, {
      cookies: manualCookies || [],
      headers: manualHeaders,
      userAgent: manualUa,
      method,
      body,
      ja3,
    });
    return sendSuccess(res, data);
  }

  const doFetch = async (session) =>
    fetchWithSession(url, {
      cookies: session.cookies,
      headers: session.headers,
      userAgent: session.userAgent,
      method,
      body,
      ja3,
    });

  let session = await getWafSession(url);
  let result = await doFetch(session);
  let retried = false;

  if (result.status === 403 || result.status === 0) {
    invalidateSession(url);
    session = await getWafSession(url, { force: true });
    result = await doFetch(session);
    retried = true;
  }

  return sendSuccess(res, {
    ...result,
    sessionId: session.sessionId || null,
    fromCache: session.fromCache ?? false,
    retried,
  });
});

/**
 * DELETE /api/session
 * Body: { url }
 */
export const handleInvalidateSession = asyncHandler(async (req, res) => {
  const { url } = req.body;
  invalidateSession(url);
  return sendSuccess(res, { invalidated: new URL(url).origin });
});

/**
 * GET /api/status
 */
export const handleStatus = asyncHandler(async (_req, res) => {
  return sendSuccess(res, {
    browser: getStats(),
    sessions: listSessions(),
  });
});
