import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { CircuitBreaker } from './circuitBreaker.js';
import { logger } from './logger.js';
import { metrics } from './metrics.js';

export interface CacheAndQueueClient {
  getJson<T>(key: string): Promise<T | null>;
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  delByPrefix(prefix: string): Promise<void>;
  incrementRateLimit(key: string, windowSeconds: number): Promise<{ count: number; ttl: number }>;
  enqueueJob(queueName: string, payload: string): Promise<void>;
  dequeueJob(queueName: string): Promise<string | null>;
  getQueueLength(queueName: string): Promise<number>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Redis client wrapped in a CircuitBreaker so transient Redis outages
 * never take down core PostgreSQL-backed financial operations.
 */
export function createRedisClient(redisUrl = env.REDIS_URL): CacheAndQueueClient {
  if (!redisUrl.trim()) {
    return createMemoryCacheAndQueue();
  }
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy(times) {
      return Math.min(times * 1500, 15000);
    },
  });

  let lastWarnAt = 0;
  redis.on('error', (err) => {
    const now = Date.now();
    if (now - lastWarnAt < 30000) return;
    lastWarnAt = now;
    const detail =
      err.message ||
      (err as NodeJS.ErrnoException).code ||
      (err instanceof AggregateError
        ? err.errors
            .map((e) => (e as Error)?.message || (e as NodeJS.ErrnoException)?.code)
            .filter(Boolean)
            .join(', ')
        : '') ||
      'Redis unreachable';
    logger.warn({ err: detail }, 'Redis connection warning (running in degraded/DB fallback mode)');
  });

  const breaker = new CircuitBreaker({
    name: 'redis',
    failureThreshold: 3,
    cooldownMs: 15000,
    timeoutMs: 1500,
  });

  return {
    async getJson<T>(key: string): Promise<T | null> {
      return breaker.execute(
        async () => {
          const raw = await redis.get(key);
          if (!raw) {
            metrics.recordCacheMiss();
            return null;
          }
          metrics.recordCacheHit();
          return JSON.parse(raw) as T;
        },
        () => {
          metrics.recordCacheMiss();
          return null;
        },
      );
    },
    async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
      await breaker.execute(
        async () => {
          await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
        },
        () => undefined,
      );
    },
    async delByPrefix(prefix: string): Promise<void> {
      await breaker.execute(
        async () => {
          let cursor = '0';
          do {
            const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
            cursor = nextCursor;
            if (keys.length > 0) {
              await redis.del(...keys);
            }
          } while (cursor !== '0');
        },
        () => undefined,
      );
    },
    async incrementRateLimit(
      key: string,
      windowSeconds: number,
    ): Promise<{ count: number; ttl: number }> {
      return breaker.execute(
        async () => {
          const count = await redis.incr(key);
          if (count === 1) {
            await redis.expire(key, windowSeconds);
          }
          const ttl = await redis.ttl(key);
          return { count, ttl: ttl > 0 ? ttl : windowSeconds };
        },
        () => ({ count: 1, ttl: windowSeconds }),
      );
    },
    async enqueueJob(queueName: string, payload: string): Promise<void> {
      await breaker.execute(
        async () => {
          await redis.rpush(queueName, payload);
        },
        () => undefined,
      );
    },
    async dequeueJob(queueName: string): Promise<string | null> {
      return breaker.execute(
        async () => redis.lpop(queueName),
        () => null,
      );
    },
    async getQueueLength(queueName: string): Promise<number> {
      return breaker.execute(
        async () => redis.llen(queueName),
        () => 0,
      );
    },
    async ping(): Promise<boolean> {
      try {
        const pong = await redis.ping();
        return pong === 'PONG';
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      try {
        await redis.quit();
      } catch {
        redis.disconnect();
      }
    },
  };
}

/**
 * In-memory implementation used for isolated unit/integration tests when Redis is not running.
 */
export function createMemoryCacheAndQueue(): CacheAndQueueClient {
  const store = new Map<string, { value: string; expiresAt: number }>();
  const rateLimits = new Map<string, { count: number; expiresAt: number }>();
  const queues = new Map<string, string[]>();

  return {
    async getJson<T>(key: string): Promise<T | null> {
      const entry = store.get(key);
      if (!entry || entry.expiresAt <= Date.now()) {
        store.delete(key);
        metrics.recordCacheMiss();
        return null;
      }
      metrics.recordCacheHit();
      return JSON.parse(entry.value) as T;
    },
    async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
      store.set(key, {
        value: JSON.stringify(value),
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
    },
    async delByPrefix(prefix: string): Promise<void> {
      for (const key of store.keys()) {
        if (key.startsWith(prefix)) {
          store.delete(key);
        }
      }
    },
    async incrementRateLimit(
      key: string,
      windowSeconds: number,
    ): Promise<{ count: number; ttl: number }> {
      const now = Date.now();
      const existing = rateLimits.get(key);
      if (!existing || existing.expiresAt <= now) {
        rateLimits.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 });
        return { count: 1, ttl: windowSeconds };
      }
      existing.count += 1;
      return { count: existing.count, ttl: Math.max(1, Math.ceil((existing.expiresAt - now) / 1000)) };
    },
    async enqueueJob(queueName: string, payload: string): Promise<void> {
      const list = queues.get(queueName) ?? [];
      list.push(payload);
      queues.set(queueName, list);
    },
    async dequeueJob(queueName: string): Promise<string | null> {
      const list = queues.get(queueName);
      if (!list || list.length === 0) return null;
      return list.shift() ?? null;
    },
    async getQueueLength(queueName: string): Promise<number> {
      return queues.get(queueName)?.length ?? 0;
    },
    async ping(): Promise<boolean> {
      return true;
    },
    async close(): Promise<void> {
      store.clear();
      rateLimits.clear();
      queues.clear();
    },
  };
}
