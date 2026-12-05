import { useState } from 'react';
import {
  Camera,
  ClipboardCheck,
  CloudUpload,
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
  readonly onOpenQueue?: () => void;
  readonly theme: UiTheme;
  readonly onToggleTheme: () => void;
  readonly healthReady: HealthReadyResponse | null;
  readonly healthError: string | null;
  readonly browserOnline: boolean;
  readonly pendingQueueCount: number;
  readonly openTaskCount?: number | null;
  readonly demoPresenterEnabled?: boolean;
  readonly demoPersona?: DemoPersonaMode | null;
  readonly onSelectDemoPersona?: (persona: DemoPersonaMode) => void;
  readonly onLogout: () => void;
}

export function SidebarNav({
  session,
  activeTab,
  onSelectTab,
  onOpenQueue,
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
  onLogout,
}: SidebarNavProps) {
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
          <div className="sb-sidebar-brand">
            <span className="sb-brand-chip">SB</span>
            <span>SmartBin</span>
            <span
              className={`sb-health-dot ${healthDotClass}`}
              title={`System status: ${healthLabel}`}
              aria-label={`System status: ${healthLabel}`}
            />
          </div>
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

        {onOpenQueue && (
          <button
            type="button"
            className="sb-sidebar-item"
            onClick={onOpenQueue}
            title="On-device queue"
            data-testid="sidebar-queue-btn"
          >
            <CloudUpload size={17} aria-hidden="true" />
            {!collapsed && <span>On-device queue</span>}
            {!collapsed && pendingQueueCount > 0 && (
              <span className="sb-nav-badge">{pendingQueueCount}</span>
            )}
          </button>
        )}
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
              className={`sb-demo-pill-btn${demoPersona === 'worker' ? ' active' : ''}`}
              aria-pressed={demoPersona === 'worker'}
              data-testid="demo-persona-worker"
              onClick={() => onSelectDemoPersona('worker')}
            >
              Worker
            </button>
            <button
              type="button"
              className={`sb-demo-pill-btn${demoPersona === 'supervisor' ? ' active' : ''}`}
              aria-pressed={demoPersona === 'supervisor'}
              data-testid="demo-persona-supervisor"
              onClick={() => onSelectDemoPersona('supervisor')}
            >
              Supervisor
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
            title="Sign Out"
            aria-label="Sign Out"
            data-testid="topbar-logout-btn"
          >
            <LogOut size={15} aria-hidden="true" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </div>
    </aside>
  );
}
