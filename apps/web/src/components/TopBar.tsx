import {
  LogOut,
  MessageSquare,
  Moon,
  Radio,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type { AuthMeResponse, HealthReadyResponse, Site } from '@veriwaste/contracts';
import type { LiveVoicePhase } from '../assistant/useLiveVoiceConversation';
import { TRANSLATIONS, type Locale } from '../i18n/translations';
import { normalizeJurisdiction } from '../utils/sortGuidance';
import type { UiTheme } from '../utils/theme';
import { OverflowMenu } from './ui/OverflowMenu';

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
  onStartLive?: () => void;
  onLogout: () => void;
}

export function TopBar({
  session,
  activeTab,
  sites,
  selectedSiteId,
  onRequestSiteChange,
  locale,
  theme,
  onToggleTheme,
  healthReady,
  healthError,
  browserOnline,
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
  const activeSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null;
  const jurisdiction = normalizeJurisdiction(activeSite);

  const healthDotClass =
    !browserOnline || healthError || healthReady?.status === 'not_ready'
      ? 'is-danger'
      : healthReady?.status === 'degraded' || session.org.is_synthetic
      ? 'is-warn'
      : '';

  const isLiveActive =
    livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking';

  const viewTitle = activeTab === 'capture' ? 'Sort & Capture' : 'Supervisor Review';

  return (
    <header className="topbar sb-calm-topbar">
      <div className="sb-topbar-left">
        <span
          className={`sb-health-dot ${healthDotClass}`}
          data-testid={session.org.is_synthetic ? 'synthetic-demo-badge' : 'system-state-tag'}
          title={session.org.is_synthetic ? t.syntheticDemoTooltip : 'System ready'}
        />

        {sites.length > 0 && (
          <select
            className="sb-site-select-inline"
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

        <span className="sb-topbar-divider" aria-hidden="true">
          /
        </span>
        <h1 className="sb-topbar-view-name">{viewTitle}</h1>

        {activeSite && (
          <span
            className={`sb-desktop-only ${
              jurisdiction === 'us-ca-san-francisco' ? 'badge-success' : 'badge-warn'
            }`}
          >
            {jurisdiction === 'us-ca-san-francisco' ? 'SF Rules' : 'Non-SF'}
          </span>
        )}
      </div>

      <div className="sb-topbar-right">
        {!browserOnline && <span className="badge-warn">Offline</span>}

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
            <span>Ask</span>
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
                      label: `Demo view: Worker${demoPersona === 'worker' ? ' ✓' : ''}`,
                      dividerBefore: true,
                      onClick: () => onSelectDemoPersona('worker'),
                    },
                    {
                      id: 'mobile-demo-supervisor',
                      label: `Demo view: Supervisor${demoPersona === 'supervisor' ? ' ✓' : ''}`,
                      onClick: () => onSelectDemoPersona('supervisor'),
                    },
                  ]
                : []),
              {
                id: 'mobile-logout',
                label: 'Sign Out',
                icon: <LogOut size={15} />,
                dividerBefore: true,
                danger: true,
                onClick: onLogout,
              },
            ]}
          />
        </div>
      </div>
    </header>
  );
}
