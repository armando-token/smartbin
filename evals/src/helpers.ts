import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import type { LocalObjectStore, M1ModelRouter } from '@veriwaste/adapters';
import { hashPassword, type BuiltApiApp } from '@veriwaste/api/dist/app.js';
import { loadWorkerConfig, processClaimedJob } from '@veriwaste/worker';
import type { WorkerConfig } from '../../apps/worker/dist/config.js';
import type { ClaimedJob } from '../../apps/worker/dist/lease.js';
import { resolveRepoPath } from './paths.js';

export function getDbUrls() {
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

export function getGitCommitSha(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: resolveRepoPath('.'),
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
}

export function makeDefaultWorkerConfig(objectRoot: string, appUrl: string): WorkerConfig {
  return loadWorkerConfig({
    ...process.env,
    WORKER_ID: `eval-matrix-worker-${process.pid}`,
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
}

export function buildMultipart(params: {
  siteId: string;
  purpose: string;
  filename: string;
  mimeType: string;
  fileBytes: Buffer;
}) {
  const boundary = `----VeriWasteMatrix${randomUUID().replace(/-/g, '')}`;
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

export async function uploadEvidenceObject(params: {
  app: BuiltApiApp['app'];
  cookie: string;
  csrf: string;
  siteId: string;
  purpose?: string;
  filename?: string;
  mimeType?: string;
  fileBytes: Buffer;
  idempotencyKey?: string;
}): Promise<string> {
  const form = buildMultipart({
    siteId: params.siteId,
    purpose: params.purpose ?? 'weight_ticket',
    filename: params.filename ?? 'receiving_receipt.pdf',
    mimeType: params.mimeType ?? 'application/pdf',
    fileBytes: params.fileBytes,
  });
  const res = await params.app.inject({
    method: 'POST',
    url: '/api/v1/uploads',
    headers: {
      cookie: params.cookie,
      'x-csrf-token': params.csrf,
      'idempotency-key': params.idempotencyKey ?? `up-ev-${randomUUID()}`,
      'content-type': form.contentType,
    },
    payload: form.body,
  });
  assert.equal(res.statusCode, 201, `Evidence upload failed (${res.statusCode}): ${res.body}`);
  return res.json().object_id as string;
}

export function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const c of list) {
    if (c.startsWith('vw_session=')) return c.split(';')[0]!;
  }
  throw new Error('Missing vw_session Set-Cookie');
}

export async function loginViaApi(
  app: BuiltApiApp['app'],
  email: string,
  password: string,
  extraHeaders?: Record<string, string>
) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: extraHeaders,
    payload: { email, password },
  });
  assert.equal(res.statusCode, 200, `Login failed for ${email}: ${res.body}`);
  const j = res.json();
  return {
    cookie: extractSessionCookie(res.headers['set-cookie']),
    csrf: j.csrf_token as string,
    bridgeToken: j.bridge_token as string | undefined,
    body: j,
  };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function executeOrAwaitAuditJob(params: {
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
    await sleep(100);
  }
  throw new Error(`Timed out waiting for job ${params.jobId}`);
}

export interface IsolatedOrgEnv {
  orgId: string;
  site1Id: string;
  site2Id: string;
  adminId: string;
  cfoId: string;
  opsId: string;
  zwfId: string;
  adminEmail: string;
  cfoEmail: string;
  opsEmail: string;
  zwfEmail: string;
  password: string;
  cleanup: () => Promise<void>;
}

export async function createIsolatedEnv(params: {
  migratorPool: Pool;
  objectRoot: string;
  customerClass?: 'commercial' | 'residential_multiunit';
  hasCompactor?: boolean | null;
  binsConfig?: unknown[];
  seedDefaultRule?: boolean;
}): Promise<IsolatedOrgEnv> {
  const orgId = randomUUID();
  const site1Id = randomUUID();
  const site2Id = randomUUID();
  const adminId = randomUUID();
  const cfoId = randomUUID();
  const opsId = randomUUID();
  const zwfId = randomUUID();
  const pw = 'MatrixTest2026!';
  const pwHash = hashPassword(pw);

  const bins = params.binsConfig ?? [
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
      gate_id: 'G-MAIN',
      shared_gate_bin_count: 1,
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
       VALUES ($1, $2, $3, 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox","manual_export","voice_sim"],"allowed_recipient_domains":["recology-demo.local","veriwaste.local"],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true)`,
      [orgId, `mx-${orgId.slice(0, 8)}`, `Matrix Org ${orgId.slice(0, 6)}`]
    );
    await params.migratorPool.query(
      `INSERT INTO sites (id, org_id, vendor_account_number, vendor_name, name, address_line1, city, state, postal_code, customer_class, has_compactor, bins_config, service_config, effective_from, timezone)
       VALUES
         ($1, $2, 'REC-SOMA-001', 'Recology SF', 'Matrix Plaza', '100 Matrix St', 'San Francisco', 'CA', '94105', $4, $5, $6, '{"weekend_service":false,"excess_cardboard_basis":"ceil_8cuft","credit_window_days":30,"proration_weight":1}'::jsonb, '2026-01-01', 'America/Los_Angeles'),
         ($3, $2, 'REC-SOMA-002', 'Recology SF', 'Matrix Annex', '102 Matrix St', 'San Francisco', 'CA', '94105', $4, false, '[]'::jsonb, '{"weekend_service":false,"excess_cardboard_basis":"exact_prorate","credit_window_days":30,"proration_weight":1}'::jsonb, '2026-01-01', 'America/Los_Angeles')`,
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
         ($1, $2, $9, 'Matrix Admin'),
         ($3, $4, $9, 'Matrix CFO'),
         ($5, $6, $9, 'Matrix Ops'),
         ($7, $8, $9, 'Matrix ZWF')`,
      [
        adminId,
        `admin.${orgId.slice(0, 8)}@veriwaste.local`,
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
         ($1, $2, 'admin_smartwaste', 'active'),
         ($1, $3, 'client_cfo', 'active'),
         ($1, $4, 'site_ops', 'active'),
         ($1, $5, 'zwf_partner', 'active')`,
      [orgId, adminId, cfoId, opsId, zwfId]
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
       ) VALUES ($1, $2, $3, 'San Francisco, CA', 'https://www.recology.com/rates', 'commercial', now(), '2026-01-01', NULL, $4, '2026.10.0', '{}'::jsonb, 'matrix', false, true, 'approved')`,
      [randomUUID(), orgId, randomUUID(), createHash('sha256').update(`tariff-${orgId}`).digest('hex')]
    );

    if (params.seedDefaultRule) {
      await params.migratorPool.query(
        `INSERT INTO contract_rules (
           id, org_id, site_id, contract_code, revision, rule_id, rule_type,
           page_number, clause_text, typed_rule, unit, priority, precedence_tier,
           vendor_account_number, effective_from, effective_to, status, citation, approved_by, approved_at
         ) VALUES (
           $1, $2, $3, 'MX-REC-2026', 1, 'REC_SF_DIVERSION_DISCOUNT_2026_10', 'diversion_discount',
           2, 'Volumetric base $1000.00 + fixed $100.00 with 75% max diversion discount',
           '{"threshold_ratio":0.25,"max_discount_ratio":0.75,"eligible_volumetric_base_minor":100000,"fixed_minor":10000,"include_fixed_in_line":true,"applies_to_fixed":false}'::jsonb,
           'ratio', 100, 10, 'REC-SOMA-001', '2026-01-01', NULL, 'approved', 'Contract MX-REC-2026 p.2', $4, now()
         )`,
        [randomUUID(), orgId, site1Id, cfoId]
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
    adminId,
    cfoId,
    opsId,
    zwfId,
    adminEmail: `admin.${orgId.slice(0, 8)}@veriwaste.local`,
    cfoEmail: `cfo.${orgId.slice(0, 8)}@veriwaste.local`,
    opsEmail: `ops.${orgId.slice(0, 8)}@veriwaste.local`,
    zwfEmail: `zwf.${orgId.slice(0, 8)}@veriwaste.local`,
    password: pw,
    cleanup: async () => {
      await params.migratorPool.query(`DELETE FROM provider_runs WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM deposit_bond_payments WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM deposit_bond_claims WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM corrective_actions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM rsco_measured_samples WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM weight_ticket_revisions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM weight_tickets WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM field_observations WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM capture_artifacts WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM capture_events WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM field_capture_sessions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM audit_revalidations WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM evidence_links WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM dispute_credit_allocations WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM mailbox_messages WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM voice_call_events WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM outbox WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM approvals WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM dispute_actions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM report_exports WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM bin_photo_evidence WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM invoice_revisions WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM invoice_audits WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM contract_rules WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM contract_reviews WHERE org_id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
      await params.migratorPool.query(`DELETE FROM users WHERE id IN ($1, $2, $3, $4)`, [
        adminId,
        cfoId,
        opsId,
        zwfId,
      ]);
      for (const sub of ['originals', 'sanitized', 'exports']) {
        const dir = join(params.objectRoot, sub, orgId);
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

export function scrubSecretsText(input: string): string {
  return input
    .replace(/(vw_session=)[^;\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
    .replace(/(apify_api_[A-Za-z0-9]+)/gi, '[REDACTED_APIFY_TOKEN]')
    .replace(/(AKIA[0-9A-Z]{16})/g, '[REDACTED_AWS_KEY]')
    .replace(/(csrf[_-]?token["':=\s]+)[A-Za-z0-9\-._]+/gi, '$1[REDACTED]')
    .replace(/(password["':=\s]+)"?[^"\s,}]+/gi, '$1"[REDACTED]"');
}

export function renderJunitXml(
  suiteName: string,
  cases: ReadonlyArray<{
    test_id: string;
    category: string;
    status: string;
    duration_ms: number;
    blocked_reason?: string | null;
    error?: string | null;
  }>
): string {
  const escapeXml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const failures = cases.filter((c) => c.status === 'FAIL').length;
  const skipped = cases.filter((c) => c.status === 'BLOCKED' || c.status === 'NOT_RUN').length;
  const totalSec = (cases.reduce((acc, c) => acc + c.duration_ms, 0) / 1000).toFixed(3);

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="${escapeXml(suiteName)}" tests="${cases.length}" failures="${failures}" skipped="${skipped}" time="${totalSec}">`,
  ];
  for (const c of cases) {
    const timeSec = (c.duration_ms / 1000).toFixed(3);
    lines.push(
      `  <testcase classname="${escapeXml(c.category)}" name="${escapeXml(c.test_id)}" time="${timeSec}">`
    );
    if (c.status === 'FAIL') {
      lines.push(
        `    <failure message="Test failed">${escapeXml(scrubSecretsText(c.error || 'Failed'))}</failure>`
      );
    } else if (c.status === 'BLOCKED' || c.status === 'NOT_RUN') {
      lines.push(
        `    <skipped message="${escapeXml(c.blocked_reason || c.status)}" />`
      );
    }
    lines.push('  </testcase>');
  }
  lines.push('</testsuite>', '');
  return lines.join('\n');
}
