// PM2 config untuk cf-clearance-api v2 di VPS
// Usage: pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'cf-clearance-v2',
      script: 'src/server.js',
      interpreter: 'xvfb-run',
      interpreter_args: '-a --server-args="-screen 0 1280x720x24"',
      cwd: '/home/andhika/cf-clearanceV2',
      instances: 1, // WAJIB 1 — browser pool in-memory
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '600M',
      env: {
        NODE_ENV: 'production',
        PORT: '3003',
        APP_NAME: 'cf-clearance-api',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '200',
        BYPASS_RATE_LIMIT_WINDOW_MS: '60000',
        BYPASS_RATE_LIMIT_MAX: '10',
        CORS_ORIGIN: '*',
        BROWSER_CHANNEL: 'chrome',
        BROWSER_HEADLESS: 'false',
        BYPASS_TIMEOUT_MS: '60000',
        CHALLENGE_SETTLE_MS: '3000',
        BROWSER_MAX_CONTEXTS: '3',
        SESSION_TTL_MS: '1680000',
        BLOCK_RESOURCES: 'true',
        SOLVER_POLL_MS: '250',
      },
      out_file: '/home/andhika/.pm2/logs/cf-clearance-v2-out.log',
      error_file: '/home/andhika/.pm2/logs/cf-clearance-v2-err.log',
      time: true,
    },
  ],
};
