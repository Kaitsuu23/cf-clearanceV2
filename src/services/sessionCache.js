/**
 * In-memory session cache per origin.
 * Identik dengan V1; tidak ada perubahan karena tidak bergantung pada library browser.
 */
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const store = new Map();

const getOrigin = (url) => new URL(url).origin;

export const setSession = (url, session) => {
  const origin = getOrigin(url);
  const now = Date.now();

  let expiresAt = now + env.sessionTtlMs;
  const cfCookie = session.cookies?.find((c) => c.name === 'cf_clearance');
  if (cfCookie?.expires && cfCookie.expires > 0) {
    // Playwright cookie expires: Unix timestamp in seconds (float) — sama dengan Puppeteer
    const cookieExpiresMs = cfCookie.expires * 1000;
    const cookieRemainingMs = cookieExpiresMs - now - 60_000;

    if (cookieRemainingMs <= 0) {
      logger.warn('cf_clearance cookie already expired or expiring soon, not caching', { origin });
      return null;
    }

    expiresAt = now + Math.min(cookieRemainingMs, env.sessionTtlMs);
  }

  const sessionId = crypto.randomBytes(4).toString('hex');
  const entry = {
    ...session,
    sessionId,
    origin,
    cachedAt: now,
    expiresAt,
  };
  store.set(origin, entry);
  const ttlMin = Math.round((expiresAt - now) / 60000);
  logger.info('Session cached', {
    sessionId,
    origin,
    cookieCount: session.cookies?.length,
    ttlMin,
    source: cfCookie?.expires ? 'cookie.expires' : 'env.sessionTtlMs',
  });
  return entry;
};

export const getSession = (url) => {
  const origin = getOrigin(url);
  const entry = store.get(origin);
  if (!entry) return null;

  if (Date.now() > entry.expiresAt) {
    store.delete(origin);
    logger.info('Session expired, removed from cache', { sessionId: entry.sessionId, origin });
    return null;
  }

  const ageMs = Date.now() - entry.cachedAt;
  logger.info('Session cache hit', {
    sessionId: entry.sessionId,
    origin,
    ageMs,
    remainingMs: entry.expiresAt - Date.now(),
  });
  return entry;
};

export const invalidateSession = (url) => {
  const origin = getOrigin(url);
  const entry = store.get(origin);
  store.delete(origin);
  if (entry) logger.info('Session invalidated', { sessionId: entry.sessionId, origin });
};

export const listSessions = () => {
  const now = Date.now();
  const result = [];
  for (const [origin, entry] of store.entries()) {
    if (now > entry.expiresAt) {
      store.delete(origin);
      logger.info('Session expired, removed from cache', {
        sessionId: entry.sessionId,
        origin,
        source: 'listSessions',
      });
      continue;
    }
    result.push({
      sessionId: entry.sessionId,
      origin,
      cachedAt: new Date(entry.cachedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
      remainingMs: entry.expiresAt - now,
      remainingMin: Math.round((entry.expiresAt - now) / 60000),
      cookieCount: entry.cookies?.length ?? 0,
      hasCfClearance: entry.cookies?.some((c) => c.name === 'cf_clearance') ?? false,
    });
  }
  return result;
};

export const clearAllSessions = () => {
  const count = store.size;
  store.clear();
  logger.info('All sessions cleared', { count });
};
