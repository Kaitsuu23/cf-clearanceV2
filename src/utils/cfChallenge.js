/**
 * Shared Cloudflare challenge detection + clearance waiting.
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
 * Klik widget Turnstile kalau ada.
 * Di IP datacenter/VPS, CF sering menampilkan checkbox interaktif.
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

      const jitterX = Math.floor(Math.random() * 6) - 3;
      const jitterY = Math.floor(Math.random() * 4) - 2;
      await page.mouse.click(box.x + 30 + jitterX, box.y + box.height / 2 + jitterY);
      return true;
    }
  } catch { /* ignore */ }
  return false;
};

/**
 * Tunggu sampai Cloudflare challenge selesai.
 *
 * Clear bila SEMUA kondisi terpenuhi:
 *   1. cookie cf_clearance sudah ada (kalau requireCookie=true)
 *   2. URL bukan challenge path
 *   3. title bukan challenge title
 *
 * Di VPS/datacenter: CF kadang set cookie tapi halaman masih di challenge
 * page (~1-3 detik sebelum redirect). Jangan return begitu cookie ada —
 * tunggu title dan URL juga bersih.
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
      cookies = await page.context().cookies();
    } catch {
      return null;
    }

    const hasCfClearance = cookies.some((c) => c.name === 'cf_clearance');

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

    const urlOk = !isChallengeUrl(snap.currentUrl || '');
    const titleOk = !isChallengeTitle(snap.title || '');
    const cookieOk = snap.hasCfClearance || !requireCookie;

    // Semua kondisi harus terpenuhi — termasuk title bersih
    // supaya tidak return di saat cookie ada tapi halaman masih challenge
    if (cookieOk && urlOk && titleOk) {
      if (settleMs > 0) await sleep(settleMs);
      return { cleared: true, hasCfClearance: snap.hasCfClearance, title: snap.title || lastTitle };
    }

    // Belum dapat cookie → coba klik widget Turnstile tiap ~1 detik
    if (!snap.hasCfClearance && Date.now() - lastClickAt >= 1000) {
      lastClickAt = Date.now();
      await clickTurnstileWidget(page);
    }
  }

  // Final probe
  try {
    const cookies = await page.context().cookies();
    const title = await page.title().catch(() => '');
    const url = page.url();
    if (
      (cookies.some((c) => c.name === 'cf_clearance') || !requireCookie) &&
      !isChallengeTitle(title) &&
      !isChallengeUrl(url)
    ) {
      return { cleared: true, hasCfClearance: true, title };
    }
  } catch { /* ignore */ }

  return { cleared: false, hasCfClearance: false, title: lastTitle };
};
