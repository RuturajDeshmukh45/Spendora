-- Spendora 1-Year Daily Savings Challenge persistence
CREATE TABLE IF NOT EXISTS savings_challenges (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'progressive' CHECK (mode IN ('progressive', 'fixed')),
  base_amount NUMERIC(10, 2) NOT NULL DEFAULT 1.00 CHECK (base_amount > 0),
  daily_increment NUMERIC(10, 2) NOT NULL DEFAULT 1.00 CHECK (daily_increment >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  cut_days JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
