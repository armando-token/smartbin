import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Coins,
  Flame,
  Home,
  LocateFixed,
  LogIn,
  LogOut,
  MapPin,
  MessageSquare,
  Moon,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type { AuthMeResponse, HealthReadyResponse, Site } from '@veriwaste/contracts';
import type { DetectedLocationContext, PulseSummaryResponse } from '../api/client';
import type { LiveVoicePhase } from '../assistant/useLiveVoiceConversation';
import { TRANSLATIONS, type Locale } from '../i18n/translations';
import { normalizeJurisdiction } from '../utils/sortGuidance';
import type { UiTheme } from '../utils/theme';
import { OverflowMenu } from './ui/OverflowMenu';

export type PrimaryTabId = 'capture' | 'pulse' | 'review';
export type PortalViewId = PrimaryTabId;
export type DemoPersonaMode = 'worker' | 'supervisor';

interface TopBarProps {
  session: AuthMeResponse;
  activeTab: PrimaryTabId;
  onSelectTab: (tab: PrimaryTabId) => void;
  canGoBack?: boolean;
  isHome?: boolean;
  onGoBack?: () => void;
  onGoHome?: () => void;
  sites: Site[];
  selectedSiteId: string;
  onRequestSiteChange: (siteId: string) => void;
  detectedLocation?: DetectedLocationContext | null;
  locationMode?: 'auto' | 'manual';
  locatingGps?: boolean;
  locationError?: string | null;
  onRefreshGps?: () => void;
  locale: Locale;
  theme: UiTheme;
  onToggleTheme: () => void;
  healthReady: HealthReadyResponse | null;
  healthError: string | null;
  browserOnline: boolean;
  pendingQueueCount: number;
  openTaskCount?: number | null;
  pulseSummary?: PulseSummaryResponse | null;
  demoPresenterEnabled?: boolean;
  demoPersona?: DemoPersonaMode | null;
  onSelectDemoPersona?: (persona: DemoPersonaMode) => void;
  askOpen?: boolean;
  livePhase?: LiveVoicePhase;
  onToggleAsk?: () => void;
  onStartLive?: () => void;
  onLogout: () => void;
}

export function TopBar({
  session,
  activeTab,
  onSelectTab,
  canGoBack = false,
  isHome = true,
  onGoBack,
  onGoHome,
  sites,
  selectedSiteId,
  onRequestSiteChange,
  detectedLocation = null,
  locationMode = 'auto',
  locatingGps = false,
  locationError = null,
  onRefreshGps,
  locale,
  theme,
  onToggleTheme,
  healthReady,
  healthError,
  browserOnline,
  pulseSummary = null,
  demoPresenterEnabled = false,
  demoPersona = null,
  onSelectDemoPersona,
  askOpen = false,
  livePhase = 'off',
  onToggleAsk,
  onStartLive,
  onLogout,
}: TopBarProps) {
  const t = TRANSLATIONS[locale];
  const [locMenuOpen, setLocMenuOpen] = useState(false);
  const locWrapRef = useRef<HTMLDivElement | null>(null);

  const isGuestSession = session.user.email === 'guest@smartbin.public';
  const activeSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null;
  const effectiveIsSf =
    locationMode === 'auto' && detectedLocation
      ? detectedLocation.is_san_francisco
      : normalizeJurisdiction(activeSite) === 'us-ca-san-francisco';

  const healthDotClass =
    !browserOnline || healthError || healthReady?.status === 'not_ready'
      ? 'is-danger'
      : healthReady?.status === 'degraded' || session.org.is_synthetic
      ? 'is-warn'
      : '';

  const isLiveActive =
    livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking';

  const viewTitle =
    activeTab === 'capture'
      ? 'Sort & Capture'
      : activeTab === 'pulse'
        ? 'Pulse & Rewards'
        : 'Supervisor Review';

  useEffect(() => {
    if (!locMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (locWrapRef.current && !locWrapRef.current.contains(ev.target as Node)) {
        setLocMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setLocMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [locMenuOpen]);

  const locationPillText = locatingGps
    ? 'Locating GPS…'
    : locationMode === 'auto' && detectedLocation
    ? detectedLocation.auto_matched_site && activeSite
      ? activeSite.name
      : `${detectedLocation.city}${detectedLocation.state ? `, ${detectedLocation.state}` : ''}`
    : activeSite?.name ?? 'Detecting area';

  return (
    <header className="topbar sb-calm-topbar">
      <div className="sb-topbar-left">
        {canGoBack && onGoBack && (
          <button
            type="button"
            className="sb-nav-back-btn"
            onClick={onGoBack}
            aria-label="Go back"
            title="Back to previous screen"
            data-testid="topbar-back-btn"
          >
            <ArrowLeft size={15} aria-hidden="true" />
            <span className="sb-desktop-only">Back</span>
          </button>
        )}
        {!isHome && onGoHome && (
          <button
            type="button"
            className="sb-nav-home-btn"
            onClick={onGoHome}
            aria-label="Main menu"
            title="Return to Main Screen"
            data-testid="topbar-home-btn"
          >
            <Home size={15} aria-hidden="true" />
          </button>
        )}
        <span
          className={`sb-health-dot ${healthDotClass}`}
          data-testid={session.org.is_synthetic ? 'synthetic-demo-badge' : 'system-state-tag'}
          title={session.org.is_synthetic ? t.syntheticDemoTooltip : 'System ready'}
        />

        <div className="sb-menu-wrap" ref={locWrapRef}>
          <button
            type="button"
            className="sb-location-pill"
            data-testid="auto-location-pill"
            aria-expanded={locMenuOpen}
            aria-haspopup="dialog"
            onClick={() => setLocMenuOpen((v) => !v)}
            title="Auto-detected working area"
          >
            {locationMode === 'auto' && detectedLocation ? (
              <LocateFixed size={13} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            ) : (
              <MapPin size={13} aria-hidden="true" />
            )}
            <span className="sb-location-pill-label">{locationPillText}</span>
            {locationMode === 'auto' && detectedLocation && (
              <span className="sb-gps-tag">GPS</span>
            )}
            <ChevronDown size={12} aria-hidden="true" />
          </button>

          {locMenuOpen && (
            <div
              className="sb-location-popover"
              role="dialog"
              aria-label="Working Location"
              data-testid="location-popover"
            >
              <div className="sb-location-status-block">
                <div className="sb-location-status-title">
                  {locatingGps
                    ? 'Detecting your GPS location…'
                    : locationMode === 'auto' && detectedLocation
                    ? `GPS · ${detectedLocation.city}${
                        detectedLocation.state ? `, ${detectedLocation.state}` : ''
                      }`
                    : `Manual area: ${activeSite?.name ?? '—'}`}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {detectedLocation && locationMode === 'auto'
                    ? detectedLocation.auto_matched_site && detectedLocation.nearest_site_name
                      ? `Matched nearest site: ${detectedLocation.nearest_site_name}${
                          detectedLocation.distance_km !== null
                            ? ` (${detectedLocation.distance_km} km away)`
                            : ''
                        }`
                      : detectedLocation.jurisdiction_label
                    : locationError ?? 'Tap Use my GPS location to lock onto your real area automatically.'}
                </div>
              </div>

              {onRefreshGps && (
                <button
                  type="button"
                  className="vw-btn vw-btn-primary vw-btn-sm"
                  data-testid="refresh-gps-btn"
                  disabled={locatingGps}
                  onClick={() => {
                    onRefreshGps();
                    setLocMenuOpen(false);
                  }}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>{locatingGps ? 'Detecting GPS…' : 'Use my GPS location'}</span>
                </button>
              )}

              {sites.length > 0 && (
                <label className="vw-field" style={{ marginTop: 4 }}>
                  <span style={{ fontSize: 11.5 }}>Manual area override (demo/testing)</span>
                  <select
                    className="vw-select"
                    aria-label={t.siteSelectLabel}
                    data-testid="global-site-select"
                    value={selectedSiteId}
                    onChange={(e) => {
                      onRequestSiteChange(e.target.value);
                      setLocMenuOpen(false);
                    }}
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
        </div>

        <span className="sb-topbar-divider" aria-hidden="true">
          /
        </span>
        <h1 className="sb-topbar-view-name">{viewTitle}</h1>

        {(activeSite || detectedLocation) && (
          <span
            className={`sb-desktop-only ${effectiveIsSf ? 'badge-success' : 'badge-warn'}`}
          >
            {effectiveIsSf ? 'SF Rules' : 'Non-SF'}
          </span>
        )}
      </div>

      <div className="sb-topbar-right">
        {!browserOnline && <span className="badge-warn">Offline</span>}

        {pulseSummary && (
          <button
            type="button"
            className={`sb-pulse-pill ${activeTab === 'pulse' ? 'active' : ''}`}
            onClick={() => onSelectTab('pulse')}
            data-testid="topbar-pulse-pill"
            title="Open SmartBin Pulse & Rewards"
          >
            <Flame size={12} style={{ color: 'var(--amber)' }} aria-hidden="true" />
            <span className="tabular-nums">{pulseSummary.profile.current_streak_days}</span>
            <span className="sb-pulse-pill-lvl tabular-nums">
              · Lv {pulseSummary.profile.level}
            </span>
            <Coins size={12} style={{ color: 'var(--amber)' }} aria-hidden="true" />
            <span className="tabular-nums">{pulseSummary.profile.eco_coins_balance}</span>
          </button>
        )}

        {onStartLive && (
          <button
            type="button"
            className={`sb-live-pill ${isLiveActive ? 'is-active' : ''}`}
            onClick={onStartLive}
            aria-pressed={isLiveActive}
            data-testid="strip-live-btn"
            title="Start or expand ChatGPT Live Voice"
          >
            <Radio size={13} aria-hidden="true" />
            <span>LIVE</span>
          </button>
        )}

        {onToggleAsk && (
          <button
            type="button"
            className={`sb-ask-pill ${askOpen ? 'active' : ''}`}
            onClick={onToggleAsk}
            aria-expanded={askOpen}
            title="Ask SmartBin"
            aria-label="Ask SmartBin"
            data-testid="open-ask-panel-btn"
          >
            <MessageSquare size={14} aria-hidden="true" />
            <span className="sb-ask-pill-label">Ask</span>
          </button>
        )}

        <div className="sb-mobile-only-menu">
          <OverflowMenu
            label="View preferences"
            triggerTestId="mobile-prefs-menu-btn"
            triggerIcon={<SlidersHorizontal size={17} aria-hidden="true" />}
            items={[
              {
                id: 'mobile-theme',
                label: theme === 'light' ? 'Dark charcoal mode' : 'Warm light mode',
                icon: theme === 'light' ? <Moon size={15} /> : <Sun size={15} />,
                onClick: onToggleTheme,
              },
              ...(demoPresenterEnabled && onSelectDemoPersona
                ? [
                    {
                      id: 'mobile-demo-worker',
                      label: `Worker · Day mode${demoPersona === 'worker' ? ' ✓' : ''}`,
                      icon: <Sun size={15} />,
                      dividerBefore: true,
                      onClick: () => onSelectDemoPersona('worker'),
                    },
                    {
                      id: 'mobile-demo-supervisor',
                      label: `Supervisor · Night mode${demoPersona === 'supervisor' ? ' ✓' : ''}`,
                      icon: <Moon size={15} />,
                      onClick: () => onSelectDemoPersona('supervisor'),
                    },
                  ]
                : []),
              {
                id: 'mobile-logout',
                label: isGuestSession ? 'Sign In' : 'Sign Out',
                icon: isGuestSession ? <LogIn size={15} /> : <LogOut size={15} />,
                dividerBefore: true,
                danger: !isGuestSession,
                onClick: onLogout,
              },
            ]}
          />
        </div>
      </div>
    </header>
  );
}
