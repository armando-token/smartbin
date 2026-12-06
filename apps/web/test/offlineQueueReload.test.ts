import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryIDBAdapter } from '@veriwaste/fieldscan-ui';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');

const ORG_ID = '10000000-0000-4000-8000-000000000101';
const USER_ID = '10000000-0000-4000-8000-000000000302';
const OTHER_USER_ID = '10000000-0000-4000-8000-000000000303';
const SITE_ID = '10000000-0000-4000-8000-000000000201';

describe('SmartBin offline IndexedDB queue isolation & reload persistence (T08)', () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('uses smartbin_capture_idb_v1 namespace and preserves org+user scoped entries across reload', async () => {
    const persistentAdapter = new MemoryIDBAdapter();

    vi.doMock('@veriwaste/fieldscan-ui', async () => {
      const actual = await vi.importActual<typeof import('@veriwaste/fieldscan-ui')>(
        '@veriwaste/fieldscan-ui'
      );
      return {
        ...actual,
        BrowserIndexedDBAdapter: class MockBrowserIDB {
          constructor() {
            return persistentAdapter;
          }
        },
        MemoryIDBAdapter: class MockMemIDB {
          constructor() {
            return persistentAdapter;
          }
        },
      };
    });

    const mod1 = await import('../src/utils/offlineQueue');
    expect(mod1.SMARTBIN_IDB_DATABASE_NAME).toBe('smartbin_capture_idb_v1');

    mod1.setOfflineQueueUserScope(ORG_ID, USER_ID);
    const blobBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const blob = new Blob([blobBytes], { type: 'image/jpeg' });

    const enqueued = await mod1.enqueuePendingCapture({
      client_uuid: '10000000-1111-4111-8111-111111111111',
      org_id: ORG_ID,
      user_id: USER_ID,
      site_id: SITE_ID,
      bin_id: 'BIN-R1',
      stream: 'recycling',
      phase: 'pre_pickup',
      captured_at_utc: '2026-12-05T18:10:00Z',
      fill_band: '25_50',
      quality_status: 'ok',
      proposed_labels: [],
      confirmed_labels: [{ material_code: 'CARDBOARD_CLEAN', category: 'accepted', confidence: 0.95 }],
      abstention_reason: null,
      reason: 'Offline capture in SmartBin',
      capture_ms: 300,
      inference_ms: 0,
      file_name: 'offline_smartbin.jpg',
      mime_type: 'image/jpeg',
      blob,
    });
    expect(enqueued.byte_size).toBe(blobBytes.byteLength);
    expect(await mod1.loadPendingCaptures(ORG_ID, USER_ID)).toHaveLength(1);

    vi.resetModules();
    vi.doMock('@veriwaste/fieldscan-ui', async () => {
      const actual = await vi.importActual<typeof import('@veriwaste/fieldscan-ui')>(
        '@veriwaste/fieldscan-ui'
      );
      return {
        ...actual,
        BrowserIndexedDBAdapter: class MockBrowserIDB {
          constructor() {
            return persistentAdapter;
          }
        },
        MemoryIDBAdapter: class MockMemIDB {
          constructor() {
            return persistentAdapter;
          }
        },
      };
    });

    const mod2 = await import('../src/utils/offlineQueue');
    expect(await mod2.loadPendingCaptures(ORG_ID, USER_ID)).toEqual([]);

    mod2.setOfflineQueueUserScope(ORG_ID, USER_ID);
    const restored = await mod2.loadPendingCaptures(ORG_ID, USER_ID);
    expect(restored).toHaveLength(1);
    expect(restored[0]?.bin_id).toBe('BIN-R1');

    mod2.setOfflineQueueUserScope(ORG_ID, OTHER_USER_ID);
    expect(await mod2.loadPendingCaptures(ORG_ID, USER_ID)).toEqual([]);
    expect(await mod2.loadPendingCaptures(ORG_ID, OTHER_USER_ID)).toEqual([]);
  });

  it('verifies App.tsx and SmartBinCaptureView.tsx initialize setOfflineQueueUserScope before loadPendingCaptures', () => {
    const appSource = readFileSync(path.join(WEB_ROOT, 'src/App.tsx'), 'utf8');
    const captureSource = readFileSync(
      path.join(WEB_ROOT, 'src/views/SmartBinCaptureView.tsx'),
      'utf8'
    );

    const appScopeIdx = appSource.indexOf('setOfflineQueueUserScope(session.org.id, session.user.id)');
    const appLoadIdx = appSource.indexOf('loadPendingCaptures(session.org.id, session.user.id)');
    expect(appScopeIdx).toBeGreaterThan(-1);
    expect(appLoadIdx).toBeGreaterThan(appScopeIdx);

    const capScopeIdx = captureSource.indexOf(
      'setOfflineQueueUserScope(session.org.id, session.user.id)'
    );
    const capLoadIdx = captureSource.indexOf(
      'loadPendingCaptures(session.org.id, session.user.id)'
    );
    expect(capScopeIdx).toBeGreaterThan(-1);
    expect(capLoadIdx).toBeGreaterThan(capScopeIdx);
  });
});
