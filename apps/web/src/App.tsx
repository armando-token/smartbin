import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import {
  canCaptureEvidence,
  canViewFinancials,
  canViewTraces,
  type AuditListItem,
  type AuthMeResponse,
  type DemoPresenterStatus,
  type HealthReadyResponse,
  type Site,
  type WatchdogAlertDto,
} from '@veriwaste/contracts';
import { apiClient, ApiClientError } from './api/client';
import {
  getDestinationById,
  type AiOversightSubTab,
  type AssistantAppControllers,
  type AssistantDestinationId,
  type AssistantOpenParams,
  type CasesSubTab,
  type ComplianceSubTab,
  type DocumentsSubTab,
} from './assistant/destinations';
import { AiStatusStrip, type AiStripStatus } from './components/AiStatusStrip';
import { unlockLiveAudio } from './assistant/liveAudioPlayer';
import type { LiveVoicePhase } from './assistant/useLiveVoiceConversation';
import { AskVeriWastePanel } from './components/AskVeriWastePanel';
import { BottomActionBar } from './components/BottomActionBar';
import {
  IndicatorsStrip,
  computeSiteTelemetryKpi,
  resolveTelemetryProfile,
  type ShellKpiSummary,
} from './components/IndicatorsStrip';
import { LoginView } from './components/LoginView';
import { ActivityDrawer, type ActivityCitation, type ActivityFeedItem } from './components/SlideOverDrawer';
import { TopBar, type DemoPersonaMode, type PrimaryTabId } from './components/TopBar';
import { TRANSLATIONS, type Locale } from './i18n/translations';
import {
  clearOfflineQueueOnLogout,
  loadPendingCaptures,
  setOfflineQueueUserScope,
} from './utils/offlineQueue';
import { useTheme } from './utils/theme';
import { AgentsWatchView } from './views/AgentsWatchView';
import { AuditCockpitView } from './views/AuditCockpitView';
import { CaptureHubView, type CaptureSubMode } from './views/CaptureHubView';
import { HomeView } from './views/HomeView';
import { IntakeUploadView } from './views/IntakeUploadView';
import { MoreHubView, type MoreSubViewId } from './views/MoreHubView';
import { RscoLedgerView } from './views/RscoLedgerView';
import { SupportTicketsView } from './views/SupportTicketsView';
import { WatchdogCenterView } from './views/WatchdogCenterView';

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

  const [activeTab, setActiveTab] = useState<PrimaryTabId>('home');
  const [moreSubView, setMoreSubView] = useState<MoreSubViewId>('hub');
  const [captureInitialMode, setCaptureInitialMode] = useState<CaptureSubMode>('fieldscan');

  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState<string>('');
  const [audits, setAudits] = useState<AuditListItem[]>([]);
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);
  const [caseOpenNonce, setCaseOpenNonce] = useState(0);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [returnAuditId, setReturnAuditId] = useState<string | null>(null);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [ticketsRefreshNonce, setTicketsRefreshNonce] = useState(0);
  const [ticketSummary, setTicketSummary] = useState<{ openCount: number; unreadCount: number }>({
    openCount: 0,
    unreadCount: 0,
  });
  const [demoPresenterStatus, setDemoPresenterStatus] = useState<DemoPresenterStatus | null>(null);
  const [demoPersona, setDemoPersona] = useState<DemoPersonaMode | null>(null);
  const [watchdogsRefreshNonce, setWatchdogsRefreshNonce] = useState(0);
  const [watchdogSummary, setWatchdogSummary] = useState<{ activeRules: number; openAlerts: number }>({
    activeRules: 0,
    openAlerts: 0,
  });
  const [watchdogAlerts, setWatchdogAlerts] = useState<WatchdogAlertDto[]>([]);
  const [siteOpenTaskCount, setSiteOpenTaskCount] = useState<number | null>(null);
  const [focusSettingsNonce, setFocusSettingsNonce] = useState(0);

  const [docsNavRequest, setDocsNavRequest] = useState<{ tab: DocumentsSubTab; nonce: number } | null>(null);
  const [captureNavRequest, setCaptureNavRequest] = useState<{ mode: CaptureSubMode; nonce: number } | null>(null);
  const [casesNavRequest, setCasesNavRequest] = useState<{
    tab: CasesSubTab;
    nonce: number;
    siteId?: string;
  } | null>(null);
  const [rscoNavRequest, setRscoNavRequest] = useState<{
    tab: ComplianceSubTab;
    nonce: number;
    dateFilter?: string;
    highlightTicketIds?: string[];
  } | null>(null);
  const [aiNavRequest, setAiNavRequest] = useState<{ tab: AiOversightSubTab; nonce: number } | null>(null);

  const [unsavedFlowLabel, setUnsavedFlowLabel] = useState<string | null>(null);
  const [hasPendingAskProposal, setHasPendingAskProposal] = useState(false);
  const [clearPendingProposalNonce, setClearPendingProposalNonce] = useState(0);
  const [pendingGuard, setPendingGuard] = useState<{
    titleEs: string;
    titleEn: string;
    confirmEs: string;
    confirmEn: string;
    run: () => void;
  } | null>(null);

  const [healthReady, setHealthReady] = useState<HealthReadyResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingQueueCount, setPendingQueueCount] = useState(0);

  const [auditsLoaded, setAuditsLoaded] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [askAutoLiveNonce, setAskAutoLiveNonce] = useState(0);
  const [livePhase, setLivePhase] = useState<LiveVoicePhase>('off');
  const [unreadActivityCount, setUnreadActivityCount] = useState(0);

  const [aiStatus, setAiStatus] = useState<AiStripStatus>({
    state: 'idle',
    message: 'VeriWaste OS ready — select a site or review an invoice to get started.',
    stepLabel: 'READY',
  });
  const [activityLog, setActivityLog] = useState<ActivityFeedItem[]>([
    {
      id: 'boot-1',
      author: 'DETERMINISTIC ENGINE',
      time: 'NOW',
      text: 'Integer minor-cent engine, HALF_UP rational rate math, and fail-closed RBAC active.',
      tone: 'assistant',
      citations: [
        { label: 'Cases', view: 'cases' },
        { label: 'RSCO Compliance', view: 'more', subView: 'compliance' },
      ],
    },
  ]);

  const reportAiStatus = useCallback(
    (next: AiStripStatus, logCitation?: ActivityCitation[]) => {
      setAiStatus(next);
      if (logCitation && logCitation.length > 0) {
        const entry: ActivityFeedItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          author: next.stepLabel,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          text: next.message,
          tone: 'assistant',
          citations: logCitation,
        };
        setActivityLog((prev) => [entry, ...prev].slice(0, 30));
        if (!activityOpen) {
          setUnreadActivityCount((c) => Math.min(99, c + 1));
        }
      }
    },
    [activityOpen]
  );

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

  // Poll /health/ready periodically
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

  const refreshAuditsSummary = useCallback(async () => {
    if (!session || !canViewFinancials(session.role)) return;
    try {
      const auditsRes = await apiClient.listAudits();
      setAudits(auditsRes ?? []);
      setAuditsLoaded(true);
    } catch {
      // Non-fatal KPI indicator refresh
    }
  }, [session?.org.id, session?.user.id, session?.role]);

  const refreshWatchdogsReadOnly = useCallback(async () => {
    if (!session) return;
    try {
      const res = await apiClient.listWatchdogs();
      setWatchdogAlerts(res.alerts ?? []);
      setWatchdogSummary({
        activeRules: res.summary.active_rules,
        openAlerts: res.summary.open_alerts,
      });
    } catch {
      // Non-fatal watchdog summary refresh
    }
  }, [session?.org.id, session?.user.id, session?.role]);

  const kpiSummary = useMemo<ShellKpiSummary | null>(() => {
    if (!session || !canViewFinancials(session.role) || !auditsLoaded) return null;
    return computeSiteTelemetryKpi(audits, selectedSiteId);
  }, [session, audits, auditsLoaded, selectedSiteId]);

  const activeSiteOpenAlerts = useMemo(() => {
    if (watchdogAlerts.length === 0) return watchdogSummary.openAlerts;
    return watchdogAlerts.filter(
      (alert) => alert.status === 'open' && (!selectedSiteId || alert.site_id === selectedSiteId)
    ).length;
  }, [watchdogAlerts, selectedSiteId, watchdogSummary.openAlerts]);

  // Load org-scoped sites and KPI summary after auth
  useEffect(() => {
    if (!session) {
      setSites([]);
      setSelectedSiteId('');
      setAudits([]);
      setAuditsLoaded(false);
      setPendingQueueCount(0);
      setDemoPresenterStatus(null);
      setDemoPersona(null);
      setWatchdogSummary({ activeRules: 0, openAlerts: 0 });
      setWatchdogAlerts([]);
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

    if (canViewFinancials(session.role)) {
      void refreshAuditsSummary();
    } else {
      setAudits([]);
      setAuditsLoaded(false);
    }

    void apiClient
      .listSupportTickets()
      .then((res) => {
        if (cancelled) return;
        setTicketSummary({
          openCount:
            res.summary.open + res.summary.in_review + res.summary.waiting_on_carrier,
          unreadCount: res.summary.unread_replies,
        });
      })
      .catch(() => {
        // Non-fatal ticket summary refresh
      });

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

    void refreshWatchdogsReadOnly();

    const onFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshWatchdogsReadOnly();
      if (canViewFinancials(session.role)) {
        void refreshAuditsSummary();
      }
      setWatchdogsRefreshNonce((n) => n + 1);
    };
    window.addEventListener('focus', onFocusOrVisible);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocusOrVisible);
    }

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocusOrVisible);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onFocusOrVisible);
      }
    };
  }, [session?.org.id, session?.user.id, session?.role, refreshAuditsSummary, refreshWatchdogsReadOnly]);

  // Load real site-scoped corrective action task count for active site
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
  }, [session?.org.id, session?.user.id, selectedSiteId]);

  // Update contextual AI strip when switching tabs/subviews
  useEffect(() => {
    if (!session) return;
    const isWorker =
      !canViewFinancials(session.role) || (Boolean(demoPresenterStatus?.enabled) && demoPersona === 'worker');
    let info = {
      step: 'HOME',
      en: isWorker
        ? 'Check pending site tasks, record field evidence, or review weight alerts.'
        : 'Monitor site financial recovery, inspect discrepancies, or review a new invoice.',
    };
    if (activeTab === 'capture') {
      info = {
        step: 'CAPTURE',
        en: 'Frame container or scale weight — saved on this device until sent.',
      };
    } else if (activeTab === 'cases') {
      info = {
        step: 'CASES',
        en: 'Inspect cent-exact differences, open source evidence/PDF, and manage disputes.',
      };
    } else if (activeTab === 'more') {
      if (moreSubView === 'documents') {
        info = {
          step: 'DOCUMENTS',
          en: 'Upload contracts, credit memos or weight tickets and edit contract clauses.',
        };
      } else if (moreSubView === 'compliance') {
        info = {
          step: 'RSCO & ZWF',
          en: 'Verify weight-ticket destinations, manage deposit bonds, and export ESG ZIPs.',
        };
      } else if (moreSubView === 'ai-oversight') {
        info = {
          step: 'AI OVERSIGHT',
          en: 'Review trace outcomes, replay deterministically, and manage Factory templates.',
        };
      } else if (moreSubView === 'tickets') {
        info = {
          step: 'SUPPORT TICKETS',
          en: 'Open support & rectification tickets and track Central Operations replies live.',
        };
      } else if (moreSubView === 'watchdog') {
        info = {
          step: 'WATCHDOG CENTER',
          en: 'Inspect daily weight watchdog rules, autonomous alerts, and linked scale tickets.',
        };
      } else {
        info = {
          step: 'MORE',
          en: 'Documents & contracts, compliance RSCO, AI oversight, and session settings.',
        };
      }
    }
    setAiStatus({
      state: 'idle',
      message: info.en,
      stepLabel: info.step,
    });
  }, [activeTab, moreSubView, locale, session, demoPresenterStatus?.enabled, demoPersona]);

  const activeUnsavedReason =
    unsavedFlowLabel ??
    (hasPendingAskProposal ? 'Pending Ask VeriWaste proposal awaiting confirmation' : null);

  const guardUnsavedAction = useCallback(
    (
      meta: { titleEs: string; titleEn: string; confirmEs: string; confirmEn: string },
      run: () => void
    ) => {
      if (activeUnsavedReason) {
        setPendingGuard({ ...meta, run });
        return;
      }
      run();
    },
    [activeUnsavedReason]
  );

  function confirmPendingGuard(proceed: boolean) {
    const action = pendingGuard?.run;
    setPendingGuard(null);
    if (proceed && action) {
      setUnsavedFlowLabel(null);
      if (hasPendingAskProposal) {
        setClearPendingProposalNonce((n) => n + 1);
        setHasPendingAskProposal(false);
      }
      action();
    }
  }

  function handleSelectDemoPersona(nextPersona: DemoPersonaMode) {
    if (!session || !demoPresenterStatus?.enabled) return;
    if (!demoPresenterStatus.allowed_personas.includes(nextPersona)) return;

    const allowCap = canCaptureEvidence(session.role);
    const allowFin = canViewFinancials(session.role);
    const targetTab: PrimaryTabId =
      nextPersona === 'worker' && allowCap
        ? 'capture'
        : nextPersona === 'supervisor' && allowFin
          ? 'cases'
          : 'more';

    if (demoPersona === nextPersona && activeTab === targetTab) {
      return;
    }

    guardUnsavedAction(
      {
        titleEs: `Cambiar vista Demo · ${nextPersona === 'worker' ? 'Worker' : 'Supervisor'}`,
        titleEn: `Switch Demo View · ${nextPersona === 'worker' ? 'Worker' : 'Supervisor'}`,
        confirmEs: 'Descartar y cambiar vista',
        confirmEn: 'Discard & Switch View',
      },
      () => {
        setDemoPersona(nextPersona);
        setReturnAuditId(null);
        // Preserve active site when still authorized in session.sites
        setSelectedSiteId((prev) =>
          sites.some((s) => s.id === prev) ? prev : sites[0]?.id ?? ''
        );
        if (targetTab === 'capture') {
          setCaptureInitialMode('fieldscan');
          setCaptureNavRequest((prev) => ({ mode: 'fieldscan', nonce: (prev?.nonce ?? 0) + 1 }));
        } else if (targetTab === 'cases') {
          setCaseOpenNonce((n) => n + 1);
        }
        setActiveTab(targetTab);
      }
    );
  }

  function handleSelectTab(tab: PrimaryTabId) {
    const perform = () => {
      if (tab !== 'more') {
        setActiveTab(tab);
        return;
      }
      setMoreSubView('hub');
      setActiveTab('more');
    };
    if (tab === activeTab && (tab !== 'more' || moreSubView === 'hub')) {
      return;
    }
    guardUnsavedAction(
      {
        titleEs: 'Cambiar de pantalla',
        titleEn: 'Leave Current Screen',
        confirmEs: 'Descartar y continuar',
        confirmEn: 'Discard & Continue',
      },
      perform
    );
  }

  function handleRequestSiteChange(nextSiteId: string) {
    if (!nextSiteId || nextSiteId === selectedSiteId) return;
    guardUnsavedAction(
      {
        titleEs: 'Cambiar de sitio',
        titleEn: 'Switch Site',
        confirmEs: 'Cambiar de sitio',
        confirmEn: 'Switch Site',
      },
      () => setSelectedSiteId(nextSiteId)
    );
  }

  function openAuditCase(auditId: string, subTab: CasesSubTab = 'lines') {
    setSelectedAuditId(auditId);
    setCasesNavRequest((prev) => ({ tab: subTab, nonce: (prev?.nonce ?? 0) + 1 }));
    setActiveTab('cases');
  }

  function openTraceFromCase(traceId: string, auditId?: string) {
    setSelectedTraceId(traceId);
    setReturnAuditId(auditId ?? selectedAuditId ?? null);
    setAiNavRequest((prev) => ({ tab: 'traces', nonce: (prev?.nonce ?? 0) + 1 }));
    setActiveTab('more');
    setMoreSubView('ai-oversight');
  }

  function goToMoreSubView(sub: MoreSubViewId) {
    const normalizedSub: MoreSubViewId = sub === 'settings' ? 'hub' : sub;
    if (normalizedSub === 'ai-oversight' && session && !canViewTraces(session.role)) {
      return;
    }
    guardUnsavedAction(
      {
        titleEs: 'Cambiar de módulo',
        titleEn: 'Leave Current Form',
        confirmEs: 'Descartar y abrir módulo',
        confirmEn: 'Discard & Open Module',
      },
      () => {
        setReturnAuditId(null);
        setActiveTab('more');
        setMoreSubView(normalizedSub);
        if (sub === 'settings') {
          setFocusSettingsNonce((n) => n + 1);
        }
      }
    );
  }

  const assistantControllers = useMemo<AssistantAppControllers>(
    () => ({
      openDocuments: (subTab = 'upload') => {
        setReturnAuditId(null);
        setDocsNavRequest((prev) => ({ tab: subTab, nonce: (prev?.nonce ?? 0) + 1 }));
        setActiveTab('more');
        setMoreSubView('documents');
      },
      openFieldScan: (mode = 'fieldscan') => {
        setCaptureInitialMode(mode);
        setCaptureNavRequest((prev) => ({ mode, nonce: (prev?.nonce ?? 0) + 1 }));
        setActiveTab('capture');
      },
      openCases: (params) => {
        const sub = params?.subTab ?? 'lines';
        if (params?.auditId) {
          setSelectedAuditId(params.auditId);
        }
        setCasesNavRequest((prev) => ({ tab: sub, nonce: (prev?.nonce ?? 0) + 1 }));
        setActiveTab('cases');
      },
      openCompliance: (subTab = 'overview', options) => {
        setReturnAuditId(null);
        if (options?.siteId && sites.some((s) => s.id === options.siteId)) {
          setSelectedSiteId(options.siteId);
        }
        setRscoNavRequest((prev) => ({
          tab: subTab,
          nonce: (prev?.nonce ?? 0) + 1,
          ...(options?.dateFilter ? { dateFilter: options.dateFilter } : {}),
          ...(options?.highlightTicketIds
            ? { highlightTicketIds: options.highlightTicketIds }
            : {}),
        }));
        setActiveTab('more');
        setMoreSubView('compliance');
      },
      openWatchdogCenter: (params) => {
        setReturnAuditId(null);
        if (params?.siteId && sites.some((s) => s.id === params.siteId)) {
          setSelectedSiteId(params.siteId);
        }
        setWatchdogsRefreshNonce((n) => n + 1);
        setActiveTab('more');
        setMoreSubView('watchdog');
      },
      openAiOversight: (params) => {
        if (session && !canViewTraces(session.role)) return;
        if (params?.traceId) setSelectedTraceId(params.traceId);
        if (params?.auditId) setReturnAuditId(params.auditId);
        else setReturnAuditId(null);
        setAiNavRequest((prev) => ({
          tab: params?.subTab ?? 'traces',
          nonce: (prev?.nonce ?? 0) + 1,
        }));
        setActiveTab('more');
        setMoreSubView('ai-oversight');
      },
      openSupportTickets: (params) => {
        setReturnAuditId(null);
        if (params?.ticketId) setSelectedTicketId(params.ticketId);
        setTicketsRefreshNonce((n) => n + 1);
        setActiveTab('more');
        setMoreSubView('tickets');
      },
    }),
    [session, sites]
  );

  function handleAssistantNavigate(
    destinationId: AssistantDestinationId,
    params?: AssistantOpenParams
  ) {
    if (!session) return;
    const dest = getDestinationById(destinationId);
    const perm = dest.checkPermission(session, params);
    if (!perm.allowed) return;
    guardUnsavedAction(
      {
        titleEs: `Cambiar a ${dest.name.es}`,
        titleEn: `Switch to ${dest.name.en}`,
        confirmEs: `Descartar y abrir ${dest.name.es}`,
        confirmEn: `Discard & Open ${dest.name.en}`,
      },
      () => {
        dest.open(assistantControllers, params);
      }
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
    setAudits([]);
    setSelectedAuditId(null);
    setSelectedTraceId(null);
    setReturnAuditId(null);
    setAuditsLoaded(false);
    setActivityOpen(false);
    setAskOpen(false);
    setPendingGuard(null);
    setUnsavedFlowLabel(null);
    setHasPendingAskProposal(false);
    setDemoPresenterStatus(null);
    setDemoPersona(null);
    setWatchdogSummary({ activeRules: 0, openAlerts: 0 });
    setWatchdogAlerts([]);
    setSiteOpenTaskCount(null);
    setActiveTab('home');
    setMoreSubView('hub');
  }

  if (booting) {
    return (
      <div className="boot-screen">
        <div>Initializing VeriWaste OS…</div>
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
  const allowTraces = canViewTraces(session.role);
  const demoPresenterEnabled = Boolean(
    demoPresenterStatus?.enabled &&
      canCaptureEvidence(session.role) &&
      canViewFinancials(session.role)
  );
  const telemetryProfile = resolveTelemetryProfile(
    session.role,
    demoPresenterEnabled,
    demoPersona
  );

  function handleOpenDiscrepancy() {
    if (!session) return;
    const role = session.role;
    guardUnsavedAction(
      {
        titleEs: 'Abrir Discrepancias',
        titleEn: 'Open Discrepancies',
        confirmEs: 'Descartar y abrir Casos',
        confirmEn: 'Discard & Open Cases',
      },
      () => {
        if (!canViewFinancials(role)) {
          setActiveTab('cases');
          return;
        }
        const siteAudits = audits.filter((a) => !selectedSiteId || a.site_id === selectedSiteId);
        const currentMatches = siteAudits.find(
          (a) => a.id === selectedAuditId && a.status !== 'closed' && (a.total_delta_minor ?? 0) > 0
        );
        const topDiscrepancy = [...siteAudits]
          .filter((a) => a.status !== 'closed' && (a.total_delta_minor ?? 0) > 0)
          .sort((a, b) => (b.total_delta_minor ?? 0) - (a.total_delta_minor ?? 0))[0];
        const target = currentMatches ?? topDiscrepancy ?? siteAudits[0] ?? null;
        setSelectedAuditId(target?.id ?? null);
        setCasesNavRequest((prev) => ({
          tab: 'lines',
          nonce: (prev?.nonce ?? 0) + 1,
          siteId: selectedSiteId,
        }));
        setActiveTab('cases');
      }
    );
  }

  function handleOpenCredited() {
    if (!session) return;
    const role = session.role;
    guardUnsavedAction(
      {
        titleEs: 'Abrir Disputas y Créditos',
        titleEn: 'Open Disputes & Credits',
        confirmEs: 'Descartar y abrir Disputas y Créditos',
        confirmEn: 'Discard & Open Disputes & Credits',
      },
      () => {
        if (!canViewFinancials(role)) {
          setActiveTab('cases');
          return;
        }
        const siteAudits = audits.filter((a) => !selectedSiteId || a.site_id === selectedSiteId);
        const currentMatches = siteAudits.find(
          (a) => a.id === selectedAuditId && (a.buckets?.credited_minor ?? 0) > 0
        );
        const topCredited = [...siteAudits]
          .filter((a) => (a.buckets?.credited_minor ?? 0) > 0)
          .sort((a, b) => (b.buckets?.credited_minor ?? 0) - (a.buckets?.credited_minor ?? 0))[0];
        const target = currentMatches ?? topCredited ?? siteAudits[0] ?? null;
        setSelectedAuditId(target?.id ?? null);
        setCasesNavRequest((prev) => ({
          tab: 'disputes',
          nonce: (prev?.nonce ?? 0) + 1,
          siteId: selectedSiteId,
        }));
        setActiveTab('cases');
      }
    );
  }

  function handleOpenOfflineQueue() {
    if (!session) return;
    const role = session.role;
    guardUnsavedAction(
      {
        titleEs: 'Abrir cola local',
        titleEn: 'Open Offline Queue',
        confirmEs: 'Descartar y abrir Cola Local',
        confirmEn: 'Discard & Open Offline Queue',
      },
      () => {
        if (canCaptureEvidence(role)) {
          assistantControllers.openDocuments('queue');
        } else {
          setReturnAuditId(null);
          setActiveTab('more');
          setMoreSubView('hub');
          setFocusSettingsNonce((n) => n + 1);
        }
      }
    );
  }

  function handleOpenTasks() {
    guardUnsavedAction(
      {
        titleEs: 'Abrir Tareas de Cumplimiento',
        titleEn: 'Open Compliance Tasks',
        confirmEs: 'Descartar y abrir Cumplimiento',
        confirmEn: 'Discard & Open Compliance',
      },
      () => {
        assistantControllers.openCompliance('overview', { siteId: selectedSiteId });
      }
    );
  }

  function handleOpenAlerts() {
    goToMoreSubView('watchdog');
  }

  function openWeightsFromShortcut(options?: {
    siteId?: string;
    dateFilter?: string;
    ticketIds?: string[];
  }) {
    guardUnsavedAction(
      {
        titleEs: 'Abrir Pesajes',
        titleEn: 'Open Weight Tickets',
        confirmEs: 'Descartar y abrir Pesajes',
        confirmEn: 'Discard & Open Weight Tickets',
      },
      () => {
        assistantControllers.openCompliance('tickets', {
          siteId: options?.siteId ?? selectedSiteId,
          dateFilter: options?.dateFilter,
          highlightTicketIds: options?.ticketIds,
        });
      }
    );
  }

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
        unreadActivityCount={unreadActivityCount}
        openWatchdogAlertCount={watchdogSummary.openAlerts}
        onOpenActivity={() => {
          setActivityOpen(true);
          setUnreadActivityCount(0);
        }}
        askOpen={askOpen}
        livePhase={livePhase}
        onToggleAsk={() => setAskOpen((prev) => !prev)}
        demoPresenterEnabled={demoPresenterEnabled}
        demoPersona={demoPersona}
        onSelectDemoPersona={handleSelectDemoPersona}
      />

      <IndicatorsStrip
        session={session}
        locale={locale}
        sites={sites}
        selectedSiteId={selectedSiteId}
        kpiSummary={kpiSummary}
        healthReady={healthReady}
        healthError={healthError}
        browserOnline={browserOnline}
        pendingQueueCount={pendingQueueCount}
        profile={telemetryProfile}
        openTaskCount={siteOpenTaskCount}
        openAlertCount={activeSiteOpenAlerts}
        onOpenTools={() => goToMoreSubView('settings')}
        onJumpToCockpit={() => handleSelectTab('cases')}
        onJumpToAgents={() => {
          if (allowTraces) goToMoreSubView('ai-oversight');
        }}
        onJumpToCapture={() => handleSelectTab('capture')}
        onOpenDiscrepancy={handleOpenDiscrepancy}
        onOpenCredited={handleOpenCredited}
        onOpenTasks={handleOpenTasks}
        onOpenAlerts={handleOpenAlerts}
        onOpenQueue={handleOpenOfflineQueue}
      />

      {!browserOnline && (
        <div className="vw-offline-strip" role="status">
          <span>{t.offlineBanner}</span>
        </div>
      )}

      <div className="vw-workspace-body">
        <main className="viewport-area">
          {activeTab === 'home' && (
            <HomeView
              session={session}
              locale={locale}
              sites={sites}
              selectedSiteId={selectedSiteId}
              browserOnline={browserOnline}
              pendingQueueCount={pendingQueueCount}
              audits={audits}
              activeProfile={telemetryProfile}
              kpiSummary={kpiSummary}
              openTaskCount={siteOpenTaskCount}
              activeSiteOpenAlerts={activeSiteOpenAlerts}
              openTicketCount={ticketSummary.openCount}
              unreadTicketCount={ticketSummary.unreadCount}
              watchdogSummary={watchdogSummary}
              onGoToCapture={() => handleSelectTab('capture')}
              onGoToCases={() => handleSelectTab('cases')}
              onOpenAudit={openAuditCase}
              onGoToDocuments={() => goToMoreSubView('documents')}
              onGoToCompliance={() => goToMoreSubView('compliance')}
              onGoToTickets={() => goToMoreSubView('tickets')}
              onGoToWatchdog={() => goToMoreSubView('watchdog')}
              onOpenQueue={handleOpenOfflineQueue}
              onOpenWeights={() => openWeightsFromShortcut({ siteId: selectedSiteId })}
              onAuditsChanged={() => void refreshAuditsSummary()}
              onUnsavedChange={setUnsavedFlowLabel}
              onAiStatus={reportAiStatus}
            />
          )}

          {activeTab === 'capture' && (
            <CaptureHubView
              session={session}
              locale={locale}
              sites={sites}
              selectedSiteId={selectedSiteId}
              onSelectSiteId={handleRequestSiteChange}
              browserOnline={browserOnline}
              pendingQueueCount={pendingQueueCount}
              initialMode={captureInitialMode}
              navigationRequest={captureNavRequest}
              onOpenAudit={openAuditCase}
              onOpenTrace={(traceId) => openTraceFromCase(traceId)}
              onQueueCountChange={setPendingQueueCount}
              onOpenWeights={() => openWeightsFromShortcut({ siteId: selectedSiteId })}
              onOpenWatchdog={() => goToMoreSubView('watchdog')}
              openWatchdogAlertCount={watchdogSummary.openAlerts}
              onUnsavedChange={setUnsavedFlowLabel}
              onAiStatus={reportAiStatus}
            />
          )}

          {activeTab === 'cases' && (
            <AuditCockpitView
              session={session}
              locale={locale}
              sites={sites}
              activeSiteId={selectedSiteId}
              selectedAuditId={selectedAuditId}
              caseOpenNonce={caseOpenNonce}
              navigationRequest={casesNavRequest}
              onSelectAuditId={setSelectedAuditId}
              onAuditsChanged={(latest) => {
                setAudits(latest);
                setAuditsLoaded(true);
              }}
              onGoToIntake={() => handleSelectTab('home')}
              onOpenTrace={(traceId, auditId) => openTraceFromCase(traceId, auditId)}
              onOpenWatchdog={() => goToMoreSubView('watchdog')}
              onOpenSiteWeights={() => openWeightsFromShortcut({ siteId: selectedSiteId })}
              openWatchdogAlertCount={watchdogSummary.openAlerts}
              onAiStatus={reportAiStatus}
            />
          )}

          {activeTab === 'more' && moreSubView === 'hub' && (
            <MoreHubView
              session={session}
              locale={locale}
              theme={theme}
              sites={sites}
              selectedSiteId={selectedSiteId}
              browserOnline={browserOnline}
              pendingQueueCount={pendingQueueCount}
              healthReady={healthReady}
              healthError={healthError}
              activeProfile={telemetryProfile}
              focusSettingsNonce={focusSettingsNonce}
              ticketSummary={ticketSummary}
              watchdogSummary={watchdogSummary}
              onSelectSiteId={handleRequestSiteChange}
              onOpenSubView={(sub) => {
                if (sub === 'settings') {
                  goToMoreSubView('settings');
                  return;
                }
                goToMoreSubView(sub);
              }}
              onOpenQueue={handleOpenOfflineQueue}
              onToggleTheme={toggleTheme}
              onLogout={() => void handleLogout()}
            />
          )}

          {activeTab === 'more' && moreSubView === 'watchdog' && (
            <WatchdogCenterView
              session={session}
              sites={sites}
              selectedSiteId={selectedSiteId}
              refreshNonce={watchdogsRefreshNonce}
              onBackToMore={() => goToMoreSubView('hub')}
              onViewWeights={({ siteId, civilDate, ticketIds }) => {
                assistantControllers.openCompliance('tickets', {
                  siteId,
                  dateFilter: civilDate,
                  highlightTicketIds: ticketIds,
                });
              }}
              onViewCase={({ auditId }) => {
                if (auditId) {
                  openAuditCase(auditId);
                } else {
                  handleSelectTab('cases');
                }
              }}
              onWatchdogsChanged={(sum) => {
                const nextActive = sum.active_rules;
                const nextAlerts = sum.open_alerts;
                setWatchdogSummary((prev) =>
                  prev.activeRules === nextActive && prev.openAlerts === nextAlerts
                    ? prev
                    : { activeRules: nextActive, openAlerts: nextAlerts }
                );
                void refreshWatchdogsReadOnly();
              }}
              onAiStatus={reportAiStatus}
            />
          )}

          {activeTab === 'more' && moreSubView === 'tickets' && (
            <SupportTicketsView
              session={session}
              sites={sites}
              audits={audits}
              selectedSiteId={selectedSiteId}
              initialTicketId={selectedTicketId}
              refreshNonce={ticketsRefreshNonce}
              onBackToMore={() => goToMoreSubView('hub')}
              onOpenAudit={(auditId) => openAuditCase(auditId)}
              onTicketsChanged={(sum) => {
                const nextOpen = sum.open + sum.in_review + sum.waiting_on_carrier;
                const nextUnread = sum.unread_replies;
                setTicketSummary((prev) =>
                  prev.openCount === nextOpen && prev.unreadCount === nextUnread
                    ? prev
                    : { openCount: nextOpen, unreadCount: nextUnread }
                );
              }}
              onAiStatus={reportAiStatus}
            />
          )}

          {activeTab === 'more' && moreSubView === 'documents' && (
            <div className="vw-stage">
              <div className="vw-subview-bar">
                <button
                  type="button"
                  className="vw-btn vw-btn-xs"
                  data-testid="back-to-more-btn"
                  onClick={() => goToMoreSubView('hub')}
                >
                  <ArrowLeft size={13} aria-hidden="true" />
                  More
                </button>
                <span className="vw-pane-title">
                  Documents &amp; Contracts
                </span>
                <span />
              </div>
              <IntakeUploadView
                session={session}
                locale={locale}
                sites={sites}
                selectedSiteId={selectedSiteId}
                onSelectSiteId={handleRequestSiteChange}
                browserOnline={browserOnline}
                navigationRequest={docsNavRequest}
                onOpenAudit={openAuditCase}
                onOpenTrace={(traceId) => openTraceFromCase(traceId)}
                onQueueCountChange={setPendingQueueCount}
                onAuditsChanged={() => void refreshAuditsSummary()}
                onUnsavedChange={setUnsavedFlowLabel}
                onAiStatus={reportAiStatus}
              />
            </div>
          )}

          {activeTab === 'more' && moreSubView === 'compliance' && (
            <RscoLedgerView
              session={session}
              locale={locale}
              sites={sites}
              selectedSiteId={selectedSiteId}
              onSelectSiteId={handleRequestSiteChange}
              navigationRequest={rscoNavRequest}
              onTasksChanged={setSiteOpenTaskCount}
              onBackToMore={() => goToMoreSubView('hub')}
              onAiStatus={reportAiStatus}
            />
          )}

          {activeTab === 'more' && moreSubView === 'ai-oversight' && (
            <AgentsWatchView
              session={session}
              locale={locale}
              sites={sites}
              selectedTraceId={selectedTraceId}
              onSelectTraceId={setSelectedTraceId}
              navigationRequest={aiNavRequest}
              returnAuditId={returnAuditId}
              onReturnToCase={() => {
                if (returnAuditId) {
                  setSelectedAuditId(returnAuditId);
                  setCaseOpenNonce((n) => n + 1);
                }
                setReturnAuditId(null);
                setActiveTab('cases');
              }}
              onBackToMore={() => {
                setReturnAuditId(null);
                setMoreSubView('hub');
              }}
              onAiStatus={reportAiStatus}
            />
          )}
        </main>

        <AskVeriWastePanel
          open={askOpen}
          locale={locale}
          session={session}
          sites={sites}
          audits={audits}
          selectedSiteId={selectedSiteId}
          selectedAuditId={selectedAuditId}
          autoStartLiveNonce={askAutoLiveNonce}
          clearPendingProposalNonce={clearPendingProposalNonce}
          onLivePhaseChange={setLivePhase}
          onPendingProposalChange={setHasPendingAskProposal}
          onOpen={() => setAskOpen(true)}
          onClose={() => setAskOpen(false)}
          onRequestSiteChange={handleRequestSiteChange}
          onExecuteNavigation={handleAssistantNavigate}
          onActionExecuted={(info) => {
            if (info.ticketId) {
              setSelectedTicketId(info.ticketId);
            }
            setTicketsRefreshNonce((n) => n + 1);
            setWatchdogsRefreshNonce((n) => n + 1);
            if (info.actionType === 'create_watchdog_rule') {
              void refreshWatchdogsReadOnly();
              reportAiStatus(
                {
                  state: 'idle',
                  stepLabel: 'WATCHDOG CREATED',
                  message: info.summary,
                },
                [{ label: 'Watchdog Center', view: 'more', subView: 'watchdog' }]
              );
              return;
            }
            void apiClient
              .listSupportTickets()
              .then((res) =>
                setTicketSummary({
                  openCount:
                    res.summary.open + res.summary.in_review + res.summary.waiting_on_carrier,
                  unreadCount: res.summary.unread_replies,
                })
              )
              .catch(() => {});
            reportAiStatus(
              {
                state: 'idle',
                stepLabel: 'ACTION EXECUTED',
                message: info.summary,
              },
              [{ label: info.ticketCode ?? 'Support Tickets', view: 'more', subView: 'tickets' }]
            );
          }}
        />
      </div>

      <AiStatusStrip
        status={aiStatus}
        locale={locale}
        askOpen={askOpen}
        livePhase={livePhase}
        onToggleAsk={() => setAskOpen((prev) => !prev)}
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
      />

      <BottomActionBar
        activeTab={activeTab}
        locale={locale}
        pendingQueueCount={pendingQueueCount}
        onSelectTab={handleSelectTab}
      />

      <ActivityDrawer
        open={activityOpen}
        locale={locale}
        items={activityLog}
        openWatchdogAlertCount={watchdogSummary.openAlerts}
        onOpenWatchdog={() => goToMoreSubView('watchdog')}
        onClose={() => setActivityOpen(false)}
        onSelectCitation={(cit) => {
          if (cit.auditId) setSelectedAuditId(cit.auditId);
          if (cit.traceId) setSelectedTraceId(cit.traceId);
          if (cit.subView) setMoreSubView(cit.subView);
          if (cit.view) {
            if (cit.view === 'cases') setCaseOpenNonce((n) => n + 1);
            setActiveTab(cit.view);
          }
        }}
      />

      {pendingGuard && (
        <div className="modal-bg" role="dialog" aria-modal="true" data-testid="site-switch-guard-modal">
          <div className="modal vw-modal-card">
            <div className="vw-card-header">
              <h3 className="vw-card-title">
                {pendingGuard.titleEn}
              </h3>
            </div>
            <p className="muted">
              {`You have unsaved work in "${activeUnsavedReason ?? 'current flow'}". Keep your current flow or discard and continue?`}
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
