import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import type { QueryResult, QueryResultRow } from 'pg';
import { createApp } from './createApp.js';
import type { DatabaseClient, DbExecutor } from './lib/db.js';
import { createMemoryCacheAndQueue } from './lib/redis.js';
import { processExportJob } from './worker.js';

/**
 * Lightweight in-memory relational mock implementing the SQL queries used by Spendora routes,
 * allowing deterministic integration & security tests in isolated environments without external services.
 */
function createMockDb(): DatabaseClient {
  const roles = [
    {
      id: 'role-user',
      name: 'user',
      permissions: [
        'transactions:read:own',
        'transactions:write:own',
        'categories:read',
        'categories:write:own',
        'budgets:read:own',
        'budgets:write:own',
        'reports:read:own',
        'reports:export:own',
        'audit:read:own',
      ],
    },
    {
      id: 'role-admin',
      name: 'admin',
      permissions: [
        'transactions:read:own',
        'transactions:write:own',
        'categories:read',
        'categories:write:own',
        'budgets:read:own',
        'budgets:write:own',
        'reports:read:own',
        'reports:export:own',
        'audit:read:own',
        'admin:audit:read',
        'admin:dlq:manage',
        'admin:metrics:read',
      ],
    },
  ];

  const users: Array<{
    id: string;
    email: string;
    password_hash: string | null;
    full_name: string;
    role_id: string;
    google_sub?: string | null;
    status: 'active' | 'disabled';
    preferred_currency: string;
    timezone: string;
    date_format: string;
    created_at: Date;
    updated_at: Date;
  }> = [];

  const sessions: Array<{
    id: string;
    user_id: string;
    token_hash: string;
    csrf_token_hash: string;
    user_agent: string | null;
    ip_address: string | null;
    expires_at: Date;
    revoked_at: Date | null;
    created_at: Date;
  }> = [];

  const categories: Array<{
    id: string;
    user_id: string | null;
    name: string;
    type: 'income' | 'expense';
    color: string;
    icon: string;
    created_at: Date;
  }> = [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      user_id: null,
      name: 'Salary',
      type: 'income',
      color: '#059669',
      icon: 'briefcase',
      created_at: new Date(),
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      user_id: null,
      name: 'Groceries & Dining',
      type: 'expense',
      color: '#EA580C',
      icon: 'utensils',
      created_at: new Date(),
    },
  ];

  const transactions: Array<{
    id: string;
    user_id: string;
    category_id: string;
    type: 'income' | 'expense';
    amount: string;
    currency: string;
    description: string;
    transaction_date: string;
    created_at: Date;
    updated_at: Date;
  }> = [];

  const budgets: Array<{
    id: string;
    user_id: string;
    category_id: string | null;
    amount_limit: string;
    currency: string;
    period_start: string;
    period_end: string;
    created_at: Date;
    updated_at: Date;
  }> = [];

  const idempotencyRecords: Array<{
    user_id: string;
    scope: string;
    idempotency_key: string;
    request_fingerprint: string;
    status_code: number;
    response_body: unknown;
    expires_at: Date;
  }> = [];

  const auditEvents: Array<{
    id: string;
    actor_user_id: string | null;
    action: string;
    resource_type: string;
    resource_id: string | null;
    request_id: string | null;
    metadata: Record<string, unknown>;
    created_at: Date;
  }> = [];

  const exportJobs: Array<{
    id: string;
    user_id: string;
    status: string;
    format: 'csv' | 'json';
    filters: Record<string, unknown>;
    result_payload: string | null;
    error_message: string | null;
    attempts: number;
    created_at: Date;
    updated_at: Date;
  }> = [];

  const savingsChallenges = new Map<
    string,
    {
      user_id: string;
      mode: string;
      base_amount: string;
      daily_increment: string;
      currency: string;
      start_date: string;
      cut_days: number[];
      updated_at: Date;
    }
  >();

  function result<R extends QueryResultRow>(rows: R[]): QueryResult<R> {
    return { rows, command: 'SELECT', rowCount: rows.length, oid: 0, fields: [] };
  }

  async function query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<R>> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'SELECT 1') {
      return result([{ '?column?': 1 }] as unknown as R[]);
    }

    // Sessions join lookup
    if (sql.includes('FROM sessions s INNER JOIN users u')) {
      const tokenHash = params[0] as string;
      const sess = sessions.find(
        (s) => s.token_hash === tokenHash && !s.revoked_at && s.expires_at > new Date(),
      );
      if (!sess) return result([]);
      const user = users.find((u) => u.id === sess.user_id);
      if (!user) return result([]);
      const role = roles.find((r) => r.id === user.role_id)!;
      return result([
        {
          session_id: sess.id,
          csrf_token_hash: sess.csrf_token_hash,
          user_id: user.id,
          email: user.email,
          full_name: user.full_name,
          role_name: role.name,
          permissions: role.permissions,
          status: user.status,
          preferred_currency: user.preferred_currency,
          timezone: user.timezone,
          date_format: user.date_format,
          user_created_at: user.created_at,
          user_updated_at: user.updated_at,
        },
      ] as unknown as R[]);
    }

    if (sql.startsWith('SELECT id FROM users WHERE email = $1')) {
      const found = users.filter((u) => u.email === params[0]);
      return result(found.map((u) => ({ id: u.id })) as unknown as R[]);
    }

    if (sql.startsWith("SELECT id FROM roles WHERE name = 'user'")) {
      return result([{ id: 'role-user' }] as unknown as R[]);
    }

    if (sql.startsWith('INSERT INTO users')) {
      const id = crypto.randomUUID();
      const now = new Date();
      const isGoogle = sql.includes("'google'");
      users.push({
        id,
        email: params[0] as string,
        password_hash: isGoogle ? null : (params[1] as string),
        full_name: isGoogle ? (params[1] as string) : (params[2] as string),
        role_id: isGoogle ? (params[2] as string) : (params[3] as string),
        google_sub: isGoogle ? (params[3] as string) : null,
        status: 'active',
        preferred_currency: isGoogle ? 'USD' : ((params[4] as string) || 'USD'),
        timezone: isGoogle ? 'UTC' : ((params[5] as string) || 'UTC'),
        date_format: 'YYYY-MM-DD',
        created_at: now,
        updated_at: now,
      });
      return result([{ id }] as unknown as R[]);
    }

    if (sql.includes('WHERE u.google_sub = $1 OR u.email = $2')) {
      const user = users.find((u) => u.google_sub === params[0] || u.email === params[1]);
      if (!user) return result([]);
      const role = roles.find((r) => r.id === user.role_id)!;
      return result([{ ...user, role_name: role.name, permissions: role.permissions }] as unknown as R[]);
    }

    if (sql.includes('FROM users u INNER JOIN roles r ON r.id = u.role_id WHERE u.id = $1') ||
        sql.includes('FROM users u INNER JOIN roles r ON r.id = u.role_id WHERE u.email = $1')) {
      const byId = sql.includes('WHERE u.id = $1');
      const user = users.find((u) => (byId ? u.id === params[0] : u.email === params[0]));
      if (!user) return result([]);
      const role = roles.find((r) => r.id === user.role_id)!;
      return result([
        {
          ...user,
          role_name: role.name,
          permissions: role.permissions,
        },
      ] as unknown as R[]);
    }

    if (sql.startsWith('INSERT INTO sessions')) {
      const id = crypto.randomUUID();
      sessions.push({
        id,
        user_id: params[0] as string,
        token_hash: params[1] as string,
        csrf_token_hash: params[2] as string,
        user_agent: (params[3] as string | null) ?? null,
        ip_address: (params[4] as string | null) ?? null,
        expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        revoked_at: null,
        created_at: new Date(),
      });
      return result([{ id }] as unknown as R[]);
    }

    if (sql.startsWith('UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2')) {
      const sess = sessions.find((s) => s.id === params[0] && s.user_id === params[1]);
      if (!sess) return result([]);
      sess.revoked_at = new Date();
      return result([{ id: sess.id }] as unknown as R[]);
    }

    if (sql.startsWith('INSERT INTO audit_events')) {
      auditEvents.push({
        id: crypto.randomUUID(),
        actor_user_id: (params[0] as string | null) ?? null,
        action: params[1] as string,
        resource_type: params[2] as string,
        resource_id: (params[3] as string | null) ?? null,
        request_id: (params[4] as string | null) ?? null,
        metadata: JSON.parse((params[5] as string) || '{}') as Record<string, unknown>,
        created_at: new Date(),
      });
      return result([]);
    }

    if (sql.includes('FROM audit_events WHERE actor_user_id = $1')) {
      return result(
        auditEvents.filter((a) => a.actor_user_id === params[0]) as unknown as R[],
      );
    }

    if (sql.includes('FROM categories WHERE user_id IS NULL OR user_id = $1')) {
      return result(
        categories.filter((c) => c.user_id === null || c.user_id === params[0]) as unknown as R[],
      );
    }

    if (sql.includes('FROM categories WHERE id = $1 AND (user_id IS NULL OR user_id = $2)')) {
      const cat = categories.find(
        (c) => c.id === params[0] && (c.user_id === null || c.user_id === params[1]),
      );
      return result(cat ? ([cat] as unknown as R[]) : []);
    }

    if (sql.startsWith('SELECT request_fingerprint, status_code, response_body FROM idempotency_records')) {
      const rec = idempotencyRecords.find(
        (r) =>
          r.user_id === params[0] &&
          r.scope === params[1] &&
          r.idempotency_key === params[2] &&
          r.expires_at > new Date(),
      );
      return result(rec ? ([rec] as unknown as R[]) : []);
    }

    if (sql.startsWith('INSERT INTO idempotency_records')) {
      idempotencyRecords.push({
        user_id: params[0] as string,
        scope: params[1] as string,
        idempotency_key: params[2] as string,
        request_fingerprint: params[3] as string,
        status_code: params[4] as number,
        response_body: JSON.parse(params[5] as string) as unknown,
        expires_at: new Date(Date.now() + 24 * 3600 * 1000),
      });
      return result([]);
    }

    if (sql.startsWith('INSERT INTO transactions')) {
      const id = crypto.randomUUID();
      const now = new Date();
      const item = {
        id,
        user_id: params[0] as string,
        category_id: params[1] as string,
        type: params[2] as 'income' | 'expense',
        amount: Number(params[3]).toFixed(2),
        currency: params[4] as string,
        description: params[5] as string,
        transaction_date: params[6] as string,
        created_at: now,
        updated_at: now,
      };
      transactions.push(item);
      return result([
        {
          ...item,
          category_name: params[7],
          category_color: params[8],
          category_icon: params[9],
        },
      ] as unknown as R[]);
    }

    if (sql.includes('FROM transactions t INNER JOIN categories c ON c.id = t.category_id WHERE t.id = $1 AND t.user_id = $2')) {
      const tx = transactions.find((t) => t.id === params[0] && t.user_id === params[1]);
      if (!tx) return result([]);
      const cat = categories.find((c) => c.id === tx.category_id)!;
      return result([
        {
          ...tx,
          category_name: cat.name,
          category_color: cat.color,
          category_icon: cat.icon,
        },
      ] as unknown as R[]);
    }

    if (sql.includes('GROUP BY c.id, c.name, c.color, t.type')) {
      const userId = params[0] as string;
      const dateFrom = params[1] as string;
      const dateTo = params[2] as string;
      const grouped = new Map<
        string,
        { category_id: string; category_name: string; category_color: string; type: 'income' | 'expense'; sum: number; count: number }
      >();
      for (const t of transactions) {
        if (t.user_id !== userId || t.transaction_date < dateFrom || t.transaction_date > dateTo) continue;
        const cat = categories.find((c) => c.id === t.category_id)!;
        const key = `${cat.id}:${t.type}`;
        const prev = grouped.get(key) ?? {
          category_id: cat.id,
          category_name: cat.name,
          category_color: cat.color,
          type: t.type,
          sum: 0,
          count: 0,
        };
        prev.sum += Number(t.amount);
        prev.count += 1;
        grouped.set(key, prev);
      }
      return result(
        [...grouped.values()].map((g) => ({
          category_id: g.category_id,
          category_name: g.category_name,
          category_color: g.category_color,
          type: g.type,
          total_amount: g.sum.toFixed(2),
          tx_count: String(g.count),
        })) as unknown as R[],
      );
    }

    if (sql.includes('FROM transactions t INNER JOIN categories c ON c.id = t.category_id WHERE t.user_id = $1')) {
      const userId = params[0] as string;
      const rows = transactions
        .filter((t) => t.user_id === userId)
        .sort((a, b) =>
          b.transaction_date.localeCompare(a.transaction_date) || b.id.localeCompare(a.id),
        )
        .map((t) => {
          const cat = categories.find((c) => c.id === t.category_id)!;
          return {
            ...t,
            category_name: cat.name,
            category_color: cat.color,
            category_icon: cat.icon,
          };
        });
      return result(rows as unknown as R[]);
    }

    if (sql.startsWith('DELETE FROM transactions WHERE id = $1 AND user_id = $2')) {
      const idx = transactions.findIndex((t) => t.id === params[0] && t.user_id === params[1]);
      if (idx === -1) return result([]);
      const [removed] = transactions.splice(idx, 1);
      return result([{ id: removed!.id }] as unknown as R[]);
    }

    if (sql.includes('COALESCE(SUM(CASE WHEN type = \'income\' THEN amount ELSE 0 END), 0)::text AS income_total')) {
      const userId = params[0] as string;
      const dateFrom = params[1] as string;
      const dateTo = params[2] as string;
      const matching = transactions.filter(
        (t) => t.user_id === userId && t.transaction_date >= dateFrom && t.transaction_date <= dateTo,
      );
      if (sql.includes('GROUP BY transaction_date')) {
        return result([] as unknown as R[]);
      }
      const income = matching
        .filter((t) => t.type === 'income')
        .reduce((acc, t) => acc + Number(t.amount), 0);
      const expense = matching
        .filter((t) => t.type === 'expense')
        .reduce((acc, t) => acc + Number(t.amount), 0);
      return result([
        {
          income_total: income.toFixed(2),
          expense_total: expense.toFixed(2),
          tx_count: String(matching.length),
        },
      ] as unknown as R[]);
    }

    if (sql.includes('GROUP BY c.id, c.name, c.color, t.type')) {
      return result([] as unknown as R[]);
    }

    if (sql.includes('FROM budgets b LEFT JOIN transactions t')) {
      return result([] as unknown as R[]);
    }

    if (sql.startsWith('INSERT INTO budgets')) {
      const id = crypto.randomUUID();
      budgets.push({
        id,
        user_id: params[0] as string,
        category_id: (params[1] as string | null) ?? null,
        amount_limit: Number(params[2]).toFixed(2),
        currency: params[3] as string,
        period_start: params[4] as string,
        period_end: params[5] as string,
        created_at: new Date(),
        updated_at: new Date(),
      });
      return result([{ id }] as unknown as R[]);
    }

    if (sql.includes('FROM budgets b LEFT JOIN categories c ON c.id = b.category_id')) {
      const isSingle = sql.includes('WHERE b.id = $1');
      const matching = budgets.filter((b) => (isSingle ? b.id === params[0] : b.user_id === params[0]));
      return result(
        matching.map((b) => {
          const cat = b.category_id ? categories.find((c) => c.id === b.category_id) : null;
          const spent = transactions
            .filter(
              (t) =>
                t.user_id === b.user_id &&
                t.type === 'expense' &&
                t.transaction_date >= b.period_start &&
                t.transaction_date <= b.period_end &&
                (!b.category_id || t.category_id === b.category_id),
            )
            .reduce((acc, t) => acc + Number(t.amount), 0);
          return {
            ...b,
            category_name: cat?.name ?? null,
            category_color: cat?.color ?? null,
            spent_amount: spent.toFixed(2),
          };
        }) as unknown as R[],
      );
    }

    if (sql.startsWith('INSERT INTO export_jobs')) {
      const id = crypto.randomUUID();
      const job = {
        id,
        user_id: params[0] as string,
        status: 'queued',
        format: params[1] as 'csv' | 'json',
        filters: JSON.parse(params[2] as string) as Record<string, unknown>,
        result_payload: null,
        error_message: null,
        attempts: 0,
        created_at: new Date(),
        updated_at: new Date(),
      };
      exportJobs.push(job);
      return result([job] as unknown as R[]);
    }

    if (sql.startsWith("UPDATE export_jobs SET status = 'processing'")) {
      const job = exportJobs.find(
        (j) =>
          j.id === params[0] &&
          j.user_id === params[1] &&
          (j.status === 'queued' || j.status === 'failed'),
      );
      if (!job) return result([]);
      job.status = 'processing';
      job.attempts += 1;
      return result([job] as unknown as R[]);
    }

    if (sql.startsWith("UPDATE export_jobs SET status = 'completed'")) {
      const job = exportJobs.find((j) => j.id === params[1]);
      if (job) {
        job.status = 'completed';
        job.result_payload = params[0] as string;
      }
      return result([]);
    }

    if (sql.includes('FROM export_jobs WHERE id = $1 AND user_id = $2')) {
      const job = exportJobs.find((j) => j.id === params[0] && j.user_id === params[1]);
      return result(job ? ([job] as unknown as R[]) : []);
    }

    if (sql.includes('FROM savings_challenges WHERE user_id = $1')) {
      const row = savingsChallenges.get(params[0] as string);
      return result(row ? ([row] as unknown as R[]) : []);
    }

    if (sql.startsWith('INSERT INTO savings_challenges')) {
      const rec = {
        user_id: params[0] as string,
        mode: params[1] as string,
        base_amount: params[2] as string,
        daily_increment: params[3] as string,
        currency: params[4] as string,
        start_date: params[5] as string,
        cut_days: JSON.parse(params[6] as string) as number[],
        updated_at: new Date(),
      };
      savingsChallenges.set(rec.user_id, rec);
      return result([rec] as unknown as R[]);
    }

    return result([]);
  }

  return {
    query,
    async withTransaction<T>(fn: (client: DbExecutor) => Promise<T>): Promise<T> {
      return fn({ query });
    },
    async ping(): Promise<boolean> {
      return true;
    },
    async close(): Promise<void> {
      return;
    },
  };
}

function extractCookies(setCookieHeader: string[] | undefined): {
  cookieHeader: string;
  csrfToken: string;
} {
  const list = setCookieHeader ?? [];
  const pairs: string[] = [];
  let csrfToken = '';
  for (const raw of list) {
    const kv = raw.split(';')[0] ?? '';
    pairs.push(kv);
    if (kv.startsWith('spendora_csrf=')) {
      csrfToken = decodeURIComponent(kv.slice('spendora_csrf='.length));
    }
  }
  return { cookieHeader: pairs.join('; '), csrfToken };
}

test('Spendora API end-to-end auth, CSRF, ownership isolation, idempotency, budgets & export worker', async () => {
  const db = createMockDb();
  const cache = createMemoryCacheAndQueue();
  const app = createApp({ db, cache });

  // 1. Health check
  const health = await request(app).get('/health/ready');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ready');

  // 2. Register User A
  const regA = await request(app).post('/api/v1/auth/register').send({
    email: 'alice@spendora.app',
    password: 'StrongPassword123',
    fullName: 'Alice',
  });
  assert.equal(regA.status, 201);
  assert.equal(regA.body.user.email, 'alice@spendora.app');
  const rawSetCookies = regA.headers['set-cookie'] as unknown as string[];
  assert.ok(rawSetCookies.some((c) => c.includes('HttpOnly')));
  const authA = extractCookies(rawSetCookies);

  // 3. CSRF protection rejects state-changing request without X-CSRF-Token
  const noCsrf = await request(app)
    .post('/api/v1/transactions')
    .set('Cookie', authA.cookieHeader)
    .send({
      categoryId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      type: 'expense',
      amount: '25.50',
      transactionDate: '2026-12-26',
      description: 'Coffee',
    });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.body.error.code, 'CSRF_INVALID');

  // 4. Create transaction with Idempotency-Key and verify replay & conflict
  const txPayload = {
    categoryId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    type: 'expense',
    amount: '25.50',
    transactionDate: '2026-12-26',
    description: 'Coffee & Pastry',
  };
  const create1 = await request(app)
    .post('/api/v1/transactions')
    .set('Cookie', authA.cookieHeader)
    .set('X-CSRF-Token', authA.csrfToken)
    .set('Idempotency-Key', 'tx-key-0001')
    .send(txPayload);
  assert.equal(create1.status, 201);
  const txId = create1.body.transaction.id as string;

  const replay = await request(app)
    .post('/api/v1/transactions')
    .set('Cookie', authA.cookieHeader)
    .set('X-CSRF-Token', authA.csrfToken)
    .set('Idempotency-Key', 'tx-key-0001')
    .send(txPayload);
  assert.equal(replay.status, 201);
  assert.equal(replay.body.transaction.id, txId);

  const conflict = await request(app)
    .post('/api/v1/transactions')
    .set('Cookie', authA.cookieHeader)
    .set('X-CSRF-Token', authA.csrfToken)
    .set('Idempotency-Key', 'tx-key-0001')
    .send({ ...txPayload, amount: '99.00' });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

  // 5. Register User B and verify resource ownership isolation + RBAC enforcement
  const regB = await request(app).post('/api/v1/auth/register').send({
    email: 'bob@spendora.app',
    password: 'StrongPassword123',
    fullName: 'Bob',
  });
  assert.equal(regB.status, 201);
  const authB = extractCookies(regB.headers['set-cookie'] as unknown as string[]);

  const bobReadsAliceTx = await request(app)
    .get(`/api/v1/transactions/${txId}`)
    .set('Cookie', authB.cookieHeader);
  assert.equal(bobReadsAliceTx.status, 404);

  const bobDeletesAliceTx = await request(app)
    .delete(`/api/v1/transactions/${txId}`)
    .set('Cookie', authB.cookieHeader)
    .set('X-CSRF-Token', authB.csrfToken);
  assert.equal(bobDeletesAliceTx.status, 404);

  // Standard user cannot access admin endpoints (RBAC)
  const adminDenied = await request(app)
    .get('/api/v1/admin/dlq')
    .set('Cookie', authA.cookieHeader);
  assert.equal(adminDenied.status, 403);
  assert.equal(adminDenied.body.error.code, 'FORBIDDEN');

  // 6. Dashboard summary & budget calculation
  const budgetRes = await request(app)
    .post('/api/v1/budgets')
    .set('Cookie', authA.cookieHeader)
    .set('X-CSRF-Token', authA.csrfToken)
    .send({
      categoryId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      amountLimit: '30.00',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
    });
  assert.equal(budgetRes.status, 201);
  assert.equal(budgetRes.body.budget.spentAmount, '25.50');
  assert.equal(budgetRes.body.budget.status, 'warning'); // 85% used

  const dash = await request(app)
    .get('/api/v1/dashboard/summary?dateFrom=2026-12-01&dateTo=2026-12-31')
    .set('Cookie', authA.cookieHeader);
  assert.equal(dash.status, 200);
  assert.equal(dash.body.totals.expense, '25.50');

  // 7. Export job queuing & background worker processing
  const exportReq = await request(app)
    .post('/api/v1/reports/export')
    .set('Cookie', authA.cookieHeader)
    .set('X-CSRF-Token', authA.csrfToken)
    .send({ format: 'csv' });
  assert.equal(exportReq.status, 202);
  const jobId = exportReq.body.job.id as string;

  const queuedRaw = await cache.dequeueJob('spendora:exports:queue');
  assert.ok(queuedRaw);
  const outcome = await processExportJob(db, cache, JSON.parse(queuedRaw));
  assert.equal(outcome, 'completed');

  const downloadRes = await request(app)
    .get(`/api/v1/reports/export/${jobId}?download=true`)
    .set('Cookie', authA.cookieHeader);
  assert.equal(downloadRes.status, 200);
  assert.match(downloadRes.text, /Coffee & Pastry/);

  // 8. 1-Year Daily Savings Challenge persistence
  const savDefault = await request(app)
    .get('/api/v1/savings-challenge')
    .set('Cookie', authA.cookieHeader);
  assert.equal(savDefault.status, 200);
  assert.equal(savDefault.body.challenge.mode, 'progressive');
  assert.equal(savDefault.body.challenge.currency, 'INR');

  const savUpdate = await request(app)
    .put('/api/v1/savings-challenge')
    .set('Cookie', authA.cookieHeader)
    .set('X-CSRF-Token', authA.csrfToken)
    .send({
      mode: 'progressive',
      baseAmount: 1,
      dailyIncrement: 1,
      currency: 'INR',
      startDate: '2026-12-26',
      cutDays: [1, 2, 10],
    });
  assert.equal(savUpdate.status, 200);
  assert.deepEqual(savUpdate.body.challenge.cutDays, [1, 2, 10]);

  // 9. Google OAuth callback & post-sign-in summary email delivery hook
  const sentEmails: Array<{ email: string; authMethod: string }> = [];
  const googleApp = createApp({
    db,
    cache,
    emailService: {
      isConfigured: () => true,
      async sendPostSignInSummary(input) {
        sentEmails.push({ email: input.user.email, authMethod: input.authMethod });
        return 'sent';
      },
    },
    googleProfileResolver: async () => ({
      sub: 'google-sub-12345',
      email: 'googleuser@spendora.app',
      email_verified: true,
      name: 'Google Tester',
    }),
  });

  const oauthCallback = await request(googleApp)
    .get('/api/v1/auth/google/callback?code=demo-code&state=state-123')
    .set('Cookie', 'spendora_oauth_state=state-123');
  assert.equal(oauthCallback.status, 302);
  assert.match(oauthCallback.headers.location ?? '', /\/dashboard\?signin=google$/);
  const googleCookies = extractCookies(oauthCallback.headers['set-cookie'] as unknown as string[]);

  const meRes = await request(googleApp)
    .get('/api/v1/auth/me')
    .set('Cookie', googleCookies.cookieHeader);
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.user.email, 'googleuser@spendora.app');
  assert.ok(sentEmails.some((e) => e.email === 'googleuser@spendora.app' && e.authMethod === 'google'));
});
