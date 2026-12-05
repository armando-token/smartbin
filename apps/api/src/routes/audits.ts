import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  canViewFinancials,
  CreateAuditRequestSchema,
  hasSiteAccess,
  projectAuditForRole,
  RevalidateHistoricalAuditsRequestSchema,
  UuidSchema,
  VeriWasteError,
  type AuditDetailResponse,
  type AuditListItem,
  type FinancialSummaryBuckets,
} from '@veriwaste/contracts';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import { toNumber, withTenantTx } from '../db.js';
import {
  mapAuditRevalidationRow,
  mapAuditRow,
  mapDisputeRow,
  mapEvidenceLinkRow,
  mapFindingRow,
  mapInvoiceLineRow,
  mapRevisionRow,
} from '../mappers.js';
import { scrubTraceMetadata } from '../scrub.js';

export function registerAuditRoutes(app: FastifyInstance, pool: Pool): void {
  app.post('/api/v1/audits', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" is not permitted to create invoice audits`
      );
    }

    const body = CreateAuditRequestSchema.parse(request.body);
    if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    const traceId = request.traceId;
    const runId = randomUUID();
    const auditId = randomUUID();
    const revisionId = randomUUID();
    const jobId = randomUUID();

    const result = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const siteRes = await client.query<{ id: string; vendor_account_number: string }>(
          'SELECT id, vendor_account_number FROM sites WHERE id = $1',
          [body.site_id]
        );
        const site = siteRes.rows[0];
        if (!site) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
        }

        const objRes = await client.query<{
          id: string;
          sha256: string;
          purpose: string;
          mime_type: string;
        }>(
          `SELECT id, sha256, purpose, mime_type
           FROM stored_objects
           WHERE id = $1 AND status IN ('committed', 'available', 'confirmed')`,
          [body.object_id]
        );
        const obj = objRes.rows[0];
        if (!obj) {
          throw new VeriWasteError('VW_NOT_FOUND', `Object "${body.object_id}" not found`);
        }
        if (obj.purpose !== 'invoice_pdf') {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            `Object "${body.object_id}" has purpose "${obj.purpose}"; audits require purpose="invoice_pdf"`,
            { reason_code: 'INVALID_OBJECT_PURPOSE_FOR_AUDIT', purpose: obj.purpose }
          );
        }

        // E07: Same SHA-256 on same org + site deduplicates to existing audit/revision
        const existingRev = await client.query<{
          audit_id: string;
          revision_number: number;
        }>(
          `SELECT r.audit_id, r.revision_number
           FROM invoice_revisions r
           JOIN invoice_audits a ON a.org_id = r.org_id AND a.id = r.audit_id
           WHERE r.org_id = $1 AND r.object_sha256 = $2 AND a.site_id = $3
           ORDER BY r.revision_number DESC
           LIMIT 1`,
          [session.org_id, obj.sha256, body.site_id]
        );
        if (existingRev.rows[0]) {
          return {
            status: 200 as const,
            body: {
              audit_id: existingRev.rows[0].audit_id,
              revision_number: existingRev.rows[0].revision_number,
              deduplicated: true as const,
            },
          };
        }

        // INT-05: Pin BOTH active contract_rule_ids and tariff_snapshot_ids at enqueue time
        const contractRulesRes = await client.query<{ id: string }>(
          `SELECT id FROM contract_rules
           WHERE org_id = $1
             AND status = 'approved'
             AND (
               site_id = $2
               OR (site_id IS NULL AND (vendor_account_number IS NULL OR lower(vendor_account_number) = lower($3)))
             )
           ORDER BY precedence_tier ASC, priority DESC, effective_from ASC`,
          [session.org_id, body.site_id, site.vendor_account_number]
        );
        const contractRuleIds = contractRulesRes.rows.map((r) => r.id);

        // Resolve approved tariff snapshots (for E11 mid-period coverage)
        const tariffRes = await client.query<{ id: string }>(
          `SELECT id FROM municipal_tariff_snapshots
           WHERE status = 'approved' AND (org_id IS NULL OR org_id = $1)
           ORDER BY effective_from ASC`,
          [session.org_id]
        );
        const tariffSnapshotIds = tariffRes.rows.map((r) => r.id);

        await client.query(
          `INSERT INTO invoice_audits (
             id, org_id, site_id, latest_revision, status, active_run_id, calculation_manifest
           ) VALUES ($1, $2, $3, 1, 'queued', $4, $5)`,
          [
            auditId,
            session.org_id,
            body.site_id,
            runId,
            JSON.stringify({
              queued_at: new Date().toISOString(),
              trace_id: traceId,
              pinned_contract_rule_ids: contractRuleIds,
              pinned_tariff_snapshot_ids: tariffSnapshotIds,
            }),
          ]
        );

        await client.query(
          `INSERT INTO invoice_revisions (
             id, org_id, audit_id, revision_number, object_id, object_sha256
           ) VALUES ($1, $2, $3, 1, $4, $5)`,
          [revisionId, session.org_id, auditId, body.object_id, obj.sha256]
        );

        await client.query(
          `INSERT INTO jobs (
             id, org_id, site_id, actor_user_id, actor_role, site_ids,
             job_type, aggregate_id, status, stage, payload, idempotency_key
           ) VALUES ($1, $2, $3, $4, $5, $6::uuid[], 'audit_invoice', $7, 'queued', 'queued', $8, $9)`,
          [
            jobId,
            session.org_id,
            body.site_id,
            session.user_id,
            session.role,
            session.site_ids,
            auditId,
            JSON.stringify({
              audit_id: auditId,
              revision_id: revisionId,
              object_id: body.object_id,
              object_sha256: obj.sha256,
              site_id: body.site_id,
              contract_revision: body.contract_revision ?? null,
              trace_id: traceId,
              run_id: runId,
              contract_rule_ids: contractRuleIds,
              tariff_snapshot_ids: tariffSnapshotIds,
            }),
            `audit:${auditId}:rev:1`,
          ]
        );

        await client.query(
          `INSERT INTO agent_trace_logs (
             id, org_id, site_id, trace_id, span_id, job_id, run_id,
             actor_role, agent_name, tool_name, prompt_version, model_id, model_version,
             latency_ms, cost_usd, cost_is_estimated, decision, reason_code, metadata_scrubbed, is_replay
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Coordinator', 'audits.enqueue', '1.0.0', 'deterministic', '1.0', 0, 0, false, 'COMPLETE', 'AUDIT_QUEUED', $9, false)`,
          [
            randomUUID(),
            session.org_id,
            body.site_id,
            traceId,
            randomUUID(),
            jobId,
            runId,
            session.role,
            JSON.stringify(
              scrubTraceMetadata({
                audit_id: auditId,
                site_id: body.site_id,
                revision_number: 1,
                contract_rule_count: contractRuleIds.length,
                tariff_snapshot_count: tariffSnapshotIds.length,
              })
            ),
          ]
        );

        return {
          status: 202 as const,
          body: {
            audit_id: auditId,
            revision_number: 1,
            job_id: jobId,
            trace_id: traceId,
            deduplicated: false as const,
          },
        };
      }
    );

    return reply.status(result.status).send(result.body);
  });

  app.get('/api/v1/audits', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot list financial invoice audits`
      );
    }

    const audits = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const auditRes = await client.query(
          `SELECT * FROM invoice_audits ORDER BY created_at DESC`
        );
        const items: AuditListItem[] = [];

        for (const row of auditRes.rows) {
          const audit = mapAuditRow(row);
          const fRes = await client.query<{
            possible_sum: string | null;
            validated_sum: string | null;
          }>(
            `SELECT
               COALESCE(SUM(possible_minor) FILTER (WHERE status <> 'abstained'), 0)::text AS possible_sum,
               COALESCE(SUM(validated_minor) FILTER (WHERE status IN ('validated','disputed','credited')), 0)::text AS validated_sum
             FROM findings
             WHERE audit_id = $1`,
            [audit.id]
          );
          const dRes = await client.query<{
            reclaimed_sum: string | null;
            credited_sum: string | null;
          }>(
            `SELECT
               COALESCE(SUM(claimed_minor) FILTER (WHERE status IN ('approved','queued','sent','acknowledged','delivery_unknown','credited_partial','credited_full')), 0)::text AS reclaimed_sum,
               COALESCE(SUM(credited_minor), 0)::text AS credited_sum
             FROM dispute_actions
             WHERE audit_id = $1`,
            [audit.id]
          );
          const lRes = await client.query<{
            risk_count: string;
            missing_ev_count: string;
          }>(
            `SELECT
               COUNT(*) FILTER (WHERE deadline_status IN ('risk_lt_7d','uncertain_deadline'))::text AS risk_count,
               COUNT(*) FILTER (WHERE evidence_status IN ('MISSING_EVIDENCE','AMBIGUOUS','CONTRADICTORY','BLOCKED_OUT_OF_SCOPE'))::text AS missing_ev_count
             FROM invoice_lines
             WHERE audit_id = $1`,
            [audit.id]
          );

          const buckets: FinancialSummaryBuckets = {
            possible_minor: toNumber(fRes.rows[0]?.possible_sum, 0),
            validated_minor: toNumber(fRes.rows[0]?.validated_sum, 0),
            reclaimed_minor: toNumber(dRes.rows[0]?.reclaimed_sum, 0),
            credited_minor: toNumber(dRes.rows[0]?.credited_sum, 0),
            prospective_annual_minor: 0,
          };

          items.push({
            ...audit,
            buckets,
            has_risk_lt_7d: toNumber(lRes.rows[0]?.risk_count, 0) > 0,
            missing_evidence_count: toNumber(lRes.rows[0]?.missing_ev_count, 0),
          });
        }
        return items;
      }
    );

    return reply.status(200).send({ audits });
  });

  app.get('/api/v1/audits/:id', async (request, reply) => {
    const session = requireAuthSession(request);
    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid audit id');
    }
    const auditId = idParsed.data;

    if (!canViewFinancials(session.role)) {
      // Operational roles (site_ops / zwf_partner) can only view redacted evidence links for authorized sites
      const opView = await withTenantTx(
        pool,
        {
          orgId: session.org_id,
          userId: session.user_id,
          role: session.role,
          siteIds: session.site_ids,
        },
        async (client) => {
          const linkRes = await client.query(
            `SELECT * FROM evidence_links WHERE audit_id = $1 ORDER BY created_at ASC`,
            [auditId]
          );
          if (linkRes.rows.length === 0) {
            return null;
          }
          const links = linkRes.rows.map((r) => mapEvidenceLinkRow(r));
          const siteId = links[0]!.site_id;
          return {
            audit_id: auditId,
            site_id: siteId,
            status: 'in_review' as const,
            billing_period_start: null,
            billing_period_end: null,
            evidence_links: links,
            financials_redacted: true as const,
          };
        }
      );

      if (!opView) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot access financial audit "${auditId}"`
        );
      }
      return reply.status(200).send(opView);
    }

    const detail = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client): Promise<AuditDetailResponse | null> => {
        const auditRes = await client.query(
          `SELECT * FROM invoice_audits WHERE id = $1`,
          [auditId]
        );
        if (auditRes.rows.length === 0) return null;
        const audit = mapAuditRow(auditRes.rows[0]!);

        const revRes = await client.query(
          `SELECT * FROM invoice_revisions WHERE audit_id = $1 ORDER BY revision_number ASC`,
          [auditId]
        );
        const lineRes = await client.query(
          `SELECT * FROM invoice_lines WHERE audit_id = $1 ORDER BY line_number ASC`,
          [auditId]
        );
        const findRes = await client.query(
          `SELECT * FROM findings WHERE audit_id = $1 ORDER BY created_at ASC`,
          [auditId]
        );
        const linkRes = await client.query(
          `SELECT * FROM evidence_links WHERE audit_id = $1 ORDER BY created_at ASC`,
          [auditId]
        );
        const dispRes = await client.query(
          `SELECT * FROM dispute_actions WHERE audit_id = $1 ORDER BY created_at ASC`,
          [auditId]
        );

        const revisions = revRes.rows.map((r) => mapRevisionRow(r));
        const lines = lineRes.rows.map((r) => mapInvoiceLineRow(r));
        const findings = findRes.rows.map((r) => mapFindingRow(r));
        const evidence_links = linkRes.rows.map((r) => mapEvidenceLinkRow(r));
        const disputes = dispRes.rows.map((r) => mapDisputeRow(r));

        const possible_minor = findings
          .filter((f) => f.status !== 'abstained')
          .reduce((acc, f) => acc + f.possible_minor, 0);
        const validated_minor = findings
          .filter((f) => ['validated', 'disputed', 'credited'].includes(f.status))
          .reduce((acc, f) => acc + f.validated_minor, 0);
        const reclaimed_minor = disputes
          .filter((d) =>
            [
              'approved',
              'queued',
              'sent',
              'acknowledged',
              'delivery_unknown',
              'credited_partial',
              'credited_full',
            ].includes(d.status)
          )
          .reduce((acc, d) => acc + d.claimed_minor, 0);
        const credited_minor = disputes.reduce((acc, d) => acc + d.credited_minor, 0);

        const allowed_actions: string[] = [];
        if (audit.status !== 'blocked') {
          if (findings.some((f) => f.status === 'validated')) {
            allowed_actions.push('create_dispute');
          }
          if (disputes.some((d) => d.status === 'ready')) {
            allowed_actions.push('approve_dispute');
          }
          if (
            disputes.some((d) =>
              ['sent', 'acknowledged', 'delivery_unknown', 'credited_partial'].includes(d.status)
            )
          ) {
            allowed_actions.push('record_credit');
          }
        }
        if (evidence_links.some((l) => l.match_status === 'AMBIGUOUS')) {
          allowed_actions.push('resolve_evidence_link');
        }

        return {
          audit,
          buckets: {
            possible_minor,
            validated_minor,
            reclaimed_minor,
            credited_minor,
            prospective_annual_minor: 0,
          },
          revisions,
          lines,
          findings,
          evidence_links,
          disputes,
          allowed_actions,
        };
      }
    );

    if (!detail) {
      throw new VeriWasteError('VW_NOT_FOUND', `Audit "${auditId}" not found`);
    }

    return reply.status(200).send(projectAuditForRole(detail, session.role));
  });

  app.post('/api/v1/audits/revalidate-historical', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot trigger historical audit revalidation`
      );
    }

    const body = RevalidateHistoricalAuditsRequestSchema.parse(request.body ?? {});
    const traceId = request.traceId;

    const result = await withTenantTx(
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
          latest_revision: number;
          status: string;
          vendor_account_number: string | null;
        }>(
          `SELECT a.id, a.site_id, a.latest_revision, a.status, s.vendor_account_number
           FROM invoice_audits a
           JOIN sites s ON s.org_id = a.org_id AND s.id = a.site_id
           WHERE a.org_id = $1
             AND a.status NOT IN ('queued', 'extracting')
             AND ($2::uuid[] IS NULL OR a.id = ANY($2::uuid[]))
             AND ($3::uuid IS NULL OR a.site_id = $3::uuid)
           ORDER BY a.created_at ASC`,
          [
            session.org_id,
            body.audit_ids && body.audit_ids.length > 0 ? body.audit_ids : null,
            body.site_id ?? null,
          ]
        );

        const revalidations = [];
        const enqueuedJobIds: string[] = [];
        let preservedSentCount = 0;

        for (const auditRow of auditRes.rows) {
          const revRes = await client.query<{ id: string }>(
            `SELECT id FROM invoice_revisions
             WHERE audit_id = $1
             ORDER BY revision_number DESC
             LIMIT 1`,
            [auditRow.id]
          );
          const priorRevisionId = revRes.rows[0]?.id;
          if (!priorRevisionId) continue;

          const lineRes = await client.query<{
            id: string;
            abstained: boolean;
            rule_source_type: string | null;
            contract_rule_id: string | null;
          }>(
            `SELECT id, abstained, rule_source_type, contract_rule_id
             FROM invoice_lines
             WHERE audit_id = $1 AND revision_id = $2`,
            [auditRow.id, priorRevisionId]
          );
          const lacksSourceProvenance =
            lineRes.rows.length === 0 ||
            lineRes.rows.some((l) => !l.abstained && !l.rule_source_type && !l.contract_rule_id);

          const dispRes = await client.query<{ id: string; status: string }>(
            `SELECT id, status FROM dispute_actions
             WHERE audit_id = $1
               AND status IN ('sent', 'acknowledged', 'delivery_unknown', 'credited_partial', 'credited_full')`,
            [auditRow.id]
          );
          const preservedDisputeIds = dispRes.rows.map((d) => d.id);
          const revalidationId = randomUUID();

          if (preservedDisputeIds.length > 0) {
            preservedSentCount += 1;
            const status = lacksSourceProvenance
              ? 'preserved_sent_immutable_lacks_source'
              : 'revalidated_unchanged';
            const reasonCodes = lacksSourceProvenance
              ? ['MISSING_RULE_SOURCE_TYPE', 'SENT_DISPUTE_IMMUTABLE']
              : ['SENT_DISPUTE_IMMUTABLE'];

            await client.query(
              `UPDATE invoice_audits
               SET revalidation_status = $2,
                   updated_at = now()
               WHERE id = $1`,
              [auditRow.id, lacksSourceProvenance ? 'lacks_source_provenance' : 'revalidated']
            );

            const insReval = await client.query(
              `INSERT INTO audit_revalidations (
                 id, org_id, audit_id, prior_revision_id, new_revision_id,
                 revalidation_status, lacks_source_provenance, reason_codes,
                 preserved_dispute_ids, completed_at
               ) VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8::uuid[], now())
               RETURNING *`,
              [
                revalidationId,
                session.org_id,
                auditRow.id,
                priorRevisionId,
                status,
                lacksSourceProvenance,
                JSON.stringify(reasonCodes),
                preservedDisputeIds,
              ]
            );
            revalidations.push(mapAuditRevalidationRow(insReval.rows[0]!));
            continue;
          }

          // Pre-dispatch audit: flag lacks_source_provenance when missing rule_source_type, else pending_revalidation
          await client.query(
            `UPDATE invoice_audits
             SET revalidation_status = $2,
                 updated_at = now()
             WHERE id = $1`,
            [
              auditRow.id,
              lacksSourceProvenance ? 'lacks_source_provenance' : 'pending_revalidation',
            ]
          );

          const contractRulesRes = await client.query<{ id: string }>(
            `SELECT id FROM contract_rules
             WHERE org_id = $1
               AND status = 'approved'
               AND (
                 site_id = $2
                 OR (site_id IS NULL AND (vendor_account_number IS NULL OR lower(vendor_account_number) = lower($3)))
               )
             ORDER BY precedence_tier ASC, priority DESC, effective_from ASC`,
            [session.org_id, auditRow.site_id, auditRow.vendor_account_number ?? '']
          );
          const contractRuleIds = contractRulesRes.rows.map((r) => r.id);

          const tariffRes = await client.query<{ id: string }>(
            `SELECT id FROM municipal_tariff_snapshots
             WHERE status = 'approved' AND (org_id IS NULL OR org_id = $1)
             ORDER BY effective_from ASC`,
            [session.org_id]
          );
          const tariffSnapshotIds = tariffRes.rows.map((r) => r.id);

          const insReval = await client.query(
            `INSERT INTO audit_revalidations (
               id, org_id, audit_id, prior_revision_id, new_revision_id,
               revalidation_status, lacks_source_provenance, reason_codes, preserved_dispute_ids
             ) VALUES ($1, $2, $3, $4, NULL, 'pending_revalidation', $5, $6, '{}'::uuid[])
             RETURNING *`,
            [
              revalidationId,
              session.org_id,
              auditRow.id,
              priorRevisionId,
              lacksSourceProvenance,
              JSON.stringify(
                lacksSourceProvenance
                  ? ['MISSING_RULE_SOURCE_TYPE', 'REVALIDATION_QUEUED']
                  : ['HISTORICAL_REVALIDATION_QUEUED']
              ),
            ]
          );
          revalidations.push(mapAuditRevalidationRow(insReval.rows[0]!));

          const jobId = randomUUID();
          await client.query(
            `INSERT INTO jobs (
               id, org_id, site_id, actor_user_id, actor_role, site_ids,
               job_type, aggregate_id, status, stage, payload, idempotency_key
             ) VALUES ($1, $2, $3, $4, $5, $6::uuid[], 'revalidate_audit', $7, 'queued', 'queued', $8, $9)`,
            [
              jobId,
              session.org_id,
              auditRow.site_id,
              session.user_id,
              session.role,
              session.site_ids,
              auditRow.id,
              JSON.stringify({
                audit_id: auditRow.id,
                prior_revision_id: priorRevisionId,
                revalidation_id: revalidationId,
                site_id: auditRow.site_id,
                contract_rule_ids: contractRuleIds,
                tariff_snapshot_ids: tariffSnapshotIds,
                trace_id: traceId,
              }),
              `revalidate:${revalidationId}`,
            ]
          );
          enqueuedJobIds.push(jobId);
        }

        return {
          revalidations,
          enqueued_job_ids: enqueuedJobIds,
          preserved_sent_count: preservedSentCount,
        };
      }
    );

    return reply.status(200).send(result);
  });
}
