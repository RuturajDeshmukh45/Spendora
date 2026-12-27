-- Spendora Initial PostgreSQL Schema (Backward-compatible / Expand-friendly)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role_id UUID NOT NULL REFERENCES roles(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  preferred_currency CHAR(3) NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  date_format TEXT NOT NULL DEFAULT 'YYYY-MM-DD',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role_id ON users(role_id);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token_hash TEXT NOT NULL,
  user_agent TEXT,
  ip_address TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  color TEXT NOT NULL DEFAULT '#2563EB',
  icon TEXT NOT NULL DEFAULT 'tag',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_system_unique
  ON categories (LOWER(name), type)
  WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_user_unique
  ON categories (user_id, LOWER(name), type)
  WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  transaction_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_date_id
  ON transactions (user_id, transaction_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_user_category_date
  ON transactions (user_id, category_id, transaction_date DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_user_type_date
  ON transactions (user_id, type, transaction_date DESC);

CREATE TABLE IF NOT EXISTS budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id UUID REFERENCES categories(id) ON DELETE CASCADE,
  amount_limit NUMERIC(14, 2) NOT NULL CHECK (amount_limit > 0),
  currency CHAR(3) NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_budget_period CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_budgets_user_period
  ON budgets (user_id, period_start, period_end);

CREATE TABLE IF NOT EXISTS idempotency_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_body JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_idempotency_scope_key UNIQUE (user_id, scope, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_expires_at ON idempotency_records(expires_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  request_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_events_actor_created
  ON audit_events (actor_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_events_created
  ON audit_events (created_at DESC);

CREATE TABLE IF NOT EXISTS export_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'dlq')),
  format TEXT NOT NULL CHECK (format IN ('csv', 'json')),
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_payload TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_export_jobs_user_created
  ON export_jobs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_export_jobs_status
  ON export_jobs (status, created_at ASC);

-- Seed standard RBAC roles
INSERT INTO roles (name, permissions)
VALUES
  (
    'user',
    '["transactions:read:own","transactions:write:own","categories:read","categories:write:own","budgets:read:own","budgets:write:own","reports:read:own","reports:export:own","audit:read:own"]'::jsonb
  ),
  (
    'power_user',
    '["transactions:read:own","transactions:write:own","categories:read","categories:write:own","budgets:read:own","budgets:write:own","reports:read:own","reports:export:own","audit:read:own"]'::jsonb
  ),
  (
    'admin',
    '["transactions:read:own","transactions:write:own","categories:read","categories:write:own","budgets:read:own","budgets:write:own","reports:read:own","reports:export:own","audit:read:own","admin:audit:read","admin:dlq:manage","admin:metrics:read"]'::jsonb
  )
ON CONFLICT (name) DO NOTHING;

-- Seed default system categories
INSERT INTO categories (user_id, name, type, color, icon)
VALUES
  (NULL, 'Salary', 'income', '#059669', 'briefcase'),
  (NULL, 'Freelance', 'income', '#10B981', 'laptop'),
  (NULL, 'Investments', 'income', '#0EA5E9', 'trending-up'),
  (NULL, 'Other Income', 'income', '#14B8A6', 'plus-circle'),
  (NULL, 'Housing & Rent', 'expense', '#2563EB', 'home'),
  (NULL, 'Groceries & Dining', 'expense', '#EA580C', 'utensils'),
  (NULL, 'Transportation', 'expense', '#7C3AED', 'car'),
  (NULL, 'Utilities & Bills', 'expense', '#D97706', 'zap'),
  (NULL, 'Healthcare', 'expense', '#DC2626', 'heart-pulse'),
  (NULL, 'Shopping', 'expense', '#DB2777', 'shopping-bag'),
  (NULL, 'Entertainment', 'expense', '#4F46E5', 'film'),
  (NULL, 'Travel', 'expense', '#0891B2', 'plane'),
  (NULL, 'Other Expense', 'expense', '#64748B', 'tag')
ON CONFLICT DO NOTHING;
