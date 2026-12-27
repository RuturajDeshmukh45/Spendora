import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODES, type ApiErrorResponse } from '@spendora/shared';
import type { CacheAndQueueClient } from '../lib/redis.js';

export interface RateLimitPolicy {
  name: string;
  windowSeconds: number;
  maxRequests: number;
  keyBy?: 'ip' | 'userOrIp' | 'emailAndIp';
}

export function createRateLimiter(cache: CacheAndQueueClient, policy: RateLimitPolicy) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      let subject = `ip:${ip}`;

      if (policy.keyBy === 'userOrIp' && req.auth?.user.id) {
        subject = `user:${req.auth.user.id}`;
      } else if (policy.keyBy === 'emailAndIp') {
        const email =
          typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'anon';
        subject = `ip:${ip}:acct:${email}`;
      }

      const key = `rl:${policy.name}:${subject}`;
      const { count, ttl } = await cache.incrementRateLimit(key, policy.windowSeconds);
      const remaining = Math.max(0, policy.maxRequests - count);

      res.setHeader('X-RateLimit-Limit', String(policy.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
      res.setHeader('X-RateLimit-Reset', String(ttl));

      if (count > policy.maxRequests) {
        res.setHeader('Retry-After', String(ttl));
        res.status(429).json({
          error: {
            code: ERROR_CODES.RATE_LIMITED,
            message: `Too many requests. Please retry after ${ttl} seconds.`,
            requestId: req.requestId ?? 'req_unknown',
          },
        } satisfies ApiErrorResponse);
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
