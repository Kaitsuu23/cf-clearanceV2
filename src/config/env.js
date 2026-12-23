import dotenv from 'dotenv';

dotenv.config();

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const env = {
  port: parsePositiveInt(process.env.PORT, 3003),
  nodeEnv: process.env.NODE_ENV || 'development',
  appName: process.env.APP_NAME || 'cf-clearance-api',

  // Rate limiter — general
  rateLimitWindowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60000),
  rateLimitMax: parsePositiveInt(process.env.RATE_LIMIT_MAX, 200),

  // Rate limiter — browser bypass (spawn browser)
  bypassRateLimitWindowMs: parsePositiveInt(process.env.BYPASS_RATE_LIMIT_WINDOW_MS, 60000),
  bypassRateLimitMax: parsePositiveInt(process.env.BYPASS_RATE_LIMIT_MAX, 10),

  corsOrigin: process.env.CORS_ORIGIN || '*',

  // Browser (patchright)
  // "chromium" = bundled Chromium (via npx patchright install chromium)
  // "chrome"   = system Google Chrome (lebih undetectable, perlu install manual)
  browserChannel: process.env.BROWSER_CHANNEL || 'chromium',
  browserHeadless: process.env.BROWSER_HEADLESS === 'true', // default false
  chromePath: process.env.CHROME_PATH || undefined,

  bypassTimeoutMs: parsePositiveInt(process.env.BYPASS_TIMEOUT_MS, 90000),
  challengeSettleMs: parsePositiveInt(process.env.CHALLENGE_SETTLE_MS, 3000),
  browserMaxContexts: parsePositiveInt(process.env.BROWSER_MAX_CONTEXTS, 3),

  // Solver tuning
  blockResources: process.env.BLOCK_RESOURCES !== 'false',
  solverPollMs: parsePositiveInt(process.env.SOLVER_POLL_MS, 250),

  // Session cache — TTL default 25 menit
  sessionTtlMs: parsePositiveInt(process.env.SESSION_TTL_MS, 25 * 60 * 1000),
};
