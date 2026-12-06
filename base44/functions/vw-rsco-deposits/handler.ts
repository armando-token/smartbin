import {
  canEditRsco,
  CloseCorrectiveActionRequestSchema,
  CreateCorrectiveActionRequestSchema,
  UuidSchema,
  VeriWasteError,
} from '../../shared/contracts/index.ts';
import {
  buildRscoStreamObservationsFromEvidence,
  computeWeeklyCy,
  evaluateRscoAccount,
} from '../../shared/domain/index.ts';
import {
  applyGamificationEventToStores,
  type EntityStoreLike,
} from '../../shared/domain/gamification.ts';
import {
  conditionalUpdateVersioned,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapBinPhotoEvidenceDto,
  mapCorrectiveActionDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toNum,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export async function handleRscoDepositsRequest(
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

    if (action === 'get_rsco_summary') {
      const siteId = zodParse(UuidSchema, body.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
      }

      const binsConfig = Array.isArray(siteRow.bins_config)
        ? (siteRow.bins_config as Parameters<typeof computeWeeklyCy>[0])
        : [];
      const weeklyCy = computeWeeklyCy(binsConfig, false);

      const [photoRows, caRows] = await Promise.all([
        filterAllByQuery(srv.entities.BinPhotoEvidence, {
          org_id: session.org_id,
          site_id: siteId,
        }),
        filterAllByQuery(srv.entities.CorrectiveAction, {
          org_id: session.org_id,
          site_id: siteId,
        }),
      ]);

      const evidence = photoRows.map(mapBinPhotoEvidenceDto);
      const streamObs = buildRscoStreamObservationsFromEvidence({
        photos: evidence,
        measured_samples: [],
      });

      const hasCompactor =
        siteRow.has_compactor === true || siteRow.has_roll_off_compactor === true
          ? true
          : siteRow.has_compactor === false
            ? false
            : ('unknown' as const);

      const rscoEval = evaluateRscoAccount({
        site_id: siteId,
        has_compactor: hasCompactor,
        has_roll_off_compactor: Boolean(siteRow.has_roll_off_compactor),
        uncompacted_weekly_cy: weeklyCy.total_weekly_cy,
        service_data_complete: !weeklyCy.abstained && !weeklyCy.has_zero_or_null_volume,
        audit_level: 'observation',
        stream_observations: streamObs,
      });

      return toJson({
        assessment: rscoEval,
        corrective_actions: caRows.map(mapCorrectiveActionDto),
        rscop_plans: [],
        weight_tickets: [],
        evidence,
        reports: [],
        measured_samples: [],
      });
    }

    if (action === 'create_corrective_action') {
      if (!canEditRsco(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create corrective actions`
        );
      }

      const parsed = zodParse(CreateCorrectiveActionRequestSchema, body);
      if (!hasSiteAccess(session.role, session.site_ids, parsed.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${parsed.site_id}"`);
      }

      const siteRow = await findOneByVwId(srv.entities.Site, parsed.site_id, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${parsed.site_id}" not found`);
      }

      if (parsed.source_evidence_id) {
        const srcRow = await findOneByVwId(
          srv.entities.BinPhotoEvidence,
          parsed.source_evidence_id,
          session.org_id
        );
        if (!srcRow || String(srcRow.site_id) !== parsed.site_id) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            `Source evidence "${parsed.source_evidence_id}" does not belong to site "${parsed.site_id}"`
          );
        }
      }

      const now = nowIso();
      const caId = newUuid();
      const created = await srv.entities.CorrectiveAction.create(
        omitNullish({
          vw_id: caId,
          org_id: session.org_id,
          site_id: parsed.site_id,
          shift: parsed.shift,
          stream: parsed.stream,
          issue_type: parsed.issue_type,
          material_code: parsed.material_code,
          assigned_to: parsed.assigned_to,
          instruction: parsed.instruction,
          due_date: parsed.due_date,
          status: 'open',
          source_evidence_id: parsed.source_evidence_id ?? undefined,
          expected_version: 1,
          created_at: now,
          updated_at: now,
        })
      );

      return toJson(mapCorrectiveActionDto(created), 201);
    }

    if (action === 'close_corrective_action') {
      if (!canEditRsco(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot close corrective actions`
        );
      }

      const actionId = zodParse(UuidSchema, body.action_id);
      const parsed = zodParse(CloseCorrectiveActionRequestSchema, body);
      const caRow = await findOneByVwId(
        srv.entities.CorrectiveAction,
        actionId,
        session.org_id
      );
      if (!caRow) {
        throw new VeriWasteError(
          'VW_NOT_FOUND',
          `Corrective action "${actionId}" not found`
        );
      }

      const siteId = String(caRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const sourceEvidenceId = caRow.source_evidence_id ? String(caRow.source_evidence_id) : null;
      if (sourceEvidenceId) {
        const srcRow = await findOneByVwId(
          srv.entities.BinPhotoEvidence,
          sourceEvidenceId,
          session.org_id
        );
        if (!srcRow || String(srcRow.site_id) !== siteId) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            `Source evidence "${sourceEvidenceId}" does not match site "${siteId}"`
          );
        }
      }

      if (parsed.followup_photo_id) {
        if (sourceEvidenceId && parsed.followup_photo_id === sourceEvidenceId) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            'Follow-up photo cannot be the same as the source evidence photo'
          );
        }

        const photoRow = await findOneByVwId(
          srv.entities.BinPhotoEvidence,
          parsed.followup_photo_id,
          session.org_id
        );
        if (!photoRow) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Follow-up photo "${parsed.followup_photo_id}" not found`
          );
        }

        if (String(photoRow.site_id) !== siteId) {
          throw new VeriWasteError(
            'VW_FORBIDDEN',
            `Follow-up photo "${parsed.followup_photo_id}" does not belong to site "${siteId}"`
          );
        }

        if (
          String(photoRow.confirmation_status ?? '') !== 'confirmed' ||
          String(photoRow.quality_status ?? '') !== 'ok'
        ) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            'Follow-up photo must be a confirmed observation with ok photo quality'
          );
        }
      }

      const now = nowIso();
      const patch = omitNullish({
        status: parsed.followup_photo_id ? 'verified' : 'completed',
        followup_photo_id: parsed.followup_photo_id ?? undefined,
        closure_notes: parsed.closure_notes,
        closed_by: session.user_id,
        closed_at: now,
        verified_by: session.user_id,
        verified_at: now,
        updated_at: now,
      });

      const currentVersion =
        typeof caRow.expected_version === 'number' && Number.isFinite(caRow.expected_version)
          ? caRow.expected_version
          : undefined;
      const requestedVersion =
        typeof body.expected_version === 'number' && Number.isFinite(body.expected_version)
          ? body.expected_version
          : currentVersion;

      const updated =
        requestedVersion !== undefined
          ? await conditionalUpdateVersioned(
              srv.entities.CorrectiveAction,
              String(caRow.id),
              toNum(requestedVersion, 1),
              patch
            )
          : await srv.entities.CorrectiveAction.update(String(caRow.id), patch);

      let gamificationAward = null;
      if (parsed.followup_photo_id) {
        try {
          const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
          const siteTz =
            siteRow && typeof siteRow.timezone === 'string' && siteRow.timezone
              ? siteRow.timezone
              : session.org_timezone;
          const res = await applyGamificationEventToStores(
            {
              profileStore: srv.entities.GamificationProfile as unknown as EntityStoreLike,
              ledgerStore: srv.entities.GamificationEventLedger as unknown as EntityStoreLike,
            },
            {
              orgId: session.org_id,
              userId: session.user_id,
              displayName: session.display_name,
              siteId,
              eventType: 'corrective_action_closed',
              idempotencyKey: `ca_close:${actionId}`,
              sourceRefId: actionId,
              metadata: {
                followup_photo_id: parsed.followup_photo_id,
                stream: String(caRow.stream ?? ''),
              },
              timezone: siteTz,
              nowIso: now,
              enforceClientCaps: false,
            }
          );
          gamificationAward = res.award;
        } catch {
          // Non-blocking: corrective action closure must succeed
        }
      }

      const dto = mapCorrectiveActionDto(updated);
      return toJson({
        ...dto,
        ...(gamificationAward ? { gamification_award: gamificationAward } : {}),
      });
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
