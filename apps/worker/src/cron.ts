import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  createApifyMcpRunner,
  fetchPublicTariffViaMcp,
  type ApifyMcpRunner,
  type TariffDiffFromPrior,
} from '@veriwaste/adapters';
import type { MunicipalTariffSnapshot } from '@veriwaste/contracts';
import {
  civilSubDays,
  computeEvergreenReminderSchedule,
  evaluateCreditEligibilityClock,
  evaluateEvergreen60DayNotice,
  localCivilDayDurationHours,
  utcIsoToLocalCivilDate,
} from '@veriwaste/domain';
import { getRecologySf202610Ruleset } from '@veriwaste/rules';
import type { WorkerConfig } from './config.js';
import { withWorkerTenantTx, withWorkerTx } from './db.js';
import { loadKnownOrgIds, pruneKnownOrgId } from './knownOrgs.js';
import { emitWorkerTraceSpan } from './traces.js';

export type CronJobName =
  | 'daily_tariff_sync'
  | 'morning_deadline_check'
  | 'nightly_credit_reconcile';

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? val : d.toISOString();
  }
  return new Date().toISOString();
}

function toCivil(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'string') return val.slice(0, 10);
  return '';
}

function mapTariffRow(row: Record<string, unknown>): MunicipalTariffSnapshot {
  return {
    id: String(row.id),
    org_id: row.org_id ? String(row.org_id) : null,
    source_id: String(row.source_id),
    jurisdiction: String(row.jurisdiction),
    source_url: String(row.source_url),
    customer_class: row.customer_class as MunicipalTariffSnapshot['customer_class'],
    fetched_at: toIso(row.fetched_at),
    effective_from: toCivil(row.effective_from),
    effective_to: row.effective_to ? toCivil(row.effective_to) : null,
    raw_object_sha256: String(row.raw_object_sha256),
    parser_version: String(row.parser_version),
    parsed_rules: (row.parsed_rules as Record<string, unknown>) ?? {},
    raw_content_ref: String(row.raw_content_ref),
    is_live: Boolean(row.is_live),
    is_replay: Boolean(row.is_replay),
    status: row.status as MunicipalTariffSnapshot['status'],
    reviewed_by: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewed_at: row.reviewed_at ? toIso(row.reviewed_at) : null,
    created_at: toIso(row.created_at),
  };
}

async function tryClaimCronRun(
  pool: Pool,
  params: {
    readonly jobName: CronJobName;
    readonly orgId: string | null;
    readonly siteId: string | null;
    readonly localDate: string;
    readonly timezone: string;
    readonly objectRoot?: string;
  }
): Promise<{ id: string | null; staleOrg: boolean }> {
  try {
    const id = await withWorkerTx(pool, async (client) => {
      if (params.orgId) {
        await client.query(`SELECT set_config('app.org_id', $1, true)`, [params.orgId]);
      }
      await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);

      if (params.orgId) {
        const orgExists = await client.query<{ id: string }>(
          `SELECT id FROM organizations WHERE id = $1`,
          [params.orgId]
        );
        if (orgExists.rows.length === 0) {
          return '__STALE_ORG__';
        }
      }

      const id = randomUUID();
      const res = await client.query<{ id: string }>(
        `INSERT INTO cron_runs (
           id, job_name, org_id, site_id, local_date, timezone, status
         ) VALUES ($1, $2, $3, $4, $5::date, $6, 'running')
         ON CONFLICT (job_name, org_id, site_id, local_date) DO NOTHING
         RETURNING id`,
        [
          id,
          params.jobName,
          params.orgId,
          params.siteId,
          params.localDate,
          params.timezone,
        ]
      );
      return res.rows[0]?.id ?? null;
    });

    if (id === '__STALE_ORG__') {
      if (params.orgId && params.objectRoot) {
        pruneKnownOrgId(params.objectRoot, params.orgId);
      }
      return { id: null, staleOrg: true };
    }
    return { id, staleOrg: false };
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23503' && params.orgId) {
      if (params.objectRoot) {
        pruneKnownOrgId(params.objectRoot, params.orgId);
      }
      return { id: null, staleOrg: true };
    }
    throw err;
  }
}

async function finishCronRun(
  pool: Pool,
  cronRunId: string,
  orgId: string | null,
  status: 'completed' | 'failed'
): Promise<void> {
  await withWorkerTx(pool, async (client) => {
    if (orgId) {
      await client.query(`SELECT set_config('app.org_id', $1, true)`, [orgId]);
    }
    await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);
    await client.query(
      `UPDATE cron_runs SET status = $2, finished_at = now() WHERE id = $1`,
      [cronRunId, status]
    );
  });
}

export interface CronTickOptions {
  readonly mcpRunner?: ApifyMcpRunner;
  readonly forceTariffSync?: boolean;
}

export interface CronTickResult {
  readonly executed: string[];
  readonly tariff_sync?: {
    readonly status: 'unchanged' | 'candidate_created' | 'upstream_error_preserved' | 'skipped';
    readonly candidate_snapshot_id: string | null;
    readonly diff_from_prior: TariffDiffFromPrior | null;
    readonly actor_run_id: string | null;
  };
}

export async function runTimezoneAwareCronTick(
  pool: Pool,
  config: WorkerConfig,
  nowUtc = new Date(),
  explicitOrgIds?: readonly string[],
  options: CronTickOptions = {}
): Promise<CronTickResult> {
  const localDate = utcIsoToLocalCivilDate(nowUtc.toISOString(), config.tz);
  const executed: string[] = [];
  let tariffSyncSummary: CronTickResult['tariff_sync'];

  // 1. daily_tariff_sync (global public reference job, org_id = NULL)
  const tariffClaim = await tryClaimCronRun(pool, {
    jobName: 'daily_tariff_sync',
    orgId: null,
    siteId: null,
    localDate,
    timezone: config.tz,
    objectRoot: config.objectRoot,
  });
  const tariffCronId = tariffClaim.id;

  if (tariffCronId || options.forceTariffSync) {
    try {
      const ruleset = getRecologySf202610Ruleset();
      const sha = createHash('sha256').update(JSON.stringify(ruleset), 'utf8').digest('hex');

      const srcInfo = await withWorkerTx(pool, async (client) => {
        await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);
        const srcRes = await client.query<{ id: string; allowed_url: string }>(
          `SELECT id, allowed_url FROM tariff_sources
           WHERE jurisdiction = 'San Francisco, CA' AND customer_class = 'commercial'
           LIMIT 1`
        );
        const appRes = await client.query(
          `SELECT * FROM municipal_tariff_snapshots
           WHERE org_id IS NULL AND jurisdiction = 'San Francisco, CA' AND status = 'approved'
           ORDER BY effective_from DESC
           LIMIT 1`
        );
        return {
          sourceId: srcRes.rows[0]?.id ?? null,
          sourceUrl:
            srcRes.rows[0]?.allowed_url ??
            'https://www.recology.com/recology-san-francisco/rates/',
          existingApproved: appRes.rows[0] ? mapTariffRow(appRes.rows[0]) : null,
        };
      });

      if (srcInfo.sourceId) {
        const archived: MunicipalTariffSnapshot = {
          id: randomUUID(),
          org_id: null,
          source_id: srcInfo.sourceId,
          jurisdiction: ruleset.jurisdiction,
          source_url: srcInfo.sourceUrl,
          customer_class: 'commercial',
          fetched_at: nowUtc.toISOString(),
          effective_from: ruleset.effective_from,
          effective_to: ruleset.effective_to,
          raw_object_sha256: sha,
          parser_version: ruleset.version,
          parsed_rules: ruleset as unknown as Record<string, unknown>,
          raw_content_ref: 'config/rulesets/recology_sf_2026_10.json',
          is_live: false,
          is_replay: true,
          status: 'candidate',
          reviewed_by: null,
          reviewed_at: null,
          created_at: nowUtc.toISOString(),
        };

        const mcpRunner =
          options.mcpRunner ??
          (config.apifyToken &&
          !config.replayMode &&
          config.canonicalRunProfile !== 'synthetic_local'
            ? createApifyMcpRunner({
                apifyToken: config.apifyToken,
                runProfile: config.rawRunProfile,
                replayMode: config.replayMode,
                allowedHosts: config.allowedPublicHosts,
              })
            : undefined);

        const actorRunId = mcpRunner
          ? `apify-${randomUUID().slice(0, 12)}`
          : config.replayMode
            ? `replay-${sha.slice(0, 12)}`
            : null;
        const startMs = Date.now();

        let resStatus: 'unchanged' | 'candidate_created' | 'upstream_error_preserved' =
          'upstream_error_preserved';
        let candidateSnapshotId: string | null = null;
        let diffFromPrior: TariffDiffFromPrior | null = null;

        try {
          const res = await fetchPublicTariffViaMcp({
            source_id: srcInfo.sourceId,
            jurisdiction: ruleset.jurisdiction,
            customer_class: 'commercial',
            url: srcInfo.sourceUrl,
            parser_version: ruleset.version,
            effective_from: ruleset.effective_from,
            effective_to: ruleset.effective_to,
            allowedHosts: config.allowedPublicHosts,
            runProfile: config.rawRunProfile,
            replayMode: config.replayMode,
            archivedSnapshot: archived,
            existingApprovedSnapshot: srcInfo.existingApproved,
            mcpRunner,
          });
          resStatus = res.status;
          diffFromPrior = res.diff_from_prior;

          if (res.status === 'candidate_created' && res.candidate_snapshot) {
            const cand = res.candidate_snapshot;
            candidateSnapshotId = await withWorkerTx(pool, async (client) => {
              await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);
              const upRes = await client.query<{ id: string }>(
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
              const snapId = upRes.rows[0]?.id ?? null;
              if (snapId) {
                await client.query(
                  `SELECT set_public_tariff_snapshot_metadata($1, $2::jsonb, $3, $4)`,
                  [
                    snapId,
                    diffFromPrior ? JSON.stringify(diffFromPrior) : null,
                    cand.raw_content_ref,
                    actorRunId,
                  ]
                );
              }
              await client.query(
                `UPDATE tariff_sources SET last_checked_at = now(), last_status = $2 WHERE id = $1`,
                [srcInfo.sourceId, res.status]
              );
              await client.query(
                `INSERT INTO provider_runs (
                   id, org_id, run_profile, provider_type, model_or_actor_id,
                   replay_key, is_replay, status, latency_ms, request_digest, response_digest
                 ) VALUES ($1, NULL, $2, 'apify', $3, $4, $5, $6, $7, $8, $9)`,
                [
                  randomUUID(),
                  config.canonicalRunProfile,
                  actorRunId ?? 'apify/web-fetch',
                  `tariff:${srcInfo.sourceId}:${cand.raw_object_sha256}`,
                  cand.is_replay,
                  cand.is_replay ? 'replay_hit' : 'ok',
                  Math.max(0, Date.now() - startMs),
                  createHash('sha256').update(srcInfo.sourceUrl).digest('hex'),
                  cand.raw_object_sha256,
                ]
              );
              return snapId;
            });
          } else {
            await withWorkerTx(pool, async (client) => {
              await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);
              await client.query(
                `UPDATE tariff_sources SET last_checked_at = now(), last_status = $2 WHERE id = $1`,
                [srcInfo.sourceId, res.status]
              );
              await client.query(
                `INSERT INTO provider_runs (
                   id, org_id, run_profile, provider_type, model_or_actor_id,
                   replay_key, is_replay, status, latency_ms, request_digest, response_digest
                 ) VALUES ($1, NULL, $2, 'apify', $3, $4, $5, $6, $7, $8, NULL)`,
                [
                  randomUUID(),
                  config.canonicalRunProfile,
                  actorRunId ?? 'apify/web-fetch',
                  `tariff:${srcInfo.sourceId}:${localDate}`,
                  config.replayMode,
                  res.status === 'upstream_error_preserved'
                    ? 'error'
                    : config.replayMode
                      ? 'replay_hit'
                      : 'ok',
                  Math.max(0, Date.now() - startMs),
                  createHash('sha256').update(srcInfo.sourceUrl).digest('hex'),
                ]
              );
            });
          }
        } catch {
          // INT-03 / INT-04: Disallowed URL or upstream error preserves published tariff untouched
          resStatus = 'upstream_error_preserved';
          await withWorkerTx(pool, async (client) => {
            await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);
            await client.query(
              `UPDATE tariff_sources SET last_checked_at = now(), last_status = 'upstream_error_preserved' WHERE id = $1`,
              [srcInfo.sourceId]
            );
            await client.query(
              `INSERT INTO provider_runs (
                 id, org_id, run_profile, provider_type, model_or_actor_id,
                 replay_key, is_replay, status, latency_ms, request_digest
               ) VALUES ($1, NULL, $2, 'apify', $3, $4, $5, 'blocked_policy', $6, $7)`,
              [
                randomUUID(),
                config.canonicalRunProfile,
                actorRunId ?? 'apify/web-fetch',
                `tariff:${srcInfo.sourceId}:${localDate}`,
                config.replayMode,
                Math.max(0, Date.now() - startMs),
                createHash('sha256').update(srcInfo.sourceUrl).digest('hex'),
              ]
            );
          });
        }

        tariffSyncSummary = {
          status: resStatus,
          candidate_snapshot_id: candidateSnapshotId,
          diff_from_prior: diffFromPrior,
          actor_run_id: actorRunId,
        };
      }

      if (tariffCronId) {
        await finishCronRun(pool, tariffCronId, null, 'completed');
      }
      executed.push(`daily_tariff_sync:${localDate}`);
    } catch {
      if (tariffCronId) {
        await finishCronRun(pool, tariffCronId, null, 'failed');
      }
    }
  }

  // Enumerate active orgs for org-scoped cron checks from known worker orgs + explicit list
  const orgIds = [
    ...new Set([
      ...(explicitOrgIds ?? []),
      ...loadKnownOrgIds(config.objectRoot),
    ]),
  ];

  const catchupDays = Math.max(0, Math.trunc(config.cronCatchupDays ?? 3));

  for (const orgId of orgIds) {
    // 2. Per-site timezone-aware morning_deadline_check with CRON_CATCHUP_DAYS lookback (INT-10, FIN-15)
    let sites: Array<{
      id: string;
      timezone: string;
      service_config: {
        renewal_effective_date?: string | null;
        evergreen_notice_days?: number | null;
        credit_window_days?: number | null;
      };
    }> = [];
    let orgMissing = false;

    try {
      sites = await withWorkerTenantTx(pool, { orgId, systemActor: 'worker_system' }, async (client) => {
        const orgCheck = await client.query<{ id: string }>(
          `SELECT id FROM organizations WHERE id = $1`,
          [orgId]
        );
        if (orgCheck.rows.length === 0) {
          orgMissing = true;
          return [];
        }
        const res = await client.query<{
          id: string;
          timezone: string | null;
          service_config: {
            renewal_effective_date?: string | null;
            evergreen_notice_days?: number | null;
            credit_window_days?: number | null;
          };
        }>(`SELECT id, timezone, service_config FROM sites`);
        return res.rows.map((r) => ({
          id: r.id,
          timezone: r.timezone || config.tz || 'America/Los_Angeles',
          service_config: r.service_config ?? {},
        }));
      });
    } catch {
      orgMissing = true;
    }

    if (orgMissing) {
      pruneKnownOrgId(config.objectRoot, orgId);
      continue;
    }

    for (const site of sites) {
      const siteTodayLocal = utcIsoToLocalCivilDate(nowUtc.toISOString(), site.timezone);

      for (let offset = catchupDays; offset >= 0; offset -= 1) {
        const targetLocalDate = civilSubDays(siteTodayLocal, offset);
        const dayHours = localCivilDayDurationHours(targetLocalDate, site.timezone);

        const claim = await tryClaimCronRun(pool, {
          jobName: 'morning_deadline_check',
          orgId,
          siteId: site.id,
          localDate: targetLocalDate,
          timezone: site.timezone,
          objectRoot: config.objectRoot,
        });
        if (claim.staleOrg) break;
        if (!claim.id) continue;

        try {
          await withWorkerTenantTx(
            pool,
            { orgId, systemActor: 'worker_system' },
            async (client) => {
              const linesRes = await client.query<{
                id: string;
                service_date: Date | string | null;
                notification_date: Date | string | null;
              }>(
                `SELECT l.id, l.service_date, l.notification_date
                 FROM invoice_lines l
                 JOIN invoice_audits a ON a.org_id = l.org_id AND a.id = l.audit_id
                 WHERE a.site_id = $1
                   AND l.deadline_status IN ('eligible', 'risk_lt_7d')`,
                [site.id]
              );

              let atRiskCount = 0;
              for (const ln of linesRes.rows) {
                const sd = ln.service_date ? toCivil(ln.service_date) : null;
                const nd = ln.notification_date ? toCivil(ln.notification_date) : null;
                const clk = evaluateCreditEligibilityClock({
                  service_date: sd,
                  notification_date: nd,
                  as_of_date: targetLocalDate,
                  credit_window_days: site.service_config.credit_window_days ?? 30,
                });
                if (clk.is_risk_lt_7d) atRiskCount += 1;
                await client.query(
                  `UPDATE invoice_lines SET deadline_status = $2 WHERE id = $1`,
                  [ln.id, clk.deadline_status]
                );
              }

              let evergreenAlerts = 0;
              let remindersTriggered = 0;
              const renewalDate = site.service_config?.renewal_effective_date;
              if (renewalDate) {
                const noticeDays = site.service_config.evergreen_notice_days ?? 60;
                const ev = evaluateEvergreen60DayNotice({
                  renewal_effective_local_date: renewalDate,
                  notice_days: noticeDays,
                  sent_local_date: targetLocalDate,
                  received_local_date: null,
                });
                const sched = computeEvergreenReminderSchedule({
                  contract_id: site.id,
                  renewal_effective_local_date: renewalDate,
                  notice_days: noticeDays,
                  timezone: site.timezone,
                });
                if (sched.reminders.some((r) => r.reminder_local_date === targetLocalDate)) {
                  remindersTriggered += 1;
                }
                if (ev.notice_deadline_local_date >= targetLocalDate) {
                  evergreenAlerts += 1;
                }
              }

              await emitWorkerTraceSpan(client, {
                orgId,
                siteId: site.id,
                traceId: randomUUID(),
                actorRole: 'worker_system',
                agentName: 'Coordinator',
                toolName: 'jobs.route',
                decision: 'COMPLETE',
                reasonCode: 'MORNING_DEADLINE_CHECK_COMPLETE',
                metadata: {
                  local_date: targetLocalDate,
                  timezone: site.timezone,
                  day_hours: dayHours,
                  catchup_offset_days: offset,
                  at_risk_lines: atRiskCount,
                  evergreen_alerts: evergreenAlerts,
                  reminders_triggered: remindersTriggered,
                },
                isReplay: config.replayMode,
              });
            }
          );

          await finishCronRun(pool, claim.id, orgId, 'completed');
          executed.push(`morning_deadline_check:${orgId}:${site.id}:${targetLocalDate}`);
        } catch {
          await finishCronRun(pool, claim.id, orgId, 'failed');
        }
      }
    }

    // 3. nightly_credit_reconcile (org-level)
    const nightlyClaim = await tryClaimCronRun(pool, {
      jobName: 'nightly_credit_reconcile',
      orgId,
      siteId: null,
      localDate,
      timezone: config.tz,
      objectRoot: config.objectRoot,
    });
    if (nightlyClaim.staleOrg) continue;
    const nightlyCronId = nightlyClaim.id;
    if (nightlyCronId) {
      try {
        await withWorkerTenantTx(pool, { orgId, systemActor: 'worker_system' }, async (client) => {
          const openDisputes = await client.query<{ id: string }>(
            `SELECT id FROM dispute_actions
             WHERE status IN ('sent', 'acknowledged', 'delivery_unknown', 'credited_partial')`
          );
          await emitWorkerTraceSpan(client, {
            orgId,
            traceId: randomUUID(),
            actorRole: 'worker_system',
            agentName: 'Coordinator',
            toolName: 'jobs.route',
            decision: 'COMPLETE',
            reasonCode: 'NIGHTLY_CREDIT_RECONCILE_COMPLETE',
            metadata: {
              local_date: localDate,
              open_dispute_count: openDisputes.rows.length,
            },
            isReplay: config.replayMode,
          });
        });
        await finishCronRun(pool, nightlyCronId, orgId, 'completed');
        executed.push(`nightly_credit_reconcile:${orgId}:${localDate}`);
      } catch {
        await finishCronRun(pool, nightlyCronId, orgId, 'failed');
      }
    }
  }

  return {
    executed,
    ...(tariffSyncSummary ? { tariff_sync: tariffSyncSummary } : {}),
  };
}
