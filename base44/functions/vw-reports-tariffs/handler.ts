import {
  canExportReports,
  canManageTariffs,
  canPublishPublicTariffs,
  CreateReportRequestSchema,
  UuidSchema,
  VeriWasteError,
  type EmissionFactor,
  type MunicipalTariffSnapshot,
} from '../../shared/contracts/index.ts';
import {
  computeMassDiversion,
  computeReportTotalsDiff,
  computeSb253Category5FromTickets,
  evaluateSb1383Compliance,
  evaluateSb54Watch,
  evaluateTrueV2Readiness,
} from '../../shared/domain/index.ts';
import { getEsgFactorsV1 } from '../../shared/rules/index.ts';
import {
  buildFrameworkReportZipPackage,
  fetchPublicTariffViaMcp,
  validateAllowedPublicUrl,
} from '../../shared/adapters/index.ts';
import {
  emitTraceSpan,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapReportExportDto,
  mapTariffSnapshotDto,
  mapWeightTicketDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  sha256HexAsync,
  toDtoId,
  toNum,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function monthsBetween(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`);
  const e = new Date(`${endIso}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 0;
  return (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + (e.getUTCMonth() - s.getUTCMonth()) + 1;
}

export async function handleReportsTariffsRequest(
  req: Request,
  base44: Base44ClientLike
): Promise<Response> {
  let traceId: string | undefined;
  try {
    const session = await resolveAuthenticatedSession(base44);
    const parsedReq = await parseRequestPayload(req);
    traceId = parsedReq.traceId;
    const action = parsedReq.action;
    const body = parsedReq.body;
    const srv = base44.asServiceRole;

    if (action === 'create_report') {
      if (!canExportReports(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create compliance reports`
        );
      }

      const parsed = zodParse(CreateReportRequestSchema, body);
      if (parsed.site_id && !hasSiteAccess(session.role, session.site_ids, parsed.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${parsed.site_id}"`);
      }

      const orgRow = await findOneByVwId(srv.entities.Organization, session.org_id);
      const isSyntheticOrg = orgRow?.is_synthetic !== false;
      const signExportRequested =
        Boolean((parsed as Record<string, unknown>).sign_export) ||
        Boolean(body.sign_export);
      if (signExportRequested && isSyntheticOrg) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          'Cannot sign compliance report export with synthetic/demo qualification inputs or emission factors',
          { reason_code: 'VW_SYNTHETIC_EXPORT_SIGN_BLOCKED' }
        );
      }

      if (parsed.period_end < parsed.period_start) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `period_end (${parsed.period_end}) cannot precede period_start (${parsed.period_start})`
        );
      }

      const ticketRows = await filterAllByQuery(srv.entities.WeightTicket, {
        org_id: session.org_id,
        ...(parsed.site_id ? { site_id: parsed.site_id } : {}),
      });
      const periodTickets = ticketRows
        .filter((t) => {
          const td = String(t.transfer_date ?? '');
          return (
            hasSiteAccess(session.role, session.site_ids, String(t.site_id)) &&
            (!td || (td >= parsed.period_start && td <= parsed.period_end))
          );
        })
        .map(mapWeightTicketDto);

      const factorRows = await filterAllByQuery(srv.entities.EmissionFactor, {});
      const factors: EmissionFactor[] =
        factorRows.length > 0
          ? factorRows.map((f) => ({
              id: toDtoId(f),
              org_id: f.org_id ? String(f.org_id) : null,
              material_code: String(f.material_code ?? 'mixed'),
              treatment: String(f.treatment ?? 'landfill'),
              factor_kgco2e_per_tonne: toNum(f.factor_kgco2e_per_tonne, 0),
              unit: String(f.unit ?? 'kgCO2e/tonne'),
              source_name: String(f.source_name ?? 'EPA WARM'),
              source_year: toNum(f.source_year, 2024),
              is_synthetic: f.is_synthetic !== false,
              effective_from: String(f.effective_from ?? '2026-01-01'),
              effective_to: f.effective_to ? String(f.effective_to) : null,
            }))
          : (getEsgFactorsV1().factors as unknown as EmissionFactor[]);

      const massDiversion = computeMassDiversion(periodTickets);
      const sb253Cat5 = computeSb253Category5FromTickets(periodTickets, factors, {
        reporting_role: 'obligated_entity',
        org_id: session.org_id,
      });

      const siteRow = parsed.site_id
        ? await findOneByVwId(srv.entities.Site, parsed.site_id, session.org_id)
        : null;
      const serviceEvents = parsed.site_id
        ? await filterAllByQuery(srv.entities.ServiceEvent, {
            org_id: session.org_id,
            site_id: parsed.site_id,
          })
        : [];
      const hasOrganics =
        serviceEvents.some((s) => s.stream === 'compost') ||
        periodTickets.some((t) => t.stream === 'compost');

      const sb1383 = evaluateSb1383Compliance({
        site_id: parsed.site_id ?? session.org_id,
        generator_tier: 'commercial_standard',
        organics_service_active: hasOrganics,
        education_completed: Boolean(siteRow?.sb1383_education_completed ?? true),
        inspection_logs_present: Boolean(siteRow?.sb1383_inspection_logs_present ?? true),
        food_recovery_agreement_present: Boolean(
          siteRow?.sb1383_food_recovery_agreement_present ?? false
        ),
        is_synthetic: isSyntheticOrg,
      });

      const trueV2 = evaluateTrueV2Readiness({
        months_covered: monthsBetween(parsed.period_start, parsed.period_end),
        tickets: periodTickets,
        relies_only_on_contracted_cy: periodTickets.length === 0,
        is_synthetic: isSyntheticOrg,
      });

      const sb54 = evaluateSb54Watch({
        subject_defined: false,
        units_defined: false,
        applicable_obligation_defined: false,
        is_synthetic: isSyntheticOrg,
      });

      const frameworkEvaluation: Record<string, unknown> =
        parsed.framework === 'SB_1383'
          ? (sb1383 as unknown as Record<string, unknown>)
          : parsed.framework === 'TRUE_V2'
            ? (trueV2 as unknown as Record<string, unknown>)
            : parsed.framework === 'SB_54'
              ? (sb54 as unknown as Record<string, unknown>)
              : parsed.framework === 'SB_253_CAT5'
                ? (sb253Cat5 as unknown as Record<string, unknown>)
                : (massDiversion as unknown as Record<string, unknown>);

      const priorExports = (
        await filterAllByQuery(srv.entities.ReportExport, {
          org_id: session.org_id,
          framework: parsed.framework,
          ...(parsed.site_id ? { site_id: parsed.site_id } : {}),
        })
      ).sort((a, b) => toNum(b.revision_number, 1) - toNum(a.revision_number, 1));
      const latestPrior = priorExports[0] ?? null;
      const revisionNumber = latestPrior ? toNum(latestPrior.revision_number, 1) + 1 : 1;

      const currentSnapshot = {
        total_kg: massDiversion.total_kg,
        certified_diversion_pct: massDiversion.certified_diversion_pct,
        total_kg_co2e: sb253Cat5.total_kg_co2e,
      };

      const diffFromPrior = latestPrior
        ? computeReportTotalsDiff({
            prior_export_id: toDtoId(latestPrior),
            prior_revision_number: toNum(latestPrior.revision_number, 1),
            current_revision_number: revisionNumber,
            prior: (latestPrior.totals_snapshot as typeof currentSnapshot) ?? currentSnapshot,
            current: currentSnapshot,
          })
        : null;

      const reportId = newUuid();
      const zipPkg = buildFrameworkReportZipPackage({
        report_id: reportId,
        org_id: session.org_id,
        org_name: String(orgRow?.name ?? 'VeriWaste Demo Org'),
        is_synthetic: isSyntheticOrg,
        site_id: parsed.site_id ?? null,
        framework: parsed.framework,
        period_start: parsed.period_start,
        period_end: parsed.period_end,
        revision_number: revisionNumber,
        tickets: periodTickets,
        mass_diversion: massDiversion,
        sb253_cat5: sb253Cat5,
        framework_evaluation: frameworkEvaluation,
        factors,
        prior_revision: latestPrior
          ? {
              prior_export_id: toDtoId(latestPrior),
              prior_revision_number: toNum(latestPrior.revision_number, 1),
              prior_package_sha256: String(latestPrior.package_sha256 ?? ''),
              diff_from_prior: diffFromPrior,
            }
          : null,
      });

      const filename = `${parsed.framework.toLowerCase()}_${parsed.period_start}_${parsed.period_end}_r${revisionNumber}.zip`;
      const zipBytes = new Uint8Array(zipPkg.zip.buffer);
      const zipBuffer = new ArrayBuffer(zipBytes.byteLength);
      new Uint8Array(zipBuffer).set(zipBytes);
      const zipFile = new File([zipBuffer], filename, { type: 'application/zip' });
      const uploadRes = await srv.integrations.Core.UploadPrivateFile({ file: zipFile });
      const packageSha256 = zipPkg.zip.sha256 || (await sha256HexAsync(zipBytes));

      const now = nowIso();
      const objectId = newUuid();
      await srv.entities.StoredObject.create(
        omitNullish({
          vw_id: objectId,
          org_id: session.org_id,
          site_id: parsed.site_id ?? undefined,
          purpose: 'report_export',
          filename,
          mime_type: 'application/zip',
          byte_size: zipBytes.byteLength,
          sha256: packageSha256,
          file_uri: uploadRes.file_uri,
          status: 'committed',
          created_by: session.user_id,
          created_at: now,
        })
      );

      const createdReport = await srv.entities.ReportExport.create(
        omitNullish({
          vw_id: reportId,
          org_id: session.org_id,
          site_id: parsed.site_id ?? undefined,
          framework: parsed.framework,
          period_start: parsed.period_start,
          period_end: parsed.period_end,
          revision_number: revisionNumber,
          parent_export_id: latestPrior ? toDtoId(latestPrior) : undefined,
          object_id: objectId,
          filename,
          totals_snapshot: currentSnapshot,
          diff_from_prior: diffFromPrior ?? undefined,
          package_sha256: packageSha256,
          created_by: session.user_id,
          created_at: now,
        })
      );

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId: parsed.site_id ?? null,
        traceId,
        runId: `report:${reportId}`,
        actorRole: session.role,
        agentName: 'esg_reporter',
        toolName: 'create_report_export',
        decision: 'COMPLETE',
        metadata: {
          report_id: reportId,
          framework: parsed.framework,
          ticket_count: periodTickets.length,
          package_sha256: packageSha256,
        },
      });

      return toJson(
        {
          report: mapReportExportDto(createdReport),
          mass_diversion: massDiversion,
          sb253_cat5: sb253Cat5,
        },
        201
      );
    }

    if (action === 'get_export_signed_url') {
      if (!canExportReports(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot download compliance report exports`
        );
      }

      const reportId = zodParse(UuidSchema, body.report_id);
      const reportRow = await findOneByVwId(
        srv.entities.ReportExport,
        reportId,
        session.org_id
      );
      if (!reportRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Report export "${reportId}" not found`);
      }

      const siteId = reportRow.site_id ? String(reportRow.site_id) : null;
      if (siteId && !hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const objectId = reportRow.object_id ? String(reportRow.object_id) : '';
      if (!objectId) {
        throw new VeriWasteError('VW_NOT_FOUND', `Report "${reportId}" has no stored ZIP object`);
      }

      const objRow = await findOneByVwId(srv.entities.StoredObject, objectId, session.org_id);
      const fileUri =
        objRow && typeof objRow.file_uri === 'string'
          ? objRow.file_uri
          : objRow && typeof objRow.private_file_uri === 'string'
            ? objRow.private_file_uri
            : null;
      if (!objRow || !fileUri) {
        throw new VeriWasteError('VW_NOT_FOUND', `Stored object "${objectId}" not found`);
      }

      const signed = await srv.integrations.Core.CreateFileSignedUrl({
        file_uri: fileUri,
        expires_in: 300,
      });

      return toJson({
        signed_url: signed.signed_url,
        expires_in: 300,
        filename: String(objRow.filename ?? reportRow.filename ?? `report_${reportId}.zip`),
        package_sha256: String(reportRow.package_sha256 ?? objRow.sha256 ?? ''),
      });
    }

    if (action === 'list_tariffs') {
      const rows = await filterAllByQuery(srv.entities.MunicipalTariffSnapshot, {});
      const snapshots = rows
        .filter((r) => !r.org_id || String(r.org_id) === session.org_id)
        .map((r) => mapTariffSnapshotDto(r));
      return toJson({ snapshots });
    }

    if (action === 'sync_tariffs') {
      if (!canManageTariffs(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot synchronize tariffs`
        );
      }

      const sources = await filterAllByQuery(srv.entities.TariffSource, {});
      const sourceRow = sources[0];
      const rawUrl = sourceRow?.allowed_url ?? sourceRow?.url;
      if (!sourceRow || typeof rawUrl !== 'string' || !rawUrl.trim()) {
        return toJson({
          candidate_snapshot_id: null,
          status: 'unchanged' as const,
          diff_summary: null,
          message: 'No active TariffSource configured; existing approved snapshot retained.',
        });
      }

      const sourceUrl = String(rawUrl);
      validateAllowedPublicUrl(sourceUrl);

      const existingSnapshots = await filterAllByQuery(srv.entities.MunicipalTariffSnapshot, {});
      const latestSnapshot = existingSnapshots[0] ?? null;
      const latestDto = latestSnapshot ? mapTariffSnapshotDto(latestSnapshot) : null;

      try {
        const fetchRes = await fetchPublicTariffViaMcp({
          source_id: toDtoId(sourceRow),
          jurisdiction: String(sourceRow.jurisdiction ?? latestDto?.jurisdiction ?? 'san_francisco_ca'),
          customer_class:
            (sourceRow.customer_class as MunicipalTariffSnapshot['customer_class']) ??
            latestDto?.customer_class ??
            'commercial',
          url: sourceUrl,
          parser_version: String(
            sourceRow.parser_id ??
              sourceRow.parser_version ??
              latestDto?.parser_version ??
              'recology-sf-v1'
          ),
          effective_from: String(latestDto?.effective_from ?? '2026-10-01'),
          runProfile: 'synthetic_local',
          replayMode: true,
          archivedSnapshot: latestDto,
          existingApprovedSnapshot: latestDto?.status === 'approved' ? latestDto : null,
        });

        if (fetchRes.status !== 'candidate_created' || !fetchRes.candidate_snapshot) {
          return toJson({
            candidate_snapshot_id: null,
            status: fetchRes.status,
            diff_summary: fetchRes.diff_summary,
            message: fetchRes.message,
          });
        }

        const cand = fetchRes.candidate_snapshot;
        const candidateId = newUuid();
        const now = nowIso();
        await srv.entities.MunicipalTariffSnapshot.create(
          omitNullish({
            vw_id: candidateId,
            org_id: session.org_id,
            source_id: cand.source_id,
            jurisdiction: cand.jurisdiction,
            source_url: cand.source_url,
            customer_class: cand.customer_class,
            fetched_at: cand.fetched_at,
            effective_from: cand.effective_from,
            effective_to: cand.effective_to ?? undefined,
            raw_object_sha256: cand.raw_object_sha256,
            parser_version: cand.parser_version,
            parsed_rules: cand.parsed_rules,
            raw_content_ref: cand.raw_content_ref,
            is_live: cand.is_live,
            is_replay: cand.is_replay,
            status: 'candidate',
            created_at: now,
          })
        );

        return toJson({
          candidate_snapshot_id: candidateId,
          status: 'candidate_created' as const,
          diff_summary: fetchRes.diff_summary,
          message: fetchRes.message,
        });
      } catch (err) {
        return toJson({
          candidate_snapshot_id: null,
          status: 'upstream_error_preserved' as const,
          diff_summary: { error: err instanceof Error ? err.message : String(err) },
          message: 'Upstream tariff sync failed; last approved snapshot preserved.',
        });
      }
    }

    if (action === 'publish_tariff_snapshot') {
      if (!canPublishPublicTariffs(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot publish tariff snapshots`
        );
      }

      const snapshotId = zodParse(UuidSchema, body.snapshot_id);
      const snapRow = await findOneByVwId(
        srv.entities.MunicipalTariffSnapshot,
        snapshotId
      );
      if (!snapRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Tariff snapshot "${snapshotId}" not found`);
      }

      const now = nowIso();
      const updated = await srv.entities.MunicipalTariffSnapshot.update(String(snapRow.id), {
        status: 'approved',
        reviewed_by: session.user_id,
        reviewed_at: now,
        published_by: session.user_id,
        published_at: now,
      });

      const dto: MunicipalTariffSnapshot = mapTariffSnapshotDto(updated);
      return toJson(dto);
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
