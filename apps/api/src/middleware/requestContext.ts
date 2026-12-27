import crypto from 'node:crypto';
import { context, trace } from '@opentelemetry/api';
import type { NextFunction, Request, Response } from 'express';
import { ERROR_CODES, type ApiErrorResponse } from '@spendora/shared';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { metrics } from '../lib/metrics.js';

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingRequestId = req.header('x-request-id');
  const requestId =
    incomingRequestId && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingRequestId)
      ? incomingRequestId
      : `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

  const activeSpan = trace.getSpan(context.active());
  const spanContext = activeSpan?.spanContext();
  const traceId = spanContext?.traceId ?? crypto.randomBytes(16).toString('hex');

  req.requestId = requestId;
  req.traceId = traceId;

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Trace-Id', traceId);

  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
  }

  const start = performance.now();

  const timer = setTimeout(() => {
    if (!res.headersSent) {
      logger.warn({ requestId, traceId, method: req.method, path: req.path }, 'Request timeout');
      res.status(504).json({
        error: {
          code: ERROR_CODES.TIMEOUT,
          message: 'The request timed out. Please try again.',
          requestId,
        },
      } satisfies ApiErrorResponse);
    }
  }, env.REQUEST_TIMEOUT_MS);

  res.on('finish', () => {
    clearTimeout(timer);
    const durationMs = Number((performance.now() - start).toFixed(2));
    const routePath = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path;
    const routeKey = `${req.method} ${routePath}`;

    metrics.recordRequest(routeKey, durationMs, res.statusCode);
    logger.info(
      {
        requestId,
        traceId,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs,
        actorUserId: req.auth?.user.id ?? null,
      },
      'HTTP request completed',
    );
  });

  next();
}
