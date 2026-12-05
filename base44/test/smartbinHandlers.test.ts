import { describe, expect, it } from 'vitest';
import { createMockBase44Client, makeJsonReq } from './mockBase44Client';
import { handleAuthHealthRequest } from '../functions/vw-auth-health/handler';
import { handleUploadsRequest } from '../functions/vw-uploads/handler';
import { handleEvidenceRequest } from '../functions/vw-evidence/handler';
import { handleRscoDepositsRequest } from '../functions/vw-rsco-deposits/handler';
import { handleOpsAgentsRequest } from '../functions/vw-ops-agents/handler';

const ORG_ID = '10000000-0000-4000-8000-000000000101';
const SITE_SF_1 = '10000000-0000-4000-8000-000000000201';
const SITE_SF_2 = '10000000-0000-4000-8000-000000000202';
const SITE_OAK = '10000000-0000-4000-8000-000000000203';
const ADMIN_ID = '10000000-0000-4000-8000-000000000300';
const WORKER_ID = '10000000-0000-4000-8000-000000000302';
const SUP_ID = '10000000-0000-4000-8000-000000000303';
const CFO_ID = '10000000-0000-4000-8000-000000000304';

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

function setupSmartBinMock() {
  const mock = createMockBase44Client({
    id: ADMIN_ID,
    email: 'admin@smartbin.local',
    full_name: 'Admin',
    role: 'admin',
  });

  mock.store('Organization').seed([
    {
      vw_id: ORG_ID,
      slug: 'org_smartbin_sf',
      name: 'SmartBin SF Pilot',
      currency: 'USD',
      timezone: 'America/Los_Angeles',
      is_synthetic: true,
    },
  ]);

  mock.store('Site').seed([
    {
      vw_id: SITE_SF_1,
      org_id: ORG_ID,
      vendor_account_number: 'SB-SF-001',
      vendor_name: 'Recology SF',
      name: 'Bayfront Cafe · SF',
      address_line1: '450 Howard St',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94105',
      customer_class: 'commercial',
      has_compactor: false,
      bins_config: [
        { bin_id: 'BIN-C1', stream: 'compost', bin_count: 2, bin_capacity_cy: 3, pickups_per_week: 3, has_compactor: false },
        { bin_id: 'BIN-R1', stream: 'recycling', bin_count: 2, bin_capacity_cy: 3, pickups_per_week: 3, has_compactor: false },
      ],
      service_config: { weekend_service: false, excess_cardboard_basis: 'ceil_8cuft', service_days: ['Mon'] },
      effective_from: '2026-01-01',
    },
    {
      vw_id: SITE_SF_2,
      org_id: ORG_ID,
      vendor_account_number: 'SB-SF-002',
      vendor_name: 'Recology SF',
      name: 'SoMa Test Kitchen · SF',
      address_line1: '780 Valencia St',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94110',
      customer_class: 'commercial',
      has_compactor: false,
      bins_config: [
        { bin_id: 'BIN-K-C1', stream: 'compost', bin_count: 1, bin_capacity_cy: 2, pickups_per_week: 3, has_compactor: false },
      ],
      service_config: { weekend_service: false, excess_cardboard_basis: 'ceil_8cuft', service_days: ['Tue'] },
      effective_from: '2026-01-01',
    },
  ]);

  mock.store('UserAccessProfile').seed([
    {
      vw_id: ADMIN_ID,
      vw_user_id: ADMIN_ID,
      email: 'admin@smartbin.local',
      display_name: 'SmartBin Admin',
      org_id: ORG_ID,
      org_slug: 'org_smartbin_sf',
      org_name: 'SmartBin SF Pilot',
      veriwaste_role: 'admin_smartwaste',
      site_ids: [SITE_SF_1, SITE_SF_2, SITE_OAK],
      active: true,
    },
    {
      vw_id: WORKER_ID,
      vw_user_id: WORKER_ID,
      email: 'worker@smartbin.local',
      display_name: 'SF Worker',
      org_id: ORG_ID,
      org_slug: 'org_smartbin_sf',
      org_name: 'SmartBin SF Pilot',
      veriwaste_role: 'site_ops',
      site_ids: [SITE_SF_1],
      active: true,
    },
    {
      vw_id: SUP_ID,
      vw_user_id: SUP_ID,
      email: 'supervisor@smartbin.local',
      display_name: 'SF Supervisor',
      org_id: ORG_ID,
      org_slug: 'org_smartbin_sf',
      org_name: 'SmartBin SF Pilot',
      veriwaste_role: 'zwf_partner',
      site_ids: [SITE_SF_1, SITE_SF_2, SITE_OAK],
      active: true,
    },
    {
      vw_id: CFO_ID,
      vw_user_id: CFO_ID,
      email: 'cfo@smartbin.local',
      display_name: 'SF CFO',
      org_id: ORG_ID,
      org_slug: 'org_smartbin_sf',
      org_name: 'SmartBin SF Pilot',
      veriwaste_role: 'client_cfo',
      site_ids: [SITE_SF_1],
      active: true,
    },
  ]);

  return mock;
}

async function uploadBinPhoto(
  client: ReturnType<typeof setupSmartBinMock>['client'],
  siteId: string,
  idemKey: string
): Promise<string> {
  const form = new FormData();
  form.set('action', 'upload_direct');
  form.set('site_id', siteId);
  form.set('purpose', 'bin_photo');
  form.set('idempotency_key', idemKey);
  form.set('file', new File([PNG_BYTES], `${idemKey}.png`, { type: 'image/png' }));

  const req = new Request('https://smartbin.test/vw-uploads', {
    method: 'POST',
    body: form,
  });
  const res = await handleUploadsRequest(req, client);
  expect(res.status).toBe(201);
  const body = await res.json();
  return body.object_id as string;
}

describe('SmartBin backend handlers (T07 & follow-up guards)', () => {
  it('returns ready health without deleted VeriWaste entities and validates demo presenter org', async () => {
    const mock = setupSmartBinMock();

    const readyRes = await handleAuthHealthRequest(
      makeJsonReq({ action: 'health_ready' }),
      mock.client
    );
    expect(readyRes.status).toBe(200);
    const ready = await readyRes.json();
    expect(ready.status).toBe('ready');
    expect(ready.db_ok).toBe(true);
    expect(ready.object_store_ok).toBe(true);
    expect(ready.worker_heartbeat_ok).toBe(true);

    const demoRes = await handleAuthHealthRequest(
      makeJsonReq({ action: 'demo_presenter_status' }),
      mock.client
    );
    expect(demoRes.status).toBe(200);
    const demo = await demoRes.json();
    expect(demo.enabled).toBe(true);
    expect(demo.org_verified).toBe(true);
  });

  it('executes upload -> createEvidence -> confirmEvidence -> auto CorrectiveAction -> Supervisor follow-up closure with strict guards', async () => {
    const mock = setupSmartBinMock();

    // Worker uploads & confirms contamination at SITE_SF_1
    mock.setCurrentUser({ id: WORKER_ID, email: 'worker@smartbin.local', role: 'user' });
    const obj1 = await uploadBinPhoto(mock.client, SITE_SF_1, 'idem-contam-1');

    const evCreateRes = await handleEvidenceRequest(
      makeJsonReq({
        action: 'create_evidence',
        site_id: SITE_SF_1,
        bin_id: 'BIN-C1',
        stream: 'compost',
        phase: 'pre_pickup',
        captured_at_utc: '2026-12-05T18:00:00Z',
        object_id: obj1,
        fill_band: '50_75',
        quality_status: 'ok',
        proposed_labels: [],
      }),
      mock.client
    );
    expect(evCreateRes.status).toBe(201);
    const ev1 = await evCreateRes.json();

    const evConfirmRes = await handleEvidenceRequest(
      makeJsonReq({
        action: 'confirm_evidence',
        evidence_id: ev1.id,
        expected_version: ev1.expected_version,
        confirmed_labels: [
          { material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited', confidence: 0.95 },
        ],
        quality_status: 'ok',
        fill_band: '50_75',
        reason: 'Glass bottle observed in compost',
      }),
      mock.client
    );
    expect(evConfirmRes.status).toBe(200);

    // Supervisor sees evidence and auto-created open corrective action
    mock.setCurrentUser({ id: SUP_ID, email: 'supervisor@smartbin.local', role: 'user' });
    const summaryRes = await handleRscoDepositsRequest(
      makeJsonReq({ action: 'get_rsco_summary', site_id: SITE_SF_1 }),
      mock.client
    );
    expect(summaryRes.status).toBe(200);
    const summary = await summaryRes.json();
    expect(summary.evidence).toHaveLength(1);
    expect(summary.corrective_actions).toHaveLength(1);
    const caId = summary.corrective_actions[0].id as string;

    // Guard 1: client_cfo (canEditRsco=false) cannot close corrective action -> 403
    mock.setCurrentUser({ id: CFO_ID, email: 'cfo@smartbin.local', role: 'user' });
    const cfoCloseRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'close_corrective_action',
        action_id: caId,
        followup_photo_id: ev1.id,
        closure_notes: 'CFO attempt',
        verify: true,
      }),
      mock.client
    );
    expect(cfoCloseRes.status).toBe(403);

    // Guard 1b: site_ops cannot access unauthorized SITE_SF_2 -> 403
    mock.setCurrentUser({ id: WORKER_ID, email: 'worker@smartbin.local', role: 'user' });
    const workerOutOfScope = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'get_rsco_summary',
        site_id: SITE_SF_2,
      }),
      mock.client
    );
    expect(workerOutOfScope.status).toBe(403);

    // Guard 2: reusing source evidence as followup_photo_id -> rejected
    mock.setCurrentUser({ id: SUP_ID, email: 'supervisor@smartbin.local', role: 'user' });
    const reuseRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'close_corrective_action',
        action_id: caId,
        followup_photo_id: ev1.id,
        closure_notes: 'Reuse source photo',
      }),
      mock.client
    );
    expect(reuseRes.status).toBe(400);

    // Guard 3: cross-site follow-up photo rejected -> 403
    const objSite2 = await uploadBinPhoto(mock.client, SITE_SF_2, 'idem-site2-photo');
    const ev2CreateRes = await handleEvidenceRequest(
      makeJsonReq({
        action: 'create_evidence',
        site_id: SITE_SF_2,
        bin_id: 'BIN-K-C1',
        stream: 'compost',
        phase: 'post_pickup',
        captured_at_utc: '2026-12-05T18:05:00Z',
        object_id: objSite2,
        fill_band: '0_25',
        quality_status: 'ok',
        proposed_labels: [],
      }),
      mock.client
    );
    expect(ev2CreateRes.status).toBe(201);
    const evSite2 = await ev2CreateRes.json();
    const ev2ConfirmRes = await handleEvidenceRequest(
      makeJsonReq({
        action: 'confirm_evidence',
        evidence_id: evSite2.id,
        expected_version: evSite2.expected_version,
        confirmed_labels: [{ material_code: 'COMPOST_FOOD_SCRAPS', category: 'accepted', confidence: 0.95 }],
        quality_status: 'ok',
        fill_band: '0_25',
      }),
      mock.client
    );
    expect(ev2ConfirmRes.status).toBe(200);
    const crossSiteCloseRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'close_corrective_action',
        action_id: caId,
        followup_photo_id: evSite2.id,
        closure_notes: 'Cross-site photo attempt',
      }),
      mock.client
    );
    expect(crossSiteCloseRes.status).toBe(403);

    // Guard 4: unconfirmed follow-up photo on same site rejected -> 400
    const objUnconfirmed = await uploadBinPhoto(mock.client, SITE_SF_1, 'idem-unconf');
    const evUnconfRes = await handleEvidenceRequest(
      makeJsonReq({
        action: 'create_evidence',
        site_id: SITE_SF_1,
        bin_id: 'BIN-C1',
        stream: 'compost',
        phase: 'audit_sample',
        captured_at_utc: '2026-12-05T18:08:00Z',
        object_id: objUnconfirmed,
        fill_band: '25_50',
        quality_status: 'ok',
        proposed_labels: [],
      }),
      mock.client
    );
    expect(evUnconfRes.status).toBe(201);
    const evUnconf = await evUnconfRes.json();
    const unconfCloseRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'close_corrective_action',
        action_id: caId,
        followup_photo_id: evUnconf.id,
        closure_notes: 'Unconfirmed photo attempt',
      }),
      mock.client
    );
    expect(unconfCloseRes.status).toBe(400);

    // Valid follow-up: confirm same-site follow-up photo and close corrective action -> verified!
    const confirmFollowupRes = await handleEvidenceRequest(
      makeJsonReq({
        action: 'confirm_evidence',
        evidence_id: evUnconf.id,
        expected_version: evUnconf.expected_version,
        confirmed_labels: [{ material_code: 'COMPOST_FOOD_SCRAPS', category: 'accepted', confidence: 0.95 }],
        quality_status: 'ok',
        fill_band: '25_50',
        reason: 'Glass removed from compost bin',
      }),
      mock.client
    );
    expect(confirmFollowupRes.status).toBe(200);
    const validCloseRes = await handleRscoDepositsRequest(
      makeJsonReq({
        action: 'close_corrective_action',
        action_id: caId,
        followup_photo_id: evUnconf.id,
        closure_notes: 'Glass removed and bin re-checked',
      }),
      mock.client
    );
    expect(validCloseRes.status).toBe(200);
    const closed = await validCloseRes.json();
    expect(closed.status).toBe('verified');
    expect(closed.followup_photo_id).toBe(evUnconf.id);

    // Signed URL works for authorized supervisor
    const signedRes = await handleUploadsRequest(
      makeJsonReq({ action: 'get_signed_url', object_id: obj1 }),
      mock.client
    );
    expect(signedRes.status).toBe(200);
    const signedJson = await signedRes.json();
    expect(signedJson.signed_url).toMatch(/^https:\/\//);
  });

  it('vw-ops-agents serves create_live_voice_session, end_live_voice_session, ask_assistant_llm, and ask_assistant_tts with SmartBin RBAC scoping', async () => {
    const mock = setupSmartBinMock();
    const createCalls: Array<Record<string, unknown>> = [];
    const endedSessionIds: string[] = [];

    const clientAsSrv = mock.client.asServiceRole as unknown as Record<string, unknown>;
    clientAsSrv.voice = {
      async createSession(options: Record<string, unknown>) {
        createCalls.push(options);
        return {
          sessionId: 'sb-live-sess-1',
          sdp: 'v=0\r\nanswer\r\n',
          expiresAt: '2026-12-06T00:00:00Z',
          environment: 'live' as const,
        };
      },
      async endSession(sessionId: string) {
        endedSessionIds.push(sessionId);
      },
    };
    clientAsSrv.integrations = {
      ...(mock.client.asServiceRole.integrations ?? {}),
      Core: {
        ...mock.client.asServiceRole.integrations.Core,
        async InvokeLLM() {
          return { text: 'Put empty glass bottles in the blue recycling bin.' };
        },
      },
    };
    clientAsSrv.aiGateway = {
      connection() {
        return {
          baseURL: 'https://gateway.mock.local',
          token: 'tok-mock',
          headers: {},
        };
      },
    };

    // Worker scoped ONLY to SITE_SF_1 must NOT see SITE_SF_2 in voiceInstructions
    mock.setCurrentUser({ id: WORKER_ID, email: 'worker@smartbin.local', role: 'user' });
    const liveRes = await handleOpsAgentsRequest(
      makeJsonReq({
        action: 'create_live_voice_session',
        sdp: 'v=0\r\noffer\r\n',
        mcp_profile_id: '6b12f9a07e7914de2426f670',
        selected_site_id: SITE_SF_1,
        camera_vision: {
          detected_item: 'Empty green glass bottle',
          visible_bin_stream: 'compost',
          recommended_bin: 'recycling',
          matched_bin_id: 'BIN-C1',
          is_wrong_bin: true,
          fill_band: '25_50',
          material_codes: ['CONTAM_GLASS_IN_COMPOST'],
          action_instruction: 'Move glass bottle to blue recycling bin.',
        },
      }),
      mock.client
    );
    expect(liveRes.status).toBe(200);
    const liveJson = await liveRes.json();
    expect(liveJson.ok).toBe(true);
    expect(liveJson.voiceModel).toBe('gpt_live_1');
    expect(liveJson.voice).toBe('cedar');

    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]!.mcpProfileId).toBe('6b1481aa4d8b5efc5e182162');
    expect(createCalls[0]!.voiceModel).toBe('gpt_live_1');
    expect(createCalls[0]!.agentModel).toBe('gpt_6_luna');
    const instructions = String(createCalls[0]!.voiceInstructions ?? '');
    const agentInstructions = String(createCalls[0]!.agentInstructions ?? '');
    expect(instructions).toContain('Bayfront Cafe · SF');
    expect(instructions).toContain('LIVE CAMERA VISION SNAPSHOT');
    expect(instructions).toContain('Empty green glass bottle');
    expect(instructions).toContain('NEVER delegate');
    expect(instructions).not.toContain('SoMa Test Kitchen · SF');
    expect(agentInstructions).toContain('Do not call tools');

    // Camera vision analyzes frame, enforces SF rules, enforces RBAC 403, and abstains outside SF
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://gateway.mock.local/audio/speech')) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
        });
      }
      if (url.startsWith('https://gateway.mock.local/chat/completions')) {
        return new Response(
          JSON.stringify({
            model: 'gemini-3.8-flash',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    detected_item: 'Empty glass bottle',
                    matched_sf_rule_id: 'empty_glass_bottle',
                    visible_bin_stream: 'compost',
                    recommended_bin: 'recycling',
                    fill_band: '25_50',
                    quality_status: 'ok',
                    material_codes: ['GLASS_BOTTLE_CLEAN'],
                    confidence: 0.94,
                    headline: 'Glass bottle in compost',
                    action_instruction: 'Move to blue recycling.',
                    spoken_feedback: 'Move glass bottle to blue recycling.',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;
    try {
      const deniedVisionRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'analyze_camera_frame',
          site_id: SITE_SF_2,
          image_base64: 'dGVzdA==',
        }),
        mock.client
      );
      expect(deniedVisionRes.status).toBe(403);

      const sfVisionRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'analyze_camera_frame',
          site_id: SITE_SF_1,
          image_base64: 'data:image/jpeg;base64,dGVzdA==',
        }),
        mock.client
      );
      expect(sfVisionRes.status).toBe(200);
      const sfVision = await sfVisionRes.json();
      expect(sfVision.recommended_bin).toBe('recycling');
      expect(sfVision.is_wrong_bin).toBe(true);
      expect(sfVision.material_codes).toEqual(['CONTAM_GLASS_IN_COMPOST']);
      expect(sfVision.matched_bin_id).toBe('BIN-C1');
      expect(sfVision.source_url).toBe('https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty');

      mock.setCurrentUser({ id: ADMIN_ID, email: 'admin@smartbin.local', role: 'admin' });
      await mock.client.asServiceRole.entities.Site.create({
        vw_id: SITE_OAK,
        org_id: ORG_ID,
        vendor_account_number: 'SB-OAK-001',
        vendor_name: 'WM Alameda',
        name: 'Oakland Depot · Non-SF',
        address_line1: '1200 Broadway',
        city: 'Oakland',
        state: 'CA',
        postal_code: '94612',
        customer_class: 'commercial',
        has_compactor: false,
        bins_config: [
          { bin_id: 'BIN-OAK-R1', stream: 'recycling', bin_count: 1, bin_capacity_cy: 4, pickups_per_week: 2, has_compactor: false },
        ],
        service_config: { weekend_service: false, excess_cardboard_basis: 'ceil_8cuft', service_days: ['Mon'] },
        effective_from: '2026-01-01',
      });
      const oakVisionRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'analyze_camera_frame',
          site_id: SITE_OAK,
          image_base64: 'dGVzdA==',
        }),
        mock.client
      );
      expect(oakVisionRes.status).toBe(200);
      const oakVision = await oakVisionRes.json();
      expect(oakVision.recommended_bin).toBe('abstain');
      expect(oakVision.abstained).toBe(true);
      expect(oakVision.source_url).toBeNull();

      // When GPS detected_location is outside SF (e.g., Santa Monica), abstain even on SF site
      const smOverrideVisionRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'analyze_camera_frame',
          site_id: SITE_SF_1,
          image_base64: 'dGVzdA==',
          detected_location: {
            source: 'gps',
            city: 'Santa Monica',
            state: 'CA',
            is_san_francisco: false,
          },
        }),
        mock.client
      );
      expect(smOverrideVisionRes.status).toBe(200);
      const smVision = await smOverrideVisionRes.json();
      expect(smVision.recommended_bin).toBe('abstain');
      expect(smVision.abstained).toBe(true);
      expect(smVision.headline).toContain('Unverified city');

      // Test resolve_location_context (SF auto-match vs Santa Monica out-of-area)
      const sfGpsRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'resolve_location_context',
          latitude: 37.7897,
          longitude: -122.3942,
        }),
        mock.client
      );
      expect(sfGpsRes.status).toBe(200);
      const sfGps = await sfGpsRes.json();
      expect(sfGps.is_san_francisco).toBe(true);
      expect(sfGps.auto_matched_site).toBe(true);
      expect(sfGps.nearest_site_id).toBe(SITE_SF_1);

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            address: { city: 'Santa Monica', 'ISO3166-2-lvl4': 'US-CA', country_code: 'us' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;
      const smGpsRes = await handleOpsAgentsRequest(
        makeJsonReq({
          action: 'resolve_location_context',
          latitude: 34.0195,
          longitude: -118.4912,
        }),
        mock.client
      );
      expect(smGpsRes.status).toBe(200);
      const smGps = await smGpsRes.json();
      expect(smGps.city).toBe('Santa Monica');
      expect(smGps.state).toBe('CA');
      expect(smGps.is_san_francisco).toBe(false);
      expect(smGps.auto_matched_site).toBe(false);

      mock.setCurrentUser({ id: WORKER_ID, email: 'worker@smartbin.local', role: 'user' });
      const endRes = await handleOpsAgentsRequest(
        makeJsonReq({ action: 'end_live_voice_session', session_id: 'sb-live-sess-1' }),
        mock.client
      );
      expect(endRes.status).toBe(200);
      expect(endedSessionIds).toContain('sb-live-sess-1');

      const llmRes = await handleOpsAgentsRequest(
        makeJsonReq({ action: 'ask_assistant_llm', prompt: 'Where does glass go?' }),
        mock.client
      );
      expect(llmRes.status).toBe(200);
      const llmJson = await llmRes.json();
      expect(llmJson.text).toContain('blue recycling bin');

      const ttsRes = await handleOpsAgentsRequest(
        makeJsonReq({ action: 'ask_assistant_tts', text: 'Use blue recycling.', locale: 'en' }),
        mock.client
      );
      expect(ttsRes.status).toBe(200);
      const ttsJson = await ttsRes.json();
      expect(ttsJson.model).toBe('gpt_4o_mini_tts');
      expect(ttsJson.mime_type).toBe('audio/mpeg');
      expect(typeof ttsJson.audio_base64).toBe('string');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
