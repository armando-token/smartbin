import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { join, normalize, relative, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { VeriWasteError, type UploadPurpose } from '@veriwaste/contracts';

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

export interface IngestStreamParams {
  readonly orgId: string;
  readonly objectId?: string;
  readonly filename: string;
  readonly claimedMimeType?: string | null;
  readonly purpose?: UploadPurpose | string;
  readonly durationMs?: number | null;
  readonly maxDurationMs?: number;
  readonly expectedByteSize?: number;
  readonly expectedSha256?: string;
  readonly stream: AsyncIterable<Uint8Array> | Readable;
  readonly maxBytes?: number;
}

export interface IngestedObjectResult {
  readonly object_id: string;
  readonly org_id: string;
  readonly filename: string;
  readonly mime_type: SupportedMimeType;
  readonly byte_size: number;
  readonly sha256: string;
  readonly duration_ms: number | null;
  readonly storage_rel_path: string;
  readonly absolute_path: string;
}

export interface UploadGrantClaims {
  readonly grant_id: string;
  readonly org_id: string;
  readonly site_id: string;
  readonly user_id: string;
  readonly object_id: string;
  readonly purpose: UploadPurpose;
  readonly filename: string;
  readonly mime_type: string;
  readonly expected_byte_size: number;
  readonly expected_sha256: string;
  readonly duration_ms: number | null;
  readonly session_id: string | null;
  readonly exp: number; // unix epoch seconds
}

export interface SignedUploadGrantResult {
  readonly token: string;
  readonly expires_at: string;
  readonly claims: UploadGrantClaims;
}

export function createSignedUploadGrant(params: {
  readonly grantId?: string;
  readonly orgId: string;
  readonly siteId: string;
  readonly userId: string;
  readonly objectId?: string;
  readonly purpose: UploadPurpose;
  readonly filename: string;
  readonly mimeType: string;
  readonly expectedByteSize: number;
  readonly expectedSha256: string;
  readonly durationMs?: number | null;
  readonly maxDurationMs?: number;
  readonly sessionId?: string | null;
  readonly ttlSeconds: number;
  readonly secret: string;
  readonly nowEpochSeconds?: number;
}): SignedUploadGrantResult {
  const maxBytes = getMaxBytesForPurpose(params.purpose);
  if (!Number.isInteger(params.expectedByteSize) || params.expectedByteSize <= 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      'expected_byte_size must be a positive integer'
    );
  }
  if (params.expectedByteSize > maxBytes) {
    throw new VeriWasteError(
      'VW_PAYLOAD_TOO_LARGE',
      `Declared upload size ${params.expectedByteSize} exceeds limit ${maxBytes} for purpose ${params.purpose}`,
      { max_bytes: maxBytes, declared_bytes: params.expectedByteSize }
    );
  }
  const normalizedDuration = validateMediaDurationMs(
    params.durationMs,
    params.maxDurationMs ?? DEFAULT_MAX_FIELD_MEDIA_DURATION_MS
  );
  if (!/^[a-f0-9]{64}$/i.test(params.expectedSha256)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      'expected_sha256 must be a 64-character hex digest'
    );
  }

  const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const exp = now + params.ttlSeconds;
  const claims: UploadGrantClaims = {
    grant_id: params.grantId ?? randomUUID(),
    org_id: params.orgId,
    site_id: params.siteId,
    user_id: params.userId,
    object_id: params.objectId ?? randomUUID(),
    purpose: params.purpose,
    filename: params.filename,
    mime_type: params.mimeType,
    expected_byte_size: params.expectedByteSize,
    expected_sha256: params.expectedSha256.toLowerCase(),
    duration_ms: normalizedDuration,
    session_id: params.sessionId ?? null,
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sigB64 = createHmac('sha256', params.secret).update(payloadB64).digest('base64url');

  return {
    token: `${payloadB64}.${sigB64}`,
    expires_at: new Date(exp * 1000).toISOString(),
    claims,
  };
}

export function verifySignedUploadGrant(
  token: string,
  secret: string,
  expected?: {
    readonly orgId?: string;
    readonly siteId?: string;
    readonly userId?: string;
    readonly objectId?: string;
    readonly purpose?: UploadPurpose;
    readonly nowEpochSeconds?: number;
  }
): UploadGrantClaims {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new VeriWasteError('VW_UPLOAD_INTEGRITY_ERROR', 'Malformed upload grant token');
  }
  const [payloadB64, sigB64] = parts as [string, string];
  const expectedSig = createHmac('sha256', secret).update(payloadB64).digest();
  const actualSig = Buffer.from(sigB64, 'base64url');
  if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
    throw new VeriWasteError('VW_UPLOAD_INTEGRITY_ERROR', 'Invalid upload grant signature');
  }

  let claims: UploadGrantClaims;
  try {
    claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as UploadGrantClaims;
  } catch {
    throw new VeriWasteError('VW_UPLOAD_INTEGRITY_ERROR', 'Corrupt upload grant payload');
  }

  const now = expected?.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < now) {
    throw new VeriWasteError('VW_UPLOAD_TOKEN_EXPIRED', 'Upload grant token expired');
  }
  if (expected?.orgId && claims.org_id !== expected.orgId) {
    throw new VeriWasteError('VW_FORBIDDEN', 'Upload grant org mismatch');
  }
  if (expected?.siteId && claims.site_id !== expected.siteId) {
    throw new VeriWasteError('VW_FORBIDDEN', 'Upload grant site mismatch');
  }
  if (expected?.userId && claims.user_id !== expected.userId) {
    throw new VeriWasteError('VW_FORBIDDEN', 'Upload grant user mismatch');
  }
  if (expected?.objectId && claims.object_id !== expected.objectId) {
    throw new VeriWasteError('VW_FORBIDDEN', 'Upload grant object mismatch');
  }
  if (expected?.purpose && claims.purpose !== expected.purpose) {
    throw new VeriWasteError('VW_FORBIDDEN', 'Upload grant purpose mismatch');
  }
  return claims;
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

export interface DownloadTokenClaims {
  readonly user_id: string;
  readonly org_id: string;
  readonly object_id: string;
  readonly purpose: string;
  readonly exp: number; // unix epoch seconds
}

export interface PurgeReceipt {
  readonly org_id: string;
  readonly purged_at: string;
  readonly deleted_count: number;
  readonly deleted_object_ids: readonly string[];
  readonly skipped_retained_count: number;
  readonly receipt_sha256: string;
}

export interface RetentionObjectRecord {
  readonly id: string;
  readonly org_id: string;
  readonly storage_rel_path: string;
  readonly sanitized_rel_path: string | null;
  readonly created_at: string; // ISO UTC
  readonly retention_until?: string | null; // YYYY-MM-DD
}

const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB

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

const MIME_TO_EXTENSION: Record<SupportedMimeType, string> = {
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

function isMimeCompatible(claimedBase: string, detected: SupportedMimeType): boolean {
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

export class LocalObjectStore {
  public readonly rootDir: string;
  public readonly stagingDir: string;
  public readonly originalsDir: string;
  public readonly sanitizedDir: string;
  public readonly exportsDir: string;
  public readonly backupsDir: string;

  constructor(objectRoot: string) {
    this.rootDir = resolve(objectRoot);
    this.stagingDir = join(this.rootDir, 'staging');
    this.originalsDir = join(this.rootDir, 'originals');
    this.sanitizedDir = join(this.rootDir, 'sanitized');
    this.exportsDir = join(this.rootDir, 'exports');
    this.backupsDir = join(this.rootDir, 'backups');
    this.ensureDirectories();
  }

  public ensureDirectories(): void {
    for (const dir of [
      this.rootDir,
      this.stagingDir,
      this.originalsDir,
      this.sanitizedDir,
      this.exportsDir,
      this.backupsDir,
    ]) {
      mkdirSync(dir, { recursive: true });
    }
  }

  public resolveSafePath(relPath: string): string {
    const normalized = normalize(relPath).replace(/^([/\\])+/, '');
    const resolved = resolve(this.rootDir, normalized);
    const rel = relative(this.rootDir, resolved);
    if (rel.startsWith('..') || rel === '' || rel.includes(`..${sep}`)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Invalid object store path traversal');
    }
    return resolved;
  }

  public createSignedUploadGrant(params: Parameters<typeof createSignedUploadGrant>[0]): SignedUploadGrantResult {
    return createSignedUploadGrant(params);
  }

  public verifySignedUploadGrant(
    token: string,
    secret: string,
    expected?: Parameters<typeof verifySignedUploadGrant>[2]
  ): UploadGrantClaims {
    return verifySignedUploadGrant(token, secret, expected);
  }

  public async ingestStream(params: IngestStreamParams): Promise<IngestedObjectResult> {
    this.ensureDirectories();
    const maxBytes = getMaxBytesForPurpose(params.purpose, params.maxBytes);
    const normalizedDuration = validateMediaDurationMs(
      params.durationMs,
      params.maxDurationMs ?? DEFAULT_MAX_FIELD_MEDIA_DURATION_MS
    );
    const objectId = params.objectId ?? randomUUID();
    const safeOrg = normalizeOrgId(params.orgId);

    const tempPath = join(this.stagingDir, `${randomUUID()}.part`);
    const hash = createHash('sha256');
    const headerChunks: Buffer[] = [];
    let headerCollected = 0;
    let totalBytes = 0;

    const ws = createWriteStream(tempPath, { flags: 'wx' });

    const cleanupStaging = async () => {
      await new Promise<void>((res) => {
        if (ws.closed) {
          res();
          return;
        }
        ws.once('close', () => res());
        ws.once('error', () => res());
        ws.destroy();
      });
      if (existsSync(tempPath)) {
        try {
          unlinkSync(tempPath);
        } catch {
          // ignore
        }
      }
    };

    try {
      for await (const rawChunk of params.stream) {
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        if (chunk.length === 0) continue;

        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          await cleanupStaging();
          throw new VeriWasteError(
            'VW_PAYLOAD_TOO_LARGE',
            `Upload exceeds maximum size of ${maxBytes} bytes`,
            { max_bytes: maxBytes, received_bytes: totalBytes }
          );
        }

        if (headerCollected < 64) {
          const needed = 64 - headerCollected;
          const slice = chunk.subarray(0, needed);
          headerChunks.push(slice);
          headerCollected += slice.length;
        }

        hash.update(chunk);

        await new Promise<void>((resolveWrite, rejectWrite) => {
          const ok = ws.write(chunk, (err) => {
            if (err) rejectWrite(err);
          });
          if (ok) {
            resolveWrite();
          } else {
            ws.once('drain', resolveWrite);
          }
        });
      }

      await new Promise<void>((resolveEnd, rejectEnd) => {
        ws.end((err?: Error | null) => {
          if (err) rejectEnd(err);
          else resolveEnd();
        });
      });

      const headerBuf = Buffer.concat(headerChunks);
      const detectedMime = detectMagicMimeType(headerBuf, params.claimedMimeType);
      if (!detectedMime) {
        await cleanupStaging();
        throw new VeriWasteError(
          'VW_UNSUPPORTED_MEDIA_TYPE',
          'Unsupported or unrecognized file magic bytes (allowed: PDF, PNG, JPEG, MP4, WebM, WAV, OGG)'
        );
      }

      const normalizedClaim = normalizeClaimedMimeType(params.claimedMimeType);
      if (normalizedClaim && !isMimeCompatible(normalizedClaim, detectedMime)) {
        await cleanupStaging();
        throw new VeriWasteError(
          'VW_UNSUPPORTED_MEDIA_TYPE',
          `MIME mismatch: claimed "${params.claimedMimeType}" but magic bytes indicate "${detectedMime}"`
        );
      }

      const sha256 = hash.digest('hex');

      verifyUploadIntegrity({
        actualByteSize: totalBytes,
        actualSha256: sha256,
        expectedByteSize: params.expectedByteSize,
        expectedSha256: params.expectedSha256,
      });

      const ext = MIME_TO_EXTENSION[detectedMime];
      const orgDir = join(this.originalsDir, safeOrg);
      mkdirSync(orgDir, { recursive: true });

      const relPath = join('originals', safeOrg, `${sha256}_${objectId}.${ext}`);
      const finalPath = join(this.rootDir, relPath);

      // Atomic rename within same $OBJECT_ROOT volume
      renameSync(tempPath, finalPath);

      return {
        object_id: objectId,
        org_id: params.orgId,
        filename: params.filename,
        mime_type: detectedMime,
        byte_size: totalBytes,
        sha256,
        duration_ms: normalizedDuration,
        storage_rel_path: relPath,
        absolute_path: finalPath,
      };
    } catch (err) {
      await cleanupStaging();
      throw err;
    }
  }

  public openReadStream(orgId: string, storageRelPath: string) {
    const safeOrg = normalizeOrgId(orgId);
    const fullPath = this.resolveSafePath(storageRelPath);
    const allowedPrefixes = [
      join(this.originalsDir, safeOrg) + sep,
      join(this.sanitizedDir, safeOrg) + sep,
      join(this.exportsDir, safeOrg) + sep,
    ];
    if (!allowedPrefixes.some((p) => fullPath.startsWith(p))) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Cross-organization object access denied');
    }
    if (!existsSync(fullPath)) {
      throw new VeriWasteError('VW_NOT_FOUND', `Object not found at ${storageRelPath}`);
    }
    return createReadStream(fullPath);
  }

  public readBytes(orgId: string, storageRelPath: string): Buffer {
    const safeOrg = normalizeOrgId(orgId);
    const fullPath = this.resolveSafePath(storageRelPath);
    const allowedPrefixes = [
      join(this.originalsDir, safeOrg) + sep,
      join(this.sanitizedDir, safeOrg) + sep,
      join(this.exportsDir, safeOrg) + sep,
    ];
    if (!allowedPrefixes.some((p) => fullPath.startsWith(p))) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Cross-organization object access denied');
    }
    if (!existsSync(fullPath)) {
      throw new VeriWasteError('VW_NOT_FOUND', `Object not found at ${storageRelPath}`);
    }
    return readFileSync(fullPath);
  }

  public reconcileOrphanStaging(
    maxAgeMs: number,
    nowMs = Date.now()
  ): { deleted_files: string[]; retained_files: string[] } {
    this.ensureDirectories();
    const deleted: string[] = [];
    const retained: string[] = [];

    for (const entry of readdirSync(this.stagingDir)) {
      const fullPath = join(this.stagingDir, entry);
      const st = statSync(fullPath);
      if (!st.isFile()) continue;
      if (nowMs - st.mtimeMs >= maxAgeMs) {
        unlinkSync(fullPath);
        deleted.push(entry);
      } else {
        retained.push(entry);
      }
    }

    return { deleted_files: deleted, retained_files: retained };
  }

  public createDownloadToken(params: {
    readonly userId: string;
    readonly orgId: string;
    readonly objectId: string;
    readonly purpose: string;
    readonly ttlSeconds: number;
    readonly secret: string;
    readonly nowEpochSeconds?: number;
  }): string {
    const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
    const claims: DownloadTokenClaims = {
      user_id: params.userId,
      org_id: params.orgId,
      object_id: params.objectId,
      purpose: params.purpose,
      exp: now + params.ttlSeconds,
    };
    const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const sigB64 = createHmac('sha256', params.secret).update(payloadB64).digest('base64url');
    return `${payloadB64}.${sigB64}`;
  }

  public verifyDownloadToken(
    token: string,
    secret: string,
    expected?: {
      readonly userId?: string;
      readonly orgId?: string;
      readonly objectId?: string;
      readonly purpose?: string;
      readonly nowEpochSeconds?: number;
    }
  ): DownloadTokenClaims {
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new VeriWasteError('VW_UNAUTHENTICATED', 'Malformed download token');
    }
    const [payloadB64, sigB64] = parts as [string, string];
    const expectedSig = createHmac('sha256', secret).update(payloadB64).digest();
    const actualSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
      throw new VeriWasteError('VW_UNAUTHENTICATED', 'Invalid download token signature');
    }

    let claims: DownloadTokenClaims;
    try {
      claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as DownloadTokenClaims;
    } catch {
      throw new VeriWasteError('VW_UNAUTHENTICATED', 'Corrupt download token payload');
    }

    const now = expected?.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
    if (claims.exp < now) {
      throw new VeriWasteError('VW_UNAUTHENTICATED', 'Download token expired');
    }
    if (expected?.userId && claims.user_id !== expected.userId) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Download token user mismatch');
    }
    if (expected?.orgId && claims.org_id !== expected.orgId) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Download token org mismatch');
    }
    if (expected?.objectId && claims.object_id !== expected.objectId) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Download token object mismatch');
    }
    if (expected?.purpose && claims.purpose !== expected.purpose) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Download token purpose mismatch');
    }
    return claims;
  }

  public purgeExpiredObjects(params: {
    readonly orgId: string;
    readonly retentionDays: number;
    readonly objects: readonly RetentionObjectRecord[];
    readonly asOfDateUtc?: Date;
  }): PurgeReceipt {
    const safeOrg = normalizeOrgId(params.orgId);
    const now = params.asOfDateUtc ?? new Date();
    const cutoffMs = now.getTime() - params.retentionDays * 86_400_000;
    const todayIsoDate = now.toISOString().slice(0, 10);

    const deletedIds: string[] = [];
    let skipped = 0;

    for (const obj of params.objects) {
      if (obj.org_id !== safeOrg) continue;

      const createdMs = Date.parse(obj.created_at);
      const expiredByDays = Number.isFinite(createdMs) && createdMs <= cutoffMs;
      const expiredByDate = Boolean(obj.retention_until && obj.retention_until <= todayIsoDate);

      if (!expiredByDays && !expiredByDate) {
        skipped += 1;
        continue;
      }

      for (const rel of [obj.storage_rel_path, obj.sanitized_rel_path]) {
        if (!rel) continue;
        const abs = this.resolveSafePath(rel);
        if (existsSync(abs)) {
          rmSync(abs, { force: true });
        }
      }
      deletedIds.push(obj.id);
    }

    const receiptBase = {
      org_id: params.orgId,
      purged_at: now.toISOString(),
      deleted_count: deletedIds.length,
      deleted_object_ids: deletedIds,
      skipped_retained_count: skipped,
    };
    const receiptSha = createHash('sha256')
      .update(JSON.stringify(receiptBase))
      .digest('hex');

    return {
      ...receiptBase,
      receipt_sha256: receiptSha,
    };
  }

  public purgeOrganizationObjects(params: {
    readonly orgId: string;
    readonly objectIds?: readonly string[];
    readonly now?: Date;
  }): PurgeReceipt {
    const safeOrg = normalizeOrgId(params.orgId);
    const now = params.now ?? new Date();
    let deletedCount = 0;

    for (const base of [this.originalsDir, this.sanitizedDir, this.exportsDir]) {
      const orgDir = join(base, safeOrg);
      if (existsSync(orgDir)) {
        const entries = readdirSync(orgDir);
        deletedCount += entries.length;
        rmSync(orgDir, { recursive: true, force: true });
      }
    }

    const deletedIds = [...(params.objectIds ?? [])];
    const receiptBase = {
      org_id: params.orgId,
      purged_at: now.toISOString(),
      deleted_count: Math.max(deletedCount, deletedIds.length),
      deleted_object_ids: deletedIds,
      skipped_retained_count: 0,
    };
    const receiptSha = createHash('sha256')
      .update(JSON.stringify(receiptBase))
      .digest('hex');

    return {
      ...receiptBase,
      receipt_sha256: receiptSha,
    };
  }
}
