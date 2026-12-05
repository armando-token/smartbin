// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  VeriWasteError,
  type CalculationManifest,
  type CalculationStep,
} from '../contracts/index.ts';

export function assertSafeMinor(value: number, label = 'amount_minor'): number {
  if (!Number.isSafeInteger(value)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `${label} must be a safe integer in minor cents; got ${String(value)}`
    );
  }
  return value;
}

export function toBigIntMinor(value: number, label = 'amount_minor'): bigint {
  assertSafeMinor(value, label);
  return BigInt(value);
}

export function fromBigIntMinor(value: bigint, label = 'amount_minor'): number {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const min = BigInt(Number.MIN_SAFE_INTEGER);
  if (value > max || value < min) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `${label} overflows safe integer range: ${value.toString()}`
    );
  }
  return Number(value);
}

export function addMinor(a: number, b: number): number {
  return fromBigIntMinor(toBigIntMinor(a, 'a') + toBigIntMinor(b, 'b'), 'sum');
}

export function subMinor(a: number, b: number): number {
  return fromBigIntMinor(toBigIntMinor(a, 'a') - toBigIntMinor(b, 'b'), 'difference');
}

export function sumMinor(values: readonly number[]): number {
  let acc = 0n;
  for (let i = 0; i < values.length; i += 1) {
    acc += toBigIntMinor(values[i]!, `values[${i}]`);
  }
  return fromBigIntMinor(acc, 'sumMinor');
}

export interface ExactRational {
  readonly num: bigint;
  readonly den: bigint;
}

function absBigInt(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = absBigInt(a);
  let y = absBigInt(b);
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function rational(num: bigint | number, den: bigint | number = 1n): ExactRational {
  if (typeof num === 'number' && !Number.isFinite(num)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Non-finite numerator cannot convert to ExactRational: ${String(num)}`
    );
  }
  if (typeof den === 'number' && !Number.isFinite(den)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Non-finite denominator cannot convert to ExactRational: ${String(den)}`
    );
  }

  const numIsNonInt = typeof num === 'number' && !Number.isInteger(num);
  const denIsNonInt = typeof den === 'number' && !Number.isInteger(den);

  if (numIsNonInt || denIsNonInt) {
    const numR: ExactRational =
      typeof num === 'bigint' ? { num, den: 1n } : rationalFromNumber(num);
    const denR: ExactRational =
      typeof den === 'bigint' ? { num: den, den: 1n } : rationalFromNumber(den);
    return divRational(numR, denR);
  }

  const n = typeof num === 'bigint' ? num : BigInt(num);
  const d = typeof den === 'bigint' ? den : BigInt(den);
  if (d === 0n) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Division by zero in ExactRational');
  }
  if (n === 0n) {
    return { num: 0n, den: 1n };
  }
  const sign = d < 0n ? -1n : 1n;
  const sn = n * sign;
  const sd = d * sign;
  const g = gcdBigInt(sn, sd);
  return { num: sn / g, den: sd / g };
}

export function rationalFromDecimalString(raw: string): ExactRational {
  const trimmed = raw.trim();
  const match = /^([+-])?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(trimmed);
  if (!match) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Invalid decimal string for ExactRational: "${raw}"`
    );
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const intPart = match[2]!;
  const fracPart = match[3] ?? '';
  const expPart = match[4] ? parseInt(match[4], 10) : 0;

  const digits = BigInt(intPart + fracPart);
  const netExp = expPart - fracPart.length;
  if (netExp >= 0) {
    return rational(sign * digits * (10n ** BigInt(netExp)), 1n);
  }
  return rational(sign * digits, 10n ** BigInt(-netExp));
}

export function rationalFromNumber(value: number): ExactRational {
  if (!Number.isFinite(value)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Non-finite number cannot convert to ExactRational: ${String(value)}`
    );
  }
  if (Object.is(value, -0) || value === 0) {
    return { num: 0n, den: 1n };
  }
  return rationalFromDecimalString(value.toString());
}

export function addRational(a: ExactRational, b: ExactRational): ExactRational {
  return rational(a.num * b.den + b.num * a.den, a.den * b.den);
}

export function subRational(a: ExactRational, b: ExactRational): ExactRational {
  return rational(a.num * b.den - b.num * a.den, a.den * b.den);
}

export function mulRational(a: ExactRational, b: ExactRational): ExactRational {
  return rational(a.num * b.num, a.den * b.den);
}

export function divRational(a: ExactRational, b: ExactRational): ExactRational {
  if (b.num === 0n) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Division by zero in ExactRational');
  }
  return rational(a.num * b.den, a.den * b.num);
}

export function compareRational(a: ExactRational, b: ExactRational): -1 | 0 | 1 {
  const diff = a.num * b.den - b.num * a.den;
  if (diff < 0n) return -1;
  if (diff > 0n) return 1;
  return 0;
}

export function clampRational(
  value: ExactRational,
  min: ExactRational,
  max: ExactRational
): ExactRational {
  if (compareRational(value, min) < 0) return min;
  if (compareRational(value, max) > 0) return max;
  return value;
}

/**
 * Commercial HALF_UP rounding (rounds half away from zero):
 *  2.5 -> 3, 2.49 -> 2, -2.5 -> -3
 */
export function roundHalfUp(value: ExactRational): bigint {
  if (value.num === 0n) {
    return 0n;
  }
  const sign = value.num < 0n ? -1n : 1n;
  const absNum = absBigInt(value.num);
  const rounded = (2n * absNum + value.den) / (2n * value.den);
  return sign * rounded;
}

export function roundHalfUpToNumber(value: ExactRational): number {
  return fromBigIntMinor(roundHalfUp(value), 'rounded_value');
}

export function roundRationalToFixed(value: ExactRational, decimals: number): number {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 15) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `decimals must be an integer between 0 and 15; got ${String(decimals)}`
    );
  }
  const scale = 10n ** BigInt(decimals);
  const scaled = roundHalfUp(mulRational(value, rational(scale, 1n)));
  return Number(scaled) / Number(scale);
}

export function roundRationalToDecimalString(value: ExactRational, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 15) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `decimals must be an integer between 0 and 15; got ${String(decimals)}`
    );
  }
  const scale = 10n ** BigInt(decimals);
  const scaled = roundHalfUp(mulRational(value, rational(scale, 1n)));
  if (decimals === 0) {
    return scaled.toString();
  }
  const sign = scaled < 0n ? '-' : '';
  const absStr = (scaled < 0n ? -scaled : scaled).toString().padStart(decimals + 1, '0');
  const intPart = absStr.slice(0, absStr.length - decimals);
  const fracPart = absStr.slice(absStr.length - decimals);
  return `${sign}${intPart}.${fracPart}`;
}

export function rationalToNumber(value: ExactRational): number {
  // High-precision decimal conversion via 12 decimal places
  const scale = 1_000_000_000_000n;
  const scaled = roundHalfUp(mulRational(value, rational(scale, 1n)));
  return Number(scaled) / 1_000_000_000_000;
}

export function multiplyMinorByRateHalfUp(
  baseMinor: number,
  rate: ExactRational
): number {
  const base = toBigIntMinor(baseMinor, 'baseMinor');
  const product = mulRational(rational(base, 1n), rate);
  return fromBigIntMinor(roundHalfUp(product), 'multiplyMinorByRateHalfUp');
}

export function multiplyMinorByDecimalRateHalfUp(
  baseMinor: number,
  rate: number | string | ExactRational
): number {
  const r =
    typeof rate === 'number'
      ? rationalFromNumber(rate)
      : typeof rate === 'string'
        ? rationalFromDecimalString(rate)
        : rate;
  return multiplyMinorByRateHalfUp(baseMinor, r);
}

export function dollarsToMinorCents(dollars: number | string): number {
  const r =
    typeof dollars === 'string'
      ? rationalFromDecimalString(dollars)
      : rationalFromNumber(dollars);
  return fromBigIntMinor(roundHalfUp(mulRational(r, rational(100n, 1n))), 'dollarsToMinorCents');
}

export function minorCentsToDollarString(minor: number): string {
  assertSafeMinor(minor, 'minor');
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  return `${sign}$${whole.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`;
}

export class CalculationManifestBuilder {
  private readonly steps: CalculationStep[] = [];
  private readonly rulesetVersion: string;
  private readonly currency: string;

  constructor(rulesetVersion: string, currency = 'USD') {
    this.rulesetVersion = rulesetVersion;
    this.currency = currency;
  }

  public addStep(
    label: string,
    formula: string,
    inputs: Record<string, string | number | boolean | null>,
    outputValue: string | number | boolean | null,
    unit?: string
  ): CalculationStep {
    const step: CalculationStep = {
      step_index: this.steps.length,
      label,
      formula,
      inputs,
      output_value: outputValue,
      ...(unit !== undefined ? { unit } : {}),
    };
    this.steps.push(step);
    return step;
  }

  public getSteps(): readonly CalculationStep[] {
    return this.steps;
  }

  public build(computedAt?: string): CalculationManifest {
    return {
      ruleset_version: this.rulesetVersion,
      rounding_mode: 'HALF_UP',
      currency: this.currency,
      ...(computedAt !== undefined ? { computed_at: computedAt } : {}),
      step_log: [...this.steps],
    };
  }
}
