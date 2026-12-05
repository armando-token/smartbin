import { accessSync, constants } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  normalizeRunProfile,
  type HealthLiveResponse,
  type HealthReadyResponse,
} from '@veriwaste/contracts';
import type { ApiConfig } from '../config.js';
import { toNullableIsoString, withPreAuthTx } from '../db.js';

export function registerHealthRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig
): void {
  app.get('/health/live', async (): Promise<HealthLiveResponse> => {
    return {
      status: 'ok',
      pid: process.pid,
      uptime_s: Math.floor(process.uptime()),
    };
  });

  app.get('/health/ready', async (_request, reply) => {
    let dbOk = false;
    let objectStoreOk = false;
    let workerHeartbeatOk = false;
    let tariffLastFetchedAt: string | null = null;

    try {
      accessSync(config.objectRoot, constants.R_OK | constants.W_OK);
      objectStoreOk = true;
    } catch {
      objectStoreOk = false;
    }

    try {
      const dbResult = await withPreAuthTx(pool, async (client) => {
        await client.query('SELECT 1');
        const hb = await client.query<{ worker_id: string }>(
          `SELECT worker_id
           FROM worker_heartbeats
           WHERE last_seen_at >= now() - interval '60 seconds'
           ORDER BY last_seen_at DESC
           LIMIT 1`
        );
        // Read public tariff timestamp safely using worker_system scoped locally to this tx
        await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);
        const tf = await client.query<{ fetched_at: Date | string | null }>(
          `SELECT MAX(fetched_at) AS fetched_at
           FROM municipal_tariff_snapshots
           WHERE org_id IS NULL`
        );
        return {
          workerOk: hb.rows.length > 0,
          tariffFetchedAt: toNullableIsoString(tf.rows[0]?.fetched_at ?? null),
        };
      });
      dbOk = true;
      workerHeartbeatOk = dbResult.workerOk;
      tariffLastFetchedAt = dbResult.tariffFetchedAt;
    } catch {
      dbOk = false;
      workerHeartbeatOk = false;
    }

    const coreReady = dbOk && objectStoreOk && workerHeartbeatOk;

    const normalizedProfile = normalizeRunProfile(
      config.rawRunProfile || config.canonicalRunProfile || config.runProfile,
      config.replayMode
    );

    const apifyStatus: HealthReadyResponse['apify_status'] =
      normalizedProfile.canonical_profile === 'synthetic_local' || normalizedProfile.is_replay
        ? 'disabled'
        : config.apifyToken || process.env.APIFY_TOKEN
          ? 'ok'
          : 'offline';

    const modelStatus: HealthReadyResponse['model_status'] = normalizedProfile.is_replay
      ? 'replay_only'
      : config.bedrockEnabled || config.localModelUrl
        ? 'ok'
        : 'absent';

    const body: HealthReadyResponse = {
      status: coreReady ? 'ready' : 'not_ready',
      db_ok: dbOk,
      object_store_ok: objectStoreOk,
      worker_heartbeat_ok: workerHeartbeatOk,
      tariff_last_fetched_at: tariffLastFetchedAt,
      apify_status: apifyStatus,
      model_status: modelStatus,
      run_profile: config.rawRunProfile || normalizedProfile.legacy_profile,
      canonical_run_profile: normalizedProfile.canonical_profile,
    };

    return reply.status(coreReady ? 200 : 503).send(body);
  });
}
