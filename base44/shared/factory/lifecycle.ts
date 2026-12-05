// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { randomUUID } from 'node:crypto';
import {
  VeriWasteError,
  type FactoryTemplateStatus,
  type FactoryTemplateVersionDto,
} from '../contracts/index.ts';
import { evaluateInvoiceAudit, type EvaluateInvoiceAuditInput } from '../domain/index.ts';

export interface TemplateEvalGateMetrics {
  readonly precision: number;
  readonly recall: number;
  readonly automation_coverage: number;
  readonly false_block_rate: number;
  readonly avg_cost_usd: number;
  readonly financial_invariance_passed: boolean;
  readonly raw_detected_dollars_only?: boolean;
}

export interface FactoryTemplateRecord extends FactoryTemplateVersionDto {
  readonly client_mappings: readonly string[];
  readonly financial_invariance_passed: boolean;
}

export interface MigrationCheckResult {
  readonly compatible: boolean;
  readonly from_version: string;
  readonly to_version: string;
  readonly financial_invariance_verified: boolean;
  readonly delta_cent_mismatch: number;
  readonly issues: readonly string[];
}

export interface FrozenRegressionCase<TInput = unknown, TOutput = unknown> {
  readonly case_id: string;
  readonly input: TInput;
  readonly expected_output: TOutput;
}

export interface FrozenRegressionResult {
  readonly template_name: string;
  readonly version: string;
  readonly total_cases: number;
  readonly passed_cases: number;
  readonly failed_case_ids: readonly string[];
  readonly passed: boolean;
}

export async function verifyFrozenRegressionSuite<TInput, TOutput>(params: {
  readonly templateName: string;
  readonly version: string;
  readonly frozenCases: readonly FrozenRegressionCase<TInput, TOutput>[];
  readonly runner: (input: TInput) => Promise<TOutput> | TOutput;
}): Promise<FrozenRegressionResult> {
  const failedCaseIds: string[] = [];
  let passedCases = 0;

  for (const c of params.frozenCases) {
    const actual = await params.runner(c.input);
    if (JSON.stringify(actual) === JSON.stringify(c.expected_output)) {
      passedCases += 1;
    } else {
      failedCaseIds.push(c.case_id);
    }
  }

  return {
    template_name: params.templateName,
    version: params.version,
    total_cases: params.frozenCases.length,
    passed_cases: passedCases,
    failed_case_ids: failedCaseIds,
    passed: failedCaseIds.length === 0 && params.frozenCases.length > 0,
  };
}

const ALLOWED_PROMOTION_TRANSITIONS: Record<
  FactoryTemplateStatus,
  readonly FactoryTemplateStatus[]
> = {
  candidate: ['staging'],
  staging: ['canary'],
  canary: ['active', 'rolled_back'],
  active: ['rolled_back'],
  rolled_back: ['staging', 'active'],
};

/**
 * Verifies that upgrading from an older template version to a new version preserves
 * exact financial calculation invariance (zero cent difference on golden audit fixture).
 */
export function verifyTemplateMigrationAndInvariance(params: {
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly goldenAuditInput: EvaluateInvoiceAuditInput;
  readonly candidateTransform?: (input: EvaluateInvoiceAuditInput) => EvaluateInvoiceAuditInput;
  readonly requiredSchemaKeys?: readonly string[];
  readonly candidateSchemaKeys?: readonly string[];
}): MigrationCheckResult {
  const issues: string[] = [];

  if (params.requiredSchemaKeys && params.candidateSchemaKeys) {
    const candSet = new Set(params.candidateSchemaKeys);
    for (const reqKey of params.requiredSchemaKeys) {
      if (!candSet.has(reqKey)) {
        issues.push(`MISSING_MIGRATED_FIELD:${reqKey}`);
      }
    }
  }

  const baseline = evaluateInvoiceAudit(params.goldenAuditInput);
  const transformedInput = params.candidateTransform
    ? params.candidateTransform(params.goldenAuditInput)
    : params.goldenAuditInput;
  const candidate = evaluateInvoiceAudit(transformedInput);

  const baselineExpected = baseline.total_expected_minor ?? 0;
  const candidateExpected = candidate.total_expected_minor ?? 0;
  const deltaMismatch = Math.abs(baselineExpected - candidateExpected);

  if (deltaMismatch !== 0 || baseline.status !== candidate.status) {
    issues.push(
      `FINANCIAL_INVARIANCE_BREACH:expected_diff=${deltaMismatch},status=${baseline.status}->${candidate.status}`
    );
  }

  return {
    compatible: issues.length === 0,
    from_version: params.fromVersion,
    to_version: params.toVersion,
    financial_invariance_verified: deltaMismatch === 0 && baseline.status === candidate.status,
    delta_cent_mismatch: deltaMismatch,
    issues,
  };
}

export interface PromoteTemplateParams {
  readonly templateName: string;
  readonly version: string;
  readonly targetStatus: FactoryTemplateStatus;
  readonly reviewerId: string;
  readonly reason: string;
  readonly migrationCheck?: MigrationCheckResult;
  readonly frozenRegressionCheck?: FrozenRegressionResult;
  readonly evalGate?: TemplateEvalGateMetrics;
  readonly minPrecision?: number;
  readonly minRecall?: number;
  readonly maxFalseBlockRate?: number;
}

export function promoteTemplate(
  records: readonly FactoryTemplateRecord[],
  params: PromoteTemplateParams
): FactoryTemplateRecord[] {
  const targetIdx = records.findIndex(
    (r) => r.template_name === params.templateName && r.version === params.version
  );
  if (targetIdx === -1) {
    throw new VeriWasteError(
      'VW_NOT_FOUND',
      `Template ${params.templateName}@${params.version} not found`
    );
  }

  const current = records[targetIdx]!;
  const allowedNext = ALLOWED_PROMOTION_TRANSITIONS[current.status];
  if (!allowedNext.includes(params.targetStatus)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Invalid template lifecycle transition ${current.status} -> ${params.targetStatus}`
    );
  }

  if (!params.reviewerId.trim()) {
    throw new VeriWasteError('VW_FORBIDDEN', 'Human reviewer ID is required for template promotion');
  }

  if (params.migrationCheck && !params.migrationCheck.compatible) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Template migration check failed: ${params.migrationCheck.issues.join('; ')}`
    );
  }

  if (params.frozenRegressionCheck && !params.frozenRegressionCheck.passed) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Frozen regression check failed for ${params.templateName}@${params.version}: ${params.frozenRegressionCheck.failed_case_ids.join(', ')}`
    );
  }

  // Enforce Arena / Financial Invariance Gate before canary or active promotion
  if (params.targetStatus === 'canary' || params.targetStatus === 'active') {
    const metrics = params.evalGate ?? {
      ...current.eval_metrics,
      financial_invariance_passed: current.financial_invariance_passed,
      raw_detected_dollars_only: false,
    };

    if (metrics.raw_detected_dollars_only) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        'Raw detected dollars alone cannot auto-promote a template; verified Arena oracle metrics required'
      );
    }
    if (!metrics.financial_invariance_passed) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        'Financial calculation invariance check must pass before canary/active promotion'
      );
    }
    const minP = params.minPrecision ?? 0.9;
    const minR = params.minRecall ?? 0.9;
    const maxFb = params.maxFalseBlockRate ?? 0.05;
    if (
      metrics.precision < minP ||
      metrics.recall < minR ||
      metrics.false_block_rate > maxFb
    ) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `Eval metrics below promotion gate (precision=${metrics.precision}, recall=${metrics.recall}, false_block_rate=${metrics.false_block_rate})`
      );
    }
  }

  const entry = `[${new Date().toISOString()}] ${current.status} -> ${params.targetStatus} by ${params.reviewerId}: ${params.reason}`;

  return records.map((rec, idx) => {
    if (idx === targetIdx) {
      return {
        ...rec,
        status: params.targetStatus,
        eval_metrics: params.evalGate
          ? {
              precision: params.evalGate.precision,
              recall: params.evalGate.recall,
              automation_coverage: params.evalGate.automation_coverage,
              false_block_rate: params.evalGate.false_block_rate,
              avg_cost_usd: params.evalGate.avg_cost_usd,
            }
          : rec.eval_metrics,
        financial_invariance_passed:
          params.evalGate?.financial_invariance_passed ?? rec.financial_invariance_passed,
        changelog: [...rec.changelog, entry],
      };
    }

    // If promoting to active, demote any prior active version of the same template
    if (
      params.targetStatus === 'active' &&
      rec.template_name === params.templateName &&
      rec.status === 'active'
    ) {
      return {
        ...rec,
        status: 'rolled_back',
        changelog: [
          ...rec.changelog,
          `[${new Date().toISOString()}] superseded by ${params.version} promoted by ${params.reviewerId}`,
        ],
      };
    }
    return rec;
  });
}

export function rollbackTemplate(
  records: readonly FactoryTemplateRecord[],
  params: {
    readonly templateName: string;
    readonly targetVersion: string;
    readonly reviewerId: string;
    readonly reason: string;
  }
): FactoryTemplateRecord[] {
  const target = records.find(
    (r) => r.template_name === params.templateName && r.version === params.targetVersion
  );
  if (!target) {
    throw new VeriWasteError(
      'VW_NOT_FOUND',
      `Rollback target ${params.templateName}@${params.targetVersion} not found`
    );
  }
  const hasPriorVerification =
    target.status === 'active' ||
    target.status === 'rolled_back' ||
    (target.status === 'canary' && target.financial_invariance_passed) ||
    target.changelog.some((entry) => /\b(?:active|approved|retired)\b/i.test(entry));
  if (target.status === 'candidate' || !hasPriorVerification) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Cannot rollback to unverified ${target.status} template ${params.templateName}@${params.targetVersion}`
    );
  }

  const ts = new Date().toISOString();
  return records.map((rec) => {
    if (rec.template_name !== params.templateName) return rec;
    if (rec.version === params.targetVersion) {
      return {
        ...rec,
        status: 'active',
        changelog: [
          ...rec.changelog,
          `[${ts}] rolled_back_to_active by ${params.reviewerId}: ${params.reason}`,
        ],
      };
    }
    if (rec.status === 'active' || rec.status === 'canary') {
      return {
        ...rec,
        status: 'rolled_back',
        changelog: [
          ...rec.changelog,
          `[${ts}] rolled_back in favor of ${params.targetVersion} by ${params.reviewerId}: ${params.reason}`,
        ],
      };
    }
    return rec;
  });
}

export function createCandidateTemplate(params: {
  readonly templateName: string;
  readonly version: string;
  readonly changelogNote: string;
  readonly clientMappings?: readonly string[];
}): FactoryTemplateRecord {
  return {
    id: randomUUID(),
    template_name: params.templateName,
    version: params.version,
    status: 'candidate',
    changelog: [params.changelogNote],
    eval_metrics: {
      precision: 0,
      recall: 0,
      automation_coverage: 0,
      false_block_rate: 0,
      avg_cost_usd: 0,
    },
    client_mappings: [...(params.clientMappings ?? [])],
    financial_invariance_passed: false,
    created_at: new Date().toISOString(),
  };
}
