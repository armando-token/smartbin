import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  canManageFactory,
  canViewTraces,
  PromoteFactoryTemplateRequestSchema,
  RollbackFactoryTemplateRequestSchema,
  VeriWasteError,
} from '@veriwaste/contracts';
import {
  promoteTemplate,
  rollbackTemplate,
  type FactoryTemplateRecord,
} from '@veriwaste/factory';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import { withTenantTx } from '../db.js';
import { mapFactoryTemplateRow } from '../mappers.js';

export function registerFactoryRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/factory/templates', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canViewTraces(session.role) && !canManageFactory(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot view factory templates`
      );
    }

    const templates = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM factory_template_versions ORDER BY template_name ASC, created_at DESC`
        );
        return res.rows.map((r) => mapFactoryTemplateRow(r));
      }
    );

    return reply.status(200).send({ templates });
  });

  app.post('/api/v1/factory/templates/:templateName/:version/promote', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canManageFactory(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot promote factory templates`
      );
    }

    const params = request.params as { templateName: string; version: string };
    const body = PromoteFactoryTemplateRequestSchema.parse(request.body);

    const updated = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM factory_template_versions WHERE template_name = $1 FOR UPDATE`,
          [params.templateName]
        );
        if (res.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Template "${params.templateName}" not found`
          );
        }

        const records: FactoryTemplateRecord[] = res.rows.map((r) => {
          const dto = mapFactoryTemplateRow(r);
          const evalObj =
            r.eval_metrics && typeof r.eval_metrics === 'object'
              ? (r.eval_metrics as Record<string, unknown>)
              : {};
          return {
            ...dto,
            client_mappings: [],
            financial_invariance_passed: evalObj.financial_invariance_passed === true,
          };
        });

        const targetRow = res.rows.find((r) => String(r.version) === params.version);
        const targetEvalObj =
          targetRow?.eval_metrics && typeof targetRow.eval_metrics === 'object'
            ? (targetRow.eval_metrics as Record<string, unknown>)
            : {};
        const targetDto = targetRow ? mapFactoryTemplateRow(targetRow) : null;
        const frozenPassed =
          typeof targetEvalObj.frozen_regression_passed === 'boolean'
            ? targetEvalObj.frozen_regression_passed
            : undefined;

        const nextRecords = promoteTemplate(records, {
          templateName: params.templateName,
          version: params.version,
          targetStatus: body.target_status,
          reviewerId: session.user_id,
          reason: body.reason,
          ...(targetDto
            ? {
                evalGate: {
                  precision: targetDto.eval_metrics.precision,
                  recall: targetDto.eval_metrics.recall,
                  false_block_rate: targetDto.eval_metrics.false_block_rate,
                  automation_coverage: targetDto.eval_metrics.automation_coverage,
                  avg_cost_usd: targetDto.eval_metrics.avg_cost_usd,
                  financial_invariance_passed: targetEvalObj.financial_invariance_passed === true,
                  raw_detected_dollars_only: targetEvalObj.raw_detected_dollars_only === true,
                },
              }
            : {}),
          ...(frozenPassed !== undefined
            ? {
                frozenRegressionCheck: {
                  template_name: params.templateName,
                  version: params.version,
                  passed: frozenPassed,
                  total_cases: Number(targetEvalObj.frozen_regression_total ?? 1),
                  passed_cases: frozenPassed
                    ? Number(targetEvalObj.frozen_regression_total ?? 1)
                    : 0,
                  failed_case_ids: Array.isArray(targetEvalObj.frozen_regression_failed_ids)
                    ? (targetEvalObj.frozen_regression_failed_ids as string[])
                    : frozenPassed
                      ? []
                      : ['FROZEN_REGRESSION_GATE_FAILED'],
                },
              }
            : {}),
        });

        for (const rec of nextRecords) {
          await client.query(
            `UPDATE factory_template_versions
             SET status = $2,
                 changelog = $3,
                 eval_metrics = $4
             WHERE id = $1`,
            [
              rec.id,
              rec.status,
              JSON.stringify(rec.changelog),
              JSON.stringify({
                ...rec.eval_metrics,
                financial_invariance_passed: rec.financial_invariance_passed,
              }),
            ]
          );
        }

        const target = nextRecords.find((r) => r.version === params.version)!;
        const { client_mappings: _cm, financial_invariance_passed: _fip, ...dto } = target;
        return dto;
      }
    );

    return reply.status(200).send(updated);
  });

  app.post('/api/v1/factory/templates/:templateName/:version/rollback', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canManageFactory(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot rollback factory templates`
      );
    }

    const params = request.params as { templateName: string; version: string };
    const body = RollbackFactoryTemplateRequestSchema.parse(request.body);

    const updated = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM factory_template_versions WHERE template_name = $1 FOR UPDATE`,
          [params.templateName]
        );
        if (res.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Template "${params.templateName}" not found`
          );
        }

        const records: FactoryTemplateRecord[] = res.rows.map((r) => {
          const evalObj =
            r.eval_metrics && typeof r.eval_metrics === 'object'
              ? (r.eval_metrics as Record<string, unknown>)
              : {};
          return {
            ...mapFactoryTemplateRow(r),
            client_mappings: [],
            financial_invariance_passed: evalObj.financial_invariance_passed === true,
          };
        });

        const nextRecords = rollbackTemplate(records, {
          templateName: params.templateName,
          targetVersion: body.target_version,
          reviewerId: session.user_id,
          reason: body.reason,
        });

        for (const rec of nextRecords) {
          await client.query(
            `UPDATE factory_template_versions
             SET status = $2,
                 changelog = $3
             WHERE id = $1`,
            [rec.id, rec.status, JSON.stringify(rec.changelog)]
          );
        }

        const target = nextRecords.find((r) => r.version === body.target_version)!;
        const { client_mappings: _cm, financial_invariance_passed: _fip, ...dto } = target;
        return dto;
      }
    );

    return reply.status(200).send(updated);
  });
}
