// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import type { FieldObservationStatus, WeightKind, WeightUnit } from '../../contracts/index.ts';
import {
  mulRational,
  rational,
  rationalFromDecimalString,
  rationalFromNumber,
  roundHalfUp,
  roundRationalToFixed,
  type ExactRational,
} from '../../domain/index.ts';

export const LB_TO_KG_FACTOR = '0.45359237';
export const SHORT_TON_TO_KG_FACTOR = '907.18474';

export function normalizeWeightUnitToken(rawUnit: string | null | undefined): WeightUnit | null {
  if (!rawUnit) return null;
  const norm = rawUnit.trim().toLowerCase().replace(/[\s-]+/g, '_');
  switch (norm) {
    case 'lb':
    case 'lbs':
    case 'pound':
    case 'pounds':
    case 'libra':
    case 'libras':
      return 'lb';
    case 'kg':
    case 'kgs':
    case 'kilo':
    case 'kilos':
    case 'kilogram':
    case 'kilograms':
    case 'kilogramo':
    case 'kilogramos':
      return 'kg';
    case 'short_ton':
    case 'short_tons':
    case 'st':
      return 'short_ton';
    case 'ton':
    case 'tons':
    case 'tn':
    case 'tonelada_corta':
      return 'ton';
    case 'metric_ton':
    case 'metric_tons':
    case 'mt':
    case 'tonne':
    case 'tonnes':
    case 't':
    case 'tonelada':
    case 'toneladas':
      return 'metric_ton';
    default:
      return null;
  }
}

function formatRationalDecimalExact(value: ExactRational, maxDecimals: number): string {
  const scale = 10n ** BigInt(maxDecimals);
  const scaled = roundHalfUp(mulRational(value, rational(scale, 1n)));
  const sign = scaled < 0n ? '-' : '';
  const absScaled = scaled < 0n ? -scaled : scaled;
  const whole = absScaled / scale;
  const frac = absScaled % scale;
  if (frac === 0n) {
    return `${sign}${whole.toString()}`;
  }
  const fracStr = frac.toString().padStart(maxDecimals, '0').replace(/0+$/, '');
  return `${sign}${whole.toString()}.${fracStr}`;
}

export function convertRawWeightToKgExact(
  rawWeight: number | string,
  unit: WeightUnit
): { readonly normalized_kg: number; readonly normalized_kg_exact: string } {
  const w =
    typeof rawWeight === 'string'
      ? rationalFromDecimalString(rawWeight)
      : rationalFromNumber(rawWeight);

  let product: ExactRational;
  let decimals: number;
  switch (unit) {
    case 'kg':
      product = w;
      decimals = 7;
      break;
    case 'lb':
      product = mulRational(w, rationalFromDecimalString(LB_TO_KG_FACTOR));
      decimals = 7;
      break;
    case 'ton':
    case 'short_ton':
      product = mulRational(w, rationalFromDecimalString(SHORT_TON_TO_KG_FACTOR));
      decimals = 7;
      break;
    case 'metric_ton':
      product = mulRational(w, rational(1000n, 1n));
      decimals = 7;
      break;
  }

  return {
    normalized_kg: roundRationalToFixed(product, decimals),
    normalized_kg_exact: formatRationalDecimalExact(product, decimals),
  };
}

export interface ParseScaleDisplayInput {
  readonly text: string;
  readonly weight_kind?: WeightKind | null;
  readonly scale_resolution?: number | null;
  readonly source_ref?: Record<string, unknown>;
}

export interface ScaleDisplayReadingResult {
  readonly status: Extract<FieldObservationStatus, 'proposed' | 'needs_review' | 'abstained'>;
  readonly raw_value: string | null;
  readonly numeric_value: number | null;
  readonly raw_unit: WeightUnit | null;
  readonly normalized_kg: number | null;
  readonly normalized_kg_exact: string | null;
  readonly normalized_unit: 'kg' | null;
  readonly weight_kind: WeightKind | null;
  readonly scale_resolution: number | null;
  readonly auto_confirmed: false;
  readonly review_reason: string | null;
  readonly source_ref: Record<string, unknown>;
}

export function parseScaleDisplayReading(
  input: ParseScaleDisplayInput
): ScaleDisplayReadingResult {
  const trimmed = input.text.trim();
  const inferredKind: WeightKind | null =
    input.weight_kind ??
    (/\bgross\b|\bbruto\b/i.test(trimmed)
      ? 'gross'
      : /\btare\b|\btara\b/i.test(trimmed)
        ? 'tare'
        : /\bnet\b|\bneto\b/i.test(trimmed)
          ? 'net'
          : null);

  // 1. Prefer explicit (number + unit) weight readings, ignoring prefix labels like "Scale 1:" or dates "2026-12-02".
  const unitRegex =
    /(?:^|[\s:=(\[])(-?\d[\d,]*(?:\.\d+)?)\s*(short[\s_-]?tons?|metric[\s_-]?tons?|kilograms?|kilogramos?|pounds?|libras?|tonnes?|tons?|kilos?|lbs?|kg|lb|mt|tn|st|t)\b/gi;

  for (const m of trimmed.matchAll(unitRegex)) {
    const rawNumStr = m[1]!.replace(/,/g, '');
    const rawUnitTok = m[2]!;
    const afterMatch = trimmed.slice((m.index ?? 0) + m[0].length);
    // Avoid misparsing street abbreviations like "500 St Jude Way" as short_ton
    if (
      /^st$/i.test(rawUnitTok) &&
      (/^\s*[A-Z]/.test(afterMatch) ||
        /^\s*(?:way|ave|avenue|rd|road|blvd|dr|drive|ln|lane|ct|pl|pkwy|street)\b/i.test(afterMatch))
    ) {
      continue;
    }

    const numericVal = Number(rawNumStr);
    const unit = normalizeWeightUnitToken(rawUnitTok);
    if (!Number.isFinite(numericVal) || numericVal < 0) {
      return {
        status: 'abstained',
        raw_value: null,
        numeric_value: null,
        raw_unit: null,
        normalized_kg: null,
        normalized_kg_exact: null,
        normalized_unit: null,
        weight_kind: inferredKind,
        scale_resolution: input.scale_resolution ?? null,
        auto_confirmed: false,
        review_reason: 'INVALID_SCALE_NUMERIC_VALUE',
        source_ref: input.source_ref ?? {},
      };
    }

    if (unit) {
      const exact = convertRawWeightToKgExact(rawNumStr, unit);
      return {
        status: 'proposed',
        raw_value: rawNumStr,
        numeric_value: numericVal,
        raw_unit: unit,
        normalized_kg: exact.normalized_kg,
        normalized_kg_exact: exact.normalized_kg_exact,
        normalized_unit: 'kg',
        weight_kind: inferredKind,
        scale_resolution: input.scale_resolution ?? null,
        auto_confirmed: false,
        review_reason: null,
        source_ref: input.source_ref ?? {},
      };
    }
  }

  // 2. Fallback: standalone numeric reading without a unit (stripping ISO dates and "Scale #N:" prefixes)
  const scrubbedPrefixes = trimmed
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b(?:scale|b[aá]scula|visor)\s*#?\s*\d+\s*:/gi, ' ');
  const bareMatch = /(?:^|[\s:=(\[])(-?\d[\d,]*(?:\.\d+)?)(?=\s|$|[.,;)\]])/i.exec(
    scrubbedPrefixes
  );

  if (!bareMatch) {
    return {
      status: 'abstained',
      raw_value: null,
      numeric_value: null,
      raw_unit: null,
      normalized_kg: null,
      normalized_kg_exact: null,
      normalized_unit: null,
      weight_kind: inferredKind,
      scale_resolution: input.scale_resolution ?? null,
      auto_confirmed: false,
      review_reason: 'UNREADABLE_SCALE_READING',
      source_ref: input.source_ref ?? {},
    };
  }

  const rawNumStr = bareMatch[1]!.replace(/,/g, '');
  const numericVal = Number(rawNumStr);
  if (!Number.isFinite(numericVal) || numericVal < 0) {
    return {
      status: 'abstained',
      raw_value: null,
      numeric_value: null,
      raw_unit: null,
      normalized_kg: null,
      normalized_kg_exact: null,
      normalized_unit: null,
      weight_kind: inferredKind,
      scale_resolution: input.scale_resolution ?? null,
      auto_confirmed: false,
      review_reason: 'INVALID_SCALE_NUMERIC_VALUE',
      source_ref: input.source_ref ?? {},
    };
  }

  // Missing unit (e.g. "260") MUST require review (CAM-05)
  return {
    status: 'needs_review',
    raw_value: rawNumStr,
    numeric_value: numericVal,
    raw_unit: null,
    normalized_kg: null,
    normalized_kg_exact: null,
    normalized_unit: null,
    weight_kind: inferredKind,
    scale_resolution: input.scale_resolution ?? null,
    auto_confirmed: false,
    review_reason: 'MISSING_WEIGHT_UNIT',
    source_ref: input.source_ref ?? {},
  };
}

export interface ScaleTicketBalanceInput {
  readonly gross?: number | null;
  readonly tare?: number | null;
  readonly net?: number | null;
  readonly unit: WeightUnit | string | null | undefined;
  readonly scale_resolution?: number | null;
  readonly tolerance?: number | null;
}

export interface ScaleTicketBalanceResult {
  readonly valid: boolean;
  readonly status: Extract<FieldObservationStatus, 'proposed' | 'needs_review' | 'contradictory'>;
  readonly unit: WeightUnit | null;
  readonly gross: number | null;
  readonly tare: number | null;
  readonly net: number | null;
  readonly expected_net: number | null;
  readonly discrepancy: number | null;
  readonly tolerance_used: number;
  readonly net_kg: number | null;
  readonly net_kg_exact: string | null;
  readonly auto_confirmed: false;
  readonly formula: string | null;
  readonly reason: string | null;
}

export function checkScaleTicketBalance(
  input: ScaleTicketBalanceInput
): ScaleTicketBalanceResult {
  const unit = normalizeWeightUnitToken(input.unit ?? null);
  const tolerance =
    input.tolerance !== undefined && input.tolerance !== null && input.tolerance >= 0
      ? input.tolerance
      : input.scale_resolution !== undefined &&
          input.scale_resolution !== null &&
          input.scale_resolution > 0
        ? input.scale_resolution
        : 1e-6;

  if (!unit) {
    return {
      valid: false,
      status: 'needs_review',
      unit: null,
      gross: input.gross ?? null,
      tare: input.tare ?? null,
      net: input.net ?? null,
      expected_net: null,
      discrepancy: null,
      tolerance_used: tolerance,
      net_kg: null,
      net_kg_exact: null,
      auto_confirmed: false,
      formula: null,
      reason: 'MISSING_WEIGHT_UNIT',
    };
  }

  const hasGross = input.gross !== undefined && input.gross !== null && Number.isFinite(input.gross);
  const hasTare = input.tare !== undefined && input.tare !== null && Number.isFinite(input.tare);
  const hasNet = input.net !== undefined && input.net !== null && Number.isFinite(input.net);

  if (
    (hasGross && input.gross! < 0) ||
    (hasTare && input.tare! < 0) ||
    (hasNet && input.net! < 0)
  ) {
    return {
      valid: false,
      status: 'contradictory',
      unit,
      gross: input.gross ?? null,
      tare: input.tare ?? null,
      net: input.net ?? null,
      expected_net: null,
      discrepancy: null,
      tolerance_used: tolerance,
      net_kg: null,
      net_kg_exact: null,
      auto_confirmed: false,
      formula: null,
      reason: 'SCALE_TICKET_NEGATIVE_WEIGHT',
    };
  }

  if (hasGross && hasNet && !hasTare && input.net! > input.gross!) {
    return {
      valid: false,
      status: 'contradictory',
      unit,
      gross: input.gross!,
      tare: null,
      net: input.net!,
      expected_net: null,
      discrepancy: Number((input.net! - input.gross!).toFixed(7)),
      tolerance_used: tolerance,
      net_kg: null,
      net_kg_exact: null,
      auto_confirmed: false,
      formula: `net (${input.net}) > gross (${input.gross}) ${unit}`,
      reason: 'SCALE_TICKET_NET_EXCEEDS_GROSS',
    };
  }

  if (hasGross && hasTare && hasNet) {
    const gross = input.gross!;
    const tare = input.tare!;
    const net = input.net!;
    if (gross < 0 || tare < 0 || net < 0 || gross < tare) {
      return {
        valid: false,
        status: 'contradictory',
        unit,
        gross,
        tare,
        net,
        expected_net: gross - tare,
        discrepancy: Math.abs(gross - tare - net),
        tolerance_used: tolerance,
        net_kg: null,
        net_kg_exact: null,
        auto_confirmed: false,
        formula: `gross (${gross}) - tare (${tare}) != net (${net}) ${unit}`,
        reason: 'SCALE_TICKET_NEGATIVE_OR_TARE_EXCEEDS_GROSS',
      };
    }

    const expectedNet = Number((gross - tare).toFixed(7));
    const discrepancy = Number(Math.abs(gross - tare - net).toFixed(7));
    if (discrepancy > tolerance) {
      return {
        valid: false,
        status: 'contradictory',
        unit,
        gross,
        tare,
        net,
        expected_net: expectedNet,
        discrepancy,
        tolerance_used: tolerance,
        net_kg: null,
        net_kg_exact: null,
        auto_confirmed: false,
        formula: `|gross (${gross}) - tare (${tare}) - net (${net})| = ${discrepancy} > ${tolerance}`,
        reason: 'SCALE_TICKET_BALANCE_MISMATCH',
      };
    }

    const exact = convertRawWeightToKgExact(net, unit);
    return {
      valid: true,
      status: 'proposed',
      unit,
      gross,
      tare,
      net,
      expected_net: expectedNet,
      discrepancy,
      tolerance_used: tolerance,
      net_kg: exact.normalized_kg,
      net_kg_exact: exact.normalized_kg_exact,
      auto_confirmed: false,
      formula: `gross (${gross}) - tare (${tare}) = net (${net}) ${unit}`,
      reason: null,
    };
  }

  if (hasGross && hasTare && !hasNet) {
    const gross = input.gross!;
    const tare = input.tare!;
    if (gross < tare) {
      return {
        valid: false,
        status: 'contradictory',
        unit,
        gross,
        tare,
        net: null,
        expected_net: gross - tare,
        discrepancy: Math.abs(gross - tare),
        tolerance_used: tolerance,
        net_kg: null,
        net_kg_exact: null,
        auto_confirmed: false,
        formula: null,
        reason: 'SCALE_TICKET_NEGATIVE_OR_TARE_EXCEEDS_GROSS',
      };
    }
    const derivedNet = Number((gross - tare).toFixed(7));
    const exact = convertRawWeightToKgExact(derivedNet, unit);
    return {
      valid: true,
      status: 'proposed',
      unit,
      gross,
      tare,
      net: derivedNet,
      expected_net: derivedNet,
      discrepancy: 0,
      tolerance_used: tolerance,
      net_kg: exact.normalized_kg,
      net_kg_exact: exact.normalized_kg_exact,
      auto_confirmed: false,
      formula: `gross (${gross}) - tare (${tare}) = derived_net (${derivedNet}) ${unit}`,
      reason: null,
    };
  }

  if (hasNet) {
    const net = input.net!;
    const exact = convertRawWeightToKgExact(net, unit);
    return {
      valid: true,
      status: 'proposed',
      unit,
      gross: input.gross ?? null,
      tare: input.tare ?? null,
      net,
      expected_net: net,
      discrepancy: 0,
      tolerance_used: tolerance,
      net_kg: exact.normalized_kg,
      net_kg_exact: exact.normalized_kg_exact,
      auto_confirmed: false,
      formula: `net (${net}) ${unit}`,
      reason: null,
    };
  }

  return {
    valid: false,
    status: 'needs_review',
    unit,
    gross: input.gross ?? null,
    tare: input.tare ?? null,
    net: input.net ?? null,
    expected_net: null,
    discrepancy: null,
    tolerance_used: tolerance,
    net_kg: null,
    net_kg_exact: null,
    auto_confirmed: false,
    formula: null,
    reason: 'INSUFFICIENT_SCALE_TICKET_WEIGHTS',
  };
}
