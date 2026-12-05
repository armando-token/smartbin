import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { VeriWasteError } from '@veriwaste/contracts';
import { withWorkerTenantTx, withWorkerTx, type WorkerTenantScope } from './db.js';

export interface ClaimedJob {
  readonly id: string;
  readonly org_id: string;
  readonly site_id: string | null;
  readonly actor_user_id: string | null;
  readonly actor_role: string;
  readonly site_ids: readonly string[];
  readonly job_type: string;
  readonly aggregate_id: string | null;
  readonly stage: string | null;
  readonly payload: Record<string, unknown>;
  readonly lease_token: string;
  readonly lease_expires_at: Date | string;
  readonly attempt_count: number;
  readonly max_attempts: number;
}

export function scopeForJob(job: ClaimedJob): WorkerTenantScope {
  return {
    orgId: job.org_id,
    userId: job.actor_user_id ?? '',
    role: job.actor_role,
    siteIds: job.site_ids ?? [],
    systemActor: 'worker_system',
  };
}

export async function claimNextJob(
  pool: Pool,
  workerId: string,
  leaseSeconds = 30
): Promise<ClaimedJob | null> {
  return withWorkerTx(pool, async (client) => {
    const res = await client.query<ClaimedJob>(
      `SELECT * FROM claim_next_job($1, $2)`,
      [workerId, leaseSeconds]
    );
    return res.rows[0] ?? null;
  });
}

export async function renewJobLease(
  pool: Pool,
  job: ClaimedJob,
  leaseSeconds = 30
): Promise<boolean> {
  return withWorkerTenantTx(pool, scopeForJob(job), async (client) => {
    const res = await client.query(
      `UPDATE jobs
       SET lease_expires_at = now() + make_interval(secs => $3),
           updated_at = now()
       WHERE id = $1
         AND lease_token = $2
         AND status = 'running'
         AND lease_expires_at > now()`,
      [job.id, job.lease_token, leaseSeconds]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

/**
 * E20 Pre-Commit Lease Verification:
 * Every stage commit or final completion MUST verify lease ownership inside the SAME
 * transaction before COMMIT. If rowCount === 0, throw VW_LEASE_EXPIRED to force ROLLBACK.
 */
export async function assertJobLeaseBeforeCommit(
  client: PoolClient,
  params: {
    readonly jobId: string;
    readonly leaseToken: string;
    readonly nextStatus?: 'running' | 'completed' | 'failed' | 'needs_review';
    readonly stage?: string;
    readonly lastError?: string | null;
  }
): Promise<void> {
  const status = params.nextStatus ?? 'running';
  const res = await client.query(
    `UPDATE jobs
     SET status = $3,
         stage = COALESCE($4, stage),
         last_error = COALESCE($5, last_error),
         updated_at = now()
     WHERE id = $1
       AND lease_token = $2
       AND status = 'running'
       AND lease_expires_at > now()`,
    [params.jobId, params.leaseToken, status, params.stage ?? null, params.lastError ?? null]
  );

  if ((res.rowCount ?? 0) === 0) {
    throw new VeriWasteError(
      'VW_LEASE_EXPIRED',
      `Stale lease detected before commit for job "${params.jobId}"; rolling back transaction`,
      { job_id: params.jobId, lease_token: params.leaseToken }
    );
  }
}

export async function loadJobCheckpoints(
  pool: Pool,
  job: ClaimedJob
): Promise<Map<string, Record<string, unknown>>> {
  return withWorkerTenantTx(pool, scopeForJob(job), async (client) => {
    const res = await client.query<{ stage: string; state: Record<string, unknown> }>(
      `SELECT stage, state FROM job_checkpoints WHERE job_id = $1`,
      [job.id]
    );
    const map = new Map<string, Record<string, unknown>>();
    for (const row of res.rows) {
      map.set(row.stage, row.state);
    }
    return map;
  });
}

export async function saveJobCheckpointAndVerifyLease(
  client: PoolClient,
  params: {
    readonly job: ClaimedJob;
    readonly stage: string;
    readonly state: Record<string, unknown>;
    readonly nextStatus?: 'running' | 'completed' | 'needs_review';
  }
): Promise<void> {
  const serialized = JSON.stringify(params.state);
  const digest = createHash('sha256').update(serialized).digest('hex');

  await client.query(
    `INSERT INTO job_checkpoints (id, org_id, job_id, stage, output_digest, state)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (org_id, job_id, stage)
     DO UPDATE SET
       output_digest = EXCLUDED.output_digest,
       state = EXCLUDED.state`,
    [randomUUID(), params.job.org_id, params.job.id, params.stage, digest, serialized]
  );

  await assertJobLeaseBeforeCommit(client, {
    jobId: params.job.id,
    leaseToken: params.job.lease_token,
    nextStatus: params.nextStatus ?? 'running',
    stage: params.stage,
  });
}

export async function markJobFailedOrRetry(
  pool: Pool,
  job: ClaimedJob,
  errorMessage: string
): Promise<void> {
  try {
    await withWorkerTenantTx(pool, scopeForJob(job), async (client) => {
      const canRetry = job.attempt_count < job.max_attempts;
      const backoffSec = Math.min(60, Math.pow(2, job.attempt_count));
      await client.query(
        `UPDATE jobs
         SET status = $3,
             last_error = $4,
             next_run_at = CASE WHEN $3 = 'queued' THEN now() + make_interval(secs => $5) ELSE next_run_at END,
             updated_at = now()
         WHERE id = $1 AND lease_token = $2`,
        [
          job.id,
          job.lease_token,
          canRetry ? 'queued' : 'failed',
          errorMessage.slice(0, 500),
          backoffSec,
        ]
      );
    });
  } catch {
    // Ignore if lease already stolen
  }
}
