// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import type { ContractRule, EmissionFactor, MunicipalTariffSnapshot } from '../contracts/index.ts';
import type { AuditLineInput } from '../domain/index.ts';
import type { ContractTemplatesBundle } from './schemas.ts';

export interface OverlappingRulePair {
  readonly rule_a_id: string;
  readonly rule_b_id: string;
  readonly org_id: string;
  readonly site_id: string | null;
  readonly vendor_account_number?: string | null;
  readonly rule_type: string;
  readonly priority: number;
  readonly overlap_start: string;
  readonly overlap_end: string;
}

export interface OverlappingApprovedRulesResult {
  readonly has_overlaps: boolean;
  readonly overlaps: readonly OverlappingRulePair[];
}

function dateRangesOverlapInclusive(
  startA: string,
  endA: string | null,
  startB: string,
  endB: string | null
): { overlaps: boolean; overlap_start: string; overlap_end: string } {
  const effEndA = endA ?? '9999-12-31';
  const effEndB = endB ?? '9999-12-31';
  const maxStart = startA > startB ? startA : startB;
  const minEnd = effEndA < effEndB ? effEndA : effEndB;
  return {
    overlaps: maxStart <= minEnd,
    overlap_start: maxStart,
    overlap_end: minEnd,
  };
}

/**
 * Mirrors the Postgres GIST exclusion constraints:
 * - `excl_contract_rules_site_approved_overlap` (when site_id IS NOT NULL)
 * - `excl_contract_rules_account_approved_overlap` (when site_id IS NULL, scoped by vendor_account_number)
 * preventing overlapping [effective_from, effective_to] for status = 'approved'
 * with identical scope + (rule_type, priority).
 */
export function detectOverlappingApprovedRules(
  rules: readonly ContractRule[]
): OverlappingApprovedRulesResult {
  const approved = rules.filter((r) => r.status === 'approved');
  const overlaps: OverlappingRulePair[] = [];

  for (let i = 0; i < approved.length; i += 1) {
    const a = approved[i]!;
    for (let j = i + 1; j < approved.length; j += 1) {
      const b = approved[j]!;
      const sameOrg = a.org_id === b.org_id;
      const sameScope =
        a.site_id !== null && b.site_id !== null
          ? a.site_id === b.site_id
          : a.site_id === null &&
            b.site_id === null &&
            (a.vendor_account_number ?? '') === (b.vendor_account_number ?? '');

      if (
        sameOrg &&
        sameScope &&
        a.rule_type === b.rule_type &&
        a.priority === b.priority
      ) {
        const range = dateRangesOverlapInclusive(
          a.effective_from,
          a.effective_to,
          b.effective_from,
          b.effective_to
        );
        if (range.overlaps) {
          overlaps.push({
            rule_a_id: a.id,
            rule_b_id: b.id,
            org_id: a.org_id,
            site_id: a.site_id,
            ...(a.site_id === null
              ? { vendor_account_number: a.vendor_account_number ?? null }
              : {}),
            rule_type: a.rule_type,
            priority: a.priority,
            overlap_start: range.overlap_start,
            overlap_end: range.overlap_end,
          });
        }
      }
    }
  }

  return {
    has_overlaps: overlaps.length > 0,
    overlaps,
  };
}

export interface ContractTariffConflict {
  readonly contract_rule_id: string;
  readonly contract_rule_code: string;
  readonly tariff_snapshot_id: string;
  readonly rule_type: string;
  readonly reason_code: string;
  readonly message: string;
  readonly overlap_start: string;
  readonly overlap_end: string;
}

export interface ContractTariffConflictResult {
  readonly has_conflicts: boolean;
  readonly conflicts: readonly ContractTariffConflict[];
  readonly updated_contract_rules: readonly ContractRule[];
  readonly conflicting_rule_ids: readonly string[];
  readonly independent_rule_ids: readonly string[];
}

const TARIFF_RULE_KEY_ALIASES: Record<string, readonly string[]> = {
  access_gate: ['access_gate_charge'],
  access_gate_charge: ['access_gate'],
  access_gate_shared_treatment: ['access_gate_charge', 'access_gate'],
  volumetric_haul: ['weekly_volume'],
  weekly_volume: ['volumetric_haul'],
  excess_cardboard_basis: ['excess_cardboard'],
  excess_cardboard: ['excess_cardboard_basis'],
  contamination_warning_policy: ['contamination'],
  contamination: ['contamination_warning_policy'],
  diversion_discount_override: ['diversion_discount'],
  diversion_discount: ['diversion_discount_override'],
};

function getTariffRuleEntry(
  tariff: MunicipalTariffSnapshot,
  ruleType: string
): Record<string, unknown> | null {
  const parsed = tariff.parsed_rules;
  const candidateKeys = [ruleType, ...(TARIFF_RULE_KEY_ALIASES[ruleType] ?? [])];

  if (parsed.rules && typeof parsed.rules === 'object' && !Array.isArray(parsed.rules)) {
    const rulesRecord = parsed.rules as Record<string, unknown>;
    for (const key of candidateKeys) {
      if (key in rulesRecord) {
        const entry = rulesRecord[key];
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          return entry as Record<string, unknown>;
        }
      }
    }
  }
  for (const key of candidateKeys) {
    if (key in parsed) {
      const entry = parsed[key];
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        return entry as Record<string, unknown>;
      }
    }
  }
  return null;
}

const COMPARABLE_NUMERIC_KEYS = [
  'unit_rate_minor',
  'rate_minor',
  'threshold_ft_inclusive',
  'surcharge_rate',
  'threshold_ratio',
  'max_discount_ratio',
  'increment_cuft',
] as const;

const COMPARABLE_BOOLEAN_KEYS = [
  'applies_to_fixed_by_default',
  'single_photo_auto_100pct_surcharge_allowed',
  'requires_outside_bin_confirmation',
] as const;

const COMPARABLE_STRING_KEYS = ['unit', 'billing_basis', 'charge_basis'] as const;

/**
 * Compares approved/draft contract rules against approved municipal tariff snapshots.
 * Conflicting rules (whose typed_rule contradicts the tariff without an explicit
 * `override_authorized: true` flag) are marked `status: 'in_review'` while independent
 * rules remain intact so independent invoice lines still compute cleanly (MEGAPLAN §7).
 */
export function detectContractTariffConflicts(
  contractRules: readonly ContractRule[],
  tariffSnapshots: readonly MunicipalTariffSnapshot[]
): ContractTariffConflictResult {
  const approvedTariffs = tariffSnapshots.filter((t) => t.status === 'approved');
  const conflicts: ContractTariffConflict[] = [];
  const conflictingIds = new Set<string>();

  for (const rule of contractRules) {
    if (rule.status === 'rejected' || rule.status === 'superseded') {
      continue;
    }

    const typed = rule.typed_rule;
    const overrideAuthorized = typed.override_authorized === true;

    for (const tariff of approvedTariffs) {
      const range = dateRangesOverlapInclusive(
        rule.effective_from,
        rule.effective_to,
        tariff.effective_from,
        tariff.effective_to
      );
      if (!range.overlaps) {
        continue;
      }

      const tariffEntry = getTariffRuleEntry(tariff, rule.rule_type);
      if (!tariffEntry) {
        continue;
      }

      // 1. Unit mismatch is always a structural conflict unless explicitly converted
      if (
        typeof tariffEntry.unit === 'string' &&
        rule.unit &&
        tariffEntry.unit !== rule.unit &&
        !overrideAuthorized
      ) {
        conflictingIds.add(rule.id);
        conflicts.push({
          contract_rule_id: rule.id,
          contract_rule_code: rule.rule_id,
          tariff_snapshot_id: tariff.id,
          rule_type: rule.rule_type,
          reason_code: 'UNIT_MISMATCH_CONTRACT_VS_TARIFF',
          message: `Contract rule unit "${rule.unit}" conflicts with tariff unit "${tariffEntry.unit}"`,
          overlap_start: range.overlap_start,
          overlap_end: range.overlap_end,
        });
        continue;
      }

      if (overrideAuthorized) {
        continue;
      }

      // 2. Value conflicts on shared numeric/boolean/string parameters
      let mismatchedKey: string | null = null;
      let contractVal: unknown;
      let tariffVal: unknown;

      for (const k of COMPARABLE_NUMERIC_KEYS) {
        if (typeof typed[k] === 'number' && typeof tariffEntry[k] === 'number' && typed[k] !== tariffEntry[k]) {
          mismatchedKey = k;
          contractVal = typed[k];
          tariffVal = tariffEntry[k];
          break;
        }
      }
      if (!mismatchedKey) {
        for (const k of COMPARABLE_BOOLEAN_KEYS) {
          if (typeof typed[k] === 'boolean' && typeof tariffEntry[k] === 'boolean' && typed[k] !== tariffEntry[k]) {
            mismatchedKey = k;
            contractVal = typed[k];
            tariffVal = tariffEntry[k];
            break;
          }
        }
      }
      if (!mismatchedKey) {
        for (const k of COMPARABLE_STRING_KEYS) {
          if (typeof typed[k] === 'string' && typeof tariffEntry[k] === 'string' && typed[k] !== tariffEntry[k]) {
            mismatchedKey = k;
            contractVal = typed[k];
            tariffVal = tariffEntry[k];
            break;
          }
        }
      }

      if (mismatchedKey) {
        conflictingIds.add(rule.id);
        conflicts.push({
          contract_rule_id: rule.id,
          contract_rule_code: rule.rule_id,
          tariff_snapshot_id: tariff.id,
          rule_type: rule.rule_type,
          reason_code: 'CONTRACT_TARIFF_PARAMETER_CONFLICT',
          message: `Contract rule ${rule.rule_id} field "${mismatchedKey}"=${String(contractVal)} conflicts with tariff value ${String(tariffVal)} without override_authorized`,
          overlap_start: range.overlap_start,
          overlap_end: range.overlap_end,
        });
      }
    }
  }

  const updatedRules: ContractRule[] = contractRules.map((r) =>
    conflictingIds.has(r.id) ? { ...r, status: 'in_review' } : r
  );

  const independentRuleIds = updatedRules
    .filter((r) => !conflictingIds.has(r.id) && r.status === 'approved')
    .map((r) => r.id);

  return {
    has_conflicts: conflicts.length > 0,
    conflicts,
    updated_contract_rules: updatedRules,
    conflicting_rule_ids: [...conflictingIds],
    independent_rule_ids: independentRuleIds,
  };
}

/**
 * Marks invoice lines referencing conflicting rules as `force_in_review: true`
 * while preserving independent lines so they compute normally.
 */
export function applyConflictIsolationToLines(
  lines: readonly AuditLineInput[],
  conflictResult: ContractTariffConflictResult
): AuditLineInput[] {
  if (!conflictResult.has_conflicts) {
    return [...lines];
  }
  const conflictingRuleCodes = new Set(conflictResult.conflicts.map((c) => c.contract_rule_code));
  const conflictingRuleIds = new Set(conflictResult.conflicting_rule_ids);

  return lines.map((line) => {
    const matchesConflict =
      line.rule_id !== null &&
      (conflictingRuleIds.has(line.rule_id) || conflictingRuleCodes.has(line.rule_id));
    if (!matchesConflict) {
      return line;
    }
    return {
      ...line,
      force_in_review: true,
      abstention_reason: line.abstention_reason ?? 'CONTRACT_TARIFF_RULE_CONFLICT_IN_REVIEW',
    };
  });
}

export interface ClauseCompatibilityResult {
  readonly valid: boolean;
  readonly reason_code: string | null;
  readonly message: string | null;
}

/**
 * Validates a contract clause's rule_type, required typed_rule fields, and unit
 * against `config/rulesets/contract_templates.json` prior to publication.
 */
export function validateContractClauseCompatibility(
  clause: {
    readonly rule_type: string;
    readonly unit: string;
    readonly typed_rule: Record<string, unknown>;
  },
  templates: ContractTemplatesBundle
): ClauseCompatibilityResult {
  const schema = templates.clause_schemas.find((s) => s.rule_type === clause.rule_type);
  if (!schema) {
    return {
      valid: false,
      reason_code: 'UNSUPPORTED_CLAUSE_RULE_TYPE',
      message: `Unsupported contract clause rule_type "${clause.rule_type}"`,
    };
  }
  if (!schema.supported_units.includes(clause.unit)) {
    return {
      valid: false,
      reason_code: 'INCOMPATIBLE_CLAUSE_UNIT',
      message: `Unit "${clause.unit}" is incompatible with rule_type "${clause.rule_type}" (supported: ${schema.supported_units.join(', ')})`,
    };
  }
  for (const reqField of schema.required_fields) {
    const val = clause.typed_rule[reqField];
    if (val === undefined || val === null || val === '') {
      return {
        valid: false,
        reason_code: 'MISSING_REQUIRED_CLAUSE_FIELD',
        message: `Missing required field "${reqField}" for rule_type "${clause.rule_type}"`,
      };
    }
  }
  return { valid: true, reason_code: null, message: null };
}

/**
 * Selects the applicable EmissionFactor for a transfer_date within [effective_from, effective_to].
 * Org-specific factors take precedence over public (org_id = null) factors, then latest effective_from.
 */
export function selectEmissionFactorForTransferDate(
  factors: readonly EmissionFactor[],
  materialCode: string,
  treatment: string,
  transferDate: string,
  orgId?: string | null
): EmissionFactor | null {
  const matching = factors.filter(
    (f) =>
      f.material_code === materialCode &&
      f.treatment === treatment &&
      (f.org_id === null || (orgId !== undefined && orgId !== null && f.org_id === orgId)) &&
      f.effective_from <= transferDate &&
      (f.effective_to === null || f.effective_to >= transferDate)
  );
  if (matching.length === 0) {
    return null;
  }
  matching.sort((a, b) => {
    const aOrgScore = a.org_id !== null ? 1 : 0;
    const bOrgScore = b.org_id !== null ? 1 : 0;
    if (aOrgScore !== bOrgScore) return bOrgScore - aOrgScore;
    if (a.effective_from !== b.effective_from) {
      return a.effective_from > b.effective_from ? -1 : 1;
    }
    return b.source_year - a.source_year;
  });
  return matching[0] ?? null;
}

export function getRulePrecedenceTier(rule: Pick<ContractRule, 'site_id' | 'precedence_tier'>): number {
  if (typeof rule.precedence_tier === 'number') {
    return rule.precedence_tier;
  }
  return rule.site_id !== null ? 10 : 20;
}
