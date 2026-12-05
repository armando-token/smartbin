import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  buildFrameworkReportZipPackage,
  LocalObjectStore,
  type ExportObjectHashRef,
} from '@veriwaste/adapters';
import {
  canExportReports,
  CreateReportRequestSchema,
  hasSiteAccess,
  UuidSchema,
  VeriWasteError,
  type EmissionFactor,
} from '@veriwaste/contracts';
import {
  computeMassDiversion,
  computeReportTotalsDiff,
  computeSb253Category5FromTickets,
  evaluateSb1383Compliance,
  evaluateSb54Watch,
  evaluateTrueV2Readiness,
} from '@veriwaste/domain';
import { getEsgFactorsV1 } from '@veriwaste/rules';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import type { ApiConfig } from '../config.js';
import {
  toCivilDateString,
  toNullableCivilDateString,
  toNumber,
  withTenantTx,
} from '../db.js';
import { mapReportExportRow, mapSiteRow, mapWeightTicketRow } from '../mappers.js';

export function registerReportRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  objectStore: LocalObjectStore
): void {
  app.post('/api/v1/reports', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canExportReports(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot generate ESG/Zero Waste reports`
      );
    }

    const body = CreateReportRequestSchema.parse(request.body);
    if (body.period_end < body.period_start) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `period_end (${body.period_end}) cannot precede period_start (${body.period_start})`
      );
    }
    if (body.site_id && !hasSiteAccess(session.role, session.site_ids, body.site_id)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    const created = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const ticketRes = await client.query(
          `SELECT * FROM weight_tickets
           WHERE transfer_date >= $1 AND transfer_date <= $2
             AND ($3::uuid IS NULL OR site_id = $3::uuid)
           ORDER BY transfer_date ASC, created_at ASC`,
          [body.period_start, body.period_end, body.site_id ?? null]
        );
        const tickets = ticketRes.rows.map((r) => mapWeightTicketRow(r));
        const massDiversion = computeMassDiversion(tickets);

        const efRes = await client.query(
          `SELECT * FROM emission_factors ORDER BY effective_from DESC`
        );
        const dbFactors: EmissionFactor[] = efRes.rows.map((r) => ({
          id: String(r.id),
          org_id: r.org_id === null ? null : String(r.org_id),
          material_code: String(r.material_code),
          treatment: String(r.treatment),
          factor_kgco2e_per_tonne: toNumber(r.factor_kgco2e_per_tonne, 0),
          unit: String(r.unit || 'kgCO2e/t'),
          source_name: String(r.source_name),
          source_year: toNumber(r.source_year, 2026),
          is_synthetic: Boolean(r.is_synthetic),
          effective_from: toCivilDateString(r.effective_from),
          effective_to: toNullableCivilDateString(r.effective_to),
        }));
        const factors: readonly EmissionFactor[] =
          dbFactors.length > 0 ? dbFactors : getEsgFactorsV1().factors;

        // DEF-04: Never infer treatment from ticket stream; computeSb253Category5FromTickets uses verified_treatment only
        const sb253 = computeSb253Category5FromTickets(tickets, factors, {
          org_id: session.org_id,
        });

        const bodyIsSynthetic =
          typeof (body as Record<string, unknown>).is_synthetic === 'boolean'
            ? Boolean((body as Record<string, unknown>).is_synthetic)
            : false;
        const runProfileIsSynthetic =
          config.canonicalRunProfile === 'synthetic_local' ||
          config.canonicalRunProfile === 'synthetic_connected' ||
          config.canonicalRunProfile === 'synthetic_replay';
        const containsSyntheticFactors =
          sb253.contains_synthetic_factors || factors.some((f) => f.is_synthetic);
        if (
          body.sign_export &&
          (sb253.official_export_blocked ||
            containsSyntheticFactors ||
            session.is_synthetic ||
            bodyIsSynthetic ||
            runProfileIsSynthetic)
        ) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            sb253.block_reason || 'SYNTHETIC_EMISSION_FACTOR_BLOCKED_FOR_OFFICIAL_EXPORT',
            {
              contains_synthetic_factors: containsSyntheticFactors,
              is_synthetic_session: session.is_synthetic,
              run_profile: config.canonicalRunProfile,
            }
          );
        }

        // Branch on body.framework (ZW-13)
        let frameworkEvaluation: Record<string, unknown>;
        if (body.framework === 'SB_1383') {
          const sitesRes = await client.query(
            `SELECT * FROM sites WHERE ($1::uuid IS NULL OR id = $1::uuid) ORDER BY created_at ASC`,
            [body.site_id ?? null]
          );
          const targetSites = sitesRes.rows.map((r) => mapSiteRow(r));
          const targetSite = targetSites[0];
          const hasOrganicsBin = targetSites.some((s) =>
            s.bins_config.some((b) => b.stream === 'compost')
          );
          const hasCompostTicket = tickets.some((t) => t.stream === 'compost');

          const rscopRes = await client.query<{ training_log: unknown; actions_summary: unknown }>(
            `SELECT training_log, actions_summary FROM rscop_plans
             WHERE ($1::uuid IS NULL OR site_id = $1::uuid)`,
            [body.site_id ?? null]
          );
          const educationCompleted = rscopRes.rows.some(
            (r) => Array.isArray(r.training_log) && r.training_log.length > 0
          );
          const foodAgreementPresent = rscopRes.rows.some(
            (r) =>
              r.actions_summary &&
              typeof r.actions_summary === 'object' &&
              Boolean((r.actions_summary as Record<string, unknown>).food_recovery_agreement)
          );

          const inspRes = await client.query<{ cnt: string }>(
            `SELECT (
               (SELECT COUNT(*) FROM bin_photo_evidence WHERE ($1::uuid IS NULL OR site_id = $1::uuid)) +
               (SELECT COUNT(*) FROM rsco_measured_samples WHERE ($1::uuid IS NULL OR site_id = $1::uuid))
             )::text AS cnt`,
            [body.site_id ?? null]
          );

          const sb1383 = evaluateSb1383Compliance({
            site_id: body.site_id ?? targetSite?.id ?? session.org_id,
            generator_tier: 'commercial_standard',
            organics_service_active: hasOrganicsBin || hasCompostTicket,
            education_completed: educationCompleted,
            inspection_logs_present: toNumber(inspRes.rows[0]?.cnt, 0) > 0,
            food_recovery_agreement_present: foodAgreementPresent,
            is_synthetic: session.is_synthetic,
          });
          frameworkEvaluation = sb1383 as unknown as Record<string, unknown>;
        } else if (body.framework === 'TRUE_V2') {
          const distinctMonths = new Set(tickets.map((t) => t.transfer_date.slice(0, 7))).size;
          const trueV2 = evaluateTrueV2Readiness({
            months_covered: distinctMonths,
            tickets,
            relies_only_on_contracted_cy: tickets.length === 0,
            is_synthetic: session.is_synthetic,
          });
          frameworkEvaluation = trueV2 as unknown as Record<string, unknown>;
        } else if (body.framework === 'SB_54') {
          const sb54 = evaluateSb54Watch({
            subject_defined: false,
            units_defined: false,
            applicable_obligation_defined: false,
            is_synthetic: session.is_synthetic,
          });
          frameworkEvaluation = sb54 as unknown as Record<string, unknown>;
        } else {
          frameworkEvaluation = sb253 as unknown as Record<string, unknown>;
        }

        // Look up prior export for same org/site/framework/period (E19 / ZW-14 revision & diff)
        const priorRes = await client.query(
          `SELECT * FROM report_exports
           WHERE org_id = $1
             AND (site_id IS NOT DISTINCT FROM $2::uuid)
             AND framework = $3
             AND period_start = $4
             AND period_end = $5
           ORDER BY revision_number DESC
           LIMIT 1`,
          [
            session.org_id,
            body.site_id ?? null,
            body.framework,
            body.period_start,
            body.period_end,
          ]
        );
        const prior = priorRes.rows[0] ? mapReportExportRow(priorRes.rows[0]) : null;
        const revisionNumber = prior ? prior.revision_number + 1 : 1;

        const currentTotals = {
          total_kg: massDiversion.total_kg,
          certified_diversion_pct: massDiversion.certified_diversion_pct,
          total_kg_co2e: sb253.total_kg_co2e,
        };

        const diffFromPrior = prior
          ? computeReportTotalsDiff({
              prior_export_id: prior.id,
              prior_revision_number: prior.revision_number,
              current_revision_number: revisionNumber,
              prior: {
                total_kg: toNumber(prior.totals_snapshot.total_kg, 0),
                certified_diversion_pct:
                  prior.totals_snapshot.certified_diversion_pct === null ||
                  prior.totals_snapshot.certified_diversion_pct === undefined
                    ? null
                    : toNumber(prior.totals_snapshot.certified_diversion_pct, 0),
                total_kg_co2e: toNumber(prior.totals_snapshot.total_kg_co2e, 0),
              },
              current: currentTotals,
            })
          : null;

        const referencedObjectIds = [
          ...new Set(
            tickets
              .flatMap((t) => [t.object_id, t.destination_evidence_object_id])
              .filter((id): id is string => Boolean(id))
          ),
        ];
        let authorizedObjectHashes: ExportObjectHashRef[] = [];
        if (referencedObjectIds.length > 0) {
          const objRes = await client.query<{
            id: string;
            sha256: string;
            filename: string;
            purpose: string;
          }>(
            `SELECT id, sha256, filename, purpose FROM stored_objects
             WHERE id = ANY($1::uuid[]) AND status IN ('committed', 'available', 'confirmed')`,
            [referencedObjectIds]
          );
          authorizedObjectHashes = objRes.rows.map((r) => ({
            object_id: r.id,
            sha256: r.sha256,
            filename: r.filename,
            purpose: r.purpose,
          }));
        }

        const reportId = randomUUID();
        const objectId = randomUUID();

        const zipPkg = buildFrameworkReportZipPackage({
          report_id: reportId,
          org_id: session.org_id,
          org_name: session.org_name,
          is_synthetic: session.is_synthetic,
          site_id: body.site_id ?? null,
          framework: body.framework,
          period_start: body.period_start,
          period_end: body.period_end,
          revision_number: revisionNumber,
          tickets,
          mass_diversion: massDiversion,
          sb253_cat5: sb253,
          framework_evaluation: frameworkEvaluation,
          factors,
          authorized_object_hashes: authorizedObjectHashes,
          prior_revision: prior
            ? {
                prior_export_id: prior.id,
                prior_revision_number: prior.revision_number,
                prior_package_sha256: prior.package_sha256,
                diff_from_prior: diffFromPrior,
              }
            : null,
        });

        const manifestObj = {
          ...zipPkg.manifest,
          framework_evaluation: frameworkEvaluation,
          diff_from_prior: diffFromPrior,
        };

        const safeOrg = session.org_id.replace(/[^a-zA-Z0-9_-]/g, '');
        const relPath = join('exports', safeOrg, `${reportId}_rev${revisionNumber}.zip`);
        const absDir = join(objectStore.exportsDir, safeOrg);
        mkdirSync(absDir, { recursive: true });
        writeFileSync(objectStore.resolveSafePath(relPath), zipPkg.zip.buffer);

        await client.query(
          `INSERT INTO stored_objects (
             id, org_id, site_id, purpose, filename, mime_type, byte_size,
             sha256, storage_rel_path, status, created_by
           ) VALUES ($1, $2, $3, 'report_export', $4, 'application/zip', $5, $6, $7, 'committed', $8)`,
          [
            objectId,
            session.org_id,
            body.site_id ?? null,
            `veriwaste_${body.framework}_rev${revisionNumber}.zip`,
            zipPkg.zip.buffer.length,
            zipPkg.zip.sha256,
            relPath,
            session.user_id,
          ]
        );

        const insRes = await client.query(
          `INSERT INTO report_exports (
             id, org_id, site_id, framework, period_start, period_end,
             revision_number, parent_export_id, manifest, totals_snapshot,
             diff_from_prior, object_id, package_sha256, reviewed_by, signed_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
           RETURNING *`,
          [
            reportId,
            session.org_id,
            body.site_id ?? null,
            body.framework,
            body.period_start,
            body.period_end,
            revisionNumber,
            prior?.id ?? null,
            JSON.stringify(manifestObj),
            JSON.stringify(currentTotals),
            diffFromPrior ? JSON.stringify(diffFromPrior) : null,
            objectId,
            zipPkg.zip.sha256,
            body.sign_export ? session.user_id : null,
            body.sign_export ? new Date().toISOString() : null,
          ]
        );

        return {
          report: mapReportExportRow(insRes.rows[0]!),
          mass_diversion: massDiversion,
          sb253_cat5: sb253,
          framework_evaluation: frameworkEvaluation,
        };
      }
    );

    void config;
    return reply.status(201).send(created);
  });

  app.get('/api/v1/reports/:id/export', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canExportReports(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot export ESG reports`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid report id');
    }
    const reportId = idParsed.data;

    const exportObj = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query<{
          id: string;
          framework: string;
          revision_number: number;
          storage_rel_path: string;
          filename: string;
        }>(
          `SELECT r.id, r.framework, r.revision_number, o.storage_rel_path, o.filename
           FROM report_exports r
           JOIN stored_objects o ON o.org_id = r.org_id AND o.id = r.object_id
           WHERE r.id = $1`,
          [reportId]
        );
        return res.rows[0] ?? null;
      }
    );

    if (!exportObj) {
      throw new VeriWasteError('VW_NOT_FOUND', `Report export "${reportId}" not found`);
    }

    const stream = objectStore.openReadStream(session.org_id, exportObj.storage_rel_path);
    reply.header('Content-Type', 'application/zip');
    reply.header(
      'Content-Disposition',
      `attachment; filename="${exportObj.filename.replace(/["\\\r\n]/g, '_')}"`
    );
    return reply.send(stream);
  });
}
