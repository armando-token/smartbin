import type { Pool } from 'pg';

export async function writeWorkerHeartbeat(
  pool: Pool,
  workerId: string,
  activeJobs: number,
  status: 'healthy' | 'draining' | 'stopped' = 'healthy'
): Promise<void> {
  const memoryMb = Math.max(1, Math.round(process.memoryUsage().rss / (1024 * 1024)));
  await pool.query(
    `INSERT INTO worker_heartbeats (worker_id, last_seen_at, active_jobs, memory_mb, status)
     VALUES ($1, now(), $2, $3, $4)
     ON CONFLICT (worker_id)
     DO UPDATE SET
       last_seen_at = now(),
       active_jobs = EXCLUDED.active_jobs,
       memory_mb = EXCLUDED.memory_mb,
       status = EXCLUDED.status`,
    [workerId, activeJobs, memoryMb, status]
  );
}
