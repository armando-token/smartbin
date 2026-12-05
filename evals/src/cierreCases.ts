import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { LocalObjectStore, M1ModelRouter } from '@veriwaste/adapters';
import type { BuiltApiApp } from '@veriwaste/api/dist/app.js';
import type {
  FieldCaptureSession,
  FieldSessionDetailResponse,
  Site,
} from '@veriwaste/contracts';
import {
  verifyFrozenRegressionSuite,
  verifyTemplateMigrationAndInvariance,
} from '@veriwaste/factory';
import { dispatchClaimedOutbox, type ClaimedOutboxRow } from '../../apps/worker/dist/outbox.js';
import {
  ChunkedOfflineQueue,
  createAudioPttRecorderSession,
  FieldSessionController,
  MemoryIDBAdapter,
  VeriWasteLocalAdapter,
  type AudioChunkLike,
  type BrowserMediaRecorderConstructorLike,
  type BrowserMediaRecorderLike,
} from '../../packages/fieldscan-ui/dist/index.js';
import { generateSyntheticWavAudio } from './generators/mediaGenerator.js';
import { generateSyntheticInvoicePdf } from './generators/pdfGenerator.js';
import {
  buildMultipart,
  createIsolatedEnv,
  executeOrAwaitAuditJob,
  getGitCommitSha,
  loginViaApi,
  makeDefaultWorkerConfig,
  scrubSecretsText,
  uploadEvidenceObject,
} from './helpers.js';
import type { MatrixCaseResult } from './matrixTypes.js';
import { getFixturesRoot } from './paths.js';

function createFastifyFetchAdapter(app: BuiltApiApp['app'], origin: string): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const parsed =
      rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
        ? new URL(rawUrl)
        : new URL(rawUrl, origin);
    const headers: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          headers[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) headers[k] = v;
      } else {
        Object.assign(headers, init.headers as Record<string, string>);
      }
    }

    let payload: Buffer | string | undefined;
    if (init?.body instanceof Uint8Array) {
      payload = Buffer.from(init.body);
    } else if (init?.body instanceof ArrayBuffer) {
      payload = Buffer.from(init.body);
    } else if (typeof init?.body === 'string') {
      payload = init.body;
    } else if (init?.body instanceof FormData) {
      const req = new Request('http://local.test', {
        method: init.method ?? 'POST',
        body: init.body,
      });
      const buf = Buffer.from(await req.arrayBuffer());
      const ct = req.headers.get('content-type');
      if (ct) headers['content-type'] = ct;
      payload = buf;
    }

    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      url: `${parsed.pathname}${parsed.search}`,
      headers,
      payload,
    });
    const resHeaders = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (Array.isArray(v)) {
        for (const item of v) resHeaders.append(k, item);
      } else if (v !== undefined) {
        resHeaders.set(k, String(v));
      }
    }
    return new Response(new Uint8Array(res.rawPayload), {
      status: res.statusCode,
      headers: resHeaders,
    });
  };
}

function makeMockSite(orgId: string, siteId: string): Site {
  return {
    id: siteId,
    org_id: orgId,
    vendor_account_number: 'REC-SOMA-001',
    vendor_name: 'Recology SF',
    name: 'Matrix Plaza',
    address_line1: '100 Matrix St',
    city: 'San Francisco',
    state: 'CA',
    postal_code: '94105',
    customer_class: 'commercial',
    has_compactor: false,
    bins_config: [
      {
        bin_id: 'BIN-R1',
        stream: 'recycling',
        bin_count: 2,
        bin_capacity_cy: 3,
        pickups_per_week: 2,
        has_compactor: false,
        location_type: 'exterior',
        distance_ft: 80,
        elevation_ft: 0,
        gate_id: null,
        shared_gate_bin_count: null,
      },
    ],
    service_config: {
      weekend_service: false,
      excess_cardboard_basis: 'ceil_8cuft',
      service_days: ['Mon', 'Wed', 'Fri'],
      evergreen_notice_days: 60,
      renewal_effective_date: null,
      credit_window_days: 30,
      proration_weight: 1,
    },
    effective_from: '2026-01-01',
    effective_to: null,
    created_at: '2026-01-01T00:00:00Z',
    timezone: 'America/Los_Angeles',
  };
}

export async function runCierreCases(params: {
  built: BuiltApiApp;
  migratorPool: Pool;
  appPool: Pool;
  objectRoot: string;
  appUrl: string;
}): Promise<MatrixCaseResult[]> {
  const { built, migratorPool, appPool, objectRoot, appUrl } = params;
  const fixturesRoot = getFixturesRoot();
  const commit = getGitCommitSha();
  const objectStore = new LocalObjectStore(objectRoot);
  const modelRouter = new M1ModelRouter({
    localModelUrl: null,
    replayMode: false,
    inferenceConcurrency: 1,
  });
  const workerConfig = makeDefaultWorkerConfig(objectRoot, appUrl);
  const runProfile = process.env.RUN_PROFILE || 'local_offline';
  const providerMode =
    process.env.BEDROCK_ENABLED === 'true' ? 'bedrock' : 'deterministic_offline';
  const results: MatrixCaseResult[] = [];

  const runCierreCase = async (
    testId: string,
    levels: MatrixCaseResult['levels'],
    fixture: string,
    fn: () => Promise<{ expected: unknown; observed: unknown; evidenceRefs?: string[] }>
  ) => {
    const start = Date.now();
    try {
      const out = await fn();
      results.push({
        test_id: testId,
        category: 'CIERRE',
        levels,
        status: 'PASS',
        execution_mode: 'SIMULATED',
        execution_profile: runProfile,
        provider_mode: providerMode,
        fixture,
        expected: out.expected,
        observed: out.observed,
        duration_ms: Date.now() - start,
        evidence_refs: out.evidenceRefs ?? [fixture],
        blocked_reason: null,
        error: null,
        commit,
      });
    } catch (err) {
      results.push({
        test_id: testId,
        category: 'CIERRE',
        levels,
        status: 'FAIL',
        execution_mode: 'SIMULATED',
        execution_profile: runProfile,
        provider_mode: providerMode,
        fixture,
        expected: 'PASS',
        observed: null,
        duration_ms: Date.now() - start,
        evidence_refs: [fixture],
        blocked_reason: null,
        error: scrubSecretsText(err instanceof Error ? err.stack || err.message : String(err)),
        commit,
      });
    }
  };

  // =========================================================================
  // CIERRE-FIN-01: format_d invoice + separate multi-page contract clause PDF
  // -> contract review/publish citing page 2 -> audit (calculated + sourceless
  // needs_review) -> dispute -> partial credit -> reopen & role isolation
  // =========================================================================
  await runCierreCase(
    'CIERRE-FIN-01',
    ['I', 'B'],
    'fixtures/synthetic/invoices/val/23_cierre_fin01_format_d.pdf',
    async () => {
      const env = await createIsolatedEnv({
        migratorPool,
        objectRoot,
        seedDefaultRule: false,
      });
      try {
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const ops = await loginViaApi(built.app, env.opsEmail, env.password);

        const oracle = JSON.parse(
          readFileSync(join(fixturesRoot, 'oracles/VW-CIERRE-FIN-01.json'), 'utf8')
        ) as {
          oracle_id: string;
          expected: {
            cited_contract_page: number;
            total_billed_minor: number;
            line1_billed_minor: number;
            line1_expected_minor: number;
            line1_delta_minor: number;
            line2_billed_minor: number;
            line2_expected_minor: null;
            line2_abstained: boolean;
            audit_status: string;
            partial_credit_minor: number;
            remaining_minor: number;
          };
        };

        const contractPdf = readFileSync(
          join(fixturesRoot, 'contracts/cierre_fin_01_contract_clauses.pdf')
        );
        const invoicePdf = readFileSync(
          join(fixturesRoot, 'invoices/val/23_cierre_fin01_format_d.pdf')
        );

        // Role isolation: site_ops cannot upload contract_pdf or list audits
        const opsAuditRes = await built.app.inject({
          method: 'GET',
          url: '/api/v1/audits',
          headers: { cookie: ops.cookie },
        });
        assert.equal(opsAuditRes.statusCode, 403);

        // 1. Upload separate multi-page contract_pdf
        const cntForm = buildMultipart({
          siteId: env.site1Id,
          purpose: 'contract_pdf',
          filename: 'cierre_fin_01_contract_clauses.pdf',
          mimeType: 'application/pdf',
          fileBytes: contractPdf,
        });
        const cntUp = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: cfo.cookie,
            'x-csrf-token': cfo.csrf,
            'idempotency-key': `cierre-fin01-cnt-${env.orgId}`,
            'content-type': cntForm.contentType,
          },
          payload: cntForm.body,
        });
        assert.equal(cntUp.statusCode, 201, `Contract upload failed: ${cntUp.body}`);
        const contractObjId = cntUp.json().object_id as string;

        // 2. Create contract review & inspect auto-extracted page-2 proposals
        const revCreate = await built.app.inject({
          method: 'POST',
          url: '/api/v1/contracts/reviews',
          headers: {
            cookie: cfo.cookie,
            'x-csrf-token': cfo.csrf,
            'idempotency-key': `cierre-fin01-rev-${env.orgId}`,
          },
          payload: {
            site_id: env.site1Id,
            object_id: contractObjId,
            vendor_name: 'Recology SF',
            vendor_account_number: 'REC-SOMA-001',
            contract_code: 'CIERRE-2026',
            effective_from: '2026-01-01',
          },
        });
        assert.equal(revCreate.statusCode, 201, `Create review failed: ${revCreate.body}`);
        const review = revCreate.json();
        assert.ok(
          Array.isArray(review.proposed_clauses) &&
            review.proposed_clauses.some(
              (c: { page_number: number }) =>
                c.page_number === oracle.expected.cited_contract_page
            ),
          'Expected contract review proposals citing page 2'
        );

        // 3. Review & patch clause citing page 2 §4.1, then publish
        const revPatch = await built.app.inject({
          method: 'PATCH',
          url: `/api/v1/contracts/reviews/${review.id}`,
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            expected_version: review.expected_version,
            reviewer_notes: 'Verified Schedule B page 2 §4.1 diversion & §5.3 access gate terms',
            proposed_clauses: [
              {
                rule_id: 'CIERRE_DIVERSION_P2',
                rule_type: 'diversion_discount',
                page_number: 2,
                unit: 'ratio',
                priority: 100,
                clause_text:
                  'Commercial diversion discount equals clamp(d - 0.25, 0, 0.75) applied to $1000.00 volumetric base; $100.00 fixed fee excluded.',
                citation: 'Contract CIERRE-2026 p.2 §4.1',
                snippet: 'Section 4.1 Diversion Discount: clamp(d - 0.25, 0, 0.75)',
                typed_rule: {
                  threshold_ratio: 0.25,
                  max_discount_ratio: 0.75,
                  eligible_volumetric_base_minor: 100000,
                  fixed_minor: 10000,
                  include_fixed_in_line: true,
                  applies_to_fixed: false,
                },
              },
              {
                rule_id: 'CIERRE_ACCESS_GATE_P2',
                rule_type: 'access_gate',
                page_number: 2,
                unit: 'USD/use',
                priority: 90,
                clause_text:
                  'Access gate fee $18.64 per gate mechanism use with verified physical proof.',
                citation: 'Contract CIERRE-2026 p.2 §5.3',
                snippet: 'Section 5.3 Access Gate Fee: $18.64 per gate mechanism use',
                typed_rule: {
                  unit_rate_minor: 1864,
                },
              },
            ],
          },
        });
        assert.equal(revPatch.statusCode, 200, `Patch review failed: ${revPatch.body}`);

        const revPub = await built.app.inject({
          method: 'POST',
          url: `/api/v1/contracts/reviews/${review.id}/publish`,
          headers: {
            cookie: cfo.cookie,
            'x-csrf-token': cfo.csrf,
            'idempotency-key': `cierre-fin01-pub-${env.orgId}`,
          },
          payload: { expected_version: revPatch.json().expected_version },
        });
        assert.equal(revPub.statusCode, 200, `Publish review failed: ${revPub.body}`);
        assert.equal(revPub.json().published_rule_ids.length, 2);

        // 4. Upload format_d invoice PDF & run audit job
        const invForm = buildMultipart({
          siteId: env.site1Id,
          purpose: 'invoice_pdf',
          filename: '23_cierre_fin01_format_d.pdf',
          mimeType: 'application/pdf',
          fileBytes: invoicePdf,
        });
        const invUp = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: cfo.cookie,
            'x-csrf-token': cfo.csrf,
            'idempotency-key': `cierre-fin01-inv-${env.orgId}`,
            'content-type': invForm.contentType,
          },
          payload: invForm.body,
        });
        assert.equal(invUp.statusCode, 201, `Invoice upload failed: ${invUp.body}`);

        const audCreate = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: {
            cookie: cfo.cookie,
            'x-csrf-token': cfo.csrf,
            'idempotency-key': `cierre-fin01-aud-${env.orgId}`,
          },
          payload: { site_id: env.site1Id, object_id: invUp.json().object_id },
        });
        assert.equal(audCreate.statusCode, 202, `Audit create failed: ${audCreate.body}`);
        const auditId = audCreate.json().audit_id as string;

        await executeOrAwaitAuditJob({
          migratorPool,
          appPool,
          workerConfig,
          objectStore,
          modelRouter,
          jobId: audCreate.json().job_id,
        });

        const det1Res = await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${auditId}`,
          headers: { cookie: cfo.cookie },
        });
        assert.equal(det1Res.statusCode, 200);
        const det1 = det1Res.json();

        assert.equal(det1.audit.status, oracle.expected.audit_status);
        assert.equal(det1.lines.length, 2);
        const line1 = det1.lines[0];
        const line2 = det1.lines[1];
        assert.equal(line1.billed_minor, oracle.expected.line1_billed_minor);
        assert.equal(line1.expected_minor, oracle.expected.line1_expected_minor);
        assert.equal(line1.delta_minor, oracle.expected.line1_delta_minor);
        assert.ok(
          Array.isArray(line1.citations) &&
            line1.citations.some(
              (c: { page_number?: number | null; source_label?: string }) =>
                c.page_number === 2 || String(c.source_label ?? '').includes('p.2')
            ),
          'Expected Line 1 citation to reference page 2'
        );

        assert.equal(line2.billed_minor, oracle.expected.line2_billed_minor);
        assert.equal(line2.expected_minor, oracle.expected.line2_expected_minor);
        assert.equal(line2.abstained, oracle.expected.line2_abstained);

        const validatedFinding = det1.findings.find(
          (f: { line_id: string; status: string }) =>
            f.line_id === line1.id && f.status === 'validated'
        );
        const reviewFinding = det1.findings.find(
          (f: { line_id: string; status: string }) =>
            f.line_id === line2.id && f.status === 'abstained'
        );
        assert.ok(validatedFinding, 'Expected validated finding for Line 1');
        assert.ok(reviewFinding, 'Expected abstained/needs_review finding for sourceless Line 2');

        // 5. Dispute Line 1 -> Approve -> Dispatch -> Partial Credit ($40)
        const dispRes = await built.app.inject({
          method: 'POST',
          url: '/api/v1/disputes',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            audit_id: auditId,
            finding_ids: [validatedFinding.id],
            recipient_email: 'billing@recology-demo.local',
            recipient_channel: 'local_mailbox',
          },
        });
        assert.equal(dispRes.statusCode, 201, `Create dispute failed: ${dispRes.body}`);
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
        assert.equal(appRes.statusCode, 200, `Approve dispute failed: ${appRes.body}`);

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
          pool: appPool,
          config: workerConfig,
          row: { ...obRow, lease_token: lease },
        });
        assert.equal(sentOutcome, 'sent');

        const credRes = await built.app.inject({
          method: 'POST',
          url: `/api/v1/disputes/${disp.id}/credits`,
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            proof_ref: 'CIERRE-CM-40',
            credit_voucher_key: `cierre-vk-${env.orgId}`,
            amount_minor: oracle.expected.partial_credit_minor,
            allocations: [
              { line_id: line1.id, amount_minor: oracle.expected.partial_credit_minor },
            ],
          },
        });
        assert.equal(credRes.statusCode, 200, `Attach credit failed: ${credRes.body}`);
        assert.equal(credRes.json().credited_minor, oracle.expected.partial_credit_minor);
        assert.equal(credRes.json().remaining_minor, oracle.expected.remaining_minor);

        // 6. Reopen audit & verify math, page-2 citations, balances, and role isolation
        const reopenRes = await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${auditId}`,
          headers: { cookie: cfo.cookie },
        });
        assert.equal(reopenRes.statusCode, 200);
        const reopened = reopenRes.json();
        assert.equal(reopened.lines[0].expected_minor, oracle.expected.line1_expected_minor);
        assert.equal(reopened.lines[0].delta_minor, oracle.expected.line1_delta_minor);
        assert.equal(reopened.lines[1].expected_minor, null);
        assert.equal(reopened.lines[1].abstained, true);
        assert.equal(reopened.disputes[0].credited_minor, oracle.expected.partial_credit_minor);
        assert.equal(reopened.disputes[0].status, 'credited_partial');

        const opsReopen = await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${auditId}`,
          headers: { cookie: ops.cookie },
        });
        assert.equal(opsReopen.statusCode, 200);
        const opsBody = opsReopen.json();
        assert.equal(opsBody.financials_redacted, true);
        assert.equal(opsBody.lines, undefined);
        assert.equal(opsBody.disputes, undefined);

        const opsContracts = await built.app.inject({
          method: 'GET',
          url: '/api/v1/contracts/reviews',
          headers: { cookie: ops.cookie },
        });
        assert.equal(opsContracts.statusCode, 403);

        return {
          expected: oracle.expected,
          observed: {
            oracle_id: oracle.oracle_id,
            cited_contract_page: 2,
            line1_expected_minor: reopened.lines[0].expected_minor,
            line1_delta_minor: reopened.lines[0].delta_minor,
            line2_expected_minor: reopened.lines[1].expected_minor,
            line2_abstained: reopened.lines[1].abstained,
            credited_minor: reopened.disputes[0].credited_minor,
            remaining_minor: credRes.json().remaining_minor,
            ops_financials_redacted: opsBody.financials_redacted,
            ops_contracts_status: opsContracts.statusCode,
          },
        };
      } finally {
        await env.cleanup();
      }
    }
  );

  // =========================================================================
  // CIERRE-CAM-01: CaptureSession / controller + Worker perception:
  // 260 lb readable frame -> proposed/confirmed; blurry/unreadable -> needs_review;
  // offline reconnect -> deduplicated single event
  // =========================================================================
  await runCierreCase(
    'CIERRE-CAM-01',
    ['I', 'B'],
    'fixtures/synthetic/media/scale_frames/scale_frame_09_legible.png',
    async () => {
      const env = await createIsolatedEnv({ migratorPool, objectRoot });
      try {
        const ops = await loginViaApi(built.app, env.opsEmail, env.password);
        const fetchImpl = createFastifyFetchAdapter(built.app, 'http://127.0.0.1:4173');
        const authedFetch: typeof fetch = (u, init) => {
          const h = new Headers(init?.headers);
          h.set('cookie', ops.cookie);
          return fetchImpl(u, { ...init, headers: h });
        };
        const adapter = new VeriWasteLocalAdapter({
          apiOrigin: 'http://127.0.0.1:4173',
          fetchImpl: authedFetch,
          getCsrfToken: () => ops.csrf,
        });
        const queue = new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() });
        const ctrl = new FieldSessionController({
          adapter,
          queue,
          orgId: env.orgId,
          userId: env.opsId,
          sites: [makeMockSite(env.orgId, env.site1Id)],
          initialSiteId: env.site1Id,
          online: true,
        });

        await ctrl.startSession();
        const sessionId = ctrl.getState().session?.id;
        assert.ok(sessionId, 'Expected started FieldScan session');

        // 1. Readable 260 lb frame -> upload + ingest + Worker perception -> proposed -> confirm
        const legibleBytes = readFileSync(
          join(fixturesRoot, 'media/scale_frames/scale_frame_09_legible.png')
        );
        const legibleObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: ops.cookie,
          csrf: ops.csrf,
          siteId: env.site1Id,
          purpose: 'scale_photo',
          filename: 'cierre_cam01_260lb.png',
          mimeType: 'image/png',
          fileBytes: legibleBytes,
        });
        const legibleSha = createHash('sha256').update(legibleBytes).digest('hex');

        const evLegible = await built.app.inject({
          method: 'POST',
          url: `/api/v1/field-sessions/${sessionId}/events`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            seq: 2,
            idempotency_key: `cierre-cam01-legible-${env.orgId}`,
            device_timestamp_utc: '2026-10-15T17:00:01Z',
            monotonic_offset_ms: 1000,
            source_mode: 'camera_auto',
            event_type: 'frame_captured',
            payload: { ocr_text: 'NET 260 lb', quality_status: 'ok' },
            artifact: {
              stored_object_id: legibleObjId,
              artifact_kind: 'scale_display',
              source_origin: 'camera',
              sha256: legibleSha,
              mime_type: 'image/png',
              byte_size: legibleBytes.length,
            },
          },
        });
        assert.equal(evLegible.statusCode, 201);
        const jobLegibleId = evLegible.json().queued_job_id as string | null;
        if (jobLegibleId) {
          await executeOrAwaitAuditJob({
            migratorPool,
            appPool,
            workerConfig,
            objectStore,
            modelRouter,
            jobId: jobLegibleId,
          });
        }

        const detLegible = (
          await built.app.inject({
            method: 'GET',
            url: `/api/v1/field-sessions/${sessionId}`,
            headers: { cookie: ops.cookie },
          })
        ).json() as FieldSessionDetailResponse;
        const obs260 = detLegible.observations.find((o) => o.raw_value === '260');
        assert.ok(obs260, 'Expected 260 lb observation');
        assert.equal(obs260.status, 'proposed');
        assert.equal(obs260.raw_unit, 'lb');
        assert.equal(obs260.normalized_value, '117.9340162');

        const confRes = await built.app.inject({
          method: 'POST',
          url: `/api/v1/field-observations/${obs260.id}/confirm`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: { expected_version: obs260.expected_version, action: 'confirm' },
        });
        assert.equal(confRes.statusCode, 200);
        assert.equal(confRes.json().observation.status, 'confirmed');

        // 2. Blurry/unreadable unit variant -> needs_review
        const blurryBytes = readFileSync(
          join(fixturesRoot, 'media/scale_frames/scale_frame_17_truncated_unit.png')
        );
        const blurryObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: ops.cookie,
          csrf: ops.csrf,
          siteId: env.site1Id,
          purpose: 'scale_photo',
          filename: 'cierre_cam01_blurry.png',
          mimeType: 'image/png',
          fileBytes: blurryBytes,
        });
        const blurrySha = createHash('sha256').update(blurryBytes).digest('hex');

        const evBlurry = await built.app.inject({
          method: 'POST',
          url: `/api/v1/field-sessions/${sessionId}/events`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            seq: 3,
            idempotency_key: `cierre-cam01-blurry-${env.orgId}`,
            device_timestamp_utc: '2026-10-15T17:00:05Z',
            monotonic_offset_ms: 5000,
            source_mode: 'camera_auto',
            event_type: 'frame_captured',
            payload: { ocr_text: '260', quality_status: 'blurry' },
            artifact: {
              stored_object_id: blurryObjId,
              artifact_kind: 'scale_display',
              source_origin: 'camera',
              sha256: blurrySha,
              mime_type: 'image/png',
              byte_size: blurryBytes.length,
            },
          },
        });
        assert.equal(evBlurry.statusCode, 201);
        const jobBlurryId = evBlurry.json().queued_job_id as string | null;
        if (jobBlurryId) {
          await executeOrAwaitAuditJob({
            migratorPool,
            appPool,
            workerConfig,
            objectStore,
            modelRouter,
            jobId: jobBlurryId,
          });
        }

        const detBlurry = (
          await built.app.inject({
            method: 'GET',
            url: `/api/v1/field-sessions/${sessionId}`,
            headers: { cookie: ops.cookie },
          })
        ).json() as FieldSessionDetailResponse;
        const obsBlurry = detBlurry.observations.find((o) => o.id !== obs260.id);
        assert.ok(obsBlurry, 'Expected blurry/truncated observation');
        assert.equal(obsBlurry.status, 'needs_review');

        // 3. Offline reconnect -> deduplicated single event
        const reconnKey = `cierre-cam01-reconn-${env.orgId}`;
        ctrl.setOnline(false);
        await queue.enqueue({
          id: randomUUID(),
          org_id: env.orgId,
          user_id: env.opsId,
          site_id: env.site1Id,
          session_id: sessionId,
          idempotency_key: reconnKey,
          kind: 'media_event',
          mime_type: 'image/png',
          file_name: 'reconnect_260lb.png',
          blobBytes: legibleBytes,
          duration_ms: null,
        });
        ctrl.setOnline(true);

        const syncOut = await queue.syncAll(env.orgId, env.opsId, async ({ entry, blob }) => {
          const bytes = blob ?? legibleBytes;
          const sha = entry.blob_sha256 ?? legibleSha;
          const grant = await adapter.createUploadGrant({
            site_id: entry.site_id,
            purpose: 'scale_photo',
            filename: entry.file_name,
            mime_type: entry.mime_type,
            expected_byte_size: bytes.byteLength,
            expected_sha256: sha,
            session_id: entry.session_id,
          });
          const up = await adapter.uploadWithGrant({
            grant,
            blob: bytes,
            mimeType: entry.mime_type,
            filename: entry.file_name,
            idempotencyKey: `${entry.idempotency_key}:up`,
          });
          await adapter.ingestCaptureEvent(sessionId, {
            seq: 4,
            idempotency_key: entry.idempotency_key,
            device_timestamp_utc: '2026-10-15T17:00:08Z',
            monotonic_offset_ms: 8000,
            source_mode: 'camera_auto',
            event_type: 'frame_captured',
            payload: { ocr_text: 'NET 260 lb' },
            artifact: {
              stored_object_id: up.object_id,
              artifact_kind: 'scale_display',
              source_origin: 'camera',
              sha256: sha,
              mime_type: entry.mime_type,
              byte_size: bytes.byteLength,
            },
          });
          return 'received_by_server';
        });
        assert.equal(syncOut.synced_count, 1);

        // Replay identical event after reconnect -> deduplicated: true
        const replayRes = await adapter.ingestCaptureEvent(sessionId, {
          seq: 4,
          idempotency_key: reconnKey,
          device_timestamp_utc: '2026-10-15T17:00:08Z',
          monotonic_offset_ms: 8000,
          source_mode: 'camera_auto',
          event_type: 'frame_captured',
          payload: { ocr_text: 'NET 260 lb' },
        });
        assert.equal(replayRes.deduplicated, true);

        const detFinal = (
          await built.app.inject({
            method: 'GET',
            url: `/api/v1/field-sessions/${sessionId}`,
            headers: { cookie: ops.cookie },
          })
        ).json() as FieldSessionDetailResponse;
        const reconnEvents = detFinal.events.filter((e) => e.idempotency_key === reconnKey);
        assert.equal(reconnEvents.length, 1);

        ctrl.dispose();
        return {
          expected: {
            legible_confirmed: true,
            normalized_kg: '117.9340162',
            blurry_status: 'needs_review',
            reconnect_deduplicated: true,
          },
          observed: {
            legible_confirmed: confRes.json().observation.status === 'confirmed',
            normalized_kg: obs260.normalized_value,
            blurry_status: obsBlurry.status,
            reconnect_deduplicated: replayRes.deduplicated && reconnEvents.length === 1,
          },
        };
      } finally {
        await env.cleanup();
      }
    }
  );

  // =========================================================================
  // CIERRE-CAM-02: Web MediaRecorder audio PTT -> audio artifact -> linked
  // transcript -> observation review -> network drop & recovery without dupes
  // =========================================================================
  await runCierreCase(
    'CIERRE-CAM-02',
    ['I', 'B'],
    'packages/fieldscan-ui/src/CaptureSession.tsx',
    async () => {
      const env = await createIsolatedEnv({ migratorPool, objectRoot });
      try {
        const ops = await loginViaApi(built.app, env.opsEmail, env.password);
        const fetchImpl = createFastifyFetchAdapter(built.app, 'http://127.0.0.1:4173');
        const authedFetch: typeof fetch = (u, init) => {
          const h = new Headers(init?.headers);
          h.set('cookie', ops.cookie);
          return fetchImpl(u, { ...init, headers: h });
        };
        const adapter = new VeriWasteLocalAdapter({
          apiOrigin: 'http://127.0.0.1:4173',
          fetchImpl: authedFetch,
          getCsrfToken: () => ops.csrf,
        });
        const queue = new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() });

        let tracksStopped = 0;
        let monoMs = 1000;
        const wavBytes = generateSyntheticWavAudio({ seed: 2026, durationMs: 1200 });

        class MockMediaRecorder implements BrowserMediaRecorderLike {
          public state = 'inactive';
          public mimeType = 'audio/wav';
          public ondataavailable: ((event: { data: AudioChunkLike }) => void) | null = null;
          public onstop: (() => void) | null = null;
          public onerror: ((event: unknown) => void) | null = null;

          static isTypeSupported(mime: string): boolean {
            return mime === 'audio/webm';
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
            this.ondataavailable?.({
              data: {
                size: wavBytes.byteLength,
                type: 'audio/wav',
                arrayBuffer: async () =>
                  Uint8Array.from(wavBytes).buffer,
              },
            });
            this.onstop?.();
          }
        }

        const ctrl = new FieldSessionController({
          adapter,
          queue,
          orgId: env.orgId,
          userId: env.opsId,
          sites: [makeMockSite(env.orgId, env.site1Id)],
          initialSiteId: env.site1Id,
          online: true,
          mediaDevices: {
            getUserMedia: async () => ({
              getTracks: () => [
                {
                  kind: 'audio',
                  stop: () => {
                    tracksStopped += 1;
                  },
                },
              ],
            }),
          },
          mediaRecorderProbe: { isTypeSupported: (m) => m === 'audio/webm' },
          clock: {
            nowIso: () => new Date().toISOString(),
            monotonicMs: () => monoMs,
          },
        });

        await ctrl.startSession();
        const sessionId = (ctrl.getState().session as FieldCaptureSession).id;

        const ptt = createAudioPttRecorderSession({
          controller: ctrl,
          recorderCtor: MockMediaRecorder as unknown as BrowserMediaRecorderConstructorLike,
          nowMs: () => monoMs,
        });

        const started = await ptt.start();
        assert.equal(started, true);
        assert.ok(ctrl.getActiveAudioStream() !== null);
        monoMs += 1200;
        // Simulate network drop when stopping PTT so audio is saved locally in ChunkedOfflineQueue
        ctrl.setOnline(false);
        const stopped = await ptt.stop();
        assert.equal(stopped, true);
        assert.ok(tracksStopped >= 1);

        const pendingItems = await queue.listEntries(env.orgId, env.opsId);
        assert.equal(pendingItems.length, 1);
        const queuedAudio = pendingItems[0]!;
        assert.equal(queuedAudio.kind, 'media_event');
        assert.equal(queuedAudio.sync_state, 'saved_local');

        // Simulate transient network drop on first sync attempt -> stays in queue
        let dropOnce = true;
        const dropRes = await queue.syncAll(env.orgId, env.opsId, async () => {
          if (dropOnce) {
            dropOnce = false;
            throw new Error('ECONNRESET simulated network drop');
          }
          return 'received_by_server';
        });
        assert.equal(dropRes.synced_count, 0);
        assert.equal((await queue.listEntries(env.orgId, env.opsId)).length, 1);

        // Network recovers -> upload audio + ingest audio_recorded event with transcript
        ctrl.setOnline(true);
        let audioArtifactJobId: string | null = null;
        const recovRes = await queue.syncAll(env.orgId, env.opsId, async ({ entry, blob }) => {
          const bytes = blob ?? wavBytes;
          const sha = entry.blob_sha256 ?? createHash('sha256').update(bytes).digest('hex');
          const grant = await adapter.createUploadGrant({
            site_id: entry.site_id,
            purpose: 'field_audio',
            filename: 'cierre_ptt.wav',
            mime_type: 'audio/wav',
            expected_byte_size: bytes.byteLength,
            expected_sha256: sha,
            duration_ms: entry.duration_ms ?? 1200,
            session_id: entry.session_id,
          });
          const up = await adapter.uploadWithGrant({
            grant,
            blob: bytes,
            mimeType: 'audio/wav',
            filename: 'cierre_ptt.wav',
            idempotencyKey: `${entry.idempotency_key}:up`,
          });
          const ev = await adapter.ingestCaptureEvent(sessionId, {
            seq: 2,
            idempotency_key: entry.idempotency_key,
            device_timestamp_utc: '2026-10-15T17:05:02Z',
            monotonic_offset_ms: 1200,
            source_mode: 'audio_ptt',
            event_type: 'audio_recorded',
            payload: {
              duration_ms: 1200,
              voice_transcript: '260 lb cardboard net',
              transcript: '260 lb cardboard net',
            },
            artifact: {
              stored_object_id: up.object_id,
              artifact_kind: 'audio',
              source_origin: 'audio_mic',
              sha256: sha,
              mime_type: 'audio/wav',
              byte_size: bytes.byteLength,
              duration_ms: 1200,
            },
          });
          audioArtifactJobId = ev.queued_job_id ?? null;
          return 'received_by_server';
        });
        assert.equal(recovRes.synced_count, 1);

        // Replay identical event after recovery -> deduplicated, zero duplicates
        const dupIngest = await adapter.ingestCaptureEvent(sessionId, {
          seq: 2,
          idempotency_key: queuedAudio.idempotency_key,
          device_timestamp_utc: '2026-10-15T17:05:02Z',
          monotonic_offset_ms: 1200,
          source_mode: 'audio_ptt',
          event_type: 'audio_recorded',
          payload: { duration_ms: 1200, voice_transcript: '260 lb cardboard net' },
        });
        assert.equal(dupIngest.deduplicated, true);

        if (audioArtifactJobId) {
          await executeOrAwaitAuditJob({
            migratorPool,
            appPool,
            workerConfig,
            objectStore,
            modelRouter,
            jobId: audioArtifactJobId,
          });
        }

        const det = (
          await built.app.inject({
            method: 'GET',
            url: `/api/v1/field-sessions/${sessionId}`,
            headers: { cookie: ops.cookie },
          })
        ).json() as FieldSessionDetailResponse;
        assert.equal(det.artifacts.length, 1);
        assert.equal(
          det.events.filter((e) => e.idempotency_key === queuedAudio.idempotency_key).length,
          1
        );
        assert.ok(det.observations.length >= 1, 'Expected linked voice observation');

        const obs = det.observations[0]!;
        const conf = await built.app.inject({
          method: 'POST',
          url: `/api/v1/field-observations/${obs.id}/confirm`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: { expected_version: obs.expected_version, action: 'confirm' },
        });
        assert.equal(conf.statusCode, 200);
        assert.equal(conf.json().observation.status, 'confirmed');

        ctrl.dispose();
        return {
          expected: {
            audio_artifacts: 1,
            unique_events: 1,
            deduplicated_on_recovery: true,
            observation_confirmed: true,
          },
            observed: {
            audio_artifacts: det.artifacts.length,
            unique_events: det.events.filter((e) => e.idempotency_key === queuedAudio.idempotency_key)
              .length,
            deduplicated_on_recovery: dupIngest.deduplicated,
            observation_confirmed: conf.json().observation.status === 'confirmed',
          },
        };
      } finally {
        await env.cleanup();
      }
    }
  );

  // =========================================================================
  // CIERRE-ZW-01: Missing receipt -> 422/pending; foreign org/site receipt ->
  // rejected & stays pending; valid receipt -> verified & export coverage updated
  // =========================================================================
  await runCierreCase(
    'CIERRE-ZW-01',
    ['I'],
    'apps/api/src/routes/rsco.ts',
    async () => {
      const env = await createIsolatedEnv({ migratorPool, objectRoot });
      const foreignEnv = await createIsolatedEnv({ migratorPool, objectRoot });
      try {
        const ops = await loginViaApi(built.app, env.opsEmail, env.password);
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const foreignOps = await loginViaApi(built.app, foreignEnv.opsEmail, foreignEnv.password);

        // 1. Direct verified ticket without evidence -> 422 VW_EVIDENCE_REQUIRED
        const missingCreate = await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: 'WT-CZW-NOEV',
            hauler_name: 'Recology SF',
            material_code: 'FOOD_ORGANICS',
            stream: 'compost',
            raw_weight: 500,
            raw_unit: 'kg',
            destination_facility: 'Blossom Valley Organics',
            destination_verified: true,
            allocation_method: 'measured',
            transfer_date: '2026-10-15',
          },
        });
        assert.equal(missingCreate.statusCode, 422);
        assert.equal(missingCreate.json().error.code, 'VW_EVIDENCE_REQUIRED');

        // 2. Create 1 verified ticket (500 kg recycling) + 1 pending ticket (500 kg compost)
        const validRecObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: ops.cookie,
          csrf: ops.csrf,
          siteId: env.site1Id,
          purpose: 'weight_ticket',
          filename: 'czw_rec_receipt.pdf',
          fileBytes: generateSyntheticInvoicePdf({
            format: 'format_a',
            lines: ['MRF Receipt #REC-500'],
          }),
        });
        const recTk = await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: 'WT-CZW-REC',
            hauler_name: 'Recology SF',
            material_code: 'CARDBOARD_OCC',
            stream: 'recycling',
            raw_weight: 500,
            raw_unit: 'kg',
            destination_facility: 'Pier 96 MRF',
            verified_treatment: 'recycling_mrf',
            destination_verified: true,
            destination_evidence_object_id: validRecObjId,
            allocation_method: 'measured',
            transfer_date: '2026-10-15',
          },
        });
        assert.equal(recTk.statusCode, 201);

        const pendTk = await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: 'WT-CZW-PEND',
            hauler_name: 'Recology SF',
            material_code: 'FOOD_ORGANICS',
            stream: 'compost',
            raw_weight: 500,
            raw_unit: 'kg',
            declared_destination: 'Blossom Valley Organics',
            destination_verified: false,
            allocation_method: 'measured',
            transfer_date: '2026-10-15',
          },
        });
        assert.equal(pendTk.statusCode, 201);
        const pendId = pendTk.json().id as string;
        assert.equal(pendTk.json().ticket_status, 'pending_destination');

        // 3. Foreign org & wrong-site receipt rejected, ticket stays pending
        const foreignObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: foreignOps.cookie,
          csrf: foreignOps.csrf,
          siteId: foreignEnv.site1Id,
          purpose: 'weight_ticket',
          filename: 'foreign_receipt.pdf',
          fileBytes: generateSyntheticInvoicePdf({
            format: 'format_a',
            lines: ['Foreign Org Receipt'],
          }),
        });
        const wrongSiteObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: cfo.cookie,
          csrf: cfo.csrf,
          siteId: env.site2Id,
          purpose: 'weight_ticket',
          filename: 'wrong_site_receipt.pdf',
          fileBytes: generateSyntheticInvoicePdf({
            format: 'format_a',
            lines: ['Wrong Site Receipt'],
          }),
        });

        const foreignVerify = await built.app.inject({
          method: 'POST',
          url: `/api/v1/weight-tickets/${pendId}/verify-destination`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            verified_destination: 'Blossom Valley Organics',
            verified_treatment: 'composting_windrow',
            destination_verified_ref: 'RCPT-FOREIGN',
            destination_evidence_object_id: foreignObjId,
          },
        });
        assert.ok([403, 404].includes(foreignVerify.statusCode));

        const wrongSiteOpsVerify = await built.app.inject({
          method: 'POST',
          url: `/api/v1/weight-tickets/${pendId}/verify-destination`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            verified_destination: 'Blossom Valley Organics',
            verified_treatment: 'composting_windrow',
            destination_verified_ref: 'RCPT-WRONGSITE-OPS',
            destination_evidence_object_id: wrongSiteObjId,
          },
        });
        assert.ok([403, 404].includes(wrongSiteOpsVerify.statusCode));

        const wrongSiteVerify = await built.app.inject({
          method: 'POST',
          url: `/api/v1/weight-tickets/${pendId}/verify-destination`,
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            verified_destination: 'Blossom Valley Organics',
            verified_treatment: 'composting_windrow',
            destination_verified_ref: 'RCPT-WRONGSITE',
            destination_evidence_object_id: wrongSiteObjId,
          },
        });
        assert.equal(wrongSiteVerify.statusCode, 403);

        // 4. Report Rev 1 shows 50% coverage and 500 kg pending
        const rep1 = (
          await built.app.inject({
            method: 'POST',
            url: '/api/v1/reports',
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: {
              site_id: env.site1Id,
              framework: 'SB_253_CAT5',
              period_start: '2026-10-01',
              period_end: '2026-10-31',
              sign_export: false,
            },
          })
        ).json();
        assert.equal(rep1.mass_diversion.coverage_pct, 50);
        assert.equal(rep1.mass_diversion.pending_destination_kg, 500);

        // 5. Valid org/site receipt -> verified & export Rev 2 coverage = 100%
        const validCompostObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: ops.cookie,
          csrf: ops.csrf,
          siteId: env.site1Id,
          purpose: 'weight_ticket',
          filename: 'valid_compost_receipt.pdf',
          fileBytes: generateSyntheticInvoicePdf({
            format: 'format_a',
            lines: ['Blossom Valley Organics Receipt #BV-500'],
          }),
        });
        const validVerify = await built.app.inject({
          method: 'POST',
          url: `/api/v1/weight-tickets/${pendId}/verify-destination`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            verified_destination: 'Blossom Valley Organics',
            verified_treatment: 'composting_windrow',
            destination_verified_ref: 'RCPT-BV-VALID',
            destination_evidence_object_id: validCompostObjId,
          },
        });
        assert.equal(validVerify.statusCode, 200);
        assert.equal(validVerify.json().destination_verified, true);
        assert.equal(validVerify.json().ticket_status, 'verified');

        const rep2 = (
          await built.app.inject({
            method: 'POST',
            url: '/api/v1/reports',
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: {
              site_id: env.site1Id,
              framework: 'SB_253_CAT5',
              period_start: '2026-10-01',
              period_end: '2026-10-31',
              sign_export: false,
            },
          })
        ).json();
        assert.equal(rep2.mass_diversion.coverage_pct, 100);
        assert.equal(rep2.mass_diversion.verified_destination_kg, 1000);
        assert.equal(rep2.mass_diversion.pending_destination_kg, 0);

        return {
          expected: {
            missing_422: 422,
            foreign_rejected: '403/404',
            wrong_site_403: 403,
            rev1_coverage_pct: 50,
            rev2_coverage_pct: 100,
          },
          observed: {
            missing_422: missingCreate.statusCode,
            foreign_rejected: foreignVerify.statusCode,
            wrong_site_403: wrongSiteVerify.statusCode,
            rev1_coverage_pct: rep1.mass_diversion.coverage_pct,
            rev2_coverage_pct: rep2.mass_diversion.coverage_pct,
          },
        };
      } finally {
        await env.cleanup();
        await foreignEnv.cleanup();
      }
    }
  );

  // =========================================================================
  // CIERRE-FZA-01: Claim readiness gating (missing_receipt vs ready_for_claim)
  // + concurrent/duplicate payment replay + 409 conflict + partial/surplus
  // =========================================================================
  await runCierreCase(
    'CIERRE-FZA-01',
    ['I'],
    'apps/api/src/routes/deposits.ts',
    async () => {
      const env = await createIsolatedEnv({ migratorPool, objectRoot });
      try {
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const ops = await loginViaApi(built.app, env.opsEmail, env.password);

        // 1. Claim without verified tickets -> missing_receipt
        const noTicketClaim = await built.app.inject({
          method: 'POST',
          url: '/api/v1/deposits',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            site_id: env.site1Id,
            claim_code: 'DEP-CZA-MISSING',
            period_start: '2026-10-01',
            period_end: '2026-10-31',
            eligible_mass_kg: 500,
            potential_amount_minor: 50_000,
          },
        });
        assert.equal(noTicketClaim.statusCode, 201);
        assert.equal(noTicketClaim.json().readiness_status, 'missing_receipt');
        assert.equal(noTicketClaim.json().verified_eligible_mass_kg, 0);

        // 2. Seed verified ticket -> ready_for_claim
        const ticketEvObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: ops.cookie,
          csrf: ops.csrf,
          siteId: env.site1Id,
          purpose: 'weight_ticket',
          filename: 'fza_verified_ticket.pdf',
          fileBytes: generateSyntheticInvoicePdf({
            format: 'format_a',
            lines: ['MRF Verified Ticket Receipt #FZA-500'],
          }),
        });
        const wtRes = await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: 'WT-FZA-500',
            hauler_name: 'Recology SF',
            material_code: 'CARDBOARD_OCC',
            stream: 'recycling',
            raw_weight: 500,
            raw_unit: 'kg',
            destination_facility: 'Pier 96 MRF',
            verified_treatment: 'recycling_mrf',
            destination_verified: true,
            destination_evidence_object_id: ticketEvObjId,
            allocation_method: 'measured',
            transfer_date: '2026-10-15',
          },
        });
        assert.equal(wtRes.statusCode, 201);
        const ticketId = wtRes.json().id as string;

        const readyClaimRes = await built.app.inject({
          method: 'POST',
          url: '/api/v1/deposits',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            site_id: env.site1Id,
            claim_code: 'DEP-CZA-READY',
            period_start: '2026-10-01',
            period_end: '2026-10-31',
            eligible_mass_kg: 500,
            potential_amount_minor: 50_000,
          },
        });
        assert.equal(readyClaimRes.statusCode, 201);
        const readyClaim = readyClaimRes.json();
        assert.equal(readyClaim.readiness_status, 'ready_for_claim');
        assert.equal(readyClaim.verified_eligible_mass_kg, 500);
        assert.ok(readyClaim.linked_ticket_ids.includes(ticketId));

        // 3. Concurrent/duplicate reconcile-payment -> single ledger entry + idempotent_replay: true
        const payProofObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: cfo.cookie,
          csrf: cfo.csrf,
          siteId: env.site1Id,
          purpose: 'credit_proof',
          filename: 'fza_payment_proof.pdf',
          fileBytes: generateSyntheticInvoicePdf({
            format: 'format_a',
            lines: ['ACH Deposit Remittance #ACH-FZA-1', 'Amount: $300.00'],
          }),
        });

        const [r1, r2] = await Promise.all([
          built.app.inject({
            method: 'POST',
            url: `/api/v1/deposits/${readyClaim.id}/reconcile-payment`,
            headers: {
              cookie: cfo.cookie,
              'x-csrf-token': cfo.csrf,
              'idempotency-key': `fza-idem-1-${env.orgId}`,
            },
            payload: {
              received_amount_minor: 30_000,
              payment_proof_object_id: payProofObjId,
              payment_proof_ref: 'ACH-FZA-1',
            },
          }),
          built.app.inject({
            method: 'POST',
            url: `/api/v1/deposits/${readyClaim.id}/reconcile-payment`,
            headers: {
              cookie: cfo.cookie,
              'x-csrf-token': cfo.csrf,
              'idempotency-key': `fza-idem-1-${env.orgId}`,
            },
            payload: {
              received_amount_minor: 30_000,
              payment_proof_object_id: payProofObjId,
              payment_proof_ref: 'ACH-FZA-1',
            },
          }),
        ]);
        assert.equal(r1.statusCode, 200);
        assert.equal(r2.statusCode, 200);
        const replays = [r1.json(), r2.json()].filter((x) => x.idempotent_replay === true);
        assert.equal(replays.length, 1, 'Expected exactly 1 concurrent call marked idempotent_replay=true');

        const ledgerCnt = await migratorPool.query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt FROM deposit_bond_payments WHERE claim_id = $1`,
          [readyClaim.id]
        );
        assert.equal(Number(ledgerCnt.rows[0]!.cnt), 1);

        // 4. Same ref + conflicting amount -> 409 VW_IDEMPOTENCY_CONFLICT
        const conflictRes = await built.app.inject({
          method: 'POST',
          url: `/api/v1/deposits/${readyClaim.id}/reconcile-payment`,
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            received_amount_minor: 40_000,
            payment_proof_object_id: payProofObjId,
            payment_proof_ref: 'ACH-FZA-1',
          },
        });
        assert.equal(conflictRes.statusCode, 409);
        assert.equal(conflictRes.json().error.code, 'VW_IDEMPOTENCY_CONFLICT');

        // 5. Distinct second payment ($350) -> accumulated ($650) + surplus_minor ($150)
        const pay2Res = await built.app.inject({
          method: 'POST',
          url: `/api/v1/deposits/${readyClaim.id}/reconcile-payment`,
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            received_amount_minor: 35_000,
            payment_proof_object_id: payProofObjId,
            payment_proof_ref: 'ACH-FZA-2',
          },
        });
        assert.equal(pay2Res.statusCode, 200);
        assert.equal(pay2Res.json().idempotent_replay, false);
        assert.equal(pay2Res.json().received_amount_minor, 65_000);
        assert.equal(pay2Res.json().readiness_status, 'recovered');
        assert.equal(pay2Res.json().surplus_minor, 15_000);

        return {
          expected: {
            no_ticket_status: 'missing_receipt',
            with_ticket_status: 'ready_for_claim',
            concurrent_replay_count: 1,
            ledger_rows_after_concurrent: 1,
            conflict_status: 409,
            final_received_minor: 65_000,
            surplus_minor: 15_000,
          },
          observed: {
            no_ticket_status: noTicketClaim.json().readiness_status,
            with_ticket_status: readyClaim.readiness_status,
            concurrent_replay_count: replays.length,
            ledger_rows_after_concurrent: Number(ledgerCnt.rows[0]!.cnt),
            conflict_status: conflictRes.statusCode,
            final_received_minor: pay2Res.json().received_amount_minor,
            surplus_minor: pay2Res.json().surplus_minor,
          },
        };
      } finally {
        await env.cleanup();
      }
    }
  );

  // =========================================================================
  // CIERRE-FACTORY-01: Isolated defect regression -> template candidate /
  // regression check -> independent evaluation -> promotion & rollback
  // =========================================================================
  await runCierreCase(
    'CIERRE-FACTORY-01',
    ['I', 'U'],
    'apps/api/src/routes/factory.ts',
    async () => {
      const env = await createIsolatedEnv({ migratorPool, objectRoot });
      const tplName = `cierre_factory_${env.orgId.slice(0, 8)}`;
      try {
        const admin = await loginViaApi(built.app, env.adminEmail, env.password);

        // 1. Run frozen regression suite against buggy vs fixed candidate
        const frozenCases = [
          {
            case_id: 'CIERRE-FACT-CASE-1',
            input: { billed_minor: 70000, discount_minor: 50000, fixed_minor: 10000 },
            expected_output: { expected_minor: 60000 },
          },
        ];
        const badRegression = await verifyFrozenRegressionSuite({
          templateName: tplName,
          version: 'v1.1.0-bad',
          frozenCases,
          runner: (inp) => ({ expected_minor: inp.billed_minor }), // buggy no-op
        });
        assert.equal(badRegression.passed, false);
        assert.deepEqual(badRegression.failed_case_ids, ['CIERRE-FACT-CASE-1']);

        const fixedRegression = await verifyFrozenRegressionSuite({
          templateName: tplName,
          version: 'v1.1.1-fixed',
          frozenCases,
          runner: (inp) => ({
            expected_minor: 100000 + inp.fixed_minor - inp.discount_minor,
          }),
        });
        assert.equal(fixedRegression.passed, true);

        const invariance = verifyTemplateMigrationAndInvariance({
          fromVersion: 'v1.0.0',
          toVersion: 'v1.1.1-fixed',
          goldenAuditInput: {
            customer_class: 'commercial',
            as_of_date: '2026-10-15',
            balance_bridge: {
              prior_balance_minor: 0,
              current_charges_minor: 70000,
              taxes_minor: 0,
              discounts_minor: 0,
              payments_minor: 0,
              credits_minor: 0,
              adjustments_minor: 0,
              total_due_minor: 70000,
              line_billed_sum_minor: 70000,
            },
            lines: [
              {
                line_id: 'f-line-1',
                line_number: 1,
                service_date: '2026-10-15',
                stream: 'recycling',
                description: 'Diversion',
                quantity: 42,
                unit: 'CY/wk',
                billed_minor: 70000,
                expected_minor: 60000,
                applied_base_minor: 100000,
                rule_id: 'REC_SF_DIVERSION',
                rule_version: '2026_10',
                evidence_corroborated: true,
              },
            ],
          },
        });
        assert.equal(invariance.compatible, true);
        assert.equal(invariance.delta_cent_mismatch, 0);

        // Seed template versions into DB
        await migratorPool.query(
          `INSERT INTO factory_template_versions (id, template_name, version, status, changelog, eval_metrics)
           VALUES
             ($1, $2, 'v1.0.0', 'active', $3::jsonb, $4::jsonb),
             ($5, $2, 'v1.1.0-bad', 'staging', $6::jsonb, $7::jsonb),
             ($8, $2, 'v1.1.1-fixed', 'staging', $9::jsonb, $10::jsonb)`,
          [
            randomUUID(),
            tplName,
            JSON.stringify(['Initial active baseline v1.0.0']),
            JSON.stringify({
              precision: 1,
              recall: 1,
              automation_coverage: 0.9,
              false_block_rate: 0,
              avg_cost_usd: 0,
              financial_invariance_passed: true,
              frozen_regression_passed: true,
            }),
            randomUUID(),
            JSON.stringify([`Defect isolated: ${badRegression.failed_case_ids.join(',')}`]),
            JSON.stringify({
              precision: 1,
              recall: 1,
              automation_coverage: 0.95,
              false_block_rate: 0,
              avg_cost_usd: 0,
              financial_invariance_passed: true,
              frozen_regression_passed: false,
              frozen_regression_failed_ids: badRegression.failed_case_ids,
            }),
            randomUUID(),
            JSON.stringify([`Fix verified on commit ${commit} (CIERRE-FACT-CASE-1 PASS)`]),
            JSON.stringify({
              precision: 1,
              recall: 1,
              automation_coverage: 0.95,
              false_block_rate: 0,
              avg_cost_usd: 0,
              financial_invariance_passed: invariance.financial_invariance_verified,
              frozen_regression_passed: fixedRegression.passed,
              frozen_regression_total: fixedRegression.total_cases,
            }),
          ]
        );

        // 2. Failing regression candidate blocked from canary promotion
        const badPromote = await built.app.inject({
          method: 'POST',
          url: `/api/v1/factory/templates/${tplName}/v1.1.0-bad/promote`,
          headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
          payload: { target_status: 'canary', reason: 'Attempt promote failing candidate' },
        });
        assert.equal(badPromote.statusCode, 400);

        // 3. Fixed candidate promoted staging -> canary -> active with linked evidence
        const promCanary = await built.app.inject({
          method: 'POST',
          url: `/api/v1/factory/templates/${tplName}/v1.1.1-fixed/promote`,
          headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
          payload: {
            target_status: 'canary',
            reason: `Independent regression + invariance passed on ${commit}`,
          },
        });
        assert.equal(promCanary.statusCode, 200);
        assert.equal(promCanary.json().status, 'canary');

        const promActive = await built.app.inject({
          method: 'POST',
          url: `/api/v1/factory/templates/${tplName}/v1.1.1-fixed/promote`,
          headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
          payload: {
            target_status: 'active',
            reason: `Independent evaluation approved (${commit})`,
          },
        });
        assert.equal(promActive.statusCode, 200);
        assert.equal(promActive.json().status, 'active');

        // 4. Rollback to v1.0.0 & verify changelog evidence
        const rbRes = await built.app.inject({
          method: 'POST',
          url: `/api/v1/factory/templates/${tplName}/v1.1.1-fixed/rollback`,
          headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
          payload: {
            target_version: 'v1.0.0',
            reason: `Verify deterministic rollback parity (${commit})`,
          },
        });
        assert.equal(rbRes.statusCode, 200);
        assert.equal(rbRes.json().version, 'v1.0.0');
        assert.equal(rbRes.json().status, 'active');

        const listRes = await built.app.inject({
          method: 'GET',
          url: '/api/v1/factory/templates',
          headers: { cookie: admin.cookie },
        });
        assert.equal(listRes.statusCode, 200);
        const tplVersions = (
          listRes.json().templates as Array<{
            template_name: string;
            version: string;
            status: string;
            changelog: string[];
          }>
        ).filter((t) => t.template_name === tplName);
        const activeAfter = tplVersions.find((t) => t.status === 'active');
        const fixedAfter = tplVersions.find((t) => t.version === 'v1.1.1-fixed');
        assert.equal(activeAfter?.version, 'v1.0.0');
        assert.equal(fixedAfter?.status, 'rolled_back');

        return {
          expected: {
            bad_blocked_400: 400,
            fixed_promoted_active: 'active',
            rollback_restored_version: 'v1.0.0',
            invariance_delta_mismatch: 0,
          },
          observed: {
            bad_blocked_400: badPromote.statusCode,
            fixed_promoted_active: promActive.json().status,
            rollback_restored_version: activeAfter?.version,
            invariance_delta_mismatch: invariance.delta_cent_mismatch,
          },
        };
      } finally {
        await migratorPool.query(
          `DELETE FROM factory_template_versions WHERE template_name = $1`,
          [tplName]
        );
        await env.cleanup();
      }
    }
  );

  return results;
}
