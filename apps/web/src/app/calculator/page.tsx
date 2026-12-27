'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Calculator, Copy, Delete, Equal, Percent, PiggyBank, RotateCcw } from 'lucide-react';
import { calculateSavingsChallengeStats, formatMoney, type CurrencyCode } from '@spendora/shared';
import { AppShell } from '@/components/AppShell';
import { usePopup } from '@/components/PopupContext';

type FinanceToolTab = 'daily' | 'emi' | 'percent';

function evaluateSafeExpression(expr: string): string {
  const sanitized = expr.replace(/×/g, '*').replace(/÷/g, '/').replace(/\s+/g, '');
  if (!sanitized) return '0';
  if (!/^[0-9+\-*/().]+$/.test(sanitized)) {
    throw new Error('Invalid expression');
  }
  // Safe arithmetic evaluator without eval()
  const tokens = sanitized.match(/(\d+(?:\.\d+)?|\.\d+|[+\-*/()])/g);
  if (!tokens) throw new Error('Invalid expression');

  let pos = 0;

  function parseExpression(): number {
    let left = parseTerm();
    while (pos < tokens!.length && (tokens![pos] === '+' || tokens![pos] === '-')) {
      const op = tokens![pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseFactor();
    while (pos < tokens!.length && (tokens![pos] === '*' || tokens![pos] === '/')) {
      const op = tokens![pos++];
      const right = parseFactor();
      if (op === '/' && right === 0) throw new Error('Cannot divide by zero');
      left = op === '*' ? left * right : left / right;
    }
    return left;
  }

  function parseFactor(): number {
    const tok = tokens![pos];
    if (tok === '-') {
      pos += 1;
      return -parseFactor();
    }
    if (tok === '+') {
      pos += 1;
      return parseFactor();
    }
    if (tok === '(') {
      pos += 1;
      const inner = parseExpression();
      if (tokens![pos] !== ')') throw new Error('Mismatched parenthesis');
      pos += 1;
      return inner;
    }
    if (!tok) throw new Error('Unexpected end of expression');
    const num = Number(tok);
    if (Number.isNaN(num)) throw new Error('Invalid number');
    pos += 1;
    return num;
  }

  const value = parseExpression();
  if (pos !== tokens.length || !Number.isFinite(value)) {
    throw new Error('Invalid calculation');
  }
  return Number(value.toFixed(6)).toString();
}

export default function CalculatorPage() {
  const { showPopup } = usePopup();

  // Arithmetic calculator state
  const [display, setDisplay] = useState('0');
  const [expression, setExpression] = useState('');
  const [justEvaluated, setJustEvaluated] = useState(false);
  const [history, setHistory] = useState<Array<{ expr: string; result: string }>>([]);

  // Finance planner tabs
  const [toolTab, setToolTab] = useState<FinanceToolTab>('daily');
  const [planBase, setPlanBase] = useState('1');
  const [planStep, setPlanStep] = useState('1');
  const [planDays, setPlanDays] = useState('365');
  const [planCurrency, setPlanCurrency] = useState<CurrencyCode>('INR');

  const [loanPrincipal, setLoanPrincipal] = useState('100000');
  const [loanRate, setLoanRate] = useState('9.5');
  const [loanMonths, setLoanMonths] = useState('12');

  const [pctBase, setPctBase] = useState('1000');
  const [pctRate, setPctRate] = useState('18');
  const [splitCount, setSplitCount] = useState('2');

  const appendChar = (ch: string) => {
    const isOperator = ['+', '-', '×', '÷'].includes(ch);
    if (justEvaluated && !isOperator) {
      setDisplay(ch === '.' ? '0.' : ch);
      setExpression(ch === '.' ? '0.' : ch);
      setJustEvaluated(false);
      return;
    }
    setJustEvaluated(false);
    setExpression((prev) => {
      const next = prev === '0' && !isOperator && ch !== '.' ? ch : prev + ch;
      setDisplay(next || '0');
      return next;
    });
  };

  const handleClear = () => {
    setDisplay('0');
    setExpression('');
    setJustEvaluated(false);
  };

  const handleBackspace = () => {
    setExpression((prev) => {
      const next = prev.slice(0, -1);
      setDisplay(next || '0');
      return next;
    });
  };

  const handlePercent = () => {
    try {
      const res = evaluateSafeExpression(expression || display);
      const pct = Number((Number(res) / 100).toFixed(6)).toString();
      setDisplay(pct);
      setExpression(pct);
    } catch {
      showPopup({ type: 'error', title: 'Invalid input' });
    }
  };

  const handleEquals = () => {
    const exprToRun = expression || display;
    try {
      const result = evaluateSafeExpression(exprToRun);
      setDisplay(result);
      setExpression(result);
      setJustEvaluated(true);
      if (exprToRun !== result) {
        setHistory((prev) => [{ expr: exprToRun, result }, ...prev.slice(0, 7)]);
      }
    } catch (err) {
      showPopup({
        type: 'error',
        title: 'Calculation error',
        message: err instanceof Error ? err.message : 'Check your expression.',
      });
    }
  };

  // Keyboard support for calculator
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (/^[0-9.]$/.test(e.key)) {
        appendChar(e.key);
      } else if (e.key === '+') appendChar('+');
      else if (e.key === '-') appendChar('-');
      else if (e.key === '*') appendChar('×');
      else if (e.key === '/') {
        e.preventDefault();
        appendChar('÷');
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        handleEquals();
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Escape') {
        handleClear();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(display);
      showPopup({ type: 'success', title: 'Copied', message: `${display} copied to clipboard.` });
    } catch {
      showPopup({ type: 'info', title: 'Result', message: display });
    }
  };

  const dailyPlanStats = useMemo(() => {
    const base = Math.max(0, Number(planBase) || 0);
    const step = Math.max(0, Number(planStep) || 0);
    const days = Math.min(3650, Math.max(1, Math.floor(Number(planDays) || 1)));
    let total = 0;
    for (let d = 1; d <= days; d += 1) {
      total += base + (d - 1) * step;
    }
    const lastDay = base + (days - 1) * step;
    const defaultYear = calculateSavingsChallengeStats({
      mode: 'progressive',
      baseAmount: 1,
      dailyIncrement: 1,
      cutDays: [],
    });
    return {
      total: Number(total.toFixed(2)),
      lastDay: Number(lastDay.toFixed(2)),
      avgPerDay: Number((total / days).toFixed(2)),
      yearPresetTotal: defaultYear.totalTarget,
    };
  }, [planBase, planStep, planDays]);

  const emiStats = useMemo(() => {
    const p = Math.max(0, Number(loanPrincipal) || 0);
    const annual = Math.max(0, Number(loanRate) || 0);
    const n = Math.max(1, Math.floor(Number(loanMonths) || 1));
    const r = annual / 12 / 100;
    if (r === 0) {
      const emi = p / n;
      return { emi, totalPayable: p, totalInterest: 0 };
    }
    const factor = Math.pow(1 + r, n);
    const emi = (p * r * factor) / (factor - 1);
    const totalPayable = emi * n;
    return {
      emi: Number(emi.toFixed(2)),
      totalPayable: Number(totalPayable.toFixed(2)),
      totalInterest: Number((totalPayable - p).toFixed(2)),
    };
  }, [loanPrincipal, loanRate, loanMonths]);

  const pctStats = useMemo(() => {
    const base = Number(pctBase) || 0;
    const rate = Number(pctRate) || 0;
    const count = Math.max(1, Math.floor(Number(splitCount) || 1));
    const portion = (base * rate) / 100;
    return {
      portion: Number(portion.toFixed(2)),
      totalWithPct: Number((base + portion).toFixed(2)),
      perPerson: Number((base / count).toFixed(2)),
    };
  }, [pctBase, pctRate, splitCount]);

  const calcButtons = [
    { label: 'C', action: handleClear, variant: 'secondary' as const },
    { label: '⌫', action: handleBackspace, variant: 'secondary' as const },
    { label: '%', action: handlePercent, variant: 'secondary' as const },
    { label: '÷', action: () => appendChar('÷'), variant: 'primarySoft' as const },
    { label: '7', action: () => appendChar('7'), variant: 'num' as const },
    { label: '8', action: () => appendChar('8'), variant: 'num' as const },
    { label: '9', action: () => appendChar('9'), variant: 'num' as const },
    { label: '×', action: () => appendChar('×'), variant: 'primarySoft' as const },
    { label: '4', action: () => appendChar('4'), variant: 'num' as const },
    { label: '5', action: () => appendChar('5'), variant: 'num' as const },
    { label: '6', action: () => appendChar('6'), variant: 'num' as const },
    { label: '-', action: () => appendChar('-'), variant: 'primarySoft' as const },
    { label: '1', action: () => appendChar('1'), variant: 'num' as const },
    { label: '2', action: () => appendChar('2'), variant: 'num' as const },
    { label: '3', action: () => appendChar('3'), variant: 'num' as const },
    { label: '+', action: () => appendChar('+'), variant: 'primarySoft' as const },
    { label: '0', action: () => appendChar('0'), variant: 'num' as const, wide: true },
    { label: '.', action: () => appendChar('.'), variant: 'num' as const },
    { label: '=', action: handleEquals, variant: 'primary' as const },
  ];

  return (
    <AppShell>
      <div className="page-header">
        <div>
          <h1 className="page-title">Spendora Calculator</h1>
          <p className="page-subtitle">
            Quick arithmetic, 1-year daily savings math, loan EMI, and percentage calculations
          </p>
        </div>
        <Link href="/savings" className="btn btn-primary">
          <PiggyBank size={17} aria-hidden="true" />
          Open 1-Year Save Chart
        </Link>
      </div>

      <div className="grid-equal-2">
        {/* Left Equal Card: Interactive Arithmetic Calculator */}
        <section className="card" aria-label="Standard calculator" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Calculator size={18} color="var(--primary)" aria-hidden="true" />
              Quick Calculator
            </h2>
            <button type="button" className="btn btn-ghost" onClick={() => void handleCopy()} aria-label="Copy calculator result">
              <Copy size={15} aria-hidden="true" />
              Copy
            </button>
          </div>

          <div
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 14,
              padding: '1rem 1.1rem',
              textAlign: 'right',
            }}
          >
            <div className="mono" style={{ fontSize: '0.82rem', color: 'var(--text-muted)', minHeight: 20 }}>
              {expression || '0'}
            </div>
            <div
              className="mono"
              aria-live="polite"
              style={{
                fontSize: '2rem',
                fontWeight: 800,
                wordBreak: 'break-all',
                marginTop: 4,
              }}
            >
              {display}
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: '0.55rem',
            }}
          >
            {calcButtons.map((b) => (
              <button
                key={b.label}
                type="button"
                onClick={b.action}
                className={`btn ${
                  b.variant === 'primary'
                    ? 'btn-primary'
                    : b.variant === 'secondary'
                      ? 'btn-secondary'
                      : b.variant === 'num'
                        ? 'btn-secondary'
                        : 'btn-secondary'
                }`}
                style={{
                  minHeight: 50,
                  fontSize: '1.08rem',
                  fontWeight: 700,
                  gridColumn: b.wide ? 'span 2' : undefined,
                  background:
                    b.variant === 'primarySoft'
                      ? 'var(--primary-soft)'
                      : b.variant === 'secondary'
                        ? 'var(--surface-subtle)'
                        : undefined,
                  color: b.variant === 'primarySoft' ? 'var(--primary)' : undefined,
                }}
              >
                {b.label === '⌫' ? <Delete size={18} aria-hidden="true" /> : b.label === '=' ? <Equal size={18} aria-hidden="true" /> : b.label}
              </button>
            ))}
          </div>

          {history.length > 0 ? (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                  Recent Calculations
                </span>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ minHeight: 28, fontSize: '0.76rem', padding: '0.15rem 0.45rem' }}
                  onClick={() => setHistory([])}
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  Clear
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                {history.slice(0, 4).map((h, i) => (
                  <button
                    key={`${h.expr}_${i}`}
                    type="button"
                    className="btn btn-ghost"
                    style={{ justifyContent: 'space-between', minHeight: 32, padding: '0.25rem 0.5rem' }}
                    onClick={() => {
                      setExpression(h.result);
                      setDisplay(h.result);
                    }}
                  >
                    <span className="mono" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{h.expr}</span>
                    <span className="mono" style={{ fontWeight: 700 }}>= {h.result}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        {/* Right Equal Card: Daily Savings, EMI & Percentage Calculators */}
        <section className="card" aria-label="Financial calculators" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Percent size={18} color="var(--primary)" aria-hidden="true" />
              Financial Planners
            </h2>
            <div className="pill-tabs" role="tablist" aria-label="Calculator planner tools">
              <button
                type="button"
                role="tab"
                aria-selected={toolTab === 'daily'}
                className={`pill-tab${toolTab === 'daily' ? ' active' : ''}`}
                onClick={() => setToolTab('daily')}
              >
                1-Year Save
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={toolTab === 'emi'}
                className={`pill-tab${toolTab === 'emi' ? ' active' : ''}`}
                onClick={() => setToolTab('emi')}
              >
                Loan EMI
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={toolTab === 'percent'}
                className={`pill-tab${toolTab === 'percent' ? ' active' : ''}`}
                onClick={() => setToolTab('percent')}
              >
                % & Split
              </button>
            </div>
          </div>

          {toolTab === 'daily' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-muted)' }}>
                Calculate how much you save in 1 year when you start with ₹1 and add ₹1 daily (or customize your daily step).
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="field">
                  <label htmlFor="calc-base" className="field-label">Day 1 Amount</label>
                  <input
                    id="calc-base"
                    type="number"
                    min="1"
                    className="input mono"
                    value={planBase}
                    onChange={(e) => setPlanBase(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="calc-step" className="field-label">Add Daily (+)</label>
                  <input
                    id="calc-step"
                    type="number"
                    min="0"
                    className="input mono"
                    value={planStep}
                    onChange={(e) => setPlanStep(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="calc-days" className="field-label">Total Days</label>
                  <input
                    id="calc-days"
                    type="number"
                    min="1"
                    max="3650"
                    className="input mono"
                    value={planDays}
                    onChange={(e) => setPlanDays(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="calc-curr" className="field-label">Currency</label>
                  <select
                    id="calc-curr"
                    className="select"
                    value={planCurrency}
                    onChange={(e) => setPlanCurrency(e.target.value as CurrencyCode)}
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setPlanBase('1');
                    setPlanStep('1');
                    setPlanDays('365');
                  }}
                >
                  +₹1 Daily (365 Days)
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setPlanBase('1');
                    setPlanStep('0');
                    setPlanDays('365');
                  }}
                >
                  Fixed ₹1/day
                </button>
              </div>

              <div
                style={{
                  background: 'var(--primary-soft)',
                  borderRadius: 14,
                  padding: '1rem',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                  gap: '0.75rem',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Total Saved
                  </div>
                  <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--primary)' }}>
                    {formatMoney(dailyPlanStats.total, planCurrency)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Final Day Target
                  </div>
                  <div className="mono" style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                    {formatMoney(dailyPlanStats.lastDay, planCurrency)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Daily Average
                  </div>
                  <div className="mono" style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                    {formatMoney(dailyPlanStats.avgPerDay, planCurrency)}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {toolTab === 'emi' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div className="field">
                <label htmlFor="emi-p" className="field-label">Loan Principal</label>
                <input
                  id="emi-p"
                  type="number"
                  min="0"
                  className="input mono"
                  value={loanPrincipal}
                  onChange={(e) => setLoanPrincipal(e.target.value)}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="field">
                  <label htmlFor="emi-r" className="field-label">Interest Rate (% / yr)</label>
                  <input
                    id="emi-r"
                    type="number"
                    step="0.1"
                    min="0"
                    className="input mono"
                    value={loanRate}
                    onChange={(e) => setLoanRate(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="emi-n" className="field-label">Tenure (Months)</label>
                  <input
                    id="emi-n"
                    type="number"
                    min="1"
                    className="input mono"
                    value={loanMonths}
                    onChange={(e) => setLoanMonths(e.target.value)}
                  />
                </div>
              </div>

              <div
                style={{
                  background: 'var(--surface-subtle)',
                  borderRadius: 14,
                  padding: '1rem',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                  gap: '0.75rem',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>Monthly EMI</div>
                  <div className="mono" style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--primary)' }}>
                    {formatMoney(emiStats.emi, planCurrency)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>Total Interest</div>
                  <div className="mono" style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                    {formatMoney(emiStats.totalInterest, planCurrency)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>Total Payable</div>
                  <div className="mono" style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                    {formatMoney(emiStats.totalPayable, planCurrency)}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {toolTab === 'percent' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="field">
                  <label htmlFor="pct-base" className="field-label">Base Amount</label>
                  <input
                    id="pct-base"
                    type="number"
                    className="input mono"
                    value={pctBase}
                    onChange={(e) => setPctBase(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="pct-rate" className="field-label">Tax / Discount (%)</label>
                  <input
                    id="pct-rate"
                    type="number"
                    step="0.1"
                    className="input mono"
                    value={pctRate}
                    onChange={(e) => setPctRate(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor="pct-split" className="field-label">Split Among People</label>
                <input
                  id="pct-split"
                  type="number"
                  min="1"
                  className="input mono"
                  value={splitCount}
                  onChange={(e) => setSplitCount(e.target.value)}
                />
              </div>

              <div
                style={{
                  background: 'var(--surface-subtle)',
                  borderRadius: 14,
                  padding: '1rem',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                  gap: '0.75rem',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    {pctRate}% Amount
                  </div>
                  <div className="mono" style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--primary)' }}>
                    {formatMoney(pctStats.portion, planCurrency)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Base + {pctRate}%
                  </div>
                  <div className="mono" style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                    {formatMoney(pctStats.totalWithPct, planCurrency)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Per Person ({splitCount})
                  </div>
                  <div className="mono" style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                    {formatMoney(pctStats.perPerson, planCurrency)}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}
