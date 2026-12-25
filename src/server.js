import app from './app.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { closeBrowser } from './utils/browserPool.js';
import { exitCycleTLS } from './services/cycleTlsClient.js';

// Di Linux, set DISPLAY kalau belum ada (Xvfb harus sudah jalan duluan).
if (process.platform === 'linux' && !process.env.DISPLAY) {
  process.env.DISPLAY = ':99';
  logger.info('DISPLAY not set, defaulting to :99');
}

const server = app.listen(env.port, '0.0.0.0', () => {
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
