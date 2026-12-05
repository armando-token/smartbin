import { Pool, type PoolClient } from 'pg';

export interface WorkerTenantScope {
  readonly orgId: string;
  readonly userId?: string | null;
  readonly role?: string | null;
  readonly siteIds?: readonly string[];
  readonly systemActor?: 'worker_system' | '';
}

export function createWorkerPool(databaseUrl: string): Pool {
  const parsed = new URL(databaseUrl);
  if (decodeURIComponent(parsed.username) === 'veriwaste_migrator') {
    throw new Error('SECURITY VIOLATION: Worker pool cannot use veriwaste_migrator');
  }
  return new Pool({
    connectionString: databaseUrl,
    max: 12,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export async function withWorkerTenantTx<T>(
  pool: Pool,
  scope: WorkerTenantScope,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT
         set_config('app.org_id', $1, true),
         set_config('app.user_id', $2, true),
         set_config('app.role', $3, true),
         set_config('app.site_ids', $4, true),
         set_config('app.system_actor', $5, true)`,
      [
        scope.orgId,
        scope.userId ?? '',
        scope.role ?? '',
        (scope.siteIds ?? []).join(','),
        scope.systemActor ?? 'worker_system',
      ]
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function withWorkerTx<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    client.release();
  }
}
