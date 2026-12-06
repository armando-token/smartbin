import { useEffect, useState, type FormEvent } from 'react';
import { Moon, Sun } from 'lucide-react';
import type { AuthMeResponse, HealthReadyResponse } from '@veriwaste/contracts';
import { apiClient, ApiClientError, isBase44Mode } from '../api/client';
import { TRANSLATIONS, type Locale } from '../i18n/translations';
import type { UiTheme } from '../utils/theme';

interface LoginViewProps {
  locale: Locale;
  onToggleLocale?: (next: Locale) => void;
  theme: UiTheme;
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthMeResponse) => void;
  onContinueAsGuest?: () => Promise<void> | void;
  healthReady: HealthReadyResponse | null;
  initialError?: string | null;
}

const DEMO_ACCOUNT_HINTS = [
  { email: 'worker@smartbin.local', role: 'site_ops', org: 'SmartBin SF Pilot' },
  { email: 'supervisor@smartbin.local', role: 'zwf_partner', org: 'SmartBin SF Pilot' },
  { email: 'silvaguizado_arman01@student.smc.edu', role: 'admin_smartwaste', org: 'SmartBin SF Pilot' },
] as const;

export function LoginView({
  locale,
  theme,
  onToggleTheme,
  onAuthenticated,
  onContinueAsGuest,
  healthReady,
  initialError = null,
}: LoginViewProps) {
  const t = TRANSLATIONS[locale];
  const base44Enabled = isBase44Mode();
  const [email, setEmail] = useState('worker@smartbin.local');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const session = await apiClient.login({ email: email.trim(), password });
      onAuthenticated(session);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : 'Login failed');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleGoogleLogin() {
    setError(null);
    apiClient.loginWithGoogle();
  }

  return (
    <div className="vw-login-shell">
      <div className="vw-login-card" style={{ maxWidth: 400 }}>
        <div className="vw-login-header">
          <div className="vw-brand-lockup">
            <span className="sb-brand-chip">SB</span>
            <div>
              <div className="vw-login-title">{t.loginTitle}</div>
              <div className="vw-login-sub">{t.loginSubtitle}</div>
            </div>
          </div>
          <div className="vw-row">
            <button
              type="button"
              className="sb-icon-btn"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              data-testid="login-theme-toggle-btn"
            >
              {theme === 'light' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
            </button>
          </div>
        </div>

        {error && <div className="vw-alert-danger">{error}</div>}

        <form onSubmit={handleSubmit} className="vw-stack">
          <label className="vw-field">
            <span>{t.emailLabel}</span>
            <input
              type="email"
              className="vw-input"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="worker@smartbin.local"
            />
          </label>

          <label className="vw-field">
            <span>{t.passwordLabel}</span>
            <input
              type="password"
              className="vw-input"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </label>

          <button type="submit" className="vw-btn vw-btn-primary vw-btn-lg" disabled={submitting}>
            {submitting ? 'Authenticating…' : t.signInBtn}
          </button>

          {base44Enabled && (
            <button
              type="button"
              className="vw-btn vw-btn-secondary vw-btn-lg"
              disabled={submitting}
              onClick={handleGoogleLogin}
              data-testid="google-sso-btn"
            >
              {locale === 'es' ? 'Continuar con Google' : 'Sign in with Google'}
            </button>
          )}

          {onContinueAsGuest && (
            <button
              type="button"
              className="vw-btn vw-btn-secondary vw-btn-lg"
              disabled={submitting}
              onClick={() => {
                setError(null);
                setSubmitting(true);
                void Promise.resolve(onContinueAsGuest())
                  .catch((err) => {
                    setError(
                      err instanceof ApiClientError
                        ? `${err.code}: ${err.message}`
                        : err instanceof Error
                          ? err.message
                          : 'Public access failed'
                    );
                  })
                  .finally(() => setSubmitting(false));
              }}
              data-testid="guest-continue-btn"
            >
              Continue without login (Public Access)
            </button>
          )}
        </form>

        <details className="vw-disclosure">
          <summary>{t.demoAccountsTitle}</summary>
          <div className="vw-flat-list" style={{ marginTop: 8 }}>
            {DEMO_ACCOUNT_HINTS.map((hint) => (
              <button
                key={hint.email}
                type="button"
                className="vw-flat-row is-clickable"
                onClick={() => setEmail(hint.email)}
              >
                <div className="vw-list-top">
                  <span className="vw-list-title mono">{hint.email}</span>
                  <span className="badge-info">{hint.role}</span>
                </div>
                <div className="muted">{hint.org}</div>
              </button>
            ))}
          </div>
        </details>

        {healthReady && (
          <div className="muted" style={{ fontSize: 11.5, textAlign: 'center' }}>
            Runtime: <strong>{healthReady.status}</strong> ({healthReady.run_profile}) · Model:{' '}
            <strong>{healthReady.model_status}</strong>
          </div>
        )}
      </div>
    </div>
  );
}
