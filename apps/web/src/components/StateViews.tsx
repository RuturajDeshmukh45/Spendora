'use client';

import type { ReactNode } from 'react';
import { AlertTriangle, Lock, RefreshCw, WifiOff } from 'lucide-react';
import type { SpendoraApiError } from '@/lib/api';

export function SkeletonKpiGrid() {
  return (
    <div className="grid-kpis" aria-busy="true" aria-label="Loading summary metrics">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="card" style={{ minHeight: 108 }}>
          <div className="skeleton" style={{ height: 14, width: '45%', marginBottom: 14 }} />
          <div className="skeleton" style={{ height: 28, width: '70%', marginBottom: 10 }} />
          <div className="skeleton" style={{ height: 12, width: '55%' }} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonList({ rows = 5 }: { rows?: number }) {
  return (
    <div className="card" aria-busy="true" aria-label="Loading records">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        {Array.from({ length: rows }).map((_, idx) => (
          <div
            key={idx}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '1rem',
            }}
          >
            <div style={{ flex: 1 }}>
              <div className="skeleton" style={{ height: 15, width: '40%', marginBottom: 8 }} />
              <div className="skeleton" style={{ height: 12, width: '25%' }} />
            </div>
            <div className="skeleton" style={{ height: 20, width: 84 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <section
      className="card"
      style={{
        textAlign: 'center',
        padding: '2.5rem 1.25rem',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '0.75rem',
      }}
    >
      <div
        style={{
          width: 48,
          height: 48,
          borderRadius: 12,
          background: 'var(--surface-subtle)',
          color: 'var(--primary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
        aria-hidden="true"
      >
        {icon}
      </div>
      <h2 style={{ margin: 0, fontSize: '1.1rem' }}>{title}</h2>
      <p style={{ margin: 0, color: 'var(--text-muted)', maxWidth: 420 }}>{description}</p>
      {action ? <div style={{ marginTop: '0.5rem' }}>{action}</div> : null}
    </section>
  );
}

export function ErrorState({
  error,
  onRetry,
}: {
  error: SpendoraApiError | Error;
  onRetry?: () => void;
}) {
  const apiErr = error as Partial<SpendoraApiError>;
  const isPermission = apiErr.status === 403;
  const isOffline = Boolean(apiErr.isNetworkOrTimeout);

  return (
    <section
      className="card"
      role="alert"
      style={{
        borderColor: isPermission ? 'var(--warning)' : 'var(--danger)',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.75rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontWeight: 700 }}>
        {isPermission ? (
          <Lock size={20} color="var(--warning)" aria-hidden="true" />
        ) : isOffline ? (
          <WifiOff size={20} color="var(--danger)" aria-hidden="true" />
        ) : (
          <AlertTriangle size={20} color="var(--danger)" aria-hidden="true" />
        )}
        <span>
          {isPermission
            ? 'Permission Denied'
            : isOffline
              ? 'Connection or Timeout Issue'
              : 'Something Went Wrong'}
        </span>
      </div>
      <p style={{ margin: 0, color: 'var(--text-muted)' }}>{error.message}</p>
      {apiErr.requestId ? (
        <p className="mono" style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
          Reference: {apiErr.requestId}
        </p>
      ) : null}
      {onRetry && !isPermission ? (
        <div>
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            <RefreshCw size={16} aria-hidden="true" />
            Try Again
          </button>
        </div>
      ) : null}
    </section>
  );
}
