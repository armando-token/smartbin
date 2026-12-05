import { describe, expect, it } from 'vitest';
import {
  AuthRevokedSyncError,
  ChunkedOfflineQueue,
  MemoryIDBAdapter,
  QuotaExceededQueueError,
} from '../src/idbQueue.js';

describe('ChunkedOfflineQueue (M02 DEF-08, CAM-14, CAM-15)', () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const userA = '22222222-2222-4222-8222-222222222222';
  const userB = '33333333-3333-4333-8333-333333333333';
  const siteId = '44444444-4444-4444-8444-444444444444';

  it('chunks blobs with seq + SHA-256 checksums and enforces (org_id, user_id) isolation on logout (CAM-14)', async () => {
    const adapter = new MemoryIDBAdapter();
    const queue = new ChunkedOfflineQueue({
      adapter,
      chunkSizeBytes: 512 * 1024,
      maxTotalBytes: 10 * 1024 * 1024,
    });

    // User A enqueues a 1.2 MiB media blob -> 3 chunks (512 KiB, 512 KiB, ~205 KiB)
    queue.setActiveUserScope({ org_id: orgId, user_id: userA });
    const payload = new Uint8Array(1200 * 1024);
    for (let i = 0; i < payload.length; i += 1) payload[i] = i & 0xff;

    const entry = await queue.enqueue({
      id: 'entry-1',
      org_id: orgId,
      user_id: userA,
      site_id: siteId,
      session_id: 'sess-1',
      idempotency_key: 'idem-1',
      kind: 'media_event',
      mime_type: 'video/webm',
      file_name: 'clip.webm',
      blobBytes: payload,
      duration_ms: 4000,
    });

    expect(entry.chunk_count).toBe(3);
    const chunks = await adapter.listChunksForEntry('entry-1', orgId, userA);
    expect(chunks.map((c) => c.seq)).toEqual([1, 2, 3]);
    expect(chunks[0]!.byte_size).toBe(512 * 1024);
    expect(chunks[0]!.sha256).toMatch(/^[a-f0-9]{64}$/);

    const reassembled = await queue.reassembleBlob(entry);
    expect(reassembled).toEqual(payload);

    // Logout & switch to User B: User B CANNOT read User A's pending captures
    await queue.logout();
    queue.setActiveUserScope({ org_id: orgId, user_id: userB });
    const userBEntries = await queue.listEntries(orgId, userB);
    expect(userBEntries).toHaveLength(0);
    // Even querying userA while userB is active is isolated
    expect(await queue.listEntries(orgId, userA)).toHaveLength(0);
  });

  it('halts media capture on QuotaExceededError while keeping manual entry operational (CAM-14)', async () => {
    const adapter = new MemoryIDBAdapter({ simulatedMaxBytes: 1024 });
    const queue = new ChunkedOfflineQueue({
      adapter,
      chunkSizeBytes: 512,
      maxTotalBytes: 1024 * 1024,
    });
    queue.setActiveUserScope({ org_id: orgId, user_id: userA });

    await expect(
      queue.enqueue({
        id: 'entry-big',
        org_id: orgId,
        user_id: userA,
        site_id: siteId,
        session_id: 'sess-1',
        idempotency_key: 'idem-big',
        kind: 'media_event',
        mime_type: 'image/jpeg',
        file_name: 'big.jpg',
        blobBytes: new Uint8Array(2048),
      })
    ).rejects.toBeInstanceOf(QuotaExceededQueueError);

    const status = await queue.getStatus({ org_id: orgId, user_id: userA });
    expect(status.quota_exceeded).toBe(true);
    expect(status.media_capture_halted).toBe(true);
    expect(status.quota_warning?.toLowerCase()).toContain('manual entry remains available');

    // Manual entry (0-byte metadata) still succeeds
    const manual = await queue.enqueue({
      id: 'entry-manual',
      org_id: orgId,
      user_id: userA,
      site_id: siteId,
      session_id: 'sess-1',
      idempotency_key: 'idem-manual',
      kind: 'manual_entry',
      mime_type: 'application/json',
      file_name: 'manual.json',
      metadata: { raw_value: '260', raw_unit: 'lb' },
    });
    expect(manual.kind).toBe('manual_entry');
  });

  it('retries with identical idempotency_key and sets auth_revoked_blocked on 401/403 (CAM-15)', async () => {
    const adapter = new MemoryIDBAdapter();
    const queue = new ChunkedOfflineQueue({ adapter });
    queue.setActiveUserScope({ org_id: orgId, user_id: userA });

    await queue.enqueue({
      id: 'entry-sync',
      org_id: orgId,
      user_id: userA,
      site_id: siteId,
      session_id: 'sess-1',
      idempotency_key: 'idem-fixed-key',
      kind: 'media_event',
      mime_type: 'image/jpeg',
      file_name: 'scale.jpg',
      blobBytes: new Uint8Array([10, 20, 30, 40]),
    });

    const seenKeys: string[] = [];
    // First attempt fails transiently (503)
    const r1 = await queue.syncAll(orgId, userA, async ({ entry }) => {
      seenKeys.push(entry.idempotency_key);
      throw new Error('503 temporary outage');
    });
    expect(r1.failed_count).toBe(1);
    expect(r1.auth_revoked_blocked).toBe(false);

    // Second attempt receives 403 revocation -> halts & marks auth_revoked_blocked
    const r2 = await queue.syncAll(
      orgId,
      userA,
      async ({ entry }) => {
        seenKeys.push(entry.idempotency_key);
        throw new AuthRevokedSyncError(403, 'VW_FORBIDDEN: Grant revoked');
      },
      { cleanupOnRevocation: false }
    );
    expect(seenKeys).toEqual(['idem-fixed-key', 'idem-fixed-key']);
    expect(r2.auth_revoked_blocked).toBe(true);
    const status = await queue.getStatus({ org_id: orgId, user_id: userA });
    expect(status.auth_revoked_blocked).toBe(true);
  });
});
