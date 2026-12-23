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
 * Klik widget Turnstile Cloudflare kalau ada di halaman.
 *
 * Di IP datacenter/VPS, CF sering menampilkan Turnstile interaktif
 * ("Verifying..." -> checkbox). Tanpa klik, challenge tidak pernah selesai.
 * Aman dipanggil berulang: hanya klik iframe challenges.cloudflare.com yang
 * terlihat, dan error diabaikan.
 *
 * @param {import('patchright').Page} page
 * @returns {Promise<boolean>} true kalau ada klik yang dilakukan
 */
export const clickTurnstileWidget = async (page) => {
  try {
    const iframes = await page.$$('iframe');
    for (const iframe of iframes) {
      const src = await iframe.getAttribute('src').catch(() => '');
      if (!src || (!src.includes('challenges.cloudflare.com') && !src.includes('turnstile'))) {
        continue;
      }

      const box = await iframe.boundingBox().catch(() => null);
      if (!box || box.width < 100 || box.height < 30) continue;

      // Area checkbox ada di sisi kiri widget; kasih jitter sedikit biar natural.
      const jitterX = Math.floor(Math.random() * 6) - 3;
      const jitterY = Math.floor(Math.random() * 4) - 2;
      const x = box.x + 30 + jitterX;
      const y = box.y + box.height / 2 + jitterY;
      await page.mouse.click(x, y);
      return true;
    }
  } catch {
    // page mungkin sedang navigasi / iframe hilang — abaikan
  }
  return false;
};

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
  let lastClickAt = 0;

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

    // Belum dapat cookie → coba klik widget Turnstile tiap ~1 detik.
    // Di VPS/datacenter IP, widget ini interaktif dan tidak selesai tanpa klik.
    if (Date.now() - lastClickAt >= 1000) {
      lastClickAt = Date.now();
      await clickTurnstileWidget(page);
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
