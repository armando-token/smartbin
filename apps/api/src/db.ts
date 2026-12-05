import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import type { Role } from '@veriwaste/contracts';

export interface TenantScope {
  readonly orgId: string;
  readonly userId?: string;
  readonly role?: Role | string;
  readonly siteIds?: readonly string[];
  readonly systemActor?: 'worker_system' | '';
}

export function createAppPool(databaseUrl: string): Pool {
  const parsed = new URL(databaseUrl);
  if (decodeURIComponent(parsed.username) === 'veriwaste_migrator') {
    throw new Error('SECURITY VIOLATION: Runtime pool cannot use veriwaste_migrator');
  }
  return new Pool({
    connectionString: databaseUrl,
    max: 16,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export async function withTenantTx<T>(
  pool: Pool,
  scope: TenantScope,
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
        scope.systemActor ?? '',
      ]
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function withPreAuthTx<T>(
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

export function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') {
    // Postgres timestamptz strings may look like "2026-10-01 00:00:00+00"; normalize to ISO-8601
    const parsed = new Date(val);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
    return val;
  }
  return new Date().toISOString();
}

export function toNullableIsoString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return toIsoString(val);
}

export function toCivilDateString(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'string') return val.slice(0, 10);
  return '';
}

export function toNullableCivilDateString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return toCivilDateString(val);
}

export function toNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function firstRow<T extends QueryResultRow>(rows: readonly T[]): T | null {
  return rows[0] ?? null;
}
