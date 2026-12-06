import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ExternalLink,
  Leaf,
  MapPin,
  Radio,
  Recycle,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Volume2,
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
import { apiClient, ApiClientError, type CameraVisionResult, type DetectedLocationContext, type GamificationAwardDto } from '../api/client';
import { speakAssistantText, unlockLiveAudio } from '../assistant/liveAudioPlayer';
import type { LiveVoicePhase } from '../assistant/useLiveVoiceConversation';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import { SortingVerdictSignal, type VerdictSignalState } from '../components/SortingVerdictSignal';
import { DisclosureCard } from '../components/ui/DisclosureCard';
import {
  getMaterialLabel,
  MATERIAL_CATALOG,
  TRANSLATIONS,
  type Locale,
} from '../i18n/translations';
import { createClientUuid } from '../utils/format';
import type { LiveAutoFillCommand } from '../utils/liveAutoFill';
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
import { playFineAlertBeep, playGreenSuccessChime } from '../utils/verdictSound';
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
  onSelectSiteId?: (siteId: string) => void;
  detectedLocation?: DetectedLocationContext | null;
  locationMode?: 'auto' | 'manual';
  locatingGps?: boolean;
  onRefreshGps?: () => void;
  browserOnline: boolean;
  initialTab?: CaptureViewTab;
  navigationRequest?: { tab: CaptureViewTab; nonce: number } | null;
  onQueueCountChange: (count: number) => void;
  onEvidenceConfirmed?: (award?: GamificationAwardDto | null) => void;
  onGamificationReward?: (award: GamificationAwardDto | null, message?: string) => void;
  onUnsavedChange?: (flowLabel: string | null) => void;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
  latestVision?: CameraVisionResult | null;
  onVisionResult?: (vision: CameraVisionResult | null) => void;
  onStartLiveWithCamera?: (vision?: CameraVisionResult | null) => void;
  onCameraLiveActiveChange?: (active: boolean) => void;
  liveActive?: boolean;
  livePhase?: LiveVoicePhase;
  liveAutoFillCommand?: LiveAutoFillCommand | null;
  cameraScanRequestNonce?: number;
  captureLiveFrameRef?: MutableRefObject<(() => Promise<CameraVisionResult | null>) | null>;
  startCameraRef?: MutableRefObject<(() => Promise<boolean>) | null>;
  onUploadedPhotoChange?: (meta: { loaded: boolean; fileName: string | null }) => void;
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

const MAX_AUTO_SCANS_PER_SESSION = 24;

function DestinationIcon({ destination }: { destination: SortingDestination | 'abstain' }) {
  if (destination === 'recycling') return <Recycle size={20} aria-hidden="true" />;
  if (destination === 'compost') return <Leaf size={20} aria-hidden="true" />;
  if (destination === 'abstain') return <AlertTriangle size={20} aria-hidden="true" />;
  return <Trash2 size={20} aria-hidden="true" />;
}

async function blobToResizedJpegBase64(blob: Blob, maxDim = 768): Promise<string> {
  if (typeof document !== 'undefined' && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height, 1));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, w, h);
        bitmap.close?.();
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        return dataUrl.replace(/^data:image\/jpeg;base64,/i, '');
      }
      bitmap.close?.();
    } catch {
      // Fallback to raw bytes below if bitmap decode is unavailable
    }
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 0x8000;
  let bin = '';
  for (let i = 0; i < buf.length; i += chunkSize) {
    bin += String.fromCharCode(...buf.subarray(i, Math.min(i + chunkSize, buf.length)));
  }
  return btoa(bin);
}

export function SmartBinCaptureView({
  session,
  locale,
  sites,
  selectedSiteId,
  detectedLocation = null,
  locationMode = 'auto',
  locatingGps = false,
  onRefreshGps,
  browserOnline,
  onQueueCountChange,
  onEvidenceConfirmed,
  onGamificationReward,
  onUnsavedChange,
  onAiStatus,
  latestVision = null,
  onVisionResult,
  onStartLiveWithCamera,
  onCameraLiveActiveChange,
  liveActive = false,
  livePhase = 'off',
  liveAutoFillCommand = null,
  cameraScanRequestNonce = 0,
  captureLiveFrameRef,
  startCameraRef,
  onUploadedPhotoChange,
}: SmartBinCaptureViewProps) {
  const t = TRANSLATIONS[locale];
  const allowCapture = canCaptureEvidence(session.role);

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );

  // Camera & AI Vision Hero state
  const [webcamActive, setWebcamActive] = useState(false);
  const [autoScanEnabled, setAutoScanEnabled] = useState(false);
  const [visionAnalyzing, setVisionAnalyzing] = useState(false);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [autoFillSourceTag, setAutoFillSourceTag] = useState<'camera' | 'live' | 'manual' | null>(
    null
  );
  const [liveAutoFillNotice, setLiveAutoFillNotice] = useState<string | null>(null);
  const [manualEditOpen, setManualEditOpen] = useState(false);
  const [manualGuidanceOpen, setManualGuidanceOpen] = useState(false);

  const captureVideoRef = useRef<HTMLVideoElement | null>(null);
  const captureStreamRef = useRef<MediaStream | null>(null);
  const captureStartRef = useRef<number | null>(null);
  const visionBusyRef = useRef(false);
  const autoScanCountRef = useRef(0);

  // Evidence capture state (auto-filled by AI Vision or ChatGPT LIVE voice; editable anytime)
  const [binId, setBinId] = useState('');
  const [binStream, setBinStream] = useState<WasteStream>('recycling');
  const [phase, setPhase] = useState<EvidencePhase>('pre_pickup');
  const [capturedFile, setCapturedFile] = useState<Blob | null>(null);
  const [capturedFileName, setCapturedFileName] = useState('bin_capture.jpg');
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const [captureMs, setCaptureMs] = useState<number>(0);

  const [fillBand, setFillBand] = useState<FillBand>('25_50');
  const [qualityStatus, setQualityStatus] = useState<PhotoQualityStatus>('ok');
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [abstentionReason, setAbstentionReason] = useState('');
  const [captureSubmitting, setCaptureSubmitting] = useState(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  // Secondary manual deterministic rule check state
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [intendedStream, setIntendedStream] = useState<WasteStream | null>(null);
  const [showAllIntended, setShowAllIntended] = useState(false);
  const [rewardBusyKey, setRewardBusyKey] = useState<string | null>(null);
  const [rewardedKeys, setRewardedKeys] = useState<Record<string, boolean>>({});
  const [rescuedVisionKeys, setRescuedVisionKeys] = useState<Record<string, boolean>>({});
  const [rescuedManualItemId, setRescuedManualItemId] = useState<string | null>(null);

  // Background silent retry queue (only surfaced if an upload failed offline)
  const [pendingQueue, setPendingQueue] = useState<OfflinePendingCapture[]>([]);
  const [syncingQueue, setSyncingQueue] = useState(false);

  useEffect(() => {
    setSelectedItemId(null);
    setIntendedStream(null);
    setVisionError(null);
    onVisionResult?.(null);
  }, [selectedSite?.id]);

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
    onUnsavedChange?.(capturedFile ? 'Unsaved camera evidence draft' : null);
  }, [capturedFile, onUnsavedChange]);

  useEffect(() => {
    onCameraLiveActiveChange?.(webcamActive);
  }, [webcamActive, onCameraLiveActiveChange]);

  useEffect(() => {
    onUploadedPhotoChange?.({
      loaded: Boolean(capturedFile),
      fileName: capturedFile ? capturedFileName : null,
    });
  }, [capturedFile, capturedFileName, onUploadedPhotoChange]);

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
            setPendingQueue(await loadPendingCaptures(session.org.id, session.user.id));
            if (res.syncedCount > 0) onEvidenceConfirmed?.();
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

  const activeGpsLocation = locationMode === 'auto' ? detectedLocation : null;
  const jurisdiction = useMemo(() => {
    if (activeGpsLocation) {
      return activeGpsLocation.is_san_francisco ? 'us-ca-san-francisco' : null;
    }
    return normalizeJurisdiction(selectedSite);
  }, [activeGpsLocation, selectedSite]);
  const guidance = useMemo(() => {
    const effectiveSite =
      selectedSite && activeGpsLocation
        ? {
            ...selectedSite,
            city: activeGpsLocation.city,
            state: activeGpsLocation.state,
          }
        : selectedSite;
    return resolveSortingGuidance({
      site: effectiveSite,
      itemId: selectedItemId,
      intendedStream,
    });
  }, [activeGpsLocation, selectedSite, selectedItemId, intendedStream]);

  const matchingSiteBins = useMemo(() => {
    if (guidance.kind !== 'guided') return [];
    return findMatchingSiteBins(selectedSite, guidance.rule.destination);
  }, [guidance, selectedSite]);

  function beginCaptureTimerIfNeeded() {
    if (captureStartRef.current === null) {
      captureStartRef.current = performance.now();
    }
  }

  const applyVisionToForm = useCallback(
    (vision: CameraVisionResult) => {
      if (vision.matched_bin_id) {
        setBinId(vision.matched_bin_id);
      }
      const nextStream: WasteStream | null =
        vision.visible_bin_stream === 'recycling' ||
        vision.visible_bin_stream === 'compost' ||
        vision.visible_bin_stream === 'trash' ||
        vision.visible_bin_stream === 'mixed'
          ? vision.visible_bin_stream
          : vision.recommended_bin !== 'abstain'
          ? vision.recommended_bin
          : null;

      if (nextStream) {
        setBinStream(nextStream);
        setIntendedStream(nextStream);
      } else if (vision.matched_bin_id && selectedSite) {
        const matched = selectedSite.bins_config.find((b) => b.bin_id === vision.matched_bin_id);
        if (matched) setBinStream(matched.stream);
      }

      if (vision.matched_sf_rule_id) {
        setSelectedItemId(vision.matched_sf_rule_id);
      }
      setFillBand(vision.fill_band);
      setQualityStatus(vision.quality_status);
      if (vision.material_codes.length > 0) {
        setSelectedCodes(vision.material_codes);
      }
      if (vision.abstained && vision.abstain_reason) {
        setAbstentionReason(vision.abstain_reason);
      } else if (vision.action_instruction) {
        setAbstentionReason(vision.action_instruction);
      }
      setAutoFillSourceTag('camera');
    },
    [selectedSite]
  );

  const analyzePhotoBlob = useCallback(
    async (blob: Blob, speakWhenIdle: boolean): Promise<CameraVisionResult | null> => {
      if (!selectedSite || visionBusyRef.current) return null;
      visionBusyRef.current = true;
      setVisionAnalyzing(true);
      setVisionError(null);
      onAiStatus?.({
        state: 'thinking',
        stepLabel: 'AI VISION',
        message: 'Analyzing camera frame for item, bin color, and city rules…',
      });

      try {
        const imageBase64 = await blobToResizedJpegBase64(blob);
        const result = await apiClient.analyzeCameraFrame({
          imageBase64,
          mimeType: 'image/jpeg',
          siteId: selectedSite.id,
          locale,
          detectedLocation: activeGpsLocation,
        });
        onVisionResult?.(result);
        applyVisionToForm(result);
        if (result.is_wrong_bin) {
          playFineAlertBeep();
        } else if (
          !result.abstained &&
          result.recommended_bin !== 'abstain' &&
          result.visible_bin_stream === result.recommended_bin
        ) {
          playGreenSuccessChime();
        }
        onAiStatus?.({
          state: 'idle',
          stepLabel: result.is_wrong_bin ? 'FINE ALERT' : 'AI READY',
          message: result.headline,
        });
        if (speakWhenIdle && !liveActive && result.spoken_feedback) {
          void speakAssistantText(result.spoken_feedback, {
            locale,
            synthesizeSpeech: (txt, loc) => apiClient.synthesizeAskSpeech(txt, loc),
          });
        }
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Camera AI analysis failed';
        setVisionError(msg);
        onAiStatus?.({
          state: 'idle',
          stepLabel: 'VISION ERROR',
          message: msg,
        });
        return null;
      } finally {
        visionBusyRef.current = false;
        setVisionAnalyzing(false);
      }
    },
    [applyVisionToForm, activeGpsLocation, liveActive, locale, onAiStatus, onVisionResult, selectedSite]
  );

  function setAttachedPhoto(blob: Blob, fileName: string) {
    setCaptureMs(
      Math.max(1, Math.round(performance.now() - (captureStartRef.current ?? performance.now())))
    );
    setCapturedFile(blob);
    setCapturedFileName(fileName);
    if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
    setCapturedPreviewUrl(URL.createObjectURL(blob));
    setCaptureError(null);
    setCaptureNotice(null);
  }

  function onPhotoFilePicked(file: File | null) {
    if (!file) return;
    unlockLiveAudio();
    beginCaptureTimerIfNeeded();
    stopWebcamPreview();
    setAttachedPhoto(file, file.name || `bin_${binId || 'capture'}_${Date.now()}.jpg`);
    void analyzePhotoBlob(file, true);
  }

  const startWebcamPreview = useCallback(async (): Promise<boolean> => {
    unlockLiveAudio();
    setCaptureError(null);
    setVisionError(null);
    beginCaptureTimerIfNeeded();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCaptureError('Live camera unavailable on this browser; use Take / Upload Photo instead.');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      captureStreamRef.current = stream;
      autoScanCountRef.current = 0;
      setWebcamActive(true);
      window.setTimeout(() => {
        if (captureVideoRef.current) {
          captureVideoRef.current.srcObject = stream;
          void captureVideoRef.current.play().catch(() => {});
        }
      }, 20);
      return true;
    } catch (err) {
      setCaptureError(
        `Camera permission error: ${err instanceof Error ? err.message : 'unavailable'}`
      );
      return false;
    }
  }, []);

  function stopWebcamPreview() {
    setAutoScanEnabled(false);
    if (captureStreamRef.current) {
      for (const tr of captureStreamRef.current.getTracks()) tr.stop();
      captureStreamRef.current = null;
    }
    setWebcamActive(false);
  }

  const captureAndAnalyzeWebcamFrame = useCallback(
    async (stopAfterScan: boolean, speakVerdict: boolean): Promise<CameraVisionResult | null> => {
      const video = captureVideoRef.current;
      if (!video || visionBusyRef.current) return null;

      // Wait briefly if live video stream is still warming up its first frame
      if (video.readyState < 2 || video.videoWidth === 0) {
        await new Promise<void>((resolve) => {
          const deadline = window.setTimeout(resolve, 1500);
          const checkReady = () => {
            if (video.readyState >= 2 && video.videoWidth > 0) {
              window.clearTimeout(deadline);
              resolve();
            } else {
              window.setTimeout(checkReady, 80);
            }
          };
          checkReady();
        });
      }

      const srcW = video.videoWidth || 1280;
      const srcH = video.videoHeight || 720;
      const scale = Math.min(1, 768 / Math.max(srcW, srcH, 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(srcW * scale));
      canvas.height = Math.max(1, Math.round(srcH * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82)
      );
      if (!blob) return null;

      setAttachedPhoto(blob, `bin_${binId || 'live'}_${Date.now()}.jpg`);
      if (stopAfterScan) {
        stopWebcamPreview();
      }
      return await analyzePhotoBlob(blob, speakVerdict);
    },
    [analyzePhotoBlob, binId]
  );

  // Register live frame capture & camera launch refs so ChatGPT LIVE can inspect frames on demand
  useEffect(() => {
    if (!startCameraRef) return;
    startCameraRef.current = () => startWebcamPreview();
    return () => {
      startCameraRef.current = null;
    };
  }, [startCameraRef, startWebcamPreview]);

  useEffect(() => {
    if (!captureLiveFrameRef) return;
    captureLiveFrameRef.current = webcamActive
      ? () => captureAndAnalyzeWebcamFrame(false, false)
      : null;
    return () => {
      captureLiveFrameRef.current = null;
    };
  }, [captureLiveFrameRef, webcamActive, captureAndAnalyzeWebcamFrame]);

  // Continuous Smart Watch: runs automatically when BOTH Start Live Camera AND ChatGPT LIVE are active (or manual Auto-Scan ON)
  useEffect(() => {
    const watchingViaLive = webcamActive && liveActive;
    if (!webcamActive || (!autoScanEnabled && !watchingViaLive)) return;

    let initialTimer: number | null = null;
    if (watchingViaLive && !visionBusyRef.current) {
      const lastMs = latestVision ? Date.parse(latestVision.analyzed_at) : 0;
      const recentlyScanned = Number.isFinite(lastMs) && Date.now() - lastMs < 3000;
      if (!recentlyScanned) {
        initialTimer = window.setTimeout(() => {
          if (document.visibilityState !== 'hidden' && !visionBusyRef.current && livePhase !== 'speaking') {
            autoScanCountRef.current += 1;
            void captureAndAnalyzeWebcamFrame(false, false);
          }
        }, 650);
      }
    }

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden' || visionBusyRef.current) return;
      if (watchingViaLive && livePhase === 'speaking') return;
      if (autoScanCountRef.current >= MAX_AUTO_SCANS_PER_SESSION) {
        setAutoScanEnabled(false);
        return;
      }
      autoScanCountRef.current += 1;
      void captureAndAnalyzeWebcamFrame(false, false);
    }, watchingViaLive ? 5000 : 4500);

    return () => {
      if (initialTimer !== null) window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [webcamActive, autoScanEnabled, liveActive, livePhase, latestVision?.analyzed_at, captureAndAnalyzeWebcamFrame]);

  // Trigger camera scan when requested from AskSmartBin LIVE Voice drawer
  const lastScanNonceRef = useRef(0);
  useEffect(() => {
    if (cameraScanRequestNonce > 0 && cameraScanRequestNonce !== lastScanNonceRef.current) {
      lastScanNonceRef.current = cameraScanRequestNonce;
      if (webcamActive) {
        void captureAndAnalyzeWebcamFrame(false, false);
      } else {
        setLiveAutoFillNotice('Start Live Camera or upload a photo so LIVE Voice can inspect it.');
      }
    }
  }, [cameraScanRequestNonce, webcamActive, captureAndAnalyzeWebcamFrame]);

  // Apply LIVE Voice auto-fill commands & voice confirmations
  const lastAutoFillNonceRef = useRef(0);
  useEffect(() => {
    if (!liveAutoFillCommand || liveAutoFillCommand.nonce === lastAutoFillNonceRef.current) return;
    lastAutoFillNonceRef.current = liveAutoFillCommand.nonce;

    const appliedParts: string[] = [];
    if (liveAutoFillCommand.selectedItemId) {
      setSelectedItemId(liveAutoFillCommand.selectedItemId);
    }
    if (liveAutoFillCommand.intendedStream) {
      setIntendedStream(liveAutoFillCommand.intendedStream);
    }
    if (liveAutoFillCommand.binId) {
      setBinId(liveAutoFillCommand.binId);
      appliedParts.push(`Bin ${liveAutoFillCommand.binId}`);
    }
    if (liveAutoFillCommand.binStream) {
      setBinStream(liveAutoFillCommand.binStream);
      appliedParts.push(`Stream ${liveAutoFillCommand.binStream}`);
    }
    if (liveAutoFillCommand.fillBand) {
      setFillBand(liveAutoFillCommand.fillBand);
      appliedParts.push(`Fill ${liveAutoFillCommand.fillBand.replace('_', '–')}%`);
    }
    if (liveAutoFillCommand.materialCodes && liveAutoFillCommand.materialCodes.length > 0) {
      setSelectedCodes(liveAutoFillCommand.materialCodes);
      appliedParts.push(`Labels: ${liveAutoFillCommand.materialCodes.join(', ')}`);
    }

    if (appliedParts.length > 0) {
      setAutoFillSourceTag('live');
      setLiveAutoFillNotice(`Auto-filled from LIVE Voice: ${appliedParts.join(' · ')}`);
    }

    if (liveAutoFillCommand.triggerStartCamera && !webcamActive) {
      void startWebcamPreview();
    }

    if (liveAutoFillCommand.triggerScanCamera) {
      if (webcamActive) {
        void captureAndAnalyzeWebcamFrame(false, false);
      } else {
        setLiveAutoFillNotice('Starting or waiting for Live Camera so ChatGPT LIVE can inspect it…');
      }
    }

    if (liveAutoFillCommand.triggerMovedToRightBin && selectedSite) {
      if (latestVision && !latestVision.abstained) {
        void handleConfirmSortReward({
          key: `vision:${latestVision.analyzed_at}`,
          eventType: 'vision_scan_verified',
          itemId: latestVision.matched_sf_rule_id ?? latestVision.detected_item,
          metadata: {
            mistake_prevented: latestVision.is_wrong_bin,
            recommended_bin: latestVision.recommended_bin,
            material_codes: latestVision.material_codes,
          },
          successLabel: 'Moved to recommended bin via LIVE Voice!',
          moveToStream:
            latestVision.recommended_bin !== 'abstain' ? latestVision.recommended_bin : undefined,
        });
      } else if (guidance.kind === 'guided') {
        void handleConfirmSortReward({
          key: `move:${guidance.rule.itemId}:${intendedStream ?? ''}`,
          eventType: guidance.comparison === 'move' ? 'mistake_prevented' : 'clean_sort_verified',
          itemId: guidance.rule.itemId,
          metadata: { to_stream: guidance.rule.destination },
          successLabel: 'Sorted correctly via LIVE Voice!',
          moveToStream: guidance.rule.destination,
        });
      }
    }

    if (liveAutoFillCommand.triggerConfirmSave) {
      const hasLabels =
        (liveAutoFillCommand.materialCodes?.length ?? selectedCodes.length) > 0 ||
        qualityStatus !== 'ok';
      if (capturedFile && selectedSite && binId.trim() && hasLabels && !captureSubmitting) {
        void handleSubmitCapture(false, liveAutoFillCommand.materialCodes);
      } else if (!capturedFile) {
        setLiveAutoFillNotice('Auto-filled fields — scan or snap a photo once to save evidence.');
      }
    }
  }, [
    liveAutoFillCommand,
    webcamActive,
    captureAndAnalyzeWebcamFrame,
    capturedFile,
    selectedSite,
    binId,
    selectedCodes,
    qualityStatus,
    captureSubmitting,
  ]);

  function toggleMaterialCode(code: string) {
    setAutoFillSourceTag('manual');
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  }

  function markCannotDistinguish() {
    setAutoFillSourceTag('manual');
    setQualityStatus('unreadable');
    setSelectedCodes(['UNSORTED_MIXED']);
    if (!abstentionReason.trim()) {
      setAbstentionReason('Operator marked: cannot distinguish contents');
    }
  }

  function buildMaterialLabels(overrideCodes?: string[]): MaterialLabel[] {
    const codes = overrideCodes && overrideCodes.length > 0 ? overrideCodes : selectedCodes;
    return codes.map((code) => {
      const cat = MATERIAL_CATALOG.find((m) => m.material_code === code)?.category ?? 'unknown';
      return {
        material_code: code,
        category: cat,
        confidence: qualityStatus === 'ok' ? 0.95 : 0.35,
      };
    });
  }

  function resetCaptureForm(clearVisionToo = false) {
    setCapturedFile(null);
    if (capturedPreviewUrl) {
      URL.revokeObjectURL(capturedPreviewUrl);
      setCapturedPreviewUrl(null);
    }
    setSelectedCodes([]);
    setQualityStatus('ok');
    setAbstentionReason('');
    setAutoFillSourceTag(null);
    setLiveAutoFillNotice(null);
    captureStartRef.current = null;
    if (clearVisionToo) {
      onVisionResult?.(null);
      setSelectedItemId(null);
      setIntendedStream(null);
    }
  }

  const canSubmitCapture =
    Boolean(selectedSite) &&
    Boolean(capturedFile) &&
    Boolean(binId.trim()) &&
    (selectedCodes.length > 0 || qualityStatus !== 'ok');

  async function handleSubmitCapture(forceOfflineRetry: boolean, overrideCodes?: string[]) {
    if (!selectedSite || !capturedFile || !binId.trim()) {
      setCaptureError('Select site, bin ID, and capture or upload a photo first.');
      return;
    }
    const effectiveCodes =
      overrideCodes && overrideCodes.length > 0
        ? overrideCodes
        : selectedCodes.length > 0
        ? selectedCodes
        : qualityStatus === 'ok'
        ? ['UNSORTED_MIXED']
        : [];

    setCaptureError(null);
    setCaptureNotice(null);
    setCaptureSubmitting(true);

    const clientUuid = createClientUuid();
    const capturedAtUtc = new Date().toISOString();
    const labels = buildMaterialLabels(effectiveCodes);
    const proposedLabels = latestVision ? buildMaterialLabels(latestVision.material_codes) : [];

    const saveForRetry = async (errorReason?: string) => {
      await enqueuePendingCapture({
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
        proposed_labels: proposedLabels,
        confirmed_labels: labels,
        abstention_reason: qualityStatus === 'ok' ? null : abstentionReason || qualityStatus,
        reason: abstentionReason || `SmartBin camera observation (${locale})`,
        capture_ms: captureMs,
        inference_ms: latestVision ? 1200 : 0,
        file_name: capturedFileName,
        mime_type: capturedFile.type || 'image/jpeg',
        blob: capturedFile,
      });
      setPendingQueue(await loadPendingCaptures(session.org.id, session.user.id));
      setCaptureNotice(
        `Connection interrupted — photo saved temporarily for auto-retry when signal returns${
          errorReason ? ` (${errorReason})` : ''
        }.`
      );
      resetCaptureForm(true);
    };

    try {
      if (forceOfflineRetry || !browserOnline) {
        await saveForRetry('network_offline');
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
          proposed_labels: proposedLabels,
        },
        clientUuid
      );

      const confirmed = await apiClient.confirmEvidence(evidence.id, {
        expected_version: evidence.expected_version,
        confirmed_labels: labels,
        quality_status: qualityStatus,
        fill_band: fillBand,
        abstention_reason: qualityStatus === 'ok' ? null : abstentionReason || qualityStatus,
        reason: abstentionReason || `SmartBin AI Vision + human confirmation (${locale})`,
      });

      setCaptureNotice(
        `Saved · Evidence ${confirmed.evidence.id.slice(0, 8)} confirmed for ${binId.trim()} (${binStream}).`
      );
      onAiStatus?.({
        state: 'idle',
        stepLabel: 'CONFIRMED',
        message: `Evidence ${confirmed.evidence.id.slice(0, 8)} saved for ${selectedSite.name}.`,
      });
      onEvidenceConfirmed?.(confirmed.gamification_award ?? null);
      resetCaptureForm(true);
    } catch (err) {
      if (err instanceof TypeError) {
        await saveForRetry('network_unreachable');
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

  async function handleRetryPendingQueue() {
    if (!browserOnline) return;
    setSyncingQueue(true);
    try {
      const res = await syncPendingCaptures(session.org.id, session.user.id);
      setPendingQueue(await loadPendingCaptures(session.org.id, session.user.id));
      if (res.syncedCount > 0) {
        setCaptureNotice(`Retried and synced ${res.syncedCount} pending photo(s).`);
        onEvidenceConfirmed?.();
      }
    } finally {
      setSyncingQueue(false);
    }
  }

  async function handleConfirmSortReward(params: {
    key: string;
    eventType: 'mistake_prevented' | 'clean_sort_verified' | 'vision_scan_verified';
    itemId: string;
    metadata?: Record<string, unknown>;
    successLabel: string;
    moveToStream?: WasteStream;
  }) {
    if (!selectedSite || rewardBusyKey || rewardedKeys[params.key]) return;
    setRewardBusyKey(params.key);
    setCaptureError(null);
    try {
      const res = await apiClient.recordGamificationAction({
        siteId: selectedSite.id,
        eventType: params.eventType,
        itemId: params.itemId,
        metadata: params.metadata,
      });
      setRewardedKeys((prev) => ({ ...prev, [params.key]: true }));
      if (params.key.startsWith('vision:') && params.metadata?.mistake_prevented === true) {
        setRescuedVisionKeys((prev) => ({ ...prev, [params.key]: true }));
      }
      if (params.eventType === 'mistake_prevented') {
        setRescuedManualItemId(params.itemId);
      }
      playGreenSuccessChime();
      if (params.moveToStream) {
        setIntendedStream(params.moveToStream);
        setBinStream(params.moveToStream);
      }
      if (res.capped) {
        onGamificationReward?.(null, res.reason ?? 'Verified sort recorded for site accuracy.');
      } else if (res.award) {
        onGamificationReward?.(res.award, params.successLabel);
      }
    } catch (err) {
      setCaptureError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Unable to credit sorting reward'
      );
    } finally {
      setRewardBusyKey(null);
    }
  }

  const visibleIntendedOptions = INTENDED_STREAM_OPTIONS.filter(
    (opt) => showAllIntended || (opt.value !== 'mixed' && opt.value !== 'unknown')
  );

  return (
    <div className="vw-stage" data-testid="smartbin-capture-view">
      <div className="vw-stage-scroll">
        <div className="sb-editorial-wrap">
          {pendingQueue.length > 0 && (
            <div className="sb-retry-banner" data-testid="pending-retry-banner">
              <span>
                {pendingQueue.length} photo capture(s) queued while signal dropped.
              </span>
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-secondary"
                disabled={syncingQueue || !browserOnline}
                data-testid="sync-queue-btn"
                onClick={() => void handleRetryPendingQueue()}
              >
                <RefreshCw size={12} aria-hidden="true" />
                {syncingQueue ? 'Syncing…' : 'Retry Sync'}
              </button>
            </div>
          )}

          {/* HERO #1 AT VERY TOP: LIVE CAMERA AI SCANNER + AUTO-FILL + CHATGPT LIVE VOICE */}
          <section className="vw-card sb-camera-hero" data-testid="smartbin-camera-hero">
            <div className="sb-camera-hero-head">
              <div>
                <h2 className="vw-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Camera size={18} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                  <span>Live Camera AI Scanner</span>
                </h2>
                <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  Point at any waste item or bin — AI recognizes the bin, applies SF rules, and auto-fills evidence below.
                </div>
              </div>

              <div className="sb-vision-badge-row">
                {locatingGps ? (
                  <span className="badge-info" data-testid="guidance-jurisdiction-badge">
                    <MapPin size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                    Locating via GPS…
                  </span>
                ) : activeGpsLocation ? (
                  <button
                    type="button"
                    className={activeGpsLocation.is_san_francisco ? 'badge-success' : 'badge-warn'}
                    style={{ border: 'none', cursor: onRefreshGps ? 'pointer' : 'default' }}
                    data-testid="guidance-jurisdiction-badge"
                    onClick={() => onRefreshGps?.()}
                    title="Auto-detected via GPS — click to refresh"
                  >
                    <MapPin size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                    {activeGpsLocation.is_san_francisco
                      ? 'GPS · San Francisco, CA'
                      : `GPS · ${activeGpsLocation.city}${
                          activeGpsLocation.state ? `, ${activeGpsLocation.state}` : ''
                        } · Non-SF`}
                  </button>
                ) : jurisdiction === 'us-ca-san-francisco' ? (
                  <span className="badge-success" data-testid="guidance-jurisdiction-badge">
                    <MapPin size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                    San Francisco, CA
                  </span>
                ) : (
                  <span className="badge-warn" data-testid="guidance-jurisdiction-badge">
                    <MapPin size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                    {selectedSite
                      ? `${selectedSite.city || 'Unknown'}, ${selectedSite.state || '—'} · Non-SF`
                      : 'No site'}
                  </span>
                )}

                {onStartLiveWithCamera && (
                  <button
                    type="button"
                    className={`sb-live-pill ${liveActive ? 'is-active' : ''}`}
                    data-testid="camera-hero-live-btn"
                    onClick={() => {
                      unlockLiveAudio();
                      onStartLiveWithCamera(latestVision);
                    }}
                  >
                    <Radio size={12} aria-hidden="true" />
                    <span>{liveActive ? 'LIVE Active' : 'Talk LIVE'}</span>
                  </button>
                )}
              </div>
            </div>

            {!allowCapture ? (
              <div className="vw-alert-info" data-testid="capture-readonly-notice">
                Role <code>{session.role}</code> is view-only for field capture.
              </div>
            ) : (
              (() => {
                const visionKey = latestVision ? `vision:${latestVision.analyzed_at}` : '';
                const visionRescued = Boolean(visionKey && rescuedVisionKeys[visionKey]);
                const visionCredited = Boolean(visionKey && rewardedKeys[visionKey]);
                const visionSignalState: VerdictSignalState | null = !latestVision
                  ? null
                  : latestVision.abstained
                    ? 'caution'
                    : latestVision.is_wrong_bin && !visionRescued
                      ? 'danger'
                      : visionRescued ||
                          visionCredited ||
                          latestVision.visible_bin_stream === latestVision.recommended_bin
                        ? 'safe'
                        : 'caution';

                const handleRescueOrConfirmVision =
                  latestVision && !latestVision.abstained && selectedSite
                    ? () =>
                        void handleConfirmSortReward({
                          key: visionKey,
                          eventType: 'vision_scan_verified',
                          itemId: latestVision.matched_sf_rule_id ?? latestVision.detected_item,
                          metadata: {
                            mistake_prevented: latestVision.is_wrong_bin,
                            recommended_bin: latestVision.recommended_bin,
                            material_codes: latestVision.material_codes,
                          },
                          successLabel: latestVision.is_wrong_bin
                            ? 'Fine dodged — moved to recommended SF bin!'
                            : 'Vision sort verified!',
                          moveToStream:
                            latestVision.recommended_bin !== 'abstain'
                              ? latestVision.recommended_bin
                              : undefined,
                        })
                    : undefined;

                const stageVerdictClass = visionSignalState
                  ? ` is-verdict-${visionSignalState}`
                  : '';

                const stageVerdictHud =
                  latestVision && visionSignalState ? (
                    <div
                      className={`sb-stage-verdict-hud is-${visionSignalState}`}
                      data-testid="camera-stage-verdict-hud"
                      role={visionSignalState === 'danger' ? 'alert' : 'status'}
                    >
                      <div className="sb-stage-verdict-copy">
                        <span className="sb-stage-verdict-title">
                          {visionSignalState === 'danger'
                            ? 'STOP · UP TO $1,000/DAY FINE'
                            : visionSignalState === 'safe'
                              ? visionRescued
                                ? 'AWESOME SAVE · $0 FINE RISK'
                                : 'GREAT JOB · $0 FINE RISK'
                              : 'CHECK BIN BEFORE DROPPING'}
                        </span>
                        <span className="sb-stage-verdict-sub">
                          {visionSignalState === 'danger'
                            ? `Move ${latestVision.detected_item} → ${latestVision.recommended_bin}`
                            : visionSignalState === 'safe'
                              ? `${latestVision.detected_item} → ${latestVision.recommended_bin}`
                              : latestVision.abstained
                                ? latestVision.abstain_reason || 'Verify local rule'
                                : `Aim for ${latestVision.recommended_bin}`}
                        </span>
                      </div>
                      {visionSignalState === 'danger' && handleRescueOrConfirmVision && (
                        <button
                          type="button"
                          className="sb-stage-hud-btn is-rescue"
                          disabled={rewardBusyKey === visionKey}
                          data-testid="camera-stage-rescue-btn"
                          onClick={handleRescueOrConfirmVision}
                        >
                          {rewardBusyKey === visionKey ? 'Saving…' : 'I moved it (+35 XP)'}
                        </button>
                      )}
                      {visionSignalState === 'safe' && (
                        <button
                          type="button"
                          className="sb-stage-hud-btn is-ok"
                          data-testid="camera-stage-ok-btn"
                          onClick={() => playGreenSuccessChime()}
                          aria-label="Celebrate green sort"
                        >
                          👍 OK!
                        </button>
                      )}
                    </div>
                  ) : null;

                return (
              <>
                {webcamActive ? (
                  <div
                    className={`sb-camera-stage${stageVerdictClass}`}
                    data-testid="camera-hero-stage"
                    data-stage-verdict={visionSignalState ?? 'idle'}
                  >
                    <video ref={captureVideoRef} muted playsInline autoPlay />
                    <span
                      className="sb-camera-pill-overlay"
                      data-testid={liveActive ? 'live-camera-linked-pill' : undefined}
                    >
                      <Sparkles size={12} aria-hidden="true" />
                      {visionAnalyzing
                        ? 'Scanning frame…'
                        : liveActive
                          ? 'LIVE Vision Linked · Watching'
                          : autoScanEnabled
                            ? 'Live Camera · Auto-Scan ON'
                            : 'Live Camera Ready'}
                    </span>
                    <div className="reticle" aria-hidden="true">
                      <span className="c tl" />
                      <span className="c tr" />
                      <span className="c bl" />
                      <span className="c br" />
                    </div>
                    {stageVerdictHud}
                  </div>
                ) : capturedPreviewUrl ? (
                  <div
                    className={`sb-camera-stage${stageVerdictClass}`}
                    data-testid="camera-hero-stage"
                    data-stage-verdict={visionSignalState ?? 'idle'}
                  >
                    <img src={capturedPreviewUrl} alt="Scanned bin frame" />
                    <span className="sb-camera-pill-overlay">
                      {visionAnalyzing ? 'Analyzing AI Vision…' : `${binId || 'Frame'} · ${binStream}`}
                    </span>
                    {stageVerdictHud}
                  </div>
                ) : (
                  <div className="sb-camera-launchpad" data-testid="camera-hero-launchpad">
                    <div className="muted" style={{ fontSize: 13 }}>
                      Start the live camera or snap a photo — SmartBin identifies the item, tells you the right bin, and auto-fills the form in 1 tap.
                    </div>
                    <div className="sb-camera-cta-row">
                      <button
                        type="button"
                        className="vw-btn vw-btn-primary vw-btn-lg"
                        data-testid="live-webcam-btn"
                        onClick={() => void startWebcamPreview()}
                      >
                        <Video size={16} aria-hidden="true" />
                        Start Live Camera
                      </button>

                      <label className="vw-btn vw-btn-secondary vw-btn-lg" data-testid="camera-capture-label">
                        <Upload size={16} aria-hidden="true" />
                        Take / Upload Photo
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
                    </div>
                  </div>
                )}

                {webcamActive && (
                  <div className="sb-camera-controls-grid" data-testid="camera-controls-grid">
                    <button
                      type="button"
                      className="vw-btn vw-btn-primary sb-cam-ctrl-primary"
                      disabled={visionAnalyzing}
                      data-testid="scan-camera-now-btn"
                      onClick={() => void captureAndAnalyzeWebcamFrame(false, true)}
                    >
                      <Sparkles size={15} aria-hidden="true" />
                      {visionAnalyzing ? 'Scanning…' : 'Scan Now (AI Vision)'}
                    </button>

                    <button
                      type="button"
                      className={`vw-btn ${autoScanEnabled ? 'vw-btn-primary' : 'vw-btn-secondary'}`}
                      aria-pressed={autoScanEnabled}
                      data-testid="camera-autoscan-toggle"
                      onClick={() => setAutoScanEnabled((v) => !v)}
                    >
                      {autoScanEnabled ? 'Auto-Scan ON (4s)' : 'Auto-Scan (4s)'}
                    </button>

                    <button
                      type="button"
                      className="vw-btn vw-btn-secondary"
                      data-testid="take-snapshot-btn"
                      onClick={() => void captureAndAnalyzeWebcamFrame(true, false)}
                    >
                      Snap &amp; Freeze
                    </button>

                    <button
                      type="button"
                      className="vw-btn vw-btn-secondary sb-cam-ctrl-stop"
                      data-testid="stop-webcam-btn"
                      onClick={stopWebcamPreview}
                    >
                      Stop Camera
                    </button>
                  </div>
                )}

                {!webcamActive && capturedPreviewUrl && (
                  <div className="sb-photo-actions-grid" data-testid="camera-photo-actions-grid">
                    <button
                      type="button"
                      className="vw-btn vw-btn-secondary vw-btn-sm"
                      data-testid="live-webcam-btn"
                      onClick={() => void startWebcamPreview()}
                    >
                      <Video size={14} aria-hidden="true" />
                      Open Live Camera
                    </button>

                    <label className="vw-btn vw-btn-secondary vw-btn-sm" data-testid="camera-capture-label">
                      <Camera size={14} aria-hidden="true" />
                      New Photo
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
                  </div>
                )}

                {visionAnalyzing && (
                  <div className="vw-alert-info" data-testid="camera-vision-loading">
                    Identifying waste item, bin stream, fill level, and city sorting rule…
                  </div>
                )}

                {visionError && (
                  <div className="vw-alert-warn" data-testid="camera-vision-error">
                    {visionError}
                  </div>
                )}

                {liveAutoFillNotice && (
                  <div className="vw-alert-info" data-testid="live-autofill-notice">
                    {liveAutoFillNotice}
                  </div>
                )}

                {latestVision && visionSignalState && (
                  <div
                    className={`sb-dest-banner ${
                      latestVision.abstained
                        ? 'sb-dest-abstain'
                        : `sb-dest-${latestVision.recommended_bin}`
                    }`}
                    data-testid="camera-vision-verdict"
                  >
                    <SortingVerdictSignal
                      state={visionSignalState}
                      rescued={visionRescued}
                      locale={locale}
                      itemLabel={latestVision.detected_item}
                      wrongBinStream={latestVision.visible_bin_stream}
                      recommendedBin={latestVision.recommended_bin}
                      abstainReason={latestVision.abstain_reason}
                      testIdPrefix="camera-verdict"
                      alertTestId={latestVision.is_wrong_bin ? 'camera-vision-move-alert' : undefined}
                      actionRewardTestId={
                        handleRescueOrConfirmVision
                          ? latestVision.is_wrong_bin
                            ? 'vision-mistake-prevented-btn'
                            : 'vision-clean-sort-btn'
                          : undefined
                      }
                      actionRewardBusy={rewardBusyKey === visionKey}
                      actionRewardDone={visionCredited}
                      actionRewardLabel={
                        latestVision.is_wrong_bin
                          ? `I moved it to ${latestVision.recommended_bin} — Dodge $1,000/day fine! (+35 XP · +20 🪙)`
                          : 'Confirm clean sort & Go Green (+35 XP · +20 🪙)'
                      }
                      onConfirmAction={handleRescueOrConfirmVision}
                    />

                    <div className="sb-dest-head">
                      <span className="sb-dest-icon">
                        {latestVision.abstained ? (
                          <AlertTriangle size={20} aria-hidden="true" />
                        ) : (
                          <DestinationIcon destination={latestVision.recommended_bin} />
                        )}
                      </span>
                      <div className="sb-dest-copy" style={{ flex: 1 }}>
                        <div className="sb-dest-title" data-testid="camera-vision-headline">
                          {latestVision.headline}
                        </div>
                        <div className="sb-dest-condition">
                          {latestVision.action_instruction}
                        </div>
                        <div className="sb-vision-badge-row" style={{ marginTop: 6 }}>
                          <span className="sb-autofill-chip">
                            Detected: {latestVision.detected_item}
                          </span>
                          <span className="sb-autofill-chip">
                            Seen bin: {latestVision.visible_bin_stream}
                          </span>
                          <span className="sb-autofill-chip">
                            Confidence: {Math.round(latestVision.confidence * 100)}%
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="vw-btn vw-btn-xs vw-btn-secondary"
                        data-testid="camera-vision-speak-btn"
                        onClick={() => {
                          unlockLiveAudio();
                          void speakAssistantText(latestVision.spoken_feedback, {
                            locale,
                            synthesizeSpeech: (txt, loc) => apiClient.synthesizeAskSpeech(txt, loc),
                          });
                        }}
                      >
                        <Volume2 size={12} aria-hidden="true" />
                        Speak
                      </button>
                    </div>

                    {latestVision.source_url && (
                      <div className="sb-dest-meta">
                        <a
                          href={latestVision.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="sb-source-link"
                          data-testid="camera-vision-source-link"
                        >
                          {latestVision.source_label ?? 'SF Environment Rule'}
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      </div>
                    )}
                  </div>
                )}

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

                {/* AUTO-FILLED 1-TAP SAVE BAR */}
                {capturedFile && (
                  <div className="sb-autofill-bar" data-testid="autofill-save-bar">
                    <div className="sb-autofill-summary">
                      <span className="badge-info">
                        {autoFillSourceTag === 'camera'
                          ? 'AI Auto-Filled'
                          : autoFillSourceTag === 'live'
                          ? 'LIVE Auto-Filled'
                          : 'Ready to Save'}
                      </span>
                      <span className="sb-autofill-chip" data-testid="autofill-bin-pill">
                        Bin: {binId || '—'}
                      </span>
                      <span className="sb-autofill-chip" data-testid="autofill-stream-pill">
                        Stream: {binStream}
                      </span>
                      <span className="sb-autofill-chip">Fill: {fillBand.replace('_', '–')}%</span>
                      <span className="sb-autofill-chip">
                        Labels:{' '}
                        {selectedCodes.length > 0
                          ? selectedCodes.map((c) => getMaterialLabel(c, locale)).join(', ')
                          : 'None yet'}
                      </span>
                    </div>

                    <div className="sb-autofill-actions">
                      <button
                        type="button"
                        className="vw-btn vw-btn-primary vw-btn-lg"
                        disabled={captureSubmitting || !canSubmitCapture}
                        data-testid="submit-capture-btn"
                        onClick={() => void handleSubmitCapture(false)}
                      >
                        <CheckCircle2 size={16} aria-hidden="true" />
                        {captureSubmitting ? 'Saving…' : 'Confirm & Save Evidence'}
                      </button>

                      <button
                        type="button"
                        className="vw-btn vw-btn-secondary vw-btn-lg"
                        disabled={captureSubmitting}
                        data-testid="discard-capture-btn"
                        onClick={() => resetCaptureForm(true)}
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                )}

                {/* COLLAPSED MANUAL OVERRIDES (HIDDEN UNLESS EXPANDED) */}
                <DisclosureCard
                  title="Edit details manually"
                  summary="Optional override for bin, stream, phase, fill level, or material tags"
                  open={manualEditOpen}
                  onOpenChange={setManualEditOpen}
                  testId="manual-edit-disclosure"
                  triggerTestId="manual-edit-disclosure-trigger"
                >
                  <div className="vw-stack" data-testid="smartbin-capture-section">
                    <div className="vw-grid-3">
                      <label className="vw-field">
                        <span>{t.binSelectLabel}</span>
                        {selectedSite && selectedSite.bins_config.length > 0 ? (
                          <select
                            className="vw-select"
                            data-testid="physical-bin-select"
                            value={binId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setBinId(nextId);
                              const match = selectedSite.bins_config.find((b) => b.bin_id === nextId);
                              if (match) setBinStream(match.stream);
                              setAutoFillSourceTag('manual');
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
                            setAutoFillSourceTag('manual');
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
                          onChange={(e) => setPhase(e.target.value as EvidencePhase)}
                        >
                          {EVIDENCE_PHASES_LIST.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="vw-grid-2">
                      <label className="vw-field">
                        <span>{t.fillBandLabel}</span>
                        <select
                          className="vw-select"
                          data-testid="step2-fill-select"
                          value={fillBand}
                          onChange={(e) => {
                            setFillBand(e.target.value as FillBand);
                            setAutoFillSourceTag('manual');
                          }}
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
                  </div>
                </DisclosureCard>
              </>
                );
              })()
            )}
          </section>

          {/* SECONDARY FALLBACK: MANUAL SF CITY RULE CHECK (COLLAPSED BELOW CAMERA HERO) */}
          <DisclosureCard
            title="No camera handy? Quick manual rule lookup"
            summary="Check verified San Francisco rules manually without taking a photo"
            open={manualGuidanceOpen || selectedItemId !== null || intendedStream !== null}
            onOpenChange={setManualGuidanceOpen}
            testId="smartbin-guidance-card"
            triggerTestId="smartbin-guidance-disclosure-trigger"
          >
            {jurisdiction === null ? (
              <div className="vw-alert-info" role="status" aria-live="polite" data-testid="guidance-unsupported-site">
                {t.unsupportedSiteGuidance}
              </div>
            ) : (
              <div className="vw-stack" style={{ gap: 14 }}>
                <div className="vw-row-between">
                  <span className="sb-section-label">1. What are you tossing?</span>
                  {(selectedItemId !== null || intendedStream !== null) && (
                    <button
                      type="button"
                      className="vw-btn vw-btn-xs vw-btn-ghost"
                      data-testid="guidance-clear-btn"
                      onClick={() => {
                        setSelectedItemId(null);
                        setIntendedStream(null);
                        setRescuedManualItemId(null);
                      }}
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                      {t.clearSelectionBtn}
                    </button>
                  )}
                </div>

                <div className="sb-item-grid" role="group" aria-label={t.whichBinHeading}>
                  {SORTING_RULES.map((rule) => {
                    const active = selectedItemId === rule.itemId;
                    return (
                      <button
                        key={rule.id}
                        type="button"
                        className={`sb-choice-chip ${active ? 'is-active' : ''}`}
                        aria-pressed={active}
                        data-testid={`guidance-item-${rule.itemId}`}
                        onClick={() => {
                          setSelectedItemId(rule.itemId);
                          setRescuedManualItemId(null);
                          if (intendedStream && intendedStream !== 'mixed' && intendedStream !== 'unknown') {
                            if (intendedStream === rule.destination) {
                              playGreenSuccessChime();
                            } else {
                              playFineAlertBeep();
                            }
                          }
                        }}
                      >
                        {rule.destination === 'recycling' ? (
                          <Recycle size={15} aria-hidden="true" />
                        ) : rule.destination === 'compost' ? (
                          <Leaf size={15} aria-hidden="true" />
                        ) : (
                          <Trash2 size={15} aria-hidden="true" />
                        )}
                        <span>{rule.labels[locale]}</span>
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
                    Other / Unclear
                  </button>
                </div>

                <div className="vw-stack" style={{ gap: 6 }}>
                  <span className="sb-section-label">{t.intendedBinPrompt}</span>
                  <div className="sb-chip-row sb-stream-chips-grid" role="group" aria-label={t.intendedBinPrompt}>
                    {visibleIntendedOptions.map((opt) => {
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
                          onClick={() => {
                            setIntendedStream(opt.value);
                            setRescuedManualItemId(null);
                            const matchedRule = SORTING_RULES.find((r) => r.itemId === selectedItemId);
                            if (matchedRule && opt.value && opt.value !== 'mixed' && opt.value !== 'unknown') {
                              if (opt.value === matchedRule.destination) {
                                playGreenSuccessChime();
                              } else {
                                playFineAlertBeep();
                              }
                            }
                          }}
                        >
                          {locale === 'es' ? opt.labelEs : opt.labelEn}
                        </button>
                      );
                    })}
                    {!showAllIntended && (
                      <button
                        type="button"
                        className="sb-more-chip-toggle"
                        data-testid="guidance-intended-more-btn"
                        onClick={() => setShowAllIntended(true)}
                      >
                        More…
                      </button>
                    )}
                  </div>
                </div>

                <div aria-live="polite" data-testid="guidance-result">
                  {guidance.kind === 'select_item' && (
                    <div className="sb-guidance-idle muted">{t.selectItemPrompt}</div>
                  )}

                  {guidance.kind === 'unsupported_item' && (
                    <div className="vw-alert-info" data-testid="guidance-unsupported-item">
                      {t.unsupportedItemGuidance}
                    </div>
                  )}

                  {guidance.kind === 'guided' && (() => {
                    const manualSignalState: VerdictSignalState =
                      guidance.comparison === 'move'
                        ? 'danger'
                        : guidance.comparison === 'correct'
                        ? 'safe'
                        : 'caution';
                    const isManualMove = guidance.comparison === 'move';
                    const isManualCorrect = guidance.comparison === 'correct';
                    const manualRewardKey = isManualMove
                      ? `move:${guidance.rule.itemId}:${intendedStream ?? ''}`
                      : `clean:${guidance.rule.itemId}`;
                    const manualRescued =
                      isManualCorrect && rescuedManualItemId === guidance.rule.itemId;

                    return (
                      <div
                        className={`sb-dest-banner sb-dest-${guidance.rule.destination}`}
                        data-testid={`guidance-destination-${guidance.rule.destination}`}
                      >
                        <SortingVerdictSignal
                          state={manualSignalState}
                          rescued={manualRescued}
                          locale={locale}
                          itemLabel={guidance.rule.labels[locale]}
                          wrongBinStream={intendedStream}
                          recommendedBin={guidance.rule.destination}
                          testIdPrefix="manual-verdict"
                          alertTestId={
                            isManualMove
                              ? 'guidance-comparison-move'
                              : isManualCorrect
                              ? 'guidance-comparison-correct'
                              : 'guidance-comparison-unconfirmed'
                          }
                          actionRewardTestId={
                            selectedSite && (isManualMove || isManualCorrect)
                              ? isManualMove
                                ? 'guidance-mistake-prevented-btn'
                                : 'guidance-clean-sort-btn'
                              : undefined
                          }
                          actionRewardBusy={rewardBusyKey === manualRewardKey}
                          actionRewardDone={Boolean(rewardedKeys[manualRewardKey])}
                          actionRewardLabel={
                            isManualMove
                              ? `I moved it to ${guidance.rule.destination} — Dodge $1,000/day fine! (+30 XP · +15 🪙)`
                              : 'Sorted into right bin (+15 XP · +8 🪙)'
                          }
                          onConfirmAction={
                            selectedSite && (isManualMove || isManualCorrect)
                              ? () =>
                                  void handleConfirmSortReward(
                                    isManualMove
                                      ? {
                                          key: manualRewardKey,
                                          eventType: 'mistake_prevented',
                                          itemId: guidance.rule.itemId,
                                          metadata: {
                                            from_stream: intendedStream,
                                            to_stream: guidance.rule.destination,
                                          },
                                          successLabel: 'Fine dodged — sorted correctly!',
                                          moveToStream: guidance.rule.destination,
                                        }
                                      : {
                                          key: manualRewardKey,
                                          eventType: 'clean_sort_verified',
                                          itemId: guidance.rule.itemId,
                                          metadata: {
                                            to_stream: guidance.rule.destination,
                                          },
                                          successLabel: 'Verified clean sort!',
                                        }
                                  )
                              : undefined
                          }
                        />

                        <div className="sb-dest-head">
                          <span className="sb-dest-icon">
                            <DestinationIcon destination={guidance.rule.destination} />
                          </span>
                          <div className="sb-dest-copy">
                            <div className="sb-dest-title" data-testid="guidance-destination-text">
                              {formatSortingDestinationCopy(guidance.rule.destination, locale)}
                            </div>
                            <div className="sb-dest-condition">{guidance.rule.conditionNotes[locale]}</div>
                          </div>
                        </div>

                        {formatSortingComparisonCopy(guidance, intendedStream, locale) && (
                          <div className="sb-comparison-note">
                            {formatSortingComparisonCopy(guidance, intendedStream, locale)}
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
                          {matchingSiteBins.length > 0 && (
                            <span className="muted" style={{ fontSize: 11.5 }}>
                              Site bin: {matchingSiteBins.map((b) => b.bin_id).join(', ')}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </DisclosureCard>
        </div>
      </div>
    </div>
  );
}
