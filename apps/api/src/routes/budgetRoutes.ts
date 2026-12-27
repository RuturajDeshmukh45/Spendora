import { Router } from 'express';
import {
  ERROR_CODES,
  PERMISSIONS,
  createBudgetSchema,
  fromMinorUnits,
  toMinorUnits,
  updateBudgetSchema,
  uuidSchema,
  type BudgetDto,
  type BudgetStatus,
  type CurrencyCode,
} from '@spendora/shared';
import type { DatabaseClient } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { CacheAndQueueClient } from '../lib/redis.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import type { AuditService } from '../services/auditService.js';

interface BudgetRow {
  id: string;
  user_id: string;
  category_id: string | null;
  category_name: string | null;
  category_color: string | null;
  amount_limit: string;
  spent_amount: string;
  currency: CurrencyCode;
  period_start: Date | string;
  period_end: Date | string;
  created_at: Date;
  updated_at: Date;
}

function toIsoDate(val: Date | string): string {
  return val instanceof Date ? val.toISOString().slice(0, 10) : String(val).slice(0, 10);
}

function mapBudget(row: BudgetRow): BudgetDto {
  const limitMinor = toMinorUnits(row.amount_limit, row.currency);
  const spentMinor = toMinorUnits(row.spent_amount, row.currency);
  const remainingMinor = limitMinor - spentMinor;
  const percentUsed =
    limitMinor > 0 ? Number(((spentMinor / limitMinor) * 100).toFixed(1)) : 0;

  let status: BudgetStatus = 'ok';
  if (percentUsed >= 100) status = 'exceeded';
  else if (percentUsed >= 80) status = 'warning';

  return {
    id: row.id,
    userId: row.user_id,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryColor: row.category_color,
    amountLimit: fromMinorUnits(limitMinor, row.currency),
    spentAmount: fromMinorUnits(spentMinor, row.currency),
    remainingAmount: fromMinorUnits(remainingMinor, row.currency),
    percentUsed,
    status,
    currency: row.currency,
    periodStart: toIsoDate(row.period_start),
    periodEnd: toIsoDate(row.period_end),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function createBudgetRouter(deps: {
  db: DatabaseClient;
  cache: CacheAndQueueClient;
  audit: AuditService;
}): Router {
  const router = Router();
  const { db, cache, audit } = deps;
  const { requireAuth, requireCsrf, requirePermission } = createAuthMiddleware(db);

  router.get(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.BUDGETS_READ_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        // Single SQL query aggregates spending per budget (zero N+1 queries)
        const result = await db.query<BudgetRow>(
          `SELECT
             b.id, b.user_id, b.category_id,
             c.name AS category_name, c.color AS category_color,
             b.amount_limit::text AS amount_limit,
             COALESCE(SUM(t.amount), 0)::text AS spent_amount,
             b.currency, b.period_start, b.period_end, b.created_at, b.updated_at
           FROM budgets b
           LEFT JOIN categories c ON c.id = b.category_id
           LEFT JOIN transactions t
             ON t.user_id = b.user_id
            AND t.type = 'expense'
            AND t.transaction_date BETWEEN b.period_start AND b.period_end
            AND (b.category_id IS NULL OR t.category_id = b.category_id)
           WHERE b.user_id = $1
           GROUP BY b.id, c.name, c.color
           ORDER BY b.period_end DESC, b.created_at DESC`,
          [userId],
        );

        res.status(200).json({ items: result.rows.map(mapBudget) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.BUDGETS_WRITE_OWN),
    async (req, res, next) => {
      try {
        const user = req.auth!.user;
        const input = createBudgetSchema.parse(req.body);

        if (input.categoryId) {
          const catRes = await db.query<{ id: string; type: string }>(
            'SELECT id, type FROM categories WHERE id = $1 AND (user_id IS NULL OR user_id = $2)',
            [input.categoryId, user.id],
          );
          const cat = catRes.rows[0];
          if (!cat || cat.type !== 'expense') {
            throw new AppError(
              400,
              ERROR_CODES.VALIDATION_ERROR,
              'Budgets can only target an expense category or overall spending.',
            );
          }
        }

        const currency = input.currency ?? user.preferredCurrency;
        const inserted = await db.query<{ id: string }>(
          `INSERT INTO budgets (user_id, category_id, amount_limit, currency, period_start, period_end)
           VALUES ($1, $2, $3::numeric, $4, $5::date, $6::date)
           RETURNING id`,
          [
            user.id,
            input.categoryId ?? null,
            input.amountLimit,
            currency,
            input.periodStart,
            input.periodEnd,
          ],
        );

        const loaded = await db.query<BudgetRow>(
          `SELECT
             b.id, b.user_id, b.category_id,
             c.name AS category_name, c.color AS category_color,
             b.amount_limit::text AS amount_limit,
             COALESCE(SUM(t.amount), 0)::text AS spent_amount,
             b.currency, b.period_start, b.period_end, b.created_at, b.updated_at
           FROM budgets b
           LEFT JOIN categories c ON c.id = b.category_id
           LEFT JOIN transactions t
             ON t.user_id = b.user_id
            AND t.type = 'expense'
            AND t.transaction_date BETWEEN b.period_start AND b.period_end
            AND (b.category_id IS NULL OR t.category_id = b.category_id)
           WHERE b.id = $1
           GROUP BY b.id, c.name, c.color`,
          [inserted.rows[0]!.id],
        );

        const budget = mapBudget(loaded.rows[0]!);
        await cache.delByPrefix(`dash:${user.id}:`);
        await audit.log({
          actorUserId: user.id,
          action: 'budget.created',
          resourceType: 'budget',
          resourceId: budget.id,
          requestId: req.requestId,
        });

        res.status(201).json({ budget });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/:id',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.BUDGETS_WRITE_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const budgetId = uuidSchema.parse(req.params.id);
        const input = updateBudgetSchema.parse(req.body);

        const existingRes = await db.query<{
          id: string;
          period_start: Date | string;
          period_end: Date | string;
        }>('SELECT id, period_start, period_end FROM budgets WHERE id = $1 AND user_id = $2', [
          budgetId,
          userId,
        ]);
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Budget not found.');
        }

        const nextStart = input.periodStart ?? toIsoDate(existing.period_start);
        const nextEnd = input.periodEnd ?? toIsoDate(existing.period_end);
        if (nextEnd < nextStart) {
          throw new AppError(
            400,
            ERROR_CODES.VALIDATION_ERROR,
            'Period end date must be on or after the start date.',
          );
        }

        await db.query(
          `UPDATE budgets
           SET category_id = CASE WHEN $1::boolean THEN $2::uuid ELSE category_id END,
               amount_limit = COALESCE($3::numeric, amount_limit),
               currency = COALESCE($4, currency),
               period_start = $5::date,
               period_end = $6::date,
               updated_at = NOW()
           WHERE id = $7 AND user_id = $8`,
          [
            input.categoryId !== undefined,
            input.categoryId ?? null,
            input.amountLimit ?? null,
            input.currency ?? null,
            nextStart,
            nextEnd,
            budgetId,
            userId,
          ],
        );

        const loaded = await db.query<BudgetRow>(
          `SELECT
             b.id, b.user_id, b.category_id,
             c.name AS category_name, c.color AS category_color,
             b.amount_limit::text AS amount_limit,
             COALESCE(SUM(t.amount), 0)::text AS spent_amount,
             b.currency, b.period_start, b.period_end, b.created_at, b.updated_at
           FROM budgets b
           LEFT JOIN categories c ON c.id = b.category_id
           LEFT JOIN transactions t
             ON t.user_id = b.user_id
            AND t.type = 'expense'
            AND t.transaction_date BETWEEN b.period_start AND b.period_end
            AND (b.category_id IS NULL OR t.category_id = b.category_id)
           WHERE b.id = $1
           GROUP BY b.id, c.name, c.color`,
          [budgetId],
        );

        await cache.delByPrefix(`dash:${userId}:`);
        await audit.log({
          actorUserId: userId,
          action: 'budget.updated',
          resourceType: 'budget',
          resourceId: budgetId,
          requestId: req.requestId,
        });

        res.status(200).json({ budget: mapBudget(loaded.rows[0]!) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:id',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.BUDGETS_WRITE_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const budgetId = uuidSchema.parse(req.params.id);

        const deleted = await db.query<{ id: string }>(
          'DELETE FROM budgets WHERE id = $1 AND user_id = $2 RETURNING id',
          [budgetId, userId],
        );

        if (deleted.rows.length === 0) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Budget not found.');
        }

        await cache.delByPrefix(`dash:${userId}:`);
        await audit.log({
          actorUserId: userId,
          action: 'budget.deleted',
          resourceType: 'budget',
          resourceId: budgetId,
          requestId: req.requestId,
        });

        res.status(200).json({ ok: true });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
