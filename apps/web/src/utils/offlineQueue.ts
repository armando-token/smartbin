import type {
  EvidencePhase,
  FillBand,
  MaterialLabel,
  PhotoQualityStatus,
  WasteStream,
} from '@veriwaste/contracts';
import {
  AuthRevokedSyncError,
  BrowserIndexedDBAdapter,
  ChunkedOfflineQueue,
  MemoryIDBAdapter,
  type QueueEntryRecord,
  type QueueStatusSnapshot,
} from '@veriwaste/fieldscan-ui';
import { apiClient, ApiClientError } from '../api/client';

export const SMARTBIN_IDB_DATABASE_NAME = 'smartbin_capture_idb_v1';
const DEFAULT_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

export interface OfflinePendingCapture {
  client_uuid: string;
  org_id: string;
  user_id: string;
  site_id: string;
  bin_id: string;
  stream: WasteStream;
  phase: EvidencePhase;
  captured_at_utc: string;
  expires_at: string;
  fill_band: FillBand;
  quality_status: PhotoQualityStatus;
  proposed_labels: MaterialLabel[];
  confirmed_labels: MaterialLabel[];
  abstention_reason: string | null;
  reason: string | null;
  capture_ms: number;
  inference_ms: number;
  file_name: string;
  mime_type: string;
  byte_size: number;
  attempts: number;
  last_error: string | null;
}

const sharedIdbQueue = new ChunkedOfflineQueue({
  adapter:
    typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined'
      ? new BrowserIndexedDBAdapter(SMARTBIN_IDB_DATABASE_NAME)
      : new MemoryIDBAdapter(),
});

export function getSharedFieldScanQueue(): ChunkedOfflineQueue {
  return sharedIdbQueue;
}

export function setOfflineQueueUserScope(orgId: string, userId: string): void {
  sharedIdbQueue.setActiveUserScope({ org_id: orgId, user_id: userId });
}

export async function clearOfflineQueueOnLogout(
  orgId?: string,
  userId?: string,
  options: { purge?: boolean } = { purge: false }
): Promise<void> {
  if (orgId && userId && options.purge) {
    await sharedIdbQueue.clearUserScope(orgId, userId);
  }
  await sharedIdbQueue.logout({ purge: options.purge });
}

export async function getOfflineQueueStatus(
  orgId: string,
  userId: string
): Promise<QueueStatusSnapshot> {
  return sharedIdbQueue.getStatus({ org_id: orgId, user_id: userId });
}

function entryToPendingCapture(entry: QueueEntryRecord): OfflinePendingCapture {
  const m = entry.metadata as Record<string, unknown>;
  return {
    client_uuid: entry.idempotency_key,
    org_id: entry.org_id,
    user_id: entry.user_id,
    site_id: entry.site_id,
    bin_id: String(m.bin_id ?? ''),
    stream: (m.stream as WasteStream) ?? 'compost',
    phase: (m.phase as EvidencePhase) ?? 'pre_pickup',
    captured_at_utc: String(m.captured_at_utc ?? entry.created_at_utc),
    expires_at: entry.expires_at_utc,
    fill_band: (m.fill_band as FillBand) ?? 'unknown',
    quality_status: (m.quality_status as PhotoQualityStatus) ?? 'ok',
    proposed_labels: (m.proposed_labels as MaterialLabel[]) ?? [],
    confirmed_labels: (m.confirmed_labels as MaterialLabel[]) ?? [],
    abstention_reason: (m.abstention_reason as string | null) ?? null,
    reason: (m.reason as string | null) ?? null,
    capture_ms: Number(m.capture_ms ?? 0),
    inference_ms: Number(m.inference_ms ?? 0),
    file_name: entry.file_name,
    mime_type: entry.mime_type,
    byte_size: entry.total_byte_size,
    attempts: entry.attempts,
    last_error: entry.last_error,
  };
}

export async function loadPendingCaptures(
  orgId: string,
  userId: string
): Promise<OfflinePendingCapture[]> {
  const entries = await sharedIdbQueue.listEntries(orgId, userId);
  return entries
    .filter((e) => e.kind === 'legacy_photo')
    .map(entryToPendingCapture);
}

export async function enqueuePendingCapture(
  item: Omit<OfflinePendingCapture, 'expires_at' | 'attempts' | 'last_error' | 'byte_size'> & {
    blob: Blob;
    ttlMs?: number;
  }
): Promise<OfflinePendingCapture> {
  const buf = await item.blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const record = await sharedIdbQueue.enqueue({
    id: item.client_uuid,
    org_id: item.org_id,
    user_id: item.user_id,
    site_id: item.site_id,
    session_id: null,
    idempotency_key: item.client_uuid,
    kind: 'legacy_photo',
    mime_type: item.mime_type || item.blob.type || 'image/jpeg',
    file_name: item.file_name,
    blobBytes: bytes,
    ttl_ms: item.ttlMs ?? DEFAULT_TTL_MS,
    metadata: {
      bin_id: item.bin_id,
      stream: item.stream,
      phase: item.phase,
      captured_at_utc: item.captured_at_utc,
      fill_band: item.fill_band,
      quality_status: item.quality_status,
      proposed_labels: item.proposed_labels,
      confirmed_labels: item.confirmed_labels,
      abstention_reason: item.abstention_reason,
      reason: item.reason,
      capture_ms: item.capture_ms,
      inference_ms: item.inference_ms,
    },
  });
  return entryToPendingCapture(record);
}

export async function removePendingCapture(
  clientUuid: string,
  orgId: string,
  userId: string
): Promise<void> {
  const entries = await sharedIdbQueue.listEntries(orgId, userId);
  const match = entries.find((e) => e.idempotency_key === clientUuid);
  if (match) {
    await sharedIdbQueue.markConfirmedAndRemove(match);
  }
}

export interface SyncQueueSummary {
  syncedCount: number;
  failedCount: number;
  authRevokedBlocked: boolean;
  errors: string[];
}

/**
 * Syncs pending captures from IndexedDB (`smartbin_capture_idb_v1`) idempotently
 * using `Idempotency-Key = client_uuid`. Deletes local chunks ONLY after server ACK.
 */
export async function syncPendingCaptures(
  orgId: string,
  userId: string
): Promise<SyncQueueSummary> {
  const res = await sharedIdbQueue.syncAll(orgId, userId, async ({ entry, blob }) => {
    const item = entryToPendingCapture(entry);
    try {
      const payloadCopy = blob ? new Uint8Array(blob.byteLength) : new Uint8Array(0);
      if (blob) payloadCopy.set(blob);
      const fileBlob = new Blob([payloadCopy.buffer], { type: item.mime_type });

      const uploaded = await apiClient.uploadFile({
        siteId: item.site_id,
        purpose: 'bin_photo',
        file: fileBlob,
        filename: item.file_name,
        idempotencyKey: `${item.client_uuid}-upload`,
      });

      const created = await apiClient.createEvidence(
        {
          site_id: item.site_id,
          bin_id: item.bin_id,
          stream: item.stream,
          phase: item.phase,
          captured_at_utc: item.captured_at_utc,
          object_id: uploaded.object_id,
          fill_band: item.fill_band,
          quality_status: item.quality_status,
          proposed_labels: item.proposed_labels,
        },
        item.client_uuid
      );

      if (item.confirmed_labels.length > 0 || item.quality_status !== 'ok') {
        await apiClient.confirmEvidence(created.id, {
          expected_version: created.expected_version,
          confirmed_labels: item.confirmed_labels,
          quality_status: item.quality_status,
          fill_band: item.fill_band,
          abstention_reason: item.abstention_reason,
          reason: item.reason ?? 'Confirmed during IndexedDB offline queue sync',
        });
      }
      return 'confirmed';
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) {
        throw new AuthRevokedSyncError(err.status, `${err.code}: ${err.message}`);
      }
      throw err;
    }
  });

  return {
    syncedCount: res.synced_count,
    failedCount: res.failed_count,
    authRevokedBlocked: res.auth_revoked_blocked,
    errors: res.errors,
  };
}
