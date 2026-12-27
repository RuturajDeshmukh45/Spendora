import { Router } from 'express';
import {
  PERMISSIONS,
  savingsChallengeUpdateSchema,
  type CurrencyCode,
  type SavingsChallengeDto,
  type SavingsMode,
} from '@spendora/shared';
import type { DatabaseClient } from '../lib/db.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import type { AuditService } from '../services/auditService.js';

interface SavingsRow {
  mode: SavingsMode;
  base_amount: string;
  daily_increment: string;
  currency: CurrencyCode;
  start_date: Date | string;
  cut_days: number[];
  updated_at: Date;
}

function defaultChallenge(): SavingsChallengeDto {
  return {
    mode: 'progressive',
    baseAmount: 1,
    dailyIncrement: 1,
    currency: 'INR',
    startDate: new Date().toISOString().slice(0, 10),
    cutDays: [],
    updatedAt: new Date().toISOString(),
  };
}

function mapRow(row: SavingsRow): SavingsChallengeDto {
  const startDate =
    row.start_date instanceof Date
      ? row.start_date.toISOString().slice(0, 10)
      : String(row.start_date).slice(0, 10);
  return {
    mode: row.mode,
    baseAmount: Number(row.base_amount),
    dailyIncrement: Number(row.daily_increment),
    currency: row.currency,
    startDate,
    cutDays: Array.isArray(row.cut_days) ? row.cut_days : [],
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function createSavingsRouter(deps: {
  db: DatabaseClient;
  audit: AuditService;
}): Router {
  const router = Router();
  const { db, audit } = deps;
  const { requireAuth, requireCsrf, requirePermission } = createAuthMiddleware(db);

  router.get(
    '/',
    requireAuth,
    requirePermission(PERMISSIONS.BUDGETS_READ_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const rows = await db.query<SavingsRow>(
          `SELECT mode, base_amount::text, daily_increment::text, currency, start_date, cut_days, updated_at
           FROM savings_challenges
           WHERE user_id = $1`,
          [userId],
        );

        const challenge = rows.rows[0] ? mapRow(rows.rows[0]) : defaultChallenge();
        res.status(200).json({ challenge });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/',
    requireAuth,
    requireCsrf,
    requirePermission(PERMISSIONS.BUDGETS_WRITE_OWN),
    async (req, res, next) => {
      try {
        const userId = req.auth!.user.id;
        const input = savingsChallengeUpdateSchema.parse(req.body);

        const saved = await db.query<SavingsRow>(
          `INSERT INTO savings_challenges (user_id, mode, base_amount, daily_increment, currency, start_date, cut_days, updated_at)
           VALUES ($1, $2, $3::numeric, $4::numeric, $5, $6::date, $7::jsonb, NOW())
           ON CONFLICT (user_id) DO UPDATE
             SET mode = EXCLUDED.mode,
                 base_amount = EXCLUDED.base_amount,
                 daily_increment = EXCLUDED.daily_increment,
                 currency = EXCLUDED.currency,
                 start_date = EXCLUDED.start_date,
                 cut_days = EXCLUDED.cut_days,
                 updated_at = NOW()
           RETURNING mode, base_amount::text, daily_increment::text, currency, start_date, cut_days, updated_at`,
          [
            userId,
            input.mode,
            input.baseAmount.toFixed(2),
            input.dailyIncrement.toFixed(2),
            input.currency,
            input.startDate,
            JSON.stringify(input.cutDays),
          ],
        );

        await audit.log({
          actorUserId: userId,
          action: 'savings_challenge.updated',
          resourceType: 'savings_challenge',
          resourceId: userId,
          requestId: req.requestId,
          metadata: { daysCompleted: input.cutDays.length, mode: input.mode },
        });

        res.status(200).json({ challenge: mapRow(saved.rows[0]!) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
