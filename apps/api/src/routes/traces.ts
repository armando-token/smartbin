import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  canReplayTraces,
  canViewTraces,
  UuidSchema,
  VeriWasteError,
} from '@veriwaste/contracts';
import {
  evaluateInvoiceAudit,
  type AuditLineInput,
  type InvoiceBalanceBridgeInput,
} from '@veriwaste/domain';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import { toNullableNumber, toNumber, withTenantTx } from '../db.js';
import {
  mapAuditRow,
  mapInvoiceLineRow,
  mapRevisionRow,
  mapSiteRow,
  mapTraceLogRow,
} from '../mappers.js';
import { scrubTraceMetadata } from '../scrub.js';

export function registerTraceRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/traces', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canViewTraces(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot view agent traces`
      );
    }

    const query = request.query as {
      site_id?: string;
      run_id?: string;
      decision?: string;
      is_replay?: string;
    };

    const traces = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const siteId = query.site_id && UuidSchema.safeParse(query.site_id).success
          ? query.site_id
          : null;
        const runId = query.run_id && UuidSchema.safeParse(query.run_id).success
          ? query.run_id
          : null;
        const decision = query.decision && query.decision !== 'ALL' ? query.decision : null;
        const isReplay =
          query.is_replay === 'true'
            ? true
            : query.is_replay === 'false'
              ? false
              : null;

        const res = await client.query(
          `SELECT * FROM agent_trace_logs
           WHERE ($1::uuid IS NULL OR site_id = $1::uuid)
             AND ($2::uuid IS NULL OR run_id = $2::uuid)
             AND ($3::text IS NULL OR decision = $3::text)
             AND ($4::boolean IS NULL OR is_replay = $4::boolean)
           ORDER BY created_at DESC
           LIMIT 250`,
          [siteId, runId, decision, isReplay]
        );

        return res.rows.map((r) => mapTraceLogRow(r));
      }
    );

    return reply.status(200).send({ traces });
  });

  app.get('/api/v1/traces/:id', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canViewTraces(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot inspect trace trees`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid trace id');
    }
    const targetId = idParsed.data;

    const tree = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM agent_trace_logs
           WHERE trace_id = $1 OR run_id = $1
           ORDER BY created_at ASC`,
          [targetId]
        );
        if (res.rows.length === 0) {
          return null;
        }
        const spans = res.rows.map((r) => mapTraceLogRow(r));
        const totalCostUsd = spans.reduce((acc, s) => acc + (s.cost_usd ?? 0), 0);
        const costIsEstimated = spans.some((s) => s.cost_is_estimated);

        return {
          trace_id: spans[0]!.trace_id,
          spans,
          total_cost_usd: Number(totalCostUsd.toFixed(6)),
          cost_is_estimated: costIsEstimated,
        };
      }
    );

    if (!tree) {
      throw new VeriWasteError('VW_NOT_FOUND', `Trace "${targetId}" not found`);
    }

    return reply.status(200).send(tree);
  });

  app.post('/api/v1/traces/:id/replay', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canReplayTraces(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot trigger deterministic trace replay`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid trace id');
    }
    const targetId = idParsed.data;

    const replayResult = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const spanRes = await client.query(
          `SELECT * FROM agent_trace_logs
           WHERE trace_id = $1 OR run_id = $1
           ORDER BY created_at ASC`,
          [targetId]
        );
        if (spanRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Trace "${targetId}" not found`);
        }

        const spans = spanRes.rows.map((r) => mapTraceLogRow(r));
        const resolvedTraceId = spans[0]!.trace_id;
        const originalRunId = spans.find((s) => s.run_id !== null)?.run_id ?? null;
        const auditIdFromMeta = spans
          .map((s) => s.metadata_scrubbed?.audit_id)
          .find((v): v is string => typeof v === 'string');

        const auditRes = originalRunId
          ? await client.query(
              `SELECT * FROM invoice_audits WHERE active_run_id = $1 OR id = $2 LIMIT 1`,
              [originalRunId, auditIdFromMeta ?? null]
            )
          : auditIdFromMeta
            ? await client.query(`SELECT * FROM invoice_audits WHERE id = $1 LIMIT 1`, [
                auditIdFromMeta,
              ])
            : { rows: [] };

        const replayRunId = randomUUID();
        let replayedTotalExpectedMinor: number | null = null;
        let parityVerified = true;

        if (auditRes.rows[0]) {
          const audit = mapAuditRow(auditRes.rows[0]);
          const siteRes = await client.query(`SELECT * FROM sites WHERE id = $1`, [audit.site_id]);
          const revRes = await client.query(
            `SELECT * FROM invoice_revisions WHERE audit_id = $1 ORDER BY revision_number DESC LIMIT 1`,
            [audit.id]
          );
          const lineRes = await client.query(
            `SELECT * FROM invoice_lines WHERE audit_id = $1 ORDER BY line_number ASC`,
            [audit.id]
          );

          if (siteRes.rows[0] && revRes.rows[0]) {
            const site = mapSiteRow(siteRes.rows[0]);
            const rev = mapRevisionRow(revRes.rows[0]);
            const lines = lineRes.rows.map((r) => mapInvoiceLineRow(r));

            const bridge: InvoiceBalanceBridgeInput = {
              prior_balance_minor: rev.prior_balance_minor ?? 0,
              current_charges_minor:
                rev.current_charges_minor ??
                lines.reduce((acc, l) => acc + l.billed_minor, 0),
              taxes_minor: rev.taxes_minor ?? 0,
              discounts_minor: rev.discounts_minor ?? 0,
              payments_minor: rev.payments_minor ?? 0,
              credits_minor: rev.credits_minor ?? 0,
              adjustments_minor: rev.adjustments_minor ?? 0,
              total_due_minor:
                rev.total_due_minor ??
                lines.reduce((acc, l) => acc + l.billed_minor, 0),
              line_billed_sum_minor: lines.reduce((acc, l) => acc + l.billed_minor, 0),
            };

            const lineInputs: AuditLineInput[] = lines.map((l) => ({
              line_id: l.id,
              line_number: l.line_number,
              service_date: l.service_date,
              stream: l.stream,
              description: l.description,
              quantity: l.quantity,
              unit: l.unit,
              billed_minor: l.billed_minor,
              expected_minor: l.expected_minor,
              applied_base_minor: l.applied_base_minor,
              rule_id: l.rule_id,
              rule_version: l.rule_version,
              is_proxy_rate: l.is_proxy_rate,
              evidence_corroborated:
                l.evidence_status === 'MATCHED' || l.evidence_status === 'NOT_REQUIRED',
              force_in_review: l.abstained,
              abstention_reason: l.abstention_reason,
              citations: l.citations,
              calculation_steps: l.calculation_steps,
            }));

            const evalRes = evaluateInvoiceAudit({
              customer_class: site.customer_class,
              as_of_date:
                audit.invoice_issue_date ??
                audit.billing_period_end ??
                new Date().toISOString().slice(0, 10),
              credit_window_days: site.service_config.credit_window_days ?? 30,
              balance_bridge: bridge,
              lines: lineInputs,
            });

            replayedTotalExpectedMinor = evalRes.total_expected_minor;
            parityVerified =
              toNullableNumber(audit.total_expected_minor) === replayedTotalExpectedMinor;
          }
        }

        // Insert deterministic replay trace span (zero network calls, is_replay: true)
        await client.query(
          `INSERT INTO agent_trace_logs (
             id, org_id, site_id, trace_id, span_id, parent_span_id, run_id,
             actor_role, agent_name, tool_name, prompt_version, model_id, model_version,
             latency_ms, tokens_in, tokens_cached, tokens_out, cost_usd, cost_is_estimated,
             decision, reason_code, metadata_scrubbed, is_replay
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Coordinator', 'traces.replay', '1.0.0', 'veriwaste-deterministic-replay', '1.0', 0, NULL, NULL, NULL, 0, false, 'COMPLETE', $9, $10, true)`,
          [
            randomUUID(),
            session.org_id,
            spans[0]!.site_id,
            resolvedTraceId,
            randomUUID(),
            spans[0]!.span_id,
            replayRunId,
            session.role,
            parityVerified ? 'REPLAY_PARITY_VERIFIED' : 'REPLAY_PARITY_MISMATCH',
            JSON.stringify(
              scrubTraceMetadata({
                replay_run_id: replayRunId,
                original_run_id: originalRunId,
                parity_verified: parityVerified,
                replayed_total_expected_minor: replayedTotalExpectedMinor,
              })
            ),
          ]
        );

        return {
          trace_id: resolvedTraceId,
          replay_run_id: replayRunId,
          is_replay: true as const,
          parity_verified: parityVerified,
          replayed_total_expected_minor: replayedTotalExpectedMinor,
        };
      }
    );

    return reply.status(200).send(replayResult);
  });
}
