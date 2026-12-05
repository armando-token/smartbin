import {
  canEditRsco,
  CloseCorrectiveActionRequestSchema,
  CreateCorrectiveActionRequestSchema,
  CreateDepositClaimRequestSchema,
  CreateRscoMeasuredSampleRequestSchema,
  CreateRscopPlanRequestSchema,
  CreateWeightTicketRequestSchema,
  ReconcileDepositPaymentRequestSchema,
  UuidSchema,
  VeriWasteError,
  VerifyTicketDestinationRequestSchema,
} from '../../shared/contracts/index.ts';
import {
  canCreateDeposit,
  canReconcileDepositPayment,
} from '../../shared/rbac.ts';
import {
  buildRscoStreamObservationsFromEvidence,
  buildTransferDedupeFingerprint,
  computeWeeklyCy,
  convertWeightToKgExact,
  evaluateDepositClaimReadiness,
  evaluateMeasuredSample,
  evaluateRscoAccount,
  type RscoStream,
} from '../../shared/domain/index.ts';
import { checkScaleTicketBalance } from '../../shared/adapters/index.ts';
import {
  assertValidStoredObject,
  conditionalUpdateVersioned,
  emitTraceSpan,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapBinPhotoEvidenceDto,
  mapCorrectiveActionDto,
  mapDepositBondClaimDto,
  mapDepositBondPaymentDto,
  mapReportExportDto,
  mapRscoMeasuredSampleDto,
  mapRscopPlanDto,
  mapWeightTicketDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  todayLocalDate,
  toDtoId,
  toNullableNum,
  toNum,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function toRscoStream(raw: string): RscoStream {
  if (raw === 'compost' || raw === 'recycling' || raw === 'trash') return raw;
  return 'compost';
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

      const [photoRows, sampleRows, caRows, planRows, ticketRows, reportRows] = await Promise.all([
        filterAllByQuery(srv.entities.BinPhotoEvidence, {
          org_id: session.org_id,
          site_id: siteId,
        }),
        filterAllByQuery(srv.entities.RscoMeasuredSample, {
          org_id: session.org_id,
          site_id: siteId,
        }),
        filterAllByQuery(srv.entities.CorrectiveAction, {
          org_id: session.org_id,
          site_id: siteId,
        }),
        filterAllByQuery(srv.entities.RscopPlan, {
          org_id: session.org_id,
          site_id: siteId,
        }),
        filterAllByQuery(srv.entities.WeightTicket, {
          org_id: session.org_id,
          site_id: siteId,
        }),
        filterAllByQuery(srv.entities.ReportExport, {
          org_id: session.org_id,
          site_id: siteId,
        }),
      ]);

      const evidence = photoRows.map(mapBinPhotoEvidenceDto);
      const mappedSamples = sampleRows.map(mapRscoMeasuredSampleDto);
      const rscopPlans = planRows.map(mapRscopPlanDto);
      const streamObs = buildRscoStreamObservationsFromEvidence({
        photos: evidence,
        measured_samples: mappedSamples,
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
        audit_level: rscopPlans.some((p) => p.status === 'signed')
          ? 'self_assessment'
          : 'observation',
        stream_observations: streamObs,
      });

      return toJson({
        assessment: rscoEval,
        corrective_actions: caRows.map(mapCorrectiveActionDto),
        rscop_plans: rscopPlans,
        weight_tickets: ticketRows.map(mapWeightTicketDto),
        evidence,
        reports: reportRows.map(mapReportExportDto),
        measured_samples: mappedSamples,
      });
    }

    if (action === 'create_weight_ticket') {
      if (!canEditRsco(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create weight tickets`
        );
      }

      const parsed = zodParse(CreateWeightTicketRequestSchema, body);
      if (!hasSiteAccess(session.role, session.site_ids, parsed.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${parsed.site_id}"`);
      }

      const siteRow = await findOneByVwId(srv.entities.Site, parsed.site_id, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${parsed.site_id}" not found`);
      }

      if (parsed.object_id) {
        await assertValidStoredObject(
          base44,
          session.org_id,
          parsed.object_id,
          parsed.site_id,
          'WeightTicket'
        );
      }

      const grossW = toNullableNum(parsed.gross_weight);
      const tareW = toNullableNum(parsed.tare_weight);
      const netW = toNullableNum(parsed.net_weight);
      let computedStatus = parsed.ticket_status;
      if (grossW !== null && tareW !== null) {
        const balanceCheck = checkScaleTicketBalance({
          gross: grossW,
          tare: tareW,
          net: netW ?? parsed.raw_weight,
          unit: parsed.raw_unit,
          scale_resolution: toNullableNum(parsed.scale_resolution),
        });
        if (!balanceCheck.valid && balanceCheck.status === 'contradictory') {
          computedStatus = 'contradictory';
        }
      }

      const wantsVerified =
        parsed.destination_verified === true ||
        Boolean(parsed.verified_destination?.trim()) ||
        parsed.ticket_status === 'verified';
      if (wantsVerified && !parsed.destination_evidence_object_id) {
        throw new VeriWasteError(
          'VW_EVIDENCE_REQUIRED',
          'destination_evidence_object_id is required when creating a verified weight ticket',
          { reason_code: 'VW_DESTINATION_EVIDENCE_REQUIRED' }
        );
      }

      if (parsed.destination_evidence_object_id) {
        await assertValidStoredObject(
          base44,
          session.org_id,
          parsed.destination_evidence_object_id,
          parsed.site_id,
          'DestinationEvidence'
        );
      }

      const verifiedDest = wantsVerified
        ? (parsed.verified_destination?.trim() || parsed.destination_facility || null)
        : null;
      const declaredDest =
        parsed.declared_destination ?? (!wantsVerified ? (parsed.destination_facility ?? null) : null);
      const effectiveDestFacility =
        parsed.destination_facility ?? verifiedDest ?? declaredDest ?? null;
      const ticketStatus =
        computedStatus ?? (wantsVerified ? 'verified' : declaredDest ? 'pending_destination' : 'draft');

      const converted = convertWeightToKgExact(parsed.raw_weight, parsed.raw_unit);
      const fingerprint = buildTransferDedupeFingerprint({
        site_id: parsed.site_id,
        transfer_date: parsed.transfer_date,
        material_code: parsed.material_code,
        normalized_kg: converted.normalized_kg,
        manifest_ref: parsed.manifest_ref ?? null,
        ticket_number: parsed.ticket_number ?? null,
        hauler_name: parsed.hauler_name,
        hauler_account_number: parsed.hauler_account_number ?? null,
      });

      const existing = await filterAllByQuery(srv.entities.WeightTicket, {
        org_id: session.org_id,
        site_id: parsed.site_id,
        dedupe_fingerprint: fingerprint,
      });
      if (existing.length > 0) {
        return toJson(mapWeightTicketDto(existing[0]!), 200);
      }

      const now = nowIso();
      const ticketId = newUuid();
      const created = await srv.entities.WeightTicket.create(
        omitNullish({
          vw_id: ticketId,
          org_id: session.org_id,
          site_id: parsed.site_id,
          hauler_name: parsed.hauler_name,
          hauler_account_number: parsed.hauler_account_number ?? undefined,
          stream: parsed.stream,
          material_code: parsed.material_code,
          raw_weight: parsed.raw_weight,
          raw_unit: parsed.raw_unit,
          normalized_kg: converted.normalized_kg,
          normalized_kg_exact: converted.normalized_kg_exact,
          destination_facility: effectiveDestFacility ?? undefined,
          declared_destination: declaredDest ?? undefined,
          verified_destination: verifiedDest ?? undefined,
          verified_treatment: wantsVerified ? (parsed.verified_treatment ?? undefined) : undefined,
          destination_verified: wantsVerified,
          destination_evidence_object_id: parsed.destination_evidence_object_id ?? undefined,
          destination_verified_at: wantsVerified ? now : undefined,
          destination_verified_ref: wantsVerified ? (parsed.destination_verified_ref ?? undefined) : undefined,
          gross_weight: grossW ?? undefined,
          tare_weight: tareW ?? undefined,
          net_weight: netW ?? undefined,
          scale_resolution: toNullableNum(parsed.scale_resolution) ?? undefined,
          ticket_status: ticketStatus,
          revision_number: 1,
          allocation_method: parsed.allocation_method ?? 'measured',
          transfer_date: parsed.transfer_date,
          manifest_ref: parsed.manifest_ref ?? undefined,
          ticket_number: parsed.ticket_number ?? undefined,
          object_id: parsed.object_id ?? undefined,
          dedupe_fingerprint: fingerprint,
          expected_version: 1,
          created_at: now,
          updated_at: now,
        })
      );

      return toJson(mapWeightTicketDto(created), 201);
    }

    if (action === 'verify_ticket_destination') {
      if (!canEditRsco(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot verify ticket destinations`
        );
      }

      const ticketId = zodParse(UuidSchema, body.ticket_id);
      const ticketRow = await findOneByVwId(
        srv.entities.WeightTicket,
        ticketId,
        session.org_id
      );
      if (!ticketRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Weight ticket "${ticketId}" not found`);
      }

      const siteId = String(ticketRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      if (
        body.destination_evidence_object_id === undefined ||
        body.destination_evidence_object_id === null ||
        (typeof body.destination_evidence_object_id === 'string' &&
          !body.destination_evidence_object_id.trim())
      ) {
        throw new VeriWasteError(
          'VW_EVIDENCE_REQUIRED',
          'Verifying ticket destination requires destination_evidence_object_id',
          { reason_code: 'VW_DESTINATION_EVIDENCE_REQUIRED' }
        );
      }

      const parsed = zodParse(VerifyTicketDestinationRequestSchema, body);
      const destEvidenceObjectId = parsed.destination_evidence_object_id;
      if (!destEvidenceObjectId) {
        throw new VeriWasteError(
          'VW_EVIDENCE_REQUIRED',
          'Verifying ticket destination requires destination_evidence_object_id',
          { reason_code: 'VW_DESTINATION_EVIDENCE_REQUIRED' }
        );
      }

      await assertValidStoredObject(
        base44,
        session.org_id,
        destEvidenceObjectId,
        siteId,
        'DestinationEvidence'
      );

      const now = nowIso();
      const nextRev = toNum(ticketRow.revision_number, 1) + 1;
      const expectedVersion = toNum(ticketRow.expected_version, 1);

      const updated = await conditionalUpdateVersioned(
        srv.entities.WeightTicket,
        String(ticketRow.id),
        expectedVersion,
        omitNullish({
          verified_destination: parsed.verified_destination,
          verified_treatment: parsed.verified_treatment,
          destination_evidence_object_id: parsed.destination_evidence_object_id,
          destination_verified: true,
          destination_verified_at: now,
          destination_verified_ref: parsed.destination_verified_ref ?? undefined,
          requires_destination_evidence_review: false,
          ticket_status: 'verified',
          revision_number: nextRev,
          updated_date: now,
        })
      );

      await srv.entities.WeightTicketRevision.create(
        omitNullish({
          vw_id: newUuid(),
          org_id: session.org_id,
          ticket_id: ticketId,
          revision_number: nextRev,
          prior_values: {
            verified_destination: ticketRow.verified_destination ?? null,
            verified_treatment: ticketRow.verified_treatment ?? null,
            destination_evidence_object_id: ticketRow.destination_evidence_object_id ?? null,
          },
          new_values: {
            verified_destination: parsed.verified_destination,
            verified_treatment: parsed.verified_treatment,
            destination_evidence_object_id: parsed.destination_evidence_object_id,
          },
          reason: parsed.destination_verified_ref ?? 'destination_verified',
          verified_destination: parsed.verified_destination,
          verified_treatment: parsed.verified_treatment,
          destination_evidence_object_id: parsed.destination_evidence_object_id,
          destination_verified_ref: parsed.destination_verified_ref ?? undefined,
          changed_by: session.user_id,
          created_at: now,
        })
      );

      return toJson(mapWeightTicketDto(updated));
    }

    if (action === 'list_deposit_claims') {
      if (!canCreateDeposit(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot view deposit/bond claims`
        );
      }
      const siteFilter = body.site_id ? zodParse(UuidSchema, body.site_id) : null;
      if (siteFilter && !hasSiteAccess(session.role, session.site_ids, siteFilter)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteFilter}"`);
      }

      const claimsRows = await filterAllByQuery(srv.entities.DepositBondClaim, {
        org_id: session.org_id,
        ...(siteFilter ? { site_id: siteFilter } : {}),
      });

      const accessibleClaims = claimsRows.filter((c) =>
        hasSiteAccess(session.role, session.site_ids, String(c.site_id))
      );

      const claims = [];
      for (const cr of accessibleClaims) {
        const claimId = toDtoId(cr);
        const paymentRows = await filterAllByQuery(srv.entities.DepositBondPayment, {
          org_id: session.org_id,
          claim_id: claimId,
        });
        claims.push(
          mapDepositBondClaimDto(
            cr,
            paymentRows.map(mapDepositBondPaymentDto)
          )
        );
      }

      return toJson({ claims });
    }

    if (action === 'create_deposit_claim') {
      if (!canCreateDeposit(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create deposit bond claims`
        );
      }

      const parsed = zodParse(CreateDepositClaimRequestSchema, body);
      if (!hasSiteAccess(session.role, session.site_ids, parsed.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${parsed.site_id}"`);
      }

      const siteRow = await findOneByVwId(srv.entities.Site, parsed.site_id, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${parsed.site_id}" not found`);
      }

      const ticketRows = await filterAllByQuery(srv.entities.WeightTicket, {
        org_id: session.org_id,
        site_id: parsed.site_id,
      });

      const readiness = evaluateDepositClaimReadiness({
        tickets: ticketRows.map((t) => ({
          id: toDtoId(t),
          site_id: String(t.site_id),
          transfer_date: String(t.transfer_date ?? parsed.period_start),
          ticket_status: (t.ticket_status as 'verified' | 'pending_destination' | 'draft') ?? 'pending_destination',
          destination_verified: Boolean(t.destination_verified),
          destination_evidence_object_id: t.destination_evidence_object_id
            ? String(t.destination_evidence_object_id)
            : null,
          requires_destination_evidence_review: Boolean(t.requires_destination_evidence_review),
          normalized_kg: toNum(t.normalized_kg, 0),
          normalized_kg_exact: t.normalized_kg_exact ? String(t.normalized_kg_exact) : null,
          dedupe_fingerprint: t.dedupe_fingerprint ? String(t.dedupe_fingerprint) : undefined,
        })),
        period_start: parsed.period_start,
        period_end: parsed.period_end,
        site_id: parsed.site_id,
        proposed_amount_minor: parsed.potential_amount_minor,
      });

      const now = nowIso();
      const claimId = newUuid();
      const created = await srv.entities.DepositBondClaim.create(
        omitNullish({
          vw_id: claimId,
          org_id: session.org_id,
          site_id: parsed.site_id,
          claim_code: parsed.claim_code,
          period_start: parsed.period_start,
          period_end: parsed.period_end,
          eligible_mass_kg: readiness.verified_eligible_mass_kg,
          potential_amount_minor: parsed.potential_amount_minor,
          readiness_status: readiness.readiness_status,
          received_amount_minor: 0,
          surplus_minor: 0,
          linked_ticket_ids: [...readiness.linked_ticket_ids],
          verified_eligible_mass_kg: readiness.verified_eligible_mass_kg,
          missing_reasons: [...readiness.missing_reasons],
          expected_version: 1,
          created_at: now,
          updated_at: now,
        })
      );

      return toJson(mapDepositBondClaimDto(created, []), 201);
    }

    if (action === 'reconcile_deposit_payment') {
      if (!canReconcileDepositPayment(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot reconcile deposit bond payments`
        );
      }

      const claimId = zodParse(UuidSchema, body.claim_id);
      const parsed = zodParse(ReconcileDepositPaymentRequestSchema, body);
      const claimRow = await findOneByVwId(
        srv.entities.DepositBondClaim,
        claimId,
        session.org_id
      );
      if (!claimRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Deposit bond claim "${claimId}" not found`);
      }

      const siteId = String(claimRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      await assertValidStoredObject(
        base44,
        session.org_id,
        parsed.payment_proof_object_id,
        siteId,
        'DepositPaymentProof'
      );

      const idempotencyKey =
        typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
          ? body.idempotency_key.trim()
          : parsed.payment_proof_ref;

      const existingPayments = await filterAllByQuery(srv.entities.DepositBondPayment, {
        org_id: session.org_id,
        claim_id: claimId,
      });

      const dupPayment = existingPayments.find(
        (p) =>
          (p.idempotency_key && String(p.idempotency_key) === idempotencyKey) ||
          String(p.payment_proof_ref) === parsed.payment_proof_ref
      );
      if (dupPayment) {
        const priorAmt = toNum(dupPayment.received_amount_minor, 0);
        if (
          priorAmt !== parsed.received_amount_minor ||
          String(dupPayment.payment_proof_object_id) !== parsed.payment_proof_object_id ||
          String(dupPayment.payment_proof_ref) !== parsed.payment_proof_ref
        ) {
          throw new VeriWasteError(
            'VW_IDEMPOTENCY_CONFLICT',
            `Deposit payment key "${idempotencyKey}" already reconciled with different payload`
          );
        }
        return toJson({
          claim: mapDepositBondClaimDto(
            claimRow,
            existingPayments.map(mapDepositBondPaymentDto)
          ),
          payment: mapDepositBondPaymentDto(dupPayment),
          idempotent_replay: true,
        });
      }

      const potentialMinor = toNum(claimRow.potential_amount_minor, 0);
      const currentReceived = existingPayments.reduce(
        (acc, p) => acc + toNum(p.received_amount_minor, 0),
        0
      );
      const newTotalReceived = currentReceived + parsed.received_amount_minor;
      const surplusMinor = Math.max(0, newTotalReceived - potentialMinor);
      const nextReadiness =
        newTotalReceived >= potentialMinor
          ? 'recovered'
          : newTotalReceived > 0
            ? 'partially_recovered'
            : String(claimRow.readiness_status);

      const now = nowIso();
      const paymentId = newUuid();
      const createdPayment = await srv.entities.DepositBondPayment.create(
        omitNullish({
          vw_id: paymentId,
          org_id: session.org_id,
          claim_id: claimId,
          payment_proof_object_id: parsed.payment_proof_object_id,
          payment_proof_ref: parsed.payment_proof_ref,
          idempotency_key: idempotencyKey,
          received_amount_minor: parsed.received_amount_minor,
          created_by: session.user_id,
          created_at: now,
        })
      );

      const expectedVersion = toNum(claimRow.expected_version, 1);
      const updatedClaim = await conditionalUpdateVersioned(
        srv.entities.DepositBondClaim,
        String(claimRow.id),
        expectedVersion,
        {
          received_amount_minor: newTotalReceived,
          surplus_minor: surplusMinor,
          payment_proof_object_id: parsed.payment_proof_object_id,
          payment_proof_ref: parsed.payment_proof_ref,
          readiness_status: nextReadiness,
          updated_date: now,
        }
      );

      const allPayments = [...existingPayments, createdPayment].map(mapDepositBondPaymentDto);
      return toJson({
        claim: mapDepositBondClaimDto(updatedClaim, allPayments),
        payment: mapDepositBondPaymentDto(createdPayment),
        idempotent_replay: false,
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

      if (parsed.followup_photo_id) {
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
      }

      const now = nowIso();
      const updated = await srv.entities.CorrectiveAction.update(
        String(caRow.id),
        omitNullish({
          status: parsed.followup_photo_id ? 'verified' : 'completed',
          followup_photo_id: parsed.followup_photo_id ?? undefined,
          closure_notes: parsed.closure_notes,
          closed_by: session.user_id,
          closed_at: now,
          verified_by: session.user_id,
          verified_at: now,
          updated_at: now,
        })
      );

      return toJson(mapCorrectiveActionDto(updated));
    }

    if (action === 'create_rsco_sample') {
      if (!canEditRsco(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot record RSCO measured samples`
        );
      }

      const siteId = zodParse(UuidSchema, body.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const parsed = zodParse(CreateRscoMeasuredSampleRequestSchema, body);
      const sampleId = newUuid();
      const evalRes = evaluateMeasuredSample({
        sample_id: sampleId,
        site_id: siteId,
        stream: toRscoStream(parsed.stream),
        period_start: parsed.period_start,
        period_end: parsed.period_end,
        sample_method: parsed.sample_method,
        sample_unit: parsed.sample_unit,
        measured_numerator: parsed.measured_numerator,
        measured_denominator: parsed.measured_denominator,
        audit_level: parsed.audit_level,
        artifact_id: parsed.artifact_id ?? null,
      });

      const now = nowIso();
      const created = await srv.entities.RscoMeasuredSample.create(
        omitNullish({
          vw_id: sampleId,
          org_id: session.org_id,
          site_id: siteId,
          stream: evalRes.stream,
          period_start: parsed.period_start,
          period_end: parsed.period_end,
          sample_method: evalRes.sample_method,
          sample_unit: evalRes.sample_unit,
          measured_numerator: evalRes.measured_numerator,
          measured_denominator: evalRes.measured_denominator,
          observed_contamination_pct: evalRes.observed_contamination_pct,
          audit_level: evalRes.audit_level_recorded,
          artifact_id: parsed.artifact_id ?? undefined,
          recorded_by: session.user_id,
          created_at: now,
        })
      );

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId,
        traceId,
        runId: `rsco_sample:${sampleId}`,
        actorRole: session.role,
        agentName: 'rsco_evaluator',
        toolName: 'evaluate_measured_sample',
        decision: evalRes.requires_review ? 'HOLD' : 'PASS',
        reasonCode: evalRes.applied_rule,
        metadata: {
          sample_id: sampleId,
          observed_contamination_pct: evalRes.observed_contamination_pct,
          exceeds_threshold: evalRes.exceeds_threshold,
        },
      });

      return toJson(mapRscoMeasuredSampleDto(created), 201);
    }

    if (action === 'create_rscop_plan') {
      if (!canEditRsco(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create RSCOP plans`
        );
      }

      const parsed = zodParse(CreateRscopPlanRequestSchema, body);
      if (!hasSiteAccess(session.role, session.site_ids, parsed.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${parsed.site_id}"`);
      }

      const now = nowIso();
      const planId = newUuid();
      const created = await srv.entities.RscopPlan.create(
        omitNullish({
          vw_id: planId,
          org_id: session.org_id,
          site_id: parsed.site_id,
          period_start: parsed.period_start,
          period_end: parsed.period_end,
          findings_summary: parsed.findings_summary,
          training_log: parsed.training_log,
          actions_summary: parsed.actions_summary,
          signed_by: session.user_id,
          signed_at: now,
          status: 'signed',
          created_at: now,
          updated_at: now,
        })
      );

      return toJson(mapRscopPlanDto(created), 201);
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
