import { X } from 'lucide-react';
import type { Locale } from '../i18n/translations';
import type { MoreSubViewId } from '../views/MoreHubView';
import type { PrimaryTabId } from './TopBar';

export interface ActivityCitation {
  label: string;
  view?: PrimaryTabId;
  subView?: MoreSubViewId;
  auditId?: string;
  traceId?: string;
}

export interface ActivityFeedItem {
  id: string;
  author: string;
  time: string;
  text: string;
  tone?: 'assistant' | 'user';
  citations?: ActivityCitation[];
}

interface ActivityDrawerProps {
  open: boolean;
  locale: Locale;
  items: ActivityFeedItem[];
  openWatchdogAlertCount?: number;
  onOpenWatchdog?: () => void;
  onClose: () => void;
  onSelectCitation: (citation: ActivityCitation) => void;
}

export function ActivityDrawer({
  open,
  locale,
  items,
  openWatchdogAlertCount = 0,
  onOpenWatchdog,
  onClose,
  onSelectCitation,
}: ActivityDrawerProps) {
  return (
    <div id="chatPage" className={`page-container ${open ? 'open' : ''}`} aria-hidden={!open}>
      <div className="page-bg" onClick={onClose} />
      <aside className="page-panel" aria-label={locale === 'es' ? 'Actividad de Sesión' : 'Session Activity'}>
        <div className="page-head">
          <div className="page-head-title">
            {locale === 'es' ? 'Actividad y Accesos Directos' : 'Session Activity & Jumps'}
          </div>
          <button
            type="button"
            className="page-x"
            onClick={onClose}
            aria-label={locale === 'es' ? 'Cerrar' : 'Close'}
          >
            <X aria-hidden="true" />
          </button>
        </div>

        <div className="page-scroll">
          {openWatchdogAlertCount > 0 && onOpenWatchdog && (
            <button
              type="button"
              className="vw-alert-danger vw-row-between"
              data-testid="activity-drawer-watchdog-jump"
              style={{ width: '100%', marginBottom: 10, cursor: 'pointer' }}
              onClick={() => {
                onOpenWatchdog();
                onClose();
              }}
            >
              <span>
                <strong>{openWatchdogAlertCount}</strong> open Watchdog alert(s)
              </span>
              <span>Open Watchdog Center →</span>
            </button>
          )}
          <div className="chat-feed">
            {items.map((item) => (
              <div
                key={item.id}
                className={`msg ${item.tone === 'user' ? 'msg-user' : 'msg-assistant'}`}
              >
                <div className="msg-meta">
                  <span className="msg-author">{item.author}</span>
                  <span className="msg-time">{item.time}</span>
                </div>
                <div className="msg-text">{item.text}</div>
                {item.citations && item.citations.length > 0 && (
                  <div className="citation-row">
                    {item.citations.map((cit, idx) => (
                      <button
                        key={`${cit.label}-${idx}`}
                        type="button"
                        className="cite-chip"
                        onClick={() => {
                          onSelectCitation(cit);
                          onClose();
                        }}
                      >
                        {cit.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
