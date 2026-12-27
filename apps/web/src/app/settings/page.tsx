'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Laptop, LogIn, LogOut, Sliders, Trash2, UserCheck } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  SUPPORTED_DATE_FORMATS,
  type CurrencyCode,
  type DateFormatOption,
  type SessionInfoDto,
  type UserProfile,
} from '@spendora/shared';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthContext';
import { PasswordInput } from '@/components/PasswordInput';
import { usePopup } from '@/components/PopupContext';
import { ErrorState } from '@/components/StateViews';
import { ThemeToggle } from '@/components/ThemeContext';
import { SpendoraApiError, apiRequest } from '@/lib/api';

type SettingsTab = 'profile' | 'security' | 'preferences' | 'sessions';

export default function SettingsPage() {
  const { user, setUser, signOut } = useAuth();
  const { showPopup, confirm } = usePopup();
  const router = useRouter();

  const [tab, setTab] = useState<SettingsTab>('profile');

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [preferredCurrency, setPreferredCurrency] = useState<CurrencyCode>(
    user?.preferredCurrency ?? 'USD',
  );
  const [timezone, setTimezone] = useState(user?.timezone ?? 'UTC');
  const [dateFormat, setDateFormat] = useState<DateFormatOption>(
    user?.dateFormat ?? 'YYYY-MM-DD',
  );
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const [sessions, setSessions] = useState<SessionInfoDto[]>([]);
  const [error, setError] = useState<SpendoraApiError | null>(null);

  useEffect(() => {
    if (user) {
      setFullName(user.fullName);
      setPreferredCurrency(user.preferredCurrency);
      setTimezone(user.timezone);
      setDateFormat(user.dateFormat);
    }
  }, [user]);

  const loadSessions = useCallback(async () => {
    try {
      const sessRes = await apiRequest<{ items: SessionInfoDto[] }>('/auth/sessions');
      setSessions(sessRes.items);
    } catch (err) {
      if (err instanceof SpendoraApiError) setError(err);
    }
  }, []);

  useEffect(() => {
    if (user) {
      void loadSessions();
    }
  }, [user, loadSessions]);

  const initials = useMemo(() => {
    const parts = (user?.fullName ?? 'SP').trim().split(/\s+/);
    return parts
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('');
  }, [user?.fullName]);

  const handleSavePrefs = async (e: FormEvent) => {
    e.preventDefault();
    if (savingPrefs) return;
    setSavingPrefs(true);
    setError(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/auth/preferences', {
        method: 'PATCH',
        body: {
          fullName: fullName.trim(),
          preferredCurrency,
          timezone: timezone.trim(),
          dateFormat,
        },
      });
      setUser(res.user);
      showPopup({
        type: 'success',
        title: 'Settings saved',
        message: 'Your profile and display preferences were updated.',
      });
    } catch (err) {
      if (err instanceof SpendoraApiError) {
        setError(err);
        showPopup({ type: 'error', title: 'Update failed', message: err.message });
      }
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (savingPw) return;

    if (newPassword !== confirmPassword) {
      showPopup({
        type: 'error',
        title: 'Passwords do not match',
        message: 'New password and confirm password must match.',
      });
      return;
    }

    setSavingPw(true);
    setError(null);
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showPopup({
        type: 'success',
        title: 'Password updated',
        message: 'Other active sessions have been revoked.',
      });
      await loadSessions();
    } catch (err) {
      if (err instanceof SpendoraApiError) {
        setError(err);
        showPopup({ type: 'error', title: 'Password change failed', message: err.message });
      }
    } finally {
      setSavingPw(false);
    }
  };

  const handleRevokeSession = async (id: string) => {
    const accepted = await confirm({
      title: 'Revoke Session?',
      message: 'This device will be signed out immediately.',
      confirmLabel: 'Revoke',
      tone: 'danger',
    });
    if (!accepted) return;

    try {
      await apiRequest(`/auth/sessions/${id}`, { method: 'DELETE' });
      showPopup({ type: 'success', title: 'Session revoked' });
      await loadSessions();
    } catch (err) {
      if (err instanceof SpendoraApiError) {
        setError(err);
        showPopup({ type: 'error', title: 'Failed to revoke session', message: err.message });
      }
    }
  };

  const handleSignOut = async () => {
    const accepted = await confirm({
      title: 'Sign out of Spendora?',
      message: 'You will return to the Sign-In screen.',
      confirmLabel: 'Sign Out',
      tone: 'primary',
    });
    if (!accepted) return;
    await signOut();
    showPopup({ type: 'info', title: 'Signed out', message: 'See you soon!' });
    router.replace('/login');
  };

  const handleSwitchAccount = async () => {
    const accepted = await confirm({
      title: 'Switch Account / Sign In?',
      message: 'Your current session will sign out so you can sign in with another account.',
      confirmLabel: 'Continue to Sign In',
      tone: 'primary',
    });
    if (!accepted) return;
    await signOut();
    router.replace('/login');
  };

  const handleDeleteAccount = async () => {
    const accepted = await confirm({
      title: 'Delete Account Permanently?',
      message:
        'Permanently delete your Spendora account and all personal transactions and budgets? This action cannot be undone.',
      confirmLabel: 'Delete Permanently',
      tone: 'danger',
    });
    if (!accepted) return;

    try {
      await apiRequest('/auth/account', { method: 'DELETE' });
      setUser(null);
      showPopup({ type: 'info', title: 'Account deleted' });
      router.replace('/');
    } catch (err) {
      if (err instanceof SpendoraApiError) {
        setError(err);
        showPopup({ type: 'error', title: 'Deletion failed', message: err.message });
      }
    }
  };

  return (
    <AppShell>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings & Security</h1>
          <p className="page-subtitle">
            Manage your profile, preferences, account access, and security
          </p>
        </div>
      </div>

      {error ? (
        <div style={{ marginBottom: '1rem' }}>
          <ErrorState error={error} />
        </div>
      ) : null}

      {/* Equal 50/50 boxes on desktop with equal height */}
      <div className="grid-equal-2">
        {/* Left Equal Box: Account & Authentication */}
        <aside
          className="card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '1.25rem',
            height: '100%',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '0.55rem', paddingTop: '0.5rem' }}>
            <div
              aria-hidden="true"
              style={{
                width: 80,
                height: 80,
                borderRadius: '50%',
                background: 'linear-gradient(135deg, #0b74ff 0%, #38bdf8 100%)',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '1.5rem',
              }}
            >
              {initials}
            </div>
            <div style={{ fontWeight: 800, fontSize: '1.18rem', marginTop: '0.25rem' }}>
              {user?.fullName}
            </div>
            <div style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>{user?.email}</div>
            <span className="badge badge-primary" style={{ textTransform: 'capitalize' }}>
              {user?.role.replace('_', ' ')} · {user?.preferredCurrency}
            </span>
          </div>

          <div
            style={{
              borderTop: '1px solid var(--border)',
              paddingTop: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.65rem',
            }}
          >
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', textAlign: 'center' }}>
              Account Access & Authentication
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: '100%' }}
              onClick={() => void handleSwitchAccount()}
            >
              <LogIn size={16} aria-hidden="true" />
              Sign In / Switch Account
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%' }}
              onClick={() => void handleSignOut()}
            >
              <LogOut size={16} aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </aside>

        {/* Right Equal Box: Tabbed Settings Panel (No Security Audit Events shown in user UI) */}
        <section className="card" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
          <div className="pill-tabs" role="tablist" aria-label="Settings sections" style={{ marginBottom: '1.2rem' }}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'profile'}
              className={`pill-tab${tab === 'profile' ? ' active' : ''}`}
              onClick={() => setTab('profile')}
            >
              Profile
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'security'}
              className={`pill-tab${tab === 'security' ? ' active' : ''}`}
              onClick={() => setTab('security')}
            >
              Security
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'preferences'}
              className={`pill-tab${tab === 'preferences' ? ' active' : ''}`}
              onClick={() => setTab('preferences')}
            >
              Preferences
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'sessions'}
              className={`pill-tab${tab === 'sessions' ? ' active' : ''}`}
              onClick={() => setTab('sessions')}
            >
              Sessions
            </button>
          </div>

          {tab === 'profile' ? (
            <form onSubmit={(e) => void handleSavePrefs(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <h2 style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <UserCheck size={18} color="var(--primary)" aria-hidden="true" />
                Personal Profile
              </h2>

              <div className="field">
                <label htmlFor="pref-name" className="field-label">Full Name</label>
                <input
                  id="pref-name"
                  className="input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="pref-email" className="field-label">Email Address</label>
                <input
                  id="pref-email"
                  className="input"
                  value={user?.email ?? ''}
                  disabled
                />
              </div>

              <div>
                <button type="submit" className="btn btn-primary" disabled={savingPrefs}>
                  {savingPrefs ? 'Updating...' : 'Update Profile'}
                </button>
              </div>
            </form>
          ) : null}

          {tab === 'security' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
              <form onSubmit={(e) => void handleChangePassword(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                <h2 style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <KeyRound size={18} color="var(--primary)" aria-hidden="true" />
                  Change Password
                </h2>

                <PasswordInput
                  id="cur-pw"
                  label="Current Password"
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  autoComplete="current-password"
                  required
                />

                <PasswordInput
                  id="new-pw"
                  label="New Password"
                  value={newPassword}
                  onChange={setNewPassword}
                  placeholder="Min 10 chars, upper, lower & number"
                  autoComplete="new-password"
                  required
                />

                <PasswordInput
                  id="confirm-pw"
                  label="Confirm Password"
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  placeholder="Re-enter new password"
                  autoComplete="new-password"
                  required
                />

                <div>
                  <button type="submit" className="btn btn-primary" disabled={savingPw}>
                    {savingPw ? 'Updating...' : 'Change Password'}
                  </button>
                </div>
              </form>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.9rem' }}>
                <h3 style={{ margin: '0 0 0.3rem', fontSize: '0.98rem', color: 'var(--danger)' }}>
                  Delete Account & Data
                </h3>
                <p style={{ margin: '0 0 0.7rem', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  Permanently remove your Spendora account, sessions, transactions, and budgets.
                </p>
                <button type="button" className="btn btn-danger" onClick={() => void handleDeleteAccount()}>
                  <Trash2 size={16} aria-hidden="true" />
                  Delete My Account
                </button>
              </div>
            </div>
          ) : null}

          {tab === 'preferences' ? (
            <form onSubmit={(e) => void handleSavePrefs(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <h2 style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Sliders size={18} color="var(--primary)" aria-hidden="true" />
                Display & Theme Preferences
              </h2>

              <div className="field">
                <span className="field-label">Appearance</span>
                <div>
                  <ThemeToggle />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="field">
                  <label htmlFor="pref-currency" className="field-label">Preferred Currency</label>
                  <select
                    id="pref-currency"
                    className="select"
                    value={preferredCurrency}
                    onChange={(e) => setPreferredCurrency(e.target.value as CurrencyCode)}
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="pref-datefmt" className="field-label">Date Format</label>
                  <select
                    id="pref-datefmt"
                    className="select"
                    value={dateFormat}
                    onChange={(e) => setDateFormat(e.target.value as DateFormatOption)}
                  >
                    {SUPPORTED_DATE_FORMATS.map((f) => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field">
                <label htmlFor="pref-tz" className="field-label">Timezone (IANA)</label>
                <input
                  id="pref-tz"
                  className="input"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  placeholder="UTC"
                  required
                />
              </div>

              <div>
                <button type="submit" className="btn btn-primary" disabled={savingPrefs}>
                  {savingPrefs ? 'Saving...' : 'Save Preferences'}
                </button>
              </div>
            </form>
          ) : null}

          {tab === 'sessions' ? (
            <div>
              <h2 style={{ margin: '0 0 0.85rem', fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Laptop size={18} color="var(--primary)" aria-hidden="true" />
                Active Sessions
              </h2>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Device</th>
                      <th>IP</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((s) => (
                      <tr key={s.id}>
                        <td>
                          {s.userAgent ? s.userAgent.slice(0, 36) : 'Browser session'}{' '}
                          {s.isCurrent ? <span className="badge badge-income">Current</span> : null}
                        </td>
                        <td className="mono">{s.ipAddress ?? '—'}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => void handleRevokeSession(s.id)}
                          >
                            Revoke
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}
