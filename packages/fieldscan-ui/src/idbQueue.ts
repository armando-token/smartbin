export const IDB_DATABASE_NAME = 'veriwaste_fieldscan_idb_v1';
export const DEFAULT_CHUNK_SIZE_BYTES = 512 * 1024; // 512 KiB
export const DEFAULT_MAX_QUEUE_BYTES = 50 * 1024 * 1024; // 50 MiB
export const DEFAULT_MAX_DURATION_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

export type SyncDeliveryState = 'saved_local' | 'received_by_server' | 'confirmed' | 'failed' | 'auth_revoked';

export interface UserQueueScope {
  org_id: string;
  user_id: string;
}

export interface QueueChunkRecord {
  chunk_key: string; // `${org_id}:${user_id}:${entry_id}:${seq}`
  org_id: string;
  user_id: string;
  entry_id: string;
  seq: number; // 1-based
  byte_size: number;
  sha256: string;
  data: Uint8Array;
}

export interface QueueEntryRecord {
  entry_key: string; // `${org_id}:${user_id}:${idempotency_key}`
  id: string;
  org_id: string;
  user_id: string;
  site_id: string;
  session_id: string | null;
  idempotency_key: string;
  kind: 'media_event' | 'legacy_photo' | 'manual_entry';
  mime_type: string;
  file_name: string;
  total_byte_size: number;
  blob_sha256: string | null;
  chunk_count: number;
  duration_ms: number | null;
  sync_state: SyncDeliveryState;
  attempts: number;
  last_error: string | null;
  created_at_utc: string;
  expires_at_utc: string;
  metadata: Record<string, unknown>;
}

export interface IDBAdapter {
  putEntry(entry: QueueEntryRecord): Promise<void>;
  getEntry(entryKey: string): Promise<QueueEntryRecord | null>;
  listAllEntries(): Promise<QueueEntryRecord[]>;
  deleteEntry(entryKey: string): Promise<void>;
  putChunk(chunk: QueueChunkRecord): Promise<void>;
  listChunksForEntry(entryId: string, orgId: string, userId: string): Promise<QueueChunkRecord[]>;
  deleteChunksForEntry(entryId: string, orgId: string, userId: string): Promise<void>;
}

export class QuotaExceededQueueError extends Error {
  public readonly code = 'QUOTA_EXCEEDED';
  constructor(message: string) {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string | number; message?: string };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 'QUOTA_EXCEEDED' ||
    (typeof e.message === 'string' && e.message.toLowerCase().includes('quota'))
  );
}

// Pure-JS SHA-256 fallback when crypto.subtle is unavailable (e.g. non-secure context)
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256FallbackHex(data: Uint8Array): string {
  const len = data.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    const view = new Uint8Array(digest);
    let out = '';
    for (let i = 0; i < view.length; i += 1) {
      out += (view[i] ?? 0).toString(16).padStart(2, '0');
    }
    return out;
  }
  return sha256FallbackHex(bytes);
}

/**
 * In-memory IDBAdapter for Node Vitest tests & SSR fallback.
 * Supports simulated quota limits (`maxStorageBytes`) to test QuotaExceededError deterministically.
 */
export class MemoryIDBAdapter implements IDBAdapter {
  private readonly entries = new Map<string, QueueEntryRecord>();
  private readonly chunks = new Map<string, QueueChunkRecord>();
  private simulatedMaxBytes: number | null;

  constructor(options: { simulatedMaxBytes?: number | null } = {}) {
    this.simulatedMaxBytes = options.simulatedMaxBytes ?? null;
  }

  public setSimulatedMaxBytes(bytes: number | null): void {
    this.simulatedMaxBytes = bytes;
  }

  public getUsedBytes(): number {
    let total = 0;
    for (const c of this.chunks.values()) {
      total += c.byte_size;
    }
    return total;
  }

  async putEntry(entry: QueueEntryRecord): Promise<void> {
    this.entries.set(entry.entry_key, structuredCloneSafe(entry));
  }

  async getEntry(entryKey: string): Promise<QueueEntryRecord | null> {
    const found = this.entries.get(entryKey);
    return found ? structuredCloneSafe(found) : null;
  }

  async listAllEntries(): Promise<QueueEntryRecord[]> {
    return Array.from(this.entries.values()).map(structuredCloneSafe);
  }

  async deleteEntry(entryKey: string): Promise<void> {
    this.entries.delete(entryKey);
  }

  async putChunk(chunk: QueueChunkRecord): Promise<void> {
    if (this.simulatedMaxBytes !== null) {
      const existing = this.chunks.get(chunk.chunk_key);
      const nextBytes = this.getUsedBytes() - (existing?.byte_size ?? 0) + chunk.byte_size;
      if (nextBytes > this.simulatedMaxBytes) {
        const err = new Error('Simulated IndexedDB QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
    }
    this.chunks.set(chunk.chunk_key, {
      ...chunk,
      data: new Uint8Array(chunk.data),
    });
  }

  async listChunksForEntry(
    entryId: string,
    orgId: string,
    userId: string
  ): Promise<QueueChunkRecord[]> {
    return Array.from(this.chunks.values())
      .filter((c) => c.entry_id === entryId && c.org_id === orgId && c.user_id === userId)
      .sort((a, b) => a.seq - b.seq)
      .map((c) => ({ ...c, data: new Uint8Array(c.data) }));
  }

  async deleteChunksForEntry(entryId: string, orgId: string, userId: string): Promise<void> {
    for (const [k, v] of this.chunks.entries()) {
      if (v.entry_id === entryId && v.org_id === orgId && v.user_id === userId) {
        this.chunks.delete(k);
      }
    }
  }
}

function structuredCloneSafe<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

/**
 * Browser `window.indexedDB` adapter using database `veriwaste_fieldscan_idb_v1`.
 */
export class BrowserIndexedDBAdapter implements IDBAdapter {
  private readonly dbName: string;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = IDB_DATABASE_NAME) {
    this.dbName = dbName;
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof window === 'undefined' || !window.indexedDB) {
        reject(new Error('IndexedDB is unavailable in this environment'));
        return;
      }
      const req = window.indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('entries')) {
          db.createObjectStore('entries', { keyPath: 'entry_key' });
        }
        if (!db.objectStoreNames.contains('chunks')) {
          const store = db.createObjectStore('chunks', { keyPath: 'chunk_key' });
          store.createIndex('by_entry', ['org_id', 'user_id', 'entry_id'], { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    });
    return this.dbPromise;
  }

  async putEntry(entry: QueueEntryRecord): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('entries', 'readwrite');
      tx.objectStore('entries').put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to write IDB entry'));
    });
  }

  async getEntry(entryKey: string): Promise<QueueEntryRecord | null> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('entries', 'readonly');
      const req = tx.objectStore('entries').get(entryKey);
      req.onsuccess = () => resolve((req.result as QueueEntryRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read IDB entry'));
    });
  }

  async listAllEntries(): Promise<QueueEntryRecord[]> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('entries', 'readonly');
      const req = tx.objectStore('entries').getAll();
      req.onsuccess = () => resolve((req.result as QueueEntryRecord[] | undefined) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list IDB entries'));
    });
  }

  async deleteEntry(entryKey: string): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('entries', 'readwrite');
      tx.objectStore('entries').delete(entryKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete IDB entry'));
    });
  }

  async putChunk(chunk: QueueChunkRecord): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('chunks', 'readwrite');
      tx.objectStore('chunks').put(chunk);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to write IDB chunk'));
    });
  }

  async listChunksForEntry(
    entryId: string,
    orgId: string,
    userId: string
  ): Promise<QueueChunkRecord[]> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('chunks', 'readonly');
      const idx = tx.objectStore('chunks').index('by_entry');
      const req = idx.getAll([orgId, userId, entryId]);
      req.onsuccess = () => {
        const rows = (req.result as QueueChunkRecord[] | undefined) ?? [];
        resolve(rows.sort((a, b) => a.seq - b.seq));
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to list IDB chunks'));
    });
  }

  async deleteChunksForEntry(entryId: string, orgId: string, userId: string): Promise<void> {
    const chunks = await this.listChunksForEntry(entryId, orgId, userId);
    if (chunks.length === 0) return;
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('chunks', 'readwrite');
      const store = tx.objectStore('chunks');
      for (const c of chunks) {
        store.delete(c.chunk_key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete IDB chunks'));
    });
  }
}

export function createDefaultIDBAdapter(): IDBAdapter {
  if (typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined') {
    return new BrowserIndexedDBAdapter();
  }
  return new MemoryIDBAdapter();
}

export interface EnqueueQueueItemInput {
  id: string;
  org_id: string;
  user_id: string;
  site_id: string;
  session_id: string | null;
  idempotency_key: string;
  kind: QueueEntryRecord['kind'];
  mime_type: string;
  file_name: string;
  blobBytes?: Uint8Array;
  duration_ms?: number | null;
  ttl_ms?: number;
  metadata?: Record<string, unknown>;
}

export interface QueueStatusSnapshot {
  active_scope: UserQueueScope | null;
  quota_exceeded: boolean;
  media_capture_halted: boolean;
  quota_warning: string | null;
  auth_revoked_blocked: boolean;
  auth_revoked_reason: string | null;
  total_bytes: number;
  pending_count: number;
}

export interface QueueSyncResult {
  synced_count: number;
  failed_count: number;
  auth_revoked_blocked: boolean;
  errors: string[];
}

export interface SyncEntryContext {
  entry: QueueEntryRecord;
  blob: Uint8Array | null;
}

export class AuthRevokedSyncError extends Error {
  public readonly status: 401 | 403;
  constructor(status: 401 | 403, message = `Auth revoked (${status})`) {
    super(message);
    this.name = 'AuthRevokedSyncError';
    this.status = status;
  }
}

export interface ChunkedOfflineQueueOptions {
  adapter?: IDBAdapter;
  chunkSizeBytes?: number;
  maxTotalBytes?: number;
  maxDurationMs?: number;
  purgeOnLogout?: boolean;
}

export class ChunkedOfflineQueue {
  private readonly adapter: IDBAdapter;
  private readonly chunkSizeBytes: number;
  private readonly maxTotalBytes: number;
  private readonly maxDurationMs: number;
  private readonly purgeOnLogout: boolean;

  private activeScope: UserQueueScope | null = null;
  private quotaExceeded = false;
  private mediaCaptureHalted = false;
  private quotaWarning: string | null = null;
  private authRevokedBlocked = false;
  private authRevokedReason: string | null = null;

  constructor(options: ChunkedOfflineQueueOptions = {}) {
    this.adapter = options.adapter ?? createDefaultIDBAdapter();
    this.chunkSizeBytes = options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE_BYTES;
    this.maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_QUEUE_BYTES;
    this.maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
    this.purgeOnLogout = options.purgeOnLogout ?? false;
  }

  public setActiveUserScope(scope: UserQueueScope | null): void {
    this.activeScope = scope ? { org_id: scope.org_id, user_id: scope.user_id } : null;
    if (scope) {
      this.authRevokedBlocked = false;
      this.authRevokedReason = null;
    }
  }

  public getActiveUserScope(): UserQueueScope | null {
    return this.activeScope ? { ...this.activeScope } : null;
  }

  /**
   * Logout isolation: clears active user scope immediately so no other account
   * can access prior pending captures, and optionally purges the prior user's entries.
   */
  public async logout(options: { purge?: boolean } = {}): Promise<void> {
    const prev = this.activeScope;
    this.activeScope = null;
    this.quotaExceeded = false;
    this.mediaCaptureHalted = false;
    this.quotaWarning = null;
    this.authRevokedBlocked = false;
    this.authRevokedReason = null;
    if (prev && (options.purge ?? this.purgeOnLogout)) {
      await this.clearUserScope(prev.org_id, prev.user_id);
    }
  }

  public async clearUserScope(orgId: string, userId: string): Promise<void> {
    const all = await this.adapter.listAllEntries();
    for (const entry of all) {
      if (entry.org_id === orgId && entry.user_id === userId) {
        await this.adapter.deleteChunksForEntry(entry.id, orgId, userId);
        await this.adapter.deleteEntry(entry.entry_key);
      }
    }
  }

  public async clearAuthRevokedState(): Promise<void> {
    this.authRevokedBlocked = false;
    this.authRevokedReason = null;
  }

  public clearQuotaWarning(): void {
    this.quotaExceeded = false;
    this.mediaCaptureHalted = false;
    this.quotaWarning = null;
  }

  public async getStatus(scope?: UserQueueScope): Promise<QueueStatusSnapshot> {
    const target = scope ?? this.activeScope;
    const entries = target ? await this.listEntries(target.org_id, target.user_id) : [];
    const totalBytes = entries.reduce((acc, e) => acc + e.total_byte_size, 0);
    return {
      active_scope: this.activeScope ? { ...this.activeScope } : null,
      quota_exceeded: this.quotaExceeded,
      media_capture_halted: this.mediaCaptureHalted,
      quota_warning: this.quotaWarning,
      auth_revoked_blocked: this.authRevokedBlocked,
      auth_revoked_reason: this.authRevokedReason,
      total_bytes: totalBytes,
      pending_count: entries.filter((e) => e.sync_state !== 'confirmed').length,
    };
  }

  public async listEntries(orgId: string, userId: string): Promise<QueueEntryRecord[]> {
    // Enforce user scope isolation: require an active authenticated scope matching (orgId, userId)
    if (
      !this.activeScope ||
      this.activeScope.org_id !== orgId ||
      this.activeScope.user_id !== userId
    ) {
      return [];
    }
    const now = Date.now();
    const all = await this.adapter.listAllEntries();
    const active: QueueEntryRecord[] = [];
    for (const entry of all) {
      if (entry.org_id !== orgId || entry.user_id !== userId) continue;
      const exp = Date.parse(entry.expires_at_utc);
      if (!Number.isNaN(exp) && exp <= now) {
        await this.adapter.deleteChunksForEntry(entry.id, orgId, userId);
        await this.adapter.deleteEntry(entry.entry_key);
        continue;
      }
      active.push(entry);
    }
    return active.sort((a, b) => a.created_at_utc.localeCompare(b.created_at_utc));
  }

  public async enqueue(input: EnqueueQueueItemInput): Promise<QueueEntryRecord> {
    if (
      !this.activeScope ||
      this.activeScope.org_id !== input.org_id ||
      this.activeScope.user_id !== input.user_id
    ) {
      throw new Error('Cannot enqueue item outside active authenticated (org_id, user_id) scope');
    }

    const entryKey = `${input.org_id}:${input.user_id}:${input.idempotency_key}`;
    const existing = await this.adapter.getEntry(entryKey);
    if (existing) {
      return existing;
    }

    if (
      input.duration_ms !== null &&
      input.duration_ms !== undefined &&
      input.duration_ms > this.maxDurationMs
    ) {
      throw new Error(
        `Capture duration ${input.duration_ms} ms exceeds offline queue cap (${this.maxDurationMs} ms)`
      );
    }

    const bytes = input.blobBytes ?? new Uint8Array(0);
    const existingEntries = await this.listEntries(input.org_id, input.user_id);
    const currentBytes = existingEntries.reduce((sum, e) => sum + e.total_byte_size, 0);

    // Enforce byte cap for media entries; manual_entry metadata stays permitted unless storage itself rejects
    if (bytes.byteLength > 0 && currentBytes + bytes.byteLength > this.maxTotalBytes) {
      this.quotaExceeded = true;
      this.mediaCaptureHalted = true;
      this.quotaWarning = `Offline media queue limit reached (${currentBytes + bytes.byteLength} > ${this.maxTotalBytes} bytes). Media capture halted — manual entry remains available.`;
      throw new QuotaExceededQueueError(this.quotaWarning);
    }

    const blobSha256 = bytes.byteLength > 0 ? await computeSha256Hex(bytes) : null;
    const chunks: QueueChunkRecord[] = [];

    if (bytes.byteLength > 0) {
      let seq = 1;
      for (let offset = 0; offset < bytes.byteLength; offset += this.chunkSizeBytes) {
        const slice = bytes.subarray(offset, Math.min(bytes.byteLength, offset + this.chunkSizeBytes));
        const chunkSha = await computeSha256Hex(slice);
        chunks.push({
          chunk_key: `${input.org_id}:${input.user_id}:${input.id}:${seq}`,
          org_id: input.org_id,
          user_id: input.user_id,
          entry_id: input.id,
          seq,
          byte_size: slice.byteLength,
          sha256: chunkSha,
          data: new Uint8Array(slice),
        });
        seq += 1;
      }
    }

    try {
      for (const chunk of chunks) {
        await this.adapter.putChunk(chunk);
      }

      const nowMs = Date.now();
      const record: QueueEntryRecord = {
        entry_key: entryKey,
        id: input.id,
        org_id: input.org_id,
        user_id: input.user_id,
        site_id: input.site_id,
        session_id: input.session_id,
        idempotency_key: input.idempotency_key,
        kind: input.kind,
        mime_type: input.mime_type,
        file_name: input.file_name,
        total_byte_size: bytes.byteLength,
        blob_sha256: blobSha256,
        chunk_count: chunks.length,
        duration_ms: input.duration_ms ?? null,
        sync_state: 'saved_local',
        attempts: 0,
        last_error: null,
        created_at_utc: new Date(nowMs).toISOString(),
        expires_at_utc: new Date(nowMs + (input.ttl_ms ?? DEFAULT_TTL_MS)).toISOString(),
        metadata: input.metadata ?? {},
      };
      await this.adapter.putEntry(record);
      return record;
    } catch (err) {
      // Roll back partial chunks on write failure
      await this.adapter.deleteChunksForEntry(input.id, input.org_id, input.user_id).catch(() => {});
      if (isQuotaExceededError(err)) {
        this.quotaExceeded = true;
        this.mediaCaptureHalted = true;
        this.quotaWarning =
          'Device storage quota exceeded (QuotaExceededError). Media capture halted — manual entry remains available.';
        throw new QuotaExceededQueueError(this.quotaWarning);
      }
      throw err;
    }
  }

  public async reassembleBlob(entry: QueueEntryRecord): Promise<Uint8Array | null> {
    if (entry.chunk_count === 0 || entry.total_byte_size === 0) {
      return null;
    }
    const chunks = await this.adapter.listChunksForEntry(entry.id, entry.org_id, entry.user_id);
    if (chunks.length !== entry.chunk_count) {
      throw new Error(
        `Missing offline chunks for ${entry.id}: expected ${entry.chunk_count}, got ${chunks.length}`
      );
    }
    const output = new Uint8Array(entry.total_byte_size);
    let offset = 0;
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i]!;
      if (chunk.seq !== i + 1) {
        throw new Error(`Chunk sequence mismatch for ${entry.id}: expected seq ${i + 1}, got ${chunk.seq}`);
      }
      const actualSha = await computeSha256Hex(chunk.data);
      if (actualSha !== chunk.sha256) {
        throw new Error(`Chunk checksum mismatch at seq ${chunk.seq} for ${entry.id}`);
      }
      output.set(chunk.data, offset);
      offset += chunk.data.byteLength;
    }
    if (entry.blob_sha256) {
      const fullSha = await computeSha256Hex(output);
      if (fullSha !== entry.blob_sha256) {
        throw new Error(`Full blob SHA-256 mismatch for ${entry.id}`);
      }
    }
    return output;
  }

  public async remapSessionId(
    orgId: string,
    userId: string,
    fromSessionId: string,
    toSessionId: string
  ): Promise<number> {
    const entries = await this.listEntries(orgId, userId);
    let updated = 0;
    for (const entry of entries) {
      if (entry.session_id === fromSessionId || entry.session_id === null) {
        await this.adapter.putEntry({
          ...entry,
          session_id: toSessionId,
        });
        updated += 1;
      }
    }
    return updated;
  }

  public async markConfirmedAndRemove(entry: QueueEntryRecord): Promise<void> {
    await this.adapter.deleteChunksForEntry(entry.id, entry.org_id, entry.user_id);
    await this.adapter.deleteEntry(entry.entry_key);
  }

  /**
   * Synchronizes all pending items for `(orgId, userId)` using each item's exact `idempotency_key`.
   * On 401/403 (`AuthRevokedSyncError` or HTTP status 401/403), halts sync immediately,
   * marks `auth_revoked_blocked = true`, and optionally cleans up local sensitive blobs per policy.
   */
  public async syncAll(
    orgId: string,
    userId: string,
    deliver: (ctx: SyncEntryContext) => Promise<'received_by_server' | 'confirmed'>,
    options: { cleanupOnRevocation?: boolean } = {}
  ): Promise<QueueSyncResult> {
    const items = await this.listEntries(orgId, userId);
    let syncedCount = 0;
    let failedCount = 0;
    const errors: string[] = [];

    for (const item of items) {
      if (this.authRevokedBlocked) break;
      try {
        const blob = await this.reassembleBlob(item);
        const ackState = await deliver({ entry: item, blob });
        if (ackState === 'confirmed' || ackState === 'received_by_server') {
          await this.markConfirmedAndRemove(item);
          syncedCount += 1;
        }
      } catch (err) {
        const status =
          err && typeof err === 'object' && 'status' in err
            ? Number((err as { status: unknown }).status)
            : null;
        if (err instanceof AuthRevokedSyncError || status === 401 || status === 403) {
          const msg = err instanceof Error ? err.message : `Authorization revoked (${status})`;
          this.authRevokedBlocked = true;
          this.authRevokedReason = msg;
          failedCount += 1;
          errors.push(msg);
          await this.adapter.putEntry({
            ...item,
            sync_state: 'auth_revoked',
            attempts: item.attempts + 1,
            last_error: msg,
          });
          if (options.cleanupOnRevocation) {
            await this.clearUserScope(orgId, userId);
          }
          break;
        }
        const msg = err instanceof Error ? err.message : String(err);
        failedCount += 1;
        errors.push(`${item.idempotency_key}: ${msg}`);
        await this.adapter.putEntry({
          ...item,
          sync_state: 'failed',
          attempts: item.attempts + 1,
          last_error: msg,
        });
      }
    }

    return {
      synced_count: syncedCount,
      failed_count: failedCount,
      auth_revoked_blocked: this.authRevokedBlocked,
      errors,
    };
  }
}
