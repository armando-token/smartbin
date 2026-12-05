import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  canCaptureEvidence,
  canConfirmEvidence,
  computePackageDigest,
  ConfirmEvidenceRequestSchema,
  CreateEvidenceRequestSchema,
  hasSiteAccess,
  ResolveEvidenceLinkRequestSchema,
  UuidSchema,
  VeriWasteError,
  type ConfirmationStatus,
} from '@veriwaste/contracts';
import {
  invalidateDisputeOnEvidenceChange,
  utcIsoToLocalCivilDate,
} from '@veriwaste/domain';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import { toCivilDateString, withTenantTx } from '../db.js';
import {
  mapBinPhotoEvidenceRow,
  mapDisputeRow,
  mapEvidenceLinkRow,
} from '../mappers.js';
import { scrubTraceMetadata } from '../scrub.js';

export function registerEvidenceRoutes(app: FastifyInstance, pool: Pool): void {
  app.post('/api/v1/evidence', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canCaptureEvidence(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot capture bin photo evidence`
      );
    }

    const body = CreateEvidenceRequestSchema.parse(request.body);
    if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    const rawIdempotencyKey = request.headers['idempotency-key'];
    const idempotencyKey =
      typeof rawIdempotencyKey === 'string' && rawIdempotencyKey.trim().length > 0
        ? `evidence:${rawIdempotencyKey.trim()}`
        : null;

    const capturedLocalDate = utcIsoToLocalCivilDate(
      body.captured_at_utc,
      session.org_timezone || 'America/Los_Angeles'
    );

    const requestSha256 = createHash('sha256')
      .update(
        `${session.org_id}|${body.site_id}|${body.bin_id}|${body.stream}|${body.phase}|${body.object_id}`
      )
      .digest('hex');

    const result = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        if (idempotencyKey) {
          const idemRes = await client.query<{
            request_sha256: string;
            response_status: number;
            response_body: Record<string, unknown>;
          }>(
            `SELECT request_sha256, response_status, response_body
             FROM upload_idempotency
             WHERE org_id = $1 AND idempotency_key = $2`,
            [session.org_id, idempotencyKey]
          );
          if (idemRes.rows[0]) {
            if (idemRes.rows[0].request_sha256 !== requestSha256) {
              throw new VeriWasteError(
                'VW_IDEMPOTENCY_CONFLICT',
                'Idempotency-Key reused with different evidence payload'
              );
            }
            return {
              status: idemRes.rows[0].response_status,
              body: idemRes.rows[0].response_body,
            };
          }
        }

        const siteRes = await client.query<{ id: string }>(
          'SELECT id FROM sites WHERE id = $1',
          [body.site_id]
        );
        if (siteRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
        }

        const objRes = await client.query<{
          id: string;
          sha256: string;
          sanitized_rel_path: string | null;
        }>(
          `SELECT id, sha256, sanitized_rel_path
           FROM stored_objects
           WHERE id = $1 AND status IN ('committed', 'available', 'confirmed')`,
          [body.object_id]
        );
        const obj = objRes.rows[0];
        if (!obj) {
          throw new VeriWasteError('VW_NOT_FOUND', `Object "${body.object_id}" not found`);
        }

        if (body.session_id) {
          const sessCheck = await client.query<{ id: string }>(
            'SELECT id FROM field_capture_sessions WHERE id = $1 AND site_id = $2',
            [body.session_id, body.site_id]
          );
          if (sessCheck.rows.length === 0) {
            throw new VeriWasteError(
              'VW_NOT_FOUND',
              `Field capture session "${body.session_id}" not found for site`
            );
          }
        }

        // Check duplicate image_sha256 on same site
        const dupRes = await client.query<{ id: string }>(
          `SELECT id FROM bin_photo_evidence
           WHERE org_id = $1 AND site_id = $2 AND image_sha256 = $3
           LIMIT 1`,
          [session.org_id, body.site_id, obj.sha256]
        );
        const isDuplicate = dupRes.rows.length > 0;

        const evidenceId = randomUUID();
        const qualityStatus = body.quality_status ?? 'ok';
        const confirmationStatus: ConfirmationStatus = isDuplicate
          ? 'rejected_duplicate'
          : qualityStatus === 'blurry' ||
              qualityStatus === 'dark' ||
              qualityStatus === 'occluded' ||
              qualityStatus === 'unreadable'
            ? 'abstained'
            : 'proposed';

        const abstentionReason = isDuplicate
          ? `EXACT_SHA256_DUPLICATE:${dupRes.rows[0]!.id}`
          : confirmationStatus === 'abstained'
            ? `PHOTO_QUALITY_${qualityStatus.toUpperCase()}`
            : null;

        const insertRes = await client.query(
          `INSERT INTO bin_photo_evidence (
             id, org_id, site_id, bin_id, stream, captured_at_utc, captured_local_date,
             phase, object_id, sanitized_object_id, image_sha256, quality_status, fill_band,
             proposed_labels, confirmation_status, abstention_reason, expected_version,
             session_id, source_mode
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 1, $17, $18)
           RETURNING *`,
          [
            evidenceId,
            session.org_id,
            body.site_id,
            body.bin_id,
            body.stream,
            body.captured_at_utc,
            capturedLocalDate,
            body.phase,
            body.object_id,
            obj.sanitized_rel_path ? body.object_id : null,
            obj.sha256,
            qualityStatus,
            body.fill_band ?? 'unknown',
            JSON.stringify(body.proposed_labels ?? []),
            confirmationStatus,
            abstentionReason,
            body.session_id ?? null,
            body.source_mode ?? 'legacy_api',
          ]
        );

        const dto = mapBinPhotoEvidenceRow(insertRes.rows[0]!);

        if (idempotencyKey) {
          await client.query(
            `INSERT INTO upload_idempotency (
               id, org_id, user_id, idempotency_key, request_sha256, response_status, response_body
             ) VALUES ($1, $2, $3, $4, $5, 201, $6)`,
            [
              randomUUID(),
              session.org_id,
              session.user_id,
              idempotencyKey,
              requestSha256,
              JSON.stringify(dto),
            ]
          );
        }

        return { status: 201, body: dto };
      }
    );

    return reply.status(result.status).send(result.body);
  });

  app.post('/api/v1/evidence/:id/confirm', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canConfirmEvidence(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot confirm bin photo evidence`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid evidence id');
    }
    const evidenceId = idParsed.data;
    const body = ConfirmEvidenceRequestSchema.parse(request.body);

    const evidenceConfirmedEventId = randomUUID();
    const evEventTraceId = request.traceId;

    // Single atomic transaction:
    // 1. Confirm evidence & append correction log strictly under caller RLS
    // 2. Elevate app.system_actor = 'worker_system' in the SAME tx to revoke approvals,
    //    fail pending outbox rows, and invalidate affected pre-dispatch disputes (zero TOCTOU window)
    const { evidence, invalidatedDisputeIds } = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const curRes = await client.query(
          `SELECT * FROM bin_photo_evidence WHERE id = $1 FOR UPDATE`,
          [evidenceId]
        );
        const curRow = curRes.rows[0];
        if (!curRow) {
          throw new VeriWasteError('VW_NOT_FOUND', `Evidence "${evidenceId}" not found`);
        }
        const current = mapBinPhotoEvidenceRow(curRow);

        if (current.expected_version !== body.expected_version) {
          throw new VeriWasteError(
            'VW_VERSION_CONFLICT',
            `Evidence version conflict: expected ${current.expected_version}, got ${body.expected_version}`
          );
        }

        const isNonOkQuality =
          body.quality_status === 'blurry' ||
          body.quality_status === 'dark' ||
          body.quality_status === 'occluded' ||
          body.quality_status === 'unreadable' ||
          body.quality_status === 'wrong_bin';

        const proposedCodes = current.proposed_labels.map((l) => l.material_code).sort().join(',');
        const confirmedCodes = body.confirmed_labels.map((l) => l.material_code).sort().join(',');
        const labelsChanged = proposedCodes !== confirmedCodes || current.quality_status !== body.quality_status;

        let nextStatus: ConfirmationStatus;
        if (current.confirmation_status === 'rejected_duplicate') {
          nextStatus = 'rejected_duplicate';
        } else if (isNonOkQuality || body.abstention_reason) {
          nextStatus = 'abstained';
        } else if (labelsChanged) {
          nextStatus = 'corrected';
        } else {
          nextStatus = 'confirmed';
        }

        const reason =
          body.reason?.trim() ||
          body.abstention_reason?.trim() ||
          `Confirmed as ${nextStatus} (${body.quality_status})`;

        await client.query(
          `INSERT INTO evidence_correction_logs (
             id, org_id, site_id, evidence_id, prior_labels, new_labels,
             prior_quality_status, new_quality_status, reason, corrected_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            randomUUID(),
            session.org_id,
            current.site_id,
            current.id,
            JSON.stringify(current.confirmed_labels ?? current.proposed_labels),
            JSON.stringify(body.confirmed_labels),
            current.quality_status,
            body.quality_status,
            reason,
            session.user_id,
          ]
        );

        const updRes = await client.query(
          `UPDATE bin_photo_evidence
           SET confirmed_labels = $2,
               quality_status = $3,
               fill_band = COALESCE($4, fill_band),
               confirmation_status = $5,
               abstention_reason = $6,
               expected_version = expected_version + 1,
               confirmed_by = $7,
               confirmed_at = now()
           WHERE id = $1
           RETURNING *`,
          [
            current.id,
            JSON.stringify(body.confirmed_labels),
            body.quality_status,
            body.fill_band ?? null,
            nextStatus,
            body.abstention_reason ?? current.abstention_reason,
            session.user_id,
          ]
        );

        const updatedEv = mapBinPhotoEvidenceRow(updRes.rows[0]!);

        // Elevate system actor within the SAME transaction (still bound to session.org_id)
        await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);

        await client.query(
          `INSERT INTO agent_trace_logs (
             id, org_id, site_id, trace_id, span_id, actor_role, agent_name,
             tool_name, prompt_version, model_id, model_version, latency_ms,
             cost_usd, cost_is_estimated, decision, reason_code, metadata_scrubbed, is_replay
           ) VALUES ($1, $2, $3, $4, $5, $6, 'VisualAnalyst', 'evidence.confirm', '1.0.0', 'deterministic', '1.0', 0, 0, false, $7, $8, $9, false)`,
          [
            randomUUID(),
            session.org_id,
            updatedEv.site_id,
            evEventTraceId,
            randomUUID(),
            session.role,
            updatedEv.confirmation_status === 'abstained' ? 'ABSTAIN' : 'COMPLETE',
            `EVIDENCE_${updatedEv.confirmation_status.toUpperCase()}`,
            JSON.stringify(
              scrubTraceMetadata({
                event_id: evidenceConfirmedEventId,
                event_type: 'EvidenceConfirmed',
                evidence_id: updatedEv.id,
                site_id: updatedEv.site_id,
                quality_status: updatedEv.quality_status,
                confirmation_status: updatedEv.confirmation_status,
                version: updatedEv.expected_version,
              })
            ),
          ]
        );

        // Auto-open idempotent corrective action when confirming prohibited-material visual evidence (F4)
        if (updatedEv.confirmation_status === 'confirmed' || updatedEv.confirmation_status === 'corrected') {
          const prohibitedLabel = (body.confirmed_labels ?? []).find((lbl) => {
            const rec = lbl as unknown as Record<string, unknown>;
            const cat = typeof rec.category === 'string' ? rec.category.toLowerCase() : '';
            const code =
              typeof rec.material_code === 'string'
                ? rec.material_code.toLowerCase()
                : typeof rec.code === 'string'
                  ? rec.code.toLowerCase()
                  : '';
            const labelText = typeof rec.label === 'string' ? rec.label.toLowerCase() : '';
            return (
              cat === 'prohibited' ||
              cat === 'contaminant' ||
              /glass_in_compost|e_?waste|hazmat|contam|prohibited/.test(code) ||
              /glass_in_compost|e_?waste|hazmat|contam|prohibited/.test(labelText)
            );
          }) as Record<string, unknown> | undefined;

          if (prohibitedLabel) {
            const existingCa = await client.query<{ id: string }>(
              `SELECT id FROM corrective_actions
               WHERE org_id = $1 AND source_evidence_id = $2
               LIMIT 1`,
              [session.org_id, updatedEv.id]
            );
            if (existingCa.rows.length === 0) {
              const rawCode =
                prohibitedLabel.material_code ?? prohibitedLabel.code ?? prohibitedLabel.label;
              const materialCode =
                typeof rawCode === 'string' && rawCode.trim()
                  ? rawCode.trim()
                  : 'PROHIBITED_MATERIAL';
              await client.query(
                `INSERT INTO corrective_actions (
                   id, org_id, site_id, stream, issue_type, material_code,
                   instruction, status, source_evidence_id
                 ) VALUES ($1, $2, $3, $4, 'contamination', $5, $6, 'open', $7)`,
                [
                  randomUUID(),
                  session.org_id,
                  updatedEv.site_id,
                  updatedEv.stream,
                  materialCode,
                  `Remove prohibited/contamination material (${materialCode}) detected in confirmed evidence for bin ${updatedEv.bin_id}`,
                  updatedEv.id,
                ]
              );
            }
          }
        }

        // Find disputes in pre-dispatch statuses on this site
        const dispRes = await client.query(
          `SELECT d.*, a.billing_period_start, a.billing_period_end
           FROM dispute_actions d
           JOIN invoice_audits a ON a.org_id = d.org_id AND a.id = d.audit_id
           WHERE d.org_id = $1
             AND d.site_id = $2
             AND d.status IN ('approved', 'queued', 'ready', 'draft')
           FOR UPDATE OF d`,
          [session.org_id, updatedEv.site_id]
        );

        const invalidatedIds: string[] = [];

        for (const row of dispRes.rows) {
          const dispute = mapDisputeRow(row);
          const linkCheck = await client.query<{ id: string }>(
            `SELECT id FROM evidence_links
             WHERE org_id = $1 AND audit_id = $2 AND photo_evidence_id = $3
             LIMIT 1`,
            [session.org_id, dispute.audit_id, updatedEv.id]
          );
          const referencedInPayload = dispute.package_payload.lines.some((ln) =>
            ln.evidence_ids.includes(updatedEv.id)
          );
          const periodStart = row.billing_period_start
            ? toCivilDateString(row.billing_period_start)
            : null;
          const periodEnd = row.billing_period_end
            ? toCivilDateString(row.billing_period_end)
            : null;
          const inWindow =
            periodStart &&
            periodEnd &&
            updatedEv.captured_local_date >= periodStart &&
            updatedEv.captured_local_date <= periodEnd;

          const isLinkedOrInWindow =
            linkCheck.rows.length > 0 || referencedInPayload || Boolean(inWindow);

          if (!isLinkedOrInWindow) continue;
          const isApprovedOrQueued =
            dispute.status === 'approved' || dispute.status === 'queued';
          if (
            !isApprovedOrQueued &&
            updatedEv.confirmation_status !== 'corrected' &&
            updatedEv.confirmation_status !== 'abstained'
          ) {
            continue;
          }

          const appRes = await client.query<{ id: string }>(
            `UPDATE approvals
             SET status = 'revoked',
                 revoked_reason = $3
             WHERE org_id = $1 AND dispute_id = $2 AND status = 'active'
             RETURNING id`,
            [
              session.org_id,
              dispute.id,
              `Evidence ${updatedEv.id} modified/confirmed (${updatedEv.confirmation_status})`,
            ]
          );
          const revokedApprovalId = appRes.rows[0]?.id ?? null;

          // Cancel pending/dispatching outbox rows for this dispute so dispatcher never sends stale package
          await client.query(
            `UPDATE outbox
             SET status = 'failed',
                 updated_at = now()
             WHERE org_id = $1 AND aggregate_id = $2 AND status IN ('pending', 'dispatching')`,
            [session.org_id, dispute.id]
          );

          const updatedPayload = {
            ...dispute.package_payload,
            draft_summary: `${dispute.package_payload.draft_summary ?? ''} [Invalidated by evidence ${updatedEv.id} v${updatedEv.expected_version}]`.trim(),
          };

          const inv = invalidateDisputeOnEvidenceChange({
            dispute,
            updated_package_payload: updatedPayload,
            reason,
            triggered_by_event_id: evidenceConfirmedEventId,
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
             ) VALUES ($1, $2, $3, $4, $5, $6, 'Guardian', 'disputes.invalidate_package', '1.0.0', 'deterministic', '1.0', 0, 0, false, 'BLOCK', 'PACKAGE_INVALIDATED_ON_EVIDENCE_CHANGE', $7, false)`,
            [
              randomUUID(),
              session.org_id,
              dispute.site_id,
              evEventTraceId,
              randomUUID(),
              session.role,
              JSON.stringify(
                scrubTraceMetadata({
                  event_type: 'PackageInvalidated',
                  dispute_id: dispute.id,
                  revoked_approval_id: revokedApprovalId,
                  prior_digest: inv.prior_digest,
                  new_digest: newDigest,
                })
              ),
            ]
          );

          invalidatedIds.push(dispute.id);
        }

        return {
          evidence: updatedEv,
          invalidatedDisputeIds: invalidatedIds,
        };
      }
    );

    return reply.status(200).send({
      evidence,
      invalidated_dispute_ids: invalidatedDisputeIds,
    });
  });

  app.post('/api/v1/evidence/links/:id/resolve', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canConfirmEvidence(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot resolve evidence links`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid evidence link id');
    }
    const linkId = idParsed.data;
    const body = ResolveEvidenceLinkRequestSchema.parse(request.body);

    const updatedLink = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const curRes = await client.query(
          `SELECT * FROM evidence_links WHERE id = $1 FOR UPDATE`,
          [linkId]
        );
        if (curRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Evidence link "${linkId}" not found`);
        }

        if (body.selected_photo_id) {
          const photoCheck = await client.query<{ id: string }>(
            `SELECT id FROM bin_photo_evidence WHERE id = $1`,
            [body.selected_photo_id]
          );
          if (photoCheck.rows.length === 0) {
            throw new VeriWasteError(
              'VW_NOT_FOUND',
              `Selected photo evidence "${body.selected_photo_id}" not found`
            );
          }
        }

        if (body.selected_ticket_id) {
          const ticketCheck = await client.query<{ id: string }>(
            `SELECT id FROM weight_tickets WHERE id = $1`,
            [body.selected_ticket_id]
          );
          if (ticketCheck.rows.length === 0) {
            throw new VeriWasteError(
              'VW_NOT_FOUND',
              `Selected weight ticket "${body.selected_ticket_id}" not found`
            );
          }
        }

        const updRes = await client.query(
          `UPDATE evidence_links
           SET photo_evidence_id = COALESCE($2, photo_evidence_id),
               weight_ticket_id = COALESCE($3, weight_ticket_id),
               match_status = $4,
               confidence = CASE WHEN $4 = 'MATCHED' THEN 0.950 ELSE confidence END,
               resolved_by = $5,
               resolution_reason = $6
           WHERE id = $1
           RETURNING *`,
          [
            linkId,
            body.selected_photo_id ?? null,
            body.selected_ticket_id ?? null,
            body.match_status,
            session.user_id,
            body.resolution_reason,
          ]
        );
        const mapped = mapEvidenceLinkRow(updRes.rows[0]!);

        if (mapped.line_id) {
          await client.query(`SELECT set_config('app.system_actor', 'worker_system', true)`);
          await client.query(
            `UPDATE invoice_lines SET evidence_status = $2 WHERE id = $1`,
            [mapped.line_id, mapped.match_status]
          );
          if (mapped.match_status === 'MATCHED') {
            await client.query(
              `UPDATE findings
               SET evidence_status = 'MATCHED',
                   validated_minor = possible_minor,
                   status = CASE WHEN status = 'possible' THEN 'validated' ELSE status END
               WHERE line_id = $1 AND status IN ('possible', 'in_review')`,
              [mapped.line_id]
            );
          } else {
            await client.query(
              `UPDATE findings SET evidence_status = $2 WHERE line_id = $1`,
              [mapped.line_id, mapped.match_status]
            );
          }
        }

        return mapped;
      }
    );

    return reply.status(200).send(updatedLink);
  });
}
