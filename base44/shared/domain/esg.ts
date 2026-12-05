// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  computeDedupeFingerprint,
  VeriWasteError,
  type EmissionFactor,
  type EsgCoverageSummary,
  type MassDiversionSummary,
  type ReportTotalsDiff,
  type Sb253Category5Summary,
  type WeightTicket,
  type WeightUnit,
} from '../contracts/index.ts';
import {
  addRational,
  divRational,
  mulRational,
  rational,
  rationalFromDecimalString,
  rationalFromNumber,
  rationalToNumber,
  roundRationalToFixed,
  type ExactRational,
} from './money.ts';

// Exact conversion factors (NIST / ISO)
export const LB_TO_KG = '0.45359237';
export const SHORT_TON_TO_KG = '907.18474';
export const METRIC_TON_TO_KG = '1000';

export const WEIGHT_ROUNDING_POLICY = 'EXACT_RATIONAL_HALF_UP_7DP_INTERNAL_2DP_DISPLAY';

const LB_FACTOR = rationalFromDecimalString(LB_TO_KG);
const SHORT_TON_FACTOR = rationalFromDecimalString(SHORT_TON_TO_KG);
const METRIC_TON_FACTOR = rational(1000n, 1n);

const VOLUME_UNITS = new Set([
  'm3',
  'm^3',
  'cubic_meter',
  'cubic_meters',
  'cy',
  'cuyd',
  'cu_yd',
  'cubic_yard',
  'cubic_yards',
  'l',
  'liter',
  'liters',
  'gal',
  'gallon',
  'gallons',
]);

function formatExactRationalDecimal(r: ExactRational): string {
  if (r.num === 0n) return '0';
  const sign = r.num < 0n ? '-' : '';
  let num = r.num < 0n ? -r.num : r.num;
  let den = r.den;

  let pow2 = 0;
  let pow5 = 0;
  while (den % 2n === 0n) {
    den /= 2n;
    pow2 += 1;
  }
  while (den % 5n === 0n) {
    den /= 5n;
    pow5 += 1;
  }

  if (den !== 1n) {
    // Non-terminating decimal fallback: 10 decimals rounded HALF_UP
    return `${sign}${roundRationalToFixed({ num, den: r.den }, 10)}`;
  }

  const scaleExp = Math.max(pow2, pow5);
  if (pow2 < scaleExp) {
    num *= 2n ** BigInt(scaleExp - pow2);
  }
  if (pow5 < scaleExp) {
    num *= 5n ** BigInt(scaleExp - pow5);
  }

  if (scaleExp === 0) {
    return `${sign}${num.toString()}`;
  }

  const digits = num.toString().padStart(scaleExp + 1, '0');
  const intPart = digits.slice(0, digits.length - scaleExp);
  const fracPart = digits.slice(digits.length - scaleExp).replace(/0+$/, '');
  return fracPart.length > 0 ? `${sign}${intPart}.${fracPart}` : `${sign}${intPart}`;
}

function getWeightFactorAndPrecision(unit: WeightUnit): {
  readonly factor: ExactRational;
  readonly internalDecimals: number;
} {
  switch (unit) {
    case 'kg':
      return { factor: rational(1n, 1n), internalDecimals: 4 };
    case 'lb':
      return { factor: LB_FACTOR, internalDecimals: 7 };
    case 'ton':
    case 'short_ton':
      return { factor: SHORT_TON_FACTOR, internalDecimals: 7 };
    case 'metric_ton':
      return { factor: METRIC_TON_FACTOR, internalDecimals: 4 };
    default: {
      const unitStr = String(unit);
      if (VOLUME_UNITS.has(unitStr.trim().toLowerCase())) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `Volume unit "${unitStr}" cannot convert to kg without explicit density and conversion_method`
        );
      }
      throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported weight unit: "${unitStr}"`);
    }
  }
}

export function convertWeightToKg(rawWeight: number, unit: WeightUnit): number {
  if (!Number.isFinite(rawWeight) || rawWeight < 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `rawWeight must be a finite non-negative number; got ${String(rawWeight)}`
    );
  }
  const w = rationalFromNumber(rawWeight);
  const { factor, internalDecimals } = getWeightFactorAndPrecision(unit);
  return roundRationalToFixed(mulRational(w, factor), internalDecimals);
}

export interface ExactWeightConversionResult {
  readonly raw_weight: number;
  readonly raw_unit: WeightUnit;
  readonly normalized_kg: number;
  readonly normalized_kg_exact: string;
  readonly display_rounded_kg: number;
  readonly rounding_policy: string;
}

export function convertWeightToKgExact(
  rawWeight: number,
  unit: WeightUnit
): ExactWeightConversionResult {
  if (!Number.isFinite(rawWeight) || rawWeight < 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `rawWeight must be a finite non-negative number; got ${String(rawWeight)}`
    );
  }
  const w = rationalFromNumber(rawWeight);
  const { factor, internalDecimals } = getWeightFactorAndPrecision(unit);
  const exact = mulRational(w, factor);
  return {
    raw_weight: rawWeight,
    raw_unit: unit,
    normalized_kg: roundRationalToFixed(exact, internalDecimals),
    normalized_kg_exact: formatExactRationalDecimal(exact),
    display_rounded_kg: roundRationalToFixed(exact, 2),
    rounding_policy: WEIGHT_ROUNDING_POLICY,
  };
}

export interface ExplicitVolumeConversionInput {
  readonly value: number;
  readonly unit: string;
  readonly density_kg_per_unit?: number | null;
  readonly conversion_method?: string | null;
}

export interface ExplicitVolumeConversionResult {
  readonly raw_volume: number;
  readonly volume_unit: string;
  readonly density_kg_per_unit: number;
  readonly conversion_method: string;
  readonly normalized_kg: number;
  readonly normalized_kg_exact: string;
  readonly display_rounded_kg: number;
  readonly rounding_policy: string;
}

export function convertVolumeWithExplicitDensity(
  input: ExplicitVolumeConversionInput
): ExplicitVolumeConversionResult {
  if (!Number.isFinite(input.value) || input.value < 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Volume value must be a finite non-negative number; got ${String(input.value)}`
    );
  }
  const normalizedUnit = input.unit.trim().toLowerCase();
  if (!VOLUME_UNITS.has(normalizedUnit)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Unsupported volume unit "${input.unit}" for density conversion`
    );
  }
  const method = input.conversion_method?.trim() ?? '';
  if (
    input.density_kg_per_unit === undefined ||
    input.density_kg_per_unit === null ||
    !Number.isFinite(input.density_kg_per_unit) ||
    input.density_kg_per_unit <= 0 ||
    method.length === 0
  ) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      'VOLUME_TO_MASS_REQUIRES_EXPLICIT_DENSITY_AND_METHOD',
      {
        unit: input.unit,
        density_kg_per_unit: input.density_kg_per_unit ?? null,
        conversion_method: input.conversion_method ?? null,
      }
    );
  }

  const exact = mulRational(
    rationalFromNumber(input.value),
    rationalFromNumber(input.density_kg_per_unit)
  );
  return {
    raw_volume: input.value,
    volume_unit: normalizedUnit,
    density_kg_per_unit: input.density_kg_per_unit,
    conversion_method: method,
    normalized_kg: roundRationalToFixed(exact, 7),
    normalized_kg_exact: formatExactRationalDecimal(exact),
    display_rounded_kg: roundRationalToFixed(exact, 2),
    rounding_policy: WEIGHT_ROUNDING_POLICY,
  };
}

export function buildTransferDedupeFingerprint(params: {
  readonly site_id: string;
  readonly transfer_date: string;
  readonly material_code: string;
  readonly normalized_kg: number;
  readonly manifest_ref?: string | null;
  readonly ticket_number?: string | null;
  readonly hauler_name?: string | null;
  readonly hauler_account_number?: string | null;
}): string {
  const manifestRef = params.manifest_ref ?? null;
  const parts: Record<string, string | number | boolean | null | undefined> = {
    site_id: params.site_id,
    transfer_date: params.transfer_date,
    material_code: params.material_code,
    normalized_kg: roundRationalToFixed(rationalFromNumber(params.normalized_kg), 3),
    manifest_ref: manifestRef,
    ticket_number: manifestRef ? null : (params.ticket_number ?? null),
  };
  if (!manifestRef && params.hauler_name !== undefined && params.hauler_name !== null) {
    parts.hauler_name = params.hauler_name;
  }
  if (
    !manifestRef &&
    params.hauler_account_number !== undefined &&
    params.hauler_account_number !== null
  ) {
    parts.hauler_account_number = params.hauler_account_number;
  }
  return computeDedupeFingerprint(parts);
}

export interface DeduplicatedTransfersResult {
  readonly deduplicated: readonly WeightTicket[];
  readonly excluded_duplicates: readonly WeightTicket[];
  readonly duplicate_count_excluded: number;
  readonly contradictory_tickets: readonly WeightTicket[];
  readonly contradictory_count_excluded: number;
}

export function deduplicateWeightTickets(
  tickets: readonly WeightTicket[]
): DeduplicatedTransfersResult {
  const seen = new Set<string>();
  const deduplicated: WeightTicket[] = [];
  const excludedDuplicates: WeightTicket[] = [];
  const contradictoryTickets: WeightTicket[] = [];
  let duplicateCount = 0;

  for (const ticket of tickets) {
    if (ticket.ticket_status === 'superseded') {
      continue;
    }
    if (ticket.ticket_status === 'contradictory') {
      contradictoryTickets.push(ticket);
      continue;
    }

    const key =
      ticket.dedupe_fingerprint ||
      buildTransferDedupeFingerprint({
        site_id: ticket.site_id,
        transfer_date: ticket.transfer_date,
        material_code: ticket.material_code,
        normalized_kg: ticket.normalized_kg,
        manifest_ref: ticket.manifest_ref,
        ticket_number: ticket.ticket_number,
        hauler_name: ticket.hauler_name,
        hauler_account_number: ticket.hauler_account_number ?? null,
      });

    if (seen.has(key)) {
      duplicateCount += 1;
      excludedDuplicates.push(ticket);
      continue;
    }
    seen.add(key);
    deduplicated.push(ticket);
  }

  return {
    deduplicated,
    excluded_duplicates: excludedDuplicates,
    duplicate_count_excluded: duplicateCount,
    contradictory_tickets: contradictoryTickets,
    contradictory_count_excluded: contradictoryTickets.length,
  };
}

function ticketMassRational(ticket: WeightTicket): ExactRational {
  if (ticket.normalized_kg_exact) {
    return rationalFromDecimalString(ticket.normalized_kg_exact);
  }
  if (ticket.normalized_kg > 0) {
    return rationalFromNumber(ticket.normalized_kg);
  }
  return rationalFromNumber(convertWeightToKg(ticket.raw_weight, ticket.raw_unit));
}

function isTicketDestinationVerified(ticket: WeightTicket): boolean {
  if (ticket.ticket_status === 'draft' || ticket.ticket_status === 'pending_destination') {
    return false;
  }
  return ticket.destination_verified || ticket.ticket_status === 'verified';
}

export function computeMassDiversion(
  tickets: readonly WeightTicket[],
  options?: {
    readonly missing_ticket_periods_or_sites?: readonly string[];
    readonly observed_kg?: number;
  }
): MassDiversionSummary {
  const {
    deduplicated,
    excluded_duplicates,
    duplicate_count_excluded,
    contradictory_count_excluded,
  } = deduplicateWeightTickets(tickets);
  const missingReasons: string[] = [];

  if (deduplicated.length === 0) {
    missingReasons.push('NO_WEIGHT_TICKETS_RECORDED');
  }
  if (contradictory_count_excluded > 0) {
    missingReasons.push('CONTRADICTORY_TICKETS_EXCLUDED');
  }
  if (options?.missing_ticket_periods_or_sites?.length) {
    for (const item of options.missing_ticket_periods_or_sites) {
      missingReasons.push(`MISSING_WEIGHT_TICKETS:${item}`);
    }
  }

  let recycled = rational(0n);
  let composted = rational(0n);
  let disposed = rational(0n);
  let verifiedCount = 0;
  let unverifiedCount = 0;

  let observedMeasured = rational(0n);
  let documented = rational(0n);
  let estimated = rational(0n);
  let verifiedDestKg = rational(0n);
  let pendingDestKg = rational(0n);
  let verifiedDivertedKg = rational(0n);

  for (const t of deduplicated) {
    const kg = ticketMassRational(t);
    const verified = isTicketDestinationVerified(t);

    if (verified) {
      verifiedCount += 1;
      verifiedDestKg = addRational(verifiedDestKg, kg);
    } else {
      unverifiedCount += 1;
      pendingDestKg = addRational(pendingDestKg, kg);
      missingReasons.push(`UNVERIFIED_DESTINATION:${t.ticket_number}`);
    }

    if (t.allocation_method === 'estimated') {
      estimated = addRational(estimated, kg);
    } else {
      documented = addRational(documented, kg);
      if (t.allocation_method === 'measured') {
        observedMeasured = addRational(observedMeasured, kg);
      }
    }

    if (t.stream === 'recycling') {
      recycled = addRational(recycled, kg);
      if (verified) verifiedDivertedKg = addRational(verifiedDivertedKg, kg);
    } else if (t.stream === 'compost') {
      composted = addRational(composted, kg);
      if (verified) verifiedDivertedKg = addRational(verifiedDivertedKg, kg);
    } else {
      disposed = addRational(disposed, kg);
    }
  }

  let duplicateKgRational = rational(0n);
  for (const dup of excluded_duplicates) {
    duplicateKgRational = addRational(duplicateKgRational, ticketMassRational(dup));
  }

  const total = addRational(addRational(recycled, composted), disposed);
  const totalKg = roundRationalToFixed(total, 4);
  const diverted = addRational(recycled, composted);

  const rawDiversionPct =
    total.num > 0n
      ? roundRationalToFixed(mulRational(divRational(diverted, total), rational(100n, 1n)), 2)
      : null;

  const coveragePct =
    total.num > 0n
      ? roundRationalToFixed(
          mulRational(divRational(verifiedDestKg, total), rational(100n, 1n)),
          4
        )
      : 0;

  const verifiedDestinationDiversionPct =
    verifiedDestKg.num > 0n
      ? roundRationalToFixed(
          mulRational(divRational(verifiedDivertedKg, verifiedDestKg), rational(100n, 1n)),
          2
        )
      : null;

  const coverageComplete =
    deduplicated.length > 0 &&
    unverifiedCount === 0 &&
    pendingDestKg.num === 0n &&
    contradictory_count_excluded === 0 &&
    (options?.missing_ticket_periods_or_sites?.length ?? 0) === 0;

  const coverage: EsgCoverageSummary = {
    total_transfers: tickets.length,
    deduplicated_transfers: deduplicated.length,
    duplicate_count_excluded,
    verified_destination_count: verifiedCount,
    unverified_destination_count: unverifiedCount,
    coverage_complete: coverageComplete,
    missing_evidence_reasons: missingReasons,
  };

  return {
    recycled_kg: roundRationalToFixed(recycled, 4),
    composted_kg: roundRationalToFixed(composted, 4),
    disposed_kg: roundRationalToFixed(disposed, 4),
    total_kg: totalKg,
    observed_kg: options?.observed_kg ?? roundRationalToFixed(observedMeasured, 4),
    documented_kg: roundRationalToFixed(documented, 4),
    valid_kg: totalKg,
    duplicate_kg: roundRationalToFixed(duplicateKgRational, 4),
    estimated_kg: roundRationalToFixed(estimated, 4),
    verified_destination_kg: roundRationalToFixed(verifiedDestKg, 4),
    pending_destination_kg: roundRationalToFixed(pendingDestKg, 4),
    coverage_pct: coveragePct,
    verified_destination_diversion_pct: verifiedDestinationDiversionPct,
    raw_diversion_pct: rawDiversionPct,
    certified_diversion_pct: coverageComplete ? rawDiversionPct : null,
    coverage,
  };
}

export interface Sb253TransferInput {
  readonly ticket_id?: string;
  readonly ticket_number?: string;
  readonly material_code: string;
  readonly verified_treatment?: string | null;
  /**
   * Explicit treatment string (deprecated alias for `verified_treatment`).
   * Treatment is NEVER inferred from `stream`.
   */
  readonly treatment?: string | null;
  readonly mass_tonnes: number;
  readonly transfer_date?: string | null;
  readonly org_id?: string | null;
}

function selectEmissionFactor(
  factors: readonly EmissionFactor[],
  materialCode: string,
  treatment: string,
  transferDate?: string | null,
  orgId?: string | null
): EmissionFactor | null {
  const matching = factors.filter((f) => {
    if (f.material_code !== materialCode || f.treatment !== treatment) {
      return false;
    }
    const orgAllowed =
      f.org_id === null || (orgId !== undefined && orgId !== null && f.org_id === orgId);
    if (!orgAllowed) return false;

    if (transferDate) {
      if (f.effective_from > transferDate) return false;
      if (f.effective_to !== null && f.effective_to < transferDate) return false;
    }
    return true;
  });

  if (matching.length === 0) return null;

  matching.sort((a, b) => {
    const aOrg = a.org_id !== null ? 1 : 0;
    const bOrg = b.org_id !== null ? 1 : 0;
    if (aOrg !== bOrg) return bOrg - aOrg;
    if (a.effective_from !== b.effective_from) {
      return a.effective_from > b.effective_from ? -1 : 1;
    }
    return b.source_year - a.source_year;
  });

  return matching[0] ?? null;
}

export function computeSb253Category5(
  transfers: readonly Sb253TransferInput[],
  factors: readonly EmissionFactor[],
  options?: {
    readonly reporting_role?: 'obligated_entity' | 'supplier';
    readonly org_id?: string | null;
    readonly default_transfer_date?: string | null;
  }
): Sb253Category5Summary {
  const lineEmissions: Sb253Category5Summary['line_emissions'] = [];
  const pendingTransfers: NonNullable<Sb253Category5Summary['pending_transfers']> = [];
  let totalKgCo2e = rational(0n);
  let verifiedTreatmentKg = rational(0n);
  let pendingTreatmentKg = rational(0n);
  let containsSynthetic = false;

  for (const transfer of transfers) {
    const explicitTreatment =
      (transfer.verified_treatment ?? transfer.treatment ?? '').trim() || null;
    const transferMassKg = mulRational(
      rationalFromNumber(transfer.mass_tonnes),
      rational(1000n, 1n)
    );

    if (!explicitTreatment) {
      pendingTreatmentKg = addRational(pendingTreatmentKg, transferMassKg);
      pendingTransfers.push({
        ...(transfer.ticket_id ? { ticket_id: transfer.ticket_id } : {}),
        ticket_number: transfer.ticket_number ?? transfer.material_code,
        material_code: transfer.material_code,
        mass_tonnes: transfer.mass_tonnes,
        reason: 'MISSING_VERIFIED_TREATMENT',
      });
      continue;
    }

    const effectiveDate = transfer.transfer_date ?? options?.default_transfer_date ?? null;
    const effectiveOrg = transfer.org_id ?? options?.org_id ?? null;
    const factor = selectEmissionFactor(
      factors,
      transfer.material_code,
      explicitTreatment,
      effectiveDate,
      effectiveOrg
    );

    if (!factor) {
      pendingTreatmentKg = addRational(pendingTreatmentKg, transferMassKg);
      pendingTransfers.push({
        ...(transfer.ticket_id ? { ticket_id: transfer.ticket_id } : {}),
        ticket_number: transfer.ticket_number ?? transfer.material_code,
        material_code: transfer.material_code,
        mass_tonnes: transfer.mass_tonnes,
        reason: 'MISSING_EMISSION_FACTOR_FOR_TREATMENT_OR_DATE',
      });
      continue;
    }

    if (factor.is_synthetic) {
      containsSynthetic = true;
    }

    verifiedTreatmentKg = addRational(verifiedTreatmentKg, transferMassKg);
    const emissions = mulRational(
      rationalFromNumber(transfer.mass_tonnes),
      rationalFromNumber(factor.factor_kgco2e_per_tonne)
    );
    totalKgCo2e = addRational(totalKgCo2e, emissions);
    lineEmissions.push({
      material_code: transfer.material_code,
      treatment: explicitTreatment,
      mass_tonnes: transfer.mass_tonnes,
      factor_kgco2e_per_tonne: factor.factor_kgco2e_per_tonne,
      kg_co2e: roundRationalToFixed(emissions, 4),
      factor_source_name: factor.source_name,
      factor_source_year: factor.source_year,
      is_synthetic: factor.is_synthetic,
    });
  }

  const totalMassKg = addRational(verifiedTreatmentKg, pendingTreatmentKg);
  const coveragePct =
    totalMassKg.num > 0n
      ? roundRationalToFixed(
          mulRational(divRational(verifiedTreatmentKg, totalMassKg), rational(100n, 1n)),
          4
        )
      : 0;

  return {
    reporting_role: options?.reporting_role ?? 'obligated_entity',
    total_kg_co2e: roundRationalToFixed(totalKgCo2e, 4),
    verified_treatment_kg: roundRationalToFixed(verifiedTreatmentKg, 4),
    pending_treatment_kg: roundRationalToFixed(pendingTreatmentKg, 4),
    coverage_pct: coveragePct,
    pending_transfers: pendingTransfers,
    contains_synthetic_factors: containsSynthetic,
    official_export_blocked: containsSynthetic,
    block_reason: containsSynthetic
      ? 'SYNTHETIC_EMISSION_FACTOR_BLOCKED_FOR_OFFICIAL_EXPORT'
      : null,
    line_emissions: lineEmissions,
  };
}

export function computeSb253Category5FromTickets(
  tickets: readonly WeightTicket[],
  factors: readonly EmissionFactor[],
  options?: {
    readonly reporting_role?: 'obligated_entity' | 'supplier';
    readonly org_id?: string | null;
    readonly deduplicate?: boolean;
  }
): Sb253Category5Summary {
  const effectiveTickets =
    options?.deduplicate === false ? tickets : deduplicateWeightTickets(tickets).deduplicated;

  const transfers: Sb253TransferInput[] = effectiveTickets.map((tk) => {
    const kg = ticketMassRational(tk);
    const tonnes = rationalToNumber(divRational(kg, rational(1000n, 1n)));
    return {
      ticket_id: tk.id,
      ticket_number: tk.ticket_number,
      material_code: tk.material_code,
      // DEF-04: NEVER infer treatment from tk.stream!
      verified_treatment: tk.verified_treatment ?? null,
      mass_tonnes: tonnes,
      transfer_date: tk.transfer_date,
      org_id: tk.org_id,
    };
  });

  return computeSb253Category5(transfers, factors, options);
}

export interface Sb1383SiteStatus {
  readonly framework: 'SB_1383';
  readonly template_version: string;
  readonly site_id: string;
  readonly generator_tier: 'tier_1' | 'tier_2' | 'commercial_standard';
  readonly organics_service_active: boolean;
  readonly education_completed: boolean;
  readonly inspection_logs_present: boolean;
  readonly food_recovery_agreement_required: boolean;
  readonly food_recovery_agreement_present: boolean;
  readonly missing_obligations: readonly string[];
  readonly missing_data_indicators: readonly string[];
  readonly readiness_status: 'ready' | 'incomplete_obligations';
  readonly compliant: boolean;
  readonly is_synthetic: boolean;
  readonly synthetic_label: string | null;
  readonly provenance: {
    readonly authority: string;
    readonly rule_basis: string;
  };
}

export function evaluateSb1383Compliance(input: {
  readonly site_id: string;
  readonly generator_tier: 'tier_1' | 'tier_2' | 'commercial_standard';
  readonly organics_service_active: boolean;
  readonly education_completed: boolean;
  readonly inspection_logs_present: boolean;
  readonly food_recovery_agreement_present: boolean;
  readonly is_synthetic?: boolean;
}): Sb1383SiteStatus {
  const missing: string[] = [];
  if (!input.organics_service_active) missing.push('ORGANICS_COLLECTION_SERVICE');
  if (!input.education_completed) missing.push('ANNUAL_EDUCATION_AND_OUTREACH');
  if (!input.inspection_logs_present) missing.push('CONTAMINATION_INSPECTION_RECORDS');
  const foodReq = input.generator_tier === 'tier_1' || input.generator_tier === 'tier_2';
  if (foodReq && !input.food_recovery_agreement_present) {
    missing.push('EDIBLE_FOOD_RECOVERY_AGREEMENT');
  }
  const isSynthetic = Boolean(input.is_synthetic);
  return {
    framework: 'SB_1383',
    template_version: 'sb1383_v1',
    site_id: input.site_id,
    generator_tier: input.generator_tier,
    organics_service_active: input.organics_service_active,
    education_completed: input.education_completed,
    inspection_logs_present: input.inspection_logs_present,
    food_recovery_agreement_required: foodReq,
    food_recovery_agreement_present: input.food_recovery_agreement_present,
    missing_obligations: missing,
    missing_data_indicators: missing,
    readiness_status: missing.length === 0 ? 'ready' : 'incomplete_obligations',
    compliant: missing.length === 0,
    is_synthetic: isSynthetic,
    synthetic_label: isSynthetic ? 'SYNTHETIC_QUALIFICATION_ONLY' : null,
    provenance: {
      authority: 'CalRecycle SB 1383 Commercial Organics',
      rule_basis: `generator_tier=${input.generator_tier};food_recovery_required=${foodReq}`,
    },
  };
}

export interface TrueV2Readiness {
  readonly framework: 'TRUE_V2';
  readonly template_version: string;
  readonly months_covered: number;
  readonly has_twelve_months_records: boolean;
  readonly incomplete_series_indicator: string | null;
  readonly relies_only_on_contracted_cy: boolean;
  readonly diversion_summary: MassDiversionSummary;
  readonly readiness_status: 'certification_eligible' | 'incomplete_series_or_evidence';
  readonly certification_eligible: boolean;
  readonly blocking_gaps: readonly string[];
  readonly is_synthetic: boolean;
  readonly synthetic_label: string | null;
  readonly provenance: {
    readonly authority: string;
    readonly threshold_diversion_pct: number;
    readonly minimum_months_required: number;
  };
}

export function evaluateTrueV2Readiness(input: {
  readonly months_covered: number;
  readonly tickets: readonly WeightTicket[];
  readonly relies_only_on_contracted_cy: boolean;
  readonly is_synthetic?: boolean;
}): TrueV2Readiness {
  const summary = computeMassDiversion(input.tickets);
  const gaps: string[] = [...summary.coverage.missing_evidence_reasons];
  const hasTwelve = input.months_covered >= 12;
  if (!hasTwelve) {
    gaps.push(`REQUIRES_12_MONTHS_DATA_FOUND_${input.months_covered}`);
  }
  if (input.relies_only_on_contracted_cy) {
    gaps.push('CONTRACTED_CY_ALONE_CANNOT_CERTIFY_TRUE_V2');
  }
  const eligible =
    hasTwelve &&
    !input.relies_only_on_contracted_cy &&
    summary.coverage.coverage_complete &&
    (summary.certified_diversion_pct ?? 0) >= 90;
  const isSynthetic = Boolean(input.is_synthetic);

  return {
    framework: 'TRUE_V2',
    template_version: 'true_v2_2026',
    months_covered: input.months_covered,
    has_twelve_months_records: hasTwelve,
    incomplete_series_indicator: hasTwelve
      ? null
      : `INCOMPLETE_${input.months_covered}_OF_12_MONTHS`,
    relies_only_on_contracted_cy: input.relies_only_on_contracted_cy,
    diversion_summary: summary,
    readiness_status: eligible ? 'certification_eligible' : 'incomplete_series_or_evidence',
    certification_eligible: eligible,
    blocking_gaps: gaps,
    is_synthetic: isSynthetic,
    synthetic_label: isSynthetic ? 'SYNTHETIC_QUALIFICATION_ONLY' : null,
    provenance: {
      authority: 'GBCI TRUE Zero Waste Certification Guidance v2',
      threshold_diversion_pct: 90,
      minimum_months_required: 12,
    },
  };
}

export interface Sb54WatchResult {
  readonly framework: 'SB_54';
  readonly template_version: string;
  readonly subject_defined: boolean;
  readonly units_defined: boolean;
  readonly applicable_obligation_defined: boolean;
  readonly calculations_enabled: boolean;
  readonly watch_status: 'monitoring_only' | 'active_calculation';
  readonly readiness_status: 'monitoring_only' | 'active_calculation';
  readonly missing_definitions: readonly string[];
  readonly is_synthetic: boolean;
  readonly synthetic_label: string | null;
  readonly provenance: {
    readonly authority: string;
    readonly policy: string;
  };
}

export function evaluateSb54Watch(input: {
  readonly subject_defined: boolean;
  readonly units_defined: boolean;
  readonly applicable_obligation_defined: boolean;
  readonly is_synthetic?: boolean;
}): Sb54WatchResult {
  const missing: string[] = [];
  if (!input.subject_defined) missing.push('SUBJECT_UNDEFINED');
  if (!input.units_defined) missing.push('UNITS_UNDEFINED');
  if (!input.applicable_obligation_defined) missing.push('APPLICABLE_OBLIGATION_UNDEFINED');

  const enabled =
    input.subject_defined && input.units_defined && input.applicable_obligation_defined;
  const status = enabled ? 'active_calculation' : 'monitoring_only';
  const isSynthetic = Boolean(input.is_synthetic);
  return {
    framework: 'SB_54',
    template_version: 'sb54_watch_v1',
    subject_defined: input.subject_defined,
    units_defined: input.units_defined,
    applicable_obligation_defined: input.applicable_obligation_defined,
    calculations_enabled: enabled,
    watch_status: status,
    readiness_status: status,
    missing_definitions: missing,
    is_synthetic: isSynthetic,
    synthetic_label: isSynthetic ? 'SYNTHETIC_QUALIFICATION_ONLY' : null,
    provenance: {
      authority: 'CalRecycle SB 54 Plastic Pollution Prevention & Packaging Producer Responsibility',
      policy: 'Monitoring only until obligated subject, units, and obligation scope are defined',
    },
  };
}

export interface ExportTotalsSnapshot {
  readonly total_kg: number;
  readonly certified_diversion_pct: number | null;
  readonly total_kg_co2e: number;
}

export function computeReportTotalsDiff(params: {
  readonly prior_export_id: string;
  readonly prior_revision_number: number;
  readonly current_revision_number: number;
  readonly prior: ExportTotalsSnapshot;
  readonly current: ExportTotalsSnapshot;
}): ReportTotalsDiff {
  const changedFields: string[] = [];
  const deltaKg = roundRationalToFixed(
    rationalFromNumber(params.current.total_kg - params.prior.total_kg),
    4
  );
  if (deltaKg !== 0) changedFields.push('total_kg');

  const deltaDiversion =
    params.current.certified_diversion_pct !== null &&
    params.prior.certified_diversion_pct !== null
      ? roundRationalToFixed(
          rationalFromNumber(
            params.current.certified_diversion_pct - params.prior.certified_diversion_pct
          ),
          2
        )
      : null;
  if (params.current.certified_diversion_pct !== params.prior.certified_diversion_pct) {
    changedFields.push('certified_diversion_pct');
  }

  const deltaCo2 = roundRationalToFixed(
    rationalFromNumber(params.current.total_kg_co2e - params.prior.total_kg_co2e),
    4
  );
  if (deltaCo2 !== 0) changedFields.push('total_kg_co2e');

  return {
    prior_export_id: params.prior_export_id,
    prior_revision_number: params.prior_revision_number,
    current_revision_number: params.current_revision_number,
    delta_total_kg: deltaKg,
    delta_diversion_pct: deltaDiversion,
    delta_kg_co2e: deltaCo2,
    changed_fields: changedFields,
  };
}

export interface DepositEligibleTicketInput {
  readonly id: string;
  readonly site_id: string;
  readonly ticket_number?: string;
  readonly transfer_date?: string;
  readonly ticket_date?: string;
  readonly destination_verified: boolean;
  readonly destination_evidence_object_id?: string | null;
  readonly requires_destination_evidence_review?: boolean;
  readonly ticket_status?: WeightTicket['ticket_status'];
  readonly normalized_kg?: number;
  readonly normalized_kg_exact?: string | null;
  readonly raw_weight?: number;
  readonly raw_unit?: WeightUnit;
  readonly dedupe_fingerprint?: string;
}

export interface EvaluateDepositClaimReadinessInput {
  readonly tickets: readonly DepositEligibleTicketInput[];
  readonly period_start: string;
  readonly period_end: string;
  readonly site_id: string;
  readonly proposed_amount_minor: number;
}

export interface DepositClaimReadinessResult {
  readonly readiness_status: 'ready_for_claim' | 'missing_receipt';
  readonly linked_ticket_ids: readonly string[];
  readonly verified_eligible_mass_kg: number;
  readonly missing_reasons: readonly string[];
}

function depositTicketMassRational(ticket: DepositEligibleTicketInput): ExactRational {
  if (ticket.normalized_kg_exact) {
    return rationalFromDecimalString(ticket.normalized_kg_exact);
  }
  if (ticket.normalized_kg !== undefined && ticket.normalized_kg > 0) {
    return rationalFromNumber(ticket.normalized_kg);
  }
  if (ticket.raw_weight !== undefined && ticket.raw_unit !== undefined) {
    return rationalFromNumber(convertWeightToKg(ticket.raw_weight, ticket.raw_unit));
  }
  return rational(0n);
}

export function evaluateDepositClaimReadiness(
  input: EvaluateDepositClaimReadinessInput
): DepositClaimReadinessResult {
  if (input.period_end < input.period_start) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `period_end (${input.period_end}) cannot precede period_start (${input.period_start})`
    );
  }
  if (!Number.isSafeInteger(input.proposed_amount_minor) || input.proposed_amount_minor < 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `proposed_amount_minor must be a non-negative safe integer; got ${String(input.proposed_amount_minor)}`
    );
  }

  const seenIds = new Set<string>();
  const seenFingerprints = new Set<string>();
  const linkedTicketIds: string[] = [];
  const candidateReasons: string[] = [];
  let totalRational = rational(0n);

  for (const ticket of input.tickets) {
    if (ticket.site_id !== input.site_id) {
      continue;
    }
    const effectiveDate = ticket.transfer_date ?? ticket.ticket_date ?? null;
    if (!effectiveDate || effectiveDate < input.period_start || effectiveDate > input.period_end) {
      continue;
    }
    if (ticket.ticket_status === 'superseded') {
      continue;
    }

    const label = ticket.ticket_number || ticket.id;

    if (ticket.ticket_status === 'contradictory') {
      candidateReasons.push(`CONTRADICTORY_TICKET:${label}`);
      continue;
    }
    if (
      ticket.ticket_status === 'draft' ||
      ticket.ticket_status === 'pending_destination' ||
      ticket.destination_verified !== true
    ) {
      candidateReasons.push(`UNVERIFIED_DESTINATION:${label}`);
      continue;
    }
    if (!ticket.destination_evidence_object_id) {
      candidateReasons.push(`MISSING_DESTINATION_EVIDENCE:${label}`);
      continue;
    }
    if (ticket.requires_destination_evidence_review === true) {
      candidateReasons.push(`REQUIRES_DESTINATION_EVIDENCE_REVIEW:${label}`);
      continue;
    }

    if (seenIds.has(ticket.id)) {
      continue;
    }
    if (ticket.dedupe_fingerprint && seenFingerprints.has(ticket.dedupe_fingerprint)) {
      continue;
    }

    seenIds.add(ticket.id);
    if (ticket.dedupe_fingerprint) {
      seenFingerprints.add(ticket.dedupe_fingerprint);
    }

    linkedTicketIds.push(ticket.id);
    totalRational = addRational(totalRational, depositTicketMassRational(ticket));
  }

  const verifiedEligibleMassKg = Number(roundRationalToFixed(totalRational, 6));
  const ready = verifiedEligibleMassKg > 0 && input.proposed_amount_minor > 0;

  if (ready) {
    return {
      readiness_status: 'ready_for_claim',
      linked_ticket_ids: linkedTicketIds,
      verified_eligible_mass_kg: verifiedEligibleMassKg,
      missing_reasons: [],
    };
  }

  const missingReasons = [...candidateReasons];
  if (verifiedEligibleMassKg <= 0) {
    missingReasons.push('NO_VERIFIED_ELIGIBLE_TICKETS');
  }
  if (input.proposed_amount_minor <= 0) {
    missingReasons.push('NON_POSITIVE_PROPOSED_AMOUNT');
  }

  return {
    readiness_status: 'missing_receipt',
    linked_ticket_ids: linkedTicketIds,
    verified_eligible_mass_kg: verifiedEligibleMassKg,
    missing_reasons: missingReasons,
  };
}
