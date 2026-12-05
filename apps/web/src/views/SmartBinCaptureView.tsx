import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  ExternalLink,
  Leaf,
  MapPin,
  Recycle,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  canCaptureEvidence,
  type AuthMeResponse,
  type EvidencePhase,
  type FillBand,
  type MaterialLabel,
  type PhotoQualityStatus,
  type Site,
  type WasteStream,
} from '@veriwaste/contracts';
import { apiClient, ApiClientError } from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import { VisualStateBadge } from '../components/VisualStateBadge';
import {
  getMaterialLabel,
  MATERIAL_CATALOG,
  TRANSLATIONS,
  type Locale,
} from '../i18n/translations';
import { createClientUuid, formatDateTimeShort } from '../utils/format';
import {
  enqueuePendingCapture,
  loadPendingCaptures,
  setOfflineQueueUserScope,
  syncPendingCaptures,
  type OfflinePendingCapture,
} from '../utils/offlineQueue';
import {
  findMatchingSiteBins,
  formatSortingComparisonCopy,
  formatSortingDestinationCopy,
  normalizeJurisdiction,
  resolveSortingGuidance,
  SORTING_RULES,
  type SortingDestination,
} from '../utils/sortGuidance';
import {
  EVIDENCE_PHASES_LIST,
  FILL_BANDS_LIST,
  PHOTO_QUALITY_LIST,
} from './intakeHelpers';

type CaptureViewTab = 'capture' | 'queue';

interface SmartBinCaptureViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedSiteId: string;
  onSelectSiteId: (siteId: string) => void;
  browserOnline: boolean;
  initialTab?: CaptureViewTab;
  navigationRequest?: { tab: CaptureViewTab; nonce: number } | null;
  onQueueCountChange: (count: number) => void;
  onEvidenceConfirmed?: () => void;
  onUnsavedChange?: (flowLabel: string | null) => void;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

const INTENDED_STREAM_OPTIONS: readonly {
  readonly value: WasteStream | null;
  readonly labelEn: string;
  readonly labelEs: string;
}[] = [
  { value: 'compost', labelEn: 'Compost (Green)', labelEs: 'Compost (Verde)' },
  { value: 'recycling', labelEn: 'Recycling (Blue)', labelEs: 'Reciclaje (Azul)' },
  { value: 'trash', labelEn: 'Trash (Black)', labelEs: 'Basura (Negro)' },
  { value: 'mixed', labelEn: 'Mixed', labelEs: 'Mixto' },
  { value: 'unknown', labelEn: 'Unknown', labelEs: 'Desconocido' },
  { value: null, labelEn: 'Not confirmed', labelEs: 'Sin confirmar' },
];

function DestinationIcon({ destination }: { destination: SortingDestination }) {
  if (destination === 'recycling') return <Recycle size={20} aria-hidden="true" />;
  if (destination === 'compost') return <Leaf size={20} aria-hidden="true" />;
  return <Trash2 size={20} aria-hidden="true" />;
}

export function SmartBinCaptureView({
  session,
  locale,
  sites,
  selectedSiteId,
  onSelectSiteId,
  browserOnline,
  initialTab = 'capture',
  navigationRequest = null,
  onQueueCountChange,
  onEvidenceConfirmed,
  onUnsavedChange,
  onAiStatus,
}: SmartBinCaptureViewProps) {
  const t = TRANSLATIONS[locale];
  const allowCapture = canCaptureEvidence(session.role);
  const [activeTab, setActiveTab] = useState<CaptureViewTab>(initialTab);

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );

  // P0.1 Deterministic municipal guidance state (isolated from physical capture state)
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [intendedStream, setIntendedStream] = useState<WasteStream | null>(null);
  const [binLocateHint, setBinLocateHint] = useState<string | null>(null);
  const physicalBinSelectRef = useRef<HTMLSelectElement | null>(null);

  // Physical 2-step optional photo observation state
  const [captureStep, setCaptureStep] = useState<1 | 2>(1);
  const [binId, setBinId] = useState('');
  const [binStream, setBinStream] = useState<WasteStream>('compost');
  const [phase, setPhase] = useState<EvidencePhase>('pre_pickup');
  const [capturedFile, setCapturedFile] = useState<Blob | null>(null);
  const [capturedFileName, setCapturedFileName] = useState('bin_capture.jpg');
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const [webcamActive, setWebcamActive] = useState(false);
  const captureVideoRef = useRef<HTMLVideoElement | null>(null);
  const captureStreamRef = useRef<MediaStream | null>(null);
  const captureStartRef = useRef<number | null>(null);
  const [captureMs, setCaptureMs] = useState<number>(0);

  // Step 2 explicit human confirmation state (ALWAYS starts empty on new photo)
  const [fillBand, setFillBand] = useState<FillBand>('50_75');
  const [qualityStatus, setQualityStatus] = useState<PhotoQualityStatus>('ok');
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [abstentionReason, setAbstentionReason] = useState('');
  const [captureSubmitting, setCaptureSubmitting] = useState(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  // Offline Queue state (IndexedDB `smartbin_capture_idb_v1`, scoped by org_id + user_id)
  const [pendingQueue, setPendingQueue] = useState<OfflinePendingCapture[]>([]);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  useEffect(() => {
    if (navigationRequest && navigationRequest.nonce > 0) {
      setActiveTab(navigationRequest.tab);
    }
  }, [navigationRequest?.nonce, navigationRequest?.tab]);

  // Clear local guidance selection when site changes
  useEffect(() => {
    setSelectedItemId(null);
    setIntendedStream(null);
    setBinLocateHint(null);
  }, [selectedSite?.id]);

  // Sync physical bin default with site bins_config (does NOT populate intendedStream)
  useEffect(() => {
    if (selectedSite && selectedSite.bins_config.length > 0) {
      const exists = selectedSite.bins_config.some((b) => b.bin_id === binId);
      if (!exists) {
        const first = selectedSite.bins_config[0]!;
        setBinId(first.bin_id);
        setBinStream(first.stream);
      }
    } else if (!selectedSite) {
      setBinId('');
    }
  }, [selectedSite, binId]);

  useEffect(() => {
    onQueueCountChange(pendingQueue.length);
  }, [pendingQueue.length, onQueueCountChange]);

  useEffect(() => {
    onUnsavedChange?.(
      capturedFile
        ? locale === 'es'
          ? 'Foto de captura pendiente de envío'
          : 'Unsaved capture photo'
        : null
    );
  }, [capturedFile, locale, onUnsavedChange]);

  useEffect(() => {
    let cancelled = false;
    setOfflineQueueUserScope(session.org.id, session.user.id);
    void (async () => {
      const items = await loadPendingCaptures(session.org.id, session.user.id);
      if (cancelled) return;
      setPendingQueue(items);
      if (browserOnline && items.length > 0) {
        setSyncingQueue(true);
        try {
          const res = await syncPendingCaptures(session.org.id, session.user.id);
          if (!cancelled) {
            const remaining = await loadPendingCaptures(session.org.id, session.user.id);
            setPendingQueue(remaining);
            if (res.syncedCount > 0 || res.failedCount > 0 || res.authRevokedBlocked) {
              setSyncMessage(
                `${res.authRevokedBlocked ? 'Auth revoked (401/403) — sync halted. ' : ''}Synced ${
                  res.syncedCount
                }, failed ${res.failedCount}${res.errors.length ? `: ${res.errors[0]}` : ''}`
              );
              if (res.syncedCount > 0) {
                onEvidenceConfirmed?.();
              }
            }
          }
        } finally {
          if (!cancelled) setSyncingQueue(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session.org.id, session.user.id, browserOnline]);

  useEffect(() => {
    return () => {
      stopWebcamPreview();
    };
  }, []);

  const jurisdiction = useMemo(() => normalizeJurisdiction(selectedSite), [selectedSite]);
  const guidance = useMemo(
    () =>
      resolveSortingGuidance({
        site: selectedSite,
        itemId: selectedItemId,
        intendedStream,
      }),
    [selectedSite, selectedItemId, intendedStream]
  );

  const matchingSiteBins = useMemo(() => {
    if (guidance.kind !== 'guided') return [];
    return findMatchingSiteBins(selectedSite, guidance.rule.destination);
  }, [guidance, selectedSite]);

  function clearGuidance() {
    setSelectedItemId(null);
    setIntendedStream(null);
    setBinLocateHint(null);
  }

  function locatePhysicalBinSelector(destination: SortingDestination) {
    const matches = findMatchingSiteBins(selectedSite, destination);
    if (matches.length > 0) {
      setBinLocateHint(
        locale === 'es'
          ? `Selecciona ${matches.map((m) => m.bin_id).join(', ')} abajo antes de tomar la foto.`
          : `Select ${matches.map((m) => m.bin_id).join(', ')} below before taking a photo.`
      );
    }
    const el = physicalBinSelectRef.current;
    if (el) {
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      el.focus();
    }
  }

  function beginCaptureTimerIfNeeded() {
    if (captureStartRef.current === null) {
      captureStartRef.current = performance.now();
    }
  }

  function prepareEmptyObservationLabels() {
    // T05: NEVER pre-fill material labels from binStream or claim auto-vision detection.
    setSelectedCodes([]);
    setQualityStatus('ok');
    setAbstentionReason('');
  }

  function onPhotoFilePicked(file: File | null) {
    if (!file) return;
    beginCaptureTimerIfNeeded();
    setCaptureMs(
      Math.max(1, Math.round(performance.now() - (captureStartRef.current ?? performance.now())))
    );
    setCapturedFile(file);
    setCapturedFileName(file.name || `bin_${binId || 'capture'}_${Date.now()}.jpg`);
    if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
    setCapturedPreviewUrl(URL.createObjectURL(file));
    prepareEmptyObservationLabels();
    setCaptureStep(2);
    setCaptureError(null);
    setCaptureNotice(null);
  }

  async function startWebcamPreview() {
    setCaptureError(null);
    beginCaptureTimerIfNeeded();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCaptureError('Camera preview unavailable; use the environment camera or file button.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      captureStreamRef.current = stream;
      setWebcamActive(true);
      if (captureVideoRef.current) {
        captureVideoRef.current.srcObject = stream;
        await captureVideoRef.current.play();
      }
    } catch (err) {
      setCaptureError(
        `Camera permission error: ${err instanceof Error ? err.message : 'unavailable'}`
      );
    }
  }

  function stopWebcamPreview() {
    if (captureStreamRef.current) {
      for (const tr of captureStreamRef.current.getTracks()) tr.stop();
      captureStreamRef.current = null;
    }
    setWebcamActive(false);
  }

  function takeWebcamSnapshot() {
    const video = captureVideoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        setCaptureMs(
          Math.max(1, Math.round(performance.now() - (captureStartRef.current ?? performance.now())))
        );
        setCapturedFile(blob);
        setCapturedFileName(`bin_${binId || 'capture'}_${Date.now()}.jpg`);
        if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
        setCapturedPreviewUrl(URL.createObjectURL(blob));
        stopWebcamPreview();
        prepareEmptyObservationLabels();
        setCaptureStep(2);
        setCaptureError(null);
        setCaptureNotice(null);
      },
      'image/jpeg',
      0.88
    );
  }

  function toggleMaterialCode(code: string) {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  }

  function markCannotDistinguish() {
    setQualityStatus('unreadable');
    setSelectedCodes(['UNSORTED_MIXED']);
    if (!abstentionReason.trim()) {
      setAbstentionReason(
        locale === 'es'
          ? 'Operador marcó: no se distingue contenido'
          : 'Operator marked: cannot distinguish contents'
      );
    }
  }

  function buildMaterialLabels(): MaterialLabel[] {
    return selectedCodes.map((code) => {
      const cat = MATERIAL_CATALOG.find((m) => m.material_code === code)?.category ?? 'unknown';
      return {
        material_code: code,
        category: cat,
        confidence: qualityStatus === 'ok' ? 0.95 : 0.35,
      };
    });
  }

  function resetCaptureForm(alsoClearGuidance = false) {
    setCaptureStep(1);
    setCapturedFile(null);
    if (capturedPreviewUrl) {
      URL.revokeObjectURL(capturedPreviewUrl);
      setCapturedPreviewUrl(null);
    }
    setSelectedCodes([]);
    setQualityStatus('ok');
    setAbstentionReason('');
    captureStartRef.current = null;
    if (alsoClearGuidance) {
      clearGuidance();
    }
  }

  const canSubmitCapture =
    Boolean(selectedSite) &&
    Boolean(capturedFile) &&
    Boolean(binId.trim()) &&
    (selectedCodes.length > 0 || qualityStatus !== 'ok');

  async function handleSubmitCapture(forceOfflineQueue: boolean) {
    if (!selectedSite || !capturedFile || !binId.trim()) {
      setCaptureError('Select site, bin ID, and capture a photo first.');
      return;
    }
    if (selectedCodes.length === 0 && qualityStatus === 'ok') {
      setCaptureError(t.humanLabelsRequiredNotice);
      return;
    }

    setCaptureError(null);
    setCaptureNotice(null);
    setCaptureSubmitting(true);

    const clientUuid = createClientUuid();
    const capturedAtUtc = new Date().toISOString();
    const labels = buildMaterialLabels();

    const saveToLocalQueue = async (errorReason?: string) => {
      const entry = await enqueuePendingCapture({
        client_uuid: clientUuid,
        org_id: session.org.id,
        user_id: session.user.id,
        site_id: selectedSite.id,
        bin_id: binId.trim(),
        stream: binStream,
        phase,
        captured_at_utc: capturedAtUtc,
        fill_band: fillBand,
        quality_status: qualityStatus,
        proposed_labels: [],
        confirmed_labels: labels,
        abstention_reason: qualityStatus === 'ok' ? null : abstentionReason || qualityStatus,
        reason: abstentionReason || `SmartBin human observation (${locale})`,
        capture_ms: captureMs,
        inference_ms: 0,
        file_name: capturedFileName,
        mime_type: capturedFile.type || 'image/jpeg',
        blob: capturedFile,
      });
      const updated = await loadPendingCaptures(session.org.id, session.user.id);
      setPendingQueue(updated);
      setCaptureNotice(
        `${t.savedOnDeviceLabel} · ID ${entry.client_uuid.slice(0, 8)} (IndexedDB TTL ${formatDateTimeShort(
          entry.expires_at
        )})${errorReason ? ` — ${errorReason}` : ''}`
      );
      onAiStatus?.({
        state: 'idle',
        stepLabel: 'SAVED ON DEVICE',
        message: `${t.savedOnDeviceLabel}: ${binId.trim()} (${binStream}) queued for sync.`,
      });
      resetCaptureForm(true);
    };

    try {
      if (forceOfflineQueue || !browserOnline) {
        await saveToLocalQueue(!browserOnline ? 'network_offline' : undefined);
        return;
      }

      const uploaded = await apiClient.uploadFile({
        siteId: selectedSite.id,
        purpose: 'bin_photo',
        file: capturedFile,
        filename: capturedFileName,
        idempotencyKey: `${clientUuid}-upload`,
      });

      const evidence = await apiClient.createEvidence(
        {
          site_id: selectedSite.id,
          bin_id: binId.trim(),
          stream: binStream,
          phase,
          captured_at_utc: capturedAtUtc,
          object_id: uploaded.object_id,
          fill_band: fillBand,
          quality_status: qualityStatus,
          proposed_labels: [],
        },
        clientUuid
      );

      const confirmed = await apiClient.confirmEvidence(evidence.id, {
        expected_version: evidence.expected_version,
        confirmed_labels: labels,
        quality_status: qualityStatus,
        fill_band: fillBand,
        abstention_reason: qualityStatus === 'ok' ? null : abstentionReason || qualityStatus,
        reason: abstentionReason || `SmartBin human observation (${locale})`,
      });

      setCaptureNotice(
        `${t.confirmedOnServerLabel} · Evidence ${confirmed.evidence.id.slice(0, 8)} (${confirmed.evidence.confirmation_status}, capture: ${captureMs} ms).`
      );
      onAiStatus?.({
        state: 'idle',
        stepLabel: 'CONFIRMED',
        message: `Evidence ${confirmed.evidence.id.slice(0, 8)} confirmed for ${selectedSite.name}.`,
      });
      onEvidenceConfirmed?.();
      resetCaptureForm(true);
    } catch (err) {
      if (err instanceof TypeError) {
        await saveToLocalQueue('network_unreachable');
      } else {
        setCaptureError(
          err instanceof ApiClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
            ? err.message
            : 'Capture failed'
        );
      }
    } finally {
      setCaptureSubmitting(false);
    }
  }

  async function handleManualSyncQueue() {
    if (!browserOnline) {
      setSyncMessage('Cannot sync while offline.');
      return;
    }
    setSyncingQueue(true);
    setSyncMessage(null);
    try {
      const res = await syncPendingCaptures(session.org.id, session.user.id);
      setPendingQueue(await loadPendingCaptures(session.org.id, session.user.id));
      setSyncMessage(
        `${res.authRevokedBlocked ? 'Auth revoked (401/403) — sync halted. ' : ''}Sync complete: ${
          res.syncedCount
        } acknowledged & cleared, ${res.failedCount} remaining.${
          res.errors.length ? ` Errors: ${res.errors.join('; ')}` : ''
        }`
      );
      if (res.syncedCount > 0) {
        onEvidenceConfirmed?.();
      }
    } finally {
      setSyncingQueue(false);
    }
  }

  return (
    <div className="vw-stage" data-testid="smartbin-capture-view">
      {/* Sub-Navigation Bar */}
      <div className="vw-seg-wrap">
        <div
          className="vw-seg-bar"
          role="tablist"
          aria-label={locale === 'es' ? 'Modo de SmartBin' : 'SmartBin Capture Mode'}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'capture'}
            className={`vw-seg-btn ${activeTab === 'capture' ? 'active' : ''}`}
            data-testid="smartbin-tab-capture"
            onClick={() => setActiveTab('capture')}
          >
            <Compass size={13} aria-hidden="true" />
            {locale === 'es' ? 'Guía y captura' : 'Sort & Capture'}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            className={`vw-seg-btn ${activeTab === 'queue' ? 'active' : ''}`}
            data-testid="smartbin-tab-queue"
            onClick={() => setActiveTab('queue')}
          >
            <Upload size={13} aria-hidden="true" />
            {locale === 'es'
              ? `En dispositivo (${pendingQueue.length})`
              : `On device (${pendingQueue.length})`}
          </button>
        </div>

        <div className="vw-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {selectedSite && (
            <span className="muted" style={{ fontWeight: 600 }} data-testid="capture-active-site">
              {selectedSite.name} ({selectedSite.city}, {selectedSite.state})
            </span>
          )}
          <span
            className={
              !browserOnline
                ? 'badge-warn'
                : pendingQueue.length > 0
                ? 'badge-warn'
                : 'badge-success'
            }
            data-testid="capture-sync-badge"
          >
            {!browserOnline ? (
              <>
                <WifiOff size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                {locale === 'es' ? 'Sin conexión' : 'Offline'}
                {pendingQueue.length > 0 ? ` (${pendingQueue.length})` : ''}
              </>
            ) : pendingQueue.length > 0 ? (
              locale === 'es' ? `${pendingQueue.length} en dispositivo` : `${pendingQueue.length} on device`
            ) : (
              <>
                <Wifi size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                {locale === 'es' ? 'Sincronizado' : 'Synced'}
              </>
            )}
          </span>
        </div>
      </div>

      {/* TAB 1: SORT GUIDANCE + OPTIONAL PHOTO CAPTURE */}
      <div className="vw-stage-scroll" hidden={activeTab !== 'capture'}>
        <div className="vw-page-container">
          {/* P0.1: COMPACT PRE-DISPOSAL CITY-RULE GUIDANCE CARD */}
          <section className="vw-card sb-guidance-card" data-testid="smartbin-guidance-card">
            <div className="vw-card-header">
              <div>
                <h2 className="vw-card-title">{t.whichBinHeading}</h2>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {t.whichBinSub}
                </div>
              </div>
              <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {jurisdiction === 'us-ca-san-francisco' ? (
                  <span className="badge-info" data-testid="guidance-jurisdiction-badge">
                    <MapPin size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                    San Francisco, CA
                  </span>
                ) : (
                  <span className="badge-warn" data-testid="guidance-jurisdiction-badge">
                    <MapPin size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                    {selectedSite
                      ? `${selectedSite.city || 'Unknown'}, ${selectedSite.state || '—'}`
                      : 'No site'}
                  </span>
                )}
                {(selectedItemId !== null || intendedStream !== null) && (
                  <button
                    type="button"
                    className="vw-btn vw-btn-xs vw-btn-ghost"
                    data-testid="guidance-clear-btn"
                    onClick={clearGuidance}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    {t.clearSelectionBtn}
                  </button>
                )}
              </div>
            </div>

            {sites.length > 1 && (
              <label className="vw-field" style={{ maxWidth: 420 }}>
                <span>{t.siteSelectLabel}</span>
                <select
                  className="vw-select"
                  data-testid="capture-site-select"
                  value={selectedSite?.id ?? ''}
                  onChange={(e) => onSelectSiteId(e.target.value)}
                >
                  {sites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name} — {site.city}, {site.state}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {jurisdiction === null ? (
              <div className="vw-alert-info" role="status" aria-live="polite" data-testid="guidance-unsupported-site">
                {t.unsupportedSiteGuidance}
              </div>
            ) : (
              <div className="vw-stack" style={{ gap: 10 }}>
                {/* Explicit Item Picker */}
                <div className="vw-stack" style={{ gap: 6 }}>
                  <span className="sb-section-label">
                    {locale === 'es' ? '1. Elige el artículo' : '1. Choose item'}
                  </span>
                  <div className="sb-chip-row" role="group" aria-label={t.whichBinHeading}>
                    {SORTING_RULES.map((rule) => {
                      const active = selectedItemId === rule.itemId;
                      return (
                        <button
                          key={rule.id}
                          type="button"
                          className={`sb-choice-chip ${active ? 'is-active' : ''}`}
                          aria-pressed={active}
                          data-testid={`guidance-item-${rule.itemId}`}
                          onClick={() => setSelectedItemId(rule.itemId)}
                        >
                          {rule.labels[locale]}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className={`sb-choice-chip ${selectedItemId === 'other_unclear' ? 'is-active' : ''}`}
                      aria-pressed={selectedItemId === 'other_unclear'}
                      data-testid="guidance-item-other_unclear"
                      onClick={() => setSelectedItemId('other_unclear')}
                    >
                      {locale === 'es' ? 'Otro / Poco claro' : 'Other / Unclear'}
                    </button>
                  </div>
                </div>

                {/* Explicit Optional Intended Bin Comparison */}
                <div className="vw-stack" style={{ gap: 6 }}>
                  <span className="sb-section-label">{t.intendedBinPrompt}</span>
                  <div className="sb-chip-row" role="group" aria-label={t.intendedBinPrompt}>
                    {INTENDED_STREAM_OPTIONS.map((opt) => {
                      const active = intendedStream === opt.value;
                      return (
                        <button
                          key={opt.value ?? 'unconfirmed'}
                          type="button"
                          className={`sb-stream-chip ${active ? 'is-active' : ''} ${
                            opt.value ? `is-stream-${opt.value}` : ''
                          }`}
                          aria-pressed={active}
                          data-testid={`guidance-intended-${opt.value ?? 'unconfirmed'}`}
                          onClick={() => setIntendedStream(opt.value)}
                        >
                          {locale === 'es' ? opt.labelEs : opt.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Guidance Result */}
                <div aria-live="polite" data-testid="guidance-result">
                  {guidance.kind === 'select_item' && (
                    <div className="sb-guidance-idle muted">{t.selectItemPrompt}</div>
                  )}

                  {guidance.kind === 'unsupported_item' && (
                    <div className="vw-alert-info" data-testid="guidance-unsupported-item">
                      {t.unsupportedItemGuidance}
                    </div>
                  )}

                  {guidance.kind === 'guided' && (
                    <div
                      className={`sb-dest-banner sb-dest-${guidance.rule.destination}`}
                      data-testid={`guidance-destination-${guidance.rule.destination}`}
                    >
                      <div className="sb-dest-head">
                        <span className="sb-dest-icon">
                          <DestinationIcon destination={guidance.rule.destination} />
                        </span>
                        <div className="sb-dest-copy">
                          <div className="sb-dest-title" data-testid="guidance-destination-text">
                            {formatSortingDestinationCopy(guidance.rule.destination, locale)}
                          </div>
                          <div className="sb-dest-condition">
                            {guidance.rule.conditionNotes[locale]}
                          </div>
                        </div>
                      </div>

                      {guidance.comparison === 'move' && (
                        <div className="sb-comparison-alert is-move" data-testid="guidance-comparison-move">
                          <AlertTriangle size={16} aria-hidden="true" />
                          <span>
                            {formatSortingComparisonCopy(guidance, intendedStream, locale)}
                          </span>
                        </div>
                      )}

                      {guidance.comparison === 'correct' && (
                        <div className="sb-comparison-alert is-correct" data-testid="guidance-comparison-correct">
                          <CheckCircle2 size={16} aria-hidden="true" />
                          <span>
                            {formatSortingComparisonCopy(guidance, intendedStream, locale)}
                          </span>
                        </div>
                      )}

                      {guidance.comparison === 'not_confirmed' && (
                        <div className="sb-comparison-note" data-testid="guidance-comparison-unconfirmed">
                          {t.intendedBinUnconfirmed}
                        </div>
                      )}

                      <div className="sb-dest-meta">
                        <a
                          href={guidance.rule.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="sb-source-link"
                          data-testid="guidance-source-link"
                        >
                          {guidance.rule.sourceLinkLabel}
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                        <span className="muted" style={{ fontSize: 11.5 }}>
                          {guidance.rule.authority} · {guidance.rule.reviewedOn}
                        </span>
                      </div>

                      <div className="sb-site-bin-match" data-testid="guidance-site-bin-match">
                        {matchingSiteBins.length > 0 ? (
                          <div className="vw-row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 12 }}>
                              {locale === 'es'
                                ? `Contenedor en este sitio: ${matchingSiteBins
                                    .map((b) => `${b.bin_id} (${b.stream})`)
                                    .join(', ')}`
                                : `Matching site bin: ${matchingSiteBins
                                    .map((b) => `${b.bin_id} (${b.stream})`)
                                    .join(', ')}`}
                            </span>
                            {allowCapture && (
                              <button
                                type="button"
                                className="vw-btn vw-btn-xs vw-btn-secondary"
                                data-testid="guidance-locate-bin-btn"
                                onClick={() => locatePhysicalBinSelector(guidance.rule.destination)}
                              >
                                {locale === 'es'
                                  ? 'Ubicar en selector físico'
                                  : 'Locate in physical bin selector'}
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="muted" style={{ fontSize: 12 }}>
                            {locale === 'es'
                              ? `La regla municipal de San Francisco aplica aquí (${guidance.rule.destination}), pero este sitio no tiene ese contenedor configurado en bins_config; ubica el contenedor real en el sitio.`
                              : `San Francisco municipal rule applies (${guidance.rule.destination}), but no matching bin is configured in this site's bins_config — locate the real container on site.`}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* OPTIONAL PHYSICAL FIELD PHOTO EVIDENCE CAPTURE */}
          <section className="vw-card" data-testid="smartbin-capture-section">
            <div className="vw-card-header">
              <div>
                <h2 className="vw-card-title">{t.captureHeading}</h2>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {locale === 'es'
                    ? 'Paso explícito opcional para documentar contaminación o seguimiento de contenedor.'
                    : 'Optional explicit step to document real bin contents or follow-up correction.'}
                </div>
              </div>
              <span className="badge-info" data-testid="capture-timer-badge">
                {t.captureTimerLabel}: {captureMs} ms
              </span>
            </div>

            {!allowCapture ? (
              <div className="vw-alert-info" data-testid="capture-readonly-notice">
                Role <code>{session.role}</code> is view-only for field capture.
              </div>
            ) : (
              <div className="vw-stack">
                <div className="vw-seg-bar">
                  <button
                    type="button"
                    className={`vw-seg-btn ${captureStep === 1 ? 'active' : ''}`}
                    data-testid="capture-step1-btn"
                    onClick={() => setCaptureStep(1)}
                  >
                    {t.step1Heading}
                  </button>
                  <button
                    type="button"
                    className={`vw-seg-btn ${captureStep === 2 ? 'active' : ''}`}
                    disabled={!capturedFile}
                    data-testid="capture-step2-btn"
                    onClick={() => setCaptureStep(2)}
                  >
                    {t.step2Heading}
                  </button>
                </div>

                {captureError && (
                  <div className="vw-alert-danger" data-testid="capture-error-banner">
                    {captureError}
                  </div>
                )}
                {captureNotice && (
                  <div className="vw-alert-success" data-testid="capture-notice-banner">
                    {captureNotice}
                  </div>
                )}
                {binLocateHint && (
                  <div className="vw-alert-info" data-testid="capture-locate-hint">
                    {binLocateHint}
                  </div>
                )}

                {captureStep === 1 ? (
                  <div className="vw-stack">
                    <div className="vw-grid-3">
                      <label className="vw-field">
                        <span>{t.binSelectLabel}</span>
                        {selectedSite && selectedSite.bins_config.length > 0 ? (
                          <select
                            ref={physicalBinSelectRef}
                            className="vw-select"
                            data-testid="physical-bin-select"
                            value={binId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setBinId(nextId);
                              const match = selectedSite.bins_config.find((b) => b.bin_id === nextId);
                              if (match) setBinStream(match.stream);
                              setBinLocateHint(null);
                              beginCaptureTimerIfNeeded();
                            }}
                          >
                            {selectedSite.bins_config.map((b) => (
                              <option key={b.bin_id} value={b.bin_id}>
                                {b.bin_id} ({b.stream}, {b.bin_capacity_cy} CY)
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            className="vw-input"
                            data-testid="physical-bin-input"
                            value={binId}
                            onChange={(e) => setBinId(e.target.value)}
                            placeholder="BIN-R1"
                          />
                        )}
                      </label>

                      <label className="vw-field">
                        <span>{t.streamLabel}</span>
                        <select
                          className="vw-select"
                          data-testid="physical-stream-select"
                          value={binStream}
                          onChange={(e) => {
                            setBinStream(e.target.value as WasteStream);
                            beginCaptureTimerIfNeeded();
                          }}
                        >
                          <option value="trash">trash</option>
                          <option value="recycling">recycling</option>
                          <option value="compost">compost</option>
                          <option value="mixed">mixed</option>
                        </select>
                      </label>

                      <label className="vw-field">
                        <span>{t.phaseLabel}</span>
                        <select
                          className="vw-select"
                          data-testid="physical-phase-select"
                          value={phase}
                          onChange={(e) => {
                            setPhase(e.target.value as EvidencePhase);
                            beginCaptureTimerIfNeeded();
                          }}
                        >
                          {EVIDENCE_PHASES_LIST.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="vw-row" style={{ flexWrap: 'wrap' }}>
                      <label className="vw-btn vw-btn-primary vw-btn-lg" data-testid="camera-capture-label">
                        <Camera size={16} aria-hidden="true" />
                        {t.cameraCaptureBtn}
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          hidden
                          data-testid="capture-file-input"
                          onClick={() => beginCaptureTimerIfNeeded()}
                          onChange={(e) => onPhotoFilePicked(e.target.files?.[0] ?? null)}
                        />
                      </label>

                      {!webcamActive ? (
                        <button
                          type="button"
                          className="vw-btn vw-btn-secondary vw-btn-lg"
                          data-testid="live-webcam-btn"
                          onClick={() => void startWebcamPreview()}
                        >
                          {t.liveWebcamBtn}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="vw-btn vw-btn-primary vw-btn-lg"
                          data-testid="take-snapshot-btn"
                          onClick={takeWebcamSnapshot}
                        >
                          {t.takeSnapshotBtn}
                        </button>
                      )}
                    </div>

                    {webcamActive && (
                      <div className="fs-viewfinder-stage">
                        <video ref={captureVideoRef} muted playsInline />
                        <div className="reticle" aria-hidden="true">
                          <span className="c tl" />
                          <span className="c tr" />
                          <span className="c bl" />
                          <span className="c br" />
                        </div>
                        <button
                          type="button"
                          className="vw-btn vw-btn-danger vw-btn-xs"
                          style={{ position: 'absolute', bottom: 10, right: 10, zIndex: 12 }}
                          onClick={stopWebcamPreview}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="vw-capture-step2-grid" data-testid="capture-step2-panel">
                    {capturedPreviewUrl ? (
                      <div className="fs-viewfinder-stage">
                        <img
                          src={capturedPreviewUrl}
                          alt="Captured bin preview"
                          style={{ maxHeight: 340, width: '100%', objectFit: 'contain' }}
                        />
                        <span className="vp-tag">
                          {binId} · {binStream} · {phase}
                        </span>
                      </div>
                    ) : (
                      <div className="vw-card-sunken muted">No preview image selected.</div>
                    )}

                    <div className="vw-stack">
                      <div className="vw-alert-info" data-testid="no-auto-vision-notice">
                        {t.humanLabelsRequiredNotice}
                      </div>

                      <div className="vw-grid-2">
                        <label className="vw-field">
                          <span>{t.fillBandLabel}</span>
                          <select
                            className="vw-select"
                            data-testid="step2-fill-select"
                            value={fillBand}
                            onChange={(e) => setFillBand(e.target.value as FillBand)}
                          >
                            {FILL_BANDS_LIST.map((band) => (
                              <option key={band} value={band}>
                                {band === 'overflow' ? 'overflow' : `${band.replace('_', '–')}%`}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="vw-field">
                          <span>{t.qualityLabel}</span>
                          <select
                            className="vw-select"
                            data-testid="step2-quality-select"
                            value={qualityStatus}
                            onChange={(e) => setQualityStatus(e.target.value as PhotoQualityStatus)}
                          >
                            {PHOTO_QUALITY_LIST.map((q) => (
                              <option key={q} value={q}>
                                {q}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="vw-row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <span className="vw-pane-title">{t.confirmLabelsHeading}</span>
                        <button
                          type="button"
                          className="vw-btn vw-btn-warn vw-btn-sm"
                          data-testid="cannot-distinguish-btn"
                          onClick={markCannotDistinguish}
                        >
                          {t.cannotDistinguishBtn}
                        </button>
                      </div>

                      <div className="material-chip-grid" data-testid="material-chip-grid">
                        {MATERIAL_CATALOG.map((mat) => {
                          const active = selectedCodes.includes(mat.material_code);
                          return (
                            <button
                              key={mat.material_code}
                              type="button"
                              aria-pressed={active}
                              className={`material-chip ${active ? 'selected' : ''}`}
                              data-testid={`material-chip-${mat.material_code}`}
                              onClick={() => toggleMaterialCode(mat.material_code)}
                            >
                              <span className="material-chip-title">
                                {getMaterialLabel(mat.material_code, locale)}
                              </span>
                              <span className="material-chip-meta">{mat.material_code}</span>
                            </button>
                          );
                        })}
                      </div>

                      <label className="vw-field">
                        <span>{t.abstentionReasonLabel}</span>
                        <input
                          type="text"
                          className="vw-input"
                          data-testid="abstention-reason-input"
                          value={abstentionReason}
                          onChange={(e) => setAbstentionReason(e.target.value)}
                          placeholder="Optional observation note or abstention reason"
                        />
                      </label>

                      <div className="vw-alert-info">{t.pickupDisclaimer}</div>

                      <div className="vw-row" style={{ flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="vw-btn vw-btn-primary vw-btn-lg"
                          disabled={captureSubmitting || !canSubmitCapture}
                          data-testid="submit-capture-btn"
                          onClick={() => void handleSubmitCapture(false)}
                        >
                          {captureSubmitting
                            ? 'Submitting…'
                            : browserOnline
                            ? t.submitCaptureOnlineBtn
                            : t.queueOfflineBtn}
                        </button>
                        <button
                          type="button"
                          className="vw-btn vw-btn-ghost vw-btn-lg"
                          disabled={captureSubmitting}
                          data-testid="discard-capture-btn"
                          onClick={() => resetCaptureForm(true)}
                        >
                          {locale === 'es' ? 'Descartar borrador' : 'Discard Draft'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* TAB 2: OFFLINE QUEUE */}
      <div className="vw-stage-scroll" hidden={activeTab !== 'queue'} data-testid="smartbin-queue-panel">
        <div className="vw-page-container">
          <section className="vw-card">
            <div className="vw-card-header">
              <div className="vw-row">
                <h2 className="vw-card-title">{t.offlineQueueHeading}</h2>
                <VisualStateBadge state="pending_network" locale={locale} compact />
              </div>
              <button
                type="button"
                className="vw-btn vw-btn-secondary vw-btn-sm"
                disabled={!allowCapture || syncingQueue || pendingQueue.length === 0 || !browserOnline}
                data-testid="sync-queue-btn"
                onClick={() => void handleManualSyncQueue()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                {syncingQueue ? 'Syncing…' : `${t.syncQueueBtn} (${pendingQueue.length})`}
              </button>
            </div>

            {syncMessage && (
              <div className="vw-alert-info" data-testid="queue-sync-message">
                {syncMessage}
              </div>
            )}

            {pendingQueue.length === 0 ? (
              <div className="vw-row muted" data-testid="queue-empty-state">
                <VisualStateBadge state="empty" locale={locale} compact />
                <span>No captures waiting in SmartBin offline queue.</span>
              </div>
            ) : (
              <div className="vw-table-wrap">
                <table className="vw-table" data-testid="queue-items-table">
                  <thead>
                    <tr>
                      <th>State</th>
                      <th>Bin / Stream / Phase</th>
                      <th>Labels</th>
                      <th>Expires</th>
                      <th>Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingQueue.map((item) => (
                      <tr key={item.client_uuid}>
                        <td>
                          <VisualStateBadge state="pending_network" locale={locale} compact />
                        </td>
                        <td>
                          <strong>{item.bin_id}</strong> · {item.stream} · {item.phase}
                        </td>
                        <td>
                          {item.confirmed_labels.map((l) => (
                            <code key={l.material_code}>{l.material_code} </code>
                          ))}
                        </td>
                        <td>{formatDateTimeShort(item.expires_at)}</td>
                        <td style={{ color: 'var(--red)' }}>{item.last_error ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
