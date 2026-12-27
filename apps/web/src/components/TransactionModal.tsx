'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  type CategoryDto,
  type CurrencyCode,
  type TransactionDto,
  type TransactionType,
} from '@spendora/shared';
import { SpendoraApiError, apiRequest, createIdempotencyKey } from '@/lib/api';
import { usePopup } from './PopupContext';

interface TransactionModalProps {
  open: boolean;
  categories: CategoryDto[];
  defaultCurrency: CurrencyCode;
  editing?: TransactionDto | null;
  onClose: () => void;
  onSaved: (tx: TransactionDto, isEdit: boolean) => void;
  onCategoryCreated?: (cat: CategoryDto) => void;
}

export function TransactionModal({
  open,
  categories,
  defaultCurrency,
  editing,
  onClose,
  onSaved,
  onCategoryCreated,
}: TransactionModalProps) {
  const { showPopup } = usePopup();
  const [type, setType] = useState<TransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(defaultCurrency);
  const [categoryId, setCategoryId] = useState('');
  const [transactionDate, setTransactionDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [addingCategory, setAddingCategory] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState('#1668E3');

  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const filteredCategories = categories.filter((c) => c.type === type);

  useEffect(() => {
    if (!open) return;
    idempotencyKeyRef.current = createIdempotencyKey();
    setFormError(null);
    setFieldErrors({});
    setAddingCategory(false);
    setNewCatName('');

    if (editing) {
      setType(editing.type);
      setAmount(editing.amount);
      setCurrency(editing.currency);
      setCategoryId(editing.categoryId);
      setTransactionDate(editing.transactionDate);
      setDescription(editing.description);
    } else {
      setType('expense');
      setAmount('');
      setCurrency(defaultCurrency);
      setTransactionDate(new Date().toISOString().slice(0, 10));
      setDescription('');
      const firstExp = categories.find((c) => c.type === 'expense');
      setCategoryId(firstExp?.id ?? '');
    }
  }, [open, editing, defaultCurrency, categories]);

  useEffect(() => {
    if (!open) return;
    const valid = filteredCategories.some((c) => c.id === categoryId);
    if (!valid && filteredCategories[0]) {
      setCategoryId(filteredCategories[0].id);
    }
  }, [type, filteredCategories, categoryId, open]);

  if (!open) return null;

  const handleCreateCategory = async () => {
    if (!newCatName.trim()) return;
    try {
      const res = await apiRequest<{ category: CategoryDto }>('/categories', {
        method: 'POST',
        body: { name: newCatName.trim(), type, color: newCatColor, icon: 'tag' },
      });
      onCategoryCreated?.(res.category);
      setCategoryId(res.category.id);
      setAddingCategory(false);
      setNewCatName('');
      showPopup({
        type: 'success',
        title: 'Category added',
        message: `"${res.category.name}" is ready to use.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create category.';
      setFormError(msg);
      showPopup({ type: 'error', title: 'Category creation failed', message: msg });
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const localErrors: Record<string, string> = {};
    const numAmount = Number(amount);
    if (!amount.trim() || Number.isNaN(numAmount) || numAmount <= 0) {
      localErrors.amount = 'Enter a valid amount greater than zero.';
    }
    if (!categoryId) {
      localErrors.categoryId = 'Select a category.';
    }
    if (!transactionDate) {
      localErrors.transactionDate = 'Select a transaction date.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setFieldErrors({});

    try {
      const payload = {
        type,
        amount: amount.trim(),
        currency,
        categoryId,
        transactionDate,
        description: description.trim(),
      };

      if (editing) {
        const res = await apiRequest<{ transaction: TransactionDto }>(
          `/transactions/${editing.id}`,
          {
            method: 'PATCH',
            body: payload,
          },
        );
        showPopup({
          type: 'success',
          title: 'Transaction updated',
          message: `${res.transaction.categoryName} (${res.transaction.currency} ${res.transaction.amount})`,
        });
        onSaved(res.transaction, true);
      } else {
        const res = await apiRequest<{ transaction: TransactionDto }>('/transactions', {
          method: 'POST',
          body: payload,
          idempotencyKey: idempotencyKeyRef.current,
        });
        showPopup({
          type: 'success',
          title: 'Transaction recorded',
          message: `${res.transaction.categoryName} (${res.transaction.currency} ${res.transaction.amount})`,
        });
        onSaved(res.transaction, false);
      }
      onClose();
    } catch (err) {
      if (err instanceof SpendoraApiError) {
        setFormError(err.message);
        showPopup({ type: 'error', title: 'Could not save transaction', message: err.message });
        if (err.details) {
          const map: Record<string, string> = {};
          for (const d of err.details) {
            map[d.field] = d.issue;
          }
          setFieldErrors(map);
        }
      } else {
        setFormError('Unable to save transaction. Your inputs have been preserved.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-modal-title"
    >
      <div className="modal-panel">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '1rem',
          }}
        >
          <h2 id="tx-modal-title" style={{ margin: 0, fontSize: '1.2rem' }}>
            {editing ? 'Edit Transaction' : 'Record Transaction'}
          </h2>
          <button
            type="button"
            className="btn btn-ghost"
            aria-label="Close transaction dialog"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {formError ? (
            <div className="badge badge-danger" role="alert" style={{ borderRadius: 10, padding: '0.6rem 0.75rem' }}>
              {formError}
            </div>
          ) : null}

          <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
            <legend className="field-label" style={{ marginBottom: '0.35rem' }}>
              Transaction Type
            </legend>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
              <button
                type="button"
                className={`btn ${type === 'expense' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setType('expense')}
              >
                Expense
              </button>
              <button
                type="button"
                className={`btn ${type === 'income' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setType('income')}
              >
                Income
              </button>
            </div>
          </fieldset>

          <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '0.75rem' }}>
            <div className="field">
              <label htmlFor="tx-amount" className="field-label">
                Amount
              </label>
              <input
                id="tx-amount"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                className="input mono"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                required
              />
              {fieldErrors.amount ? <span className="field-error">{fieldErrors.amount}</span> : null}
            </div>

            <div className="field">
              <label htmlFor="tx-currency" className="field-label">
                Currency
              </label>
              <select
                id="tx-currency"
                className="select"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="tx-category" className="field-label">
                Category
              </label>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ minHeight: 28, padding: '0.15rem 0.45rem', fontSize: '0.78rem' }}
                onClick={() => setAddingCategory((v) => !v)}
              >
                {addingCategory ? 'Cancel' : '+ Custom Category'}
              </button>
            </div>

            {addingCategory ? (
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <input
                  type="text"
                  className="input"
                  placeholder="e.g. Subscriptions"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  aria-label="New category name"
                />
                <input
                  type="color"
                  value={newCatColor}
                  onChange={(e) => setNewCatColor(e.target.value)}
                  aria-label="Category color"
                  style={{ width: 42, height: 42, padding: 2, borderRadius: 8, border: '1px solid var(--border-strong)' }}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleCreateCategory()}
                >
                  Add
                </button>
              </div>
            ) : (
              <select
                id="tx-category"
                className="select"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
              >
                {filteredCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            {fieldErrors.categoryId ? (
              <span className="field-error">{fieldErrors.categoryId}</span>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="tx-date" className="field-label">
              Date
            </label>
            <input
              id="tx-date"
              type="date"
              className="input"
              value={transactionDate}
              onChange={(e) => setTransactionDate(e.target.value)}
              required
            />
            {fieldErrors.transactionDate ? (
              <span className="field-error">{fieldErrors.transactionDate}</span>
            ) : null}
          </div>

          <div className="field">
            <label htmlFor="tx-desc" className="field-label">
              Note / Description
            </label>
            <input
              id="tx-desc"
              type="text"
              maxLength={280}
              className="input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description (e.g. Weekly groceries)"
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', marginTop: '0.4rem' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Saving...' : editing ? 'Save Changes' : 'Add Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
