'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  OctagonAlert,
  PiggyBank,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  formatDisplayDate,
  formatMoney,
  type BudgetDto,
  type CategoryDto,
} from '@spendora/shared';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthContext';
import { usePopup } from '@/components/PopupContext';
import { EmptyState, ErrorState, SkeletonList } from '@/components/StateViews';
import { SpendoraApiError, apiRequest } from '@/lib/api';

export default function BudgetsPage() {
  const { user } = useAuth();
  const { showPopup, confirm } = usePopup();
  const [budgets, setBudgets] = useState<BudgetDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SpendoraApiError | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [categoryId, setCategoryId] = useState<string>('');
  const [amountLimit, setAmountLimit] = useState('');
  const [periodStart, setPeriodStart] = useState(() => {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
  });
  const [periodEnd, setPeriodEnd] = useState(() => {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [budRes, catRes] = await Promise.all([
        apiRequest<{ items: BudgetDto[] }>('/budgets'),
        apiRequest<{ items: CategoryDto[] }>('/categories'),
      ]);
      setBudgets(budRes.items);
      setCategories(catRes.items.filter((c) => c.type === 'expense'));
    } catch (err) {
      setError(
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(500, 'INTERNAL_ERROR', 'Unable to load budgets.'),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void loadData();
    }
  }, [user, loadData]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFormError(null);

    try {
      const res = await apiRequest<{ budget: BudgetDto }>('/budgets', {
        method: 'POST',
        body: {
          categoryId: categoryId || null,
          amountLimit: amountLimit.trim(),
          periodStart,
          periodEnd,
        },
      });
      setAmountLimit('');
      setShowForm(false);
      showPopup({
        type: 'success',
        title: 'Budget created',
        message: `${res.budget.categoryName ?? 'Overall Budget'} limit set to ${formatMoney(res.budget.amountLimit, res.budget.currency)}.`,
      });
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save budget.';
      setFormError(msg);
      showPopup({ type: 'error', title: 'Could not save budget', message: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (budget: BudgetDto) => {
    const accepted = await confirm({
      title: 'Delete Budget?',
      message: `Remove "${budget.categoryName ?? 'Overall Budget'}" (${formatMoney(budget.amountLimit, budget.currency)})?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!accepted) return;

    try {
      await apiRequest(`/budgets/${budget.id}`, { method: 'DELETE' });
      setBudgets((prev) => prev.filter((b) => b.id !== budget.id));
      showPopup({
        type: 'success',
        title: 'Budget deleted',
        message: `${budget.categoryName ?? 'Overall Budget'} removed.`,
      });
    } catch (err) {
      const apiErr =
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(500, 'INTERNAL_ERROR', 'Unable to delete budget.');
      setError(apiErr);
      showPopup({ type: 'error', title: 'Delete failed', message: apiErr.message });
    }
  };

  return (
    <AppShell>
      <div className="page-header">
        <div>
          <h1 className="page-title">Budgets</h1>
          <p className="page-subtitle">
            Set spending limits by category or overall progress
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowForm((v) => !v)}>
          <Plus size={18} aria-hidden="true" />
          {showForm ? 'Close Form' : 'Create Budget'}
        </button>
      </div>

      {showForm ? (
        <section className="card" style={{ marginBottom: '1rem' }} aria-label="Create budget form">
          <form
            onSubmit={(e) => void handleCreate(e)}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '0.85rem',
              alignItems: 'end',
            }}
          >
            {formError ? (
              <div className="badge badge-danger" role="alert" style={{ gridColumn: '1 / -1', borderRadius: 10, padding: '0.6rem' }}>
                {formError}
              </div>
            ) : null}

            <div className="field">
              <label htmlFor="bud-cat" className="field-label">Scope / Category</label>
              <select
                id="bud-cat"
                className="select"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">Overall Monthly Spending</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="bud-limit" className="field-label">
                Limit ({user?.preferredCurrency ?? 'USD'})
              </label>
              <input
                id="bud-limit"
                type="number"
                step="0.01"
                min="0.01"
                className="input mono"
                value={amountLimit}
                onChange={(e) => setAmountLimit(e.target.value)}
                placeholder="500.00"
                required
              />
            </div>

            <div className="field">
              <label htmlFor="bud-start" className="field-label">Period Start</label>
              <input
                id="bud-start"
                type="date"
                className="input"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="bud-end" className="field-label">Period End</label>
              <input
                id="bud-end"
                type="date"
                className="input"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Budget'}
            </button>
          </form>
        </section>
      ) : null}

      {error ? (
        <ErrorState error={error} onRetry={() => void loadData()} />
      ) : loading ? (
        <SkeletonList rows={4} />
      ) : budgets.length === 0 ? (
        <EmptyState
          icon={<PiggyBank size={24} />}
          title="No budgets configured"
          description="Create an overall or category budget to track spending against your target limits."
          action={
            <button type="button" className="btn btn-primary" onClick={() => setShowForm(true)}>
              <Plus size={16} aria-hidden="true" />
              Create First Budget
            </button>
          }
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: '1rem',
          }}
        >
          {budgets.map((b) => (
            <article key={b.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                  <span
                    className="badge badge-primary"
                    style={{
                      padding: '0.55rem',
                      borderRadius: 12,
                      background: b.categoryColor ? `${b.categoryColor}20` : undefined,
                      color: b.categoryColor ?? undefined,
                    }}
                  >
                    <PiggyBank size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <h2 style={{ margin: 0, fontSize: '1.05rem' }}>
                      {b.categoryName ?? 'Overall Budget'}
                    </h2>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      {formatDisplayDate(b.periodStart, user?.dateFormat)} —{' '}
                      {formatDisplayDate(b.periodEnd, user?.dateFormat)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  aria-label={`Delete ${b.categoryName ?? 'Overall'} budget`}
                  onClick={() => void handleDelete(b)}
                >
                  <Trash2 size={16} color="var(--danger)" aria-hidden="true" />
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                <span className="mono" style={{ fontWeight: 800, fontSize: '1.04rem' }}>
                  {formatMoney(b.spentAmount, b.currency)} / {formatMoney(b.amountLimit, b.currency)}
                </span>
                {b.status === 'exceeded' ? (
                  <span className="badge badge-danger">
                    <OctagonAlert size={13} aria-hidden="true" />
                    Exceeded ({b.percentUsed}%)
                  </span>
                ) : b.status === 'warning' ? (
                  <span className="badge badge-warning">
                    <AlertTriangle size={13} aria-hidden="true" />
                    Near Limit ({b.percentUsed}%)
                  </span>
                ) : (
                  <span className="badge badge-income">
                    <CheckCircle2 size={13} aria-hidden="true" />
                    On Track ({b.percentUsed}%)
                  </span>
                )}
              </div>

              <div
                role="progressbar"
                aria-valuenow={b.percentUsed}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${b.categoryName ?? 'Overall'} budget progress`}
                style={{
                  height: 10,
                  borderRadius: 999,
                  background: 'var(--surface-subtle)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.min(100, b.percentUsed)}%`,
                    height: '100%',
                    background:
                      b.status === 'exceeded'
                        ? 'var(--danger)'
                        : b.status === 'warning'
                          ? 'var(--warning)'
                          : 'var(--primary)',
                  }}
                />
              </div>

              <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Remaining:{' '}
                <strong className="mono">{formatMoney(b.remainingAmount, b.currency)}</strong>
              </div>
            </article>
          ))}
        </div>
      )}
    </AppShell>
  );
}
