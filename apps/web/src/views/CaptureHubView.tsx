import { useEffect, useMemo, useState } from 'react';
import { Camera, Images, Scale, ShieldAlert, Wifi, WifiOff } from 'lucide-react';
import type { AuthMeResponse, Site, UploadResponse } from '@veriwaste/contracts';
import type { ShellActionEvent } from '../App';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import type { Locale } from '../i18n/translations';
import { FieldCaptureView } from './FieldCaptureView';
import { IntakeUploadView } from './IntakeUploadView';

export type CaptureSubMode = 'fieldscan' | 'quick_photo';

interface CaptureHubViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedSiteId: string;
  onSelectSiteId: (siteId: string) => void;
  browserOnline: boolean;
  pendingQueueCount: number;
  onOpenAudit: (auditId: string) => void;
  onOpenTrace: (traceId: string) => void;
  onQueueCountChange: (count: number) => void;
  onOpenWeights?: () => void;
  onOpenWatchdog?: () => void;
  openWatchdogAlertCount?: number;
  initialMode?: CaptureSubMode;
  navigationRequest?: { mode: CaptureSubMode; nonce: number } | null;
  shellAction?: ShellActionEvent;
  onUnsavedChange?: (flowLabel: string | null) => void;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

export function CaptureHubView({
  session,
  locale,
  sites,
  selectedSiteId,
  onSelectSiteId,
  browserOnline,
  pendingQueueCount,
  onOpenAudit,
  onOpenTrace,
  onQueueCountChange,
  onOpenWeights,
  onOpenWatchdog,
  openWatchdogAlertCount = 0,
  initialMode = 'fieldscan',
  navigationRequest = null,
  shellAction,
  onUnsavedChange,
  onAiStatus,
}: CaptureHubViewProps) {
  const [mode, setMode] = useState<CaptureSubMode>(initialMode);
  const [quickInitialUpload] = useState<UploadResponse | null>(null);

  useEffect(() => {
    if (navigationRequest && navigationRequest.nonce > 0) {
      setMode(navigationRequest.mode);
    }
  }, [navigationRequest?.nonce, navigationRequest?.mode]);

  const activeSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );

  return (
    <div className="vw-stage" data-testid="capture-hub-view">
      {/* Visible Context + Unified Entry Mode Switcher */}
      <div className="vw-seg-wrap">
        <div className="vw-seg-bar" role="tablist" aria-label={locale === 'es' ? 'Modo de captura' : 'Capture Mode'}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'fieldscan'}
            className={`vw-seg-btn ${mode === 'fieldscan' ? 'active' : ''}`}
            data-testid="capture-mode-fieldscan"
            onClick={() => setMode('fieldscan')}
          >
            <Camera size={13} aria-hidden="true" />
            {locale === 'es' ? 'Evidencia de campo (FieldScan)' : 'Field Evidence (FieldScan)'}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={mode === 'quick_photo'}
            className={`vw-seg-btn ${mode === 'quick_photo' ? 'active' : ''}`}
            data-testid="capture-mode-quick"
            onClick={() => setMode('quick_photo')}
          >
            <Images size={13} aria-hidden="true" />
            {locale === 'es' ? 'Foto rápida y clasificación' : 'Quick Classified Photo'}
          </button>
        </div>

        <div className="vw-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {activeSite && (
            <span className="muted" style={{ fontWeight: 600 }}>
              {activeSite.name}
            </span>
          )}
          <span
            className={
              !browserOnline
                ? 'badge-warn'
                : pendingQueueCount > 0
                ? 'badge-warn'
                : 'badge-success'
            }
          >
            {!browserOnline ? (
              <>
                <WifiOff size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                {locale === 'es' ? 'Sin conexión' : 'Offline'}
                {pendingQueueCount > 0 ? ` (${pendingQueueCount})` : ''}
              </>
            ) : pendingQueueCount > 0 ? (
              locale === 'es' ? `${pendingQueueCount} en cola` : `${pendingQueueCount} queued`
            ) : (
              <>
                <Wifi size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                {locale === 'es' ? 'Sincronizado' : 'Synced'}
              </>
            )}
          </span>
          {onOpenWeights && (
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-ghost"
              data-testid="capture-open-weights-btn"
              onClick={onOpenWeights}
            >
              <Scale size={12} aria-hidden="true" />
              Weight Tickets
            </button>
          )}
          {onOpenWatchdog && (
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-ghost"
              data-testid="capture-open-watchdog-btn"
              onClick={onOpenWatchdog}
            >
              <ShieldAlert size={12} aria-hidden="true" />
              Watchdog
              {openWatchdogAlertCount > 0 && (
                <span className="badge-danger" style={{ marginLeft: 4 }}>
                  {openWatchdogAlertCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {mode === 'fieldscan' ? (
        <div className="vw-stage-scroll" style={{ paddingTop: 6 }}>
          <FieldCaptureView
            session={session}
            locale={locale}
            sites={sites}
            selectedSiteId={selectedSiteId}
            browserOnline={browserOnline}
            shellAction={shellAction}
            onAiStatus={onAiStatus}
          />
        </div>
      ) : (
        <IntakeUploadView
          session={session}
          locale={locale}
          sites={sites}
          selectedSiteId={selectedSiteId}
          onSelectSiteId={onSelectSiteId}
          browserOnline={browserOnline}
          onOpenAudit={onOpenAudit}
          onOpenTrace={onOpenTrace}
          onQueueCountChange={onQueueCountChange}
          initialTab="capture"
          hideTopTabs
          initialUploadResult={quickInitialUpload}
          shellAction={shellAction}
          onUnsavedChange={onUnsavedChange}
          onAiStatus={onAiStatus}
        />
      )}
    </div>
  );
}
