// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import type { FieldObservationStatus, WeightUnit } from '../../contracts/index.ts';
import { convertRawWeightToKgExact, normalizeWeightUnitToken } from './scale.ts';

export interface VoiceReadingParsed {
  readonly value: number | null;
  readonly unit: WeightUnit | null;
  readonly normalized_kg: number | null;
  readonly normalized_kg_exact: string | null;
  readonly raw_phrase: string | null;
}

export interface DocumentReadingInput {
  readonly value: number;
  readonly unit: WeightUnit | string;
  readonly source_ref?: Record<string, unknown>;
}

export interface ReconcileVoiceAndDocumentInput {
  readonly voice_transcript: string;
  readonly document_reading?: DocumentReadingInput | null;
  readonly voice_source_ref?: Record<string, unknown>;
  readonly tolerance_kg?: number;
}

export interface VoiceAndDocumentReconciliationResult {
  readonly status: Extract<FieldObservationStatus, 'proposed' | 'needs_review' | 'contradictory'>;
  readonly requires_human_review: true;
  readonly auto_confirmed: false;
  readonly voice_reading: VoiceReadingParsed;
  readonly document_reading: {
    readonly value: number;
    readonly unit: WeightUnit | null;
    readonly normalized_kg: number | null;
    readonly normalized_kg_exact: string | null;
    readonly source_ref: Record<string, unknown>;
  } | null;
  readonly declared_destination: string | null;
  readonly destination_status: 'pending_destination' | null;
  readonly destination_verified: false;
  readonly contradiction_details: {
    readonly reason: string;
    readonly voice_source: {
      readonly transcript: string;
      readonly value: number | null;
      readonly unit: WeightUnit | null;
      readonly normalized_kg: number | null;
      readonly ref: Record<string, unknown>;
    };
    readonly document_source: {
      readonly value: number;
      readonly unit: WeightUnit | null;
      readonly normalized_kg: number | null;
      readonly ref: Record<string, unknown>;
    } | null;
  } | null;
}

const WORD_NUMBER_MAP: Record<string, number> = {
  // English
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  thousand: 1000,
  // Spanish
  cero: 0,
  uno: 1,
  un: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  'dieciséis': 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiuno: 21,
  veintidos: 22,
  'veintidós': 22,
  veintitres: 23,
  'veintitrés': 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  'veintiséis': 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
  cien: 100,
  ciento: 100,
  doscientos: 200,
  doscientas: 200,
  trescientos: 300,
  trescientas: 300,
  cuatrocientos: 400,
  cuatrocientas: 400,
  quinientos: 500,
  quinientas: 500,
  seiscientos: 600,
  seiscientas: 600,
  setecientos: 700,
  setecientas: 700,
  ochocientos: 800,
  ochocientas: 800,
  novecientos: 900,
  novecientas: 900,
  mil: 1000,
};

function parseSpokenNumberBeforeIndex(tokens: readonly string[]): number | null {
  let total = 0;
  let current = 0;
  let foundAny = false;

  for (const rawTok of tokens) {
    const tok = rawTok.toLowerCase();
    if (tok === 'and' || tok === 'y') continue;
    const val = WORD_NUMBER_MAP[tok];
    if (val === undefined) {
      if (foundAny) break;
      continue;
    }
    foundAny = true;
    if (val === 100) {
      current = (current === 0 ? 1 : current) * 100;
    } else if (val === 1000) {
      current = (current === 0 ? 1 : current) * 1000;
      total += current;
      current = 0;
    } else {
      current += val;
    }
  }

  if (!foundAny) return null;
  return total + current;
}

export function extractSpokenWeightFromTranscript(transcript: string): VoiceReadingParsed {
  const cleaned = transcript.trim();
  if (!cleaned) {
    return {
      value: null,
      unit: null,
      normalized_kg: null,
      normalized_kg_exact: null,
      raw_phrase: null,
    };
  }

  // 1. Numeric digits WITH explicit weight unit (e.g. "260 kg", "260 lb", "260 kilos")
  // Note: avoid misparsing street/saint abbreviations like "500 St Jude Way" as short_ton.
  const digitWithUnitRegex =
    /\b(\d[\d,]*(?:\.\d+)?)\s*(short[\s_-]?tons?|metric[\s_-]?tons?|kilograms?|kilogramos?|pounds?|libras?|tonnes?|tons?|kilos?|lbs?|kg|lb|mt|tn|st|t)\b/gi;
  for (const m of cleaned.matchAll(digitWithUnitRegex)) {
    const rawUnitTok = m[2]!;
    const afterMatch = cleaned.slice((m.index ?? 0) + m[0].length);
    if (
      /^(?:st|t)$/i.test(rawUnitTok) &&
      (/^\s*[A-Z]/.test(afterMatch) ||
        /^\s*(?:way|ave|avenue|rd|road|blvd|dr|drive|ln|lane|ct|pl|pkwy|street)\b/i.test(afterMatch))
    ) {
      continue;
    }
    if (/^St$/i.test(rawUnitTok) && rawUnitTok[0] === 'S') {
      // Capitalized "St" after a number is typically "Street" / "Saint" unless explicitly "short ton"
      continue;
    }

    const value = Number(m[1]!.replace(/,/g, ''));
    const unit = normalizeWeightUnitToken(rawUnitTok);
    if (Number.isFinite(value) && unit) {
      const exact = convertRawWeightToKgExact(value, unit);
      return {
        value,
        unit,
        normalized_kg: exact.normalized_kg,
        normalized_kg_exact: exact.normalized_kg_exact,
        raw_phrase: m[0],
      };
    }
  }

  // 2. Spoken English/Spanish number words + unit (e.g. "doscientos sesenta kilos", "two hundred sixty pounds")
  const unitTokenRegex =
    /\b(short[\s_-]?tons?|metric[\s_-]?tons?|kilograms?|kilogramos?|pounds?|libras?|tonnes?|tons?|kilos?|lbs?|kg|lb)\b/i;
  const unitMatch = unitTokenRegex.exec(cleaned);
  const tokens = cleaned
    .slice(0, unitMatch ? unitMatch.index : cleaned.length)
    .split(/[\s,.;:!?¿¡"«»()]+/)
    .filter(Boolean);

  // Scan trailing number-word span right before unit (or entire token list if no unit)
  const numTokens: string[] = [];
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const t = tokens[i]!.toLowerCase();
    if (WORD_NUMBER_MAP[t] !== undefined || ((t === 'and' || t === 'y') && numTokens.length > 0)) {
      numTokens.unshift(tokens[i]!);
    } else if (numTokens.length > 0) {
      break;
    }
  }

  const spokenVal = parseSpokenNumberBeforeIndex(numTokens);
  const unit = unitMatch ? normalizeWeightUnitToken(unitMatch[1]) : null;
  if (spokenVal !== null) {
    if (unit) {
      const exact = convertRawWeightToKgExact(spokenVal, unit);
      return {
        value: spokenVal,
        unit,
        normalized_kg: exact.normalized_kg,
        normalized_kg_exact: exact.normalized_kg_exact,
        raw_phrase: `${numTokens.join(' ')} ${unitMatch![0]}`.trim(),
      };
    }
    return {
      value: spokenVal,
      unit: null,
      normalized_kg: null,
      normalized_kg_exact: null,
      raw_phrase: numTokens.join(' '),
    };
  }

  // 3. Fallback: bare numeric digits without a unit (ignoring destination clause if present)
  const dest = extractDeclaredDestinationFromVoice(cleaned);
  const withoutDest = dest ? cleaned.replace(dest, ' ') : cleaned;
  const bareDigitMatch = /\b(\d[\d,]*(?:\.\d+)?)\b/.exec(withoutDest);
  if (bareDigitMatch) {
    const value = Number(bareDigitMatch[1]!.replace(/,/g, ''));
    if (Number.isFinite(value)) {
      return {
        value,
        unit: null,
        normalized_kg: null,
        normalized_kg_exact: null,
        raw_phrase: bareDigitMatch[0],
      };
    }
  }

  return {
    value: null,
    unit,
    normalized_kg: null,
    normalized_kg_exact: null,
    raw_phrase: null,
  };
}

export function extractDeclaredDestinationFromVoice(transcript: string): string | null {
  const patterns = [
    /\b(?:destination|declared\s+destination|going\s+to|deliver(?:ed|ing)?\s+to|hauled\s+to|sent\s+to)\s*(?::|is)?\s*([A-Za-z0-9][A-Za-z0-9\s\-&/]{2,60}?)(?=[.,;\n]|$)/i,
    /\b(?:destino|hacia|enviado\s+a|llevado\s+a)\s*(?::|es)?\s*([A-Za-z0-9ÁÉÍÓÚáéíóúÑñ][A-Za-z0-9ÁÉÍÓÚáéíóúÑñ\s\-&/]{2,60}?)(?=[.,;\n]|$)/i,
  ];
  for (const pat of patterns) {
    const m = pat.exec(transcript);
    if (m?.[1]) {
      const dest = m[1].trim();
      if (dest.length > 0) return dest;
    }
  }
  return null;
}

export function reconcileVoiceAndDocument(
  input: ReconcileVoiceAndDocumentInput
): VoiceAndDocumentReconciliationResult {
  const voiceParsed = extractSpokenWeightFromTranscript(input.voice_transcript);
  const declaredDestination = extractDeclaredDestinationFromVoice(input.voice_transcript);
  const toleranceKg = input.tolerance_kg ?? 0.5;

  let docNormalized: VoiceAndDocumentReconciliationResult['document_reading'] = null;
  if (input.document_reading) {
    const docUnit = normalizeWeightUnitToken(input.document_reading.unit);
    const exact = docUnit
      ? convertRawWeightToKgExact(input.document_reading.value, docUnit)
      : null;
    docNormalized = {
      value: input.document_reading.value,
      unit: docUnit,
      normalized_kg: exact?.normalized_kg ?? null,
      normalized_kg_exact: exact?.normalized_kg_exact ?? null,
      source_ref: input.document_reading.source_ref ?? {},
    };
  }

  const voiceSourceSummary = {
    transcript: input.voice_transcript,
    value: voiceParsed.value,
    unit: voiceParsed.unit,
    normalized_kg: voiceParsed.normalized_kg,
    ref: input.voice_source_ref ?? {},
  };

  const docSourceSummary = docNormalized
    ? {
        value: docNormalized.value,
        unit: docNormalized.unit,
        normalized_kg: docNormalized.normalized_kg,
        ref: docNormalized.source_ref,
      }
    : null;

  // Check for voice vs document contradiction (VW-CAM-02, CAM-07)
  // Compare normalized mass in kg within tolerance when both units are known,
  // so equivalent mass across compatible units (e.g. 1000 lb vs 453.592 kg) is accepted.
  if (voiceParsed.value !== null && docNormalized !== null) {
    let hasContradiction = false;
    let contradictionReason = 'VOICE_DOCUMENT_WEIGHT_CONTRADICTION';

    if (voiceParsed.normalized_kg !== null && docNormalized.normalized_kg !== null) {
      const effectiveToleranceKg =
        input.tolerance_kg !== undefined
          ? input.tolerance_kg
          : Math.max(0.5, docNormalized.normalized_kg * 0.001);
      if (Math.abs(voiceParsed.normalized_kg - docNormalized.normalized_kg) > effectiveToleranceKg) {
        hasContradiction = true;
        contradictionReason =
          voiceParsed.unit !== docNormalized.unit
            ? 'VOICE_DOCUMENT_UNIT_AND_MASS_CONTRADICTION'
            : 'VOICE_DOCUMENT_WEIGHT_CONTRADICTION';
      }
    } else if (Math.abs(voiceParsed.value - docNormalized.value) > 0.01) {
      hasContradiction = true;
    }

    if (hasContradiction) {
      return {
        status: 'contradictory',
        requires_human_review: true,
        auto_confirmed: false,
        voice_reading: voiceParsed,
        document_reading: docNormalized,
        declared_destination: declaredDestination,
        destination_status: declaredDestination ? 'pending_destination' : null,
        destination_verified: false,
        contradiction_details: {
          reason: contradictionReason,
          voice_source: voiceSourceSummary,
          document_source: docSourceSummary,
        },
      };
    }
  }

  // Missing unit in voice without corroborating doc -> needs_review
  if (
    (voiceParsed.value !== null && voiceParsed.unit === null && docNormalized === null) ||
    (voiceParsed.value === null && docNormalized === null)
  ) {
    return {
      status: 'needs_review',
      requires_human_review: true,
      auto_confirmed: false,
      voice_reading: voiceParsed,
      document_reading: docNormalized,
      declared_destination: declaredDestination,
      destination_status: declaredDestination ? 'pending_destination' : null,
      destination_verified: false,
      contradiction_details: null,
    };
  }

  return {
    status: 'proposed',
    requires_human_review: true,
    auto_confirmed: false,
    voice_reading: voiceParsed,
    document_reading: docNormalized,
    declared_destination: declaredDestination,
    destination_status: declaredDestination ? 'pending_destination' : null,
    destination_verified: false,
    contradiction_details: null,
  };
}
