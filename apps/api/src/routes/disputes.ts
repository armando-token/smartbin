import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { evaluateChannelPolicy } from '@veriwaste/adapters';
import {
  ApproveDisputeRequestSchema,
  canApproveDisputes,
  canCreateDispute,
  canReconcileCredits,
  computePackageDigest,
  CreateDisputeRequestSchema,
  DenyDisputeRequestSchema,
  RecordCreditRequestSchema,
  UuidSchema,
  VeriWasteError,
  type DisputePackagePayload,
  type OutboundPolicy,
} from '@veriwaste/contracts';
import {
  assertDisputeTransition,
  computeDisputeSealingDigest,
  reconcileDisputeCredit,
  validateDisputeApproval,
} from '@veriwaste/domain';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import type { ApiConfig } from '../config.js';
import { toCivilDateString, toNumber, withTenantTx } from '../db.js';
import { mapDisputeRow, mapFindingRow, mapInvoiceLineRow } from '../mappers.js';
import { scrubTraceMetadata } from '../scrub.js';

export function registerDisputeRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig
): void {
  app.post('/api/v1/disputes', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canCreateDispute(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot create dispute drafts`
      );
    }

    const body = CreateDisputeRequestSchema.parse(request.body);

    const created = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const auditRes = await client.query<{
          id: string;
          site_id: string;
          vendor_name: string | null;
          vendor_account_number: string | null;
          latest_revision: number;
          billing_period_start: Date | string | null;
          billing_period_end: Date | string | null;
          status: string;
        }>(
          `SELECT id, site_id, vendor_name, vendor_account_number, latest_revision,
                  billing_period_start, billing_period_end, status
           FROM invoice_audits WHERE id = $1`,
          [body.audit_id]
        );
        const audit = auditRes.rows[0];
        if (!audit) {
          throw new VeriWasteError('VW_NOT_FOUND', `Audit "${body.audit_id}" not found`);
        }
        if (audit.status === 'blocked') {
          throw new VeriWasteError(
            'VW_EVIDENCE_REQUIRED',
            'Cannot create dispute on a blocked audit'
          );
        }

        const siteRes = await client.query<{
          name: string;
          vendor_name: string;
          vendor_account_number: string;
        }>(
          `SELECT name, vendor_name, vendor_account_number FROM sites WHERE id = $1`,
          [audit.site_id]
        );
        const site = siteRes.rows[0]!;

        const findRes = await client.query(
          `SELECT * FROM findings WHERE audit_id = $1 AND id = ANY($2::uuid[])`,
          [audit.id, body.finding_ids]
        );
        if (findRes.rows.length !== body.finding_ids.length) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            'One or more requested findings not found in this audit'
          );
        }

        const findings = findRes.rows.map((r) => mapFindingRow(r));
        for (const f of findings) {
          if (f.status !== 'validated' || f.validated_minor <= 0) {
            throw new VeriWasteError(
              'VW_EVIDENCE_REQUIRED',
              `Finding "${f.finding_code}" (status=${f.status}) is not validated for dispute`
            );
          }
        }

        const lineIds = findings
          .map((f) => f.line_id)
          .filter((id): id is string => id !== null);
        const lineRes = await client.query(
          `SELECT * FROM invoice_lines WHERE audit_id = $1 AND id = ANY($2::uuid[])`,
          [audit.id, lineIds]
        );
        const lineById = new Map(
          lineRes.rows.map((r) => {
            const mapped = mapInvoiceLineRow(r);
            return [mapped.id, mapped];
          })
        );

        const linkRes = await client.query<{
          line_id: string;
          photo_evidence_id: string | null;
          weight_ticket_id: string | null;
        }>(
          `SELECT line_id, photo_evidence_id, weight_ticket_id
           FROM evidence_links
           WHERE audit_id = $1 AND line_id = ANY($2::uuid[])`,
          [audit.id, lineIds]
        );

        const packageLines: DisputePackagePayload['lines'] = [];
        let totalClaimedMinor = 0;

        for (const f of findings) {
          const line = f.line_id ? lineById.get(f.line_id) : undefined;
          const evIds = linkRes.rows
            .filter((lk) => lk.line_id === f.line_id)
            .flatMap((lk) => [lk.photo_evidence_id, lk.weight_ticket_id])
            .filter((id): id is string => id !== null);

          totalClaimedMinor += f.validated_minor;

          packageLines.push({
            line_id: line?.id ?? f.id,
            line_number: line?.line_number ?? 1,
            service_date: line?.service_date ?? null,
            description: line?.description ?? f.summary,
            billed_minor: line?.billed_minor ?? f.validated_minor,
            expected_minor: line?.expected_minor ?? 0,
            delta_minor: f.validated_minor,
            formula: f.formula_text,
            citations: f.citations,
            evidence_ids: evIds,
          });
        }

        const periodStart = audit.billing_period_start
          ? toCivilDateString(audit.billing_period_start)
          : new Date().toISOString().slice(0, 10);
        const periodEnd = audit.billing_period_end
          ? toCivilDateString(audit.billing_period_end)
          : periodStart;

        const packagePayload: DisputePackagePayload = {
          account_number: audit.vendor_account_number ?? site.vendor_account_number,
          vendor_name: audit.vendor_name ?? site.vendor_name,
          site_id: audit.site_id,
          site_name: site.name,
          billing_period_start: periodStart,
          billing_period_end: periodEnd,
          currency: session.org_currency || 'USD',
          lines: packageLines,
          total_claimed_minor: totalClaimedMinor,
          requested_action:
            body.requested_action ??
            `Issue credit adjustment of $${(totalClaimedMinor / 100).toFixed(2)} USD`,
          recipient_email: body.recipient_email ?? null,
          attachment_object_ids: [],
          draft_summary: `Deterministic claim for ${packageLines.length} validated finding(s) totaling $${(totalClaimedMinor / 100).toFixed(2)} USD.`,
        };

        const packageDigest = computePackageDigest(packagePayload);
        const disputeId = randomUUID();

        const insertRes = await client.query(
          `INSERT INTO dispute_actions (
             id, org_id, site_id, audit_id, revision_number, status,
             finding_ids, package_payload, package_digest, recipient_email,
             recipient_channel, expected_version, claimed_minor
           ) VALUES ($1, $2, $3, $4, $5, 'ready', $6::uuid[], $7, $8, $9, $10, 1, $11)
           RETURNING *`,
          [
            disputeId,
            session.org_id,
            audit.site_id,
            audit.id,
            audit.latest_revision,
            body.finding_ids,
            JSON.stringify(packagePayload),
            packageDigest,
            body.recipient_email ?? null,
            body.recipient_channel,
            totalClaimedMinor,
          ]
        );

        return mapDisputeRow(insertRes.rows[0]!);
      }
    );

    return reply.status(201).send(created);
  });

  app.post('/api/v1/disputes/:id/approve', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canApproveDisputes(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot approve disputes`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid dispute id');
    }
    const disputeId = idParsed.data;
    const body = ApproveDisputeRequestSchema.parse(request.body);
    const traceId = request.traceId;

    // Atomic approval + outbox enqueue inside ONE transaction with FOR UPDATE row lock (E08)
    const approved = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const dispRes = await client.query(
          `SELECT * FROM dispute_actions WHERE id = $1 FOR UPDATE`,
          [disputeId]
        );
        if (dispRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Dispute "${disputeId}" not found`);
        }
        const dispute = mapDisputeRow(dispRes.rows[0]!);

        // Verify audit is not blocked and check Guardian policy
        const auditRes = await client.query<{
          status: string;
          vendor_name: string | null;
          vendor_account_number: string | null;
        }>(
          `SELECT status, vendor_name, vendor_account_number
           FROM invoice_audits WHERE id = $1`,
          [dispute.audit_id]
        );
        const audit = auditRes.rows[0];
        if (!audit || audit.status === 'blocked') {
          throw new VeriWasteError(
            'VW_EVIDENCE_REQUIRED',
            'Guardian blocked approval: underlying audit is blocked'
          );
        }

        // Check active findings still validated and not in_review/abstained
        const findRes = await client.query<{
          id: string;
          line_id: string | null;
          status: string;
          validated_minor: string | number;
        }>(
          `SELECT id, line_id, status, validated_minor
           FROM findings WHERE audit_id = $1 AND id = ANY($2::uuid[])`,
          [dispute.audit_id, dispute.finding_ids]
        );
        const allFindingsValid =
          findRes.rows.length === dispute.finding_ids.length &&
          findRes.rows.every(
            (f) =>
              (f.status === 'validated' || f.status === 'disputed') &&
              toNumber(f.validated_minor, 0) > 0
          );

        // Re-verify underlying invoice lines (not abstained, expected_minor not null) & evidence status (FIN-17)
        const lineIds = dispute.package_payload.lines.map((l) => l.line_id);
        let linesAndEvidenceValid = true;
        if (lineIds.length > 0) {
          const lineRes = await client.query(
            `SELECT * FROM invoice_lines WHERE audit_id = $1 AND id = ANY($2::uuid[])`,
            [dispute.audit_id, lineIds]
          );
          const dbLines = lineRes.rows.map((r) => mapInvoiceLineRow(r));
          if (
            dbLines.some(
              (l) =>
                l.abstained ||
                l.expected_minor === null ||
                l.delta_minor === null ||
                l.delta_minor <= 0
            )
          ) {
            linesAndEvidenceValid = false;
          }

          const evidenceIds = [
            ...new Set(dispute.package_payload.lines.flatMap((l) => l.evidence_ids)),
          ];
          if (evidenceIds.length > 0) {
            const photoRes = await client.query<{
              id: string;
              confirmation_status: string;
            }>(
              `SELECT id, confirmation_status FROM bin_photo_evidence WHERE id = ANY($1::uuid[])`,
              [evidenceIds]
            );
            if (
              photoRes.rows.some(
                (p) =>
                  p.confirmation_status === 'abstained' ||
                  p.confirmation_status === 'rejected_duplicate' ||
                  p.confirmation_status === 'rejected_out_of_scope'
              )
            ) {
              linesAndEvidenceValid = false;
            }
          }
        }

        const siteRes = await client.query<{
          service_config: { credit_window_days?: number } | null;
        }>(`SELECT service_config FROM sites WHERE id = $1`, [dispute.site_id]);
        const creditWindowDays = siteRes.rows[0]?.service_config?.credit_window_days ?? 30;

        // Recompute sealing digest over lines, evidence refs, deadline policy, amount, and recipient
        const sealingInput = {
          account_number: dispute.package_payload.account_number,
          vendor_name: dispute.package_payload.vendor_name,
          site_id: dispute.site_id,
          currency: dispute.package_payload.currency || session.org_currency || 'USD',
          total_claimed_minor: dispute.package_payload.total_claimed_minor,
          recipient_email: body.recipient_email,
          recipient_channel: body.recipient_channel,
          credit_window_days: creditWindowDays,
          attachment_object_ids: dispute.package_payload.attachment_object_ids ?? [],
          lines: dispute.package_payload.lines.map((l) => ({
            line_id: l.line_id,
            line_number: l.line_number,
            service_date: l.service_date,
            billed_minor: l.billed_minor,
            expected_minor: l.expected_minor,
            delta_minor: l.delta_minor,
            formula: l.formula,
            citations: l.citations,
            evidence_ids: l.evidence_ids,
          })),
        };
        const expectedSealingDigest = computeDisputeSealingDigest(sealingInput);

        // Check latest Guardian trace for this audit (if blocked, Guardian FAIL blocks approval)
        const guardianBlockRes = await client.query<{ decision: string; reason_code: string | null }>(
          `SELECT decision, reason_code
           FROM agent_trace_logs
           WHERE org_id = $1 AND site_id = $2 AND agent_name = 'Guardian' AND decision = 'BLOCK'
             AND metadata_scrubbed->>'audit_id' = $3
           ORDER BY created_at DESC
           LIMIT 1`,
          [session.org_id, dispute.site_id, dispute.audit_id]
        );

        const guardianDecision =
          guardianBlockRes.rows.length > 0
            ? 'BLOCK'
            : allFindingsValid && linesAndEvidenceValid
              ? 'PASS'
              : 'REVIEW';

        validateDisputeApproval({
          dispute,
          expected_version: body.expected_version,
          package_digest: body.package_digest,
          guardian_decision: guardianDecision,
          expected_sealing_digest: expectedSealingDigest,
          sealing_input: sealingInput,
        });

        // Prevent duplicate active approval on concurrent race
        const existingApp = await client.query<{ id: string }>(
          `SELECT id FROM approvals WHERE dispute_id = $1 AND status = 'active' LIMIT 1`,
          [dispute.id]
        );
        if (existingApp.rows.length > 0) {
          throw new VeriWasteError(
            'VW_APPROVAL_EXPIRED_OR_INVALID',
            `Dispute "${dispute.id}" already has an active approval`
          );
        }

        const orgRes = await client.query<{ outbound_policy: OutboundPolicy }>(
          `SELECT outbound_policy FROM organizations WHERE id = $1`,
          [session.org_id]
        );
        const outboundPolicy = orgRes.rows[0]?.outbound_policy;

        let approvedRecipients: string[] | undefined;
        if (audit.vendor_name && audit.vendor_account_number) {
          const vmRes = await client.query<{ approved_recipients: string[]; status: string }>(
            `SELECT approved_recipients, status FROM vendor_masters
             WHERE org_id = $1 AND vendor_name = $2 AND vendor_account_number = $3
             LIMIT 1`,
            [session.org_id, audit.vendor_name, audit.vendor_account_number]
          );
          if (vmRes.rows[0]) {
            if (vmRes.rows[0].status === 'frozen') {
              throw new VeriWasteError(
                'VW_FORBIDDEN',
                'VendorMaster is frozen; outbound approval blocked'
              );
            }
            if (Array.isArray(vmRes.rows[0].approved_recipients)) {
              approvedRecipients = vmRes.rows[0].approved_recipients.map(String);
            }
          }
        }

        evaluateChannelPolicy({
          runProfile: config.runProfile,
          dispatchEnabled: config.dispatchEnabled,
          channelMode: config.channelMode,
          recipientChannel: body.recipient_channel,
          recipientEmail: body.recipient_email,
          outboundPolicy,
          approvedRecipients,
        });

        const approvalId = randomUUID();
        const eventId = randomUUID();
        const outboxId = randomUUID();
        const outboxIdemKey = `dispute-approve:${dispute.id}:v${dispute.expected_version}`;

        await client.query(
          `INSERT INTO approvals (
             id, org_id, dispute_id, approved_by, package_digest, recipient_email, expected_version, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')`,
          [
            approvalId,
            session.org_id,
            dispute.id,
            session.user_id,
            body.package_digest,
            body.recipient_email,
            body.expected_version,
          ]
        );

        const updRes = await client.query(
          `UPDATE dispute_actions
           SET status = 'queued',
               recipient_email = $2,
               recipient_channel = $3,
               expected_version = expected_version + 1,
               approved_by = $4,
               approved_at = now(),
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [dispute.id, body.recipient_email, body.recipient_channel, session.user_id]
        );

        const eventPayload = {
          dispute_id: dispute.id,
          audit_id: dispute.audit_id,
          site_id: dispute.site_id,
          approval_id: approvalId,
          approved_by: session.user_id,
          package_digest: body.package_digest,
          recipient_email: body.recipient_email,
          recipient_channel: body.recipient_channel,
          claimed_minor: dispute.claimed_minor,
          expected_version: body.expected_version,
        };

        await client.query(
          `INSERT INTO outbox (
             id, org_id, aggregate_type, aggregate_id, event_id, event_type,
             schema_version, payload, status, idempotency_key
           ) VALUES ($1, $2, 'dispute', $3, $4, 'DisputeApproved', '1.0.0', $5, 'pending', $6)`,
          [
            outboxId,
            session.org_id,
            dispute.id,
            eventId,
            JSON.stringify(eventPayload),
            outboxIdemKey,
          ]
        );

        await client.query(
          `UPDATE findings SET status = 'disputed'
           WHERE audit_id = $1 AND id = ANY($2::uuid[]) AND status = 'validated'`,
          [dispute.audit_id, dispute.finding_ids]
        );

        await client.query(
          `UPDATE invoice_audits SET status = 'disputed', updated_at = now()
           WHERE id = $1 AND status IN ('ready', 'extracted', 'in_review')`,
          [dispute.audit_id]
        );

        await client.query(
          `INSERT INTO agent_trace_logs (
             id, org_id, site_id, trace_id, span_id, actor_role, agent_name,
             tool_name, prompt_version, model_id, model_version, latency_ms,
             cost_usd, cost_is_estimated, decision, reason_code, metadata_scrubbed, is_replay
           ) VALUES ($1, $2, $3, $4, $5, $6, 'Guardian', 'disputes.approve', '1.0.0', 'deterministic', '1.0', 0, 0, false, 'PASS', 'DISPUTE_APPROVED_OUTBOX_QUEUED', $7, false)`,
          [
            randomUUID(),
            session.org_id,
            dispute.site_id,
            traceId,
            randomUUID(),
            session.role,
            JSON.stringify(
              scrubTraceMetadata({
                dispute_id: dispute.id,
                approval_id: approvalId,
                outbox_id: outboxId,
                package_digest: body.package_digest,
                recipient_channel: body.recipient_channel,
              })
            ),
          ]
        );

        return mapDisputeRow(updRes.rows[0]!);
      }
    );

    return reply.status(200).send(approved);
  });

  app.post('/api/v1/disputes/:id/credits', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canReconcileCredits(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot reconcile dispute credits`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid dispute id');
    }
    const disputeId = idParsed.data;
    const body = RecordCreditRequestSchema.parse(request.body);
    const rawIdemHeader = request.headers['idempotency-key'];
    const headerVoucherKey =
      typeof rawIdemHeader === 'string' && rawIdemHeader.trim().length > 0
        ? rawIdemHeader.trim()
        : null;
    const voucherKey = body.credit_voucher_key?.trim() || headerVoucherKey || null;

    const allocSum = body.allocations.reduce((acc, a) => acc + a.amount_minor, 0);
    if (body.allocations.length > 0 && allocSum !== body.amount_minor) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `Sum of line allocations (${allocSum}) must equal amount_minor (${body.amount_minor})`
      );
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
        const dispRes = await client.query(
          `SELECT * FROM dispute_actions WHERE id = $1 FOR UPDATE`,
          [disputeId]
        );
        if (dispRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Dispute "${disputeId}" not found`);
        }
        const dispute = mapDisputeRow(dispRes.rows[0]!);

        if (body.proof_object_id) {
          const objRes = await client.query<{ id: string }>(
            `SELECT id FROM stored_objects
             WHERE id = $1 AND status IN ('committed', 'available', 'confirmed')`,
            [body.proof_object_id]
          );
          if (objRes.rows.length === 0) {
            throw new VeriWasteError(
              'VW_NOT_FOUND',
              `Proof object "${body.proof_object_id}" not found`
            );
          }
        }

        if (body.allocations.length > 0) {
          const lineIds = [...new Set(body.allocations.map((a) => a.line_id))];
          const lineCheck = await client.query<{ id: string }>(
            `SELECT id FROM invoice_lines WHERE audit_id = $1 AND id = ANY($2::uuid[])`,
            [dispute.audit_id, lineIds]
          );
          if (lineCheck.rows.length !== lineIds.length) {
            throw new VeriWasteError(
              'VW_NOT_FOUND',
              'One or more allocation line_id values not found in this audit'
            );
          }
        }

        const existingAllocRes = await client.query<{
          credit_voucher_key: string | null;
          line_id: string | null;
          allocated_minor: string | number;
          surplus_minor: string | number;
        }>(
          `SELECT credit_voucher_key, line_id, allocated_minor, surplus_minor
           FROM dispute_credit_allocations
           WHERE dispute_id = $1`,
          [dispute.id]
        );
        const existingAllocations = existingAllocRes.rows.map((r) => {
          const rawKey = r.credit_voucher_key;
          const normalizedKey =
            voucherKey && rawKey && rawKey.startsWith(`${voucherKey}::split:`)
              ? voucherKey
              : rawKey;
          return {
            credit_voucher_key: normalizedKey,
            line_id: r.line_id,
            allocated_minor: toNumber(r.allocated_minor, 0),
            surplus_minor: toNumber(r.surplus_minor, 0),
          };
        });

        const creditCurrency = (body.currency ?? dispute.package_payload.currency ?? session.org_currency ?? 'USD').toUpperCase();
        const disputeCurrency = (dispute.package_payload.currency ?? session.org_currency ?? 'USD').toUpperCase();

        const reconciled = reconcileDisputeCredit({
          dispute,
          amount_minor: body.amount_minor,
          credit_voucher_key: voucherKey,
          existing_allocations: existingAllocations,
          allocations: body.allocations,
          currency: creditCurrency,
          dispute_currency: disputeCurrency,
        });

        if (reconciled.idempotent_replay) {
          return {
            dispute,
            credited_minor: reconciled.new_credited_minor,
            surplus_minor: reconciled.new_surplus_minor,
            remaining_minor: reconciled.remaining_minor,
          };
        }

        let remainingApply = reconciled.applied_credit_minor;
        let surplusRemaining = reconciled.surplus_added_minor;
        let voucherInserted = false;

        const nextVoucherKeyForRow = (idx: number): string | null => {
          if (!voucherKey) return null;
          if (!voucherInserted) {
            voucherInserted = true;
            return voucherKey;
          }
          return `${voucherKey}::split:${idx}`;
        };

        if (body.allocations.length > 0) {
          let rowIdx = 0;
          for (const alloc of body.allocations) {
            const lineApply = Math.min(alloc.amount_minor, remainingApply);
            remainingApply -= lineApply;
            if (lineApply > 0 || (surplusRemaining > 0 && rowIdx === 0)) {
              const rowSurplus = rowIdx === 0 && lineApply > 0 ? surplusRemaining : 0;
              if (rowSurplus > 0) surplusRemaining = 0;
              await client.query(
                `INSERT INTO dispute_credit_allocations (
                   id, org_id, dispute_id, line_id, proof_object_id, proof_ref,
                   credit_voucher_key, currency, allocated_minor, surplus_minor, reconciled_by
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [
                  randomUUID(),
                  session.org_id,
                  dispute.id,
                  alloc.line_id,
                  body.proof_object_id ?? null,
                  body.proof_ref,
                  nextVoucherKeyForRow(rowIdx),
                  creditCurrency,
                  lineApply,
                  rowSurplus,
                  session.user_id,
                ]
              );
              rowIdx += 1;
            }
          }
        } else if (reconciled.applied_credit_minor > 0) {
          const rowSurplus = surplusRemaining;
          surplusRemaining = 0;
          await client.query(
            `INSERT INTO dispute_credit_allocations (
               id, org_id, dispute_id, line_id, proof_object_id, proof_ref,
               credit_voucher_key, currency, allocated_minor, surplus_minor, reconciled_by
             ) VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, $9, $10)`,
            [
              randomUUID(),
              session.org_id,
              dispute.id,
              body.proof_object_id ?? null,
              body.proof_ref,
              nextVoucherKeyForRow(0),
              creditCurrency,
              reconciled.applied_credit_minor,
              rowSurplus,
              session.user_id,
            ]
          );
        }

        // E15 / FIN-16: Route any remaining excess payment over claim to surplus row (line_id = NULL)
        if (surplusRemaining > 0) {
          await client.query(
            `INSERT INTO dispute_credit_allocations (
               id, org_id, dispute_id, line_id, proof_object_id, proof_ref,
               credit_voucher_key, currency, allocated_minor, surplus_minor, reconciled_by
             ) VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, 0, $8, $9)`,
            [
              randomUUID(),
              session.org_id,
              dispute.id,
              body.proof_object_id ?? null,
              body.proof_ref,
              nextVoucherKeyForRow(99),
              creditCurrency,
              surplusRemaining,
              session.user_id,
            ]
          );
        }

        const updRes = await client.query(
          `UPDATE dispute_actions
           SET status = $2,
               credited_minor = $3,
               surplus_minor = $4,
               expected_version = expected_version + 1,
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [
            dispute.id,
            reconciled.new_status,
            reconciled.new_credited_minor,
            reconciled.new_surplus_minor,
          ]
        );

        if (reconciled.new_status === 'credited_full') {
          await client.query(
            `UPDATE findings SET status = 'credited'
             WHERE audit_id = $1 AND id = ANY($2::uuid[])`,
            [dispute.audit_id, dispute.finding_ids]
          );
        }

        return {
          dispute: mapDisputeRow(updRes.rows[0]!),
          credited_minor: reconciled.new_credited_minor,
          surplus_minor: reconciled.new_surplus_minor,
          remaining_minor: reconciled.remaining_minor,
        };
      }
    );

    return reply.status(200).send(result);
  });

  app.post('/api/v1/disputes/:id/deny', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canApproveDisputes(session.role) && !canCreateDispute(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot record dispute denial`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid dispute id');
    }
    const disputeId = idParsed.data;
    const body = DenyDisputeRequestSchema.parse(request.body);

    const updated = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const dispRes = await client.query(
          `SELECT * FROM dispute_actions WHERE id = $1 FOR UPDATE`,
          [disputeId]
        );
        if (dispRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Dispute "${disputeId}" not found`);
        }
        const dispute = mapDisputeRow(dispRes.rows[0]!);
        if (dispute.expected_version !== body.expected_version) {
          throw new VeriWasteError(
            'VW_VERSION_CONFLICT',
            `Version conflict on dispute "${dispute.id}"`
          );
        }
        assertDisputeTransition(dispute.status, 'denied');

        const updRes = await client.query(
          `UPDATE dispute_actions
           SET status = 'denied',
               denial_reason = $2,
               expected_version = expected_version + 1,
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [dispute.id, body.denial_reason]
        );

        await client.query(
          `UPDATE findings SET status = 'denied'
           WHERE audit_id = $1 AND id = ANY($2::uuid[])`,
          [dispute.audit_id, dispute.finding_ids]
        );

        const countRes = await client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM dispute_actions WHERE id = $1`,
          [dispute.id]
        );
        void toNumber(countRes.rows[0]?.cnt, 1);

        return mapDisputeRow(updRes.rows[0]!);
      }
    );

    return reply.status(200).send(updated);
  });
}
