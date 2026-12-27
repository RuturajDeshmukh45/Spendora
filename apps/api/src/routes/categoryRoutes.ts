import { Router } from 'express';
import {
  ERROR_CODES,
  PERMISSIONS,
  createCategorySchema,
  updateCategorySchema,
  uuidSchema,
  type CategoryDto,
  type TransactionType,
} from '@spendora/shared';
import type { DatabaseClient } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { CacheAndQueueClient } from '../lib/redis.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import type { AuditService } from '../services/auditService.js';

interface CategoryRow {
  id: string;
  user_id: string | null;
  name: string;
  type: TransactionType;
  color: string;
  icon: string;
  created_at: Date;
}

function mapCategory(row: CategoryRow): CategoryDto {
  return {
    id: row.id,
    userId: row.user_id,
    isSystem: row.user_id === null,
    name: row.name,
    type: row.type,
    color: row.color,
    icon: row.icon,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export function createCategoryRouter(deps: {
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
    requirePermission(PERMISSIONS.CATEGORIES_READ),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const cacheKey = `cat:${userId}`;
        const cached = await cache.getJson<{ items: CategoryDto[] }>(cacheKey);
        if (cached) {
          res.status(200).json(cached);
          return;
        }

        const result = await db.query<CategoryRow>(
          `SELECT id, user_id, name, type, color, icon, created_at
           FROM categories
           WHERE user_id IS NULL OR user_id = $1
           ORDER BY (user_id IS NULL) DESC, type ASC, name ASC`,
          [userId],
        );

        const payload = { items: result.rows.map(mapCategory) };
        await cache.setJson(cacheKey, payload, 120);
        res.status(200).json(payload);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.CATEGORIES_WRITE_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const input = createCategorySchema.parse(req.body);

        const inserted = await db.query<CategoryRow>(
          `INSERT INTO categories (user_id, name, type, color, icon)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, user_id, name, type, color, icon, created_at`,
          [userId, input.name, input.type, input.color, input.icon],
        );

        const category = mapCategory(inserted.rows[0]!);
        await cache.delByPrefix(`cat:${userId}`);
        await audit.log({
          actorUserId: userId,
          action: 'category.created',
          resourceType: 'category',
          resourceId: category.id,
          requestId: req.requestId,
        });

        res.status(201).json({ category });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/:id',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.CATEGORIES_WRITE_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const categoryId = uuidSchema.parse(req.params.id);
        const input = updateCategorySchema.parse(req.body);

        const updated = await db.query<CategoryRow>(
          `UPDATE categories
           SET name = COALESCE($1, name),
               type = COALESCE($2, type),
               color = COALESCE($3, color),
               icon = COALESCE($4, icon)
           WHERE id = $5 AND user_id = $6
           RETURNING id, user_id, name, type, color, icon, created_at`,
          [
            input.name ?? null,
            input.type ?? null,
            input.color ?? null,
            input.icon ?? null,
            categoryId,
            userId,
          ],
        );

        if (updated.rows.length === 0) {
          throw new AppError(
            404,
            ERROR_CODES.NOT_FOUND,
            'Custom category not found or cannot be edited.',
          );
        }

        const category = mapCategory(updated.rows[0]!);
        await cache.delByPrefix(`cat:${userId}`);
        await cache.delByPrefix(`dash:${userId}:`);

        res.status(200).json({ category });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:id',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.CATEGORIES_WRITE_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const categoryId = uuidSchema.parse(req.params.id);

        const deleted = await db.query<{ id: string }>(
          'DELETE FROM categories WHERE id = $1 AND user_id = $2 RETURNING id',
          [categoryId, userId],
        );

        if (deleted.rows.length === 0) {
          throw new AppError(
            404,
            ERROR_CODES.NOT_FOUND,
            'Custom category not found or system categories cannot be deleted.',
          );
        }

        await cache.delByPrefix(`cat:${userId}`);
        res.status(200).json({ ok: true });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
