'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownRight,
  ArrowUpRight,
  CreditCard,
  MoreVertical,
  Plus,
  RefreshCw,
  Target,
  Wallet,
} from 'lucide-react';
import {
  formatDisplayDate,
  formatMoney,
  type BudgetDto,
  type CategoryDto,
  type DashboardSummaryDto,
  type PaginatedResponse,
  type TransactionDto,
} from '@spendora/shared';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthContext';
import { DonutChart } from '@/components/DonutChart';
import { usePopup } from '@/components/PopupContext';
import { EmptyState, ErrorState, SkeletonKpiGrid, SkeletonList } from '@/components/StateViews';
import { TransactionModal } from '@/components/TransactionModal';
import { SpendoraApiError, apiRequest } from '@/lib/api';

function getMonthBounds(): { dateFrom: string; dateTo: string } {
  const now = new Date();
  return {
    dateFrom: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10),
    dateTo: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
      .toISOString()
      .slice(0, 10),
  };
}

function getLastNDays(days: number): { dateFrom: string; dateTo: string } {
  const end = new Date();
  const start = new Date();
  start.setUTCDate(end.getUTCDate() - days);
  return {
    dateFrom: start.toISOString().slice(0, 10),
    dateTo: end.toISOString().slice(0, 10),
  };
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { showPopup } = usePopup();
  const initialRange = useMemo(() => getMonthBounds(), []);
  const [preset, setPreset] = useState<'month' | '30d' | '90d' | 'custom'>('month');
  const [dateFrom, setDateFrom] = useState(initialRange.dateFrom);
  const [dateTo, setDateTo] = useState(initialRange.dateTo);

  const [summary, setSummary] = useState<DashboardSummaryDto | null>(null);
  const [recentTx, setRecentTx] = useState<TransactionDto[]>([]);
  const [budgets, setBudgets] = useState<BudgetDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SpendoraApiError | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, txRes, budRes, catRes] = await Promise.all([
        apiRequest<DashboardSummaryDto>(
          `/dashboard/summary?dateFrom=${dateFrom}&dateTo=${dateTo}`,
        ),
        apiRequest<PaginatedResponse<TransactionDto>>(
          `/transactions?limit=5&dateFrom=${dateFrom}&dateTo=${dateTo}`,
        ),
        apiRequest<{ items: BudgetDto[] }>('/budgets'),
        apiRequest<{ items: CategoryDto[] }>('/categories'),
      ]);
      setSummary(sumRes);
      setRecentTx(txRes.items);
      setBudgets(budRes.items);
      setCategories(catRes.items);
    } catch (err) {
      setError(
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(500, 'INTERNAL_ERROR', 'Unable to load dashboard.'),
      );
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    if (user) {
      void loadDashboard();
    }
  }, [user, loadDashboard]);

  useEffect(() => {
    if (typeof window === 'undefined' || !user) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('signin') === 'google') {
      showPopup({
        type: 'success',
        title: `Welcome, ${user.fullName}!`,
        message: `Signed in with Google. Account summary sent to ${user.email}.`,
      });
      window.history.replaceState({}, '', '/dashboard');
    }
  }, [user, showPopup]);

  const handlePresetChange = (next: 'month' | '30d' | '90d' | 'custom') => {
    setPreset(next);
    if (next === 'month') {
      const r = getMonthBounds();
      setDateFrom(r.dateFrom);
      setDateTo(r.dateTo);
    } else if (next === '30d') {
      const r = getLastNDays(30);
      setDateFrom(r.dateFrom);
      setDateTo(r.dateTo);
    } else if (next === '90d') {
      const r = getLastNDays(90);
      setDateFrom(r.dateFrom);
      setDateTo(r.dateTo);
    }
  };

  const currency = summary?.currency ?? user?.preferredCurrency ?? 'USD';
  const expenseCategories = useMemo(
    () => (summary?.categoryBreakdown ?? []).filter((c) => c.type === 'expense'),
    [summary],
  );

  const maxTrendValue = useMemo(() => {
    const points = summary?.trends ?? [];
    let max = 1;
    for (const p of points) {
      max = Math.max(max, Number(p.income), Number(p.expense));
    }
    return max;
  }, [summary]);

  const totalBudgetLimit = useMemo(
    () => budgets.reduce((s, b) => s + Number(b.amountLimit), 0),
    [budgets],
  );
  const totalBudgetSpent = useMemo(
    () => budgets.reduce((s, b) => s + Number(b.spentAmount), 0),
    [budgets],
  );
  const budgetPct =
    totalBudgetLimit > 0 ? Math.round((totalBudgetSpent / totalBudgetLimit) * 100) : 0;

  return (
    <AppShell onQuickAdd={() => setModalOpen(true)}>
      {/* Greeting & Quick Action */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Hello, {user?.fullName ?? 'there'} 👋</h1>
          <p className="page-subtitle">Your finances, simplified and under control.</p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
          <select
            aria-label="Select date preset"
            className="select"
            style={{ width: 'auto', minWidth: 148 }}
            value={preset}
            onChange={(e) =>
              handlePresetChange(e.target.value as 'month' | '30d' | '90d' | 'custom')
            }
          >
            <option value="month">This Month</option>
            <option value="30d">Last 30 Days</option>
            <option value="90d">Last 90 Days</option>
            <option value="custom">Custom Range</option>
          </select>
          <button type="button" className="btn btn-primary" onClick={() => setModalOpen(true)}>
            <Plus size={18} aria-hidden="true" />
            Add Transaction
          </button>
        </div>
      </div>

      {preset === 'custom' ? (
        <section
          className="card"
          aria-label="Custom date range filter"
          style={{
            marginBottom: '1rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            gap: '0.75rem',
          }}
        >
          <div className="field" style={{ minWidth: 155 }}>
            <label htmlFor="dash-from" className="field-label">From</label>
            <input
              id="dash-from"
              type="date"
              className="input"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>
          <div className="field" style={{ minWidth: 155 }}>
            <label htmlFor="dash-to" className="field-label">To</label>
            <input
              id="dash-to"
              type="date"
              className="input"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>
        </section>
      ) : null}

      {error ? (
        <ErrorState error={error} onRetry={() => void loadDashboard()} />
      ) : loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <SkeletonKpiGrid />
          <SkeletonList rows={5} />
        </div>
      ) : summary && summary.totals.transactionCount === 0 ? (
        <EmptyState
          icon={<Wallet size={24} />}
          title="No transactions in this period yet"
          description="Record your first income or expense to see your Spendora balance, spending breakdown, and finance statistics."
          action={
            <button type="button" className="btn btn-primary" onClick={() => setModalOpen(true)}>
              <Plus size={16} aria-hidden="true" />
              Add First Transaction
            </button>
          }
        />
      ) : summary ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
          {/* Top Grid: 2x2 KPI Cards (Left) + Spending Breakdown Pie Card (Right) */}
          <div className="grid-fintrack-top">
            <section className="grid-2x2" aria-label="Key financial metrics">
              {/* Total Balance / Net */}
              <article className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="kpi-icon-box">
                    <Wallet size={20} aria-hidden="true" />
                  </span>
                  <Link href="/transactions" aria-label="View transactions">
                    <MoreVertical size={17} color="var(--text-muted)" />
                  </Link>
                </div>
                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Net Balance
                  </div>
                  <div className="mono" style={{ fontSize: '1.58rem', fontWeight: 800, marginTop: 2 }}>
                    {formatMoney(summary.totals.net, currency)}
                  </div>
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--income)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <ArrowUpRight size={14} aria-hidden="true" />
                  <span>{summary.totals.transactionCount} transactions in period</span>
                </div>
              </article>

              {/* Monthly Expenses */}
              <article className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="kpi-icon-box">
                    <CreditCard size={20} aria-hidden="true" />
                  </span>
                  <Link href="/transactions?type=expense" aria-label="View expenses">
                    <MoreVertical size={17} color="var(--text-muted)" />
                  </Link>
                </div>
                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Period Expenses
                  </div>
                  <div className="mono" style={{ fontSize: '1.58rem', fontWeight: 800, marginTop: 2 }}>
                    {formatMoney(summary.totals.expense, currency)}
                  </div>
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--expense)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <ArrowDownRight size={14} aria-hidden="true" />
                  <span>{expenseCategories.length} active expense categories</span>
                </div>
              </article>

              {/* Total Income */}
              <article className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="kpi-icon-box">
                    <Target size={20} aria-hidden="true" />
                  </span>
                  <Link href="/reports" aria-label="View income reports">
                    <MoreVertical size={17} color="var(--text-muted)" />
                  </Link>
                </div>
                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Total Income
                  </div>
                  <div className="mono" style={{ fontSize: '1.58rem', fontWeight: 800, marginTop: 2 }}>
                    {formatMoney(summary.totals.income, currency)}
                  </div>
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--income)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <ArrowUpRight size={14} aria-hidden="true" />
                  <span>Recorded inflows</span>
                </div>
              </article>

              {/* Budget Limit / Usage */}
              <article className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.85rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="kpi-icon-box">
                    <RefreshCw size={20} aria-hidden="true" />
                  </span>
                  <Link href="/budgets" aria-label="Manage budgets">
                    <MoreVertical size={17} color="var(--text-muted)" />
                  </Link>
                </div>
                <div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Budget Target
                  </div>
                  <div className="mono" style={{ fontSize: '1.58rem', fontWeight: 800, marginTop: 2 }}>
                    {totalBudgetLimit > 0
                      ? formatMoney(String(totalBudgetLimit), currency)
                      : 'No Budget'}
                  </div>
                </div>
                <div
                  style={{
                    fontSize: '0.8rem',
                    color:
                      summary.budgetHealth.exceededCount > 0 ? 'var(--danger)' : 'var(--text-muted)',
                    fontWeight: 600,
                  }}
                >
                  {budgets.length > 0
                    ? `${budgetPct}% used · ${summary.budgetHealth.activeCount} active`
                    : 'Set a limit in Budgeting'}
                </div>
              </article>
            </section>

            {/* Right: Spending Breakdown Pie Chart */}
            <section className="card" aria-labelledby="breakdown-heading">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <h2 id="breakdown-heading" style={{ margin: 0, fontSize: '1.1rem' }}>
                  Spending Breakdown
                </h2>
                <Link href="/reports" style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--primary)' }}>
                  Details
                </Link>
              </div>
              <DonutChart
                items={expenseCategories}
                totalAmount={summary.totals.expense}
                currency={currency}
                centerLabel="Total Spent"
              />
            </section>
          </div>

          {/* Bottom Row: Finance Statistics (Left) + Recent Transactions (Right) */}
          <div className="grid-2">
            <section className="card" aria-labelledby="trend-heading">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <h2 id="trend-heading" style={{ margin: 0, fontSize: '1.1rem' }}>
                    Finance Statistics
                  </h2>
                  <div style={{ display: 'flex', gap: '0.9rem', fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 4 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#0b74ff' }} />
                      Income
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#bfdbfe' }} />
                      Expense
                    </span>
                  </div>
                </div>
                <span className="badge badge-neutral">
                  {preset === 'month' ? 'This Month' : preset === '30d' ? 'Last 30 Days' : preset === '90d' ? 'Last 90 Days' : 'Custom'}
                </span>
              </div>

              <figure style={{ margin: '0.75rem 0 0' }}>
                <svg
                  viewBox="0 0 460 190"
                  role="img"
                  aria-label="Mirrored pill bar chart showing income upward and expenses downward"
                  style={{ width: '100%', height: 195, display: 'block' }}
                >
                  <line x1="12" y1="95" x2="448" y2="95" stroke="var(--border)" strokeWidth="1" />
                  {summary.trends.slice(-12).map((pt, idx, arr) => {
                    const slotWidth = 420 / Math.max(1, arr.length);
                    const barW = Math.max(10, Math.min(20, slotWidth * 0.52));
                    const x = 20 + idx * slotWidth + (slotWidth - barW) / 2;
                    const incH = Math.max(4, (Number(pt.income) / maxTrendValue) * 78);
                    const expH = Math.max(4, (Number(pt.expense) / maxTrendValue) * 78);
                    return (
                      <g key={pt.date}>
                        {/* Upward Income pill */}
                        <rect
                          x={x}
                          y={95 - incH}
                          width={barW}
                          height={incH}
                          rx={5}
                          fill="#0b74ff"
                        >
                          <title>{`${pt.date} Income: ${formatMoney(pt.income, currency)}`}</title>
                        </rect>
                        {/* Downward Expense pill */}
                        <rect
                          x={x}
                          y={97}
                          width={barW}
                          height={expH}
                          rx={5}
                          fill="#bfdbfe"
                        >
                          <title>{`${pt.date} Expense: ${formatMoney(pt.expense, currency)}`}</title>
                        </rect>
                        <text
                          x={x + barW / 2}
                          y={184}
                          textAnchor="middle"
                          fontSize="9"
                          fill="var(--text-muted)"
                        >
                          {pt.date.slice(5)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                <figcaption style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 4 }}>
                  Upper bars show income; lower bars show expenses by active date.
                </figcaption>
              </figure>
            </section>

            <section className="card" aria-labelledby="recent-tx-heading">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <h2 id="recent-tx-heading" style={{ margin: 0, fontSize: '1.1rem' }}>
                  Recent Transactions
                </h2>
                <Link href="/transactions" style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--primary)' }}>
                  View all
                </Link>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                      <th style={{ textAlign: 'right' }}>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentTx.map((tx) => (
                      <tr key={tx.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                            <span
                              aria-hidden="true"
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: '50%',
                                background: `${tx.categoryColor}20`,
                                color: tx.categoryColor,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 800,
                                fontSize: '0.78rem',
                                flexShrink: 0,
                              }}
                            >
                              {tx.categoryName.slice(0, 1).toUpperCase()}
                            </span>
                            <div>
                              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                                {tx.description || tx.categoryName}
                              </div>
                              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                                {tx.categoryName}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td
                          className="mono"
                          style={{
                            textAlign: 'right',
                            fontWeight: 700,
                            color: tx.type === 'income' ? 'var(--income)' : 'var(--text)',
                          }}
                        >
                          {tx.type === 'income' ? '+' : ''}
                          {formatMoney(tx.amount, tx.currency)}
                        </td>
                        <td
                          className="mono"
                          style={{ textAlign: 'right', fontSize: '0.82rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}
                        >
                          {formatDisplayDate(tx.transactionDate, user?.dateFormat)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      ) : null}

      <TransactionModal
        open={modalOpen}
        categories={categories}
        defaultCurrency={user?.preferredCurrency ?? 'USD'}
        onClose={() => setModalOpen(false)}
        onCategoryCreated={(cat) => setCategories((prev) => [...prev, cat])}
        onSaved={() => void loadDashboard()}
      />
    </AppShell>
  );
}
