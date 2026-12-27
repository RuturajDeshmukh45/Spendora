'use client';

import { formatMoney, type CategoryBreakdownItem, type CurrencyCode } from '@spendora/shared';

interface DonutChartProps {
  items: CategoryBreakdownItem[];
  totalAmount: string;
  currency: CurrencyCode;
  centerLabel?: string;
}

const BLUE_PIE_PALETTE = ['#0b74ff', '#072a60', '#bfdbfe', '#3b82f6', '#1e40af', '#93c5fd'];

export function DonutChart({
  items,
  totalAmount,
  currency,
  centerLabel = 'Total Spent',
}: DonutChartProps) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const numericTotal = items.reduce((acc, item) => acc + Number(item.totalAmount), 0);
  let cumulative = 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <div style={{ position: 'relative', width: 190, height: 190 }}>
          <svg
            viewBox="0 0 190 190"
            role="img"
            aria-label={`${centerLabel}: ${formatMoney(totalAmount, currency)}`}
            style={{ width: 190, height: 190, transform: 'rotate(-90deg)' }}
          >
            <circle
              cx="95"
              cy="95"
              r={radius}
              fill="transparent"
              stroke="var(--surface-subtle)"
              strokeWidth="66"
            />
            {numericTotal > 0
              ? items.map((item, idx) => {
                  const fraction = Number(item.totalAmount) / numericTotal;
                  const dash = fraction * circumference;
                  const offset = -cumulative * circumference;
                  cumulative += fraction;
                  const sliceColor = BLUE_PIE_PALETTE[idx % BLUE_PIE_PALETTE.length];
                  return (
                    <circle
                      key={item.categoryId}
                      cx="95"
                      cy="95"
                      r={radius}
                      fill="transparent"
                      stroke={sliceColor}
                      strokeWidth="66"
                      strokeDasharray={`${Math.max(0, dash - 2)} ${circumference}`}
                      strokeDashoffset={offset}
                    >
                      <title>{`${item.categoryName}: ${formatMoney(item.totalAmount, currency)} (${item.percentageOfType}%)`}</title>
                    </circle>
                  );
                })
              : null}
          </svg>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {items.length === 0 ? (
          <span style={{ fontSize: '0.86rem', color: 'var(--text-muted)', textAlign: 'center' }}>
            No expenses in this period.
          </span>
        ) : (
          items.slice(0, 5).map((item, idx) => {
            const sliceColor = BLUE_PIE_PALETTE[idx % BLUE_PIE_PALETTE.length];
            return (
              <div
                key={item.categoryId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.5rem',
                  padding: '0.55rem 0',
                  borderBottom: idx < Math.min(items.length, 5) - 1 ? '1px solid var(--border)' : 'none',
                  fontSize: '0.88rem',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem', minWidth: 0 }}>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: '50%',
                      background: sliceColor,
                      flexShrink: 0,
                    }}
                  />
                  <span
                    style={{
                      fontWeight: 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.categoryName}
                  </span>
                </span>
                <span className="mono" style={{ fontWeight: 700, color: 'var(--text-muted)' }}>
                  {item.percentageOfType}%
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
