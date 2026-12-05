import { minorCentsToDollarString } from '@veriwaste/domain';

export function formatUsdMinor(minor: number | null | undefined): string {
  if (minor === null || minor === undefined || !Number.isFinite(minor)) {
    return '—';
  }
  return minorCentsToDollarString(minor);
}

export function formatUsdNumber(amount: number | null | undefined, decimals = 4): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return '—';
  }
  return `$${amount.toFixed(decimals)}`;
}

export function formatUnitValue(
  value: number | null | undefined,
  unit: string,
  decimals = 2
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return `— ${unit}`;
  }
  const formatted = Number.isInteger(value) ? value.toLocaleString('en-US') : value.toFixed(decimals);
  return `${formatted} ${unit}`;
}

export function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function createClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC-4122 v4 generator
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
