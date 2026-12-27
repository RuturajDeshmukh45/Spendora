import { z } from 'zod';
import {
  CURRENCY_DECIMALS,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  SUPPORTED_CURRENCIES,
  SUPPORTED_DATE_FORMATS,
  TRANSACTION_TYPES,
  type CurrencyCode,
  type DateFormatOption,
} from './constants.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_AMOUNT_REGEX = /^\d{1,12}(\.\d{1,2})?$/;
const STRICT_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(255, 'Email address is too long.')
  .refine((val) => val.includes('@'), 'Email must include an @ symbol.')
  .refine((val) => STRICT_EMAIL_REGEX.test(val), 'Please enter a valid email address (e.g. name@example.com).')
  .refine((val) => {
    const localPart = val.split('@')[0] ?? '';
    return /[a-zA-Z]/.test(localPart);
  }, 'Email username cannot be numbers only; include letters.');

export const uuidSchema = z.string().uuid('Must be a valid UUID.');

export const currencySchema = z.enum(SUPPORTED_CURRENCIES, {
  errorMap: () => ({ message: 'Unsupported currency code.' }),
});

export const dateFormatSchema = z.enum(SUPPORTED_DATE_FORMATS, {
  errorMap: () => ({ message: 'Unsupported date format.' }),
});

export const isoDateSchema = z
  .string()
  .regex(ISO_DATE_REGEX, 'Date must use YYYY-MM-DD format.')
  .refine((val) => {
    const parsed = new Date(`${val}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(val);
  }, 'Must be a valid calendar date.');

/**
 * Validates monetary amounts as decimal strings or positive numbers without using
 * floating point for storage, normalizing to a fixed-precision decimal string.
 */
export const moneyAmountSchema = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === 'number' ? val.toFixed(2) : val.trim()))
  .refine((val) => DECIMAL_AMOUNT_REGEX.test(val), 'Amount must be a valid positive decimal with at most 2 decimal places.')
  .refine((val) => Number(val) > 0, 'Must be greater than zero.')
  .refine((val) => Number(val) <= 9999999999.99, 'Amount exceeds maximum allowed limit.');

export const registerSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters long.')
    .max(128, 'Password cannot exceed 128 characters.')
    .refine((pw) => /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw), {
      message: 'Password must include uppercase, lowercase, and at least one number.',
    }),
  fullName: z.string().trim().min(1, 'Full name is required.').max(120),
  preferredCurrency: currencySchema.optional().default('USD'),
  timezone: z.string().trim().min(1).max(64).optional().default('UTC'),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required.').max(128),
});

export const updatePreferencesSchema = z.object({
  fullName: z.string().trim().min(1, 'Full name is required.').max(120).optional(),
  preferredCurrency: currencySchema.optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((tz) => {
      try {
        Intl.DateTimeFormat(undefined, { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Must be a valid IANA timezone identifier.')
    .optional(),
  dateFormat: dateFormatSchema.optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.').max(128),
  newPassword: z
    .string()
    .min(10, 'New password must be at least 10 characters long.')
    .max(128)
    .refine((pw) => /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw), {
      message: 'New password must include uppercase, lowercase, and at least one number.',
    }),
});

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required.').max(60),
  type: z.enum(TRANSACTION_TYPES),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex code.')
    .optional()
    .default('#2563EB'),
  icon: z.string().trim().min(1).max(32).optional().default('tag'),
});

export const updateCategorySchema = createCategorySchema.partial();

export const createTransactionSchema = z.object({
  categoryId: uuidSchema,
  type: z.enum(TRANSACTION_TYPES),
  amount: moneyAmountSchema,
  currency: currencySchema.optional(),
  description: z.string().trim().max(280).optional().default(''),
  transactionDate: isoDateSchema,
});

export const updateTransactionSchema = createTransactionSchema.partial();

export const transactionListQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  dateFrom: isoDateSchema.optional(),
  dateTo: isoDateSchema.optional(),
  categoryId: uuidSchema.optional(),
  type: z.enum(TRANSACTION_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().default(DEFAULT_PAGE_SIZE),
  cursor: z.string().max(256).optional(),
  page: z.coerce.number().int().min(1).max(10000).optional(),
  includeTotal: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const createBudgetSchema = z
  .object({
    categoryId: uuidSchema.nullable().optional().default(null),
    amountLimit: moneyAmountSchema,
    currency: currencySchema.optional(),
    periodStart: isoDateSchema,
    periodEnd: isoDateSchema,
  })
  .refine((data) => data.periodEnd >= data.periodStart, {
    message: 'Period end date must be on or after the start date.',
    path: ['periodEnd'],
  });

export const updateBudgetSchema = z
  .object({
    categoryId: uuidSchema.nullable().optional(),
    amountLimit: moneyAmountSchema.optional(),
    currency: currencySchema.optional(),
    periodStart: isoDateSchema.optional(),
    periodEnd: isoDateSchema.optional(),
  })
  .refine(
    (data) => {
      if (data.periodStart && data.periodEnd) {
        return data.periodEnd >= data.periodStart;
      }
      return true;
    },
    {
      message: 'Period end date must be on or after the start date.',
      path: ['periodEnd'],
    },
  );

export const dateRangeQuerySchema = z
  .object({
    dateFrom: isoDateSchema.optional(),
    dateTo: isoDateSchema.optional(),
  })
  .refine(
    (data) => {
      if (data.dateFrom && data.dateTo) {
        return data.dateTo >= data.dateFrom;
      }
      return true;
    },
    {
      message: 'End date must be on or after start date.',
      path: ['dateTo'],
    },
  );

export const createExportSchema = z.object({
  format: z.enum(['csv', 'json']).default('csv'),
  dateFrom: isoDateSchema.optional(),
  dateTo: isoDateSchema.optional(),
  categoryId: uuidSchema.optional(),
  type: z.enum(TRANSACTION_TYPES).optional(),
  q: z.string().trim().max(120).optional(),
});

/**
 * Exact decimal-to-minor-units conversion avoiding IEEE-754 float errors.
 */
export function toMinorUnits(amount: string | number, currency: CurrencyCode = 'USD'): number {
  const decimals = CURRENCY_DECIMALS[currency];
  const raw = typeof amount === 'number' ? amount.toFixed(decimals) : amount.trim();
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole = '0', frac = ''] = unsigned.split('.');
  const paddedFrac = frac.padEnd(decimals, '0').slice(0, decimals);
  const value = Number.parseInt(whole || '0', 10) * 10 ** decimals + Number.parseInt(paddedFrac || '0', 10);
  return negative ? -value : value;
}

export function fromMinorUnits(minor: number, currency: CurrencyCode = 'USD'): string {
  const decimals = CURRENCY_DECIMALS[currency];
  const negative = minor < 0;
  const abs = Math.abs(Math.round(minor));
  if (decimals === 0) {
    return `${negative ? '-' : ''}${abs}`;
  }
  const divisor = 10 ** decimals;
  const whole = Math.floor(abs / divisor);
  const frac = String(abs % divisor).padStart(decimals, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export function formatMoney(amount: string | number, currency: CurrencyCode = 'USD'): string {
  const numeric = typeof amount === 'string' ? Number.parseFloat(amount) : amount;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: CURRENCY_DECIMALS[currency],
    maximumFractionDigits: CURRENCY_DECIMALS[currency],
  }).format(Number.isFinite(numeric) ? numeric : 0);
}

export function formatDisplayDate(isoDate: string, format: DateFormatOption = 'YYYY-MM-DD'): string {
  const datePart = isoDate.slice(0, 10);
  if (!ISO_DATE_REGEX.test(datePart)) {
    return isoDate;
  }
  const [year, month, day] = datePart.split('-');
  if (format === 'MM/DD/YYYY') {
    return `${month}/${day}/${year}`;
  }
  if (format === 'DD/MM/YYYY') {
    return `${day}/${month}/${year}`;
  }
  return datePart;
}

export interface TransactionCursor {
  transactionDate: string;
  id: string;
}

export function encodeTransactionCursor(cursor: TransactionCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeTransactionCursor(encoded: string): TransactionCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'transactionDate' in parsed &&
      'id' in parsed &&
      typeof (parsed as TransactionCursor).transactionDate === 'string' &&
      typeof (parsed as TransactionCursor).id === 'string' &&
      ISO_DATE_REGEX.test((parsed as TransactionCursor).transactionDate) &&
      uuidSchema.safeParse((parsed as TransactionCursor).id).success
    ) {
      return parsed as TransactionCursor;
    }
    return null;
  } catch {
    return null;
  }
}
