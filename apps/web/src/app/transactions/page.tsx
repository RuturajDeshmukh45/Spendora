'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Edit2,
  ListOrdered,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  formatDisplayDate,
  formatMoney,
  type CategoryDto,
  type PaginatedResponse,
  type TransactionDto,
  type TransactionType,
} from '@spendora/shared';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthContext';
import { usePopup } from '@/components/PopupContext';
import { EmptyState, ErrorState, SkeletonList } from '@/components/StateViews';
import { TransactionModal } from '@/components/TransactionModal';
import { SpendoraApiError, apiRequest } from '@/lib/api';

export default function TransactionsPage() {
  const { user } = useAuth();
  const { showPopup, confirm } = usePopup();
  const [items, setItems] = useState<TransactionDto[]>([]);
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [totalCount, setTotalCount] = useState<number | undefined>(undefined);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [filterType, setFilterType] = useState<'' | TransactionType>('');
  const [filterCategoryId, setFilterCategoryId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<SpendoraApiError | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<TransactionDto | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // Pick up ?q= from Ctrl+K quick search
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q');
    if (q) {
      setSearchInput(q);
      setDebouncedQ(q);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQ(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!user) return;
    apiRequest<{ items: CategoryDto[] }>('/categories')
      .then((res) => setCategories(res.items))
      .catch(() => undefined);
  }, [user]);

  const buildQueryString = useCallback(
    (cursor?: string | null) => {
      const params = new URLSearchParams();
      params.set('limit', '20');
      params.set('includeTotal', 'true');
      if (debouncedQ) params.set('q', debouncedQ);
      if (filterType) params.set('type', filterType);
      if (filterCategoryId) params.set('categoryId', filterCategoryId);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (cursor) params.set('cursor', cursor);
      return params.toString();
    },
    [debouncedQ, filterType, filterCategoryId, dateFrom, dateTo],
  );

  const loadTransactions = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }

    try {
      const res = await apiRequest<PaginatedResponse<TransactionDto>>(
        `/transactions?${buildQueryString()}`,
        { signal: controller.signal },
      );
      setItems(res.items);
      setNextCursor(res.pagination.nextCursor);
      setHasMore(res.pagination.hasMore);
      setTotalCount(res.pagination.total);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setError(
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(500, 'INTERNAL_ERROR', 'Unable to load transactions.'),
      );
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    if (user) {
      void loadTransactions();
    }
  }, [user, loadTransactions]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await apiRequest<PaginatedResponse<TransactionDto>>(
        `/transactions?${buildQueryString(nextCursor)}`,
      );
      setItems((prev) => [...prev, ...res.items]);
      setNextCursor(res.pagination.nextCursor);
      setHasMore(res.pagination.hasMore);
    } catch (err) {
      const apiErr =
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(500, 'INTERNAL_ERROR', 'Failed to load more transactions.');
      setError(apiErr);
      showPopup({ type: 'error', title: 'Pagination error', message: apiErr.message });
    } finally {
      setLoadingMore(false);
    }
  };

  const handleDelete = async (tx: TransactionDto) => {
    if (deletingId) return;
    const accepted = await confirm({
      title: 'Delete Transaction?',
      message: `Remove "${tx.description || tx.categoryName}" (${formatMoney(tx.amount, tx.currency)})? This cannot be undone.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!accepted) return;

    const previous = items;
    setDeletingId(tx.id);
    setItems((prev) => prev.filter((item) => item.id !== tx.id));
    try {
      await apiRequest(`/transactions/${tx.id}`, { method: 'DELETE' });
      setTotalCount((c) => (typeof c === 'number' ? Math.max(0, c - 1) : c));
      showPopup({
        type: 'success',
        title: 'Transaction deleted',
        message: `Removed ${tx.categoryName} entry.`,
      });
    } catch (err) {
      setItems(previous);
      const apiErr =
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(500, 'INTERNAL_ERROR', 'Failed to delete transaction. Reverted.');
      setError(apiErr);
      showPopup({ type: 'error', title: 'Delete failed', message: apiErr.message });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <AppShell
      onQuickAdd={() => {
        setEditingTx(null);
        setModalOpen(true);
      }}
    >
      <div className="page-header">
        <div>
          <h1 className="page-title">Transactions</h1>
          <p className="page-subtitle">
            Search, filter and manage your income and expenses
            {typeof totalCount === 'number' ? ` (${totalCount} matching)` : ''}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setEditingTx(null);
            setModalOpen(true);
          }}
        >
          <Plus size={18} aria-hidden="true" />
          Add Transaction
        </button>
      </div>

      {/* Filters */}
      <section
        className="card"
        aria-label="Transaction filters"
        style={{
          marginBottom: '1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
          gap: '0.75rem',
        }}
      >
        <div className="field">
          <label htmlFor="tx-search" className="field-label">Search</label>
          <div style={{ position: 'relative' }}>
            <Search
              size={16}
              aria-hidden="true"
              style={{ position: 'absolute', left: 10, top: 13, color: 'var(--text-muted)' }}
            />
            <input
              id="tx-search"
              type="search"
              className="input"
              style={{ paddingLeft: '2.1rem' }}
              placeholder="Search transactions..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="tx-filter-type" className="field-label">Type</label>
          <select
            id="tx-filter-type"
            className="select"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as '' | TransactionType)}
          >
            <option value="">All Types</option>
            <option value="expense">Expenses</option>
            <option value="income">Income</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="tx-filter-cat" className="field-label">Category</label>
          <select
            id="tx-filter-cat"
            className="select"
            value={filterCategoryId}
            onChange={(e) => setFilterCategoryId(e.target.value)}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.type})
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="tx-filter-from" className="field-label">From Date</label>
          <input
            id="tx-filter-from"
            type="date"
            className="input"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="tx-filter-to" className="field-label">To Date</label>
          <input
            id="tx-filter-to"
            type="date"
            className="input"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
          />
        </div>
      </section>

      {error ? (
        <div style={{ marginBottom: '1rem' }}>
          <ErrorState error={error} onRetry={() => void loadTransactions()} />
        </div>
      ) : null}

      {loading ? (
        <SkeletonList rows={6} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<ListOrdered size={24} />}
          title="No matching transactions"
          description="Try adjusting your search or filters, or record a new transaction."
          action={
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setEditingTx(null);
                setModalOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              Add Transaction
            </button>
          }
        />
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Category</th>
                  <th>Type</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((tx) => (
                  <tr key={tx.id}>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                      {formatDisplayDate(tx.transactionDate, user?.dateFormat)}
                    </td>
                    <td>{tx.description || <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                        <span
                          aria-hidden="true"
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: '50%',
                            background: tx.categoryColor,
                          }}
                        />
                        {tx.categoryName}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${tx.type === 'income' ? 'badge-income' : 'badge-expense'}`}>
                        {tx.type === 'income' ? (
                          <ArrowUpRight size={13} aria-hidden="true" />
                        ) : (
                          <ArrowDownRight size={13} aria-hidden="true" />
                        )}
                        {tx.type === 'income' ? 'Income' : 'Expense'}
                      </span>
                    </td>
                    <td
                      className="mono"
                      style={{
                        textAlign: 'right',
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        color: tx.type === 'income' ? 'var(--income)' : 'var(--expense)',
                      }}
                    >
                      {tx.type === 'income' ? '+' : '-'}
                      {formatMoney(tx.amount, tx.currency)}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        aria-label={`Edit transaction ${tx.description || tx.categoryName}`}
                        onClick={() => {
                          setEditingTx(tx);
                          setModalOpen(true);
                        }}
                      >
                        <Edit2 size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        aria-label={`Delete transaction ${tx.description || tx.categoryName}`}
                        disabled={deletingId === tx.id}
                        onClick={() => void handleDelete(tx)}
                      >
                        <Trash2 size={15} color="var(--danger)" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {hasMore ? (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? 'Loading more...' : 'Load Older Transactions'}
              </button>
            </div>
          ) : null}
        </section>
      )}

      <TransactionModal
        open={modalOpen}
        categories={categories}
        defaultCurrency={user?.preferredCurrency ?? 'USD'}
        editing={editingTx}
        onClose={() => setModalOpen(false)}
        onCategoryCreated={(cat) => setCategories((prev) => [...prev, cat])}
        onSaved={() => void loadTransactions()}
      />
    </AppShell>
  );
}
