import {
  Bell,
  Camera,
  FileSearch,
  Home,
  LayoutGrid,
  MessageSquare,
  Moon,
  Sun,
} from 'lucide-react';
import type { AuthMeResponse, HealthReadyResponse, Site } from '@veriwaste/contracts';
import type { LiveVoicePhase } from '../assistant/useLiveVoiceConversation';
import { TRANSLATIONS, type Locale } from '../i18n/translations';
import type { UiTheme } from '../utils/theme';

export type PrimaryTabId = 'home' | 'capture' | 'cases' | 'more';
export type PortalViewId = PrimaryTabId;
export type DemoPersonaMode = 'worker' | 'supervisor';

interface TopBarProps {
  session: AuthMeResponse;
  activeTab: PrimaryTabId;
  onSelectTab: (tab: PrimaryTabId) => void;
  sites: Site[];
  selectedSiteId: string;
  onRequestSiteChange: (siteId: string) => void;
  locale: Locale;
  onToggleLocale?: (next: Locale) => void;
  theme: UiTheme;
  onToggleTheme: () => void;
  healthReady: HealthReadyResponse | null;
  healthError: string | null;
  browserOnline: boolean;
  pendingQueueCount: number;
  unreadActivityCount: number;
  openWatchdogAlertCount?: number;
  onOpenActivity: () => void;
  askOpen?: boolean;
  livePhase?: LiveVoicePhase;
  onToggleAsk?: () => void;
  demoPresenterEnabled?: boolean;
  demoPersona?: DemoPersonaMode | null;
  onSelectDemoPersona?: (persona: DemoPersonaMode) => void;
}

export function TopBar({
  session,
  activeTab,
  onSelectTab,
  sites,
  selectedSiteId,
  onRequestSiteChange,
  locale,
  theme,
  onToggleTheme,
  healthReady,
  healthError,
  browserOnline,
  pendingQueueCount,
  unreadActivityCount,
  openWatchdogAlertCount = 0,
  onOpenActivity,
  askOpen = false,
  livePhase = 'off',
  onToggleAsk,
  demoPresenterEnabled = false,
  demoPersona = null,
  onSelectDemoPersona,
}: TopBarProps) {
  const t = TRANSLATIONS[locale];
  const stateTagClass = !browserOnline || healthError || healthReady?.status === 'not_ready'
    ? 'is-red'
    : healthReady?.status === 'degraded' || session.org.is_synthetic
    ? 'is-amber'
    : 'is-green';

  const statusText = !browserOnline
    ? 'OFFLINE'
    : healthError
    ? locale === 'es'
      ? 'SIN CONEXIÓN'
      : 'UNREACHABLE'
    : session.org.is_synthetic
    ? `DEMO · ${(healthReady?.status ?? 'ready').toUpperCase()}`
    : (healthReady?.status ?? 'ready').toUpperCase();

  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="sensor-label">{t.appName}</span>
        <span
          className={`state-tag ${stateTagClass}`}
          data-testid={session.org.is_synthetic ? 'synthetic-demo-badge' : 'system-state-tag'}
          title={session.org.is_synthetic ? t.syntheticDemoTooltip : statusText}
        >
          <span className="state-dot" aria-hidden="true" />
          <span id="systemStateText">{statusText}</span>
        </span>
      </div>

      {/* Desktop primary navigation (text + icon, hidden on <=820px where BottomNav takes over) */}
      <nav className="vw-desktop-nav" aria-label={locale === 'es' ? 'Navegación principal' : 'Primary navigation'}>
        <button
          type="button"
          className={`vw-desktop-tab ${activeTab === 'home' ? 'active' : ''}`}
          onClick={() => onSelectTab('home')}
          data-testid="desktop-tab-home"
        >
          <Home size={14} aria-hidden="true" />
          <span>{locale === 'es' ? 'Inicio' : 'Home'}</span>
        </button>

        <button
          type="button"
          className={`vw-desktop-tab ${activeTab === 'capture' ? 'active' : ''}`}
          onClick={() => onSelectTab('capture')}
          data-testid="desktop-tab-capture"
        >
          <Camera size={14} aria-hidden="true" />
          <span>{locale === 'es' ? 'Capturar' : 'Capture'}</span>
          {pendingQueueCount > 0 && <span className="vw-tb-dot" aria-hidden="true" />}
        </button>

        <button
          type="button"
          className={`vw-desktop-tab ${activeTab === 'cases' ? 'active' : ''}`}
          onClick={() => onSelectTab('cases')}
          data-testid="desktop-tab-cases"
        >
          <FileSearch size={14} aria-hidden="true" />
          <span>{locale === 'es' ? 'Casos' : 'Cases'}</span>
        </button>

        <button
          type="button"
          className={`vw-desktop-tab ${activeTab === 'more' ? 'active' : ''}`}
          onClick={() => onSelectTab('more')}
          data-testid="desktop-tab-more"
        >
          <LayoutGrid size={14} aria-hidden="true" />
          <span>{locale === 'es' ? 'Más' : 'More'}</span>
        </button>
      </nav>

      <div className="topbar-right vw-topbar-controls">
        {demoPresenterEnabled && onSelectDemoPersona && (
          <div
            className="vw-demo-switcher"
            role="group"
            aria-label="Demo persona switcher"
            data-testid="demo-persona-switcher"
          >
            <span className="vw-demo-switcher-prefix">Demo ·</span>
            <button
              type="button"
              className={`vw-demo-switcher-btn ${demoPersona === 'worker' ? 'active' : ''}`}
              aria-pressed={demoPersona === 'worker'}
              data-testid="demo-persona-worker"
              onClick={() => onSelectDemoPersona('worker')}
            >
              Worker
            </button>
            <button
              type="button"
              className={`vw-demo-switcher-btn ${demoPersona === 'supervisor' ? 'active' : ''}`}
              aria-pressed={demoPersona === 'supervisor'}
              data-testid="demo-persona-supervisor"
              onClick={() => onSelectDemoPersona('supervisor')}
            >
              Supervisor
            </button>
          </div>
        )}

        {sites.length > 0 && (
          <select
            className="vw-site-select-top"
            aria-label={t.siteSelectLabel}
            data-testid="global-site-select"
            value={selectedSiteId}
            onChange={(e) => onRequestSiteChange(e.target.value)}
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}

        {onToggleAsk && (
          <button
            type="button"
            className={`vw-desktop-tab vw-topbar-ask-btn ${askOpen ? 'active' : ''}`}
            onClick={onToggleAsk}
            aria-expanded={askOpen}
            title={locale === 'es' ? 'Preguntar a VeriWaste' : 'Ask VeriWaste'}
            aria-label={locale === 'es' ? 'Preguntar a VeriWaste' : 'Ask VeriWaste'}
            data-testid="open-ask-panel-btn"
          >
            <MessageSquare size={14} aria-hidden="true" />
            <span className="vw-ask-btn-label">{locale === 'es' ? 'Preguntar' : 'Ask'}</span>
            {(livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking') && (
              <span className="vw-live-dot" aria-hidden="true" />
            )}
          </button>
        )}

        <button
          type="button"
          id="btnOpenChat"
          className="tb-btn vw-tb-btn"
          onClick={onOpenActivity}
          title={locale === 'es' ? 'Actividad reciente' : 'Recent Activity'}
          aria-label={locale === 'es' ? 'Actividad reciente' : 'Recent Activity'}
          data-testid="open-activity-drawer-btn"
        >
          <Bell aria-hidden="true" />
          {openWatchdogAlertCount > 0 ? (
            <span className="vw-bell-badge" data-testid="topbar-watchdog-alert-badge">
              {openWatchdogAlertCount}
            </span>
          ) : unreadActivityCount > 0 ? (
            <span className="vw-tb-dot" aria-hidden="true" />
          ) : null}
        </button>

        <button
          type="button"
          id="themeToggle"
          className="theme-btn"
          onClick={onToggleTheme}
          title={theme === 'light' ? 'Switch to OLED Dark Theme' : 'Switch to Outdoor Light Theme'}
          aria-label="Toggle theme"
          data-testid="theme-toggle-btn"
        >
          {theme === 'light' ? (
            <Moon className="ico-dark" aria-hidden="true" />
          ) : (
            <Sun className="ico-light" aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  );
}
