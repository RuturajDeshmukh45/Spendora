'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BarChart3,
  Check,
  Lock,
  LogIn,
  Mail,
  ShieldCheck,
  Sparkles,
  Target,
  User,
  UserPlus,
} from 'lucide-react';
import { emailSchema, type UserProfile } from '@spendora/shared';
import { useAuth } from '@/components/AuthContext';
import {
  AuthWaveBackground,
  LoginHeroIllustration,
  PaperPlaneAccent,
  RegisterHeroIllustration,
} from '@/components/AuthIllustrations';
import { PasswordInput } from '@/components/PasswordInput';
import { usePopup } from '@/components/PopupContext';
import { SpendoraApiError, apiRequest, getGoogleAuthUrl } from '@/lib/api';

function validateEmailLive(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return 'Email address is required.';
  if (/^\d+$/.test(trimmed)) {
    return 'Please enter a valid email address with @, not numbers.';
  }
  const parsed = emailSchema.safeParse(trimmed);
  if (!parsed.success) {
    return parsed.error.issues[0]?.message ?? 'Please enter a valid email address.';
  }
  return undefined;
}

interface AuthScreenProps {
  initialMode?: 'login' | 'register';
  standaloneRoutes?: boolean;
}

export function AuthScreen({
  initialMode = 'login',
  standaloneRoutes = false,
}: AuthScreenProps) {
  const { user, loading, setUser } = useAuth();
  const { showPopup } = usePopup();
  const router = useRouter();

  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!loading && user) {
      router.replace('/dashboard');
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('authError');
    if (!authError) return;
    const messages: Record<string, string> = {
      google_not_configured:
        'Google Sign-In is not configured yet. Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your server environment.',
      google_state_invalid: 'Google sign-in session expired. Please try again.',
      google_email_unverified: 'Your Google account email is not verified.',
      google_auth_failed: 'Unable to complete Google sign-in. Please try again.',
    };
    const msg = messages[authError] ?? 'Google sign-in could not be completed.';
    setErrorMsg(msg);
    showPopup({ type: 'error', title: 'Google Sign-In', message: msg });
    window.history.replaceState({}, '', window.location.pathname);
  }, [showPopup]);

  const switchMode = (nextMode: 'login' | 'register') => {
    if (standaloneRoutes) {
      router.push(nextMode === 'login' ? '/login' : '/register');
      return;
    }
    setMode(nextMode);
    setErrorMsg(null);
    setFieldErrors({});
  };

  const handleEmailChange = (nextEmail: string) => {
    setEmail(nextEmail);
    if (emailTouched || nextEmail.length > 0) {
      const err = validateEmailLive(nextEmail);
      setFieldErrors((prev) => {
        const copy = { ...prev };
        if (err) copy.email = err;
        else delete copy.email;
        return copy;
      });
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setEmailTouched(true);
    const emailErr = validateEmailLive(email);
    const localErrors: Record<string, string> = {};
    if (emailErr) localErrors.email = emailErr;
    if (mode === 'register' && !fullName.trim()) {
      localErrors.fullName = 'Full name is required.';
    }
    if (!password) {
      localErrors.password = 'Password is required.';
    }
    if (mode === 'register' && password !== confirmPassword) {
      localErrors.confirmPassword = 'Passwords do not match.';
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      showPopup({
        type: 'error',
        title: 'Check your details',
        message:
          localErrors.email ??
          localErrors.fullName ??
          localErrors.password ??
          localErrors.confirmPassword,
      });
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setFieldErrors({});

    try {
      if (mode === 'login') {
        const res = await apiRequest<{ user: UserProfile; emailSummaryQueued?: boolean }>(
          '/auth/login',
          {
            method: 'POST',
            body: { email: email.trim(), password },
          },
        );
        setUser(res.user);
        showPopup({
          type: 'success',
          title: `Welcome back, ${res.user.fullName}!`,
          message: res.emailSummaryQueued
            ? `Account summary sent to ${res.user.email}.`
            : 'Signed in to your Spendora workspace.',
        });
        router.push('/dashboard');
      } else {
        const timezone =
          typeof Intl !== 'undefined'
            ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
            : 'UTC';
        const res = await apiRequest<{ user: UserProfile; emailSummaryQueued?: boolean }>(
          '/auth/register',
          {
            method: 'POST',
            body: {
              email: email.trim(),
              password,
              fullName: fullName.trim(),
              preferredCurrency: 'USD',
              timezone,
            },
          },
        );
        setUser(res.user);
        showPopup({
          type: 'success',
          title: 'Account created!',
          message: res.emailSummaryQueued
            ? `Welcome & summary sent to ${res.user.email}.`
            : 'Welcome to Spendora. Your workspace is ready.',
        });
        router.push('/dashboard');
      }
    } catch (err) {
      if (err instanceof SpendoraApiError) {
        setErrorMsg(err.message);
        showPopup({ type: 'error', title: 'Authentication failed', message: err.message });
        if (err.details) {
          const map: Record<string, string> = {};
          for (const d of err.details) {
            map[d.field] = d.issue;
          }
          setFieldErrors(map);
        }
      } else {
        const msg = 'Unable to authenticate right now. Please try again.';
        setErrorMsg(msg);
        showPopup({ type: 'error', title: 'Connection error', message: msg });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-backdrop">
      <div className="auth-shell">
        <AuthWaveBackground />
        {mode === 'login' ? <PaperPlaneAccent /> : null}

        {/* Top Bar inside Glassmorphic Frame */}
        <header className="auth-header">
          <Link href="/" className="brand" style={{ color: '#0f172a', fontSize: '1.35rem' }}>
            <span className="brand-mark" aria-hidden="true">
              S
            </span>
            <span>Spendora</span>
          </Link>

          {mode === 'login' ? (
            <nav
              aria-label="Auth navigation"
              style={{ display: 'flex', gap: '1.65rem', fontSize: '0.92rem', fontWeight: 600, color: '#475569' }}
            >
              <Link href="/">Home</Link>
              <a href="#features">Features</a>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: 0, minHeight: 24, fontSize: '0.92rem', fontWeight: 600, color: '#475569' }}
                onClick={() =>
                  showPopup({
                    type: 'info',
                    title: 'About Spendora',
                    message: 'Personal finance tracking, budgets, reports, and 1-year daily savings.',
                  })
                }
              >
                About
              </button>
            </nav>
          ) : (
            <div style={{ fontSize: '0.9rem', color: '#475569', fontWeight: 600 }}>
              Already have an account?{' '}
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '0.2rem 0.45rem', minHeight: 30, color: '#0b74ff', fontWeight: 700 }}
                onClick={() => switchMode('login')}
              >
                Sign In →
              </button>
            </div>
          )}
        </header>

        <main id="main-content" className="auth-grid">
          {/* Left Hero Column */}
          {mode === 'login' ? (
            <section id="features" style={{ display: 'flex', flexDirection: 'column', gap: '1.05rem' }}>
              <span
                style={{
                  alignSelf: 'flex-start',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  padding: '0.38rem 0.9rem',
                  borderRadius: 999,
                  background: '#e0edff',
                  color: '#0b74ff',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                }}
              >
                <Sparkles size={14} aria-hidden="true" />
                Welcome to Spendora
              </span>

              <h1
                style={{
                  margin: 0,
                  fontSize: 'clamp(2.15rem, 4vw, 3rem)',
                  lineHeight: 1.1,
                  letterSpacing: '-0.03em',
                  color: '#0f172a',
                }}
              >
                Smarter Money.
                <br />
                <span style={{ color: '#0b74ff' }}>Brighter Future.</span>
              </h1>

              <p style={{ margin: 0, color: '#475569', fontSize: '1.02rem', maxWidth: 460 }}>
                Plan, track, and achieve your financial goals with Spendora. Take control of your
                finances today.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', marginTop: '0.15rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                  <span style={{ width: 38, height: 38, borderRadius: '50%', background: '#dbeafe', color: '#0b74ff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                    <BarChart3 size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.96rem', color: '#0f172a' }}>Track Expenses</div>
                    <div style={{ fontSize: '0.82rem', color: '#64748b' }}>in real-time</div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                  <span style={{ width: 38, height: 38, borderRadius: '50%', background: '#e0f2fe', color: '#0284c7', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                    <ShieldCheck size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.96rem', color: '#0f172a' }}>Set Budgets</div>
                    <div style={{ fontSize: '0.82rem', color: '#64748b' }}>with ease</div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                  <span style={{ width: 38, height: 38, borderRadius: '50%', background: '#ede9fe', color: '#6d28d9', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Target size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.96rem', color: '#0f172a' }}>Achieve Goals</div>
                    <div style={{ fontSize: '0.82rem', color: '#64748b' }}>stay on track</div>
                  </div>
                </div>
              </div>

              <div style={{ marginTop: '0.4rem' }}>
                <LoginHeroIllustration />
              </div>
            </section>
          ) : (
            <section id="features" style={{ display: 'flex', flexDirection: 'column', gap: '1.05rem' }}>
              <span
                style={{
                  alignSelf: 'flex-start',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  padding: '0.38rem 0.9rem',
                  borderRadius: 999,
                  background: '#e0edff',
                  color: '#0b74ff',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                }}
              >
                <Sparkles size={14} aria-hidden="true" />
                Join Spendora Today
              </span>

              <h1
                style={{
                  margin: 0,
                  fontSize: 'clamp(2.15rem, 4vw, 3rem)',
                  lineHeight: 1.1,
                  letterSpacing: '-0.03em',
                  color: '#0f172a',
                }}
              >
                Create Your
                <br />
                <span style={{ color: '#0b74ff' }}>Account</span>
              </h1>

              <p style={{ margin: 0, color: '#475569', fontSize: '1.02rem', maxWidth: 440 }}>
                Start your journey towards better financial management.
              </p>

              <ul style={{ listStyle: 'none', padding: 0, margin: '0.25rem 0', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                {['Track your expenses', 'Set smart budgets', 'Reach your goals'].map((item) => (
                  <li key={item} style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', color: '#1e293b', fontWeight: 600, fontSize: '0.96rem' }}>
                    <span style={{ width: 24, height: 24, borderRadius: '50%', background: '#0b74ff', color: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Check size={14} aria-hidden="true" />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <div style={{ marginTop: '0.4rem' }}>
                <RegisterHeroIllustration />
              </div>
            </section>
          )}

          {/* Right White Auth Card — Google ONLY (no GitHub or Microsoft) */}
          <section className="auth-card" aria-label={mode === 'login' ? 'Sign In Form' : 'Create Account Form'}>
            <div style={{ textAlign: 'center', marginBottom: '1.05rem' }}>
              {mode === 'login' ? (
                <div className="brand-mark" style={{ width: 46, height: 46, fontSize: '1.3rem', margin: '0 auto 0.65rem' }} aria-hidden="true">
                  S
                </div>
              ) : (
                <div
                  style={{
                    width: 50,
                    height: 50,
                    borderRadius: '50%',
                    background: '#e0edff',
                    color: '#0b74ff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: '0.6rem',
                  }}
                  aria-hidden="true"
                >
                  <UserPlus size={23} />
                </div>
              )}

              <h2 style={{ margin: 0, fontSize: '1.48rem', fontWeight: 800, color: '#0f172a' }}>
                {mode === 'login' ? 'Welcome Back' : 'Create Account'}
              </h2>
              <p style={{ margin: '0.25rem 0 0', color: '#64748b', fontSize: '0.9rem' }}>
                {mode === 'login'
                  ? 'Sign in to continue to your account'
                  : 'Get started with Spendora'}
              </p>
            </div>

            {mode === 'login' ? (
              <div className="auth-pill-tabs" role="tablist" aria-label="Authentication mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  className="auth-pill-tab active"
                  onClick={() => switchMode('login')}
                >
                  <LogIn size={15} aria-hidden="true" />
                  <span>Sign In</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  className="auth-pill-tab"
                  onClick={() => switchMode('register')}
                >
                  <UserPlus size={15} aria-hidden="true" />
                  <span>Create Account</span>
                </button>
              </div>
            ) : null}

            <form
              noValidate
              onSubmit={(e) => void handleSubmit(e)}
              style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}
            >
              {errorMsg ? (
                <div
                  role="alert"
                  className="badge badge-danger"
                  style={{ borderRadius: 10, padding: '0.6rem 0.75rem', justifyContent: 'flex-start' }}
                >
                  {errorMsg}
                </div>
              ) : null}

              {mode === 'register' ? (
                <div className="field">
                  <label htmlFor="auth-fullname" className="field-label" style={{ color: '#0f172a' }}>
                    Full Name
                  </label>
                  <div style={{ position: 'relative' }}>
                    <User
                      size={16}
                      aria-hidden="true"
                      style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }}
                    />
                    <input
                      id="auth-fullname"
                      type="text"
                      autoComplete="name"
                      className="input"
                      style={{ paddingLeft: '2.45rem', borderRadius: 12, background: '#ffffff', color: '#0f172a' }}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Enter your name"
                      required
                    />
                  </div>
                  {fieldErrors.fullName ? (
                    <span className="field-error">{fieldErrors.fullName}</span>
                  ) : null}
                </div>
              ) : null}

              <div className="field">
                <label htmlFor="auth-email" className="field-label" style={{ color: '#0f172a' }}>
                  Email Address
                </label>
                <div style={{ position: 'relative' }}>
                  <Mail
                    size={16}
                    aria-hidden="true"
                    style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }}
                  />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    className="input"
                    style={{ paddingLeft: '2.45rem', borderRadius: 12, background: '#ffffff', color: '#0f172a' }}
                    value={email}
                    onChange={(e) => handleEmailChange(e.target.value)}
                    onBlur={() => {
                      setEmailTouched(true);
                      const err = validateEmailLive(email);
                      setFieldErrors((prev) => {
                        const copy = { ...prev };
                        if (err) copy.email = err;
                        else delete copy.email;
                        return copy;
                      });
                    }}
                    placeholder="you@example.com"
                    aria-invalid={Boolean(fieldErrors.email)}
                    required
                  />
                </div>
                {fieldErrors.email ? (
                  <span className="field-error">{fieldErrors.email}</span>
                ) : null}
              </div>

              <PasswordInput
                id="auth-password"
                label="Password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={setPassword}
                placeholder={mode === 'login' ? 'Enter your password' : 'Create a password'}
                error={fieldErrors.password}
                leftIcon={<Lock size={16} />}
                roundedPill
                required
              />

              {mode === 'register' ? (
                <PasswordInput
                  id="auth-confirm-password"
                  label="Confirm Password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  placeholder="Confirm your password"
                  error={fieldErrors.confirmPassword}
                  leftIcon={<Lock size={16} />}
                  roundedPill
                  required
                />
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', color: '#475569', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                    />
                    <span>Remember me</span>
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ minHeight: 28, padding: '0.15rem 0.35rem', fontSize: '0.82rem', color: '#0b74ff', fontWeight: 700 }}
                    onClick={() =>
                      showPopup({
                        type: 'info',
                        title: 'Password Help',
                        message:
                          'Use Continue with Google if you registered via Google, or change your password anytime in Settings -> Security.',
                      })
                    }
                  >
                    Forgot password?
                  </button>
                </div>
              )}

              <button type="submit" className="auth-submit-btn" disabled={submitting}>
                {mode === 'login' ? (
                  <>
                    <ArrowRight size={17} aria-hidden="true" />
                    <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
                  </>
                ) : (
                  <>
                    <UserPlus size={17} aria-hidden="true" />
                    <span>{submitting ? 'Creating Account...' : 'Create Account'}</span>
                  </>
                )}
              </button>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                  color: '#64748b',
                  fontSize: '0.8rem',
                }}
              >
                <span style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
                <span>{mode === 'login' ? 'or continue with' : 'or sign up with'}</span>
                <span style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
              </div>

              {/* Google ONLY — no GitHub or Microsoft */}
              <a href={getGoogleAuthUrl()} className="auth-google-btn">
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.5 12.27c0-.85-.08-1.68-.22-2.47H12v4.67h6.46a5.52 5.52 0 0 1-2.39 3.62v3.01h3.87c2.26-2.08 3.56-5.15 3.56-8.83Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.87-3.01c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.1A12 12 0 0 0 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4-3.1Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.62l4 3.1C6.22 6.87 8.87 4.76 12 4.76Z"
                  />
                </svg>
                <span>Continue with Google</span>
              </a>

              {mode === 'login' ? (
                <div style={{ textAlign: 'center', fontSize: '0.84rem', color: '#64748b', marginTop: 2 }}>
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ minHeight: 26, padding: '0.1rem 0.35rem', color: '#0b74ff', fontWeight: 700, fontSize: '0.84rem' }}
                    onClick={() => switchMode('register')}
                  >
                    Create Account →
                  </button>
                </div>
              ) : (
                <p style={{ margin: '0.2rem 0 0', textAlign: 'center', fontSize: '0.76rem', color: '#64748b' }}>
                  By creating an account, you agree to our{' '}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ minHeight: 20, padding: 0, fontSize: '0.76rem', color: '#0b74ff', fontWeight: 600 }}
                    onClick={() =>
                      showPopup({
                        type: 'info',
                        title: 'Terms & Privacy',
                        message: 'Spendora encrypts credentials with Argon2id and secures sessions with HttpOnly cookies.',
                      })
                    }
                  >
                    Terms of Service and Privacy Policy
                  </button>
                  .
                </p>
              )}
            </form>
          </section>
        </main>
      </div>
    </div>
  );
}
