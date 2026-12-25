/**
 * CycleTLS wrapper — kirim HTTP request dengan TLS fingerprint Chrome.
 *
 * CF tidak hanya cek cookie, tapi juga:
 *  1. TLS fingerprint (JA3) — harus mirip Chrome, bukan curl/Python/Node.js default
 *  2. User-Agent — harus match persis dengan UA yang dipakai saat bypass
 *  3. Header CF hints (sec-ch-ua, sec-ch-ua-platform, dll)
 *
 * JA3 diambil dari Chrome versi terbaru (match dengan Chromium patchright).
 */
import initCycleTLS from 'cycletls';
import { createGunzip, createInflate, createBrotliDecompress } from 'node:zlib';
import { Readable } from 'node:stream';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

// Chrome 120+ JA3
const CHROME_JA3 =
  '772,4865-4866-4867-49195-49199-49196-49200-52393-52392-49171-49172-156-157-47-53,0-23-65281-10-11-35-16-5-13-18-51-45-43-27-17513,29-23-24,0';

let cycleTlsInstance = null;
let initPromise = null;

const getInstance = async () => {
  if (cycleTlsInstance) return cycleTlsInstance;
  if (initPromise) return initPromise;

  initPromise = initCycleTLS()
    .then((instance) => {
      cycleTlsInstance = instance;
      initPromise = null;
      logger.info('CycleTLS instance ready');
      return instance;
    })
    .catch((err) => {
      initPromise = null;
      throw err;
    });

  return initPromise;
};

/**
 * Build CF-compatible headers dari userAgent string.
 */
const buildCfHeaders = (userAgent = '', extraHeaders = {}) => {
  const chromeMatch = userAgent.match(/Chrome\/([\d.]+)/);
  const chromeVersion = chromeMatch ? chromeMatch[1].split('.')[0] : '120';
  const fullVersion = chromeMatch ? chromeMatch[1] : '120.0.0.0';

  const isLinux = userAgent.includes('Linux') && !userAgent.includes('Android');
  const isWin = userAgent.includes('Windows');
  const isMac = userAgent.includes('Macintosh');
  const platform = isWin ? '"Windows"' : isMac ? '"macOS"' : '"Linux"';
  const platformVersion = isWin ? '"10.0.0"' : isMac ? '"13.0.0"' : '"6.5.0"';
  const arch = isLinux ? '"x86"' : '"x86"';

  const headers = {
    'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'accept-language': 'en-US,en;q=0.9',
    'accept-encoding': 'gzip, deflate, br',
    'cache-control': 'max-age=0',
    'sec-ch-ua': `"Chromium";v="${chromeVersion}", "Google Chrome";v="${chromeVersion}", "Not-A.Brand";v="99"`,
    'sec-ch-ua-arch': arch,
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
  };

  // Merge extraHeaders tapi skip sec-fetch-* dan pseudo-headers —
  // sec-fetch-* dari captured session bisa punya nilai yang salah konteks
  const SKIP_HEADERS = new Set([
    ':authority', ':method', ':path', ':scheme', 'content-length',
    'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site', 'sec-fetch-user',
  ]);
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (!SKIP_HEADERS.has(k.toLowerCase())) {
      headers[k.toLowerCase()] = v;
    }
  }

  return headers;
};

/**
 * Ambil header case-insensitive (CycleTLS v2 mengembalikan key berkapital, mis. "Content-Encoding").
 */
const getHeader = (headers, name) => {
  if (!headers) return '';
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  if (!key) return '';
  const value = headers[key];
  return Array.isArray(value) ? value[0] || '' : String(value || '');
};

/**
 * Decompress Buffer menggunakan stream zlib.
 */
const streamDecompress = (buffer, decompressor) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    const readable = new Readable();
    readable.push(buffer);
    readable.push(null);
    readable
      .pipe(decompressor)
      .on('data', (chunk) => chunks.push(chunk))
      .on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
      .on('error', reject);
  });

/**
 * Kirim HTTP request pakai session cookies + TLS fingerprint Chrome.
 *
 * @param {string} url
 * @param {object} opts
 * @param {Array<{name: string, value: string}>} [opts.cookies]
 * @param {Record<string, string>} [opts.headers]
 * @param {string} [opts.userAgent]
 * @param {'get'|'post'|'put'|'delete'|'patch'} [opts.method]
 * @param {string|object} [opts.body]
 * @param {string} [opts.ja3]
 */
export const fetchWithSession = async (url, {
  cookies = [],
  headers = {},
  userAgent = '',
  method = 'get',
  body = '',
  ja3 = CHROME_JA3,
} = {}) => {
  const cycleTLS = await getInstance();

  const cookieHeader = cookies
    .filter((c) => {
      if (!c.name || c.value === undefined) return false;
      // Skip partitioned cookies (CHIPS) — tidak valid untuk request lintas domain
      if (c._crHasCrossSiteAncestor) return false;
      return true;
    })
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');

  const mergedHeaders = buildCfHeaders(userAgent, {
    ...headers,
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  });

  logger.info('CycleTLS fetch', {
    url,
    method,
    cookieCount: cookies.length,
    hasCfClearance: cookies.some((c) => c.name === 'cf_clearance'),
    userAgent: userAgent.slice(0, 60),
  });

  const options = {
    ja3,
    userAgent: userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    headers: mergedHeaders,
    body: typeof body === 'object' ? JSON.stringify(body) : (body || ''),
    // Raw buffer supaya body terkompresi tidak rusak saat didecode sebagai UTF-8
    responseType: 'arraybuffer',
  };

  let response;
  try {
    response = await cycleTLS(url, options, method);
  } catch (err) {
    throw new AppError(
      `CycleTLS request to ${url} failed: ${err.message}`,
      502,
      'CYCLETLS_REQUEST_FAILED'
    );
  }

  logger.info('CycleTLS request complete', { url, status: response.status });

  if (response.status === 0) {
    logger.warn('CycleTLS returned status 0 (network/TLS/redirect error)', {
      url,
      bodyPreview: typeof (response.data ?? response.body) === 'string'
        ? String(response.data ?? response.body).slice(0, 200)
        : '',
    });
  }

  // CycleTLS v2 mengembalikan payload di `response.data` (bukan `response.body`).
  // Fallback ke `.body` untuk kompatibilitas versi lama.
  const rawData = response.data !== undefined ? response.data : response.body;
  let buffer = null;
  if (Buffer.isBuffer(rawData)) {
    buffer = rawData;
  } else if (rawData instanceof ArrayBuffer) {
    buffer = Buffer.from(rawData);
  } else if (ArrayBuffer.isView(rawData)) {
    buffer = Buffer.from(rawData.buffer, rawData.byteOffset, rawData.byteLength);
  }

  let responseBody = '';
  if (buffer) {
    if (buffer.length > 0) {
      const encoding = getHeader(response.headers, 'content-encoding').toLowerCase();
      // Deteksi magic bytes gzip kalau header tidak tersedia
      const isGzipMagic = buffer[0] === 0x1f && buffer[1] === 0x8b;
      try {
        if (encoding === 'gzip' || encoding === 'x-gzip' || (!encoding && isGzipMagic)) {
          responseBody = await streamDecompress(buffer, createGunzip());
        } else if (encoding === 'deflate') {
          responseBody = await streamDecompress(buffer, createInflate());
        } else if (encoding === 'br') {
          responseBody = await streamDecompress(buffer, createBrotliDecompress());
        } else {
          responseBody = buffer.toString('utf-8');
        }
      } catch {
        responseBody = buffer.toString('utf-8');
      }
    }
  } else if (typeof rawData === 'string') {
    responseBody = rawData;
  } else if (rawData && typeof rawData === 'object') {
    responseBody = JSON.stringify(rawData);
  }

  return {
    status: response.status,
    body: responseBody || '',
    headers: response.headers || {},
  };
};

export const exitCycleTLS = async () => {
  if (cycleTlsInstance) {
    await cycleTlsInstance.exit().catch(() => {});
    cycleTlsInstance = null;
  }
};
