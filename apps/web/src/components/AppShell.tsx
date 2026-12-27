'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3,
  Bell,
  Calculator,
  Calendar,
  CalendarCheck2,
  LayoutDashboard,
  ListOrdered,
  Menu,
  PiggyBank,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import { PERMISSIONS } from '@spendora/shared';
import { useAuth } from './AuthContext';
import { usePopup } from './PopupContext';
import { ErrorState, SkeletonList } from './StateViews';

interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
}

export function AppShell({
  children,
  onQuickAdd,
}: {
  children: ReactNode;
  onQuickAdd?: () => void;
}) {
  const { user, loading, error, refreshUser } = useAuth();
  const { showPopup } = usePopup();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [topQuery, setTopQuery] = useState('');

  useEffect(() => {
    if (!loading && !user && !error) {
      router.replace('/');
    }
  }, [loading, user, error, router]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  if (loading) {
    return (
      <main id="main-content" className="main-content">
        <SkeletonList rows={6} />
      </main>
    );
  }

  if (error && !user) {
    return (
      <main id="main-content" className="main-content">
        <ErrorState error={error} onRetry={() => void refreshUser()} />
      </main>
    );
  }

  if (!user) {
    return null;
  }

  const menuItems: NavItem[] = [
    { href: '/dashboard', label: 'Overview', icon: <LayoutDashboard size={18} aria-hidden="true" /> },
    { href: '/budgets', label: 'Budgeting', icon: <PiggyBank size={18} aria-hidden="true" /> },
    { href: '/transactions', label: 'Transactions', icon: <ListOrdered size={18} aria-hidden="true" /> },
    { href: '/savings', label: 'Save Chart', icon: <CalendarCheck2 size={18} aria-hidden="true" /> },
    { href: '/calculator', label: 'Calculator', icon: <Calculator size={18} aria-hidden="true" /> },
    { href: '/reports', label: 'Reports', icon: <BarChart3 size={18} aria-hidden="true" /> },
  ];

  const otherItems: NavItem[] = [
    { href: '/settings', label: 'Settings', icon: <Settings size={18} aria-hidden="true" /> },
  ];

  if (user.permissions.includes(PERMISSIONS.ADMIN_AUDIT_READ)) {
    otherItems.push({
      href: '/admin',
      label: 'Operations',
      icon: <ShieldAlert size={18} aria-hidden="true" />,
    });
  }

  const allNavItems = [...menuItems, ...otherItems];

  const todayFormatted = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  const handleTopSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = topQuery.trim();
    router.push(q ? `/transactions?q=${encodeURIComponent(q)}` : '/transactions');
  };

  return (
    <div className="app-shell">
      {/* Crisp White Sidebar matching reference layout (Auth lives in Settings) */}
      <aside className="sidebar" aria-label="Primary navigation">
        <div>
          <Link href="/dashboard" className="brand">
            <span className="brand-mark" aria-hidden="true">
              S
            </span>
            <span>Spendora</span>
          </Link>

          <div className="sidebar-section-label">Menu</div>
          <nav className="nav-list">
            {menuItems.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`nav-link${active ? ' active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="sidebar-section-label">Other</div>
          <nav className="nav-list">
            {otherItems.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`nav-link${active ? ' active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Clean blue highlight card at sidebar bottom (no auth controls) */}
        <div
          style={{
            borderRadius: 16,
            padding: '1rem',
            background: 'linear-gradient(145deg, #0b74ff 0%, #0052cc 100%)',
            color: '#ffffff',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.55rem',
          }}
        >
          <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>Spendora Insights</div>
          <div style={{ fontSize: '0.78rem', opacity: 0.9, lineHeight: 1.4 }}>
            Track every category and export reports anytime.
          </div>
          <Link
            href="/reports"
            className="btn"
            style={{
              background: '#ffffff',
              color: '#0b74ff',
              minHeight: 36,
              fontSize: '0.82rem',
              marginTop: '0.2rem',
            }}
          >
            View Reports
          </Link>
        </div>
      </aside>

      <div className="workspace-column">
        {/* Desktop Top Header Bar: Centered Proper Search Bar, NO theme toggle in nav bar */}
        <header className="topbar">
          <div style={{ fontSize: '0.86rem', color: 'var(--text-muted)', fontWeight: 600 }}>
            
          </div>

          <form
            onSubmit={handleTopSearchSubmit}
            role="search"
            aria-label="Search transactions"
            style={{ position: 'relative', width: '100%' }}
          >
            <Search
              size={17}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 14,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              type="search"
              className="input"
              value={topQuery}
              onChange={(e) => setTopQuery(e.target.value)}
              placeholder="Search transactions, categories, or notes..."
              aria-label="Search transactions, categories, or notes"
              style={{
                paddingLeft: '2.5rem',
                paddingRight: '5.5rem',
                borderRadius: 999,
                background: 'var(--surface-subtle)',
                height: 44,
              }}
            />
            <button
              type="submit"
              className="btn btn-primary"
              style={{
                position: 'absolute',
                right: 4,
                top: '50%',
                transform: 'translateY(-50%)',
                minHeight: 34,
                padding: '0.35rem 0.9rem',
                borderRadius: 999,
                fontSize: '0.82rem',
              }}
            >
              Search
            </button>
          </form>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.65rem' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                fontSize: '0.85rem',
                color: 'var(--text-muted)',
                fontWeight: 600,
              }}
            >
              <span>{todayFormatted}</span>
              <span
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  border: '1px solid var(--border)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'var(--surface)',
                }}
              >
                <Calendar size={16} aria-hidden="true" />
              </span>
            </span>

            <button
              type="button"
              className="btn btn-secondary"
              style={{
                width: 38,
                minHeight: 38,
                padding: 0,
                borderRadius: '50%',
              }}
              aria-label="Show account status popup"
              onClick={() =>
                showPopup({
                  type: 'info',
                  title: `Hello, ${user.fullName}`,
                  message: `Signed in with ${user.preferredCurrency}. Manage theme & account in Settings.`,
                })
              }
            >
              <Bell size={17} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Mobile Header (no theme toggle in nav bar) */}
        <header className="mobile-header">
          <Link href="/dashboard" className="brand">
            <span className="brand-mark" aria-hidden="true">
              S
            </span>
            <span>Spendora</span>
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            {onQuickAdd ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={onQuickAdd}
                aria-label="Add transaction"
              >
                <Plus size={16} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary"
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </button>
          </div>
        </header>

        {mobileMenuOpen ? (
          <div
            className="card"
            style={{
              margin: '0.5rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem',
            }}
          >
            <form onSubmit={handleTopSearchSubmit} style={{ display: 'flex', gap: '0.4rem' }}>
              <input
                type="search"
                className="input"
                value={topQuery}
                onChange={(e) => setTopQuery(e.target.value)}
                placeholder="Search transactions..."
                aria-label="Search transactions"
              />
              <button type="submit" className="btn btn-primary">
                Go
              </button>
            </form>
            {allNavItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="btn btn-secondary"
                style={{ justifyContent: 'flex-start' }}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            ))}
          </div>
        ) : null}

        <main id="main-content" className="main-content">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {allNavItems.slice(0, 5).map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`mobile-bottom-link${active ? ' active' : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              {item.icon}
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
