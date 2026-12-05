import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AuditCompletedEventSchema,
  canApproveDisputes,
  canManageTariffs,
  canViewFinancials,
  CanonicalRunProfileSchema,
  canonicalJsonStringify,
  CloseCorrectiveActionRequestSchema,
  computeDedupeFingerprint,
  computePackageDigest,
  ContractReviewDtoSchema,
  ContractRuleSchema,
  CreateContractReviewRequestSchema,
  CreateDepositClaimRequestSchema,
  CreateEvidenceRequestSchema,
  CreateFieldSessionRequestSchema,
  CreateRscoMeasuredSampleRequestSchema,
  CreateUploadGrantRequestSchema,
  CreateUploadGrantResponseSchema,
  CreateWeightTicketRequestSchema,
  DepositBondClaimDtoSchema,
  DepositBondPaymentDtoSchema,
  createErrorPayload,
  CreditReconciledEventSchema,
  DeliveryUnknownEventSchema,
  DisputeApprovedEventSchema,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  EvidenceConfirmedEventSchema,
  ExtractedInvoicePayloadSchema,
  ExtractionReviewedEventSchema,
  FieldCaptureSessionSchema,
  FieldObservationSchema,
  FieldSessionDetailResponseSchema,
  FinancialSummaryBucketsSchema,
  fnv1a32Hex,
  getVisualStateDescriptor,
  hasSiteAccess,
  HealthReadyResponseSchema,
  IngestCaptureEventRequestSchema,
  IngestCaptureEventResponseSchema,
  InvoiceReceivedEventSchema,
  isSiteScopedRole,
  LegacyRunProfileSchema,
  LoginResponseSchema,
  MassDiversionSummarySchema,
  normalizeRunProfile,
  PackageInvalidatedEventSchema,
  projectAuditForRole,
  ProviderRunDtoSchema,
  ReconcileDepositPaymentResponseSchema,
  ROLES,
  RscoContaminationCheckSchema,
  RunProfileSchema,
  Sb253Category5SummarySchema,
  SemanticManifestSchema,
  sha256Hex,
  UploadPurposeSchema,
  UploadStatusSchema,
  VerifyTicketDestinationRequestSchema,
  VeriWasteError,
  VISUAL_STATES,
  WeightTicketSchema,
  WeightUnitSchema,
} from '../src/index.js';
import { CreateCorrectiveActionRequestSchema } from '../src/api.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(__dirname, '../src');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('@veriwaste/contracts purity & core contracts', () => {
  it('has zero dependencies on Node built-ins, React, pg, Fastify, or commercial SDKs in src/', () => {
    const forbidden =
      /(?:from|import)\s+['"](?:node:|fs|path|crypto|process|os|http|https|stream|buffer|util|react|react-dom|pg|fastify|@anthropic-ai|openai|@google)/;
    const files = collectTsFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `Forbidden import in ${file}`).not.toMatch(forbidden);
    }
  });

  it('defines all 4 roles and accurate permission helpers', () => {
    expect(ROLES).toEqual(['admin_smartwaste', 'client_cfo', 'site_ops', 'zwf_partner']);
    expect(canViewFinancials('admin_smartwaste')).toBe(true);
    expect(canViewFinancials('client_cfo')).toBe(true);
    expect(canViewFinancials('site_ops')).toBe(false);
    expect(canViewFinancials('zwf_partner')).toBe(false);

    expect(canApproveDisputes('client_cfo')).toBe(true);
    expect(canApproveDisputes('site_ops')).toBe(false);
    expect(canManageTariffs('admin_smartwaste')).toBe(true);
    expect(canManageTariffs('client_cfo')).toBe(false);

    expect(isSiteScopedRole('site_ops')).toBe(true);
    expect(isSiteScopedRole('zwf_partner')).toBe(true);
    expect(isSiteScopedRole('client_cfo')).toBe(false);

    expect(hasSiteAccess('site_ops', ['site-1'], 'site-1')).toBe(true);
    expect(hasSiteAccess('site_ops', ['site-1'], 'site-2')).toBe(false);
    expect(hasSiteAccess('client_cfo', [], 'site-2')).toBe(true);
  });

  it('defines all 10 visual states with bilingual descriptors', () => {
    expect(VISUAL_STATES).toHaveLength(10);
    for (const state of VISUAL_STATES) {
      const desc = getVisualStateDescriptor(state);
      expect(desc.state).toBe(state);
      expect(desc.label_en.length).toBeGreaterThan(0);
      expect(desc.label_es.length).toBeGreaterThan(0);
    }
  });

  it('defines all 17 stable error codes with HTTP statuses and VeriWasteError formatting', () => {
    expect(ERROR_CODES).toHaveLength(17);
    expect(ERROR_HTTP_STATUS.VW_PAYLOAD_TOO_LARGE).toBe(413);
    expect(ERROR_HTTP_STATUS.VW_UNSUPPORTED_MEDIA_TYPE).toBe(415);
    expect(ERROR_HTTP_STATUS.VW_EVIDENCE_REQUIRED).toBe(422);
    expect(ERROR_HTTP_STATUS.VW_BUDGET_EXCEEDED).toBe(429);
    expect(ERROR_HTTP_STATUS.VW_UPLOAD_TOKEN_EXPIRED).toBe(410);
    expect(ERROR_HTTP_STATUS.VW_UPLOAD_INTEGRITY_ERROR).toBe(400);

    const err = new VeriWasteError('VW_VERSION_CONFLICT', 'Stale version', { expected: 2 });
    expect(err.statusCode).toBe(409);
    expect(err.toPayload('trace-123')).toEqual({
      error: {
        code: 'VW_VERSION_CONFLICT',
        message: 'Stale version',
        trace_id: 'trace-123',
        details: { expected: 2 },
      },
    });
    expect(createErrorPayload('VW_FORBIDDEN', 'Denied').error.code).toBe('VW_FORBIDDEN');
  });

  it('computes pure JS SHA-256 and deterministic canonical JSON digests', () => {
    // NIST FIPS 180-4 vectors
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    expect(fnv1a32Hex('veriwaste')).toMatch(/^[0-9a-f]{8}$/);

    const a = { z: 1, a: { y: 2, x: 3 }, omit: undefined };
    const b = { a: { x: 3, y: 2 }, z: 1 };
    expect(canonicalJsonStringify(a)).toBe('{"a":{"x":3,"y":2},"z":1}');
    expect(computePackageDigest(a)).toBe(computePackageDigest(b));
    expect(
      computeDedupeFingerprint({ site_id: 's1', date: '2026-10-01', kg: 100 })
    ).toHaveLength(64);
  });

  it('validates EventEnvelope schemas for all 8 domain events', () => {
    const base = {
      event_id: '11111111-1111-4111-8111-111111111111',
      schema_version: '1.0.0' as const,
      occurred_at: '2026-10-01T12:00:00Z',
      org_id: '22222222-2222-4222-8222-222222222222',
      aggregate_id: '33333333-3333-4333-8333-333333333333',
      aggregate_version: 1,
      correlation_id: '44444444-4444-4444-8444-444444444444',
      causation_id: null,
    };
    const digest = sha256Hex('pkg');
    const uuid = '55555555-5555-4555-8555-555555555555';

    expect(
      InvoiceReceivedEventSchema.parse({
        ...base,
        event_type: 'InvoiceReceived',
        payload: {
          audit_id: uuid,
          revision_id: uuid,
          revision_number: 1,
          site_id: uuid,
          object_id: uuid,
          object_sha256: digest,
          received_at_utc: '2026-10-01T12:00:00Z',
          vendor_name: 'Recology SF',
          vendor_account_number: 'ACC-001',
          invoice_number: 'INV-100',
        },
      }).event_type
    ).toBe('InvoiceReceived');

    expect(
      ExtractionReviewedEventSchema.parse({
        ...base,
        event_type: 'ExtractionReviewed',
        payload: {
          audit_id: uuid,
          revision_id: uuid,
          reviewed_by: uuid,
          decision: 'approved',
          corrected_fields: [],
          notes: null,
        },
      }).event_type
    ).toBe('ExtractionReviewed');

    expect(
      AuditCompletedEventSchema.parse({
        ...base,
        event_type: 'AuditCompleted',
        payload: {
          audit_id: uuid,
          revision_id: uuid,
          site_id: uuid,
          run_id: uuid,
          ruleset_version: 'recology_sf_2026_10',
          total_billed_minor: 70000,
          total_expected_minor: 60000,
          total_delta_minor: 10000,
          status: 'ready',
          finding_count: 1,
          buckets: {
            possible_minor: 10000,
            validated_minor: 10000,
            reclaimed_minor: 0,
            credited_minor: 0,
            prospective_annual_minor: 0,
          },
        },
      }).event_type
    ).toBe('AuditCompleted');

    expect(
      EvidenceConfirmedEventSchema.parse({
        ...base,
        event_type: 'EvidenceConfirmed',
        payload: {
          evidence_id: uuid,
          site_id: uuid,
          bin_id: 'BIN-1',
          stream: 'compost',
          captured_local_date: '2026-10-01',
          confirmation_status: 'confirmed',
          quality_status: 'ok',
          version: 2,
          confirmed_by: uuid,
          correction_reason: null,
        },
      }).event_type
    ).toBe('EvidenceConfirmed');

    expect(
      PackageInvalidatedEventSchema.parse({
        ...base,
        event_type: 'PackageInvalidated',
        payload: {
          dispute_id: uuid,
          audit_id: uuid,
          site_id: uuid,
          reason: 'Evidence corrected',
          triggered_by_event_id: uuid,
          prior_digest: digest,
          new_digest: sha256Hex('pkg2'),
          revoked_approval_id: uuid,
        },
      }).event_type
    ).toBe('PackageInvalidated');

    expect(
      DisputeApprovedEventSchema.parse({
        ...base,
        event_type: 'DisputeApproved',
        payload: {
          dispute_id: uuid,
          audit_id: uuid,
          site_id: uuid,
          approval_id: uuid,
          approved_by: uuid,
          package_digest: digest,
          recipient_email: 'billing@recology.example',
          recipient_channel: 'local_mailbox',
          claimed_minor: 10000,
          expected_version: 1,
        },
      }).event_type
    ).toBe('DisputeApproved');

    expect(
      DeliveryUnknownEventSchema.parse({
        ...base,
        event_type: 'DeliveryUnknown',
        payload: {
          dispute_id: uuid,
          outbox_id: uuid,
          recipient_channel: 'email',
          attempt_count: 1,
          last_error: 'SMTP timeout after DATA',
          external_ref: null,
        },
      }).event_type
    ).toBe('DeliveryUnknown');

    expect(
      CreditReconciledEventSchema.parse({
        ...base,
        event_type: 'CreditReconciled',
        payload: {
          dispute_id: uuid,
          audit_id: uuid,
          allocation_ids: [uuid],
          proof_ref: 'CR-2026-01',
          proof_object_id: uuid,
          amount_minor: 4000,
          credited_minor: 4000,
          surplus_minor: 0,
          dispute_status: 'credited_partial',
          reconciled_by: uuid,
        },
      }).event_type
    ).toBe('CreditReconciled');
  });

  it('distinguishes null (missing) vs 0 (explicit zero) in extraction payloads and projects roles', () => {
    const fieldZero = {
      value: 0,
      unit: 'USD_cents',
      page_number: 1,
      segment_id: 'seg-1',
      support_snippet: 'Prior Balance: $0.00',
      status: 'explicit_zero' as const,
    };
    const fieldNull = {
      value: null,
      unit: null,
      page_number: null,
      segment_id: null,
      support_snippet: null,
      status: 'missing' as const,
    };
    const parsed = ExtractedInvoicePayloadSchema.parse({
      vendor_name: { ...fieldZero, value: 'Recology SF', unit: null, status: 'extracted' },
      vendor_account_number: { ...fieldZero, value: '123', unit: null, status: 'extracted' },
      invoice_number: { ...fieldZero, value: 'INV-1', unit: null, status: 'extracted' },
      billing_period_start: { ...fieldZero, value: '2026-10-01', unit: null, status: 'extracted' },
      billing_period_end: { ...fieldZero, value: '2026-10-31', unit: null, status: 'extracted' },
      invoice_issue_date: fieldNull,
      prior_balance_minor: fieldZero,
      current_charges_minor: { ...fieldZero, value: 70000, status: 'extracted' },
      taxes_minor: fieldZero,
      discounts_minor: { ...fieldZero, value: 40000, status: 'extracted' },
      payments_minor: fieldZero,
      credits_minor: fieldZero,
      adjustments_minor: fieldZero,
      total_due_minor: { ...fieldZero, value: 70000, status: 'extracted' },
      lines: [],
      segments: [],
    });
    expect(parsed.prior_balance_minor.value).toBe(0);
    expect(parsed.invoice_issue_date.value).toBeNull();

    const buckets = FinancialSummaryBucketsSchema.parse({
      possible_minor: 10000,
      validated_minor: 10000,
      reclaimed_minor: 0,
      credited_minor: 0,
    });
    expect(buckets.prospective_annual_minor).toBe(0);

    const uuid = '55555555-5555-4555-8555-555555555555';
    const detail = {
      audit: {
        id: uuid,
        org_id: uuid,
        site_id: uuid,
        vendor_name: 'Recology SF',
        vendor_account_number: '123',
        invoice_number: 'INV-1',
        latest_revision: 1,
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        invoice_issue_date: '2026-11-01',
        total_billed_minor: 70000,
        total_expected_minor: 60000,
        total_delta_minor: 10000,
        status: 'ready' as const,
        active_run_id: uuid,
        calculation_manifest: {},
        created_at: '2026-11-01T12:00:00Z',
        updated_at: '2026-11-01T12:00:00Z',
      },
      buckets,
      revisions: [],
      lines: [],
      findings: [],
      evidence_links: [],
      disputes: [],
      allowed_actions: ['create_dispute'],
    };

    const cfoView = projectAuditForRole(detail, 'client_cfo');
    expect('buckets' in cfoView).toBe(true);

    const opsView = projectAuditForRole(detail, 'site_ops');
    expect('financials_redacted' in opsView).toBe(true);
    expect('buckets' in opsView).toBe(false);
  });

  it('normalizes canonical and legacy RunProfile values and validates HealthReadyResponse', () => {
    expect(CanonicalRunProfileSchema.options).toEqual([
      'synthetic_local',
      'synthetic_connected',
      'synthetic_replay',
      'demo',
    ]);
    expect(LegacyRunProfileSchema.options).toEqual([
      'local_offline',
      'local_connected',
      'pilot',
    ]);
    expect(RunProfileSchema.options).toHaveLength(7);

    expect(normalizeRunProfile('synthetic_local', false)).toEqual({
      canonical_profile: 'synthetic_local',
      legacy_profile: 'local_offline',
      is_replay: false,
    });
    expect(normalizeRunProfile('local_offline', true)).toEqual({
      canonical_profile: 'synthetic_replay',
      legacy_profile: 'local_offline',
      is_replay: true,
    });
    expect(normalizeRunProfile('synthetic_connected', false)).toEqual({
      canonical_profile: 'synthetic_connected',
      legacy_profile: 'local_connected',
      is_replay: false,
    });
    expect(normalizeRunProfile('demo', false)).toEqual({
      canonical_profile: 'demo',
      legacy_profile: 'pilot',
      is_replay: false,
    });
    expect(() => normalizeRunProfile('invalid_profile', false)).toThrow();

    expect(
      HealthReadyResponseSchema.parse({
        status: 'ready',
        db_ok: true,
        object_store_ok: true,
        worker_heartbeat_ok: true,
        tariff_last_fetched_at: null,
        apify_status: 'disabled',
        model_status: 'replay_only',
        run_profile: 'synthetic_replay',
        canonical_run_profile: 'synthetic_replay',
      }).run_profile
    ).toBe('synthetic_replay');
  });

  it('validates extended WeightUnit, UploadPurpose, UploadGrant, and backward-compatible Evidence/WeightTicket schemas', () => {
    expect(WeightUnitSchema.options).toEqual(['lb', 'kg', 'ton', 'short_ton', 'metric_ton']);
    expect(UploadPurposeSchema.options).toContain('field_audio');
    expect(UploadPurposeSchema.options).toContain('field_clip');
    expect(UploadPurposeSchema.options).toContain('scale_photo');
    expect(UploadPurposeSchema.options).toContain('field_frame');
    expect(UploadStatusSchema.options).toEqual(['staging', 'available', 'confirmed', 'deleted']);

    const uuid = '55555555-5555-4555-8555-555555555555';
    const digest = sha256Hex('upload-bytes');

    const grantReq = CreateUploadGrantRequestSchema.parse({
      site_id: uuid,
      purpose: 'field_audio',
      filename: 'ptt.webm',
      mime_type: 'audio/webm',
      expected_byte_size: 4096,
      expected_sha256: digest,
      duration_ms: 4200,
      session_id: uuid,
    });
    expect(grantReq.purpose).toBe('field_audio');

    const grantRes = CreateUploadGrantResponseSchema.parse({
      object_id: uuid,
      upload_token: 'tok-123',
      upload_url: '/api/v1/uploads/staged/tok-123',
      expires_at: '2026-12-02T21:00:00Z',
      expected_byte_size: 4096,
      expected_sha256: digest,
      object_status: 'staging',
    });
    expect(grantRes.object_status).toBe('staging');

    // Legacy evidence request keeps source_mode optional while accepting explicit values
    const evReq = CreateEvidenceRequestSchema.parse({
      site_id: uuid,
      bin_id: 'BIN-1',
      stream: 'compost',
      phase: 'pre_pickup',
      captured_at_utc: '2026-10-01T12:00:00Z',
      object_id: uuid,
    });
    expect(evReq.source_mode).toBeUndefined();
    expect(
      CreateEvidenceRequestSchema.parse({
        site_id: uuid,
        bin_id: 'BIN-1',
        stream: 'compost',
        phase: 'pre_pickup',
        captured_at_utc: '2026-10-01T12:00:00Z',
        object_id: uuid,
        source_mode: 'camera_manual',
      }).source_mode
    ).toBe('camera_manual');

    // Draft/pending weight ticket without destination_facility succeeds
    const draftTicket = CreateWeightTicketRequestSchema.parse({
      site_id: uuid,
      ticket_number: 'WT-260',
      hauler_name: 'Recology SF',
      material_code: 'CARDBOARD_OCC',
      stream: 'recycling',
      raw_weight: 260,
      raw_unit: 'lb',
      gross_weight: 380,
      tare_weight: 120,
      net_weight: 260,
      scale_resolution: 1,
      declared_destination: 'Pier 96 MRF',
      ticket_status: 'pending_destination',
      allocation_method: 'measured',
      transfer_date: '2026-10-15',
    });
    expect(draftTicket.destination_verified).toBe(false);
    expect(draftTicket.raw_unit).toBe('lb');

    // Non-draft weight ticket still requires destination_facility or verified_destination
    expect(() =>
      CreateWeightTicketRequestSchema.parse({
        site_id: uuid,
        ticket_number: 'WT-BAD',
        hauler_name: 'Recology SF',
        material_code: 'CARDBOARD_OCC',
        stream: 'recycling',
        raw_weight: 100,
        raw_unit: 'kg',
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      })
    ).toThrow();

    // Verified ticket_status requires destination_facility or verified_destination even if declared_destination is set
    expect(() =>
      CreateWeightTicketRequestSchema.parse({
        site_id: uuid,
        ticket_number: 'WT-VERIFIED-NO-DEST',
        hauler_name: 'Recology SF',
        material_code: 'CARDBOARD_OCC',
        stream: 'recycling',
        raw_weight: 100,
        raw_unit: 'kg',
        declared_destination: 'Pier 96 MRF',
        ticket_status: 'verified',
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      })
    ).toThrow();

    // Optional bridge_token on LoginResponseSchema and optional source links on CreateCorrectiveActionRequestSchema
    expect(
      LoginResponseSchema.parse({
        user: { id: uuid, email: 'ops@example.com', display_name: 'Ops' },
        org: {
          id: uuid,
          slug: 'blue',
          name: 'Blue Org',
          currency: 'USD',
          timezone: 'America/Los_Angeles',
          is_synthetic: true,
        },
        role: 'site_ops',
        csrf_token: 'csrf-1',
        site_ids: [uuid],
        bridge_token: 'bridge-tok',
        bridge_token_expires_at: '2026-12-02T22:00:00Z',
      }).bridge_token
    ).toBe('bridge-tok');

    expect(
      CreateCorrectiveActionRequestSchema.parse({
        site_id: uuid,
        shift: 'AM',
        stream: 'compost',
        issue_type: 'prohibited_material',
        material_code: 'CONTAM_GLASS_IN_COMPOST',
        assigned_to: 'Lead',
        instruction: 'Remove glass',
        due_date: '2026-10-20',
        source_evidence_id: uuid,
        source_observation_id: uuid,
      }).source_observation_id
    ).toBe(uuid);
  });

  it('validates FieldScan session, event, observation, contract review, RSCO/ESG & deposit DTOs', () => {
    const uuid = '55555555-5555-4555-8555-555555555555';
    const digest = sha256Hex('fieldscan');

    const sessReq = CreateFieldSessionRequestSchema.parse({
      site_id: uuid,
      bin_id: 'BIN-10',
      batch_ref: 'BATCH-1',
      client_session_key: 'sess-key-1',
      device_started_at: '2026-12-02T20:00:00Z',
    });
    expect(sessReq.client_session_key).toBe('sess-key-1');

    const evReq = IngestCaptureEventRequestSchema.parse({
      seq: 1,
      idempotency_key: 'ev-1',
      device_timestamp_utc: '2026-12-02T20:00:01Z',
      monotonic_offset_ms: 1000,
      source_mode: 'camera_auto',
      event_type: 'frame_captured',
      payload_sha256: digest,
      artifact: {
        stored_object_id: uuid,
        artifact_kind: 'scale_display',
        source_origin: 'camera',
        sha256: digest,
        mime_type: 'image/jpeg',
        byte_size: 2048,
      },
    });
    expect(evReq.seq).toBe(1);

    const session = FieldCaptureSessionSchema.parse({
      id: uuid,
      org_id: uuid,
      site_id: uuid,
      operator_user_id: uuid,
      bin_id: 'BIN-10',
      batch_ref: 'BATCH-1',
      client_session_key: 'sess-key-1',
      run_profile: 'synthetic_local',
      app_surface: 'veriwaste_web',
      app_version: '1.0.0',
      status: 'active',
      device_started_at: '2026-12-02T20:00:00Z',
      server_started_at: '2026-12-02T20:00:00Z',
      device_ended_at: null,
      server_ended_at: null,
      expected_version: 1,
      metadata: {},
      created_at: '2026-12-02T20:00:00Z',
      updated_at: '2026-12-02T20:00:00Z',
    });

    const obs = FieldObservationSchema.parse({
      id: uuid,
      org_id: uuid,
      site_id: uuid,
      session_id: uuid,
      artifact_id: uuid,
      observation_type: 'scale_weight',
      field_name: 'net_weight',
      raw_value: '260',
      raw_unit: 'lb',
      normalized_value: '117.9340162',
      normalized_unit: 'kg',
      weight_kind: 'net',
      exact_source_ref: { page_number: 1 },
      proposed_payload: { value: 260, unit: 'lb' },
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
      created_at: '2026-12-02T20:00:02Z',
      updated_at: '2026-12-02T20:00:02Z',
    });

    const detail = FieldSessionDetailResponseSchema.parse({
      session,
      events: [],
      missing_seqs: [],
      artifacts: [],
      observations: [obs],
      capabilities: {
        can_capture: true,
        can_confirm: true,
        can_view_financials: false,
      },
    });
    expect(detail.observations).toHaveLength(1);

    const ingestRes = IngestCaptureEventResponseSchema.parse({
      event: {
        id: uuid,
        org_id: uuid,
        site_id: uuid,
        session_id: uuid,
        seq: 1,
        idempotency_key: 'ev-1',
        device_timestamp_utc: '2026-12-02T20:00:01Z',
        server_received_at: '2026-12-02T20:00:01Z',
        monotonic_offset_ms: 1000,
        source_mode: 'manual_entry',
        event_type: 'manual_recorded',
        payload_sha256: null,
        state: 'accepted',
        payload: {},
        created_at: '2026-12-02T20:00:01Z',
      },
      artifact: null,
      observation: obs,
      deduplicated: false,
      missing_seqs: [],
      queued_job_id: null,
    });
    expect(ingestRes.observation?.id).toBe(uuid);

    const manifest = SemanticManifestSchema.parse({
      surface: 'base44_app',
      org_id: uuid,
      site_id: uuid,
      session_status: 'active',
      missing_seqs: [],
      observations: [
        {
          field_name: 'net_weight',
          observation_type: 'scale_weight',
          status: 'proposed',
          raw_value: '260',
          raw_unit: 'lb',
          normalized_value: '117.9340162',
          normalized_unit: 'kg',
          weight_kind: 'net',
          proposed_by_source: 'deterministic_ocr',
        },
      ],
      capabilities: {
        can_capture: true,
        can_confirm: true,
        can_view_financials: false,
      },
    });
    expect(manifest.surface).toBe('base44_app');

    // Account-level ContractRule (site_id = null)
    const acctRule = ContractRuleSchema.parse({
      id: uuid,
      org_id: uuid,
      site_id: null,
      contract_code: 'ACCT-2026',
      revision: 1,
      rule_id: 'FIXED_1',
      rule_type: 'fixed_fee',
      page_number: 2,
      clause_text: 'Monthly service fee $100.00',
      typed_rule: { unit_rate_minor: 10000 },
      unit: 'USD/month',
      priority: 100,
      precedence_tier: 20,
      vendor_account_number: 'ACC-999',
      effective_from: '2026-01-01',
      effective_to: null,
      status: 'approved',
      citation: 'ACCT-2026 p.2',
      approved_by: uuid,
      approved_at: '2026-01-01T00:00:00Z',
      created_at: '2026-01-01T00:00:00Z',
    });
    expect(acctRule.site_id).toBeNull();

    expect(
      CreateContractReviewRequestSchema.parse({
        object_id: uuid,
        site_id: null,
        vendor_name: 'Recology SF',
        vendor_account_number: 'ACC-999',
        contract_code: 'ACCT-2026',
        precedence_tier: 20,
        effective_from: '2026-01-01',
      }).precedence_tier
    ).toBe(20);

    expect(
      ContractReviewDtoSchema.parse({
        id: uuid,
        org_id: uuid,
        site_id: uuid,
        object_id: uuid,
        vendor_name: 'Recology SF',
        vendor_account_number: 'ACC-999',
        contract_code: 'SITE-2026',
        currency: 'USD',
        precedence_tier: 10,
        effective_from: '2026-01-01',
        effective_to: null,
        status: 'draft',
        proposed_clauses: [],
        reviewer_notes: null,
        expected_version: 1,
        created_by: uuid,
        published_by: null,
        published_at: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      }).status
    ).toBe('draft');

    // RSCO nullable observed_contamination_pct + measurement_source
    const unmeasuredCheck = RscoContaminationCheckSchema.parse({
      stream: 'compost',
      observed_contamination_pct: null,
      measurement_source: 'unmeasured_visual_only',
      threshold_pct: 5,
      exceeds_threshold: true,
      prohibited_materials_detected: ['glass_in_compost'],
    });
    expect(unmeasuredCheck.observed_contamination_pct).toBeNull();

    expect(
      CreateRscoMeasuredSampleRequestSchema.parse({
        stream: 'compost',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        sample_method: 'volumetric_audit',
        sample_unit: 'L',
        measured_numerator: 5,
        measured_denominator: 100,
      }).audit_level
    ).toBe('self_assessment');

    expect(
      CloseCorrectiveActionRequestSchema.parse({
        followup_photo_id: uuid,
        closure_notes: 'Glass removed and staff briefed.',
      }).verify
    ).toBe(false);

    expect(
      MassDiversionSummarySchema.parse({
        recycled_kg: 900,
        composted_kg: 0,
        disposed_kg: 600,
        total_kg: 1500,
        observed_kg: 1500,
        documented_kg: 1500,
        valid_kg: 1500,
        duplicate_kg: 200,
        estimated_kg: 0,
        verified_destination_kg: 1000,
        pending_destination_kg: 500,
        coverage_pct: 66.6667,
        verified_destination_diversion_pct: 90,
        raw_diversion_pct: 60,
        certified_diversion_pct: null,
        coverage: {
          total_transfers: 3,
          deduplicated_transfers: 2,
          duplicate_count_excluded: 1,
          verified_destination_count: 1,
          unverified_destination_count: 1,
          coverage_complete: false,
          missing_evidence_reasons: ['UNVERIFIED_DESTINATION:WT-2'],
        },
      }).verified_destination_kg
    ).toBe(1000);

    expect(
      Sb253Category5SummarySchema.parse({
        reporting_role: 'obligated_entity',
        total_kg_co2e: 60,
        verified_treatment_kg: 2000,
        pending_treatment_kg: 500,
        coverage_pct: 80,
        pending_transfers: [
          {
            ticket_number: 'WT-PENDING',
            material_code: 'MIXED_RECYCLING',
            mass_tonnes: 0.5,
            reason: 'PENDING_VERIFIED_TREATMENT',
          },
        ],
        contains_synthetic_factors: true,
        official_export_blocked: true,
        block_reason: 'SYNTHETIC_EMISSION_FACTOR_BLOCKED_FOR_OFFICIAL_EXPORT',
        line_emissions: [],
      }).pending_treatment_kg
    ).toBe(500);

    expect(
      CreateDepositClaimRequestSchema.parse({
        site_id: uuid,
        claim_code: 'DEP-2026-10',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        eligible_mass_kg: 500,
        potential_amount_minor: 5000,
      }).claim_code
    ).toBe('DEP-2026-10');

    // M1: WeightTicketSchema requires_destination_evidence_review + VerifyTicketDestinationRequestSchema + DepositBondPayment/Claim DTOs
    const ticketWithReview = WeightTicketSchema.parse({
      id: uuid,
      org_id: uuid,
      site_id: uuid,
      ticket_number: 'WT-HIST-1',
      hauler_name: 'Recology SF',
      material_code: 'CARDBOARD_OCC',
      stream: 'recycling',
      raw_weight: 260,
      raw_unit: 'lb',
      normalized_kg: 117.9340162,
      destination_facility: 'Pier 96 MRF',
      destination_verified: true,
      destination_evidence_object_id: null,
      requires_destination_evidence_review: true,
      allocation_method: 'measured',
      transfer_date: '2026-10-15',
      manifest_ref: null,
      object_id: null,
      dedupe_fingerprint: digest,
      created_at: '2026-10-15T12:00:00Z',
    });
    expect(ticketWithReview.requires_destination_evidence_review).toBe(true);

    const verifyReq = VerifyTicketDestinationRequestSchema.parse({
      verified_destination: 'Pier 96 MRF',
      verified_treatment: 'recycling_mrf',
      destination_verified_ref: 'RCPT-96-01',
      destination_evidence_object_id: uuid,
    });
    expect(verifyReq.destination_evidence_object_id).toBe(uuid);
    expect(verifyReq.reason).toBe('Destination verified against receiving facility receipt');

    const depositReqWithTickets = CreateDepositClaimRequestSchema.parse({
      site_id: uuid,
      claim_code: 'DEP-2026-11',
      period_start: '2026-10-01',
      period_end: '2026-10-31',
      potential_amount_minor: 25000,
      ticket_ids: [uuid],
    });
    expect(depositReqWithTickets.eligible_mass_kg).toBe(0);
    expect(depositReqWithTickets.ticket_ids).toEqual([uuid]);

    const paymentDto = DepositBondPaymentDtoSchema.parse({
      id: uuid,
      org_id: uuid,
      claim_id: uuid,
      payment_proof_object_id: uuid,
      payment_proof_ref: 'ACH-2026-01',
      idempotency_key: 'idem-dep-1',
      received_amount_minor: 15000,
      created_by: uuid,
      created_at: '2026-10-31T12:00:00Z',
    });
    expect(paymentDto.received_amount_minor).toBe(15000);

    const claimDto = DepositBondClaimDtoSchema.parse({
      id: uuid,
      org_id: uuid,
      site_id: uuid,
      claim_code: 'DEP-2026-11',
      period_start: '2026-10-01',
      period_end: '2026-10-31',
      eligible_mass_kg: 117.934,
      potential_amount_minor: 25000,
      readiness_status: 'partially_recovered',
      received_amount_minor: 15000,
      payment_proof_object_id: uuid,
      payment_proof_ref: 'ACH-2026-01',
      payments: [paymentDto],
      created_at: '2026-10-31T10:00:00Z',
      updated_at: '2026-10-31T12:00:00Z',
    });
    expect(claimDto.linked_ticket_ids).toEqual([]);
    expect(claimDto.verified_eligible_mass_kg).toBe(0);
    expect(claimDto.lacks_verified_ticket_evidence).toBe(false);

    const reconcileRes = ReconcileDepositPaymentResponseSchema.parse({
      claim: claimDto,
      payment: paymentDto,
      idempotent_replay: false,
      surplus_minor: 0,
    });
    expect(reconcileRes.idempotent_replay).toBe(false);
    expect(reconcileRes.surplus_minor).toBe(0);

    expect(
      ProviderRunDtoSchema.parse({
        id: uuid,
        org_id: null,
        run_profile: 'synthetic_replay',
        provider_type: 'bedrock',
        model_or_actor_id: 'us.amazon.nova-lite-v1:0',
        replay_key: 'rk-1',
        is_replay: true,
        status: 'replay_hit',
        latency_ms: 12,
        tokens_in: 120,
        tokens_out: 45,
        cost_usd: 0,
        rejected_fields: [],
        request_digest: digest,
        response_digest: digest,
        replay_payload_ref: 'fixtures/synthetic/replay/bedrock-1.json',
        created_at: '2026-12-02T20:00:00Z',
      }).is_replay
    ).toBe(true);
  });
});
