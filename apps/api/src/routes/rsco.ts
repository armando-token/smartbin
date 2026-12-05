import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { checkScaleTicketBalance } from '@veriwaste/adapters';
import {
  canEditRsco,
  CloseCorrectiveActionRequestSchema,
  CreateCorrectiveActionRequestSchema,
  CreateRscoMeasuredSampleRequestSchema,
  CreateRscopPlanRequestSchema,
  CreateWeightTicketRequestSchema,
  hasSiteAccess,
  UuidSchema,
  VerifyTicketDestinationRequestSchema,
  VeriWasteError,
} from '@veriwaste/contracts';
import {
  buildRscoStreamObservationsFromEvidence,
  buildTransferDedupeFingerprint,
  computeWeeklyCy,
  convertWeightToKgExact,
  evaluateMeasuredSample,
  evaluateRscoAccount,
} from '@veriwaste/domain';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import { withTenantTx } from '../db.js';
import {
  mapBinPhotoEvidenceRow,
  mapCorrectiveActionRow,
  mapReportExportRow,
  mapRscoMeasuredSampleRow,
  mapRscopPlanRow,
  mapSiteRow,
  mapWeightTicketRow,
} from '../mappers.js';

async function assertValidStoredObject(
  client: PoolClient,
  objectId: string,
  siteId: string,
  label: string
): Promise<void> {
  const objRes = await client.query<{ id: string; site_id: string | null; status: string }>(
    `SELECT id, site_id, status FROM stored_objects WHERE id = $1`,
    [objectId]
  );
  if (objRes.rows.length === 0) {
    throw new VeriWasteError('VW_NOT_FOUND', `${label} "${objectId}" not found`);
  }
  const obj = objRes.rows[0]!;
  if (!['committed', 'available', 'confirmed'].includes(obj.status)) {
    throw new VeriWasteError(
      'VW_NOT_FOUND',
      `${label} "${objectId}" is not available (status=${obj.status})`
    );
  }
  if (obj.site_id !== null && obj.site_id !== siteId) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      `${label} "${objectId}" belongs to a different site`
    );
  }
}

export function registerRscoRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/rsco/:siteId', async (request, reply) => {
    const session = requireAuthSession(request);
    const params = request.params as { siteId?: string };
    const idParsed = UuidSchema.safeParse(params.siteId);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid siteId');
    }
    const siteId = idParsed.data;

    if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    const summary = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const siteRes = await client.query(`SELECT * FROM sites WHERE id = $1`, [siteId]);
        if (siteRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
        }
        const site = mapSiteRow(siteRes.rows[0]!);

        const evRes = await client.query(
          `SELECT * FROM bin_photo_evidence WHERE site_id = $1 ORDER BY captured_at_utc DESC`,
          [siteId]
        );
        const sampleRes = await client.query(
          `SELECT * FROM rsco_measured_samples WHERE site_id = $1 ORDER BY created_at DESC`,
          [siteId]
        );
        const wtRes = await client.query(
          `SELECT * FROM weight_tickets WHERE site_id = $1 ORDER BY transfer_date DESC, created_at DESC`,
          [siteId]
        );
        const caRes = await client.query(
          `SELECT * FROM corrective_actions WHERE site_id = $1 ORDER BY created_at DESC`,
          [siteId]
        );
        const rpRes = await client.query(
          `SELECT * FROM rscop_plans WHERE site_id = $1 ORDER BY period_end DESC`,
          [siteId]
        );
        const repRes = await client.query(
          `SELECT * FROM report_exports WHERE site_id = $1 ORDER BY created_at DESC`,
          [siteId]
        );

        const evidence = evRes.rows.map((r) => mapBinPhotoEvidenceRow(r));
        const measuredSamples = sampleRes.rows.map((r) => mapRscoMeasuredSampleRow(r));
        const weightTickets = wtRes.rows.map((r) => mapWeightTicketRow(r));
        const correctiveActions = caRes.rows.map((r) => mapCorrectiveActionRow(r));
        const rscopPlans = rpRes.rows.map((r) => mapRscopPlanRow(r));
        const reports = repRes.rows.map((r) => mapReportExportRow(r));

        const weekly = computeWeeklyCy(site.bins_config, false);

        // DEF-03: Never invent 15% or 0% from photo labels; populate percentages ONLY from rsco_measured_samples
        const streamObservations = buildRscoStreamObservationsFromEvidence({
          photos: evidence,
          measured_samples: measuredSamples,
        });

        const assessment = evaluateRscoAccount({
          site_id: site.id,
          has_compactor: site.has_compactor,
          uncompacted_weekly_cy: weekly.total_weekly_cy,
          service_data_complete: !weekly.has_zero_or_null_volume,
          audit_level: rscopPlans.some((p) => p.status === 'signed')
            ? 'self_assessment'
            : 'observation',
          stream_observations: streamObservations,
        });

        return {
          assessment,
          corrective_actions: correctiveActions,
          rscop_plans: rscopPlans,
          weight_tickets: weightTickets,
          evidence,
          reports,
          measured_samples: measuredSamples,
        };
      }
    );

    return reply.status(200).send(summary);
  });

  app.post('/api/v1/rsco/:siteId/samples', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canEditRsco(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot record RSCO measured samples`
      );
    }

    const params = request.params as { siteId?: string };
    const idParsed = UuidSchema.safeParse(params.siteId);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid siteId');
    }
    const siteId = idParsed.data;
    if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    const body = CreateRscoMeasuredSampleRequestSchema.parse(request.body);
    if (body.period_end < body.period_start) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `period_end (${body.period_end}) cannot precede period_start (${body.period_start})`
      );
    }

    const sampleEval = evaluateMeasuredSample({
      site_id: siteId,
      stream: body.stream,
      period_start: body.period_start,
      period_end: body.period_end,
      sample_method: body.sample_method,
      sample_unit: body.sample_unit,
      measured_numerator: body.measured_numerator,
      measured_denominator: body.measured_denominator,
      audit_level: body.audit_level,
      artifact_id: body.artifact_id ?? null,
    });

    const created = await withTenantTx(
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
          [siteId]
        );
        if (siteRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
        }

        if (body.artifact_id) {
          const artRes = await client.query<{ id: string }>(
            'SELECT id FROM capture_artifacts WHERE id = $1 AND site_id = $2',
            [body.artifact_id, siteId]
          );
          if (artRes.rows.length === 0) {
            throw new VeriWasteError(
              'VW_NOT_FOUND',
              `Capture artifact "${body.artifact_id}" not found for site`
            );
          }
        }

        const sampleId = randomUUID();
        const insRes = await client.query(
          `INSERT INTO rsco_measured_samples (
             id, org_id, site_id, stream, period_start, period_end,
             sample_method, sample_unit, measured_numerator, measured_denominator,
             observed_contamination_pct, audit_level, artifact_id, recorded_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           RETURNING *`,
          [
            sampleId,
            session.org_id,
            siteId,
            body.stream,
            body.period_start,
            body.period_end,
            sampleEval.sample_method,
            sampleEval.sample_unit,
            body.measured_numerator,
            body.measured_denominator,
            sampleEval.observed_contamination_pct,
            sampleEval.audit_level_recorded,
            body.artifact_id ?? null,
            session.user_id,
          ]
        );

        return {
          sample: mapRscoMeasuredSampleRow(insRes.rows[0]!),
          evaluation: { ...sampleEval, sample_id: sampleId },
        };
      }
    );

    return reply.status(201).send(created);
  });

  app.post('/api/v1/weight-tickets', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canEditRsco(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot record weight tickets`
      );
    }

    const body = CreateWeightTicketRequestSchema.parse(request.body);
    if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    const exact = convertWeightToKgExact(body.raw_weight, body.raw_unit);
    let computedStatus = body.ticket_status;

    if (
      body.gross_weight !== undefined &&
      body.gross_weight !== null &&
      body.tare_weight !== undefined &&
      body.tare_weight !== null
    ) {
      const balance = checkScaleTicketBalance({
        gross: body.gross_weight,
        tare: body.tare_weight,
        net: body.net_weight ?? body.raw_weight,
        unit: body.raw_unit,
        scale_resolution: body.scale_resolution ?? null,
      });
      if (!balance.valid && balance.status === 'contradictory') {
        computedStatus = 'contradictory';
      }
    }

    const wantsVerified =
      body.destination_verified === true ||
      Boolean(body.verified_destination?.trim()) ||
      body.ticket_status === 'verified';
    if (wantsVerified && !body.destination_evidence_object_id) {
      throw new VeriWasteError(
        'VW_EVIDENCE_REQUIRED',
        'destination_evidence_object_id is required when creating a verified weight ticket'
      );
    }

    const verifiedDest = wantsVerified
      ? (body.verified_destination?.trim() || body.destination_facility || null)
      : null;
    const declaredDest =
      body.declared_destination ??
      (!wantsVerified ? (body.destination_facility ?? null) : null);
    const effectiveDestFacility =
      body.destination_facility ?? verifiedDest ?? declaredDest ?? null;
    const isVerified = wantsVerified;
    const ticketStatus =
      computedStatus ??
      (isVerified ? 'verified' : declaredDest ? 'pending_destination' : 'draft');

    const fingerprint = buildTransferDedupeFingerprint({
      site_id: body.site_id,
      transfer_date: body.transfer_date,
      material_code: body.material_code,
      normalized_kg: exact.normalized_kg,
      manifest_ref: body.manifest_ref ?? null,
      ticket_number: body.ticket_number,
      hauler_name: body.hauler_name,
      hauler_account_number: body.hauler_account_number ?? null,
    });

    const outcome = await withTenantTx(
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

        if (body.object_id) {
          await assertValidStoredObject(client, body.object_id, body.site_id, 'Object');
        }

        if (body.destination_evidence_object_id) {
          await assertValidStoredObject(
            client,
            body.destination_evidence_object_id,
            body.site_id,
            'Destination evidence object'
          );
        }

        // E14 deduplication: identical transfer fingerprint returns existing record without double-counting
        const existingRes = await client.query(
          `SELECT * FROM weight_tickets
           WHERE org_id = $1 AND site_id = $2 AND dedupe_fingerprint = $3
           LIMIT 1`,
          [session.org_id, body.site_id, fingerprint]
        );
        if (existingRes.rows[0]) {
          return {
            status: 200,
            ticket: mapWeightTicketRow(existingRes.rows[0]),
          };
        }

        const ticketId = randomUUID();
        const insRes = await client.query(
          `INSERT INTO weight_tickets (
             id, org_id, site_id, ticket_number, hauler_name, material_code, stream,
             raw_weight, raw_unit, normalized_kg, normalized_kg_exact,
             destination_facility, destination_verified, declared_destination,
             verified_destination, verified_treatment, destination_evidence_object_id,
             destination_verified_at, destination_verified_ref,
             gross_weight, tare_weight, net_weight, scale_resolution,
             ticket_status, hauler_account_number, batch_id,
             source_session_id, source_observation_id, revision_number,
             allocation_method, transfer_date, manifest_ref, object_id, dedupe_fingerprint
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7,
             $8, $9, $10, $11,
             $12, $13, $14,
             $15, $16, $17,
             $18, $19,
             $20, $21, $22, $23,
             $24, $25, $26,
             $27, $28, 1,
             $29, $30, $31, $32, $33
           )
           RETURNING *`,
          [
            ticketId,
            session.org_id,
            body.site_id,
            body.ticket_number,
            body.hauler_name,
            body.material_code,
            body.stream,
            body.raw_weight,
            body.raw_unit,
            exact.normalized_kg,
            exact.normalized_kg_exact,
            effectiveDestFacility,
            isVerified,
            declaredDest,
            verifiedDest,
            body.verified_treatment ?? null,
            body.destination_evidence_object_id ?? null,
            isVerified ? new Date().toISOString() : null,
            body.destination_verified_ref ?? null,
            body.gross_weight ?? null,
            body.tare_weight ?? null,
            body.net_weight ?? null,
            body.scale_resolution ?? null,
            ticketStatus,
            body.hauler_account_number ?? null,
            body.batch_id ?? null,
            body.source_session_id ?? null,
            body.source_observation_id ?? null,
            body.allocation_method,
            body.transfer_date,
            body.manifest_ref ?? null,
            body.object_id ?? null,
            fingerprint,
          ]
        );

        await client.query(
          `INSERT INTO weight_ticket_revisions (
             id, org_id, ticket_id, revision_number, prior_values, new_values, reason, changed_by
           ) VALUES ($1, $2, $3, 1, '{}'::jsonb, $4, 'Initial weight ticket creation', $5)`,
          [
            randomUUID(),
            session.org_id,
            ticketId,
            JSON.stringify({
              raw_weight: body.raw_weight,
              raw_unit: body.raw_unit,
              normalized_kg_exact: exact.normalized_kg_exact,
              declared_destination: declaredDest,
              verified_destination: verifiedDest,
              verified_treatment: body.verified_treatment ?? null,
              ticket_status: ticketStatus,
            }),
            session.user_id,
          ]
        );

        return {
          status: 201,
          ticket: mapWeightTicketRow(insRes.rows[0]!),
        };
      }
    );

    return reply.status(outcome.status).send(outcome.ticket);
  });

  app.post('/api/v1/weight-tickets/:id/verify-destination', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canEditRsco(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot verify weight ticket destinations`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid weight ticket id');
    }
    const ticketId = idParsed.data;
    const body = VerifyTicketDestinationRequestSchema.parse(request.body);

    const updated = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const curRes = await client.query(
          `SELECT * FROM weight_tickets WHERE id = $1 FOR UPDATE`,
          [ticketId]
        );
        if (curRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Weight ticket "${ticketId}" not found`);
        }
        const current = mapWeightTicketRow(curRes.rows[0]!);
        if (!hasSiteAccess(session.role, session.site_ids, current.site_id)) {
          throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
        }

        const verifiedObjId =
          body.destination_evidence_object_id ?? current.destination_evidence_object_id ?? null;
        if (!verifiedObjId) {
          throw new VeriWasteError(
            'VW_EVIDENCE_REQUIRED',
            'destination_evidence_object_id is required to verify weight ticket destination'
          );
        }
        await assertValidStoredObject(
          client,
          verifiedObjId,
          current.site_id,
          'Destination evidence object'
        );

        const nextRev = (current.revision_number ?? 1) + 1;
        const priorValues = {
          destination_facility: current.destination_facility,
          destination_verified: current.destination_verified,
          declared_destination: current.declared_destination ?? null,
          verified_destination: current.verified_destination ?? null,
          verified_treatment: current.verified_treatment ?? null,
          destination_evidence_object_id: current.destination_evidence_object_id ?? null,
          requires_destination_evidence_review: Boolean(
            current.requires_destination_evidence_review
          ),
          ticket_status: current.ticket_status ?? 'draft',
        };
        const newValues = {
          destination_facility: body.verified_destination,
          destination_verified: true,
          verified_destination: body.verified_destination,
          verified_treatment:
            body.verified_treatment !== undefined
              ? body.verified_treatment
              : (current.verified_treatment ?? null),
          destination_evidence_object_id: verifiedObjId,
          requires_destination_evidence_review: false,
          destination_verified_ref:
            body.destination_verified_ref ?? current.destination_verified_ref ?? null,
          ticket_status: 'verified',
        };

        const updRes = await client.query(
          `UPDATE weight_tickets
           SET destination_facility = $2,
               verified_destination = $2,
               verified_treatment = COALESCE($3, verified_treatment),
               destination_verified = true,
               destination_evidence_object_id = $4,
               requires_destination_evidence_review = false,
               destination_verified_at = now(),
               destination_verified_ref = COALESCE($5, destination_verified_ref),
               ticket_status = 'verified',
               revision_number = $6
           WHERE id = $1
           RETURNING *`,
          [
            ticketId,
            body.verified_destination,
            body.verified_treatment ?? null,
            verifiedObjId,
            body.destination_verified_ref ?? null,
            nextRev,
          ]
        );

        await client.query(
          `INSERT INTO weight_ticket_revisions (
             id, org_id, ticket_id, revision_number, prior_values, new_values, reason, changed_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            randomUUID(),
            session.org_id,
            ticketId,
            nextRev,
            JSON.stringify(priorValues),
            JSON.stringify(newValues),
            body.reason,
            session.user_id,
          ]
        );

        return mapWeightTicketRow(updRes.rows[0]!);
      }
    );

    return reply.status(200).send(updated);
  });

  app.post('/api/v1/corrective-actions', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canEditRsco(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot create corrective actions`
      );
    }

    const body = CreateCorrectiveActionRequestSchema.parse(request.body);
    if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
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
        const siteRes = await client.query<{ id: string }>(
          'SELECT id FROM sites WHERE id = $1',
          [body.site_id]
        );
        if (siteRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
        }

        const insRes = await client.query(
          `INSERT INTO corrective_actions (
             id, org_id, site_id, shift, stream, issue_type, material_code,
             assigned_to, instruction, due_date, status,
             source_evidence_id, source_observation_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'open', $11, $12)
           RETURNING *`,
          [
            randomUUID(),
            session.org_id,
            body.site_id,
            body.shift,
            body.stream,
            body.issue_type,
            body.material_code,
            body.assigned_to,
            body.instruction,
            body.due_date,
            body.source_evidence_id ?? null,
            body.source_observation_id ?? null,
          ]
        );
        return mapCorrectiveActionRow(insRes.rows[0]!);
      }
    );

    return reply.status(201).send(created);
  });

  app.post('/api/v1/corrective-actions/:id/close', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canEditRsco(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot close corrective actions`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid corrective action id');
    }
    const actionId = idParsed.data;
    const body = CloseCorrectiveActionRequestSchema.parse(request.body);

    const closed = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const curRes = await client.query(
          `SELECT * FROM corrective_actions WHERE id = $1 FOR UPDATE`,
          [actionId]
        );
        if (curRes.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Corrective action "${actionId}" not found`
          );
        }
        const current = mapCorrectiveActionRow(curRes.rows[0]!);
        if (!hasSiteAccess(session.role, session.site_ids, current.site_id)) {
          throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
        }

        const photoRes = await client.query<{ id: string }>(
          `SELECT id FROM bin_photo_evidence WHERE id = $1 AND site_id = $2`,
          [body.followup_photo_id, current.site_id]
        );
        if (photoRes.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Follow-up photo evidence "${body.followup_photo_id}" not found for site`
          );
        }

        const nextStatus = body.verify ? 'verified' : 'completed';
        const updRes = await client.query(
          `UPDATE corrective_actions
           SET status = $2,
               followup_photo_id = $3,
               closed_by = $4,
               closed_at = now(),
               closure_notes = $5,
               verified_by = $6,
               verified_at = CASE WHEN $7 THEN now() ELSE verified_at END
           WHERE id = $1
           RETURNING *`,
          [
            actionId,
            nextStatus,
            body.followup_photo_id,
            session.user_id,
            body.closure_notes,
            body.verify ? session.user_id : null,
            body.verify,
          ]
        );

        return mapCorrectiveActionRow(updRes.rows[0]!);
      }
    );

    return reply.status(200).send(closed);
  });

  app.post('/api/v1/rscop-plans', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canEditRsco(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot create RSCOP plans`
      );
    }

    const body = CreateRscopPlanRequestSchema.parse(request.body);
    if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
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
        const siteRes = await client.query<{ id: string }>(
          'SELECT id FROM sites WHERE id = $1',
          [body.site_id]
        );
        if (siteRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
        }

        const insRes = await client.query(
          `INSERT INTO rscop_plans (
             id, org_id, site_id, period_start, period_end,
             findings_summary, training_log, actions_summary, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft')
           RETURNING *`,
          [
            randomUUID(),
            session.org_id,
            body.site_id,
            body.period_start,
            body.period_end,
            JSON.stringify(body.findings_summary),
            JSON.stringify(body.training_log),
            JSON.stringify(body.actions_summary),
          ]
        );
        return mapRscopPlanRow(insRes.rows[0]!);
      }
    );

    return reply.status(201).send(created);
  });
}
