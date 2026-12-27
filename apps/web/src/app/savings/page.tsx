'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck2, Check, PiggyBank, RotateCcw, Scissors } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  calculateSavingsChallengeStats,
  formatMoney,
  getDayTargetAmount,
  type CurrencyCode,
  type SavingsChallengeDto,
  type SavingsMode,
} from '@spendora/shared';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthContext';
import { usePopup } from '@/components/PopupContext';
import { SkeletonKpiGrid, SkeletonList } from '@/components/StateViews';
import { SpendoraApiError, apiRequest } from '@/lib/api';

const STORAGE_PREFIX = 'spendora_savings_chart_v1_';

function addDaysIso(startIso: string, offsetDays: number): string {
  const dt = new Date(`${startIso}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return startIso;
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return dt.toISOString().slice(0, 10);
}

function formatShortDate(iso: string): string {
  const dt = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

function createDefaultChallenge(): SavingsChallengeDto {
  return {
    mode: 'progressive',
    baseAmount: 1,
    dailyIncrement: 1,
    currency: 'INR',
    startDate: new Date().toISOString().slice(0, 10),
    cutDays: [],
    updatedAt: new Date().toISOString(),
  };
}

export default function SavingsChartPage() {
  const { user } = useAuth();
  const { showPopup, confirm } = usePopup();

  const [challenge, setChallenge] = useState<SavingsChallengeDto>(createDefaultChallenge);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'uncut' | 'cut'>('all');
  const [selectedMonth, setSelectedMonth] = useState<number>(0); // 0 = all 12 months, 1..12 = month slice

  const storageKey = user ? `${STORAGE_PREFIX}${user.id}` : `${STORAGE_PREFIX}anon`;

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);

    apiRequest<{ challenge: SavingsChallengeDto }>('/savings-challenge')
      .then((res) => {
        if (!active) return;
        setChallenge(res.challenge);
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(res.challenge));
        } catch {
          // ignore
        }
      })
      .catch(() => {
        if (!active) return;
        try {
          const cached = window.localStorage.getItem(storageKey);
          if (cached) {
            setChallenge(JSON.parse(cached) as SavingsChallengeDto);
          }
        } catch {
          // fallback to default
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user, storageKey]);

  const persistChallenge = useCallback(
    async (next: SavingsChallengeDto) => {
      setChallenge(next);
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      setSaving(true);
      try {
        const res = await apiRequest<{ challenge: SavingsChallengeDto }>('/savings-challenge', {
          method: 'PUT',
          body: {
            mode: next.mode,
            baseAmount: next.baseAmount,
            dailyIncrement: next.dailyIncrement,
            currency: next.currency,
            startDate: next.startDate,
            cutDays: next.cutDays,
          },
        });
        setChallenge(res.challenge);
      } catch (err) {
        if (err instanceof SpendoraApiError) {
          showPopup({
            type: 'info',
            title: 'Saved locally',
            message: 'Server sync unavailable right now; progress kept in browser.',
          });
        }
      } finally {
        setSaving(false);
      }
    },
    [storageKey, showPopup],
  );

  const stats = useMemo(
    () =>
      calculateSavingsChallengeStats({
        mode: challenge.mode,
        baseAmount: challenge.baseAmount,
        dailyIncrement: challenge.dailyIncrement,
        cutDays: challenge.cutDays,
      }),
    [challenge],
  );

  const cutSet = useMemo(() => new Set(challenge.cutDays), [challenge.cutDays]);
  const todayIso = new Date().toISOString().slice(0, 10);

  const allDays = useMemo(() => {
    return Array.from({ length: 365 }, (_, idx) => {
      const dayNumber = idx + 1;
      const dateIso = addDaysIso(challenge.startDate, idx);
      const amount = getDayTargetAmount(
        dayNumber,
        challenge.mode,
        challenge.baseAmount,
        challenge.dailyIncrement,
      );
      const monthBucket = Math.min(12, Math.floor(idx / 30.42) + 1);
      return {
        dayNumber,
        dateIso,
        labelDate: formatShortDate(dateIso),
        amount,
        isCut: cutSet.has(dayNumber),
        isToday: dateIso === todayIso,
        monthBucket,
      };
    });
  }, [challenge, cutSet, todayIso]);

  const monthlyChartData = useMemo(() => {
    const months = Array.from({ length: 12 }, (_, idx) => ({
      month: idx + 1,
      label: `M${idx + 1}`,
      target: 0,
      saved: 0,
      cutCount: 0,
      totalDays: 0,
    }));
    for (const d of allDays) {
      const bucket = months[d.monthBucket - 1]!;
      bucket.target += d.amount;
      bucket.totalDays += 1;
      if (d.isCut) {
        bucket.saved += d.amount;
        bucket.cutCount += 1;
      }
    }
    const maxTarget = Math.max(1, ...months.map((m) => m.target));
    return { months, maxTarget };
  }, [allDays]);

  const visibleDays = useMemo(() => {
    return allDays.filter((d) => {
      if (selectedMonth > 0 && d.monthBucket !== selectedMonth) return false;
      if (filterMode === 'cut' && !d.isCut) return false;
      if (filterMode === 'uncut' && d.isCut) return false;
      return true;
    });
  }, [allDays, selectedMonth, filterMode]);

  const toggleCutDay = async (dayNumber: number, dateLabel: string, amount: number) => {
    const alreadyCut = cutSet.has(dayNumber);
    const nextCutDays = alreadyCut
      ? challenge.cutDays.filter((d) => d !== dayNumber)
      : [...challenge.cutDays, dayNumber].sort((a, b) => a - b);

    await persistChallenge({ ...challenge, cutDays: nextCutDays });
    showPopup({
      type: alreadyCut ? 'info' : 'success',
      title: alreadyCut ? `Restored Day ${dayNumber}` : `Cut Date: ${dateLabel}`,
      message: alreadyCut
        ? `Unchecked ${formatMoney(amount, challenge.currency)}.`
        : `Saved ${formatMoney(amount, challenge.currency)} on Day ${dayNumber}!`,
    });
  };

  const handleCutToday = async () => {
    const todayEntry = allDays.find((d) => d.isToday) ?? allDays.find((d) => !d.isCut);
    if (!todayEntry) {
      showPopup({ type: 'success', title: 'All 365 days are already cut!' });
      return;
    }
    if (todayEntry.isCut) {
      showPopup({
        type: 'info',
        title: `Today (${todayEntry.labelDate}) is already cut`,
        message: `Day ${todayEntry.dayNumber} (${formatMoney(todayEntry.amount, challenge.currency)}) is completed.`,
      });
      return;
    }
    await toggleCutDay(todayEntry.dayNumber, todayEntry.labelDate, todayEntry.amount);
  };

  const handleModeSwitch = async (mode: SavingsMode) => {
    const next: SavingsChallengeDto =
      mode === 'progressive'
        ? { ...challenge, mode: 'progressive', baseAmount: 1, dailyIncrement: 1 }
        : { ...challenge, mode: 'fixed', baseAmount: 1, dailyIncrement: 0 };
    await persistChallenge(next);
    showPopup({
      type: 'info',
      title: mode === 'progressive' ? 'Switched to +₹1 Daily Ladder' : 'Switched to Fixed ₹1 Daily',
      message:
        mode === 'progressive'
          ? 'Day 1 = 1, Day 2 = 2 ... Day 365 = 365.'
          : 'Every day target set to 1.',
    });
  };

  const handleReset = async () => {
    const accepted = await confirm({
      title: 'Reset 1-Year Save Chart?',
      message: 'This will clear all cut dates on your 365-day chart. You can start fresh anytime.',
      confirmLabel: 'Reset Chart',
      tone: 'danger',
    });
    if (!accepted) return;
    await persistChallenge({ ...challenge, cutDays: [] });
    showPopup({ type: 'info', title: '1-Year Save Chart reset' });
  };

  const nextUncut = allDays.find((d) => !d.isCut);

  return (
    <AppShell>
      <div className="page-header">
        <div>
          <h1 className="page-title">1-Year Save Chart</h1>
          <p className="page-subtitle">
            Save ₹1 daily and add ₹1 every day — click any date box to cut it off your 365-day chart
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
          <button type="button" className="btn btn-primary" onClick={() => void handleCutToday()}>
            <Scissors size={16} aria-hidden="true" />
            Cut Today&apos;s Date
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => void handleReset()}>
            <RotateCcw size={16} aria-hidden="true" />
            Reset
          </button>
        </div>
      </div>

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <SkeletonKpiGrid />
          <SkeletonList rows={5} />
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
          {/* Summary KPI Cards */}
          <section className="grid-kpis" aria-label="Savings progress summary">
            <article className="card">
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                Total Saved
              </div>
              <div className="mono" style={{ fontSize: '1.52rem', fontWeight: 800, color: 'var(--primary)', marginTop: 4 }}>
                {formatMoney(stats.totalSaved, challenge.currency)}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 4 }}>
                {saving ? 'Syncing...' : 'Synced to your account'}
              </div>
            </article>

            <article className="card">
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                1-Year Goal (365 Days)
              </div>
              <div className="mono" style={{ fontSize: '1.52rem', fontWeight: 800, marginTop: 4 }}>
                {formatMoney(stats.totalTarget, challenge.currency)}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 4 }}>
                {challenge.mode === 'progressive'
                  ? `+${challenge.dailyIncrement} added daily`
                  : `Fixed ${formatMoney(challenge.baseAmount, challenge.currency)}/day`}
              </div>
            </article>

            <article className="card">
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                Dates Cut
              </div>
              <div className="mono" style={{ fontSize: '1.52rem', fontWeight: 800, color: 'var(--income)', marginTop: 4 }}>
                {stats.daysCompleted} / 365
              </div>
              <div
                style={{
                  height: 6,
                  borderRadius: 999,
                  background: 'var(--surface-subtle)',
                  overflow: 'hidden',
                  marginTop: 6,
                }}
              >
                <div
                  style={{
                    width: `${Math.min(100, stats.percentCompleted)}%`,
                    height: '100%',
                    background: 'var(--primary)',
                  }}
                />
              </div>
            </article>

            <article className="card">
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                Remaining / Next Day
              </div>
              <div className="mono" style={{ fontSize: '1.52rem', fontWeight: 800, marginTop: 4 }}>
                {formatMoney(stats.remainingAmount, challenge.currency)}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 4 }}>
                {nextUncut
                  ? `Next: Day ${nextUncut.dayNumber} (${nextUncut.labelDate}) = ${formatMoney(nextUncut.amount, challenge.currency)}`
                  : 'Challenge complete!'}
              </div>
            </article>
          </section>

          {/* Plan Controls + 12-Month Visual Save Chart */}
          <div className="grid-2">
            <section className="card" aria-label="1-Year chart configuration" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <PiggyBank size={18} color="var(--primary)" aria-hidden="true" />
                  1-Year Plan Settings
                </h2>
                <div className="pill-tabs" role="tablist" aria-label="Savings challenge mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={challenge.mode === 'progressive'}
                    className={`pill-tab${challenge.mode === 'progressive' ? ' active' : ''}`}
                    onClick={() => void handleModeSwitch('progressive')}
                  >
                    +1 Daily Ladder
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={challenge.mode === 'fixed'}
                    className={`pill-tab${challenge.mode === 'fixed' ? ' active' : ''}`}
                    onClick={() => void handleModeSwitch('fixed')}
                  >
                    Fixed 1/Day
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
                <div className="field">
                  <label htmlFor="sav-start" className="field-label">Start Date</label>
                  <input
                    id="sav-start"
                    type="date"
                    className="input"
                    value={challenge.startDate}
                    onChange={(e) =>
                      void persistChallenge({ ...challenge, startDate: e.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="sav-base" className="field-label">Day 1 Amount</label>
                  <input
                    id="sav-base"
                    type="number"
                    min="1"
                    className="input mono"
                    value={challenge.baseAmount}
                    onChange={(e) => {
                      const val = Math.max(1, Number(e.target.value) || 1);
                      void persistChallenge({ ...challenge, baseAmount: val });
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sav-inc" className="field-label">Add Daily (+)</label>
                  <input
                    id="sav-inc"
                    type="number"
                    min="0"
                    disabled={challenge.mode === 'fixed'}
                    className="input mono"
                    value={challenge.mode === 'fixed' ? 0 : challenge.dailyIncrement}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value) || 0);
                      void persistChallenge({ ...challenge, dailyIncrement: val });
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sav-curr" className="field-label">Currency</label>
                  <select
                    id="sav-curr"
                    className="select"
                    value={challenge.currency}
                    onChange={(e) =>
                      void persistChallenge({
                        ...challenge,
                        currency: e.target.value as CurrencyCode,
                      })
                    }
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
            </section>

            <section className="card" aria-labelledby="sav-chart-heading">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                <h2 id="sav-chart-heading" style={{ margin: 0, fontSize: '1.08rem' }}>
                  1-Year Monthly Save Chart
                </h2>
                <span className="mono" style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--primary)' }}>
                  {stats.percentCompleted}% Saved
                </span>
              </div>
              <figure style={{ margin: 0 }}>
                <svg
                  viewBox="0 0 460 160"
                  role="img"
                  aria-label="12-month savings progress bar chart comparing target and saved amounts"
                  style={{ width: '100%', height: 165, display: 'block' }}
                >
                  {monthlyChartData.months.map((m, idx) => {
                    const slot = 440 / 12;
                    const barW = 18;
                    const x = 14 + idx * slot + (slot - barW) / 2;
                    const targetH = Math.max(4, (m.target / monthlyChartData.maxTarget) * 115);
                    const savedH =
                      m.saved > 0
                        ? Math.max(4, (m.saved / monthlyChartData.maxTarget) * 115)
                        : 0;
                    return (
                      <g key={m.month}>
                        <rect
                          x={x}
                          y={132 - targetH}
                          width={barW}
                          height={targetH}
                          rx={5}
                          fill="var(--primary-soft)"
                        >
                          <title>{`Month ${m.month} Target: ${formatMoney(m.target, challenge.currency)}`}</title>
                        </rect>
                        {savedH > 0 ? (
                          <rect
                            x={x}
                            y={132 - savedH}
                            width={barW}
                            height={savedH}
                            rx={5}
                            fill="#0b74ff"
                          >
                            <title>{`Month ${m.month} Saved: ${formatMoney(m.saved, challenge.currency)} (${m.cutCount}/${m.totalDays} days)`}</title>
                          </rect>
                        ) : null}
                        <text
                          x={x + barW / 2}
                          y={150}
                          textAnchor="middle"
                          fontSize="10"
                          fill="var(--text-muted)"
                        >
                          {m.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                <figcaption style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Light blue bars show monthly target; solid blue bars fill up as you cut each date.
                </figcaption>
              </figure>
            </section>
          </div>

          {/* Interactive 365-Day Cut-the-Date Grid */}
          <section className="card" aria-labelledby="cut-grid-heading">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
              <div>
                <h2 id="cut-grid-heading" style={{ margin: 0, fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <CalendarCheck2 size={18} color="var(--primary)" aria-hidden="true" />
                  365-Day Cut-the-Date Grid
                </h2>
                <p style={{ margin: '0.2rem 0 0', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                  Click any date box to cut (mark saved) or restore it.
                </p>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
                <div className="pill-tabs" role="tablist" aria-label="Filter days">
                  {(
                    [
                      ['all', 'All (365)'],
                      ['uncut', 'Remaining'],
                      ['cut', 'Cut Dates'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={filterMode === id}
                      className={`pill-tab${filterMode === id ? ' active' : ''}`}
                      onClick={() => setFilterMode(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filter by month"
                  className="select"
                  style={{ width: 'auto', minWidth: 135 }}
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                >
                  <option value={0}>All 12 Months</option>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>Month {m}</option>
                  ))}
                </select>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(102px, 1fr))',
                gap: '0.55rem',
              }}
            >
              {visibleDays.map((d) => (
                <button
                  key={d.dayNumber}
                  type="button"
                  aria-pressed={d.isCut}
                  aria-label={`Day ${d.dayNumber}, ${d.labelDate}, ${formatMoney(d.amount, challenge.currency)}, ${d.isCut ? 'cut and saved' : 'not cut yet'}`}
                  onClick={() => void toggleCutDay(d.dayNumber, d.labelDate, d.amount)}
                  style={{
                    position: 'relative',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: '0.25rem',
                    padding: '0.6rem 0.65rem',
                    borderRadius: 12,
                    cursor: 'pointer',
                    textAlign: 'left',
                    border: d.isCut
                      ? '1px solid var(--primary)'
                      : d.isToday
                        ? '2px solid var(--primary)'
                        : '1px solid var(--border-strong)',
                    background: d.isCut
                      ? 'linear-gradient(135deg, #0b74ff 0%, #005ce6 100%)'
                      : d.isToday
                        ? 'var(--primary-soft)'
                        : 'var(--surface)',
                    color: d.isCut ? '#ffffff' : 'var(--text)',
                    transition: 'transform 100ms ease, background-color 140ms ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, opacity: d.isCut ? 0.9 : 0.7 }}>
                      Day {d.dayNumber}
                    </span>
                    {d.isCut ? (
                      <Check size={14} aria-hidden="true" />
                    ) : d.isToday ? (
                      <span style={{ fontSize: '0.65rem', fontWeight: 800, color: 'var(--primary)' }}>
                        TODAY
                      </span>
                    ) : null}
                  </div>

                  <div
                    className="mono"
                    style={{
                      fontSize: '0.98rem',
                      fontWeight: 800,
                      textDecoration: d.isCut ? 'line-through' : 'none',
                    }}
                  >
                    {formatMoney(d.amount, challenge.currency)}
                  </div>

                  <div
                    style={{
                      fontSize: '0.72rem',
                      opacity: d.isCut ? 0.88 : 0.75,
                      textDecoration: d.isCut ? 'line-through' : 'none',
                    }}
                  >
                    {d.labelDate}
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
