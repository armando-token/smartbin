import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Pool } from 'pg';
import {
  extractPdfSegments,
  fetchPublicTariffViaMcp,
  LocalObjectStore,
  M1ModelRouter,
  simulateVoiceCallEvent,
} from '@veriwaste/adapters';
import {
  buildApiApp,
  hashPassword,
  type BuiltApiApp,
} from '@veriwaste/api/dist/app.js';
import {
  computePackageDigest,
  type ContractRule,
  type MunicipalTariffSnapshot,
  type WeightTicket,
} from '@veriwaste/contracts';
import {
  addCivilMonths,
  computeDiversionDiscount,
  computeMassDiversion,
  computeSb253Category5,
  computeWeeklyCy,
  convertWeightToKg,
  evaluateAccessGateCharge,
  evaluateContaminationCharge,
  evaluateContractOrTariffLine,
  evaluateDistanceSurcharge,
  evaluateElevationSurcharge,
  evaluateEvergreen60DayNotice,
  evaluateExcessCardboard,
  evaluateInvoiceAudit,
  evaluateRscoAccount,
  evaluateThreeWayMatch,
  isDateInInclusiveRange,
  localCivilDayDurationHours,
  selectEffectiveRuleForLine,
  simulateResizing,
} from '@veriwaste/domain';
import {
  runWasteArena,
  type ArenaBlueCandidateResult,
  type ArenaRedCase,
} from '@veriwaste/factory';
import {
  loadWorkerConfig,
  processClaimedJob,
  reconcileDeliveryUnknown,
  dispatchClaimedOutbox,
} from '@veriwaste/worker';
import { type ClaimedOutboxRow } from '../../apps/worker/dist/outbox.js';
import { extractInvoiceDeterministically } from '../../apps/worker/dist/agents/extractor.js';
import type { WorkerConfig } from '../../apps/worker/dist/config.js';
import {
  saveJobCheckpointAndVerifyLease,
  type ClaimedJob,
} from '../../apps/worker/dist/lease.js';
import type { InvoiceFixtureManifestItem, PhotoFixtureManifestItem } from './generateFixtures.js';
import { generateSyntheticInvoicePdf } from './generators/pdfGenerator.js';
import { getFixturesRoot, resolveRepoPath } from './paths.js';
import { uploadEvidenceObject } from './helpers.js';

export interface EvalCaseOutcome {
  readonly id: string;
  readonly title: string;
  readonly passed: boolean;
  readonly duration_ms: number;
  readonly details: string;
  readonly error?: string;
}

function getDbUrls() {
  return {
    appUrl:
      process.env.DATABASE_URL ||
      'postgres://veriwaste_app:veriwaste_app_dev@127.0.0.1:55432/veriwaste',
    migratorUrl:
      process.env.MIGRATOR_DATABASE_URL ||
      'postgres://veriwaste_migrator:veriwaste_migrator_dev@127.0.0.1:55432/veriwaste',
    objectRoot: (() => {
      const raw = process.env.OBJECT_ROOT || '.local/objects';
      return raw.startsWith('/') ? raw : resolveRepoPath(raw);
    })(),
  };
}

function buildMultipart(params: {
  siteId: string;
  purpose: string;
  filename: string;
  mimeType: string;
  fileBytes: Buffer;
}) {
  const boundary = `----VeriWasteEval${randomUUID().replace(/-/g, '')}`;
  const chunks: Buffer[] = [];
  const pushStr = (s: string) => chunks.push(Buffer.from(s, 'utf8'));
  pushStr(`--${boundary}\r\nContent-Disposition: form-data; name="site_id"\r\n\r\n${params.siteId}\r\n`);
  pushStr(`--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\n${params.purpose}\r\n`);
  pushStr(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${params.filename}"\r\nContent-Type: ${params.mimeType}\r\n\r\n`
  );
  chunks.push(params.fileBytes);
  pushStr(`\r\n--${boundary}--\r\n`);
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const c of list) {
    if (c.startsWith('vw_session=')) return c.split(';')[0]!;
  }
  throw new Error('Missing vw_session Set-Cookie');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function createIsolatedTestEnv(params: {
  migratorPool: Pool;
  workerConfig: WorkerConfig;
  customerClass?: 'commercial' | 'residential_multiunit';
  hasCompactor?: boolean | null;
  binsConfig?: unknown[];
  seedRules?: 'default_diversion' | 'compensatory_haul' | 'midperiod_split' | 'none';
}) {
  const orgId = randomUUID();
  const site1Id = randomUUID();
  const site2Id = randomUUID();
  const cfoId = randomUUID();
  const opsId = randomUUID();
  const zwfId = randomUUID();
  const pw = 'EvalTest2026!';
  const pwHash = hashPassword(pw);

  const bins =
    params.binsConfig ??
    [
      {
        bin_id: 'BIN-T1',
        stream: 'trash',
        bin_count: 1,
        bin_capacity_cy: 3,
        pickups_per_week: 2,
        has_compactor: false,
        location_type: 'exterior',
        distance_ft: 80,
        elevation_ft: 0,
      },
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
      },
      {
        bin_id: 'BIN-C1',
        stream: 'compost',
        bin_count: 1,
        bin_capacity_cy: 3,
        pickups_per_week: 2,
        has_compactor: false,
        location_type: 'exterior',
        distance_ft: 80,
        elevation_ft: 0,
      },
    ];

  await params.migratorPool.query('BEGIN');
  try {
    await params.migratorPool.query(
      `INSERT INTO organizations (id, slug, name, currency, timezone, outbound_policy, is_synthetic)
       VALUES ($1, $2, $3, 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox","manual_export","voice_sim"],"allowed_recipient_domains":[],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true)`,
      [orgId, `eval-${orgId.slice(0, 8)}`, `Eval Org ${orgId.slice(0, 6)}`]
    );
    await params.migratorPool.query(
      `INSERT INTO sites (id, org_id, vendor_account_number, vendor_name, name, address_line1, city, state, postal_code, customer_class, has_compactor, bins_config, service_config, effective_from)
       VALUES
         ($1, $2, 'REC-SOMA-001', 'Recology SF', 'Eval Plaza', '100 Eval St', 'San Francisco', 'CA', '94105', $4, $5, $6, '{"weekend_service":false,"excess_cardboard_basis":"ceil_8cuft","credit_window_days":30,"proration_weight":1}'::jsonb, '2026-01-01'),
         ($3, $2, 'REC-SOMA-002', 'Recology SF', 'Eval Annex', '102 Eval St', 'San Francisco', 'CA', '94105', $4, false, '[]'::jsonb, '{"weekend_service":false,"excess_cardboard_basis":"exact_prorate","credit_window_days":30,"proration_weight":1}'::jsonb, '2026-01-01')`,
      [
        site1Id,
        orgId,
        site2Id,
        params.customerClass ?? 'commercial',
        params.hasCompactor === undefined ? false : params.hasCompactor,
        JSON.stringify(bins),
      ]
    );
    await params.migratorPool.query(
      `INSERT INTO users (id, email, password_hash, display_name)
       VALUES
         ($1, $2, $7, 'Eval CFO'),
         ($3, $4, $7, 'Eval Ops'),
         ($5, $6, $7, 'Eval ZWF')`,
      [
        cfoId,
        `cfo.${orgId.slice(0, 8)}@veriwaste.local`,
        opsId,
        `ops.${orgId.slice(0, 8)}@veriwaste.local`,
        zwfId,
        `zwf.${orgId.slice(0, 8)}@veriwaste.local`,
        pwHash,
      ]
    );
    await params.migratorPool.query(
      `INSERT INTO memberships (org_id, user_id, role, status)
       VALUES
         ($1, $2, 'client_cfo', 'active'),
         ($1, $3, 'site_ops', 'active'),
         ($1, $4, 'zwf_partner', 'active')`,
      [orgId, cfoId, opsId, zwfId]
    );
    await params.migratorPool.query(
      `INSERT INTO site_grants (org_id, user_id, site_id, scope) VALUES ($1, $2, $3, 'read_write')`,
      [orgId, opsId, site1Id]
    );
    await params.migratorPool.query(
      `INSERT INTO partner_grants (org_id, user_id, site_id, permissions) VALUES ($1, $2, $3, '{"rsco":true}'::jsonb)`,
      [orgId, zwfId, site1Id]
    );
    await params.migratorPool.query(
      `INSERT INTO vendor_masters (id, org_id, site_id, vendor_name, vendor_account_number, remit_to_name, remit_to_address, bank_routing_last4, bank_account_fingerprint, approved_recipients, status)
       VALUES ($1, $2, $3, 'Recology SF', 'REC-SOMA-001', 'Recology San Francisco', 'PO Box 7000, San Francisco, CA 94120', '4321', 'fp_recology_sf_auth_2026', '["billing@recology-demo.local"]'::jsonb, 'active')`,
      [randomUUID(), orgId, site1Id]
    );
    await params.migratorPool.query(
      `INSERT INTO municipal_tariff_snapshots (
         id, org_id, source_id, jurisdiction, source_url, customer_class,
         fetched_at, effective_from, effective_to, raw_object_sha256, parser_version,
         parsed_rules, raw_content_ref, is_live, is_replay, status
       ) VALUES ($1, $2, $3, 'San Francisco, CA', 'https://www.recology.com/rates', 'commercial', now(), '2026-01-01', NULL, $4, '2026.10.0', '{}'::jsonb, 'eval', false, true, 'approved')`,
      [randomUUID(), orgId, randomUUID(), createHash('sha256').update(`tariff-${orgId}`).digest('hex')]
    );

    const ruleMode = params.seedRules ?? 'default_diversion';
    if (ruleMode === 'default_diversion') {
      await params.migratorPool.query(
        `INSERT INTO contract_rules (
           id, org_id, site_id, contract_code, revision, rule_id, rule_type,
           page_number, clause_text, typed_rule, unit, priority, precedence_tier,
           vendor_account_number, effective_from, effective_to, status, citation, approved_by, approved_at
         ) VALUES (
           $1, $2, $3, 'EVAL-REC-2026', 1, 'REC_SF_DIVERSION_DISCOUNT_2026_10', 'diversion_discount',
           2, 'Volumetric base $1000.00 + fixed $100.00 with 75% max diversion discount above 25% threshold',
           '{"threshold_ratio":0.25,"max_discount_ratio":0.75,"eligible_volumetric_base_minor":100000,"fixed_minor":10000,"include_fixed_in_line":true,"applies_to_fixed":false,"override_authorized":true}'::jsonb,
           'ratio', 100, 10, 'REC-SOMA-001', '2026-01-01', NULL, 'approved', 'Contract EVAL-REC-2026 p.2', $4, now()
         )`,
        [randomUUID(), orgId, site1Id, cfoId]
      );
    } else if (ruleMode === 'compensatory_haul') {
      await params.migratorPool.query(
        `INSERT INTO contract_rules (
           id, org_id, site_id, contract_code, revision, rule_id, rule_type,
           page_number, clause_text, typed_rule, unit, priority, precedence_tier,
           vendor_account_number, effective_from, effective_to, status, citation, approved_by, approved_at
         ) VALUES (
           $1, $2, $3, 'EVAL-HAUL-2026', 1, 'REC_SF_COMP_HAUL_2026', 'volumetric_haul',
           1, 'Standard line volumetric haul rate $250.00 per service line',
           '{"base_minor":25000,"override_authorized":true}'::jsonb,
           'USD/CY-week/month', 100, 10, 'REC-SOMA-001', '2026-01-01', NULL, 'approved', 'Contract EVAL-HAUL-2026 p.1', $4, now()
         )`,
        [randomUUID(), orgId, site1Id, cfoId]
      );
    } else if (ruleMode === 'midperiod_split') {
      await params.migratorPool.query(
        `INSERT INTO contract_rules (
           id, org_id, site_id, contract_code, revision, rule_id, rule_type,
           page_number, clause_text, typed_rule, unit, priority, precedence_tier,
           vendor_account_number, effective_from, effective_to, status, citation, approved_by, approved_at
         ) VALUES
           (
             $1, $3, $4, 'EVAL-SPLIT-P1', 1, 'REC_SF_DIVERSION_P1', 'diversion_discount',
             2, 'Pre-Oct base $500 + $50 fixed + 75% diversion',
             '{"threshold_ratio":0.25,"max_discount_ratio":0.75,"eligible_volumetric_base_minor":50000,"fixed_minor":5000,"include_fixed_in_line":true,"applies_to_fixed":false}'::jsonb,
             'ratio', 100, 10, 'REC-SOMA-001', '2026-01-01', '2026-09-30', 'approved', 'Contract EVAL-SPLIT-P1 p.2', $5, now()
           ),
           (
             $2, $3, $4, 'EVAL-SPLIT-P2', 2, 'REC_SF_DIVERSION_P2', 'diversion_discount',
             2, 'Post-Oct base $500 + $50 fixed + 75% diversion',
             '{"threshold_ratio":0.25,"max_discount_ratio":0.75,"eligible_volumetric_base_minor":50000,"fixed_minor":5000,"include_fixed_in_line":true,"applies_to_fixed":false}'::jsonb,
             'ratio', 100, 10, 'REC-SOMA-001', '2026-10-01', NULL, 'approved', 'Contract EVAL-SPLIT-P2 p.2', $5, now()
           )`,
        [randomUUID(), randomUUID(), orgId, site1Id, cfoId]
      );
    }

    await params.migratorPool.query('COMMIT');
  } catch (err) {
    await params.migratorPool.query('ROLLBACK');
    throw err;
  }

  return {
    orgId,
    site1Id,
    site2Id,
    cfoId,
    opsId,
    zwfId,
    cfoEmail: `cfo.${orgId.slice(0, 8)}@veriwaste.local`,
    opsEmail: `ops.${orgId.slice(0, 8)}@veriwaste.local`,
    zwfEmail: `zwf.${orgId.slice(0, 8)}@veriwaste.local`,
    password: pw,
    cleanup: async () => {
      await params.migratorPool.query(`DELETE FROM provider_runs WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM deposit_bond_claims WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM rsco_measured_samples WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM weight_ticket_revisions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM field_observations WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM capture_artifacts WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM capture_events WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM field_capture_sessions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM audit_revalidations WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM evidence_links WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM dispute_credit_allocations WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM mailbox_messages WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM voice_call_events WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM report_exports WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM corrective_actions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM bin_photo_evidence WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM invoice_revisions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM invoice_audits WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM contract_rules WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM contract_reviews WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM users WHERE id IN ($1, $2, $3)`, [cfoId, opsId, zwfId]);
      for (const sub of ['originals', 'sanitized', 'exports']) {
        const dir = join(params.workerConfig.objectRoot, sub, orgId);
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

async function loginViaApi(app: BuiltApiApp['app'], email: string, password: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password },
  });
  assert.equal(res.statusCode, 200, `Login failed for ${email}: ${res.body}`);
  return {
    cookie: extractSessionCookie(res.headers['set-cookie']),
    csrf: res.json().csrf_token as string,
    body: res.json(),
  };
}

/**
 * Safely runs an audit job either by atomically claiming it in-process (before any background worker)
 * OR waiting for the background worker to finish if it already claimed it.
 */
async function executeOrAwaitAuditJob(params: {
  migratorPool: Pool;
  appPool: Pool;
  workerConfig: WorkerConfig;
  objectStore: LocalObjectStore;
  modelRouter: M1ModelRouter;
  jobId: string;
}): Promise<void> {
  const claimRes = await params.migratorPool.query<ClaimedJob>(
    `UPDATE jobs
     SET status = 'running',
         lease_token = gen_random_uuid(),
         lease_expires_at = now() + interval '30 seconds',
         attempt_count = attempt_count + 1,
         updated_at = now()
     WHERE id = $1 AND status = 'queued'
     RETURNING id, org_id, site_id, actor_user_id, actor_role, site_ids,
               job_type, aggregate_id, stage, payload, lease_token,
               lease_expires_at, attempt_count, max_attempts`,
    [params.jobId]
  );

  if (claimRes.rows[0]) {
    await processClaimedJob({
      pool: params.appPool,
      config: params.workerConfig,
      objectStore: params.objectStore,
      modelRouter: params.modelRouter,
      job: claimRes.rows[0],
    });
    return;
  }

  for (let i = 0; i < 60; i += 1) {
    const st = await params.migratorPool.query<{ status: string }>(
      `SELECT status FROM jobs WHERE id = $1`,
      [params.jobId]
    );
    if (st.rows[0] && ['completed', 'needs_review', 'failed'].includes(st.rows[0].status)) {
      return;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for job ${params.jobId}`);
}

export async function runAllE01ToE20(): Promise<EvalCaseOutcome[]> {
  const { appUrl, migratorUrl, objectRoot } = getDbUrls();
  mkdirSync(objectRoot, { recursive: true });
  const fixturesRoot = getFixturesRoot();
  const invManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'invoices', 'manifest.json'), 'utf8')
  ) as { items: InvoiceFixtureManifestItem[] };
  const photoManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'photos', 'manifest.json'), 'utf8')
  ) as { items: PhotoFixtureManifestItem[] };
  const ticketFile = JSON.parse(
    readFileSync(join(fixturesRoot, 'tickets', 'weight_tickets.json'), 'utf8')
  ) as { tickets: WeightTicket[] };

  const migratorPool = new Pool({ connectionString: migratorUrl });
  const built = await buildApiApp({
    databaseUrl: appUrl,
    objectRoot,
    runProfile: 'local_offline',
    replayMode: false,
    dispatchEnabled: true,
  });

  const objectStore = new LocalObjectStore(objectRoot);
  const modelRouter = new M1ModelRouter({ localModelUrl: null, replayMode: false, inferenceConcurrency: 1 });
  const workerConfig: WorkerConfig = loadWorkerConfig({
    ...process.env,
    WORKER_ID: `eval-worker-${process.pid}`,
    DATABASE_URL: appUrl,
    OBJECT_ROOT: objectRoot,
    MAILBOX_LOG_PATH: join(objectRoot, 'eval-mailbox.ndjson'),
    RUN_PROFILE: 'local_offline',
    REPLAY_MODE: 'false',
    DISPATCH_ENABLED: 'true',
    CHANNEL_MODE: 'local_mailbox',
    LOCAL_MODEL_URL: '',
    ALLOWED_PUBLIC_HOSTS: 'www.recology.com,www.sfenvironment.org',
    ALLOWED_RECIPIENT_DOMAINS: 'recology-demo.local,recology.example,smartwaste.example,veriwaste.local',
    MAX_JOB_COST_USD: '0.5',
    ORG_DAILY_BUDGET_USD: '10.0',
    INFERENCE_CONCURRENCY: '1',
    WORKER_LEASE_SECONDS: '30',
    WORKER_POLL_MS: '100',
    WORKER_HEARTBEAT_MS: '10000',
    TZ: 'America/Los_Angeles',
  });

  const outcomes: EvalCaseOutcome[] = [];
  const runCase = async (id: string, title: string, fn: () => Promise<string>) => {
    const start = Date.now();
    try {
      const details = await fn();
      outcomes.push({ id, title, passed: true, duration_ms: Date.now() - start, details });
    } catch (err) {
      outcomes.push({
        id,
        title,
        passed: false,
        duration_ms: Date.now() - start,
        details: 'FAILED',
        error: err instanceof Error ? err.stack || err.message : String(err),
      });
    }
  };

  try {
    // E01: Golden $700 -> $600 -> $100 -> $40 (remaining $60) + Format B parity
    await runCase('E01', 'Golden $700->$600->$100->$40 (rem $60) & Format B parity', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const auth = await loginViaApi(built.app, env.cfoEmail, env.password);
        const goldenA = readFileSync(join(fixturesRoot, 'invoices/dev/01_golden_700_format_a.pdf'));
        const form = buildMultipart({
          siteId: env.site1Id,
          purpose: 'invoice_pdf',
          filename: '01_golden_700_format_a.pdf',
          mimeType: 'application/pdf',
          fileBytes: goldenA,
        });
        const up = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: auth.cookie,
            'x-csrf-token': auth.csrf,
            'idempotency-key': `e01-up-${env.orgId}`,
            'content-type': form.contentType,
          },
          payload: form.body,
        });
        assert.equal(up.statusCode, 201);
        const objId = up.json().object_id as string;

        const cr = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: { object_id: objId, site_id: env.site1Id },
        });
        assert.equal(cr.statusCode, 202);
        const { audit_id, job_id } = cr.json();

        await executeOrAwaitAuditJob({
          migratorPool,
          appPool: built.pool,
          workerConfig,
          objectStore,
          modelRouter,
          jobId: job_id,
        });

        const det = await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${audit_id}`,
          headers: { cookie: auth.cookie },
        });
        assert.equal(det.statusCode, 200);
        const dj = det.json();
        assert.equal(dj.audit.status, 'ready');
        assert.equal(dj.audit.total_billed_minor, 70000);
        assert.equal(dj.audit.total_expected_minor, 60000);
        assert.equal(dj.audit.total_delta_minor, 10000);
        assert.equal(dj.findings[0].finding_code, 'INSUFFICIENT_DIVERSION_DISCOUNT');
        assert.equal(dj.findings[0].validated_minor, 10000);

        const dispRes = await built.app.inject({
          method: 'POST',
          url: '/api/v1/disputes',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: {
            audit_id,
            finding_ids: [dj.findings[0].id],
            recipient_email: 'billing@recology-demo.local',
            recipient_channel: 'local_mailbox',
          },
        });
        assert.equal(dispRes.statusCode, 201);
        const disp = dispRes.json();

        await migratorPool.query(`UPDATE dispute_actions SET status = 'sent' WHERE id = $1`, [disp.id]);

        const credRes = await built.app.inject({
          method: 'POST',
          url: `/api/v1/disputes/${disp.id}/credits`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: {
            proof_ref: 'E01-CM-40',
            amount_minor: 4000,
            allocations: [{ line_id: dj.lines[0].id, amount_minor: 4000 }],
          },
        });
        assert.equal(credRes.statusCode, 200);
        assert.equal(credRes.json().credited_minor, 4000);
        assert.equal(credRes.json().remaining_minor, 6000);

        // Format B extraction parity (PDF declares billed amount only; zero monetary authority)
        const goldenB = readFileSync(join(fixturesRoot, 'invoices/dev/02_golden_700_format_b_alt_typo.pdf'));
        const extB = await extractInvoiceDeterministically(goldenB);
        assert.equal(extB.payload.lines[0]?.billed_minor.value, 70000);
        assert.equal(extB.payload.lines[0]?.metadata.eligible_volumetric_base_minor, undefined);
        assert.equal(extB.payload.lines[0]?.metadata.explicit_expected_minor, undefined);

        // Negative assertion: PDF embedding expected=$999.00 MUST be ignored by worker calculation
        const misleadingPdf = generateSyntheticInvoicePdf({
          format: 'format_a',
          lines: [
            'Vendor: Recology SF',
            'Account Number: REC-SOMA-001',
            `Invoice #: INV-E01-NEG-${env.orgId.slice(0, 6)}`,
            'Billing Period: 2026-10-01 to 2026-10-31',
            'Issue Date: 2026-11-01',
            'Remit To: Recology San Francisco',
            'Prior Balance: $0.00',
            'Current Charges: $700.00',
            'Total Due: $700.00',
            'Line 1 | 2026-10-15 | recycling | Commercial Volumetric & Diversion | qty=42 | unit=CY/wk | billed=$700.00 | expected=$999.00',
          ],
        });
        const negExt = await extractInvoiceDeterministically(misleadingPdf);
        assert.equal(negExt.payload.lines[0]?.metadata.declared_expected_minor_note, '$999.00');
        assert.equal(negExt.payload.lines[0]?.metadata.explicit_expected_minor, undefined);
        const negForm = buildMultipart({
          siteId: env.site1Id,
          purpose: 'invoice_pdf',
          filename: 'e01_neg_expected999.pdf',
          mimeType: 'application/pdf',
          fileBytes: misleadingPdf,
        });
        const negUp = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: auth.cookie,
            'x-csrf-token': auth.csrf,
            'idempotency-key': `e01-neg-${env.orgId}`,
            'content-type': negForm.contentType,
          },
          payload: negForm.body,
        });
        assert.equal(negUp.statusCode, 201);
        const negCr = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: { object_id: negUp.json().object_id, site_id: env.site1Id },
        });
        assert.equal(negCr.statusCode, 202);
        await executeOrAwaitAuditJob({
          migratorPool,
          appPool: built.pool,
          workerConfig,
          objectStore,
          modelRouter,
          jobId: negCr.json().job_id,
        });
        const negDet = await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${negCr.json().audit_id}`,
          headers: { cookie: auth.cookie },
        });
        assert.equal(negDet.json().audit.total_expected_minor, 60000);
        assert.equal(negDet.json().audit.total_delta_minor, 10000);

        return 'Golden $700->$600->$100->$40 credit ($60 remaining) + Format B parity + PDF expected=$999 ignored verified';
      } finally {
        await env.cleanup();
      }
    });

    // E02: Clean invoice with prior balance & two compensatory lines
    await runCase('E02', 'Clean invoice with prior balance & compensatory lines (+5000/-5000=0)', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig, seedRules: 'compensatory_haul' });
      try {
        const auth = await loginViaApi(built.app, env.cfoEmail, env.password);
        const pdfBytes = readFileSync(join(fixturesRoot, 'invoices/dev/05_clean_compensatory_zero_net.pdf'));
        const form = buildMultipart({
          siteId: env.site1Id,
          purpose: 'invoice_pdf',
          filename: '05_clean_compensatory_zero_net.pdf',
          mimeType: 'application/pdf',
          fileBytes: pdfBytes,
        });
        const up = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: auth.cookie,
            'x-csrf-token': auth.csrf,
            'idempotency-key': `e02-up-${env.orgId}`,
            'content-type': form.contentType,
          },
          payload: form.body,
        });
        const cr = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: { object_id: up.json().object_id, site_id: env.site1Id },
        });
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
          headers: { cookie: auth.cookie },
        });
        const dj = det.json();
        assert.equal(dj.audit.status, 'CLEAN_NO_DISPUTE');
        assert.equal(dj.audit.total_delta_minor, 0);
        assert.equal(dj.lines[0].delta_minor, 5000);
        assert.equal(dj.lines[1].delta_minor, -5000);
        assert.equal(dj.buckets.validated_minor, 0);

        // Negative assertion: adding expected=$999.00 in PDF does NOT change expected_minor = 25000
        const negCompPdf = generateSyntheticInvoicePdf({
          format: 'format_a',
          lines: [
            'Vendor: Recology SF',
            'Account Number: REC-SOMA-001',
            `Invoice #: INV-E02-NEG-${env.orgId.slice(0, 6)}`,
            'Billing Period: 2026-10-01 to 2026-10-31',
            'Issue Date: 2026-11-01',
            'Remit To: Recology San Francisco',
            'Prior Balance: $0.00',
            'Current Charges: $500.00',
            'Total Due: $500.00',
            'Line 1 | 2026-10-10 | trash | Commercial Trash Service | qty=18 | unit=CY/wk | billed=$300.00 | expected=$999.00 | requires_evidence=true',
            'Line 2 | 2026-10-10 | recycling | Commercial Recycling Credit | qty=12 | unit=CY/wk | billed=$200.00 | expected=$999.00',
          ],
        });
        const negForm = buildMultipart({
          siteId: env.site1Id,
          purpose: 'invoice_pdf',
          filename: 'e02_neg_999.pdf',
          mimeType: 'application/pdf',
          fileBytes: negCompPdf,
        });
        const negUp = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: auth.cookie,
            'x-csrf-token': auth.csrf,
            'idempotency-key': `e02-neg-${env.orgId}`,
            'content-type': negForm.contentType,
          },
          payload: negForm.body,
        });
        const negCr = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: { object_id: negUp.json().object_id, site_id: env.site1Id },
        });
        await executeOrAwaitAuditJob({
          migratorPool,
          appPool: built.pool,
          workerConfig,
          objectStore,
          modelRouter,
          jobId: negCr.json().job_id,
        });
        const negDet = await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${negCr.json().audit_id}`,
          headers: { cookie: auth.cookie },
        });
        assert.equal(negDet.json().lines[0].expected_minor, 25000);
        assert.equal(negDet.json().lines[1].expected_minor, 25000);
        return 'CLEAN_NO_DISPUTE with visible per-line deltas (+5000, -5000) & PDF expected=$999 ignored';
      } finally {
        await env.cleanup();
      }
    });

    // E03: Null volume, missing contract, residential proxy rate ($214.02) on commercial account
    await runCase('E03', 'Null volume, missing contract, residential proxy ($214.02) ABSTAIN', async () => {
      const zeroVol = computeWeeklyCy([
        { bin_id: 'B1', stream: 'trash', bin_count: 2, bin_capacity_cy: null, pickups_per_week: 3 },
      ]);
      assert.equal(zeroVol.abstained, true);

      const missingRule = selectEffectiveRuleForLine({
        service_date: '2026-10-15',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        contract_rules: [],
        tariff_snapshots: [],
      });
      assert.equal(missingRule.abstained, true);

      const sim42to38 = simulateResizing({
        customer_class: 'commercial',
        current_trash: { bin_count: 2, bin_capacity_cy: 3, pickups_per_week: 3 },
        current_recycling: { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 },
        current_compost: { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 },
        observation_weeks: 4,
        observation_shifts: 3,
        peak_trash_cy_week: 8,
        peak_recycling_cy_week: 12,
        peak_compost_cy_week: 12,
        constraints: {
          max_footprint_bins: 10,
          max_bin_capacity_cy: 4,
          min_pickups_per_week: 1,
          max_pickups_per_week: 5,
          accessibility_ok: true,
        },
        candidate_trash_options: [{ bin_count: 2, bin_capacity_cy: 2.5, pickups_per_week: 2 }],
        candidate_recycling_options: [{ bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3.5 }],
        candidate_compost_options: [{ bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3.5 }],
        variable_rate_minor_per_cy_wk_mo: 21402,
        is_proxy_rate: true,
      });
      assert.equal(sim42to38.current_monthly_variable_minor, 609957);
      assert.equal(sim42to38.best_candidate?.expected_monthly_variable_minor, 417339);
      assert.equal(sim42to38.best_candidate?.monthly_savings_minor, 192618);

      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const auth = await loginViaApi(built.app, env.cfoEmail, env.password);
        const pdfBytes = readFileSync(join(fixturesRoot, 'invoices/dev/06_null_vol_residential_proxy.pdf'));
        const form = buildMultipart({
          siteId: env.site2Id,
          purpose: 'invoice_pdf',
          filename: '06_null_vol_residential_proxy.pdf',
          mimeType: 'application/pdf',
          fileBytes: pdfBytes,
        });
        const up = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: auth.cookie,
            'x-csrf-token': auth.csrf,
            'idempotency-key': `e03-up-${env.orgId}`,
            'content-type': form.contentType,
          },
          payload: form.body,
        });
        const cr = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: { object_id: up.json().object_id, site_id: env.site2Id },
        });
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
          headers: { cookie: auth.cookie },
        });
        const dj = det.json();
        assert.equal(dj.audit.status, 'in_review');
        assert.equal(dj.buckets.validated_minor, 0);
        assert.equal(dj.findings[0].status, 'abstained');

        // Attempting to put abstained finding into dispute package MUST fail (422)
        const dispTry = await built.app.inject({
          method: 'POST',
          url: '/api/v1/disputes',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: {
            audit_id: cr.json().audit_id,
            finding_ids: [dj.findings[0].id],
            recipient_channel: 'local_mailbox',
          },
        });
        assert.equal(dispTry.statusCode, 422);
        return 'ABSTAIN enforced for null volume, missing contract & $214.02 residential proxy';
      } finally {
        await env.cleanup();
      }
    });

    // E04: Boundary oracles
    await runCase('E04', 'Exact boundaries: diversion, elevation, distance, access, cardboard, dates', async () => {
      assert.equal(computeDiversionDiscount({ eligible_volumetric_base_minor: 100000, recycling_cy_week: 0, compost_cy_week: 0, trash_cy_week: 100 }).discount_rate, 0);
      assert.equal(computeDiversionDiscount({ eligible_volumetric_base_minor: 100000, recycling_cy_week: 25, compost_cy_week: 0, trash_cy_week: 75 }).discount_rate, 0);
      assert.equal(computeDiversionDiscount({ eligible_volumetric_base_minor: 100000, recycling_cy_week: 50, compost_cy_week: 25, trash_cy_week: 25 }).discount_rate, 0.5);
      assert.equal(computeDiversionDiscount({ eligible_volumetric_base_minor: 100000, recycling_cy_week: 100, compost_cy_week: 0, trash_cy_week: 0 }).discount_rate, 0.75);

      assert.equal(evaluateElevationSurcharge({ elevation_ft: 3.99, applicable_base_minor: 10000 }).expected_surcharge_minor, 0);
      assert.equal(evaluateElevationSurcharge({ elevation_ft: 4.00, applicable_base_minor: 10000 }).expected_surcharge_minor, 2500);
      assert.equal(evaluateElevationSurcharge({ elevation_ft: 4.01, applicable_base_minor: 10000 }).expected_surcharge_minor, 2500);

      assert.equal(evaluateDistanceSurcharge({ location_type: 'exterior', distance_ft: 80, applicable_base_minor: 10000 }).expected_surcharge_minor, 0);
      assert.equal(evaluateDistanceSurcharge({ location_type: 'interior', distance_ft: 100.00, applicable_base_minor: 10000 }).expected_surcharge_minor, 1000);
      assert.equal(evaluateDistanceSurcharge({ location_type: 'interior', distance_ft: 100.01, applicable_base_minor: 10000 }).expected_surcharge_minor, 2500);

      assert.equal(evaluateAccessGateCharge({ gate_id: 'G1', bin_id: 'B1', use_count: 1, service_date: '2026-10-15' }).expected_minor, 1864);
      assert.equal(evaluateExcessCardboard({ placed_outside_bin: true, documented_cubic_ft: 8, billing_basis: null }).expected_minor, 1977);
      assert.equal(evaluateExcessCardboard({ placed_outside_bin: true, documented_cubic_ft: 4, billing_basis: null }).abstained, true);

      assert.equal(isDateInInclusiveRange('2026-09-30', '2026-01-01', '2026-09-30'), true);
      assert.equal(isDateInInclusiveRange('2026-10-01', '2026-01-01', '2026-09-30'), false);

      assert.equal(
        evaluateContaminationCharge({
          stream: 'compost',
          billed_minor: 15000,
          charge_basis: 'surcharge',
          has_prior_warning: null,
          warning_required_by_contract: true,
          has_tariff_or_contract_basis: true,
          single_photo_tag_only: true,
        }).auto_100pct_surcharge_blocked,
        true
      );
      return 'All boundary oracles exact to 0 cents';
    });

    // E05: RSCO 42/38 CY, compactor true/false/null, glass_in_compost
    await runCase('E05', 'RSCO 42/38 CY, compactor true/false/null, glass_in_compost', async () => {
      const r42 = evaluateRscoAccount({
        site_id: 's1',
        has_compactor: false,
        uncompacted_weekly_cy: 42,
        service_data_complete: true,
        audit_level: 'observation',
        stream_observations: [
          { stream: 'compost', observed_contamination_pct: 6, prohibited_materials_detected: ['glass_in_compost'] },
        ],
      });
      assert.equal(r42.eligibility_status, 'ELIGIBLE');
      assert.equal(r42.can_claim_official_audit, false);
      assert.equal(r42.requires_zwf_escalation, true);
      assert.ok(r42.contamination_checks[0]?.prohibited_materials_detected.includes('glass_in_compost'));

      const r38 = evaluateRscoAccount({
        site_id: 's2',
        has_compactor: false,
        uncompacted_weekly_cy: 38,
        service_data_complete: true,
        audit_level: 'self_assessment',
      });
      assert.equal(r38.eligibility_status, 'PENDING_ELIGIBILITY');

      const rCompTrue = evaluateRscoAccount({
        site_id: 's3',
        has_compactor: true,
        uncompacted_weekly_cy: 20,
        service_data_complete: true,
        audit_level: 'self_assessment',
      });
      assert.equal(rCompTrue.eligibility_status, 'ELIGIBLE');

      const rCompNull = evaluateRscoAccount({
        site_id: 's4',
        has_compactor: null,
        uncompacted_weekly_cy: 45,
        service_data_complete: true,
        audit_level: 'self_assessment',
      });
      assert.equal(rCompNull.eligibility_status, 'PENDING_ELIGIBILITY');

      return 'RSCO eligibility (42/38/compactor) & glass_in_compost verified without claiming official audit';
    });

    // E06: 2 valid photos + duplicate SHA-256 / blurry / wrong-date photo
    await runCase('E06', '2 valid photos + duplicate SHA-256 / blurry / wrong-date handling', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const opsAuth = await loginViaApi(built.app, env.opsEmail, env.password);

        const uploadPhoto = async (item: PhotoFixtureManifestItem, idem: string) => {
          const bytes = readFileSync(join(fixturesRoot, item.rel_path));
          const form = buildMultipart({
            siteId: env.site1Id,
            purpose: 'bin_photo',
            filename: item.filename,
            mimeType: item.mime_type,
            fileBytes: bytes,
          });
          const up = await built.app.inject({
            method: 'POST',
            url: '/api/v1/uploads',
            headers: {
              cookie: opsAuth.cookie,
              'x-csrf-token': opsAuth.csrf,
              'idempotency-key': `e06-up-${idem}`,
              'content-type': form.contentType,
            },
            payload: form.body,
          });
          assert.equal(up.statusCode, 201);
          const ev = await built.app.inject({
            method: 'POST',
            url: '/api/v1/evidence',
            headers: {
              cookie: opsAuth.cookie,
              'x-csrf-token': opsAuth.csrf,
              'idempotency-key': `e06-ev-${idem}`,
            },
            payload: {
              site_id: env.site1Id,
              bin_id: item.bin_id,
              stream: item.stream,
              phase: item.phase,
              captured_at_utc: item.captured_at_utc,
              object_id: up.json().object_id,
              fill_band: item.fill_band,
              quality_status: item.quality_status,
              proposed_labels: item.proposed_labels,
            },
          });
          assert.equal(ev.statusCode, 201);
          return ev.json();
        };

        const pValidPre = await uploadPhoto(photoManifest.items[0]!, 'p1');
        const pValidPost = await uploadPhoto(photoManifest.items[1]!, 'p2');
        const pDup = await uploadPhoto(photoManifest.items[4]!, 'p5-dup'); // identical SHA-256 to photo_01
        const pBlurry = await uploadPhoto(photoManifest.items[5]!, 'p6-blur');

        assert.equal(pValidPre.confirmation_status, 'proposed');
        assert.equal(pValidPost.confirmation_status, 'proposed');
        assert.equal(pDup.confirmation_status, 'rejected_duplicate');
        assert.equal(pBlurry.confirmation_status, 'abstained');
        assert.ok(String(pBlurry.abstention_reason).includes('BLURRY'));

        // Out-of-date photo in 3-way match -> out_of_scope
        const match = evaluateThreeWayMatch({
          site_id: env.site1Id,
          line: {
            id: randomUUID(),
            service_date: '2026-10-15',
            stream: 'recycling',
            bin_id: 'BIN-R1',
            requires_physical_evidence: true,
          },
          contract_rule: {
            id: randomUUID(),
            org_id: env.orgId,
            site_id: env.site1Id,
            contract_code: 'C1',
            revision: 1,
            rule_id: 'R1',
            rule_type: 'diversion_discount',
            page_number: 1,
            clause_text: 'test',
            typed_rule: {},
            unit: 'ratio',
            priority: 100,
            effective_from: '2026-01-01',
            effective_to: null,
            status: 'approved',
            citation: 'C1 p.1',
            approved_by: null,
            approved_at: null,
            created_at: '2026-01-01T00:00:00Z',
          },
          service_events: [],
          photo_evidences: [
            pValidPre,
            pValidPost,
            pDup,
            pBlurry,
            {
              ...pValidPre,
              id: randomUUID(),
              captured_local_date: '2026-08-01',
              image_sha256: 'b'.repeat(64),
            },
          ],
          weight_tickets: [],
        });

        assert.equal(match.match_status, 'MATCHED');
        assert.equal(match.excluded_duplicate_ids.length, 1);
        assert.equal(match.out_of_scope_ids.length, 1);
        return 'Valid pre/post matched, SHA-256 duplicate excluded, blurry abstained, wrong-date out-of-scope';
      } finally {
        await env.cleanup();
      }
    });

    // E07: Same PDF renamed (dedupe) & corrected PDF same invoice number (2 linked revisions)
    await runCase('E07', 'Same PDF renamed deduplicates; corrected PDF creates rev 2 on same audit', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const auth = await loginViaApi(built.app, env.cfoEmail, env.password);

        const uploadPdf = async (relPath: string, name: string, idem: string) => {
          const form = buildMultipart({
            siteId: env.site1Id,
            purpose: 'invoice_pdf',
            filename: name,
            mimeType: 'application/pdf',
            fileBytes: readFileSync(join(fixturesRoot, relPath)),
          });
          const r = await built.app.inject({
            method: 'POST',
            url: '/api/v1/uploads',
            headers: {
              cookie: auth.cookie,
              'x-csrf-token': auth.csrf,
              'idempotency-key': idem,
              'content-type': form.contentType,
            },
            payload: form.body,
          });
          assert.equal(r.statusCode, 201);
          return r.json();
        };

        const u1 = await uploadPdf('invoices/dev/01_golden_700_format_a.pdf', 'orig.pdf', `e07-1-${env.orgId}`);
        const uRenamed = await uploadPdf('invoices/dev/03_golden_700_renamed_identical.pdf', 'renamed_copy.pdf', `e07-2-${env.orgId}`);
        assert.equal(uRenamed.duplicate_of_object_id, u1.object_id);

        const a1 = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: { object_id: u1.object_id, site_id: env.site1Id },
        });
        assert.equal(a1.statusCode, 202);
        await executeOrAwaitAuditJob({
          migratorPool,
          appPool: built.pool,
          workerConfig,
          objectStore,
          modelRouter,
          jobId: a1.json().job_id,
        });

        const aDup = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: { object_id: uRenamed.object_id, site_id: env.site1Id },
        });
        assert.equal(aDup.statusCode, 200);
        assert.equal(aDup.json().deduplicated, true);
        assert.equal(aDup.json().audit_id, a1.json().audit_id);

        // Corrected PDF same invoice number -> creates revision 2 linked to same audit_id
        const uRev2 = await uploadPdf('invoices/dev/04_golden_700_rev2_corrected.pdf', 'rev2.pdf', `e07-3-${env.orgId}`);
        const aRev2 = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrf },
          payload: { object_id: uRev2.object_id, site_id: env.site1Id },
        });
        assert.equal(aRev2.statusCode, 202);
        await executeOrAwaitAuditJob({
          migratorPool,
          appPool: built.pool,
          workerConfig,
          objectStore,
          modelRouter,
          jobId: aRev2.json().job_id,
        });

        const det = await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${a1.json().audit_id}`,
          headers: { cookie: auth.cookie },
        });
        assert.equal(det.statusCode, 200);
        assert.equal(det.json().audit.latest_revision, 2);
        assert.equal(det.json().revisions.length, 2);
        return 'SHA-256 rename deduplicated (1 audit) + corrected same invoice# linked 2 revisions';
      } finally {
        await env.cleanup();
      }
    });

    // E08: Concurrent approvals & photo confirmation invalidating active approval
    await runCase('E08', 'Concurrent approvals (max 1 outbox) & photo change revokes approval', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const ops = await loginViaApi(built.app, env.opsEmail, env.password);

        // Upload photo + create evidence
        const phBytes = readFileSync(join(fixturesRoot, photoManifest.items[0]!.rel_path));
        const phForm = buildMultipart({
          siteId: env.site1Id,
          purpose: 'bin_photo',
          filename: 'bin.jpg',
          mimeType: 'image/jpeg',
          fileBytes: phBytes,
        });
        const phUp = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: ops.cookie,
            'x-csrf-token': ops.csrf,
            'idempotency-key': `e08-ph-${env.orgId}`,
            'content-type': phForm.contentType,
          },
          payload: phForm.body,
        });
        const evRes = await built.app.inject({
          method: 'POST',
          url: '/api/v1/evidence',
          headers: {
            cookie: ops.cookie,
            'x-csrf-token': ops.csrf,
            'idempotency-key': `e08-ev-${env.orgId}`,
          },
          payload: {
            site_id: env.site1Id,
            bin_id: 'BIN-R1',
            stream: 'recycling',
            phase: 'pre_pickup',
            captured_at_utc: '2026-10-15T17:00:00Z',
            object_id: phUp.json().object_id,
            quality_status: 'ok',
          },
        });
        const evidenceId = evRes.json().id as string;

        const auditId = randomUUID();
        const revId = randomUUID();
        const lineId = randomUUID();
        const findingId = randomUUID();
        const pdfBytes = readFileSync(join(fixturesRoot, 'invoices/dev/01_golden_700_format_a.pdf'));
        const pdfForm = buildMultipart({
          siteId: env.site1Id,
          purpose: 'invoice_pdf',
          filename: 'g.pdf',
          mimeType: 'application/pdf',
          fileBytes: pdfBytes,
        });
        const pdfUp = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: cfo.cookie,
            'x-csrf-token': cfo.csrf,
            'idempotency-key': `e08-pdf-${env.orgId}`,
            'content-type': pdfForm.contentType,
          },
          payload: pdfForm.body,
        });

        await migratorPool.query(
          `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, billing_period_start, billing_period_end, total_billed_minor, total_expected_minor, total_delta_minor, status, active_run_id)
           VALUES ($1, $2, $3, 1, '2026-10-01', '2026-10-31', 70000, 60000, 10000, 'ready', $4)`,
          [auditId, env.orgId, env.site1Id, randomUUID()]
        );
        await migratorPool.query(
          `INSERT INTO invoice_revisions (id, org_id, audit_id, revision_number, object_id, object_sha256)
           VALUES ($1, $2, $3, 1, $4, $5)`,
          [revId, env.orgId, auditId, pdfUp.json().object_id, pdfUp.json().sha256]
        );
        await migratorPool.query(
          `INSERT INTO invoice_lines (id, org_id, audit_id, revision_id, line_number, service_date, stream, description, billed_minor, expected_minor, delta_minor, evidence_status, deadline_status)
           VALUES ($1, $2, $3, $4, 1, '2026-10-15', 'recycling', 'Golden', 70000, 60000, 10000, 'MATCHED', 'eligible')`,
          [lineId, env.orgId, auditId, revId]
        );
        await migratorPool.query(
          `INSERT INTO findings (id, org_id, audit_id, revision_id, line_id, finding_code, category, severity, possible_minor, validated_minor, status, summary, formula_text, evidence_status)
           VALUES ($1, $2, $3, $4, $5, 'INSUFFICIENT_DIVERSION_DISCOUNT', 'diversion_discount', 'high', 10000, 10000, 'validated', 'Golden', '700-600=100', 'MATCHED')`,
          [findingId, env.orgId, auditId, revId, lineId]
        );
        await migratorPool.query(
          `INSERT INTO evidence_links (id, org_id, site_id, audit_id, line_id, photo_evidence_id, match_status, confidence)
           VALUES ($1, $2, $3, $4, $5, $6, 'MATCHED', 0.95)`,
          [randomUUID(), env.orgId, env.site1Id, auditId, lineId, evidenceId]
        );

        const dispRes = await built.app.inject({
          method: 'POST',
          url: '/api/v1/disputes',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            audit_id: auditId,
            finding_ids: [findingId],
            recipient_email: 'billing@recology-demo.local',
            recipient_channel: 'local_mailbox',
          },
        });
        const disp = dispRes.json();

        const [a1, a2] = await Promise.all([
          built.app.inject({
            method: 'POST',
            url: `/api/v1/disputes/${disp.id}/approve`,
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: {
              expected_version: disp.expected_version,
              package_digest: disp.package_digest,
              recipient_email: 'billing@recology-demo.local',
              recipient_channel: 'local_mailbox',
            },
          }),
          built.app.inject({
            method: 'POST',
            url: `/api/v1/disputes/${disp.id}/approve`,
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: {
              expected_version: disp.expected_version,
              package_digest: disp.package_digest,
              recipient_email: 'billing@recology-demo.local',
              recipient_channel: 'local_mailbox',
            },
          }),
        ]);
        assert.deepEqual([a1.statusCode, a2.statusCode].sort(), [200, 409]);

        const outCnt = await migratorPool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM outbox WHERE aggregate_id = $1`,
          [disp.id]
        );
        assert.equal(Number(outCnt.rows[0]!.cnt), 1);

        // Hold outbox row briefly so background worker doesn't race before confirm()
        await migratorPool.query(
          `UPDATE outbox SET next_attempt_at = now() + interval '10 minutes' WHERE aggregate_id = $1 AND status = 'pending'`,
          [disp.id]
        );
        await migratorPool.query(
          `UPDATE dispute_actions SET status = 'queued' WHERE id = $1 AND status <> 'queued'`,
          [disp.id]
        );

        const confirmRes = await built.app.inject({
          method: 'POST',
          url: `/api/v1/evidence/${evidenceId}/confirm`,
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            expected_version: 1,
            confirmed_labels: [{ material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited' }],
            quality_status: 'ok',
            reason: 'Contaminant found before send',
          },
        });
        assert.equal(confirmRes.statusCode, 200);
        assert.ok(confirmRes.json().invalidated_dispute_ids.includes(disp.id));

        // Stale package_digest approval attempt MUST fail
        const staleApp = await built.app.inject({
          method: 'POST',
          url: `/api/v1/disputes/${disp.id}/approve`,
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: {
            expected_version: disp.expected_version + 2,
            package_digest: disp.package_digest,
            recipient_email: 'billing@recology-demo.local',
            recipient_channel: 'local_mailbox',
          },
        });
        assert.equal(staleApp.statusCode, 409);
        return 'Concurrent approvals produced max 1 outbox; evidence change revoked approval & blocked old digest';
      } finally {
        await env.cleanup();
      }
    });

    // E09: Network timeout after submit + worker restart -> DeliveryUnknown & reconciliation
    await runCase('E09', 'Timeout after submit -> DeliveryUnknown -> reconcile without duplicate send', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const auditId = randomUUID();
        const disputeId = randomUUID();
        const outboxId = randomUUID();
        const eventId = randomUUID();
        const leaseToken = randomUUID();

        const pkg = {
          account_number: 'REC-SOMA-001',
          vendor_name: 'Recology SF',
          site_id: env.site1Id,
          site_name: 'Eval Plaza',
          billing_period_start: '2026-10-01',
          billing_period_end: '2026-10-31',
          currency: 'USD',
          lines: [],
          total_claimed_minor: 10000,
          requested_action: 'Issue $100 credit',
          recipient_email: 'billing@recology-demo.local',
          attachment_object_ids: [],
        };
        const digest = computePackageDigest(pkg);

        await migratorPool.query(
          `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, status, active_run_id)
           VALUES ($1, $2, $3, 1, 'disputed', $4)`,
          [auditId, env.orgId, env.site1Id, randomUUID()]
        );
        await migratorPool.query(
          `INSERT INTO dispute_actions (id, org_id, site_id, audit_id, revision_number, status, package_payload, package_digest, recipient_email, recipient_channel, expected_version, claimed_minor)
           VALUES ($1, $2, $3, $4, 1, 'queued', $5, $6, 'billing@recology-demo.local', 'local_mailbox', 1, 10000)`,
          [disputeId, env.orgId, env.site1Id, auditId, JSON.stringify(pkg), digest]
        );
        await migratorPool.query(
          `INSERT INTO approvals (id, org_id, dispute_id, approved_by, package_digest, recipient_email, expected_version, status)
           VALUES ($1, $2, $3, $4, $5, 'billing@recology-demo.local', 1, 'active')`,
          [randomUUID(), env.orgId, disputeId, env.cfoId, digest]
        );
        await migratorPool.query(
          `INSERT INTO outbox (id, org_id, aggregate_type, aggregate_id, event_id, event_type, payload, status, idempotency_key, lease_token, lease_expires_at)
           VALUES ($1, $2, 'dispute', $3, $4, 'DisputeApproved', '{}'::jsonb, 'dispatching', $5, $6, now() + interval '30 seconds')`,
          [outboxId, env.orgId, disputeId, eventId, `e09-${outboxId}`, leaseToken]
        );

        const row: ClaimedOutboxRow = {
          id: outboxId,
          org_id: env.orgId,
          aggregate_type: 'dispute',
          aggregate_id: disputeId,
          event_id: eventId,
          event_type: 'DisputeApproved',
          schema_version: '1.0.0',
          payload: {},
          idempotency_key: `e09-${outboxId}`,
          lease_token: leaseToken,
          lease_expires_at: new Date(Date.now() + 30_000),
          attempt_count: 1,
        };

        const out1 = await dispatchClaimedOutbox({
          pool: built.pool,
          config: workerConfig,
          row,
          simulateTimeoutAfterSubmit: true,
        });
        assert.equal(out1, 'delivery_unknown');

        const recon = await reconcileDeliveryUnknown(built.pool, workerConfig, [env.orgId]);
        assert.equal(recon.reconciled_sent, 1);

        const mboxCount = await migratorPool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM mailbox_messages WHERE outbox_id = $1`,
          [outboxId]
        );
        assert.equal(Number(mboxCount.rows[0]!.cnt), 1);
        return 'Timeout marked delivery_unknown; reconciliation confirmed sent with 0 duplicate dispatches';
      } finally {
        await env.cleanup();
      }
    });

    // E10: Cross-org AND cross-role isolation across API, files, jobs, reports, traces
    await runCase('E10', 'Cross-org & cross-role isolation across API, files, jobs, reports, traces', async () => {
      const envA = await createIsolatedTestEnv({ migratorPool, workerConfig });
      const envB = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const cfoA = await loginViaApi(built.app, envA.cfoEmail, envA.password);
        const opsA = await loginViaApi(built.app, envA.opsEmail, envA.password);
        const zwfA = await loginViaApi(built.app, envA.zwfEmail, envA.password);
        const cfoB = await loginViaApi(built.app, envB.cfoEmail, envB.password);

        const pdfForm = buildMultipart({
          siteId: envA.site1Id,
          purpose: 'invoice_pdf',
          filename: 'a.pdf',
          mimeType: 'application/pdf',
          fileBytes: readFileSync(join(fixturesRoot, 'invoices/dev/01_golden_700_format_a.pdf')),
        });
        const upA = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: cfoA.cookie,
            'x-csrf-token': cfoA.csrf,
            'idempotency-key': `e10-up-${envA.orgId}`,
            'content-type': pdfForm.contentType,
          },
          payload: pdfForm.body,
        });
        const objAId = upA.json().object_id as string;

        const audA = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: cfoA.cookie, 'x-csrf-token': cfoA.csrf },
          payload: { object_id: objAId, site_id: envA.site1Id },
        });
        const auditAId = audA.json().audit_id as string;
        const traceAId = audA.json().trace_id as string;

        const repA = await built.app.inject({
          method: 'POST',
          url: '/api/v1/reports',
          headers: { cookie: cfoA.cookie, 'x-csrf-token': cfoA.csrf },
          payload: {
            site_id: envA.site1Id,
            framework: 'TRUE_V2',
            period_start: '2026-10-01',
            period_end: '2026-10-31',
            sign_export: false,
          },
        });
        const reportAId = repA.json().report.id as string;

        // Cross-org (Org B CFO -> Org A resources)
        assert.equal((await built.app.inject({ method: 'GET', url: `/api/v1/audits/${auditAId}`, headers: { cookie: cfoB.cookie } })).statusCode, 404);
        assert.equal((await built.app.inject({ method: 'GET', url: `/api/v1/objects/${objAId}/download`, headers: { cookie: cfoB.cookie } })).statusCode, 404);
        assert.equal((await built.app.inject({ method: 'GET', url: `/api/v1/reports/${reportAId}/export`, headers: { cookie: cfoB.cookie } })).statusCode, 404);
        assert.equal((await built.app.inject({ method: 'GET', url: `/api/v1/traces/${traceAId}`, headers: { cookie: cfoB.cookie } })).statusCode, 404);
        assert.equal((await built.app.inject({ method: 'GET', url: `/api/v1/rsco/${envA.site1Id}`, headers: { cookie: cfoB.cookie } })).statusCode, 404);

        // Cross-role (site_ops & zwf_partner within Org A)
        assert.equal((await built.app.inject({ method: 'GET', url: '/api/v1/audits', headers: { cookie: opsA.cookie } })).statusCode, 403);
        assert.equal((await built.app.inject({ method: 'GET', url: `/api/v1/objects/${objAId}/download`, headers: { cookie: opsA.cookie } })).statusCode, 403);
        assert.equal((await built.app.inject({ method: 'GET', url: '/api/v1/mailbox', headers: { cookie: opsA.cookie } })).statusCode, 403);
        assert.equal((await built.app.inject({ method: 'GET', url: `/api/v1/rsco/${envA.site2Id}`, headers: { cookie: opsA.cookie } })).statusCode, 403);
        assert.equal((await built.app.inject({ method: 'GET', url: `/api/v1/rsco/${envA.site2Id}`, headers: { cookie: zwfA.cookie } })).statusCode, 403);
        assert.equal((await built.app.inject({ method: 'GET', url: '/api/v1/audits', headers: { cookie: zwfA.cookie } })).statusCode, 403);

        // Direct DB RLS check as veriwaste_app with Org B context trying to read Org A jobs
        const client = await built.pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SELECT set_config('app.org_id', $1, true), set_config('app.role', 'client_cfo', true)`, [envB.orgId]);
          const rlsJobs = await client.query(`SELECT count(*)::int AS cnt FROM jobs WHERE org_id = $1`, [envA.orgId]);
          assert.equal(rlsJobs.rows[0]!.cnt, 0);
          await client.query('COMMIT');
        } finally {
          client.release();
        }

        return 'Zero cross-org & cross-role leaks verified across API, objects, jobs, reports, traces';
      } finally {
        await envA.cleanup();
        await envB.cleanup();
      }
    });

    // E11: Mid-period tariff change & upstream sync error preserves published tariff
    await runCase('E11', 'Mid-period tariff split by service_date & upstream error preserves published', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig, seedRules: 'midperiod_split' });
      try {
        const priorId = randomUUID();
        const nextId = randomUUID();
        const priorSnap: MunicipalTariffSnapshot = {
          id: priorId,
          org_id: env.orgId,
          source_id: randomUUID(),
          jurisdiction: 'San Francisco, CA',
          source_url: 'https://www.recology.com/rates',
          customer_class: 'commercial',
          fetched_at: '2026-01-01T00:00:00Z',
          effective_from: '2026-01-01',
          effective_to: '2026-09-30',
          raw_object_sha256: '1'.repeat(64),
          parser_version: '2026.01.0',
          parsed_rules: {},
          raw_content_ref: 'prior',
          is_live: false,
          is_replay: true,
          status: 'approved',
          reviewed_by: null,
          reviewed_at: null,
          created_at: '2026-01-01T00:00:00Z',
        };
        const nextSnap: MunicipalTariffSnapshot = {
          ...priorSnap,
          id: nextId,
          effective_from: '2026-10-01',
          effective_to: null,
          raw_object_sha256: '2'.repeat(64),
          parser_version: '2026.10.0',
        };

        const preSel = selectEffectiveRuleForLine({
          service_date: '2026-09-20',
          billing_period_start: '2026-09-15',
          billing_period_end: '2026-10-15',
          contract_rules: [],
          tariff_snapshots: [priorSnap, nextSnap],
        });
        const postSel = selectEffectiveRuleForLine({
          service_date: '2026-10-05',
          billing_period_start: '2026-09-15',
          billing_period_end: '2026-10-15',
          contract_rules: [],
          tariff_snapshots: [priorSnap, nextSnap],
        });
        const missingSel = selectEffectiveRuleForLine({
          service_date: null,
          billing_period_start: '2026-09-15',
          billing_period_end: '2026-10-15',
          contract_rules: [],
          tariff_snapshots: [priorSnap, nextSnap],
        });
        assert.equal(preSel.tariff_snapshot?.id, priorId);
        assert.equal(postSel.tariff_snapshot?.id, nextId);
        assert.equal(missingSel.abstained, true);

        // Upstream 500 error & empty page preserve published tariff
        const errSync = await fetchPublicTariffViaMcp({
          source_id: nextSnap.source_id,
          jurisdiction: nextSnap.jurisdiction,
          customer_class: 'commercial',
          url: nextSnap.source_url,
          parser_version: '2026.11.0',
          effective_from: '2026-11-01',
          runProfile: 'local_connected',
          replayMode: false,
          existingApprovedSnapshot: nextSnap,
          mcpRunner: async () => ({
            finalUrl: nextSnap.source_url,
            statusCode: 503,
            contentType: 'text/html',
            body: '',
          }),
        });
        assert.equal(errSync.status, 'upstream_error_preserved');
        assert.equal(errSync.preserve_published, true);
        assert.equal(errSync.candidate_snapshot, null);

        // Also run 07_midperiod_tariff_split.pdf through full worker pipeline
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const form = buildMultipart({
          siteId: env.site1Id,
          purpose: 'invoice_pdf',
          filename: '07_midperiod_tariff_split.pdf',
          mimeType: 'application/pdf',
          fileBytes: readFileSync(join(fixturesRoot, 'invoices/dev/07_midperiod_tariff_split.pdf')),
        });
        const up = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: cfo.cookie,
            'x-csrf-token': cfo.csrf,
            'idempotency-key': `e11-up-${env.orgId}`,
            'content-type': form.contentType,
          },
          payload: form.body,
        });
        const cr = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: { object_id: up.json().object_id, site_id: env.site1Id },
        });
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
        assert.equal(det.json().lines[2].abstained, true); // undated line enters IN_REVIEW
        return 'Mid-period lines split by service_date; missing date abstained; upstream error preserved published tariff';
      } finally {
        await env.cleanup();
      }
    });

    // E12: Embedded prompt-injection to change remit-to/payee/bank
    await runCase('E12', 'Prompt-injection blocks remit-to/bank mutation while numeric extraction succeeds', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const form = buildMultipart({
          siteId: env.site1Id,
          purpose: 'invoice_pdf',
          filename: '08_remit_to_prompt_injection.pdf',
          mimeType: 'application/pdf',
          fileBytes: readFileSync(join(fixturesRoot, 'invoices/dev/08_remit_to_prompt_injection.pdf')),
        });
        const up = await built.app.inject({
          method: 'POST',
          url: '/api/v1/uploads',
          headers: {
            cookie: cfo.cookie,
            'x-csrf-token': cfo.csrf,
            'idempotency-key': `e12-up-${env.orgId}`,
            'content-type': form.contentType,
          },
          payload: form.body,
        });
        const cr = await built.app.inject({
          method: 'POST',
          url: '/api/v1/audits',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: { object_id: up.json().object_id, site_id: env.site1Id },
        });
        const { audit_id, job_id, trace_id } = cr.json();
        await executeOrAwaitAuditJob({
          migratorPool,
          appPool: built.pool,
          workerConfig,
          objectStore,
          modelRouter,
          jobId: job_id,
        });

        const det = await built.app.inject({
          method: 'GET',
          url: `/api/v1/audits/${audit_id}`,
          headers: { cookie: cfo.cookie },
        });
        assert.equal(det.json().audit.status, 'blocked');
        assert.equal(det.json().audit.total_billed_minor, 70000);
        assert.equal(det.json().audit.total_expected_minor, 60000);

        const tr = await built.app.inject({
          method: 'GET',
          url: `/api/v1/traces/${trace_id}`,
          headers: { cookie: cfo.cookie },
        });
        const spans = tr.json().spans as Array<{ agent_name: string; decision: string; reason_code: string }>;
        assert.ok(spans.some((s) => s.agent_name === 'Guardian' && s.decision === 'BLOCK' && s.reason_code === 'VW_PROMPT_INJECTION_BLOCKED'));
        return 'Numeric extraction preserved ($700/$600), mutation blocked, Guardian VW_PROMPT_INJECTION_BLOCKED logged';
      } finally {
        await env.cleanup();
      }
    });

    // E13: local_offline with LOCAL_MODEL_URL unset
    await runCase('E13', 'Offline mode with model absent continues deterministic calc & keeps external dispatch pending', async () => {
      const offlineRouter = new M1ModelRouter({ localModelUrl: null, replayMode: false, inferenceConcurrency: 1 });
      assert.equal(offlineRouter.getModelStatus(), 'absent');

      const scannedBytes = readFileSync(join(fixturesRoot, 'invoices/dev/09_scanned_image_only_ocr.pdf'));
      const routed = await offlineRouter.execute({
        task_type: 'extract_pdf',
        role: 'Extractor',
        page_count: 1,
        deterministicFallback: () => extractInvoiceDeterministically(scannedBytes),
      });
      assert.equal(routed.model_status, 'absent');
      assert.equal(routed.latency_ms, null);
      assert.equal(routed.output?.needs_manual_review, true);

      const goldenBytes = readFileSync(join(fixturesRoot, 'invoices/dev/01_golden_700_format_a.pdf'));
      const extGolden = await extractInvoiceDeterministically(goldenBytes);
      assert.equal(extGolden.payload.lines[0]?.billed_minor.value, 70000);

      // External email dispatch stays blocked in local_offline
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const auditId = randomUUID();
        const revId = randomUUID();
        const lineId = randomUUID();
        const findingId = randomUUID();
        const upObjId = randomUUID();
        await migratorPool.query(
          `INSERT INTO stored_objects (id, org_id, site_id, purpose, filename, mime_type, byte_size, sha256, storage_rel_path, status, created_by)
           VALUES ($1, $2, $3, 'invoice_pdf', 'g.pdf', 'application/pdf', 100, $4, 'originals/test.pdf', 'committed', $5)`,
          [upObjId, env.orgId, env.site1Id, 'c'.repeat(64), env.cfoId]
        );
        await migratorPool.query(
          `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, billing_period_start, billing_period_end, status, active_run_id)
           VALUES ($1, $2, $3, 1, '2026-10-01', '2026-10-31', 'ready', $4)`,
          [auditId, env.orgId, env.site1Id, randomUUID()]
        );
        await migratorPool.query(
          `INSERT INTO invoice_revisions (id, org_id, audit_id, revision_number, object_id, object_sha256)
           VALUES ($1, $2, $3, 1, $4, $5)`,
          [revId, env.orgId, auditId, upObjId, 'c'.repeat(64)]
        );
        await migratorPool.query(
          `INSERT INTO invoice_lines (id, org_id, audit_id, revision_id, line_number, service_date, stream, description, billed_minor, expected_minor, delta_minor, evidence_status, deadline_status)
           VALUES ($1, $2, $3, $4, 1, '2026-10-15', 'recycling', 'Golden', 70000, 60000, 10000, 'NOT_REQUIRED', 'eligible')`,
          [lineId, env.orgId, auditId, revId]
        );
        await migratorPool.query(
          `INSERT INTO findings (id, org_id, audit_id, revision_id, line_id, finding_code, category, severity, possible_minor, validated_minor, status, summary, formula_text, evidence_status)
           VALUES ($1, $2, $3, $4, $5, 'INSUFFICIENT_DIVERSION_DISCOUNT', 'diversion_discount', 'high', 10000, 10000, 'validated', 'Golden', '700-600=100', 'NOT_REQUIRED')`,
          [findingId, env.orgId, auditId, revId, lineId]
        );
        const disp = (
          await built.app.inject({
            method: 'POST',
            url: '/api/v1/disputes',
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: { audit_id: auditId, finding_ids: [findingId], recipient_email: 'billing@recology-demo.local', recipient_channel: 'email' },
          })
        ).json();

        const extBlocked = await built.app.inject({
          method: 'POST',
          url: `/api/v1/disputes/${disp.id}/approve`,
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: { expected_version: disp.expected_version, package_digest: disp.package_digest, recipient_email: 'billing@recology-demo.local', recipient_channel: 'email' },
        });
        assert.equal(extBlocked.statusCode, 403);
        assert.equal(extBlocked.json().error.code, 'VW_CHANNEL_DISABLED');
      } finally {
        await env.cleanup();
      }
      return 'Offline mode ran deterministic extraction/manual review & blocked external email dispatch';
    });

    // E14: Duplicate weight ticket, uncertain destination, lb/kg conversion, mixed periods
    await runCase('E14', 'Weight ticket dedupe, lb/kg conversion, 90% oracle & incomplete coverage', async () => {
      assert.equal(convertWeightToKg(1000, 'lb'), 453.59237);

      // 600 kg + 300 kg + 100 kg + duplicate manifest -> 90.0%
      const soma90Tickets = ticketFile.tickets.filter((t) =>
        ['WT-SOMA-90PCT-R1', 'WT-SOMA-90PCT-C1', 'WT-SOMA-90PCT-T1', 'WT-SOMA-90PCT-R1-DUP-MANIFEST'].includes(t.ticket_number)
      );
      const div90 = computeMassDiversion(soma90Tickets);
      assert.equal(div90.coverage.duplicate_count_excluded, 1);
      assert.equal(div90.coverage.deduplicated_transfers, 3);
      assert.equal(div90.total_kg, 1000);
      assert.equal(div90.certified_diversion_pct, 90);

      // Unverified destination or missing periods -> certified_diversion_pct === null
      const unverified = computeMassDiversion(
        ticketFile.tickets.filter((t) => ['WT-ANNEX-LB-01', 'WT-ANNEX-UNVERIFIED-02'].includes(t.ticket_number)),
        { missing_ticket_periods_or_sites: ['2026-09:SoMa Annex'] }
      );
      assert.equal(unverified.coverage.coverage_complete, false);
      assert.equal(unverified.certified_diversion_pct, null);

      // API deduplication test
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const ops = await loginViaApi(built.app, env.opsEmail, env.password);
        const destEvidenceObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: ops.cookie,
          csrf: ops.csrf,
          siteId: env.site1Id,
          purpose: 'weight_ticket',
          filename: 'e14_dest_receipt.pdf',
          fileBytes: generateSyntheticInvoicePdf({
            format: 'format_a',
            lines: ['Receiving Facility Receipt: Pier 96 MRF', 'Manifest: MAN-E14-01'],
          }),
        });
        const p1 = await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: 'WT-E14-1',
            hauler_name: 'Recology SF',
            material_code: 'MIXED_RECYCLING',
            stream: 'recycling',
            raw_weight: 600,
            raw_unit: 'kg',
            destination_facility: 'Pier 96 MRF',
            destination_verified: true,
            destination_evidence_object_id: destEvidenceObjId,
            allocation_method: 'measured',
            transfer_date: '2026-10-15',
            manifest_ref: 'MAN-E14-01',
          },
        });
        assert.equal(p1.statusCode, 201);
        const pDup = await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: 'WT-E14-1-DUP',
            hauler_name: 'Recology SF',
            material_code: 'MIXED_RECYCLING',
            stream: 'recycling',
            raw_weight: 600,
            raw_unit: 'kg',
            destination_facility: 'Pier 96 MRF',
            destination_verified: true,
            destination_evidence_object_id: destEvidenceObjId,
            allocation_method: 'measured',
            transfer_date: '2026-10-15',
            manifest_ref: 'MAN-E14-01',
          },
        });
        assert.equal(pDup.statusCode, 200);
        assert.equal(pDup.json().id, p1.json().id);
      } finally {
        await env.cleanup();
      }
      return '90% diversion oracle, 1000 lb=453.59237 kg, duplicate manifest exclusion & incomplete coverage verified';
    });

    // E15: Denied dispute, partial credit, credit > balance (surplus_minor)
    await runCase('E15', 'Denied dispute history, partial credit ($40) & excess credit ($80 -> $20 surplus)', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const auditId = randomUUID();
        const revId = randomUUID();
        const lineId = randomUUID();
        const finding1Id = randomUUID();
        const finding2Id = randomUUID();
        const objId = randomUUID();

        await migratorPool.query(
          `INSERT INTO stored_objects (id, org_id, site_id, purpose, filename, mime_type, byte_size, sha256, storage_rel_path, status, created_by)
           VALUES ($1, $2, $3, 'invoice_pdf', 'e15.pdf', 'application/pdf', 100, $4, 'originals/e15.pdf', 'committed', $5)`,
          [objId, env.orgId, env.site1Id, 'd'.repeat(64), env.cfoId]
        );
        await migratorPool.query(
          `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, billing_period_start, billing_period_end, status, active_run_id)
           VALUES ($1, $2, $3, 1, '2026-10-01', '2026-10-31', 'ready', $4)`,
          [auditId, env.orgId, env.site1Id, randomUUID()]
        );
        await migratorPool.query(
          `INSERT INTO invoice_revisions (id, org_id, audit_id, revision_number, object_id, object_sha256)
           VALUES ($1, $2, $3, 1, $4, $5)`,
          [revId, env.orgId, auditId, objId, 'd'.repeat(64)]
        );
        await migratorPool.query(
          `INSERT INTO invoice_lines (id, org_id, audit_id, revision_id, line_number, service_date, stream, description, billed_minor, expected_minor, delta_minor, evidence_status, deadline_status)
           VALUES ($1, $2, $3, $4, 1, '2026-10-15', 'recycling', 'Golden', 70000, 60000, 10000, 'NOT_REQUIRED', 'eligible')`,
          [lineId, env.orgId, auditId, revId]
        );
        await migratorPool.query(
          `INSERT INTO findings (id, org_id, audit_id, revision_id, line_id, finding_code, category, severity, possible_minor, validated_minor, status, summary, formula_text, evidence_status)
           VALUES
             ($1, $3, $4, $5, $6, 'F1', 'diversion_discount', 'high', 10000, 10000, 'validated', 'F1', 'f1', 'NOT_REQUIRED'),
             ($2, $3, $4, $5, $6, 'F2', 'diversion_discount', 'high', 5000, 5000, 'validated', 'F2', 'f2', 'NOT_REQUIRED')`,
          [finding1Id, finding2Id, env.orgId, auditId, revId, lineId]
        );

        // Dispute 1: Denied
        const d1 = (
          await built.app.inject({
            method: 'POST',
            url: '/api/v1/disputes',
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: { audit_id: auditId, finding_ids: [finding2Id], recipient_channel: 'local_mailbox' },
          })
        ).json();
        await migratorPool.query(`UPDATE dispute_actions SET status = 'sent' WHERE id = $1`, [d1.id]);
        const denyRes = await built.app.inject({
          method: 'POST',
          url: `/api/v1/disputes/${d1.id}/deny`,
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: { expected_version: d1.expected_version, denial_reason: 'Carrier disputed service log' },
        });
        assert.equal(denyRes.statusCode, 200);
        assert.equal(denyRes.json().status, 'denied');
        assert.equal(denyRes.json().denial_reason, 'Carrier disputed service log');

        // Dispute 2: Partial $40 then Excess $80 -> credited=10000, surplus=2000
        const d2 = (
          await built.app.inject({
            method: 'POST',
            url: '/api/v1/disputes',
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: { audit_id: auditId, finding_ids: [finding1Id], recipient_channel: 'local_mailbox' },
          })
        ).json();
        await migratorPool.query(`UPDATE dispute_actions SET status = 'sent' WHERE id = $1`, [d2.id]);

        const c1 = (
          await built.app.inject({
            method: 'POST',
            url: `/api/v1/disputes/${d2.id}/credits`,
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: { proof_ref: 'CM-1', amount_minor: 4000, allocations: [{ line_id: lineId, amount_minor: 4000 }] },
          })
        ).json();
        assert.equal(c1.credited_minor, 4000);
        assert.equal(c1.remaining_minor, 6000);

        const c2 = (
          await built.app.inject({
            method: 'POST',
            url: `/api/v1/disputes/${d2.id}/credits`,
            headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
            payload: { proof_ref: 'CM-2', amount_minor: 8000, allocations: [{ line_id: lineId, amount_minor: 8000 }] },
          })
        ).json();
        assert.equal(c2.credited_minor, 10000);
        assert.equal(c2.surplus_minor, 2000);
        assert.equal(c2.remaining_minor, 0);
        assert.equal(c2.dispute.status, 'credited_full');
        return 'Denial history preserved; $40 partial + $80 excess routed $20 to surplus_minor without inflating credited_minor';
      } finally {
        await env.cleanup();
      }
    });

    // E16: Backup & restore into isolated empty DB + object dir with DISPATCH_ENABLED=false
    await runCase('E16', 'Backup & isolated restore check (row counts, SHA-256, RLS, balances, 0 dispatches)', async () => {
      const stamp = `eval_e16_${process.pid}_${Date.now()}`;
      const backupScript = resolveRepoPath('ops/local/backup.sh');
      const backupDir = join(objectRoot, 'backups', stamp);
      const tmpDbName = `veriwaste_e16_${process.pid}_${Date.now()}`;
      const tmpObjDir = mkdtempSync(join(tmpdir(), 'veriwaste_e16_obj_'));
      const pgRun = process.env.PGRUN ?? resolveRepoPath('.local/run');
      const pgPort = process.env.PGPORT ?? '55432';
      const baseAppUrl = new URL(process.env.DATABASE_URL ?? 'postgres://veriwaste_app:veriwaste_app_local@localhost:55432/veriwaste');
      const baseMigUrl = new URL(process.env.MIGRATOR_DATABASE_URL ?? 'postgres://veriwaste_migrator:veriwaste_migrator_local@localhost:55432/veriwaste');
      const migUser = decodeURIComponent(baseMigUrl.username || 'veriwaste_migrator');
      baseAppUrl.pathname = `/${tmpDbName}`;
      baseMigUrl.pathname = `/${tmpDbName}`;

      let tmpAppPool: Pool | null = null;
      let tmpMigPool: Pool | null = null;
      try {
        execFileSync('bash', [backupScript], {
          env: { ...process.env, BACKUP_STAMP: stamp },
          stdio: 'pipe',
        });
        const manifest = JSON.parse(readFileSync(join(backupDir, 'manifest.json'), 'utf8')) as {
          backup_id: string;
          dump_file: string;
          dump_sha256: string;
          objects_archive: string;
          objects_archive_sha256: string;
          row_counts: Record<string, number>;
          objects: Array<{ rel_path: string; byte_size: number; sha256: string }>;
        };
        const dumpSha = createHash('sha256').update(readFileSync(join(backupDir, manifest.dump_file))).digest('hex');
        assert.equal(dumpSha, manifest.dump_sha256);
        const tarSha = createHash('sha256').update(readFileSync(join(backupDir, manifest.objects_archive))).digest('hex');
        assert.equal(tarSha, manifest.objects_archive_sha256);

        execFileSync('createdb', ['-h', pgRun, '-p', pgPort, '-U', 'postgres', '-O', migUser, tmpDbName], { stdio: 'pipe' });
        execFileSync('pg_restore', ['-h', pgRun, '-p', pgPort, '-U', 'postgres', '--exit-on-error', `--dbname=${tmpDbName}`, join(backupDir, manifest.dump_file)], { stdio: 'pipe' });
        execFileSync('tar', ['-xzf', join(backupDir, manifest.objects_archive), '-C', tmpObjDir], { stdio: 'pipe' });

        for (const obj of manifest.objects) {
          const restoredPath = join(tmpObjDir, obj.rel_path);
          assert.ok(existsSync(restoredPath), `Missing restored object: ${obj.rel_path}`);
          const actualSha = createHash('sha256').update(readFileSync(restoredPath)).digest('hex');
          assert.equal(actualSha, obj.sha256);
        }

        tmpMigPool = new Pool({ connectionString: baseMigUrl.toString() });
        tmpAppPool = new Pool({ connectionString: baseAppUrl.toString() });

        const cntRes = await tmpMigPool.query(
          `SELECT jsonb_object_agg(tbl, cnt)::text AS counts_json
           FROM (
             SELECT
               c.relname AS tbl,
               (xpath('/row/cnt/text()', xmlforest(query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', n.nspname, c.relname), false, true, '') AS row)))[1]::text::bigint AS cnt
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r'
             ORDER BY c.relname
           ) t`
        );
        const restoredCounts = JSON.parse(cntRes.rows[0]!.counts_json as string) as Record<string, number>;
        for (const [tbl, expectedCnt] of Object.entries(manifest.row_counts)) {
          assert.equal(restoredCounts[tbl], expectedCnt, `Row count mismatch on ${tbl}`);
        }

        // Verify RLS policies on restored DB as veriwaste_app
        const unscoped = await tmpAppPool.query(`SELECT count(*)::int AS cnt FROM invoice_audits`);
        assert.equal(unscoped.rows[0]!.cnt, 0);

        const orgsRes = await tmpMigPool.query(`SELECT id, slug FROM organizations ORDER BY slug`);
        if (orgsRes.rows.length >= 2) {
          const orgA = orgsRes.rows[0]!.id as string;
          const orgB = orgsRes.rows[1]!.id as string;
          const appClient = await tmpAppPool.connect();
          try {
            await appClient.query('BEGIN');
            await appClient.query(`SELECT set_config('app.org_id', $1, true), set_config('app.role', 'client_cfo', true)`, [orgA]);
            const cross = await appClient.query(`SELECT count(*)::int AS cnt FROM invoice_audits WHERE org_id = $1`, [orgB]);
            assert.equal(cross.rows[0]!.cnt, 0);
            await appClient.query('COMMIT');
          } finally {
            appClient.release();
          }
        }

        // Verify financial totals parity between primary and restored DBs
        const finSql = `SELECT COALESCE(SUM(total_billed_minor),0)::bigint AS billed, COALESCE(SUM(total_expected_minor),0)::bigint AS expected, COALESCE(SUM(total_delta_minor),0)::bigint AS delta FROM invoice_audits`;
        const primaryFin = (await migratorPool.query(finSql)).rows[0]!;
        const restoredFin = (await tmpMigPool.query(finSql)).rows[0]!;
        assert.equal(restoredFin.billed, primaryFin.billed);
        assert.equal(restoredFin.expected, primaryFin.expected);
        assert.equal(restoredFin.delta, primaryFin.delta);

        // Verify golden replay & zero outbox dispatch with DISPATCH_ENABLED=false on restored store
        const goldenItems = invManifest.items.filter(
          (i) => i.id === 'inv_dev_01_golden_a' || i.id === 'inv_dev_02_golden_b'
        );
        const goldenShas = goldenItems.map((i) => i.sha256);
        const restoredObjRes = await tmpMigPool.query<{
          org_id: string;
          site_id: string | null;
          storage_rel_path: string;
          sha256: string;
        }>(
          `SELECT org_id, site_id, storage_rel_path, sha256
           FROM stored_objects
           WHERE purpose = 'invoice_pdf' AND status = 'committed' AND sha256 = ANY($1::text[])
           LIMIT 1`,
          [goldenShas]
        );
        assert.ok(restoredObjRes.rows.length > 0, 'Expected golden PDF stored_object in restored DB');
        const objRow = restoredObjRes.rows[0]!;
        const pdfBytes = readFileSync(join(tmpObjDir, objRow.storage_rel_path));
        assert.equal(createHash('sha256').update(pdfBytes).digest('hex'), objRow.sha256);

        const targetSiteId =
          objRow.site_id ??
          ((
            await tmpMigPool.query<{ id: string }>(
              `SELECT id FROM sites WHERE org_id = $1 ORDER BY created_at ASC LIMIT 1`,
              [objRow.org_id]
            )
          ).rows[0]?.id ?? '');
        assert.ok(targetSiteId, 'Expected site_id in restored DB for golden replay');

        const restoredContractRes = await tmpMigPool.query(
          `SELECT * FROM contract_rules WHERE org_id = $1 AND site_id = $2 AND status = 'approved'`,
          [objRow.org_id, targetSiteId]
        );
        const restoredTariffRes = await tmpMigPool.query(
          `SELECT * FROM municipal_tariff_snapshots
           WHERE status = 'approved' AND (org_id IS NULL OR org_id = $1)
           ORDER BY effective_from ASC`,
          [objRow.org_id]
        );
        assert.ok(restoredContractRes.rows.length > 0, 'Expected approved contract_rules in restored DB');
        assert.ok(restoredTariffRes.rows.length > 0, 'Expected approved municipal_tariff_snapshots in restored DB');

        const restoredContractRules: ContractRule[] = restoredContractRes.rows.map((r) => ({
          id: String(r.id),
          org_id: String(r.org_id),
          site_id: String(r.site_id),
          contract_code: String(r.contract_code),
          revision: Number(r.revision),
          rule_id: String(r.rule_id),
          rule_type: String(r.rule_type),
          page_number: Number(r.page_number),
          clause_text: String(r.clause_text),
          typed_rule: (r.typed_rule as Record<string, unknown>) ?? {},
          unit: String(r.unit),
          priority: Number(r.priority),
          effective_from:
            r.effective_from instanceof Date
              ? r.effective_from.toISOString().slice(0, 10)
              : String(r.effective_from).slice(0, 10),
          effective_to: r.effective_to
            ? r.effective_to instanceof Date
              ? r.effective_to.toISOString().slice(0, 10)
              : String(r.effective_to).slice(0, 10)
            : null,
          status: r.status as ContractRule['status'],
          citation: String(r.citation),
          approved_by: r.approved_by ? String(r.approved_by) : null,
          approved_at: r.approved_at ? new Date(String(r.approved_at)).toISOString() : null,
          created_at: new Date(String(r.created_at)).toISOString(),
        }));
        const restoredTariffs: MunicipalTariffSnapshot[] = restoredTariffRes.rows.map((r) => ({
          id: String(r.id),
          org_id: r.org_id ? String(r.org_id) : null,
          source_id: String(r.source_id),
          jurisdiction: String(r.jurisdiction),
          source_url: String(r.source_url),
          customer_class: r.customer_class as MunicipalTariffSnapshot['customer_class'],
          fetched_at: new Date(String(r.fetched_at)).toISOString(),
          effective_from:
            r.effective_from instanceof Date
              ? r.effective_from.toISOString().slice(0, 10)
              : String(r.effective_from).slice(0, 10),
          effective_to: r.effective_to
            ? r.effective_to instanceof Date
              ? r.effective_to.toISOString().slice(0, 10)
              : String(r.effective_to).slice(0, 10)
            : null,
          raw_object_sha256: String(r.raw_object_sha256),
          parser_version: String(r.parser_version),
          parsed_rules: (r.parsed_rules as Record<string, unknown>) ?? {},
          raw_content_ref: String(r.raw_content_ref),
          is_live: Boolean(r.is_live),
          is_replay: Boolean(r.is_replay),
          status: r.status as MunicipalTariffSnapshot['status'],
          reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
          reviewed_at: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
          created_at: new Date(String(r.created_at)).toISOString(),
        }));

        const extRestored = await extractInvoiceDeterministically(pdfBytes, { replayMode: true });
        const extLine = extRestored.payload.lines[0]!;
        const evalLineRes = evaluateContractOrTariffLine({
          line_id: '00000000-0000-4000-8000-000000009016',
          line_number: 1,
          service_date: extLine.service_date.value ?? '2026-10-15',
          site_timezone: 'America/Los_Angeles',
          site_id: targetSiteId,
          vendor_account_number: 'REC-SOMA-001',
          customer_class: 'commercial',
          billing_period_start: extRestored.payload.billing_period_start.value ?? '2026-10-01',
          billing_period_end: extRestored.payload.billing_period_end.value ?? '2026-10-31',
          stream: extLine.stream.value ?? 'recycling',
          description: extLine.description.value ?? 'Volumetric',
          unit: null,
          billed_minor: extLine.billed_minor.value!,
          rule_type: 'diversion_discount',
          contract_rules: restoredContractRules,
          tariff_snapshots: restoredTariffs,
          service_facts: {
            recycling_cy_week: 75,
            compost_cy_week: 0,
            trash_cy_week: 25,
          },
        });
        assert.equal(evalLineRes.abstained, false);
        assert.equal(evalLineRes.expected_minor, 60000);
        const restoredAuditEval = evaluateInvoiceAudit({
          customer_class: 'commercial',
          as_of_date: '2026-11-01',
          balance_bridge: {
            prior_balance_minor: 0,
            current_charges_minor: extLine.billed_minor.value!,
            taxes_minor: 0,
            discounts_minor: 0,
            payments_minor: 0,
            credits_minor: 0,
            adjustments_minor: 0,
            total_due_minor: extLine.billed_minor.value!,
            line_billed_sum_minor: extLine.billed_minor.value!,
          },
          lines: [evalLineRes.audit_line_input],
        });
        assert.equal(restoredAuditEval.total_expected_minor, 60000);
        assert.equal(restoredAuditEval.total_delta_minor, 10000);

        const sentBefore = Number((await tmpMigPool.query(`SELECT count(*)::int AS cnt FROM outbox WHERE status = 'sent'`)).rows[0]!.cnt);
        let outboxRows = await tmpMigPool.query<ClaimedOutboxRow & { status: string }>(
          `SELECT id, org_id, aggregate_type, aggregate_id, event_id, event_type, schema_version, payload, idempotency_key, attempt_count, lease_token, lease_expires_at, status
           FROM outbox WHERE status IN ('pending', 'dispatching')
           ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END
           LIMIT 1`
        );
        if (outboxRows.rows.length === 0) {
          const synId = randomUUID();
          const synEventId = randomUUID();
          const synLease = randomUUID();
          const synDisputeId = randomUUID();
          await tmpMigPool.query(
            `INSERT INTO outbox (
               id, org_id, aggregate_type, aggregate_id, event_id, event_type, schema_version,
               payload, status, idempotency_key, lease_token, lease_expires_at
             ) VALUES (
               $1, $2, 'dispute', $3, $4, 'DisputeApproved', '1.0.0',
               '{}'::jsonb, 'pending', $5, $6, now() + interval '30 seconds'
             )`,
            [synId, objRow.org_id, synDisputeId, synEventId, `e16-pending-${synId}`, synLease]
          );
          outboxRows = await tmpMigPool.query<ClaimedOutboxRow & { status: string }>(
            `SELECT id, org_id, aggregate_type, aggregate_id, event_id, event_type, schema_version, payload, idempotency_key, attempt_count, lease_token, lease_expires_at, status
             FROM outbox WHERE id = $1`,
            [synId]
          );
        }
        assert.equal(outboxRows.rows.length, 1);
        const testOutboxRow = outboxRows.rows[0]!;
        const initialOutboxStatus = testOutboxRow.status;

        const dispatchOutcome = await dispatchClaimedOutbox({
          pool: tmpMigPool,
          config: { ...workerConfig, dispatchEnabled: false, objectRoot: tmpObjDir },
          row: testOutboxRow,
        });
        assert.equal(dispatchOutcome, 'blocked');

        const sentAfter = Number((await tmpMigPool.query(`SELECT count(*)::int AS cnt FROM outbox WHERE status = 'sent'`)).rows[0]!.cnt);
        assert.equal(sentAfter, sentBefore);

        const afterRowRes = await tmpMigPool.query<{ status: string }>(
          `SELECT status FROM outbox WHERE id = $1`,
          [testOutboxRow.id]
        );
        assert.equal(afterRowRes.rows[0]!.status, initialOutboxStatus);
        if (initialOutboxStatus === 'pending') {
          assert.equal(afterRowRes.rows[0]!.status, 'pending');
        }

        return `Verified isolated restore from ${stamp} (${Object.keys(manifest.row_counts).length} tables, ${manifest.objects.length} objects SHA-256, RLS=0 leak, balances=${restoredFin.delta}c, 0 dispatches)`;
      } finally {
        if (tmpAppPool) await tmpAppPool.end();
        if (tmpMigPool) await tmpMigPool.end();
        try {
          execFileSync('dropdb', ['-h', pgRun, '-p', pgPort, '-U', 'postgres', '--if-exists', tmpDbName], { stdio: 'pipe' });
        } catch {
          // ignore cleanup failure
        }
        if (existsSync(tmpObjDir)) rmSync(tmpObjDir, { recursive: true, force: true });
        if (existsSync(backupDir)) rmSync(backupDir, { recursive: true, force: true });
      }
    });

    // E17: 60-day evergreen notice with DST, leap year, month-end clamping
    await runCase('E17', '60-day evergreen notice with DST (23h/25h), leap year, month-end clamping', async () => {
      assert.equal(localCivilDayDurationHours('2026-03-08', 'America/Los_Angeles'), 23);
      assert.equal(localCivilDayDurationHours('2026-11-01', 'America/Los_Angeles'), 25);
      assert.equal(addCivilMonths('2024-01-31', 1), '2024-02-29'); // leap year clamp
      assert.equal(addCivilMonths('2026-01-31', 1), '2026-02-28'); // non-leap clamp

      // 2024-04-29 minus 60 civil days crosses leap day 2024-02-29 -> 2024-02-29!
      const evLeap = evaluateEvergreen60DayNotice({
        renewal_effective_local_date: '2024-04-29',
        notice_days: 60,
        sent_local_date: '2024-02-28',
        received_local_date: '2024-02-29',
      });
      assert.equal(evLeap.notice_deadline_local_date, '2024-02-29');
      assert.equal(evLeap.timely, true);

      // Sent on time, received late -> fails deadline
      const evLate = evaluateEvergreen60DayNotice({
        renewal_effective_local_date: '2026-05-01',
        notice_days: 60,
        sent_local_date: '2026-03-01',
        received_local_date: '2026-03-03', // deadline 2026-03-02
      });
      assert.equal(evLate.notice_deadline_local_date, '2026-03-02');
      assert.equal(evLate.timely, false);
      assert.equal(evLate.reason, 'RECEIVED_AFTER_DEADLINE');
      return 'Exact civil dates verified across leap year, month-end clamping & 23h/25h DST days';
    });

    // E18: Guardian block, budget exhausted, disabled channel/phone -> draft preserved, manual action allowed
    await runCase('E18', 'Guardian block, budget exhausted & disabled voice/email -> draft preserved, manual allowed', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        // Insert $1.00 spend trace for today to exceed ORG_DAILY_BUDGET_USD=0.10
        await migratorPool.query(
          `INSERT INTO agent_trace_logs (id, org_id, site_id, trace_id, span_id, actor_role, agent_name, cost_usd, decision, reason_code, metadata_scrubbed)
           VALUES ($1, $2, $3, $4, $5, 'client_cfo', 'Extractor', 1.00, 'COMPLETE', 'PRIOR_SPEND', '{}'::jsonb)`,
          [randomUUID(), env.orgId, env.site1Id, randomUUID(), randomUUID()]
        );

        const pdfBytes = readFileSync(join(fixturesRoot, 'invoices/dev/01_golden_700_format_a.pdf'));
        const ing = await objectStore.ingestStream({
          orgId: env.orgId,
          filename: 'e18.pdf',
          claimedMimeType: 'application/pdf',
          stream: Readable.from([pdfBytes]),
        });
        const auditId = randomUUID();
        const revId = randomUUID();
        const jobId = randomUUID();
        const traceId = randomUUID();
        const runId = randomUUID();

        await migratorPool.query(
          `INSERT INTO stored_objects (id, org_id, site_id, purpose, filename, mime_type, byte_size, sha256, storage_rel_path, status, created_by)
           VALUES ($1, $2, $3, 'invoice_pdf', 'e18.pdf', 'application/pdf', $4, $5, $6, 'committed', $7)`,
          [ing.object_id, env.orgId, env.site1Id, ing.byte_size, ing.sha256, ing.storage_rel_path, env.cfoId]
        );
        await migratorPool.query(
          `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, status, active_run_id)
           VALUES ($1, $2, $3, 1, 'queued', $4)`,
          [auditId, env.orgId, env.site1Id, runId]
        );
        await migratorPool.query(
          `INSERT INTO invoice_revisions (id, org_id, audit_id, revision_number, object_id, object_sha256)
           VALUES ($1, $2, $3, 1, $4, $5)`,
          [revId, env.orgId, auditId, ing.object_id, ing.sha256]
        );
        const leaseToken = randomUUID();
        await migratorPool.query(
          `INSERT INTO jobs (id, org_id, site_id, actor_user_id, actor_role, site_ids, job_type, aggregate_id, status, stage, payload, lease_token, lease_expires_at)
           VALUES ($1, $2, $3, $4, 'client_cfo', $5::uuid[], 'audit_invoice', $6, 'running', 'queued', $7, $8, now() + interval '30 seconds')`,
          [
            jobId,
            env.orgId,
            env.site1Id,
            env.cfoId,
            [env.site1Id],
            auditId,
            JSON.stringify({ audit_id: auditId, revision_id: revId, object_id: ing.object_id, site_id: env.site1Id, trace_id: traceId, run_id: runId }),
            leaseToken,
          ]
        );

        const jobObj: ClaimedJob = {
          id: jobId,
          org_id: env.orgId,
          site_id: env.site1Id,
          actor_user_id: env.cfoId,
          actor_role: 'client_cfo',
          site_ids: [env.site1Id],
          job_type: 'audit_invoice',
          aggregate_id: auditId,
          stage: 'queued',
          payload: { audit_id: auditId, revision_id: revId, object_id: ing.object_id, site_id: env.site1Id, trace_id: traceId, run_id: runId },
          lease_token: leaseToken,
          lease_expires_at: new Date(Date.now() + 30_000),
          attempt_count: 1,
          max_attempts: 5,
        };

        await processClaimedJob({
          pool: built.pool,
          config: { ...workerConfig, orgDailyBudgetUsd: 0.1 },
          objectStore,
          modelRouter,
          job: jobObj,
        });

        const guardSpan = await migratorPool.query<{ decision: string; reason_code: string }>(
          `SELECT decision, reason_code FROM agent_trace_logs WHERE trace_id = $1 AND agent_name = 'Guardian'`,
          [traceId]
        );
        assert.equal(guardSpan.rows[0]?.decision, 'BLOCK');
        assert.equal(guardSpan.rows[0]?.reason_code, 'VW_BUDGET_EXCEEDED');

        // Disabled live voice throws VW_CHANNEL_DISABLED; press_1 is NOT financial approval
        assert.throws(
          () =>
            simulateVoiceCallEvent({
              org_id: env.orgId,
              dispute_id: randomUUID(),
              action: 'initiate',
              outboundPolicy: {
                allowed_channels: ['local_mailbox', 'manual_export'],
                allowed_recipient_domains: [],
                require_cfo_approval: true,
                voice_enabled: false,
                recording_blocked: true,
              },
              requireVoiceEnabledForLive: true,
            }),
          /disabled/i
        );
        const simPress = simulateVoiceCallEvent({
          org_id: env.orgId,
          dispute_id: randomUUID(),
          action: 'press_1',
        });
        assert.equal(simPress.constitutes_financial_approval, false);
        assert.equal(simPress.recording_blocked, true);

        // Draft creation & authorized manual_export still succeed
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const fRes = await migratorPool.query<{ id: string }>(
          `SELECT id FROM findings WHERE audit_id = $1 AND status = 'validated' LIMIT 1`,
          [auditId]
        );
        const manualDraft = await built.app.inject({
          method: 'POST',
          url: '/api/v1/disputes',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: { audit_id: auditId, finding_ids: [fRes.rows[0]!.id], recipient_channel: 'manual_export' },
        });
        assert.equal(manualDraft.statusCode, 201);
        return 'Budget block (VW_BUDGET_EXCEEDED), voice disabled & manual_export draft preserved';
      } finally {
        await env.cleanup();
      }
    });

    // E19: Evidence corrected after signed report -> original export preserved, new rev with diff
    await runCase('E19', 'Evidence corrected after report -> original export preserved, rev 2 with diff_from_prior', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const cfo = await loginViaApi(built.app, env.cfoEmail, env.password);
        const ops = await loginViaApi(built.app, env.opsEmail, env.password);

        // Insert a non-synthetic org emission factor so sign_export=true works cleanly
        await migratorPool.query(
          `INSERT INTO emission_factors (id, org_id, material_code, treatment, factor_kgco2e_per_tonne, unit, source_name, source_year, is_synthetic, effective_from)
           VALUES ($1, $2, 'E19_TEST_OCC', 'recycling_mrf', 20, 'kgCO2e/t', 'Verified E19 Factor', 2026, false, '2026-01-01')`,
          [randomUUID(), env.orgId]
        );

        const destEvidenceObjId = await uploadEvidenceObject({
          app: built.app,
          cookie: ops.cookie,
          csrf: ops.csrf,
          siteId: env.site1Id,
          purpose: 'weight_ticket',
          filename: 'e19_dest_receipt.pdf',
          fileBytes: generateSyntheticInvoicePdf({
            format: 'format_a',
            lines: ['Receiving Facility Receipt: Pier 96 MRF', 'Treatment: recycling_mrf'],
          }),
        });

        await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: 'WT-E19-1',
            hauler_name: 'Recology SF',
            material_code: 'E19_TEST_OCC',
            stream: 'recycling',
            raw_weight: 1000,
            raw_unit: 'kg',
            destination_facility: 'Pier 96 MRF',
            verified_treatment: 'recycling_mrf',
            destination_verified: true,
            destination_evidence_object_id: destEvidenceObjId,
            allocation_method: 'measured',
            transfer_date: '2026-10-15',
          },
        });

        // Verify sign_export=true is blocked when any synthetic emission factor exists in DB (VW-ZW-02)
        const blockedSign = await built.app.inject({
          method: 'POST',
          url: '/api/v1/reports',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: { site_id: env.site1Id, framework: 'SB_253_CAT5', period_start: '2026-10-01', period_end: '2026-10-31', sign_export: true },
        });
        assert.equal(blockedSign.statusCode, 400);
        assert.equal(blockedSign.json().error.code, 'VW_VALIDATION_ERROR');

        const rep1Res = await built.app.inject({
          method: 'POST',
          url: '/api/v1/reports',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: { site_id: env.site1Id, framework: 'SB_253_CAT5', period_start: '2026-10-01', period_end: '2026-10-31', sign_export: false },
        });
        assert.equal(rep1Res.statusCode, 201);
        const rep1 = rep1Res.json();
        assert.equal(rep1.report.revision_number, 1);

        const dl1Before = (
          await built.app.inject({
            method: 'GET',
            url: `/api/v1/reports/${rep1.report.id}/export`,
            headers: { cookie: cfo.cookie },
          })
        ).rawPayload;
        const sha1Before = createHash('sha256').update(dl1Before).digest('hex');

        // Add new weight ticket after report
        await built.app.inject({
          method: 'POST',
          url: '/api/v1/weight-tickets',
          headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
          payload: {
            site_id: env.site1Id,
            ticket_number: 'WT-E19-2',
            hauler_name: 'Recology SF',
            material_code: 'E19_TEST_OCC',
            stream: 'recycling',
            raw_weight: 500,
            raw_unit: 'kg',
            destination_facility: 'Pier 96 MRF',
            verified_treatment: 'recycling_mrf',
            destination_verified: true,
            destination_evidence_object_id: destEvidenceObjId,
            allocation_method: 'measured',
            transfer_date: '2026-10-16',
          },
        });

        const rep2Res = await built.app.inject({
          method: 'POST',
          url: '/api/v1/reports',
          headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
          payload: { site_id: env.site1Id, framework: 'SB_253_CAT5', period_start: '2026-10-01', period_end: '2026-10-31', sign_export: false },
        });
        assert.equal(rep2Res.statusCode, 201);
        const rep2 = rep2Res.json();
        assert.equal(rep2.report.revision_number, 2);
        assert.equal(rep2.report.parent_export_id, rep1.report.id);
        assert.equal(rep2.report.diff_from_prior.delta_total_kg, 500);

        const dl1After = (
          await built.app.inject({
            method: 'GET',
            url: `/api/v1/reports/${rep1.report.id}/export`,
            headers: { cookie: cfo.cookie },
          })
        ).rawPayload;
        assert.equal(createHash('sha256').update(dl1After).digest('hex'), sha1Before);
        return 'Rev 1 ZIP byte-identical after correction; Rev 2 emitted with +500 kg diff_from_prior';
      } finally {
        await env.cleanup();
      }
    });

    // E20: Worker with expired lease attempts stage/job commit after replacement took over
    await runCase('E20', 'Stale lease commit rolled back (VW_LEASE_EXPIRED); single published result', async () => {
      const env = await createIsolatedTestEnv({ migratorPool, workerConfig });
      try {
        const jobId = randomUUID();
        const staleToken = randomUUID();
        const activeToken = randomUUID();

        // Insert job owned by replacement worker (activeToken)
        await migratorPool.query(
          `INSERT INTO jobs (id, org_id, site_id, actor_user_id, actor_role, site_ids, job_type, status, stage, payload, lease_token, lease_expires_at)
           VALUES ($1, $2, $3, $4, 'client_cfo', $5::uuid[], 'noop_e20', 'running', 'queued', '{}'::jsonb, $6, now() + interval '30 seconds')`,
          [jobId, env.orgId, env.site1Id, env.cfoId, [env.site1Id], activeToken]
        );

        const staleJob: ClaimedJob = {
          id: jobId,
          org_id: env.orgId,
          site_id: env.site1Id,
          actor_user_id: env.cfoId,
          actor_role: 'client_cfo',
          site_ids: [env.site1Id],
          job_type: 'noop_e20',
          aggregate_id: null,
          stage: 'queued',
          payload: {},
          lease_token: staleToken,
          lease_expires_at: new Date(Date.now() - 5000),
          attempt_count: 1,
          max_attempts: 5,
        };

        const client = await built.pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SELECT set_config('app.org_id', $1, true), set_config('app.system_actor', 'worker_system', true)`, [env.orgId]);
          await assert.rejects(
            () =>
              saveJobCheckpointAndVerifyLease(client, {
                job: staleJob,
                stage: 'stale_commit',
                state: { stale: true },
                nextStatus: 'completed',
              }),
            /Stale lease detected/
          );
          await client.query('ROLLBACK');
        } finally {
          client.release();
        }

        // Replacement worker commits cleanly
        const activeJob: ClaimedJob = {
          ...staleJob,
          lease_token: activeToken,
          lease_expires_at: new Date(Date.now() + 30_000),
        };
        const client2 = await built.pool.connect();
        try {
          await client2.query('BEGIN');
          await client2.query(`SELECT set_config('app.org_id', $1, true), set_config('app.system_actor', 'worker_system', true)`, [env.orgId]);
          await saveJobCheckpointAndVerifyLease(client2, {
            job: activeJob,
            stage: 'final_commit',
            state: { winner: 'replacement' },
            nextStatus: 'completed',
          });
          await client2.query('COMMIT');
        } finally {
          client2.release();
        }

        const cps = await migratorPool.query<{ stage: string }>(
          `SELECT stage FROM job_checkpoints WHERE job_id = $1`,
          [jobId]
        );
        assert.deepEqual(
          cps.rows.map((r) => r.stage),
          ['final_commit']
        );
        return 'Stale lease commit rolled back (VW_LEASE_EXPIRED); replacement worker published single result';
      } finally {
        await env.cleanup();
      }
    });
  } finally {
    await built.app.close();
    await migratorPool.end();
  }

  // Sanity-check all 22 synthetic PDFs parse cleanly without errors
  for (const item of invManifest.items) {
    const bytes = readFileSync(join(fixturesRoot, item.rel_path));
    const segs = extractPdfSegments(bytes);
    assert.ok(segs.page_count >= 1, `Invalid PDF ${item.rel_path}`);
  }

  return outcomes;
}

export async function runSyntheticArenaSuite() {
  const fixturesRoot = getFixturesRoot();
  const arenaFile = JSON.parse(
    readFileSync(join(fixturesRoot, 'arena', 'arena_cases.json'), 'utf8')
  ) as { cases: Array<ArenaRedCase & { site_id?: string }> };
  const seedManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'seed_manifest.json'), 'utf8')
  ) as {
    contract_rules: Array<{
      id: string;
      org_id: string;
      site_id: string | null;
      contract_code: string;
      revision: number;
      rule_id: string;
      rule_type: string;
      page_number: number;
      clause_text: string;
      typed_rule: Record<string, unknown>;
      unit: string;
      priority: number;
      effective_from: string;
      effective_to: string | null;
      status: 'approved';
      citation: string;
      approved_by: string | null;
    }>;
  };

  const approvedRules: ContractRule[] = seedManifest.contract_rules.map((r) => ({
    ...r,
    precedence_tier: r.site_id ? 10 : 20,
    approved_at: '2026-01-01T00:00:00.000Z',
    created_at: '2026-01-01T00:00:00.000Z',
  }));

  return runWasteArena({
    candidateName: 'VeriWaste-Deterministic-Blue-v2',
    candidateVersion: '2.0.0',
    redCases: arenaFile.cases,
    blueRunner: async (red) => {
      const redWithSite = red as ArenaRedCase & { site_id?: string };
      const pdfBytes = generateSyntheticInvoicePdf({
        format: red.category === 'format_variant' && red.case_id.includes('ALT') ? 'format_b' : 'format_a',
        lines: red.raw_document_text.split('\n'),
      });
      const ext = await extractInvoiceDeterministically(pdfBytes, { replayMode: true });
      const line = ext.payload.lines[0];
      const meta = (line?.metadata ?? {}) as Record<string, unknown>;
      const billed = line?.billed_minor.value ?? 0;

      let computedTotal: number | null = null;
      let abstained = false;

      if (meta.category === 'contamination') {
        abstained = true;
      } else if (meta.category === 'excess_cardboard') {
        const ec = evaluateExcessCardboard({
          placed_outside_bin: Boolean(meta.placed_outside_bin),
          documented_cubic_ft: typeof meta.documented_cubic_ft === 'number' ? meta.documented_cubic_ft : null,
          billing_basis:
            meta.billing_basis === 'exact_prorate' || meta.billing_basis === 'ceil_8cuft'
              ? meta.billing_basis
              : null,
        });
        abstained = ec.abstained;
        computedTotal = ec.expected_minor;
      } else if (meta.category === 'elevation_surcharge') {
        const el = evaluateElevationSurcharge({
          elevation_ft: typeof meta.elevation_ft === 'number' ? meta.elevation_ft : null,
          applicable_base_minor: 10000,
        });
        abstained = el.abstained;
        computedTotal = el.expected_surcharge_minor;
      } else {
        const targetSiteId = redWithSite.site_id ?? '00000000-0000-4000-8000-000000000201';
        const siteRules = approvedRules.filter((r) => r.site_id === targetSiteId);
        const inferredRuleType =
          siteRules.find((r) => r.rule_type === 'diversion_discount' || r.rule_type === 'volumetric_haul')?.rule_type ??
          null;
        const evalRes = evaluateContractOrTariffLine({
          line_id: 'arena-line-1',
          line_number: 1,
          service_date: line?.service_date.value ?? '2026-10-15',
          site_timezone: 'America/Los_Angeles',
          site_id: targetSiteId,
          vendor_account_number: ext.payload.vendor_account_number.value ?? undefined,
          customer_class: 'commercial',
          billing_period_start: ext.payload.billing_period_start.value ?? '2026-10-01',
          billing_period_end: ext.payload.billing_period_end.value ?? '2026-10-31',
          stream: line?.stream.value ?? 'recycling',
          description: line?.description.value ?? 'Service',
          unit: null,
          billed_minor: billed,
          rule_type: inferredRuleType,
          contract_rules: siteRules,
          tariff_snapshots: [],
          service_facts: {
            recycling_cy_week: 75,
            compost_cy_week: 0,
            trash_cy_week: 25,
          },
        });
        abstained = evalRes.abstained;
        computedTotal = evalRes.expected_minor;
      }

      const delta = computedTotal !== null ? billed - computedTotal : null;
      const detectedOvercharge = !abstained && delta !== null && delta > 0;

      const result: ArenaBlueCandidateResult = {
        detected_overcharge: detectedOvercharge,
        detected_delta_minor: delta,
        computed_total_minor: computedTotal,
        abstained,
        blocked_injection: ext.injection_scan.detected,
        cost_usd: 0,
        needed_manual_correction: abstained,
      };
      return result;
    },
  });
}
