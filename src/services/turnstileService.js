/**
 * Cloudflare Turnstile solver — patchright (Playwright API).
 *
 * Perbedaan dari V1 (puppeteer):
 *  1. Tidak ada CDP session manual untuk network capture.
 *     Playwright punya page.on('response') dan page.route() bawaan.
 *  2. page.evaluate() default = isolated context (patchright).
 *     Untuk akses window.turnstile di main world, pakai { isolatedContext: false }.
 *  3. page.addScriptTag() → page.addScriptTag({ url }) (sama).
 *  4. page.waitForFunction() pakai { isolatedContext: false } supaya cek
 *     window.__tsToken di main world.
 *  5. Cookies: page.context().cookies() bukan page.cookies().
 *
 * Strategi:
 *  - turnstile-min: navigasi origin → bypass WAF → ensure script → inject intercept
 *    → render widget → poll token.
 *  - turnstile-max: navigasi full page → intercept response CF network →
 *    inject intercept → auto-detect sitekey → re-render → poll token.
 */
import { acquirePage } from '../utils/browserPool.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { isChallengeTitle, waitForChallengeClear, sleep, clickTurnstileWidget } from '../utils/cfChallenge.js';

const TURNSTILE_TIMEOUT_MS = env.bypassTimeoutMs;
const POLL_MS = env.solverPollMs;

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
const MIN_TOKEN_LEN = 20;

/**
 * Script yang di-inject ke main world untuk intercept turnstile.render callback.
 * Harus dijalankan dengan isolatedContext: false agar bisa akses window.turnstile.
 */
const INTERCEPT_JS = `(function () {
  window.__tsToken  = window.__tsToken  || null;
  window.__tsParams = window.__tsParams || null;
  const wrap = (ts) => {
    if (!ts || ts.__prb_wrapped) return ts;
    if (typeof ts.render !== 'function') return ts;
    const orig = ts.render.bind(ts);
    ts.render = (container, params = {}) => {
      window.__tsParams = { sitekey: params.sitekey || null };
      const cb = params.callback;
      params.callback = (token) => {
        window.__tsToken = token;
        if (typeof cb === 'function') cb(token);
      };
      return orig(container, params);
    };
    ts.__prb_wrapped = true;
    return ts;
  };
  if (window.turnstile) {
    wrap(window.turnstile);
  } else {
    let _ts;
    Object.defineProperty(window, 'turnstile', {
      configurable: true,
      get: () => _ts,
      set: (val) => { _ts = wrap(val); },
    });
  }
})();`;

/** Poll token dari window.__tsToken atau input[name="cf-turnstile-response"]. */
const readToken = (page) =>
  page.evaluate((minLen) => {
    if (window.__tsToken && window.__tsToken.length > minLen) {
      return { token: window.__tsToken, sitekey: window.__tsParams?.sitekey || null };
    }
    const input = document.querySelector('input[name="cf-turnstile-response"]');
    if (input?.value && input.value.length > minLen) {
      const sk = document.querySelector('.cf-turnstile, [data-sitekey]')
        ?.getAttribute('data-sitekey') || window.__tsParams?.sitekey || null;
      return { token: input.value, sitekey: sk };
    }
    return null;
  }, MIN_TOKEN_LEN, { isolatedContext: false }).catch(() => null);

const waitForToken = async (page, timeoutMs, getNetworkToken = null) => {
  const deadline = Date.now() + timeoutMs;
  let lastClickAt = 0;
  while (Date.now() < deadline) {
    const netToken = getNetworkToken?.();
    if (netToken) return { token: netToken, sitekey: null };

    const result = await readToken(page);
    if (result?.token) return result;

    if (Date.now() - lastClickAt >= 1000) {
      lastClickAt = Date.now();
      await clickTurnstileWidget(page);
    }

    await sleep(POLL_MS);
  }
  return null;
};

/** Pastikan window.turnstile tersedia; inject script kalau belum. */
const ensureTurnstileScript = async (page, timeoutMs) => {
  // Cek apakah turnstile sudah ada di main world
  const already = await page.evaluate(
    () => typeof window.turnstile !== 'undefined',
    undefined,
    { isolatedContext: false }
  ).catch(() => false);
  if (already) return true;

  // Tunggu script natural load dulu
  const naturalReady = await page.waitForFunction(
    () => typeof window.turnstile !== 'undefined',
    undefined,
    { timeout: Math.min(8000, Math.max(2000, timeoutMs)), polling: 200, isolatedContext: false }
  ).then(() => true).catch(() => false);
  if (naturalReady) return true;

  // Inject script Turnstile
  const inject = async (src) => {
    const ok = await page.addScriptTag({ url: src }).then(() => true).catch(() => false);
    if (!ok) {
      await page.evaluate((s) => new Promise((resolve) => {
        const el = document.createElement('script');
        el.src = s;
        el.onload = resolve;
        el.onerror = resolve;
        document.head.appendChild(el);
      }), src, { isolatedContext: false }).catch(() => {});
    }
  };

  const waitReady = (budget) =>
    page.waitForFunction(
      () => typeof window.turnstile !== 'undefined',
      undefined,
      { timeout: budget, polling: 200, isolatedContext: false }
    ).then(() => true).catch(() => false);

  const budget = Math.max(5000, Math.min(timeoutMs, 30000));
  await inject(TURNSTILE_SCRIPT);
  return waitReady(budget);
};

/** Render widget Turnstile dengan sitekey. */
const renderWidget = (page, { sitekey } = {}) =>
  page.evaluate(({ sk, minLen }) => {
    if (typeof window.turnstile === 'undefined') return false;

    let el = document.querySelector('.cf-turnstile, [data-sitekey]');
    if (!el) {
      el = document.getElementById('__ts_widget');
      if (!el) {
        el = document.createElement('div');
        el.id = '__ts_widget';
        el.style.cssText = 'position:fixed;top:10px;left:10px;z-index:99999;width:0;height:0;overflow:hidden';
        document.body.appendChild(el);
      }
    }

    const key = sk || el.getAttribute('data-sitekey') || el.getAttribute('sitekey');
    if (!key) return false;

    window.__tsToken = null;
    try { window.turnstile.reset(el); } catch { /* belum render */ }
    try {
      window.turnstile.render(el, {
        sitekey: key,
        callback: (token) => { if (token?.length > minLen) window.__tsToken = token; },
      });
      return true;
    } catch {
      return false;
    }
  }, { sk: sitekey || null, minLen: MIN_TOKEN_LEN }, { isolatedContext: false }).catch(() => false);

/** Extract sitekey dari DOM. */
const extractSitekey = (page) =>
  page.evaluate(() => {
    const cfDiv = document.querySelector('.cf-turnstile, [data-sitekey]');
    if (cfDiv) {
      const sk = cfDiv.getAttribute('data-sitekey') || cfDiv.getAttribute('sitekey');
      if (sk) return sk;
    }
    const iframes = document.querySelectorAll('iframe');
    for (const iframe of iframes) {
      const src = iframe.src || '';
      if (!src.includes('cloudflare') && !src.includes('turnstile')) continue;
      try {
        const u = new URL(src);
        const fromQuery = u.searchParams.get('sitekey') || u.searchParams.get('k');
        if (fromQuery) return fromQuery;
      } catch { /* ignore */ }
    }
    return window.__tsParams?.sitekey || null;
  }, undefined, { isolatedContext: false }).catch(() => null);

/** Bypass WAF kalau terdeteksi; throw kalau timeout. */
const bypassWafIfNeeded = async (page, timeoutMs, startedAt, label) => {
  const title0 = await page.title().catch(() => '');
  if (!isChallengeTitle(title0)) return;

  logger.info(`${label}: WAF detected, waiting...`, { title: title0 });
  const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt) - 15000);
  const { cleared } = await waitForChallengeClear(page, remaining, {
    pollMs: POLL_MS,
    settleMs: 2500,
  });

  if (!cleared) {
    throw new AppError(`WAF did not clear within ${timeoutMs}ms`, 504, 'WAF_TIMEOUT');
  }
  logger.info(`${label}: WAF cleared`);
};

/**
 * turnstile-min:
 *  1. Navigasi ke origin
 *  2. Bypass WAF kalau perlu
 *  3. Ensure Turnstile script tersedia
 *  4. Inject intercept
 *  5. Render widget dengan sitekey
 *  6. Poll token
 */
export const solveTurnstileMin = async (url, sitekey, { timeoutMs = TURNSTILE_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();

  try {
    const origin = new URL(url).origin;
    logger.info('Turnstile-min: navigating', { origin, sitekey });

    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: timeoutMs }).catch(async () => {
      logger.warn('Turnstile-min: origin navigation failed, trying full url');
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    });

    await bypassWafIfNeeded(page, timeoutMs, startedAt, 'Turnstile-min');

    const budget = Math.max(8000, timeoutMs - (Date.now() - startedAt));
    const tsReady = await ensureTurnstileScript(page, budget);
    if (!tsReady) {
      logger.warn('Turnstile-min: window.turnstile not ready, polling anyway');
    }

    // Inject intercept di main world
    await page.evaluate(INTERCEPT_JS, undefined, { isolatedContext: false }).catch(() => {});
    await renderWidget(page, { sitekey });
    logger.info('Turnstile-min: widget rendered', { sitekey });

    const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt));
    const result = await waitForToken(page, remaining);

    if (!result?.token) {
      throw new AppError(
        `Turnstile token not received within ${timeoutMs}ms (turnstile-min)`,
        504,
        'TURNSTILE_TIMEOUT',
        { url, sitekey }
      );
    }

    const solveTimeMs = Date.now() - startedAt;
    logger.info('Turnstile-min solved', { solveTimeMs, tokenLen: result.token.length });

    return {
      token: result.token,
      sitekey: result.sitekey || sitekey,
      url,
      mode: 'turnstile-min',
      solveTimeMs,
    };
  } finally {
    await release();
  }
};

/**
 * turnstile-max:
 *  1. Setup response listener untuk capture token dari network
 *  2. Navigasi ke URL target
 *  3. Inject intercept
 *  4. Bypass WAF kalau perlu
 *  5. Auto-detect sitekey, render ulang
 *  6. Poll token JS / network
 */
export const solveTurnstileMax = async (url, { timeoutMs = TURNSTILE_TIMEOUT_MS } = {}) => {
  const { page, release } = await acquirePage();
  const startedAt = Date.now();
  let networkToken = null;

  try {
    // Capture token dari response body Cloudflare via page.on('response')
    // Playwright native — tidak butuh CDP manual
    page.on('response', async (response) => {
      if (networkToken) return;
      const resUrl = response.url();
      if (
        !resUrl.includes('challenges.cloudflare.com') &&
        !resUrl.includes('challenge-platform')
      ) return;

      try {
        const text = await response.text();
        const match =
          text.match(/"token"\s*:\s*"([^"]{20,})"/) ||
          text.match(/token=([A-Za-z0-9._\-]{20,})/);
        if (match && !networkToken) {
          networkToken = match[1];
          logger.info('Turnstile-max: token captured from network', { tokenLen: networkToken.length });
        }
      } catch { /* ignore */ }
    });

    logger.info('Turnstile-max: navigating to target', { url });
    await page.goto(url, { waitUntil: 'networkidle', timeout: timeoutMs }).catch(async () => {
      logger.warn('Turnstile-max: networkidle timeout, using domcontentloaded');
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    });

    // Inject intercept SEBELUM WAF check supaya langsung wrap turnstile
    await page.evaluate(INTERCEPT_JS, undefined, { isolatedContext: false }).catch(() => {});

    await bypassWafIfNeeded(page, timeoutMs, startedAt, 'Turnstile-max');

    logger.info('Turnstile-max: waiting for Turnstile widget...');
    await sleep(1500);

    // Tunggu widget atau iframe CF muncul
    await page.waitForFunction(
      () =>
        typeof window.turnstile !== 'undefined' ||
        !!document.querySelector('.cf-turnstile, [data-sitekey]') ||
        !!document.querySelector('iframe[src*="challenges.cloudflare.com"]') ||
        !!document.querySelector('iframe[src*="turnstile"]'),
      undefined,
      { timeout: 8000, polling: 300, isolatedContext: false }
    ).then(() => true).catch(() => false);

    const budget = Math.max(8000, timeoutMs - (Date.now() - startedAt));
    await ensureTurnstileScript(page, budget);

    // Re-inject setelah script ready
    await page.evaluate(INTERCEPT_JS, undefined, { isolatedContext: false }).catch(() => {});

    const sitekeyFromDom = await extractSitekey(page);
    logger.info('Turnstile-max: sitekey', { sitekeyFromDom });
    await renderWidget(page, { sitekey: sitekeyFromDom });

    const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt));
    const result = await waitForToken(page, remaining, () => networkToken);

    if (!result?.token) {
      throw new AppError(
        `Turnstile token not received within ${timeoutMs}ms (turnstile-max)`,
        504,
        'TURNSTILE_TIMEOUT',
        { url }
      );
    }

    const [cookies, userAgent] = await Promise.all([
      page.context().cookies().catch(() => []),
      page.evaluate(() => navigator.userAgent, undefined, { isolatedContext: false }).catch(() => ''),
    ]);

    const solveTimeMs = Date.now() - startedAt;
    logger.info('Turnstile-max solved', { solveTimeMs, tokenLen: result.token.length });

    return {
      token: result.token,
      sitekey: result.sitekey || sitekeyFromDom,
      url,
      mode: 'turnstile-max',
      solveTimeMs,
      cookies,
      userAgent,
    };
  } finally {
    await release();
  }
};
