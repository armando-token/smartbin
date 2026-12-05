import { useEffect, useMemo } from 'react';
import {
  canCaptureEvidence,
  canConfirmEvidence,
  canViewFinancials,
  type AuthMeResponse,
  type Site,
} from '@veriwaste/contracts';
import {
  Base44FunctionsFieldScanAdapter,
  CaptureSession,
  FieldSessionController,
  VeriWasteLocalAdapter,
} from '@veriwaste/fieldscan-ui';
import type { ShellActionEvent } from '../App';
import {
  apiClient,
  getBase44Client,
  getInMemoryCsrfToken,
  setInMemoryCsrfToken,
} from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import type { Locale } from '../i18n/translations';
import { getSharedFieldScanQueue } from '../utils/offlineQueue';

interface FieldCaptureViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedSiteId: string;
  browserOnline: boolean;
  simulatedOffline?: boolean;
  shellAction?: ShellActionEvent;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

export function FieldCaptureView({
  session,
  locale,
  sites,
  selectedSiteId,
  browserOnline,
  simulatedOffline = false,
  shellAction,
  onAiStatus,
}: FieldCaptureViewProps) {
  const isOnline = browserOnline && !simulatedOffline;

  const adapter = useMemo(() => {
    const base44Client = getBase44Client();
    if (base44Client) {
      return new Base44FunctionsFieldScanAdapter({ client: base44Client });
    }
    return new VeriWasteLocalAdapter({
      getCsrfToken: getInMemoryCsrfToken,
      setCsrfToken: setInMemoryCsrfToken,
    });
  }, []);

  const controller = useMemo(
    () =>
      new FieldSessionController({
        adapter,
        queue: getSharedFieldScanQueue(),
        orgId: session.org.id,
        userId: session.user.id,
        sites,
        initialSiteId: selectedSiteId,
        online: isOnline,
        roleCapabilities: {
          can_capture: canCaptureEvidence(session.role),
          can_confirm: canConfirmEvidence(session.role),
          can_view_financials: canViewFinancials(session.role),
        },
      }),
    [adapter, session.org.id, session.user.id, session.role, sites]
  );

  useEffect(() => {
    controller.setOnline(isOnline);
  }, [controller, isOnline]);

  useEffect(() => {
    if (selectedSiteId) {
      controller.selectSiteAndBin({ siteId: selectedSiteId });
    }
  }, [controller, selectedSiteId]);

  useEffect(() => {
    if (!shellAction || shellAction.nonce === 0) return;
    if (shellAction.kind === 'secondary') {
      void controller.startCamera('environment');
      onAiStatus?.({
        state: 'listening',
        message: 'FieldScan rear camera starting — align bin or scale display inside reticle.',
        stepLabel: 'CAMERA LIVE',
      });
    } else if (shellAction.kind === 'primary') {
      void controller.startSession();
      onAiStatus?.({
        state: 'idle',
        message: 'FieldScan capture session initialized. Ready for photo, scale entry, or PTT audio.',
        stepLabel: 'SESSION READY',
      });
    }
  }, [shellAction?.nonce, shellAction?.kind, controller, onAiStatus]);

  useEffect(() => {
    return () => {
      controller.dispose();
    };
  }, [controller]);

  return (
    <div className="vw-fieldscan-dual">
      <CaptureSession
        controller={controller}
        locale={locale}
        onOpenArtifactUrl={(objectId) => apiClient.getObjectSignedUrl(objectId)}
      />
    </div>
  );
}
