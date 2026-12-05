import { describe, expect, it } from 'vitest';
import { ChunkedOfflineQueue, MemoryIDBAdapter } from '../src/idbQueue.js';

describe('Gate 2 Challenger Regressions: ChunkedOfflineQueue post-logout access isolation', () => {
  it('blocks reading prior user pending captures immediately after logout() while active_scope is null (CAM-14)', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const userA = '22222222-2222-4222-8222-222222222222';
    const siteId = '33333333-3333-4333-8333-333333333333';

    const queue = new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() });
    queue.setActiveUserScope({ org_id: orgId, user_id: userA });

    await queue.enqueue({
      id: 'entry-logout-leak',
      org_id: orgId,
      user_id: userA,
      site_id: siteId,
      session_id: 'sess-1',
      idempotency_key: 'idem-logout-leak',
      kind: 'media_event',
      mime_type: 'image/jpeg',
      file_name: 'scale.jpg',
      blobBytes: new Uint8Array([1, 2, 3, 4]),
    });

    await queue.logout();
    expect(queue.getActiveUserScope()).toBeNull();
    expect(await queue.listEntries(orgId, userA)).toHaveLength(0);
    const statusAfterLogout = await queue.getStatus({ org_id: orgId, user_id: userA });
    expect(statusAfterLogout.pending_count).toBe(0);
  });
});
