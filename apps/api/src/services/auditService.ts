import type { DatabaseClient, DbExecutor } from '../lib/db.js';
import { logger } from '../lib/logger.js';

export interface AuditRecordInput {
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
}

const REDACTED_KEYS = new Set([
  'password',
  'passwordHash',
  'token',
  'csrfToken',
  'cookie',
  'secret',
  'description',
  'amount',
]);

function sanitizeMetadata(input?: Record<string, unknown>): Record<string, unknown> {
  if (!input) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (REDACTED_KEYS.has(k)) continue;
    clean[k] = v;
  }
  return clean;
}

export class AuditService {
  constructor(private readonly db: DatabaseClient) {}

  async log(input: AuditRecordInput, executor?: DbExecutor): Promise<void> {
    const runner = executor ?? this.db;
    const safeMetadata = sanitizeMetadata(input.metadata);
    try {
      await runner.query(
        `INSERT INTO audit_events (actor_user_id, action, resource_type, resource_id, request_id, metadata)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          input.actorUserId,
          input.action,
          input.resourceType,
          input.resourceId ?? null,
          input.requestId ?? null,
          JSON.stringify(safeMetadata),
        ],
      );
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : 'unknown', action: input.action },
        'Failed to persist audit event',
      );
    }
  }
}
