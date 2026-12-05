import {
  Camera,
  ClipboardCheck,
  LogOut,
  MessageSquare,
  Moon,
  Sun,
} from 'lucide-react';
import type { AuthMeResponse, HealthReadyResponse, Site } from '@veriwaste/contracts';
import type { LiveVoicePhase } from '../assistant/useLiveVoiceConversation';
import { TRANSLATIONS, type Locale } from '../i18n/translations';
import type { UiTheme } from '../utils/theme';

export type PrimaryTabId = 'capture' | 'review';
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
  theme: UiTheme;
  onToggleTheme: () => void;
  healthReady: HealthReadyResponse | null;
  healthError: string | null;
  browserOnline: boolean;
  pendingQueueCount: number;
  openTaskCount?: number | null;
  demoPresenterEnabled?: boolean;
  demoPersona?: DemoPersonaMode | null;
  onSelectDemoPersona?: (persona: DemoPersonaMode) => void;
  askOpen?: boolean;
  livePhase?: LiveVoicePhase;
  onToggleAsk?: () => void;
  onLogout: () => void;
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
  openTaskCount = 0,
  demoPresenterEnabled = false,
  demoPersona = null,
  onSelectDemoPersona,
  askOpen = false,
  livePhase = 'off',
  onToggleAsk,
  onLogout,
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
    ? 'UNREACHABLE'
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

      {/* Desktop 2-tab navigation */}
      <nav className="vw-desktop-nav" aria-label="Primary navigation">
        <button
          type="button"
          className={`vw-desktop-tab ${activeTab === 'capture' ? 'active' : ''}`}
          onClick={() => onSelectTab('capture')}
          data-testid="desktop-tab-capture"
        >
          <Camera size={14} aria-hidden="true" />
          <span>{locale === 'es' ? 'Guía y captura' : 'Sort & Capture'}</span>
          {pendingQueueCount > 0 && <span className="vw-tb-dot" aria-hidden="true" />}
        </button>

        <button
          type="button"
          className={`vw-desktop-tab ${activeTab === 'review' ? 'active' : ''}`}
          onClick={() => onSelectTab('review')}
          data-testid="desktop-tab-review"
        >
          <ClipboardCheck size={14} aria-hidden="true" />
          <span>{locale === 'es' ? 'Revisión Supervisor' : 'Supervisor Review'}</span>
          {(openTaskCount ?? 0) > 0 && (
            <span className="vw-bell-badge" data-testid="desktop-review-open-badge">
              {openTaskCount}
            </span>
          )}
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
            title={locale === 'es' ? 'Preguntar a SmartBin' : 'Ask SmartBin'}
            aria-label={locale === 'es' ? 'Preguntar a SmartBin' : 'Ask SmartBin'}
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

        <button
          type="button"
          className="tb-btn vw-tb-btn"
          onClick={onLogout}
          title={t.logout}
          aria-label={t.logout}
          data-testid="topbar-logout-btn"
        >
          <LogOut size={14} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
