import type {
  CaptureArtifact,
  CaptureArtifactKind,
  CaptureEvent,
  CaptureEventType,
  CaptureSourceMode,
  ConfirmFieldObservationRequest,
  FieldCaptureSession,
  FieldCaptureSessionStatus,
  FieldObservation,
  FieldSessionDetailResponse,
  FieldSessionRoleCapabilities,
  Site,
  UploadPurpose,
  WasteStream,
} from '@veriwaste/contracts';
import {
  FieldScanAdapterError,
  type FieldScanApiAdapter,
} from './adapters.js';
import {
  FrameQualitySelector,
  type FrameAnalysisResult,
  type FrameBufferInput,
  type FrameQualityThresholds,
  type WinningCaptureBundle,
} from './frameQuality.js';
import {
  AuthRevokedSyncError,
  ChunkedOfflineQueue,
  computeSha256Hex,
  QuotaExceededQueueError,
  type QueueStatusSnapshot,
  type SyncDeliveryState,
} from './idbQueue.js';

export interface MediaTrackLike {
  kind: string;
  label?: string;
  stop(): void;
  readyState?: string;
}

export interface MediaStreamLike {
  getTracks(): MediaTrackLike[];
  getVideoTracks?(): MediaTrackLike[];
  getAudioTracks?(): MediaTrackLike[];
}

export interface MediaDevicesLike {
  getUserMedia(constraints: {
    video?: boolean | Record<string, unknown>;
    audio?: boolean | Record<string, unknown>;
  }): Promise<MediaStreamLike>;
  enumerateDevices?(): Promise<Array<{ kind: string; deviceId: string; label?: string }>>;
}

export interface MediaRecorderSupportProbe {
  isTypeSupported(mimeType: string): boolean;
}

export interface BarcodeDetectorLike {
  detect(source: unknown): Promise<Array<{ rawValue?: string }>>;
}

export interface VisibilitySourceLike {
  subscribe(
    onInterrupt: (reason: 'visibility_hidden' | 'window_blur' | 'pagehide') => void
  ): () => void;
}

export interface ControllerClock {
  nowIso(): string;
  monotonicMs(): number;
}

export interface QrLockPayload {
  site_id?: string;
  bin_id?: string;
  batch_ref?: string;
  stream?: WasteStream;
}

export interface TimelineEntry {
  seq: number;
  idempotency_key: string;
  event_type: CaptureEventType;
  source_mode: CaptureSourceMode;
  device_timestamp_utc: string;
  monotonic_offset_ms: number;
  sync_state: SyncDeliveryState;
  payload: Record<string, unknown>;
  artifact_id?: string | null;
  stored_object_id?: string | null;
}

export interface DeviceCapabilitiesSummary {
  is_https_secure: boolean;
  camera_available: boolean;
  mic_available: boolean;
  barcode_detector_available: boolean;
  supported_video_mime: string | null;
  supported_audio_mime: string | null;
  manual_fallback_active: boolean;
}

export type CameraState = 'idle' | 'active' | 'denied' | 'unavailable' | 'halted_quota';
export type AudioPttState = 'idle' | 'listening' | 'paused' | 'unavailable';

export interface FieldSessionControllerState {
  org_id: string;
  user_id: string;
  sites: Site[];
  locked_site_id: string;
  locked_bin_id: string;
  locked_batch_ref: string;
  locked_stream: WasteStream;
  qr_status: string | null;
  qr_error: string | null;
  session: FieldCaptureSession | null;
  session_status: FieldCaptureSessionStatus | 'not_started';
  continuous_coverage_claimed: boolean;
  interruption_reason: string | null;
  online: boolean;
  capabilities: DeviceCapabilitiesSummary;
  camera_state: CameraState;
  camera_facing_mode: 'environment' | 'user';
  camera_error: string | null;
  audio_state: AudioPttState;
  audio_error: string | null;
  latest_frame_analysis: FrameAnalysisResult | null;
  suppressed_duplicate_count: number;
  timeline: TimelineEntry[];
  missing_seqs: number[];
  artifacts: CaptureArtifact[];
  observations: FieldObservation[];
  role_capabilities: FieldSessionRoleCapabilities;
  queue_status: QueueStatusSnapshot;
  last_error: string | null;
  last_notice: string | null;
}

export interface FieldSessionControllerOptions {
  adapter: FieldScanApiAdapter;
  queue?: ChunkedOfflineQueue;
  orgId: string;
  userId: string;
  sites: Site[];
  initialSiteId?: string;
  initialBinId?: string;
  initialBatchRef?: string;
  initialStream?: WasteStream;
  roleCapabilities?: FieldSessionRoleCapabilities;
  online?: boolean;
  isSecureContext?: boolean;
  mediaDevices?: MediaDevicesLike | null;
  mediaRecorderProbe?: MediaRecorderSupportProbe | null;
  barcodeDetector?: BarcodeDetectorLike | null;
  visibilitySource?: VisibilitySourceLike | null;
  clock?: ControllerClock;
  frameThresholds?: Partial<FrameQualityThresholds>;
  idFactory?: () => string;
}

function defaultUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function defaultClock(): ControllerClock {
  return {
    nowIso: () => new Date().toISOString(),
    monotonicMs: () =>
      typeof performance !== 'undefined' ? Math.round(performance.now()) : Date.now(),
  };
}

export function probeSupportedMimeTypes(
  probe: MediaRecorderSupportProbe | null | undefined
): { videoMime: string | null; audioMime: string | null } {
  const defaultProbe: MediaRecorderSupportProbe | null =
    probe ??
    (typeof globalThis !== 'undefined' &&
    'MediaRecorder' in globalThis &&
    typeof (globalThis as { MediaRecorder?: MediaRecorderSupportProbe }).MediaRecorder
      ?.isTypeSupported === 'function'
      ? (globalThis as { MediaRecorder: MediaRecorderSupportProbe }).MediaRecorder
      : null);

  if (!defaultProbe) {
    return { videoMime: null, audioMime: null };
  }

  const videoCandidates = [
    'video/mp4',
    'video/mp4;codecs=avc1',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const audioCandidates = [
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];

  const videoMime = videoCandidates.find((m) => defaultProbe.isTypeSupported(m)) ?? null;
  const audioMime = audioCandidates.find((m) => defaultProbe.isTypeSupported(m)) ?? null;
  return { videoMime, audioMime };
}

export function parseQrLockPayload(raw: string): QrLockPayload {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('QR payload is empty');
  }
  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as QrLockPayload;
    if (!parsed.site_id && !parsed.bin_id && !parsed.batch_ref) {
      throw new Error('QR JSON must contain site_id, bin_id, or batch_ref');
    }
    return parsed;
  }
  if (trimmed.includes(':')) {
    const [siteId, binId, streamRaw, batchRef] = trimmed.split(':');
    const validStream =
      streamRaw === 'trash' ||
      streamRaw === 'recycling' ||
      streamRaw === 'compost' ||
      streamRaw === 'mixed'
        ? streamRaw
        : undefined;
    return {
      ...(siteId ? { site_id: siteId } : {}),
      ...(binId ? { bin_id: binId } : {}),
      ...(validStream ? { stream: validStream } : {}),
      ...(batchRef ? { batch_ref: batchRef } : {}),
    };
  }
  return { bin_id: trimmed };
}

export function createBrowserVisibilitySource(): VisibilitySourceLike | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  return {
    subscribe(onInterrupt) {
      const onVis = () => {
        if (document.visibilityState === 'hidden') {
          onInterrupt('visibility_hidden');
        }
      };
      const onBlur = () => onInterrupt('window_blur');
      const onPageHide = () => onInterrupt('pagehide');
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('blur', onBlur);
      window.addEventListener('pagehide', onPageHide);
      return () => {
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('pagehide', onPageHide);
      };
    },
  };
}

export class FieldSessionController {
  private readonly adapter: FieldScanApiAdapter;
  private readonly queue: ChunkedOfflineQueue;
  private readonly mediaDevices: MediaDevicesLike | null;
  private readonly barcodeDetector: BarcodeDetectorLike | null;
  private readonly clock: ControllerClock;
  private readonly idFactory: () => string;
  private readonly frameSelector: FrameQualitySelector;
  private readonly listeners = new Set<(state: FieldSessionControllerState) => void>();

  private activeVideoStream: MediaStreamLike | null = null;
  private activeAudioStream: MediaStreamLike | null = null;
  private readonly mediaTeardownListeners = new Set<() => void>();
  private sessionStartMonoMs: number | null = null;
  private nextSeq = 1;
  private unsubscribeVisibility: (() => void) | null = null;
  private state: FieldSessionControllerState;

  constructor(options: FieldSessionControllerOptions) {
    this.adapter = options.adapter;
    this.queue = options.queue ?? new ChunkedOfflineQueue();
    this.queue.setActiveUserScope({ org_id: options.orgId, user_id: options.userId });
    this.clock = options.clock ?? defaultClock();
    this.idFactory = options.idFactory ?? defaultUuid;
    this.frameSelector = new FrameQualitySelector(options.frameThresholds);

    const resolvedMediaDevices =
      options.mediaDevices !== undefined
        ? options.mediaDevices
        : typeof navigator !== 'undefined' && navigator.mediaDevices
        ? (navigator.mediaDevices as unknown as MediaDevicesLike)
        : null;
    this.mediaDevices = resolvedMediaDevices;

    const resolvedBarcode =
      options.barcodeDetector !== undefined
        ? options.barcodeDetector
        : typeof window !== 'undefined' &&
          'BarcodeDetector' in window &&
          typeof (window as { BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike })
            .BarcodeDetector === 'function'
        ? new (
            window as unknown as {
              BarcodeDetector: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
            }
          ).BarcodeDetector({ formats: ['qr_code'] })
        : null;
    this.barcodeDetector = resolvedBarcode;

    const isSecure =
      options.isSecureContext ??
      (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true);
    const mimeProbe = probeSupportedMimeTypes(options.mediaRecorderProbe);
    const cameraAvail = isSecure && Boolean(this.mediaDevices?.getUserMedia);
    const micAvail = isSecure && Boolean(this.mediaDevices?.getUserMedia);

    const firstSite =
      options.sites.find((s) => s.id === options.initialSiteId) ?? options.sites[0] ?? null;
    const firstBin = firstSite?.bins_config[0];

    this.state = {
      org_id: options.orgId,
      user_id: options.userId,
      sites: options.sites,
      locked_site_id: options.initialSiteId ?? firstSite?.id ?? '',
      locked_bin_id: options.initialBinId ?? firstBin?.bin_id ?? '',
      locked_batch_ref: options.initialBatchRef ?? '',
      locked_stream: options.initialStream ?? firstBin?.stream ?? 'compost',
      qr_status: null,
      qr_error: null,
      session: null,
      session_status: 'not_started',
      continuous_coverage_claimed: false,
      interruption_reason: null,
      online: options.online ?? true,
      capabilities: {
        is_https_secure: isSecure,
        camera_available: cameraAvail,
        mic_available: micAvail,
        barcode_detector_available: Boolean(this.barcodeDetector),
        supported_video_mime: mimeProbe.videoMime,
        supported_audio_mime: mimeProbe.audioMime,
        manual_fallback_active: !cameraAvail,
      },
      camera_state: cameraAvail ? 'idle' : 'unavailable',
      camera_facing_mode: 'environment',
      camera_error: isSecure
        ? null
        : 'HTTPS secure context required for camera/microphone; manual entry enabled.',
      audio_state: micAvail ? 'idle' : 'unavailable',
      audio_error: null,
      latest_frame_analysis: null,
      suppressed_duplicate_count: 0,
      timeline: [],
      missing_seqs: [],
      artifacts: [],
      observations: [],
      role_capabilities: options.roleCapabilities ?? {
        can_capture: true,
        can_confirm: true,
        can_view_financials: false,
      },
      queue_status: {
        active_scope: { org_id: options.orgId, user_id: options.userId },
        quota_exceeded: false,
        media_capture_halted: false,
        quota_warning: null,
        auth_revoked_blocked: false,
        auth_revoked_reason: null,
        total_bytes: 0,
        pending_count: 0,
      },
      last_error: null,
      last_notice: null,
    };

    const vis =
      options.visibilitySource !== undefined
        ? options.visibilitySource
        : createBrowserVisibilitySource();
    if (vis) {
      this.unsubscribeVisibility = vis.subscribe((reason) => {
        void this.handleInterruption(reason);
      });
    }
  }

  public subscribe(listener: (state: FieldSessionControllerState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public onMediaTeardown(listener: () => void): () => void {
    this.mediaTeardownListeners.add(listener);
    return () => this.mediaTeardownListeners.delete(listener);
  }

  private notifyMediaTeardown(): void {
    for (const listener of this.mediaTeardownListeners) {
      try {
        listener();
      } catch {
        // Ignore teardown listener errors during cleanup
      }
    }
  }

  public recordNotice(notice: string): void {
    this.emit({ last_notice: notice });
  }

  public getState(): FieldSessionControllerState {
    return this.state;
  }

  public getAdapter(): FieldScanApiAdapter {
    return this.adapter;
  }

  public getQueue(): ChunkedOfflineQueue {
    return this.queue;
  }

  public getFrameSelector(): FrameQualitySelector {
    return this.frameSelector;
  }

  private emit(patch: Partial<FieldSessionControllerState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) {
      l(this.state);
    }
  }

  private monotonicOffsetMs(): number {
    if (this.sessionStartMonoMs === null) {
      return 0;
    }
    return Math.max(0, Math.round(this.clock.monotonicMs() - this.sessionStartMonoMs));
  }

  public setOnline(online: boolean): void {
    this.emit({ online });
  }

  public selectSiteAndBin(params: {
    siteId?: string;
    binId?: string;
    batchRef?: string;
    stream?: WasteStream;
  }): void {
    const nextSiteId = params.siteId ?? this.state.locked_site_id;
    const site = this.state.sites.find((s) => s.id === nextSiteId);
    const nextBinId = params.binId ?? (site?.bins_config[0]?.bin_id ?? this.state.locked_bin_id);
    this.emit({
      locked_site_id: nextSiteId,
      locked_bin_id: nextBinId,
      locked_batch_ref: params.batchRef ?? this.state.locked_batch_ref,
      locked_stream: params.stream ?? this.state.locked_stream,
      qr_error: null,
    });
  }

  /**
   * Parses and validates a QR code payload (JSON or `siteId:binId`).
   * Rejects cross-site QR payloads that do not match the active locked site or user's authorized sites.
   */
  public applyQrPayload(raw: string, options: { strictSiteMatch?: boolean } = {}): boolean {
    try {
      const parsed = parseQrLockPayload(raw);
      const strict = options.strictSiteMatch ?? Boolean(this.state.session || this.state.locked_site_id);

      if (parsed.site_id) {
        const siteAllowed = this.state.sites.some((s) => s.id === parsed.site_id);
        if (!siteAllowed) {
          this.emit({
            qr_error: `Cross-site/unauthorized QR rejected: site "${parsed.site_id}" is not in authorized scope.`,
            qr_status: null,
          });
          return false;
        }
        if (strict && this.state.locked_site_id && parsed.site_id !== this.state.locked_site_id) {
          this.emit({
            qr_error: `Cross-site QR mismatch: scanned site "${parsed.site_id}" does not match locked site "${this.state.locked_site_id}".`,
            qr_status: null,
          });
          return false;
        }
      }

      const targetSiteId = parsed.site_id ?? this.state.locked_site_id;
      const nextBinId = parsed.bin_id ?? this.state.locked_bin_id;
      const nextBatch = parsed.batch_ref ?? this.state.locked_batch_ref;
      const nextStream = parsed.stream ?? this.state.locked_stream;

      this.emit({
        locked_site_id: targetSiteId,
        locked_bin_id: nextBinId,
        locked_batch_ref: nextBatch,
        locked_stream: nextStream,
        qr_error: null,
        qr_status: `Locked site=${targetSiteId}, bin=${nextBinId || '—'}${
          nextBatch ? `, batch=${nextBatch}` : ''
        }`,
      });

      if (this.state.session && this.state.session_status === 'active') {
        void this.recordTimelineEvent({
          event_type: 'site_locked',
          source_mode: 'manual_entry',
          payload: {
            site_id: targetSiteId,
            bin_id: nextBinId || null,
            batch_ref: nextBatch || null,
            qr_raw: raw.trim(),
          },
        });
      }
      return true;
    } catch (err) {
      this.emit({
        qr_error: err instanceof Error ? err.message : 'Invalid QR payload',
        qr_status: null,
      });
      return false;
    }
  }

  public async scanQrFromSource(videoSource: unknown): Promise<boolean> {
    if (!this.barcodeDetector) {
      this.emit({
        qr_error: 'BarcodeDetector unavailable — use manual QR JSON or siteId:binId input.',
      });
      return false;
    }
    const codes = await this.barcodeDetector.detect(videoSource);
    const raw = codes[0]?.rawValue;
    if (!raw) {
      return false;
    }
    return this.applyQrPayload(raw);
  }

  public async startSession(qrPayload?: string): Promise<FieldCaptureSession | null> {
    if (!this.state.locked_site_id) {
      this.emit({ last_error: 'Select and lock a site before starting capture session.' });
      return null;
    }
    this.sessionStartMonoMs = this.clock.monotonicMs();
    const clientSessionKey = `fs-${this.idFactory()}`;
    const deviceStartedAt = this.clock.nowIso();

    if (!this.state.online) {
      // Offline optimistic local session shell until synced
      const localSession: FieldCaptureSession = {
        id: this.idFactory(),
        org_id: this.state.org_id,
        site_id: this.state.locked_site_id,
        operator_user_id: this.state.user_id,
        bin_id: this.state.locked_bin_id || null,
        batch_ref: this.state.locked_batch_ref || null,
        client_session_key: clientSessionKey,
        run_profile: 'synthetic_local',
        app_surface: this.adapter.surface,
        app_version: '1.0.0',
        status: 'active',
        device_started_at: deviceStartedAt,
        server_started_at: deviceStartedAt,
        device_ended_at: null,
        server_ended_at: null,
        expected_version: 1,
        metadata: { offline_started: true },
        created_at: deviceStartedAt,
        updated_at: deviceStartedAt,
      };
      this.emit({
        session: localSession,
        session_status: 'active',
        continuous_coverage_claimed: true,
        interruption_reason: null,
        last_error: null,
        last_notice: `Started offline capture session (${clientSessionKey})`,
      });
      await this.recordTimelineEvent({
        event_type: 'session_started',
        source_mode: 'manual_entry',
        payload: { bin_id: this.state.locked_bin_id, batch_ref: this.state.locked_batch_ref },
      });
      return localSession;
    }

    try {
      const created = await this.adapter.createFieldSession(
        {
          site_id: this.state.locked_site_id,
          bin_id: this.state.locked_bin_id || null,
          batch_ref: this.state.locked_batch_ref || null,
          client_session_key: clientSessionKey,
          device_started_at: deviceStartedAt,
          app_surface: this.adapter.surface,
          app_version: '1.0.0',
          ...(qrPayload ? { qr_payload: qrPayload } : {}),
        },
        clientSessionKey
      );
      this.emit({
        session: created,
        session_status: created.status,
        continuous_coverage_claimed: created.status === 'active',
        interruption_reason: null,
        last_error: null,
        last_notice: `Session ${created.id.slice(0, 8)} active on ${this.adapter.surface}`,
      });
      await this.recordTimelineEvent({
        event_type: 'session_started',
        source_mode: 'manual_entry',
        payload: { bin_id: this.state.locked_bin_id, batch_ref: this.state.locked_batch_ref },
      });
      return created;
    } catch (err) {
      this.handleApiError(err);
      return null;
    }
  }

  public async startCamera(facingMode: 'environment' | 'user' = 'environment'): Promise<boolean> {
    if (this.state.queue_status.media_capture_halted) {
      this.emit({
        camera_state: 'halted_quota',
        camera_error:
          this.state.queue_status.quota_warning ??
          'Storage quota exceeded; media capture halted. Use manual entry.',
      });
      return false;
    }
    if (!this.state.capabilities.is_https_secure || !this.mediaDevices?.getUserMedia) {
      this.emit({
        camera_state: 'unavailable',
        capabilities: { ...this.state.capabilities, manual_fallback_active: true },
        camera_error:
          'Camera unavailable or requires HTTPS — manual photo/file and manual entry fallback enabled.',
      });
      return false;
    }

    // Stop any previous stream tracks first
    this.stopCameraTracksOnly();

    try {
      const stream = await this.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingMode } },
      });
      this.activeVideoStream = stream;
      if (facingMode !== this.state.camera_facing_mode) {
        this.frameSelector.onCameraSwitch(facingMode);
      }
      this.emit({
        camera_state: 'active',
        camera_facing_mode: facingMode,
        camera_error: null,
        capabilities: {
          ...this.state.capabilities,
          camera_available: true,
          manual_fallback_active: false,
        },
      });
      return true;
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const denied = name === 'NotAllowedError' || name === 'PermissionDeniedError';
      this.emit({
        camera_state: denied ? 'denied' : 'unavailable',
        camera_error: `Camera ${denied ? 'permission denied' : 'unavailable'}: ${
          err instanceof Error ? err.message : 'error'
        }. Manual photo/file entry remains active.`,
        capabilities: {
          ...this.state.capabilities,
          camera_available: false,
          manual_fallback_active: true,
        },
      });
      return false;
    }
  }

  public async switchCamera(): Promise<boolean> {
    const nextFacing = this.state.camera_facing_mode === 'environment' ? 'user' : 'environment';
    this.frameSelector.onCameraSwitch(nextFacing);
    return this.startCamera(nextFacing);
  }

  private stopCameraTracksOnly(): void {
    if (this.activeVideoStream) {
      for (const tr of this.activeVideoStream.getTracks()) {
        tr.stop();
      }
      this.activeVideoStream = null;
    }
  }

  public stopCamera(): void {
    this.stopCameraTracksOnly();
    this.frameSelector.flushPendingWinner();
    this.emit({
      camera_state: this.state.capabilities.camera_available ? 'idle' : 'unavailable',
    });
  }

  public getActiveVideoStream(): MediaStreamLike | null {
    return this.activeVideoStream;
  }

  public getActiveAudioStream(): MediaStreamLike | null {
    return this.activeAudioStream;
  }

  /**
   * Explicit push-to-talk audio activation (separate from camera permission).
   */
  public async startAudioPtt(): Promise<boolean> {
    if (!this.state.capabilities.is_https_secure || !this.mediaDevices?.getUserMedia) {
      this.emit({
        audio_state: 'unavailable',
        audio_error: 'Microphone unavailable or requires HTTPS; text/manual notes remain active.',
      });
      return false;
    }
    this.stopAudioTracksOnly(false);
    try {
      const stream = await this.mediaDevices.getUserMedia({ audio: true });
      this.activeAudioStream = stream;
      this.emit({
        audio_state: 'listening',
        audio_error: null,
      });
      return true;
    } catch (err) {
      this.emit({
        audio_state: 'unavailable',
        audio_error: `Microphone unavailable: ${
          err instanceof Error ? err.message : 'Permission denied'
        }`,
      });
      return false;
    }
  }

  public pauseAudioPtt(): void {
    if (this.state.audio_state === 'listening') {
      this.emit({ audio_state: 'paused' });
    }
  }

  public resumeAudioPtt(): void {
    if (this.state.audio_state === 'paused' && this.activeAudioStream) {
      this.emit({ audio_state: 'listening', audio_error: null });
    }
  }

  private stopAudioTracksOnly(notifyTeardown = true): void {
    if (notifyTeardown) {
      this.notifyMediaTeardown();
    }
    if (this.activeAudioStream) {
      for (const tr of this.activeAudioStream.getTracks()) {
        tr.stop();
      }
      this.activeAudioStream = null;
    }
  }

  /**
   * Stops push-to-talk audio, releases all audio tracks, and validates that
   * recorded audio blobs are non-empty (CAM-09).
   */
  public async stopAudioPtt(params?: {
    audioBytes?: Uint8Array;
    mimeType?: string;
    durationMs?: number;
  }): Promise<boolean> {
    this.stopAudioTracksOnly();
    this.emit({ audio_state: 'idle' });

    if (!params) {
      return true;
    }

    const bytes = params.audioBytes ?? new Uint8Array(0);
    const durationMs = params.durationMs ?? 0;
    if (bytes.byteLength === 0 || durationMs <= 0) {
      this.emit({
        audio_error: 'Empty audio recording blocked (0 bytes or 0 ms duration). Hold PTT longer and speak.',
      });
      return false;
    }

    await this.ingestMediaArtifact({
      bytes,
      mimeType: params.mimeType ?? this.state.capabilities.supported_audio_mime ?? 'audio/webm',
      filename: `ptt_${this.clock.monotonicMs()}.webm`,
      purpose: 'field_audio',
      artifactKind: 'audio',
      sourceOrigin: 'audio_mic',
      sourceMode: 'audio_ptt',
      eventType: 'audio_recorded',
      durationMs,
    });
    return true;
  }

  /**
   * Handles visibilitychange / blur / pagehide / permission loss (CAM-11):
   * invalidates stability, releases media tracks, marks session interrupted
   * without claiming continuous coverage, and emits `system_interruption`.
   */
  public async handleInterruption(
    reason: 'visibility_hidden' | 'window_blur' | 'pagehide' | 'permission_revoked'
  ): Promise<void> {
    this.frameSelector.onInterruption();
    this.stopCameraTracksOnly();
    this.stopAudioTracksOnly();

    const wasActive = this.state.session_status === 'active' || this.state.camera_state === 'active';
    this.emit({
      camera_state: this.state.capabilities.camera_available ? 'idle' : 'unavailable',
      audio_state: this.state.capabilities.mic_available ? 'idle' : 'unavailable',
      session_status: this.state.session ? 'interrupted' : this.state.session_status,
      continuous_coverage_claimed: false,
      interruption_reason: reason,
      last_notice: `Capture interrupted (${reason}) — coverage gap recorded. Resume or Finalize.`,
    });

    if (this.state.session && wasActive) {
      await this.recordTimelineEvent({
        event_type: 'interrupted',
        source_mode: 'system_interruption',
        payload: {
          reason,
          continuous_coverage: false,
        },
      });
    }
  }

  public async resumeSession(): Promise<void> {
    if (!this.state.session) return;
    this.frameSelector.invalidateStability('manual_reset');
    this.emit({
      session_status: 'active',
      interruption_reason: null,
      last_notice: 'Session resumed after interruption (prior gap remains visible in timeline).',
    });
    await this.recordTimelineEvent({
      event_type: 'resumed',
      source_mode: 'system_interruption',
      payload: { continuous_coverage: false },
    });
  }

  /**
   * Evaluates a sampled camera frame at 2-4 FPS, selects winning capture + t-1/t+1 context,
   * suppresses intra-session duplicates (CAM-04, CAM-16), and submits/queues artifact.
   */
  public async processCameraFrame(
    frame: FrameBufferInput,
    options: {
      artifactKind?: CaptureArtifactKind;
      purpose?: UploadPurpose;
    } = {}
  ): Promise<WinningCaptureBundle | null> {
    if (this.state.queue_status.media_capture_halted) {
      return null;
    }
    const outcome = this.frameSelector.evaluateFrame({
      ...frame,
      batchKey:
        frame.batchKey ??
        `${this.state.locked_bin_id || 'bin'}:${this.state.locked_batch_ref || 'default'}`,
    });

    if (!outcome.sampled) {
      return null;
    }

    if (outcome.suppressed_duplicate) {
      this.emit({
        latest_frame_analysis: outcome.analysis,
        suppressed_duplicate_count: this.state.suppressed_duplicate_count + 1,
        last_notice: `Duplicate frame suppressed (${outcome.suppression_reason})`,
      });
      return null;
    }

    this.emit({ latest_frame_analysis: outcome.analysis });

    if (outcome.selected_bundle) {
      const bundle = outcome.selected_bundle;
      const bytes = bundle.winner.high_res_bytes ?? new Uint8Array(frame.data);
      const kind = options.artifactKind ?? 'scale_display';
      const purpose = options.purpose ?? (kind === 'scale_display' ? 'scale_photo' : 'field_frame');

      await this.ingestMediaArtifact({
        bytes,
        mimeType: 'image/jpeg',
        filename: `frame_${bundle.winner.monotonic_offset_ms}.jpg`,
        purpose,
        artifactKind: kind,
        sourceOrigin: 'camera',
        sourceMode: 'camera_auto',
        eventType: 'frame_captured',
        qualityMetrics: bundle.metrics,
        extraPayload: {
          framing_hint: bundle.framing_hint,
          perceptual_digest: bundle.perceptual_digest,
          prev_frame_offset_ms: bundle.prev_frame?.monotonic_offset_ms ?? null,
          batch_key: bundle.batch_key,
        },
      });
      return bundle;
    }

    return null;
  }

  public async submitManualFileUpload(params: {
    bytes: Uint8Array;
    mimeType: string;
    filename: string;
    artifactKind: CaptureArtifactKind;
    purpose: UploadPurpose;
  }): Promise<void> {
    await this.ingestMediaArtifact({
      bytes: params.bytes,
      mimeType: params.mimeType,
      filename: params.filename,
      purpose: params.purpose,
      artifactKind: params.artifactKind,
      sourceOrigin: 'file',
      sourceMode: 'file_upload',
      eventType: params.artifactKind === 'invoice' || params.artifactKind === 'weight_ticket'
        ? 'doc_captured'
        : 'frame_captured',
    });
  }

  /**
   * Manual form entry (CAM-02, CAM-10, CAM-14): remains operational even when camera/mic
   * is denied or QuotaExceededError halts media storage.
   */
  public async submitManualMeasurement(params: {
    fieldName: string;
    rawValue: string;
    rawUnit: string;
    weightKind?: 'gross' | 'tare' | 'net' | null;
    notes?: string;
  }): Promise<void> {
    await this.recordTimelineEvent({
      event_type: 'manual_recorded',
      source_mode: 'manual_entry',
      payload: {
        field_name: params.fieldName,
        raw_value: params.rawValue,
        raw_unit: params.rawUnit,
        weight_kind: params.weightKind ?? null,
        notes: params.notes ?? null,
        bin_id: this.state.locked_bin_id || null,
        batch_ref: this.state.locked_batch_ref || null,
        stream: this.state.locked_stream,
      },
    });
  }

  private async ingestMediaArtifact(params: {
    bytes: Uint8Array;
    mimeType: string;
    filename: string;
    purpose: UploadPurpose;
    artifactKind: CaptureArtifactKind;
    sourceOrigin: 'camera' | 'file' | 'audio_mic' | 'clip_frame' | 'manual';
    sourceMode: CaptureSourceMode;
    eventType: CaptureEventType;
    durationMs?: number;
    qualityMetrics?: unknown;
    extraPayload?: Record<string, unknown>;
  }): Promise<void> {
    const seq = this.nextSeq++;
    const idempotencyKey = `evt-${this.idFactory()}`;
    const deviceTimestampUtc = this.clock.nowIso();
    const monotonicOffsetMs = this.monotonicOffsetMs();
    const sha256 = await computeSha256Hex(params.bytes);

    if (!this.state.online || !this.state.session) {
      await this.enqueueLocally({
        id: this.idFactory(),
        idempotencyKey,
        kind: 'media_event',
        mimeType: params.mimeType,
        filename: params.filename,
        bytes: params.bytes,
        durationMs: params.durationMs ?? null,
        seq,
        deviceTimestampUtc,
        monotonicOffsetMs,
        sourceMode: params.sourceMode,
        eventType: params.eventType,
        sha256,
        metadata: {
          purpose: params.purpose,
          artifact_kind: params.artifactKind,
          source_origin: params.sourceOrigin,
          quality_metrics: params.qualityMetrics ?? {},
          extra_payload: params.extraPayload ?? {},
        },
      });
      return;
    }

    try {
      const grant = await this.adapter.createUploadGrant({
        site_id: this.state.locked_site_id,
        purpose: params.purpose,
        filename: params.filename,
        mime_type: params.mimeType,
        expected_byte_size: params.bytes.byteLength,
        expected_sha256: sha256,
        duration_ms: params.durationMs ?? null,
        session_id: this.state.session.id,
      });

      const uploaded = await this.adapter.uploadWithGrant({
        grant,
        blob: params.bytes,
        mimeType: params.mimeType,
        filename: params.filename,
        idempotencyKey: `${idempotencyKey}-upload`,
      });

      const ingested = await this.adapter.ingestCaptureEvent(this.state.session.id, {
        seq,
        idempotency_key: idempotencyKey,
        device_timestamp_utc: deviceTimestampUtc,
        monotonic_offset_ms: monotonicOffsetMs,
        source_mode: params.sourceMode,
        event_type: params.eventType,
        payload_sha256: sha256,
        payload: {
          bin_id: this.state.locked_bin_id || null,
          batch_ref: this.state.locked_batch_ref || null,
          ...(params.extraPayload ?? {}),
        },
        artifact: {
          stored_object_id: uploaded.object_id,
          artifact_kind: params.artifactKind,
          source_origin: params.sourceOrigin,
          sha256: uploaded.sha256,
          mime_type: uploaded.mime_type,
          byte_size: uploaded.byte_size,
          duration_ms: params.durationMs ?? null,
          clip_offset_ms: monotonicOffsetMs,
          quality_metrics: (params.qualityMetrics as Record<string, unknown>) ?? {},
        },
      });

      this.upsertTimelineEntry({
        seq: ingested.event.seq,
        idempotency_key: ingested.event.idempotency_key,
        event_type: ingested.event.event_type,
        source_mode: ingested.event.source_mode,
        device_timestamp_utc: ingested.event.device_timestamp_utc,
        monotonic_offset_ms: ingested.event.monotonic_offset_ms,
        sync_state: ingested.event.state === 'processed' ? 'confirmed' : 'received_by_server',
        payload: ingested.event.payload,
        artifact_id: ingested.artifact?.id ?? null,
        stored_object_id: uploaded.object_id,
      });
      this.emit({
        missing_seqs: ingested.missing_seqs,
        ...(ingested.artifact ? { artifacts: [...this.state.artifacts, ingested.artifact] } : {}),
        last_error: null,
      });
    } catch (err) {
      if (this.isTransientNetworkError(err)) {
        await this.enqueueLocally({
          id: this.idFactory(),
          idempotencyKey,
          kind: 'media_event',
          mimeType: params.mimeType,
          filename: params.filename,
          bytes: params.bytes,
          durationMs: params.durationMs ?? null,
          seq,
          deviceTimestampUtc,
          monotonicOffsetMs,
          sourceMode: params.sourceMode,
          eventType: params.eventType,
          sha256,
          metadata: {
            purpose: params.purpose,
            artifact_kind: params.artifactKind,
            source_origin: params.sourceOrigin,
            quality_metrics: params.qualityMetrics ?? {},
            extra_payload: params.extraPayload ?? {},
          },
        });
      } else {
        this.handleApiError(err);
      }
    }
  }

  private async recordTimelineEvent(params: {
    event_type: CaptureEventType;
    source_mode: CaptureSourceMode;
    payload: Record<string, unknown>;
  }): Promise<void> {
    const seq = this.nextSeq++;
    const idempotencyKey = `evt-${this.idFactory()}`;
    const deviceTimestampUtc = this.clock.nowIso();
    const monotonicOffsetMs = this.monotonicOffsetMs();

    if (!this.state.online || !this.state.session) {
      await this.enqueueLocally({
        id: this.idFactory(),
        idempotencyKey,
        kind: 'manual_entry',
        mimeType: 'application/json',
        filename: `event_${seq}.json`,
        bytes: new Uint8Array(0),
        durationMs: null,
        seq,
        deviceTimestampUtc,
        monotonicOffsetMs,
        sourceMode: params.source_mode,
        eventType: params.event_type,
        sha256: null,
        metadata: { payload: params.payload },
      });
      return;
    }

    try {
      const ingested = await this.adapter.ingestCaptureEvent(this.state.session.id, {
        seq,
        idempotency_key: idempotencyKey,
        device_timestamp_utc: deviceTimestampUtc,
        monotonic_offset_ms: monotonicOffsetMs,
        source_mode: params.source_mode,
        event_type: params.event_type,
        payload: params.payload,
      });
      this.upsertTimelineEntry({
        seq: ingested.event.seq,
        idempotency_key: ingested.event.idempotency_key,
        event_type: ingested.event.event_type,
        source_mode: ingested.event.source_mode,
        device_timestamp_utc: ingested.event.device_timestamp_utc,
        monotonic_offset_ms: ingested.event.monotonic_offset_ms,
        sync_state: ingested.event.state === 'processed' ? 'confirmed' : 'received_by_server',
        payload: ingested.event.payload,
      });
      this.emit({ missing_seqs: ingested.missing_seqs });
    } catch (err) {
      if (this.isTransientNetworkError(err)) {
        await this.enqueueLocally({
          id: this.idFactory(),
          idempotencyKey,
          kind: 'manual_entry',
          mimeType: 'application/json',
          filename: `event_${seq}.json`,
          bytes: new Uint8Array(0),
          durationMs: null,
          seq,
          deviceTimestampUtc,
          monotonicOffsetMs,
          sourceMode: params.source_mode,
          eventType: params.event_type,
          sha256: null,
          metadata: { payload: params.payload },
        });
      } else {
        this.handleApiError(err);
      }
    }
  }

  private async enqueueLocally(params: {
    id: string;
    idempotencyKey: string;
    kind: 'media_event' | 'manual_entry';
    mimeType: string;
    filename: string;
    bytes: Uint8Array;
    durationMs: number | null;
    seq: number;
    deviceTimestampUtc: string;
    monotonicOffsetMs: number;
    sourceMode: CaptureSourceMode;
    eventType: CaptureEventType;
    sha256: string | null;
    metadata: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.queue.enqueue({
        id: params.id,
        org_id: this.state.org_id,
        user_id: this.state.user_id,
        site_id: this.state.locked_site_id,
        session_id: this.state.session?.id ?? null,
        idempotency_key: params.idempotencyKey,
        kind: params.kind,
        mime_type: params.mimeType,
        file_name: params.filename,
        blobBytes: params.bytes,
        duration_ms: params.durationMs,
        metadata: {
          seq: params.seq,
          device_timestamp_utc: params.deviceTimestampUtc,
          monotonic_offset_ms: params.monotonicOffsetMs,
          source_mode: params.sourceMode,
          event_type: params.eventType,
          payload_sha256: params.sha256,
          ...params.metadata,
        },
      });
      this.upsertTimelineEntry({
        seq: params.seq,
        idempotency_key: params.idempotencyKey,
        event_type: params.eventType,
        source_mode: params.sourceMode,
        device_timestamp_utc: params.deviceTimestampUtc,
        monotonic_offset_ms: params.monotonicOffsetMs,
        sync_state: 'saved_local',
        payload: (params.metadata.payload as Record<string, unknown>) ?? params.metadata,
      });
      const status = await this.queue.getStatus({
        org_id: this.state.org_id,
        user_id: this.state.user_id,
      });
      this.emit({ queue_status: status });
    } catch (err) {
      if (err instanceof QuotaExceededQueueError) {
        this.stopCameraTracksOnly();
        const status = await this.queue.getStatus({
          org_id: this.state.org_id,
          user_id: this.state.user_id,
        });
        this.emit({
          camera_state: 'halted_quota',
          queue_status: status,
          last_error: err.message,
        });
      } else {
        throw err;
      }
    }
  }

  public async syncOfflineQueue(options: { cleanupOnRevocation?: boolean } = {}): Promise<void> {
    if (!this.state.online) {
      this.emit({ last_notice: 'Cannot sync while offline.' });
      return;
    }
    const localWasFinalized = this.state.session_status === 'finalized';
    if (!this.state.session) {
      await this.startSession();
    } else if (this.state.session.metadata?.offline_started === true) {
      const offlineSession = this.state.session;
      try {
        const serverSession = await this.adapter.createFieldSession(
          {
            site_id: offlineSession.site_id,
            bin_id: offlineSession.bin_id,
            batch_ref: offlineSession.batch_ref,
            client_session_key: offlineSession.client_session_key,
            device_started_at: offlineSession.device_started_at,
            app_surface: offlineSession.app_surface,
            app_version: offlineSession.app_version,
          },
          offlineSession.client_session_key
        );
        const normalizedServerSession: FieldCaptureSession = {
          ...serverSession,
          metadata: {
            ...(serverSession.metadata ?? {}),
            offline_started: false,
          },
        };
        await this.queue.remapSessionId(
          this.state.org_id,
          this.state.user_id,
          offlineSession.id,
          normalizedServerSession.id
        );
        this.emit({
          session: normalizedServerSession,
          session_status: localWasFinalized ? 'finalized' : normalizedServerSession.status,
          last_error: null,
        });
      } catch (err) {
        this.handleApiError(err);
        return;
      }
    }
    const activeSession = this.state.session;
    if (!activeSession) return;

    const result = await this.queue.syncAll(
      this.state.org_id,
      this.state.user_id,
      async ({ entry, blob }) => {
        try {
          const meta = entry.metadata;
          const seq = Number(meta.seq ?? this.nextSeq++);
          const deviceTs = String(meta.device_timestamp_utc ?? entry.created_at_utc);
          const offsetMs = Number(meta.monotonic_offset_ms ?? 0);
          const sourceMode = (meta.source_mode as CaptureSourceMode) ?? 'manual_entry';
          const eventType = (meta.event_type as CaptureEventType) ?? 'manual_recorded';

          let artifactInput:
            | {
                stored_object_id: string;
                artifact_kind: CaptureArtifactKind;
                source_origin: 'camera' | 'file' | 'audio_mic' | 'clip_frame' | 'manual';
                sha256: string;
                mime_type: string;
                byte_size: number;
                duration_ms: number | null;
                clip_offset_ms: number | null;
                quality_metrics: Record<string, unknown>;
              }
            | undefined;

          if (blob && blob.byteLength > 0) {
            const sha = entry.blob_sha256 ?? (await computeSha256Hex(blob));
            const purpose = (meta.purpose as UploadPurpose) ?? 'field_frame';
            const grant = await this.adapter.createUploadGrant({
              site_id: entry.site_id,
              purpose,
              filename: entry.file_name,
              mime_type: entry.mime_type,
              expected_byte_size: blob.byteLength,
              expected_sha256: sha,
              duration_ms: entry.duration_ms,
              session_id: activeSession.id,
            });
            const uploaded = await this.adapter.uploadWithGrant({
              grant,
              blob,
              mimeType: entry.mime_type,
              filename: entry.file_name,
              idempotencyKey: `${entry.idempotency_key}-upload`,
            });
            artifactInput = {
              stored_object_id: uploaded.object_id,
              artifact_kind: (meta.artifact_kind as CaptureArtifactKind) ?? 'other',
              source_origin:
                (meta.source_origin as 'camera' | 'file' | 'audio_mic' | 'clip_frame' | 'manual') ??
                'camera',
              sha256: uploaded.sha256,
              mime_type: uploaded.mime_type,
              byte_size: uploaded.byte_size,
              duration_ms: entry.duration_ms,
              clip_offset_ms: offsetMs,
              quality_metrics: (meta.quality_metrics as Record<string, unknown>) ?? {},
            };
          }

          const res = await this.adapter.ingestCaptureEvent(activeSession.id, {
            seq,
            idempotency_key: entry.idempotency_key,
            device_timestamp_utc: deviceTs,
            monotonic_offset_ms: offsetMs,
            source_mode: sourceMode,
            event_type: eventType,
            payload_sha256: entry.blob_sha256,
            payload: (meta.payload as Record<string, unknown>) ?? {},
            ...(artifactInput ? { artifact: artifactInput } : {}),
          });

          const stateBadge: SyncDeliveryState =
            res.event.state === 'processed' ? 'confirmed' : 'received_by_server';
          this.upsertTimelineEntry({
            seq: res.event.seq,
            idempotency_key: res.event.idempotency_key,
            event_type: res.event.event_type,
            source_mode: res.event.source_mode,
            device_timestamp_utc: res.event.device_timestamp_utc,
            monotonic_offset_ms: res.event.monotonic_offset_ms,
            sync_state: stateBadge,
            payload: res.event.payload,
            artifact_id: res.artifact?.id ?? null,
            stored_object_id: artifactInput?.stored_object_id ?? null,
          });
          return stateBadge === 'confirmed' ? 'confirmed' : 'received_by_server';
        } catch (err) {
          if (
            err instanceof FieldScanAdapterError &&
            (err.status === 401 || err.status === 403)
          ) {
            throw new AuthRevokedSyncError(err.status, `${err.code}: ${err.message}`);
          }
          throw err;
        }
      },
      options
    );

    if (
      localWasFinalized &&
      result.failed_count === 0 &&
      !result.auth_revoked_blocked &&
      activeSession.status !== 'finalized'
    ) {
      try {
        const finalized = await this.adapter.finalizeFieldSession(activeSession.id);
        this.emit({
          session: {
            ...finalized.session,
            metadata: { ...(finalized.session.metadata ?? {}), offline_started: false },
          },
          session_status: finalized.session.status,
          missing_seqs: finalized.missing_seqs,
        });
      } catch (err) {
        this.handleApiError(err);
      }
    }

    const status = await this.queue.getStatus({
      org_id: this.state.org_id,
      user_id: this.state.user_id,
    });
    this.emit({
      queue_status: status,
      last_error: result.auth_revoked_blocked
        ? status.auth_revoked_reason ?? 'Authorization revoked — sync halted.'
        : result.errors[0] ?? null,
      last_notice: `Queue sync: ${result.synced_count} synced, ${result.failed_count} failed`,
    });
  }

  public async refreshSessionDetail(): Promise<FieldSessionDetailResponse | null> {
    if (!this.state.session) return null;
    try {
      const detail = await this.adapter.getFieldSession(this.state.session.id);
      this.applyServerSessionDetail(detail);
      return detail;
    } catch (err) {
      this.handleApiError(err);
      return null;
    }
  }

  public applyServerSessionDetail(detail: FieldSessionDetailResponse): void {
    const timeline: TimelineEntry[] = detail.events.map((ev: CaptureEvent) => {
      const linkedArtifact = detail.artifacts.find((a) => a.event_id === ev.id) ?? null;
      return {
        seq: ev.seq,
        idempotency_key: ev.idempotency_key,
        event_type: ev.event_type,
        source_mode: ev.source_mode,
        device_timestamp_utc: ev.device_timestamp_utc,
        monotonic_offset_ms: ev.monotonic_offset_ms,
        sync_state: ev.state === 'processed' ? 'confirmed' : 'received_by_server',
        payload: ev.payload,
        artifact_id: linkedArtifact?.id ?? null,
        stored_object_id: linkedArtifact?.stored_object_id ?? null,
      };
    });
    const maxSeq = timeline.reduce((m, t) => Math.max(m, t.seq), 0);
    if (maxSeq >= this.nextSeq) {
      this.nextSeq = maxSeq + 1;
    }
    this.emit({
      session: detail.session,
      session_status: detail.session.status,
      timeline: timeline.sort((a, b) => a.seq - b.seq),
      missing_seqs: detail.missing_seqs,
      artifacts: detail.artifacts,
      observations: detail.observations,
      role_capabilities: detail.capabilities,
    });
  }

  public async finalizeSession(): Promise<void> {
    this.stopCamera();
    await this.stopAudioPtt();
    if (!this.state.session) return;
    if (!this.state.online) {
      this.emit({
        session_status: 'finalized',
        last_notice: 'Session finalized offline (pending sync remains queued).',
      });
      return;
    }
    try {
      const res = await this.adapter.finalizeFieldSession(this.state.session.id);
      this.emit({
        session: res.session,
        session_status: res.session.status,
        missing_seqs: res.missing_seqs,
        last_notice: `Session finalized (${res.pending_observation_count} pending observations).`,
        last_error: null,
      });
    } catch (err) {
      this.handleApiError(err);
    }
  }

  public async confirmObservation(
    observationId: string,
    req: ConfirmFieldObservationRequest
  ): Promise<void> {
    try {
      const res = await this.adapter.confirmFieldObservation(observationId, req);
      const nextObs = this.state.observations.map((o) =>
        o.id === observationId ? res.observation : o
      );
      this.emit({
        observations: nextObs,
        last_error: null,
        last_notice: `Observation ${res.observation.field_name} updated (${res.observation.status}).`,
      });
    } catch (err) {
      this.handleApiError(err);
    }
  }

  public async logout(): Promise<void> {
    this.stopCamera();
    await this.stopAudioPtt();
    await this.queue.logout();
    const status = await this.queue.getStatus();
    this.emit({
      queue_status: status,
      timeline: [],
      observations: [],
      artifacts: [],
      session: null,
      session_status: 'not_started',
    });
  }

  public dispose(): void {
    this.stopCameraTracksOnly();
    this.stopAudioTracksOnly();
    if (this.unsubscribeVisibility) {
      this.unsubscribeVisibility();
      this.unsubscribeVisibility = null;
    }
    this.mediaTeardownListeners.clear();
    this.listeners.clear();
  }

  private upsertTimelineEntry(entry: TimelineEntry): void {
    const filtered = this.state.timeline.filter(
      (t) => t.idempotency_key !== entry.idempotency_key
    );
    filtered.push(entry);
    filtered.sort((a, b) => a.seq - b.seq);
    this.emit({ timeline: filtered });
  }

  private isTransientNetworkError(err: unknown): boolean {
    if (err instanceof TypeError) return true;
    if (err instanceof FieldScanAdapterError && err.status >= 500) return true;
    return false;
  }

  private handleApiError(err: unknown): void {
    if (err instanceof FieldScanAdapterError) {
      if (err.status === 401 || err.status === 403) {
        this.emit({
          queue_status: {
            ...this.state.queue_status,
            auth_revoked_blocked: true,
            auth_revoked_reason: `${err.code}: ${err.message}`,
          },
          last_error: `${err.code}: ${err.message}`,
        });
        return;
      }
      this.emit({ last_error: `${err.code}: ${err.message}` });
      return;
    }
    this.emit({
      last_error: err instanceof Error ? err.message : 'Unexpected FieldScan error',
    });
  }
}
