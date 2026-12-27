import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { ERROR_CODES, type ApiErrorResponse } from '@spendora/shared';
import { env } from './config/env.js';
import type { DatabaseClient } from './lib/db.js';
import { errorHandler } from './lib/errors.js';
import { metrics } from './lib/metrics.js';
import type { CacheAndQueueClient } from './lib/redis.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { requestContextMiddleware } from './middleware/requestContext.js';
import { createAuditAndAdminRouter } from './routes/auditAndAdminRoutes.js';
import { createAuthRouter, type GoogleUserInfo } from './routes/authRoutes.js';
import { createBudgetRouter } from './routes/budgetRoutes.js';
import { createCategoryRouter } from './routes/categoryRoutes.js';
import {
  createDashboardRouter,
  createReportsRouter,
} from './routes/dashboardAndReportRoutes.js';
import { createSavingsRouter } from './routes/savingsRoutes.js';
import { createTransactionRouter } from './routes/transactionRoutes.js';
import { AuditService } from './services/auditService.js';
import { createEmailService, type EmailDeliveryService } from './services/emailService.js';
import { IdempotencyService } from './services/idempotencyService.js';

export interface AppDependencies {
  db: DatabaseClient;
  cache: CacheAndQueueClient;
  isDraining?: () => boolean;
  emailService?: EmailDeliveryService;
  googleProfileResolver?: (code: string) => Promise<GoogleUserInfo>;
}

export function createApp(deps: AppDependencies): Express {
  const { db, cache, isDraining = () => false } = deps;
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const allowedOrigins = new Set(
    [
      ...env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      env.FRONTEND_URL.trim().replace(/\/$/, ''),
      process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
      process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
      process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : '',
    ].filter(Boolean),
  );

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.use(
    cors((req, callback) => {
      const origin = req.header('origin');
      const host = req.header('x-forwarded-host') || req.header('host');
      const sameHostHttps = host ? `https://${host}` : '';
      const isAllowed =
        !origin ||
        allowedOrigins.has(origin) ||
        (sameHostHttps !== '' && origin === sameHostHttps);
      if (isAllowed) {
        callback(null, {
          origin: true,
          credentials: true,
          methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
          allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key', 'X-Request-Id'],
        });
        return;
      }
      callback(new Error('Origin not allowed by CORS policy'));
    }),
  );

  app.use(
    compression({
      threshold: 1024,
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: env.BODY_LIMIT }));
  app.use(requestContextMiddleware);

  // Liveness & Readiness probes for container orchestrators and health-gated rollbacks
  app.get('/health/live', (_req, res) => {
    res.status(200).json({ status: 'ok', service: 'spendora-api' });
  });

  app.get('/health/ready', async (_req, res) => {
    if (isDraining()) {
      res.status(503).json({ status: 'draining', postgres: false, redis: false });
      return;
    }

    const [pgOk, redisOk] = await Promise.all([db.ping(), cache.ping()]);
    if (!pgOk) {
      res.status(503).json({
        status: 'unhealthy',
        postgres: false,
        redis: redisOk,
      });
      return;
    }

    res.status(200).json({
      status: redisOk ? 'ready' : 'degraded',
      postgres: true,
      redis: redisOk,
    });
  });

  app.get('/metrics', (_req, res) => {
    res.status(200).json(metrics.snapshot());
  });

  const apiLimiter = createRateLimiter(cache, {
    name: 'api_general',
    windowSeconds: 60,
    maxRequests: env.NODE_ENV === 'test' ? 5000 : 120,
    keyBy: 'userOrIp',
  });

  const audit = new AuditService(db);
  const idempotency = new IdempotencyService(db);
  const emailService = deps.emailService ?? createEmailService({ db, audit });

  const v1 = express.Router();
  v1.use(apiLimiter);
  v1.use(
    '/auth',
    createAuthRouter({
      db,
      cache,
      audit,
      emailService,
      googleProfileResolver: deps.googleProfileResolver,
    }),
  );
  v1.use('/categories', createCategoryRouter({ db, cache, audit }));
  v1.use('/transactions', createTransactionRouter({ db, cache, audit, idempotency }));
  v1.use('/dashboard', createDashboardRouter({ db, cache }));
  v1.use('/budgets', createBudgetRouter({ db, cache, audit }));
  v1.use('/savings-challenge', createSavingsRouter({ db, audit }));
  v1.use('/reports', createReportsRouter({ db, cache, audit, idempotency }));
  v1.use('/', createAuditAndAdminRouter({ db, cache, audit }));

  app.use('/api/v1', v1);

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: ERROR_CODES.NOT_FOUND,
        message: `Route ${req.method} ${req.path} was not found.`,
        requestId: req.requestId ?? 'req_unknown',
      },
    } satisfies ApiErrorResponse);
  });

  app.use(errorHandler);

  return app;
}
