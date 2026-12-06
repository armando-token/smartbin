import {
  canCaptureEvidence,
  canConfirmEvidence,
  ConfirmEvidenceRequestSchema,
  CreateEvidenceRequestSchema,
  UuidSchema,
  VeriWasteError,
} from '../../shared/contracts/index.ts';
import { utcIsoToLocalCivilDate } from '../../shared/domain/index.ts';
import {
  applyGamificationEventToStores,
  type EntityStoreLike,
} from '../../shared/domain/gamification.ts';
import {
  assertValidStoredObject,
  conditionalUpdateVersioned,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapBinPhotoEvidenceDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export async function handleEvidenceRequest(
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

    if (action === 'create_evidence') {
      if (!canCaptureEvidence(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create evidence`
        );
      }

      const parsed = zodParse(CreateEvidenceRequestSchema, body);
      if (!hasSiteAccess(session.role, session.site_ids, parsed.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${parsed.site_id}"`);
      }

      const siteRow = await findOneByVwId(srv.entities.Site, parsed.site_id, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${parsed.site_id}" not found`);
      }

      const objRow = await assertValidStoredObject(
        base44,
        session.org_id,
        parsed.object_id,
        parsed.site_id,
        'BinPhotoEvidence'
      );

      const byObj = await filterAllByQuery(srv.entities.BinPhotoEvidence, {
        org_id: session.org_id,
        site_id: parsed.site_id,
        object_id: parsed.object_id,
      });
      if (byObj.length > 0) {
        return toJson(mapBinPhotoEvidenceDto(byObj[0]!), 200);
      }

      const siteTz =
        typeof siteRow.timezone === 'string' ? siteRow.timezone : 'America/Los_Angeles';
      const now = nowIso();
      const capturedLocalDate = utcIsoToLocalCivilDate(parsed.captured_at_utc, siteTz);
      const evidenceId = newUuid();

      const created = await srv.entities.BinPhotoEvidence.create(
        omitNullish({
          vw_id: evidenceId,
          org_id: session.org_id,
          site_id: parsed.site_id,
          bin_id: parsed.bin_id,
          stream: parsed.stream,
          phase: parsed.phase,
          captured_at_utc: parsed.captured_at_utc,
          captured_local_date: capturedLocalDate,
          object_id: parsed.object_id,
          sanitized_object_id: objRow.sanitized_file_uri ? parsed.object_id : undefined,
          image_sha256: String(objRow.sha256 ?? ''),
          quality_status: parsed.quality_status ?? 'ok',
          fill_band: parsed.fill_band ?? undefined,
          proposed_labels: parsed.proposed_labels ?? [],
          confirmation_status: 'proposed',
          session_id: parsed.session_id ?? undefined,
          source_mode: parsed.source_mode ?? undefined,
          expected_version: 1,
          created_at: now,
          updated_at: now,
        })
      );

      return toJson(mapBinPhotoEvidenceDto(created), 201);
    }

    if (action === 'confirm_evidence') {
      if (!canConfirmEvidence(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot confirm evidence`
        );
      }

      const evidenceId = zodParse(UuidSchema, body.evidence_id);
      const parsed = zodParse(ConfirmEvidenceRequestSchema, body);
      const evRow = await findOneByVwId(
        srv.entities.BinPhotoEvidence,
        evidenceId,
        session.org_id
      );
      if (!evRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Evidence "${evidenceId}" not found`);
      }

      const siteId = String(evRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const now = nowIso();
      const priorQuality = String(evRow.quality_status ?? 'ok');
      const priorFillBand = evRow.fill_band ? String(evRow.fill_band) : null;
      const priorLabels = Array.isArray(evRow.confirmed_labels)
        ? evRow.confirmed_labels
        : Array.isArray(evRow.proposed_labels)
          ? evRow.proposed_labels
          : [];

      const newFillBand = parsed.fill_band ?? priorFillBand;
      const isAbstained = Boolean(parsed.abstention_reason) || parsed.quality_status !== 'ok';
      const confirmationStatus = isAbstained ? 'abstained' : 'confirmed';

      const updated = await conditionalUpdateVersioned(
        srv.entities.BinPhotoEvidence,
        String(evRow.id),
        parsed.expected_version,
        omitNullish({
          confirmed_labels: parsed.confirmed_labels,
          quality_status: parsed.quality_status,
          fill_band: newFillBand ?? undefined,
          abstention_reason: parsed.abstention_reason ?? undefined,
          confirmation_status: confirmationStatus,
          confirmed_by: session.user_id,
          confirmed_at: now,
          updated_date: now,
        })
      );

      await srv.entities.EvidenceCorrectionLog.create(
        omitNullish({
          vw_id: newUuid(),
          org_id: session.org_id,
          evidence_id: evidenceId,
          site_id: siteId,
          corrected_by: session.user_id,
          actor_user_id: session.user_id,
          prior_values: {
            quality_status: priorQuality,
            fill_band: priorFillBand,
            labels: priorLabels,
          },
          new_values: {
            quality_status: parsed.quality_status,
            fill_band: newFillBand,
            labels: parsed.confirmed_labels,
          },
          reason: parsed.reason ?? 'evidence_confirmed',
          created_at: now,
        })
      );

      const hasContam = parsed.confirmed_labels.some(
        (l) => l.category === 'contaminant' || l.category === 'prohibited'
      );
      const hasOverflow = newFillBand === 'overflow' || newFillBand === 'full';
      if (hasContam || hasOverflow) {
        const existingCas = await filterAllByQuery(srv.entities.CorrectiveAction, {
          org_id: session.org_id,
          source_evidence_id: evidenceId,
        });
        const openCa = existingCas.find(
          (c) => c.status !== 'closed' && c.status !== 'resolved' && c.status !== 'verified'
        );
        if (!openCa) {
          await srv.entities.CorrectiveAction.create(
            omitNullish({
              vw_id: newUuid(),
              org_id: session.org_id,
              site_id: siteId,
              stream: String(evRow.stream ?? 'unknown'),
              issue_type: hasContam ? 'contamination' : 'overflow',
              material_code: hasContam ? 'contaminant' : 'overflow',
              instruction: hasContam
                ? `Contamination confirmed on bin ${String(evRow.bin_id ?? '')}`
                : `Overflow confirmed on bin ${String(evRow.bin_id ?? '')}`,
              source_type: 'bin_photo_evidence',
              source_id: evidenceId,
              source_evidence_id: evidenceId,
              severity: hasContam ? 'high' : 'medium',
              status: 'open',
              title: hasContam
                ? `Contamination confirmed on bin ${String(evRow.bin_id ?? '')}`
                : `Overflow confirmed on bin ${String(evRow.bin_id ?? '')}`,
              description: parsed.reason ?? 'Confirmed during evidence review',
              expected_version: 1,
              created_at: now,
              updated_at: now,
            })
          );
        }
      }

      let gamificationAward = null;
      if (confirmationStatus === 'confirmed' && parsed.quality_status === 'ok' && !hasContam && !hasOverflow) {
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
              eventType: 'clean_photo_confirmed',
              idempotencyKey: `ev_confirm:${evidenceId}`,
              sourceRefId: evidenceId,
              metadata: {
                bin_id: String(evRow.bin_id ?? ''),
                stream: String(evRow.stream ?? ''),
              },
              timezone: siteTz,
              nowIso: now,
              enforceClientCaps: false,
            }
          );
          gamificationAward = res.award;
        } catch {
          // Non-blocking: evidence confirmation must still succeed even if bonus fails
        }
      }

      return toJson({
        evidence: mapBinPhotoEvidenceDto(updated),
        invalidated_dispute_ids: [],
        ...(gamificationAward ? { gamification_award: gamificationAward } : {}),
      });
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
