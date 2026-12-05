import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { handleAuditsRequest } from '../functions/vw-audits/handler.ts';
import { handleAuthHealthRequest } from '../functions/vw-auth-health/handler.ts';
import { handleContractsRequest } from '../functions/vw-contracts/handler.ts';
import { handleDisputesRequest } from '../functions/vw-disputes/handler.ts';
import { handleEvidenceRequest } from '../functions/vw-evidence/handler.ts';
import { handleFieldSessionsRequest } from '../functions/vw-field-sessions/handler.ts';
import { handleOpsAgentsRequest } from '../functions/vw-ops-agents/handler.ts';
import { handleReportsTariffsRequest } from '../functions/vw-reports-tariffs/handler.ts';
import { handleRscoDepositsRequest } from '../functions/vw-rsco-deposits/handler.ts';
import { handleUploadsRequest } from '../functions/vw-uploads/handler.ts';
import { handleWorkerDispatchRequest } from '../functions/vw-worker-dispatch/handler.ts';
import {
  AuditDetailResponseSchema,
  AuthMeResponseSchema,
  computePackageDigest,
  ConfirmFieldObservationResponseSchema,
  FieldSessionDetailResponseSchema,
  FinalizeFieldSessionResponseSchema,
  IngestCaptureEventResponseSchema,
  RecordCreditResponseSchema,
  RscoSiteSummaryResponseSchema,
  TariffSyncResponseSchema,
} from '../shared/contracts/index.ts';
import { todayLocalDate } from '../shared/dto.ts';
import {
  createMockBase44Client,
  installMockPrivateFetch,
  makeJsonReq,
  makeMultipartReq,
  type MockBase44Harness,
} from './mockBase44Client.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const ORG_SOMA = '00000000-0000-4000-8000-000000000101';
const ORG_BAYVIEW = '00000000-0000-4000-8000-000000000102';
const SITE_SOMA_MAIN = '00000000-0000-4000-8000-000000000201';
const SITE_SOMA_ANNEX = '00000000-0000-4000-8000-000000000202';
const SITE_BAYVIEW_1 = '00000000-0000-4000-8000-000000000203';

const USERS = {
  admin: { id: '00000000-0000-4000-8000-000000000001', email: 'soma.admin@veriwaste.local', full_name: 'SoMa Admin', role: 'admin' },
  cfo: { id: '00000000-0000-4000-8000-000000000002', email: 'soma.cfo@veriwaste.local', full_name: 'SoMa CFO', role: 'user' },
  ops: { id: '00000000-0000-4000-8000-000000000003', email: 'soma.ops@veriwaste.local', full_name: 'SoMa Ops', role: 'user' },
  zwf: { id: '00000000-0000-4000-8000-000000000004', email: 'soma.zwf@veriwaste.local', full_name: 'SoMa ZWF', role: 'user' },
  bayviewCfo: { id: '00000000-0000-4000-8000-000000000005', email: 'bayview.cfo@veriwaste.local', full_name: 'BayView CFO', role: 'user' },
  inactive: { id: '00000000-0000-4000-8000-000000000006', email: 'revoked.ops@veriwaste.local', full_name: 'Revoked User', role: 'user' },
  unregistered: { id: '00000000-0000-4000-8000-000000000007', email: 'stranger@veriwaste.local', full_name: 'Stranger', role: 'user' },
};

function buildSeededHarness(): MockBase44Harness {
  const h = createMockBase44Client(USERS.admin);

  h.store('Organization').seed([
    {
      vw_id: ORG_SOMA,
      slug: 'org_soma',
      name: 'SoMa Food Court (Synthetic)',
      currency: 'USD',
      timezone: 'America/Los_Angeles',
      retention_days: 2555,
      is_synthetic: true,
      outbound_policy: {
        allowed_channels: ['local_mailbox', 'manual_export', 'voice_sim'],
        allowed_recipient_domains: ['recology.example', 'veriwaste.local'],
        require_cfo_approval: true,
        voice_enabled: false,
        recording_blocked: true,
      },
    },
    {
      vw_id: ORG_BAYVIEW,
      slug: 'org_bayview',
      name: 'BayView Campus (Synthetic)',
      currency: 'USD',
      timezone: 'America/Los_Angeles',
      retention_days: 2555,
      is_synthetic: true,
      outbound_policy: {
        allowed_channels: ['local_mailbox', 'manual_export', 'voice_sim'],
        allowed_recipient_domains: ['recology.example', 'veriwaste.local'],
        require_cfo_approval: true,
        voice_enabled: false,
        recording_blocked: true,
      },
    },
  ]);

  // Note: 75% diversion (recycling=30, compost=15, trash=15 => 45/60 = 0.75) for VW-FIN-01 & VW-CIERRE-FIN-01
  h.store('Site').seed([
    {
      vw_id: SITE_SOMA_MAIN,
      org_id: ORG_SOMA,
      vendor_account_number: 'REC-SOMA-001',
      vendor_name: 'Recology SF',
      name: 'SoMa Main Plaza',
      address_line1: '450 Howard St',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94105',
      customer_class: 'commercial',
      has_compactor: false,
      qr_token: 'QR-SOMA-MAIN',
      bins_config: [
        { bin_id: 'BIN-T1', stream: 'trash', bin_count: 1, bin_capacity_cy: 3, pickups_per_week: 5, has_compactor: false, location_type: 'exterior', distance_ft: 80, elevation_ft: 0, gate_id: 'G-MAIN', shared_gate_bin_count: 1 },
        { bin_id: 'BIN-R1', stream: 'recycling', bin_count: 3, bin_capacity_cy: 5, pickups_per_week: 2, has_compactor: false, location_type: 'exterior', distance_ft: 80, elevation_ft: 0, gate_id: null, shared_gate_bin_count: null },
        { bin_id: 'BIN-C1', stream: 'compost', bin_count: 1, bin_capacity_cy: 3, pickups_per_week: 5, has_compactor: false, location_type: 'exterior', distance_ft: 80, elevation_ft: 0, gate_id: null, shared_gate_bin_count: null },
      ],
      service_config: {
        weekend_service: false,
        excess_cardboard_basis: 'exact_prorate',
        service_days: ['Mon', 'Wed', 'Fri'],
        evergreen_notice_days: 60,
        renewal_effective_date: null,
        credit_window_days: 30,
        proration_weight: 1,
      },
      effective_from: '2026-01-01',
      effective_to: null,
      timezone: 'America/Los_Angeles',
    },
    {
      vw_id: SITE_SOMA_ANNEX,
      org_id: ORG_SOMA,
      vendor_account_number: 'REC-SOMA-002',
      vendor_name: 'Recology SF',
      name: 'SoMa Annex',
      address_line1: '460 Howard St',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94105',
      customer_class: 'commercial',
      has_compactor: false,
      bins_config: [
        { bin_id: 'BIN-T2', stream: 'trash', bin_count: 1, bin_capacity_cy: 4, pickups_per_week: 2, has_compactor: false, location_type: 'exterior', distance_ft: 40, elevation_ft: 0, gate_id: null, shared_gate_bin_count: null },
      ],
      service_config: {
        weekend_service: false,
        excess_cardboard_basis: null,
        service_days: ['Tue'],
        evergreen_notice_days: 60,
        renewal_effective_date: null,
        credit_window_days: 30,
        proration_weight: 1,
      },
      effective_from: '2026-01-01',
      effective_to: null,
      timezone: 'America/Los_Angeles',
    },
    {
      vw_id: SITE_BAYVIEW_1,
      org_id: ORG_BAYVIEW,
      vendor_account_number: 'REC-BV-001',
      vendor_name: 'Recology SF',
      name: 'BayView Building 1',
      address_line1: '1000 Bay St',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94124',
      customer_class: 'commercial',
      has_compactor: true,
      bins_config: [
        { bin_id: 'BV-T1', stream: 'trash', bin_count: 2, bin_capacity_cy: 4, pickups_per_week: 3, has_compactor: true, location_type: 'exterior', distance_ft: 50, elevation_ft: 0, gate_id: null, shared_gate_bin_count: null },
      ],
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
      timezone: 'America/Los_Angeles',
    },
  ]);

  h.store('VendorMaster').seed([
    {
      vw_id: '00000000-0000-4000-8000-000000000301',
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      vendor_name: 'Recology SF',
      vendor_account_number: 'REC-SOMA-001',
      remit_to_name: 'Recology San Francisco',
      remit_to_address: 'PO Box 7000, San Francisco, CA 94120',
      bank_routing_last4: '4321',
      bank_account_fingerprint: 'fp_recology_sf_auth_2026',
      approved_recipients: ['billing@recology.example', 'disputes@veriwaste.local'],
      status: 'active',
    },
  ]);

  h.store('UserAccessProfile').seed([
    {
      vw_id: '00000000-0000-4000-8000-000000000901',
      vw_user_id: USERS.admin.id,
      email: USERS.admin.email,
      display_name: 'SoMa Admin',
      veriwaste_role: 'admin_smartwaste',
      org_id: ORG_SOMA,
      org_slug: 'org_soma',
      org_name: 'SoMa Food Court (Synthetic)',
      site_ids: [SITE_SOMA_MAIN, SITE_SOMA_ANNEX],
      active: true,
    },
    {
      vw_id: '00000000-0000-4000-8000-000000000902',
      vw_user_id: USERS.cfo.id,
      email: USERS.cfo.email,
      display_name: 'SoMa CFO',
      veriwaste_role: 'client_cfo',
      org_id: ORG_SOMA,
      org_slug: 'org_soma',
      org_name: 'SoMa Food Court (Synthetic)',
      site_ids: [SITE_SOMA_MAIN, SITE_SOMA_ANNEX],
      active: true,
    },
    {
      vw_id: '00000000-0000-4000-8000-000000000903',
      vw_user_id: USERS.ops.id,
      email: USERS.ops.email,
      display_name: 'SoMa Ops',
      veriwaste_role: 'site_ops',
      org_id: ORG_SOMA,
      org_slug: 'org_soma',
      org_name: 'SoMa Food Court (Synthetic)',
      site_ids: [SITE_SOMA_MAIN],
      active: true,
    },
    {
      vw_id: '00000000-0000-4000-8000-000000000904',
      vw_user_id: USERS.zwf.id,
      email: USERS.zwf.email,
      display_name: 'SoMa ZWF',
      veriwaste_role: 'zwf_partner',
      org_id: ORG_SOMA,
      org_slug: 'org_soma',
      org_name: 'SoMa Food Court (Synthetic)',
      site_ids: [SITE_SOMA_MAIN],
      active: true,
    },
    {
      vw_id: '00000000-0000-4000-8000-000000000905',
      vw_user_id: USERS.bayviewCfo.id,
      email: USERS.bayviewCfo.email,
      display_name: 'BayView CFO',
      veriwaste_role: 'client_cfo',
      org_id: ORG_BAYVIEW,
      org_slug: 'org_bayview',
      org_name: 'BayView Campus (Synthetic)',
      site_ids: [SITE_BAYVIEW_1],
      active: true,
    },
    {
      vw_id: '00000000-0000-4000-8000-000000000906',
      vw_user_id: USERS.inactive.id,
      email: USERS.inactive.email,
      display_name: 'Revoked User',
      veriwaste_role: 'site_ops',
      org_id: ORG_SOMA,
      org_slug: 'org_soma',
      org_name: 'SoMa Food Court (Synthetic)',
      site_ids: [SITE_SOMA_MAIN],
      active: false,
    },
  ]);

  h.store('MunicipalTariffSnapshot').seed([
    {
      vw_id: '00000000-0000-4000-8000-000000000401',
      org_id: ORG_SOMA,
      source_id: 'src-recology-sf',
      jurisdiction: 'san_francisco_ca',
      source_url: 'https://www.recology.com/recology-san-francisco/rates/',
      customer_class: 'commercial',
      fetched_at: '2026-10-01T00:00:00Z',
      effective_from: '2026-01-01',
      effective_to: null,
      raw_object_sha256: 'a'.repeat(64),
      parser_version: 'recology-sf-v1',
      parsed_rules: { fixed_fee_minor: 10000 },
      raw_content_ref: 'archived-recology-2026',
      is_live: false,
      is_replay: true,
      status: 'approved',
    },
  ]);

  h.store('EmissionFactor').seed([
    {
      vw_id: '11111111-1111-4111-8111-111111111001',
      org_id: null,
      material_code: 'MIXED_RECYCLING',
      treatment: 'recycling_mrf',
      factor_kgco2e_per_tonne: 30,
      unit: 'kgCO2e/t',
      source_name: 'VeriWaste Synthetic Test Factor (DEMO ONLY)',
      source_year: 2026,
      is_synthetic: true,
      effective_from: '2026-01-01',
      effective_to: null,
    },
    {
      vw_id: '11111111-1111-4111-8111-111111111002',
      org_id: null,
      material_code: 'ORGANIC_FOOD',
      treatment: 'compost',
      factor_kgco2e_per_tonne: 42,
      unit: 'kgCO2e/t',
      source_name: 'VeriWaste Synthetic Test Factor (DEMO ONLY)',
      source_year: 2026,
      is_synthetic: true,
      effective_from: '2026-01-01',
      effective_to: null,
    },
    {
      vw_id: '11111111-1111-4111-8111-111111111003',
      org_id: null,
      material_code: 'MSW',
      treatment: 'landfill',
      factor_kgco2e_per_tonne: 520,
      unit: 'kgCO2e/t',
      source_name: 'VeriWaste Synthetic Test Factor (DEMO ONLY)',
      source_year: 2026,
      is_synthetic: true,
      effective_from: '2026-01-01',
      effective_to: null,
    },
  ]);

  return h;
}

describe('Base44 Backend Handler Invariants & Platform-Gap Suite (M4)', () => {
  let harness: MockBase44Harness;
  let restoreFetch: () => void;

  beforeEach(() => {
    harness = buildSeededHarness();
    restoreFetch = installMockPrivateFetch(harness);
  });

  afterEach(() => {
    restoreFetch();
  });

  it('enforces fail-closed auth, 4-role RBAC, and org/site isolation across handlers', async () => {
    // Unauthenticated -> 401 VW_UNAUTHENTICATED on me, health_live still returns 200
    harness.setCurrentUser(null);
    const liveRes = await handleAuthHealthRequest(makeJsonReq({ action: 'health_live' }), harness.client);
    expect(liveRes.status).toBe(200);
    const unauthMe = await handleAuthHealthRequest(makeJsonReq({ action: 'me' }), harness.client);
    expect(unauthMe.status).toBe(401);
    expect((await unauthMe.json()).error.code).toBe('VW_UNAUTHENTICATED');

    // Missing UserAccessProfile for non-admin -> 403 VW_FORBIDDEN
    harness.setCurrentUser(USERS.unregistered);
    const missingProf = await handleAuthHealthRequest(makeJsonReq({ action: 'me' }), harness.client);
    expect(missingProf.status).toBe(403);
    expect((await missingProf.json()).error.code).toBe('VW_FORBIDDEN');

    // Inactive UserAccessProfile -> 403 VW_FORBIDDEN
    harness.setCurrentUser(USERS.inactive);
    const inactiveProf = await handleAuthHealthRequest(makeJsonReq({ action: 'me' }), harness.client);
    expect(inactiveProf.status).toBe(403);
    expect((await inactiveProf.json()).error.code).toBe('VW_FORBIDDEN');

    // site_ops: restricted to assigned site (SITE_SOMA_MAIN only), denied financials, deposits, reports, tariffs, traces, factory
    harness.setCurrentUser(USERS.ops);
    const opsMeRes = await handleAuthHealthRequest(makeJsonReq({ action: 'me' }), harness.client);
    expect(opsMeRes.status).toBe(200);
    const opsMe = AuthMeResponseSchema.parse(await opsMeRes.json());
    expect(opsMe.role).toBe('site_ops');
    expect(opsMe.site_ids).toEqual([SITE_SOMA_MAIN]);

    const opsSitesRes = await handleAuthHealthRequest(makeJsonReq({ action: 'list_sites' }), harness.client);
    expect(opsSitesRes.status).toBe(200);
    const opsSites = (await opsSitesRes.json()).sites as Array<{ id: string }>;
    expect(opsSites.map((s) => s.id)).toEqual([SITE_SOMA_MAIN]);

    // site_ops CANNOT list, create, or reconcile deposit claims -> 403 VW_FORBIDDEN
    const opsListDep = await handleRscoDepositsRequest(
      makeJsonReq({ action: 'list_deposit_claims', site_id: SITE_SOMA_MAIN }),
      harness.client
    );
    expect(opsListDep.status).toBe(403);
    expect((await opsListDep.json()).error.code).toBe('VW_FORBIDDEN');

    const opsContracts = await handleContractsRequest(makeJsonReq({ action: 'list_reviews' }), harness.client);
    expect(opsContracts.status).toBe(403);
    expect((await opsContracts.json()).error.code).toBe('VW_FORBIDDEN');

    const opsAudits = await handleAuditsRequest(makeJsonReq({ action: 'list_audits' }), harness.client);
    expect(opsAudits.status).toBe(403);

    const opsDispute = await handleDisputesRequest(
      makeJsonReq({ action: 'create_dispute', audit_id: '00000000-0000-4000-8000-000000000777', finding_ids: [] }),
      harness.client
    );
    expect(opsDispute.status).toBe(403);

    // site_ops CANNOT create or reconcile deposits -> 403 VW_FORBIDDEN
    const opsCreateDep = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_deposit_claim',
        site_id: SITE_SOMA_MAIN,
        claim_code: 'DEP-OPS',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        potential_amount_minor: 10000,
      }),
      harness.client
    );
    expect(opsCreateDep.status).toBe(403);
    expect((await opsCreateDep.json()).error.code).toBe('VW_FORBIDDEN');

    const opsRecDep = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'reconcile_deposit_payment',
        claim_id: '00000000-0000-4000-8000-000000000888',
        received_amount_minor: 5000,
        payment_proof_object_id: '00000000-0000-4000-8000-000000000889',
        payment_proof_ref: 'REF-1',
      }),
      harness.client
    );
    expect(opsRecDep.status).toBe(403);

    // site_ops CANNOT export reports or view traces/factory
    const opsReport = await handleReportsTariffsRequest(
      makeJsonReq({
        action: 'create_report',
        site_id: SITE_SOMA_MAIN,
        framework: 'TRUE_V2',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
      }),
      harness.client
    );
    expect(opsReport.status).toBe(403);

    const opsTraces = await handleOpsAgentsRequest(makeJsonReq({ action: 'list_traces' }), harness.client);
    expect(opsTraces.status).toBe(403);

    const opsFactory = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'list_factory_templates' }),
      harness.client
    );
    expect(opsFactory.status).toBe(403);

    // site_ops cross-site denial on RSCO / FieldSession
    const opsCrossSite = await handleRscoDepositsRequest(
      makeJsonReq({ action: 'get_rsco_summary', site_id: SITE_SOMA_ANNEX }),
      harness.client
    );
    expect(opsCrossSite.status).toBe(403);
    expect((await opsCrossSite.json()).error.code).toBe('VW_FORBIDDEN');

    const opsCrossSess = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'create_session',
        site_id: SITE_SOMA_ANNEX,
        client_session_key: 'ops-cross-site',
        device_started_at: '2026-10-15T12:00:00Z',
      }),
      harness.client
    );
    expect(opsCrossSess.status).toBe(403);
    expect((await opsCrossSess.json()).error.code).toBe('VW_FORBIDDEN');

    // client_cfo: can view financials/traces/factory/reports/deposits, CANNOT capture field sessions or manage tariffs/replay/promote
    harness.setCurrentUser(USERS.cfo);
    const cfoField = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'create_session',
        site_id: SITE_SOMA_MAIN,
        client_session_key: 'cfo-denied',
        device_started_at: '2026-10-15T12:00:00Z',
      }),
      harness.client
    );
    expect(cfoField.status).toBe(403);

    const cfoSyncTariff = await handleReportsTariffsRequest(
      makeJsonReq({ action: 'sync_tariffs' }),
      harness.client
    );
    expect(cfoSyncTariff.status).toBe(403);

    const cfoReplay = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'replay_trace', trace_id: '00000000-0000-4000-8000-000000000999' }),
      harness.client
    );
    expect(cfoReplay.status).toBe(403);

    const cfoPromote = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'promote_factory_template',
        template_name: 'invoice_extractor',
        version: '1.0.0',
        target_status: 'active',
        reason: 'test',
      }),
      harness.client
    );
    expect(cfoPromote.status).toBe(403);

    // zwf_partner: can export reports and create deposit claims on assigned site, denied cross-site & denied financials
    harness.setCurrentUser(USERS.zwf);
    const zwfCrossReport = await handleReportsTariffsRequest(
      makeJsonReq({
        action: 'create_report',
        site_id: SITE_SOMA_ANNEX,
        framework: 'SB_253_CAT5',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
      }),
      harness.client
    );
    expect(zwfCrossReport.status).toBe(403);

    const zwfOwnReport = await handleReportsTariffsRequest(
      makeJsonReq({
        action: 'create_report',
        site_id: SITE_SOMA_MAIN,
        framework: 'SB_253_CAT5',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
      }),
      harness.client
    );
    expect(zwfOwnReport.status).toBe(201);

    // Cross-org isolation: BayView CFO cannot see SoMa sites or audits
    harness.setCurrentUser(USERS.bayviewCfo);
    const bvSitesRes = await handleAuthHealthRequest(makeJsonReq({ action: 'list_sites' }), harness.client);
    const bvSites = (await bvSitesRes.json()).sites as Array<{ id: string }>;
    expect(bvSites.map((s) => s.id)).toEqual([SITE_BAYVIEW_1]);

    const bvSomaAudit = await handleAuditsRequest(
      makeJsonReq({ action: 'create_audit', site_id: SITE_SOMA_MAIN, object_id: '00000000-0000-4000-8000-000000000999' }),
      harness.client
    );
    expect(bvSomaAudit.status).toBe(404);
    expect((await bvSomaAudit.json()).error.code).toBe('VW_NOT_FOUND');
  });

  it('enforces private storage upload, EXIF/GPS stripping, staged grants, idempotency, and signed URLs', async () => {
    harness.setCurrentUser(USERS.ops);
    const imgBytes = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/photos/01_soma_recycling_pre_good.jpg'))
    );
    const imgFile = new File([imgBytes], 'bin_pre.jpg', { type: 'image/jpeg' });

    // Direct upload
    const upRes = await handleUploadsRequest(
      makeMultipartReq(
        {
          action: 'upload_direct',
          site_id: SITE_SOMA_MAIN,
          purpose: 'bin_photo',
          idempotency_key: 'idem-photo-1',
        },
        imgFile
      ),
      harness.client
    );
    expect(upRes.status).toBe(201);
    const upJson = await upRes.json();
    expect(upJson.mime_type).toBe('image/jpeg');
    expect(upJson.sha256).toHaveLength(64);
    expect(upJson.byte_size).toBe(imgBytes.byteLength);

    // Verify StoredObject has private file_uri, sanitized_file_uri, gps_precision='stripped'
    const stored = await harness.store('StoredObject').filter({ vw_id: upJson.object_id });
    expect(stored[0]?.file_uri).toMatch(/^base44-private:\/\//);
    expect(stored[0]?.sanitized_file_uri).toMatch(/^base44-private:\/\//);
    expect(stored[0]?.gps_precision).toBe('stripped');

    // Replay same idempotency_key + bytes -> 201 cached replay, different bytes -> 409 VW_IDEMPOTENCY_CONFLICT
    const replayRes = await handleUploadsRequest(
      makeMultipartReq(
        {
          action: 'upload_direct',
          site_id: SITE_SOMA_MAIN,
          purpose: 'bin_photo',
          idempotency_key: 'idem-photo-1',
        },
        imgFile
      ),
      harness.client
    );
    expect(replayRes.status).toBe(201);
    expect((await replayRes.json()).object_id).toBe(upJson.object_id);

    const pngBytes = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/photos/03_soma_compost_glass_contam.png'))
    );
    const conflictRes = await handleUploadsRequest(
      makeMultipartReq(
        {
          action: 'upload_direct',
          site_id: SITE_SOMA_MAIN,
          purpose: 'bin_photo',
          idempotency_key: 'idem-photo-1',
        },
        new File([pngBytes], 'other.png', { type: 'image/png' })
      ),
      harness.client
    );
    expect(conflictRes.status).toBe(409);
    expect((await conflictRes.json()).error.code).toBe('VW_IDEMPOTENCY_CONFLICT');

    // Signed URL check
    const signedRes = await handleUploadsRequest(
      makeJsonReq({ action: 'get_signed_url', object_id: upJson.object_id, sanitized: true }),
      harness.client
    );
    expect(signedRes.status).toBe(200);
    const signedJson = await signedRes.json();
    expect(signedJson.signed_url).toContain(harness.signedUrlPrefix);
    expect(signedJson.expires_in).toBe(300);

    // site_ops cannot upload financial invoice_pdf -> 403 VW_FORBIDDEN
    const pdfBytes = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/invoices/val/23_cierre_fin01_format_d.pdf'))
    );
    const opsPdfRes = await handleUploadsRequest(
      makeMultipartReq(
        {
          action: 'upload_direct',
          site_id: SITE_SOMA_MAIN,
          purpose: 'invoice_pdf',
          idempotency_key: 'idem-ops-pdf',
        },
        new File([pdfBytes], 'inv.pdf', { type: 'application/pdf' })
      ),
      harness.client
    );
    expect(opsPdfRes.status).toBe(403);

    // Staged grant + upload_staged
    const pngSha = await (async () => {
      const d = await crypto.subtle.digest('SHA-256', pngBytes);
      return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
    })();
    const grantRes = await handleUploadsRequest(
      makeJsonReq({
        action: 'create_grant',
        site_id: SITE_SOMA_MAIN,
        purpose: 'scale_photo',
        filename: 'scale.png',
        mime_type: 'image/png',
        expected_byte_size: pngBytes.byteLength,
        expected_sha256: pngSha,
      }),
      harness.client
    );
    expect(grantRes.status).toBe(201);
    const grantJson = await grantRes.json();

    const stagedRes = await handleUploadsRequest(
      makeMultipartReq(
        {
          action: 'upload_staged',
          upload_token: grantJson.upload_token,
          idempotency_key: 'staged-1',
        },
        new File([pngBytes], 'scale.png', { type: 'image/png' })
      ),
      harness.client
    );
    expect(stagedRes.status).toBe(201);
    expect((await stagedRes.json()).object_id).toBe(grantJson.object_id);
  });

  it('executes full VW-CIERRE-FIN-01 & VW-FIN-01 lifecycle, redacted view, disputes, credits, sandbox block, revalidation & worker dispatch', async () => {
    harness.setCurrentUser(USERS.admin);

    // 1. Upload 2-page contract PDF + invoice PDF
    const contractPdf = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/contracts/cierre_fin_01_contract_clauses.pdf'))
    );
    const invoicePdf = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/invoices/val/23_cierre_fin01_format_d.pdf'))
    );

    const upContract = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'contract_pdf', idempotency_key: 'c-pdf-1' },
          new File([contractPdf], 'cierre_contract.pdf', { type: 'application/pdf' })
        ),
        harness.client
      )
    ).json();

    const upInvoice = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'invoice_pdf', idempotency_key: 'i-pdf-1' },
          new File([invoicePdf], 'cierre_inv.pdf', { type: 'application/pdf' })
        ),
        harness.client
      )
    ).json();

    // Purpose guard: contract_pdf rejected for create_audit -> 400 VW_VALIDATION_ERROR
    const badAuditRes = await handleAuditsRequest(
      makeJsonReq({ action: 'create_audit', site_id: SITE_SOMA_MAIN, object_id: upContract.object_id }),
      harness.client
    );
    expect(badAuditRes.status).toBe(400);
    expect((await badAuditRes.json()).error.code).toBe('VW_VALIDATION_ERROR');

    // 2. Create & publish ContractReview (citing Page 2 §4.1 for VW-CIERRE-FIN-01)
    const revCreateRes = await handleContractsRequest(
      makeJsonReq({
        action: 'create_review',
        object_id: upContract.object_id,
        site_id: SITE_SOMA_MAIN,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        contract_code: 'CIERRE-2026',
        currency: 'USD',
        precedence_tier: 10,
        effective_from: '2026-01-01',
        effective_to: '2026-12-31',
      }),
      harness.client
    );
    expect(revCreateRes.status).toBe(201);
    const review = await revCreateRes.json();
    expect(review.proposed_clauses.some((c: { page_number: number }) => c.page_number === 2)).toBe(true);

    // Update clauses with explicit VW-FIN-01 / VW-CIERRE-FIN-01 diversion_discount rule ($1000 volumetric + $100 fixed excluded)
    const updatedClauses = [
      {
        rule_id: 'CIERRE_DIVERSION_4_1',
        rule_type: 'diversion_discount',
        page_number: 2,
        clause_text: 'Section 4.1 Diversion Discount: clamp(d - 0.25, 0, 0.75) on $1000.00 volumetric base; $100.00 fixed excluded.',
        citation: 'Page 2 §4.1',
        unit: 'ratio',
        priority: 100,
        typed_rule: {
          rule_type: 'diversion_discount',
          eligible_volumetric_base_minor: 100000,
          fixed_or_ancillary_minor: 10000,
          include_fixed_in_line: true,
          threshold_ratio: 0.25,
          max_discount_ratio: 0.75,
        },
        approved: true,
      },
    ];

    // Expected version mismatch -> 409 VW_VERSION_CONFLICT
    const badVerRes = await handleContractsRequest(
      makeJsonReq({
        action: 'update_clauses',
        review_id: review.id,
        expected_version: 99,
        proposed_clauses: updatedClauses,
      }),
      harness.client
    );
    expect(badVerRes.status).toBe(409);
    expect((await badVerRes.json()).error.code).toBe('VW_VERSION_CONFLICT');

    const updRevRes = await handleContractsRequest(
      makeJsonReq({
        action: 'update_clauses',
        review_id: review.id,
        expected_version: 1,
        proposed_clauses: updatedClauses,
        reviewer_notes: 'Verified Page 2 §4.1',
      }),
      harness.client
    );
    expect(updRevRes.status).toBe(200);

    const pubRes = await handleContractsRequest(
      makeJsonReq({ action: 'publish_review', review_id: review.id, expected_version: 2 }),
      harness.client
    );
    expect(pubRes.status).toBe(200);
    const pubJson = await pubRes.json();
    expect(pubJson.published_rule_ids).toHaveLength(1);

    // 3. Create Audit (run_inline=true) -> verify VW-CIERRE-FIN-01 oracle
    const auditRes = await handleAuditsRequest(
      makeJsonReq({ action: 'create_audit', site_id: SITE_SOMA_MAIN, object_id: upInvoice.object_id }),
      harness.client
    );
    expect(auditRes.status).toBe(202);
    const auditCreated = await auditRes.json();
    expect(auditCreated.deduplicated).toBe(false);

    // Same SHA-256 on same org+site deduplicates -> 200 deduplicated=true
    const dupAuditRes = await handleAuditsRequest(
      makeJsonReq({ action: 'create_audit', site_id: SITE_SOMA_MAIN, object_id: upInvoice.object_id }),
      harness.client
    );
    expect(dupAuditRes.status).toBe(200);
    expect((await dupAuditRes.json()).deduplicated).toBe(true);

    const detailRes = await handleAuditsRequest(
      makeJsonReq({ action: 'get_audit_detail', audit_id: auditCreated.audit_id }),
      harness.client
    );
    expect(detailRes.status).toBe(200);
    const detail = AuditDetailResponseSchema.parse(await detailRes.json());
    expect(detail.audit.status).toBe('in_review');
    expect(detail.lines).toHaveLength(2);
    expect(detail.lines[0].billed_minor).toBe(70000);
    expect(detail.lines[0].expected_minor).toBe(60000);
    expect(detail.lines[0].delta_minor).toBe(10000);
    expect(detail.lines[0].citations[0].source_type).toBe('contract_rule');
    expect(detail.lines[1].billed_minor).toBe(4500);
    expect(detail.lines[1].abstained).toBe(true);
    expect(detail.lines[1].expected_minor).toBeNull();

    // Redacted AuditOperationalView for site_ops
    harness.setCurrentUser(USERS.ops);
    const opsDetailRes = await handleAuditsRequest(
      makeJsonReq({ action: 'get_audit_detail', audit_id: auditCreated.audit_id }),
      harness.client
    );
    expect(opsDetailRes.status).toBe(200);
    const opsDetail = await opsDetailRes.json();
    expect(opsDetail.financials_redacted).toBe(true);
    expect(opsDetail.lines).toBeUndefined();

    // 4. Create dispute, test sandbox channel blocking, approve, dispatch outbox via worker, record partial $40 credit -> $60 remaining
    harness.setCurrentUser(USERS.cfo);
    const line1Finding = detail.findings.find((f: { line_id: string }) => f.line_id === detail.lines[0].id);
    const line2Finding = detail.findings.find((f: { line_id: string }) => f.line_id === detail.lines[1].id);
    expect(line1Finding.status).toBe('validated');
    expect(line2Finding.status).toBe('abstained');

    // Abstained finding with validated_minor=0 rejected -> 422 VW_EVIDENCE_REQUIRED
    const abstainedDisputeRes = await handleDisputesRequest(
      makeJsonReq({
        action: 'create_dispute',
        audit_id: auditCreated.audit_id,
        finding_ids: [line2Finding.id],
      }),
      harness.client
    );
    expect(abstainedDisputeRes.status).toBe(422);
    expect((await abstainedDisputeRes.json()).error.code).toBe('VW_EVIDENCE_REQUIRED');

    // Sandbox channel block: whatsapp/email blocked in synthetic_local -> 403 VW_CHANNEL_DISABLED
    const blockedChanRes = await handleDisputesRequest(
      makeJsonReq({
        action: 'create_dispute',
        audit_id: auditCreated.audit_id,
        finding_ids: [line1Finding.id],
        recipient_channel: 'whatsapp',
      }),
      harness.client
    );
    expect(blockedChanRes.status).toBe(403);
    expect((await blockedChanRes.json()).error.code).toBe('VW_CHANNEL_DISABLED');

    const disputeRes = await handleDisputesRequest(
      makeJsonReq({
        action: 'create_dispute',
        audit_id: auditCreated.audit_id,
        finding_ids: [line1Finding.id],
        recipient_channel: 'local_mailbox',
        recipient_email: 'billing@recology.example',
      }),
      harness.client
    );
    expect(disputeRes.status).toBe(201);
    const dispute = await disputeRes.json();
    expect(dispute.claimed_minor).toBe(10000);

    // Approve version mismatch -> 409 VW_VERSION_CONFLICT
    const badApproveRes = await handleDisputesRequest(
      makeJsonReq({
        action: 'approve_dispute',
        dispute_id: dispute.id,
        expected_version: 99,
        package_digest: dispute.package_digest,
        recipient_channel: 'local_mailbox',
        recipient_email: 'billing@recology.example',
      }),
      harness.client
    );
    expect(badApproveRes.status).toBe(409);

    const approveRes = await handleDisputesRequest(
      makeJsonReq({
        action: 'approve_dispute',
        dispute_id: dispute.id,
        expected_version: 1,
        package_digest: dispute.package_digest,
        recipient_channel: 'local_mailbox',
        recipient_email: 'billing@recology.example',
      }),
      harness.client
    );
    expect(approveRes.status).toBe(200);
    expect((await approveRes.json()).status).toBe('queued');
    const approvalsAfterApprove = await harness.store('Approval').filter({ dispute_id: dispute.id });
    expect(approvalsAfterApprove).toHaveLength(1);
    expect(approvalsAfterApprove[0]?.status).toBe('active');

    // Worker dispatch fail-closed auth:
    // - site_ops -> 403 VW_FORBIDDEN
    harness.setCurrentUser(USERS.ops);
    const opsWorkerRes = await handleWorkerDispatchRequest(
      makeJsonReq({ action: 'dispatch_outbox' }),
      harness.client,
      { configuredWorkflowSecret: 'top-secret-wf' }
    );
    expect(opsWorkerRes.status).toBe(403);

    // - unauthenticated without secret -> 401 VW_UNAUTHENTICATED
    harness.setCurrentUser(null);
    const unauthWorkerRes = await handleWorkerDispatchRequest(
      makeJsonReq({ action: 'dispatch_outbox' }),
      harness.client,
      { configuredWorkflowSecret: 'top-secret-wf' }
    );
    expect(unauthWorkerRes.status).toBe(401);

    // - valid VW_WORKFLOW_SECRET header -> dispatches outbox to MailboxMessage & transitions DisputeAction -> sent
    const wfDispatchRes = await handleWorkerDispatchRequest(
      makeJsonReq({ action: 'dispatch_outbox' }, { 'x-vw-workflow-secret': 'top-secret-wf' }),
      harness.client,
      { configuredWorkflowSecret: 'top-secret-wf' }
    );
    expect(wfDispatchRes.status).toBe(200);
    const wfDispatchJson = await wfDispatchRes.json();
    expect(wfDispatchJson.dispatched_count).toBe(1);

    harness.setCurrentUser(USERS.cfo);
    const mailboxRes = await handleOpsAgentsRequest(makeJsonReq({ action: 'list_mailbox' }), harness.client);
    const mailboxMsgs = (await mailboxRes.json()).messages;
    expect(mailboxMsgs).toHaveLength(1);
    expect(mailboxMsgs[0].channel_mode).toBe('local_mailbox');

    // Record $40.00 (4000) partial credit -> credited_minor = 4000, remaining = 6000
    const creditRes = await handleDisputesRequest(
      makeJsonReq({
        action: 'record_credit',
        dispute_id: dispute.id,
        proof_ref: 'CREDIT-VOUCHER-01',
        credit_voucher_key: 'voucher-4000',
        amount_minor: 4000,
        allocations: [{ line_id: detail.lines[0].id, amount_minor: 4000 }],
      }),
      harness.client
    );
    expect(creditRes.status).toBe(200);
    const creditJson = RecordCreditResponseSchema.parse(await creditRes.json());
    expect(creditJson.dispute.credited_minor).toBe(4000);
    expect(creditJson.dispute.claimed_minor - creditJson.dispute.credited_minor).toBe(6000);
    expect(creditJson.dispute.status).toBe('credited_partial');

    // Replay same credit_voucher_key -> 200 idempotent_replay=true; different amount -> 409 VW_IDEMPOTENCY_CONFLICT
    const creditReplay = await handleDisputesRequest(
      makeJsonReq({
        action: 'record_credit',
        dispute_id: dispute.id,
        proof_ref: 'CREDIT-VOUCHER-01',
        credit_voucher_key: 'voucher-4000',
        amount_minor: 4000,
        allocations: [{ line_id: detail.lines[0].id, amount_minor: 4000 }],
      }),
      harness.client
    );
    expect(creditReplay.status).toBe(200);
    expect((await creditReplay.json()).idempotent_replay).toBe(true);

    const creditConflict = await handleDisputesRequest(
      makeJsonReq({
        action: 'record_credit',
        dispute_id: dispute.id,
        proof_ref: 'CREDIT-VOUCHER-01',
        credit_voucher_key: 'voucher-4000',
        amount_minor: 5000,
        allocations: [{ line_id: detail.lines[0].id, amount_minor: 5000 }],
      }),
      harness.client
    );
    expect(creditConflict.status).toBe(409);
    expect((await creditConflict.json()).error.code).toBe('VW_IDEMPOTENCY_CONFLICT');

    // 5. Historical Revalidation preserves sent/credited dispute & recalculates non-sent audit
    const secondPdf = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/invoices/dev/01_golden_700_format_a.pdf'))
    );
    const upSecond = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'invoice_pdf', idempotency_key: 'i-pdf-2' },
          new File([secondPdf], 'golden_a.pdf', { type: 'application/pdf' })
        ),
        harness.client
      )
    ).json();
    const audit2 = await (
      await handleAuditsRequest(
        makeJsonReq({ action: 'create_audit', site_id: SITE_SOMA_MAIN, object_id: upSecond.object_id }),
        harness.client
      )
    ).json();

    const revalRes = await handleAuditsRequest(
      makeJsonReq({ action: 'revalidate_historical' }),
      harness.client
    );
    expect(revalRes.status).toBe(200);
    const revalJson = await revalRes.json();
    expect(revalJson.preserved_sent_count).toBe(1);
    expect(revalJson.skipped_audit_ids).toContain(auditCreated.audit_id);
    expect(revalJson.revalidated_audit_ids).toContain(audit2.audit_id);
  });

  it('verifies VW-CAM-01 (260 lb, unitless confirm 400, diverted evidence 422), VW-ZW-01, deposits surplus_minor, and synthetic export block', async () => {
    harness.setCurrentUser(USERS.ops);

    // 1. Upload photo artifact
    const imgBytes = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/photos/01_soma_recycling_pre_good.jpg'))
    );
    const upPhoto = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'scale_photo', idempotency_key: 'cam-photo-1' },
          new File([imgBytes], 'scale.jpg', { type: 'image/jpeg' })
        ),
        harness.client
      )
    ).json();

    // 2. FieldCaptureSession + ingest_event (VW-CAM-01: 260 lb === 117.9340162 kg + unitless -> needs_review)
    const sessRes = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'create_session',
        site_id: SITE_SOMA_MAIN,
        client_session_key: 'cam-01-sess',
        device_started_at: '2026-10-15T12:00:00Z',
        qr_payload: 'QR-SOMA-MAIN',
      }),
      harness.client
    );
    expect(sessRes.status).toBe(201);
    const sess = await sessRes.json();

    const ev260Res = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'ingest_event',
        session_id: sess.id,
        seq: 1,
        idempotency_key: 'ev-260-lb',
        device_timestamp_utc: '2026-10-15T12:01:00Z',
        monotonic_offset_ms: 1000,
        source_mode: 'camera_manual',
        event_type: 'frame_captured',
        artifact: {
          stored_object_id: upPhoto.object_id,
          artifact_kind: 'scale_display',
          source_origin: 'camera',
          sha256: upPhoto.sha256,
          mime_type: upPhoto.mime_type,
          byte_size: upPhoto.byte_size,
        },
        payload: {
          ocr_text: 'NET 260 lb',
        },
      }),
      harness.client
    );
    expect(ev260Res.status).toBe(201);
    const ev260 = IngestCaptureEventResponseSchema.parse(await ev260Res.json());
    expect(ev260.observation?.normalized_value).toBe('117.9340162');
    expect(ev260.observation?.normalized_unit).toBe('kg');
    expect(ev260.observation?.status).toBe('proposed');

    const sessDetailRes = await handleFieldSessionsRequest(
      makeJsonReq({ action: 'get_session', session_id: sess.id }),
      harness.client
    );
    expect(sessDetailRes.status).toBe(200);
    const sessDetail = FieldSessionDetailResponseSchema.parse(await sessDetailRes.json());
    expect(sessDetail.session.id).toBe(sess.id);

    // Confirm a valid observation with destination_evidence_object_id -> ConfirmFieldObservationResponseSchema
    const confirmOkRes = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'confirm_observation',
        observation_id: ev260.observation!.id,
        confirm_action: 'confirm',
        expected_version: 2,
        confirmed_value: '260',
        confirmed_unit: 'lb',
        confirmed_payload: { destination_type: 'landfill', stream: 'trash' },
      }),
      harness.client
    );
    expect(confirmOkRes.status).toBe(200);
    const confirmOk = ConfirmFieldObservationResponseSchema.parse(await confirmOkRes.json());
    expect(confirmOk.observation.status).toBe('confirmed');

    // Diverted destination without destination_evidence_object_id -> 422 VW_EVIDENCE_REQUIRED
    const evDivRes = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'ingest_event',
        session_id: sess.id,
        seq: 99,
        idempotency_key: 'ev-260-divert',
        device_timestamp_utc: '2026-10-15T12:01:30Z',
        monotonic_offset_ms: 1500,
        source_mode: 'camera_manual',
        event_type: 'frame_captured',
        artifact: {
          stored_object_id: upPhoto.object_id,
          artifact_kind: 'scale_display',
          source_origin: 'camera',
          sha256: upPhoto.sha256,
          mime_type: upPhoto.mime_type,
          byte_size: upPhoto.byte_size,
        },
        payload: {
          ocr_text: 'NET 260 lb',
        },
      }),
      harness.client
    );
    expect(evDivRes.status).toBe(201);
    const evDiv = IngestCaptureEventResponseSchema.parse(await evDivRes.json());
    const divNoEvRes = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'confirm_observation',
        observation_id: evDiv.observation!.id,
        confirm_action: 'confirm',
        expected_version: 2,
        confirmed_value: '260',
        confirmed_unit: 'lb',
        confirmed_payload: { destination_type: 'recycling', stream: 'recycling' },
      }),
      harness.client
    );
    expect(divNoEvRes.status).toBe(422);
    expect((await divNoEvRes.json()).error.code).toBe('VW_EVIDENCE_REQUIRED');

    // Unitless reading -> needs_review & confirm without unit -> 400 VW_VALIDATION_ERROR
    const evUnitlessRes = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'ingest_event',
        session_id: sess.id,
        seq: 2,
        idempotency_key: 'ev-unitless',
        device_timestamp_utc: '2026-10-15T12:02:00Z',
        monotonic_offset_ms: 2000,
        source_mode: 'camera_manual',
        event_type: 'frame_captured',
        artifact: {
          stored_object_id: upPhoto.object_id,
          artifact_kind: 'scale_display',
          source_origin: 'camera',
          sha256: upPhoto.sha256,
          mime_type: upPhoto.mime_type,
          byte_size: upPhoto.byte_size,
        },
        payload: {
          ocr_text: 'WT: 260',
        },
      }),
      harness.client
    );
    expect(evUnitlessRes.status).toBe(201);
    const evUnitless = IngestCaptureEventResponseSchema.parse(await evUnitlessRes.json());
    expect(evUnitless.observation?.status).toBe('needs_review');

    const confirmUnitlessRes = await handleFieldSessionsRequest(
      makeJsonReq({
        action: 'confirm_observation',
        observation_id: evUnitless.observation!.id,
        confirm_action: 'confirm',
        expected_version: 2,
        confirmed_value: '260',
      }),
      harness.client
    );
    expect(confirmUnitlessRes.status).toBe(400);
    expect((await confirmUnitlessRes.json()).error.code).toBe('VW_VALIDATION_ERROR');

    const finRes = await handleFieldSessionsRequest(
      makeJsonReq({ action: 'finalize_session', session_id: sess.id }),
      harness.client
    );
    expect(finRes.status).toBe(200);
    const finJson = FinalizeFieldSessionResponseSchema.parse(await finRes.json());
    expect(finJson.session.status).toBe('finalized');

    // 3. Weight tickets + verify_ticket_destination (422 guard) + VW-ZW-01 report
    const upReceipt = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'weight_ticket', idempotency_key: 'wt-receipt-1' },
          new File([imgBytes], 'receipt.jpg', { type: 'image/jpeg' })
        ),
        harness.client
      )
    ).json();

    const tRec = await (
      await handleRscoDepositsRequest(
        makeJsonReq({
          action: 'create_weight_ticket',
          site_id: SITE_SOMA_MAIN,
          ticket_number: 'ZW-REC-900',
          hauler_name: 'Recology SF',
          material_code: 'MIXED_RECYCLING',
          stream: 'recycling',
          raw_weight: 900,
          raw_unit: 'kg',
          destination_facility: 'Pier 96 MRF',
          allocation_method: 'measured',
          transfer_date: '2026-10-15',
        }),
        harness.client
      )
    ).json();

    // Missing destination_evidence_object_id -> 422 VW_EVIDENCE_REQUIRED
    const verifyMissingEv = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'verify_ticket_destination',
        ticket_id: tRec.id,
        verified_destination: 'Pier 96 MRF',
        verified_treatment: 'recycling',
      }),
      harness.client
    );
    expect(verifyMissingEv.status).toBe(422);
    expect((await verifyMissingEv.json()).error.code).toBe('VW_EVIDENCE_REQUIRED');

    const verifyOk = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'verify_ticket_destination',
        ticket_id: tRec.id,
        verified_destination: 'Pier 96 MRF',
        verified_treatment: 'recycling',
        destination_evidence_object_id: upReceipt.object_id,
      }),
      harness.client
    );
    expect(verifyOk.status).toBe(200);
    expect((await verifyOk.json()).destination_verified).toBe(true);

    // Seed remaining VW-ZW-01 tickets (100 kg verified trash, 500 kg pending compost, 900 kg duplicate recycling)
    const tTrash = await (
      await handleRscoDepositsRequest(
        makeJsonReq({
          action: 'create_weight_ticket',
          site_id: SITE_SOMA_MAIN,
          ticket_number: 'ZW-TRASH-100',
          hauler_name: 'Recology SF',
          material_code: 'MSW',
          stream: 'trash',
          raw_weight: 100,
          raw_unit: 'kg',
          destination_facility: 'Altamont Landfill',
          allocation_method: 'measured',
          transfer_date: '2026-10-15',
        }),
        harness.client
      )
    ).json();
    await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'verify_ticket_destination',
        ticket_id: tTrash.id,
        verified_destination: 'Altamont Landfill',
        verified_treatment: 'landfill',
        destination_evidence_object_id: upReceipt.object_id,
      }),
      harness.client
    );
    await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_MAIN,
        ticket_number: 'ZW-COMP-500',
        hauler_name: 'Recology SF',
        material_code: 'ORGANIC_FOOD',
        stream: 'compost',
        raw_weight: 500,
        raw_unit: 'kg',
        destination_facility: 'Jepson Prairie',
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      }),
      harness.client
    );
    // Insert duplicate 900 kg ticket row directly (distinct vw_id, same dedupe_fingerprint)
    await harness.store('WeightTicket').create({
      vw_id: '00000000-0000-4000-8000-000000000771',
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      ticket_number: 'ZW-REC-900',
      hauler_name: 'Recology SF',
      material_code: 'MIXED_RECYCLING',
      stream: 'recycling',
      raw_weight: 900,
      raw_unit: 'kg',
      normalized_kg: 900,
      destination_facility: 'Pier 96 MRF',
      destination_verified: true,
      destination_evidence_object_id: upReceipt.object_id,
      ticket_status: 'verified',
      allocation_method: 'measured',
      transfer_date: '2026-10-15',
      dedupe_fingerprint: tRec.dedupe_fingerprint,
      expected_version: 1,
    });

    // 4. Deposit Bond Claim + append-only DepositBondPayment + surplus_minor isolation (CFO/ZWF)
    harness.setCurrentUser(USERS.cfo);
    const claimRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_deposit_claim',
        site_id: SITE_SOMA_MAIN,
        claim_code: 'DEP-VW-ZW-01',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        potential_amount_minor: 25000,
      }),
      harness.client
    );
    expect(claimRes.status).toBe(201);
    const claim = await claimRes.json();
    expect(claim.readiness_status).toBe('ready_for_claim');
    expect(claim.verified_eligible_mass_kg).toBe(1000);

    const recPayRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'reconcile_deposit_payment',
        claim_id: claim.id,
        received_amount_minor: 30000,
        payment_proof_object_id: upReceipt.object_id,
        payment_proof_ref: 'ACH-DEP-30000',
        idempotency_key: 'pay-key-1',
      }),
      harness.client
    );
    expect(recPayRes.status).toBe(200);
    const recPayJson = await recPayRes.json();
    expect(recPayJson.claim.received_amount_minor).toBe(30000);
    expect(recPayJson.claim.surplus_minor).toBe(5000);

    // Payment replay -> 200 idempotent_replay=true; different amount -> 409 VW_IDEMPOTENCY_CONFLICT
    const payReplay = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'reconcile_deposit_payment',
        claim_id: claim.id,
        received_amount_minor: 30000,
        payment_proof_object_id: upReceipt.object_id,
        payment_proof_ref: 'ACH-DEP-30000',
        idempotency_key: 'pay-key-1',
      }),
      harness.client
    );
    expect(payReplay.status).toBe(200);
    expect((await payReplay.json()).idempotent_replay).toBe(true);

    const payConflict = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'reconcile_deposit_payment',
        claim_id: claim.id,
        received_amount_minor: 25000,
        payment_proof_object_id: upReceipt.object_id,
        payment_proof_ref: 'ACH-DEP-30000',
        idempotency_key: 'pay-key-1',
      }),
      harness.client
    );
    expect(payConflict.status).toBe(409);

    // 5. Report export: VW-ZW-01 metrics + sign_export:true synthetic block -> 400 VW_VALIDATION_ERROR
    const signBlockedRes = await handleReportsTariffsRequest(
      makeJsonReq({
        action: 'create_report',
        site_id: SITE_SOMA_MAIN,
        framework: 'TRUE_V2',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        sign_export: true,
      }),
      harness.client
    );
    expect(signBlockedRes.status).toBe(400);
    expect((await signBlockedRes.json()).error.code).toBe('VW_VALIDATION_ERROR');

    const reportRes = await handleReportsTariffsRequest(
      makeJsonReq({
        action: 'create_report',
        site_id: SITE_SOMA_MAIN,
        framework: 'SB_253_CAT5',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
      }),
      harness.client
    );
    expect(reportRes.status).toBe(201);
    const reportJson = await reportRes.json();
    expect(reportJson.mass_diversion.valid_kg).toBe(1500);
    expect(reportJson.mass_diversion.verified_destination_kg).toBe(1000);
    expect(reportJson.mass_diversion.pending_destination_kg).toBe(500);
    expect(reportJson.mass_diversion.duplicate_kg).toBe(900);
    expect(reportJson.mass_diversion.coverage_pct).toBeCloseTo(66.6667, 4);
    expect(reportJson.mass_diversion.verified_destination_diversion_pct).toBe(90);
    expect(reportJson.mass_diversion.certified_diversion_pct).toBeNull();

    const exportUrlRes = await handleReportsTariffsRequest(
      makeJsonReq({ action: 'get_export_signed_url', report_id: reportJson.report.id }),
      harness.client
    );
    expect(exportUrlRes.status).toBe(200);
    expect((await exportUrlRes.json()).signed_url).toContain(harness.signedUrlPrefix);
  });

  it('exercises concurrent single-id lease claim, stale-lease & delivery_unknown recovery, vw-evidence, and vw-ops-agents', async () => {
    harness.setCurrentUser(USERS.admin);

    // 1. Concurrent ProcessingJob lease claim via Promise.all -> claimed exactly once
    const jobVwId = '00000000-0000-4000-8000-000000000601';
    await harness.store('ProcessingJob').create({
      vw_id: jobVwId,
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      actor_user_id: USERS.admin.id,
      actor_role: 'admin_smartwaste',
      job_type: 'noop_test',
      aggregate_id: jobVwId,
      status: 'queued',
      stage: 'queued',
      payload: {},
      attempt_count: 0,
      max_attempts: 5,
    });

    const [claimA, claimB] = await Promise.all([
      handleWorkerDispatchRequest(
        makeJsonReq({ action: 'process_job', job_id: jobVwId }),
        harness.client
      ),
      handleWorkerDispatchRequest(
        makeJsonReq({ action: 'process_job', job_id: jobVwId }),
        harness.client
      ),
    ]);
    const countA = (await claimA.json()).processed_count;
    const countB = (await claimB.json()).processed_count;
    expect(countA + countB).toBe(1);

    // 2. Stale lease & delivery_unknown recovery
    await harness.store('ProcessingJob').create({
      vw_id: '00000000-0000-4000-8000-000000000602',
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      actor_role: 'admin_smartwaste',
      job_type: 'noop_test',
      status: 'running',
      lease_token: 'expired-tok',
      lease_expires_at: '2020-01-01T00:00:00Z',
      attempt_count: 1,
      max_attempts: 5,
    });
    await harness.store('OutboxMessage').create({
      vw_id: '00000000-0000-4000-8000-000000000603',
      org_id: ORG_SOMA,
      aggregate_type: 'DisputeAction',
      aggregate_id: '00000000-0000-4000-8000-000000000604',
      event_id: '00000000-0000-4000-8000-000000000606',
      event_type: 'dispute.dispatch',
      idempotency_key: 'stale-outbox-603',
      status: 'dispatching',
      lease_expires_at: '2020-01-01T00:00:00Z',
      attempt_count: 1,
    });
    const unkDispId = '00000000-0000-4000-8000-000000000604';
    const pkgPayload = {
      account_number: 'REC-SOMA-001',
      vendor_name: 'Recology SF',
      site_id: SITE_SOMA_MAIN,
      site_name: 'SoMa Main Plaza',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      currency: 'USD',
      total_claimed_minor: 10000,
      recipient_email: 'billing@recology.example',
      attachment_object_ids: [],
      draft_summary: 'test',
      lines: [],
    };
    await harness.store('DisputeAction').create({
      vw_id: unkDispId,
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      audit_id: '00000000-0000-4000-8000-000000000605',
      revision_number: 1,
      status: 'delivery_unknown',
      claimed_minor: 10000,
      credited_minor: 0,
      surplus_minor: 0,
      currency: 'USD',
      recipient_channel: 'local_mailbox',
      recipient_email: 'billing@recology.example',
      package_payload: pkgPayload,
      package_digest: computePackageDigest(pkgPayload),
      expected_version: 2,
    });
    await harness.store('MailboxMessage').create({
      vw_id: '00000000-0000-4000-8000-000000000606',
      org_id: ORG_SOMA,
      dispute_id: unkDispId,
      recipient: 'billing@recology.example',
      subject: 'Claim',
      body_text: 'Body',
      channel_mode: 'local_mailbox',
      delivery_status: 'sent',
    });

    const recRes = await handleWorkerDispatchRequest(
      makeJsonReq({ action: 'recover_stale' }),
      harness.client
    );
    expect(recRes.status).toBe(200);
    const recJson = await recRes.json();
    expect(recJson.recovered_jobs).toBe(1);
    expect(recJson.recovered_outbox).toBe(1);
    expect(recJson.delivery_unknown_reconciled).toBe(1);

    const dispAfter = await harness.store('DisputeAction').filter({ vw_id: unkDispId });
    expect(dispAfter[0]?.status).toBe('sent');

    // 3. vw-evidence (create_evidence + confirm_evidence auto-opens CorrectiveAction)
    harness.setCurrentUser(USERS.ops);
    const imgBytes = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/photos/03_soma_compost_glass_contam.png'))
    );
    const upBin = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'bin_photo', idempotency_key: 'ev-bin-1' },
          new File([imgBytes], 'contam.png', { type: 'image/png' })
        ),
        harness.client
      )
    ).json();

    const evCreate = await (
      await handleEvidenceRequest(
        makeJsonReq({
          action: 'create_evidence',
          site_id: SITE_SOMA_MAIN,
          bin_id: 'BIN-C1',
          stream: 'compost',
          phase: 'pre_pickup',
          captured_at_utc: '2026-10-15T12:00:00Z',
          object_id: upBin.object_id,
          quality_status: 'ok',
          fill_band: '75_100',
          proposed_labels: [{ material_code: 'glass_in_compost', category: 'contaminant', confidence: 0.9 }],
        }),
        harness.client
      )
    ).json();

    const evConfirmRes = await handleEvidenceRequest(
      makeJsonReq({
        action: 'confirm_evidence',
        evidence_id: evCreate.id,
        expected_version: 1,
        quality_status: 'ok',
        fill_band: '75_100',
        confirmed_labels: [{ material_code: 'glass_in_compost', category: 'contaminant', confidence: 1.0 }],
      }),
      harness.client
    );
    expect(evConfirmRes.status).toBe(200);
    const caRows = await harness.store('CorrectiveAction').filter({ source_evidence_id: evCreate.id });
    expect(caRows).toHaveLength(1);
    expect(caRows[0]?.issue_type).toBe('contamination');

    // 4. vw-ops-agents (promote/rollback factory template, simulate_voice_call recording_blocked=true)
    harness.setCurrentUser(USERS.admin);
    await harness.store('FactoryTemplateVersion').seed([
      {
        vw_id: '00000000-0000-4000-8000-000000000501',
        template_name: 'invoice_extractor',
        version: '1.0.0',
        status: 'active',
        changelog: ['Initial'],
        client_mappings: ['recology_sf'],
        financial_invariance_passed: true,
        eval_metrics: { precision: 0.98, recall: 0.98, automation_coverage: 0.9, false_block_rate: 0.01, avg_cost_usd: 0.002 },
      },
      {
        vw_id: '00000000-0000-4000-8000-000000000502',
        template_name: 'invoice_extractor',
        version: '1.1.0',
        status: 'staging',
        changelog: ['Improved'],
        client_mappings: ['recology_sf'],
        financial_invariance_passed: true,
        eval_metrics: { precision: 0.99, recall: 0.99, automation_coverage: 0.92, false_block_rate: 0.005, avg_cost_usd: 0.002 },
      },
    ]);

    const canaryRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'promote_factory_template',
        template_name: 'invoice_extractor',
        version: '1.1.0',
        target_status: 'canary',
        reason: 'Passed invariance gate for canary',
      }),
      harness.client
    );
    expect(canaryRes.status).toBe(200);
    expect((await canaryRes.json()).status).toBe('canary');

    const promoteRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'promote_factory_template',
        template_name: 'invoice_extractor',
        version: '1.1.0',
        target_status: 'active',
        reason: 'Passed invariance gate',
      }),
      harness.client
    );
    expect(promoteRes.status).toBe(200);
    expect((await promoteRes.json()).status).toBe('active');

    const rollbackRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'rollback_factory_template',
        template_name: 'invoice_extractor',
        version: '1.1.0',
        target_version: '1.0.0',
        reason: 'Rollback check',
      }),
      harness.client
    );
    expect(rollbackRes.status).toBe(200);
    expect((await rollbackRes.json()).status).toBe('active');

    const voiceRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'simulate_voice_call',
        dispute_id: unkDispId,
        voice_action: 'initiate',
      }),
      harness.client
    );
    expect(voiceRes.status).toBe(201);
    const voiceJson = await voiceRes.json();
    expect(voiceJson.recording_blocked).toBe(true);
  });

  it('regression: create_report falls back to getEsgFactorsV1().factors when EmissionFactor table is empty (vw-reports-tariffs/handler.ts:133)', async () => {
    const emptyFactorsHarness = createMockBase44Client(USERS.admin);
    emptyFactorsHarness.store('Organization').seed(harness.store('Organization').allRows());
    emptyFactorsHarness.store('Site').seed(harness.store('Site').allRows());
    emptyFactorsHarness.store('UserAccessProfile').seed(harness.store('UserAccessProfile').allRows());

    const res = await handleReportsTariffsRequest(
      makeJsonReq({
        action: 'create_report',
        site_id: SITE_SOMA_MAIN,
        framework: 'SB_253_CAT5',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
      }),
      emptyFactorsHarness.client
    );
    expect(res.status).toBe(201);
  });

  it('regression: recover_stale honors max_attempts (requeues < max_attempts, transitions >= max_attempts to dead_letter) and recovers dispatching OutboxMessage', async () => {
    harness.setCurrentUser(USERS.admin);
    const retryableJobId = '00000000-0000-4000-8000-000000000698';
    const deadJobId = '00000000-0000-4000-8000-000000000699';
    const staleOutboxId = '00000000-0000-4000-8000-000000000697';

    await harness.store('ProcessingJob').create({
      vw_id: retryableJobId,
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      actor_role: 'admin_smartwaste',
      job_type: 'audit_invoice',
      status: 'running',
      lease_token: 'expired-tok-retry',
      lease_expires_at: '2020-01-01T00:00:00Z',
      attempt_count: 3,
      max_attempts: 5,
    });
    await harness.store('ProcessingJob').create({
      vw_id: deadJobId,
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      actor_role: 'admin_smartwaste',
      job_type: 'audit_invoice',
      status: 'running',
      lease_token: 'expired-tok-dead',
      lease_expires_at: '2020-01-01T00:00:00Z',
      attempt_count: 5,
      max_attempts: 5,
    });
    await harness.store('OutboxMessage').create({
      vw_id: staleOutboxId,
      org_id: ORG_SOMA,
      aggregate_type: 'DisputeAction',
      aggregate_id: '00000000-0000-4000-8000-000000000690',
      event_id: '00000000-0000-4000-8000-000000000691',
      event_type: 'dispute.dispatch',
      idempotency_key: 'stale-outbox-697',
      status: 'dispatching',
      lease_expires_at: '2020-01-01T00:00:00Z',
      attempt_count: 1,
    });

    const recRes = await handleWorkerDispatchRequest(
      makeJsonReq({ action: 'recover_stale' }),
      harness.client
    );
    expect(recRes.status).toBe(200);
    const recJson = await recRes.json();
    expect(recJson.recovered_jobs).toBe(2);
    expect(recJson.recovered_outbox).toBe(1);

    const retryRows = await harness.store('ProcessingJob').filter({ vw_id: retryableJobId });
    expect(retryRows[0]?.status).toBe('queued');
    const deadRows = await harness.store('ProcessingJob').filter({ vw_id: deadJobId });
    expect(deadRows[0]?.status).toBe('dead_letter');
    const outboxRows = await harness.store('OutboxMessage').filter({ vw_id: staleOutboxId });
    expect(outboxRows[0]?.status).toBe('pending');
  });

  it('regression: create_weight_ticket requires hauler_name, marks scale mismatch as contradictory, and guards destination_verified without evidence', async () => {
    harness.setCurrentUser(USERS.ops);

    const imgBytes = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/photos/01_soma_recycling_pre_good.jpg'))
    );
    const upReceipt = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'weight_ticket', idempotency_key: 'wt-reg-receipt' },
          new File([imgBytes], 'wt-reg.jpg', { type: 'image/jpeg' })
        ),
        harness.client
      )
    ).json();

    // Missing hauler_name -> 400 VW_VALIDATION_ERROR
    const missingHaulerRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_MAIN,
        ticket_number: 'WT-NO-HAULER',
        material_code: 'MSW',
        stream: 'trash',
        raw_weight: 200,
        raw_unit: 'kg',
        destination_facility: 'Altamont Landfill',
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      }),
      harness.client
    );
    expect(missingHaulerRes.status).toBe(400);
    expect((await missingHaulerRes.json()).error.code).toBe('VW_VALIDATION_ERROR');

    // Scale imbalance (gross - tare != net) -> persisted with ticket_status: 'contradictory'
    const contraRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_MAIN,
        ticket_number: 'WT-CONTRA-1',
        hauler_name: 'Recology SF',
        material_code: 'MIXED_RECYCLING',
        stream: 'recycling',
        raw_weight: 500,
        raw_unit: 'kg',
        gross_weight: 2000,
        tare_weight: 1000,
        net_weight: 500,
        destination_facility: 'Pier 96 MRF',
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      }),
      harness.client
    );
    expect(contraRes.status).toBe(201);
    const contraTicket = await contraRes.json();
    expect(contraTicket.ticket_status).toBe('contradictory');

    // destination_verified: true without destination_evidence_object_id -> 422 VW_EVIDENCE_REQUIRED
    const noDestEvRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_MAIN,
        ticket_number: 'WT-VER-NO-EV',
        hauler_name: 'Recology SF',
        material_code: 'MIXED_RECYCLING',
        stream: 'recycling',
        raw_weight: 500,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 MRF',
        destination_verified: true,
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      }),
      harness.client
    );
    expect(noDestEvRes.status).toBe(422);
    expect((await noDestEvRes.json()).error.code).toBe('VW_EVIDENCE_REQUIRED');

    // Valid destination_verified + destination_evidence_object_id -> ticket_status: 'verified'
    const verifiedRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_MAIN,
        ticket_number: 'WT-VER-OK',
        hauler_name: 'Recology SF',
        material_code: 'MIXED_RECYCLING',
        stream: 'recycling',
        raw_weight: 500,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 MRF',
        destination_verified: true,
        destination_evidence_object_id: upReceipt.object_id,
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      }),
      harness.client
    );
    expect(verifiedRes.status).toBe(201);
    const verifiedTicket = await verifiedRes.json();
    expect(verifiedTicket.ticket_status).toBe('verified');
    expect(verifiedTicket.destination_verified).toBe(true);
  });

  it('regression: get_rsco_summary computes weekly_cy from site.bins_config and matches RscoSiteSummaryResponseSchema', async () => {
    harness.setCurrentUser(USERS.ops);
    const summaryRes = await handleRscoDepositsRequest(
      makeJsonReq({ action: 'get_rsco_summary', site_id: SITE_SOMA_MAIN }),
      harness.client
    );
    expect(summaryRes.status).toBe(200);
    const rawSummary = await summaryRes.json();
    const parsedSummary = RscoSiteSummaryResponseSchema.parse(rawSummary);
    // Site bins_config: 1*3*5=15 trash + 3*5*2=30 recycling + 3*5*1=15 compost => 60 weekly cy
    expect(parsedSummary.assessment.uncompacted_weekly_cy).toBe(60);
    expect(Array.isArray(rawSummary.weight_tickets)).toBe(true);
    expect(Array.isArray(parsedSummary.rscop_plans)).toBe(true);
  });

  it('regression: approve_dispute creates active Approval and contract publish_review auto-revokes it', async () => {
    harness.setCurrentUser(USERS.admin);
    const contractPdf = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/contracts/cierre_fin_01_contract_clauses.pdf'))
    );
    const invoicePdf = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/invoices/val/23_cierre_fin01_format_d.pdf'))
    );
    const upContract = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'contract_pdf', idempotency_key: 'rev-c-1' },
          new File([contractPdf], 'c.pdf', { type: 'application/pdf' })
        ),
        harness.client
      )
    ).json();
    const upInvoice = await (
      await handleUploadsRequest(
        makeMultipartReq(
          { action: 'upload_direct', site_id: SITE_SOMA_MAIN, purpose: 'invoice_pdf', idempotency_key: 'rev-i-1' },
          new File([invoicePdf], 'i.pdf', { type: 'application/pdf' })
        ),
        harness.client
      )
    ).json();

    const review = await (
      await handleContractsRequest(
        makeJsonReq({
          action: 'create_review',
          object_id: upContract.object_id,
          site_id: SITE_SOMA_MAIN,
          vendor_name: 'Recology SF',
          vendor_account_number: 'REC-SOMA-001',
          contract_code: 'REV-AUTO-1',
          currency: 'USD',
          precedence_tier: 10,
          effective_from: '2026-01-01',
          effective_to: '2026-12-31',
        }),
        harness.client
      )
    ).json();
    const updRes = await handleContractsRequest(
      makeJsonReq({
        action: 'update_clauses',
        review_id: review.id,
        expected_version: 1,
        proposed_clauses: [
          {
            rule_id: 'REV_DIV_1',
            rule_type: 'diversion_discount',
            page_number: 2,
            clause_text: 'Section 4.1 Diversion Discount',
            citation: 'Page 2 §4.1',
            unit: 'ratio',
            priority: 100,
            typed_rule: {
              rule_type: 'diversion_discount',
              eligible_volumetric_base_minor: 100000,
              fixed_or_ancillary_minor: 10000,
              include_fixed_in_line: true,
              threshold_ratio: 0.25,
              max_discount_ratio: 0.75,
            },
            approved: true,
          },
        ],
        reviewer_notes: 'Initial publish',
      }),
      harness.client
    );
    expect(updRes.status).toBe(200);
    const pub1Res = await handleContractsRequest(
      makeJsonReq({ action: 'publish_review', review_id: review.id, expected_version: 2 }),
      harness.client
    );
    expect(pub1Res.status).toBe(200);

    const auditCreated = await (
      await handleAuditsRequest(
        makeJsonReq({ action: 'create_audit', site_id: SITE_SOMA_MAIN, object_id: upInvoice.object_id }),
        harness.client
      )
    ).json();
    const detail = AuditDetailResponseSchema.parse(
      await (
        await handleAuditsRequest(
          makeJsonReq({ action: 'get_audit_detail', audit_id: auditCreated.audit_id }),
          harness.client
        )
      ).json()
    );
    const validatedFinding = detail.findings.find((f) => f.status === 'validated')!;

    harness.setCurrentUser(USERS.cfo);
    const dispute = await (
      await handleDisputesRequest(
        makeJsonReq({
          action: 'create_dispute',
          audit_id: auditCreated.audit_id,
          finding_ids: [validatedFinding.id],
          recipient_channel: 'local_mailbox',
          recipient_email: 'billing@recology.example',
        }),
        harness.client
      )
    ).json();

    const approveRes = await handleDisputesRequest(
      makeJsonReq({
        action: 'approve_dispute',
        dispute_id: dispute.id,
        expected_version: 1,
        package_digest: dispute.package_digest,
        recipient_channel: 'local_mailbox',
        recipient_email: 'billing@recology.example',
      }),
      harness.client
    );
    expect(approveRes.status).toBe(200);

    const activeApprovals = await harness.store('Approval').filter({ dispute_id: dispute.id });
    expect(activeApprovals).toHaveLength(1);
    expect(activeApprovals[0]?.status).toBe('active');

    // Publishing a new ContractReview on the same org/vendor triggers auto-revocation of active Approvals
    harness.setCurrentUser(USERS.admin);
    const rev2Res = await handleContractsRequest(
      makeJsonReq({
        action: 'create_review',
        object_id: upContract.object_id,
        site_id: null,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        contract_code: 'REV-AUTO-2',
        currency: 'USD',
        precedence_tier: 20,
        effective_from: '2026-01-01',
        effective_to: '2026-12-31',
      }),
      harness.client
    );
    expect(rev2Res.status).toBe(201);
    const review2 = await rev2Res.json();
    const upd2Res = await handleContractsRequest(
      makeJsonReq({
        action: 'update_clauses',
        review_id: review2.id,
        expected_version: 1,
        proposed_clauses: [
          {
            rule_id: 'REV_DIV_2',
            rule_type: 'diversion_discount',
            page_number: 2,
            clause_text: 'Updated Section 4.1 Diversion Discount',
            citation: 'Page 2 §4.1',
            unit: 'ratio',
            priority: 100,
            typed_rule: {
              rule_type: 'diversion_discount',
              eligible_volumetric_base_minor: 100000,
              fixed_or_ancillary_minor: 10000,
              include_fixed_in_line: true,
              threshold_ratio: 0.25,
              max_discount_ratio: 0.75,
            },
            approved: true,
          },
        ],
        reviewer_notes: 'Updated terms',
      }),
      harness.client
    );
    expect(upd2Res.status).toBe(200);
    const pub2Res = await handleContractsRequest(
      makeJsonReq({ action: 'publish_review', review_id: review2.id, expected_version: 2 }),
      harness.client
    );
    expect(pub2Res.status).toBe(200);

    const approvalsAfterPublish = await harness.store('Approval').filter({ dispute_id: dispute.id });
    expect(approvalsAfterPublish[0]?.status).toBe('revoked');
  });

  it('regression: resolve_evidence_link updates InvoiceLine.evidence_status and promotes Finding to validated', async () => {
    harness.setCurrentUser(USERS.ops);
    const auditId = '00000000-0000-4000-8000-000000000901';
    const revId = '00000000-0000-4000-8000-000000000902';
    const lineId = '00000000-0000-4000-8000-000000000903';
    const findingId = '00000000-0000-4000-8000-000000000904';
    const linkId = '00000000-0000-4000-8000-000000000905';

    await harness.store('InvoiceAudit').create({
      vw_id: auditId,
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      object_id: '00000000-0000-4000-8000-000000000906',
      invoice_sha256: 'a'.repeat(64),
      status: 'in_review',
      latest_revision: 1,
      active_run_id: '00000000-0000-4000-8000-000000000907',
      current_revision_number: 1,
      expected_version: 1,
    });
    await harness.store('InvoiceLine').create({
      vw_id: lineId,
      org_id: ORG_SOMA,
      audit_id: auditId,
      revision_id: revId,
      line_number: 1,
      description: 'Extra Pickup 2026-10-15',
      billed_minor: 15000,
      evidence_status: 'MISSING_EVIDENCE',
    });
    await harness.store('Finding').create({
      vw_id: findingId,
      org_id: ORG_SOMA,
      audit_id: auditId,
      revision_id: revId,
      line_id: lineId,
      finding_code: 'PHANTOM_EXTRA_PICKUP',
      category: 'extra_pickup',
      severity: 'high',
      possible_minor: 15000,
      validated_minor: 0,
      status: 'in_review',
      abstained: false,
      evidence_status: 'MISSING_EVIDENCE',
    });
    await harness.store('EvidenceLink').create({
      vw_id: linkId,
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      audit_id: auditId,
      line_id: lineId,
      finding_id: findingId,
      match_status: 'AMBIGUOUS',
      confidence: 0.72,
    });

    const res = await handleEvidenceRequest(
      makeJsonReq({
        action: 'resolve_evidence_link',
        link_id: linkId,
        match_status: 'MATCHED',
        resolution_reason: 'Corroborated by bin scale ticket',
      }),
      harness.client
    );
    expect(res.status).toBe(200);
    const linkJson = await res.json();
    expect(linkJson.link.match_status).toBe('MATCHED');

    const updatedLines = await harness.store('InvoiceLine').filter({ vw_id: lineId });
    expect(updatedLines[0]?.evidence_status).toBe('MATCHED');

    const updatedFindings = await harness.store('Finding').filter({ vw_id: findingId });
    expect(updatedFindings[0]?.evidence_status).toBe('MATCHED');
    expect(updatedFindings[0]?.status).toBe('validated');
    expect(updatedFindings[0]?.validated_minor).toBe(15000);
  });

  it('regression: sync_tariffs and daily_tariff_sync read TariffSource allowed_url/parser_id and persist candidate MunicipalTariffSnapshot rows', async () => {
    harness.setCurrentUser(USERS.admin);
    const replaySnapSeed = [
      {
        vw_id: '00000000-0000-4000-8000-000000000402',
        org_id: ORG_SOMA,
        source_id: '00000000-0000-4000-8000-000000000950',
        jurisdiction: 'san_francisco_ca',
        source_url: 'https://www.recology.com/recology-san-francisco/commercial-rates/',
        customer_class: 'commercial',
        fetched_at: '2026-10-02T00:00:00Z',
        effective_from: '2026-10-01',
        effective_to: null,
        raw_object_sha256: 'b'.repeat(64),
        parser_version: 'recology-sf-v1',
        parsed_rules: { fixed_fee_minor: 11000 },
        raw_content_ref: 'archived-recology-2026-rev2',
        is_live: false,
        is_replay: true,
        status: 'superseded',
      },
    ];
    harness.store('MunicipalTariffSnapshot').clear();
    harness.store('MunicipalTariffSnapshot').seed(replaySnapSeed);
    harness.store('TariffSource').clear();
    harness.store('TariffSource').seed([
      {
        vw_id: '00000000-0000-4000-8000-000000000950',
        org_id: ORG_SOMA,
        jurisdiction: 'san_francisco_ca',
        provider: 'Recology SF',
        customer_class: 'commercial',
        allowed_url: 'https://www.recology.com/recology-san-francisco/commercial-rates/',
        cadence: 'daily',
        parser_id: 'recology-sf-v1',
        owner: 'system',
        active: true,
      },
    ]);

    const syncRes = await handleReportsTariffsRequest(
      makeJsonReq({ action: 'sync_tariffs' }),
      harness.client
    );
    expect(syncRes.status).toBe(200);
    const syncJson = TariffSyncResponseSchema.parse(await syncRes.json());
    expect(syncJson.status).toBe('candidate_created');
    expect(syncJson.candidate_snapshot_id).toBeTruthy();

    const snapsAfterSync = await harness.store('MunicipalTariffSnapshot').filter({
      vw_id: syncJson.candidate_snapshot_id!,
    });
    expect(snapsAfterSync).toHaveLength(1);
    expect(snapsAfterSync[0]?.status).toBe('candidate');

    // Reset to replay snapshot seed and verify daily_tariff_sync in vw-worker-dispatch also creates candidate snapshots
    harness.store('MunicipalTariffSnapshot').clear();
    harness.store('MunicipalTariffSnapshot').seed(replaySnapSeed);
    const cronRes = await handleWorkerDispatchRequest(
      makeJsonReq({ action: 'cron_tick', job_name: 'daily_tariff_sync' }),
      harness.client
    );
    expect(cronRes.status).toBe(200);
    const cronJson = await cronRes.json();
    expect(cronJson.summary.daily_tariff_sync.candidates_created).toBeGreaterThanOrEqual(1);
    const snapsAfterCron = await harness.store('MunicipalTariffSnapshot').filter({ status: 'candidate' });
    expect(snapsAfterCron.length).toBeGreaterThanOrEqual(1);
  });

  it('regression: UserAccessProfile site_ids + active=false enforce fail-closed isolation across handlers', async () => {
    // Inactive user fails closed across auth, uploads, field sessions, and rsco-deposits
    harness.setCurrentUser(USERS.inactive);
    for (const resp of [
      await handleAuthHealthRequest(makeJsonReq({ action: 'list_sites' }), harness.client),
      await handleFieldSessionsRequest(
        makeJsonReq({
          action: 'create_session',
          site_id: SITE_SOMA_MAIN,
          client_session_key: 'inactive-sess',
          device_started_at: '2026-10-15T12:00:00Z',
        }),
        harness.client
      ),
      await handleRscoDepositsRequest(
        makeJsonReq({ action: 'get_rsco_summary', site_id: SITE_SOMA_MAIN }),
        harness.client
      ),
    ]) {
      expect(resp.status).toBe(403);
      expect((await resp.json()).error.code).toBe('VW_FORBIDDEN');
    }

    // Active site_ops with site_ids=[SITE_SOMA_MAIN] is blocked from SITE_SOMA_ANNEX even in same org
    harness.setCurrentUser(USERS.ops);
    const imgBytes = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/photos/01_soma_recycling_pre_good.jpg'))
    );
    const annexUpload = await handleUploadsRequest(
      makeMultipartReq(
        {
          action: 'upload_direct',
          site_id: SITE_SOMA_ANNEX,
          purpose: 'bin_photo',
          idempotency_key: 'annex-denied-1',
        },
        new File([imgBytes], 'annex.jpg', { type: 'image/jpeg' })
      ),
      harness.client
    );
    expect(annexUpload.status).toBe(403);
    expect((await annexUpload.json()).error.code).toBe('VW_FORBIDDEN');
  });

  it('vw-ops-agents ask_assistant_llm & ask_assistant_tts enforce auth and invoke backend LLM + AI Gateway speech', async () => {
    const llmCalls: Array<Record<string, unknown>> = [];
    const gatewayFetchCalls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const sampleAudioBytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x11, 0x22, 0x33]);

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://gateway.base44.test/openai/v1/audio/speech') {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        gatewayFetchCalls.push({ url, headers: hdrs, body: parsedBody });
        return new Response(sampleAudioBytes.buffer, {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const extendedClient = {
        ...harness.client,
        asServiceRole: {
          ...harness.client.asServiceRole,
          integrations: {
            Core: {
              ...harness.client.asServiceRole.integrations.Core,
              async InvokeLLM(params: Record<string, unknown>) {
                llmCalls.push(params);
                return { response: 'RSCO exige verificar desvíos y evidencia fotográfica en sitio.' };
              },
            },
          },
          aiGateway: {
            connection() {
              return {
                baseURL: 'https://gateway.base44.test/openai/v1',
                token: 'gw-service-token-123',
                headers: { 'Base44-State': 'signed-state-abc' },
              };
            },
          },
        },
      };

      // Authenticated site_ops can run read-only ask_assistant_llm and ask_assistant_tts
      harness.setCurrentUser(USERS.ops);
      const llmRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'ask_assistant_llm',
          prompt: '¿Qué es RSCO?',
          locale: 'es',
        }),
        extendedClient
      );
      expect(llmRes.status).toBe(200);
      const llmJson = await llmRes.json();
      expect(llmJson.text).toContain('RSCO');
      expect(llmJson.model).toBe('gemini_3_8_flash');
      expect(llmJson.source).toBe('base44_backend_llm');
      expect(llmCalls[0]?.model).toBe('gemini_3_8_flash');

      const ttsRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'ask_assistant_tts',
          text: 'Hello, case `VW-FIN-01` **11111111-1111-4111-8111-111111111111** is ready.',
        }),
        extendedClient
      );
      expect(ttsRes.status).toBe(200);
      const ttsJson = await ttsRes.json();
      expect(ttsJson.mime_type).toBe('audio/mpeg');
      expect(ttsJson.model).toBe('gpt_4o_mini_tts');
      expect(ttsJson.voice).toBe('nova');
      expect(Buffer.from(ttsJson.audio_base64, 'base64')).toEqual(Buffer.from(sampleAudioBytes));
      expect(gatewayFetchCalls).toHaveLength(1);
      expect(gatewayFetchCalls[0]?.headers.Authorization).toBe('Bearer gw-service-token-123');
      expect(gatewayFetchCalls[0]?.headers['Base44-State']).toBe('signed-state-abc');
      expect(gatewayFetchCalls[0]?.body.model).toBe('gpt_4o_mini_tts');
      expect(gatewayFetchCalls[0]?.body.language).toBe('en');
      expect(String(gatewayFetchCalls[0]?.body.input)).toContain('case record');

      // Unauthenticated user is rejected with 401
      harness.setCurrentUser(null);
      const unauthLlm = await handleOpsAgentsRequest(
        makeJsonReq({ action: 'ask_assistant_llm', prompt: 'Hola' }),
        extendedClient
      );
      const unauthTts = await handleOpsAgentsRequest(
        makeJsonReq({ action: 'ask_assistant_tts', text: 'Hola' }),
        extendedClient
      );
      expect(unauthLlm.status).toBe(401);
      expect(unauthTts.status).toBe(401);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('vw-ops-agents create_live_voice_session & end_live_voice_session enforce server-pinned config, RBAC redaction & auth', async () => {
    const createCalls: Array<Record<string, unknown>> = [];
    const endedSessionIds: string[] = [];

    const auditId = '44444444-4444-4444-8444-444444444999';
    harness.store('InvoiceAudit').seed([
      {
        vw_id: auditId,
        org_id: ORG_SOMA,
        site_id: SITE_SOMA_MAIN,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        invoice_number: 'VW-FIN-01',
        latest_revision: 1,
        status: 'disputed',
        active_run_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        total_billed_minor: 70000,
        total_expected_minor: 60000,
        total_delta_minor: 10000,
        revalidation_status: 'current',
        created_at: '2026-11-01T00:00:00Z',
      },
    ]);

    const voiceClient = {
      ...harness.client,
      asServiceRole: {
        ...harness.client.asServiceRole,
        voice: {
          async createSession(opts: Record<string, unknown>) {
            createCalls.push(opts);
            return {
              sessionId: `OAlive_test_${createCalls.length}`,
              sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n',
              expiresAt: '2026-12-05T03:00:00Z',
              environment: 'live' as const,
            };
          },
          async endSession(sessionId: string) {
            endedSessionIds.push(sessionId);
          },
        },
      },
    };

    // 1. Admin gets server-pinned models, ignores spoofed mcp_profile_id, and gets accessible financial summary
    harness.setCurrentUser(USERS.admin);
    const adminRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_live_voice_session',
        sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n',
        mcp_profile_id: 'spoofed-profile-id',
        selected_site_id: SITE_SOMA_MAIN,
        selected_audit_id: auditId,
      }),
      voiceClient
    );
    expect(adminRes.status).toBe(200);
    const adminJson = await adminRes.json();
    expect(adminJson.ok).toBe(true);
    expect(adminJson.voiceModel).toBe('gpt_live_1');
    expect(adminJson.voice).toBe('cedar');
    expect(adminJson.environment).toBe('live');

    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]?.mcpProfileId).toBe('6b1481aa4d8b5efc5e182162');
    expect(createCalls[0]?.voiceModel).toBe('gpt_live_1');
    expect(createCalls[0]?.agentModel).toBe('gpt_6_luna');
    expect(createCalls[0]?.voice).toBe('cedar');
    const adminDevMsg = (createCalls[0]?.initialMessages as Array<{ role: string; text: string }>)[0]!.text;
    const adminVoiceInstructions = String(createCalls[0]?.voiceInstructions ?? '');
    expect(adminDevMsg).toContain('VW-FIN-01');
    expect(adminDevMsg).toContain('$700.00');
    expect(adminDevMsg).toContain('$100.00');
    expect(adminVoiceInstructions).toContain('VERIFIED LIVE ACCOUNT SNAPSHOT');
    expect(adminVoiceInstructions).toContain('NEVER delegate');
    expect(adminVoiceInstructions).toContain('VW-FIN-01');
    expect(adminVoiceInstructions).toContain('$700.00');
    expect(adminVoiceInstructions).toContain('$100.00');

    // 2. site_ops receives redacted developer context AND voiceInstructions (no financial invoice numbers or amounts)
    harness.setCurrentUser(USERS.ops);
    const opsRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_live_voice_session',
        sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n',
      }),
      voiceClient
    );
    expect(opsRes.status).toBe(200);
    const opsDevMsg = (createCalls[1]?.initialMessages as Array<{ role: string; text: string }>)[0]!.text;
    const opsVoiceInstructions = String(createCalls[1]?.voiceInstructions ?? '');
    expect(opsDevMsg).toContain('redacted for this role under RBAC');
    expect(opsDevMsg).not.toContain('VW-FIN-01');
    expect(opsDevMsg).not.toContain('$700.00');
    expect(opsVoiceInstructions).toContain('redacted for this role under RBAC');
    expect(opsVoiceInstructions).not.toContain('VW-FIN-01');
    expect(opsVoiceInstructions).not.toContain('$700.00');

    // 3. end_live_voice_session invokes endSession
    const endRes = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'end_live_voice_session', session_id: 'OAlive_test_1' }),
      voiceClient
    );
    expect(endRes.status).toBe(200);
    expect(endedSessionIds).toEqual(['OAlive_test_1']);

    // 4. Unauthenticated user rejected with 401
    harness.setCurrentUser(null);
    const unauthRes = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'create_live_voice_session', sdp: 'v=0' }),
      voiceClient
    );
    expect(unauthRes.status).toBe(401);
  });

  it('vw-ops-agents Support Tickets lifecycle, Central Ops replies, propose_assistant_action & RBAC invariants', async () => {
    const auditId = '44444444-4444-4444-8444-444444444777';
    harness.store('InvoiceAudit').seed([
      {
        vw_id: auditId,
        org_id: ORG_SOMA,
        site_id: SITE_SOMA_MAIN,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        invoice_number: 'VW-FIN-01',
        latest_revision: 1,
        status: 'disputed',
        active_run_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        total_billed_minor: 70000,
        total_expected_minor: 60000,
        total_delta_minor: 10000,
        revalidation_status: 'current',
        created_at: '2026-11-01T00:00:00Z',
      },
    ]);

    // 1. propose_assistant_action proposes ticket creation WITHOUT writing any SupportTicket rows
    harness.setCurrentUser(USERS.admin);
    const propRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'propose_assistant_action',
        utterance: 'Open a support ticket to request a billing correction for VW-FIN-01',
        selected_site_id: SITE_SOMA_MAIN,
        selected_audit_id: auditId,
        source: 'voice_live',
      }),
      harness.client
    );
    expect(propRes.status).toBe(200);
    const propJson = await propRes.json();
    expect(propJson.has_action).toBe(true);
    expect(propJson.proposal.action_type).toBe('create_support_ticket');
    expect(propJson.proposal.requires_confirmation).toBe(true);
    expect(propJson.proposal.invoice_number).toBe('VW-FIN-01');
    expect(await harness.store('SupportTicket').list()).toHaveLength(0);

    // 2. Direct unconfirmed financial dispute approval does not produce an auto action
    const directDisputeProp = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'propose_assistant_action',
        utterance: 'Aprueba la disputa ahora',
      }),
      harness.client
    );
    expect((await directDisputeProp.json()).has_action).toBe(false);

    // 3. Create real ticket after confirmation
    const createRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_support_ticket',
        site_id: SITE_SOMA_MAIN,
        title: 'Billing Rectification Request · VW-FIN-01',
        description: 'Requesting Central Operations review for diversion discount mismatch.',
        category: 'billing_dispute',
        priority: 'high',
        audit_id: auditId,
        source: 'voice_live',
      }),
      harness.client
    );
    expect(createRes.status).toBe(201);
    const createJson = await createRes.json();
    expect(createJson.ticket.ticket_code).toBe('VW-TKT-001');
    expect(createJson.ticket.status).toBe('open');
    expect(createJson.ticket.invoice_number).toBe('VW-FIN-01');
    expect(createJson.messages).toHaveLength(1);
    const ticketId = createJson.ticket.id as string;

    // 4. List & Central Ops reply sets unread_for_requester and status
    const listBefore = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'list_support_tickets' }),
      harness.client
    );
    expect((await listBefore.json()).summary.open).toBe(1);

    const centralReplyRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'reply_support_ticket',
        ticket_id: ticketId,
        message: 'Central Operations verified clause 4.1 and opened carrier escalation.',
        as_central_ops: true,
        next_status: 'in_review',
      }),
      harness.client
    );
    expect(centralReplyRes.status).toBe(200);
    const centralReplyJson = await centralReplyRes.json();
    expect(centralReplyJson.ticket.unread_for_requester).toBe(true);
    expect(centralReplyJson.ticket.status).toBe('in_review');
    expect(centralReplyJson.message.author_side).toBe('central_ops');

    // 5. get_support_ticket with mark_read clears unread flag
    const detailRes = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'get_support_ticket', ticket_id: ticketId, mark_read: true }),
      harness.client
    );
    expect(detailRes.status).toBe(200);
    const detailJson = await detailRes.json();
    expect(detailJson.ticket.unread_for_requester).toBe(false);
    expect(detailJson.messages).toHaveLength(2);

    // 6. Status update to resolved adds system audit message
    const resolveRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'update_support_ticket_status',
        ticket_id: ticketId,
        status: 'resolved',
        resolution_summary: 'Carrier issued credit memo.',
      }),
      harness.client
    );
    expect(resolveRes.status).toBe(200);
    expect((await resolveRes.json()).ticket.status).toBe('resolved');

    // 6b. create_live_voice_session embeds SupportTicket VW-TKT-001 for admin and redacts financial ticket details for site_ops
    const voiceCaptures: Array<Record<string, unknown>> = [];
    const liveTicketVoiceClient = {
      ...harness.client,
      asServiceRole: {
        ...harness.client.asServiceRole,
        voice: {
          async createSession(opts: Record<string, unknown>) {
            voiceCaptures.push(opts);
            return {
              sessionId: `OAlive_tkt_${voiceCaptures.length}`,
              sdp: 'v=0\r\n',
              expiresAt: '2026-12-05T04:00:00Z',
              environment: 'live' as const,
            };
          },
          async endSession() {},
        },
      },
    };
    const adminLiveRes = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'create_live_voice_session', sdp: 'v=0\r\n', probe_only: true }),
      liveTicketVoiceClient
    );
    expect(adminLiveRes.status).toBe(200);
    expect(String(voiceCaptures[0]?.voiceInstructions ?? '')).toContain('VW-TKT-001');

    harness.setCurrentUser(USERS.ops);
    const opsLiveRes = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'create_live_voice_session', sdp: 'v=0\r\n', probe_only: true }),
      liveTicketVoiceClient
    );
    expect(opsLiveRes.status).toBe(200);
    expect(String(voiceCaptures[1]?.voiceInstructions ?? '')).not.toContain('VW-TKT-001');
    expect(String(voiceCaptures[1]?.voiceInstructions ?? '')).not.toContain('VW-FIN-01');
    harness.setCurrentUser(USERS.admin);

    // 7. RBAC: site_ops cannot create financial billing ticket, cannot post as_central_ops, cannot see billing ticket created by admin
    harness.setCurrentUser(USERS.ops);
    const opsCreateBilling = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_support_ticket',
        site_id: SITE_SOMA_MAIN,
        title: 'Billing Dispute',
        description: 'Unauthorized billing dispute',
        category: 'billing_dispute',
      }),
      harness.client
    );
    expect(opsCreateBilling.status).toBe(403);

    const opsList = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'list_support_tickets' }),
      harness.client
    );
    expect((await opsList.json()).tickets).toHaveLength(0);

    const opsReadAdminBilling = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'get_support_ticket', ticket_id: ticketId }),
      harness.client
    );
    expect(opsReadAdminBilling.status).toBe(403);

    // site_ops CAN open an operational service_issue ticket at their assigned site
    const opsServiceRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_support_ticket',
        site_id: SITE_SOMA_MAIN,
        title: 'Missed Recycling Pickup Dock A',
        description: 'Tuesday morning pickup was skipped.',
        category: 'service_issue',
        priority: 'high',
      }),
      harness.client
    );
    expect(opsServiceRes.status).toBe(201);
    const opsTicketId = (await opsServiceRes.json()).ticket.id as string;

    const opsSpoofCentral = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'reply_support_ticket',
        ticket_id: opsTicketId,
        message: 'Spoof central',
        as_central_ops: true,
      }),
      harness.client
    );
    expect(opsSpoofCentral.status).toBe(403);

    // Cross-org isolation: BayView CFO cannot view SoMa tickets
    harness.setCurrentUser(USERS.bayviewCfo);
    const bvList = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'list_support_tickets' }),
      harness.client
    );
    expect((await bvList.json()).tickets).toHaveLength(0);
    const bvGet = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'get_support_ticket', ticket_id: ticketId }),
      harness.client
    );
    expect(bvGet.status).toBe(404);
  });

  it('enforces server-authorized demo_presenter_status and executes end-to-end daily weight Watchdog lifecycle with concurrency, boundaries, rollover & RBAC isolation', async () => {
    const harness = buildSeededHarness();
    const PRESENTER = {
      id: '00000000-0000-4000-8000-000000000300',
      email: 'silvaguizado_arman01@student.smc.edu',
      full_name: 'Armando Presenter',
      role: 'admin',
    };
    const OTHER_ADMIN = {
      id: '00000000-0000-4000-8000-000000000399',
      email: 'other.admin@veriwaste.local',
      full_name: 'Other Admin',
      role: 'admin',
    };
    harness.store('UserAccessProfile').seed([
      {
        vw_id: '00000000-0000-4000-8000-000000000990',
        vw_user_id: PRESENTER.id,
        email: PRESENTER.email,
        display_name: PRESENTER.full_name,
        veriwaste_role: 'admin_smartwaste',
        org_id: ORG_SOMA,
        org_slug: 'org_soma',
        org_name: 'SoMa Food Court (Synthetic)',
        site_ids: [],
        active: true,
      },
      {
        vw_id: '00000000-0000-4000-8000-000000000991',
        vw_user_id: OTHER_ADMIN.id,
        email: OTHER_ADMIN.email,
        display_name: OTHER_ADMIN.full_name,
        veriwaste_role: 'admin_smartwaste',
        org_id: ORG_SOMA,
        org_slug: 'org_soma',
        org_name: 'SoMa Food Court (Synthetic)',
        site_ids: [],
        active: true,
      },
    ]);

    // 1. Server-authorized demo presenter check:
    // 1a. Authorized presenter in verified synthetic org -> enabled
    harness.setCurrentUser(PRESENTER);
    const presRes = await handleAuthHealthRequest(
      makeJsonReq({ action: 'demo_presenter_status' }),
      harness.client
    );
    expect(presRes.status).toBe(200);
    const presJson = await presRes.json();
    expect(presJson).toMatchObject({
      enabled: true,
      allowed_personas: ['worker', 'supervisor'],
      default_persona: 'worker',
      org_verified: true,
      presenter_verified: true,
    });

    // 1b. Non-allowlisted admin in same org -> disabled
    harness.setCurrentUser(OTHER_ADMIN);
    const otherAdminPres = await (
      await handleAuthHealthRequest(
        makeJsonReq({ action: 'demo_presenter_status' }),
        harness.client
      )
    ).json();
    expect(otherAdminPres.enabled).toBe(false);
    expect(otherAdminPres.presenter_verified).toBe(false);

    // 1c. site_ops & client_cfo -> disabled AND site_ops still blocked from Cases financial APIs
    harness.setCurrentUser(USERS.ops);
    const opsPres = await (
      await handleAuthHealthRequest(
        makeJsonReq({ action: 'demo_presenter_status' }),
        harness.client
      )
    ).json();
    expect(opsPres.enabled).toBe(false);
    const opsCasesDenied = await handleAuditsRequest(
      makeJsonReq({ action: 'list_audits' }),
      harness.client
    );
    expect(opsCasesDenied.status).toBe(403);

    harness.setCurrentUser(USERS.cfo);
    const cfoPres = await (
      await handleAuthHealthRequest(
        makeJsonReq({ action: 'demo_presenter_status' }),
        harness.client
      )
    ).json();
    expect(cfoPres.enabled).toBe(false);

    // 1d. Mutating org is_synthetic to false or missing defaults disables demo switcher immediately
    harness.setCurrentUser(PRESENTER);
    const orgRow = harness.store('Organization').allRows().find((o) => o.vw_id === ORG_SOMA)!;
    await harness.store('Organization').update(orgRow.id, { is_synthetic: false });
    const nonSynthPres = await (
      await handleAuthHealthRequest(
        makeJsonReq({ action: 'demo_presenter_status' }),
        harness.client
      )
    ).json();
    expect(nonSynthPres.enabled).toBe(false);
    expect(nonSynthPres.org_verified).toBe(false);
    await harness.store('Organization').update(orgRow.id, { is_synthetic: true });

    // 2. Demo Weight Setup: 180 kg measured today on SoMa Annex (+ draft/estimated/contradictory excluded)
    const todayLa = todayLocalDate('America/Los_Angeles');
    const createWtRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_ANNEX,
        ticket_number: 'WT-DEMO-180',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash',
        raw_weight: 180,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 Transfer',
        allocation_method: 'measured',
        destination_verified: false,
        transfer_date: todayLa,
      }),
      harness.client
    );
    expect(createWtRes.status).toBe(201);
    const tk180 = await createWtRes.json();

    // Seed non-qualifying tickets that MUST NOT be counted toward daily measured weight
    const estWtRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_ANNEX,
        ticket_number: 'WT-EST-100',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash',
        raw_weight: 100,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 Transfer',
        allocation_method: 'estimated',
        destination_verified: false,
        transfer_date: todayLa,
      }),
      harness.client
    );
    expect(estWtRes.status).toBe(201);

    harness.store('WeightTicket').seed([
      {
        vw_id: '00000000-0000-4000-8000-000000000811',
        org_id: ORG_SOMA,
        site_id: SITE_SOMA_ANNEX,
        ticket_number: 'WT-DRAFT-500',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash',
        raw_weight: 500,
        raw_unit: 'kg',
        normalized_kg: 500,
        destination_verified: false,
        ticket_status: 'draft',
        allocation_method: 'measured',
        transfer_date: todayLa,
        dedupe_fingerprint: 'fp-draft-500',
        created_at: new Date().toISOString(),
      },
      {
        vw_id: '00000000-0000-4000-8000-000000000812',
        org_id: ORG_SOMA,
        site_id: SITE_SOMA_ANNEX,
        ticket_number: 'WT-CONTRA-500',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash',
        raw_weight: 500,
        raw_unit: 'kg',
        normalized_kg: 500,
        destination_verified: true,
        ticket_status: 'contradictory',
        allocation_method: 'measured',
        transfer_date: todayLa,
        dedupe_fingerprint: 'fp-contra-500',
        created_at: new Date().toISOString(),
      },
      {
        vw_id: '00000000-0000-4000-8000-000000000813',
        org_id: ORG_SOMA,
        site_id: SITE_SOMA_ANNEX,
        ticket_number: 'WT-DUP-180',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash',
        raw_weight: 180,
        raw_unit: 'kg',
        normalized_kg: 180,
        destination_verified: false,
        ticket_status: 'pending_destination',
        allocation_method: 'measured',
        transfer_date: todayLa,
        dedupe_fingerprint: tk180.dedupe_fingerprint,
        created_at: new Date(Date.now() + 50).toISOString(),
      },
    ]);

    // 3. Propose via Spanish Ask LIVE utterance & clarify missing threshold
    const missingThreshRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'propose_assistant_action',
        utterance: 'Avísame si hoy superamos los residuos en este sitio',
        selected_site_id: SITE_SOMA_ANNEX,
        source: 'voice_live',
      }),
      harness.client
    );
    const missingThreshJson = await missingThreshRes.json();
    expect(missingThreshJson.needs_clarification).toBe(true);
    expect(missingThreshJson.missing_field).toBe('threshold_kg');

    const proposeRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'propose_assistant_action',
        utterance: 'Avísame si hoy superamos los 200 kilos de residuos en este sitio',
        selected_site_id: SITE_SOMA_ANNEX,
        source: 'voice_live',
      }),
      harness.client
    );
    const proposeJson = await proposeRes.json();
    expect(proposeJson.has_action).toBe(true);
    expect(proposeJson.proposal.action_type).toBe('create_watchdog_rule');
    expect(proposeJson.proposal.threshold_kg).toBe(200);
    expect(proposeJson.proposal.site_id).toBe(SITE_SOMA_ANNEX);

    // 4. Create persisted Watchdog rule via backend action
    const createRuleRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_watchdog_rule',
        site_id: SITE_SOMA_ANNEX,
        metric: 'daily_measured_weight_kg',
        threshold_kg: 200,
        source: 'voice_live',
      }),
      harness.client
    );
    expect(createRuleRes.status).toBe(201);
    const createdRuleJson = await createRuleRes.json();
    const ruleId = createdRuleJson.rule.id as string;
    expect(createdRuleJson.rule.last_observed_kg).toBe(180);
    expect(createdRuleJson.rule.last_evaluation_state).toBe('within_limit');
    expect(createdRuleJson.alert).toBeNull();

    // 5. Boundary check: adding +20 kg reaches EXACT 200 kg => strict `>` MUST NOT alert
    const tk20Res = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_ANNEX,
        ticket_number: 'WT-DEMO-20',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash',
        raw_weight: 20,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 Transfer',
        allocation_method: 'measured',
        destination_verified: false,
        transfer_date: todayLa,
      }),
      harness.client
    );
    const tk20 = await tk20Res.json();

    const evalExact200 = await handleWorkerDispatchRequest(
      makeJsonReq({
        action: 'evaluate_weight_watchdog',
        ticket_id: tk20.id,
        workflow_secret: 'test-wf-secret',
      }),
      harness.client,
      { configuredWorkflowSecret: 'test-wf-secret' }
    );
    expect(evalExact200.status).toBe(200);
    const exactJson = await evalExact200.json();
    expect(exactJson.results[0].observed_kg).toBe(200);
    expect(exactJson.results[0].exceeded).toBe(false);
    expect(harness.store('WatchdogAlert').allRows()).toHaveLength(0);

    // 6. Breach > 200 kg via FieldScan confirmed observation (+25 kg => 225 kg total) + duplicate replay + concurrency
    // Also remove WT-20 and register +45 kg cleanly so total is exact 180 + 45 = 225 kg!
    const wt20Row = harness.store('WeightTicket').allRows().find((w) => w.vw_id === tk20.id)!;
    await harness.store('WeightTicket').update(wt20Row.id, { ticket_status: 'superseded' });

    const tk45Res = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'create_weight_ticket',
        site_id: SITE_SOMA_ANNEX,
        ticket_number: 'WT-DEMO-45',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash',
        raw_weight: 45,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 Transfer',
        allocation_method: 'measured',
        destination_verified: false,
        transfer_date: todayLa,
      }),
      harness.client
    );
    const tk45 = await tk45Res.json();

    // Execute concurrent + duplicate evaluations via workflow secret
    const [rA, rB, rC] = await Promise.all([
      handleWorkerDispatchRequest(
        makeJsonReq({
          action: 'evaluate_weight_watchdog',
          ticket_id: tk45.id,
          workflow_secret: 'test-wf-secret',
        }),
        harness.client,
        { configuredWorkflowSecret: 'test-wf-secret' }
      ),
      handleWorkerDispatchRequest(
        makeJsonReq({
          action: 'evaluate_weight_watchdog',
          ticket_id: tk45.id,
          workflow_secret: 'test-wf-secret',
        }),
        harness.client,
        { configuredWorkflowSecret: 'test-wf-secret' }
      ),
      handleWorkerDispatchRequest(
        makeJsonReq({
          action: 'evaluate_weight_watchdog',
          ticket_id: tk45.id,
          workflow_secret: 'test-wf-secret',
        }),
        harness.client,
        { configuredWorkflowSecret: 'test-wf-secret' }
      ),
    ]);
    expect(rA.status).toBe(200);
    expect(rB.status).toBe(200);
    expect(rC.status).toBe(200);

    const allAlerts = harness.store('WatchdogAlert').allRows();
    expect(allAlerts).toHaveLength(1);
    expect(allAlerts[0]!.observed_kg).toBe(225);
    expect(allAlerts[0]!.threshold_kg).toBe(200);
    expect(allAlerts[0]!.ticket_ids).toEqual([tk180.id, tk45.id]);

    // 7. Crash recovery: simulate alert missing while rule remained updated, re-run recovers alert
    await harness.store('WatchdogAlert').delete(allAlerts[0]!.id);
    expect(harness.store('WatchdogAlert').allRows()).toHaveLength(0);
    await handleWorkerDispatchRequest(
      makeJsonReq({
        action: 'evaluate_weight_watchdog',
        ticket_id: tk45.id,
        workflow_secret: 'test-wf-secret',
      }),
      harness.client,
      { configuredWorkflowSecret: 'test-wf-secret' }
    );
    expect(harness.store('WatchdogAlert').allRows()).toHaveLength(1);

    // 8. Owner isolation: another admin in the SAME org cannot see, pause, or acknowledge presenter's rule/alert
    harness.setCurrentUser(OTHER_ADMIN);
    const otherList = await (
      await handleOpsAgentsRequest(makeJsonReq({ action: 'list_watchdogs' }), harness.client)
    ).json();
    expect(otherList.rules).toHaveLength(0);
    expect(otherList.alerts).toHaveLength(0);
    const otherToggle = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'toggle_watchdog_rule', rule_id: ruleId, status: 'paused' }),
      harness.client
    );
    expect(otherToggle.status).toBe(403);

    // Foreign site creation denied for site_ops (site_ops has access ONLY to SITE_SOMA_MAIN)
    harness.setCurrentUser(USERS.ops);
    const opsForeignRule = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_watchdog_rule',
        site_id: SITE_SOMA_ANNEX,
        metric: 'daily_measured_weight_kg',
        threshold_kg: 150,
      }),
      harness.client
    );
    expect(opsForeignRule.status).toBe(403);

    // 9. Pause & Reactivate as owner
    harness.setCurrentUser(PRESENTER);
    const pauseRes = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'toggle_watchdog_rule', rule_id: ruleId, status: 'paused' }),
      harness.client
    );
    expect(pauseRes.status).toBe(200);
    expect((await pauseRes.json()).rule.status).toBe('paused');

    // Evaluating while paused skips the paused rule
    const whilePausedRes = await (
      await handleWorkerDispatchRequest(
        makeJsonReq({
          action: 'evaluate_weight_watchdog',
          ticket_id: tk45.id,
          workflow_secret: 'test-wf-secret',
        }),
        harness.client,
        { configuredWorkflowSecret: 'test-wf-secret' }
      )
    ).json();
    expect(whilePausedRes.evaluated_rules).toBe(0);

    // Reactivate re-evaluates cleanly
    const reactivateRes = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'toggle_watchdog_rule', rule_id: ruleId, status: 'active' }),
      harness.client
    );
    expect(reactivateRes.status).toBe(200);
    expect((await reactivateRes.json()).rule.status).toBe('active');

    // 10. Civil-day rollover distinguishes yesterday's ticket vs tomorrow's no-data date
    const tomorrowDate = new Date(Date.now() + 36 * 60 * 60 * 1000);
    const evalRollover = await (
      await handleWorkerDispatchRequest(
        makeJsonReq({
          action: 'evaluate_weight_watchdog',
          ticket_id: tk45.id,
          workflow_secret: 'test-wf-secret',
        }),
        harness.client,
        { configuredWorkflowSecret: 'test-wf-secret', now: () => tomorrowDate }
      )
    ).json();
    expect(evalRollover.skipped_reason).toBe('ticket_not_on_current_civil_date');

    // 11. Revoked owner re-validation in background blocks evaluation with VW_FORBIDDEN trace
    const presProfile = harness
      .store('UserAccessProfile')
      .allRows()
      .find((p) => p.vw_user_id === PRESENTER.id)!;
    await harness.store('UserAccessProfile').update(presProfile.id, { active: false });
    const revokedEval = await (
      await handleWorkerDispatchRequest(
        makeJsonReq({
          action: 'evaluate_weight_watchdog',
          ticket_id: tk45.id,
          workflow_secret: 'test-wf-secret',
        }),
        harness.client,
        { configuredWorkflowSecret: 'test-wf-secret' }
      )
    ).json();
    expect(revokedEval.results[0].reason).toBe('owner_access_revoked');

    // 12. create_live_voice_session includes Watchdog summary for owner and isolates from other users
    const voiceCaptures2: Array<Record<string, unknown>> = [];
    const wdVoiceClient = {
      ...harness.client,
      asServiceRole: {
        ...harness.client.asServiceRole,
        voice: {
          async createSession(opts: Record<string, unknown>) {
            voiceCaptures2.push(opts);
            return {
              sessionId: `OAlive_wd_${voiceCaptures2.length}`,
              sdp: 'v=0\r\n',
              expiresAt: '2026-12-05T04:00:00Z',
              environment: 'live' as const,
            };
          },
          async endSession() {},
        },
      },
    };
    await harness.store('UserAccessProfile').update(presProfile.id, { active: true });
    harness.setCurrentUser(PRESENTER);
    await handleOpsAgentsRequest(
      makeJsonReq({ action: 'create_live_voice_session', sdp: 'v=0\r\n', probe_only: true }),
      wdVoiceClient
    );
    expect(String(voiceCaptures2[0]?.voiceInstructions ?? '')).toContain('225 kg > 200 kg');

    harness.setCurrentUser(OTHER_ADMIN);
    await handleOpsAgentsRequest(
      makeJsonReq({ action: 'create_live_voice_session', sdp: 'v=0\r\n', probe_only: true }),
      wdVoiceClient
    );
    expect(String(voiceCaptures2[1]?.voiceInstructions ?? '')).toContain(
      'No Watchdog rules configured yet.'
    );
    expect(String(voiceCaptures2[1]?.voiceInstructions ?? '')).toContain('[ACTIVE]');
    expect(String(voiceCaptures2[1]?.voiceInstructions ?? '')).toContain('Action Bridge');
    expect(String(voiceCaptures2[1]?.voiceInstructions ?? '')).toContain('NEVER delegate');
  });

  it('supports Invoice Discrepancy Watchdog end-to-end with DB verification receipts, worker sweep, unsupported refusal, and financial RBAC isolation', async () => {
    harness.setCurrentUser(USERS.admin);

    // 1. User exact Spanish discrepancy request proposes invoice_discrepancy watchdog
    const propRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'propose_assistant_action',
        utterance: 'Que me diga cada día, que me mande una alerta si es que aparece una discrepancia',
        selected_site_id: SITE_SOMA_MAIN,
        source: 'ask_chat',
      }),
      harness.client
    );
    expect(propRes.status).toBe(200);
    const propJson = await propRes.json();
    expect(propJson.has_action).toBe(true);
    expect(propJson.proposal.action_type).toBe('create_watchdog_rule');
    expect(propJson.proposal.metric).toBe('invoice_discrepancy');
    expect(propJson.proposal.threshold_minor).toBe(0);
    expect(propJson.proposal.site_id).toBe(SITE_SOMA_MAIN);

    // 2. Unsupported outbound email schedule gets honest refusal (never lies)
    const unsupportedRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'propose_assistant_action',
        utterance: 'Mándame un correo todos los lunes con el resumen',
        selected_site_id: SITE_SOMA_MAIN,
        source: 'voice_live',
      }),
      harness.client
    );
    expect(unsupportedRes.status).toBe(200);
    const unsupportedJson = await unsupportedRes.json();
    expect(unsupportedJson.has_action).toBe(false);
    expect(unsupportedJson.proposal).toBeNull();
    expect(typeof unsupportedJson.unsupported_reason).toBe('string');

    // 3. Seed an open discrepant InvoiceAudit + Finding on SITE_SOMA_MAIN
    const auditId = '77777777-7777-4777-8777-777777777701';
    const revId = '77777777-7777-4777-8777-777777777702';
    await harness.store('InvoiceAudit').create({
      vw_id: auditId,
      org_id: ORG_SOMA,
      site_id: SITE_SOMA_MAIN,
      invoice_number: 'INV-DISCREPANCY-99',
      vendor_name: 'Recology SF',
      latest_revision: 1,
      total_billed_minor: 50000,
      total_expected_minor: 42000,
      total_delta_minor: 8000,
      status: 'in_review',
      active_run_id: '77777777-7777-4777-8777-777777777703',
      calculation_manifest: {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    await harness.store('Finding').create({
      vw_id: '77777777-7777-4777-8777-777777777704',
      org_id: ORG_SOMA,
      audit_id: auditId,
      revision_id: revId,
      finding_code: 'OVERCHARGE',
      category: 'rate',
      severity: 'high',
      possible_minor: 8000,
      validated_minor: 8000,
      status: 'validated',
      summary: '$80.00 overcharge on commercial haul',
      formula_text: '500 - 420 = 80',
      citations: [],
      evidence_status: 'MATCHED',
    });

    // 4. create_watchdog_rule returns DB read-back verification receipt and triggers alert immediately
    const createRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_watchdog_rule',
        site_id: SITE_SOMA_MAIN,
        metric: 'invoice_discrepancy',
        threshold_kg: 0,
        threshold_minor: 0,
        source: 'ask_chat',
      }),
      harness.client
    );
    expect(createRes.status).toBe(201);
    const createJson = await createRes.json();
    expect(createJson.rule.metric).toBe('invoice_discrepancy');
    expect(createJson.rule.last_evaluation_state).toBe('alert_triggered');
    expect(createJson.rule.last_observed_minor).toBe(8000);
    expect(createJson.rule.last_discrepancy_count).toBe(1);
    expect(createJson.verification?.verified_in_db).toBe(true);
    expect(createJson.verification?.record_id).toBe(createJson.rule.id);
    expect(createJson.alert).not.toBeNull();
    expect(createJson.alert.observed_minor).toBe(8000);
    expect(createJson.alert.invoice_numbers).toEqual(['INV-DISCREPANCY-99']);

    // 5. run_watchdog_check verifies live DB status + persists fresh evaluation
    const checkRes = await handleOpsAgentsRequest(
      makeJsonReq({ action: 'run_watchdog_check', rule_id: createJson.rule.id }),
      harness.client
    );
    expect(checkRes.status).toBe(200);
    const checkJson = await checkRes.json();
    expect(checkJson.verification?.verified_in_db).toBe(true);
    expect(checkJson.rule.id).toBe(createJson.rule.id);
    expect(checkJson.rule.last_observed_minor).toBe(8000);

    // 6. Autonomous worker evaluate_discrepancy_watchdog & cron_tick daily_watchdog_sweep deduplicate per day
    const workerRes = await handleWorkerDispatchRequest(
      makeJsonReq({
        action: 'evaluate_discrepancy_watchdog',
        audit_id: auditId,
        workflow_secret: 'test-wf-secret',
      }),
      harness.client,
      { configuredWorkflowSecret: 'test-wf-secret' }
    );
    expect(workerRes.status).toBe(200);
    const workerJson = await workerRes.json();
    expect(workerJson.evaluated_rules).toBe(1);
    expect(harness.store('WatchdogAlert').allRows()).toHaveLength(1);

    const cronRes = await handleWorkerDispatchRequest(
      makeJsonReq({
        action: 'cron_tick',
        job_name: 'daily_watchdog_sweep',
        workflow_secret: 'test-wf-secret',
      }),
      harness.client,
      { configuredWorkflowSecret: 'test-wf-secret' }
    );
    expect(cronRes.status).toBe(200);
    const cronJson = await cronRes.json();
    expect(cronJson.summary.daily_watchdog_sweep.evaluated_rules).toBe(1);

    // 7. RBAC fail-closed: site_ops cannot propose or create invoice_discrepancy watchdogs
    harness.setCurrentUser(USERS.ops);
    const opsPropRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'propose_assistant_action',
        utterance: 'Avísame si aparece una discrepancia',
        selected_site_id: SITE_SOMA_MAIN,
      }),
      harness.client
    );
    expect(opsPropRes.status).toBe(200);
    const opsPropJson = await opsPropRes.json();
    expect(opsPropJson.has_action).toBe(false);
    expect(opsPropJson.denied_reason).toContain('cannot configure financial invoice discrepancy');

    const opsCreateRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_watchdog_rule',
        site_id: SITE_SOMA_MAIN,
        metric: 'invoice_discrepancy',
        threshold_kg: 0,
        threshold_minor: 0,
      }),
      harness.client
    );
    expect(opsCreateRes.status).toBe(403);

    // 8. History-aware "Create a card", semantic InvokeLLM fallback + RBAC enforcement, and live voice per-site KPI snapshot
    harness.setCurrentUser(USERS.admin);
    const historyFollowupRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'propose_assistant_action',
        utterance: 'Create a card',
        selected_site_id: SITE_SOMA_MAIN,
        source: 'voice_live',
        recent_history: [
          { role: 'user', text: 'Why is there an overcharge on SoMa Main Plaza?' },
          { role: 'assistant', text: 'There is an open invoice discrepancy.' },
        ],
      }),
      harness.client
    );
    expect(historyFollowupRes.status).toBe(200);
    const historyFollowupJson = await historyFollowupRes.json();
    expect(historyFollowupJson.has_action).toBe(true);
    expect(historyFollowupJson.proposal.action_type).toBe('create_watchdog_rule');
    expect(historyFollowupJson.proposal.metric).toBe('invoice_discrepancy');
    expect(historyFollowupJson.proposal.site_id).toBe(SITE_SOMA_MAIN);

    // Semantic InvokeLLM fallback resolves conversational watchdog phrasing while respecting site_ops RBAC
    const clientWithLlm = harness.client as typeof harness.client & {
      asServiceRole: typeof harness.client.asServiceRole & {
        integrations?: { Core?: { InvokeLLM?: (opts: unknown) => Promise<unknown> } };
        voice?: {
          createSession: (opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
          endSession: (id: string) => Promise<void>;
        };
      };
    };
    const origIntegrations = clientWithLlm.asServiceRole.integrations;
    const origVoice = clientWithLlm.asServiceRole.voice;
    const liveCaptures: Array<Record<string, unknown>> = [];

    clientWithLlm.asServiceRole.integrations = {
      Core: {
        InvokeLLM: async () => ({
          action_type: 'create_watchdog_rule',
          watchdog_metric: 'invoice_discrepancy',
          site_name: 'SoMa Main Plaza',
        }),
      },
    };
    clientWithLlm.asServiceRole.voice = {
      createSession: async (opts) => {
        liveCaptures.push(opts);
        return {
          sessionId: 'sess-kpi-1',
          sdp: 'v=0\r\ns=-\r\n',
          expiresAt: '2026-12-05T00:00:00Z',
          environment: 'prod',
        };
      },
      endSession: async () => {},
    };

    try {
      const llmAdminRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'propose_assistant_action',
          utterance: 'Please build a confirmation card for that issue',
          selected_site_id: SITE_SOMA_MAIN,
          source: 'voice_live',
        }),
        harness.client
      );
      expect(llmAdminRes.status).toBe(200);
      const llmAdminJson = await llmAdminRes.json();
      expect(llmAdminJson.has_action).toBe(true);
      expect(llmAdminJson.proposal.action_type).toBe('create_watchdog_rule');
      expect(llmAdminJson.proposal.metric).toBe('invoice_discrepancy');

      // RBAC fail-closed: even if InvokeLLM classifies as invoice_discrepancy, site_ops MUST be denied!
      harness.setCurrentUser(USERS.ops);
      const llmOpsRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'propose_assistant_action',
          utterance: 'Please build a confirmation card for that issue',
          selected_site_id: SITE_SOMA_MAIN,
          source: 'voice_live',
        }),
        harness.client
      );
      expect(llmOpsRes.status).toBe(200);
      const llmOpsJson = await llmOpsRes.json();
      expect(llmOpsJson.has_action).toBe(false);
      expect(llmOpsJson.denied_reason).toContain('cannot configure financial invoice discrepancy');

      harness.setCurrentUser(USERS.admin);
      const voiceRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'create_live_voice_session',
          sdp: 'v=0\r\n',
          selected_site_id: SITE_SOMA_MAIN,
          probe_only: true,
        }),
        harness.client
      );
      expect(voiceRes.status).toBe(200);
      const viStr = String(liveCaptures[0]?.voiceInstructions ?? '');
      expect(viStr).toContain('Per-site live KPIs:');
      expect(viStr).toContain('NEVER say "Oh, something strange happened"');
      expect(viStr).toContain('minimize the chat drawer anytime');
    } finally {
      clientWithLlm.asServiceRole.integrations = origIntegrations;
      clientWithLlm.asServiceRole.voice = origVoice;
    }
  });
});
