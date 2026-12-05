// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  canonicalJsonStringify,
  computePackageDigest,
  sha256Hex,
  type ContractReviewDto,
  type ContractRule,
  type CustomerClass,
  type MunicipalTariffSnapshot,
  type ProposedContractClause,
} from '../contracts/index.ts';
import { isDateInInclusiveRange, parseCivilDate, utcIsoToLocalCivilDate } from './calendar.ts';

export interface ContractClauseSchemaSpec {
  readonly rule_type: string;
  readonly required_fields: readonly string[];
  readonly supported_units: readonly string[];
}

export interface ContractTemplatesLike {
  readonly clause_schemas: readonly ContractClauseSchemaSpec[];
}

export interface ContractDateRangeValidationResult {
  readonly valid: boolean;
  readonly reason_code: string | null;
  readonly message: string | null;
}

export function validateContractDateRange(
  effectiveFrom: string,
  effectiveTo: string | null
): ContractDateRangeValidationResult {
  try {
    parseCivilDate(effectiveFrom);
    if (effectiveTo !== null) {
      parseCivilDate(effectiveTo);
    }
  } catch (err) {
    return {
      valid: false,
      reason_code: 'INVALID_CONTRACT_DATE',
      message: (err as Error).message,
    };
  }

  if (effectiveTo !== null && effectiveTo < effectiveFrom) {
    return {
      valid: false,
      reason_code: 'INVALID_CONTRACT_DATE_RANGE',
      message: `effective_to (${effectiveTo}) cannot precede effective_from (${effectiveFrom})`,
    };
  }

  return { valid: true, reason_code: null, message: null };
}

export interface ClauseCompatibilityValidationResult {
  readonly valid: boolean;
  readonly reason_code: string | null;
  readonly message: string | null;
}

export function validateContractClauseCompatibility(
  clause: Pick<ProposedContractClause, 'rule_type' | 'unit' | 'typed_rule'> & {
    readonly effective_from?: string;
    readonly effective_to?: string | null;
  },
  templates: ContractTemplatesLike
): ClauseCompatibilityValidationResult {
  if (clause.effective_from !== undefined) {
    const dateCheck = validateContractDateRange(
      clause.effective_from,
      clause.effective_to ?? null
    );
    if (!dateCheck.valid) {
      return dateCheck;
    }
  }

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

  const numericNonNegativeFields = [
    'unit_rate_minor',
    'rate_minor',
    'base_minor',
    'eligible_volumetric_base_minor',
    'threshold_ft_inclusive',
    'surcharge_rate',
    'threshold_ratio',
    'max_discount_ratio',
    'increment_cuft',
  ];
  for (const field of numericNonNegativeFields) {
    const val = clause.typed_rule[field];
    if (val !== undefined && val !== null) {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        return {
          valid: false,
          reason_code: 'INVALID_CLAUSE_NUMERIC_VALUE',
          message: `Field "${field}" on rule_type "${clause.rule_type}" must be a finite non-negative number`,
        };
      }
    }
  }

  return { valid: true, reason_code: null, message: null };
}

export interface OverlappingContractRulePair {
  readonly rule_a_id: string;
  readonly rule_b_id: string;
  readonly org_id: string;
  readonly site_id: string | null;
  readonly vendor_account_number?: string | null;
  readonly precedence_tier: number;
  readonly rule_type: string;
  readonly priority: number;
  readonly overlap_start: string;
  readonly overlap_end: string;
}

export interface OverlappingApprovedRulesCheck {
  readonly has_overlaps: boolean;
  readonly overlaps: readonly OverlappingContractRulePair[];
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

export function getContractRulePrecedenceTier(
  rule: Pick<ContractRule, 'site_id' | 'precedence_tier'>
): number {
  if (typeof rule.precedence_tier === 'number') {
    return rule.precedence_tier;
  }
  return rule.site_id !== null ? 10 : 20;
}

/**
 * Mirrors Postgres exclusion constraints:
 * - site-level (precedence_tier = 10, site_id IS NOT NULL)
 * - account-level (precedence_tier = 20, site_id IS NULL, scoped by vendor_account_number)
 */
export function detectOverlappingApprovedRules(
  rules: readonly ContractRule[]
): OverlappingApprovedRulesCheck {
  const approved = rules.filter((r) => r.status === 'approved');
  const overlaps: OverlappingContractRulePair[] = [];

  for (let i = 0; i < approved.length; i += 1) {
    const a = approved[i]!;
    const tierA = getContractRulePrecedenceTier(a);
    for (let j = i + 1; j < approved.length; j += 1) {
      const b = approved[j]!;
      const tierB = getContractRulePrecedenceTier(b);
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
        tierA === tierB &&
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
            precedence_tier: tierA,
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

export interface RulePrecedenceResolution {
  readonly status: 'MATCHED' | 'IN_REVIEW';
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly winning_precedence_tier: 10 | 20 | 30 | null;
  readonly contract_rule: ContractRule | null;
  readonly tariff_snapshot: MunicipalTariffSnapshot | null;
  readonly is_proxy_tariff: boolean;
  readonly rate_change_detected_in_period: boolean;
  readonly effective_service_date: string | null;
}

export function resolveEffectiveRuleWithPrecedence(params: {
  readonly service_date: string | null;
  readonly service_timestamp_utc?: string | null;
  readonly site_timezone?: string;
  readonly billing_period_start: string;
  readonly billing_period_end: string;
  readonly rule_type?: string;
  readonly site_id?: string;
  readonly vendor_account_number?: string;
  readonly customer_class?: CustomerClass;
  readonly contract_rules: readonly ContractRule[];
  readonly tariff_snapshots: readonly MunicipalTariffSnapshot[];
}): RulePrecedenceResolution {
  const effectiveServiceDate =
    params.service_date ??
    (params.service_timestamp_utc
      ? utcIsoToLocalCivilDate(
          params.service_timestamp_utc,
          params.site_timezone ?? 'America/Los_Angeles'
        )
      : null);

  const normAcct = (v?: string | null) => (v ?? '').trim().toLowerCase();

  const eligibleContractRules = params.contract_rules.filter((r) => {
    if (r.status !== 'approved') return false;
    if (params.rule_type !== undefined && r.rule_type !== params.rule_type) return false;
    if (r.effective_from > params.billing_period_end) return false;
    if (r.effective_to !== null && r.effective_to < params.billing_period_start) return false;

    const tier = getContractRulePrecedenceTier(r);
    if (tier === 10) {
      if (params.site_id !== undefined && r.site_id !== params.site_id) return false;
    } else if (tier === 20) {
      if (
        params.vendor_account_number !== undefined &&
        r.vendor_account_number !== undefined &&
        r.vendor_account_number !== null &&
        normAcct(r.vendor_account_number) !== normAcct(params.vendor_account_number)
      ) {
        return false;
      }
    }
    return true;
  });

  const eligibleTariffs = params.tariff_snapshots.filter((t) => {
    if (t.status !== 'approved') return false;
    if (t.effective_from > params.billing_period_end) return false;
    if (t.effective_to !== null && t.effective_to < params.billing_period_start) return false;
    return true;
  });

  const siteTierRulesInPeriod = eligibleContractRules.filter(
    (r) => getContractRulePrecedenceTier(r) === 10
  );
  const accountTierRulesInPeriod = eligibleContractRules.filter(
    (r) => getContractRulePrecedenceTier(r) === 20
  );

  const coversFullPeriod = (from: string, to: string | null): boolean =>
    from <= params.billing_period_start && (to === null || to >= params.billing_period_end);

  const selectTariffGroup = (tariffs: readonly MunicipalTariffSnapshot[]) => {
    if (tariffs.length === 0) return [];
    let pool = tariffs;
    if (params.customer_class !== undefined) {
      const classMatched = pool.filter((t) => t.customer_class === params.customer_class);
      if (classMatched.length > 0) {
        pool = classMatched;
      }
    }
    const orgScoped = pool.filter((t) => t.org_id !== null);
    if (orgScoped.length > 0) {
      pool = orgScoped;
    }
    return pool;
  };

  const winningTariffsInPeriod = selectTariffGroup(eligibleTariffs);

  const hasMidPeriodSplitOrPartialCoverage = (
    items: readonly { readonly effective_from: string; readonly effective_to: string | null }[]
  ): boolean => {
    if (items.length === 0) return false;
    const distinctWindows = new Set(
      items.map((x) => `${x.effective_from}:${x.effective_to ?? ''}`)
    );
    if (distinctWindows.size > 1) {
      return true;
    }
    return items.some((x) => !coversFullPeriod(x.effective_from, x.effective_to));
  };

  const winningTierContractRules =
    siteTierRulesInPeriod.length > 0 ? siteTierRulesInPeriod : accountTierRulesInPeriod;

  const rateChangeInPeriod =
    winningTierContractRules.length > 0
      ? hasMidPeriodSplitOrPartialCoverage(winningTierContractRules)
      : hasMidPeriodSplitOrPartialCoverage(winningTariffsInPeriod);

  if (effectiveServiceDate === null) {
    if (winningTierContractRules.length > 0) {
      const tier: 10 | 20 = siteTierRulesInPeriod.length > 0 ? 10 : 20;
      const sorted = [...winningTierContractRules].sort((a, b) => b.priority - a.priority);
      const top = sorted[0]!;
      const second = sorted[1];

      // If top priority rule covers the full period and strictly outranks all others, it wins cleanly;
      // otherwise check for same-priority full-period conflict vs mid-period rate split / partial coverage.
      if (
        second &&
        second.priority === top.priority &&
        coversFullPeriod(top.effective_from, top.effective_to) &&
        coversFullPeriod(second.effective_from, second.effective_to)
      ) {
        return {
          status: 'IN_REVIEW',
          abstained: true,
          abstention_reason: 'CONFLICTING_CONTRACT_RULES_SAME_PRIORITY',
          winning_precedence_tier: null,
          contract_rule: null,
          tariff_snapshot: null,
          is_proxy_tariff: false,
          rate_change_detected_in_period: false,
          effective_service_date: null,
        };
      }

      const topCoversFull = coversFullPeriod(top.effective_from, top.effective_to);
      const strictlyOutranksAll = !second || top.priority > second.priority;
      if (topCoversFull && strictlyOutranksAll) {
        return {
          status: 'MATCHED',
          abstained: false,
          abstention_reason: null,
          winning_precedence_tier: tier,
          contract_rule: top,
          tariff_snapshot: winningTariffsInPeriod[0] ?? null,
          is_proxy_tariff: false,
          rate_change_detected_in_period: false,
          effective_service_date: null,
        };
      }

      return {
        status: 'IN_REVIEW',
        abstained: true,
        abstention_reason: 'MISSING_SERVICE_DATE_ACROSS_MID_PERIOD_RATE_CHANGE',
        winning_precedence_tier: null,
        contract_rule: null,
        tariff_snapshot: null,
        is_proxy_tariff: false,
        rate_change_detected_in_period: true,
        effective_service_date: null,
      };
    }

    if (winningTariffsInPeriod.length > 0) {
      if (hasMidPeriodSplitOrPartialCoverage(winningTariffsInPeriod)) {
        return {
          status: 'IN_REVIEW',
          abstained: true,
          abstention_reason: 'MISSING_SERVICE_DATE_ACROSS_MID_PERIOD_RATE_CHANGE',
          winning_precedence_tier: null,
          contract_rule: null,
          tariff_snapshot: null,
          is_proxy_tariff: false,
          rate_change_detected_in_period: true,
          effective_service_date: null,
        };
      }

      const singleTariff = winningTariffsInPeriod[0]!;
      const isProxy =
        (params.customer_class !== undefined &&
          singleTariff.customer_class !== params.customer_class) ||
        singleTariff.parsed_rules.is_proxy_rate === true;
      return {
        status: 'MATCHED',
        abstained: false,
        abstention_reason: null,
        winning_precedence_tier: 30,
        contract_rule: null,
        tariff_snapshot: singleTariff,
        is_proxy_tariff: isProxy,
        rate_change_detected_in_period: false,
        effective_service_date: null,
      };
    }

    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'NO_APPROVED_RULE_OR_TARIFF_IN_PERIOD',
      winning_precedence_tier: null,
      contract_rule: null,
      tariff_snapshot: null,
      is_proxy_tariff: false,
      rate_change_detected_in_period: false,
      effective_service_date: null,
    };
  }

  const matchingContracts = eligibleContractRules.filter((r) =>
    isDateInInclusiveRange(effectiveServiceDate, r.effective_from, r.effective_to)
  );
  const matchingTariffs = eligibleTariffs.filter((t) =>
    isDateInInclusiveRange(effectiveServiceDate, t.effective_from, t.effective_to)
  );

  // Order tariffs: matching customer_class first, org-specific (org_id !== null) before public (org_id === null)
  const sortedTariffs = [...matchingTariffs].sort((a, b) => {
    if (params.customer_class !== undefined) {
      const aMatch = a.customer_class === params.customer_class ? 1 : 0;
      const bMatch = b.customer_class === params.customer_class ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    const aOrg = a.org_id !== null ? 1 : 0;
    const bOrg = b.org_id !== null ? 1 : 0;
    if (aOrg !== bOrg) return bOrg - aOrg;
    return a.effective_from > b.effective_from ? -1 : a.effective_from < b.effective_from ? 1 : 0;
  });
  const selectedTariff = sortedTariffs[0] ?? null;
  const isProxyTariff = selectedTariff
    ? (params.customer_class !== undefined &&
        selectedTariff.customer_class !== params.customer_class) ||
      selectedTariff.parsed_rules.is_proxy_rate === true
    : false;

  if (matchingContracts.length > 0) {
    const sorted = [...matchingContracts].sort((a, b) => {
      const tierDiff = getContractRulePrecedenceTier(a) - getContractRulePrecedenceTier(b);
      if (tierDiff !== 0) return tierDiff; // 10 (site) < 20 (account)
      return b.priority - a.priority; // highest priority first
    });

    const top = sorted[0]!;
    const topTier = getContractRulePrecedenceTier(top);
    const second = sorted[1];

    if (
      second &&
      getContractRulePrecedenceTier(second) === topTier &&
      second.priority === top.priority
    ) {
      return {
        status: 'IN_REVIEW',
        abstained: true,
        abstention_reason: 'CONFLICTING_CONTRACT_RULES_SAME_PRIORITY',
        winning_precedence_tier: null,
        contract_rule: null,
        tariff_snapshot: selectedTariff,
        is_proxy_tariff: isProxyTariff,
        rate_change_detected_in_period: rateChangeInPeriod,
        effective_service_date: effectiveServiceDate,
      };
    }

    return {
      status: 'MATCHED',
      abstained: false,
      abstention_reason: null,
      winning_precedence_tier: topTier === 10 ? 10 : 20,
      contract_rule: top,
      tariff_snapshot: selectedTariff,
      is_proxy_tariff: false,
      rate_change_detected_in_period: rateChangeInPeriod,
      effective_service_date: effectiveServiceDate,
    };
  }

  if (selectedTariff) {
    return {
      status: 'MATCHED',
      abstained: false,
      abstention_reason: null,
      winning_precedence_tier: 30,
      contract_rule: null,
      tariff_snapshot: selectedTariff,
      is_proxy_tariff: isProxyTariff,
      rate_change_detected_in_period: rateChangeInPeriod,
      effective_service_date: effectiveServiceDate,
    };
  }

  return {
    status: 'IN_REVIEW',
    abstained: true,
    abstention_reason: 'NO_EFFECTIVE_RULE_FOR_SERVICE_DATE',
    winning_precedence_tier: null,
    contract_rule: null,
    tariff_snapshot: null,
    is_proxy_tariff: false,
    rate_change_detected_in_period: rateChangeInPeriod,
    effective_service_date: effectiveServiceDate,
  };
}

export interface ContractPublicationDigestInput {
  readonly review_id: string;
  readonly org_id: string;
  readonly site_id: string | null;
  readonly vendor_name: string;
  readonly vendor_account_number: string;
  readonly contract_code: string;
  readonly currency: string;
  readonly precedence_tier: number;
  readonly effective_from: string;
  readonly effective_to: string | null;
  readonly expected_version: number;
  readonly clauses: readonly ProposedContractClause[];
}

export function computeContractPublicationDigest(
  input: ContractPublicationDigestInput
): string {
  const sortedClauses = [...input.clauses]
    .map((c) => ({
      rule_id: c.rule_id,
      rule_type: c.rule_type,
      page_number: c.page_number,
      clause_text: c.clause_text,
      snippet: c.snippet ?? null,
      typed_rule: c.typed_rule,
      unit: c.unit,
      priority: c.priority,
      citation: c.citation,
    }))
    .sort((a, b) => {
      if (a.rule_type !== b.rule_type) return a.rule_type < b.rule_type ? -1 : 1;
      if (a.rule_id !== b.rule_id) return a.rule_id < b.rule_id ? -1 : 1;
      return b.priority - a.priority;
    });

  return computePackageDigest({
    review_id: input.review_id,
    org_id: input.org_id,
    site_id: input.site_id,
    vendor_name: input.vendor_name.trim(),
    vendor_account_number: input.vendor_account_number.trim(),
    contract_code: input.contract_code.trim(),
    currency: input.currency.toUpperCase(),
    precedence_tier: input.precedence_tier,
    effective_from: input.effective_from,
    effective_to: input.effective_to,
    expected_version: input.expected_version,
    clauses: sortedClauses,
  });
}

/**
 * Deterministic RFC-4122 UUID derived from SHA-256 of publication digest + review metadata.
 */
export function derivePublicationEventId(
  publicationDigest: string,
  reviewId: string,
  expectedVersion: number
): string {
  const hex = sha256Hex(
    canonicalJsonStringify({
      publication_digest: publicationDigest,
      review_id: reviewId,
      expected_version: expectedVersion,
    })
  );
  const p1 = hex.slice(0, 8);
  const p2 = hex.slice(8, 12);
  const p3 = `4${hex.slice(13, 16)}`;
  const variantNibble = ((parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  const p4 = `${variantNibble}${hex.slice(17, 20)}`;
  const p5 = hex.slice(20, 32);
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

export interface ValidateContractReviewPublicationInput {
  readonly review: Pick<
    ContractReviewDto,
    | 'id'
    | 'org_id'
    | 'site_id'
    | 'object_id'
    | 'vendor_name'
    | 'vendor_account_number'
    | 'contract_code'
    | 'currency'
    | 'precedence_tier'
    | 'effective_from'
    | 'effective_to'
    | 'status'
    | 'proposed_clauses'
    | 'expected_version'
  >;
  readonly existing_approved_rules: readonly ContractRule[];
  readonly templates: ContractTemplatesLike;
  readonly revision?: number;
  readonly approved_by?: string | null;
  readonly now_iso?: string;
}

export interface ValidateContractReviewPublicationResult {
  readonly valid: boolean;
  readonly status_code: 200 | 400 | 409;
  readonly reason_code: string | null;
  readonly message: string | null;
  readonly overlaps: readonly OverlappingContractRulePair[];
  readonly publication_digest: string | null;
  readonly publication_event_id: string | null;
  readonly candidate_rules: readonly ContractRule[];
}

export function validateContractReviewForPublication(
  input: ValidateContractReviewPublicationInput
): ValidateContractReviewPublicationResult {
  const { review } = input;
  if (review.status !== 'draft' && review.status !== 'in_review') {
    return {
      valid: false,
      status_code: 409,
      reason_code: 'INVALID_REVIEW_STATUS_FOR_PUBLICATION',
      message: `Contract review "${review.id}" in status "${review.status}" cannot be published`,
      overlaps: [],
      publication_digest: null,
      publication_event_id: null,
      candidate_rules: [],
    };
  }

  if (
    (review.precedence_tier === 10 && review.site_id === null) ||
    (review.precedence_tier === 20 && review.site_id !== null) ||
    (review.precedence_tier !== 10 && review.precedence_tier !== 20)
  ) {
    return {
      valid: false,
      status_code: 400,
      reason_code: 'INVALID_PRECEDENCE_TIER_SCOPE',
      message: `precedence_tier=${review.precedence_tier} is incompatible with site_id=${String(review.site_id)}`,
      overlaps: [],
      publication_digest: null,
      publication_event_id: null,
      candidate_rules: [],
    };
  }

  const dateCheck = validateContractDateRange(review.effective_from, review.effective_to);
  if (!dateCheck.valid) {
    return {
      valid: false,
      status_code: 400,
      reason_code: dateCheck.reason_code,
      message: dateCheck.message,
      overlaps: [],
      publication_digest: null,
      publication_event_id: null,
      candidate_rules: [],
    };
  }

  if (review.proposed_clauses.length === 0) {
    return {
      valid: false,
      status_code: 400,
      reason_code: 'EMPTY_CONTRACT_CLAUSES',
      message: 'Contract review must contain at least one proposed clause to publish',
      overlaps: [],
      publication_digest: null,
      publication_event_id: null,
      candidate_rules: [],
    };
  }

  for (const clause of review.proposed_clauses) {
    const compat = validateContractClauseCompatibility(clause, input.templates);
    if (!compat.valid) {
      return {
        valid: false,
        status_code: 400,
        reason_code: compat.reason_code,
        message: compat.message,
        overlaps: [],
        publication_digest: null,
        publication_event_id: null,
        candidate_rules: [],
      };
    }
  }

  const publicationDigest = computeContractPublicationDigest({
    review_id: review.id,
    org_id: review.org_id,
    site_id: review.site_id,
    vendor_name: review.vendor_name,
    vendor_account_number: review.vendor_account_number,
    contract_code: review.contract_code,
    currency: review.currency,
    precedence_tier: review.precedence_tier,
    effective_from: review.effective_from,
    effective_to: review.effective_to,
    expected_version: review.expected_version,
    clauses: review.proposed_clauses,
  });
  const publicationEventId = derivePublicationEventId(
    publicationDigest,
    review.id,
    review.expected_version
  );

  const nowIso = input.now_iso ?? '2026-01-01T00:00:00Z';
  const revision = input.revision ?? 1;
  const candidateRules: ContractRule[] = review.proposed_clauses.map((clause, idx) => {
    const candidateHex = sha256Hex(`${publicationEventId}:${idx}:${clause.rule_id}`);
    const candidateId = `${candidateHex.slice(0, 8)}-${candidateHex.slice(8, 12)}-4${candidateHex.slice(13, 16)}-8${candidateHex.slice(17, 20)}-${candidateHex.slice(20, 32)}`;
    return {
      id: candidateId,
      org_id: review.org_id,
      site_id: review.site_id,
      contract_code: review.contract_code,
      revision,
      rule_id: clause.rule_id,
      rule_type: clause.rule_type,
      page_number: clause.page_number,
      clause_text: clause.clause_text,
      typed_rule: clause.typed_rule,
      unit: clause.unit,
      priority: clause.priority,
      precedence_tier: review.precedence_tier,
      contract_review_id: review.id,
      source_object_id: review.object_id,
      vendor_account_number: review.vendor_account_number,
      effective_from: review.effective_from,
      effective_to: review.effective_to,
      status: 'approved',
      citation: clause.citation,
      approved_by: input.approved_by ?? null,
      approved_at: nowIso,
      retired_at: null,
      retired_by: null,
      publication_event_id: publicationEventId,
      publication_digest: publicationDigest,
      created_at: nowIso,
    };
  });

  const overlapCheck = detectOverlappingApprovedRules([
    ...input.existing_approved_rules,
    ...candidateRules,
  ]);
  if (overlapCheck.has_overlaps) {
    return {
      valid: false,
      status_code: 409,
      reason_code: 'OVERLAPPING_APPROVED_CONTRACT_RULE',
      message: `Publication overlaps ${overlapCheck.overlaps.length} existing or duplicate approved rule(s) with identical scope, rule_type, and priority`,
      overlaps: overlapCheck.overlaps,
      publication_digest: publicationDigest,
      publication_event_id: publicationEventId,
      candidate_rules: [],
    };
  }

  return {
    valid: true,
    status_code: 200,
    reason_code: null,
    message: null,
    overlaps: [],
    publication_digest: publicationDigest,
    publication_event_id: publicationEventId,
    candidate_rules: candidateRules,
  };
}
