'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, FileSpreadsheet, RefreshCw } from 'lucide-react';
import {
  formatMoney,
  type CurrencyCode,
  type DashboardSummaryDto,
  type ExportJobDto,
} from '@spendora/shared';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthContext';
import { DonutChart } from '@/components/DonutChart';
import { usePopup } from '@/components/PopupContext';
import { EmptyState, ErrorState, SkeletonList } from '@/components/StateViews';
import {
  SpendoraApiError,
  apiRequest,
  createIdempotencyKey,
  getExportDownloadUrl,
} from '@/lib/api';

interface ReportSummaryResponse {
  dateFrom: string;
  dateTo: string;
  currency: CurrencyCode;
  periods: Array<{
    period: string;
    income: string;
    expense: string;
    net: string;
    transactionCount: number;
  }>;
}

export default function ReportsPage() {
  const { user } = useAuth();
  const { showPopup } = usePopup();
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), 0, 1)).toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [viewTab, setViewTab] = useState<'overview' | 'category' | 'month' | 'trends'>('overview');

  const [report, setReport] = useState<ReportSummaryResponse | null>(null);
  const [dashSummary, setDashSummary] = useState<DashboardSummaryDto | null>(null);
  const [exportsList, setExportsList] = useState<ExportJobDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SpendoraApiError | null>(null);
  const [exporting, setExporting] = useState(false);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [repRes, dashRes, expRes] = await Promise.all([
        apiRequest<ReportSummaryResponse>(`/reports/summary?dateFrom=${dateFrom}&dateTo=${dateTo}`),
        apiRequest<DashboardSummaryDto>(`/dashboard/summary?dateFrom=${dateFrom}&dateTo=${dateTo}`),
        apiRequest<{ items: ExportJobDto[] }>('/reports/exports'),
      ]);
      setReport(repRes);
      setDashSummary(dashRes);
      setExportsList(expRes.items);
    } catch (err) {
      setError(
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(500, 'INTERNAL_ERROR', 'Unable to load reports.'),
      );
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    if (user) {
      void loadReports();
    }
  }, [user, loadReports]);

  useEffect(() => {
    const hasPending = exportsList.some(
      (j) => j.status === 'queued' || j.status === 'processing',
    );
    if (!hasPending) return;
    const timer = setInterval(() => {
      apiRequest<{ items: ExportJobDto[] }>('/reports/exports')
        .then((res) => setExportsList(res.items))
        .catch(() => undefined);
    }, 2500);
    return () => clearInterval(timer);
  }, [exportsList]);

  const handleRequestExport = async (format: 'csv' | 'json') => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await apiRequest<{ job: ExportJobDto }>('/reports/export', {
        method: 'POST',
        body: { format, dateFrom, dateTo },
        idempotencyKey: createIdempotencyKey(),
      });
      setExportsList((prev) => [res.job, ...prev]);
      showPopup({
        type: 'success',
        title: `${format.toUpperCase()} export queued`,
        message: 'Your export is processing in the background worker.',
      });
    } catch (err) {
      const apiErr =
        err instanceof SpendoraApiError
          ? err
          : new SpendoraApiError(500, 'INTERNAL_ERROR', 'Unable to queue export.');
      setError(apiErr);
      showPopup({ type: 'error', title: 'Export failed', message: apiErr.message });
    } finally {
      setExporting(false);
    }
  };

  const currency = report?.currency ?? user?.preferredCurrency ?? 'USD';
  const expenseCategories = useMemo(
    () => (dashSummary?.categoryBreakdown ?? []).filter((c) => c.type === 'expense'),
    [dashSummary],
  );

  const trendLinePoints = useMemo(() => {
    const periods = report?.periods ?? [];
    if (periods.length === 0) return { incomePath: '', expensePath: '', max: 1 };
    const max = Math.max(
      1,
      ...periods.flatMap((p) => [Number(p.income), Number(p.expense)]),
    );
    const stepX = periods.length > 1 ? 380 / (periods.length - 1) : 0;
    const toY = (val: number) => 140 - (val / max) * 115;
    const incomePath = periods
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${15 + idx * stepX} ${toY(Number(p.income))}`)
      .join(' ');
    const expensePath = periods
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${15 + idx * stepX} ${toY(Number(p.expense))}`)
      .join(' ');
    return { incomePath, expensePath, max };
  }, [report]);

  return (
    <AppShell>
      <div className="page-header">
        <div>
          <h1 className="page-title">Reports & Analytics</h1>
          <p className="page-subtitle">Gain insights into your spending habits and export data</p>
        </div>
        <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={exporting}
            onClick={() => void handleRequestExport('csv')}
          >
            <FileSpreadsheet size={16} aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={exporting}
            onClick={() => void handleRequestExport('json')}
          >
            <Download size={16} aria-hidden="true" />
            Export JSON
          </button>
        </div>
      </div>

      <section
        className="card"
        style={{
          marginBottom: '1rem',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.9rem',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
        }}
      >
        <div className="pill-tabs" role="tablist" aria-label="Report views">
          {(
            [
              ['overview', 'Overview'],
              ['category', 'By Category'],
              ['month', 'By Month'],
              ['trends', 'Trends'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={viewTab === id}
              className={`pill-tab${viewTab === id ? ' active' : ''}`}
              onClick={() => setViewTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div className="field">
            <label htmlFor="rep-from" className="field-label">From</label>
            <input
              id="rep-from"
              type="date"
              className="input"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="rep-to" className="field-label">To</label>
            <input
              id="rep-to"
              type="date"
              className="input"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>
        </div>
      </section>

      {error ? (
        <div style={{ marginBottom: '1rem' }}>
          <ErrorState error={error} onRetry={() => void loadReports()} />
        </div>
      ) : null}

      {loading ? (
        <SkeletonList rows={5} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
          {!report || report.periods.length === 0 ? (
            <EmptyState
              icon={<BarChart3 size={24} />}
              title="No period data yet"
              description="Transactions recorded within your selected date range will appear here."
            />
          ) : (
            <>
              {(viewTab === 'overview' || viewTab === 'trends' || viewTab === 'category') ? (
                <div className="grid-2">
                  {(viewTab === 'overview' || viewTab === 'trends') ? (
                    <section className="card" aria-labelledby="monthly-trends-heading">
                      <h2 id="monthly-trends-heading" style={{ margin: '0 0 0.75rem', fontSize: '1.06rem' }}>
                        Monthly Trends
                      </h2>
                      <svg
                        viewBox="0 0 410 160"
                        role="img"
                        aria-label="Line chart of monthly income and expenses"
                        style={{ width: '100%', height: 180, display: 'block' }}
                      >
                        <line x1="15" y1="140" x2="395" y2="140" stroke="var(--border-strong)" strokeWidth="1" />
                        {trendLinePoints.incomePath ? (
                          <path
                            d={trendLinePoints.incomePath}
                            fill="none"
                            stroke="#1668e3"
                            strokeWidth="3"
                            strokeLinecap="round"
                          />
                        ) : null}
                        {trendLinePoints.expensePath ? (
                          <path
                            d={trendLinePoints.expensePath}
                            fill="none"
                            stroke="#60a5fa"
                            strokeWidth="3"
                            strokeDasharray="5 4"
                            strokeLinecap="round"
                          />
                        ) : null}
                      </svg>
                      <div style={{ display: 'flex', gap: '1rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        <span>Solid Ocean Blue: Income</span>
                        <span>Dashed Sky Blue: Expenses</span>
                      </div>
                    </section>
                  ) : null}

                  {(viewTab === 'overview' || viewTab === 'category') ? (
                    <section className="card" aria-labelledby="cat-breakdown-heading">
                      <h2 id="cat-breakdown-heading" style={{ margin: '0 0 0.75rem', fontSize: '1.06rem' }}>
                        Category Breakdown
                      </h2>
                      <DonutChart
                        items={expenseCategories}
                        totalAmount={dashSummary?.totals.expense ?? '0.00'}
                        currency={currency}
                        centerLabel="Total"
                      />
                    </section>
                  ) : null}
                </div>
              ) : null}

              {(viewTab === 'overview' || viewTab === 'month') ? (
                <section className="card" aria-labelledby="period-summary-heading">
                  <h2 id="period-summary-heading" style={{ margin: '0 0 0.85rem', fontSize: '1.06rem' }}>
                    Monthly Period Summary
                  </h2>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Month</th>
                          <th style={{ textAlign: 'right' }}>Transactions</th>
                          <th style={{ textAlign: 'right' }}>Income</th>
                          <th style={{ textAlign: 'right' }}>Expenses</th>
                          <th style={{ textAlign: 'right' }}>Net</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.periods.map((p) => (
                          <tr key={p.period}>
                            <td className="mono" style={{ fontWeight: 700 }}>{p.period}</td>
                            <td className="mono" style={{ textAlign: 'right' }}>{p.transactionCount}</td>
                            <td className="mono" style={{ textAlign: 'right', color: 'var(--income)' }}>
                              {formatMoney(p.income, currency)}
                            </td>
                            <td className="mono" style={{ textAlign: 'right', color: 'var(--expense)' }}>
                              {formatMoney(p.expense, currency)}
                            </td>
                            <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                              {formatMoney(p.net, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}
            </>
          )}

          <section className="card" aria-labelledby="exports-heading">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.8rem' }}>
              <h2 id="exports-heading" style={{ margin: 0, fontSize: '1.06rem' }}>
                Background Export Jobs
              </h2>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void loadReports()}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Refresh
              </button>
            </div>
            {exportsList.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                No exports requested yet. Click Export CSV or Export JSON above to queue one.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Format</th>
                      <th>Status</th>
                      <th>Attempts</th>
                      <th>Created</th>
                      <th style={{ textAlign: 'right' }}>Download</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exportsList.map((job) => (
                      <tr key={job.id}>
                        <td style={{ textTransform: 'uppercase', fontWeight: 700 }}>{job.format}</td>
                        <td>
                          <span
                            className={`badge ${
                              job.status === 'completed'
                                ? 'badge-income'
                                : job.status === 'dlq' || job.status === 'failed'
                                  ? 'badge-danger'
                                  : 'badge-neutral'
                            }`}
                          >
                            {job.status}
                          </span>
                        </td>
                        <td className="mono">{job.attempts}</td>
                        <td className="mono">{job.createdAt.slice(0, 19).replace('T', ' ')}</td>
                        <td style={{ textAlign: 'right' }}>
                          {job.status === 'completed' ? (
                            <a href={getExportDownloadUrl(job.id)} className="btn btn-secondary">
                              <Download size={14} aria-hidden="true" />
                              Download
                            </a>
                          ) : (
                            <span style={{ color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                              {job.errorMessage ?? 'Processing in worker'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </AppShell>
  );
}
