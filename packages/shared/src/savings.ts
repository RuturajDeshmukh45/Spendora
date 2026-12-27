import { z } from 'zod';
import { currencySchema, isoDateSchema } from './schemas.js';
import type { CurrencyCode } from './constants.js';

export const SAVINGS_MODES = ['progressive', 'fixed'] as const;
export type SavingsMode = (typeof SAVINGS_MODES)[number];

export const savingsChallengeUpdateSchema = z.object({
  mode: z.enum(SAVINGS_MODES),
  baseAmount: z.coerce.number().positive().max(100000),
  dailyIncrement: z.coerce.number().min(0).max(10000),
  currency: currencySchema.default('INR'),
  startDate: isoDateSchema,
  cutDays: z
    .array(z.number().int().min(1).max(365))
    .max(365)
    .transform((arr) => Array.from(new Set(arr)).sort((a, b) => a - b)),
});

export interface SavingsChallengeDto {
  mode: SavingsMode;
  baseAmount: number;
  dailyIncrement: number;
  currency: CurrencyCode;
  startDate: string;
  cutDays: number[];
  updatedAt: string;
}

export function getDayTargetAmount(
  dayIndex: number,
  mode: SavingsMode,
  baseAmount: number,
  dailyIncrement: number,
): number {
  if (mode === 'fixed') {
    return Number(baseAmount.toFixed(2));
  }
  return Number((baseAmount + (dayIndex - 1) * dailyIncrement).toFixed(2));
}

export function calculateSavingsChallengeStats(challenge: {
  mode: SavingsMode;
  baseAmount: number;
  dailyIncrement: number;
  cutDays: number[];
}) {
  const cutSet = new Set(challenge.cutDays);
  let totalTarget = 0;
  let totalSaved = 0;

  for (let day = 1; day <= 365; day += 1) {
    const amt = getDayTargetAmount(
      day,
      challenge.mode,
      challenge.baseAmount,
      challenge.dailyIncrement,
    );
    totalTarget += amt;
    if (cutSet.has(day)) {
      totalSaved += amt;
    }
  }

  return {
    totalTarget: Number(totalTarget.toFixed(2)),
    totalSaved: Number(totalSaved.toFixed(2)),
    remainingAmount: Number((totalTarget - totalSaved).toFixed(2)),
    daysCompleted: cutSet.size,
    percentCompleted:
      totalTarget > 0 ? Number(((totalSaved / totalTarget) * 100).toFixed(1)) : 0,
  };
}
