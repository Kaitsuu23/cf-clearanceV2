/**
 * undici HTTP client — pengganti CycleTLS untuk request dengan cookie session.
 *
 * CycleTLS tidak diperlukan di V2 karena patchright sudah menangani fingerprinting
 * saat bypass. Untuk request lanjutan (fetch), undici cukup karena:
 *  1. Kinerjanya sangat cepat (native Node.js HTTP/1.1 & HTTP/2).
 *  2. Mendukung custom headers & cookies penuh.
 *  3. Cloudflare biasanya valid selama cookie cf_clearance dikirim dengan
 *     headers yang konsisten (UA, sec-ch-ua, dll).
 *
 * Jika target sangat ketat dengan TLS fingerprint (JA3), pertimbangkan
 * mengganti undici dengan got/node-fetch + http2-wrapper, atau tambahkan
 * CycleTLS kembali. Untuk mayoritas situs CF, undici sudah cukup.
 */
import { fetch, Agent } from 'undici';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

// Keep-alive agent agar koneksi HTTP di-reuse
const agent = new Agent({
  keepAliveTimeout: 10_000,
  keepAliveMaxTimeout: 60_000,
  connect: {
    rejectUnauthorized: false, // skip SSL verification untuk situs self-signed
  },
});

/**
 * Build CF-compatible request headers dari userAgent.
 */
const buildCfHeaders = (userAgent = '', extraHeaders = {}) => {
  const chromeMatch = userAgent.match(/Chrome\/([\d.]+)/);
  const chromeVersion = chromeMatch ? chromeMatch[1].split('.')[0] : '120';
  const fullVersion = chromeMatch ? chromeMatch[1] : '120.0.0.0';

  const isWin = userAgent.includes('Windows');
  const isMac = userAgent.includes('Macintosh');
  const platform = isWin ? '"Windows"' : isMac ? '"macOS"' : '"Linux"';
  const platformVersion = isWin ? '"10.0.0"' : isMac ? '"13.0.0"' : '"6.5.0"';

  const defaults = {
    'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'accept-language': 'en-US,en;q=0.9',
    'accept-encoding': 'gzip, deflate, br',
    'cache-control': 'max-age=0',
    'sec-ch-ua': `"Chromium";v="${chromeVersion}", "Google Chrome";v="${chromeVersion}", "Not-A.Brand";v="99"`,
    'sec-ch-ua-arch': '"x86"',
    'sec-ch-ua-bitness': '"64"',
    'sec-ch-ua-full-version': `"${fullVersion}"`,
    'sec-ch-ua-full-version-list': `"Chromium";v="${fullVersion}", "Google Chrome";v="${fullVersion}", "Not-A.Brand";v="99.0.0.0"`,
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-model': '""',
    'sec-ch-ua-platform': platform,
    'sec-ch-ua-platform-version': platformVersion,
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
    'upgrade-insecure-requests': '1',
    ...(userAgent ? { 'user-agent': userAgent } : {}),
  };

  // Extra headers (dari session) override defaults
  for (const [k, v] of Object.entries(extraHeaders)) {
    // Skip pseudo-headers
    if (k.startsWith(':')) continue;
    defaults[k.toLowerCase()] = v;
  }

  return defaults;
};

/**
 * Kirim HTTP request dengan cookie session CF.
 *
 * @param {string} url
 * @param {object} opts
 * @param {Array<{name: string, value: string}>} [opts.cookies]
 * @param {Record<string, string>} [opts.headers]
 * @param {string} [opts.userAgent]
 * @param {'get'|'post'|'put'|'delete'|'patch'} [opts.method]
 * @param {string|object} [opts.body]
 */
export const fetchWithSession = async (url, {
  cookies = [],
  headers = {},
  userAgent = '',
  method = 'get',
  body = '',
} = {}) => {
  const cookieHeader = cookies
    .filter((c) => c.name && c.value !== undefined)
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');

  const mergedHeaders = buildCfHeaders(userAgent, {
    ...headers,
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  });

  logger.info('undici fetch', {
    url,
    method,
    cookieCount: cookies.length,
    hasCfClearance: cookies.some((c) => c.name === 'cf_clearance'),
    userAgent: userAgent.slice(0, 60),
  });

  const fetchOptions = {
    method: method.toUpperCase(),
    headers: mergedHeaders,
    dispatcher: agent,
    redirect: 'follow',
  };

  if (body && !['GET', 'HEAD'].includes(method.toUpperCase())) {
    fetchOptions.body = typeof body === 'object' ? JSON.stringify(body) : String(body);
  }

  let response;
  try {
    response = await fetch(url, fetchOptions);
  } catch (err) {
    throw new AppError(
      `HTTP request to ${url} failed: ${err.message}`,
      502,
      'FETCH_REQUEST_FAILED'
    );
  }

  // Baca body sebagai text
  let responseBody = '';
  try {
    responseBody = await response.text();
  } catch {
    // ignore body read errors
  }

  // Konversi Headers object ke plain object
  const responseHeaders = {};
  response.headers.forEach((value, key) => {
    responseHeaders[key] = value;
  });

  logger.info('undici request complete', { url, status: response.status });

  return {
    status: response.status,
    body: responseBody,
    headers: responseHeaders,
  };
};
