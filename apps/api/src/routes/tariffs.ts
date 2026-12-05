import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  createApifyMcpRunner,
  fetchPublicTariffViaMcp,
  validateAllowedPublicUrl,
} from '@veriwaste/adapters';
import {
  canManageTariffs,
  canPublishPublicTariffs,
  UuidSchema,
  VeriWasteError,
  type MunicipalTariffSnapshot,
} from '@veriwaste/contracts';
import { getRecologySf202610Ruleset } from '@veriwaste/rules';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import type { ApiConfig } from '../config.js';
import { withTenantTx } from '../db.js';
import { mapTariffSnapshotRow } from '../mappers.js';

export function registerTariffRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig
): void {
  app.get('/api/v1/tariffs', async (request, reply) => {
    const session = requireAuthSession(request);

    const snapshots = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM municipal_tariff_snapshots
           ORDER BY effective_from DESC, created_at DESC`
        );
        return res.rows.map((r) => mapTariffSnapshotRow(r));
      }
    );

    return reply.status(200).send({ snapshots });
  });

  app.post('/api/v1/tariffs/sync', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canManageTariffs(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot trigger tariff sync`
      );
    }

    const reqBody = (request.body ?? {}) as {
      source_url?: string;
      actor_run_id?: string;
    };
    if (typeof reqBody.source_url === 'string' && reqBody.source_url.trim().length > 0) {
      validateAllowedPublicUrl(reqBody.source_url.trim(), config.allowedPublicHosts);
    }

    const ruleset = getRecologySf202610Ruleset();
    const bundledJson = JSON.stringify(ruleset);
    const bundledSha = createHash('sha256').update(bundledJson, 'utf8').digest('hex');

    const { sourceId, sourceUrl, existingApproved } = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const srcRes = await client.query<{ id: string; allowed_url: string }>(
          `SELECT id, allowed_url FROM tariff_sources
           WHERE jurisdiction = 'San Francisco, CA' AND customer_class = 'commercial'
           LIMIT 1`
        );
        let sId = srcRes.rows[0]?.id;
        let sUrl =
          (typeof reqBody.source_url === 'string' && reqBody.source_url.trim()) ||
          srcRes.rows[0]?.allowed_url ||
          'https://www.recology.com/recology-san-francisco/rates/';

        if (!sId) {
          sId = randomUUID();
          await client.query(
            `INSERT INTO tariff_sources (
               id, jurisdiction, provider, customer_class, allowed_url, cadence, parser_id, owner, last_status
             ) VALUES ($1, 'San Francisco, CA', 'Recology San Francisco', 'commercial', $2, 'daily', 'recology_sf_2026_10', 'SourceAgent', 'seeded')
             ON CONFLICT (jurisdiction, provider, customer_class, allowed_url) DO NOTHING`,
            [sId, sUrl]
          );
          const reRead = await client.query<{ id: string }>(
            `SELECT id FROM tariff_sources WHERE allowed_url = $1 LIMIT 1`,
            [sUrl]
          );
          sId = reRead.rows[0]?.id ?? sId;
        }

        const appRes = await client.query(
          `SELECT * FROM municipal_tariff_snapshots
           WHERE org_id IS NULL AND jurisdiction = 'San Francisco, CA'
             AND customer_class = 'commercial' AND status = 'approved'
           ORDER BY effective_from DESC
           LIMIT 1`
        );
        return {
          sourceId: sId,
          sourceUrl: sUrl,
          existingApproved: appRes.rows[0] ? mapTariffSnapshotRow(appRes.rows[0]) : null,
        };
      }
    );

    const archivedSnapshot: MunicipalTariffSnapshot = {
      id: randomUUID(),
      org_id: null,
      source_id: sourceId,
      jurisdiction: ruleset.jurisdiction,
      source_url: sourceUrl,
      customer_class: 'commercial',
      fetched_at: new Date().toISOString(),
      effective_from: ruleset.effective_from,
      effective_to: ruleset.effective_to,
      raw_object_sha256: bundledSha,
      parser_version: ruleset.version,
      parsed_rules: ruleset as unknown as Record<string, unknown>,
      raw_content_ref: 'config/rulesets/recology_sf_2026_10.json',
      is_live: false,
      is_replay: true,
      status: 'candidate',
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date().toISOString(),
    };

    const mcpRunner = createApifyMcpRunner({
      apifyToken: config.apifyToken,
      runProfile: config.rawRunProfile,
      replayMode: config.replayMode,
      allowedHosts: config.allowedPublicHosts,
    });

    const startedMs = Date.now();
    const syncResult = await fetchPublicTariffViaMcp({
      source_id: sourceId,
      jurisdiction: ruleset.jurisdiction,
      customer_class: 'commercial',
      url: sourceUrl,
      parser_version: ruleset.version,
      effective_from: ruleset.effective_from,
      effective_to: ruleset.effective_to,
      allowedHosts: config.allowedPublicHosts,
      runProfile: config.rawRunProfile,
      replayMode: config.replayMode,
      archivedSnapshot,
      existingApprovedSnapshot: existingApproved,
      mcpRunner,
    });
    const latencyMs = Math.max(0, Date.now() - startedMs);

    const actorRunId =
      reqBody.actor_run_id?.trim() ||
      (syncResult.is_replay ? `replay-${bundledSha.slice(0, 12)}` : `apify-${randomUUID().slice(0, 8)}`);

    let candidateSnapshotId: string | null = null;
    if (syncResult.status === 'candidate_created' && syncResult.candidate_snapshot) {
      const cand = syncResult.candidate_snapshot;
      candidateSnapshotId = await withTenantTx(
        pool,
        {
          orgId: session.org_id,
          userId: session.user_id,
          role: session.role,
          siteIds: session.site_ids,
        },
        async (client) => {
          const res = await client.query<{ id: string }>(
            `SELECT upsert_public_tariff_snapshot(
               $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'candidate'
             ) AS id`,
            [
              cand.source_id,
              cand.jurisdiction,
              cand.source_url,
              cand.customer_class,
              cand.fetched_at,
              cand.effective_from,
              cand.effective_to,
              cand.raw_object_sha256,
              cand.parser_version,
              JSON.stringify(cand.parsed_rules),
              cand.raw_content_ref,
              cand.is_live,
              cand.is_replay,
            ]
          );
          const snapId = res.rows[0]?.id ?? null;
          if (snapId) {
            // Attach diff_from_prior, raw_response_ref & actor_run_id via SECURITY DEFINER helper on public snapshots
            await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);
            const snapScopeRes = await client.query<{ org_id: string | null }>(
              `SELECT org_id FROM municipal_tariff_snapshots WHERE id = $1`,
              [snapId]
            );
            const diffJson = syncResult.diff_from_prior
              ? JSON.stringify(syncResult.diff_from_prior)
              : null;
            if (snapScopeRes.rows[0]?.org_id === null) {
              await client.query(
                `SELECT set_public_tariff_snapshot_metadata($1, $2::jsonb, $3, $4)`,
                [snapId, diffJson, cand.raw_content_ref, actorRunId]
              );
            } else {
              await client.query(
                `UPDATE municipal_tariff_snapshots
                 SET diff_from_prior = $2,
                     raw_response_ref = $3,
                     actor_run_id = $4
                 WHERE id = $1`,
                [snapId, diffJson, cand.raw_content_ref, actorRunId]
              );
            }
          }
          await client.query(
            `UPDATE tariff_sources SET last_checked_at = now(), last_status = $2 WHERE id = $1`,
            [sourceId, syncResult.status]
          );
          await client.query(
            `INSERT INTO provider_runs (
               id, org_id, run_profile, provider_type, model_or_actor_id,
               replay_key, is_replay, status, latency_ms, request_digest, response_digest, replay_payload_ref
             ) VALUES ($1, $2, $3, 'apify', 'apify/web-fetch', $4, $5, $6, $7, $8, $9, $10)`,
            [
              randomUUID(),
              session.org_id,
              config.canonicalRunProfile,
              syncResult.is_replay ? sourceUrl : null,
              syncResult.is_replay,
              syncResult.is_replay ? 'replay_hit' : 'ok',
              latencyMs,
              createHash('sha256').update(sourceUrl).digest('hex'),
              cand.raw_object_sha256,
              cand.raw_content_ref,
            ]
          );
          return snapId;
        }
      );
    } else {
      await withTenantTx(
        pool,
        {
          orgId: session.org_id,
          userId: session.user_id,
          role: session.role,
          siteIds: session.site_ids,
        },
        async (client) => {
          await client.query(
            `UPDATE tariff_sources SET last_checked_at = now(), last_status = $2 WHERE id = $1`,
            [sourceId, syncResult.status]
          );
          await client.query(
            `INSERT INTO provider_runs (
               id, org_id, run_profile, provider_type, model_or_actor_id,
               replay_key, is_replay, status, latency_ms, request_digest
             ) VALUES ($1, $2, $3, 'apify', 'apify/web-fetch', $4, $5, $6, $7, $8)`,
            [
              randomUUID(),
              session.org_id,
              config.canonicalRunProfile,
              syncResult.is_replay ? sourceUrl : null,
              syncResult.is_replay,
              syncResult.status === 'upstream_error_preserved' ? 'error' : 'ok',
              latencyMs,
              createHash('sha256').update(sourceUrl).digest('hex'),
            ]
          );
        }
      );
    }

    return reply.status(200).send({
      candidate_snapshot_id: candidateSnapshotId,
      status: syncResult.status,
      diff_summary: syncResult.diff_summary,
      diff_from_prior: syncResult.diff_from_prior,
      actor_run_id: actorRunId,
      message: syncResult.message,
    });
  });

  const handlePublishSnapshot = async (
    request: FastifyRequest,
    reply: FastifyReply
  ) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canPublishPublicTariffs(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot publish public tariff snapshots`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid snapshot id');
    }
    const snapshotId = idParsed.data;

    const published = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query<{ ok: boolean }>(
          `SELECT publish_public_tariff_snapshot($1, $2) AS ok`,
          [snapshotId, session.user_id]
        );
        if (!res.rows[0]?.ok) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Public tariff snapshot "${snapshotId}" not found`
          );
        }
        const snapRes = await client.query(
          `SELECT * FROM municipal_tariff_snapshots WHERE id = $1`,
          [snapshotId]
        );
        return mapTariffSnapshotRow(snapRes.rows[0]!);
      }
    );

    return reply.status(200).send(published);
  };

  app.post('/api/v1/tariffs/snapshots/:id/publish', handlePublishSnapshot);
  app.post('/api/v1/tariffs/:id/publish', handlePublishSnapshot);
}
