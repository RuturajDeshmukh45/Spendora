import { Router } from 'express';
import { ERROR_CODES, PERMISSIONS, uuidSchema, type AuditEventDto } from '@spendora/shared';
import type { DatabaseClient } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { metrics } from '../lib/metrics.js';
import type { CacheAndQueueClient } from '../lib/redis.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import type { AuditService } from '../services/auditService.js';
import { EXPORT_QUEUE_KEY } from './dashboardAndReportRoutes.js';

interface AuditRow {
  id: string;
  actor_user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  request_id: string | null;
  metadata: Record<string, unknown>;
  created_at: Date;
}

function mapAudit(row: AuditRow): AuditEventDto {
  return {
    id: row.id,
    actorUserId: row.actor_user_id,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    requestId: row.request_id,
    metadata: row.metadata ?? {},
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export function createAuditAndAdminRouter(deps: {
  db: DatabaseClient;
  cache: CacheAndQueueClient;
  audit: AuditService;
}): Router {
  const router = Router();
  const { db, cache, audit } = deps;
  const { requireAuth, requireCsrf, requirePermission } = createAuthMiddleware(db);

  router.get(
    '/audit-events',
    requireAuth,
    requirePermission(PERMISSIONS.AUDIT_READ_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const rows = await db.query<AuditRow>(
          `SELECT id, actor_user_id, action, resource_type, resource_id, request_id, metadata, created_at
           FROM audit_events
           WHERE actor_user_id = $1
           ORDER BY created_at DESC
           LIMIT 50`,
          [userId],
        );

        res.status(200).json({ items: rows.rows.map(mapAudit) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/audit-events',
    requireAuth,
    requirePermission(PERMISSIONS.ADMIN_AUDIT_READ),
    async (_req, res, next) => {
      try {
        const rows = await db.query<AuditRow>(
          `SELECT id, actor_user_id, action, resource_type, resource_id, request_id, metadata, created_at
           FROM audit_events
           ORDER BY created_at DESC
           LIMIT 100`,
        );

        res.status(200).json({ items: rows.rows.map(mapAudit) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/dlq',
    requireAuth,
    requirePermission(PERMISSIONS.ADMIN_DLQ_MANAGE),
    async (_req, res, next) => {
      try {
        const rows = await db.query<{
          id: string;
          user_id: string;
          status: string;
          format: string;
          attempts: number;
          error_message: string | null;
          created_at: Date;
          updated_at: Date;
        }>(
          `SELECT id, user_id, status, format, attempts, error_message, created_at, updated_at
           FROM export_jobs
           WHERE status IN ('dlq', 'failed')
           ORDER BY updated_at DESC
           LIMIT 50`,
        );

        res.status(200).json({
          items: rows.rows.map((r) => ({
            id: r.id,
            userId: r.user_id,
            status: r.status,
            format: r.format,
            attempts: r.attempts,
            errorMessage: r.error_message,
            createdAt: new Date(r.created_at).toISOString(),
            updatedAt: new Date(r.updated_at).toISOString(),
          })),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/admin/dlq/:jobId/replay',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.ADMIN_DLQ_MANAGE),
    async (req, res, next) => {
      try {
        const jobId = uuidSchema.parse(req.params.jobId);
        const updated = await db.query<{ id: string; user_id: string }>(
          `UPDATE export_jobs
           SET status = 'queued', attempts = 0, error_message = NULL, updated_at = NOW()
           WHERE id = $1 AND status IN ('dlq', 'failed')
           RETURNING id, user_id`,
          [jobId],
        );

        const row = updated.rows[0];
        if (!row) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Replayable DLQ job not found.');
        }

        await cache.enqueueJob(
          EXPORT_QUEUE_KEY,
          JSON.stringify({ jobId: row.id, userId: row.user_id, requestId: req.requestId }),
        );

        await audit.log({
          actorUserId: req.auth!.user.id,
          action: 'admin.dlq_replayed',
          resourceType: 'export_job',
          resourceId: row.id,
          requestId: req.requestId,
        });

        res.status(200).json({ ok: true, jobId: row.id });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/metrics',
    requireAuth,
    requirePermission(PERMISSIONS.ADMIN_METRICS_READ),
    async (_req, res, next) => {
      try {
        const [queueDepth, dlqCountRes] = await Promise.all([
          cache.getQueueLength(EXPORT_QUEUE_KEY),
          db.query<{ count: string }>(
            "SELECT COUNT(*)::text AS count FROM export_jobs WHERE status = 'dlq'",
          ),
        ]);

        res.status(200).json({
          ...metrics.snapshot(),
          queues: {
            exportQueueDepth: queueDepth,
            dlqCount: Number.parseInt(dlqCountRes.rows[0]?.count ?? '0', 10),
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
