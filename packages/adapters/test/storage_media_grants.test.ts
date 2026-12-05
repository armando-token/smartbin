import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createSignedUploadGrant,
  DEFAULT_MAX_FIELD_MEDIA_DURATION_MS,
  detectMagicMimeType,
  getMaxBytesForPurpose,
  LocalObjectStore,
  PURPOSE_MAX_BYTES,
  validateMediaDurationMs,
  verifySignedUploadGrant,
} from '../src/index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vw-media-grants-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Field Media Magic Bytes, Caps & Expiring Upload Grants (INT-15)', () => {
  it('detects magic bytes for MP4, M4A, WebM video/audio, WAV, and OGG', () => {
    const mp4Header = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    expect(detectMagicMimeType(mp4Header)).toBe('video/mp4');
    expect(detectMagicMimeType(mp4Header, 'audio/mp4')).toBe('audio/mp4');

    const m4aHeader = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);
    expect(detectMagicMimeType(m4aHeader)).toBe('audio/mp4');

    const webmHeader = Buffer.concat([
      Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84]),
      Buffer.from('webm', 'ascii'),
    ]);
    expect(detectMagicMimeType(webmHeader)).toBe('video/webm');
    expect(detectMagicMimeType(webmHeader, 'audio/webm;codecs=opus')).toBe('audio/webm');

    const wavHeader = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from('WAVEfmt ', 'ascii'),
    ]);
    expect(detectMagicMimeType(wavHeader)).toBe('audio/wav');

    const oggHeader = Buffer.from('OggS\x00\x02\x00\x00\x00\x00\x00\x00', 'latin1');
    expect(detectMagicMimeType(oggHeader)).toBe('audio/ogg');
  });

  it('enforces per-purpose byte caps and field media duration bounds', async () => {
    expect(PURPOSE_MAX_BYTES.field_audio).toBe(10 * 1024 * 1024);
    expect(PURPOSE_MAX_BYTES.field_clip).toBe(25 * 1024 * 1024);
    expect(getMaxBytesForPurpose('field_audio')).toBe(10 * 1024 * 1024);

    expect(validateMediaDurationMs(45_000)).toBe(45_000);
    expect(() =>
      validateMediaDurationMs(DEFAULT_MAX_FIELD_MEDIA_DURATION_MS + 1)
    ).toThrowError(/exceeds maximum allowed/);
    expect(() => validateMediaDurationMs(-5)).toThrowError(/Invalid field media duration_ms/);

    const root = createTempDir();
    const store = new LocalObjectStore(root);
    const wavBytes = Buffer.concat([
      Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'latin1'),
      Buffer.alloc(32),
    ]);

    const res = await store.ingestStream({
      orgId: 'org_soma',
      objectId: 'audio-1',
      filename: 'narration.wav',
      claimedMimeType: 'audio/wav',
      purpose: 'field_audio',
      durationMs: 12_500,
      stream: Readable.from([wavBytes]),
    });
    expect(res.mime_type).toBe('audio/wav');
    expect(res.duration_ms).toBe(12_500);
    expect(existsSync(res.absolute_path)).toBe(true);

    // Reject duration exceeding cap without creating an object
    await expect(
      store.ingestStream({
        orgId: 'org_soma',
        objectId: 'audio-too-long',
        filename: 'long.wav',
        claimedMimeType: 'audio/wav',
        purpose: 'field_audio',
        durationMs: DEFAULT_MAX_FIELD_MEDIA_DURATION_MS + 5000,
        stream: Readable.from([wavBytes]),
      })
    ).rejects.toMatchObject({ code: 'VW_VALIDATION_ERROR' });
  });

  it('creates/verifies HMAC-signed expiring upload grants and rejects expired, truncated, or SHA-256 mismatched streams without leaving partial files', async () => {
    const root = createTempDir();
    const store = new LocalObjectStore(root);
    const secret = 'upload-grant-test-secret';

    const clipBytes = Buffer.concat([
      Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84]),
      Buffer.from('webm', 'ascii'),
      Buffer.from('synthetic-webm-clip-payload', 'utf8'),
    ]);
    const clipSha = createHash('sha256').update(clipBytes).digest('hex');

    const grant = createSignedUploadGrant({
      orgId: 'org_soma',
      siteId: '11111111-1111-4111-8111-111111111111',
      userId: '22222222-2222-4222-8222-222222222222',
      objectId: '33333333-3333-4333-8333-333333333333',
      purpose: 'field_clip',
      filename: 'scale_clip.webm',
      mimeType: 'video/webm;codecs=vp8',
      expectedByteSize: clipBytes.length,
      expectedSha256: clipSha,
      durationMs: 5_000,
      ttlSeconds: 60,
      secret,
      nowEpochSeconds: 10_000,
    });

    // Valid grant verifies
    const claims = verifySignedUploadGrant(grant.token, secret, {
      orgId: 'org_soma',
      purpose: 'field_clip',
      nowEpochSeconds: 10_030,
    });
    expect(claims.expected_sha256).toBe(clipSha);

    // Expired grant -> VW_UPLOAD_TOKEN_EXPIRED
    expect(() =>
      verifySignedUploadGrant(grant.token, secret, { nowEpochSeconds: 10_061 })
    ).toThrowError(/expired/);
    try {
      verifySignedUploadGrant(grant.token, secret, { nowEpochSeconds: 10_061 });
    } catch (e) {
      expect((e as { code: string }).code).toBe('VW_UPLOAD_TOKEN_EXPIRED');
    }

    // Tampered token -> VW_UPLOAD_INTEGRITY_ERROR
    try {
      verifySignedUploadGrant(`${grant.token}tamper`, secret, { nowEpochSeconds: 10_010 });
      expect.unreachable();
    } catch (e) {
      expect((e as { code: string }).code).toBe('VW_UPLOAD_INTEGRITY_ERROR');
    }

    // Truncated stream -> VW_UPLOAD_INTEGRITY_ERROR and NO partial file left in originals or staging
    const truncated = clipBytes.subarray(0, clipBytes.length - 5);
    await expect(
      store.ingestStream({
        orgId: 'org_soma',
        objectId: claims.object_id,
        filename: claims.filename,
        claimedMimeType: claims.mime_type,
        purpose: claims.purpose,
        expectedByteSize: claims.expected_byte_size,
        expectedSha256: claims.expected_sha256,
        stream: Readable.from([truncated]),
      })
    ).rejects.toMatchObject({ code: 'VW_UPLOAD_INTEGRITY_ERROR' });

    expect(readdirSync(store.stagingDir)).toHaveLength(0);
    expect(existsSync(join(store.originalsDir, 'org_soma'))).toBe(false);

    // SHA-256 mismatch with identical byte length -> VW_UPLOAD_INTEGRITY_ERROR
    const alteredSameLen = Buffer.from(clipBytes);
    alteredSameLen[alteredSameLen.length - 1] ^= 0xff;
    await expect(
      store.ingestStream({
        orgId: 'org_soma',
        objectId: claims.object_id,
        filename: claims.filename,
        claimedMimeType: claims.mime_type,
        purpose: claims.purpose,
        expectedByteSize: claims.expected_byte_size,
        expectedSha256: claims.expected_sha256,
        stream: Readable.from([alteredSameLen]),
      })
    ).rejects.toMatchObject({ code: 'VW_UPLOAD_INTEGRITY_ERROR' });

    expect(readdirSync(store.stagingDir)).toHaveLength(0);

    // Complete valid stream -> succeeds cleanly
    const okIngested = await store.ingestStream({
      orgId: 'org_soma',
      objectId: claims.object_id,
      filename: claims.filename,
      claimedMimeType: claims.mime_type,
      purpose: claims.purpose,
      durationMs: claims.duration_ms,
      expectedByteSize: claims.expected_byte_size,
      expectedSha256: claims.expected_sha256,
      stream: Readable.from([clipBytes]),
    });
    expect(okIngested.mime_type).toBe('video/webm');
    expect(okIngested.sha256).toBe(clipSha);
    expect(readdirSync(store.stagingDir)).toHaveLength(0);
  });
});
