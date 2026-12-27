import { env } from './config/env.js';
import { createPgDatabase } from './lib/db.js';
import { logger } from './lib/logger.js';
import { createRedisClient } from './lib/redis.js';
import {
  EXPORT_QUEUE_KEY,
  processExportJob,
  type ExportQueueMessage,
} from './services/exportService.js';

export { processExportJob };

async function runWorker(): Promise<void> {
  const db = createPgDatabase();
  const cache = createRedisClient();
  let stopping = false;
  let activeJobs = 0;

  logger.info('Spendora background export worker started');

  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Worker stopping; waiting for active jobs to finish');
    const deadline = Date.now() + 10000;
    while (activeJobs > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    await Promise.allSettled([db.close(), cache.close()]);
    logger.info('Worker shut down cleanly');
    process.exit(0);
  };

  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));

  while (!stopping) {
    try {
      let msg: ExportQueueMessage | null = null;
      const raw = await cache.dequeueJob(EXPORT_QUEUE_KEY);
      if (raw) {
        msg = JSON.parse(raw) as ExportQueueMessage;
      } else {
        // Fallback poll from PostgreSQL so exports still process if Redis is unavailable
        const pendingRes = await db.query<{ id: string; user_id: string }>(
          `SELECT id, user_id FROM export_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`,
        );
        const pending = pendingRes.rows[0];
        if (pending) {
          msg = { jobId: pending.id, userId: pending.user_id };
        }
      }

      if (!msg) {
        await new Promise((r) => setTimeout(r, 2500));
        continue;
      }

      activeJobs += 1;
      try {
        await Promise.race([
          processExportJob(db, cache, msg),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Export job timeout exceeded')), env.EXPORT_JOB_TIMEOUT_MS),
          ),
        ]);
      } finally {
        activeJobs -= 1;
      }
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message || 'Database/Redis unavailable' : 'unknown' },
        'Worker polling paused; retrying in 10s',
      );
      await new Promise((r) => setTimeout(r, 10000));
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('worker.ts')) {
  void runWorker();
}
