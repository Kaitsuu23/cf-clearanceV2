import app from './app.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { closeBrowser } from './utils/browserPool.js';
import { exitCycleTLS } from './services/cycleTlsClient.js';
import { spawn } from 'node:child_process';

// Di Linux, start Xvfb otomatis kalau DISPLAY belum ada.
// Ini menggantikan kebutuhan jalankan Xvfb manual atau xvfb-run.
let xvfbProcess = null;

const startXvfb = () =>
  new Promise((resolve) => {
    if (process.platform !== 'linux') return resolve();
    if (process.env.DISPLAY) {
      logger.info('DISPLAY already set, skipping Xvfb', { display: process.env.DISPLAY });
      return resolve();
    }

    const display = ':99';
    process.env.DISPLAY = display;

    xvfbProcess = spawn('Xvfb', [display, '-screen', '0', '1280x720x24', '-ac'], {
      detached: false,
      stdio: 'ignore',
    });

    xvfbProcess.on('error', (err) => {
      // Xvfb tidak ada atau gagal — lanjut saja, mungkin sudah ada display lain
      logger.warn('Xvfb failed to start', { error: err.message });
      resolve();
    });

    // Beri waktu Xvfb siap sebelum browser launch
    setTimeout(() => {
      logger.info('Xvfb started', { display, pid: xvfbProcess?.pid });
      resolve();
    }, 500);
  });

await startXvfb();

const server = app.listen(env.port, () => {
  logger.info(`Server running on port ${env.port}`, { env: env.nodeEnv });
});

const shutdown = (signal) => {
  logger.info(`${signal} received, shutting down gracefully...`);
  server.close(async () => {
    logger.info('HTTP server closed');
    await closeBrowser();
    await exitCycleTLS();
    if (xvfbProcess) {
      xvfbProcess.kill();
      logger.info('Xvfb stopped');
    }
    process.exit(0);
  });

  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
