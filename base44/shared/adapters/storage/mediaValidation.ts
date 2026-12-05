// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { Buffer } from 'node:buffer';
import { VeriWasteError, type UploadPurpose } from '../../contracts/index.ts';

const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB

export type SupportedMimeType =
  | 'application/pdf'
  | 'image/png'
  | 'image/jpeg'
  | 'video/mp4'
  | 'video/webm'
  | 'audio/webm'
  | 'audio/mp4'
  | 'audio/wav'
  | 'audio/ogg';

export const DEFAULT_MAX_FIELD_MEDIA_DURATION_MS = 180_000;

export const PURPOSE_MAX_BYTES: Record<UploadPurpose, number> = {
  invoice_pdf: 25 * 1024 * 1024,
  contract_pdf: 25 * 1024 * 1024,
  bin_photo: 25 * 1024 * 1024,
  weight_ticket: 25 * 1024 * 1024,
  credit_proof: 25 * 1024 * 1024,
  field_audio: 10 * 1024 * 1024,
  field_clip: 25 * 1024 * 1024,
  scale_photo: 25 * 1024 * 1024,
  field_frame: 25 * 1024 * 1024,
};

export function normalizeClaimedMimeType(claimedMimeType?: string | null): string | null {
  if (!claimedMimeType) return null;
  const base = claimedMimeType.split(';')[0]?.toLowerCase().trim();
  return base && base.length > 0 ? base : null;
}

export function getMaxBytesForPurpose(
  purpose?: UploadPurpose | string | null,
  overrideMaxBytes?: number
): number {
  const purposeCap =
    purpose && purpose in PURPOSE_MAX_BYTES
      ? PURPOSE_MAX_BYTES[purpose as UploadPurpose]
      : DEFAULT_MAX_UPLOAD_BYTES;
  if (overrideMaxBytes !== undefined) {
    return Math.min(overrideMaxBytes, purposeCap);
  }
  return purposeCap;
}

export function validateMediaDurationMs(
  durationMs: number | null | undefined,
  maxDurationMs: number = DEFAULT_MAX_FIELD_MEDIA_DURATION_MS
): number | null {
  if (durationMs === null || durationMs === undefined) {
    return null;
  }
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Invalid field media duration_ms: ${String(durationMs)}`
    );
  }
  if (durationMs > maxDurationMs) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Field media duration ${durationMs}ms exceeds maximum allowed ${maxDurationMs}ms`,
      { duration_ms: durationMs, max_duration_ms: maxDurationMs }
    );
  }
  return Math.trunc(durationMs);
}

export function detectMagicMimeType(
  headerBytes: Uint8Array,
  claimedMimeType?: string | null
): SupportedMimeType | null {
  const claimedBase = normalizeClaimedMimeType(claimedMimeType);

  if (headerBytes.length >= 5) {
    const ascii = Buffer.from(headerBytes.subarray(0, 5)).toString('ascii');
    if (ascii === '%PDF-') {
      return 'application/pdf';
    }
  }
  if (
    headerBytes.length >= 8 &&
    headerBytes[0] === 0x89 &&
    headerBytes[1] === 0x50 &&
    headerBytes[2] === 0x4e &&
    headerBytes[3] === 0x47 &&
    headerBytes[4] === 0x0d &&
    headerBytes[5] === 0x0a &&
    headerBytes[6] === 0x1a &&
    headerBytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    headerBytes.length >= 3 &&
    headerBytes[0] === 0xff &&
    headerBytes[1] === 0xd8 &&
    headerBytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  // ISO Base Media File Format (MP4 / M4A): bytes 4..7 == 'ftyp'
  if (
    headerBytes.length >= 8 &&
    headerBytes[4] === 0x66 &&
    headerBytes[5] === 0x74 &&
    headerBytes[6] === 0x79 &&
    headerBytes[7] === 0x70
  ) {
    const majorBrand =
      headerBytes.length >= 12
        ? Buffer.from(headerBytes.subarray(8, 12)).toString('ascii')
        : '';
    if (majorBrand === 'M4A ' || majorBrand === 'M4B ' || majorBrand === 'M4P ' || majorBrand === 'F4A ') {
      return 'audio/mp4';
    }
    if (claimedBase === 'audio/mp4') {
      return 'audio/mp4';
    }
    return 'video/mp4';
  }
  // EBML (WebM / Matroska): 1A 45 DF A3 + webm/matroska DocType in header
  if (
    headerBytes.length >= 4 &&
    headerBytes[0] === 0x1a &&
    headerBytes[1] === 0x45 &&
    headerBytes[2] === 0xdf &&
    headerBytes[3] === 0xa3
  ) {
    const headerStr = Buffer.from(headerBytes.subarray(0, Math.min(headerBytes.length, 64)))
      .toString('latin1')
      .toLowerCase();
    if (headerStr.includes('webm') || headerStr.includes('matroska')) {
      return claimedBase === 'audio/webm' ? 'audio/webm' : 'video/webm';
    }
  }
  // WAV: RIFF....WAVE
  if (
    headerBytes.length >= 12 &&
    Buffer.from(headerBytes.subarray(0, 4)).toString('ascii') === 'RIFF' &&
    Buffer.from(headerBytes.subarray(8, 12)).toString('ascii') === 'WAVE'
  ) {
    return 'audio/wav';
  }
  // OGG: OggS
  if (
    headerBytes.length >= 4 &&
    Buffer.from(headerBytes.subarray(0, 4)).toString('ascii') === 'OggS'
  ) {
    return 'audio/ogg';
  }
  return null;
}

export function verifyUploadIntegrity(params: {
  readonly actualByteSize: number;
  readonly actualSha256: string;
  readonly expectedByteSize?: number;
  readonly expectedSha256?: string;
}): void {
  if (
    params.expectedByteSize !== undefined &&
    params.actualByteSize !== params.expectedByteSize
  ) {
    throw new VeriWasteError(
      'VW_UPLOAD_INTEGRITY_ERROR',
      `Upload byte size mismatch: expected ${params.expectedByteSize}, got ${params.actualByteSize}`,
      {
        expected_byte_size: params.expectedByteSize,
        actual_byte_size: params.actualByteSize,
      }
    );
  }
  if (
    params.expectedSha256 !== undefined &&
    params.actualSha256.toLowerCase() !== params.expectedSha256.toLowerCase()
  ) {
    throw new VeriWasteError(
      'VW_UPLOAD_INTEGRITY_ERROR',
      'Upload SHA-256 checksum mismatch',
      {
        expected_sha256: params.expectedSha256.toLowerCase(),
        actual_sha256: params.actualSha256.toLowerCase(),
      }
    );
  }
}

export function normalizeOrgId(orgId: string): string {
  if (typeof orgId !== 'string') {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid orgId for object storage');
  }
  const trimmed = orgId.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    !/^[a-zA-Z0-9_-]+$/.test(trimmed)
  ) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid orgId for object storage');
  }
  return trimmed;
}

export const MIME_TO_EXTENSION: Record<SupportedMimeType, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
};

export function isMimeCompatible(claimedBase: string, detected: SupportedMimeType): boolean {
  if (claimedBase === detected) return true;
  if (detected === 'image/jpeg' && claimedBase === 'image/jpg') return true;
  if (
    (detected === 'video/mp4' || detected === 'audio/mp4') &&
    (claimedBase === 'video/mp4' || claimedBase === 'audio/mp4')
  ) {
    return true;
  }
  if (
    (detected === 'video/webm' || detected === 'audio/webm') &&
    (claimedBase === 'video/webm' || claimedBase === 'audio/webm')
  ) {
    return true;
  }
  return false;
}
