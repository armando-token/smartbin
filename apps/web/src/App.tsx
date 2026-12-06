import { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import {
  canCaptureEvidence,
  canViewFinancials,
  type AuthMeResponse,
  type DemoPresenterStatus,
  type HealthReadyResponse,
  type Site,
} from '@veriwaste/contracts';
import {
  apiClient,
  ApiClientError,
  type CameraVisionResult,
  type CosmeticSlot,
  type DetectedLocationContext,
  type GamificationAwardDto,
  type PulseSummaryResponse,
} from './api/client';
import { unlockLiveAudio } from './assistant/liveAudioPlayer';
import type { LiveVoicePhase } from './assistant/useLiveVoiceConversation';
import {
  clearPulseCacheOnLogout,
  loadCachedPulseSummary,
  saveCachedPulseSummary,
  type ShopItemDefinition,
} from './utils/gamification';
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
import { useAppSkin } from './utils/skin';
import { useTheme } from './utils/theme';
import { SmartBinCaptureView } from './views/SmartBinCaptureView';
import { SmartBinPulseView, type PulseSubTab } from './views/SmartBinPulseView';
import { SupervisorEvidenceView } from './views/SupervisorEvidenceView';

export interface ShellActionEvent {
  nonce: number;
  kind: 'primary' | 'secondary';
}

export function App() {
  const { theme, toggleTheme, setTheme } = useTheme();
  const { setSkin } = useAppSkin();
  const [session, setSession] = useState<AuthMeResponse | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootAuthError, setBootAuthError] = useState<string | null>(null);
  const locale: Locale = 'en';

  const [activeTab, setActiveTab] = useState<PrimaryTabId>('capture');
  const [pulseSubTab, setPulseSubTab] = useState<PulseSubTab>('overview');
  const [navHistory, setNavHistory] = useState<Array<{ tab: PrimaryTabId; pulseSubTab: PulseSubTab }>>([]);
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
  const [pulseSummary, setPulseSummary] = useState<PulseSummaryResponse | null>(null);
  const [pulseLoading, setPulseLoading] = useState(false);
  const [pulseError, setPulseError] = useState<string | null>(null);
  const [pulseBusyActionId, setPulseBusyActionId] = useState<string | null>(null);
  const [xpToast, setXpToast] = useState<string | null>(null);
  const xpToastTimerRef = useRef<number | null>(null);
  const captureLiveFrameRef = useRef<(() => Promise<CameraVisionResult | null>) | null>(null);
  const startCameraRef = useRef<(() => Promise<boolean>) | null>(null);
  const [uploadedPhotoMeta, setUploadedPhotoMeta] = useState<{
    loaded: boolean;
    fileName: string | null;
  }>({ loaded: false, fileName: null });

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
        const initialPersona: DemoPersonaMode = status.default_persona ?? 'worker';
        setDemoPersona(allowed ? initialPersona : null);
        setTheme(
          allowed
            ? initialPersona === 'supervisor'
              ? 'dark'
              : 'light'
            : !canCaptureEvidence(session.role)
              ? 'dark'
              : 'light'
        );
      })
      .catch(() => {
        if (!cancelled) {
          setDemoPresenterStatus(null);
          setDemoPersona(null);
          setTheme(!canCaptureEvidence(session.role) ? 'dark' : 'light');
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

  const activeGpsForPulse = locationMode === 'auto' ? detectedLocation : null;
  const refreshPulseSummary = useCallback(async () => {
    if (!session || !selectedSiteId) {
      setPulseSummary(null);
      return;
    }
    setPulseLoading(true);
    setPulseError(null);
    try {
      const next = await apiClient.getPulseSummary(selectedSiteId, activeGpsForPulse);
      setPulseSummary(next);
      setSkin(next.profile.active_skin_id);
      saveCachedPulseSummary(session.org.id, session.user.id, next);
    } catch (err) {
      setPulseError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Unable to load SmartBin Pulse'
      );
    } finally {
      setPulseLoading(false);
    }
  }, [
    session?.org.id,
    session?.user.id,
    selectedSiteId,
    activeGpsForPulse?.is_san_francisco,
    setSkin,
  ]);

  useEffect(() => {
    if (!session || !selectedSiteId) {
      setPulseSummary(null);
      return;
    }
    const cached = loadCachedPulseSummary(session.org.id, session.user.id, selectedSiteId);
    if (cached) {
      setPulseSummary(cached);
      setSkin(cached.profile.active_skin_id);
    }
    void refreshPulseSummary();
  }, [session?.org.id, session?.user.id, selectedSiteId, evidenceRefreshNonce, refreshPulseSummary, setSkin]);

  const showXpToast = useCallback(
    (award: GamificationAwardDto | null | undefined, customMessage?: string) => {
      const parts: string[] = [];
      if (award) {
        const totalXp = award.xp_delta + (award.milestone_xp ?? 0);
        const totalCoins =
          award.coins_delta + (award.milestone_coins ?? 0) + (award.level_bonus_coins ?? 0);
        parts.push(`+${totalXp} XP · +${totalCoins} 🪙`);
        if (award.new_level_up) parts.push(`Lv ${award.new_level} Unlocked!`);
        if (award.newly_unlocked_badges.length > 0) {
          parts.push(`+${award.newly_unlocked_badges.length} Badge`);
        }
      }
      const msg = [parts.join(' · '), customMessage].filter(Boolean).join(' — ');
      if (!msg) return;
      setXpToast(msg);
      if (xpToastTimerRef.current !== null) {
        window.clearTimeout(xpToastTimerRef.current);
      }
      xpToastTimerRef.current = window.setTimeout(() => {
        setXpToast(null);
        xpToastTimerRef.current = null;
      }, 3600);
    },
    []
  );

  const demoPresenterEnabled = Boolean(
    session &&
      demoPresenterStatus?.enabled &&
      canCaptureEvidence(session.role) &&
      canViewFinancials(session.role)
  );
  const isSupervisorEnv = Boolean(session && (demoPersona === 'supervisor' || activeTab === 'review'));

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-env', isSupervisorEnv ? 'supervisor' : 'worker');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        theme === 'dark' ? (isSupervisorEnv ? '#0B1120' : '#141517') : '#F9F9F7'
      );
    }
  }, [isSupervisorEnv, theme]);

  useEffect(() => {
    if (!session) return;
    setAiStatus(
      activeTab === 'capture'
        ? {
            state: 'idle',
            stepLabel: 'SORT & CAPTURE',
            message:
              'Deterministic city-rule guidance works without a photo. Optional photo capture requires human label confirmation.',
          }
        : activeTab === 'pulse'
          ? {
              state: 'idle',
              stepLabel: 'PULSE & REWARDS',
              message:
                'Track your Oura-style Bin Health Ring, clean streak, SF Block League, and unlockable Calm OS skins.',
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
        // Visual focus switch + Day (Worker) / Night (Supervisor) full-app theme.
        pushHistoryEntry(activeTab, pulseSubTab);
        setDemoPersona(nextPersona);
        setActiveTab(targetTab);
        setTheme(nextPersona === 'supervisor' ? 'dark' : 'light');
      }
    );
  }

  function pushBrowserHistoryState() {
    if (typeof window !== 'undefined' && typeof window.history?.pushState === 'function') {
      try {
        window.history.pushState({ sbNav: true }, '');
      } catch {
        // Ignore restricted history state environments
      }
    }
  }

  function pushHistoryEntry(tab: PrimaryTabId, subTab: PulseSubTab) {
    setNavHistory((prev) => {
      const top = prev[prev.length - 1];
      if (top && top.tab === tab && top.pulseSubTab === subTab) {
        return prev;
      }
      return [...prev.slice(-24), { tab, pulseSubTab: subTab }];
    });
    pushBrowserHistoryState();
  }

  function openAskDrawer() {
    if (!askOpen) {
      pushBrowserHistoryState();
      setAskOpen(true);
    }
  }

  function handleSelectTab(tab: PrimaryTabId) {
    if (tab === activeTab) return;
    guardUnsavedAction(
      {
        titleEn: 'Leave Current Screen',
        confirmEn: 'Discard & Continue',
      },
      () => {
        pushHistoryEntry(activeTab, pulseSubTab);
        setActiveTab(tab);
        if (tab === 'pulse') {
          setPulseSubTab('overview');
        } else if (tab === 'review') {
          setTheme('dark');
          if (demoPresenterEnabled) setDemoPersona('supervisor');
        } else if (tab === 'capture') {
          setTheme('light');
          if (demoPresenterEnabled) setDemoPersona('worker');
        }
      }
    );
  }

  function handleSelectPulseSubTab(nextSubTab: PulseSubTab) {
    if (nextSubTab === pulseSubTab) return;
    pushHistoryEntry('pulse', pulseSubTab);
    setPulseSubTab(nextSubTab);
  }

  const handleGoBack = useCallback(() => {
    if (pendingGuard) {
      setPendingGuard(null);
      return;
    }
    if (askOpen) {
      setAskOpen(false);
      return;
    }
    if (navHistory.length > 0) {
      const target = navHistory[navHistory.length - 1]!;
      guardUnsavedAction(
        {
          titleEn: 'Return to Previous Screen',
          confirmEn: 'Discard & Go Back',
        },
        () => {
          setNavHistory((prev) => prev.slice(0, -1));
          setActiveTab(target.tab);
          setPulseSubTab(target.pulseSubTab);
          if (target.tab === 'review') {
            setTheme('dark');
            if (demoPresenterEnabled) setDemoPersona('supervisor');
          } else if (target.tab === 'capture') {
            setTheme('light');
            if (demoPresenterEnabled) setDemoPersona('worker');
          }
        }
      );
      return;
    }
    if (activeTab === 'pulse' && pulseSubTab !== 'overview') {
      setPulseSubTab('overview');
      return;
    }
    if (activeTab !== 'capture' || pulseSubTab !== 'overview') {
      guardUnsavedAction(
        {
          titleEn: 'Return to Main Screen',
          confirmEn: 'Discard & Go Home',
        },
        () => {
          setActiveTab('capture');
          setPulseSubTab('overview');
          setTheme('light');
          if (demoPresenterEnabled) setDemoPersona('worker');
        }
      );
    }
  }, [activeTab, askOpen, demoPresenterEnabled, guardUnsavedAction, navHistory, pendingGuard, pulseSubTab, setTheme]);

  const handleGoHome = useCallback(() => {
    setPendingGuard(null);
    if (activeTab === 'capture' && pulseSubTab === 'overview') {
      setAskOpen(false);
      setNavHistory([]);
      setTheme('light');
      if (demoPresenterEnabled) setDemoPersona('worker');
      return;
    }
    guardUnsavedAction(
      {
        titleEn: 'Return to Main Screen',
        confirmEn: 'Discard & Go Home',
      },
      () => {
        setAskOpen(false);
        setNavHistory([]);
        setActiveTab('capture');
        setPulseSubTab('overview');
        setTheme('light');
        if (demoPresenterEnabled) setDemoPersona('worker');
      }
    );
  }, [activeTab, demoPresenterEnabled, guardUnsavedAction, pulseSubTab, setTheme]);

  const goBackRef = useRef(handleGoBack);
  goBackRef.current = handleGoBack;
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      goBackRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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
    const isGuestSession = prevSession?.user.email === 'guest@smartbin.public';
    if (prevSession) {
      await clearOfflineQueueOnLogout(prevSession.org.id, prevSession.user.id);
      clearPulseCacheOnLogout(prevSession.org.id, prevSession.user.id);
    } else {
      await clearOfflineQueueOnLogout();
      clearPulseCacheOnLogout();
    }
    if (!isGuestSession) {
      await apiClient.logout();
    }
    setSession(null);
    setBootAuthError(null);
    setSites([]);
    setPendingGuard(null);
    setUnsavedFlowLabel(null);
    setDemoPresenterStatus(null);
    setDemoPersona(null);
    setSiteOpenTaskCount(null);
    setPulseSummary(null);
    setSkin('skin_calm_alabaster');
    setNavHistory([]);
    setPulseSubTab('overview');
    setActiveTab('capture');
    setTheme('light');
  }

  async function handleClaimDailyQuest() {
    if (!selectedSiteId || pulseBusyActionId) return;
    setPulseBusyActionId('claim_daily');
    setPulseError(null);
    try {
      const res = await apiClient.claimDailyQuest(selectedSiteId);
      if (res.award) {
        showXpToast(res.award, 'Daily Quest claimed!');
      }
      await refreshPulseSummary();
    } catch (err) {
      setPulseError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Unable to claim daily quest'
      );
    } finally {
      setPulseBusyActionId(null);
    }
  }

  async function handleClaimBlockQuest() {
    if (!selectedSiteId || pulseBusyActionId) return;
    setPulseBusyActionId('claim_block');
    setPulseError(null);
    try {
      const res = await apiClient.claimBlockQuest(selectedSiteId);
      if (res.award) {
        showXpToast(res.award, 'Block Collective Goal claimed!');
      }
      await refreshPulseSummary();
    } catch (err) {
      setPulseError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Unable to claim block bonus'
      );
    } finally {
      setPulseBusyActionId(null);
    }
  }

  async function handlePurchaseShopItem(item: ShopItemDefinition) {
    if (!pulseSummary || pulseBusyActionId) return;
    setPulseBusyActionId(item.item_id);
    setPulseError(null);
    try {
      const res = await apiClient.purchaseShopItem({
        itemId: item.item_id,
        expectedVersion: pulseSummary.profile.expected_version,
        autoEquip: true,
      });
      setSkin(res.profile.active_skin_id);
      showXpToast(null, `${res.purchased_item.name} unlocked!`);
      await refreshPulseSummary();
    } catch (err) {
      setPulseError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Purchase failed'
      );
    } finally {
      setPulseBusyActionId(null);
    }
  }

  async function handleEquipCosmetic(slot: CosmeticSlot, itemId: string | null) {
    if (!pulseSummary || pulseBusyActionId) return;
    setPulseBusyActionId(itemId ?? slot);
    setPulseError(null);
    try {
      const res = await apiClient.equipCosmetic({
        slot,
        itemId,
        expectedVersion: pulseSummary.profile.expected_version,
      });
      setSkin(res.profile.active_skin_id);
      await refreshPulseSummary();
    } catch (err) {
      setPulseError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Equip failed'
      );
    } finally {
      setPulseBusyActionId(null);
    }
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
        onContinueAsGuest={async () => {
          const me = await apiClient.getMe();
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
  const pulseQuestReady = Boolean(
    pulseSummary &&
      ((pulseSummary.daily_quest.completed && !pulseSummary.daily_quest.claimed) ||
        (pulseSummary.block_quest.completed && !pulseSummary.block_quest.claimed))
  );

  const canGoBack = Boolean(
    pendingGuard ||
      askOpen ||
      navHistory.length > 0 ||
      activeTab !== 'capture' ||
      pulseSubTab !== 'overview'
  );
  const isHome = activeTab === 'capture' && !askOpen;

  return (
    <div className="shell sb-calm-shell">
      <SidebarNav
        session={session}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onGoHome={handleGoHome}
        theme={theme}
        onToggleTheme={toggleTheme}
        healthReady={healthReady}
        healthError={healthError}
        browserOnline={browserOnline}
        pendingQueueCount={pendingQueueCount}
        openTaskCount={siteOpenTaskCount}
        pulseStreakDays={pulseSummary?.profile.current_streak_days ?? 0}
        pulseQuestReady={pulseQuestReady}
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
          canGoBack={canGoBack}
          isHome={isHome}
          onGoBack={handleGoBack}
          onGoHome={handleGoHome}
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
          pulseSummary={pulseSummary}
          demoPresenterEnabled={demoPresenterEnabled}
          demoPersona={demoPersona}
          onSelectDemoPersona={handleSelectDemoPersona}
          askOpen={askOpen}
          livePhase={livePhase}
          onToggleAsk={() => {
            if (askOpen) setAskOpen(false);
            else openAskDrawer();
          }}
          onStartLive={() => {
            unlockLiveAudio();
            const alreadyLive =
              livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking';
            if (alreadyLive) {
              if (askOpen) setAskOpen(false);
              else openAskDrawer();
              return;
            }
            openAskDrawer();
            setAskAutoLiveNonce((n) => n + 1);
          }}
          onLogout={() => void handleLogout()}
        />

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
                onEvidenceConfirmed={(award) => {
                  setEvidenceRefreshNonce((n) => n + 1);
                  if (award) showXpToast(award, 'Clean photo verified!');
                }}
                onGamificationReward={(award, msg) => {
                  showXpToast(award, msg);
                  void refreshPulseSummary();
                }}
                onUnsavedChange={setUnsavedFlowLabel}
                onAiStatus={reportAiStatus}
                latestVision={latestVision}
                onVisionResult={setLatestVision}
                onCameraLiveActiveChange={setCameraLiveActive}
                liveActive={
                  livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking'
                }
                livePhase={livePhase}
                liveAutoFillCommand={liveAutoFillCommand}
                cameraScanRequestNonce={cameraScanRequestNonce}
                captureLiveFrameRef={captureLiveFrameRef}
                startCameraRef={startCameraRef}
                onUploadedPhotoChange={setUploadedPhotoMeta}
                onStartLiveWithCamera={(vision) => {
                  if (vision !== undefined) setLatestVision(vision);
                  openAskDrawer();
                  if (livePhase === 'off' || livePhase === 'error') {
                    setAskAutoLiveNonce((n) => n + 1);
                  }
                }}
              />
            )}

            {activeTab === 'pulse' && (
              <SmartBinPulseView
                session={session}
                sites={sites}
                selectedSiteId={selectedSiteId}
                detectedLocation={activeGpsLocation}
                summary={pulseSummary}
                loading={pulseLoading}
                error={pulseError}
                busyActionId={pulseBusyActionId}
                subTab={pulseSubTab}
                onSelectSubTab={handleSelectPulseSubTab}
                onGoBack={handleGoBack}
                onGoHome={handleGoHome}
                onRefresh={() => void refreshPulseSummary()}
                onClaimDailyQuest={handleClaimDailyQuest}
                onClaimBlockQuest={handleClaimBlockQuest}
                onPurchaseItem={handlePurchaseShopItem}
                onEquipCosmetic={handleEquipCosmetic}
                onNavigateTab={handleSelectTab}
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
                onGoBack={handleGoBack}
                onGoHome={handleGoHome}
                onActionClosed={(award) => {
                  setEvidenceRefreshNonce((n) => n + 1);
                  if (award) showXpToast(award, 'Corrective action verified!');
                }}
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
            activeTab={activeTab}
            pulseSummary={pulseSummary}
            autoStartLiveNonce={askAutoLiveNonce}
            latestVision={latestVision}
            detectedLocation={activeGpsLocation}
            cameraLiveActive={cameraLiveActive}
            uploadedPhotoName={uploadedPhotoMeta.loaded ? uploadedPhotoMeta.fileName : null}
            captureLiveFrameNow={() =>
              captureLiveFrameRef.current
                ? captureLiveFrameRef.current()
                : Promise.resolve(latestVision)
            }
            onRequestStartCamera={() => {
              setActiveTab('capture');
              if (startCameraRef.current) {
                void startCameraRef.current();
              } else {
                window.setTimeout(() => void startCameraRef.current?.(), 120);
              }
            }}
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
            onOpen={() => openAskDrawer()}
            onClose={() => setAskOpen(false)}
            onGoBack={handleGoBack}
            onGoHome={handleGoHome}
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
          pulseBadge={pulseQuestReady}
          onSelectTab={handleSelectTab}
        />
      </div>

      {xpToast && (
        <div className="sb-xp-toast" role="status" aria-live="polite" data-testid="pulse-xp-toast">
          <Sparkles size={15} aria-hidden="true" />
          <span>{xpToast}</span>
        </div>
      )}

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
