/**
 * Browser pool — satu Chromium/Chrome instance via patchright (undetected Playwright).
 *
 * Perbedaan utama vs puppeteer-real-browser:
 *  - API Playwright: browser.newContext() untuk isolasi, context.newPage() untuk page.
 *  - Tidak ada acquirePage() CDP manual untuk request headers — kita pakai
 *    page.on('request') / route interceptor Playwright.
 *  - headless: false WAJIB untuk lolos CF. Patchright juga undetectable di headless
 *    mode terbaru, tapi non-headless lebih aman.
 *  - Di Linux tanpa display, perlu xvfb-run atau set DISPLAY.
 *
 * Isolasi antar request:
 *   - Tiap acquirePage() membuat BrowserContext baru (incognito) lalu Page di dalamnya.
 *   - release() menutup context → semua storage (cookie, localStorage, cache) hilang.
 *   - Tidak ada kebocoran session antar caller concurrent.
 *
 * Resource blocking:
 *   - Dilakukan via page.route() (Playwright) bukan setRequestInterception (Puppeteer).
 *   - Host Cloudflare (challenges.cloudflare.com) selalu diizinkan.
 */
import { chromium } from 'patchright';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let browserInstance = null;
let launchPromise = null;
let activePages = 0;

const isLinux = process.platform === 'linux';

// Resource types yang diblokir (Playwright naming).
// 'script', 'xhr', 'fetch', 'document' selalu dibiarkan — wajib untuk CF challenge & Turnstile.
const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font', 'other']);

// URL pattern Cloudflare yang tidak boleh diblokir.
const CF_ALLOW_PATTERN = /challenges\.cloudflare\.com|cloudflareinsights\.com|cloudflare\.com\/cdn-cgi/i;

const LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--window-size=1280,720',
  ...(isLinux ? ['--disable-gpu'] : []),
];

const launchBrowser = async () => {
  logger.info('Launching browser instance (patchright)...', {
    channel: env.browserChannel,
    headless: env.browserHeadless,
    platform: process.platform,
  });

  const launchOptions = {
    headless: env.browserHeadless,
    args: LAUNCH_ARGS,
    viewport: { width: 1280, height: 720 },
  };

  // Kalau CHROME_PATH di-set, pakai executablePath. Kalau tidak, pakai channel.
  if (env.chromePath) {
    launchOptions.executablePath = env.chromePath;
  } else if (env.browserChannel !== 'chromium') {
    // 'chrome', 'chrome-beta', dll — pakai channel agar Playwright cari path sendiri
    launchOptions.channel = env.browserChannel;
  }
  // browserChannel === 'chromium' → tidak set channel/executablePath →
  // patchright pakai bundled Chromium (dari npx patchright install chromium)

  const browser = await chromium.launch(launchOptions);

  browser.on('disconnected', () => {
    logger.warn('Browser disconnected — will respawn on next request');
    browserInstance = null;
    launchPromise = null;
  });

  logger.info('Browser instance ready (patchright)');
  return browser;
};

export const getBrowser = async () => {
  if (browserInstance) return browserInstance;
  if (launchPromise) return launchPromise;

  launchPromise = launchBrowser()
    .then((b) => {
      browserInstance = b;
      launchPromise = null;
      return b;
    })
    .catch((err) => {
      launchPromise = null;
      throw err;
    });

  return launchPromise;
};

/**
 * Install Playwright route blocker pada page.
 * Blokir image/media/font/other, kecuali dari host Cloudflare.
 */
const installResourceBlocker = async (page) => {
  await page.route('**/*', (route) => {
    const req = route.request();
    const type = req.resourceType();
    const url = req.url();

    if (BLOCKED_RESOURCE_TYPES.has(type) && !CF_ALLOW_PATTERN.test(url)) {
      return route.abort().catch(() => {});
    }
    return route.continue().catch(() => {});
  }).catch(() => {});
};

/**
 * Acquire a fresh Page yang terisolasi.
 * Tiap call membuat BrowserContext baru. WAJIB panggil release() setelah selesai.
 *
 * @param {{ blockResources?: boolean }} [opts]
 * @returns {Promise<{ page: import('patchright').Page, context: import('patchright').BrowserContext, release: () => Promise<void> }>}
 */
export const acquirePage = async ({ blockResources = env.blockResources } = {}) => {
  if (activePages >= env.browserMaxContexts) {
    const err = new Error(
      `Browser at capacity (${env.browserMaxContexts} concurrent pages). Try again shortly.`
    );
    err.code = 'BROWSER_AT_CAPACITY';
    err.statusCode = 503;
    throw err;
  }

  const browser = await getBrowser();
  activePages++;

  let context = null;
  let page = null;

  try {
    // BrowserContext incognito baru — isolasi penuh per request
    context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      // Spoof UA ke Windows supaya konsisten di semua platform.
      // CF lebih mempercayai UA Windows daripada Linux dari datacenter IP.
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });
    page = await context.newPage();
  } catch (err) {
    activePages = Math.max(0, activePages - 1);
    if (context) await context.close().catch(() => {});
    throw err;
  }

  if (blockResources) {
    await installResourceBlocker(page);
  }

  const release = async () => {
    activePages = Math.max(0, activePages - 1);
    try {
      // Menutup context menutup semua page & storage di dalamnya
      await context.close();
    } catch {
      // already closed
    }
  };

  return { page, context, release };
};

export const getStats = () => ({
  active: activePages,
  max: env.browserMaxContexts,
  browserReady: !!browserInstance,
});

export const closeBrowser = async () => {
  if (browserInstance) {
    await browserInstance.close().catch(() => {});
    browserInstance = null;
  }
};
