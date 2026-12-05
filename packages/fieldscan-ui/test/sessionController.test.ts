import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type {
  AuthMeResponse,
  ConfirmFieldObservationRequest,
  ConfirmFieldObservationResponse,
  CreateFieldSessionRequest,
  CreateUploadGrantRequest,
  CreateUploadGrantResponse,
  FieldCaptureSession,
  FieldSessionDetailResponse,
  FinalizeFieldSessionResponse,
  IngestCaptureEventRequest,
  IngestCaptureEventResponse,
  Site,
  UploadResponse,
} from '@veriwaste/contracts';
import {
  Base44SdkAdapter,
  FieldScanAdapterError,
  VeriWasteLocalAdapter,
  type FieldScanApiAdapter,
} from '../src/adapters.js';
import {
  CaptureSession,
  createAudioPttRecorderSession,
  sampleVideoFrameToController,
  selectSupportedAudioMime,
  type AudioChunkLike,
  type BrowserMediaRecorderConstructorLike,
  type BrowserMediaRecorderLike,
} from '../src/CaptureSession.js';
import { ChunkedOfflineQueue, MemoryIDBAdapter } from '../src/idbQueue.js';
import {
  buildSemanticManifest,
  compareSemanticManifests,
} from '../src/semanticManifest.js';
import {
  FieldSessionController,
  type MediaDevicesLike,
  type MediaTrackLike,
  type VisibilitySourceLike,
} from '../src/sessionController.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SITE_A_ID = '33333333-3333-4333-8333-333333333333';
const SITE_B_ID = '44444444-4444-4444-8444-444444444444';

const TEST_SITE: Site = {
  id: SITE_A_ID,
  org_id: ORG_ID,
  vendor_account_number: 'ACC-001',
  vendor_name: 'Recology SF',
  name: 'Dock A',
  address_line1: '100 Main St',
  city: 'San Francisco',
  state: 'CA',
  postal_code: '94105',
  customer_class: 'commercial',
  has_compactor: false,
  bins_config: [
    {
      bin_id: 'BIN-COMPOST-1',
      stream: 'compost',
      bin_count: 1,
      bin_capacity_cy: 4,
      pickups_per_week: 3,
      has_compactor: false,
      location_type: 'exterior',
      distance_ft: null,
      elevation_ft: null,
      gate_id: null,
      shared_gate_bin_count: null,
    },
  ],
  service_config: {
    weekend_service: false,
    excess_cardboard_basis: null,
    service_days: ['Mon', 'Wed', 'Fri'],
    evergreen_notice_days: 60,
    renewal_effective_date: null,
    credit_window_days: 30,
    proration_weight: 1,
  },
  effective_from: '2026-01-01',
  effective_to: null,
  created_at: '2026-01-01T00:00:00Z',
};

class InMemoryFieldApiAdapter implements FieldScanApiAdapter {
  public readonly surface: 'veriwaste_web' | 'base44_app';
  public readonly apiOrigin = 'https://synthetic.example.test';
  private seqCounter = 0;

  constructor(surface: 'veriwaste_web' | 'base44_app') {
    this.surface = surface;
  }

  async getMe(): Promise<AuthMeResponse> {
    throw new Error('not needed');
  }
  async listSites(): Promise<Site[]> {
    return [TEST_SITE];
  }
  async createFieldSession(req: CreateFieldSessionRequest): Promise<FieldCaptureSession> {
    const now = '2026-12-02T20:00:00Z';
    return {
      id: '55555555-5555-4555-8555-555555555555',
      org_id: ORG_ID,
      site_id: req.site_id,
      operator_user_id: USER_ID,
      bin_id: req.bin_id ?? null,
      batch_ref: req.batch_ref ?? null,
      client_session_key: req.client_session_key,
      run_profile: 'synthetic_local',
      app_surface: this.surface,
      app_version: '1.0.0',
      status: 'active',
      device_started_at: req.device_started_at,
      server_started_at: now,
      device_ended_at: null,
      server_ended_at: null,
      expected_version: 1,
      metadata: {},
      created_at: now,
      updated_at: now,
    };
  }
  async ingestCaptureEvent(
    sessionId: string,
    req: IngestCaptureEventRequest
  ): Promise<IngestCaptureEventResponse> {
    this.seqCounter += 1;
    const now = '2026-12-02T20:00:01Z';
    return {
      event: {
        id: `66666666-6666-4666-8666-66666666660${this.seqCounter}`,
        org_id: ORG_ID,
        site_id: SITE_A_ID,
        session_id: sessionId,
        seq: req.seq,
        idempotency_key: req.idempotency_key,
        device_timestamp_utc: req.device_timestamp_utc,
        server_received_at: now,
        monotonic_offset_ms: req.monotonic_offset_ms,
        source_mode: req.source_mode,
        event_type: req.event_type,
        payload_sha256: req.payload_sha256 ?? null,
        state: 'accepted',
        payload: req.payload,
        created_at: now,
      },
      artifact: null,
      deduplicated: false,
      missing_seqs: [],
      queued_job_id: null,
    };
  }
  async getFieldSession(sessionId: string): Promise<FieldSessionDetailResponse> {
    const now = '2026-12-02T20:00:00Z';
    return {
      session: {
        id: sessionId,
        org_id: ORG_ID,
        site_id: SITE_A_ID,
        operator_user_id: USER_ID,
        bin_id: 'BIN-COMPOST-1',
        batch_ref: 'BATCH-1',
        client_session_key: 'k1',
        run_profile: 'synthetic_local',
        app_surface: this.surface,
        app_version: '1.0.0',
        status: 'finalized',
        device_started_at: now,
        server_started_at: now,
        device_ended_at: now,
        server_ended_at: now,
        expected_version: 2,
        metadata: {},
        created_at: now,
        updated_at: now,
      },
      events: [],
      missing_seqs: [],
      artifacts: [],
      observations: [
        {
          id: '77777777-7777-4777-8777-777777777777',
          org_id: ORG_ID,
          site_id: SITE_A_ID,
          session_id: sessionId,
          artifact_id: '88888888-8888-4888-8888-888888888888',
          observation_type: 'scale_weight',
          field_name: 'net_weight',
          raw_value: '260',
          raw_unit: 'lb',
          normalized_value: '117.9340162',
          normalized_unit: 'kg',
          weight_kind: 'net',
          exact_source_ref: {
            stored_object_id: '99999999-9999-4999-8999-999999999999',
            clip_offset_ms: 1200,
          },
          proposed_payload: { raw_value: '260', raw_unit: 'lb' },
          confirmed_payload: null,
          status: 'proposed',
          contradiction_details: null,
          prior_value: null,
          correction_reason: null,
          expected_version: 1,
          proposed_by_source: 'deterministic_ocr',
          confirmed_by: null,
          confirmed_at: null,
          published_entity_type: null,
          published_entity_id: null,
          created_at: now,
          updated_at: now,
        },
      ],
      capabilities: {
        can_capture: true,
        can_confirm: true,
        can_view_financials: false,
      },
    };
  }
  async finalizeFieldSession(sessionId: string): Promise<FinalizeFieldSessionResponse> {
    const detail = await this.getFieldSession(sessionId);
    return {
      session: detail.session,
      missing_seqs: [],
      pending_observation_count: 1,
    };
  }
  async confirmFieldObservation(
    observationId: string,
    req: ConfirmFieldObservationRequest
  ): Promise<ConfirmFieldObservationResponse> {
    const detail = await this.getFieldSession('55555555-5555-4555-8555-555555555555');
    const obs = detail.observations[0]!;
    return {
      observation: {
        ...obs,
        id: observationId,
        status: req.action === 'cannot_determine' ? 'abstained' : 'confirmed',
        expected_version: obs.expected_version + 1,
      },
    };
  }
  async createUploadGrant(req: CreateUploadGrantRequest): Promise<CreateUploadGrantResponse> {
    return {
      object_id: '99999999-9999-4999-8999-999999999999',
      upload_token: 'tok-1',
      upload_url: '/api/v1/uploads/staged/tok-1',
      expires_at: '2026-12-02T21:00:00Z',
      expected_byte_size: req.expected_byte_size,
      expected_sha256: req.expected_sha256,
      object_status: 'staging',
    };
  }
  async uploadWithGrant(params: {
    grant: CreateUploadGrantResponse;
    blob: Uint8Array;
    mimeType: string;
    filename: string;
    idempotencyKey: string;
  }): Promise<UploadResponse> {
    return {
      object_id: params.grant.object_id,
      sha256: params.grant.expected_sha256,
      mime_type: params.mimeType,
      byte_size: params.blob.byteLength,
      object_status: 'available',
    };
  }
  async uploadDirect(params: {
    siteId: string;
    purpose: string;
    blob: Uint8Array;
    mimeType: string;
    filename: string;
    idempotencyKey: string;
  }): Promise<UploadResponse> {
    return {
      object_id: '99999999-9999-4999-8999-999999999999',
      sha256: 'b'.repeat(64),
      mime_type: params.mimeType,
      byte_size: params.blob.byteLength,
      object_status: 'available',
    };
  }
}

describe('FieldSessionController & CaptureSession (M02 CAM-02, CAM-09, CAM-10, CAM-11, B44-03)', () => {
  it('enforces QR cross-site rejection, camera/PTT audio track release, empty audio blocking, and visibility interruption', async () => {
    const stoppedTracks: MediaTrackLike[] = [];
    const fakeMediaDevices: MediaDevicesLike = {
      async getUserMedia(constraints) {
        const track: MediaTrackLike = {
          kind: constraints.audio ? 'audio' : 'video',
          stop() {
            stoppedTracks.push(this);
          },
        };
        return {
          getTracks: () => [track],
        };
      },
    };

    let triggerVis: ((r: 'visibility_hidden' | 'window_blur' | 'pagehide') => void) | null = null;
    const visSource: VisibilitySourceLike = {
      subscribe(cb) {
        triggerVis = cb;
        return () => {
          triggerVis = null;
        };
      },
    };

    let mono = 1000;
    const controller = new FieldSessionController({
      adapter: new InMemoryFieldApiAdapter('veriwaste_web'),
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
      initialSiteId: SITE_A_ID,
      mediaDevices: fakeMediaDevices,
      mediaRecorderProbe: {
        isTypeSupported: (m) => m === 'video/webm' || m === 'audio/webm',
      },
      visibilitySource: visSource,
      clock: { nowIso: () => '2026-12-02T20:00:00Z', monotonicMs: () => mono },
    });

    // Cross-site QR rejected
    const badQr = controller.applyQrPayload(
      JSON.stringify({ site_id: SITE_B_ID, bin_id: 'BIN-OTHER' })
    );
    expect(badQr).toBe(false);
    expect(controller.getState().qr_error).toContain('Cross-site');

    // Valid QR accepted
    const okQr = controller.applyQrPayload(`${SITE_A_ID}:BIN-COMPOST-1:compost:BATCH-77`);
    expect(okQr).toBe(true);
    expect(controller.getState().locked_batch_ref).toBe('BATCH-77');

    await controller.startSession();
    expect(await controller.startCamera('environment')).toBe(true);
    expect(await controller.startAudioPtt()).toBe(true);
    expect(controller.getState().audio_state).toBe('listening');

    // Empty audio blob blocked (CAM-09)
    const audioAccepted = await controller.stopAudioPtt({
      audioBytes: new Uint8Array(0),
      durationMs: 0,
    });
    expect(audioAccepted).toBe(false);
    expect(controller.getState().audio_error).toContain('Empty audio recording blocked');
    expect(stoppedTracks.some((t) => t.kind === 'audio')).toBe(true);

    // Visibility interruption records system_interruption and clears continuous_coverage_claimed (CAM-11)
    mono = 2500;
    triggerVis?.('visibility_hidden');
    await new Promise((r) => setTimeout(r, 10));
    const st = controller.getState();
    expect(st.session_status).toBe('interrupted');
    expect(st.continuous_coverage_claimed).toBe(false);
    expect(stoppedTracks.some((t) => t.kind === 'video')).toBe(true);
    const interruptEvt = st.timeline.find((e) => e.event_type === 'interrupted');
    expect(interruptEvt?.source_mode).toBe('system_interruption');
    expect(interruptEvt?.monotonic_offset_ms).toBe(1500);

    // Resume & Finalize
    await controller.resumeSession();
    expect(controller.getState().session_status).toBe('active');
    await controller.finalizeSession();
    expect(controller.getState().session_status).toBe('finalized');

    controller.dispose();
  });

  it('falls back seamlessly to manual entry when camera/mic are denied or unsupported (CAM-02, CAM-10)', async () => {
    const deniedDevices: MediaDevicesLike = {
      async getUserMedia() {
        const err = new Error('Permission denied by user');
        err.name = 'NotAllowedError';
        throw err;
      },
    };

    const controller = new FieldSessionController({
      adapter: new InMemoryFieldApiAdapter('veriwaste_web'),
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
      mediaDevices: deniedDevices,
      mediaRecorderProbe: { isTypeSupported: () => false },
    });

    await controller.startSession();
    expect(await controller.startCamera('environment')).toBe(false);
    expect(controller.getState().camera_state).toBe('denied');
    expect(controller.getState().capabilities.manual_fallback_active).toBe(true);
    expect(await controller.startAudioPtt()).toBe(false);
    expect(controller.getState().audio_state).toBe('unavailable');

    // Manual measurement still succeeds cleanly
    await controller.submitManualMeasurement({
      fieldName: 'net_weight',
      rawValue: '260',
      rawUnit: 'lb',
      weightKind: 'net',
    });
    expect(controller.getState().timeline.some((e) => e.event_type === 'manual_recorded')).toBe(true);
  });

  it('renders <CaptureSession /> via renderToStaticMarkup and verifies Local vs Base44 semantic manifest parity (B44-03)', async () => {
    const localAdapter = new InMemoryFieldApiAdapter('veriwaste_web');
    const base44Adapter = new InMemoryFieldApiAdapter('base44_app');

    const localDetail = await localAdapter.getFieldSession('55555555-5555-4555-8555-555555555555');
    const base44Detail = await base44Adapter.getFieldSession('aaaa1111-2222-4333-8444-555555555555');

    const localManifest = buildSemanticManifest({
      surface: 'veriwaste_web',
      sessionDetail: localDetail,
    });
    const base44Manifest = buildSemanticManifest({
      surface: 'base44_app',
      sessionDetail: base44Detail,
    });

    const parity = compareSemanticManifests(localManifest, base44Manifest);
    expect(parity.equivalent).toBe(true);
    expect(parity.differences).toEqual([]);

    // Base44SdkAdapter rejects empty apiOrigin (no localhost fallback)
    expect(() => new Base44SdkAdapter({ apiOrigin: '' })).toThrow();
    const realLocal = new VeriWasteLocalAdapter();
    expect(realLocal.apiOrigin).toBe('');

    const controller = new FieldSessionController({
      adapter: localAdapter,
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
    });
    controller.applyServerSessionDetail(localDetail);

    const html = renderToStaticMarkup(createElement(CaptureSession, { controller }));
    expect(html).toContain('FieldScan Capture Session');
    expect(html).toContain('net_weight');
    expect(html).toContain('260');
    expect(html).toContain('object=99999999');
    expect(html).toContain('offset=1200ms');
    expect(html).toContain('Confirm');
    expect(html).toContain('Cannot Determine');
  });

  it('promotes offline-started session via createFieldSession before syncing upload grants and capture events', async () => {
    const serverSessionId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const knownServerSessions = new Set<string>();
    const ingestedSessionIds: string[] = [];
    const grantSessionIds: Array<string | null | undefined> = [];

    class StrictServerAdapter extends InMemoryFieldApiAdapter {
      override async createFieldSession(req: CreateFieldSessionRequest): Promise<FieldCaptureSession> {
        const created = await super.createFieldSession(req);
        const serverSession = { ...created, id: serverSessionId };
        knownServerSessions.add(serverSession.id);
        return serverSession;
      }

      override async createUploadGrant(req: CreateUploadGrantRequest): Promise<CreateUploadGrantResponse> {
        if (!req.session_id || !knownServerSessions.has(req.session_id)) {
          throw new FieldScanAdapterError(
            404,
            'VW_NOT_FOUND',
            `Unknown field session ${String(req.session_id)}`
          );
        }
        grantSessionIds.push(req.session_id);
        return super.createUploadGrant(req);
      }

      override async ingestCaptureEvent(
        sessionId: string,
        req: IngestCaptureEventRequest
      ): Promise<IngestCaptureEventResponse> {
        if (!knownServerSessions.has(sessionId)) {
          throw new FieldScanAdapterError(
            404,
            'VW_NOT_FOUND',
            `Unknown field session ${sessionId}`
          );
        }
        ingestedSessionIds.push(sessionId);
        return super.ingestCaptureEvent(sessionId, req);
      }
    }

    const controller = new FieldSessionController({
      adapter: new StrictServerAdapter('veriwaste_web'),
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
      online: false,
    });

    // Start offline -> creates local shell session with offline_started=true
    const localSession = await controller.startSession();
    expect(localSession).not.toBeNull();
    expect(localSession?.metadata.offline_started).toBe(true);
    const localSessionId = localSession!.id;
    expect(localSessionId).not.toBe(serverSessionId);

    // Queue both a manual photo file upload and a manual measurement while offline
    await controller.submitManualFileUpload({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
      mimeType: 'image/jpeg',
      filename: 'offline-scale.jpg',
      artifactKind: 'scale_display',
      purpose: 'scale_photo',
    });
    await controller.submitManualMeasurement({
      fieldName: 'net_weight',
      rawValue: '260',
      rawUnit: 'lb',
      weightKind: 'net',
    });
    expect(controller.getState().queue_status.pending_count).toBe(3);

    // Reconnect and sync -> must create server session first, remap IDs, and flush all 3 items
    controller.setOnline(true);
    await controller.syncOfflineQueue();

    const state = controller.getState();
    expect(state.last_error).toBeNull();
    expect(state.session?.id).toBe(serverSessionId);
    expect(state.session?.metadata.offline_started).toBe(false);
    expect(state.queue_status.pending_count).toBe(0);
    expect(grantSessionIds).toEqual([serverSessionId]);
    expect(ingestedSessionIds).toEqual([serverSessionId, serverSessionId, serverSessionId]);
    expect(state.timeline.every((t) => t.sync_state === 'received_by_server')).toBe(true);
  });

  it('exposes getActiveAudioStream() and tears down streams & media callbacks on stop, interruption, finalize, and dispose', async () => {
    const stoppedTracks: string[] = [];
    const fakeMediaDevices: MediaDevicesLike = {
      async getUserMedia(constraints) {
        const kind = constraints.audio ? 'audio' : 'video';
        const track: MediaTrackLike = {
          kind,
          stop() {
            stoppedTracks.push(kind);
          },
        };
        return { getTracks: () => [track] };
      },
    };

    const controller = new FieldSessionController({
      adapter: new InMemoryFieldApiAdapter('veriwaste_web'),
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
      mediaDevices: fakeMediaDevices,
    });

    let teardownCount = 0;
    controller.onMediaTeardown(() => {
      teardownCount += 1;
    });

    await controller.startSession();
    expect(controller.getActiveAudioStream()).toBeNull();

    // Start PTT -> active stream exposed
    expect(await controller.startAudioPtt()).toBe(true);
    expect(controller.getActiveAudioStream()).not.toBeNull();

    // Stop PTT -> stream torn down & nulled
    await controller.stopAudioPtt();
    expect(controller.getActiveAudioStream()).toBeNull();
    expect(teardownCount).toBeGreaterThanOrEqual(1);
    expect(stoppedTracks).toContain('audio');

    // Start both camera & audio, then interrupt -> both streams stopped & nulled
    expect(await controller.startCamera('environment')).toBe(true);
    expect(await controller.startAudioPtt()).toBe(true);
    expect(controller.getActiveVideoStream()).not.toBeNull();
    expect(controller.getActiveAudioStream()).not.toBeNull();

    await controller.handleInterruption('visibility_hidden');
    expect(controller.getActiveVideoStream()).toBeNull();
    expect(controller.getActiveAudioStream()).toBeNull();

    // Resume, start streams again, then finalize -> both stopped & nulled
    await controller.resumeSession();
    await controller.startCamera('user');
    await controller.startAudioPtt();
    await controller.finalizeSession();
    expect(controller.getActiveVideoStream()).toBeNull();
    expect(controller.getActiveAudioStream()).toBeNull();

    // Dispose also tears down active streams cleanly
    await controller.startCamera('environment');
    await controller.startAudioPtt();
    controller.dispose();
    expect(controller.getActiveVideoStream()).toBeNull();
    expect(controller.getActiveAudioStream()).toBeNull();
  });

  it('renders <video> when camera is active and samples RGBA frames from offscreen canvas to processCameraFrame', async () => {
    const fakeMediaDevices: MediaDevicesLike = {
      async getUserMedia() {
        return { getTracks: () => [{ kind: 'video', stop() {} }] };
      },
    };
    const controller = new FieldSessionController({
      adapter: new InMemoryFieldApiAdapter('veriwaste_web'),
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
      mediaDevices: fakeMediaDevices,
      frameThresholds: {
        targetFps: 3,
        requiredStableFrames: 2,
        minSharpness: 10,
        minLuminance: 10,
        minCenterEdgeDensity: 0.01,
      },
    });

    await controller.startSession();
    // Inactive camera renders no <video>
    const idleHtml = renderToStaticMarkup(createElement(CaptureSession, { controller }));
    expect(idleHtml).not.toContain('data-testid="fs-camera-preview"');

    // Active camera renders <video autoPlay playsInline muted>
    await controller.startCamera('environment');
    const activeHtml = renderToStaticMarkup(createElement(CaptureSession, { controller }));
    expect(activeHtml).toContain('<video');
    expect(activeHtml).toContain('data-testid="fs-camera-preview"');
    expect(activeHtml.toLowerCase()).toContain('autoplay=""');
    expect(activeHtml.toLowerCase()).toContain('playsinline=""');
    expect(activeHtml.toLowerCase()).toContain('muted=""');

    // Guarded when video readyState < 2 or canvas missing
    const notReady = await sampleVideoFrameToController({
      video: { readyState: 1, videoWidth: 16, videoHeight: 16 },
      controller,
      startedAtMonoMs: 1000,
    });
    expect(notReady).toBe(false);

    // Construct crisp high-contrast 16x16 RGBA checkerboard buffer
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const val = (x + y) % 2 === 0 ? 200 : 40;
        const idx = (y * w + x) * 4;
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }

    let drawCalls = 0;
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage() {
          drawCalls += 1;
        },
        getImageData: () => ({ data: rgba, width: w, height: h }),
      }),
    };

    const sampled1 = await sampleVideoFrameToController({
      video: { readyState: 2, videoWidth: w, videoHeight: h },
      controller,
      startedAtMonoMs: 1000,
      canvas: mockCanvas,
      nowMonoMs: () => 1400,
    });
    expect(sampled1).toBe(true);
    expect(drawCalls).toBe(1);
    expect(controller.getState().latest_frame_analysis?.metrics.quality_status).toBe('ok');

    // 2nd stable frame triggers winning capture artifact
    const sampled2 = await sampleVideoFrameToController({
      video: { readyState: 2, videoWidth: w, videoHeight: h },
      controller,
      startedAtMonoMs: 1000,
      canvas: mockCanvas,
      nowMonoMs: () => 1800,
    });
    expect(sampled2).toBe(true);
    expect(controller.getState().timeline.some((e) => e.event_type === 'frame_captured')).toBe(true);
    controller.dispose();
  });

  it('wires MediaRecorder PTT lifecycle for non-empty (with pause/resume), empty, cancelled, and denied cases', async () => {
    const adapter = new InMemoryFieldApiAdapter('veriwaste_web');
    const createdEvents: IngestCaptureEventRequest[] = [];
    const origIngest = adapter.ingestCaptureEvent.bind(adapter);
    adapter.ingestCaptureEvent = async (sessionId, req) => {
      createdEvents.push(req);
      return origIngest(sessionId, req);
    };

    const makeFakeRecorderCtor = (
      mode: 'non_empty' | 'empty',
      supportedMime = 'audio/mp4'
    ): BrowserMediaRecorderConstructorLike => {
      class FakeMediaRecorder implements BrowserMediaRecorderLike {
        public static isTypeSupported(mime: string): boolean {
          return mime === supportedMime;
        }
        public state = 'inactive';
        public mimeType: string;
        public ondataavailable: ((event: { data: AudioChunkLike }) => void) | null = null;
        public onstop: (() => void) | null = null;
        public onerror: ((event: unknown) => void) | null = null;

        constructor(_stream: unknown, options?: { mimeType?: string }) {
          this.mimeType = options?.mimeType ?? supportedMime;
        }
        start(): void {
          this.state = 'recording';
        }
        pause(): void {
          this.state = 'paused';
        }
        resume(): void {
          this.state = 'recording';
        }
        stop(): void {
          this.state = 'inactive';
          if (mode === 'non_empty') {
            const payload = new Uint8Array([1, 2, 3, 4, 5, 6]);
            this.ondataavailable?.({
              data: {
                size: payload.byteLength,
                type: this.mimeType,
                arrayBuffer: async () => payload.buffer.slice(0),
              },
            });
          } else {
            this.ondataavailable?.({
              data: { size: 0, type: this.mimeType, arrayBuffer: async () => new ArrayBuffer(0) },
            });
          }
          this.onstop?.();
        }
      }
      return FakeMediaRecorder;
    };

    expect(
      selectSupportedAudioMime({ isTypeSupported: (m) => m === 'audio/mp4' })
    ).toBe('audio/mp4');
    expect(
      selectSupportedAudioMime({ isTypeSupported: (m) => m === 'audio/webm' })
    ).toBe('audio/webm');

    const fakeDevices: MediaDevicesLike = {
      async getUserMedia() {
        return { getTracks: () => [{ kind: 'audio', stop() {} }] };
      },
    };

    const controller = new FieldSessionController({
      adapter,
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
      mediaDevices: fakeDevices,
    });
    await controller.startSession();

    // 1. Non-empty with pause + resume tracks speaking durationMs (excluding paused gap)
    let fakeTime = 1000;
    const pttOk = createAudioPttRecorderSession({
      controller,
      recorderCtor: makeFakeRecorderCtor('non_empty', 'audio/mp4'),
      nowMs: () => fakeTime,
    });
    expect(await pttOk.start()).toBe(true);
    fakeTime = 1800; // +800ms speaking
    pttOk.pause();
    expect(controller.getState().audio_state).toBe('paused');
    fakeTime = 5800; // 4000ms paused (must NOT be counted)
    pttOk.resume();
    expect(controller.getState().audio_state).toBe('listening');
    fakeTime = 6500; // +700ms speaking -> total 1500ms
    expect(await pttOk.stop()).toBe(true);

    const audioEvt = createdEvents.find((e) => e.event_type === 'audio_recorded');
    expect(audioEvt).toBeDefined();
    expect(audioEvt?.artifact?.duration_ms).toBe(1500);
    expect(audioEvt?.artifact?.mime_type).toBe('audio/mp4');
    expect(audioEvt?.artifact?.byte_size).toBe(6);

    // 2. Empty 0-byte chunks -> discarded, NO capture_artifact created, explicit notice logged
    const countBeforeEmpty = createdEvents.length;
    let emptyTime = 10000;
    const pttEmpty = createAudioPttRecorderSession({
      controller,
      recorderCtor: makeFakeRecorderCtor('empty', 'audio/webm'),
      nowMs: () => emptyTime,
    });
    expect(await pttEmpty.start()).toBe(true);
    emptyTime = 10500;
    expect(await pttEmpty.stop()).toBe(false);
    expect(createdEvents.length).toBe(countBeforeEmpty);
    expect(controller.getState().last_notice).toContain('audio_empty_discarded');

    // 3. Cancelled session -> discarded, NO capture_artifact created
    let cancelTime = 20000;
    const pttCancelled = createAudioPttRecorderSession({
      controller,
      recorderCtor: makeFakeRecorderCtor('non_empty', 'audio/webm'),
      nowMs: () => cancelTime,
    });
    expect(await pttCancelled.start()).toBe(true);
    cancelTime = 21000;
    pttCancelled.cancel();
    expect(await pttCancelled.stop()).toBe(false);
    expect(createdEvents.length).toBe(countBeforeEmpty);
    expect(controller.getState().last_notice).toContain('audio_empty_discarded');

    // 4. Permission denied -> no artifact, explicit audio_empty_discarded notice
    const deniedController = new FieldSessionController({
      adapter,
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
      mediaDevices: {
        async getUserMedia() {
          const err = new Error('Permission denied');
          err.name = 'NotAllowedError';
          throw err;
        },
      },
    });
    const pttDenied = createAudioPttRecorderSession({
      controller: deniedController,
      recorderCtor: makeFakeRecorderCtor('non_empty'),
    });
    expect(await pttDenied.start()).toBe(false);
    expect(deniedController.getState().last_notice).toContain('audio_empty_discarded');
    expect(createdEvents.length).toBe(countBeforeEmpty);
    controller.dispose();
    deniedController.dispose();
  });
});
