import { ERROR_CODES } from '@spendora/shared';
import type { DatabaseClient } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { hashRequestFingerprint } from '../lib/security.js';

interface StoredIdempotencyRow {
  request_fingerprint: string;
  status_code: number;
  response_body: unknown;
}

export class IdempotencyService {
  constructor(private readonly db: DatabaseClient) {}

  async checkOrExecute<T>(params: {
    userId: string;
    scope: string;
    idempotencyKey?: string;
    payload: unknown;
    execute: () => Promise<{ statusCode: number; body: T }>;
  }): Promise<{ statusCode: number; body: T; replayed: boolean }> {
    const { userId, scope, idempotencyKey, payload, execute } = params;
    if (!idempotencyKey) {
      const result = await execute();
      return { ...result, replayed: false };
    }

    const trimmedKey = idempotencyKey.trim();
    if (trimmedKey.length < 4 || trimmedKey.length > 128) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        'Idempotency-Key must be between 4 and 128 characters.',
      );
    }

    const fingerprint = hashRequestFingerprint(payload);

    const existing = await this.db.query<StoredIdempotencyRow>(
      `SELECT request_fingerprint, status_code, response_body
       FROM idempotency_records
       WHERE user_id = $1 AND scope = $2 AND idempotency_key = $3 AND expires_at > NOW()`,
      [userId, scope, trimmedKey],
    );

    const row = existing.rows[0];
    if (row) {
      if (row.request_fingerprint !== fingerprint) {
        throw new AppError(
          409,
          ERROR_CODES.IDEMPOTENCY_CONFLICT,
          'Idempotency-Key was reused with a different request payload.',
        );
      }
      return {
        statusCode: row.status_code,
        body: row.response_body as T,
        replayed: true,
      };
    }

    const result = await execute();
    await this.db.query(
      `INSERT INTO idempotency_records (user_id, scope, idempotency_key, request_fingerprint, status_code, response_body, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW() + INTERVAL '24 hours')
       ON CONFLICT (user_id, scope, idempotency_key) DO UPDATE
         SET request_fingerprint = EXCLUDED.request_fingerprint,
             status_code = EXCLUDED.status_code,
             response_body = EXCLUDED.response_body,
             expires_at = EXCLUDED.expires_at`,
      [userId, scope, trimmedKey, fingerprint, result.statusCode, JSON.stringify(result.body)],
    );

    return { ...result, replayed: false };
  }
}
