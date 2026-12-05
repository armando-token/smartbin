import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { extractContractClauseProposals, LocalObjectStore } from '@veriwaste/adapters';
import {
  canViewFinancials,
  computePackageDigest,
  CreateContractReviewRequestSchema,
  PublishContractReviewRequestSchema,
  RetireContractRuleRequestSchema,
  UpdateContractReviewClausesRequestSchema,
  UuidSchema,
  VeriWasteError,
  type ProposedContractClause,
} from '@veriwaste/contracts';
import {
  invalidateDisputeOnEvidenceChange,
  validateContractDateRange,
  validateContractReviewForPublication,
} from '@veriwaste/domain';
import { getContractTemplates } from '@veriwaste/rules';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import type { ApiConfig } from '../config.js';
import { toCivilDateString, withTenantTx } from '../db.js';
import { mapContractReviewRow, mapContractRuleRow, mapDisputeRow } from '../mappers.js';
import { scrubTraceMetadata } from '../scrub.js';

export function registerContractRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  objectStore: LocalObjectStore
): void {
  app.post('/api/v1/contracts/reviews', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot create contract reviews`
      );
    }

    const body = CreateContractReviewRequestSchema.parse(request.body);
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

    const dateCheck = validateContractDateRange(
      body.effective_from,
      body.effective_to ?? null
    );
    if (!dateCheck.valid) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        dateCheck.message || 'Invalid contract effective date range',
        { reason_code: dateCheck.reason_code }
      );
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
        if (siteId) {
          const siteRes = await client.query<{ id: string }>(
            'SELECT id FROM sites WHERE id = $1',
            [siteId]
          );
          if (siteRes.rows.length === 0) {
            throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
          }
        }

        const objRes = await client.query<{
          id: string;
          purpose: string;
          storage_rel_path: string;
          status: string;
        }>(
          `SELECT id, purpose, storage_rel_path, status
           FROM stored_objects
           WHERE id = $1 AND status IN ('committed', 'available', 'confirmed')`,
          [body.object_id]
        );
        const obj = objRes.rows[0];
        if (!obj) {
          throw new VeriWasteError('VW_NOT_FOUND', `Object "${body.object_id}" not found`);
        }
        if (obj.purpose !== 'contract_pdf') {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            `Object "${body.object_id}" has purpose "${obj.purpose}"; contract reviews require purpose="contract_pdf"`,
            { reason_code: 'INVALID_OBJECT_PURPOSE_FOR_CONTRACT_REVIEW', purpose: obj.purpose }
          );
        }

        let proposedClauses: ProposedContractClause[] = [...body.proposed_clauses];
        if (proposedClauses.length === 0) {
          try {
            const pdfBytes = objectStore.readBytes(session.org_id, obj.storage_rel_path);
            const extracted = await extractContractClauseProposals(pdfBytes, {
              runProfile: config.runProfile,
              replayMode: config.replayMode,
            });
            proposedClauses = [...extracted.proposals];
          } catch {
            proposedClauses = [];
          }
        }

        const reviewId = randomUUID();
        const insRes = await client.query(
          `INSERT INTO contract_reviews (
             id, org_id, site_id, object_id, vendor_name, vendor_account_number,
             contract_code, currency, precedence_tier, effective_from, effective_to,
             status, proposed_clauses, reviewer_notes, expected_version, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'draft', $12, $13, 1, $14)
           RETURNING *`,
          [
            reviewId,
            session.org_id,
            siteId,
            body.object_id,
            body.vendor_name,
            body.vendor_account_number,
            body.contract_code,
            (body.currency ?? session.org_currency ?? 'USD').toUpperCase(),
            body.precedence_tier,
            body.effective_from,
            body.effective_to ?? null,
            JSON.stringify(proposedClauses),
            body.reviewer_notes ?? null,
            session.user_id,
          ]
        );

        return mapContractReviewRow(insRes.rows[0]!);
      }
    );

    return reply.status(201).send(created);
  });

  app.get('/api/v1/contracts/reviews', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot view contract reviews`
      );
    }

    const query = request.query as { site_id?: string; status?: string };
    const siteFilter =
      query.site_id && UuidSchema.safeParse(query.site_id).success ? query.site_id : null;
    const statusFilter = query.status?.trim() || null;

    const reviews = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM contract_reviews
           WHERE ($1::uuid IS NULL OR site_id = $1::uuid)
             AND ($2::text IS NULL OR status = $2::text)
           ORDER BY created_at DESC`,
          [siteFilter, statusFilter]
        );
        return res.rows.map((r) => mapContractReviewRow(r));
      }
    );

    return reply.status(200).send({ reviews });
  });

  app.get('/api/v1/contracts/reviews/:id', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot view contract reviews`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid contract review id');
    }
    const reviewId = idParsed.data;

    const detail = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const revRes = await client.query(
          `SELECT * FROM contract_reviews WHERE id = $1`,
          [reviewId]
        );
        if (revRes.rows.length === 0) return null;
        const ruleRes = await client.query(
          `SELECT * FROM contract_rules WHERE contract_review_id = $1 ORDER BY priority DESC, rule_id ASC`,
          [reviewId]
        );
        return {
          review: mapContractReviewRow(revRes.rows[0]!),
          rules: ruleRes.rows.map((r) => mapContractRuleRow(r)),
        };
      }
    );

    if (!detail) {
      throw new VeriWasteError('VW_NOT_FOUND', `Contract review "${reviewId}" not found`);
    }

    return reply.status(200).send(detail);
  });

  app.patch('/api/v1/contracts/reviews/:id', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot edit contract reviews`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid contract review id');
    }
    const reviewId = idParsed.data;
    const body = UpdateContractReviewClausesRequestSchema.parse(request.body);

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
          `SELECT * FROM contract_reviews WHERE id = $1 FOR UPDATE`,
          [reviewId]
        );
        if (curRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Contract review "${reviewId}" not found`);
        }
        const current = mapContractReviewRow(curRes.rows[0]!);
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

        const updRes = await client.query(
          `UPDATE contract_reviews
           SET proposed_clauses = $2,
               reviewer_notes = COALESCE($3, reviewer_notes),
               effective_from = $4,
               effective_to = $5,
               status = 'in_review',
               expected_version = expected_version + 1,
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [
            reviewId,
            JSON.stringify(body.proposed_clauses),
            body.reviewer_notes ?? null,
            nextEffFrom,
            nextEffTo,
          ]
        );
        return mapContractReviewRow(updRes.rows[0]!);
      }
    );

    return reply.status(200).send(updated);
  });

  app.post('/api/v1/contracts/reviews/:id/publish', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot publish contract reviews`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid contract review id');
    }
    const reviewId = idParsed.data;
    const body = PublishContractReviewRequestSchema.parse(request.body);
    const traceId = request.traceId;
    const templates = getContractTemplates();

    const result = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const revRes = await client.query(
          `SELECT * FROM contract_reviews WHERE id = $1 FOR UPDATE`,
          [reviewId]
        );
        if (revRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Contract review "${reviewId}" not found`);
        }
        const review = mapContractReviewRow(revRes.rows[0]!);
        if (review.expected_version !== body.expected_version) {
          throw new VeriWasteError(
            'VW_VERSION_CONFLICT',
            `Contract review version conflict: expected ${review.expected_version}, got ${body.expected_version}`
          );
        }

        const existingRulesRes = await client.query(
          `SELECT * FROM contract_rules WHERE org_id = $1 AND status = 'approved'`,
          [session.org_id]
        );
        const existingApprovedRules = existingRulesRes.rows.map((r) => mapContractRuleRow(r));

        const maxRevRes = await client.query<{ max_rev: number | null }>(
          `SELECT MAX(revision) AS max_rev FROM contract_rules
           WHERE org_id = $1 AND contract_code = $2`,
          [session.org_id, review.contract_code]
        );
        const nextRevision = (maxRevRes.rows[0]?.max_rev ?? 0) + 1;
        const nowIso = new Date().toISOString();

        const pubCheck = validateContractReviewForPublication({
          review,
          existing_approved_rules: existingApprovedRules,
          templates,
          revision: nextRevision,
          approved_by: session.user_id,
          now_iso: nowIso,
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

        const publishedRuleIds: string[] = [];
        for (const rule of pubCheck.candidate_rules) {
          await client.query(
            `INSERT INTO contract_rules (
               id, org_id, site_id, contract_code, revision, rule_id, rule_type,
               page_number, clause_text, typed_rule, unit, priority, precedence_tier,
               contract_review_id, source_object_id, vendor_account_number,
               effective_from, effective_to, status, citation, approved_by, approved_at,
               publication_event_id, publication_digest
             ) VALUES (
               $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
               $14, $15, $16, $17, $18, 'approved', $19, $20, $21, $22, $23
             )`,
            [
              rule.id,
              rule.org_id,
              rule.site_id,
              rule.contract_code,
              rule.revision,
              rule.rule_id,
              rule.rule_type,
              rule.page_number,
              rule.clause_text,
              JSON.stringify(rule.typed_rule),
              rule.unit,
              rule.priority,
              rule.precedence_tier ?? review.precedence_tier,
              review.id,
              review.object_id,
              review.vendor_account_number,
              rule.effective_from,
              rule.effective_to,
              rule.citation,
              session.user_id,
              nowIso,
              pubCheck.publication_event_id,
              pubCheck.publication_digest,
            ]
          );
          publishedRuleIds.push(rule.id);
        }

        const updRevRes = await client.query(
          `UPDATE contract_reviews
           SET status = 'published',
               reviewer_notes = COALESCE($2, reviewer_notes),
               expected_version = expected_version + 1,
               published_by = $3,
               published_at = $4,
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [review.id, body.reviewer_notes ?? null, session.user_id, nowIso]
        );

        // Invalidate pre-dispatch disputes/approvals & flag pre-dispatch audits on affected sites
        await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);

        const dispRes = await client.query(
          `SELECT d.*, a.billing_period_start, a.billing_period_end, s.vendor_account_number AS site_acct
           FROM dispute_actions d
           JOIN invoice_audits a ON a.org_id = d.org_id AND a.id = d.audit_id
           JOIN sites s ON s.org_id = d.org_id AND s.id = d.site_id
           WHERE d.org_id = $1
             AND d.status IN ('draft', 'ready', 'approved', 'queued')
             AND (
               ($2::uuid IS NOT NULL AND d.site_id = $2::uuid)
               OR ($2::uuid IS NULL AND lower(s.vendor_account_number) = lower($3))
             )
           FOR UPDATE OF d`,
          [session.org_id, review.site_id, review.vendor_account_number]
        );

        const invalidatedDisputeIds: string[] = [];
        for (const row of dispRes.rows) {
          const periodStart = row.billing_period_start
            ? toCivilDateString(row.billing_period_start)
            : null;
          const periodEnd = row.billing_period_end
            ? toCivilDateString(row.billing_period_end)
            : null;
          const overlapsWindow =
            !periodStart ||
            !periodEnd ||
            (periodEnd >= review.effective_from &&
              (review.effective_to === null || periodStart <= review.effective_to));
          if (!overlapsWindow) continue;

          const dispute = mapDisputeRow(row);
          const appRes = await client.query<{ id: string }>(
            `UPDATE approvals
             SET status = 'revoked',
                 revoked_reason = $3
             WHERE org_id = $1 AND dispute_id = $2 AND status = 'active'
             RETURNING id`,
            [
              session.org_id,
              dispute.id,
              `Contract review ${review.id} published (${pubCheck.publication_event_id})`,
            ]
          );
          const revokedApprovalId = appRes.rows[0]?.id ?? null;

          await client.query(
            `UPDATE outbox
             SET status = 'failed',
                 updated_at = now()
             WHERE org_id = $1 AND aggregate_id = $2 AND status IN ('pending', 'dispatching')`,
            [session.org_id, dispute.id]
          );

          const updatedPayload = {
            ...dispute.package_payload,
            draft_summary: `${dispute.package_payload.draft_summary ?? ''} [Invalidated by contract publication ${pubCheck.publication_event_id}]`.trim(),
          };

          const inv = invalidateDisputeOnEvidenceChange({
            dispute,
            updated_package_payload: updatedPayload,
            reason: `Contract publication ${pubCheck.publication_event_id}`,
            triggered_by_event_id: pubCheck.publication_event_id,
            active_approval_id: revokedApprovalId,
            target_status: 'needs_evidence',
          });
          if (!inv.invalidated) continue;

          const newDigest = computePackageDigest(updatedPayload);
          await client.query(
            `UPDATE dispute_actions
             SET status = $2,
                 expected_version = $3,
                 package_payload = $4,
                 package_digest = $5,
                 approved_by = NULL,
                 approved_at = NULL,
                 updated_at = now()
             WHERE id = $1`,
            [
              dispute.id,
              inv.new_status,
              inv.new_expected_version,
              JSON.stringify(updatedPayload),
              newDigest,
            ]
          );

          await client.query(
            `INSERT INTO agent_trace_logs (
               id, org_id, site_id, trace_id, span_id, actor_role, agent_name,
               tool_name, prompt_version, model_id, model_version, latency_ms,
               cost_usd, cost_is_estimated, decision, reason_code, metadata_scrubbed, is_replay
             ) VALUES ($1, $2, $3, $4, $5, $6, 'Guardian', 'contracts.invalidate_dispute', '1.0.0', 'deterministic', '1.0', 0, 0, false, 'BLOCK', 'PACKAGE_INVALIDATED_ON_CONTRACT_PUBLISH', $7, false)`,
            [
              randomUUID(),
              session.org_id,
              dispute.site_id,
              traceId,
              randomUUID(),
              session.role,
              JSON.stringify(
                scrubTraceMetadata({
                  event_type: 'PackageInvalidated',
                  dispute_id: dispute.id,
                  publication_event_id: pubCheck.publication_event_id,
                  revoked_approval_id: revokedApprovalId,
                })
              ),
            ]
          );

          invalidatedDisputeIds.push(dispute.id);
        }

        // Flag pre-dispatch audits (without sent/credited disputes) as pending_revalidation
        await client.query(
          `UPDATE invoice_audits a
           SET revalidation_status = 'pending_revalidation',
               updated_at = now()
           FROM sites s
           WHERE a.org_id = $1
             AND s.org_id = a.org_id AND s.id = a.site_id
             AND a.status IN ('extracted', 'in_review', 'ready')
             AND (
               ($2::uuid IS NOT NULL AND a.site_id = $2::uuid)
               OR ($2::uuid IS NULL AND lower(s.vendor_account_number) = lower($3))
             )
             AND NOT EXISTS (
               SELECT 1 FROM dispute_actions d
               WHERE d.org_id = a.org_id AND d.audit_id = a.id
                 AND d.status IN ('sent', 'acknowledged', 'delivery_unknown', 'credited_partial', 'credited_full')
             )`,
          [session.org_id, review.site_id, review.vendor_account_number]
        );

        return {
          review: mapContractReviewRow(updRevRes.rows[0]!),
          published_rule_ids: publishedRuleIds,
          publication_event_id: pubCheck.publication_event_id!,
          publication_digest: pubCheck.publication_digest!,
          invalidated_dispute_ids: invalidatedDisputeIds,
        };
      }
    );

    return reply.status(200).send(result);
  });

  app.post('/api/v1/contracts/rules/:id/retire', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot retire contract rules`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid contract rule id');
    }
    const ruleId = idParsed.data;
    const body = RetireContractRuleRequestSchema.parse(request.body);
    void body.reason;

    const retired = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const curRes = await client.query(
          `SELECT * FROM contract_rules WHERE id = $1 FOR UPDATE`,
          [ruleId]
        );
        if (curRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Contract rule "${ruleId}" not found`);
        }
        const updRes = await client.query(
          `UPDATE contract_rules
           SET status = 'superseded',
               retired_at = now(),
               retired_by = $2
           WHERE id = $1
           RETURNING *`,
          [ruleId, session.user_id]
        );
        return mapContractRuleRow(updRes.rows[0]!);
      }
    );

    return reply.status(200).send(retired);
  });

  app.get('/api/v1/contracts/rules', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot view contract rules`
      );
    }

    const query = request.query as { site_id?: string; status?: string };
    const siteFilter =
      query.site_id && UuidSchema.safeParse(query.site_id).success ? query.site_id : null;
    const statusFilter = query.status?.trim() || null;

    const rules = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM contract_rules
           WHERE ($1::uuid IS NULL OR site_id = $1::uuid OR site_id IS NULL)
             AND ($2::text IS NULL OR status = $2::text)
           ORDER BY precedence_tier ASC, priority DESC, effective_from DESC`,
          [siteFilter, statusFilter]
        );
        return res.rows.map((r) => mapContractRuleRow(r));
      }
    );

    return reply.status(200).send({ rules });
  });
}
