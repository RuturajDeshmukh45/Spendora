import { Router } from 'express';
import {
  ERROR_CODES,
  PERMISSIONS,
  createExportSchema,
  dateRangeQuerySchema,
  fromMinorUnits,
  toMinorUnits,
  uuidSchema,
  type CategoryBreakdownItem,
  type DashboardSummaryDto,
  type ExportJobDto,
  type TransactionType,
  type TrendPoint,
} from '@spendora/shared';
import { env } from '../config/env.js';
import type { DatabaseClient } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { CacheAndQueueClient } from '../lib/redis.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import type { AuditService } from '../services/auditService.js';
import { EXPORT_QUEUE_KEY, processExportJob } from '../services/exportService.js';
import type { IdempotencyService } from '../services/idempotencyService.js';

export { EXPORT_QUEUE_KEY };

function getDefaultDateRange(): { dateFrom: string; dateTo: string } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10);
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
    .toISOString()
    .slice(0, 10);
  return { dateFrom: start, dateTo: end };
}

interface ExportJobRow {
  id: string;
  user_id: string;
  status: ExportJobDto['status'];
  format: ExportJobDto['format'];
  filters: Record<string, unknown>;
  result_payload?: string | null;
  error_message: string | null;
  attempts: number;
  created_at: Date;
  updated_at: Date;
}

function mapExportJob(row: ExportJobRow): ExportJobDto {
  return {
    id: row.id,
    userId: row.user_id,
    status: row.status,
    format: row.format,
    filters: row.filters ?? {},
    attempts: row.attempts,
    errorMessage: row.error_message,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function createDashboardRouter(deps: {
  db: DatabaseClient;
  cache: CacheAndQueueClient;
}): Router {
  const router = Router();
  const { db, cache } = deps;
  const { requireAuth, requirePermission } = createAuthMiddleware(db);

  router.get(
    '/summary',
    requireAuth,
    requirePermission(PERMISSIONS.REPORTS_READ_OWN),
    async (req, res, next) => {
      try {
        const user = req.auth!.user;
        const parsedRange = dateRangeQuerySchema.parse(req.query);
        const defaults = getDefaultDateRange();
        const dateFrom = parsedRange.dateFrom ?? defaults.dateFrom;
        const dateTo = parsedRange.dateTo ?? defaults.dateTo;

        const cacheKey = `dash:${user.id}:${dateFrom}:${dateTo}:${user.preferredCurrency}`;
        const cached = await cache.getJson<DashboardSummaryDto>(cacheKey);
        if (cached) {
          res.status(200).json(cached);
          return;
        }

        const [totalsRes, breakdownRes, trendsRes, budgetHealthRes] = await Promise.all([
          db.query<{
            income_total: string;
            expense_total: string;
            tx_count: string;
          }>(
            `SELECT
               COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::text AS income_total,
               COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::text AS expense_total,
               COUNT(*)::text AS tx_count
             FROM transactions
             WHERE user_id = $1 AND transaction_date BETWEEN $2::date AND $3::date`,
            [user.id, dateFrom, dateTo],
          ),
          db.query<{
            category_id: string;
            category_name: string;
            category_color: string;
            type: TransactionType;
            total_amount: string;
            tx_count: string;
          }>(
            `SELECT
               c.id AS category_id,
               c.name AS category_name,
               c.color AS category_color,
               t.type,
               COALESCE(SUM(t.amount), 0)::text AS total_amount,
               COUNT(*)::text AS tx_count
             FROM transactions t
             INNER JOIN categories c ON c.id = t.category_id
             WHERE t.user_id = $1 AND t.transaction_date BETWEEN $2::date AND $3::date
             GROUP BY c.id, c.name, c.color, t.type
             ORDER BY SUM(t.amount) DESC`,
            [user.id, dateFrom, dateTo],
          ),
          db.query<{
            tx_day: Date | string;
            income_total: string;
            expense_total: string;
          }>(
            `SELECT
               transaction_date AS tx_day,
               COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::text AS income_total,
               COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::text AS expense_total
             FROM transactions
             WHERE user_id = $1 AND transaction_date BETWEEN $2::date AND $3::date
             GROUP BY transaction_date
             ORDER BY transaction_date ASC`,
            [user.id, dateFrom, dateTo],
          ),
          db.query<{
            amount_limit: string;
            spent_amount: string;
          }>(
            `SELECT
               b.amount_limit::text AS amount_limit,
               COALESCE(SUM(t.amount), 0)::text AS spent_amount
             FROM budgets b
             LEFT JOIN transactions t
               ON t.user_id = b.user_id
              AND t.type = 'expense'
              AND t.transaction_date BETWEEN b.period_start AND b.period_end
              AND (b.category_id IS NULL OR t.category_id = b.category_id)
             WHERE b.user_id = $1
               AND b.period_end >= $2::date
               AND b.period_start <= $3::date
             GROUP BY b.id, b.amount_limit`,
            [user.id, dateFrom, dateTo],
          ),
        ]);

        const currency = user.preferredCurrency;
        const incomeMinor = toMinorUnits(totalsRes.rows[0]?.income_total ?? '0', currency);
        const expenseMinor = toMinorUnits(totalsRes.rows[0]?.expense_total ?? '0', currency);
        const netMinor = incomeMinor - expenseMinor;

        const categoryBreakdown: CategoryBreakdownItem[] = breakdownRes.rows.map((row) => {
          const rowMinor = toMinorUnits(row.total_amount, currency);
          const denom = row.type === 'income' ? incomeMinor : expenseMinor;
          const pct = denom > 0 ? Number(((rowMinor / denom) * 100).toFixed(1)) : 0;
          return {
            categoryId: row.category_id,
            categoryName: row.category_name,
            categoryColor: row.category_color,
            type: row.type,
            totalAmount: fromMinorUnits(rowMinor, currency),
            transactionCount: Number.parseInt(row.tx_count, 10),
            percentageOfType: pct,
          };
        });

        const trends: TrendPoint[] = trendsRes.rows.map((row) => {
          const inc = toMinorUnits(row.income_total, currency);
          const exp = toMinorUnits(row.expense_total, currency);
          const dateStr =
            row.tx_day instanceof Date
              ? row.tx_day.toISOString().slice(0, 10)
              : String(row.tx_day).slice(0, 10);
          return {
            date: dateStr,
            income: fromMinorUnits(inc, currency),
            expense: fromMinorUnits(exp, currency),
            net: fromMinorUnits(inc - exp, currency),
          };
        });

        let warningCount = 0;
        let exceededCount = 0;
        for (const b of budgetHealthRes.rows) {
          const limit = toMinorUnits(b.amount_limit, currency);
          const spent = toMinorUnits(b.spent_amount, currency);
          if (limit > 0) {
            const pct = (spent / limit) * 100;
            if (pct >= 100) exceededCount += 1;
            else if (pct >= 80) warningCount += 1;
          }
        }

        const summary: DashboardSummaryDto = {
          dateFrom,
          dateTo,
          currency,
          totals: {
            income: fromMinorUnits(incomeMinor, currency),
            expense: fromMinorUnits(expenseMinor, currency),
            net: fromMinorUnits(netMinor, currency),
            transactionCount: Number.parseInt(totalsRes.rows[0]?.tx_count ?? '0', 10),
          },
          categoryBreakdown,
          trends,
          budgetHealth: {
            activeCount: budgetHealthRes.rows.length,
            warningCount,
            exceededCount,
          },
        };

        await cache.setJson(cacheKey, summary, env.REDIS_CACHE_TTL_SECONDS);
        res.status(200).json(summary);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createReportsRouter(deps: {
  db: DatabaseClient;
  cache: CacheAndQueueClient;
  audit: AuditService;
  idempotency: IdempotencyService;
}): Router {
  const router = Router();
  const { db, cache, audit, idempotency } = deps;
  const { requireAuth, requireCsrf, requirePermission } = createAuthMiddleware(db);

  router.get(
    '/summary',
    requireAuth,
    requirePermission(PERMISSIONS.REPORTS_READ_OWN),
    async (req, res, next) => {
      try {
        const user = req.auth!.user;
        const parsedRange = dateRangeQuerySchema.parse(req.query);
        const defaults = getDefaultDateRange();
        const dateFrom = parsedRange.dateFrom ?? defaults.dateFrom;
        const dateTo = parsedRange.dateTo ?? defaults.dateTo;

        const monthlyRes = await db.query<{
          month_key: string;
          income_total: string;
          expense_total: string;
          tx_count: string;
        }>(
          `SELECT
             TO_CHAR(DATE_TRUNC('month', transaction_date), 'YYYY-MM') AS month_key,
             COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::text AS income_total,
             COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::text AS expense_total,
             COUNT(*)::text AS tx_count
           FROM transactions
           WHERE user_id = $1 AND transaction_date BETWEEN $2::date AND $3::date
           GROUP BY DATE_TRUNC('month', transaction_date)
           ORDER BY DATE_TRUNC('month', transaction_date) ASC`,
          [user.id, dateFrom, dateTo],
        );

        res.status(200).json({
          dateFrom,
          dateTo,
          currency: user.preferredCurrency,
          periods: monthlyRes.rows.map((r) => {
            const inc = toMinorUnits(r.income_total, user.preferredCurrency);
            const exp = toMinorUnits(r.expense_total, user.preferredCurrency);
            return {
              period: r.month_key,
              income: fromMinorUnits(inc, user.preferredCurrency),
              expense: fromMinorUnits(exp, user.preferredCurrency),
              net: fromMinorUnits(inc - exp, user.preferredCurrency),
              transactionCount: Number.parseInt(r.tx_count, 10),
            };
          }),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/export',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.REPORTS_EXPORT_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const input = createExportSchema.parse(req.body);
        const idempotencyKey = req.header('idempotency-key');

        const result = await idempotency.checkOrExecute({
          userId,
          scope: 'POST:/api/v1/reports/export',
          idempotencyKey,
          payload: input,
          execute: async () => {
            const inserted = await db.query<ExportJobRow>(
              `INSERT INTO export_jobs (user_id, status, format, filters)
               VALUES ($1, 'queued', $2, $3::jsonb)
               RETURNING id, user_id, status, format, filters, error_message, attempts, created_at, updated_at`,
              [userId, input.format, JSON.stringify(input)],
            );

            let job = mapExportJob(inserted.rows[0]!);
            if (!env.REDIS_URL.trim() || process.env.VERCEL) {
              await processExportJob(db, cache, {
                jobId: job.id,
                userId,
                requestId: req.requestId,
              });
              const refreshed = await db.query<ExportJobRow>(
                `SELECT id, user_id, status, format, filters, error_message, attempts, created_at, updated_at
                 FROM export_jobs WHERE id = $1 AND user_id = $2`,
                [job.id, userId],
              );
              if (refreshed.rows[0]) {
                job = mapExportJob(refreshed.rows[0]);
              }
            } else {
              await cache.enqueueJob(
                EXPORT_QUEUE_KEY,
                JSON.stringify({ jobId: job.id, userId, requestId: req.requestId }),
              );
            }

            await audit.log({
              actorUserId: userId,
              action: 'export.requested',
              resourceType: 'export_job',
              resourceId: job.id,
              requestId: req.requestId,
              metadata: { format: job.format },
            });

            return { statusCode: 202, body: { job } };
          },
        });

        res.status(result.statusCode).json(result.body);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/exports',
    requireAuth,
    requirePermission(PERMISSIONS.REPORTS_EXPORT_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const rows = await db.query<ExportJobRow>(
          `SELECT id, user_id, status, format, filters, error_message, attempts, created_at, updated_at
           FROM export_jobs
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 25`,
          [userId],
        );

        res.status(200).json({ items: rows.rows.map(mapExportJob) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/export/:jobId',
    requireAuth,
    requirePermission(PERMISSIONS.REPORTS_EXPORT_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const jobId = uuidSchema.parse(req.params.jobId);
        const download = req.query.download === 'true';

        const rowRes = await db.query<ExportJobRow>(
          `SELECT id, user_id, status, format, filters, result_payload, error_message, attempts, created_at, updated_at
           FROM export_jobs
           WHERE id = $1 AND user_id = $2`,
          [jobId, userId],
        );
        const row = rowRes.rows[0];
        if (!row) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Export job not found.');
        }

        if (download) {
          if (row.status !== 'completed' || row.result_payload === null || row.result_payload === undefined) {
            throw new AppError(409, ERROR_CODES.CONFLICT, 'Export is not ready for download yet.');
          }
          if (row.format === 'csv') {
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader(
              'Content-Disposition',
              `attachment; filename="spendora-export-${row.id.slice(0, 8)}.csv"`,
            );
            res.status(200).send(row.result_payload);
            return;
          }
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="spendora-export-${row.id.slice(0, 8)}.json"`,
          );
          res.status(200).send(row.result_payload);
          return;
        }

        res.status(200).json({ job: mapExportJob(row) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
