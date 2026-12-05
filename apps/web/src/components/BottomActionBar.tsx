import { Camera, ClipboardCheck } from 'lucide-react';
import type { Locale } from '../i18n/translations';
import type { PrimaryTabId } from './TopBar';

interface BottomActionBarProps {
  activeTab: PrimaryTabId;
  locale: Locale;
  pendingQueueCount: number;
  openTaskCount?: number | null;
  onSelectTab: (tab: PrimaryTabId) => void;
}

export function BottomActionBar({
  activeTab,
  locale,
  pendingQueueCount,
  openTaskCount = 0,
  onSelectTab,
}: BottomActionBarProps) {
  return (
    <nav
      className="vw-mobile-nav sb-mobile-nav-2"
      role="navigation"
      aria-label={locale === 'es' ? 'Navegación móvil' : 'Mobile navigation'}
      data-testid="mobile-bottom-nav"
    >
      <button
        type="button"
        className={`vw-mobile-tab ${activeTab === 'capture' ? 'active' : ''}`}
        onClick={() => onSelectTab('capture')}
        data-testid="nav-tab-capture"
      >
        <span className="vw-tab-icon-wrap">
          <Camera size={19} aria-hidden="true" />
          {pendingQueueCount > 0 && <span className="vw-tab-badge">{pendingQueueCount}</span>}
        </span>
        <span>{locale === 'es' ? 'Guía y captura' : 'Sort & Capture'}</span>
      </button>

      <button
        type="button"
        className={`vw-mobile-tab ${activeTab === 'review' ? 'active' : ''}`}
        onClick={() => onSelectTab('review')}
        data-testid="nav-tab-review"
      >
        <span className="vw-tab-icon-wrap">
          <ClipboardCheck size={19} aria-hidden="true" />
          {(openTaskCount ?? 0) > 0 && <span className="vw-tab-badge">{openTaskCount}</span>}
        </span>
        <span>{locale === 'es' ? 'Revisión Supervisor' : 'Supervisor Review'}</span>
      </button>
    </nav>
  );
}
