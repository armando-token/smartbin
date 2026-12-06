import { useState } from 'react';
import {
  Camera,
  ClipboardCheck,
  Flame,
  LogIn,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
} from 'lucide-react';
import type { AuthMeResponse, HealthReadyResponse } from '@veriwaste/contracts';
import type { UiTheme } from '../utils/theme';
import type { DemoPersonaMode, PrimaryTabId } from './TopBar';

interface SidebarNavProps {
  readonly session: AuthMeResponse;
  readonly activeTab: PrimaryTabId;
  readonly onSelectTab: (tab: PrimaryTabId) => void;
  readonly onGoHome?: () => void;
  readonly theme: UiTheme;
  readonly onToggleTheme: () => void;
  readonly healthReady: HealthReadyResponse | null;
  readonly healthError: string | null;
  readonly browserOnline: boolean;
  readonly pendingQueueCount: number;
  readonly openTaskCount?: number | null;
  readonly pulseStreakDays?: number;
  readonly pulseQuestReady?: boolean;
  readonly demoPresenterEnabled?: boolean;
  readonly demoPersona?: DemoPersonaMode | null;
  readonly onSelectDemoPersona?: (persona: DemoPersonaMode) => void;
  readonly onLogout: () => void;
}

export function SidebarNav({
  session,
  activeTab,
  onSelectTab,
  onGoHome,
  theme,
  onToggleTheme,
  healthReady,
  healthError,
  browserOnline,
  pendingQueueCount,
  openTaskCount = 0,
  pulseStreakDays = 0,
  pulseQuestReady = false,
  demoPresenterEnabled = false,
  demoPersona = null,
  onSelectDemoPersona,
  onLogout,
}: SidebarNavProps) {
  const isGuestSession = session.user.email === 'guest@smartbin.public';
  const [collapsed, setCollapsed] = useState(false);

  const healthDotClass =
    !browserOnline || healthError || healthReady?.status === 'not_ready'
      ? 'is-danger'
      : healthReady?.status === 'degraded' || session.org.is_synthetic
      ? 'is-warn'
      : '';

  const healthLabel = !browserOnline
    ? 'Offline'
    : healthError
    ? 'Unreachable'
    : healthReady?.status ?? 'ready';

  return (
    <aside
      className={`sb-sidebar${collapsed ? ' is-collapsed' : ''}`}
      aria-label="Primary navigation"
      data-testid="desktop-sidebar"
    >
      <div className="sb-sidebar-head">
        {!collapsed && (
          <button
            type="button"
            className="sb-sidebar-brand sb-sidebar-brand-btn"
            onClick={() => (onGoHome ? onGoHome() : onSelectTab('capture'))}
            title="Return to Main Screen"
            data-testid="sidebar-brand-home-btn"
          >
            <span className="sb-brand-chip">SB</span>
            <span>SmartBin</span>
            <span
              className={`sb-health-dot ${healthDotClass}`}
              title={`System status: ${healthLabel}`}
              aria-label={`System status: ${healthLabel}`}
            />
          </button>
        )}
        <button
          type="button"
          className="sb-icon-btn"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setCollapsed((c) => !c)}
          data-testid="sidebar-collapse-btn"
        >
          {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
        </button>
      </div>

      <nav className="sb-sidebar-nav" aria-label="Workspace views">
        {!collapsed && <div className="sb-nav-section-label">Operations</div>}

        <button
          type="button"
          className={`sb-sidebar-item${activeTab === 'capture' ? ' active' : ''}`}
          onClick={() => onSelectTab('capture')}
          title="Sort & Capture"
          data-testid="desktop-tab-capture"
        >
          <Camera size={17} aria-hidden="true" />
          {!collapsed && <span>Sort &amp; Capture</span>}
          {!collapsed && pendingQueueCount > 0 && (
            <span className="sb-nav-badge">{pendingQueueCount}</span>
          )}
        </button>

        <button
          type="button"
          className={`sb-sidebar-item${activeTab === 'pulse' ? ' active' : ''}`}
          onClick={() => onSelectTab('pulse')}
          title="Pulse & Rewards"
          data-testid="desktop-tab-pulse"
        >
          <Flame size={17} aria-hidden="true" />
          {!collapsed && <span>Pulse &amp; Rewards</span>}
          {!collapsed && (pulseQuestReady || pulseStreakDays > 0) && (
            <span className="sb-nav-badge" data-testid="desktop-pulse-badge">
              {pulseQuestReady ? 'Claim' : `${pulseStreakDays}d`}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`sb-sidebar-item${activeTab === 'review' ? ' active' : ''}`}
          onClick={() => onSelectTab('review')}
          title="Supervisor Review"
          data-testid="desktop-tab-review"
        >
          <ClipboardCheck size={17} aria-hidden="true" />
          {!collapsed && <span>Supervisor Review</span>}
          {!collapsed && (openTaskCount ?? 0) > 0 && (
            <span className="sb-nav-badge" data-testid="desktop-review-open-badge">
              {openTaskCount}
            </span>
          )}
        </button>
      </nav>

      <div className="sb-sidebar-footer">
        {demoPresenterEnabled && onSelectDemoPersona && !collapsed && (
          <div
            className="sb-demo-pill-switch"
            role="group"
            aria-label="Demo persona switcher"
            data-testid="demo-persona-switcher"
          >
            <button
              type="button"
              className={`sb-demo-pill-btn is-worker${demoPersona === 'worker' ? ' active' : ''}`}
              aria-pressed={demoPersona === 'worker'}
              data-testid="demo-persona-worker"
              onClick={() => onSelectDemoPersona('worker')}
            >
              <Sun size={12} aria-hidden="true" />
              <span>Worker</span>
            </button>
            <button
              type="button"
              className={`sb-demo-pill-btn is-supervisor${demoPersona === 'supervisor' ? ' active' : ''}`}
              aria-pressed={demoPersona === 'supervisor'}
              data-testid="demo-persona-supervisor"
              onClick={() => onSelectDemoPersona('supervisor')}
            >
              <Moon size={12} aria-hidden="true" />
              <span>Supervisor</span>
            </button>
          </div>
        )}

        <div className="sb-sidebar-footer-row">
          <button
            type="button"
            id="themeToggle"
            className="sb-icon-btn"
            onClick={onToggleTheme}
            title={theme === 'light' ? 'Switch to dark charcoal theme' : 'Switch to warm light theme'}
            aria-label="Toggle theme"
            data-testid="theme-toggle-btn"
          >
            {theme === 'light' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className={collapsed ? 'sb-icon-btn' : 'vw-btn vw-btn-ghost vw-btn-xs'}
            onClick={onLogout}
            title={isGuestSession ? 'Sign In' : 'Sign Out'}
            aria-label={isGuestSession ? 'Sign In' : 'Sign Out'}
            data-testid="topbar-logout-btn"
          >
            {isGuestSession ? (
              <LogIn size={15} aria-hidden="true" />
            ) : (
              <LogOut size={15} aria-hidden="true" />
            )}
            {!collapsed && <span>{isGuestSession ? 'Sign In' : 'Sign Out'}</span>}
          </button>
        </div>
      </div>
    </aside>
  );
}
