// PM2 config untuk cf-clearance-api v2 di VPS
// Usage: pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'xvfb',
      script: 'Xvfb',
      args: ':99 -screen 0 1280x720x24 -ac',
      interpreter: 'none',
      autorestart: true,
      watch: false,
    },
    {
      name: 'cf-clearance-v2',
      script: 'src/server.js',
      cwd: '/home/andhika/cf-clearanceV2',
      instances: 1, // WAJIB 1 — browser pool in-memory
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '600M',
      env: {
        NODE_ENV: 'production',
        PORT: '3001',
        APP_NAME: 'cf-clearance-api',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '200',
        BYPASS_RATE_LIMIT_WINDOW_MS: '60000',
        BYPASS_RATE_LIMIT_MAX: '10',
        CORS_ORIGIN: '*',
        BROWSER_CHANNEL: 'chromium',
        // patchright auto-detect dari ~/.cache/ms-playwright/chromium-1260/
        // Set eksplisit kalau auto-detect gagal:
        // CHROME_PATH: '/home/andhika/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome',
        BROWSER_HEADLESS: 'false',
        BYPASS_TIMEOUT_MS: '90000',
        CHALLENGE_SETTLE_MS: '3000',
        BROWSER_MAX_CONTEXTS: '3',
        SESSION_TTL_MS: '1500000',
        BLOCK_RESOURCES: 'true',
        SOLVER_POLL_MS: '250',
      },
      out_file: '/home/andhika/.pm2/logs/cf-clearance-v2-out.log',
      error_file: '/home/andhika/.pm2/logs/cf-clearance-v2-err.log',
      time: true,
    },
  ],
};
