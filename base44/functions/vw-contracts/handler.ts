import {
  canViewFinancials,
  computePackageDigest,
  CreateContractReviewRequestSchema,
  PublishContractReviewRequestSchema,
  RetireContractRuleRequestSchema,
  UpdateContractReviewClausesRequestSchema,
  UuidSchema,
  type ProposedContractClause,
} from '../../shared/contracts/index.ts';
import {
  invalidateDisputeOnEvidenceChange,
  validateContractDateRange,
  validateContractReviewForPublication,
} from '../../shared/domain/index.ts';
import { getContractTemplates } from '../../shared/rules/index.ts';
import { extractContractClauseProposals } from '../../shared/adapters/index.ts';
import {
  assertValidStoredObject,
  conditionalUpdateVersioned,
  emitTraceSpan,
  fetchPrivateObjectBytes,
  findOneByVwId,
  handleFunctionError,
  jsonErrorResponse,
  mapContractReviewDto,
  mapContractRuleDto,
  mapDisputeDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toDtoId,
  toNullableCivilDate,
  VeriWasteError,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

export async function handleContractsRequest(
  req: Request,
  client: Base44ClientLike
): Promise<Response> {
  let traceId: string | undefined;
  try {
    const session = await resolveAuthenticatedSession(client);
    const parsed = await parseRequestPayload(req);
    traceId = parsed.traceId;
    const action = parsed.action || 'list_reviews';

    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot access contract reviews or rules`
      );
    }

    if (action === 'create_review') {
      const body = zodParse(CreateContractReviewRequestSchema, parsed.body);
      const siteId = body.site_id ?? null;

      if (
        (body.precedence_tier === 10 && siteId === null) ||
        (body.precedence_tier === 20 && siteId !== null)
      ) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `precedence_tier=${body.precedence_tier} is incompatible with site_id=${String(siteId)}`
        );
      }

      const dateCheck = validateContractDateRange(body.effective_from, body.effective_to ?? null);
      if (!dateCheck.valid) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          dateCheck.message || 'Invalid contract effective date range',
          { reason_code: dateCheck.reason_code }
        );
      }

      if (siteId) {
        const site = await findOneByVwId(client.asServiceRole.entities.Site, siteId, session.org_id);
        if (!site) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
        }
      }

      const obj = await assertValidStoredObject(
        client,
        session.org_id,
        body.object_id,
        null,
        'Object'
      );
      if (String(obj.purpose) !== 'contract_pdf') {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `Object "${body.object_id}" has purpose "${String(obj.purpose)}"; contract reviews require purpose="contract_pdf"`,
          { reason_code: 'INVALID_OBJECT_PURPOSE_FOR_CONTRACT_REVIEW', purpose: obj.purpose }
        );
      }

      let proposedClauses: ProposedContractClause[] = (body.proposed_clauses ?? []).map((c) => ({
        ...c,
        priority: c.priority ?? 100,
      }));
      if (proposedClauses.length === 0 && obj.file_uri) {
        try {
          const pdfBytes = await fetchPrivateObjectBytes(client, String(obj.file_uri));
          const extracted = await extractContractClauseProposals(pdfBytes, {
            runProfile: 'synthetic_local',
            replayMode: true,
          });
          proposedClauses = [...extracted.proposals];
        } catch {
          proposedClauses = [];
        }
      }

      const reviewId = newUuid();
      const ts = nowIso();
      const created = await client.asServiceRole.entities.ContractReview.create(
        omitNullish({
          vw_id: reviewId,
          org_id: session.org_id,
          site_id: siteId,
          object_id: body.object_id,
          vendor_name: body.vendor_name,
          vendor_account_number: body.vendor_account_number,
          contract_code: body.contract_code,
          currency: (body.currency ?? session.org_currency ?? 'USD').toUpperCase(),
          precedence_tier: body.precedence_tier,
          effective_from: body.effective_from,
          effective_to: body.effective_to ?? null,
          status: 'draft',
          proposed_clauses: proposedClauses,
          reviewer_notes: body.reviewer_notes ?? null,
          expected_version: 1,
          created_by: session.user_id,
          created_at: ts,
          updated_at: ts,
        })
      );

      return Response.json(mapContractReviewDto(created), { status: 201 });
    }

    if (action === 'list_reviews') {
      const siteFilter =
        typeof parsed.body.site_id === 'string' && UuidSchema.safeParse(parsed.body.site_id).success
          ? parsed.body.site_id
          : null;
      const statusFilter =
        typeof parsed.body.status === 'string' && parsed.body.status.trim()
          ? parsed.body.status.trim()
          : null;

      const query: Record<string, unknown> = { org_id: session.org_id };
      if (siteFilter) query.site_id = siteFilter;
      if (statusFilter) query.status = statusFilter;

      const rows = await client.asServiceRole.entities.ContractReview.filter(
        query,
        '-created_at',
        500
      );
      return Response.json({ reviews: rows.map((r) => mapContractReviewDto(r)) });
    }

    if (action === 'get_review') {
      const reviewId = zodParse(UuidSchema, parsed.body.review_id ?? parsed.body.id);
      const revRow = await findOneByVwId(
        client.asServiceRole.entities.ContractReview,
        reviewId,
        session.org_id
      );
      if (!revRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Contract review "${reviewId}" not found`);
      }
      const ruleRows = await client.asServiceRole.entities.ContractRule.filter({
        org_id: session.org_id,
        contract_review_id: reviewId,
      });
      const review = mapContractReviewDto(revRow);
      const rules = ruleRows
        .map((r) => mapContractRuleDto(r))
        .sort((a, b) => b.priority - a.priority || a.rule_id.localeCompare(b.rule_id));

      return Response.json({ ...review, review, rules });
    }

    if (action === 'update_clauses') {
      const reviewId = zodParse(UuidSchema, parsed.body.review_id ?? parsed.body.id);
      const body = zodParse(UpdateContractReviewClausesRequestSchema, parsed.body);

      const curRow = await findOneByVwId(
        client.asServiceRole.entities.ContractReview,
        reviewId,
        session.org_id
      );
      if (!curRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Contract review "${reviewId}" not found`);
      }
      const current = mapContractReviewDto(curRow);
      if (current.expected_version !== body.expected_version) {
        throw new VeriWasteError(
          'VW_VERSION_CONFLICT',
          `Contract review version conflict: expected ${current.expected_version}, got ${body.expected_version}`
        );
      }
      if (current.status !== 'draft' && current.status !== 'in_review') {
        throw new VeriWasteError(
          'VW_VERSION_CONFLICT',
          `Cannot edit contract review in status "${current.status}"`
        );
      }

      const nextEffFrom = body.effective_from ?? current.effective_from;
      const nextEffTo =
        body.effective_to !== undefined ? body.effective_to : current.effective_to;
      const dateCheck = validateContractDateRange(nextEffFrom, nextEffTo);
      if (!dateCheck.valid) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          dateCheck.message || 'Invalid contract date range',
          { reason_code: dateCheck.reason_code }
        );
      }

      const updatedRow = await conditionalUpdateVersioned(
        client.asServiceRole.entities.ContractReview,
        curRow.id,
        body.expected_version,
        {
          proposed_clauses: body.proposed_clauses,
          reviewer_notes: body.reviewer_notes ?? current.reviewer_notes,
          effective_from: nextEffFrom,
          effective_to: nextEffTo,
          status: 'in_review',
        },
        nextEffTo === null ? { effective_to: '' } : undefined
      );

      return Response.json(mapContractReviewDto(updatedRow));
    }

    if (action === 'publish_review') {
      const reviewId = zodParse(UuidSchema, parsed.body.review_id ?? parsed.body.id);
      const body = zodParse(PublishContractReviewRequestSchema, parsed.body);

      const revRow = await findOneByVwId(
        client.asServiceRole.entities.ContractReview,
        reviewId,
        session.org_id
      );
      if (!revRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Contract review "${reviewId}" not found`);
      }
      const review = mapContractReviewDto(revRow);
      if (review.expected_version !== body.expected_version) {
        throw new VeriWasteError(
          'VW_VERSION_CONFLICT',
          `Contract review version conflict: expected ${review.expected_version}, got ${body.expected_version}`
        );
      }

      const existingRuleRows = await client.asServiceRole.entities.ContractRule.filter({
        org_id: session.org_id,
        status: 'approved',
      });
      const existingApprovedRules = existingRuleRows.map((r) => mapContractRuleDto(r));

      const sameCodeRows = await client.asServiceRole.entities.ContractRule.filter({
        org_id: session.org_id,
        contract_code: review.contract_code,
      });
      const maxRev = sameCodeRows.reduce(
        (max, r) => Math.max(max, Number(r.revision ?? 0)),
        0
      );
      const nextRevision = maxRev + 1;
      const publishedAt = nowIso();

      const pubCheck = validateContractReviewForPublication({
        review,
        existing_approved_rules: existingApprovedRules,
        templates: getContractTemplates(),
        revision: nextRevision,
        approved_by: session.user_id,
        now_iso: publishedAt,
      });

      if (!pubCheck.valid) {
        if (pubCheck.status_code === 409) {
          throw new VeriWasteError(
            'VW_VERSION_CONFLICT',
            pubCheck.message || 'Contract publication conflict',
            { reason_code: pubCheck.reason_code, overlaps: pubCheck.overlaps }
          );
        }
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          pubCheck.message || 'Invalid contract review clauses for publication',
          { reason_code: pubCheck.reason_code }
        );
      }

      // Claim ContractReview version atomically FIRST so concurrent publish requests cannot double-insert rules
      const updatedRevRow = await conditionalUpdateVersioned(
        client.asServiceRole.entities.ContractReview,
        revRow.id,
        body.expected_version,
        {
          status: 'published',
          reviewer_notes: body.reviewer_notes ?? review.reviewer_notes,
          published_by: session.user_id,
          published_at: publishedAt,
        }
      );

      const publishedRuleIds: string[] = [];
      for (const rule of pubCheck.candidate_rules) {
        await client.asServiceRole.entities.ContractRule.create(
          omitNullish({
            vw_id: rule.id,
            org_id: rule.org_id,
            site_id: rule.site_id,
            contract_code: rule.contract_code,
            revision: rule.revision,
            rule_id: rule.rule_id,
            rule_type: rule.rule_type,
            page_number: rule.page_number,
            clause_text: rule.clause_text,
            typed_rule: rule.typed_rule,
            unit: rule.unit,
            priority: rule.priority,
            precedence_tier: rule.precedence_tier ?? review.precedence_tier,
            contract_review_id: review.id,
            source_object_id: review.object_id,
            vendor_account_number: review.vendor_account_number,
            effective_from: rule.effective_from,
            effective_to: rule.effective_to,
            status: 'approved',
            citation: rule.citation,
            approved_by: session.user_id,
            approved_at: publishedAt,
            publication_event_id: pubCheck.publication_event_id,
            publication_digest: pubCheck.publication_digest,
            created_at: publishedAt,
          })
        );
        publishedRuleIds.push(rule.id);
      }

      // Invalidate pre-dispatch disputes/approvals & flag pre-dispatch audits on affected sites
      const [allSites, allAudits, preDisputes] = await Promise.all([
        client.asServiceRole.entities.Site.filter({ org_id: session.org_id }),
        client.asServiceRole.entities.InvoiceAudit.filter({ org_id: session.org_id }),
        client.asServiceRole.entities.DisputeAction.filter({
          org_id: session.org_id,
          status: { $in: ['draft', 'ready', 'approved', 'queued'] },
        }),
      ]);

      const siteById = new Map(allSites.map((s) => [toDtoId(s), s]));
      const auditById = new Map(allAudits.map((a) => [toDtoId(a), a]));

      const matchesScope = (siteId: string): boolean => {
        if (review.site_id !== null) return siteId === review.site_id;
        const s = siteById.get(siteId);
        return Boolean(
          s &&
            String(s.vendor_account_number ?? '').toLowerCase() ===
              review.vendor_account_number.toLowerCase()
        );
      };

      const invalidatedDisputeIds: string[] = [];
      for (const dRow of preDisputes) {
        const dispute = mapDisputeDto(dRow);
        if (!matchesScope(dispute.site_id)) continue;

        const audit = auditById.get(dispute.audit_id);
        const periodStart = audit ? toNullableCivilDate(audit.billing_period_start) : null;
        const periodEnd = audit ? toNullableCivilDate(audit.billing_period_end) : null;
        const overlapsWindow =
          !periodStart ||
          !periodEnd ||
          (periodEnd >= review.effective_from &&
            (review.effective_to === null || periodStart <= review.effective_to));
        if (!overlapsWindow) continue;

        const activeApprovals = await client.asServiceRole.entities.Approval.filter({
          org_id: session.org_id,
          dispute_id: dispute.id,
          status: 'active',
        });
        let revokedApprovalId: string | null = null;
        for (const app of activeApprovals) {
          await client.asServiceRole.entities.Approval.update(app.id, {
            status: 'revoked',
            revoked_reason: `Contract review ${review.id} published (${pubCheck.publication_event_id})`,
          });
          if (!revokedApprovalId) revokedApprovalId = toDtoId(app);
        }

        const pendingOutboxes = await client.asServiceRole.entities.OutboxMessage.filter({
          org_id: session.org_id,
          aggregate_id: dispute.id,
          status: { $in: ['pending', 'dispatching'] },
        });
        for (const ob of pendingOutboxes) {
          await client.asServiceRole.entities.OutboxMessage.update(ob.id, {
            status: 'failed',
            updated_at: nowIso(),
          });
        }

        const updatedPayload = {
          ...dispute.package_payload,
          draft_summary: `${dispute.package_payload.draft_summary ?? ''} [Invalidated by contract publication ${pubCheck.publication_event_id}]`.trim(),
        };

        const inv = invalidateDisputeOnEvidenceChange({
          dispute,
          updated_package_payload: updatedPayload,
          reason: `Contract publication ${pubCheck.publication_event_id}`,
          triggered_by_event_id: pubCheck.publication_event_id!,
          active_approval_id: revokedApprovalId,
          target_status: 'needs_evidence',
        });
        if (!inv.invalidated) continue;

        const newDigest = computePackageDigest(updatedPayload);
        await client.asServiceRole.entities.DisputeAction.updateMany(
          { id: dRow.id, expected_version: dispute.expected_version },
          {
            $set: {
              status: inv.new_status,
              expected_version: inv.new_expected_version,
              package_payload: updatedPayload,
              package_digest: newDigest,
              updated_at: nowIso(),
            },
            $unset: { approved_by: '', approved_at: '' },
          }
        );

        await emitTraceSpan(client, {
          orgId: session.org_id,
          siteId: dispute.site_id,
          traceId: parsed.traceId,
          actorRole: session.role,
          agentName: 'Guardian',
          toolName: 'contracts.invalidate_dispute',
          decision: 'BLOCK',
          reasonCode: 'PACKAGE_INVALIDATED_ON_CONTRACT_PUBLISH',
          metadata: {
            event_type: 'PackageInvalidated',
            dispute_id: dispute.id,
            publication_event_id: pubCheck.publication_event_id,
            revoked_approval_id: revokedApprovalId,
          },
        });

        invalidatedDisputeIds.push(dispute.id);
      }

      // Flag pre-dispatch audits without sent/credited disputes as pending_revalidation
      const sentDisputes = await client.asServiceRole.entities.DisputeAction.filter({
        org_id: session.org_id,
        status: {
          $in: ['sent', 'acknowledged', 'delivery_unknown', 'credited_partial', 'credited_full'],
        },
      });
      const auditsWithSent = new Set(sentDisputes.map((d) => String(d.audit_id)));
      for (const aRow of allAudits) {
        const aId = toDtoId(aRow);
        const aStatus = String(aRow.status ?? '');
        if (
          ['extracted', 'in_review', 'ready'].includes(aStatus) &&
          matchesScope(String(aRow.site_id)) &&
          !auditsWithSent.has(aId)
        ) {
          await client.asServiceRole.entities.InvoiceAudit.update(aRow.id, {
            revalidation_status: 'pending_revalidation',
            updated_at: nowIso(),
          });
        }
      }

      return Response.json({
        review: mapContractReviewDto(updatedRevRow),
        published_rule_ids: publishedRuleIds,
        publication_event_id: pubCheck.publication_event_id!,
        publication_digest: pubCheck.publication_digest!,
        invalidated_dispute_ids: invalidatedDisputeIds,
      });
    }

    if (action === 'list_rules') {
      const siteFilter =
        typeof parsed.body.site_id === 'string' && UuidSchema.safeParse(parsed.body.site_id).success
          ? parsed.body.site_id
          : null;
      const statusFilter =
        typeof parsed.body.status === 'string' && parsed.body.status.trim()
          ? parsed.body.status.trim()
          : null;

      const query: Record<string, unknown> = { org_id: session.org_id };
      if (statusFilter) query.status = statusFilter;

      const rows = await client.asServiceRole.entities.ContractRule.filter(query, undefined, 1000);
      const rules = rows
        .map((r) => mapContractRuleDto(r))
        .filter((r) => !siteFilter || r.site_id === siteFilter || r.site_id === null)
        .sort(
          (a, b) =>
            (a.precedence_tier ?? 10) - (b.precedence_tier ?? 10) ||
            b.priority - a.priority ||
            b.effective_from.localeCompare(a.effective_from)
        );

      return Response.json({ rules });
    }

    if (action === 'retire_rule') {
      const ruleId = zodParse(UuidSchema, parsed.body.rule_id ?? parsed.body.id);
      zodParse(RetireContractRuleRequestSchema, {
        reason: parsed.body.reason ?? 'Retired by reviewer',
      });

      const ruleRow = await findOneByVwId(
        client.asServiceRole.entities.ContractRule,
        ruleId,
        session.org_id
      );
      if (!ruleRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Contract rule "${ruleId}" not found`);
      }

      const updated = await client.asServiceRole.entities.ContractRule.update(ruleRow.id, {
        status: 'superseded',
        retired_at: nowIso(),
        retired_by: session.user_id,
      });

      return Response.json(mapContractRuleDto(updated));
    }

    return jsonErrorResponse('VW_VALIDATION_ERROR', `Unsupported action "${action}"`, traceId);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
