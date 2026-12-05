import { useCallback, useEffect, useRef, useState } from 'react';
import {
  canCaptureEvidence,
  canViewFinancials,
  type AuthMeResponse,
  type DemoPresenterStatus,
  type HealthReadyResponse,
  type Site,
} from '@veriwaste/contracts';
import { apiClient, ApiClientError, type CameraVisionResult, type DetectedLocationContext } from './api/client';
import { unlockLiveAudio } from './assistant/liveAudioPlayer';
import type { LiveVoicePhase } from './assistant/useLiveVoiceConversation';
import type { LiveAutoFillCommand } from './utils/liveAutoFill';
import { AiStatusStrip, type AiStripStatus } from './components/AiStatusStrip';
import { AskSmartBinPanel } from './components/AskSmartBinPanel';
import { BottomActionBar } from './components/BottomActionBar';
import { LoginView } from './components/LoginView';
import { SidebarNav } from './components/SidebarNav';
import { TopBar, type DemoPersonaMode, type PrimaryTabId } from './components/TopBar';
import { TRANSLATIONS, type Locale } from './i18n/translations';
import {
  clearOfflineQueueOnLogout,
  loadPendingCaptures,
  setOfflineQueueUserScope,
} from './utils/offlineQueue';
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
  const [detectedLocation, setDetectedLocation] = useState<DetectedLocationContext | null>(null);
  const [locationMode, setLocationMode] = useState<'auto' | 'manual'>('auto');
  const [locatingGps, setLocatingGps] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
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
  const [latestVision, setLatestVision] = useState<CameraVisionResult | null>(null);
  const [cameraLiveActive, setCameraLiveActive] = useState(false);
  const [cameraScanRequestNonce, setCameraScanRequestNonce] = useState(0);
  const [liveAutoFillCommand, setLiveAutoFillCommand] = useState<LiveAutoFillCommand | null>(null);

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

  // Auto-detect working location from browser GPS when authorized sites load
  const detectLocationFromGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('GPS geolocation unavailable on this browser.');
      return;
    }
    setLocatingGps(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        void apiClient
          .resolveLocationContext({ latitude: lat, longitude: lng })
          .then((loc) => {
            setDetectedLocation(loc);
            setLocationMode('auto');
            setLocationError(null);
            if (loc.auto_matched_site && loc.nearest_site_id) {
              setSelectedSiteId((prev) =>
                unsavedFlowLabel ? prev : loc.nearest_site_id!
              );
            }
          })
          .catch((err) => {
            setLocationError(
              err instanceof Error ? err.message : 'Unable to resolve GPS area.'
            );
          })
          .finally(() => {
            setLocatingGps(false);
          });
      },
      (err) => {
        setLocatingGps(false);
        setLocationError(
          err?.message || 'Enable location access to auto-detect your area.'
        );
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 300_000 }
    );
  }, [unsavedFlowLabel]);

  const gpsAutoInitRef = useRef<string | null>(null);
  useEffect(() => {
    if (!session || sites.length === 0) {
      gpsAutoInitRef.current = null;
      return;
    }
    const key = `${session.user.id}:${sites.length}`;
    if (gpsAutoInitRef.current === key) return;
    gpsAutoInitRef.current = key;
    detectLocationFromGps();
  }, [session?.user.id, sites.length, detectLocationFromGps]);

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
      () => {
        setLocationMode('manual');
        setSelectedSiteId(nextSiteId);
      }
    );
  }

  function handleUseAutoLocation() {
    setLocationMode('auto');
    detectLocationFromGps();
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
  const activeGpsLocation = locationMode === 'auto' ? detectedLocation : null;
  const demoPresenterEnabled = Boolean(
    demoPresenterStatus?.enabled &&
      canCaptureEvidence(session.role) &&
      canViewFinancials(session.role)
  );

  return (
    <div className="shell sb-calm-shell">
      <SidebarNav
        session={session}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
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
        onLogout={() => void handleLogout()}
      />

      <div className="sb-shell-main">
        <TopBar
          session={session}
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          sites={sites}
          selectedSiteId={selectedSiteId}
          onRequestSiteChange={handleRequestSiteChange}
          detectedLocation={activeGpsLocation}
          locationMode={locationMode}
          locatingGps={locatingGps}
          locationError={locationError}
          onRefreshGps={handleUseAutoLocation}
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
          onStartLive={() => {
            unlockLiveAudio();
            const alreadyLive =
              livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking';
            if (alreadyLive) {
              setAskOpen((prev) => !prev);
              return;
            }
            setAskOpen(true);
            setAskAutoLiveNonce((n) => n + 1);
          }}
          onLogout={() => void handleLogout()}
        />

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
                detectedLocation={activeGpsLocation}
                locationMode={locationMode}
                locatingGps={locatingGps}
                onRefreshGps={handleUseAutoLocation}
                browserOnline={browserOnline}
                onQueueCountChange={setPendingQueueCount}
                onEvidenceConfirmed={() => setEvidenceRefreshNonce((n) => n + 1)}
                onUnsavedChange={setUnsavedFlowLabel}
                onAiStatus={reportAiStatus}
                latestVision={latestVision}
                onVisionResult={setLatestVision}
                onCameraLiveActiveChange={setCameraLiveActive}
                liveActive={
                  livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking'
                }
                liveAutoFillCommand={liveAutoFillCommand}
                cameraScanRequestNonce={cameraScanRequestNonce}
                onStartLiveWithCamera={(vision) => {
                  if (vision !== undefined) setLatestVision(vision);
                  setAskOpen(true);
                  if (livePhase === 'off' || livePhase === 'error') {
                    setAskAutoLiveNonce((n) => n + 1);
                  }
                }}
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

          <AskSmartBinPanel
            open={askOpen}
            locale={locale}
            session={session}
            sites={sites}
            selectedSiteId={selectedSiteId}
            autoStartLiveNonce={askAutoLiveNonce}
            latestVision={latestVision}
            detectedLocation={activeGpsLocation}
            cameraLiveActive={cameraLiveActive}
            onRequestCameraScan={() => {
              setActiveTab('capture');
              setCameraScanRequestNonce((n) => n + 1);
            }}
            onLiveAutoFill={(cmd) => {
              setActiveTab('capture');
              setLiveAutoFillCommand((prev) => ({
                ...cmd,
                nonce: (prev?.nonce ?? 0) + 1,
              }));
            }}
            onLivePhaseChange={setLivePhase}
            onOpen={() => setAskOpen(true)}
            onClose={() => setAskOpen(false)}
            onSelectSiteId={handleRequestSiteChange}
            onSelectTab={handleSelectTab}
          />
        </div>

        <AiStatusStrip status={aiStatus} locale={locale} livePhase={livePhase} />

        <BottomActionBar
          activeTab={activeTab}
          locale={locale}
          pendingQueueCount={pendingQueueCount}
          openTaskCount={siteOpenTaskCount}
          onSelectTab={handleSelectTab}
        />
      </div>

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
