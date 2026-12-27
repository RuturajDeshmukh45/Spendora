import { env } from './config/env.js';
import { createPgDatabase, type DatabaseClient } from './lib/db.js';
import { logger } from './lib/logger.js';
import { createRedisClient, type CacheAndQueueClient } from './lib/redis.js';
import { EXPORT_QUEUE_KEY } from './routes/dashboardAndReportRoutes.js';

interface QueueMessage {
  jobId: string;
  userId: string;
  requestId?: string;
}

interface ExportJobDbRow {
  id: string;
  user_id: string;
  status: string;
  format: 'csv' | 'json';
  filters: {
    dateFrom?: string;
    dateTo?: string;
    categoryId?: string;
    type?: 'income' | 'expense';
    q?: string;
  };
  attempts: number;
}

interface ExportTxRow {
  id: string;
  transaction_date: Date | string;
  type: string;
  category_name: string;
  amount: string;
  currency: string;
  description: string;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Processes one export job idempotently with bounded retries and DLQ escalation (SRS Req #27 & #42).
 */
export async function processExportJob(
  db: DatabaseClient,
  cache: CacheAndQueueClient,
  message: QueueMessage,
  maxRetries = env.EXPORT_MAX_RETRIES,
): Promise<'completed' | 'retried' | 'dlq' | 'skipped'> {
  const jobRes = await db.query<ExportJobDbRow>(
    `UPDATE export_jobs
     SET status = 'processing', attempts = attempts + 1, updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND status IN ('queued', 'failed')
     RETURNING id, user_id, status, format, filters, attempts`,
    [message.jobId, message.userId],
  );

  const job = jobRes.rows[0];
  if (!job) {
    return 'skipped';
  }

  try {
    const conditions: string[] = ['t.user_id = $1'];
    const params: unknown[] = [job.user_id];
    let idx = 2;

    if (job.filters?.dateFrom) {
      conditions.push(`t.transaction_date >= $${idx++}::date`);
      params.push(job.filters.dateFrom);
    }
    if (job.filters?.dateTo) {
      conditions.push(`t.transaction_date <= $${idx++}::date`);
      params.push(job.filters.dateTo);
    }
    if (job.filters?.categoryId) {
      conditions.push(`t.category_id = $${idx++}::uuid`);
      params.push(job.filters.categoryId);
    }
    if (job.filters?.type) {
      conditions.push(`t.type = $${idx++}`);
      params.push(job.filters.type);
    }
    if (job.filters?.q) {
      conditions.push(`(t.description ILIKE $${idx} OR c.name ILIKE $${idx})`);
      params.push(`%${job.filters.q}%`);
      idx += 1;
    }

    const rowsRes = await db.query<ExportTxRow>(
      `SELECT t.id, t.transaction_date, t.type, c.name AS category_name,
              t.amount::text AS amount, t.currency, t.description
       FROM transactions t
       INNER JOIN categories c ON c.id = t.category_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY t.transaction_date DESC, t.id DESC
       LIMIT 10000`,
      params,
    );

    let payload: string;
    if (job.format === 'csv') {
      const header = ['id', 'transaction_date', 'type', 'category', 'amount', 'currency', 'description'];
      const lines = rowsRes.rows.map((r) => {
        const dateStr =
          r.transaction_date instanceof Date
            ? r.transaction_date.toISOString().slice(0, 10)
            : String(r.transaction_date).slice(0, 10);
        return [
          escapeCsvCell(r.id),
          escapeCsvCell(dateStr),
          escapeCsvCell(r.type),
          escapeCsvCell(r.category_name),
          escapeCsvCell(Number(r.amount).toFixed(2)),
          escapeCsvCell(r.currency),
          escapeCsvCell(r.description),
        ].join(',');
      });
      payload = [header.join(','), ...lines].join('\n');
    } else {
      payload = JSON.stringify(
        rowsRes.rows.map((r) => ({
          id: r.id,
          transactionDate:
            r.transaction_date instanceof Date
              ? r.transaction_date.toISOString().slice(0, 10)
              : String(r.transaction_date).slice(0, 10),
          type: r.type,
          category: r.category_name,
          amount: Number(r.amount).toFixed(2),
          currency: r.currency,
          description: r.description,
        })),
        null,
        2,
      );
    }

    await db.query(
      `UPDATE export_jobs
       SET status = 'completed', result_payload = $1, error_message = NULL, updated_at = NOW()
       WHERE id = $2`,
      [payload, job.id],
    );

    logger.info(
      { jobId: job.id, requestId: message.requestId, rowCount: rowsRes.rows.length },
      'Export job completed',
    );
    return 'completed';
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message.slice(0, 500) : 'Export job failed';
    if (job.attempts >= maxRetries) {
      await db.query(
        `UPDATE export_jobs
         SET status = 'dlq', error_message = $1, updated_at = NOW()
         WHERE id = $2`,
        [errorMsg, job.id],
      );
      logger.error({ jobId: job.id, attempts: job.attempts, errorMsg }, 'Export job moved to DLQ');
      return 'dlq';
    }

    await db.query(
      `UPDATE export_jobs
       SET status = 'failed', error_message = $1, updated_at = NOW()
       WHERE id = $2`,
      [errorMsg, job.id],
    );
    await cache.enqueueJob(EXPORT_QUEUE_KEY, JSON.stringify(message));
    logger.warn({ jobId: job.id, attempts: job.attempts }, 'Export job scheduled for retry');
    return 'retried';
  }
}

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
      let msg: QueueMessage | null = null;
      const raw = await cache.dequeueJob(EXPORT_QUEUE_KEY);
      if (raw) {
        msg = JSON.parse(raw) as QueueMessage;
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
