import app from './app.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { closeBrowser } from './utils/browserPool.js';
import { exitCycleTLS } from './services/cycleTlsClient.js';

// Di Linux, pastikan DISPLAY tersedia untuk browser non-headless.
// PM2 daemon tidak inherit env shell, jadi set manual kalau belum ada.
if (process.platform === 'linux' && !process.env.DISPLAY) {
  process.env.DISPLAY = ':99';
  logger.info('DISPLAY not set, defaulting to :99');
}

const server = app.listen(env.port, () => {
  logger.info(`Server running on port ${env.port}`, { env: env.nodeEnv });
});

const shutdown = (signal) => {
  logger.info(`${signal} received, shutting down gracefully...`);
  server.close(async () => {
    logger.info('HTTP server closed');
    await closeBrowser();
    await exitCycleTLS();
    process.exit(0);
  });

  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
