import argon2 from 'argon2';
import { Pool } from 'pg';
import { env } from '../config/env.js';

const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19456, // OWASP recommended 19 MiB minimum
  timeCost: 2,
  parallelism: 1,
};

/**
 * Seeds non-production demo accounts and synthetic sample transactions for local development.
 * Never seeds real customer data (SRS Section 4).
 */
async function seed(): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run demo seed in production environment.');
  }

  const pool = new Pool({ connectionString: env.DATABASE_URL });
  try {
    const demoPasswordHash = await argon2.hash('SpendoraDemo123!', ARGON2_OPTIONS);
    const adminPasswordHash = await argon2.hash('SpendoraAdmin123!', ARGON2_OPTIONS);

    const userRole = await pool.query<{ id: string }>(
      "SELECT id FROM roles WHERE name = 'user'",
    );
    const adminRole = await pool.query<{ id: string }>(
      "SELECT id FROM roles WHERE name = 'admin'",
    );
    if (!userRole.rows[0] || !adminRole.rows[0]) {
      throw new Error('Roles missing. Run migrations first.');
    }

    const demoUserRes = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, role_id, preferred_currency, timezone, date_format)
       VALUES ($1, $2, $3, $4, 'USD', 'UTC', 'YYYY-MM-DD')
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
       RETURNING id`,
      ['demo@spendora.app', demoPasswordHash, 'Alex Rivera', userRole.rows[0].id],
    );

    await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role_id, preferred_currency, timezone, date_format)
       VALUES ($1, $2, $3, $4, 'USD', 'UTC', 'YYYY-MM-DD')
       ON CONFLICT (email) DO NOTHING`,
      ['admin@spendora.app', adminPasswordHash, 'Spendora Operator', adminRole.rows[0].id],
    );

    const demoUserId = demoUserRes.rows[0]?.id;
    if (!demoUserId) {
      return;
    }

    const existingTx = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM transactions WHERE user_id = $1',
      [demoUserId],
    );
    if (Number(existingTx.rows[0]?.count ?? '0') === 0) {
      const cats = await pool.query<{ id: string; name: string; type: string }>(
        'SELECT id, name, type FROM categories WHERE user_id IS NULL',
      );
      const catByName = new Map(cats.rows.map((c) => [c.name, c]));

      const today = new Date();
      const isoDay = (offsetDays: number) => {
        const d = new Date(today);
        d.setUTCDate(d.getUTCDate() - offsetDays);
        return d.toISOString().slice(0, 10);
      };

      const sampleItems = [
        { cat: 'Salary', amount: '4800.00', desc: 'Monthly payroll deposit', daysAgo: 20 },
        { cat: 'Freelance', amount: '650.00', desc: 'UI design consultation', daysAgo: 10 },
        { cat: 'Housing & Rent', amount: '1650.00', desc: 'Apartment rent', daysAgo: 19 },
        { cat: 'Groceries & Dining', amount: '142.85', desc: 'Weekly fresh market groceries', daysAgo: 15 },
        { cat: 'Utilities & Bills', amount: '118.40', desc: 'Electricity and fiber internet', daysAgo: 12 },
        { cat: 'Transportation', amount: '64.20', desc: 'Metro pass & rideshare', daysAgo: 9 },
        { cat: 'Groceries & Dining', amount: '48.90', desc: 'Coffee & dinner with friends', daysAgo: 5 },
        { cat: 'Entertainment', amount: '29.99', desc: 'Streaming and music bundle', daysAgo: 3 },
        { cat: 'Healthcare', amount: '85.00', desc: 'Pharmacy & dental co-pay', daysAgo: 1 },
      ];

      for (const item of sampleItems) {
        const c = catByName.get(item.cat);
        if (!c) continue;
        await pool.query(
          `INSERT INTO transactions (user_id, category_id, type, amount, currency, description, transaction_date)
           VALUES ($1, $2, $3, $4, 'USD', $5, $6)`,
          [demoUserId, c.id, c.type, item.amount, item.desc, isoDay(item.daysAgo)],
        );
      }

      const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
        .toISOString()
        .slice(0, 10);
      const monthEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0))
        .toISOString()
        .slice(0, 10);

      const groceriesCat = catByName.get('Groceries & Dining');
      if (groceriesCat) {
        await pool.query(
          `INSERT INTO budgets (user_id, category_id, amount_limit, currency, period_start, period_end)
           VALUES ($1, $2, '450.00', 'USD', $3, $4)`,
          [demoUserId, groceriesCat.id, monthStart, monthEnd],
        );
      }
      await pool.query(
        `INSERT INTO budgets (user_id, category_id, amount_limit, currency, period_start, period_end)
         VALUES ($1, NULL, '2800.00', 'USD', $2, $3)`,
        [demoUserId, monthStart, monthEnd],
      );
    }

    console.log('Seeded Spendora development data successfully.');
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exitCode = 1;
});
