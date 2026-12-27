import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { env } from '../config/env.js';
import { logger } from './logger.js';
import { metrics } from './metrics.js';

export interface DbExecutor {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<R>>;
}

export interface DatabaseClient extends DbExecutor {
  withTransaction<T>(fn: (client: DbExecutor) => Promise<T>): Promise<T>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export function createPgDatabase(connectionString = env.DATABASE_URL): DatabaseClient {
  const useSsl =
    connectionString.includes('sslmode=require') ||
    connectionString.includes('supabase.co') ||
    connectionString.includes('supabase.com');
  const sanitizedUrl = useSsl
    ? connectionString.replace(/([?&])sslmode=[^&]*&?/i, '$1').replace(/[?&]$/, '')
    : connectionString;
  const poolMax = process.env.VERCEL
    ? Math.min(env.DATABASE_POOL_MAX, 3)
    : env.DATABASE_POOL_MAX;

  const pool = new Pool({
    connectionString: sanitizedUrl,
    max: poolMax,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    statement_timeout: env.DATABASE_STATEMENT_TIMEOUT_MS,
    ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });

  pool.on('error', (err) => {
    metrics.recordDbError();
    logger.error({ err: err.message }, 'PostgreSQL pool error');
  });

  const SLOW_QUERY_MS = 250;

  async function runQuery<R extends QueryResultRow>(
    executor: Pick<Pool | PoolClient, 'query'>,
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<R>> {
    const start = performance.now();
    try {
      const res = await executor.query<R>(text, params);
      const duration = performance.now() - start;
      if (duration >= SLOW_QUERY_MS) {
        metrics.recordSlowQuery();
        logger.warn({ durationMs: Number(duration.toFixed(2)) }, 'Slow PostgreSQL query detected');
      }
      return res;
    } catch (err) {
      metrics.recordDbError();
      throw err;
    }
  }

  return {
    query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
      return runQuery<R>(pool, text, params);
    },
    async withTransaction<T>(fn: (client: DbExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const txExecutor: DbExecutor = {
          query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
            return runQuery<R>(client, text, params);
          },
        };
        const result = await fn(txExecutor);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async ping(): Promise<boolean> {
      try {
        await pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}
