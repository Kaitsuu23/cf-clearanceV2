/**
 * Shared Cloudflare challenge detection + clearance waiting.
 *
 * Dipakai oleh bypassService (WAF) dan turnstileService.
 * API Playwright (patchright) berbeda dengan Puppeteer:
 *  - page.cookies() → context.cookies()
 *  - page.title()   → page.title() (sama)
 *  - page.url()     → page.url() (sama)
 */

export const CF_CHALLENGE_PATTERNS = [
  /just a moment/i,
  /performing security verification/i,
  /checking your browser/i,
  /attention required.*cloudflare/i,
  /cf_chl_opt/i,
  /challenge-platform/i,
  /cf-browser-verification/i,
];

export const isChallengeTitle = (title = '') =>
  CF_CHALLENGE_PATTERNS.some((re) => re.test(title));

export const isChallengeUrl = (url = '') =>
  url.includes('__cf_chl') ||
  url.includes('challenge-platform') ||
  url.includes('/cdn-cgi/challenge-platform');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Tunggu sampai Cloudflare challenge selesai.
 *
 * Di Playwright: cookies tersimpan di BrowserContext, bukan Page.
 * Tiap Page punya akses ke context.cookies(url) atau context.cookies().
 *
 * @param {import('patchright').Page} page
 * @param {number} timeoutMs
 * @param {object} [opts]
 * @param {number} [opts.pollMs=250]
 * @param {number} [opts.settleMs=0]
 * @param {boolean} [opts.requireCookie=true]
 * @returns {Promise<{cleared: boolean, hasCfClearance: boolean, title: string}>}
 */
export const waitForChallengeClear = async (page, timeoutMs, {
  pollMs = 250,
  settleMs = 0,
  requireCookie = true,
} = {}) => {
  const deadline = Date.now() + timeoutMs;
  let lastTitle = '';

  const probe = async () => {
    let cookies;
    try {
      // Playwright: cookies ada di context, bukan page
      cookies = await page.context().cookies();
    } catch {
      return null;
    }

    const hasCfClearance = cookies.some((c) => c.name === 'cf_clearance');
    if (requireCookie && !hasCfClearance) {
      return { hasCfClearance, title: null, currentUrl: null };
    }

    try {
      const [title, currentUrl] = await Promise.all([
        page.title().catch(() => ''),
        Promise.resolve(page.url()),
      ]);
      return { hasCfClearance, title, currentUrl };
    } catch {
      return null;
    }
  };

  while (Date.now() < deadline) {
    await sleep(pollMs);

    const snap = await probe();
    if (!snap) continue;

    if (snap.title !== null) lastTitle = snap.title;

    // cf_clearance sudah ada → langsung cleared.
    // CF kadang kasih cookie lalu loop challenge lagi — kita tidak ikut loop.
    if (snap.hasCfClearance) {
      if (settleMs > 0) await sleep(settleMs);
      return { cleared: true, hasCfClearance: true, title: snap.title || lastTitle };
    }

    const urlOk = !isChallengeUrl(snap.currentUrl || '');
    const titleOk = !isChallengeTitle(snap.title || '');
    if (!requireCookie && urlOk && titleOk) {
      if (settleMs > 0) await sleep(settleMs);
      return { cleared: true, hasCfClearance: false, title: snap.title || lastTitle };
    }
  }

  // Final probe
  try {
    const cookies = await page.context().cookies();
    if (cookies.some((c) => c.name === 'cf_clearance') || !requireCookie) {
      return { cleared: true, hasCfClearance: true, title: lastTitle };
    }
  } catch { /* ignore */ }

  return { cleared: false, hasCfClearance: false, title: lastTitle };
};
