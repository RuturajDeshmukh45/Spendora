import { Router } from 'express';
import {
  ERROR_CODES,
  PERMISSIONS,
  createTransactionSchema,
  decodeTransactionCursor,
  encodeTransactionCursor,
  transactionListQuerySchema,
  updateTransactionSchema,
  uuidSchema,
  type CurrencyCode,
  type PaginatedResponse,
  type TransactionDto,
  type TransactionType,
} from '@spendora/shared';
import type { DatabaseClient } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { CacheAndQueueClient } from '../lib/redis.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import type { AuditService } from '../services/auditService.js';
import type { IdempotencyService } from '../services/idempotencyService.js';

interface TransactionRow {
  id: string;
  user_id: string;
  category_id: string;
  category_name: string;
  category_color: string;
  category_icon: string;
  type: TransactionType;
  amount: string;
  currency: CurrencyCode;
  description: string;
  transaction_date: Date | string;
  created_at: Date;
  updated_at: Date;
}

function toIsoDateOnly(val: Date | string): string {
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).slice(0, 10);
}

function mapTransaction(row: TransactionRow): TransactionDto {
  return {
    id: row.id,
    userId: row.user_id,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryColor: row.category_color,
    categoryIcon: row.category_icon,
    type: row.type,
    amount: Number(row.amount).toFixed(2),
    currency: row.currency,
    description: row.description,
    transactionDate: toIsoDateOnly(row.transaction_date),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function createTransactionRouter(deps: {
  db: DatabaseClient;
  cache: CacheAndQueueClient;
  audit: AuditService;
  idempotency: IdempotencyService;
}): Router {
  const router = Router();
  const { db, cache, audit, idempotency } = deps;
  const { requireAuth, requireCsrf, requirePermission } = createAuthMiddleware(db);

  router.get(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.TRANSACTIONS_READ_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const query = transactionListQuerySchema.parse(req.query);

        const conditions: string[] = ['t.user_id = $1'];
        const params: unknown[] = [userId];
        let idx = 2;

        if (query.dateFrom) {
          conditions.push(`t.transaction_date >= $${idx++}::date`);
          params.push(query.dateFrom);
        }
        if (query.dateTo) {
          conditions.push(`t.transaction_date <= $${idx++}::date`);
          params.push(query.dateTo);
        }
        if (query.categoryId) {
          conditions.push(`t.category_id = $${idx++}::uuid`);
          params.push(query.categoryId);
        }
        if (query.type) {
          conditions.push(`t.type = $${idx++}`);
          params.push(query.type);
        }
        if (query.q && query.q.length > 0) {
          conditions.push(`(t.description ILIKE $${idx} OR c.name ILIKE $${idx})`);
          params.push(`%${query.q}%`);
          idx += 1;
        }

        const baseWhere = conditions.join(' AND ');

        let total: number | undefined;
        if (query.includeTotal) {
          const countRes = await db.query<{ count: string }>(
            `SELECT COUNT(*)::text AS count
             FROM transactions t
             INNER JOIN categories c ON c.id = t.category_id
             WHERE ${baseWhere}`,
            params,
          );
          total = Number.parseInt(countRes.rows[0]?.count ?? '0', 10);
        }

        let paginationSql = '';
        const listParams = [...params];

        if (query.cursor) {
          const decoded = decodeTransactionCursor(query.cursor);
          if (!decoded) {
            throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Invalid pagination cursor.');
          }
          conditions.push(
            `(t.transaction_date < $${idx}::date OR (t.transaction_date = $${idx}::date AND t.id < $${idx + 1}::uuid))`,
          );
          listParams.push(decoded.transactionDate, decoded.id);
          idx += 2;
        } else if (query.page && query.page > 1) {
          const offset = (query.page - 1) * query.limit;
          paginationSql = `OFFSET ${offset}`;
        }

        const fullWhere = conditions.join(' AND ');
        const limitPlusOne = query.limit + 1;

        const rowsRes = await db.query<TransactionRow>(
          `SELECT
             t.id, t.user_id, t.category_id,
             c.name AS category_name, c.color AS category_color, c.icon AS category_icon,
             t.type, t.amount::text AS amount, t.currency, t.description,
             t.transaction_date, t.created_at, t.updated_at
           FROM transactions t
           INNER JOIN categories c ON c.id = t.category_id
           WHERE ${fullWhere}
           ORDER BY t.transaction_date DESC, t.id DESC
           LIMIT ${limitPlusOne} ${paginationSql}`,
          listParams,
        );

        const hasMore = rowsRes.rows.length > query.limit;
        const pageRows = hasMore ? rowsRes.rows.slice(0, query.limit) : rowsRes.rows;
        const items = pageRows.map(mapTransaction);
        const lastItem = items[items.length - 1];
        const nextCursor =
          hasMore && lastItem
            ? encodeTransactionCursor({
                transactionDate: lastItem.transactionDate,
                id: lastItem.id,
              })
            : null;

        const response: PaginatedResponse<TransactionDto> = {
          items,
          pagination: {
            limit: query.limit,
            nextCursor,
            hasMore,
            ...(query.page ? { page: query.page } : {}),
            ...(total !== undefined ? { total } : {}),
          },
        };

        res.status(200).json(response);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.TRANSACTIONS_WRITE_OWN),
    async (req, res, next) => {
      try {
        const user = req.auth!.user;
        const input = createTransactionSchema.parse(req.body);
        const idempotencyKey = req.header('idempotency-key');

        const result = await idempotency.checkOrExecute({
          userId: user.id,
          scope: 'POST:/api/v1/transactions',
          idempotencyKey,
          payload: input,
          execute: async () => {
            const catRes = await db.query<{ id: string; name: string; color: string; icon: string; type: TransactionType }>(
              `SELECT id, name, color, icon, type
               FROM categories
               WHERE id = $1 AND (user_id IS NULL OR user_id = $2)`,
              [input.categoryId, user.id],
            );
            const category = catRes.rows[0];
            if (!category) {
              throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Selected category is invalid.', [
                { field: 'categoryId', issue: 'Category does not exist or is not accessible.' },
              ]);
            }
            if (category.type !== input.type) {
              throw new AppError(
                400,
                ERROR_CODES.VALIDATION_ERROR,
                `Category "${category.name}" is for ${category.type} transactions.`,
                [{ field: 'categoryId', issue: `Category type mismatch (${category.type}).` }],
              );
            }

            const currency = input.currency ?? user.preferredCurrency;
            const inserted = await db.query<TransactionRow>(
              `INSERT INTO transactions (user_id, category_id, type, amount, currency, description, transaction_date)
               VALUES ($1, $2, $3, $4::numeric, $5, $6, $7::date)
               RETURNING id, user_id, category_id,
                 $8::text AS category_name, $9::text AS category_color, $10::text AS category_icon,
                 type, amount::text AS amount, currency, description, transaction_date, created_at, updated_at`,
              [
                user.id,
                category.id,
                input.type,
                input.amount,
                currency,
                input.description,
                input.transactionDate,
                category.name,
                category.color,
                category.icon,
              ],
            );

            const transaction = mapTransaction(inserted.rows[0]!);
            await cache.delByPrefix(`dash:${user.id}:`);
            await audit.log({
              actorUserId: user.id,
              action: 'transaction.created',
              resourceType: 'transaction',
              resourceId: transaction.id,
              requestId: req.requestId,
              metadata: { type: transaction.type, currency: transaction.currency },
            });

            return { statusCode: 201, body: { transaction } };
          },
        });

        if (result.replayed) {
          res.setHeader('Idempotency-Replayed', 'true');
        }
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:id',
    requireAuth,
    requirePermission(PERMISSIONS.TRANSACTIONS_READ_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const txId = uuidSchema.parse(req.params.id);

        const rowRes = await db.query<TransactionRow>(
          `SELECT
             t.id, t.user_id, t.category_id,
             c.name AS category_name, c.color AS category_color, c.icon AS category_icon,
             t.type, t.amount::text AS amount, t.currency, t.description,
             t.transaction_date, t.created_at, t.updated_at
           FROM transactions t
           INNER JOIN categories c ON c.id = t.category_id
           WHERE t.id = $1 AND t.user_id = $2`,
          [txId, userId],
        );

        const row = rowRes.rows[0];
        if (!row) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Transaction not found.');
        }

        res.status(200).json({ transaction: mapTransaction(row) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/:id',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.TRANSACTIONS_WRITE_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const txId = uuidSchema.parse(req.params.id);
        const input = updateTransactionSchema.parse(req.body);

        const existingRes = await db.query<{ id: string; category_id: string; type: TransactionType }>(
          'SELECT id, category_id, type FROM transactions WHERE id = $1 AND user_id = $2',
          [txId, userId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Transaction not found.');
        }

        const nextCategoryId = input.categoryId ?? existing.category_id;
        const nextType = input.type ?? existing.type;

        const catRes = await db.query<{ id: string; name: string; color: string; icon: string; type: TransactionType }>(
          'SELECT id, name, color, icon, type FROM categories WHERE id = $1 AND (user_id IS NULL OR user_id = $2)',
          [nextCategoryId, userId],
        );
        const category = catRes.rows[0];
        if (!category || category.type !== nextType) {
          throw new AppError(
            400,
            ERROR_CODES.VALIDATION_ERROR,
            'Selected category does not match the transaction type.',
          );
        }

        const updatedRes = await db.query<TransactionRow>(
          `UPDATE transactions
           SET category_id = COALESCE($1::uuid, category_id),
               type = COALESCE($2, type),
               amount = COALESCE($3::numeric, amount),
               currency = COALESCE($4, currency),
               description = COALESCE($5, description),
               transaction_date = COALESCE($6::date, transaction_date),
               updated_at = NOW()
           WHERE id = $7 AND user_id = $8
           RETURNING id, user_id, category_id,
             $9::text AS category_name, $10::text AS category_color, $11::text AS category_icon,
             type, amount::text AS amount, currency, description, transaction_date, created_at, updated_at`,
          [
            input.categoryId ?? null,
            input.type ?? null,
            input.amount ?? null,
            input.currency ?? null,
            input.description ?? null,
            input.transactionDate ?? null,
            txId,
            userId,
            category.name,
            category.color,
            category.icon,
          ],
        );

        const transaction = mapTransaction(updatedRes.rows[0]!);
        await cache.delByPrefix(`dash:${userId}:`);
        await audit.log({
          actorUserId: userId,
          action: 'transaction.updated',
          resourceType: 'transaction',
          resourceId: txId,
          requestId: req.requestId,
        });

        res.status(200).json({ transaction });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:id',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.TRANSACTIONS_WRITE_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const txId = uuidSchema.parse(req.params.id);

        const deleted = await db.query<{ id: string }>(
          'DELETE FROM transactions WHERE id = $1 AND user_id = $2 RETURNING id',
          [txId, userId],
        );

        if (deleted.rows.length === 0) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Transaction not found.');
        }

        await cache.delByPrefix(`dash:${userId}:`);
        await audit.log({
          actorUserId: userId,
          action: 'transaction.deleted',
          resourceType: 'transaction',
          resourceId: txId,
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
