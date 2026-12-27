'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react';
import { PERMISSIONS, type AuditEventDto } from '@spendora/shared';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthContext';
import { usePopup } from '@/components/PopupContext';
import { ErrorState, SkeletonList } from '@/components/StateViews';
import { SpendoraApiError, apiRequest } from '@/lib/api';

interface DlqJob {
  id: string;
  userId: string;
  status: string;
  format: string;
  attempts: number;
  errorMessage: string | null;
  updatedAt: string;
}

interface AdminMetrics {
  api: {
    totalRequests: number;
    errorRate: number;
    rateLimitedCount: number;
    latencyMs: { p50: number; p95: number; p99: number };
  };
  cache: { hits: number; misses: number; hitRatio: number };
  queues: { exportQueueDepth: number; dlqCount: number };
}

export default function AdminPage() {
  const { user } = useAuth();
  const { showPopup, confirm } = usePopup();
  const [auditEvents, setAuditEvents] = useState<AuditEventDto[]>([]);
  const [dlqJobs, setDlqJobs] = useState<DlqJob[]>([]);
  const [metricsData, setMetricsData] = useState<AdminMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SpendoraApiError | null>(null);

  const isAdmin = Boolean(user?.permissions.includes(PERMISSIONS.ADMIN_AUDIT_READ));

  const loadAdmin = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [audRes, dlqRes, metRes] = await Promise.all([
        apiRequest<{ items: AuditEventDto[] }>('/admin/audit-events'),
        apiRequest<{ items: DlqJob[] }>('/admin/dlq'),
        apiRequest<AdminMetrics>('/admin/metrics'),
      ]);
      setAuditEvents(audRes.items);
      setDlqJobs(dlqRes.items);
      setMetricsData(metRes);
    } catch (err) {
      setError(
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(403, 'FORBIDDEN', 'Administrator access required.'),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user && isAdmin) {
      void loadAdmin();
    } else if (user && !isAdmin) {
      setLoading(false);
      setError(
        new SpendoraApiError(
          403,
          'FORBIDDEN',
          'You do not have administrator permissions to view platform operations.',
        ),
      );
    }
  }, [user, isAdmin, loadAdmin]);

  const handleReplay = async (jobId: string) => {
    const accepted = await confirm({
      title: 'Replay DLQ Export Job?',
      message: `Re-queue failed export job ${jobId.slice(0, 8)}?`,
      confirmLabel: 'Replay Job',
      tone: 'primary',
    });
    if (!accepted) return;

    try {
      await apiRequest(`/admin/dlq/${jobId}/replay`, { method: 'POST' });
      showPopup({ type: 'success', title: 'DLQ job re-queued' });
      await loadAdmin();
    } catch (err) {
      if (err instanceof SpendoraApiError) {
        setError(err);
        showPopup({ type: 'error', title: 'Replay failed', message: err.message });
      }
    }
  };

  return (
    <AppShell>
      <div className="page-header">
        <div>
          <h1 className="page-title">Platform Operations</h1>
          <p className="page-subtitle">
            Service metrics, dead-letter queue replay, and redacted platform audit events
          </p>
        </div>
        {isAdmin ? (
          <button type="button" className="btn btn-secondary" onClick={() => void loadAdmin()}>
            <RefreshCw size={16} aria-hidden="true" />
            Refresh
          </button>
        ) : null}
      </div>

      {error ? (
        <ErrorState error={error} onRetry={isAdmin ? () => void loadAdmin() : undefined} />
      ) : loading ? (
        <SkeletonList rows={5} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
          {metricsData ? (
            <section className="grid-kpis" aria-label="Service metrics">
              <div className="card">
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>API P95 Latency</div>
                <div className="mono" style={{ fontSize: '1.4rem', fontWeight: 800 }}>
                  {metricsData.api.latencyMs.p95} ms
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  P50: {metricsData.api.latencyMs.p50}ms · P99: {metricsData.api.latencyMs.p99}ms
                </div>
              </div>
              <div className="card">
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Requests / Error Rate</div>
                <div className="mono" style={{ fontSize: '1.4rem', fontWeight: 800 }}>
                  {metricsData.api.totalRequests}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Error rate: {(metricsData.api.errorRate * 100).toFixed(2)}%
                </div>
              </div>
              <div className="card">
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Redis Hit Ratio</div>
                <div className="mono" style={{ fontSize: '1.4rem', fontWeight: 800 }}>
                  {(metricsData.cache.hitRatio * 100).toFixed(1)}%
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Hits: {metricsData.cache.hits} · Misses: {metricsData.cache.misses}
                </div>
              </div>
              <div className="card">
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Export Queue & DLQ</div>
                <div className="mono" style={{ fontSize: '1.4rem', fontWeight: 800 }}>
                  {metricsData.queues.exportQueueDepth} queued
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  DLQ count: {metricsData.queues.dlqCount}
                </div>
              </div>
            </section>
          ) : null}

          <section className="card" aria-labelledby="dlq-heading">
            <h2 id="dlq-heading" style={{ margin: '0 0 0.8rem', fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <ShieldAlert size={18} color="var(--warning)" aria-hidden="true" />
              Dead-Letter Queue (DLQ)
            </h2>
            {dlqJobs.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>No failed or DLQ export jobs.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Job ID</th>
                      <th>Status</th>
                      <th>Attempts</th>
                      <th>Failure Reason</th>
                      <th style={{ textAlign: 'right' }}>Replay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dlqJobs.map((j) => (
                      <tr key={j.id}>
                        <td className="mono">{j.id.slice(0, 8)}</td>
                        <td><span className="badge badge-danger">{j.status}</span></td>
                        <td className="mono">{j.attempts}</td>
                        <td>{j.errorMessage ?? '—'}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => void handleReplay(j.id)}
                          >
                            <RotateCcw size={14} aria-hidden="true" />
                            Replay
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="admin-audit-heading">
            <h2 id="admin-audit-heading" style={{ margin: '0 0 0.8rem', fontSize: '1.08rem' }}>
              Platform Audit Events (Operator View)
            </h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Resource</th>
                    <th>Request ID</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEvents.slice(0, 25).map((ev) => (
                    <tr key={ev.id}>
                      <td className="mono" style={{ fontWeight: 700 }}>{ev.action}</td>
                      <td>{ev.resourceType}</td>
                      <td className="mono">{ev.requestId ?? '—'}</td>
                      <td className="mono">{ev.createdAt.slice(0, 19).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
