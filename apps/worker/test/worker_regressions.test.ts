import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readLocalMailboxSink } from '@veriwaste/adapters';
import { computePackageDigest } from '@veriwaste/contracts';
import { loadWorkerConfig, type WorkerConfig } from '../src/config.js';
import { createWorkerPool } from '../src/db.js';
import {
  claimNextOutbox,
  dispatchClaimedOutbox,
  reconcileDeliveryUnknown,
} from '../src/outbox.js';

const APP_DB_URL =
  process.env.DATABASE_URL ||
  'postgres://veriwaste_app:veriwaste_app_dev@127.0.0.1:55432/veriwaste';
const MIGRATOR_DB_URL =
  process.env.MIGRATOR_DATABASE_URL ||
  'postgres://veriwaste_migrator:veriwaste_migrator_dev@127.0.0.1:55432/veriwaste';

describe('Gate 2 Worker Concurrency & Recovery Regressions (E09, E20)', () => {
  let migratorPool: Pool;
  let workerPool: Pool;
  let tmpObjRoot: string;
  let workerConfig: WorkerConfig;

  const orgId = randomUUID();
  const siteId = randomUUID();
  const userId = randomUUID();
  const workerId1 = `reg-w1-${randomUUID().slice(0, 8)}`;
  const workerId2 = `reg-w2-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    tmpObjRoot = mkdtempSync(join(tmpdir(), 'vw-worker-reg-'));
    workerPool = createWorkerPool(APP_DB_URL);
    migratorPool = new Pool({ connectionString: MIGRATOR_DB_URL });

    workerConfig = loadWorkerConfig({
      WORKER_ID: workerId1,
      DATABASE_URL: APP_DB_URL,
      OBJECT_ROOT: tmpObjRoot,
      MAILBOX_LOG_PATH: join(tmpObjRoot, 'mailbox.ndjson'),
      RUN_PROFILE: 'local_offline',
      REPLAY_MODE: 'false',
      DISPATCH_ENABLED: 'true',
      CHANNEL_MODE: 'local_mailbox',
      ALLOWED_PUBLIC_HOSTS: 'www.recology.com',
      MAX_JOB_COST_USD: '0.5',
      ORG_DAILY_BUDGET_USD: '10.0',
      INFERENCE_CONCURRENCY: '1',
      WORKER_LEASE_SECONDS: '30',
      WORKER_POLL_MS: '100',
      WORKER_HEARTBEAT_MS: '10000',
      TZ: 'America/Los_Angeles',
    });

    await migratorPool.query('BEGIN');
    try {
      await migratorPool.query(
        `INSERT INTO organizations (id, slug, name, currency, timezone, outbound_policy, is_synthetic)
         VALUES ($1, $2, 'Worker Regression Org', 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox"],"allowed_recipient_domains":[],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true)`,
        [orgId, `worker-reg-${orgId.slice(0, 8)}`]
      );
      await migratorPool.query(
        `INSERT INTO sites (id, org_id, vendor_account_number, vendor_name, name, address_line1, city, state, postal_code, customer_class, has_compactor, bins_config, effective_from)
         VALUES ($1, $2, 'ACCT-REG1', 'Recology SF', 'Regression Site', '100 Main St', 'San Francisco', 'CA', '94105', 'commercial', false, '[]'::jsonb, '2026-01-01')`,
        [siteId, orgId]
      );
      await migratorPool.query(
        `INSERT INTO users (id, email, password_hash, display_name)
         VALUES ($1, $2, 'scrypt:deadbeef:deadbeef', 'Regression CFO')`,
        [userId, `reg.cfo.${orgId.slice(0, 8)}@veriwaste.local`]
      );
      await migratorPool.query(
        `INSERT INTO memberships (org_id, user_id, role, status)
         VALUES ($1, $2, 'client_cfo', 'active')`,
        [orgId, userId]
      );
      await migratorPool.query('COMMIT');
    } catch (err) {
      await migratorPool.query('ROLLBACK');
      throw err;
    }
  });

  afterAll(async () => {
    await workerPool.end();
    await migratorPool.query(`DELETE FROM mailbox_messages WHERE org_id = $1`, [orgId]);
    await migratorPool.query(`DELETE FROM outbox WHERE org_id = $1`, [orgId]);
    await migratorPool.query(`DELETE FROM approvals WHERE org_id = $1`, [orgId]);
    await migratorPool.query(`DELETE FROM dispute_actions WHERE org_id = $1`, [orgId]);
    await migratorPool.query(`DELETE FROM invoice_audits WHERE org_id = $1`, [orgId]);
    await migratorPool.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
    await migratorPool.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await migratorPool.end();
    rmSync(tmpObjRoot, { recursive: true, force: true });
  });

  it('E20 regression: rejects stale outbox lease dispatch after lease expiration and reclaim by another worker', async () => {
    const auditId = randomUUID();
    const disputeId = randomUUID();
    const approvalId = randomUUID();
    const outboxId = randomUUID();
    const eventId = randomUUID();

    const pkg = {
      account_number: 'ACCT-REG1',
      vendor_name: 'Recology SF',
      site_id: siteId,
      site_name: 'Regression Site',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      currency: 'USD',
      lines: [],
      total_claimed_minor: 5000,
      requested_action: 'Credit $50',
      recipient_email: 'billing@recology-demo.local',
      attachment_object_ids: [],
    };
    const digest = computePackageDigest(pkg);

    await migratorPool.query(
      `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, status, active_run_id)
       VALUES ($1, $2, $3, 1, 'disputed', $4)`,
      [auditId, orgId, siteId, randomUUID()]
    );
    await migratorPool.query(
      `INSERT INTO dispute_actions (
         id, org_id, site_id, audit_id, revision_number, status, package_payload,
         package_digest, recipient_email, recipient_channel, expected_version, claimed_minor
       ) VALUES ($1, $2, $3, $4, 1, 'queued', $5, $6, 'billing@recology-demo.local', 'local_mailbox', 1, 5000)`,
      [disputeId, orgId, siteId, auditId, JSON.stringify(pkg), digest]
    );
    await migratorPool.query(
      `INSERT INTO approvals (id, org_id, dispute_id, approved_by, package_digest, recipient_email, expected_version, status)
       VALUES ($1, $2, $3, $4, $5, 'billing@recology-demo.local', 1, 'active')`,
      [approvalId, orgId, disputeId, userId, digest]
    );
    await migratorPool.query(
      `INSERT INTO outbox (id, org_id, aggregate_type, aggregate_id, event_id, event_type, payload, status, idempotency_key, next_attempt_at)
       VALUES ($1, $2, 'dispute', $3, $4, 'DisputeApproved', '{}'::jsonb, 'pending', $5, now() - interval '10 years')`,
      [outboxId, orgId, disputeId, eventId, `reg-stale-${outboxId}`]
    );

    const claim1 = await claimNextOutbox(workerPool, workerId1, 5);
    expect(claim1?.id).toBe(outboxId);

    // Expire Worker 1's lease and let Worker 2 reclaim the outbox row
    await migratorPool.query(
      `UPDATE outbox SET lease_expires_at = now() - interval '10 seconds' WHERE id = $1`,
      [outboxId]
    );
    const claim2 = await claimNextOutbox(workerPool, workerId2, 30);
    expect(claim2?.id).toBe(outboxId);
    expect(claim2!.lease_token).not.toBe(claim1!.lease_token);

    // Stale Worker 1 MUST NOT send or commit dispute_actions='sent' with an expired/stolen lease
    await expect(
      dispatchClaimedOutbox({
        pool: workerPool,
        config: workerConfig,
        row: claim1!,
      })
    ).rejects.toThrow();

    const sinkAfterW1 = readLocalMailboxSink(workerConfig.mailboxLogPath).filter(
      (r) => r.outbox_id === outboxId
    );
    expect(sinkAfterW1.length).toBe(0);

    const dispAfterW1 = await migratorPool.query<{ status: string }>(
      `SELECT status FROM dispute_actions WHERE id = $1`,
      [disputeId]
    );
    expect(dispAfterW1.rows[0]!.status).toBe('queued');
  });

  it('E09 regression: reconcileDeliveryUnknown resets unaccepted delivery_unknown rows to pending+queued and retries successfully', async () => {
    const auditId = randomUUID();
    const disputeId = randomUUID();
    const approvalId = randomUUID();
    const outboxId = randomUUID();
    const eventId = randomUUID();

    const pkg = {
      account_number: 'ACCT-REG1',
      vendor_name: 'Recology SF',
      site_id: siteId,
      site_name: 'Regression Site',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      currency: 'USD',
      lines: [],
      total_claimed_minor: 5000,
      requested_action: 'Credit $50',
      recipient_email: 'billing@recology-demo.local',
      attachment_object_ids: [],
    };
    const digest = computePackageDigest(pkg);

    await migratorPool.query(
      `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, status, active_run_id)
       VALUES ($1, $2, $3, 1, 'disputed', $4)`,
      [auditId, orgId, siteId, randomUUID()]
    );
    await migratorPool.query(
      `INSERT INTO dispute_actions (
         id, org_id, site_id, audit_id, revision_number, status, package_payload,
         package_digest, recipient_email, recipient_channel, expected_version, claimed_minor
       ) VALUES ($1, $2, $3, $4, 1, 'queued', $5, $6, 'billing@recology-demo.local', 'local_mailbox', 1, 5000)`,
      [disputeId, orgId, siteId, auditId, JSON.stringify(pkg), digest]
    );
    await migratorPool.query(
      `INSERT INTO approvals (id, org_id, dispute_id, approved_by, package_digest, recipient_email, expected_version, status)
       VALUES ($1, $2, $3, $4, $5, 'billing@recology-demo.local', 1, 'active')`,
      [approvalId, orgId, disputeId, userId, digest]
    );
    await migratorPool.query(
      `INSERT INTO outbox (id, org_id, aggregate_type, aggregate_id, event_id, event_type, payload, status, idempotency_key, next_attempt_at)
       VALUES ($1, $2, 'dispute', $3, $4, 'DisputeApproved', '{}'::jsonb, 'pending', $5, now() - interval '10 years')`,
      [outboxId, orgId, disputeId, eventId, `reg-du-${outboxId}`]
    );

    const claimed = await claimNextOutbox(workerPool, workerId1, 30);
    expect(claimed?.id).toBe(outboxId);

    const outcome = await dispatchClaimedOutbox({
      pool: workerPool,
      config: workerConfig,
      row: claimed!,
      simulateTimeoutAfterSubmit: true,
    });
    expect(outcome).toBe('delivery_unknown');

    // Simulate pre-acceptance timeout: message is NOT present in the external sink log
    const remainingSink = readLocalMailboxSink(workerConfig.mailboxLogPath).filter(
      (r) => r.outbox_id !== outboxId
    );
    writeFileSync(
      workerConfig.mailboxLogPath,
      remainingSink.map((r) => JSON.stringify(r)).join('\n') + (remainingSink.length ? '\n' : ''),
      'utf8'
    );

    // Reconciliation must NOT falsely mark it 'sent'; it must reset outbox='pending' AND dispute='queued' for retry
    const recon = await reconcileDeliveryUnknown(workerPool, workerConfig, [orgId]);
    expect(recon.reconciled_sent).toBe(0);
    expect(recon.reset_for_retry).toBe(1);

    await migratorPool.query(
      `UPDATE outbox SET next_attempt_at = now() - interval '10 years' WHERE id = $1`,
      [outboxId]
    );
    const reclaimed = await claimNextOutbox(workerPool, workerId2, 30);
    expect(reclaimed?.id).toBe(outboxId);

    const retryOutcome = await dispatchClaimedOutbox({
      pool: workerPool,
      config: workerConfig,
      row: reclaimed!,
    });
    expect(retryOutcome).toBe('sent');
  });
});
