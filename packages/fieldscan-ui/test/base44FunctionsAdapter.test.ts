import { describe, expect, it } from 'vitest';
import type {
  AuthMeResponse,
  CreateUploadGrantResponse,
  FieldCaptureSession,
  FieldSessionDetailResponse,
  IngestCaptureEventResponse,
  Site,
  UploadResponse,
} from '@veriwaste/contracts';
import {
  Base44FunctionsFieldScanAdapter,
  FieldScanAdapterError,
  VeriWasteLocalAdapter,
  type Base44SdkClientLike,
} from '../src/adapters.js';
import {
  buildSemanticManifest,
  compareSemanticManifests,
} from '../src/semanticManifest.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SITE_ID = '33333333-3333-4333-8333-333333333333';
const SESSION_ID = '44444444-4444-4444-8444-444444444444';
const OBS_ID = '55555555-5555-4555-8555-555555555555';
const OBJ_ID = '66666666-6666-4666-8666-666666666666';

const ME: AuthMeResponse = {
  user: { id: USER_ID, email: 'ops@veriwaste.local', display_name: 'Site Ops' },
  org: {
    id: ORG_ID,
    slug: 'org_soma',
    name: 'SoMa Food Court',
    currency: 'USD',
    timezone: 'America/Los_Angeles',
    is_synthetic: true,
  },
  role: 'site_ops',
  csrf_token: 'csrf-tok',
  site_ids: [SITE_ID],
};

const SITES: Site[] = [
  {
    id: SITE_ID,
    org_id: ORG_ID,
    vendor_account_number: 'REC-SOMA-001',
    vendor_name: 'Recology SF',
    name: 'SoMa Main Plaza',
    address_line1: '450 Howard St',
    city: 'San Francisco',
    state: 'CA',
    postal_code: '94105',
    customer_class: 'commercial',
    has_compactor: false,
    bins_config: [],
    service_config: {
      weekend_service: false,
      excess_cardboard_basis: null,
      service_days: ['Mon'],
      evergreen_notice_days: 60,
      renewal_effective_date: null,
      credit_window_days: 30,
      proration_weight: 1,
    },
    effective_from: '2026-01-01',
    effective_to: null,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const SESSION_DTO: FieldCaptureSession = {
  id: SESSION_ID,
  org_id: ORG_ID,
  site_id: SITE_ID,
  operator_user_id: USER_ID,
  bin_id: null,
  batch_ref: null,
  client_session_key: 'sess-key-1',
  run_profile: 'synthetic_local',
  app_surface: 'base44_app',
  app_version: '1.0.0',
  status: 'active',
  device_started_at: '2026-10-15T12:00:00Z',
  server_started_at: '2026-10-15T12:00:01Z',
  device_ended_at: null,
  server_ended_at: null,
  expected_version: 1,
  metadata: {},
  created_at: '2026-10-15T12:00:01Z',
  updated_at: '2026-10-15T12:00:01Z',
};

const SESSION_DETAIL: FieldSessionDetailResponse = {
  session: SESSION_DTO,
  events: [],
  missing_seqs: [],
  artifacts: [],
  observations: [
    {
      id: OBS_ID,
      org_id: ORG_ID,
      site_id: SITE_ID,
      session_id: SESSION_ID,
      artifact_id: null,
      observation_type: 'scale_weight',
      field_name: 'scale_weight',
      raw_value: '260',
      raw_unit: 'lb',
      normalized_value: '117.9340162',
      normalized_unit: 'kg',
      weight_kind: 'net',
      exact_source_ref: {},
      proposed_payload: {},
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
      created_at: '2026-10-15T12:00:05Z',
      updated_at: '2026-10-15T12:00:05Z',
    },
  ],
  capabilities: {
    can_capture: true,
    can_confirm: true,
    can_view_financials: false,
  },
};

describe('Base44FunctionsFieldScanAdapter (M4)', () => {
  it('routes calls per FUNCTION_CONTRACT.md, wraps Blobs as File, maps confirm_action, and preserves SemanticManifest parity', async () => {
    const calls: Array<{ fn: string; data: Record<string, unknown> }> = [];
    const mockClient: Base44SdkClientLike = {
      functions: {
        async invoke(fnName, data = {}) {
          calls.push({ fn: fnName, data });
          if (fnName === 'vw-auth-health') {
            if (data.action === 'me') return { data: ME };
            if (data.action === 'list_sites') return { data: { sites: SITES } };
          }
          if (fnName === 'vw-uploads') {
            if (data.action === 'create_grant') {
              const grant: CreateUploadGrantResponse = {
                object_id: OBJ_ID,
                upload_token: 'vwtok_123',
                upload_url: 'vw-uploads://staged/vwtok_123',
                expires_at: '2026-10-15T12:15:00Z',
                expected_byte_size: 4,
                expected_sha256: 'a'.repeat(64),
                object_status: 'staging',
              };
              return { data: grant };
            }
            const up: UploadResponse = {
              object_id: OBJ_ID,
              sha256: 'a'.repeat(64),
              mime_type: 'image/jpeg',
              byte_size: 4,
              object_status: 'available',
            };
            return { data: up };
          }
          if (fnName === 'vw-field-sessions') {
            if (data.action === 'create_session') return { data: SESSION_DTO };
            if (data.action === 'ingest_event') {
              const evRes: IngestCaptureEventResponse = {
                event: {
                  id: '77777777-7777-4777-8777-777777777777',
                  org_id: ORG_ID,
                  site_id: SITE_ID,
                  session_id: SESSION_ID,
                  seq: 1,
                  idempotency_key: 'ev-1',
                  device_timestamp_utc: '2026-10-15T12:00:02Z',
                  server_received_at: '2026-10-15T12:00:02Z',
                  monotonic_offset_ms: 100,
                  source_mode: 'camera_manual',
                  event_type: 'frame_captured',
                  payload_sha256: null,
                  state: 'processed',
                  payload: {},
                  created_at: '2026-10-15T12:00:02Z',
                },
                artifact: null,
                observation: SESSION_DETAIL.observations[0],
                deduplicated: false,
                missing_seqs: [],
                queued_job_id: null,
              };
              return { data: evRes };
            }
            if (data.action === 'get_session') return { data: SESSION_DETAIL };
            if (data.action === 'finalize_session') {
              return {
                data: {
                  session: { ...SESSION_DTO, status: 'finalized' },
                  missing_seqs: [],
                  pending_observation_count: 1,
                },
              };
            }
            if (data.action === 'confirm_observation') {
              return {
                data: {
                  observation: { ...SESSION_DETAIL.observations[0]!, status: 'confirmed', expected_version: 2 },
                  published_entity_type: 'weight_tickets',
                  published_entity_id: '88888888-8888-4888-8888-888888888888',
                },
              };
            }
          }
          return { data: {} };
        },
      },
    };

    const adapter = new Base44FunctionsFieldScanAdapter({ client: mockClient });
    expect(adapter.surface).toBe('base44_app');

    expect(await adapter.getMe()).toEqual(ME);
    expect(await adapter.listSites()).toEqual(SITES);

    // uploadDirect wraps Uint8Array in File
    const upDirect = await adapter.uploadDirect({
      siteId: SITE_ID,
      purpose: 'scale_photo',
      blob: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      mimeType: 'image/jpeg',
      filename: 'scale.jpg',
      idempotencyKey: 'idem-direct-1',
    });
    expect(upDirect.object_id).toBe(OBJ_ID);
    const directCall = calls.find((c) => c.data.action === 'upload_direct')!;
    expect(directCall.fn).toBe('vw-uploads');
    expect(directCall.data.file).toBeInstanceOf(File);
    expect((directCall.data.file as File).name).toBe('scale.jpg');

    // uploadWithGrant invokes vw-uploads upload_staged with File
    const grant = await adapter.createUploadGrant({
      site_id: SITE_ID,
      purpose: 'scale_photo',
      filename: 'staged.jpg',
      mime_type: 'image/jpeg',
      expected_byte_size: 4,
      expected_sha256: 'a'.repeat(64),
    });
    await adapter.uploadWithGrant({
      grant,
      blob: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      mimeType: 'image/jpeg',
      filename: 'staged.jpg',
      idempotencyKey: 'idem-staged-1',
    });
    const stagedCall = calls.find((c) => c.data.action === 'upload_staged')!;
    expect(stagedCall.fn).toBe('vw-uploads');
    expect(stagedCall.data.upload_token).toBe('vwtok_123');
    expect(stagedCall.data.file).toBeInstanceOf(File);

    // confirmFieldObservation maps action -> confirm_action
    await adapter.confirmFieldObservation(OBS_ID, {
      expected_version: 1,
      action: 'confirm',
      confirmed_value: '260',
      confirmed_unit: 'lb',
    });
    const confirmCall = calls.find((c) => c.data.action === 'confirm_observation')!;
    expect(confirmCall.fn).toBe('vw-field-sessions');
    expect(confirmCall.data.confirm_action).toBe('confirm');
    expect(confirmCall.data.observation_id).toBe(OBS_ID);

    // Semantic manifest parity vs VeriWasteLocalAdapter
    const localAdapter = new VeriWasteLocalAdapter({
      fetchImpl: async () =>
        new Response(JSON.stringify(SESSION_DETAIL), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    const localDetail = await localAdapter.getFieldSession(SESSION_ID);
    const b44Detail = await adapter.getFieldSession(SESSION_ID);
    const localManifest = buildSemanticManifest({
      surface: localAdapter.surface,
      sessionDetail: localDetail,
    });
    const b44Manifest = buildSemanticManifest({
      surface: adapter.surface,
      sessionDetail: b44Detail,
    });
    const parity = compareSemanticManifests(localManifest, b44Manifest);
    expect(parity.equivalent).toBe(true);
    expect(parity.differences).toEqual([]);
  });

  it('unwraps VW_* error responses into FieldScanAdapterError', async () => {
    const mockClient: Base44SdkClientLike = {
      functions: {
        async invoke() {
          throw {
            response: {
              status: 422,
              headers: { 'x-trace-id': 'trace-xyz' },
              data: {
                error: {
                  code: 'VW_EVIDENCE_REQUIRED',
                  message: 'Diverted destination requires destination_evidence_object_id',
                },
              },
            },
          };
        },
      },
    };
    const adapter = new Base44FunctionsFieldScanAdapter({ client: mockClient });
    await expect(
      adapter.confirmFieldObservation(OBS_ID, {
        expected_version: 1,
        action: 'confirm',
      })
    ).rejects.toMatchObject({
      name: 'FieldScanAdapterError',
      status: 422,
      code: 'VW_EVIDENCE_REQUIRED',
      traceId: 'trace-xyz',
    });

    try {
      await adapter.getMe();
    } catch (err) {
      expect(err).toBeInstanceOf(FieldScanAdapterError);
    }
  });
});
