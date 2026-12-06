import { Camera, ClipboardCheck, Flame } from 'lucide-react';
import type { Locale } from '../i18n/translations';
import type { PrimaryTabId } from './TopBar';

interface BottomActionBarProps {
  activeTab: PrimaryTabId;
  locale: Locale;
  pendingQueueCount: number;
  openTaskCount?: number | null;
  pulseBadge?: boolean;
  onSelectTab: (tab: PrimaryTabId) => void;
}

export function BottomActionBar({
  activeTab,
  pendingQueueCount,
  openTaskCount = 0,
  pulseBadge = false,
  onSelectTab,
}: BottomActionBarProps) {
  return (
    <nav
      className="sb-calm-bottom-nav"
      role="navigation"
      aria-label="Mobile navigation"
      data-testid="mobile-bottom-nav"
    >
      <button
        type="button"
        className={`vw-mobile-tab ${activeTab === 'capture' ? 'active' : ''}`}
        onClick={() => onSelectTab('capture')}
        data-testid="nav-tab-capture"
      >
        <span className="vw-tab-icon-wrap">
          <Camera size={20} aria-hidden="true" />
          {pendingQueueCount > 0 && <span className="vw-tab-badge">{pendingQueueCount}</span>}
        </span>
        <span>Sort &amp; Capture</span>
      </button>

      <button
        type="button"
        className={`vw-mobile-tab ${activeTab === 'pulse' ? 'active' : ''}`}
        onClick={() => onSelectTab('pulse')}
        data-testid="nav-tab-pulse"
      >
        <span className="vw-tab-icon-wrap">
          <Flame size={20} aria-hidden="true" />
          {pulseBadge && <span className="vw-tab-badge">!</span>}
        </span>
        <span>Pulse</span>
      </button>

      <button
        type="button"
        className={`vw-mobile-tab ${activeTab === 'review' ? 'active' : ''}`}
        onClick={() => onSelectTab('review')}
        data-testid="nav-tab-review"
      >
        <span className="vw-tab-icon-wrap">
          <ClipboardCheck size={20} aria-hidden="true" />
          {(openTaskCount ?? 0) > 0 && <span className="vw-tab-badge">{openTaskCount}</span>}
        </span>
        <span>Supervisor Review</span>
      </button>
    </nav>
  );
}
