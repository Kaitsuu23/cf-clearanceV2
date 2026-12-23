/**
 * WAF bypass service — menggunakan patchright (Playwright API).
 *
 * Perbedaan penting vs V1 (puppeteer-real-browser):
 *
 * 1. Request header capture:
 *    Puppeteer pakai CDP Network.enable + requestWillBeSent event.
 *    Playwright pakai page.on('request', handler) — lebih bersih, tidak perlu CDP manual.
 *
 * 2. Cookies:
 *    Puppeteer: page.cookies()
 *    Playwright: page.context().cookies() — cookies ada di BrowserContext.
 *
 * 3. waitForNavigation / waitUntil:
 *    Playwright: page.goto(url, { waitUntil: 'domcontentloaded' })
 *    Sama secara API, tapi Playwright punya 'networkidle' (bukan 'networkidle2').
 *
 * 4. Inject script:
 *    Puppeteer: page.evaluate(js)
 *    Playwright: page.evaluate(js) dengan tambahan { isolatedContext: false }
 *    untuk akses main world (patchright default = isolated context).
 */
import { acquirePage } from '../utils/browserPool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { getSession, setSession } from './sessionCache.js';
import { isChallengeTitle, waitForChallengeClear } from '../utils/cfChallenge.js';

const DEFAULT_TIMEOUT_MS = env.bypassTimeoutMs;
const CHALLENGE_SETTLE_MS = env.challengeSettleMs;
const POLL_INTERVAL_MS = env.solverPollMs;
const inflightByOrigin = new Map();

/**
 * Dapatkan WAF session (cookie cf_clearance + headers + UA).
 * Cache per origin; gunakan force:true untuk bypass ulang.
 */
export const getWafSession = async (url, { timeoutMs = DEFAULT_TIMEOUT_MS, force = false } = {}) => {
  if (!force) {
    const cached = getSession(url);
    if (cached) return { ...cached, fromCache: true };
  }

  const targetOrigin = new URL(url).origin;
  if (inflightByOrigin.has(targetOrigin)) {
    logger.info('Joining inflight WAF solve', { origin: targetOrigin, url });
    return inflightByOrigin.get(targetOrigin);
  }

  const solvePromise = (async () => {
    const { page, release } = await acquirePage();
    const startedAt = Date.now();

    // Capture request headers dari halaman target
    let capturedHeaders = null;
    page.on('request', (request) => {
      if (!capturedHeaders && request.url().startsWith(targetOrigin)) {
        capturedHeaders = request.headers();
      }
    });

    try {
      logger.info('Navigating to target', { url });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

      const title0 = await page.title().catch(() => '');

      if (isChallengeTitle(title0)) {
        logger.info('CF challenge detected, waiting...', { url, title: title0 });

        const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt));
        const { cleared } = await waitForChallengeClear(page, remaining, {
          pollMs: POLL_INTERVAL_MS,
          settleMs: CHALLENGE_SETTLE_MS,
        });

        if (!cleared) {
          throw new AppError(
            `Cloudflare challenge did not clear within ${timeoutMs}ms for ${url}`,
            504,
            'CHALLENGE_TIMEOUT',
            { url }
          );
        }
      }

      // Ambil data dari context (Playwright cookies ada di BrowserContext)
      const [cookies, userAgent, finalTitle] = await Promise.all([
        page.context().cookies(),
        // isolatedContext: false → akses main world untuk navigator.userAgent
        page.evaluate(() => navigator.userAgent, undefined, { isolatedContext: false }),
        page.title().catch(() => ''),
      ]);

      const solveTimeMs = Date.now() - startedAt;
      logger.info('WAF session obtained', {
        url,
        cookieCount: cookies.length,
        hasCfClearance: cookies.some((c) => c.name === 'cf_clearance'),
        solveTimeMs,
      });

      const result = {
        cookies,
        headers: capturedHeaders || {},
        userAgent,
        url,
        title: finalTitle,
        solveTimeMs,
      };

      const cached = setSession(url, result);
      return {
        ...result,
        sessionId: cached?.sessionId || null,
        cachedAt: cached?.cachedAt || null,
        expiresAt: cached?.expiresAt || null,
        fromCache: false,
      };
    } finally {
      await release();
    }
  })().finally(() => {
    inflightByOrigin.delete(targetOrigin);
  });

  inflightByOrigin.set(targetOrigin, solvePromise);
  return solvePromise;
};

/**
 * Fetch full HTML dari halaman yang dilindungi CF.
 * Bypass + ambil konten dalam satu navigasi.
 */
export const getPageSource = async (url, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

    const title0 = await page.title().catch(() => '');
    if (isChallengeTitle(title0)) {
      logger.info('CF challenge detected, waiting...', { url });

      const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt));
      const { cleared } = await waitForChallengeClear(page, remaining, {
        pollMs: POLL_INTERVAL_MS,
        settleMs: CHALLENGE_SETTLE_MS,
      });

      if (!cleared) {
        throw new AppError(
          `CF challenge did not clear within ${timeoutMs}ms for ${url}`,
          504,
          'CHALLENGE_TIMEOUT',
          { url }
        );
      }
    }

    const [html, cookies, userAgent, title] = await Promise.all([
      page.content(),
      page.context().cookies(),
      page.evaluate(() => navigator.userAgent, undefined, { isolatedContext: false }),
      page.title().catch(() => ''),
    ]);

    const solveTimeMs = Date.now() - startedAt;
    logger.info('Page source obtained', { url, htmlLength: html.length, solveTimeMs });

    return { html, cookies, userAgent, title, solveTimeMs };
  } finally {
    await release();
  }
};
