import {
  canCaptureEvidence,
  canConfirmEvidence,
  ConfirmEvidenceRequestSchema,
  CreateEvidenceRequestSchema,
  ResolveEvidenceLinkRequestSchema,
  UuidSchema,
  VeriWasteError,
} from '../../shared/contracts/index.ts';
import {
  invalidateDisputeOnEvidenceChange,
  utcIsoToLocalCivilDate,
} from '../../shared/domain/index.ts';
import {
  assertValidStoredObject,
  conditionalUpdateVersioned,
  emitTraceSpan,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapBinPhotoEvidenceDto,
  mapDisputeDto,
  mapEvidenceLinkDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toDtoId,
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
          (c) => c.status !== 'closed' && c.status !== 'resolved'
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

      const invalidatedDisputeIds: string[] = [];
      const changed =
        priorQuality !== parsed.quality_status ||
        priorFillBand !== newFillBand ||
        JSON.stringify(priorLabels) !== JSON.stringify(parsed.confirmed_labels) ||
        isAbstained;

      if (changed) {
        const linkedRows = await filterAllByQuery(srv.entities.EvidenceLink, {
          org_id: session.org_id,
          photo_evidence_id: evidenceId,
        });
        const siteLinks = await filterAllByQuery(srv.entities.EvidenceLink, {
          org_id: session.org_id,
          site_id: siteId,
        });
        const matchedSiteLinks = siteLinks.filter(
          (lk) =>
            String(lk.photo_evidence_id ?? '') === evidenceId ||
            (Array.isArray(lk.candidate_ids) && lk.candidate_ids.includes(evidenceId))
        );
        const allLinks = [...linkedRows, ...matchedSiteLinks];
        const auditIds = [...new Set(allLinks.map((lk) => String(lk.audit_id)))];
        for (const auditId of auditIds) {
          const disputes = await filterAllByQuery(srv.entities.DisputeAction, {
            org_id: session.org_id,
            audit_id: auditId,
          });
          for (const dRow of disputes) {
            const dDto = mapDisputeDto(dRow);
            const invRes = invalidateDisputeOnEvidenceChange({
              dispute: dDto,
              updated_package_payload: dDto.package_payload,
              reason: `Evidence "${evidenceId}" modified on confirmation`,
              triggered_by_event_id: evidenceId,
              active_approval_id: null,
              target_status: 'needs_evidence',
            });
            if (invRes.invalidated) {
              await conditionalUpdateVersioned(
                srv.entities.DisputeAction,
                String(dRow.id),
                dDto.expected_version,
                {
                  status: invRes.new_status,
                  updated_date: now,
                }
              );
              const pendingOutbox = await filterAllByQuery(srv.entities.OutboxMessage, {
                org_id: session.org_id,
                aggregate_id: dDto.id,
                status: 'pending',
              });
              for (const ob of pendingOutbox) {
                await srv.entities.OutboxMessage.update(String(ob.id), {
                  status: 'failed',
                  last_error: 'Invalidated by evidence confirmation change',
                  updated_at: now,
                });
              }
              await emitTraceSpan(base44, {
                orgId: session.org_id,
                siteId,
                traceId,
                runId: `dispute:${dDto.id}`,
                actorRole: session.role,
                agentName: 'guardian',
                toolName: 'invalidate_dispute_on_evidence_change',
                decision: 'BLOCK',
                reasonCode: 'DISPUTE_INVALIDATED_PRE_DISPATCH',
                metadata: invRes.event_payload as unknown as Record<string, unknown>,
              });
              invalidatedDisputeIds.push(dDto.id);
            }
          }
        }
      }

      return toJson({
        evidence: mapBinPhotoEvidenceDto(updated),
        invalidated_dispute_ids: invalidatedDisputeIds,
      });
    }

    if (action === 'resolve_evidence_link') {
      if (!canConfirmEvidence(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot resolve evidence links`
        );
      }

      const linkId = zodParse(UuidSchema, body.link_id);
      const parsed = zodParse(ResolveEvidenceLinkRequestSchema, body);
      const linkRow = await findOneByVwId(
        srv.entities.EvidenceLink,
        linkId,
        session.org_id
      );
      if (!linkRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Evidence link "${linkId}" not found`);
      }

      const auditId = String(linkRow.audit_id);
      const auditRow = await findOneByVwId(
        srv.entities.InvoiceAudit,
        auditId,
        session.org_id
      );
      if (!auditRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Audit "${auditId}" not found`);
      }
      const siteId = String(auditRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const now = nowIso();
      const corroborated = parsed.match_status === 'MATCHED';
      const updatedLink = await srv.entities.EvidenceLink.update(
        String(linkRow.id),
        omitNullish({
          match_status: parsed.match_status,
          resolution_reason: parsed.resolution_reason,
          selected_photo_id: parsed.selected_photo_id ?? undefined,
          selected_ticket_id: parsed.selected_ticket_id ?? undefined,
          corroborated,
          resolved_by: session.user_id,
          resolved_at: now,
          updated_at: now,
        })
      );

      const lineId = linkRow.line_id ? String(linkRow.line_id) : null;
      if (lineId) {
        const lineRow = await findOneByVwId(
          srv.entities.InvoiceLine,
          lineId,
          session.org_id
        );
        if (lineRow) {
          await srv.entities.InvoiceLine.update(String(lineRow.id), {
            evidence_status: parsed.match_status,
          });
        }
        const findingRows = await filterAllByQuery(srv.entities.Finding, {
          org_id: session.org_id,
          audit_id: auditId,
          line_id: lineId,
        });
        for (const findingRow of findingRows) {
          if (parsed.match_status === 'MATCHED') {
            await srv.entities.Finding.update(
              String(findingRow.id),
              omitNullish({
                evidence_status: 'MATCHED',
                validated_minor: findingRow.possible_minor ?? undefined,
                status:
                  findingRow.status === 'possible' || findingRow.status === 'in_review'
                    ? 'validated'
                    : String(findingRow.status),
                abstained: false,
              })
            );
          } else {
            const nextStatus =
              parsed.match_status === 'CONTRADICTORY' ||
              parsed.match_status === 'BLOCKED_OUT_OF_SCOPE'
                ? 'abstained'
                : String(findingRow.status ?? 'in_review');
            await srv.entities.Finding.update(String(findingRow.id), {
              evidence_status: parsed.match_status,
              status: nextStatus,
              abstained: nextStatus === 'abstained',
            });
          }
        }
      } else if (linkRow.finding_id) {
        const findingRow = await findOneByVwId(
          srv.entities.Finding,
          String(linkRow.finding_id),
          session.org_id
        );
        if (findingRow && (findingRow.status === 'in_review' || findingRow.status === 'possible')) {
          const nextFindingStatus =
            parsed.match_status === 'MATCHED'
              ? 'validated'
              : parsed.match_status === 'CONTRADICTORY' ||
                  parsed.match_status === 'BLOCKED_OUT_OF_SCOPE'
                ? 'abstained'
                : 'in_review';
          await srv.entities.Finding.update(
            String(findingRow.id),
            omitNullish({
              evidence_status: parsed.match_status,
              validated_minor:
                parsed.match_status === 'MATCHED'
                  ? findingRow.possible_minor ?? undefined
                  : undefined,
              status: nextFindingStatus,
              abstained: nextFindingStatus === 'abstained',
            })
          );
        }
      }

      const invalidatedDisputeIds: string[] = [];
      if (!corroborated) {
        const disputes = await filterAllByQuery(srv.entities.DisputeAction, {
          org_id: session.org_id,
          audit_id: auditId,
        });
        for (const dRow of disputes) {
          const dDto = mapDisputeDto(dRow);
          const invRes = invalidateDisputeOnEvidenceChange({
            dispute: dDto,
            updated_package_payload: dDto.package_payload,
            reason: `Evidence link "${linkId}" resolved as ${parsed.match_status}: ${parsed.resolution_reason}`,
            triggered_by_event_id: linkId,
            active_approval_id: null,
            target_status: 'needs_evidence',
          });
          if (invRes.invalidated) {
            await conditionalUpdateVersioned(
              srv.entities.DisputeAction,
              String(dRow.id),
              dDto.expected_version,
              {
                status: invRes.new_status,
                updated_date: now,
              }
            );
            invalidatedDisputeIds.push(dDto.id);
          }
        }
      }

      return toJson({
        link: mapEvidenceLinkDto(updatedLink),
        invalidated_dispute_ids: invalidatedDisputeIds,
        id: toDtoId(updatedLink),
      });
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
