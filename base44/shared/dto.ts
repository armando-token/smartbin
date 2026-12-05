// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

export interface Base44RecordLike {
  readonly id?: string;
  readonly vw_id?: string;
  readonly created_date?: string;
  readonly updated_date?: string;
  readonly created_by?: string;
  readonly created_by_id?: string;
  readonly is_sample?: boolean;
}

export function toDtoId(record: Base44RecordLike): string {
  return record.vw_id ?? record.id ?? '';
}

export function stripBase44Meta<T extends Base44RecordLike>(
  record: T
): Omit<T, 'created_date' | 'updated_date' | 'created_by' | 'created_by_id' | 'is_sample'> {
  const {
    created_date: _cd,
    updated_date: _ud,
    created_by: _cb,
    created_by_id: _cbi,
    is_sample: _is,
    ...rest
  } = record;
  return rest;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayLocalDate(timezone = 'America/Los_Angeles', date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export async function sha256HexAsync(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
