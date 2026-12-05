import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { LocalObjectStore, M1ModelRouter, readZipEntries } from '@veriwaste/adapters';
import type { BuiltApiApp } from '@veriwaste/api/dist/app.js';
import type {
  AuthMeResponse,
  CreateFieldSessionRequest,
  FieldCaptureSession,
  FieldSessionDetailResponse,
  FinalizeFieldSessionResponse,
  IngestCaptureEventRequest,
  IngestCaptureEventResponse,
} from '@veriwaste/contracts';
import { dispatchClaimedOutbox, type ClaimedOutboxRow } from '../../apps/worker/dist/outbox.js';
import {
  Base44SdkAdapter,
  buildSemanticManifest,
  compareSemanticManifests,
  VeriWasteLocalAdapter,
} from '../../packages/fieldscan-ui/dist/index.js';
import { generateSyntheticInvoicePdf } from './generators/pdfGenerator.js';
import {
  buildMultipart,
  createIsolatedEnv,
  executeOrAwaitAuditJob,
  getGitCommitSha,
  loginViaApi,
  makeDefaultWorkerConfig,
  uploadEvidenceObject,
} from './helpers.js';
import type { MatrixCaseResult } from './matrixTypes.js';
import { getFixturesRoot, resolveRepoPath } from './paths.js';

export async function runAllWalkthroughs(params: {
  built: BuiltApiApp;
  migratorPool: Pool;
  objectRoot: string;
  appUrl: string;
}): Promise<MatrixCaseResult[]> {
  const { built, migratorPool, objectRoot, appUrl } = params;
  const fixturesRoot = getFixturesRoot();
  const commit = getGitCommitSha();
  const objectStore = new LocalObjectStore(objectRoot);
  const modelRouter = new M1ModelRouter({
    localModelUrl: null,
    replayMode: false,
    inferenceConcurrency: 1,
  });
  const workerConfig = makeDefaultWorkerConfig(objectRoot, appUrl);
  const results: MatrixCaseResult[] = [];

  const runWalkthrough = async (
    testId: string,
    fixture: string,
    fn: () => Promise<{ expected: unknown; observed: unknown }>
  ) => {
    const start = Date.now();
    try {
      const { expected, observed } = await fn();
      results.push({
        test_id: testId,
        category: 'WALKTHROUGH',
        levels: ['I', 'M'],
        status: 'PASS',
        execution_mode: 'SIMULATED',
        execution_profile: 'synthetic_local',
        provider_mode: 'deterministic_local',
        fixture,
        expected,
        observed,
        duration_ms: Date.now() - start,
        evidence_refs: [`manifests/${testId}.json`],
        commit,
      });
    } catch (err) {
      results.push({
        test_id: testId,
        category: 'WALKTHROUGH',
        levels: ['I', 'M'],
        status: 'FAIL',
        execution_mode: 'SIMULATED',
        execution_profile: 'synthetic_local',
        provider_mode: 'deterministic_local',
        fixture,
        expected: { passed: true },
        observed: { passed: false },
        duration_ms: Date.now() - start,
        evidence_refs: [],
        error: err instanceof Error ? err.stack || err.message : String(err),
        commit,
      });
    }
  };

  // Walkthrough A: Documented Billing Error (§15.A)
  await runWalkthrough('WALKTHROUGH-A', 'VW-FIN-01 + access_gate', async () => {
    const env = await createIsolatedEnv({
      migratorPool,
      objectRoot,
      seedDefaultRule: true,
    });
    try {
      const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
      const ops = await loginViaApi(built.app, env.opsEmail, env.password);

      // Seed access_gate contract rule on site1
      await migratorPool.query(
        `INSERT INTO contract_rules (
           id, org_id, site_id, contract_code, revision, rule_id, rule_type,
           page_number, clause_text, typed_rule, unit, priority, precedence_tier,
           vendor_account_number, effective_from, effective_to, status, citation, approved_by, approved_at
         ) VALUES (
           $1, $2, $3, 'MX-REC-2026', 1, 'REC_ACCESS_GATE_2026', 'access_gate',
           4, 'Access gate mechanism $18.64 per use with verified physical proof',
           '{"unit_rate_minor":1864}'::jsonb, 'USD/use', 90, 10, 'REC-SOMA-001', '2026-01-01', NULL, 'approved', 'Contract MX-REC-2026 p.4', $4, now()
         )`,
        [randomUUID(), env.orgId, env.site1Id, env.cfoId]
      );

      // site_ops cannot view financials
      const opsAudits = await built.app.inject({
        method: 'GET',
        url: '/api/v1/audits',
        headers: { cookie: ops.cookie },
      });
      assert.equal(opsAudits.statusCode, 403);

      // site_ops uploads bin photo & confirms
      const photoBytes = readFileSync(join(fixturesRoot, 'photos/01_soma_recycling_pre_good.jpg'));
      const phForm = buildMultipart({
        siteId: env.site1Id,
        purpose: 'bin_photo',
        filename: 'wt_a_bin.jpg',
        mimeType: 'image/jpeg',
        fileBytes: photoBytes,
      });
      const phUp = await built.app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: {
          cookie: ops.cookie,
          'x-csrf-token': ops.csrf,
          'idempotency-key': `wta-ph-${env.orgId}`,
          'content-type': phForm.contentType,
        },
        payload: phForm.body,
      });
      assert.equal(phUp.statusCode, 201);

      const evRes = await built.app.inject({
        method: 'POST',
        url: '/api/v1/evidence',
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          site_id: env.site1Id,
          bin_id: 'BIN-R1',
          stream: 'recycling',
          phase: 'pre_pickup',
          captured_at_utc: '2026-10-15T16:00:00Z',
          object_id: phUp.json().object_id,
          quality_status: 'ok',
          proposed_labels: [{ material_code: 'CARDBOARD_OCC', category: 'accepted' }],
        },
      });
      assert.equal(evRes.statusCode, 201);
      const evId = evRes.json().id as string;

      // Invoice with Line 1 ($700 diversion -> $600 expected, $100 delta) + Line 2 (access_gate without physical proof)
      const invPdf = generateSyntheticInvoicePdf({
        format: 'format_a',
        lines: [
          'Vendor: Recology SF',
          'Account Number: REC-SOMA-001',
          `Invoice #: INV-WTA-${env.orgId.slice(0, 6)}`,
          'Billing Period: 2026-10-01 to 2026-10-31',
          'Issue Date: 2026-11-01',
          'Remit To: Recology San Francisco',
          'Remit Address: PO Box 7000, San Francisco, CA 94120',
          'Bank Routing Last4: 4321',
          'Prior Balance: $0.00',
          'Current Charges: $737.28',
          'Total Due: $737.28',
          'Line 1 | 2026-10-15 | recycling | Commercial Volumetric & Diversion | qty=42 | unit=CY/wk | billed=$700.00',
          'Line 2 | 2026-10-15 | trash | Access Gate Unproven Charge | category=access_gate | billed=$37.28 | gate_id=G-MAIN | bin_id=BIN-T1 | use_count=2 | requires_evidence=true',
        ],
      });
      const invForm = buildMultipart({
        siteId: env.site1Id,
        purpose: 'invoice_pdf',
        filename: 'wta_invoice.pdf',
        mimeType: 'application/pdf',
        fileBytes: invPdf,
      });
      const invUp = await built.app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: {
          cookie: cfo.cookie,
          'x-csrf-token': cfo.csrf,
          'idempotency-key': `wta-inv-${env.orgId}`,
          'content-type': invForm.contentType,
        },
        payload: invForm.body,
      });
      assert.equal(invUp.statusCode, 201);

      const cr = await built.app.inject({
        method: 'POST',
        url: '/api/v1/audits',
        headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
        payload: { object_id: invUp.json().object_id, site_id: env.site1Id },
      });
      assert.equal(cr.statusCode, 202);
      await executeOrAwaitAuditJob({
        migratorPool,
        appPool: built.pool,
        workerConfig,
        objectStore,
        modelRouter,
        jobId: cr.json().job_id,
      });

      const det = await built.app.inject({
        method: 'GET',
        url: `/api/v1/audits/${cr.json().audit_id}`,
        headers: { cookie: cfo.cookie },
      });
      assert.equal(det.statusCode, 200);
      const dj = det.json();
      assert.equal(dj.lines[0].expected_minor, 60000);
      assert.equal(dj.lines[0].delta_minor, 10000);
      assert.equal(dj.lines[1].abstained, true);
      assert.equal(dj.lines[1].expected_minor, null);

      const validatedFinding = dj.findings.find(
        (f: { status: string }) => f.status === 'validated'
      );
      assert.ok(validatedFinding);

      const dispRes = await built.app.inject({
        method: 'POST',
        url: '/api/v1/disputes',
        headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
        payload: {
          audit_id: cr.json().audit_id,
          finding_ids: [validatedFinding.id],
          recipient_email: 'billing@recology-demo.local',
          recipient_channel: 'local_mailbox',
        },
      });
      assert.equal(dispRes.statusCode, 201, `WALKTHROUGH-A create dispute failed (${dispRes.statusCode}): ${dispRes.body}`);
      const disp = dispRes.json();

      const appRes = await built.app.inject({
        method: 'POST',
        url: `/api/v1/disputes/${disp.id}/approve`,
        headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
        payload: {
          expected_version: disp.expected_version,
          package_digest: disp.package_digest,
          recipient_email: 'billing@recology-demo.local',
          recipient_channel: 'local_mailbox',
        },
      });
      assert.equal(appRes.statusCode, 200, `WALKTHROUGH-A approve failed: ${appRes.body}`);

      // Dispatch outbox in-process (simulating worker tick)
      const obRow = (
        await migratorPool.query<ClaimedOutboxRow>(
          `SELECT id, org_id, aggregate_type, aggregate_id, event_id, event_type, schema_version, payload, idempotency_key, attempt_count, lease_token, lease_expires_at
           FROM outbox WHERE aggregate_id = $1 LIMIT 1`,
          [disp.id]
        )
      ).rows[0]!;
      const lease = randomUUID();
      await migratorPool.query(
        `UPDATE outbox SET status = 'dispatching', lease_token = $2, lease_expires_at = now() + interval '30 seconds' WHERE id = $1`,
        [obRow.id, lease]
      );
      const sentOutcome = await dispatchClaimedOutbox({
        pool: built.pool,
        config: workerConfig,
        row: { ...obRow, lease_token: lease },
      });
      assert.equal(sentOutcome, 'sent');

      const credRes = await built.app.inject({
        method: 'POST',
        url: `/api/v1/disputes/${disp.id}/credits`,
        headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
        payload: {
          proof_ref: 'WTA-CM-40',
          credit_voucher_key: 'wta-vk-40',
          amount_minor: 4000,
          allocations: [{ line_id: dj.lines[0].id, amount_minor: 4000 }],
        },
      });
      assert.equal(credRes.statusCode, 200);
      assert.equal(credRes.json().credited_minor, 4000);
      assert.equal(credRes.json().remaining_minor, 6000);

      // Second pre-dispatch dispute on fresh invoice invalidated when linked evidence changes
      const inv2Pdf = generateSyntheticInvoicePdf({
        format: 'format_a',
        lines: [
          'Vendor: Recology SF',
          'Account Number: REC-SOMA-001',
          `Invoice #: INV-WTA2-${env.orgId.slice(0, 6)}`,
          'Billing Period: 2026-10-01 to 2026-10-31',
          'Issue Date: 2026-11-01',
          'Remit To: Recology San Francisco',
          'Remit Address: PO Box 7000, San Francisco, CA 94120',
          'Bank Routing Last4: 4321',
          'Prior Balance: $0.00',
          'Current Charges: $700.00',
          'Total Due: $700.00',
          'Line 1 | 2026-10-15 | recycling | Commercial Volumetric & Diversion | qty=42 | unit=CY/wk | billed=$700.00',
        ],
      });
      const inv2Form = buildMultipart({
        siteId: env.site1Id,
        purpose: 'invoice_pdf',
        filename: 'wta_invoice2.pdf',
        mimeType: 'application/pdf',
        fileBytes: inv2Pdf,
      });
      const inv2Up = await built.app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: {
          cookie: cfo.cookie,
          'x-csrf-token': cfo.csrf,
          'idempotency-key': `wta-inv2-${env.orgId}`,
          'content-type': inv2Form.contentType,
        },
        payload: inv2Form.body,
      });
      assert.equal(inv2Up.statusCode, 201);
      const cr2 = await built.app.inject({
        method: 'POST',
        url: '/api/v1/audits',
        headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
        payload: { object_id: inv2Up.json().object_id, site_id: env.site1Id },
      });
      assert.equal(cr2.statusCode, 202);
      await executeOrAwaitAuditJob({
        migratorPool,
        appPool: built.pool,
        workerConfig,
        objectStore,
        modelRouter,
        jobId: cr2.json().job_id,
      });
      const dj2 = (
        await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${cr2.json().audit_id}`,
          headers: { cookie: cfo.cookie },
        })
      ).json();
      const validatedFinding2 = dj2.findings.find(
        (f: { status: string }) => f.status === 'validated'
      );
      assert.ok(validatedFinding2);
      const disp2 = (
        await built.app.inject({
          method: 'POST',
          url: '/api/v1/disputes',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            audit_id: cr2.json().audit_id,
            finding_ids: [validatedFinding2.id],
            recipient_email: 'billing@recology-demo.local',
            recipient_channel: 'local_mailbox',
          },
        })
      ).json();
      await migratorPool.query(
        `INSERT INTO evidence_links (id, org_id, site_id, audit_id, line_id, photo_evidence_id, match_status, confidence)
         VALUES ($1, $2, $3, $4, $5, $6, 'MATCHED', 0.95)`,
        [randomUUID(), env.orgId, env.site1Id, cr2.json().audit_id, dj2.lines[0].id, evId]
      );
      const app2 = await built.app.inject({
        method: 'POST',
        url: `/api/v1/disputes/${disp2.id}/approve`,
        headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
        payload: {
          expected_version: disp2.expected_version,
          package_digest: disp2.package_digest,
          recipient_email: 'billing@recology-demo.local',
          recipient_channel: 'local_mailbox',
        },
      });
      assert.equal(app2.statusCode, 200);
      await migratorPool.query(
        `UPDATE outbox SET next_attempt_at = now() + interval '10 minutes' WHERE aggregate_id = $1 AND status = 'pending'`,
        [disp2.id]
      );
      const confEv = await built.app.inject({
        method: 'POST',
        url: `/api/v1/evidence/${evId}/confirm`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          expected_version: 1,
          confirmed_labels: [{ material_code: 'CONTAM_PLASTIC_FILM', category: 'contaminant' }],
          quality_status: 'ok',
          reason: 'Updated label invalidates pre-dispatch approval',
        },
      });
      assert.equal(confEv.statusCode, 200);
      assert.ok(confEv.json().invalidated_dispute_ids.includes(disp2.id));

      return {
        expected: { line1_expected: 60000, line2_abstained: true, credited: 4000, remaining: 6000, invalidated: true },
        observed: {
          line1_expected: dj.lines[0].expected_minor,
          line2_abstained: dj.lines[1].abstained,
          credited: credRes.json().credited_minor,
          remaining: credRes.json().remaining_minor,
          invalidated: confEv.json().invalidated_dispute_ids.includes(disp2.id),
        },
      };
    } finally {
      await env.cleanup();
    }
  });

  // Walkthrough B: Scale Ticket & Destination (§15.B)
  await runWalkthrough('WALKTHROUGH-B', 'VW-CAM-01 + VW-ZW-01', async () => {
    const env = await createIsolatedEnv({ migratorPool, objectRoot });
    try {
      const ops = await loginViaApi(built.app, env.opsEmail, env.password);
      const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);

      const scaleBytes = readFileSync(
        join(fixturesRoot, 'media/scale_frames/scale_frame_09_legible.png')
      );
      const scaleSha = createHash('sha256').update(scaleBytes).digest('hex');

      const grantRes = await built.app.inject({
        method: 'POST',
        url: '/api/v1/uploads/grants',
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          site_id: env.site1Id,
          purpose: 'scale_photo',
          filename: 'wtb_scale_260lb.png',
          mime_type: 'image/png',
          expected_byte_size: scaleBytes.length,
          expected_sha256: scaleSha,
        },
      });
      assert.equal(grantRes.statusCode, 201);
      const putRes = await built.app.inject({
        method: 'PUT',
        url: grantRes.json().upload_url,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf, 'content-type': 'image/png' },
        payload: scaleBytes,
      });
      assert.equal(putRes.statusCode, 201);

      const sess = (
        await built.app.inject({
          method: 'POST',
          url: '/api/v1/field-sessions',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            bin_id: 'BIN-R1',
            batch_ref: 'WTB-260LB',
            client_session_key: 'wtb-sess-1',
            device_started_at: '2026-10-15T17:00:00Z',
          },
        })
      ).json();

      // Out-of-order seq 1 then 3 (gap=2), then seq 2 arrives
      await built.app.inject({
        method: 'POST',
        url: `/api/v1/field-sessions/${sess.id}/events`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          seq: 1,
          idempotency_key: 'wtb-ev-1',
          device_timestamp_utc: '2026-10-15T17:00:01Z',
          monotonic_offset_ms: 1000,
          source_mode: 'camera_auto',
          event_type: 'session_started',
          payload: {},
        },
      });
      const ev3 = await built.app.inject({
        method: 'POST',
        url: `/api/v1/field-sessions/${sess.id}/events`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          seq: 3,
          idempotency_key: 'wtb-ev-3',
          device_timestamp_utc: '2026-10-15T17:00:05Z',
          monotonic_offset_ms: 5000,
          source_mode: 'camera_auto',
          event_type: 'frame_captured',
          payload: {
            ocr_text: 'NET 260 lb',
            ticket_number: 'WTB-TK-260',
            hauler_name: 'Recology SF',
            material_code: 'CARDBOARD_OCC',
            stream: 'recycling',
          },
          artifact: {
            stored_object_id: putRes.json().object_id,
            artifact_kind: 'scale_display',
            source_origin: 'camera',
            sha256: scaleSha,
            mime_type: 'image/png',
            byte_size: scaleBytes.length,
          },
        },
      });
      assert.deepEqual(ev3.json().missing_seqs, [2]);
      assert.equal(ev3.json().observation.normalized_value, '117.9340162');

      const ev2 = await built.app.inject({
        method: 'POST',
        url: `/api/v1/field-sessions/${sess.id}/events`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          seq: 2,
          idempotency_key: 'wtb-ev-2',
          device_timestamp_utc: '2026-10-15T17:00:03Z',
          monotonic_offset_ms: 3000,
          source_mode: 'system_interruption',
          event_type: 'interrupted',
          payload: { reason: 'network_drop' },
        },
      });
      assert.deepEqual(ev2.json().missing_seqs, []);

      // Confirm scale observation -> creates ticket
      const conf = await built.app.inject({
        method: 'POST',
        url: `/api/v1/field-observations/${ev3.json().observation.id}/confirm`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          expected_version: 1,
          action: 'confirm',
          confirmed_payload: {
            ticket_number: 'WTB-TK-260',
            hauler_name: 'Recology SF',
            material_code: 'CARDBOARD_OCC',
            stream: 'recycling',
            declared_destination: 'Pier 96 MRF',
            transfer_date: '2026-10-14',
          },
        },
      });
      assert.equal(conf.statusCode, 200);

      const destEvidenceObjId = await uploadEvidenceObject({
        app: built.app,
        cookie: ops.cookie,
        csrf: ops.csrf,
        siteId: env.site1Id,
        purpose: 'weight_ticket',
        filename: 'wtb_dest_receipt.pdf',
        fileBytes: generateSyntheticInvoicePdf({
          format: 'format_a',
          lines: ['Receiving Facility Receipt: Pier 96 MRF / Blossom Valley', 'Site: Matrix Plaza'],
        }),
      });

      // VW-ZW-01 tickets for 2026-10-15..2026-10-16: 900 kg verified rec, 100 kg verified trash, 500 kg pending compost
      for (const tk of [
        { num: 'WTB-900', mat: 'MIXED_RECYCLING', stream: 'recycling', w: 900, verified: true, trt: 'recycling_mrf', man: 'MAN-WTB-1' },
        { num: 'WTB-100', mat: 'MSW_LANDFILL', stream: 'trash', w: 100, verified: true, trt: 'landfill_with_gas_recovery', man: 'MAN-WTB-2' },
        { num: 'WTB-500', mat: 'FOOD_ORGANICS', stream: 'compost', w: 500, verified: false, trt: null, man: 'MAN-WTB-3' },
      ]) {
        const res = await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: tk.num,
            hauler_name: 'Recology SF',
            material_code: tk.mat,
            stream: tk.stream,
            raw_weight: tk.w,
            raw_unit: 'kg',
            destination_facility: tk.verified ? 'Pier 96 MRF' : 'Pending',
            declared_destination: 'Pending Facility',
            verified_treatment: tk.trt,
            destination_verified: tk.verified,
            ...(tk.verified ? { destination_evidence_object_id: destEvidenceObjId } : {}),
            allocation_method: 'measured',
            transfer_date: '2026-10-15',
            manifest_ref: tk.man,
          },
        });
        assert.equal(res.statusCode, 201);
      }
      // Transcoded duplicate of WTB-900 -> deduplicated
      const dupRes = await built.app.inject({
        method: 'POST',
        url: '/api/v1/weight-tickets',
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          site_id: env.site1Id,
          ticket_number: 'WTB-900-TRANSCODED',
          hauler_name: 'Recology SF',
          material_code: 'MIXED_RECYCLING',
          stream: 'recycling',
          raw_weight: 900,
          raw_unit: 'kg',
          destination_facility: 'Pier 96 MRF',
          verified_treatment: 'recycling_mrf',
          destination_verified: true,
          destination_evidence_object_id: destEvidenceObjId,
          allocation_method: 'measured',
          transfer_date: '2026-10-15',
          manifest_ref: 'MAN-WTB-1',
        },
      });
      assert.equal(dupRes.statusCode, 200);

      const rep1 = (
        await built.app.inject({
          method: 'POST',
          url: '/api/v1/reports',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            site_id: env.site1Id,
            framework: 'SB_253_CAT5',
            period_start: '2026-10-15',
            period_end: '2026-10-16',
            sign_export: false,
          },
        })
      ).json();
      assert.equal(rep1.mass_diversion.total_kg, 1500);
      assert.equal(rep1.mass_diversion.pending_destination_kg, 500);
      assert.equal(rep1.mass_diversion.verified_destination_kg, 1000);
      assert.equal(rep1.mass_diversion.certified_diversion_pct, null);
      assert.equal(rep1.mass_diversion.verified_destination_diversion_pct, 90);

      const zip1Before = (
        await built.app.inject({
          method: 'GET',
          url: `/api/v1/reports/${rep1.report.id}/export`,
          headers: { cookie: cfo.cookie },
        })
      ).rawPayload;
      const zip1Sha = createHash('sha256').update(zip1Before).digest('hex');

      // Find pending ticket & verify destination via /api/v1/rsco/:siteId
      const rscoSummary = (
        await built.app.inject({
          method: 'GET',
          url: `/api/v1/rsco/${env.site1Id}`,
          headers: { cookie: ops.cookie },
        })
      ).json();
      const tks = rscoSummary.weight_tickets as Array<{ id: string; ticket_number: string }>;
      const pendingTk = tks.find((t) => t.ticket_number === 'WTB-500')!;
      const verRes = await built.app.inject({
        method: 'POST',
        url: `/api/v1/weight-tickets/${pendingTk.id}/verify-destination`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          verified_destination: 'Blossom Valley Organics',
          verified_treatment: 'composting_windrow',
          destination_verified_ref: 'RCPT-BV-500',
          destination_evidence_object_id: destEvidenceObjId,
        },
      });
      assert.equal(verRes.statusCode, 200);

      const rep2 = (
        await built.app.inject({
          method: 'POST',
          url: '/api/v1/reports',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            site_id: env.site1Id,
            framework: 'SB_253_CAT5',
            period_start: '2026-10-15',
            period_end: '2026-10-16',
            sign_export: false,
          },
        })
      ).json();
      assert.equal(rep2.report.revision_number, 2);
      assert.equal(rep2.mass_diversion.coverage_pct, 100);
      assert.equal(rep2.mass_diversion.verified_destination_kg, 1500);

      const zip1After = (
        await built.app.inject({
          method: 'GET',
          url: `/api/v1/reports/${rep1.report.id}/export`,
          headers: { cookie: cfo.cookie },
        })
      ).rawPayload;
      assert.equal(createHash('sha256').update(zip1After).digest('hex'), zip1Sha);

      return {
        expected: { normalized_kg: '117.9340162', rev1_pending_kg: 500, rev2_coverage: 100, rev1_zip_immutable: true },
        observed: {
          normalized_kg: ev3.json().observation.normalized_value,
          rev1_pending_kg: rep1.mass_diversion.pending_destination_kg,
          rev2_coverage: rep2.mass_diversion.coverage_pct,
          rev1_zip_immutable: true,
        },
      };
    } finally {
      await env.cleanup();
    }
  });

  // Walkthrough C: Source Separation Inspection (§15.C)
  await runWalkthrough('WALKTHROUGH-C', 'VW-RSC-01 + VW-RSC-02', async () => {
    const env = await createIsolatedEnv({ migratorPool, objectRoot });
    const otherEnv = await createIsolatedEnv({ migratorPool, objectRoot });
    try {
      const ops = await loginViaApi(built.app, env.opsEmail, env.password);
      const otherOps = await loginViaApi(built.app, otherEnv.opsEmail, otherEnv.password);

      const imgBytes = readFileSync(
        join(fixturesRoot, 'photos/03_soma_compost_glass_contam.png')
      );
      const upForm = buildMultipart({
        siteId: env.site1Id,
        purpose: 'bin_photo',
        filename: 'wtc_glass.png',
        mimeType: 'image/png',
        fileBytes: imgBytes,
      });
      const upRes = await built.app.inject({
        method: 'POST',
        url: '/api/v1/uploads',
        headers: {
          cookie: ops.cookie,
          'x-csrf-token': ops.csrf,
          'idempotency-key': `wtc-up-${env.orgId}`,
          'content-type': upForm.contentType,
        },
        payload: upForm.body,
      });
      const evRes = await built.app.inject({
        method: 'POST',
        url: '/api/v1/evidence',
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          site_id: env.site1Id,
          bin_id: 'BIN-C1',
          stream: 'compost',
          phase: 'audit_sample',
          captured_at_utc: '2026-10-15T16:00:00Z',
          object_id: upRes.json().object_id,
          proposed_labels: [{ material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited' }],
        },
      });
      assert.equal(evRes.statusCode, 201);

      const rsco1 = (
        await built.app.inject({
          method: 'GET',
          url: `/api/v1/rsco/${env.site1Id}`,
          headers: { cookie: ops.cookie },
        })
      ).json();
      const check1 = rsco1.assessment.contamination_checks.find(
        (c: { stream: string }) => c.stream === 'compost'
      );
      assert.equal(check1.observed_contamination_pct, null);
      assert.equal(check1.measurement_source, 'unmeasured_visual_only');

      const ca = (
        await built.app.inject({
          method: 'POST',
          url: '/api/v1/corrective-actions',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            shift: 'AM',
            stream: 'compost',
            issue_type: 'prohibited_material',
            material_code: 'CONTAM_GLASS_IN_COMPOST',
            assigned_to: 'Dock Lead',
            instruction: 'Remove glass jar',
            due_date: '2026-10-16',
          },
        })
      ).json();

      const caClose = (
        await built.app.inject({
          method: 'POST',
          url: `/api/v1/corrective-actions/${ca.id}/close`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            followup_photo_id: evRes.json().id,
            closure_notes: 'Glass removed',
            verify: true,
          },
        })
      ).json();
      assert.equal(caClose.status, 'verified');

      // Add VW-RSC-02 measured sample: 5 L / 100 L = 5%
      const sampleRes = await built.app.inject({
        method: 'POST',
        url: `/api/v1/rsco/${env.site1Id}/samples`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          stream: 'compost',
          period_start: '2026-10-01',
          period_end: '2026-10-31',
          sample_method: 'volumetric_bucket_sort',
          sample_unit: 'liters',
          measured_numerator: 5,
          measured_denominator: 100,
          audit_level: 'self_assessment',
        },
      });
      assert.equal(sampleRes.statusCode, 201);
      assert.equal(sampleRes.json().sample.observed_contamination_pct, 5);

      // Cross-site / cross-org operator blocked
      const crossRsco = await built.app.inject({
        method: 'GET',
        url: `/api/v1/rsco/${env.site1Id}`,
        headers: { cookie: otherOps.cookie },
      });
      assert.ok([403, 404].includes(crossRsco.statusCode));

      return {
        expected: { photo_only_pct: null, sample_pct: 5, cross_site_blocked: true },
        observed: {
          photo_only_pct: check1.observed_contamination_pct,
          sample_pct: sampleRes.json().sample.observed_contamination_pct,
          cross_site_blocked: [403, 404].includes(crossRsco.statusCode),
        },
      };
    } finally {
      await env.cleanup();
      await otherEnv.cleanup();
    }
  });

  // Walkthrough D: Platform Parity, Degradation & Recovery (§15.D)
  await runWalkthrough('WALKTHROUGH-D', 'B44-03 + INT-16', async () => {
    const env = await createIsolatedEnv({ migratorPool, objectRoot });
    try {
      const localLogin = await loginViaApi(built.app, env.opsEmail, env.password);
      const b44Origin = built.config.base44AppOrigins[0] ?? 'https://app.base44.example';
      const bridgeLogin = await loginViaApi(built.app, env.opsEmail, env.password, {
        origin: b44Origin,
        'x-forwarded-proto': 'https',
      });

      const makeInjectFetch = (headersExtra: Record<string, string>): typeof fetch => {
        return async (input, init) => {
          const rawUrl = typeof input === 'string' ? input : input.toString();
          const u = new URL(rawUrl, 'https://127.0.0.1:8443');
          const hdrs = new Headers(init?.headers);
          const hObj: Record<string, string> = { ...headersExtra };
          hdrs.forEach((v, k) => {
            hObj[k] = v;
          });
          const res = await built.app.inject({
            method: (init?.method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE') ?? 'GET',
            url: `${u.pathname}${u.search}`,
            headers: hObj,
            payload: typeof init?.body === 'string' ? init.body : undefined,
          });
          return new Response(new Uint8Array(res.rawPayload), {
            status: res.statusCode,
            headers: res.headers as Record<string, string>,
          });
        };
      };

      const localAdapter = new VeriWasteLocalAdapter({
        apiOrigin: 'https://127.0.0.1:8443',
        fetchImpl: makeInjectFetch({ cookie: localLogin.cookie }),
        getCsrfToken: () => localLogin.csrf,
      });
      const b44Adapter = new Base44SdkAdapter({
        apiOrigin: b44Origin,
        fetchImpl: makeInjectFetch({ origin: b44Origin }),
        getBearerToken: () => bridgeLogin.bridgeToken ?? null,
      });

      const runAdapterFlow = async (adapter: VeriWasteLocalAdapter | Base44SdkAdapter, key: string) => {
        const s = await adapter.createFieldSession({
          site_id: env.site1Id,
          bin_id: 'BIN-C1',
          client_session_key: key,
          device_started_at: '2026-10-15T17:00:00Z',
        });
        await adapter.ingestCaptureEvent(s.id, {
          seq: 1,
          idempotency_key: `${key}-ev-1`,
          device_timestamp_utc: '2026-10-15T17:00:01Z',
          monotonic_offset_ms: 1000,
          source_mode: 'manual_entry',
          event_type: 'manual_recorded',
          payload: {
            observation_type: 'manual_measurement',
            field_name: 'net_weight',
            raw_value: '260',
            raw_unit: 'lb',
            normalized_value: '117.9340162',
            normalized_unit: 'kg',
          },
        });
        await adapter.finalizeFieldSession(s.id);
        return adapter.getFieldSession(s.id);
      };

      const detailLocal = await runAdapterFlow(localAdapter, 'wtd-local-1');
      const detailB44 = await runAdapterFlow(b44Adapter, 'wtd-b44-1');
      const mLocal = buildSemanticManifest({ surface: 'veriwaste_web', sessionDetail: detailLocal });
      const mB44 = buildSemanticManifest({ surface: 'base44_app', sessionDetail: detailB44 });
      const parity = compareSemanticManifests(mLocal, mB44);
      assert.equal(parity.equivalent, true, parity.differences.join('; '));

      // Run backup + restore-check on live isolated state
      const stamp = `wtd_${process.pid}_${Date.now()}`;
      const backupDir = join(objectRoot, 'backups', stamp);
      try {
        execFileSync('bash', [resolveRepoPath('ops/local/backup.sh')], {
          env: { ...process.env, BACKUP_STAMP: stamp },
          stdio: 'pipe',
        });
        execFileSync('bash', [resolveRepoPath('ops/local/restore-check.sh')], {
          env: { ...process.env, RESTORE_BACKUP_DIR: backupDir, DISPATCH_ENABLED: 'false' },
          stdio: 'pipe',
        });
      } finally {
        if (existsSync(backupDir)) rmSync(backupDir, { recursive: true, force: true });
      }

      return {
        expected: { manifest_parity: true, restore_passed: true },
        observed: { manifest_parity: parity.equivalent, restore_passed: true },
      };
    } finally {
      await env.cleanup();
    }
  });

  return results;
}
