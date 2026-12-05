import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryIDBAdapter } from '@veriwaste/fieldscan-ui';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');

const ORG_ID = '00000000-0000-4000-8000-000000000101';
const USER_ID = '00000000-0000-4000-8000-000000000003';
const OTHER_USER_ID = '00000000-0000-4000-8000-000000000002';
const SITE_ID = '00000000-0000-4000-8000-000000000201';

describe('Offline IndexedDB queue scope initialization across reload (Gate 2 regression)', () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('requires setOfflineQueueUserScope before loadPendingCaptures and reloads pending entries after simulated page reload', async () => {
    // Persistent IDB backing store surviving simulated page reload (vi.resetModules)
    const persistentAdapter = new MemoryIDBAdapter();

    vi.doMock('@veriwaste/fieldscan-ui', async () => {
      const actual = await vi.importActual<typeof import('@veriwaste/fieldscan-ui')>(
        '@veriwaste/fieldscan-ui'
      );
      return {
        ...actual,
        createDefaultIDBAdapter: () => persistentAdapter,
      };
    });

    // Session 1: initialize scope and enqueue an offline capture
    const mod1 = await import('../src/utils/offlineQueue');
    mod1.setOfflineQueueUserScope(ORG_ID, USER_ID);

    const blobBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const blob = new Blob([blobBytes], { type: 'image/jpeg' });

    const enqueued = await mod1.enqueuePendingCapture({
      client_uuid: '11111111-1111-4111-8111-111111111111',
      org_id: ORG_ID,
      user_id: USER_ID,
      site_id: SITE_ID,
      bin_id: 'BIN-C1',
      stream: 'compost',
      phase: 'pre_pickup',
      captured_at_utc: '2026-10-15T12:00:00Z',
      fill_band: '50_75',
      quality_status: 'ok',
      proposed_labels: [{ material_code: 'COMPOST_FOOD_SCRAPS', category: 'organic', confidence: 0.9 }],
      confirmed_labels: [{ material_code: 'COMPOST_FOOD_SCRAPS', category: 'organic', confidence: 1.0 }],
      abstention_reason: null,
      reason: null,
      capture_ms: 420,
      inference_ms: 15,
      file_name: 'offline_bin.jpg',
      mime_type: 'image/jpeg',
      blob,
    });
    expect(enqueued.byte_size).toBe(blobBytes.byteLength);
    expect(await mod1.loadPendingCaptures(ORG_ID, USER_ID)).toHaveLength(1);

    // Simulate full browser reload: fresh module state, activeScope = null, same IDB storage
    vi.resetModules();
    vi.doMock('@veriwaste/fieldscan-ui', async () => {
      const actual = await vi.importActual<typeof import('@veriwaste/fieldscan-ui')>(
        '@veriwaste/fieldscan-ui'
      );
      return {
        ...actual,
        createDefaultIDBAdapter: () => persistentAdapter,
      };
    });

    const mod2 = await import('../src/utils/offlineQueue');

    // Without scope initialization, ChunkedOfflineQueue.listEntries returns [] fail-closed
    const beforeScope = await mod2.loadPendingCaptures(ORG_ID, USER_ID);
    expect(beforeScope).toEqual([]);

    // Once App / IntakeUploadView initializes scope on boot, pending entries are restored
    mod2.setOfflineQueueUserScope(ORG_ID, USER_ID);
    const afterScope = await mod2.loadPendingCaptures(ORG_ID, USER_ID);
    expect(afterScope).toHaveLength(1);
    expect(afterScope[0]?.client_uuid).toBe('11111111-1111-4111-8111-111111111111');
    expect(afterScope[0]?.bin_id).toBe('BIN-C1');

    // Cross-user isolation: another user in the same org still sees []
    mod2.setOfflineQueueUserScope(ORG_ID, OTHER_USER_ID);
    expect(await mod2.loadPendingCaptures(ORG_ID, USER_ID)).toEqual([]);
    expect(await mod2.loadPendingCaptures(ORG_ID, OTHER_USER_ID)).toEqual([]);
  });

  it('verifies App.tsx and IntakeUploadView.tsx initialize setOfflineQueueUserScope before loadPendingCaptures', () => {
    const appSource = readFileSync(path.join(WEB_ROOT, 'src/App.tsx'), 'utf8');
    const intakeSource = readFileSync(
      path.join(WEB_ROOT, 'src/views/IntakeUploadView.tsx'),
      'utf8'
    );

    const appScopeIdx = appSource.indexOf('setOfflineQueueUserScope(session.org.id, session.user.id)');
    const appLoadIdx = appSource.indexOf('loadPendingCaptures(session.org.id, session.user.id)');
    expect(appScopeIdx).toBeGreaterThan(-1);
    expect(appLoadIdx).toBeGreaterThan(appScopeIdx);

    const intakeScopeIdx = intakeSource.indexOf(
      'setOfflineQueueUserScope(session.org.id, session.user.id)'
    );
    const intakeLoadIdx = intakeSource.indexOf(
      'loadPendingCaptures(session.org.id, session.user.id)'
    );
    expect(intakeScopeIdx).toBeGreaterThan(-1);
    expect(intakeLoadIdx).toBeGreaterThan(intakeScopeIdx);
  });
});
