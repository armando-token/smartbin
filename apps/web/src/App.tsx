import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList, MapPin, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  canCaptureEvidence,
  canViewFinancials,
  type AuthMeResponse,
  type DemoPresenterStatus,
  type HealthReadyResponse,
  type Site,
} from '@veriwaste/contracts';
import { apiClient, ApiClientError } from './api/client';
import { unlockLiveAudio } from './assistant/liveAudioPlayer';
import type { LiveVoicePhase } from './assistant/useLiveVoiceConversation';
import { AiStatusStrip, type AiStripStatus } from './components/AiStatusStrip';
import { AskSmartBinPanel } from './components/AskSmartBinPanel';
import { BottomActionBar } from './components/BottomActionBar';
import { LoginView } from './components/LoginView';
import { TopBar, type DemoPersonaMode, type PrimaryTabId } from './components/TopBar';
import { TRANSLATIONS, type Locale } from './i18n/translations';
import {
  clearOfflineQueueOnLogout,
  loadPendingCaptures,
  setOfflineQueueUserScope,
} from './utils/offlineQueue';
import { normalizeJurisdiction } from './utils/sortGuidance';
import { useTheme } from './utils/theme';
import { SmartBinCaptureView } from './views/SmartBinCaptureView';
import { SupervisorEvidenceView } from './views/SupervisorEvidenceView';

export interface ShellActionEvent {
  nonce: number;
  kind: 'primary' | 'secondary';
}

export function App() {
  const { theme, toggleTheme } = useTheme();
  const [session, setSession] = useState<AuthMeResponse | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootAuthError, setBootAuthError] = useState<string | null>(null);
  const locale: Locale = 'en';

  const [activeTab, setActiveTab] = useState<PrimaryTabId>('capture');
  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState<string>('');
  const [captureNavRequest, setCaptureNavRequest] = useState<{
    tab: 'capture' | 'queue';
    nonce: number;
  } | null>(null);
  const [evidenceRefreshNonce, setEvidenceRefreshNonce] = useState(0);

  const [demoPresenterStatus, setDemoPresenterStatus] = useState<DemoPresenterStatus | null>(null);
  const [demoPersona, setDemoPersona] = useState<DemoPersonaMode | null>(null);
  const [siteOpenTaskCount, setSiteOpenTaskCount] = useState<number | null>(null);

  const [unsavedFlowLabel, setUnsavedFlowLabel] = useState<string | null>(null);
  const [pendingGuard, setPendingGuard] = useState<{
    titleEn: string;
    confirmEn: string;
    run: () => void;
  } | null>(null);

  const [healthReady, setHealthReady] = useState<HealthReadyResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingQueueCount, setPendingQueueCount] = useState(0);
  const [askOpen, setAskOpen] = useState(false);
  const [askAutoLiveNonce, setAskAutoLiveNonce] = useState(0);
  const [livePhase, setLivePhase] = useState<LiveVoicePhase>('off');

  const [aiStatus, setAiStatus] = useState<AiStripStatus>({
    state: 'idle',
    message: 'SmartBin ready — select an item to check San Francisco sorting rules before disposing.',
    stepLabel: 'READY',
  });

  const reportAiStatus = useCallback((next: AiStripStatus) => {
    setAiStatus(next);
  }, []);

  // Check active session on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const me = await apiClient.getMe();
        if (!cancelled) {
          setOfflineQueueUserScope(me.org.id, me.user.id);
          setSession(me);
          setBootAuthError(null);
        }
      } catch (err) {
        if (!cancelled && err instanceof ApiClientError && err.status !== 401) {
          setBootAuthError(`${err.code}: ${err.message}`);
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Poll health readiness periodically
  useEffect(() => {
    let cancelled = false;
    const checkHealth = async () => {
      try {
        const ready = await apiClient.getHealthReady();
        if (!cancelled) {
          setHealthReady(ready);
          setHealthError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setHealthError(err instanceof Error ? err.message : 'Health check failed');
        }
      }
    };
    void checkHealth();
    const timer = window.setInterval(() => void checkHealth(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [session?.user.id]);

  // Online/offline listeners
  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Load org-scoped sites and demo presenter metadata after auth
  useEffect(() => {
    if (!session) {
      setSites([]);
      setSelectedSiteId('');
      setPendingQueueCount(0);
      setDemoPresenterStatus(null);
      setDemoPersona(null);
      setSiteOpenTaskCount(null);
      return;
    }
    setOfflineQueueUserScope(session.org.id, session.user.id);
    let cancelled = false;
    void loadPendingCaptures(session.org.id, session.user.id).then((items) => {
      if (!cancelled) setPendingQueueCount(items.length);
    });
    void (async () => {
      try {
        const res = await apiClient.listSites();
        if (!cancelled) {
          setSites(res.sites);
          if (res.sites[0]) {
            setSelectedSiteId((prev) =>
              res.sites.some((s) => s.id === prev) ? prev : res.sites[0]!.id
            );
          }
        }
      } catch {
        // Handled per view
      }
    })();

    void apiClient
      .getDemoPresenterStatus()
      .then((status) => {
        if (cancelled) return;
        const allowed =
          status.enabled &&
          canCaptureEvidence(session.role) &&
          canViewFinancials(session.role);
        setDemoPresenterStatus(
          allowed
            ? status
            : {
                enabled: false,
                allowed_personas: [],
                default_persona: null,
                org_verified: status.org_verified,
                presenter_verified: status.presenter_verified,
              }
        );
        setDemoPersona(allowed ? (status.default_persona ?? 'worker') : null);
      })
      .catch(() => {
        if (!cancelled) {
          setDemoPresenterStatus(null);
          setDemoPersona(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [session?.org.id, session?.user.id, session?.role]);

  // Load site-scoped open corrective actions count
  useEffect(() => {
    if (!session || !selectedSiteId) {
      setSiteOpenTaskCount(null);
      return;
    }
    let cancelled = false;
    void apiClient
      .getRscoSiteSummary(selectedSiteId)
      .then((summary) => {
        if (cancelled) return;
        const openCount = summary.corrective_actions.filter((ca) => ca.status === 'open').length;
        setSiteOpenTaskCount(openCount);
      })
      .catch(() => {
        if (!cancelled) setSiteOpenTaskCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [session?.org.id, session?.user.id, selectedSiteId, evidenceRefreshNonce]);

  useEffect(() => {
    if (!session) return;
    setAiStatus(
      activeTab === 'capture'
        ? {
            state: 'idle',
            stepLabel: 'SORT & CAPTURE',
            message:
              'Deterministic city-rule guidance works offline without a photo. Optional photo capture requires human label confirmation.',
          }
        : {
            state: 'idle',
            stepLabel: 'SUPERVISOR REVIEW',
            message:
              'Review site bin observations and verify corrective action closures under authorized site scope.',
          }
    );
  }, [activeTab, session]);

  const guardUnsavedAction = useCallback(
    (meta: { titleEn: string; confirmEn: string }, run: () => void) => {
      if (unsavedFlowLabel) {
        setPendingGuard({ ...meta, run });
        return;
      }
      run();
    },
    [unsavedFlowLabel]
  );

  function confirmPendingGuard(proceed: boolean) {
    const action = pendingGuard?.run;
    setPendingGuard(null);
    if (proceed && action) {
      setUnsavedFlowLabel(null);
      action();
    }
  }

  function handleSelectDemoPersona(nextPersona: DemoPersonaMode) {
    if (!session || !demoPresenterStatus?.enabled) return;
    if (!demoPresenterStatus.allowed_personas.includes(nextPersona)) return;

    const targetTab: PrimaryTabId = nextPersona === 'worker' ? 'capture' : 'review';
    if (demoPersona === nextPersona && activeTab === targetTab) {
      return;
    }

    guardUnsavedAction(
      {
        titleEn: `Switch Demo View · ${nextPersona === 'worker' ? 'Worker' : 'Supervisor'}`,
        confirmEn: 'Discard & Switch View',
      },
      () => {
        // Visual focus switch ONLY — never alters session.role or backend permissions.
        setDemoPersona(nextPersona);
        setActiveTab(targetTab);
      }
    );
  }

  function handleSelectTab(tab: PrimaryTabId) {
    if (tab === activeTab) return;
    guardUnsavedAction(
      {
        titleEn: 'Leave Current Screen',
        confirmEn: 'Discard & Continue',
      },
      () => setActiveTab(tab)
    );
  }

  function handleRequestSiteChange(nextSiteId: string) {
    if (!nextSiteId || nextSiteId === selectedSiteId) return;
    guardUnsavedAction(
      {
        titleEn: 'Switch Site',
        confirmEn: 'Switch Site',
      },
      () => setSelectedSiteId(nextSiteId)
    );
  }

  async function handleLogout() {
    const prevSession = session;
    if (prevSession) {
      await clearOfflineQueueOnLogout(prevSession.org.id, prevSession.user.id);
    } else {
      await clearOfflineQueueOnLogout();
    }
    await apiClient.logout();
    setSession(null);
    setBootAuthError(null);
    setSites([]);
    setPendingGuard(null);
    setUnsavedFlowLabel(null);
    setDemoPresenterStatus(null);
    setDemoPersona(null);
    setSiteOpenTaskCount(null);
    setActiveTab('capture');
  }

  const activeSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );
  const jurisdiction = useMemo(() => normalizeJurisdiction(activeSite), [activeSite]);

  if (booting) {
    return (
      <div className="boot-screen">
        <div>Initializing SmartBin…</div>
      </div>
    );
  }

  if (!session) {
    return (
      <LoginView
        locale={locale}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={(me) => {
          setOfflineQueueUserScope(me.org.id, me.user.id);
          setBootAuthError(null);
          setSession(me);
        }}
        healthReady={healthReady}
        initialError={bootAuthError}
      />
    );
  }

  const t = TRANSLATIONS[locale];
  const demoPresenterEnabled = Boolean(
    demoPresenterStatus?.enabled &&
      canCaptureEvidence(session.role) &&
      canViewFinancials(session.role)
  );

  return (
    <div className="shell">
      <TopBar
        session={session}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        sites={sites}
        selectedSiteId={selectedSiteId}
        onRequestSiteChange={handleRequestSiteChange}
        locale={locale}
        theme={theme}
        onToggleTheme={toggleTheme}
        healthReady={healthReady}
        healthError={healthError}
        browserOnline={browserOnline}
        pendingQueueCount={pendingQueueCount}
        openTaskCount={siteOpenTaskCount}
        demoPresenterEnabled={demoPresenterEnabled}
        demoPersona={demoPersona}
        onSelectDemoPersona={handleSelectDemoPersona}
        askOpen={askOpen}
        livePhase={livePhase}
        onToggleAsk={() => setAskOpen((o) => !o)}
        onLogout={() => void handleLogout()}
      />

      {/* Compact SmartBin Site & Queue Telemetry Strip */}
      <div className="indicators" role="region" aria-label="Site Context" data-testid="key-telemetry-bar">
        <div className="ind" data-testid="telemetry-ind-site">
          <MapPin className="ind-icon" style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <div className="ind-stack">
            <div className="ind-label">SITE</div>
            <div className="ind-val">{activeSite ? activeSite.name : '—'}</div>
          </div>
        </div>

        <div className="ind" data-testid="telemetry-ind-jurisdiction">
          <ShieldCheck
            className="ind-icon"
            style={{ color: jurisdiction ? 'var(--green)' : 'var(--amber)' }}
            aria-hidden="true"
          />
          <div className="ind-stack">
            <div className="ind-label">CITY RULES</div>
            <div className={`ind-val ${jurisdiction ? 'is-green' : 'is-amber'}`}>
              {jurisdiction === 'us-ca-san-francisco'
                ? 'San Francisco, CA'
                : activeSite
                ? `${activeSite.city}, ${activeSite.state} (Unverified)`
                : '—'}
            </div>
          </div>
        </div>

        <div
          className="ind is-clickable"
          role="button"
          tabIndex={0}
          data-testid="telemetry-ind-tasks"
          onClick={() => handleSelectTab('review')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') handleSelectTab('review');
          }}
        >
          <ClipboardList
            className="ind-icon"
            style={{ color: (siteOpenTaskCount ?? 0) > 0 ? 'var(--amber)' : 'var(--green)' }}
            aria-hidden="true"
          />
          <div className="ind-stack">
            <div className="ind-label">OPEN ACTIONS</div>
            <div className={`ind-val ${(siteOpenTaskCount ?? 0) > 0 ? 'is-amber' : 'is-green'}`}>
              {siteOpenTaskCount === null ? '—' : `${siteOpenTaskCount} open`}
            </div>
          </div>
        </div>

        <div
          className="ind is-clickable"
          role="button"
          tabIndex={0}
          data-testid="telemetry-ind-net-queue"
          onClick={() => {
            setActiveTab('capture');
            setCaptureNavRequest((prev) => ({ tab: 'queue', nonce: (prev?.nonce ?? 0) + 1 }));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              setActiveTab('capture');
              setCaptureNavRequest((prev) => ({ tab: 'queue', nonce: (prev?.nonce ?? 0) + 1 }));
            }
          }}
        >
          {browserOnline && pendingQueueCount === 0 ? (
            <ShieldCheck className="ind-icon" style={{ color: 'var(--green)' }} aria-hidden="true" />
          ) : (
            <ShieldAlert
              className="ind-icon"
              style={{ color: browserOnline ? 'var(--amber)' : 'var(--red)' }}
              aria-hidden="true"
            />
          )}
          <div className="ind-stack">
            <div className="ind-label">NET / QUEUE</div>
            <div
              className={`ind-val ${
                !browserOnline ? 'is-red' : pendingQueueCount > 0 ? 'is-amber' : 'is-green'
              }`}
            >
              {!browserOnline
                ? `Offline${pendingQueueCount > 0 ? ` (${pendingQueueCount})` : ''}`
                : pendingQueueCount > 0
                ? `On device: ${pendingQueueCount}`
                : 'Online'}
            </div>
          </div>
        </div>
      </div>

      {demoPresenterEnabled && demoPersona && (
        <div className="sb-demo-visual-note" data-testid="demo-visual-note">
          Visual focus: <strong>{demoPersona}</strong> · Effective backend role remains{' '}
          <code>{session.role}</code>
        </div>
      )}

      {!browserOnline && (
        <div className="vw-offline-strip" role="status">
          <span>{t.offlineBanner}</span>
        </div>
      )}

      <div className="vw-workspace-body">
        <main className="viewport-area">
          {activeTab === 'capture' && (
            <SmartBinCaptureView
              session={session}
              locale={locale}
              sites={sites}
              selectedSiteId={selectedSiteId}
              onSelectSiteId={handleRequestSiteChange}
              browserOnline={browserOnline}
              navigationRequest={captureNavRequest}
              onQueueCountChange={setPendingQueueCount}
              onEvidenceConfirmed={() => setEvidenceRefreshNonce((n) => n + 1)}
              onUnsavedChange={setUnsavedFlowLabel}
              onAiStatus={reportAiStatus}
            />
          )}

          {activeTab === 'review' && (
            <SupervisorEvidenceView
              session={session}
              locale={locale}
              sites={sites}
              selectedSiteId={selectedSiteId}
              onSelectSiteId={handleRequestSiteChange}
              refreshNonce={evidenceRefreshNonce}
              onOpenTasksCountChange={setSiteOpenTaskCount}
              onAiStatus={reportAiStatus}
            />
          )}
        </main>
      </div>

      <AiStatusStrip
        status={aiStatus}
        locale={locale}
        askOpen={askOpen}
        livePhase={livePhase}
        onToggleAsk={() => setAskOpen((o) => !o)}
        onStartLive={() => {
          unlockLiveAudio();
          setAskOpen(true);
          setAskAutoLiveNonce((n) => n + 1);
        }}
      />

      <BottomActionBar
        activeTab={activeTab}
        locale={locale}
        pendingQueueCount={pendingQueueCount}
        openTaskCount={siteOpenTaskCount}
        onSelectTab={handleSelectTab}
      />

      <AskSmartBinPanel
        open={askOpen}
        locale={locale}
        session={session}
        sites={sites}
        selectedSiteId={selectedSiteId}
        autoStartLiveNonce={askAutoLiveNonce}
        onLivePhaseChange={setLivePhase}
        onOpen={() => setAskOpen(true)}
        onClose={() => setAskOpen(false)}
        onSelectSiteId={handleRequestSiteChange}
        onSelectTab={handleSelectTab}
        onOpenOfflineQueue={() => {
          setActiveTab('capture');
          setCaptureNavRequest((prev) => ({ tab: 'queue', nonce: (prev?.nonce ?? 0) + 1 }));
        }}
      />

      {pendingGuard && (
        <div className="modal-bg" role="dialog" aria-modal="true" data-testid="site-switch-guard-modal">
          <div className="modal vw-modal-card">
            <div className="vw-card-header">
              <h3 className="vw-card-title">{pendingGuard.titleEn}</h3>
            </div>
            <p className="muted">
              {`You have unsaved work in "${unsavedFlowLabel ?? 'current flow'}". Keep your current flow or discard and continue?`}
            </p>
            <div className="vw-row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button
                type="button"
                className="vw-btn vw-btn-secondary"
                data-testid="site-switch-keep-btn"
                onClick={() => confirmPendingGuard(false)}
              >
                Keep Flow
              </button>
              <button
                type="button"
                className="vw-btn vw-btn-primary"
                data-testid="site-switch-confirm-btn"
                onClick={() => confirmPendingGuard(true)}
              >
                {pendingGuard.confirmEn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
