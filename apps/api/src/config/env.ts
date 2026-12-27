import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load monorepo root .env first, then allow package-local .env overrides
const isTestEnv = process.env.NODE_ENV === 'test';
dotenv.config({ path: path.resolve(__dirname, '../../../../.env'), override: !isTestEnv });
dotenv.config({ override: !isTestEnv });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  BODY_LIMIT: z.string().default('256kb'),
  DATABASE_URL: z
    .string()
    .default('postgres://spendora_app:spendora_dev_pass@localhost:5433/spendora'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(5000),
  REDIS_URL: z.string().default(process.env.VERCEL ? '' : 'redis://localhost:6379'),
  REDIS_CACHE_TTL_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
  SESSION_SECRET: z
    .string()
    .min(16)
    .default('dev-only-change-me-spendora-session-secret-32chars'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  COOKIE_DOMAIN: z.string().optional().default(''),
  EXPORT_QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
  EXPORT_MAX_RETRIES: z.coerce.number().int().min(1).max(10).default(3),
  EXPORT_JOB_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  OTEL_SERVICE_NAME: z.string().default('spendora-api'),
  FRONTEND_URL: z.string().default('http://localhost:3000'),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(''),
  GOOGLE_REDIRECT_URI: z.string().default('http://localhost:4000/api/v1/auth/google/callback'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().default('Spendora <no-reply@spendora.app>'),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(): AppEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }
  if (
    parsed.data.NODE_ENV === 'production' &&
    parsed.data.SESSION_SECRET.startsWith('dev-only')
  ) {
    throw new Error('SESSION_SECRET must be explicitly set to a strong secret in production.');
  }
  return parsed.data;
}

export const env = loadEnv();
