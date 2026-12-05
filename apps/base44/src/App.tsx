import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ApiErrorPayload, AuthMeResponse, LoginResponse, Site } from '@veriwaste/contracts';
import {
  Base44SdkAdapter,
  CaptureSession,
  ChunkedOfflineQueue,
  FieldScanAdapterError,
  FieldSessionController,
} from '@veriwaste/fieldscan-ui';
import { resolveBase44Config, type Base44EnvInput } from './config.js';

export interface Base44AppProps {
  env?: Base44EnvInput;
  initialSession?: AuthMeResponse | null;
  initialSites?: Site[];
  controllerOverride?: FieldSessionController;
}

export async function loginBase44Operator(params: {
  apiOrigin: string;
  email: string;
  password: string;
  fetchImpl?: typeof fetch;
}): Promise<LoginResponse> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const res = await fetchFn(`${params.apiOrigin}/api/v1/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'x-veriwaste-bridge': 'true',
    },
    body: JSON.stringify({
      email: params.email.trim(),
      password: params.password,
    }),
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!res.ok) {
    const errPayload = parsed as Partial<ApiErrorPayload> | null;
    throw new FieldScanAdapterError(
      res.status,
      errPayload?.error?.code ?? `HTTP_${res.status}`,
      errPayload?.error?.message ?? `Login failed (${res.status})`,
      errPayload?.error?.trace_id
    );
  }

  return parsed as LoginResponse;
}

export async function logoutBase44Operator(params: {
  apiOrigin: string;
  bridgeToken: string | null;
  csrfToken: string | null;
  controller?: FieldSessionController | null;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.bridgeToken) {
    headers['Authorization'] = `Bearer ${params.bridgeToken}`;
  }
  if (params.csrfToken) {
    headers['X-CSRF-Token'] = params.csrfToken;
  }

  try {
    await fetchFn(`${params.apiOrigin}/api/v1/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({}),
    });
  } catch {
    // Always proceed with local queue/memory cleanup even if network/token already expired
  } finally {
    if (params.controller) {
      await params.controller.logout();
    }
  }
}

export function isUnauthorized401Error(err: unknown): boolean {
  if (err instanceof FieldScanAdapterError) {
    return err.status === 401;
  }
  if (err instanceof Error) {
    return err.message.includes('401') || err.message.includes('VW_UNAUTHENTICATED');
  }
  return false;
}

export function Base44App({
  env,
  initialSession = null,
  initialSites = [],
  controllerOverride,
}: Base44AppProps) {
  const configResult = useMemo(() => {
    try {
      return { ok: true as const, config: resolveBase44Config(env) };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Base44 configuration error',
      };
    }
  }, [env]);

  const [session, setSession] = useState<AuthMeResponse | null>(initialSession);
  const [sites, setSites] = useState<Site[]>(initialSites);
  const [authError, setAuthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Strictly in-memory React state ONLY (never persisted to browser Web Storage or build env)
  const [bridgeToken, setBridgeToken] = useState<string | null>(
    initialSession?.bridge_token ?? null
  );
  const bridgeTokenRef = useRef<string | null>(bridgeToken);
  bridgeTokenRef.current = bridgeToken;

  const csrfTokenRef = useRef<string | null>(initialSession?.csrf_token ?? null);

  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [runtimeBridgeInput, setRuntimeBridgeInput] = useState('');

  const clearInMemoryAuth = (message: string | null = null) => {
    bridgeTokenRef.current = null;
    csrfTokenRef.current = null;
    setBridgeToken(null);
    setSession(null);
    setSites([]);
    setRuntimeBridgeInput('');
    setPasswordInput('');
    setAuthError(message);
  };

  const adapter = useMemo(() => {
    if (!configResult.ok) return null;
    return new Base44SdkAdapter({
      apiOrigin: configResult.config.apiOrigin,
      getBearerToken: () => bridgeTokenRef.current,
      getCsrfToken: () => csrfTokenRef.current,
      setCsrfToken: (tok) => {
        csrfTokenRef.current = tok;
      },
    });
  }, [configResult]);

  useEffect(() => {
    if (controllerOverride || !adapter || initialSession) return;
    let cancelled = false;
    void (async () => {
      try {
        const [me, siteList] = await Promise.all([adapter.getMe(), adapter.listSites()]);
        if (!cancelled) {
          csrfTokenRef.current = me.csrf_token;
          setSession(me);
          setSites(siteList);
          setAuthError(null);
        }
      } catch (err) {
        if (!cancelled) {
          if (isUnauthorized401Error(err)) {
            clearInMemoryAuth(null);
          } else {
            setAuthError(
              err instanceof Error ? err.message : 'Unable to authenticate with VeriWaste API'
            );
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adapter, controllerOverride, initialSession]);

  const controller = useMemo(() => {
    if (controllerOverride) return controllerOverride;
    if (!adapter || !session) return null;
    return new FieldSessionController({
      adapter,
      queue: new ChunkedOfflineQueue(),
      orgId: session.org.id,
      userId: session.user.id,
      sites,
    });
  }, [controllerOverride, adapter, session, sites]);

  useEffect(() => {
    if (controllerOverride || !controller) return;
    const unsub = controller.subscribe((nextState) => {
      const reason = nextState.queue_status.auth_revoked_reason ?? '';
      if (
        nextState.queue_status.auth_revoked_blocked &&
        (reason.includes('VW_UNAUTHENTICATED') || reason.includes('401'))
      ) {
        clearInMemoryAuth('Session or bridge token expired (401). Please sign in again.');
      }
    });
    return () => {
      unsub();
      controller.dispose();
    };
  }, [controller, controllerOverride]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!configResult.ok || !adapter) return;
    if (!emailInput.trim() || !passwordInput) {
      setAuthError('Enter email and password to sign in.');
      return;
    }
    setSubmitting(true);
    setAuthError(null);
    try {
      const loginData = await loginBase44Operator({
        apiOrigin: configResult.config.apiOrigin,
        email: emailInput,
        password: passwordInput,
      });
      const token = loginData.bridge_token ?? null;
      bridgeTokenRef.current = token;
      csrfTokenRef.current = loginData.csrf_token;
      setBridgeToken(token);

      const siteList = await adapter.listSites();
      setSession(loginData);
      setSites(siteList);
      setPasswordInput('');
      setAuthError(null);
    } catch (err) {
      if (isUnauthorized401Error(err)) {
        clearInMemoryAuth(
          err instanceof Error ? err.message : 'Invalid credentials or expired session (401).'
        );
      } else {
        setAuthError(err instanceof Error ? err.message : 'Sign in failed');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConnectRuntimeToken = async () => {
    if (!adapter) return;
    const trimmed = runtimeBridgeInput.trim();
    if (!trimmed) {
      setAuthError('Paste a runtime bridge token first.');
      return;
    }
    setSubmitting(true);
    setAuthError(null);
    bridgeTokenRef.current = trimmed;
    setBridgeToken(trimmed);
    try {
      const [me, list] = await Promise.all([adapter.getMe(), adapter.listSites()]);
      csrfTokenRef.current = me.csrf_token;
      setSession(me);
      setSites(list);
      setRuntimeBridgeInput('');
      setAuthError(null);
    } catch (err) {
      if (isUnauthorized401Error(err)) {
        clearInMemoryAuth('Runtime bridge token rejected or expired (401). Please sign in again.');
      } else {
        bridgeTokenRef.current = null;
        setBridgeToken(null);
        setAuthError(err instanceof Error ? err.message : 'Runtime token verification failed');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    if (!configResult.ok) {
      clearInMemoryAuth(null);
      return;
    }
    setSubmitting(true);
    try {
      await logoutBase44Operator({
        apiOrigin: configResult.config.apiOrigin,
        bridgeToken: bridgeTokenRef.current,
        csrfToken: csrfTokenRef.current,
        controller,
      });
    } finally {
      clearInMemoryAuth(null);
      setSubmitting(false);
    }
  };

  if (!configResult.ok && !controllerOverride) {
    return (
      <main className="base44-shell" data-surface="base44_app">
        <h1>VeriWaste FieldScan (Base44)</h1>
        <div role="alert" className="alert-danger">
          {configResult.error}
        </div>
      </main>
    );
  }

  return (
    <main className="base44-shell" data-surface="base44_app">
      <header className="base44-header">
        <div>
          <h1>VeriWaste FieldScan — Base44 Operator</h1>
          {configResult.ok && (
            <div className="muted">
              API Origin: <code>{configResult.config.apiOrigin}</code>
            </div>
          )}
        </div>
        {session && (
          <div className="row-gap">
            <div className="muted">
              {session.org.name} · {session.user.display_name} ({session.role})
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              data-testid="b44-logout-btn"
              disabled={submitting}
              onClick={() => void handleLogout()}
            >
              Sign Out
            </button>
          </div>
        )}
      </header>

      {!controller ? (
        <section className="card">
          <h2>Sign In to Operator Session</h2>
          {authError && (
            <div role="alert" className="alert-danger" data-testid="b44-auth-error">
              {authError}
            </div>
          )}
          <form onSubmit={(e) => void handleLogin(e)} className="stack-form" data-testid="b44-login-form">
            <label className="field">
              <span>Operator Email</span>
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="operator@example.com"
                autoComplete="username"
              />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                type="password"
                required
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="Enter password"
                autoComplete="current-password"
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Signing In…' : 'Sign In'}
            </button>
          </form>

          <details className="mt-md" data-testid="b44-runtime-bridge-details">
            <summary>Dev/Pilot Runtime Bridge Token</summary>
            <div className="stack-form mt-xs">
              <label className="field">
                <span>Runtime Bridge Token (stored in memory only)</span>
                <input
                  type="password"
                  value={runtimeBridgeInput}
                  onChange={(e) => setRuntimeBridgeInput(e.target.value)}
                  placeholder="Paste short-lived bridge token at runtime"
                />
              </label>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={submitting}
                onClick={() => void handleConnectRuntimeToken()}
              >
                Connect with Runtime Token
              </button>
            </div>
          </details>
        </section>
      ) : (
        <CaptureSession controller={controller} />
      )}
    </main>
  );
}

export default Base44App;
