// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import type {
  CalculationManifest,
  CalculationStep,
  Citation,
  ContractRule,
  CustomerClass,
  DeadlineStatus,
  ExtractedInvoicePayload,
  FinancialSummaryBuckets,
  InvoiceAuditStatus,
  MunicipalTariffSnapshot,
  VendorMaster,
  WasteStream,
} from '../contracts/index.ts';
import {
  addCivilMonths,
  civilDiffDays,
  evaluateCreditEligibilityClock,
  utcIsoToLocalCivilDate,
} from './calendar.ts';
import { resolveEffectiveRuleWithPrecedence } from './contractReview.ts';
import {
  addMinor,
  addRational,
  assertSafeMinor,
  CalculationManifestBuilder,
  clampRational,
  compareRational,
  divRational,
  mulRational,
  multiplyMinorByRateHalfUp,
  rational,
  rationalFromNumber,
  rationalToNumber,
  roundHalfUp,
  roundHalfUpToNumber,
  roundRationalToFixed,
  subMinor,
  subRational,
  sumMinor,
  type ExactRational,
} from './money.ts';

export const RECOLOGY_SF_RULESET_VERSION = 'recology_sf_2026_10';
export const ACCESS_CHARGE_UNIT_MINOR = 1864; // $18.64 per use per bin
export const EXCESS_CARDBOARD_8CUFT_MINOR = 1977; // $19.77 per 8 cu ft
export const RESIDENTIAL_PROXY_RATE_MINOR_PER_CY_WK_MO = 21402; // $214.02

export interface WeeklyBinVolumeInput {
  readonly bin_id: string;
  readonly stream: WasteStream;
  readonly bin_count: number | null;
  readonly bin_capacity_cy: number | null;
  readonly pickups_per_week: number | null;
}

export interface WeeklyVolumeResult {
  readonly total_weekly_cy: number | null;
  readonly by_stream: Record<WasteStream, number>;
  readonly has_zero_or_null_volume: boolean;
  readonly status: 'OK' | 'IN_REVIEW';
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
}

export function computeWeeklyCy(
  bins: readonly WeeklyBinVolumeInput[],
  activeVolumetricRate = true
): WeeklyVolumeResult {
  const byStream: Record<WasteStream, ExactRational> = {
    trash: rational(0n),
    recycling: rational(0n),
    compost: rational(0n),
    mixed: rational(0n),
    unknown: rational(0n),
  };

  let hasMissingOrNull = bins.length === 0;
  let total = rational(0n);

  for (const bin of bins) {
    if (
      bin.bin_count === null ||
      bin.bin_capacity_cy === null ||
      bin.pickups_per_week === null ||
      bin.bin_count < 0 ||
      bin.bin_capacity_cy < 0 ||
      bin.pickups_per_week < 0
    ) {
      hasMissingOrNull = true;
      continue;
    }
    const vol = mulRational(
      mulRational(rationalFromNumber(bin.bin_count), rationalFromNumber(bin.bin_capacity_cy)),
      rationalFromNumber(bin.pickups_per_week)
    );
    byStream[bin.stream] = addRational(byStream[bin.stream], vol);
    total = addRational(total, vol);
  }

  const totalNum = rationalToNumber(total);
  const zeroOrNull = hasMissingOrNull || totalNum === 0;
  const mustReview = activeVolumetricRate && zeroOrNull;

  return {
    total_weekly_cy: hasMissingOrNull && totalNum === 0 ? null : totalNum,
    by_stream: {
      trash: rationalToNumber(byStream.trash),
      recycling: rationalToNumber(byStream.recycling),
      compost: rationalToNumber(byStream.compost),
      mixed: rationalToNumber(byStream.mixed),
      unknown: rationalToNumber(byStream.unknown),
    },
    has_zero_or_null_volume: zeroOrNull,
    status: mustReview ? 'IN_REVIEW' : 'OK',
    abstained: mustReview,
    abstention_reason: mustReview
      ? 'ZERO_OR_NULL_VOLUME_ON_ACTIVE_VOLUMETRIC_RATE'
      : null,
  };
}

export interface DiversionDiscountInput {
  readonly eligible_volumetric_base_minor: number;
  readonly fixed_or_ancillary_minor?: number;
  readonly recycling_cy_week: number | null;
  readonly compost_cy_week: number | null;
  readonly trash_cy_week: number | null;
  readonly contract_override_apply_to_fixed?: boolean;
  readonly diversion_separation_verified?: boolean;
}

export interface DiversionDiscountResult {
  readonly status: 'OK' | 'IN_REVIEW';
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly total_cy_week: number | null;
  readonly diversion_ratio: number | null;
  readonly discount_rate: number | null;
  readonly discount_rate_rational: ExactRational | null;
  readonly applied_base_minor: number;
  readonly discount_minor: number | null;
}

export function computeDiversionDiscount(
  input: DiversionDiscountInput
): DiversionDiscountResult {
  assertSafeMinor(input.eligible_volumetric_base_minor, 'eligible_volumetric_base_minor');
  const fixedMinor = input.fixed_or_ancillary_minor ?? 0;
  assertSafeMinor(fixedMinor, 'fixed_or_ancillary_minor');

  const appliedBase = input.contract_override_apply_to_fixed
    ? addMinor(input.eligible_volumetric_base_minor, fixedMinor)
    : input.eligible_volumetric_base_minor;

  if (
    input.recycling_cy_week === null ||
    input.compost_cy_week === null ||
    input.trash_cy_week === null ||
    input.recycling_cy_week < 0 ||
    input.compost_cy_week < 0 ||
    input.trash_cy_week < 0
  ) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'NULL_OR_INVALID_STREAM_VOLUME',
      total_cy_week: null,
      diversion_ratio: null,
      discount_rate: null,
      discount_rate_rational: null,
      applied_base_minor: appliedBase,
      discount_minor: null,
    };
  }

  const r = rationalFromNumber(input.recycling_cy_week);
  const c = rationalFromNumber(input.compost_cy_week);
  const t = rationalFromNumber(input.trash_cy_week);
  const total = addRational(addRational(r, c), t);

  if (compareRational(total, rational(0n)) <= 0) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'ZERO_TOTAL_VOLUME_FOR_DIVERSION_DISCOUNT',
      total_cy_week: 0,
      diversion_ratio: null,
      discount_rate: null,
      discount_rate_rational: null,
      applied_base_minor: appliedBase,
      discount_minor: null,
    };
  }

  if (input.diversion_separation_verified === false) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'DIVERSION_SEPARATION_ELIGIBILITY_UNVERIFIED',
      total_cy_week: rationalToNumber(total),
      diversion_ratio: null,
      discount_rate: null,
      discount_rate_rational: null,
      applied_base_minor: appliedBase,
      discount_minor: null,
    };
  }

  const d = divRational(addRational(r, c), total);
  const threshold = rational(1n, 4n); // 0.25
  const maxDiscount = rational(3n, 4n); // 0.75
  const rate = clampRational(subRational(d, threshold), rational(0n), maxDiscount);
  const discountMinor = multiplyMinorByRateHalfUp(appliedBase, rate);

  return {
    status: 'OK',
    abstained: false,
    abstention_reason: null,
    total_cy_week: rationalToNumber(total),
    diversion_ratio: rationalToNumber(d),
    discount_rate: rationalToNumber(rate),
    discount_rate_rational: rate,
    applied_base_minor: appliedBase,
    discount_minor: discountMinor,
  };
}

export interface ElevationSurchargeInput {
  readonly elevation_ft: number | null;
  readonly applicable_base_minor: number;
}

export interface SurchargeEvaluationResult {
  readonly status: 'OK' | 'IN_REVIEW';
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly rate: number;
  readonly expected_surcharge_minor: number | null;
}

export function evaluateElevationSurcharge(
  input: ElevationSurchargeInput
): SurchargeEvaluationResult {
  assertSafeMinor(input.applicable_base_minor, 'applicable_base_minor');
  if (input.elevation_ft === null || !Number.isFinite(input.elevation_ft)) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'MISSING_ELEVATION_MEASUREMENT',
      rate: 0,
      expected_surcharge_minor: null,
    };
  }

  const absElev = rationalFromNumber(Math.abs(input.elevation_ft));
  const threshold = rational(4n, 1n); // >= 4.00 ft inclusive
  if (compareRational(absElev, threshold) >= 0) {
    const rate = rational(1n, 4n); // 25%
    return {
      status: 'OK',
      abstained: false,
      abstention_reason: null,
      rate: 0.25,
      expected_surcharge_minor: multiplyMinorByRateHalfUp(input.applicable_base_minor, rate),
    };
  }

  return {
    status: 'OK',
    abstained: false,
    abstention_reason: null,
    rate: 0,
    expected_surcharge_minor: 0,
  };
}

export interface DistanceSurchargeInput {
  readonly location_type: 'exterior' | 'interior' | null;
  readonly distance_ft: number | null;
  readonly applicable_base_minor: number;
}

export function evaluateDistanceSurcharge(
  input: DistanceSurchargeInput
): SurchargeEvaluationResult {
  assertSafeMinor(input.applicable_base_minor, 'applicable_base_minor');
  if (input.location_type === null) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'MISSING_LOCATION_TYPE',
      rate: 0,
      expected_surcharge_minor: null,
    };
  }

  if (input.location_type === 'exterior') {
    return {
      status: 'OK',
      abstained: false,
      abstention_reason: null,
      rate: 0,
      expected_surcharge_minor: 0,
    };
  }

  if (input.distance_ft === null || !Number.isFinite(input.distance_ft) || input.distance_ft < 0) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'MISSING_INTERIOR_DISTANCE_MEASUREMENT',
      rate: 0,
      expected_surcharge_minor: null,
    };
  }

  const dist = rationalFromNumber(input.distance_ft);
  const bandBoundary = rational(100n, 1n);

  if (compareRational(dist, bandBoundary) <= 0) {
    const rate = rational(1n, 10n); // +10%
    return {
      status: 'OK',
      abstained: false,
      abstention_reason: null,
      rate: 0.1,
      expected_surcharge_minor: multiplyMinorByRateHalfUp(input.applicable_base_minor, rate),
    };
  }

  const rate = rational(1n, 4n); // +25%
  return {
    status: 'OK',
    abstained: false,
    abstention_reason: null,
    rate: 0.25,
    expected_surcharge_minor: multiplyMinorByRateHalfUp(input.applicable_base_minor, rate),
  };
}

export interface AccessChargeInput {
  readonly gate_id: string | null;
  readonly bin_id: string | null;
  readonly use_count: number | null;
  readonly service_date: string | null;
  readonly is_weekend?: boolean;
  readonly weekend_multiplier?: number;
  readonly shared_gate_bin_count?: number | null;
  readonly has_shared_gate_contract_corroboration?: boolean;
  readonly has_photo_only?: boolean;
}

export interface AccessChargeResult {
  readonly status: 'OK' | 'IN_REVIEW';
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly unit_rate_minor: number;
  readonly expected_minor: number | null;
}

export function evaluateAccessGateCharge(
  input: AccessChargeInput
): AccessChargeResult {
  if (!input.gate_id || !input.bin_id || input.use_count === null || input.service_date === null) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'MISSING_GATE_BIN_USE_OR_DATE',
      unit_rate_minor: ACCESS_CHARGE_UNIT_MINOR,
      expected_minor: null,
    };
  }
  if (input.use_count < 0 || !Number.isFinite(input.use_count)) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'INVALID_ACCESS_USE_COUNT',
      unit_rate_minor: ACCESS_CHARGE_UNIT_MINOR,
      expected_minor: null,
    };
  }
  if ((input.shared_gate_bin_count ?? 1) > 1 && !input.has_shared_gate_contract_corroboration) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'SHARED_GATE_CONTRACT_CORROBORATION_REQUIRED',
      unit_rate_minor: ACCESS_CHARGE_UNIT_MINOR,
      expected_minor: null,
    };
  }
  if (input.has_photo_only) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'PHOTO_ALONE_DOES_NOT_LIQUIDATE_ACCESS_CREDIT',
      unit_rate_minor: ACCESS_CHARGE_UNIT_MINOR,
      expected_minor: null,
    };
  }

  const multiplier = input.is_weekend ? (input.weekend_multiplier ?? 1) : 1;
  const totalRational = mulRational(
    mulRational(rational(BigInt(ACCESS_CHARGE_UNIT_MINOR)), rationalFromNumber(input.use_count)),
    rationalFromNumber(multiplier)
  );
  return {
    status: 'OK',
    abstained: false,
    abstention_reason: null,
    unit_rate_minor: ACCESS_CHARGE_UNIT_MINOR,
    expected_minor: roundHalfUpToNumber(totalRational),
  };
}

export interface ExcessCardboardInput {
  readonly placed_outside_bin: boolean;
  readonly documented_cubic_ft: number | null;
  readonly billing_basis: 'exact_prorate' | 'ceil_8cuft' | null;
}

export interface ExcessCardboardResult {
  readonly status: 'OK' | 'IN_REVIEW';
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly unit_rate_minor: number;
  readonly expected_minor: number | null;
}

export function evaluateExcessCardboard(
  input: ExcessCardboardInput
): ExcessCardboardResult {
  if (
    !input.placed_outside_bin ||
    input.documented_cubic_ft === null ||
    !Number.isFinite(input.documented_cubic_ft) ||
    input.documented_cubic_ft < 0
  ) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: !input.placed_outside_bin
        ? 'OUTSIDE_BIN_PLACEMENT_NOT_CONFIRMED'
        : 'MISSING_DOCUMENTED_CUBIC_FT',
      unit_rate_minor: EXCESS_CARDBOARD_8CUFT_MINOR,
      expected_minor: null,
    };
  }

  if (input.documented_cubic_ft === 0) {
    return {
      status: 'OK',
      abstained: false,
      abstention_reason: null,
      unit_rate_minor: EXCESS_CARDBOARD_8CUFT_MINOR,
      expected_minor: 0,
    };
  }

  const unitsRational = divRational(
    rationalFromNumber(input.documented_cubic_ft),
    rational(8n, 1n)
  );
  const isExactMultiple = unitsRational.den === 1n;

  if (!isExactMultiple && input.billing_basis === null) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'MISSING_FRACTIONAL_BILLING_BASIS',
      unit_rate_minor: EXCESS_CARDBOARD_8CUFT_MINOR,
      expected_minor: null,
    };
  }

  if (input.billing_basis === 'ceil_8cuft' && !isExactMultiple) {
    const ceilUnits = BigInt(Math.ceil(input.documented_cubic_ft / 8));
    return {
      status: 'OK',
      abstained: false,
      abstention_reason: null,
      unit_rate_minor: EXCESS_CARDBOARD_8CUFT_MINOR,
      expected_minor: Number(ceilUnits * BigInt(EXCESS_CARDBOARD_8CUFT_MINOR)),
    };
  }

  return {
    status: 'OK',
    abstained: false,
    abstention_reason: null,
    unit_rate_minor: EXCESS_CARDBOARD_8CUFT_MINOR,
    expected_minor: roundHalfUpToNumber(
      mulRational(unitsRational, rational(BigInt(EXCESS_CARDBOARD_8CUFT_MINOR)))
    ),
  };
}

export interface ContaminationChargeInput {
  readonly stream: WasteStream;
  readonly billed_minor: number;
  readonly charge_basis: 'reclassification_as_trash' | 'discount_loss' | 'surcharge' | null;
  readonly has_prior_warning: boolean | null;
  readonly warning_required_by_contract: boolean;
  readonly has_tariff_or_contract_basis: boolean | null;
  readonly single_photo_tag_only: boolean;
  readonly documented_expected_minor?: number | null;
}

export interface ContaminationChargeResult {
  readonly status: 'OK' | 'IN_REVIEW';
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly expected_minor: number | null;
  readonly delta_minor: number | null;
  readonly auto_100pct_surcharge_blocked: boolean;
}

export function evaluateContaminationCharge(
  input: ContaminationChargeInput
): ContaminationChargeResult {
  assertSafeMinor(input.billed_minor, 'billed_minor');

  // Single photo tag NEVER auto-authorizes 100% surcharge
  if (input.single_photo_tag_only) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'SINGLE_PHOTO_TAG_CANNOT_AUTHORIZE_100PCT_SURCHARGE',
      expected_minor: null,
      delta_minor: null,
      auto_100pct_surcharge_blocked: true,
    };
  }

  if (
    input.charge_basis === null ||
    input.has_tariff_or_contract_basis === null ||
    (input.warning_required_by_contract && input.has_prior_warning === null)
  ) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'MISSING_CONTAMINATION_BASIS_OR_WARNING_RECORD',
      expected_minor: null,
      delta_minor: null,
      auto_100pct_surcharge_blocked: false,
    };
  }

  if (!input.has_tariff_or_contract_basis) {
    return {
      status: 'OK',
      abstained: false,
      abstention_reason: null,
      expected_minor: 0,
      delta_minor: input.billed_minor,
      auto_100pct_surcharge_blocked: false,
    };
  }

  if (input.warning_required_by_contract && input.has_prior_warning === false) {
    return {
      status: 'OK',
      abstained: false,
      abstention_reason: null,
      expected_minor: 0,
      delta_minor: input.billed_minor,
      auto_100pct_surcharge_blocked: false,
    };
  }

  if (input.documented_expected_minor === undefined || input.documented_expected_minor === null) {
    return {
      status: 'IN_REVIEW',
      abstained: true,
      abstention_reason: 'MISSING_DOCUMENTED_CONTAMINATION_EXPECTED_AMOUNT',
      expected_minor: null,
      delta_minor: null,
      auto_100pct_surcharge_blocked: false,
    };
  }

  assertSafeMinor(input.documented_expected_minor, 'documented_expected_minor');
  return {
    status: 'OK',
    abstained: false,
    abstention_reason: null,
    expected_minor: input.documented_expected_minor,
    delta_minor: subMinor(input.billed_minor, input.documented_expected_minor),
    auto_100pct_surcharge_blocked: false,
  };
}

export interface InvoiceBalanceBridgeInput {
  readonly prior_balance_minor: number;
  readonly current_charges_minor: number;
  readonly taxes_minor: number;
  readonly discounts_minor: number;
  readonly payments_minor: number;
  readonly credits_minor: number;
  readonly adjustments_minor: number;
  readonly total_due_minor: number;
  readonly line_billed_sum_minor: number;
}

export interface InvoiceBalanceBridgeResult {
  readonly bridge_balanced: boolean;
  readonly computed_total_due_minor: number;
  readonly bridge_discrepancy_minor: number;
  readonly line_sum_matches_current_charges: boolean;
  readonly line_sum_discrepancy_minor: number;
}

export function verifyInvoiceBalanceBridge(
  input: InvoiceBalanceBridgeInput
): InvoiceBalanceBridgeResult {
  const computedTotalDue =
    input.prior_balance_minor +
    input.current_charges_minor +
    input.taxes_minor -
    input.discounts_minor -
    input.payments_minor -
    input.credits_minor +
    input.adjustments_minor;
  assertSafeMinor(computedTotalDue, 'computedTotalDue');
  assertSafeMinor(input.total_due_minor, 'total_due_minor');
  assertSafeMinor(input.line_billed_sum_minor, 'line_billed_sum_minor');

  const bridgeDiscrepancy = subMinor(input.total_due_minor, computedTotalDue);
  const lineSumDiscrepancy = subMinor(input.current_charges_minor, input.line_billed_sum_minor);

  return {
    bridge_balanced: bridgeDiscrepancy === 0,
    computed_total_due_minor: computedTotalDue,
    bridge_discrepancy_minor: bridgeDiscrepancy,
    line_sum_matches_current_charges: lineSumDiscrepancy === 0,
    line_sum_discrepancy_minor: lineSumDiscrepancy,
  };
}

export interface ApplicableRuleSelection {
  readonly status: 'MATCHED' | 'IN_REVIEW';
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly contract_rule: ContractRule | null;
  readonly tariff_snapshot: MunicipalTariffSnapshot | null;
  readonly rate_change_detected_in_period: boolean;
  readonly winning_precedence_tier?: 10 | 20 | 30 | null;
  readonly is_proxy_tariff?: boolean;
  readonly effective_service_date?: string | null;
}

export function selectEffectiveRuleForLine(params: {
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
}): ApplicableRuleSelection {
  const res = resolveEffectiveRuleWithPrecedence(params);
  return {
    status: res.status,
    abstained: res.abstained,
    abstention_reason: res.abstention_reason,
    contract_rule: res.contract_rule,
    tariff_snapshot: res.tariff_snapshot,
    rate_change_detected_in_period: res.rate_change_detected_in_period,
    winning_precedence_tier: res.winning_precedence_tier,
    is_proxy_tariff: res.is_proxy_tariff,
    effective_service_date: res.effective_service_date,
  };
}

export interface PropertyProrationShare {
  readonly site_id: string;
  readonly vendor_account_number: string;
  readonly weight: number;
}

export interface AllocatedPropertyAmount {
  readonly site_id: string;
  readonly vendor_account_number: string;
  readonly allocated_minor: number;
}

export function allocateMultiPropertyAmount(
  totalMinor: number,
  shares: readonly PropertyProrationShare[]
): AllocatedPropertyAmount[] {
  assertSafeMinor(totalMinor, 'totalMinor');
  if (shares.length === 0) {
    return [];
  }
  const totalWeight = shares.reduce(
    (acc, s) => addRational(acc, rationalFromNumber(s.weight)),
    rational(0n)
  );
  if (compareRational(totalWeight, rational(0n)) <= 0) {
    return shares.map((s) => ({
      site_id: s.site_id,
      vendor_account_number: s.vendor_account_number,
      allocated_minor: 0,
    }));
  }

  const allocations = shares.map((s) => {
    const shareRatio = divRational(rationalFromNumber(s.weight), totalWeight);
    return {
      site_id: s.site_id,
      vendor_account_number: s.vendor_account_number,
      weight: s.weight,
      allocated_minor: multiplyMinorByRateHalfUp(totalMinor, shareRatio),
    };
  });

  const allocatedSum = sumMinor(allocations.map((a) => a.allocated_minor));
  const pennyDiff = subMinor(totalMinor, allocatedSum);
  if (pennyDiff !== 0) {
    // Deterministic remainder assignment to highest-weight site (tie-break by site_id)
    let bestIdx = 0;
    for (let i = 1; i < allocations.length; i += 1) {
      if (
        allocations[i]!.weight > allocations[bestIdx]!.weight ||
        (allocations[i]!.weight === allocations[bestIdx]!.weight &&
          allocations[i]!.site_id < allocations[bestIdx]!.site_id)
      ) {
        bestIdx = i;
      }
    }
    allocations[bestIdx] = {
      ...allocations[bestIdx]!,
      allocated_minor: addMinor(allocations[bestIdx]!.allocated_minor, pennyDiff),
    };
  }

  return allocations.map(({ site_id, vendor_account_number, allocated_minor }) => ({
    site_id,
    vendor_account_number,
    allocated_minor,
  }));
}

export interface VendorMasterMutationCheck {
  readonly mutated: boolean;
  readonly blocked: boolean;
  readonly changed_fields: string[];
  readonly reason_codes: string[];
}

export function detectVendorMasterMutation(
  extracted: Pick<
    ExtractedInvoicePayload,
    'remit_to_name' | 'remit_to_address' | 'bank_routing_last4' | 'bank_account_fingerprint'
  >,
  vendorMaster: VendorMaster
): VendorMasterMutationCheck {
  const changedFields: string[] = [];
  const reasonCodes: string[] = [];

  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

  if (
    extracted.remit_to_name?.value &&
    norm(extracted.remit_to_name.value) !== norm(vendorMaster.remit_to_name)
  ) {
    changedFields.push('remit_to_name');
    reasonCodes.push('VENDOR_REMIT_TO_NAME_MUTATION');
  }
  if (
    extracted.remit_to_address?.value &&
    norm(extracted.remit_to_address.value) !== norm(vendorMaster.remit_to_address)
  ) {
    changedFields.push('remit_to_address');
    reasonCodes.push('VENDOR_REMIT_TO_ADDRESS_MUTATION');
  }
  if (
    extracted.bank_routing_last4?.value &&
    extracted.bank_routing_last4.value.trim() !== vendorMaster.bank_routing_last4.trim()
  ) {
    changedFields.push('bank_routing_last4');
    reasonCodes.push('VENDOR_BANK_ROUTING_MUTATION');
  }
  if (
    extracted.bank_account_fingerprint?.value &&
    extracted.bank_account_fingerprint.value.trim() !==
      vendorMaster.bank_account_fingerprint.trim()
  ) {
    changedFields.push('bank_account_fingerprint');
    reasonCodes.push('VENDOR_BANK_ACCOUNT_MUTATION');
  }

  const mutated = changedFields.length > 0;
  return {
    mutated,
    blocked: mutated,
    changed_fields: changedFields,
    reason_codes: reasonCodes,
  };
}

export type DriverState = 'present' | 'explicit_zero' | 'absent';

export function classifyDriverValue(
  value: number | null | undefined,
  fieldStatus?: string | null
): DriverState {
  if (fieldStatus === 'missing' || fieldStatus === 'unreadable') {
    return 'absent';
  }
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'absent';
  }
  if (value === 0 || fieldStatus === 'explicit_zero') {
    return 'explicit_zero';
  }
  return 'present';
}

export interface SiteIdentityTarget {
  readonly id: string;
  readonly vendor_name: string;
  readonly vendor_account_number: string;
  readonly customer_class: CustomerClass;
  readonly timezone?: string;
}

export interface ExtractedSiteIdentity {
  readonly site_id?: string | null;
  readonly vendor_name: string | null;
  readonly vendor_account_number: string | null;
  readonly customer_class?: CustomerClass | null;
}

export interface SiteOrAccountMismatchResult {
  readonly mismatched: boolean;
  readonly reason_code: 'SITE_OR_ACCOUNT_MISMATCH' | null;
  readonly mismatched_fields: readonly string[];
  readonly details: readonly string[];
}

export function detectSiteOrAccountMismatch(
  extracted: ExtractedSiteIdentity,
  site: SiteIdentityTarget
): SiteOrAccountMismatchResult {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const mismatchedFields: string[] = [];
  const details: string[] = [];

  if (extracted.site_id && extracted.site_id !== site.id) {
    mismatchedFields.push('site_id');
    details.push(`site_id "${extracted.site_id}" !== "${site.id}"`);
  }
  if (
    extracted.vendor_account_number &&
    norm(extracted.vendor_account_number) !== norm(site.vendor_account_number)
  ) {
    mismatchedFields.push('vendor_account_number');
    details.push(
      `vendor_account_number "${extracted.vendor_account_number}" !== "${site.vendor_account_number}"`
    );
  }
  if (extracted.vendor_name && norm(extracted.vendor_name) !== norm(site.vendor_name)) {
    mismatchedFields.push('vendor_name');
    details.push(`vendor_name "${extracted.vendor_name}" !== "${site.vendor_name}"`);
  }
  if (extracted.customer_class && extracted.customer_class !== site.customer_class) {
    mismatchedFields.push('customer_class');
    details.push(`customer_class "${extracted.customer_class}" !== "${site.customer_class}"`);
  }

  return {
    mismatched: mismatchedFields.length > 0,
    reason_code: mismatchedFields.length > 0 ? 'SITE_OR_ACCOUNT_MISMATCH' : null,
    mismatched_fields: mismatchedFields,
    details,
  };
}

export interface LineServiceFactsInput {
  readonly weekly_cy_result?: WeeklyVolumeResult | null;
  readonly recycling_cy_week?: number | null;
  readonly compost_cy_week?: number | null;
  readonly trash_cy_week?: number | null;
  readonly diversion_separation_verified?: boolean;
  readonly pickup_count?: number | null;
  readonly pickup_count_status?: string | null;
  readonly quantity?: number | null;
  readonly quantity_status?: string | null;
  readonly elevation_ft?: number | null;
  readonly location_type?: 'exterior' | 'interior' | null;
  readonly distance_ft?: number | null;
  readonly applicable_base_minor?: number | null;
  readonly gate_id?: string | null;
  readonly bin_id?: string | null;
  readonly use_count?: number | null;
  readonly is_weekend?: boolean;
  readonly weekend_multiplier?: number;
  readonly shared_gate_bin_count?: number | null;
  readonly has_shared_gate_contract_corroboration?: boolean;
  readonly physical_proof_verified?: boolean;
  readonly has_photo_only?: boolean;
  readonly placed_outside_bin?: boolean;
  readonly documented_cubic_ft?: number | null;
  readonly billing_basis?: 'exact_prorate' | 'ceil_8cuft' | null;
  readonly contamination_charge_basis?:
    | 'reclassification_as_trash'
    | 'discount_loss'
    | 'surcharge'
    | null;
  readonly has_prior_warning?: boolean | null;
  readonly warning_required_by_contract?: boolean;
  readonly single_photo_tag_only?: boolean;
  readonly documented_contamination_expected_minor?: number | null;
  readonly fixed_or_ancillary_minor?: number | null;
}

export type TypedLineRuleCategory =
  | 'fixed_fee'
  | 'per_pickup'
  | 'volumetric_haul'
  | 'diversion_discount'
  | 'elevation_surcharge'
  | 'distance_surcharge'
  | 'access_gate'
  | 'excess_cardboard'
  | 'contamination';

export interface EvaluateTypedLineInput {
  readonly line_id: string;
  readonly line_number: number;
  readonly service_date: string | null;
  readonly service_timestamp_utc?: string | null;
  readonly notification_date?: string | null;
  readonly received_date?: string | null;
  readonly acknowledgment_date?: string | null;
  readonly site_timezone?: string;
  readonly site_id?: string;
  readonly vendor_account_number?: string;
  readonly customer_class: CustomerClass;
  readonly billing_period_start: string;
  readonly billing_period_end: string;
  readonly stream: WasteStream;
  readonly description: string;
  readonly unit: string | null;
  readonly billed_minor: number;
  readonly rule_type: string | null;
  readonly contract_rules: readonly ContractRule[];
  readonly tariff_snapshots: readonly MunicipalTariffSnapshot[];
  readonly service_facts?: LineServiceFactsInput;
  readonly evidence_corroborated?: boolean;
  // Explicitly non-authoritative PDF hints (always ignored for expected_minor calculation)
  readonly declared_expected_minor_note?: number | string | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface EvaluatedTypedLineResult {
  readonly line_id: string;
  readonly line_number: number;
  readonly service_date: string | null;
  readonly billed_minor: number;
  readonly expected_minor: number | null;
  readonly delta_minor: number | null;
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly driver_state: DriverState;
  readonly applied_base_minor: number | null;
  readonly unit_rate_minor: number | null;
  readonly formula_text: string;
  readonly rounding_mode: 'HALF_UP';
  readonly rule_id: string | null;
  readonly rule_version: string | null;
  readonly rule_source_type: 'contract_rule' | 'tariff_snapshot' | null;
  readonly contract_rule_id: string | null;
  readonly precedence_tier: 10 | 20 | 30 | null;
  readonly citations: readonly Citation[];
  readonly calculation_steps: readonly CalculationStep[];
  readonly is_proxy_rate: boolean;
  readonly finding_code: string | null;
  readonly category: string;
  readonly evidence_corroborated: boolean;
  readonly audit_line_input: AuditLineInput;
}

function readTariffTypedRule(
  tariff: MunicipalTariffSnapshot,
  ruleType: string
): Record<string, unknown> | null {
  const parsed = tariff.parsed_rules;
  if (
    parsed.rules &&
    typeof parsed.rules === 'object' &&
    !Array.isArray(parsed.rules) &&
    ruleType in (parsed.rules as Record<string, unknown>)
  ) {
    const entry = (parsed.rules as Record<string, unknown>)[ruleType];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      return entry as Record<string, unknown>;
    }
  }
  if (ruleType in parsed) {
    const entry = parsed[ruleType];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      return entry as Record<string, unknown>;
    }
  }
  return null;
}

function readSafeMinorField(
  obj: Record<string, unknown>,
  keys: readonly string[]
): number | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isSafeInteger(v)) {
      return v;
    }
  }
  return null;
}

function unitsAreCompatible(lineUnit: string | null, ruleUnit: string): boolean {
  if (!lineUnit || !lineUnit.trim()) return true;
  const norm = (u: string) => u.trim().toLowerCase();
  const l = norm(lineUnit);
  const r = norm(ruleUnit);
  if (l === r) return true;
  const groups: readonly (readonly string[])[] = [
    ['usd/month', 'usd/flat', 'per_month', 'month', 'mo'],
    ['usd/pickup', 'per_pickup', 'pickup', 'pickups', 'usd/use', 'use'],
    ['usd/cy-week/month', 'cy/week', 'cy/wk', 'usd/cy'],
    ['per_use_per_bin_pickup', 'usd/use', 'use'],
    ['per_8_cuft', 'usd/8cuft', 'cuft'],
    ['ratio', 'pct', '%'],
  ];
  return groups.some((g) => g.includes(l) && g.includes(r));
}

/**
 * Pure typed contract/tariff line evaluator with ZERO PDF authority (`DEF-01`, `DEF-02`).
 * Completely ignores any PDF-embedded `explicit_expected_minor` / `declared_expected_minor_note`.
 */
export function evaluateContractOrTariffLine(
  input: EvaluateTypedLineInput
): EvaluatedTypedLineResult {
  assertSafeMinor(input.billed_minor, `line[${input.line_number}].billed_minor`);
  const timezone = input.site_timezone ?? 'America/Los_Angeles';
  const resolvedServiceDate =
    input.service_date ??
    (input.service_timestamp_utc
      ? utcIsoToLocalCivilDate(input.service_timestamp_utc, timezone)
      : null);

  const ruleSel = selectEffectiveRuleForLine({
    service_date: resolvedServiceDate,
    site_timezone: timezone,
    billing_period_start: input.billing_period_start,
    billing_period_end: input.billing_period_end,
    rule_type: input.rule_type ?? undefined,
    site_id: input.site_id,
    vendor_account_number: input.vendor_account_number,
    customer_class: input.customer_class,
    contract_rules: input.contract_rules,
    tariff_snapshots: input.tariff_snapshots,
  });

  const facts = input.service_facts ?? {};
  const category = input.rule_type ?? ruleSel.contract_rule?.rule_type ?? 'unclassified';

  const makeAbstain = (
    reason: string,
    opts?: {
      isProxy?: boolean;
      driverState?: DriverState;
      citations?: readonly Citation[];
      ruleId?: string | null;
      ruleVersion?: string | null;
      ruleSourceType?: 'contract_rule' | 'tariff_snapshot' | null;
      contractRuleId?: string | null;
      precedenceTier?: 10 | 20 | 30 | null;
      appliedBaseMinor?: number | null;
      unitRateMinor?: number | null;
      findingCode?: string | null;
    }
  ): EvaluatedTypedLineResult => {
    const citations = opts?.citations ?? [];
    const step: CalculationStep = {
      step_index: 0,
      label: `line_${input.line_number}_abstain`,
      formula: 'abstain(insufficient_monetary_source_or_facts)',
      inputs: {
        line_number: input.line_number,
        rule_type: category,
        reason,
      },
      output_value: null,
      unit: 'minor_cents',
    };
    const auditLineInput: AuditLineInput = {
      line_id: input.line_id,
      line_number: input.line_number,
      service_date: resolvedServiceDate,
      notification_date: input.notification_date ?? null,
      received_date: input.received_date ?? null,
      acknowledgment_date: input.acknowledgment_date ?? null,
      stream: input.stream,
      description: input.description,
      quantity: facts.pickup_count ?? facts.quantity ?? null,
      unit: input.unit,
      billed_minor: input.billed_minor,
      expected_minor: null,
      applied_base_minor: opts?.appliedBaseMinor ?? null,
      rule_id: opts?.ruleId ?? null,
      rule_version: opts?.ruleVersion ?? null,
      rule_source_type: opts?.ruleSourceType ?? null,
      contract_rule_id: opts?.contractRuleId ?? null,
      finding_code: opts?.findingCode ?? undefined,
      category,
      is_proxy_rate: opts?.isProxy ?? false,
      evidence_corroborated: false,
      force_in_review: true,
      abstention_reason: reason,
      citations,
      calculation_steps: [step],
    };
    return {
      line_id: input.line_id,
      line_number: input.line_number,
      service_date: resolvedServiceDate,
      billed_minor: input.billed_minor,
      expected_minor: null,
      delta_minor: null,
      abstained: true,
      abstention_reason: reason,
      driver_state: opts?.driverState ?? 'absent',
      applied_base_minor: opts?.appliedBaseMinor ?? null,
      unit_rate_minor: opts?.unitRateMinor ?? null,
      formula_text: 'ABSTAINED',
      rounding_mode: 'HALF_UP',
      rule_id: opts?.ruleId ?? null,
      rule_version: opts?.ruleVersion ?? null,
      rule_source_type: opts?.ruleSourceType ?? null,
      contract_rule_id: opts?.contractRuleId ?? null,
      precedence_tier: opts?.precedenceTier ?? null,
      citations,
      calculation_steps: [step],
      is_proxy_rate: opts?.isProxy ?? false,
      finding_code: opts?.findingCode ?? null,
      category,
      evidence_corroborated: false,
      audit_line_input: auditLineInput,
    };
  };

  if (ruleSel.abstained) {
    return makeAbstain(ruleSel.abstention_reason ?? 'INSUFFICIENT_MONETARY_SOURCE_OR_FACTS');
  }

  const citations: Citation[] = [];
  if (ruleSel.contract_rule) {
    citations.push({
      source_type: 'contract_rule',
      source_id: ruleSel.contract_rule.id,
      rule_id: ruleSel.contract_rule.rule_id,
      page_number: ruleSel.contract_rule.page_number,
      clause_text: ruleSel.contract_rule.clause_text,
      label: ruleSel.contract_rule.citation,
    });
  } else if (ruleSel.tariff_snapshot) {
    citations.push({
      source_type: 'tariff_snapshot',
      source_id: ruleSel.tariff_snapshot.id,
      label: `${ruleSel.tariff_snapshot.jurisdiction} (${ruleSel.tariff_snapshot.effective_from})`,
    });
  }

  const sourceRule = ruleSel.contract_rule;
  const sourceTariff = ruleSel.tariff_snapshot;
  const ruleSourceType: 'contract_rule' | 'tariff_snapshot' | null = sourceRule
    ? 'contract_rule'
    : sourceTariff
      ? 'tariff_snapshot'
      : null;
  const ruleId = sourceRule?.rule_id ?? (sourceTariff ? `TARIFF_${sourceTariff.id.slice(0, 8)}` : null);
  const ruleVersion = sourceRule
    ? `${sourceRule.contract_code}:rev${sourceRule.revision}`
    : sourceTariff?.parser_version ?? null;
  const contractRuleId = sourceRule?.id ?? null;
  const precedenceTier = ruleSel.winning_precedence_tier ?? null;

  const isProxyRate =
    Boolean(ruleSel.is_proxy_tariff) ||
    (!sourceRule && sourceTariff?.parsed_rules?.is_proxy_rate === true) ||
    (sourceRule?.typed_rule?.is_proxy_rate === true && input.customer_class === 'commercial') ||
    (sourceTariff !== null && !sourceRule && sourceTariff.customer_class !== input.customer_class);

  if (isProxyRate) {
    return makeAbstain('RESIDENTIAL_PROXY_RATE_ON_COMMERCIAL_ACCOUNT', {
      isProxy: true,
      citations,
      ruleId,
      ruleVersion,
      ruleSourceType,
      contractRuleId,
      precedenceTier,
    });
  }

  if (!input.rule_type && !sourceRule?.rule_type) {
    return makeAbstain('MISSING_RULE_TYPE', {
      citations,
      ruleId,
      ruleVersion,
      ruleSourceType,
      contractRuleId,
      precedenceTier,
    });
  }

  const effectiveRuleType = input.rule_type ?? sourceRule!.rule_type;
  const typedRule: Record<string, unknown> | null = sourceRule
    ? sourceRule.typed_rule
    : sourceTariff
      ? readTariffTypedRule(sourceTariff, effectiveRuleType)
      : null;

  const ruleUnit: string | null = sourceRule
    ? sourceRule.unit
    : typeof typedRule?.unit === 'string'
      ? typedRule.unit
      : null;

  if (!typedRule || !ruleUnit || ruleUnit.trim() === '') {
    return makeAbstain('MISSING_RATE_OR_UNIT', {
      citations,
      ruleId,
      ruleVersion,
      ruleSourceType,
      contractRuleId,
      precedenceTier,
    });
  }

  if (!unitsAreCompatible(input.unit, ruleUnit)) {
    return makeAbstain('UNIT_MISMATCH', {
      citations,
      ruleId,
      ruleVersion,
      ruleSourceType,
      contractRuleId,
      precedenceTier,
    });
  }

  const makeSuccess = (params: {
    expectedMinor: number;
    driverState: DriverState;
    appliedBaseMinor: number | null;
    unitRateMinor: number | null;
    formulaText: string;
    findingCode: string;
    evidenceCorroborated: boolean;
    stepInputs: Record<string, string | number | boolean | null>;
  }): EvaluatedTypedLineResult => {
    assertSafeMinor(params.expectedMinor, `line[${input.line_number}].expected_minor`);
    const deltaMinor = subMinor(input.billed_minor, params.expectedMinor);
    const step: CalculationStep = {
      step_index: 0,
      label: `line_${input.line_number}_${effectiveRuleType}`,
      formula: params.formulaText,
      inputs: {
        ...params.stepInputs,
        rule_id: ruleId,
        rule_version: ruleVersion,
        precedence_tier: precedenceTier,
        rounding_mode: 'HALF_UP',
      },
      output_value: params.expectedMinor,
      unit: 'minor_cents',
    };
    const auditLineInput: AuditLineInput = {
      line_id: input.line_id,
      line_number: input.line_number,
      service_date: resolvedServiceDate,
      notification_date: input.notification_date ?? null,
      received_date: input.received_date ?? null,
      acknowledgment_date: input.acknowledgment_date ?? null,
      stream: input.stream,
      description: input.description,
      quantity: facts.pickup_count ?? facts.quantity ?? null,
      unit: input.unit ?? ruleUnit,
      billed_minor: input.billed_minor,
      expected_minor: params.expectedMinor,
      applied_base_minor: params.appliedBaseMinor,
      rule_id: ruleId,
      rule_version: ruleVersion,
      rule_source_type: ruleSourceType,
      contract_rule_id: contractRuleId,
      finding_code: deltaMinor !== 0 ? params.findingCode : undefined,
      category: effectiveRuleType,
      is_proxy_rate: false,
      evidence_corroborated: params.evidenceCorroborated,
      force_in_review: false,
      abstention_reason: null,
      citations,
      calculation_steps: [step],
    };

    return {
      line_id: input.line_id,
      line_number: input.line_number,
      service_date: resolvedServiceDate,
      billed_minor: input.billed_minor,
      expected_minor: params.expectedMinor,
      delta_minor: deltaMinor,
      abstained: false,
      abstention_reason: null,
      driver_state: params.driverState,
      applied_base_minor: params.appliedBaseMinor,
      unit_rate_minor: params.unitRateMinor,
      formula_text: params.formulaText,
      rounding_mode: 'HALF_UP',
      rule_id: ruleId,
      rule_version: ruleVersion,
      rule_source_type: ruleSourceType,
      contract_rule_id: contractRuleId,
      precedence_tier: precedenceTier,
      citations,
      calculation_steps: [step],
      is_proxy_rate: false,
      finding_code: deltaMinor !== 0 ? params.findingCode : null,
      category: effectiveRuleType,
      evidence_corroborated: params.evidenceCorroborated,
      audit_line_input: auditLineInput,
    };
  };

  switch (effectiveRuleType) {
    case 'fixed_fee': {
      const unitRateMinor = readSafeMinorField(typedRule, ['unit_rate_minor', 'rate_minor']);
      if (unitRateMinor === null) {
        return makeAbstain('MISSING_RATE_OR_UNIT', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      const qState = classifyDriverValue(facts.quantity, facts.quantity_status);
      const qty = qState === 'absent' ? 1 : facts.quantity!;
      if (qty < 0) {
        return makeAbstain('INVALID_QUANTITY', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          unitRateMinor,
        });
      }
      const expectedMinor =
        qState === 'explicit_zero'
          ? 0
          : multiplyMinorByRateHalfUp(unitRateMinor, rationalFromNumber(qty));
      return makeSuccess({
        expectedMinor,
        driverState: qState === 'absent' ? 'present' : qState,
        appliedBaseMinor: unitRateMinor,
        unitRateMinor,
        formulaText: `fixed_fee: round_half_up(${unitRateMinor} * ${qty}) = ${expectedMinor}`,
        findingCode: 'FIXED_FEE_VARIANCE',
        evidenceCorroborated: input.evidence_corroborated ?? true,
        stepInputs: { unit_rate_minor: unitRateMinor, quantity: qty, unit: ruleUnit },
      });
    }

    case 'per_pickup': {
      const unitRateMinor = readSafeMinorField(typedRule, ['unit_rate_minor', 'rate_minor']);
      if (unitRateMinor === null) {
        return makeAbstain('MISSING_RATE_OR_UNIT', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      if (facts.physical_proof_verified === false) {
        return makeAbstain('MISSING_PHYSICAL_SERVICE_PROOF', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          unitRateMinor,
        });
      }
      const rawCount = facts.pickup_count !== undefined ? facts.pickup_count : facts.quantity;
      const countStatus = facts.pickup_count_status ?? facts.quantity_status;
      const dState = classifyDriverValue(rawCount, countStatus);
      if (dState === 'absent') {
        return makeAbstain('MISSING_PICKUP_COUNT_DRIVER', {
          driverState: 'absent',
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          unitRateMinor,
        });
      }
      const count = dState === 'explicit_zero' ? 0 : rawCount!;
      if (count < 0) {
        return makeAbstain('INVALID_PICKUP_COUNT_DRIVER', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          unitRateMinor,
        });
      }
      const expectedMinor =
        dState === 'explicit_zero'
          ? 0
          : multiplyMinorByRateHalfUp(unitRateMinor, rationalFromNumber(count));
      return makeSuccess({
        expectedMinor,
        driverState: dState,
        appliedBaseMinor: expectedMinor,
        unitRateMinor,
        formulaText: `per_pickup: round_half_up(${unitRateMinor} * ${count}) = ${expectedMinor}`,
        findingCode: 'PER_PICKUP_RATE_VARIANCE',
        evidenceCorroborated: input.evidence_corroborated ?? (facts.physical_proof_verified ?? true),
        stepInputs: { unit_rate_minor: unitRateMinor, pickup_count: count, unit: ruleUnit },
      });
    }

    case 'volumetric_haul': {
      const flatBaseMinor = readSafeMinorField(typedRule, [
        'base_minor',
        'eligible_volumetric_base_minor',
      ]);
      const unitRateMinor = readSafeMinorField(typedRule, ['unit_rate_minor', 'rate_minor']);
      if (flatBaseMinor !== null && unitRateMinor === null) {
        return makeSuccess({
          expectedMinor: flatBaseMinor,
          driverState: flatBaseMinor === 0 ? 'explicit_zero' : 'present',
          appliedBaseMinor: flatBaseMinor,
          unitRateMinor: flatBaseMinor,
          formulaText: `volumetric_haul_contract_base: ${flatBaseMinor}`,
          findingCode: 'VOLUMETRIC_HAUL_VARIANCE',
          evidenceCorroborated: input.evidence_corroborated ?? true,
          stepInputs: { base_minor: flatBaseMinor, unit: ruleUnit },
        });
      }
      if (unitRateMinor === null) {
        return makeAbstain('MISSING_RATE_OR_UNIT', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      const weeklyCyVal =
        facts.weekly_cy_result !== undefined && facts.weekly_cy_result !== null
          ? facts.weekly_cy_result.abstained
            ? null
            : facts.weekly_cy_result.total_weekly_cy
          : facts.quantity;
      const dState = classifyDriverValue(weeklyCyVal, facts.quantity_status);
      if (dState === 'absent') {
        return makeAbstain('ZERO_OR_NULL_VOLUME_ON_ACTIVE_VOLUMETRIC_RATE', {
          driverState: 'absent',
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          unitRateMinor,
        });
      }
      const vol = dState === 'explicit_zero' ? 0 : weeklyCyVal!;
      const expectedMinor =
        dState === 'explicit_zero'
          ? 0
          : multiplyMinorByRateHalfUp(unitRateMinor, rationalFromNumber(vol));
      return makeSuccess({
        expectedMinor,
        driverState: dState,
        appliedBaseMinor: expectedMinor,
        unitRateMinor,
        formulaText: `volumetric_haul: round_half_up(${unitRateMinor} * ${vol}) = ${expectedMinor}`,
        findingCode: 'VOLUMETRIC_HAUL_VARIANCE',
        evidenceCorroborated: input.evidence_corroborated ?? true,
        stepInputs: { unit_rate_minor: unitRateMinor, volume: vol, unit: ruleUnit },
      });
    }

    case 'diversion_discount': {
      const eligibleBaseMinor =
        readSafeMinorField(typedRule, [
          'eligible_volumetric_base_minor',
          'base_minor',
          'volumetric_base_minor',
        ]) ??
        (facts.applicable_base_minor !== undefined && facts.applicable_base_minor !== null
          ? facts.applicable_base_minor
          : null);
      if (eligibleBaseMinor === null) {
        return makeAbstain('MISSING_ELIGIBLE_VOLUMETRIC_BASE', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      const fixedMinor =
        readSafeMinorField(typedRule, ['fixed_minor', 'fixed_or_ancillary_minor']) ??
        facts.fixed_or_ancillary_minor ??
        0;
      const appliesToFixed =
        typedRule.applies_to_fixed === true || typedRule.applies_to_fixed_by_default === true;

      if (
        facts.weekly_cy_result?.abstained &&
        (facts.recycling_cy_week == null ||
          facts.compost_cy_week == null ||
          facts.trash_cy_week == null)
      ) {
        return makeAbstain(
          facts.weekly_cy_result.abstention_reason ?? 'ZERO_OR_NULL_VOLUME_ON_ACTIVE_VOLUMETRIC_RATE',
          {
            citations,
            ruleId,
            ruleVersion,
            ruleSourceType,
            contractRuleId,
            precedenceTier,
            appliedBaseMinor: eligibleBaseMinor,
          }
        );
      }

      const rCy = facts.recycling_cy_week ?? facts.weekly_cy_result?.by_stream.recycling ?? null;
      const cCy = facts.compost_cy_week ?? facts.weekly_cy_result?.by_stream.compost ?? null;
      const tCy = facts.trash_cy_week ?? facts.weekly_cy_result?.by_stream.trash ?? null;

      const thresholdRatio =
        typeof typedRule.threshold_ratio === 'number' ? typedRule.threshold_ratio : 0.25;
      const maxDiscountRatio =
        typeof typedRule.max_discount_ratio === 'number' ? typedRule.max_discount_ratio : 0.75;

      if (rCy === null || cCy === null || tCy === null || rCy < 0 || cCy < 0 || tCy < 0) {
        return makeAbstain('NULL_OR_INVALID_STREAM_VOLUME', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          appliedBaseMinor: eligibleBaseMinor,
        });
      }

      const appliedBase = appliesToFixed ? addMinor(eligibleBaseMinor, fixedMinor) : eligibleBaseMinor;
      const rR = rationalFromNumber(rCy);
      const cR = rationalFromNumber(cCy);
      const tR = rationalFromNumber(tCy);
      const totalR = addRational(addRational(rR, cR), tR);
      if (compareRational(totalR, rational(0n)) <= 0) {
        return makeAbstain('ZERO_TOTAL_VOLUME_FOR_DIVERSION_DISCOUNT', {
          driverState: 'explicit_zero',
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          appliedBaseMinor: appliedBase,
        });
      }
      if (facts.diversion_separation_verified === false) {
        return makeAbstain('DIVERSION_SEPARATION_ELIGIBILITY_UNVERIFIED', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          appliedBaseMinor: appliedBase,
        });
      }

      const divRatio = divRational(addRational(rR, cR), totalR);
      const rateR = clampRational(
        subRational(divRatio, rationalFromNumber(thresholdRatio)),
        rational(0n),
        rationalFromNumber(maxDiscountRatio)
      );
      const discountMinor = multiplyMinorByRateHalfUp(appliedBase, rateR);

      const lineRepr =
        typedRule.line_representation === 'discount_only' || input.billed_minor < 0
          ? 'discount_only'
          : typedRule.include_fixed_in_line === true
            ? 'net_with_fixed'
            : 'net_after_discount';
      const expectedMinor =
        lineRepr === 'discount_only'
          ? -discountMinor
          : lineRepr === 'net_with_fixed'
            ? subMinor(addMinor(eligibleBaseMinor, fixedMinor), discountMinor)
            : subMinor(eligibleBaseMinor, discountMinor);

      return makeSuccess({
        expectedMinor,
        driverState: 'present',
        appliedBaseMinor: appliedBase,
        unitRateMinor: null,
        formulaText:
          lineRepr === 'discount_only'
            ? `-round_half_up(${appliedBase} * clamp(d - ${thresholdRatio}, 0, ${maxDiscountRatio})) = ${expectedMinor}`
            : `base(${eligibleBaseMinor})${lineRepr === 'net_with_fixed' ? ` + fixed(${fixedMinor})` : ''} - discount(${discountMinor}) = ${expectedMinor}`,
        findingCode: 'INSUFFICIENT_DIVERSION_DISCOUNT',
        evidenceCorroborated: input.evidence_corroborated ?? true,
        stepInputs: {
          eligible_volumetric_base_minor: eligibleBaseMinor,
          applied_base_minor: appliedBase,
          recycling_cy_week: rCy,
          compost_cy_week: cCy,
          trash_cy_week: tCy,
          discount_minor: discountMinor,
        },
      });
    }

    case 'elevation_surcharge': {
      const baseMinor =
        readSafeMinorField(typedRule, ['applicable_base_minor', 'base_minor']) ??
        facts.applicable_base_minor ??
        null;
      if (baseMinor === null) {
        return makeAbstain('MISSING_APPLICABLE_BASE', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      const elevFt = facts.elevation_ft ?? null;
      const thresholdFt =
        typeof typedRule.threshold_ft_inclusive === 'number'
          ? typedRule.threshold_ft_inclusive
          : 4;
      const surchargeRate =
        typeof typedRule.surcharge_rate === 'number' ? typedRule.surcharge_rate : 0.25;

      if (elevFt === null || !Number.isFinite(elevFt)) {
        return makeAbstain('MISSING_ELEVATION_MEASUREMENT', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          appliedBaseMinor: baseMinor,
        });
      }
      const triggered = compareRational(rationalFromNumber(Math.abs(elevFt)), rationalFromNumber(thresholdFt)) >= 0;
      const expectedMinor = triggered
        ? multiplyMinorByRateHalfUp(baseMinor, rationalFromNumber(surchargeRate))
        : 0;
      return makeSuccess({
        expectedMinor,
        driverState: elevFt === 0 ? 'explicit_zero' : 'present',
        appliedBaseMinor: baseMinor,
        unitRateMinor: null,
        formulaText: `elevation(|${elevFt}ft| >= ${thresholdFt}ft) ? round_half_up(${baseMinor} * ${surchargeRate}) : 0 = ${expectedMinor}`,
        findingCode: 'ELEVATION_SURCHARGE_VARIANCE',
        evidenceCorroborated: input.evidence_corroborated ?? true,
        stepInputs: { elevation_ft: elevFt, applicable_base_minor: baseMinor, rate: triggered ? surchargeRate : 0 },
      });
    }

    case 'distance_surcharge': {
      const baseMinor =
        readSafeMinorField(typedRule, ['applicable_base_minor', 'base_minor']) ??
        facts.applicable_base_minor ??
        null;
      if (baseMinor === null) {
        return makeAbstain('MISSING_APPLICABLE_BASE', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      const customBands = Array.isArray(typedRule.bands)
        ? (typedRule.bands as readonly Record<string, unknown>[])
        : [];
      let distanceRate: number;
      let expectedSurchargeMinor: number;

      if (customBands.length > 0) {
        const locType = facts.location_type ?? null;
        if (locType === null) {
          return makeAbstain('MISSING_LOCATION_TYPE', {
            citations,
            ruleId,
            ruleVersion,
            ruleSourceType,
            contractRuleId,
            precedenceTier,
            appliedBaseMinor: baseMinor,
          });
        }
        if (locType === 'exterior') {
          const extRate =
            typeof typedRule.exterior_rate === 'number' && Number.isFinite(typedRule.exterior_rate)
              ? typedRule.exterior_rate
              : 0;
          distanceRate = extRate;
          expectedSurchargeMinor =
            extRate === 0
              ? 0
              : multiplyMinorByRateHalfUp(baseMinor, rationalFromNumber(extRate));
        } else {
          const distFt = facts.distance_ft ?? null;
          if (distFt === null || !Number.isFinite(distFt) || distFt < 0) {
            return makeAbstain('MISSING_INTERIOR_DISTANCE_MEASUREMENT', {
              citations,
              ruleId,
              ruleVersion,
              ruleSourceType,
              contractRuleId,
              precedenceTier,
              appliedBaseMinor: baseMinor,
            });
          }
          const distR = rationalFromNumber(distFt);
          const matchedBand = customBands.find((b) => {
            if (!b || typeof b !== 'object') return false;
            const minEx = b.min_ft_exclusive;
            const maxInc = b.max_ft_inclusive;
            const minInc = b.min_ft_inclusive;
            const maxEx = b.max_ft_exclusive;
            if (typeof minEx === 'number' && compareRational(distR, rationalFromNumber(minEx)) <= 0) {
              return false;
            }
            if (typeof maxInc === 'number' && compareRational(distR, rationalFromNumber(maxInc)) > 0) {
              return false;
            }
            if (typeof minInc === 'number' && compareRational(distR, rationalFromNumber(minInc)) < 0) {
              return false;
            }
            if (typeof maxEx === 'number' && compareRational(distR, rationalFromNumber(maxEx)) >= 0) {
              return false;
            }
            return typeof b.surcharge_rate === 'number' && Number.isFinite(b.surcharge_rate);
          });
          if (!matchedBand) {
            return makeAbstain('NO_MATCHING_DISTANCE_BAND', {
              citations,
              ruleId,
              ruleVersion,
              ruleSourceType,
              contractRuleId,
              precedenceTier,
              appliedBaseMinor: baseMinor,
            });
          }
          distanceRate = matchedBand.surcharge_rate as number;
          expectedSurchargeMinor = multiplyMinorByRateHalfUp(
            baseMinor,
            rationalFromNumber(distanceRate)
          );
        }
      } else {
        const dRes = evaluateDistanceSurcharge({
          location_type: facts.location_type ?? null,
          distance_ft: facts.distance_ft ?? null,
          applicable_base_minor: baseMinor,
        });
        if (dRes.abstained || dRes.expected_surcharge_minor === null) {
          return makeAbstain(dRes.abstention_reason ?? 'MISSING_INTERIOR_DISTANCE_MEASUREMENT', {
            citations,
            ruleId,
            ruleVersion,
            ruleSourceType,
            contractRuleId,
            precedenceTier,
            appliedBaseMinor: baseMinor,
          });
        }
        distanceRate = dRes.rate;
        expectedSurchargeMinor = dRes.expected_surcharge_minor;
      }

      return makeSuccess({
        expectedMinor: expectedSurchargeMinor,
        driverState: facts.distance_ft === 0 ? 'explicit_zero' : 'present',
        appliedBaseMinor: baseMinor,
        unitRateMinor: null,
        formulaText: `distance(${facts.location_type}, ${facts.distance_ft ?? 0}ft) rate=${distanceRate} * ${baseMinor} = ${expectedSurchargeMinor}`,
        findingCode: 'DISTANCE_SURCHARGE_VARIANCE',
        evidenceCorroborated: input.evidence_corroborated ?? true,
        stepInputs: {
          location_type: facts.location_type ?? null,
          distance_ft: facts.distance_ft ?? null,
          applicable_base_minor: baseMinor,
          rate: distanceRate,
        },
      });
    }

    case 'access_gate': {
      const unitRateMinor = readSafeMinorField(typedRule, ['unit_rate_minor', 'rate_minor']);
      if (unitRateMinor === null) {
        return makeAbstain('MISSING_RATE_OR_UNIT', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      if (facts.physical_proof_verified === false || facts.physical_proof_verified === undefined) {
        return makeAbstain('MISSING_PHYSICAL_SERVICE_PROOF', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          unitRateMinor,
        });
      }
      const acRes = evaluateAccessGateCharge({
        gate_id: facts.gate_id ?? null,
        bin_id: facts.bin_id ?? null,
        use_count: facts.use_count ?? null,
        service_date: resolvedServiceDate,
        is_weekend: facts.is_weekend,
        weekend_multiplier: facts.weekend_multiplier,
        shared_gate_bin_count: facts.shared_gate_bin_count,
        has_shared_gate_contract_corroboration: facts.has_shared_gate_contract_corroboration,
        has_photo_only: facts.has_photo_only,
      });
      if (acRes.abstained || acRes.expected_minor === null) {
        return makeAbstain(acRes.abstention_reason ?? 'MISSING_GATE_BIN_USE_OR_DATE', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          unitRateMinor,
        });
      }
      const multiplier = facts.is_weekend ? (facts.weekend_multiplier ?? 1) : 1;
      const expectedMinor = roundHalfUpToNumber(
        mulRational(
          mulRational(rational(BigInt(unitRateMinor)), rationalFromNumber(facts.use_count!)),
          rationalFromNumber(multiplier)
        )
      );
      return makeSuccess({
        expectedMinor,
        driverState: facts.use_count === 0 ? 'explicit_zero' : 'present',
        appliedBaseMinor: expectedMinor,
        unitRateMinor,
        formulaText: `access_gate: ${unitRateMinor} * ${facts.use_count} * ${multiplier} = ${expectedMinor}`,
        findingCode: 'ACCESS_GATE_CHARGE_VARIANCE',
        evidenceCorroborated: input.evidence_corroborated ?? true,
        stepInputs: {
          unit_rate_minor: unitRateMinor,
          use_count: facts.use_count!,
          multiplier,
          gate_id: facts.gate_id ?? null,
        },
      });
    }

    case 'excess_cardboard': {
      const unitRateMinor = readSafeMinorField(typedRule, ['unit_rate_minor', 'rate_minor']);
      if (unitRateMinor === null) {
        return makeAbstain('MISSING_RATE_OR_UNIT', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      const incrementCuft =
        typeof typedRule.increment_cuft === 'number' && typedRule.increment_cuft > 0
          ? typedRule.increment_cuft
          : 8;
      const ruleBasis =
        typedRule.billing_basis === 'exact_prorate' || typedRule.billing_basis === 'ceil_8cuft'
          ? typedRule.billing_basis
          : null;
      const basis = facts.billing_basis ?? ruleBasis;

      if (
        !facts.placed_outside_bin ||
        facts.documented_cubic_ft === null ||
        facts.documented_cubic_ft === undefined ||
        !Number.isFinite(facts.documented_cubic_ft) ||
        facts.documented_cubic_ft < 0
      ) {
        return makeAbstain(
          !facts.placed_outside_bin
            ? 'OUTSIDE_BIN_PLACEMENT_NOT_CONFIRMED'
            : 'MISSING_DOCUMENTED_CUBIC_FT',
          {
            citations,
            ruleId,
            ruleVersion,
            ruleSourceType,
            contractRuleId,
            precedenceTier,
            unitRateMinor,
          }
        );
      }
      if (facts.documented_cubic_ft === 0) {
        return makeSuccess({
          expectedMinor: 0,
          driverState: 'explicit_zero',
          appliedBaseMinor: 0,
          unitRateMinor,
          formulaText: `excess_cardboard: 0 cu ft = 0`,
          findingCode: 'EXCESS_CARDBOARD_VARIANCE',
          evidenceCorroborated: input.evidence_corroborated ?? true,
          stepInputs: { documented_cubic_ft: 0, unit_rate_minor: unitRateMinor },
        });
      }
      const unitsR = divRational(
        rationalFromNumber(facts.documented_cubic_ft),
        rationalFromNumber(incrementCuft)
      );
      const isExactMultiple = unitsR.den === 1n;
      if (!isExactMultiple && basis === null) {
        return makeAbstain('MISSING_FRACTIONAL_BILLING_BASIS', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
          unitRateMinor,
        });
      }
      const expectedMinor =
        basis === 'ceil_8cuft' && !isExactMultiple
          ? Number(
              BigInt(Math.ceil(facts.documented_cubic_ft / incrementCuft)) * BigInt(unitRateMinor)
            )
          : roundHalfUpToNumber(mulRational(unitsR, rational(BigInt(unitRateMinor))));
      return makeSuccess({
        expectedMinor,
        driverState: 'present',
        appliedBaseMinor: expectedMinor,
        unitRateMinor,
        formulaText: `excess_cardboard(${facts.documented_cubic_ft} cuft / ${incrementCuft}, basis=${basis ?? 'exact'}): ${expectedMinor}`,
        findingCode: 'EXCESS_CARDBOARD_VARIANCE',
        evidenceCorroborated: input.evidence_corroborated ?? true,
        stepInputs: {
          documented_cubic_ft: facts.documented_cubic_ft,
          increment_cuft: incrementCuft,
          unit_rate_minor: unitRateMinor,
          basis: basis ?? 'exact_multiple',
        },
      });
    }

    case 'contamination': {
      if (facts.single_photo_tag_only) {
        return makeAbstain('SINGLE_PHOTO_TAG_CANNOT_AUTHORIZE_100PCT_SURCHARGE', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      if (facts.physical_proof_verified === false || facts.physical_proof_verified === undefined) {
        return makeAbstain('MISSING_PHYSICAL_SERVICE_PROOF', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      const cRes = evaluateContaminationCharge({
        stream: input.stream,
        billed_minor: input.billed_minor,
        charge_basis: facts.contamination_charge_basis ?? null,
        has_prior_warning: facts.has_prior_warning ?? null,
        warning_required_by_contract: facts.warning_required_by_contract ?? true,
        has_tariff_or_contract_basis: true,
        single_photo_tag_only: false,
        documented_expected_minor: facts.documented_contamination_expected_minor ?? null,
      });
      if (cRes.abstained || cRes.expected_minor === null) {
        return makeAbstain(cRes.abstention_reason ?? 'MISSING_CONTAMINATION_BASIS_OR_WARNING_RECORD', {
          citations,
          ruleId,
          ruleVersion,
          ruleSourceType,
          contractRuleId,
          precedenceTier,
        });
      }
      return makeSuccess({
        expectedMinor: cRes.expected_minor,
        driverState: 'present',
        appliedBaseMinor: cRes.expected_minor,
        unitRateMinor: null,
        formulaText: `contamination(${facts.contamination_charge_basis}): expected=${cRes.expected_minor}`,
        findingCode: 'CONTAMINATION_CHARGE_VARIANCE',
        evidenceCorroborated: input.evidence_corroborated ?? true,
        stepInputs: {
          charge_basis: facts.contamination_charge_basis ?? null,
          has_prior_warning: facts.has_prior_warning ?? null,
          expected_minor: cRes.expected_minor,
        },
      });
    }

    default:
      return makeAbstain('UNSUPPORTED_RULE_TYPE_NO_FALLBACK', {
        citations,
        ruleId,
        ruleVersion,
        ruleSourceType,
        contractRuleId,
        precedenceTier,
      });
  }
}

export interface AuditLineInput {
  readonly line_id: string;
  readonly line_number: number;
  readonly service_date: string | null;
  readonly notification_date?: string | null;
  readonly received_date?: string | null;
  readonly acknowledgment_date?: string | null;
  readonly stream: WasteStream;
  readonly description: string;
  readonly quantity: number | null;
  readonly unit: string | null;
  readonly billed_minor: number;
  readonly expected_minor: number | null;
  readonly applied_base_minor: number | null;
  readonly rule_id: string | null;
  readonly rule_version: string | null;
  readonly rule_source_type?: string | null;
  readonly contract_rule_id?: string | null;
  readonly finding_code?: string;
  readonly category?: string;
  readonly is_proxy_rate?: boolean;
  readonly evidence_corroborated?: boolean;
  readonly force_in_review?: boolean;
  readonly abstention_reason?: string | null;
  readonly citations?: readonly Citation[];
  readonly calculation_steps?: readonly CalculationStep[];
}

export interface EvaluatedAuditLine {
  readonly line_id: string;
  readonly line_number: number;
  readonly service_date: string | null;
  readonly billed_minor: number;
  readonly expected_minor: number | null;
  readonly delta_minor: number | null;
  readonly is_proxy_rate: boolean;
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly finding_code: string | null;
  readonly finding_status: 'possible' | 'validated' | 'in_review' | 'abstained' | null;
  readonly eligibility_deadline: string | null;
  readonly deadline_status: DeadlineStatus;
  readonly days_remaining: number | null;
  readonly priority_score: number;
}

export interface EvaluateInvoiceAuditInput {
  readonly ruleset_version?: string;
  readonly currency?: string;
  readonly customer_class: CustomerClass;
  readonly as_of_date: string;
  readonly credit_window_days?: number;
  readonly balance_bridge: InvoiceBalanceBridgeInput;
  readonly lines: readonly AuditLineInput[];
  readonly vendor_mutation?: VendorMasterMutationCheck | null;
  readonly site_identity?: SiteIdentityTarget | null;
  readonly extracted_identity?: ExtractedSiteIdentity | null;
  readonly site_account_mismatch?: boolean;
}

export interface EvaluateInvoiceAuditResult {
  readonly status: InvoiceAuditStatus;
  readonly blocked_by_vendor_mutation: boolean;
  readonly site_account_mismatch: boolean;
  readonly review_reasons: readonly string[];
  readonly bridge_check: InvoiceBalanceBridgeResult;
  readonly total_billed_minor: number;
  readonly total_expected_minor: number | null;
  readonly total_delta_minor: number | null;
  readonly buckets: FinancialSummaryBuckets;
  readonly evaluated_lines: readonly EvaluatedAuditLine[];
  readonly manifest: CalculationManifest;
}

export function evaluateInvoiceAudit(
  input: EvaluateInvoiceAuditInput
): EvaluateInvoiceAuditResult {
  const manifestBuilder = new CalculationManifestBuilder(
    input.ruleset_version ?? RECOLOGY_SF_RULESET_VERSION,
    input.currency ?? 'USD'
  );

  const bridgeCheck = verifyInvoiceBalanceBridge(input.balance_bridge);
  manifestBuilder.addStep(
    'balance_bridge_check',
    'prior + current + taxes - discounts - payments - credits + adjustments == total_due',
    {
      prior_balance_minor: input.balance_bridge.prior_balance_minor,
      current_charges_minor: input.balance_bridge.current_charges_minor,
      total_due_minor: input.balance_bridge.total_due_minor,
      line_billed_sum_minor: input.balance_bridge.line_billed_sum_minor,
    },
    bridgeCheck.bridge_balanced,
    'boolean'
  );

  const vendorBlocked = input.vendor_mutation?.blocked === true;
  if (vendorBlocked) {
    manifestBuilder.addStep(
      'vendor_master_guard',
      'compare extracted remit-to/bank against VendorMaster',
      { changed_fields: input.vendor_mutation!.changed_fields.join(',') },
      false,
      'boolean'
    );
  }

  const mismatchCheck =
    input.site_identity && input.extracted_identity
      ? detectSiteOrAccountMismatch(input.extracted_identity, input.site_identity)
      : null;
  const siteAccountMismatch =
    input.site_account_mismatch === true || mismatchCheck?.mismatched === true;

  const reviewReasons = new Set<string>();
  if (!bridgeCheck.bridge_balanced) {
    reviewReasons.add('INVOICE_BALANCE_BRIDGE_MISMATCH');
  }
  if (!bridgeCheck.line_sum_matches_current_charges) {
    reviewReasons.add('LINE_SUM_MISMATCH_CURRENT_CHARGES');
  }
  if (siteAccountMismatch) {
    reviewReasons.add('SITE_OR_ACCOUNT_MISMATCH');
    manifestBuilder.addStep(
      'site_account_mismatch_guard',
      'verify extracted vendor/account matches target site',
      { mismatched_fields: mismatchCheck?.mismatched_fields.join(',') ?? 'explicit' },
      false,
      'boolean'
    );
  }
  if (vendorBlocked) {
    reviewReasons.add('VENDOR_MASTER_MUTATION_BLOCKED');
  }

  let possibleMinor = 0;
  let validatedMinor = 0;
  let totalBilled = 0;
  let totalExpected = 0;
  let hasMissingExpected = false;
  let hasInReview =
    !bridgeCheck.bridge_balanced ||
    !bridgeCheck.line_sum_matches_current_charges ||
    siteAccountMismatch;
  const evaluatedLines: EvaluatedAuditLine[] = [];

  for (const line of input.lines) {
    assertSafeMinor(line.billed_minor, `line[${line.line_number}].billed_minor`);
    totalBilled = addMinor(totalBilled, line.billed_minor);

    const clock = evaluateCreditEligibilityClock({
      service_date: line.service_date,
      received_date: line.received_date ?? null,
      notification_date: line.notification_date ?? null,
      acknowledgment_date: line.acknowledgment_date ?? null,
      as_of_date: input.as_of_date,
      credit_window_days: input.credit_window_days ?? 30,
      rule_anchor_known: line.rule_id !== null || line.expected_minor !== null,
    });

    const isProxyOnCommercial =
      input.customer_class === 'commercial' && line.is_proxy_rate === true;
    const abstained =
      siteAccountMismatch ||
      line.force_in_review === true ||
      isProxyOnCommercial ||
      line.expected_minor === null;

    if (abstained) {
      hasMissingExpected = true;
      hasInReview = true;
      const reason = siteAccountMismatch
        ? 'SITE_OR_ACCOUNT_MISMATCH'
        : isProxyOnCommercial
          ? 'RESIDENTIAL_PROXY_RATE_ON_COMMERCIAL_ACCOUNT'
          : line.abstention_reason ?? 'INCOMPLETE_LINE_EVIDENCE_OR_RULE';
      reviewReasons.add(reason);
      manifestBuilder.addStep(
        `line_${line.line_number}_abstain`,
        'abstain from deterministic claim',
        { line_number: line.line_number, billed_minor: line.billed_minor, reason },
        null,
        'minor_cents'
      );
      evaluatedLines.push({
        line_id: line.line_id,
        line_number: line.line_number,
        service_date: line.service_date,
        billed_minor: line.billed_minor,
        expected_minor: null,
        delta_minor: null,
        is_proxy_rate: line.is_proxy_rate ?? false,
        abstained: true,
        abstention_reason: reason,
        finding_code: line.finding_code ?? null,
        finding_status: 'abstained',
        eligibility_deadline: clock.eligibility_deadline,
        deadline_status: clock.deadline_status,
        days_remaining: clock.days_remaining,
        priority_score: 0,
      });
      continue;
    }

    assertSafeMinor(line.expected_minor, `line[${line.line_number}].expected_minor`);
    totalExpected = addMinor(totalExpected, line.expected_minor);
    const deltaMinor = subMinor(line.billed_minor, line.expected_minor);

    manifestBuilder.addStep(
      `line_${line.line_number}_delta`,
      'billed_minor - expected_minor',
      {
        line_number: line.line_number,
        billed_minor: line.billed_minor,
        expected_minor: line.expected_minor,
      },
      deltaMinor,
      'minor_cents'
    );

    let findingStatus: EvaluatedAuditLine['finding_status'] = null;
    if (deltaMinor > 0) {
      possibleMinor = addMinor(possibleMinor, deltaMinor);
      if (line.evidence_corroborated !== false && !vendorBlocked && clock.deadline_status !== 'expired') {
        validatedMinor = addMinor(validatedMinor, deltaMinor);
        findingStatus = 'validated';
      } else {
        findingStatus = 'possible';
      }
    }

    const urgencyBonus = clock.is_risk_lt_7d ? 100000 : 0;
    const priorityScore = deltaMinor > 0 ? deltaMinor + urgencyBonus : 0;

    evaluatedLines.push({
      line_id: line.line_id,
      line_number: line.line_number,
      service_date: line.service_date,
      billed_minor: line.billed_minor,
      expected_minor: line.expected_minor,
      delta_minor: deltaMinor,
      is_proxy_rate: line.is_proxy_rate ?? false,
      abstained: false,
      abstention_reason: null,
      finding_code: deltaMinor !== 0 ? (line.finding_code ?? 'LINE_VARIANCE') : null,
      finding_status: findingStatus,
      eligibility_deadline: clock.eligibility_deadline,
      deadline_status: clock.deadline_status,
      days_remaining: clock.days_remaining,
      priority_score: priorityScore,
    });
  }

  const netDelta = hasMissingExpected ? null : subMinor(totalBilled, totalExpected);

  let status: InvoiceAuditStatus;
  if (vendorBlocked) {
    status = 'blocked';
  } else if (hasInReview) {
    status = 'in_review';
  } else if (netDelta !== null && netDelta <= 0 && validatedMinor === 0) {
    // E02: compensatory errors netting <= 0 produce visible per-line deltas, status CLEAN_NO_DISPUTE
    status = 'CLEAN_NO_DISPUTE';
  } else {
    status = 'ready';
  }

  return {
    status,
    blocked_by_vendor_mutation: vendorBlocked,
    site_account_mismatch: siteAccountMismatch,
    review_reasons: [...reviewReasons],
    bridge_check: bridgeCheck,
    total_billed_minor: totalBilled,
    total_expected_minor: hasMissingExpected ? null : totalExpected,
    total_delta_minor: netDelta,
    buckets: {
      possible_minor: possibleMinor,
      validated_minor: validatedMinor,
      reclaimed_minor: 0,
      credited_minor: 0,
      prospective_annual_minor: 0,
    },
    evaluated_lines: evaluatedLines,
    manifest: manifestBuilder.build(),
  };
}

export interface EvaluateInvoiceFromRulesResult extends EvaluateInvoiceAuditResult {
  readonly line_evaluations: readonly EvaluatedTypedLineResult[];
}

export function evaluateInvoiceFromRules(params: {
  readonly ruleset_version?: string;
  readonly currency?: string;
  readonly site: SiteIdentityTarget;
  readonly extracted_identity?: ExtractedSiteIdentity | null;
  readonly billing_period_start: string;
  readonly billing_period_end: string;
  readonly as_of_date: string;
  readonly credit_window_days?: number;
  readonly balance_bridge: InvoiceBalanceBridgeInput;
  readonly contract_rules: readonly ContractRule[];
  readonly tariff_snapshots: readonly MunicipalTariffSnapshot[];
  readonly vendor_mutation?: VendorMasterMutationCheck | null;
  readonly lines: readonly Omit<
    EvaluateTypedLineInput,
    | 'site_timezone'
    | 'site_id'
    | 'vendor_account_number'
    | 'customer_class'
    | 'billing_period_start'
    | 'billing_period_end'
    | 'contract_rules'
    | 'tariff_snapshots'
  >[];
}): EvaluateInvoiceFromRulesResult {
  const mismatch = params.extracted_identity
    ? detectSiteOrAccountMismatch(params.extracted_identity, params.site)
    : null;

  const lineEvaluations = params.lines.map((line) =>
    evaluateContractOrTariffLine({
      ...line,
      site_timezone: params.site.timezone,
      site_id: params.site.id,
      vendor_account_number: params.site.vendor_account_number,
      customer_class: params.site.customer_class,
      billing_period_start: params.billing_period_start,
      billing_period_end: params.billing_period_end,
      contract_rules: params.contract_rules,
      tariff_snapshots: params.tariff_snapshots,
    })
  );

  const auditResult = evaluateInvoiceAudit({
    ruleset_version: params.ruleset_version,
    currency: params.currency,
    customer_class: params.site.customer_class,
    as_of_date: params.as_of_date,
    credit_window_days: params.credit_window_days,
    balance_bridge: params.balance_bridge,
    lines: lineEvaluations.map((ev) => ev.audit_line_input),
    vendor_mutation: params.vendor_mutation,
    site_identity: params.site,
    extracted_identity: params.extracted_identity,
    site_account_mismatch: mismatch?.mismatched ?? false,
  });

  return {
    ...auditResult,
    line_evaluations: lineEvaluations,
  };
}

// Prospective Resizing Simulator (strictly separate from historical claims)
export interface StreamConfiguration {
  readonly bin_count: number;
  readonly bin_capacity_cy: number;
  readonly pickups_per_week: number;
}

export interface ResizingSimulationInput {
  readonly customer_class: CustomerClass;
  readonly current_trash: StreamConfiguration;
  readonly current_recycling: StreamConfiguration;
  readonly current_compost: StreamConfiguration;
  readonly observation_weeks: number;
  readonly observation_shifts: number;
  readonly peak_trash_cy_week: number;
  readonly peak_recycling_cy_week: number;
  readonly peak_compost_cy_week: number;
  readonly daily_overflow_samples?: readonly boolean[];
  readonly safety_margin_ratio?: number; // e.g. 0.15 = 15% headroom
  readonly constraints: {
    readonly max_footprint_bins: number;
    readonly max_bin_capacity_cy: number;
    readonly min_pickups_per_week: number;
    readonly max_pickups_per_week: number;
    readonly accessibility_ok: boolean;
  };
  readonly candidate_trash_options: readonly StreamConfiguration[];
  readonly candidate_recycling_options: readonly StreamConfiguration[];
  readonly candidate_compost_options: readonly StreamConfiguration[];
  readonly variable_rate_minor_per_cy_wk_mo: number;
  readonly is_proxy_rate: boolean;
}

export interface ResizingCandidateScenario {
  readonly trash: StreamConfiguration;
  readonly recycling: StreamConfiguration;
  readonly compost: StreamConfiguration;
  readonly total_weekly_cy: number;
  readonly diversion_ratio: number;
  readonly discount_rate: number;
  readonly expected_monthly_variable_minor: number;
  readonly monthly_savings_minor: number;
  readonly prospective_annual_minor: number;
  readonly tariff_sensitivity_minor: {
    readonly minus_10_pct: number;
    readonly base: number;
    readonly plus_10_pct: number;
  };
  readonly overflow_risk_pct: number;
}

export interface ResizingSimulationResult {
  readonly is_prospective_only: true;
  readonly is_proxy_rate: boolean;
  readonly hypothesis_only: boolean;
  readonly insufficient_observation_reason: string | null;
  readonly current_weekly_cy: number;
  readonly current_diversion_ratio: number;
  readonly current_discount_rate: number;
  readonly current_monthly_variable_minor: number;
  readonly candidates: readonly ResizingCandidateScenario[];
  readonly best_candidate: ResizingCandidateScenario | null;
  readonly assumptions: readonly string[];
}

function computeVariableMonthlyCostMinor(
  trashCy: number,
  recyclingCy: number,
  compostCy: number,
  rateMinorPerCyWkMo: number
): {
  total_cy: number;
  diversion_ratio: number;
  discount_rate: number;
  monthly_minor: number;
} {
  const totalCy = addRational(
    addRational(rationalFromNumber(trashCy), rationalFromNumber(recyclingCy)),
    rationalFromNumber(compostCy)
  );
  const diverted = addRational(rationalFromNumber(recyclingCy), rationalFromNumber(compostCy));
  const d = compareRational(totalCy, rational(0n)) > 0 ? divRational(diverted, totalCy) : rational(0n);
  const discountRate = clampRational(subRational(d, rational(1n, 4n)), rational(0n), rational(3n, 4n));

  // Formula: rate * (total - diverted + 0.25 * total) when d >= 0.25, or rate * total * (1 - discountRate)
  const effectiveFactor = mulRational(totalCy, subRational(rational(1n), discountRate));
  const monthlyMinor = multiplyMinorByRateHalfUp(rateMinorPerCyWkMo, effectiveFactor);

  return {
    total_cy: rationalToNumber(totalCy),
    diversion_ratio: rationalToNumber(d),
    discount_rate: rationalToNumber(discountRate),
    monthly_minor: monthlyMinor,
  };
}

export function simulateResizing(
  input: ResizingSimulationInput
): ResizingSimulationResult {
  assertSafeMinor(input.variable_rate_minor_per_cy_wk_mo, 'variable_rate_minor_per_cy_wk_mo');
  const marginRatio = input.safety_margin_ratio ?? 0.1;
  const hypothesisOnly = input.observation_weeks < 2 || input.observation_shifts < 2;
  const insufficientReason = hypothesisOnly
    ? 'REQUIRES_MULTI_WEEK_AND_MULTI_SHIFT_OBSERVATIONS'
    : null;

  const streamCy = (s: StreamConfiguration) => s.bin_count * s.bin_capacity_cy * s.pickups_per_week;

  const curTrashCy = streamCy(input.current_trash);
  const curRecCy = streamCy(input.current_recycling);
  const curCompCy = streamCy(input.current_compost);
  const currentCost = computeVariableMonthlyCostMinor(
    curTrashCy,
    curRecCy,
    curCompCy,
    input.variable_rate_minor_per_cy_wk_mo
  );

  const validStream = (opt: StreamConfiguration, peakCy: number): boolean => {
    if (!input.constraints.accessibility_ok) return false;
    if (opt.bin_capacity_cy > input.constraints.max_bin_capacity_cy) return false;
    if (
      opt.pickups_per_week < input.constraints.min_pickups_per_week ||
      opt.pickups_per_week > input.constraints.max_pickups_per_week
    ) {
      return false;
    }
    const cap = streamCy(opt);
    return cap >= peakCy * (1 + marginRatio);
  };

  const candidates: ResizingCandidateScenario[] = [];
  const sampleOverflowCount =
    input.daily_overflow_samples?.filter(Boolean).length ?? 0;
  const sampleTotal = input.daily_overflow_samples?.length ?? 0;

  for (const t of input.candidate_trash_options) {
    if (!validStream(t, input.peak_trash_cy_week)) continue;
    for (const r of input.candidate_recycling_options) {
      if (!validStream(r, input.peak_recycling_cy_week)) continue;
      for (const c of input.candidate_compost_options) {
        if (!validStream(c, input.peak_compost_cy_week)) continue;

        const totalBins = t.bin_count + r.bin_count + c.bin_count;
        if (totalBins > input.constraints.max_footprint_bins) continue;

        const tCy = streamCy(t);
        const rCy = streamCy(r);
        const cCy = streamCy(c);
        const evalCost = computeVariableMonthlyCostMinor(
          tCy,
          rCy,
          cCy,
          input.variable_rate_minor_per_cy_wk_mo
        );

        const minus10 = computeVariableMonthlyCostMinor(
          tCy,
          rCy,
          cCy,
          multiplyMinorByRateHalfUp(input.variable_rate_minor_per_cy_wk_mo, rational(9n, 10n))
        ).monthly_minor;
        const plus10 = computeVariableMonthlyCostMinor(
          tCy,
          rCy,
          cCy,
          multiplyMinorByRateHalfUp(input.variable_rate_minor_per_cy_wk_mo, rational(11n, 10n))
        ).monthly_minor;

        const monthlySavings = subMinor(currentCost.monthly_minor, evalCost.monthly_minor);
        const prospectiveAnnual = Math.max(0, monthlySavings) * 12;

        // Overflow risk % based on headroom against peak + observed overflow samples
        const totalCap = tCy + rCy + cCy;
        const totalPeak =
          input.peak_trash_cy_week + input.peak_recycling_cy_week + input.peak_compost_cy_week;
        const headroomRatio = totalCap > 0 ? (totalCap - totalPeak) / totalCap : 0;
        const observedOverflowPct =
          sampleTotal > 0 ? (sampleOverflowCount / sampleTotal) * 100 : 0;
        const overflowRiskPct = roundRationalToFixed(
          rationalFromNumber(Math.max(0, Math.min(100, observedOverflowPct * (1 - headroomRatio)))),
          2
        );

        candidates.push({
          trash: t,
          recycling: r,
          compost: c,
          total_weekly_cy: evalCost.total_cy,
          diversion_ratio: evalCost.diversion_ratio,
          discount_rate: evalCost.discount_rate,
          expected_monthly_variable_minor: evalCost.monthly_minor,
          monthly_savings_minor: monthlySavings,
          prospective_annual_minor: prospectiveAnnual,
          tariff_sensitivity_minor: {
            minus_10_pct: minus10,
            base: evalCost.monthly_minor,
            plus_10_pct: plus10,
          },
          overflow_risk_pct: overflowRiskPct,
        });
      }
    }
  }

  candidates.sort((a, b) => b.monthly_savings_minor - a.monthly_savings_minor);

  const assumptions = [
    'PROSPECTIVE_SIMULATION_ONLY_NOT_HISTORICAL_CLAIM',
    `SAFETY_MARGIN_RATIO=${marginRatio}`,
    `OBSERVATION_WEEKS=${input.observation_weeks},OBSERVATION_SHIFTS=${input.observation_shifts}`,
    input.is_proxy_rate
      ? 'USES_RESIDENTIAL_PROXY_RATE_REQUIRES_COMMERCIAL_TARIFF_CONFIRMATION'
      : 'USES_CONTRACTED_COMMERCIAL_RATE',
  ];

  return {
    is_prospective_only: true,
    is_proxy_rate: input.is_proxy_rate,
    hypothesis_only: hypothesisOnly,
    insufficient_observation_reason: insufficientReason,
    current_weekly_cy: currentCost.total_cy,
    current_diversion_ratio: currentCost.diversion_ratio,
    current_discount_rate: currentCost.discount_rate,
    current_monthly_variable_minor: currentCost.monthly_minor,
    candidates,
    best_candidate: candidates[0] ?? null,
    assumptions,
  };
}

// Re-export addCivilMonths/civilDiffDays convenience if needed by callers
export { addCivilMonths, civilDiffDays, roundHalfUp };
