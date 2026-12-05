import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  extractDeclaredDestinationFromVoice,
  extractSpokenWeightFromTranscript,
  normalizeWeightUnitToken,
  parseScaleDisplayReading,
  validateMediaDurationMs,
} from '@veriwaste/adapters';
import {
  canCaptureEvidence,
  canConfirmEvidence,
  canViewFinancials,
  ConfirmFieldObservationRequestSchema,
  CreateFieldSessionRequestSchema,
  hasSiteAccess,
  IngestCaptureEventRequestSchema,
  UuidSchema,
  VeriWasteError,
  type CaptureArtifact,
  type FieldObservation,
  type FieldObservationSource,
  type FieldObservationStatus,
  type FieldObservationType,
  type WasteStream,
  type WeightKind,
} from '@veriwaste/contracts';
import {
  buildTransferDedupeFingerprint,
  convertWeightToKgExact,
  utcIsoToLocalCivilDate,
} from '@veriwaste/domain';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import type { ApiConfig } from '../config.js';
import { toNumber, withTenantTx } from '../db.js';
import {
  mapCaptureArtifactRow,
  mapCaptureEventRow,
  mapFieldObservationRow,
  mapFieldSessionRow,
} from '../mappers.js';
import { scrubFinancialTerms, scrubTraceMetadata } from '../scrub.js';

function computeMissingSeqs(seqs: readonly number[]): number[] {
  if (seqs.length === 0) return [];
  const present = new Set(seqs);
  const maxSeq = seqs[seqs.length - 1]!;
  const missing: number[] = [];
  for (let s = 1; s <= maxSeq; s += 1) {
    if (!present.has(s)) {
      missing.push(s);
    }
  }
  return missing;
}

function parseQrSiteId(qrPayload: string): string | null {
  const trimmed = qrPayload.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { site_id?: unknown };
      return typeof parsed.site_id === 'string' ? parsed.site_id : null;
    } catch {
      return null;
    }
  }
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    return trimmed.slice(0, colonIdx).trim();
  }
  return null;
}

function mapArtifactKindToObservationType(
  kind: CaptureArtifact['artifact_kind']
): { observation_type: FieldObservationType; field_name: string } {
  switch (kind) {
    case 'scale_display':
      return { observation_type: 'scale_weight', field_name: 'scale_weight' };
    case 'weight_ticket':
      return { observation_type: 'weight_ticket', field_name: 'weight_ticket' };
    case 'container':
      return { observation_type: 'container_contamination', field_name: 'container_inspection' };
    case 'audio':
      return { observation_type: 'voice_note', field_name: 'voice_note' };
    default:
      return { observation_type: 'manual_measurement', field_name: kind };
  }
}

export function registerFieldSessionRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig
): void {
  app.post('/api/v1/field-sessions', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canCaptureEvidence(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot create FieldScan capture sessions`
      );
    }

    const body = CreateFieldSessionRequestSchema.parse(request.body);
    if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    if (body.qr_payload) {
      const qrSiteId = parseQrSiteId(body.qr_payload);
      if (qrSiteId && qrSiteId !== body.site_id) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `QR payload site "${qrSiteId}" does not match selected site "${body.site_id}"`,
          { reason_code: 'QR_SITE_MISMATCH', qr_site_id: qrSiteId, site_id: body.site_id }
        );
      }
    }

    const result = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const siteRes = await client.query<{ id: string }>(
          'SELECT id FROM sites WHERE id = $1',
          [body.site_id]
        );
        if (siteRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
        }

        const existingRes = await client.query(
          `SELECT * FROM field_capture_sessions
           WHERE org_id = $1 AND operator_user_id = $2 AND client_session_key = $3
           LIMIT 1`,
          [session.org_id, session.user_id, body.client_session_key]
        );
        if (existingRes.rows[0]) {
          const existing = mapFieldSessionRow(existingRes.rows[0]);
          if (existing.site_id !== body.site_id) {
            throw new VeriWasteError(
              'VW_IDEMPOTENCY_CONFLICT',
              `client_session_key "${body.client_session_key}" already bound to site "${existing.site_id}"`
            );
          }
          return { status: 200 as const, session: existing };
        }

        const sessionId = randomUUID();
        const insRes = await client.query(
          `INSERT INTO field_capture_sessions (
             id, org_id, site_id, operator_user_id, bin_id, batch_ref,
             client_session_key, run_profile, app_surface, app_version,
             status, device_started_at, metadata
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', $11, $12)
           RETURNING *`,
          [
            sessionId,
            session.org_id,
            body.site_id,
            session.user_id,
            body.bin_id ?? null,
            body.batch_ref ?? null,
            body.client_session_key,
            config.canonicalRunProfile,
            body.app_surface ?? 'veriwaste_web',
            body.app_version ?? '1.0.0',
            body.device_started_at,
            JSON.stringify(body.metadata ?? {}),
          ]
        );

        return { status: 201 as const, session: mapFieldSessionRow(insRes.rows[0]!) };
      }
    );

    return reply.status(result.status).send(result.session);
  });

  app.post('/api/v1/field-sessions/:id/events', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canCaptureEvidence(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot ingest FieldScan capture events`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid field session id');
    }
    const fieldSessionId = idParsed.data;
    const body = IngestCaptureEventRequestSchema.parse(request.body);
    const traceId = request.traceId;

    const outcome = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const sessRes = await client.query(
          `SELECT * FROM field_capture_sessions WHERE id = $1 FOR UPDATE`,
          [fieldSessionId]
        );
        if (sessRes.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Field capture session "${fieldSessionId}" not found`
          );
        }
        const fieldSession = mapFieldSessionRow(sessRes.rows[0]!);
        if (!hasSiteAccess(session.role, session.site_ids, fieldSession.site_id)) {
          throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
        }

        // Idempotency check by (session_id, idempotency_key)
        const idemRes = await client.query(
          `SELECT * FROM capture_events
           WHERE session_id = $1 AND idempotency_key = $2
           LIMIT 1`,
          [fieldSessionId, body.idempotency_key]
        );
        if (idemRes.rows[0]) {
          const existingEvent = mapCaptureEventRow(idemRes.rows[0]);
          if (
            existingEvent.seq !== body.seq ||
            existingEvent.event_type !== body.event_type ||
            (body.payload_sha256 ?? null) !== existingEvent.payload_sha256
          ) {
            throw new VeriWasteError(
              'VW_IDEMPOTENCY_CONFLICT',
              `idempotency_key "${body.idempotency_key}" reused with conflicting event fields`
            );
          }

          const artRes = await client.query(
            `SELECT * FROM capture_artifacts WHERE event_id = $1 LIMIT 1`,
            [existingEvent.id]
          );
          const seqRes = await client.query<{ seq: number }>(
            `SELECT seq FROM capture_events WHERE session_id = $1 ORDER BY seq ASC`,
            [fieldSessionId]
          );
          const missingSeqs = computeMissingSeqs(seqRes.rows.map((r) => toNumber(r.seq, 0)));

          return {
            status: 200 as const,
            body: {
              event: existingEvent,
              artifact: artRes.rows[0] ? mapCaptureArtifactRow(artRes.rows[0]) : null,
              deduplicated: true,
              missing_seqs: missingSeqs,
              queued_job_id: null,
            },
          };
        }

        // Check seq collision
        const seqClash = await client.query<{ id: string }>(
          `SELECT id FROM capture_events WHERE session_id = $1 AND seq = $2 LIMIT 1`,
          [fieldSessionId, body.seq]
        );
        if (seqClash.rows.length > 0) {
          throw new VeriWasteError(
            'VW_IDEMPOTENCY_CONFLICT',
            `Sequence number ${body.seq} already exists in session "${fieldSessionId}"`
          );
        }

        if (body.artifact) {
          const objCheck = await client.query<{ id: string; status: string }>(
            `SELECT id, status FROM stored_objects
             WHERE id = $1 AND status IN ('committed', 'available', 'confirmed')`,
            [body.artifact.stored_object_id]
          );
          if (objCheck.rows.length === 0) {
            throw new VeriWasteError(
              'VW_NOT_FOUND',
              `Stored object "${body.artifact.stored_object_id}" not found or still staging`
            );
          }
          validateMediaDurationMs(
            body.artifact.duration_ms ?? null,
            config.maxFieldMediaDurationMs
          );
        }

        const serverReceivedAt = new Date();
        const deviceMs = Date.parse(body.device_timestamp_utc);
        const clockSkewMs = Number.isFinite(deviceMs)
          ? Math.trunc(deviceMs - serverReceivedAt.getTime())
          : 0;
        const clockSkewWarning = Math.abs(clockSkewMs) > config.clockSkewWarningMs;

        const eventId = randomUUID();
        const insEvRes = await client.query(
          `INSERT INTO capture_events (
             id, org_id, site_id, session_id, seq, idempotency_key,
             device_timestamp_utc, server_received_at, monotonic_offset_ms,
             clock_skew_ms, clock_skew_warning, source_mode, event_type,
             payload_sha256, state, payload
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'accepted', $15)
           RETURNING *`,
          [
            eventId,
            session.org_id,
            fieldSession.site_id,
            fieldSessionId,
            body.seq,
            body.idempotency_key,
            body.device_timestamp_utc,
            serverReceivedAt.toISOString(),
            body.monotonic_offset_ms,
            clockSkewMs,
            clockSkewWarning,
            body.source_mode,
            body.event_type,
            body.payload_sha256 ?? null,
            JSON.stringify(body.payload),
          ]
        );
        const eventDto = mapCaptureEventRow(insEvRes.rows[0]!);

        if (body.event_type === 'interrupted') {
          await client.query(
            `UPDATE field_capture_sessions SET status = 'interrupted', updated_at = now() WHERE id = $1`,
            [fieldSessionId]
          );
        } else if (body.event_type === 'resumed' && fieldSession.status === 'interrupted') {
          await client.query(
            `UPDATE field_capture_sessions SET status = 'active', updated_at = now() WHERE id = $1`,
            [fieldSessionId]
          );
        }

        const seqRes = await client.query<{ seq: number }>(
          `SELECT seq FROM capture_events WHERE session_id = $1 ORDER BY seq ASC`,
          [fieldSessionId]
        );
        const missingSeqs = computeMissingSeqs(seqRes.rows.map((r) => toNumber(r.seq, 0)));

        let artifactDto: CaptureArtifact | null = null;
        let observationDto: FieldObservation | null = null;
        let queuedJobId: string | null = null;

        if (body.artifact) {
          const artifactId = randomUUID();
          const insArtRes = await client.query(
            `INSERT INTO capture_artifacts (
               id, org_id, site_id, session_id, event_id, stored_object_id,
               derived_object_id, artifact_kind, source_origin, sha256, mime_type,
               byte_size, duration_ms, clip_offset_ms, quality_metrics, status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'available')
             RETURNING *`,
            [
              artifactId,
              session.org_id,
              fieldSession.site_id,
              fieldSessionId,
              eventId,
              body.artifact.stored_object_id,
              body.artifact.derived_object_id ?? null,
              body.artifact.artifact_kind,
              body.artifact.source_origin,
              body.artifact.sha256,
              body.artifact.mime_type,
              body.artifact.byte_size,
              body.artifact.duration_ms ?? null,
              body.artifact.clip_offset_ms ?? null,
              JSON.stringify(body.artifact.quality_metrics ?? {}),
            ]
          );
          artifactDto = mapCaptureArtifactRow(insArtRes.rows[0]!);

          const mappedKind = mapArtifactKindToObservationType(artifactDto.artifact_kind);
          const payloadObj = body.payload ?? {};
          const rawTextHint =
            typeof payloadObj.ocr_text === 'string'
              ? payloadObj.ocr_text
              : typeof payloadObj.text_hint === 'string'
                ? payloadObj.text_hint
                : typeof payloadObj.transcript === 'string'
                  ? payloadObj.transcript
                  : null;

          let rawValue: string | null =
            payloadObj.raw_value !== undefined && payloadObj.raw_value !== null
              ? String(payloadObj.raw_value)
              : null;
          let rawUnit: string | null =
            typeof payloadObj.raw_unit === 'string' && payloadObj.raw_unit.trim()
              ? payloadObj.raw_unit.trim()
              : null;
          let normalizedValue: string | null = null;
          let normalizedUnit: string | null = null;
          let weightKind: WeightKind | null =
            payloadObj.weight_kind === 'gross' ||
            payloadObj.weight_kind === 'tare' ||
            payloadObj.weight_kind === 'net'
              ? payloadObj.weight_kind
              : null;
          let obsStatus: FieldObservationStatus = 'proposed';

          if (
            (artifactDto.artifact_kind === 'scale_display' ||
              artifactDto.artifact_kind === 'weight_ticket') &&
            (rawTextHint || rawValue !== null)
          ) {
            const readingText =
              rawTextHint ?? `${rawValue ?? ''}${rawUnit ? ` ${rawUnit}` : ''}`.trim();
            const parsed = parseScaleDisplayReading({
              text: readingText,
              weight_kind: weightKind,
              scale_resolution:
                typeof payloadObj.scale_resolution === 'number'
                  ? payloadObj.scale_resolution
                  : null,
              source_ref: { event_id: eventId, artifact_id: artifactId },
            });
            if (parsed.raw_value !== null) rawValue = parsed.raw_value;
            if (parsed.raw_unit !== null) rawUnit = parsed.raw_unit;
            if (parsed.normalized_kg_exact !== null) {
              normalizedValue = parsed.normalized_kg_exact;
              normalizedUnit = 'kg';
            }
            if (parsed.weight_kind !== null) weightKind = parsed.weight_kind;
            obsStatus = parsed.status;
          } else if (artifactDto.artifact_kind === 'audio' && rawTextHint) {
            const voiceParsed = extractSpokenWeightFromTranscript(rawTextHint);
            const declaredDest = extractDeclaredDestinationFromVoice(rawTextHint);
            if (voiceParsed.value !== null) rawValue = String(voiceParsed.value);
            if (voiceParsed.unit !== null) rawUnit = voiceParsed.unit;
            if (voiceParsed.normalized_kg_exact !== null) {
              normalizedValue = voiceParsed.normalized_kg_exact;
              normalizedUnit = 'kg';
            }
            if (
              (voiceParsed.value !== null && voiceParsed.unit === null) ||
              (voiceParsed.value === null && !declaredDest)
            ) {
              obsStatus = 'needs_review';
            }
          }

          const proposedSource: FieldObservationSource =
            body.source_mode === 'audio_ptt'
              ? 'audio_asr'
              : body.source_mode === 'manual_entry'
                ? 'operator_manual'
                : 'deterministic_ocr';

          const obsId = randomUUID();
          const insObsRes = await client.query(
            `INSERT INTO field_observations (
               id, org_id, site_id, session_id, artifact_id, observation_type,
               field_name, raw_value, raw_unit, normalized_value, normalized_unit,
               weight_kind, exact_source_ref, proposed_payload, status,
               expected_version, proposed_by_source
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 1, $16)
             RETURNING *`,
            [
              obsId,
              session.org_id,
              fieldSession.site_id,
              fieldSessionId,
              artifactId,
              mappedKind.observation_type,
              typeof payloadObj.field_name === 'string' && payloadObj.field_name.trim()
                ? payloadObj.field_name.trim()
                : mappedKind.field_name,
              rawValue,
              rawUnit,
              normalizedValue,
              normalizedUnit,
              weightKind,
              JSON.stringify({
                session_id: fieldSessionId,
                event_id: eventId,
                artifact_id: artifactId,
                stored_object_id: body.artifact.stored_object_id,
                seq: body.seq,
              }),
              JSON.stringify(payloadObj),
              obsStatus,
              proposedSource,
            ]
          );
          observationDto = mapFieldObservationRow(insObsRes.rows[0]!);

          queuedJobId = randomUUID();
          await client.query(
            `INSERT INTO jobs (
               id, org_id, site_id, actor_user_id, actor_role, site_ids,
               job_type, aggregate_id, status, stage, payload, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, $6::uuid[], 'analyze_capture_artifact', $7, 'queued', 'queued', $8, $9)`,
            [
              queuedJobId,
              session.org_id,
              fieldSession.site_id,
              session.user_id,
              session.role,
              session.site_ids,
              artifactId,
              JSON.stringify({
                session_id: fieldSessionId,
                event_id: eventId,
                artifact_id: artifactId,
                observation_id: obsId,
                stored_object_id: body.artifact.stored_object_id,
                artifact_kind: body.artifact.artifact_kind,
                site_id: fieldSession.site_id,
                payload: payloadObj,
                trace_id: traceId,
              }),
              `analyze_artifact:${artifactId}`,
            ]
          );
        } else if (body.event_type === 'manual_recorded') {
          const payloadObj = body.payload ?? {};
          const rawValue =
            payloadObj.raw_value !== undefined && payloadObj.raw_value !== null
              ? String(payloadObj.raw_value)
              : null;
          const rawUnit =
            typeof payloadObj.raw_unit === 'string' && payloadObj.raw_unit.trim()
              ? payloadObj.raw_unit.trim()
              : null;
          let normalizedValue: string | null = null;
          let normalizedUnit: string | null = null;
          const normUnit = normalizeWeightUnitToken(rawUnit);
          if (rawValue !== null && normUnit && Number.isFinite(Number(rawValue)) && Number(rawValue) >= 0) {
            const exact = convertWeightToKgExact(Number(rawValue), normUnit);
            normalizedValue = exact.normalized_kg_exact;
            normalizedUnit = 'kg';
          }

          const obsStatus: FieldObservationStatus =
            rawValue !== null && rawUnit === null ? 'needs_review' : 'proposed';

          const obsId = randomUUID();
          const insObsRes = await client.query(
            `INSERT INTO field_observations (
               id, org_id, site_id, session_id, artifact_id, observation_type,
               field_name, raw_value, raw_unit, normalized_value, normalized_unit,
               weight_kind, exact_source_ref, proposed_payload, status,
               expected_version, proposed_by_source
             ) VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 1, 'operator_manual')
             RETURNING *`,
            [
              obsId,
              session.org_id,
              fieldSession.site_id,
              fieldSessionId,
              payloadObj.observation_type === 'scale_weight' ? 'scale_weight' : 'manual_measurement',
              typeof payloadObj.field_name === 'string' && payloadObj.field_name.trim()
                ? payloadObj.field_name.trim()
                : 'manual_measurement',
              rawValue,
              rawUnit,
              normalizedValue,
              normalizedUnit,
              payloadObj.weight_kind === 'gross' ||
              payloadObj.weight_kind === 'tare' ||
              payloadObj.weight_kind === 'net'
                ? payloadObj.weight_kind
                : null,
              JSON.stringify({ session_id: fieldSessionId, event_id: eventId, seq: body.seq }),
              JSON.stringify(payloadObj),
              obsStatus,
            ]
          );
          observationDto = mapFieldObservationRow(insObsRes.rows[0]!);
        }

        await client.query(
          `INSERT INTO agent_trace_logs (
             id, org_id, site_id, trace_id, span_id, job_id,
             actor_role, agent_name, tool_name, prompt_version, model_id, model_version,
             latency_ms, cost_usd, cost_is_estimated, decision, reason_code, metadata_scrubbed, is_replay
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'FieldCapture', 'field_sessions.ingest_event', '1.0.0', 'deterministic', '1.0', 0, 0, false, 'COMPLETE', $8, $9, false)`,
          [
            randomUUID(),
            session.org_id,
            fieldSession.site_id,
            traceId,
            randomUUID(),
            queuedJobId,
            session.role,
            clockSkewWarning ? 'CAPTURE_EVENT_CLOCK_SKEW_WARNING' : 'CAPTURE_EVENT_ACCEPTED',
            JSON.stringify(
              scrubTraceMetadata({
                session_id: fieldSessionId,
                event_id: eventId,
                seq: body.seq,
                event_type: body.event_type,
                clock_skew_ms: clockSkewMs,
                clock_skew_warning: clockSkewWarning,
                missing_seq_count: missingSeqs.length,
              })
            ),
          ]
        );

        return {
          status: 201 as const,
          body: {
            event: eventDto,
            artifact: artifactDto,
            ...(observationDto ? { observation: observationDto } : {}),
            deduplicated: false,
            missing_seqs: missingSeqs,
            queued_job_id: queuedJobId,
          },
        };
      }
    );

    return reply.status(outcome.status).send(outcome.body);
  });

  app.get('/api/v1/field-sessions/:id', async (request, reply) => {
    const session = requireAuthSession(request);
    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid field session id');
    }
    const fieldSessionId = idParsed.data;

    const detail = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const sessRes = await client.query(
          `SELECT * FROM field_capture_sessions WHERE id = $1`,
          [fieldSessionId]
        );
        if (sessRes.rows.length === 0) return null;
        const fieldSession = mapFieldSessionRow(sessRes.rows[0]!);
        if (!hasSiteAccess(session.role, session.site_ids, fieldSession.site_id)) {
          throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
        }

        const evRes = await client.query(
          `SELECT * FROM capture_events WHERE session_id = $1 ORDER BY seq ASC`,
          [fieldSessionId]
        );
        const artRes = await client.query(
          `SELECT * FROM capture_artifacts WHERE session_id = $1 ORDER BY created_at ASC`,
          [fieldSessionId]
        );
        const obsRes = await client.query(
          `SELECT * FROM field_observations WHERE session_id = $1 ORDER BY created_at ASC`,
          [fieldSessionId]
        );

        const events = evRes.rows.map((r) => mapCaptureEventRow(r));
        const missingSeqs = computeMissingSeqs(events.map((e) => e.seq));
        const observations = obsRes.rows.map((r) => mapFieldObservationRow(r));

        // Redact any financial terms from session metadata, events, and observations for non-financial roles (INT-12)
        const canSeeFinancials = canViewFinancials(session.role);
        const sanitizedSession = canSeeFinancials
          ? fieldSession
          : {
              ...fieldSession,
              metadata: scrubFinancialTerms(scrubTraceMetadata(fieldSession.metadata)),
            };
        const sanitizedEvents = canSeeFinancials
          ? events
          : events.map((ev) => ({
              ...ev,
              payload: scrubFinancialTerms(scrubTraceMetadata(ev.payload)),
            }));
        const sanitizedObservations = canSeeFinancials
          ? observations
          : observations.map((obs) => ({
              ...obs,
              proposed_payload: scrubFinancialTerms(scrubTraceMetadata(obs.proposed_payload)),
              confirmed_payload: obs.confirmed_payload
                ? scrubFinancialTerms(scrubTraceMetadata(obs.confirmed_payload))
                : null,
              prior_value: obs.prior_value
                ? scrubFinancialTerms(scrubTraceMetadata(obs.prior_value))
                : null,
            }));

        return {
          session: sanitizedSession,
          events: sanitizedEvents,
          missing_seqs: missingSeqs,
          artifacts: artRes.rows.map((r) => mapCaptureArtifactRow(r)),
          observations: sanitizedObservations,
          capabilities: {
            can_capture: canCaptureEvidence(session.role),
            can_confirm: canConfirmEvidence(session.role),
            can_view_financials: canSeeFinancials,
          },
        };
      }
    );

    if (!detail) {
      throw new VeriWasteError(
        'VW_NOT_FOUND',
        `Field capture session "${fieldSessionId}" not found`
      );
    }

    return reply.status(200).send(detail);
  });

  app.post('/api/v1/field-sessions/:id/finalize', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canCaptureEvidence(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot finalize FieldScan sessions`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid field session id');
    }
    const fieldSessionId = idParsed.data;
    const rawBody = (request.body ?? {}) as { device_ended_at?: string };

    const finalized = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const sessRes = await client.query(
          `SELECT * FROM field_capture_sessions WHERE id = $1 FOR UPDATE`,
          [fieldSessionId]
        );
        if (sessRes.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Field capture session "${fieldSessionId}" not found`
          );
        }
        let fieldSession = mapFieldSessionRow(sessRes.rows[0]!);
        if (!hasSiteAccess(session.role, session.site_ids, fieldSession.site_id)) {
          throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
        }

        if (fieldSession.status !== 'finalized') {
          const updRes = await client.query(
            `UPDATE field_capture_sessions
             SET status = 'finalized',
                 device_ended_at = COALESCE($2::timestamptz, now()),
                 server_ended_at = now(),
                 expected_version = expected_version + 1,
                 updated_at = now()
             WHERE id = $1
             RETURNING *`,
            [fieldSessionId, rawBody.device_ended_at ?? null]
          );
          fieldSession = mapFieldSessionRow(updRes.rows[0]!);
        }

        const seqRes = await client.query<{ seq: number }>(
          `SELECT seq FROM capture_events WHERE session_id = $1 ORDER BY seq ASC`,
          [fieldSessionId]
        );
        const missingSeqs = computeMissingSeqs(seqRes.rows.map((r) => toNumber(r.seq, 0)));

        const pendingRes = await client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM field_observations
           WHERE session_id = $1 AND status IN ('proposed', 'needs_review', 'contradictory')`,
          [fieldSessionId]
        );

        return {
          session: fieldSession,
          missing_seqs: missingSeqs,
          pending_observation_count: toNumber(pendingRes.rows[0]?.cnt, 0),
        };
      }
    );

    return reply.status(200).send(finalized);
  });

  app.post('/api/v1/field-observations/:id/confirm', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canConfirmEvidence(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot confirm field observations`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid field observation id');
    }
    const observationId = idParsed.data;
    const body = ConfirmFieldObservationRequestSchema.parse(request.body);

    const confirmed = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const curRes = await client.query(
          `SELECT * FROM field_observations WHERE id = $1 FOR UPDATE`,
          [observationId]
        );
        if (curRes.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Field observation "${observationId}" not found`
          );
        }
        const current = mapFieldObservationRow(curRes.rows[0]!);
        if (!hasSiteAccess(session.role, session.site_ids, current.site_id)) {
          throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
        }

        if (current.expected_version !== body.expected_version) {
          throw new VeriWasteError(
            'VW_VERSION_CONFLICT',
            `Field observation version conflict: expected ${current.expected_version}, got ${body.expected_version}`
          );
        }

        const nextStatus: FieldObservationStatus =
          body.action === 'confirm'
            ? 'confirmed'
            : body.action === 'correct'
              ? 'corrected'
              : 'abstained';

        const effectiveRawVal =
          body.confirmed_value !== undefined ? body.confirmed_value : current.raw_value;
        const effectiveRawUnit =
          body.confirmed_unit !== undefined ? body.confirmed_unit : current.raw_unit;
        const effectiveWeightKind =
          body.weight_kind !== undefined ? body.weight_kind : current.weight_kind;

        if (
          body.action === 'confirm' &&
          (current.observation_type === 'scale_weight' ||
            current.observation_type === 'weight_ticket') &&
          effectiveRawVal !== null &&
          !effectiveRawUnit
        ) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            'Cannot confirm weight observation without an explicit unit; supply confirmed_unit or correct/abstain'
          );
        }

        let normalizedVal = current.normalized_value;
        let normalizedUnit = current.normalized_unit;
        if (nextStatus !== 'abstained' && effectiveRawVal !== null && effectiveRawUnit) {
          const normUnit = normalizeWeightUnitToken(effectiveRawUnit);
          const numVal = Number(effectiveRawVal);
          if (normUnit && Number.isFinite(numVal) && numVal >= 0) {
            const exact = convertWeightToKgExact(numVal, normUnit);
            normalizedVal = exact.normalized_kg_exact;
            normalizedUnit = 'kg';
          }
        }

        const priorValue = {
          raw_value: current.raw_value,
          raw_unit: current.raw_unit,
          normalized_value: current.normalized_value,
          normalized_unit: current.normalized_unit,
          weight_kind: current.weight_kind,
          status: current.status,
          proposed_payload: current.proposed_payload,
        };

        const confirmedPayload: Record<string, unknown> = {
          ...(body.confirmed_payload ?? current.proposed_payload),
          action: body.action,
          ...(effectiveRawVal !== null ? { confirmed_value: effectiveRawVal } : {}),
          ...(effectiveRawUnit !== null ? { confirmed_unit: effectiveRawUnit } : {}),
          ...(normalizedVal !== null ? { normalized_kg_exact: normalizedVal } : {}),
        };

        let publishedEntityType = current.published_entity_type;
        let publishedEntityId = current.published_entity_id;

        if (
          (body.action === 'confirm' || body.action === 'correct') &&
          body.publish_domain_record !== false &&
          !publishedEntityId
        ) {
          if (
            (current.observation_type === 'container_contamination' ||
              current.observation_type === 'service_confirmation') &&
            current.artifact_id
          ) {
            const artRes = await client.query<{
              stored_object_id: string;
              sha256: string;
            }>(
              `SELECT stored_object_id, sha256 FROM capture_artifacts WHERE id = $1`,
              [current.artifact_id]
            );
            const art = artRes.rows[0];
            if (art) {
              const dupEv = await client.query<{ id: string }>(
                `SELECT id FROM bin_photo_evidence
                 WHERE org_id = $1 AND site_id = $2 AND image_sha256 = $3 LIMIT 1`,
                [session.org_id, current.site_id, art.sha256]
              );
              if (dupEv.rows[0]) {
                publishedEntityType = 'bin_photo_evidence';
                publishedEntityId = dupEv.rows[0].id;
              } else {
                const newEvId = randomUUID();
                const capturedAtUtc =
                  typeof confirmedPayload.captured_at_utc === 'string'
                    ? confirmedPayload.captured_at_utc
                    : new Date().toISOString();
                const streamVal: WasteStream =
                  confirmedPayload.stream === 'compost' ||
                  confirmedPayload.stream === 'recycling' ||
                  confirmedPayload.stream === 'trash'
                    ? confirmedPayload.stream
                    : 'unknown';
                const binId =
                  typeof confirmedPayload.bin_id === 'string' && confirmedPayload.bin_id.trim()
                    ? confirmedPayload.bin_id.trim()
                    : 'BIN-FIELDSCAN';
                const capturedLocalDate = utcIsoToLocalCivilDate(
                  capturedAtUtc,
                  session.org_timezone || 'America/Los_Angeles'
                );
                await client.query(
                  `INSERT INTO bin_photo_evidence (
                     id, org_id, site_id, bin_id, stream, captured_at_utc, captured_local_date,
                     phase, object_id, image_sha256, quality_status, fill_band,
                     proposed_labels, confirmed_labels, confirmation_status, expected_version,
                     confirmed_by, confirmed_at, session_id, source_mode
                   ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'audit_sample', $8, $9, 'ok', 'unknown', '[]'::jsonb, $10, $11, 1, $12, now(), $13, 'fieldscan')`,
                  [
                    newEvId,
                    session.org_id,
                    current.site_id,
                    binId,
                    streamVal,
                    capturedAtUtc,
                    capturedLocalDate,
                    art.stored_object_id,
                    art.sha256,
                    JSON.stringify(
                      Array.isArray(confirmedPayload.confirmed_labels)
                        ? confirmedPayload.confirmed_labels
                        : []
                    ),
                    nextStatus === 'corrected' ? 'corrected' : 'confirmed',
                    session.user_id,
                    current.session_id,
                  ]
                );
                publishedEntityType = 'bin_photo_evidence';
                publishedEntityId = newEvId;
              }
            }
          } else if (
            (current.observation_type === 'scale_weight' ||
              current.observation_type === 'weight_ticket') &&
            effectiveRawVal !== null &&
            effectiveRawUnit
          ) {
            const normUnit = normalizeWeightUnitToken(effectiveRawUnit);
            const numVal = Number(effectiveRawVal);
            if (normUnit && Number.isFinite(numVal) && numVal >= 0) {
              const exact = convertWeightToKgExact(numVal, normUnit);
              const transferDate =
                typeof confirmedPayload.transfer_date === 'string'
                  ? confirmedPayload.transfer_date
                  : new Date().toISOString().slice(0, 10);
              const ticketNumber =
                typeof confirmedPayload.ticket_number === 'string' &&
                confirmedPayload.ticket_number.trim()
                  ? confirmedPayload.ticket_number.trim()
                  : `FS-${current.id.slice(0, 8)}`;
              const haulerName =
                typeof confirmedPayload.hauler_name === 'string' &&
                confirmedPayload.hauler_name.trim()
                  ? confirmedPayload.hauler_name.trim()
                  : 'FieldScan Capture';
              const haulerAccount =
                typeof confirmedPayload.hauler_account_number === 'string'
                  ? confirmedPayload.hauler_account_number
                  : null;
              const materialCode =
                typeof confirmedPayload.material_code === 'string' &&
                confirmedPayload.material_code.trim()
                  ? confirmedPayload.material_code.trim()
                  : 'MIXED_RECYCLING';
              const streamVal: WasteStream =
                confirmedPayload.stream === 'compost' ||
                confirmedPayload.stream === 'recycling' ||
                confirmedPayload.stream === 'trash'
                  ? confirmedPayload.stream
                  : 'recycling';

              const fingerprint = buildTransferDedupeFingerprint({
                site_id: current.site_id,
                transfer_date: transferDate,
                material_code: materialCode,
                normalized_kg: exact.normalized_kg,
                manifest_ref:
                  typeof confirmedPayload.manifest_ref === 'string'
                    ? confirmedPayload.manifest_ref
                    : null,
                ticket_number: ticketNumber,
                hauler_name: haulerName,
                hauler_account_number: haulerAccount,
              });

                const declaredDest =
                  typeof confirmedPayload.declared_destination === 'string' &&
                  confirmedPayload.declared_destination.trim()
                    ? confirmedPayload.declared_destination.trim()
                    : null;
                const rawVerifiedDest =
                  typeof confirmedPayload.verified_destination === 'string' &&
                  confirmedPayload.verified_destination.trim()
                    ? confirmedPayload.verified_destination.trim()
                    : null;
                const rawVerifiedTreatment =
                  typeof confirmedPayload.verified_treatment === 'string' &&
                  confirmedPayload.verified_treatment.trim()
                    ? confirmedPayload.verified_treatment.trim()
                    : null;
                const rawVerifiedRef =
                  typeof confirmedPayload.destination_verified_ref === 'string' &&
                  confirmedPayload.destination_verified_ref.trim()
                    ? confirmedPayload.destination_verified_ref.trim()
                    : null;
                const explicitDestVerified = confirmedPayload.destination_verified === true;
                const rawDestEvidenceId =
                  typeof confirmedPayload.destination_evidence_object_id === 'string' &&
                  confirmedPayload.destination_evidence_object_id.trim()
                    ? confirmedPayload.destination_evidence_object_id.trim()
                    : null;

                let validDestEvidenceId: string | null = null;
                if (rawDestEvidenceId !== null) {
                  const parsedEvId = UuidSchema.safeParse(rawDestEvidenceId);
                  if (!parsedEvId.success) {
                    throw new VeriWasteError(
                      'VW_VALIDATION_ERROR',
                      'Invalid destination_evidence_object_id'
                    );
                  }
                  const objRes = await client.query<{
                    id: string;
                    site_id: string | null;
                    status: string;
                  }>(`SELECT id, site_id, status FROM stored_objects WHERE id = $1`, [
                    parsedEvId.data,
                  ]);
                  if (objRes.rows.length === 0) {
                    throw new VeriWasteError(
                      'VW_NOT_FOUND',
                      `Destination evidence object "${parsedEvId.data}" not found`
                    );
                  }
                  const evObj = objRes.rows[0]!;
                  if (!['committed', 'available', 'confirmed'].includes(evObj.status)) {
                    throw new VeriWasteError(
                      'VW_NOT_FOUND',
                      `Destination evidence object "${parsedEvId.data}" is not available (status=${evObj.status})`
                    );
                  }
                  if (evObj.site_id !== null && evObj.site_id !== current.site_id) {
                    throw new VeriWasteError(
                      'VW_FORBIDDEN',
                      `Destination evidence object "${parsedEvId.data}" belongs to a different site`
                    );
                  }
                  validDestEvidenceId = parsedEvId.data;
                } else if (explicitDestVerified) {
                  throw new VeriWasteError(
                    'VW_EVIDENCE_REQUIRED',
                    'destination_evidence_object_id is required when destination_verified is true'
                  );
                }

                const existingWt = await client.query<{ id: string }>(
                  `SELECT id FROM weight_tickets
                   WHERE org_id = $1 AND site_id = $2 AND dedupe_fingerprint = $3 LIMIT 1`,
                  [session.org_id, current.site_id, fingerprint]
                );
                if (existingWt.rows[0]) {
                  publishedEntityType = 'weight_tickets';
                  publishedEntityId = existingWt.rows[0].id;
                } else {
                  const newWtId = randomUUID();
                  const canVerifyDest =
                    validDestEvidenceId !== null &&
                    (rawVerifiedDest !== null || explicitDestVerified);
                  const effectiveDeclaredDest = canVerifyDest
                    ? declaredDest
                    : (declaredDest ?? rawVerifiedDest);
                  const effectiveVerifiedDest = canVerifyDest
                    ? (rawVerifiedDest ?? declaredDest ?? null)
                    : null;
                  const effectiveVerifiedTreatment = canVerifyDest ? rawVerifiedTreatment : null;
                  const ticketStatus = canVerifyDest ? 'verified' : 'pending_destination';

                  await client.query(
                    `INSERT INTO weight_tickets (
                       id, org_id, site_id, ticket_number, hauler_name, material_code, stream,
                       raw_weight, raw_unit, normalized_kg, normalized_kg_exact,
                       destination_facility, destination_verified, declared_destination,
                       verified_destination, verified_treatment,
                       destination_evidence_object_id, destination_verified_at, destination_verified_ref,
                       ticket_status, hauler_account_number, source_session_id, source_observation_id,
                       allocation_method, transfer_date, dedupe_fingerprint, revision_number
                     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, 'measured', $24, $25, 1)`,
                    [
                      newWtId,
                      session.org_id,
                      current.site_id,
                      ticketNumber,
                      haulerName,
                      materialCode,
                      streamVal,
                      numVal,
                      normUnit,
                      exact.normalized_kg,
                      exact.normalized_kg_exact,
                      effectiveVerifiedDest ?? effectiveDeclaredDest ?? null,
                      canVerifyDest,
                      effectiveDeclaredDest,
                      effectiveVerifiedDest,
                      effectiveVerifiedTreatment,
                      validDestEvidenceId,
                      canVerifyDest ? new Date().toISOString() : null,
                      canVerifyDest ? rawVerifiedRef : null,
                      ticketStatus,
                      haulerAccount,
                      current.session_id,
                      current.id,
                      transferDate,
                      fingerprint,
                    ]
                  );

                  await client.query(
                    `INSERT INTO weight_ticket_revisions (
                       id, org_id, ticket_id, revision_number, prior_values, new_values, reason, changed_by
                     ) VALUES ($1, $2, $3, 1, '{}'::jsonb, $4, $5, $6)`,
                    [
                      randomUUID(),
                      session.org_id,
                      newWtId,
                      JSON.stringify({
                        raw_weight: numVal,
                        raw_unit: normUnit,
                        normalized_kg_exact: exact.normalized_kg_exact,
                        declared_destination: effectiveDeclaredDest,
                        verified_destination: effectiveVerifiedDest,
                        destination_verified: canVerifyDest,
                        destination_evidence_object_id: validDestEvidenceId,
                        ticket_status: ticketStatus,
                      }),
                      `Published from confirmed field observation ${current.id}`,
                      session.user_id,
                    ]
                  );

                  publishedEntityType = 'weight_tickets';
                  publishedEntityId = newWtId;
                }
            }
          }
        }

        const updRes = await client.query(
          `UPDATE field_observations
           SET raw_value = $2,
               raw_unit = $3,
               normalized_value = $4,
               normalized_unit = $5,
               weight_kind = $6,
               confirmed_payload = $7,
               status = $8,
               prior_value = $9,
               correction_reason = $10,
               expected_version = expected_version + 1,
               confirmed_by = $11,
               confirmed_at = now(),
               published_entity_type = $12,
               published_entity_id = $13,
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [
            current.id,
            effectiveRawVal,
            effectiveRawUnit,
            normalizedVal,
            normalizedUnit,
            effectiveWeightKind,
            JSON.stringify(confirmedPayload),
            nextStatus,
            JSON.stringify(priorValue),
            body.correction_reason ?? current.correction_reason,
            session.user_id,
            publishedEntityType,
            publishedEntityId,
          ]
        );

        if (current.artifact_id && nextStatus !== 'abstained') {
          await client.query(
            `UPDATE capture_artifacts SET status = 'confirmed' WHERE id = $1`,
            [current.artifact_id]
          );
        }

        // Auto-open idempotent corrective action when confirming prohibited-material visual observation (F4)
        if (nextStatus === 'confirmed' || nextStatus === 'corrected') {
          const PROHIBITED_RE = /glass_in_compost|e_?waste|hazmat|contam|prohibited/i;
          let matchedProhibitedCode: string | null = null;

          const candidateArrays = [confirmedPayload.confirmed_labels, confirmedPayload.labels];
          for (const arr of candidateArrays) {
            if (!Array.isArray(arr)) continue;
            for (const item of arr) {
              if (typeof item === 'string' && PROHIBITED_RE.test(item)) {
                matchedProhibitedCode = item;
                break;
              }
              if (item && typeof item === 'object') {
                const rec = item as Record<string, unknown>;
                const codeStr =
                  typeof rec.material_code === 'string'
                    ? rec.material_code
                    : typeof rec.code === 'string'
                      ? rec.code
                      : '';
                const labelStr = typeof rec.label === 'string' ? rec.label : '';
                const catStr = typeof rec.category === 'string' ? rec.category.toLowerCase() : '';
                if (
                  catStr === 'prohibited' ||
                  catStr === 'contaminant' ||
                  PROHIBITED_RE.test(codeStr) ||
                  PROHIBITED_RE.test(labelStr)
                ) {
                  matchedProhibitedCode = codeStr || labelStr || 'PROHIBITED_MATERIAL';
                  break;
                }
              }
            }
            if (matchedProhibitedCode) break;
          }

          if (!matchedProhibitedCode) {
            const scalarCandidates = [
              confirmedPayload.material_code,
              confirmedPayload.label,
              confirmedPayload.issue_type,
              confirmedPayload.contamination_type,
              confirmedPayload.prohibited_material,
              confirmedPayload.category,
              effectiveRawVal,
            ];
            for (const val of scalarCandidates) {
              if (typeof val === 'string' && PROHIBITED_RE.test(val)) {
                matchedProhibitedCode = val;
                break;
              }
            }
          }

          if (matchedProhibitedCode) {
            const sourceEvId =
              publishedEntityType === 'bin_photo_evidence' ? publishedEntityId : null;
            const existingCa = await client.query<{ id: string }>(
              `SELECT id FROM corrective_actions
               WHERE org_id = $1
                 AND (source_observation_id = $2 OR ($3::uuid IS NOT NULL AND source_evidence_id = $3::uuid))
               LIMIT 1`,
              [session.org_id, current.id, sourceEvId]
            );
            if (existingCa.rows.length === 0) {
              const streamVal: WasteStream =
                confirmedPayload.stream === 'compost' ||
                confirmedPayload.stream === 'recycling' ||
                confirmedPayload.stream === 'trash'
                  ? confirmedPayload.stream
                  : /glass_in_compost/i.test(matchedProhibitedCode)
                    ? 'compost'
                    : 'unknown';
              await client.query(
                `INSERT INTO corrective_actions (
                   id, org_id, site_id, stream, issue_type, material_code,
                   instruction, status, source_evidence_id, source_observation_id
                 ) VALUES ($1, $2, $3, $4, 'contamination', $5, $6, 'open', $7, $8)`,
                [
                  randomUUID(),
                  session.org_id,
                  current.site_id,
                  streamVal,
                  matchedProhibitedCode,
                  `Remove prohibited/contamination material (${matchedProhibitedCode}) detected in confirmed field observation ${current.id}`,
                  sourceEvId,
                  current.id,
                ]
              );
            }
          }
        }

        const updatedObs = mapFieldObservationRow(updRes.rows[0]!);
        return {
          observation: updatedObs,
          published_entity_type: updatedObs.published_entity_type,
          published_entity_id: updatedObs.published_entity_id,
        };
      }
    );

    return reply.status(200).send(confirmed);
  });
}
