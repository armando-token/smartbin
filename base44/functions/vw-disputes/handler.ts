import {
  ApproveDisputeRequestSchema,
  canApproveDisputes,
  canCreateDispute,
  canReconcileCredits,
  CreateDisputeRequestSchema,
  DenyDisputeRequestSchema,
  RecordCreditRequestSchema,
  UuidSchema,
  VeriWasteError,
  type Citation,
  type DeadlineStatus,
  type Finding,
  type RecipientChannel,
  type RunProfile,
} from '../../shared/contracts/index.ts';
import {
  assertDisputeTransition,
  buildSealedDisputePackage,
  reconcileDisputeCredit,
  validateDisputeApproval,
} from '../../shared/domain/index.ts';
import { evaluateChannelPolicy } from '../../shared/adapters/index.ts';
import { validateDisputePackageWithGuardian } from './auditPipeline.ts';
import {
  assertValidStoredObject,
  conditionalUpdateVersioned,
  emitTraceSpan,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapDisputeDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toDtoId,
  toNullableIsoTs,
  toNullableNum,
  toNum,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

type RawRow = Record<string, unknown>;

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function parseRecipientChannel(raw: unknown): RecipientChannel {
  if (
    raw === 'local_mailbox' ||
    raw === 'email' ||
    raw === 'whatsapp' ||
    raw === 'voice_sim' ||
    raw === 'manual_export'
  ) {
    return raw;
  }
  return 'local_mailbox';
}

export async function handleDisputesRequest(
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

    if (action === 'create_dispute') {
      if (!canCreateDispute(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create disputes`
        );
      }

      const parsed = zodParse(CreateDisputeRequestSchema, body);
      const auditRow = await findOneByVwId(
        srv.entities.InvoiceAudit,
        parsed.audit_id,
        session.org_id
      );
      if (!auditRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Audit "${parsed.audit_id}" not found`);
      }

      const siteId = String(auditRow.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }

      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
      }
      const orgRow = await findOneByVwId(
        srv.entities.Organization,
        String(siteRow.org_id)
      );
      const vendorRow = siteRow.vendor_id
        ? await findOneByVwId(srv.entities.VendorMaster, String(siteRow.vendor_id))
        : null;

      const attachments: string[] = [];

      const recipientChannel = parseRecipientChannel(
        parsed.recipient_channel ?? vendorRow?.preferred_channel ?? 'local_mailbox'
      );
      const recipientEmail =
        parsed.recipient_email !== undefined
          ? parsed.recipient_email
          : typeof vendorRow?.dispute_email === 'string'
            ? vendorRow.dispute_email
            : null;

      evaluateChannelPolicy({
        runProfile:
          (auditRow.run_profile as RunProfile | undefined) ??
          'synthetic_local',
        dispatchEnabled: true,
        channelMode: 'local_mailbox',
        recipientChannel,
        recipientEmail,
        outboundPolicy: (orgRow?.outbound_policy as never) ?? undefined,
        approvedRecipients: Array.isArray(vendorRow?.approved_recipients)
          ? (vendorRow.approved_recipients as string[])
          : undefined,
      });

      const latestRevNum = toNum(auditRow.latest_revision, 1);
      const revRows = await filterAllByQuery(srv.entities.InvoiceRevision, {
        org_id: session.org_id,
        audit_id: parsed.audit_id,
        revision_number: latestRevNum,
      });
      const revRow =
        revRows[0] ??
        (auditRow.current_revision_id
          ? await findOneByVwId(
              srv.entities.InvoiceRevision,
              String(auditRow.current_revision_id),
              session.org_id
            )
          : null);
      const currentRevisionId = revRow
        ? toDtoId(revRow)
        : auditRow.current_revision_id
          ? String(auditRow.current_revision_id)
          : null;

      const lineRows = await filterAllByQuery(srv.entities.InvoiceLine, {
        audit_id: parsed.audit_id,
        ...(currentRevisionId ? { revision_id: currentRevisionId } : {}),
      });
      const allFindingRows = await filterAllByQuery(srv.entities.Finding, {
        audit_id: parsed.audit_id,
        ...(currentRevisionId ? { revision_id: currentRevisionId } : {}),
      });
      const requestedFindingIds = new Set(parsed.finding_ids);
      const findingRows =
        requestedFindingIds.size > 0
          ? allFindingRows.filter((fr) => requestedFindingIds.has(toDtoId(fr)))
          : allFindingRows;
      const linkRows = await filterAllByQuery(srv.entities.EvidenceLink, {
        audit_id: parsed.audit_id,
      });
      const priorDisputes = await filterAllByQuery(srv.entities.DisputeAction, {
        audit_id: parsed.audit_id,
      });
      const priorAllocs: RawRow[] = [];
      for (const d of priorDisputes) {
        const dId = toDtoId(d);
        const allocs = await filterAllByQuery(srv.entities.DisputeCreditAllocation, {
          dispute_id: dId,
        });
        priorAllocs.push(...allocs);
      }

      const linesById = new Map<string, RawRow>();
      for (const lr of lineRows) {
        linesById.set(toDtoId(lr), lr);
      }

      const allocatedByLine = new Map<string, number>();
      for (const al of priorAllocs) {
        const lId = typeof al.line_id === 'string' ? al.line_id : '';
        if (!lId) continue;
        allocatedByLine.set(lId, (allocatedByLine.get(lId) ?? 0) + toNum(al.allocated_minor, 0));
      }

      const candidateLines = findingRows.map((fr) => {
        const lineId = String(fr.line_id ?? '');
        const lr = linesById.get(lineId);
        const lineLinks = linkRows.filter(
          (lk) =>
            String(lk.line_id ?? '') === lineId ||
            String(lk.finding_id ?? '') === toDtoId(fr)
        );
        const evidenceIds = [
          ...new Set(
            [
              ...(Array.isArray(fr.evidence_ids) ? (fr.evidence_ids as string[]) : []),
              ...lineLinks
                .filter((lk) => lk.corroborated !== false)
                .map((lk) => String(lk.evidence_id ?? '')),
            ].filter(Boolean)
          ),
        ];

        const billedMinor = lr ? toNum(lr.billed_minor, 0) : toNum(fr.billed_minor, 0);
        const expectedMinor = toNullableNum(fr.expected_minor ?? lr?.expected_minor);
        const deltaMinor = toNullableNum(fr.delta_minor ?? lr?.delta_minor);
        const alreadyCredited = Math.max(
          toNum(fr.credited_minor, 0),
          allocatedByLine.get(lineId) ?? 0
        );

        const citations =
          Array.isArray(fr.citations) && fr.citations.length > 0
            ? (fr.citations as Citation[])
            : Array.isArray(lr?.citations)
              ? (lr.citations as Citation[])
              : [];
        const ruleSourceType =
          typeof fr.rule_source_type === 'string'
            ? fr.rule_source_type
            : typeof lr?.rule_source_type === 'string'
              ? lr.rule_source_type
              : citations.find(
                  (c) => c.source_type === 'contract_rule' || c.source_type === 'tariff_snapshot'
                )?.source_type ?? null;
        const contractRuleId =
          typeof fr.contract_rule_id === 'string'
            ? fr.contract_rule_id
            : typeof lr?.contract_rule_id === 'string'
              ? lr.contract_rule_id
              : null;
        const eligibilityDeadline =
          typeof fr.eligibility_deadline === 'string'
            ? fr.eligibility_deadline
            : typeof lr?.eligibility_deadline === 'string'
              ? lr.eligibility_deadline
              : null;
        const deadlineStatus =
          ((fr.deadline_status ?? lr?.deadline_status) as DeadlineStatus | undefined) ??
          undefined;

        return {
          line_id: lineId,
          line_number: lr ? toNum(lr.line_number, 1) : 1,
          service_date: typeof lr?.service_date === 'string' ? lr.service_date : null,
          description:
            typeof lr?.description === 'string'
              ? lr.description
              : typeof fr.description === 'string'
                ? fr.description
                : 'Charge line',
          billed_minor: billedMinor,
          expected_minor: expectedMinor,
          delta_minor: deltaMinor,
          abstained: Boolean(fr.abstained) || Boolean(lr?.abstained),
          finding_status: (fr.status as Finding['status']) ?? 'possible',
          already_credited_minor: alreadyCredited,
          formula:
            typeof fr.formula_text === 'string' && fr.formula_text.trim()
              ? fr.formula_text
              : typeof fr.formula === 'string' && fr.formula.trim()
                ? fr.formula
                : `billed(${billedMinor}) - expected(${expectedMinor ?? 'null'})`,
          citations,
          evidence_ids: evidenceIds,
          eligibility_deadline: eligibilityDeadline,
          deadline_status: deadlineStatus,
          rule_source_type: ruleSourceType,
          contract_rule_id: contractRuleId,
        };
      });

      const creditWindowDays = toNum(vendorRow?.credit_window_days, 30);
      const accountNumber =
        typeof siteRow.vendor_account_number === 'string' && siteRow.vendor_account_number
          ? siteRow.vendor_account_number
          : typeof siteRow.account_number === 'string' && siteRow.account_number
            ? siteRow.account_number
            : String(siteRow.site_code ?? siteId);

      const sealed = buildSealedDisputePackage({
        account_number: accountNumber,
        vendor_name:
          typeof vendorRow?.name === 'string' ? vendorRow.name : 'Unknown Vendor',
        site_id: siteId,
        site_name: String(siteRow.name ?? siteId),
        billing_period_start:
          typeof auditRow.billing_period_start === 'string'
            ? auditRow.billing_period_start
            : typeof revRow?.billing_period_start === 'string'
              ? revRow.billing_period_start
              : '2026-01-01',
        billing_period_end:
          typeof auditRow.billing_period_end === 'string'
            ? auditRow.billing_period_end
            : typeof revRow?.billing_period_end === 'string'
              ? revRow.billing_period_end
              : '2026-01-31',
        currency: typeof auditRow.currency === 'string' ? auditRow.currency : 'USD',
        credit_window_days: creditWindowDays,
        recipient_email: recipientEmail,
        recipient_channel: recipientChannel,
        requested_action: parsed.requested_action ?? undefined,
        attachment_object_ids: attachments,
        candidate_lines: candidateLines,
      });

      const disputeId = newUuid();
      const now = nowIso();
      const created = await srv.entities.DisputeAction.create(
        omitNullish({
          vw_id: disputeId,
          org_id: session.org_id,
          audit_id: parsed.audit_id,
          revision_number: toNum(auditRow.latest_revision, 1),
          site_id: siteId,
          status: 'ready',
          claimed_minor: sealed.total_claimed_minor,
          credited_minor: 0,
          surplus_minor: 0,
          currency: typeof auditRow.currency === 'string' ? auditRow.currency : 'USD',
          recipient_channel: recipientChannel,
          recipient_email: recipientEmail,
          package_digest: sealed.package_digest,
          sealing_digest: sealed.sealing_digest,
          package_payload: sealed.package_payload,
          expected_version: 1,
          created_at: now,
          updated_at: now,
        })
      );

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId,
        traceId,
        runId: `dispute:${disputeId}`,
        actorRole: session.role,
        agentName: 'dispute_builder',
        toolName: 'create_dispute_package',
        decision: 'PASS',
        reasonCode: 'DISPUTE_PACKAGE_SEALED',
        metadata: {
          audit_id: parsed.audit_id,
          dispute_id: disputeId,
          claimed_minor: sealed.total_claimed_minor,
          line_count: sealed.package_payload.lines.length,
          excluded_count: sealed.excluded_lines.length,
        },
      });

      return toJson(mapDisputeDto(created), 201);
    }

    if (action === 'approve_dispute') {
      if (!canApproveDisputes(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot approve disputes`
        );
      }

      const disputeId = zodParse(UuidSchema, body.dispute_id);
      const parsed = zodParse(ApproveDisputeRequestSchema, body);
      const disputeRow = await findOneByVwId(
        srv.entities.DisputeAction,
        disputeId,
        session.org_id
      );
      if (!disputeRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Dispute "${disputeId}" not found`);
      }

      const auditId = String(disputeRow.audit_id);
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

      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      const orgRow = siteRow
        ? await findOneByVwId(
            srv.entities.Organization,
            String(siteRow.org_id)
          )
        : null;
      const vendorRow = siteRow?.vendor_id
        ? await findOneByVwId(srv.entities.VendorMaster, String(siteRow.vendor_id))
        : null;

      const disputeDto = mapDisputeDto(disputeRow);
      const sealingDigest =
        typeof disputeRow.sealing_digest === 'string' ? disputeRow.sealing_digest : null;
      const recipientChannel = parseRecipientChannel(parsed.recipient_channel);
      const recipientEmail = parsed.recipient_email ?? disputeDto.recipient_email;
      evaluateChannelPolicy({
        runProfile:
          (auditRow.run_profile as RunProfile | undefined) ??
          'synthetic_local',
        dispatchEnabled: true,
        channelMode: 'local_mailbox',
        recipientChannel,
        recipientEmail,
        outboundPolicy: (orgRow?.outbound_policy as never) ?? undefined,
        approvedRecipients: Array.isArray(vendorRow?.approved_recipients)
          ? (vendorRow.approved_recipients as string[])
          : undefined,
      });

      const latestRevNum = toNum(auditRow.latest_revision, 1);
      const revRows = await filterAllByQuery(srv.entities.InvoiceRevision, {
        org_id: session.org_id,
        audit_id: auditId,
        revision_number: latestRevNum,
      });
      const currentRevisionId = revRows[0]
        ? toDtoId(revRows[0])
        : auditRow.current_revision_id
          ? String(auditRow.current_revision_id)
          : null;
      const [lineRows, findingRows, linkRows] = await Promise.all([
        filterAllByQuery(srv.entities.InvoiceLine, {
          audit_id: auditId,
          ...(currentRevisionId ? { revision_id: currentRevisionId } : {}),
        }),
        filterAllByQuery(srv.entities.Finding, {
          audit_id: auditId,
          ...(currentRevisionId ? { revision_id: currentRevisionId } : {}),
        }),
        filterAllByQuery(srv.entities.EvidenceLink, {
          audit_id: auditId,
        }),
      ]);
      const linesById = new Map<string, RawRow>();
      for (const lr of lineRows) {
        linesById.set(toDtoId(lr), lr);
      }

      const creditWindowDays = toNum(vendorRow?.credit_window_days, 30);
      const lineProvenance = disputeDto.package_payload.lines.map((pl) => {
        const fr = findingRows.find((f) => String(f.line_id ?? '') === pl.line_id);
        const lr = linesById.get(pl.line_id);
        const lineLinks = linkRows.filter((lk) => String(lk.line_id ?? '') === pl.line_id);
        const hasUnresolvedBadLink =
          lineLinks.length > 0 && lineLinks.every((lk) => lk.corroborated === false);
        const lineCitations =
          pl.citations.length > 0
            ? pl.citations
            : Array.isArray(lr?.citations)
              ? (lr.citations as Citation[])
              : [];
        return {
          line_id: pl.line_id,
          rule_source_type:
            typeof fr?.rule_source_type === 'string'
              ? fr.rule_source_type
              : typeof lr?.rule_source_type === 'string'
                ? lr.rule_source_type
                : lineCitations.find(
                    (c) => c.source_type === 'contract_rule' || c.source_type === 'tariff_snapshot'
                  )?.source_type ?? null,
          contract_rule_id:
            typeof fr?.contract_rule_id === 'string'
              ? fr.contract_rule_id
              : typeof lr?.contract_rule_id === 'string'
                ? lr.contract_rule_id
                : null,
          evidence_corroborated: !hasUnresolvedBadLink,
          eligibility_deadline:
            typeof fr?.eligibility_deadline === 'string'
              ? fr.eligibility_deadline
              : typeof lr?.eligibility_deadline === 'string'
                ? lr.eligibility_deadline
                : null,
          deadline_status:
            ((fr?.deadline_status ?? lr?.deadline_status) as DeadlineStatus | undefined) ??
            undefined,
        };
      });

      const guardianRes = validateDisputePackageWithGuardian({
        package_payload: disputeDto.package_payload,
        package_digest: disputeDto.package_digest,
        expected_sealing_digest: sealingDigest ?? undefined,
        credit_window_days: creditWindowDays,
        recipient_channel: recipientChannel,
        line_provenance: lineProvenance,
      });

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId,
        traceId,
        runId: `dispute:${disputeId}`,
        actorRole: session.role,
        agentName: 'guardian',
        toolName: 'validate_dispute_approval',
        decision: guardianRes.decision,
        reasonCode: guardianRes.reason_codes[0] ?? 'PASS',
        metadata: {
          audit_id: auditId,
          dispute_id: disputeId,
          reason_codes: guardianRes.reason_codes,
        },
      });

      validateDisputeApproval({
        dispute: disputeDto,
        expected_version: parsed.expected_version,
        package_digest: parsed.package_digest,
        guardian_decision: guardianRes.decision,
        expected_sealing_digest: sealingDigest ?? undefined,
        sealing_input: sealingDigest
          ? {
              account_number: disputeDto.package_payload.account_number,
              vendor_name: disputeDto.package_payload.vendor_name,
              site_id: disputeDto.package_payload.site_id,
              currency: disputeDto.package_payload.currency,
              total_claimed_minor: disputeDto.package_payload.total_claimed_minor,
              recipient_email: recipientEmail,
              recipient_channel: recipientChannel,
              credit_window_days: creditWindowDays,
              attachment_object_ids: disputeDto.package_payload.attachment_object_ids,
              lines: disputeDto.package_payload.lines.map((l) => {
                const prov = lineProvenance.find((p) => p.line_id === l.line_id);
                return {
                  line_id: l.line_id,
                  line_number: l.line_number,
                  service_date: l.service_date,
                  billed_minor: l.billed_minor,
                  expected_minor: l.expected_minor ?? 0,
                  delta_minor: l.delta_minor,
                  formula: l.formula,
                  citations: l.citations,
                  evidence_ids: l.evidence_ids,
                  rule_source_type: prov?.rule_source_type ?? null,
                  contract_rule_id: prov?.contract_rule_id ?? null,
                  eligibility_deadline: prov?.eligibility_deadline ?? null,
                  deadline_status: prov?.deadline_status,
                };
              }),
            }
          : undefined,
      });

      assertDisputeTransition(disputeDto.status, 'approved');
      assertDisputeTransition('approved', 'queued');

      const now = nowIso();
      const updated = await conditionalUpdateVersioned(
        srv.entities.DisputeAction,
        String(disputeRow.id),
        parsed.expected_version,
        {
          status: 'queued',
          recipient_channel: recipientChannel,
          recipient_email: recipientEmail,
          approved_by: session.user_id,
          approved_at: now,
          updated_date: now,
        }
      );

      await srv.entities.Approval.create(
        omitNullish({
          vw_id: newUuid(),
          org_id: session.org_id,
          dispute_id: disputeId,
          audit_id: auditId,
          action: 'approve',
          approved_by: session.user_id,
          package_digest: parsed.package_digest,
          recipient_email: recipientEmail ?? undefined,
          expected_version: parsed.expected_version,
          status: 'active',
          created_at: now,
        })
      );

      for (const pl of disputeDto.package_payload.lines) {
        const fr = findingRows.find((f) => String(f.line_id ?? '') === pl.line_id);
        if (fr && fr.status === 'validated') {
          await srv.entities.Finding.update(String(fr.id), {
            status: 'disputed',
          });
        }
      }

      const outboxKey = `dispute:${disputeId}:v${parsed.expected_version}`;
      const existingOutbox = await filterAllByQuery(srv.entities.OutboxMessage, {
        idempotency_key: outboxKey,
      });
      if (existingOutbox.length === 0) {
        await srv.entities.OutboxMessage.create(
          omitNullish({
            vw_id: newUuid(),
            org_id: session.org_id,
            aggregate_type: 'DisputeAction',
            aggregate_id: disputeId,
            event_id: newUuid(),
            event_type: 'dispute.dispatch_requested',
            idempotency_key: outboxKey,
            payload: {
              dispute_id: disputeId,
              audit_id: auditId,
              site_id: siteId,
              recipient_channel: recipientChannel,
              recipient_email: recipientEmail ?? null,
              package_digest: disputeDto.package_digest,
              sealing_digest: sealingDigest,
              total_claimed_minor: disputeDto.claimed_minor,
            },
            status: 'pending',
            attempt_count: 0,
            next_attempt_at: now,
            created_at: now,
            updated_at: now,
          })
        );
      }

      return toJson(mapDisputeDto(updated));
    }

    if (action === 'record_credit') {
      if (!canReconcileCredits(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot reconcile credits`
        );
      }

      const disputeId = zodParse(UuidSchema, body.dispute_id);
      const parsed = zodParse(RecordCreditRequestSchema, body);
      const disputeRow = await findOneByVwId(
        srv.entities.DisputeAction,
        disputeId,
        session.org_id
      );
      if (!disputeRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Dispute "${disputeId}" not found`);
      }

      const auditId = String(disputeRow.audit_id);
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

      const disputeDto = mapDisputeDto(disputeRow);
      if (
        disputeDto.status === 'draft' ||
        disputeDto.status === 'needs_evidence' ||
        disputeDto.status === 'ready' ||
        disputeDto.status === 'approved' ||
        disputeDto.status === 'queued' ||
        disputeDto.status === 'denied' ||
        disputeDto.status === 'withdrawn'
      ) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `Cannot record credit for dispute in status "${disputeDto.status}"`
        );
      }

      const existingAllocRows = await filterAllByQuery(srv.entities.DisputeCreditAllocation, {
        dispute_id: disputeId,
      });

      const mappedExistingAllocs = existingAllocRows.map((a) => ({
        credit_voucher_key:
          typeof a.credit_voucher_key === 'string' ? a.credit_voucher_key : null,
        line_id: typeof a.line_id === 'string' ? a.line_id : null,
        allocated_minor: toNum(a.allocated_minor, 0),
        surplus_minor: toNum(a.surplus_minor, 0),
      }));

      if (parsed.proof_object_id) {
        await assertValidStoredObject(
          base44,
          session.org_id,
          parsed.proof_object_id,
          siteId,
          'CreditProof'
        );
      }

      const reconciled = reconcileDisputeCredit({
        dispute: disputeDto,
        amount_minor: parsed.amount_minor,
        credit_voucher_key: parsed.credit_voucher_key ?? null,
        existing_allocations: mappedExistingAllocs,
        allocations: parsed.allocations?.map((a) => ({
          line_id: a.line_id,
          amount_minor: a.amount_minor,
        })),
        currency: parsed.currency,
        dispute_currency: disputeDto.package_payload.currency,
      });

      if (reconciled.idempotent_replay) {
        const matchingRows = existingAllocRows
          .filter(
            (a) =>
              parsed.credit_voucher_key &&
              a.credit_voucher_key === parsed.credit_voucher_key
          )
          .map((a) => ({
            id: toDtoId(a),
            dispute_id: disputeId,
            line_id: typeof a.line_id === 'string' ? a.line_id : null,
            allocated_minor: toNum(a.allocated_minor, 0),
            surplus_minor: toNum(a.surplus_minor, 0),
            credit_voucher_key:
              typeof a.credit_voucher_key === 'string' ? a.credit_voucher_key : null,
            created_at: toNullableIsoTs(a.created_at) ?? nowIso(),
          }));

        return toJson({
          dispute: disputeDto,
          credited_minor: disputeDto.credited_minor,
          surplus_minor: disputeDto.surplus_minor,
          remaining_minor: Math.max(0, disputeDto.claimed_minor - disputeDto.credited_minor),
          allocations: matchingRows,
          idempotent_replay: true,
        });
      }

      const now = nowIso();
      const updated = await conditionalUpdateVersioned(
        srv.entities.DisputeAction,
        String(disputeRow.id),
        disputeDto.expected_version,
        {
          credited_minor: reconciled.new_credited_minor,
          surplus_minor: reconciled.new_surplus_minor,
          status: reconciled.new_status,
          updated_date: now,
        }
      );

      const createdAllocs: Array<{
        id: string;
        dispute_id: string;
        line_id: string | null;
        allocated_minor: number;
        surplus_minor: number;
        credit_voucher_key: string | null;
        created_at: string;
      }> = [];

      if (reconciled.line_allocations.length > 0) {
        for (let i = 0; i < reconciled.line_allocations.length; i += 1) {
          const la = reconciled.line_allocations[i]!;
          const surplusForRow = i === 0 ? reconciled.surplus_added_minor : 0;
          const allocId = newUuid();
          await srv.entities.DisputeCreditAllocation.create(
            omitNullish({
              vw_id: allocId,
              org_id: session.org_id,
              dispute_id: disputeId,
              line_id: la.line_id,
              allocated_minor: la.allocated_minor,
              surplus_minor: surplusForRow,
              credit_voucher_key: reconciled.credit_voucher_key ?? undefined,
              proof_ref: parsed.proof_ref,
              proof_object_id: parsed.proof_object_id ?? undefined,
              created_by: session.user_id,
              created_at: now,
            })
          );
          createdAllocs.push({
            id: allocId,
            dispute_id: disputeId,
            line_id: la.line_id,
            allocated_minor: la.allocated_minor,
            surplus_minor: surplusForRow,
            credit_voucher_key: reconciled.credit_voucher_key,
            created_at: now,
          });
        }
      } else {
        const allocId = newUuid();
        await srv.entities.DisputeCreditAllocation.create(
          omitNullish({
            vw_id: allocId,
            org_id: session.org_id,
            dispute_id: disputeId,
            allocated_minor: reconciled.applied_credit_minor,
            surplus_minor: reconciled.surplus_added_minor,
            credit_voucher_key: reconciled.credit_voucher_key ?? undefined,
            proof_ref: parsed.proof_ref,
            proof_object_id: parsed.proof_object_id ?? undefined,
            created_by: session.user_id,
            created_at: now,
          })
        );
        createdAllocs.push({
          id: allocId,
          dispute_id: disputeId,
          line_id: null,
          allocated_minor: reconciled.applied_credit_minor,
          surplus_minor: reconciled.surplus_added_minor,
          credit_voucher_key: reconciled.credit_voucher_key,
          created_at: now,
        });
      }

      const allAllocsAfter = [...existingAllocRows, ...createdAllocs];
      const latestRevNum = toNum(auditRow.latest_revision, 1);
      const revRows = await filterAllByQuery(srv.entities.InvoiceRevision, {
        org_id: session.org_id,
        audit_id: auditId,
        revision_number: latestRevNum,
      });
      const currentRevisionId = revRows[0]
        ? toDtoId(revRows[0])
        : auditRow.current_revision_id
          ? String(auditRow.current_revision_id)
          : null;
      const findingRows = await filterAllByQuery(srv.entities.Finding, {
        audit_id: auditId,
        ...(currentRevisionId ? { revision_id: currentRevisionId } : {}),
      });
      for (const fr of findingRows) {
        const lineId = String(fr.line_id ?? '');
        const lineTotalCredited = allAllocsAfter
          .filter((a) => String(a.line_id ?? '') === lineId)
          .reduce((acc, a) => acc + toNum(a.allocated_minor, 0), 0);
        const deltaMinor = toNum(fr.possible_minor ?? fr.validated_minor ?? fr.delta_minor, 0);
        if (lineTotalCredited > 0 || reconciled.new_status === 'credited_full') {
          const newFindingStatus =
            reconciled.new_status === 'credited_full' ||
            (deltaMinor > 0 && lineTotalCredited >= deltaMinor)
              ? 'credited'
              : fr.status;
          await srv.entities.Finding.update(
            String(fr.id),
            omitNullish({
              credited_minor:
                lineTotalCredited > 0
                  ? lineTotalCredited
                  : reconciled.new_status === 'credited_full'
                    ? deltaMinor
                    : undefined,
              status: newFindingStatus,
            })
          );
        }
      }

      return toJson({
        dispute: mapDisputeDto(updated),
        credited_minor: reconciled.new_credited_minor,
        surplus_minor: reconciled.new_surplus_minor,
        remaining_minor: reconciled.remaining_minor,
        allocations: createdAllocs,
        idempotent_replay: false,
      });
    }

    if (action === 'deny_dispute') {
      if (!canApproveDisputes(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot deny disputes`
        );
      }

      const disputeId = zodParse(UuidSchema, body.dispute_id);
      const parsed = zodParse(DenyDisputeRequestSchema, body);
      const disputeRow = await findOneByVwId(
        srv.entities.DisputeAction,
        disputeId,
        session.org_id
      );
      if (!disputeRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Dispute "${disputeId}" not found`);
      }

      const auditId = String(disputeRow.audit_id);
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

      const disputeDto = mapDisputeDto(disputeRow);
      assertDisputeTransition(disputeDto.status, 'denied');

      const now = nowIso();
      const updated = await conditionalUpdateVersioned(
        srv.entities.DisputeAction,
        String(disputeRow.id),
        parsed.expected_version,
        {
          status: 'denied',
          denial_reason: parsed.denial_reason,
          updated_date: now,
        }
      );

      await srv.entities.Approval.create(
        omitNullish({
          vw_id: newUuid(),
          org_id: session.org_id,
          dispute_id: disputeId,
          audit_id: auditId,
          action: 'deny',
          approved_by: session.user_id,
          package_digest: disputeDto.package_digest,
          expected_version: parsed.expected_version,
          status: 'revoked',
          revoked_reason: parsed.denial_reason,
          comment: parsed.denial_reason,
          created_at: now,
        })
      );

      const latestRevNum = toNum(auditRow.latest_revision, 1);
      const revRows = await filterAllByQuery(srv.entities.InvoiceRevision, {
        org_id: session.org_id,
        audit_id: auditId,
        revision_number: latestRevNum,
      });
      const currentRevisionId = revRows[0]
        ? toDtoId(revRows[0])
        : auditRow.current_revision_id
          ? String(auditRow.current_revision_id)
          : null;
      const findingRows = await filterAllByQuery(srv.entities.Finding, {
        audit_id: auditId,
        ...(currentRevisionId ? { revision_id: currentRevisionId } : {}),
      });
      for (const pl of disputeDto.package_payload.lines) {
        const fr = findingRows.find((f) => String(f.line_id ?? '') === pl.line_id);
        if (fr && (fr.status === 'disputed' || fr.status === 'validated')) {
          await srv.entities.Finding.update(String(fr.id), {
            status: 'denied',
          });
        }
      }

      return toJson(mapDisputeDto(updated));
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
