import { createApp } from './createApp.js';
import { env } from './config/env.js';
import { createPgDatabase } from './lib/db.js';
import { logger } from './lib/logger.js';
import { createRedisClient } from './lib/redis.js';

const db = createPgDatabase();
const cache = createRedisClient();

let draining = false;

const app = createApp({
  db,
  cache,
  isDraining: () => draining,
});

const server = app.listen(env.API_PORT, env.API_HOST, () => {
  logger.info(
    {
      port: env.API_PORT,
      host: env.API_HOST,
      googleOAuthConfigured: Boolean(
        env.GOOGLE_CLIENT_ID.trim() && env.GOOGLE_CLIENT_SECRET.trim(),
      ),
      smtpConfigured: Boolean(env.SMTP_HOST.trim()),
    },
    'Spendora API server started',
  );
});

async function shutdown(signal: string): Promise<void> {
  if (draining) return;
  draining = true;
  logger.info({ signal }, 'Graceful shutdown initiated; marking instance unready');

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown deadline exceeded; forcing exit');
    process.exit(1);
  }, 15000);
  forceExitTimer.unref();

  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });

  await Promise.allSettled([db.close(), cache.close()]);
  clearTimeout(forceExitTimer);
  logger.info('Spendora API server shut down cleanly');
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
