import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  ConfirmFieldObservationAction,
  FieldObservation,
  WasteStream,
  WeightKind,
} from '@veriwaste/contracts';
import type {
  FieldSessionController,
  FieldSessionControllerState,
} from './sessionController.js';

export interface CaptureSessionProps {
  controller: FieldSessionController;
  locale?: 'en' | 'es';
  onOpenArtifactUrl?: (storedObjectId: string) => Promise<string> | string;
}

const COPY = {
  en: {
    title: 'FieldScan Capture Session',
    qrHeading: 'Site, Bin & Batch QR Lock',
    startSession: 'Start Session',
    resumeSession: 'Resume Session',
    finalizeSession: 'Finalize Session',
    startCamera: 'Start Rear Camera',
    switchCamera: 'Switch Camera',
    stopCamera: 'Stop Camera',
    startAudio: 'Push-to-Talk Audio',
    pauseAudio: 'Pause Audio',
    resumeAudio: 'Resume Audio',
    stopAudio: 'Stop Audio',
    syncQueue: 'Sync Offline Queue',
    manualHeading: 'Manual Entry & File Fallback',
    timelineHeading: 'Capture Timeline & Sync Log',
    observationsHeading: 'Field Observations & Verification',
    confirmBtn: 'Confirm',
    correctBtn: 'Correct',
    cannotDetermineBtn: 'Cannot Determine',
  },
  es: {
    title: 'Sesión de Captura FieldScan',
    qrHeading: 'Bloqueo QR de Sitio, Contenedor y Lote',
    startSession: 'Iniciar Sesión',
    resumeSession: 'Reanudar Sesión',
    finalizeSession: 'Finalizar Sesión',
    startCamera: 'Iniciar Cámara Trasera',
    switchCamera: 'Cambiar Cámara',
    stopCamera: 'Detener Cámara',
    startAudio: 'Audio Push-to-Talk',
    pauseAudio: 'Pausar Audio',
    resumeAudio: 'Reanudar Audio',
    stopAudio: 'Detener Audio',
    syncQueue: 'Sincronizar Cola Offline',
    manualHeading: 'Captura Manual y Carga de Archivo',
    timelineHeading: 'Bitácora de Captura y Sincronización',
    observationsHeading: 'Observaciones de Campo y Verificación',
    confirmBtn: 'Confirmar',
    correctBtn: 'Corregir',
    cannotDetermineBtn: 'No Determinable',
  },
} as const;

export function syncBadgeLabel(state: string, locale: 'en' | 'es' = 'en'): string {
  switch (state) {
    case 'saved_local':
      return locale === 'es' ? 'Guardado en este dispositivo' : 'Saved on this device';
    case 'received_by_server':
      return locale === 'es' ? 'Enviado' : 'Sent';
    case 'confirmed':
      return locale === 'es' ? 'Enviado' : 'Sent';
    case 'auth_revoked':
      return locale === 'es' ? 'Acceso revocado' : 'Auth revoked';
    default:
      return locale === 'es' ? 'Error al enviar' : 'Send failed';
  }
}

export function formatExactSourceRef(obs: FieldObservation): string {
  const ref = obs.exact_source_ref ?? {};
  const parts: string[] = [];
  if (typeof ref.stored_object_id === 'string') {
    parts.push(`object=${ref.stored_object_id.slice(0, 8)}`);
  }
  if (typeof ref.clip_offset_ms === 'number') {
    parts.push(`offset=${ref.clip_offset_ms}ms`);
  }
  if (typeof ref.page_number === 'number') {
    parts.push(`page=${ref.page_number}`);
  }
  if (ref.bbox && typeof ref.bbox === 'object') {
    const b = ref.bbox as { x?: number; y?: number; width?: number; height?: number };
    parts.push(`crop=(${b.x ?? 0},${b.y ?? 0},${b.width ?? 0}x${b.height ?? 0})`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'source_ref=session_event';
}

const AUDIO_MIME_CANDIDATES = [
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
] as const;

export interface AudioChunkLike {
  size: number;
  type?: string;
  arrayBuffer?: () => Promise<ArrayBuffer>;
}

export interface BrowserMediaRecorderLike {
  state: string;
  mimeType?: string;
  ondataavailable: ((event: { data: AudioChunkLike }) => void) | null;
  onstop: (() => void) | null;
  onerror?: ((event: unknown) => void) | null;
  start(timeslice?: number): void;
  pause?(): void;
  resume?(): void;
  stop(): void;
}

export interface BrowserMediaRecorderConstructorLike {
  new (stream: unknown, options?: { mimeType?: string }): BrowserMediaRecorderLike;
  isTypeSupported?: (mimeType: string) => boolean;
}

export function selectSupportedAudioMime(
  probe?: { isTypeSupported?: (mimeType: string) => boolean } | null
): string | null {
  const target =
    probe ??
    (typeof globalThis !== 'undefined' &&
    'MediaRecorder' in globalThis &&
    typeof (
      globalThis as {
        MediaRecorder?: { isTypeSupported?: (mimeType: string) => boolean };
      }
    ).MediaRecorder?.isTypeSupported === 'function'
      ? (
          globalThis as {
            MediaRecorder: { isTypeSupported: (mimeType: string) => boolean };
          }
        ).MediaRecorder
      : null);
  if (!target || typeof target.isTypeSupported !== 'function') {
    return null;
  }
  return AUDIO_MIME_CANDIDATES.find((mime) => target.isTypeSupported!(mime)) ?? null;
}

export async function mergeAudioChunks(chunks: AudioChunkLike[]): Promise<Uint8Array> {
  if (chunks.length === 0) {
    return new Uint8Array(0);
  }
  const buffers: Uint8Array[] = [];
  let totalBytes = 0;
  for (const chunk of chunks) {
    if (!chunk || chunk.size <= 0) continue;
    if (typeof chunk.arrayBuffer === 'function') {
      const ab = await chunk.arrayBuffer();
      const arr = new Uint8Array(ab);
      if (arr.byteLength > 0) {
        buffers.push(arr);
        totalBytes += arr.byteLength;
      }
    } else if (typeof Blob !== 'undefined' && chunk instanceof Blob) {
      const ab = await chunk.arrayBuffer();
      const arr = new Uint8Array(ab);
      if (arr.byteLength > 0) {
        buffers.push(arr);
        totalBytes += arr.byteLength;
      }
    }
  }
  if (totalBytes === 0 && typeof Blob !== 'undefined') {
    try {
      const mergedBlob = new Blob(chunks as unknown as BlobPart[]);
      if (mergedBlob.size > 0) {
        return new Uint8Array(await mergedBlob.arrayBuffer());
      }
    } catch {
      return new Uint8Array(0);
    }
  }
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const buf of buffers) {
    merged.set(buf, offset);
    offset += buf.byteLength;
  }
  return merged;
}

export interface Canvas2DContextLike {
  drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number): void;
  getImageData(
    sx: number,
    sy: number,
    sw: number,
    sh: number
  ): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  };
}

export interface OffscreenCanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d'): Canvas2DContextLike | null;
}

export interface VideoElementSampleLike {
  readyState: number;
  videoWidth?: number;
  videoHeight?: number;
}

export async function sampleVideoFrameToController(params: {
  video: VideoElementSampleLike | null | undefined;
  controller: FieldSessionController;
  startedAtMonoMs: number;
  canvas?: OffscreenCanvasLike | null;
  nowMonoMs?: () => number;
}): Promise<boolean> {
  const { video, controller } = params;
  if (!video || video.readyState < 2) {
    return false;
  }
  const canvas =
    params.canvas ??
    (typeof document !== 'undefined'
      ? (document.createElement('canvas') as unknown as OffscreenCanvasLike)
      : null);
  if (!canvas) {
    return false;
  }
  const rawW = video.videoWidth && video.videoWidth > 0 ? video.videoWidth : 320;
  const rawH = video.videoHeight && video.videoHeight > 0 ? video.videoHeight : 240;
  const scale = rawW > 640 ? 640 / rawW : 1;
  const width = Math.max(4, Math.round(rawW * scale));
  const height = Math.max(4, Math.round(rawH * scale));

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return false;
  }
  ctx.drawImage(video, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  const currentMono =
    params.nowMonoMs?.() ??
    (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const monotonicOffsetMs = Math.max(0, Math.round(currentMono - params.startedAtMonoMs));

  await controller.processCameraFrame({
    width: imageData.width || width,
    height: imageData.height || height,
    data: imageData.data,
    format: 'rgba',
    monotonicOffsetMs,
  });
  return true;
}

export interface AudioPttRecorderSession {
  start(): Promise<boolean>;
  pause(): void;
  resume(): void;
  stop(): Promise<boolean>;
  cancel(): void;
}

export function createAudioPttRecorderSession(params: {
  controller: FieldSessionController;
  recorderCtor?: BrowserMediaRecorderConstructorLike | null;
  nowMs?: () => number;
}): AudioPttRecorderSession {
  const { controller } = params;
  const nowMs =
    params.nowMs ??
    (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

  let recorder: BrowserMediaRecorderLike | null = null;
  let chunks: AudioChunkLike[] = [];
  let mimeType = 'audio/webm';
  let segmentStartMs = 0;
  let accumulatedMs = 0;
  let paused = false;
  let cancelled = false;

  const cleanupRecorder = () => {
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if ('onerror' in recorder) {
        recorder.onerror = null;
      }
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors during cleanup
        }
      }
      recorder = null;
    }
  };

  return {
    async start(): Promise<boolean> {
      cancelled = false;
      chunks = [];
      accumulatedMs = 0;
      paused = false;

      const started = await controller.startAudioPtt();
      if (!started) {
        controller.recordNotice(
          'audio_empty_discarded: Microphone permission denied or unavailable; no artifact created.'
        );
        return false;
      }

      const stream = controller.getActiveAudioStream();
      const Ctor =
        params.recorderCtor !== undefined
          ? params.recorderCtor
          : typeof globalThis !== 'undefined' && 'MediaRecorder' in globalThis
          ? ((globalThis as unknown as { MediaRecorder?: BrowserMediaRecorderConstructorLike })
              .MediaRecorder ?? null)
          : null;

      if (!stream || !Ctor) {
        await controller.stopAudioPtt(undefined);
        controller.recordNotice(
          'audio_empty_discarded: MediaRecorder or audio stream unavailable; no artifact created.'
        );
        return false;
      }

      const preferredMime = selectSupportedAudioMime(Ctor);
      try {
        recorder = preferredMime
          ? new Ctor(stream, { mimeType: preferredMime })
          : new Ctor(stream);
      } catch {
        await controller.stopAudioPtt(undefined);
        controller.recordNotice(
          'audio_empty_discarded: Failed to initialize MediaRecorder; no artifact created.'
        );
        return false;
      }

      mimeType =
        recorder.mimeType ||
        preferredMime ||
        controller.getState().capabilities.supported_audio_mime ||
        'audio/webm';

      recorder.ondataavailable = (ev) => {
        if (!cancelled && ev?.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      segmentStartMs = nowMs();
      recorder.start(250);
      return true;
    },

    pause(): void {
      if (!recorder || paused || cancelled) return;
      accumulatedMs += Math.max(0, nowMs() - segmentStartMs);
      paused = true;
      if (recorder.state === 'recording' && typeof recorder.pause === 'function') {
        recorder.pause();
      }
      controller.pauseAudioPtt();
    },

    resume(): void {
      if (!recorder || !paused || cancelled) return;
      segmentStartMs = nowMs();
      paused = false;
      if (recorder.state === 'paused' && typeof recorder.resume === 'function') {
        recorder.resume();
      }
      controller.resumeAudioPtt();
    },

    async stop(): Promise<boolean> {
      const durationMs = paused
        ? accumulatedMs
        : accumulatedMs + Math.max(0, nowMs() - segmentStartMs);

      if (!recorder) {
        await controller.stopAudioPtt(undefined);
        controller.recordNotice(
          'audio_empty_discarded: No active MediaRecorder session; no artifact created.'
        );
        return false;
      }

      const activeRecorder = recorder;
      if (activeRecorder.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          activeRecorder.onstop = finish;
          activeRecorder.onerror = finish;
          try {
            activeRecorder.stop();
          } catch {
            finish();
          }
        });
      }

      const collectedChunks = chunks;
      chunks = [];
      cleanupRecorder();

      const audioBytes = cancelled
        ? new Uint8Array(0)
        : await mergeAudioChunks(collectedChunks);
      const roundedDurationMs = Math.round(durationMs);

      if (cancelled || audioBytes.byteLength === 0 || roundedDurationMs <= 0) {
        await controller.stopAudioPtt(undefined);
        controller.recordNotice(
          'audio_empty_discarded: Empty or cancelled PTT audio discarded without creating artifact.'
        );
        return false;
      }

      return controller.stopAudioPtt({
        audioBytes,
        mimeType,
        durationMs: roundedDurationMs,
      });
    },

    cancel(): void {
      cancelled = true;
      chunks = [];
      cleanupRecorder();
    },
  };
}

export function CaptureSession({
  controller,
  locale = 'en',
  onOpenArtifactUrl,
}: CaptureSessionProps) {
  const t = COPY[locale];
  const [state, setState] = useState<FieldSessionControllerState>(() => controller.getState());
  const [qrInput, setQrInput] = useState('');
  const [manualFieldName, setManualFieldName] = useState('scale_net_weight');
  const [manualRawValue, setManualRawValue] = useState('');
  const [manualRawUnit, setManualRawUnit] = useState('lb');
  const [manualWeightKind, setManualWeightKind] = useState<WeightKind>('net');
  const [manualNotes, setManualNotes] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [correctionEdits, setCorrectionEdits] = useState<
    Record<string, { value: string; unit: string; reason: string }>
  >({});
  const [openingArtifactId, setOpeningArtifactId] = useState<string | null>(null);
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const [resolvedArtifactUrls, setResolvedArtifactUrls] = useState<Record<string, string>>({});

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const offscreenCanvasRef = useRef<OffscreenCanvasLike | null>(null);
  const cameraLoopStartRef = useRef<number>(0);
  const pttSessionRef = useRef<AudioPttRecorderSession | null>(null);
  const mountedRef = useRef<boolean>(true);
  const startingPttTokenRef = useRef<number>(0);

  useEffect(() => {
    mountedRef.current = true;
    setState(controller.getState());
    const unsub = controller.subscribe((next) => setState(next));
    const unsubTeardown = controller.onMediaTeardown(() => {
      startingPttTokenRef.current += 1;
      if (pttSessionRef.current) {
        pttSessionRef.current.cancel();
        pttSessionRef.current = null;
      }
    });
    return () => {
      mountedRef.current = false;
      startingPttTokenRef.current += 1;
      unsub();
      unsubTeardown();
      if (pttSessionRef.current) {
        pttSessionRef.current.cancel();
        pttSessionRef.current = null;
      }
    };
  }, [controller]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (state.camera_state === 'active') {
      const stream = controller.getActiveVideoStream();
      if (stream) {
        (videoEl as unknown as { srcObject: unknown }).srcObject = stream;
        if (typeof videoEl.play === 'function') {
          void videoEl.play().catch(() => {});
        }
      }
    } else {
      (videoEl as unknown as { srcObject: unknown }).srcObject = null;
    }
    return () => {
      if (videoEl) {
        (videoEl as unknown as { srcObject: unknown }).srcObject = null;
      }
    };
  }, [controller, state.camera_state, state.camera_facing_mode]);

  useEffect(() => {
    if (state.camera_state !== 'active' || typeof document === 'undefined') {
      return;
    }
    if (!offscreenCanvasRef.current) {
      offscreenCanvasRef.current = document.createElement(
        'canvas'
      ) as unknown as OffscreenCanvasLike;
    }
    cameraLoopStartRef.current =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const intervalId = setInterval(() => {
      const videoEl = videoRef.current;
      if (!videoEl || videoEl.readyState < 2) {
        return;
      }
      void sampleVideoFrameToController({
        video: videoEl,
        controller,
        startedAtMonoMs: cameraLoopStartRef.current,
        canvas: offscreenCanvasRef.current,
      });
    }, 333);
    return () => {
      clearInterval(intervalId);
    };
  }, [controller, state.camera_state, state.camera_facing_mode]);

  const handleStartAudioPtt = async () => {
    if (pttSessionRef.current) {
      pttSessionRef.current.cancel();
      pttSessionRef.current = null;
    }
    const startToken = ++startingPttTokenRef.current;
    const ptt = createAudioPttRecorderSession({ controller });
    const ok = await ptt.start();
    if (!mountedRef.current || startingPttTokenRef.current !== startToken) {
      ptt.cancel();
      if (ok) {
        await controller.stopAudioPtt(undefined);
      }
      return;
    }
    if (ok) {
      pttSessionRef.current = ptt;
    }
  };

  const handlePauseAudioPtt = () => {
    pttSessionRef.current?.pause();
  };

  const handleResumeAudioPtt = () => {
    pttSessionRef.current?.resume();
  };

  const handleStopAudioPtt = async () => {
    const ptt = pttSessionRef.current;
    pttSessionRef.current = null;
    if (!ptt) {
      await controller.stopAudioPtt(undefined);
      return;
    }
    await ptt.stop();
  };

  const handleApplyQr = (e: FormEvent) => {
    e.preventDefault();
    controller.applyQrPayload(qrInput);
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!manualRawValue.trim()) {
      setManualError(
        locale === 'es' ? 'Ingresa un valor numérico.' : 'Enter a measurement value.'
      );
      return;
    }
    if (!manualRawUnit.trim()) {
      setManualError(
        locale === 'es'
          ? 'La unidad (ej. lb o kg) es obligatoria.'
          : 'Measurement unit (e.g. lb or kg) is required.'
      );
      return;
    }
    setManualError(null);
    void controller.submitManualMeasurement({
      fieldName: manualFieldName,
      rawValue: manualRawValue.trim(),
      rawUnit: manualRawUnit.trim(),
      weightKind: manualWeightKind,
      notes: manualNotes.trim() || undefined,
    });
    setManualRawValue('');
    setManualNotes('');
  };

  const handleManualFile = (file: File | null) => {
    if (!file) return;
    void file.arrayBuffer().then((buf) =>
      controller.submitManualFileUpload({
        bytes: new Uint8Array(buf),
        mimeType: file.type || 'image/jpeg',
        filename: file.name || 'manual_upload.jpg',
        artifactKind: 'weight_ticket',
        purpose: 'field_frame',
      })
    );
  };

  const handleObservationAction = (
    obs: FieldObservation,
    action: ConfirmFieldObservationAction
  ) => {
    const edit = correctionEdits[obs.id];
    const effectiveUnit = (action === 'correct' ? edit?.unit ?? obs.raw_unit : obs.raw_unit) ?? '';
    if (
      (action === 'confirm' || action === 'correct') &&
      (obs.observation_type === 'scale_weight' || obs.field_name.includes('weight')) &&
      !effectiveUnit.trim()
    ) {
      setManualError(
        locale === 'es'
          ? 'La unidad de peso (ej. lb o kg) es obligatoria para confirmar.'
          : 'Weight unit (e.g. lb or kg) is required to confirm.'
      );
      return;
    }
    setManualError(null);
    void controller.confirmObservation(obs.id, {
      expected_version: obs.expected_version,
      action,
      ...(action === 'correct'
        ? {
            confirmed_value: edit?.value ?? obs.raw_value,
            confirmed_unit: edit?.unit ?? obs.raw_unit,
            correction_reason: edit?.reason?.trim() || 'Operator manual correction',
          }
        : {}),
      publish_domain_record: action === 'confirm' || action === 'correct',
    });
  };

  const handleOpenArtifact = async (storedObjectId: string) => {
    if (!onOpenArtifactUrl) return;
    setArtifactError(null);
    setOpeningArtifactId(storedObjectId);
    try {
      const result = onOpenArtifactUrl(storedObjectId);
      const resolvedUrl = typeof result === 'string' ? result : await result;
      if (!mountedRef.current) return;
      setResolvedArtifactUrls((prev) => ({ ...prev, [storedObjectId]: resolvedUrl }));
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(resolvedUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setArtifactError(
        err instanceof Error ? err.message : `Failed to resolve artifact ${storedObjectId.slice(0, 8)}`
      );
    } finally {
      if (mountedRef.current) {
        setOpeningArtifactId((prev) => (prev === storedObjectId ? null : prev));
      }
    }
  };

  return (
    <div className="fieldscan-capture-root" data-surface={controller.getAdapter().surface}>
      <div className="card-header">
        <div>
          <h2>{t.title}</h2>
          <div className="muted">
            Status: <strong data-testid="fs-session-status">{state.session_status}</strong> ·{' '}
            <strong>{state.online ? 'Online' : 'Offline'}</strong>
            {state.queue_status.pending_count > 0
              ? ` · ${state.queue_status.pending_count} pending sync`
              : ''}
          </div>
        </div>
        <div className="row-gap">
          {state.session_status === 'not_started' && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!state.role_capabilities.can_capture}
              onClick={() => void controller.startSession(qrInput || undefined)}
            >
              {t.startSession}
            </button>
          )}
          {state.session_status === 'interrupted' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void controller.resumeSession()}
            >
              {t.resumeSession}
            </button>
          )}
          {state.session && state.session_status !== 'finalized' && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void controller.finalizeSession()}
            >
              {t.finalizeSession}
            </button>
          )}
          {state.queue_status.pending_count > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!state.online || state.queue_status.pending_count === 0}
              onClick={() => void controller.syncOfflineQueue()}
            >
              {t.syncQueue} ({state.queue_status.pending_count})
            </button>
          )}
        </div>
      </div>

      <details className="vw-disclosure">
        <summary>Device &amp; Session Diagnostics</summary>
        <div className="vw-disclosure-body muted">
          <div>
            Surface: <code>{controller.getAdapter().surface}</code> · Video codec:{' '}
            <code>{state.capabilities.supported_video_mime ?? 'manual_only'}</code> · Camera:{' '}
            <code>{state.camera_state}</code> · Manual fallback:{' '}
            <code>{String(state.capabilities.manual_fallback_active)}</code>
          </div>
        </div>
      </details>

      {state.queue_status.auth_revoked_blocked && (
        <div className="alert-danger" role="alert" data-testid="fs-auth-revoked-alert">
          <strong>auth_revoked_blocked:</strong>{' '}
          {state.queue_status.auth_revoked_reason ??
            'Session or grant revoked (401/403). Sync halted until re-authenticated.'}
        </div>
      )}

      {state.queue_status.quota_exceeded && (
        <div className="alert-warn" role="alert" data-testid="fs-quota-exceeded-alert">
          <strong>QuotaExceededError:</strong>{' '}
          {state.queue_status.quota_warning ??
            'Device storage quota exceeded; media capture halted. Manual entry remains active.'}
        </div>
      )}

      {state.session_status === 'interrupted' && (
        <div className="alert-warn" role="status" data-testid="fs-interruption-banner">
          <strong>system_interruption:</strong> Interrupted ({state.interruption_reason ?? 'unknown'}).
          Continuous coverage is NOT claimed ({String(state.continuous_coverage_claimed)}). Resume
          or finalize.
        </div>
      )}

      {state.last_error && <div className="alert-danger">{state.last_error}</div>}
      {state.last_notice && <div className="info-banner">{state.last_notice}</div>}

      {/* Step 1: Site, Bin & Stream */}
      <section className="card" aria-label={t.qrHeading}>
        <h3>1. {t.qrHeading}</h3>
        <div className="grid-4">
          <label className="field">
            <span>Site</span>
            <select
              value={state.locked_site_id}
              onChange={(e) => controller.selectSiteAndBin({ siteId: e.target.value })}
            >
              {state.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.vendor_account_number})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Bin ID</span>
            <input
              type="text"
              value={state.locked_bin_id}
              onChange={(e) => controller.selectSiteAndBin({ binId: e.target.value })}
              placeholder="BIN-01"
            />
          </label>
          <label className="field">
            <span>Batch Ref</span>
            <input
              type="text"
              value={state.locked_batch_ref}
              onChange={(e) => controller.selectSiteAndBin({ batchRef: e.target.value })}
              placeholder="BATCH-001"
            />
          </label>
          <label className="field">
            <span>Stream</span>
            <select
              value={state.locked_stream}
              onChange={(e) =>
                controller.selectSiteAndBin({ stream: e.target.value as WasteStream })
              }
            >
              <option value="compost">compost</option>
              <option value="recycling">recycling</option>
              <option value="trash">trash</option>
              <option value="mixed">mixed</option>
            </select>
          </label>
        </div>
        <details className="vw-disclosure mt-xs">
          <summary>
            {locale === 'es'
              ? 'Código QR manual / Diagnóstico'
              : 'Manual QR Input / Diagnostics'}
          </summary>
          <form onSubmit={handleApplyQr} className="row-gap mt-xs">
            <input
              type="text"
              className="flex-1"
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              placeholder='QR JSON {"site_id":"...","bin_id":"...","batch_ref":"..."} or siteId:binId'
            />
            <button type="submit" className="btn btn-secondary">
              Apply QR
            </button>
          </form>
        </details>
        {state.qr_error && <div className="alert-danger mt-xs">{state.qr_error}</div>}
        {state.qr_status && <div className="info-banner mt-xs">{state.qr_status}</div>}
      </section>

      {/* Step 2: Camera Viewfinder, Push-to-Talk Audio & Manual Entry */}
      <div className="grid-2-equal">
        <section className="card">
          <h3>2. {locale === 'es' ? 'Visor y Captura en Vivo' : 'Live Viewfinder & Capture'}</h3>
          <div className="fs-viewfinder-stage mt-xs" data-testid="fs-viewfinder-stage">
            {state.camera_state === 'active' ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                data-testid="fs-camera-preview"
              />
            ) : (
              <div className="muted" style={{ padding: 24, textAlign: 'center', color: '#e2e8f0' }}>
                {locale === 'es'
                  ? 'Visor FieldScan listo · Toca «Iniciar Cámara Trasera» o adjunta foto/boleta.'
                  : 'FieldScan viewfinder ready · Tap “Start Rear Camera” or attach photo/ticket.'}
              </div>
            )}
            <span className="vp-tag">
              <span className="dot-live" aria-hidden="true" />
              CAMERA {state.camera_facing_mode.toUpperCase()}
            </span>
            <div className="reticle" aria-hidden="true">
              <span className="c tl" />
              <span className="c tr" />
              <span className="c bl" />
              <span className="c br" />
            </div>
            <div className="cam-hud">
              <span className="hud-chip">
                {state.locked_bin_id || 'BIN'} · {state.locked_stream.toUpperCase()}
              </span>
              <span
                className={`hud-chip ${
                  state.latest_frame_analysis?.metrics.quality_status === 'ok'
                    ? 'is-nominal'
                    : ''
                }`}
              >
                {state.latest_frame_analysis
                  ? state.latest_frame_analysis.metrics.quality_status.toUpperCase()
                  : state.camera_state === 'active'
                  ? 'LIVE'
                  : 'STANDBY'}
              </span>
            </div>
          </div>
          <div className="row-gap mt-sm">
            <button
              type="button"
              className="btn btn-primary"
              disabled={state.queue_status.media_capture_halted}
              onClick={() => void controller.startCamera('environment')}
            >
              {t.startCamera}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={state.camera_state !== 'active'}
              onClick={() => void controller.switchCamera()}
            >
              {t.switchCamera} ({state.camera_facing_mode})
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={state.camera_state !== 'active'}
              onClick={() => controller.stopCamera()}
            >
              {t.stopCamera}
            </button>
          </div>
          {state.camera_error && <div className="alert-warn mt-xs">{state.camera_error}</div>}

          <div className="vw-section-block" style={{ marginTop: 6 }}>
            <div className="row-between">
              <div className="row-gap">
                {state.audio_state === 'paused' ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleResumeAudioPtt}
                  >
                    {t.resumeAudio}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={state.audio_state === 'unavailable' || state.audio_state === 'listening'}
                    onClick={() => void handleStartAudioPtt()}
                  >
                    {t.startAudio}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={state.audio_state !== 'listening'}
                  onClick={handlePauseAudioPtt}
                >
                  {t.pauseAudio}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={state.audio_state !== 'listening' && state.audio_state !== 'paused'}
                  onClick={() => void handleStopAudioPtt()}
                >
                  {t.stopAudio}
                </button>
              </div>
              <span className="muted">
                Audio: <strong data-testid="fs-audio-state">{state.audio_state}</strong>
              </span>
            </div>
            {state.audio_error && <div className="alert-warn mt-xs">{state.audio_error}</div>}
          </div>

          {state.latest_frame_analysis && (
            <div className="vw-flat-row" data-testid="fs-frame-quality">
              <div className="muted">
                Frame quality: <strong>{state.latest_frame_analysis.metrics.quality_status}</strong>{' '}
                (N={state.latest_frame_analysis.metrics.stable_frame_count}) ·{' '}
                {state.latest_frame_analysis.framing_hint}
              </div>
              <details className="vw-disclosure">
                <summary>Frame sensor metrics</summary>
                <div className="vw-disclosure-body muted">
                  Sharpness: {state.latest_frame_analysis.metrics.sharpness_score} · Luma:{' '}
                  {state.latest_frame_analysis.metrics.mean_luminance} · Glare:{' '}
                  {(state.latest_frame_analysis.metrics.glare_fraction * 100).toFixed(1)}% · Edges:{' '}
                  {(state.latest_frame_analysis.metrics.center_edge_density * 100).toFixed(1)}%
                </div>
              </details>
            </div>
          )}
        </section>

        {/* Manual File Upload & Manual Entry Fallback */}
        <section className="card">
          <h3>2B. {t.manualHeading}</h3>
          <form onSubmit={handleManualSubmit} className="stack-form">
            <div className="grid-2">
              <label className="field">
                <span>Field Name</span>
                <input
                  type="text"
                  value={manualFieldName}
                  onChange={(e) => setManualFieldName(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Weight Kind</span>
                <select
                  value={manualWeightKind}
                  onChange={(e) => setManualWeightKind(e.target.value as WeightKind)}
                >
                  <option value="net">net</option>
                  <option value="gross">gross</option>
                  <option value="tare">tare</option>
                </select>
              </label>
            </div>
            <div className="grid-2">
              <label className="field">
                <span>Value</span>
                <input
                  type="text"
                  value={manualRawValue}
                  onChange={(e) => setManualRawValue(e.target.value)}
                  placeholder="260"
                />
              </label>
              <label className="field">
                <span>Unit</span>
                <input
                  type="text"
                  value={manualRawUnit}
                  onChange={(e) => setManualRawUnit(e.target.value)}
                  placeholder="lb"
                />
              </label>
            </div>
            <label className="field">
              <span>Notes</span>
              <input
                type="text"
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                placeholder="Optional scale / container observation note"
              />
            </label>
            {manualError && <div className="alert-danger">{manualError}</div>}
            <div className="row-gap">
              <button type="submit" className="btn btn-primary">
                Record Manual Entry
              </button>
              <label className="btn btn-secondary">
                Upload Photo / Ticket File
                <input
                  type="file"
                  accept="image/*,.pdf"
                  hidden
                  onChange={(e) => handleManualFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          </form>
        </section>
      </div>

      {/* Step 3: Timeline & Field Observations */}
      <section className="card">
        <div className="card-header">
          <h3>3. {t.timelineHeading}</h3>
          {state.missing_seqs.length > 0 && (
            <span className="badge-warn" data-testid="fs-missing-seqs">
              Missing seqs: {state.missing_seqs.join(', ')}
            </span>
          )}
        </div>
        {artifactError && <div className="alert-danger mb-xs">{artifactError}</div>}
        {state.timeline.length === 0 ? (
          <div className="muted">No capture events recorded yet.</div>
        ) : (
          <div className="vw-flat-list">
            {state.timeline.map((item) => (
              <div key={item.idempotency_key} className="vw-flat-row">
                <div className="row-between">
                  <div className="row-gap">
                    <strong>#{item.seq}</strong>
                    <span>{item.event_type}</span>
                    <span className="muted">({item.source_mode})</span>
                  </div>
                  <div className="row-gap">
                    <span
                      className={
                        item.sync_state === 'confirmed'
                          ? 'badge-success'
                          : item.sync_state === 'received_by_server'
                          ? 'badge-info'
                          : item.sync_state === 'auth_revoked' || item.sync_state === 'failed'
                          ? 'badge-danger'
                          : 'badge-warn'
                      }
                    >
                      {syncBadgeLabel(item.sync_state, locale)}
                    </span>
                    {item.stored_object_id &&
                      (onOpenArtifactUrl ? (
                        <span className="row-gap">
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs"
                            disabled={openingArtifactId === item.stored_object_id}
                            onClick={() => void handleOpenArtifact(item.stored_object_id!)}
                          >
                            {openingArtifactId === item.stored_object_id
                              ? 'Opening…'
                              : `Artifact ${item.stored_object_id.slice(0, 8)}`}
                          </button>
                          {resolvedArtifactUrls[item.stored_object_id] && (
                            <a
                              href={resolvedArtifactUrls[item.stored_object_id]}
                              target="_blank"
                              rel="noreferrer"
                              className="btn btn-ghost btn-xs"
                            >
                              Open
                            </a>
                          )}
                        </span>
                      ) : (
                        <code>{item.stored_object_id.slice(0, 8)}</code>
                      ))}
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  Offset: {item.monotonic_offset_ms} ms
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Field Observations Confirm / Correct / Cannot Determine */}
      <section className="card">
        <h3>{t.observationsHeading}</h3>
        {state.observations.length === 0 ? (
          <div className="muted">No proposed field observations yet.</div>
        ) : (
          <div className="vw-flat-list">
            {state.observations.map((obs) => {
              const edit = correctionEdits[obs.id] ?? {
                value: obs.raw_value ?? '',
                unit: obs.raw_unit ?? '',
                reason: '',
              };
              return (
                <div key={obs.id} className="vw-flat-row" data-testid={`fs-obs-${obs.id}`}>
                  <div className="row-between">
                    <div>
                      <strong>{obs.field_name}</strong> ({obs.observation_type}) ·{' '}
                      <span className="badge-info">{obs.status}</span>
                    </div>
                    <div className="muted">{formatExactSourceRef(obs)}</div>
                  </div>
                  <div className="vw-inline-kv">
                    <span>
                      Raw: <strong>{obs.raw_value ?? '—'}</strong> {obs.raw_unit ?? ''}
                    </span>
                    <span>
                      Normalized: <strong>{obs.normalized_value ?? 'pending'}</strong>{' '}
                      {obs.normalized_unit ?? ''}
                    </span>
                    <span className="muted">Source: {obs.proposed_by_source}</span>
                  </div>
                  {obs.contradiction_details && (
                    <div className="alert-warn mt-xs">
                      Contradiction detected: {JSON.stringify(obs.contradiction_details)}
                    </div>
                  )}
                  {state.role_capabilities.can_confirm && (
                    <div className="row-gap mt-xs">
                      <input
                        type="text"
                        value={edit.value}
                        onChange={(e) =>
                          setCorrectionEdits((prev) => ({
                            ...prev,
                            [obs.id]: { ...edit, value: e.target.value },
                          }))
                        }
                        placeholder="Corrected value"
                      />
                      <input
                        type="text"
                        value={edit.unit}
                        onChange={(e) =>
                          setCorrectionEdits((prev) => ({
                            ...prev,
                            [obs.id]: { ...edit, unit: e.target.value },
                          }))
                        }
                        placeholder="Unit (lb/kg)"
                      />
                      <input
                        type="text"
                        value={edit.reason}
                        onChange={(e) =>
                          setCorrectionEdits((prev) => ({
                            ...prev,
                            [obs.id]: { ...edit, reason: e.target.value },
                          }))
                        }
                        placeholder="Correction reason"
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleObservationAction(obs, 'confirm')}
                      >
                        {t.confirmBtn}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleObservationAction(obs, 'correct')}
                      >
                        {t.correctBtn}
                      </button>
                      <button
                        type="button"
                        className="btn btn-warn btn-sm"
                        onClick={() => handleObservationAction(obs, 'cannot_determine')}
                      >
                        {t.cannotDetermineBtn}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
