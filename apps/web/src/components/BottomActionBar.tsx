import { Camera, FileSearch, Home, LayoutGrid } from 'lucide-react';
import type { Locale } from '../i18n/translations';
import type { PrimaryTabId } from './TopBar';

interface BottomActionBarProps {
  activeTab: PrimaryTabId;
  locale: Locale;
  pendingQueueCount: number;
  onSelectTab: (tab: PrimaryTabId) => void;
}

export function BottomActionBar({
  activeTab,
  locale,
  pendingQueueCount,
  onSelectTab,
}: BottomActionBarProps) {
  return (
    <nav
      className="vw-mobile-nav"
      role="navigation"
      aria-label={locale === 'es' ? 'Navegación móvil' : 'Mobile navigation'}
      data-testid="mobile-bottom-nav"
    >
      <button
        type="button"
        className={`vw-mobile-tab ${activeTab === 'home' ? 'active' : ''}`}
        onClick={() => onSelectTab('home')}
        data-testid="nav-tab-home"
      >
        <Home size={19} aria-hidden="true" />
        <span>{locale === 'es' ? 'Inicio' : 'Home'}</span>
      </button>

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
        <span>{locale === 'es' ? 'Capturar' : 'Capture'}</span>
      </button>

      <button
        type="button"
        className={`vw-mobile-tab ${activeTab === 'cases' ? 'active' : ''}`}
        onClick={() => onSelectTab('cases')}
        data-testid="nav-tab-cases"
      >
        <FileSearch size={19} aria-hidden="true" />
        <span>{locale === 'es' ? 'Casos' : 'Cases'}</span>
      </button>

      <button
        type="button"
        className={`vw-mobile-tab ${activeTab === 'more' ? 'active' : ''}`}
        onClick={() => onSelectTab('more')}
        data-testid="nav-tab-more"
      >
        <LayoutGrid size={19} aria-hidden="true" />
        <span>{locale === 'es' ? 'Más' : 'More'}</span>
      </button>
    </nav>
  );
}
