# cf-clearance-api v2

REST API untuk **menembus Cloudflare WAF** dan **menyelesaikan Cloudflare Turnstile** — menggunakan **patchright** (Playwright yang di-patch agar undetectable) sebagai pengganti puppeteer-real-browser. Semua berjalan lokal, tidak ada solver eksternal.

## Perbedaan dari V1

| | V1 | V2 |
|-|----|----|
| Browser library | `puppeteer-real-browser` | `patchright` (undetected Playwright) |
| HTTP fetch | `cycletls` (JA3 spoofing) | `undici` (native Node.js, performa tinggi) |
| Browser API | Puppeteer | Playwright (drop-in Playwright) |
| CDP session | Manual (`Network.enable`) | Native Playwright routing/response events |
| Cookie access | `page.cookies()` | `page.context().cookies()` |
| Resource block | `setRequestInterception` | `page.route()` |
| JS di main world | `page.evaluate(js)` | `page.evaluate(js, arg, { isolatedContext: false })` |

---

## Instalasi

```bash
npm install

# Install Chromium untuk patchright (satu kali)
npm run install:browser
```

Atau pakai Google Chrome yang sudah terinstall (lebih undetectable) dengan set `.env`:
```env
BROWSER_CHANNEL=chrome
```

---

## Menjalankan

```bash
cp .env.example .env
npm start       # production
npm run dev     # auto-reload (node --watch)
```

Server berjalan di `http://localhost:3001` (default).

---

## Konfigurasi Environment

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `PORT` | `3001` | Port HTTP server. |
| `NODE_ENV` | `development` | `production` untuk deploy. |
| `APP_NAME` | `cf-clearance-api` | Nilai `source` di setiap response. |
| `CORS_ORIGIN` | `*` | Origin dipisah koma, atau `*`. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Jendela rate limit umum. |
| `RATE_LIMIT_MAX` | `200` | Maks request umum per jendela per IP. |
| `BYPASS_RATE_LIMIT_WINDOW_MS` | `60000` | Jendela rate limit endpoint browser. |
| `BYPASS_RATE_LIMIT_MAX` | `10` | Maks request browser per jendela per IP. |
| `BROWSER_CHANNEL` | `chromium` | `chromium` (bundled) atau `chrome` (system). |
| `BROWSER_HEADLESS` | `false` | `true` hanya untuk test. CF biasanya deteksi headless. |
| `CHROME_PATH` | — | (Opsional) Path binary Chrome/Chromium manual. |
| `BYPASS_TIMEOUT_MS` | `60000` | Timeout solve (ms). |
| `CHALLENGE_SETTLE_MS` | `3000` | Jeda setelah challenge clear. |
| `BROWSER_MAX_CONTEXTS` | `3` | Maks context concurrent. Lebih → `503 BROWSER_AT_CAPACITY`. |
| `SESSION_TTL_MS` | `1500000` | TTL cache session (ms) = 25 menit. |
| `BLOCK_RESOURCES` | `true` | Blok `image`/`media`/`font` agar load lebih cepat. |
| `SOLVER_POLL_MS` | `250` | Interval polling `cf_clearance`/token. |

---

## Struktur Project

```
src/
├── config/env.js
├── controllers/
│   ├── bypassController.js
│   ├── healthController.js
│   └── turnstileController.js
├── middlewares/
│   ├── errorHandler.js
│   ├── rateLimiter.js
│   └── requestLogger.js
├── routes/apiRoutes.js
├── services/
│   ├── bypassService.js      # WAF bypass + page source (patchright)
│   ├── sessionCache.js       # Cache session per origin
│   ├── turnstileService.js   # Turnstile solver min/max (patchright)
│   └── undiciClient.js       # HTTP fetch dengan cookie session (undici)
├── utils/
│   ├── AppError.js
│   ├── asyncHandler.js
│   ├── browserPool.js        # Pool browser patchright
│   ├── cfChallenge.js        # Deteksi & tunggu challenge CF
│   ├── logger.js
│   ├── response.js
│   └── validator.js
├── app.js
└── server.js
```

---

## API

Format response konsisten:

```json
{ "success": true, "source": "cf-clearance-api", "data": {} }
{ "success": false, "source": "cf-clearance-api", "error": { "code": "...", "message": "..." } }
```

### `POST /api/waf-session`

Bypass WAF, kembalikan cookies + headers + UA.

```bash
curl -X POST http://localhost:3001/api/waf-session \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com"}'
```

Body: `url` (wajib), `timeoutMs` (5000–120000), `force` (boolean).

### `POST /api/source`

Bypass + ambil HTML halaman.

Body: `url` (wajib), `timeoutMs`.

### `POST /api/fetch`

Kirim request dengan cookie session via undici.

Body: `url` (wajib), `autoSession` (default `true`), `cookies`, `headers`, `userAgent`, `method`, `body`.

- `autoSession: true` → ambil session dari cache / bypass dulu. Retry sekali kalau `403`.
- `autoSession: false` → pakai cookies dari body langsung.

### `POST /api/turnstile/min`

Selesaikan Turnstile dengan sitekey eksplisit.

Body: `url` (wajib), `sitekey` (wajib), `timeoutMs`.

### `POST /api/turnstile/max`

Selesaikan Turnstile tanpa sitekey — auto-detect dari DOM.

Body: `url` (wajib), `timeoutMs`.

> Token Turnstile berumur ~300 detik. Jangan di-cache.

### `DELETE /api/session`

Invalidate cache session untuk origin.

Body: `{ "url": "https://example.com" }`

### `GET /api/status`

Browser pool stats + daftar session aktif.

### `GET /api/health`

Status server.

---

## Kode Error

| `code` | HTTP | Arti |
|--------|------|------|
| `VALIDATION_ERROR` | 400 | Parameter tidak valid. |
| `RATE_LIMIT_EXCEEDED` | 429 | Rate limit terlampaui. |
| `CHALLENGE_TIMEOUT` | 504 | Challenge WAF tidak selesai. |
| `WAF_TIMEOUT` | 504 | WAF timeout di alur Turnstile. |
| `TURNSTILE_TIMEOUT` | 504 | Token Turnstile tidak didapat. |
| `BROWSER_AT_CAPACITY` | 503 | Context concurrent melebihi `BROWSER_MAX_CONTEXTS`. |
| `FETCH_REQUEST_FAILED` | 502 | Request undici gagal. |
| `NOT_FOUND` | 404 | Route tidak ada. |

---

## Linux / VPS

Patchright dijalankan `headless: false` secara default. Di VPS tanpa display fisik, perlu `xvfb`:

```bash
sudo apt-get install -y xvfb
xvfb-run node src/server.js
```

Atau set `DISPLAY` environment variable sebelum menjalankan.
