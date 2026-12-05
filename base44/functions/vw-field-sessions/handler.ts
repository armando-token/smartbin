import {
  canCaptureEvidence,
  canConfirmEvidence,
  canViewFinancials,
  ConfirmFieldObservationRequestSchema,
  CreateFieldSessionRequestSchema,
  IngestCaptureEventRequestSchema,
  UuidSchema,
  VeriWasteError,
  type WasteStream,
} from '../../shared/contracts/index.ts';
import {
  buildTransferDedupeFingerprint,
  convertWeightToKgExact,
  utcIsoToLocalCivilDate,
} from '../../shared/domain/index.ts';
import {
  normalizeWeightUnitToken,
  validateMediaDurationMs,
} from '../../shared/adapters/index.ts';
import { claimAndExecuteJob } from './auditPipeline.ts';
import {
  assertValidStoredObject,
  conditionalUpdateVersioned,
  emitTraceSpan,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapCaptureArtifactDto,
  mapCaptureEventDto,
  mapFieldObservationDto,
  mapFieldSessionDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  scrubFinancialTerms,
  toDtoId,
  toNullableNum,
  toNum,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function normalizeStream(raw: unknown): WasteStream {
  if (raw === 'trash' || raw === 'recycling' || raw === 'compost' || raw === 'mixed') {
    return raw;
  }
  return 'mixed';
}

function computeMissingSeqs(seqs: readonly number[]): number[] {
  if (seqs.length === 0) return [];
  const sorted = [...seqs].sort((a, b) => a - b);
  const present = new Set(sorted);
  const maxSeq = sorted[sorted.length - 1]!;
  const missing: number[] = [];
  for (let s = 1; s <= maxSeq; s += 1) {
    if (!present.has(s)) {
      missing.push(s);
    }
  }
  return missing;
}

export async function handleFieldSessionsRequest(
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

    if (action === 'create_session') {
      if (!canCaptureEvidence(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create field capture sessions`
        );
      }

      const parsed = zodParse(CreateFieldSessionRequestSchema, body);
      if (!hasSiteAccess(session.role, session.site_ids, parsed.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${parsed.site_id}"`);
      }

      const siteRow = await findOneByVwId(srv.entities.Site, parsed.site_id, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${parsed.site_id}" not found`);
      }

      const siteQr =
        typeof siteRow.qr_token === 'string'
          ? siteRow.qr_token
          : typeof siteRow.bin_qr_token === 'string'
            ? siteRow.bin_qr_token
            : null;
      const providedQr = parsed.qr_payload ?? null;
      if (siteQr && providedQr && siteQr !== providedQr) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Scanned QR token does not match site "${parsed.site_id}"`,
          { reason_code: 'VW_QR_SITE_MISMATCH' }
        );
      }

      const existing = await filterAllByQuery(srv.entities.FieldCaptureSession, {
        org_id: session.org_id,
        operator_user_id: session.user_id,
        client_session_key: parsed.client_session_key,
      });
      if (existing.length > 0) {
        const existingRow = existing[0]!;
        if (String(existingRow.site_id) !== parsed.site_id) {
          throw new VeriWasteError(
            'VW_IDEMPOTENCY_CONFLICT',
            `client_session_key "${parsed.client_session_key}" already bound to site "${String(existingRow.site_id)}"`
          );
        }
        return toJson(mapFieldSessionDto(existingRow), 200);
      }

      const sessionId = newUuid();
      const now = nowIso();
      const created = await srv.entities.FieldCaptureSession.create(
        omitNullish({
          vw_id: sessionId,
          org_id: session.org_id,
          site_id: parsed.site_id,
          operator_user_id: session.user_id,
          actor_user_id: session.user_id,
          bin_id: parsed.bin_id ?? undefined,
          batch_ref: parsed.batch_ref ?? undefined,
          client_session_key: parsed.client_session_key,
          run_profile: 'synthetic_local',
          device_started_at: parsed.device_started_at,
          app_surface: parsed.app_surface ?? undefined,
          app_version: parsed.app_version ?? undefined,
          qr_payload: providedQr ?? undefined,
          metadata: parsed.metadata ?? undefined,
          status: 'active',
          last_event_seq: 0,
          expected_version: 1,
          started_at: now,
          updated_at: now,
        })
      );

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId: parsed.site_id,
        traceId,
        runId: `field_session:${sessionId}`,
        actorRole: session.role,
        agentName: 'fieldscan',
        toolName: 'create_session',
        decision: 'PASS',
        metadata: { session_id: sessionId, app_surface: parsed.app_surface ?? 'web' },
      });

      return toJson(mapFieldSessionDto(created), 201);
    }

    if (action === 'ingest_event') {
      if (!canCaptureEvidence(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot ingest capture events`
        );
      }

      const sessionId = zodParse(UuidSchema, body.session_id);
      const parsed = zodParse(IngestCaptureEventRequestSchema, body);
      const sessionRow = await findOneByVwId(
        srv.entities.FieldCaptureSession,
        sessionId,
        session.org_id
      );
      if (!sessionRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Field session "${sessionId}" not found`);
      }

      const siteId = String(sessionRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const existingEvents = await filterAllByQuery(srv.entities.CaptureEvent, {
        org_id: session.org_id,
        session_id: sessionId,
        idempotency_key: parsed.idempotency_key,
      });

      if (existingEvents.length > 0) {
        const existingEv = existingEvents[0]!;
        if (existingEv.event_type !== parsed.event_type || toNum(existingEv.seq, 0) !== parsed.seq) {
          throw new VeriWasteError(
            'VW_IDEMPOTENCY_CONFLICT',
            `Idempotency key "${parsed.idempotency_key}" reused with different event_type or seq`
          );
        }
        const existingArt = existingEv.artifact_id
          ? await findOneByVwId(
              srv.entities.CaptureArtifact,
              String(existingEv.artifact_id),
              session.org_id
            )
          : null;
        const [obsRows, allEvRows] = await Promise.all([
          filterAllByQuery(srv.entities.FieldObservation, {
            org_id: session.org_id,
            session_id: sessionId,
            ...(existingArt ? { artifact_id: toDtoId(existingArt) } : {}),
          }),
          filterAllByQuery(srv.entities.CaptureEvent, {
            org_id: session.org_id,
            session_id: sessionId,
          }),
        ]);
        const missingSeqs = computeMissingSeqs(allEvRows.map((e) => toNum(e.seq, 0)));
        return toJson({
          event: mapCaptureEventDto(existingEv),
          artifact: existingArt ? mapCaptureArtifactDto(existingArt) : null,
          observation: obsRows[0] ? mapFieldObservationDto(obsRows[0]) : null,
          deduplicated: true,
          missing_seqs: missingSeqs,
          queued_job_id: null,
        });
      }

      const eventId = newUuid();
      let artifactRow: (Record<string, unknown> & { id: string }) | null = null;
      let artifactId: string | null = null;
      const now = nowIso();
      const eventPayload = (parsed.payload ?? {}) as Record<string, unknown>;

      if (parsed.artifact) {
        const objRow = await assertValidStoredObject(
          base44,
          session.org_id,
          parsed.artifact.stored_object_id,
          siteId,
          'CaptureArtifact'
        );
        const durationMs = toNullableNum(parsed.artifact.duration_ms);
        if (durationMs !== null) {
          validateMediaDurationMs(durationMs);
        }
        artifactId = newUuid();
        artifactRow = await srv.entities.CaptureArtifact.create(
          omitNullish({
            vw_id: artifactId,
            org_id: session.org_id,
            session_id: sessionId,
            event_id: eventId,
            site_id: siteId,
            object_id: parsed.artifact.stored_object_id,
            stored_object_id: parsed.artifact.stored_object_id,
            artifact_kind: parsed.artifact.artifact_kind,
            source_origin: parsed.artifact.source_origin,
            mime_type: String(objRow.mime_type ?? 'application/octet-stream'),
            byte_size: toNum(objRow.byte_size, 0),
            sha256: String(objRow.sha256 ?? ''),
            status: 'available',
            duration_ms: durationMs ?? undefined,
            quality_metrics: parsed.artifact.quality_metrics ?? undefined,
            captured_at: now,
          })
        );
      }

      const priorEvents = await filterAllByQuery(srv.entities.CaptureEvent, {
        org_id: session.org_id,
        session_id: sessionId,
      });
      const missingSeqs = computeMissingSeqs([
        ...priorEvents.map((e) => toNum(e.seq, 0)),
        parsed.seq,
      ]);

      const occurredAt =
        parsed.device_timestamp_utc ??
        (typeof (parsed as Record<string, unknown>).occurred_at === 'string'
          ? String((parsed as Record<string, unknown>).occurred_at)
          : now);
      const eventRow = await srv.entities.CaptureEvent.create(
        omitNullish({
          vw_id: eventId,
          org_id: session.org_id,
          session_id: sessionId,
          site_id: siteId,
          seq: parsed.seq,
          source_mode: parsed.source_mode,
          idempotency_key: parsed.idempotency_key,
          device_timestamp_utc: occurredAt,
          server_received_at: now,
          monotonic_offset_ms: parsed.monotonic_offset_ms ?? parsed.seq * 100,
          event_type: parsed.event_type,
          state: missingSeqs.length > 0 ? 'gap_pending' : 'accepted',
          artifact_id: artifactId ?? undefined,
          payload: eventPayload,
          captured_at: occurredAt,
          occurred_at: occurredAt,
          created_at: now,
        })
      );

      if (toNum(sessionRow.last_event_seq, 0) < parsed.seq) {
        await srv.entities.FieldCaptureSession.update(String(sessionRow.id), {
          last_event_seq: parsed.seq,
          updated_at: now,
        });
      }

      let observationDto: ReturnType<typeof mapFieldObservationDto> | null = null;
      let queuedJobId: string | null = null;
      const shouldAnalyze =
        Boolean(artifactId) ||
        parsed.event_type === 'frame_captured' ||
        parsed.event_type === 'clip_recorded' ||
        parsed.event_type === 'doc_captured' ||
        parsed.event_type === 'manual_recorded';

      const proposedSource =
        parsed.source_mode === 'audio_ptt'
          ? 'audio_asr'
          : parsed.source_mode === 'manual_entry'
            ? 'operator_manual'
            : 'deterministic_ocr';

      if (shouldAnalyze) {
        const obsId = newUuid();
        const createdObs = await srv.entities.FieldObservation.create(
          omitNullish({
            vw_id: obsId,
            org_id: session.org_id,
            session_id: sessionId,
            site_id: siteId,
            artifact_id: artifactId ?? undefined,
            observation_type: 'manual_measurement',
            field_name: 'pending_analysis',
            proposed_by_source: proposedSource,
            status: 'proposed',
            confidence: 0.5,
            abstained: false,
            expected_version: 1,
            created_at: now,
            updated_at: now,
          })
        );

        queuedJobId = newUuid();
        const jobRow = await srv.entities.ProcessingJob.create(
          omitNullish({
            vw_id: queuedJobId,
            org_id: session.org_id,
            site_id: siteId,
            actor_user_id: session.user_id,
            actor_role: session.role,
            site_ids: session.site_ids,
            job_type: 'analyze_capture_artifact',
            aggregate_id: sessionId,
            status: 'queued',
            stage: 'queued',
            payload: {
              session_id: sessionId,
              site_id: siteId,
              event_id: eventId,
              artifact_id: artifactId,
              observation_id: obsId,
              payload: eventPayload,
              trace_id: traceId,
              run_id: `field_session:${sessionId}`,
            },
            attempt_count: 0,
            max_attempts: 5,
            next_run_at: now,
            created_at: now,
            updated_at: now,
          })
        );

        await claimAndExecuteJob(base44, jobRow);

        const refreshedObs = await findOneByVwId(
          srv.entities.FieldObservation,
          obsId,
          session.org_id
        );
        observationDto = mapFieldObservationDto(refreshedObs ?? createdObs);
      }

      return toJson(
        {
          event: mapCaptureEventDto(eventRow),
          artifact: artifactRow ? mapCaptureArtifactDto(artifactRow) : null,
          observation: observationDto,
          deduplicated: false,
          missing_seqs: missingSeqs,
          queued_job_id: queuedJobId,
        },
        201
      );
    }

    if (action === 'get_session') {
      const sessionId = zodParse(UuidSchema, body.session_id);
      const sessionRow = await findOneByVwId(
        srv.entities.FieldCaptureSession,
        sessionId,
        session.org_id
      );
      if (!sessionRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Field session "${sessionId}" not found`);
      }

      const siteId = String(sessionRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const eventRows = (
        await filterAllByQuery(srv.entities.CaptureEvent, {
          org_id: session.org_id,
          session_id: sessionId,
        })
      ).sort((a, b) => toNum(a.seq, 0) - toNum(b.seq, 0));

      const artifactRows = await filterAllByQuery(srv.entities.CaptureArtifact, {
        org_id: session.org_id,
        session_id: sessionId,
      });

      const obsRows = await filterAllByQuery(srv.entities.FieldObservation, {
        org_id: session.org_id,
        session_id: sessionId,
      });

      const hideFinancials = !canViewFinancials(session.role);
      const mappedEvents = eventRows.map((ev) => {
        const dto = mapCaptureEventDto(ev);
        if (hideFinancials && dto.payload) {
          return {
            ...dto,
            payload: scrubFinancialTerms(dto.payload) as Record<string, unknown>,
          };
        }
        return dto;
      });

      const missingSeqs = computeMissingSeqs(eventRows.map((ev) => toNum(ev.seq, 0)));
      return toJson({
        session: mapFieldSessionDto(sessionRow),
        events: mappedEvents,
        missing_seqs: missingSeqs,
        artifacts: artifactRows.map(mapCaptureArtifactDto),
        observations: obsRows.map(mapFieldObservationDto),
        capabilities: {
          can_capture: canCaptureEvidence(session.role),
          can_confirm: canConfirmEvidence(session.role),
          can_view_financials: !hideFinancials,
        },
      });
    }

    if (action === 'finalize_session') {
      if (!canCaptureEvidence(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot finalize field capture sessions`
        );
      }

      const sessionId = zodParse(UuidSchema, body.session_id);
      const sessionRow = await findOneByVwId(
        srv.entities.FieldCaptureSession,
        sessionId,
        session.org_id
      );
      if (!sessionRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Field session "${sessionId}" not found`);
      }

      const siteId = String(sessionRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const [obsRows, eventRows] = await Promise.all([
        filterAllByQuery(srv.entities.FieldObservation, {
          org_id: session.org_id,
          session_id: sessionId,
        }),
        filterAllByQuery(srv.entities.CaptureEvent, {
          org_id: session.org_id,
          session_id: sessionId,
        }),
      ]);
      const missingSeqs = computeMissingSeqs(eventRows.map((ev) => toNum(ev.seq, 0)));
      const pendingObservationCount = obsRows.filter(
        (o) =>
          o.status === 'proposed' ||
          o.status === 'needs_review' ||
          o.status === 'contradictory'
      ).length;

      let updatedRow = sessionRow;
      if (sessionRow.status !== 'finalized' && sessionRow.status !== 'closed') {
        const now = nowIso();
        updatedRow = await srv.entities.FieldCaptureSession.update(String(sessionRow.id), {
          status: 'finalized',
          device_ended_at:
            typeof body.device_ended_at === 'string' ? body.device_ended_at : now,
          server_ended_at: now,
          expected_version: toNum(sessionRow.expected_version, 1) + 1,
          updated_at: now,
        });
      }

      return toJson({
        session: mapFieldSessionDto(updatedRow),
        missing_seqs: missingSeqs,
        pending_observation_count: pendingObservationCount,
      });
    }

    if (action === 'confirm_observation') {
      if (!canConfirmEvidence(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot confirm field observations`
        );
      }

      const observationId = zodParse(UuidSchema, body.observation_id);
      const nestedPayload =
        body.payload && typeof body.payload === 'object'
          ? (body.payload as Record<string, unknown>)
          : {};
      const resolvedConfirmAction =
        body.confirm_action ?? nestedPayload.action ?? body.confirmAction;

      const parsed = zodParse(ConfirmFieldObservationRequestSchema, {
        ...nestedPayload,
        ...body,
        action: resolvedConfirmAction,
      });

      const obsRow = await findOneByVwId(
        srv.entities.FieldObservation,
        observationId,
        session.org_id
      );
      if (!obsRow) {
        throw new VeriWasteError(
          'VW_NOT_FOUND',
          `Field observation "${observationId}" not found`
        );
      }

      const siteId = String(obsRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      const siteTz =
        typeof siteRow?.timezone === 'string' ? siteRow.timezone : 'America/Los_Angeles';

      const now = nowIso();
      if (parsed.action === 'abstain' || parsed.action === 'cannot_determine') {
        const updatedObs = await conditionalUpdateVersioned(
          srv.entities.FieldObservation,
          String(obsRow.id),
          parsed.expected_version,
          {
            status: 'abstained',
            abstained: true,
            confirmed_by: session.user_id,
            confirmed_at: now,
            correction_reason: parsed.correction_reason ?? (parsed.action === 'cannot_determine' ? 'cannot_determine' : undefined),
          }
        );

        return toJson({
          observation: mapFieldObservationDto(updatedObs),
          published_entity_type: null,
          published_entity_id: null,
        });
      }

      const obsValue: Record<string, unknown> = {
        ...((obsRow.proposed_payload as Record<string, unknown> | undefined) ?? {}),
        ...((obsRow.proposed_value as Record<string, unknown> | undefined) ?? {}),
        ...(obsRow.raw_value !== undefined && obsRow.raw_value !== null
          ? { raw_value: obsRow.raw_value }
          : {}),
        ...(obsRow.raw_unit !== undefined && obsRow.raw_unit !== null
          ? { raw_unit: obsRow.raw_unit }
          : {}),
        ...(parsed.confirmed_payload ?? {}),
        ...(parsed.confirmed_value !== undefined ? { value: parsed.confirmed_value } : {}),
        ...(parsed.confirmed_unit !== undefined ? { unit: parsed.confirmed_unit } : {}),
      };

      const obsType = String(obsRow.observation_type ?? 'manual_measurement');
      const isWeightObs =
        obsType === 'scale_weight' ||
        obsType === 'weight_ticket' ||
        obsType === 'voice_note' ||
        obsType === 'scale_reading' ||
        obsType === 'weight_ticket_ocr' ||
        obsType === 'voice_weight' ||
        obsValue.weight !== undefined ||
        obsValue.net_weight !== undefined ||
        obsValue.net_kg !== undefined ||
        obsValue.weight_kg !== undefined ||
        (parsed.confirmed_value !== undefined && parsed.weight_kind !== undefined);

      let netKg: number | null = null;
      let rawWeightVal = 0;
      let rawUnitVal: 'kg' | 'lb' | 'ton' | 'short_ton' | 'metric_ton' = 'kg';
      if (isWeightObs) {
        const rawWeight = toNullableNum(
          parsed.confirmed_value ??
            obsValue.net_weight ??
            obsValue.weight ??
            obsValue.weight_kg ??
            obsValue.net_kg ??
            obsValue.raw_value ??
            obsRow.raw_value
        );
        const rawUnit =
          parsed.confirmed_unit ??
          obsValue.unit ??
          obsValue.weight_unit ??
          obsValue.raw_unit ??
          obsRow.raw_unit ??
          (obsValue.net_kg !== undefined || obsValue.weight_kg !== undefined ? 'kg' : null);

        if (rawWeight === null || rawWeight <= 0) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            'Weight observation requires positive numeric weight value'
          );
        }
        const normalizedUnit =
          typeof rawUnit === 'string' ? normalizeWeightUnitToken(rawUnit) : null;
        if (!normalizedUnit) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            'Weight observation requires explicit mass unit (kg, lb, ton, mt) — unitless numbers rejected'
          );
        }
        rawWeightVal = rawWeight;
        rawUnitVal = normalizedUnit;
        netKg = convertWeightToKgExact(rawWeight, normalizedUnit).normalized_kg;
      }

      const destType =
        typeof obsValue.destination_type === 'string'
          ? obsValue.destination_type
          : typeof obsValue.destination === 'string'
            ? obsValue.destination
            : null;
      const destEvidenceObjId =
        typeof body.destination_evidence_object_id === 'string'
          ? body.destination_evidence_object_id
          : typeof obsValue.destination_evidence_object_id === 'string'
            ? obsValue.destination_evidence_object_id
            : null;

      const explicitDestVerified = obsValue.destination_verified === true;
      const rawVerifiedDest =
        typeof obsValue.verified_destination === 'string' && obsValue.verified_destination.trim()
          ? obsValue.verified_destination.trim()
          : null;
      const rawVerifiedTreatment =
        typeof obsValue.verified_treatment === 'string' && obsValue.verified_treatment.trim()
          ? obsValue.verified_treatment.trim()
          : null;
      const rawVerifiedRef =
        typeof obsValue.destination_verified_ref === 'string' &&
        obsValue.destination_verified_ref.trim()
          ? obsValue.destination_verified_ref.trim()
          : null;

      const isDivertedDestination =
        destType === 'recycling' ||
        destType === 'compost' ||
        destType === 'anaerobic_digestion' ||
        destType === 'reuse' ||
        destType === 'transfer';

      if (
        (isDivertedDestination || explicitDestVerified || rawVerifiedDest !== null) &&
        !destEvidenceObjId
      ) {
        throw new VeriWasteError(
          'VW_EVIDENCE_REQUIRED',
          `Diverted or verified destination requires destination_evidence_object_id`,
          { reason_code: 'VW_DESTINATION_EVIDENCE_REQUIRED' }
        );
      }

      if (destEvidenceObjId) {
        await assertValidStoredObject(
          base44,
          session.org_id,
          destEvidenceObjId,
          siteId,
          'DestinationEvidence'
        );
      }

      const finalStatus = parsed.action === 'correct' ? 'corrected' : 'confirmed';
      let publishedEntityType: string | null = null;
      let publishedEntityId: string | null = null;

      const artRow = obsRow.artifact_id
        ? await findOneByVwId(
            srv.entities.CaptureArtifact,
            String(obsRow.artifact_id),
            session.org_id
          )
        : null;

      if (isWeightObs && netKg !== null) {
        const ticketId = newUuid();
        const stream = normalizeStream(obsValue.stream ?? obsValue.material_stream);
        const ticketDate = utcIsoToLocalCivilDate(now, siteTz);
        const ticketNo =
          typeof obsValue.ticket_number === 'string'
            ? obsValue.ticket_number
            : `FS-${ticketDate}-${ticketId.slice(0, 6)}`;
        const haulerName =
          typeof obsValue.hauler_name === 'string' && obsValue.hauler_name.trim()
            ? obsValue.hauler_name.trim()
            : String(siteRow?.vendor_name ?? 'Recology SF');
        const materialCode =
          stream === 'compost'
            ? 'ORGANIC_FOOD'
            : stream === 'recycling'
              ? 'MIXED_RECYCLING'
              : 'MSW';
        const exactRes = convertWeightToKgExact(rawWeightVal, rawUnitVal);
        const fingerprint = buildTransferDedupeFingerprint({
          site_id: siteId,
          transfer_date: ticketDate,
          material_code: materialCode,
          normalized_kg: exactRes.normalized_kg,
          ticket_number: ticketNo,
          hauler_name: haulerName,
        });

        const canVerifyDest =
          Boolean(destEvidenceObjId) && (rawVerifiedDest !== null || explicitDestVerified);
        const declaredDest =
          typeof obsValue.declared_destination === 'string' &&
          obsValue.declared_destination.trim()
            ? obsValue.declared_destination.trim()
            : typeof obsValue.destination_facility === 'string' &&
                obsValue.destination_facility.trim()
              ? obsValue.destination_facility.trim()
              : !canVerifyDest
                ? (rawVerifiedDest ?? destType)
                : destType;
        const effectiveVerifiedDest = canVerifyDest
          ? (rawVerifiedDest ?? declaredDest ?? null)
          : null;
        const effectiveVerifiedTreatment = canVerifyDest ? rawVerifiedTreatment : null;
        const ticketStatus = canVerifyDest ? 'verified' : 'pending_destination';

        const existingWt = await filterAllByQuery(srv.entities.WeightTicket, {
          org_id: session.org_id,
          site_id: siteId,
          dedupe_fingerprint: fingerprint,
        });
        if (existingWt[0]) {
          publishedEntityType = 'weight_tickets';
          publishedEntityId = toDtoId(existingWt[0]);
        } else {
          await srv.entities.WeightTicket.create(
            omitNullish({
              vw_id: ticketId,
              org_id: session.org_id,
              site_id: siteId,
              ticket_number: ticketNo,
              hauler_name: haulerName,
              material_code: materialCode,
              transfer_date: ticketDate,
              ticket_date: ticketDate,
              stream,
              raw_weight: rawWeightVal,
              raw_unit: rawUnitVal,
              normalized_kg: exactRes.normalized_kg,
              normalized_kg_exact: exactRes.normalized_kg_exact,
              allocation_method: 'measured',
              gross_kg: toNullableNum(obsValue.gross_kg) ?? undefined,
              tare_kg: toNullableNum(obsValue.tare_kg) ?? undefined,
              net_kg: exactRes.normalized_kg,
              scale_type: 'site_scale',
              source_object_id: artRow ? String(artRow.object_id) : undefined,
              source_session_id: obsRow.session_id ? String(obsRow.session_id) : undefined,
              source_observation_id: observationId,
              destination_facility: effectiveVerifiedDest ?? declaredDest ?? undefined,
              declared_destination: declaredDest ?? undefined,
              verified_destination: effectiveVerifiedDest ?? undefined,
              verified_treatment: effectiveVerifiedTreatment ?? undefined,
              destination_verified: canVerifyDest,
              destination_evidence_object_id: destEvidenceObjId ?? undefined,
              destination_verified_at: canVerifyDest ? now : undefined,
              destination_verified_ref: canVerifyDest ? (rawVerifiedRef ?? undefined) : undefined,
              ticket_status: ticketStatus,
              revision_number: 1,
              dedupe_fingerprint: fingerprint,
              expected_version: 1,
              created_at: now,
              updated_at: now,
            })
          );
          publishedEntityType = 'weight_tickets';
          publishedEntityId = ticketId;
        }
      } else if (artRow) {
        const evidenceId = newUuid();
        const stream = normalizeStream(obsValue.stream);
        const fullnessPct = toNullableNum(obsValue.fullness_pct ?? obsValue.fill_pct);
        const contamDetected = Boolean(
          obsValue.contamination_detected ?? obsValue.contaminated
        );
        const capturedDate = utcIsoToLocalCivilDate(
          String(artRow.captured_at ?? now),
          siteTz
        );
        const existingBins = await filterAllByQuery(srv.entities.BinPhotoEvidence, {
          org_id: session.org_id,
          object_id: String(artRow.object_id),
        });
        if (existingBins.length === 0) {
          const capturedAtUtc = String(artRow.captured_at ?? now);
          await srv.entities.BinPhotoEvidence.create(
            omitNullish({
              vw_id: evidenceId,
              org_id: session.org_id,
              site_id: siteId,
              object_id: String(artRow.object_id),
              sanitized_object_id: String(artRow.object_id),
              bin_id:
                typeof obsValue.bin_id === 'string'
                  ? obsValue.bin_id
                  : typeof obsValue.bin_label === 'string'
                    ? obsValue.bin_label
                    : 'FieldScan-Bin',
              bin_label:
                typeof obsValue.bin_label === 'string' ? obsValue.bin_label : 'FieldScan Bin',
              stream,
              phase: 'audit_sample',
              captured_at: capturedAtUtc,
              captured_at_utc: capturedAtUtc,
              captured_local_date: capturedDate,
              image_sha256: String(artRow.sha256 ?? ''),
              fullness_pct: fullnessPct ?? undefined,
              contamination_detected: contamDetected,
              overflow_detected: Boolean(
                obsValue.overflow_detected ?? (fullnessPct !== null && fullnessPct >= 95)
              ),
              quality_status:
                (artRow.quality_metrics as Record<string, unknown> | undefined)
                  ?.quality_status === 'ok'
                  ? 'ok'
                  : 'ok',
              proposed_labels: [],
              confirmed_labels: [],
              confirmation_status: 'confirmed',
              confirmed: true,
              confirmed_by: session.user_id,
              confirmed_at: now,
              expected_version: 1,
              created_at: now,
              updated_at: now,
            })
          );
          publishedEntityType = 'bin_photo_evidences';
          publishedEntityId = evidenceId;

          if (contamDetected) {
            const caId = newUuid();
            await srv.entities.CorrectiveAction.create(
              omitNullish({
                vw_id: caId,
                org_id: session.org_id,
                site_id: siteId,
                stream,
                issue_type: 'contamination',
                material_code: 'contaminant',
                instruction: `Contamination detected in ${stream} stream during FieldScan capture`,
                source_type: 'field_observation',
                source_id: observationId,
                source_observation_id: observationId,
                severity: 'high',
                status: 'open',
                title: `Contamination detected in ${stream} stream`,
                description:
                  typeof obsValue.contamination_notes === 'string'
                    ? obsValue.contamination_notes
                    : 'Confirmed contamination observed during FieldScan session',
                expected_version: 1,
                created_at: now,
                updated_at: now,
              })
            );
          }
        } else {
          publishedEntityType = 'bin_photo_evidences';
          publishedEntityId = toDtoId(existingBins[0]!);
        }
      }

      if (artRow) {
        await srv.entities.CaptureArtifact.update(String(artRow.id), {
          status: 'confirmed',
        });
      }

      const updatedObs = await conditionalUpdateVersioned(
        srv.entities.FieldObservation,
        String(obsRow.id),
        parsed.expected_version,
        omitNullish({
          status: finalStatus,
          raw_value: isWeightObs ? String(rawWeightVal) : obsRow.raw_value,
          raw_unit: isWeightObs ? rawUnitVal : obsRow.raw_unit,
          normalized_value:
            isWeightObs && netKg !== null
              ? convertWeightToKgExact(rawWeightVal, rawUnitVal).normalized_kg_exact
              : obsRow.normalized_value,
          normalized_unit: isWeightObs && netKg !== null ? 'kg' : obsRow.normalized_unit,
          confirmed_payload: obsValue,
          published_entity_type: publishedEntityType ?? undefined,
          published_entity_id: publishedEntityId ?? undefined,
          confirmed_by: session.user_id,
          confirmed_at: now,
          correction_reason: parsed.correction_reason ?? undefined,
        })
      );

      return toJson({
        observation: mapFieldObservationDto(updatedObs),
        published_entity_type: publishedEntityType,
        published_entity_id: publishedEntityId,
      });
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
