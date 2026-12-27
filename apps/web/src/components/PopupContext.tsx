'use client';

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type PopupTone = 'success' | 'error' | 'info';

export interface PopupInput {
  type?: PopupTone;
  title: string;
  message?: string;
  durationMs?: number;
}

export interface ConfirmInput {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
}

interface ToastItem extends Required<Pick<PopupInput, 'title'>> {
  id: string;
  type: PopupTone;
  message?: string;
}

interface PopupContextValue {
  showPopup: (input: PopupInput) => void;
  confirm: (input: ConfirmInput) => Promise<boolean>;
}

const PopupContext = createContext<PopupContextValue | undefined>(undefined);

export function PopupProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmInput | null>(null);
  const resolverRef = useRef<((accepted: boolean) => void) | null>(null);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showPopup = useCallback(
    (input: PopupInput) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const tone: PopupTone = input.type ?? 'info';
      setToasts((prev) => [...prev.slice(-3), { id, type: tone, title: input.title, message: input.message }]);
      const duration = input.durationMs ?? 4200;
      setTimeout(() => {
        dismissToast(id);
      }, duration);
    },
    [dismissToast],
  );

  const confirm = useCallback((input: ConfirmInput): Promise<boolean> => {
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setConfirmState(input);
    });
  }, []);

  const resolveConfirm = (accepted: boolean) => {
    const fn = resolverRef.current;
    resolverRef.current = null;
    setConfirmState(null);
    fn?.(accepted);
  };

  return (
    <PopupContext.Provider value={{ showPopup, confirm }}>
      {children}

      {/* Global Toast / Alert Popup Stack */}
      <div className="popup-stack" role="region" aria-label="Notifications" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="popup-toast" role="status">
            <div style={{ marginTop: 2, flexShrink: 0 }}>
              {t.type === 'success' ? (
                <CheckCircle2 size={20} color="var(--income)" aria-hidden="true" />
              ) : t.type === 'error' ? (
                <AlertCircle size={20} color="var(--danger)" aria-hidden="true" />
              ) : (
                <Info size={20} color="var(--primary)" aria-hidden="true" />
              )}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{t.title}</div>
              {t.message ? (
                <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginTop: 2 }}>
                  {t.message}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="btn btn-ghost"
              aria-label="Dismiss notification"
              style={{ minHeight: 28, padding: '0.2rem' }}
              onClick={() => dismissToast(t.id)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      {/* Global Confirmation Modal Popup */}
      {confirmState ? (
        <div
          className="modal-backdrop"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="spendora-confirm-title"
          aria-describedby="spendora-confirm-desc"
        >
          <div className="modal-panel" style={{ maxWidth: 440 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
              <h2 id="spendora-confirm-title" style={{ margin: 0, fontSize: '1.15rem' }}>
                {confirmState.title}
              </h2>
              <button
                type="button"
                className="btn btn-ghost"
                aria-label="Close confirmation dialog"
                onClick={() => resolveConfirm(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <p id="spendora-confirm-desc" style={{ margin: '0 0 1.25rem', color: 'var(--text-muted)' }}>
              {confirmState.message}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => resolveConfirm(false)}
              >
                {confirmState.cancelLabel ?? 'Cancel'}
              </button>
              <button
                type="button"
                className={`btn ${confirmState.tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
                onClick={() => resolveConfirm(true)}
              >
                {confirmState.confirmLabel ?? 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </PopupContext.Provider>
  );
}

export function usePopup(): PopupContextValue {
  const ctx = useContext(PopupContext);
  if (!ctx) {
    throw new Error('usePopup must be used inside PopupProvider');
  }
  return ctx;
}
