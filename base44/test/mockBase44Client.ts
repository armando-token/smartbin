import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Base44ClientLike, EntityStore, UpdateManyResult } from '../functions/vw-auth-health/runtime.ts';
import type { Base44AuthUser } from '../shared/rbac.ts';

type RecordRow = Record<string, unknown> & { id: string };

interface EntityPropertySchema {
  readonly type?: string;
  readonly format?: string;
  readonly enum?: readonly unknown[];
  readonly default?: unknown;
}

interface EntityJsonSchema {
  readonly name: string;
  readonly properties?: Record<string, EntityPropertySchema>;
  readonly required?: readonly string[];
  readonly rls?: {
    readonly create?: unknown;
    readonly read?: unknown;
    readonly update?: unknown;
    readonly delete?: unknown;
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENTITIES_DIR = path.resolve(__dirname, '../entities');

let cachedSchemas: Map<string, EntityJsonSchema> | null = null;

function loadEntitySchemas(): Map<string, EntityJsonSchema> {
  if (cachedSchemas) return cachedSchemas;
  const map = new Map<string, EntityJsonSchema>();
  if (existsSync(ENTITIES_DIR)) {
    for (const entry of readdirSync(ENTITIES_DIR)) {
      if (!entry.endsWith('.jsonc') && !entry.endsWith('.json')) continue;
      const raw = readFileSync(path.join(ENTITIES_DIR, entry), 'utf8');
      const parsed = JSON.parse(raw) as EntityJsonSchema;
      if (parsed?.name) {
        map.set(parsed.name, parsed);
      }
    }
  }
  cachedSchemas = map;
  return map;
}

function validateRecordFields(
  entityName: string,
  schema: EntityJsonSchema | undefined,
  fields: Record<string, unknown>,
  options: { checkRequired: boolean; applyDefaults: boolean }
): Record<string, unknown> {
  if (!schema) return fields;
  const out: Record<string, unknown> = { ...fields };
  const props = schema.properties ?? {};

  if (options.applyDefaults) {
    for (const [key, prop] of Object.entries(props)) {
      if (out[key] === undefined && prop.default !== undefined) {
        out[key] = structuredClone(prop.default);
      }
    }
  }

  if (options.checkRequired && Array.isArray(schema.required)) {
    for (const reqField of schema.required) {
      if (out[reqField] === undefined || out[reqField] === null) {
        throw new Error(`Error in field ${reqField}: Field required (${entityName})`);
      }
    }
  }

  for (const [key, val] of Object.entries(out)) {
    if (val === undefined || val === null) continue;
    const prop = props[key];
    if (!prop) continue;
    if (Array.isArray(prop.enum) && !prop.enum.includes(val)) {
      const allowed = prop.enum.map((x) => `'${String(x)}'`).join(' or ');
      throw new Error(
        `Error in field ${key}: Input should be ${allowed}, got '${String(val)}' (${entityName})`
      );
    }
  }

  return out;
}

function cloneRow<T>(val: T): T {
  return structuredClone(val);
}

function makeObjectId(seq: number): string {
  return seq.toString(16).padStart(24, '0');
}

function matchesQuery(row: RecordRow, query: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(query)) {
    if (expected === undefined) continue;
    const actual = row[key];
    if (
      expected !== null &&
      typeof expected === 'object' &&
      !Array.isArray(expected) &&
      '$in' in expected &&
      Array.isArray((expected as { $in: unknown[] }).$in)
    ) {
      const allowed = (expected as { $in: unknown[] }).$in;
      if (!allowed.includes(actual)) return false;
      continue;
    }
    if (actual !== expected) return false;
  }
  return true;
}

function sortRows(rows: RecordRow[], sort?: string): RecordRow[] {
  if (!sort) return rows;
  const desc = sort.startsWith('-');
  const field = desc ? sort.slice(1) : sort;
  return [...rows].sort((a, b) => {
    const va = a[field];
    const vb = b[field];
    let cmp = 0;
    if (typeof va === 'number' && typeof vb === 'number') {
      cmp = va - vb;
    } else {
      cmp = String(va ?? '').localeCompare(String(vb ?? ''));
    }
    return desc ? -cmp : cmp;
  });
}

export class InMemoryEntityStore implements EntityStore<Record<string, unknown>> {
  private rows: RecordRow[] = [];
  private seq = 1;
  private readonly entityName: string;
  private readonly schema: EntityJsonSchema | undefined;

  constructor(entityName: string) {
    this.entityName = entityName;
    this.schema = loadEntitySchemas().get(entityName);
  }

  clear(): void {
    this.rows = [];
    this.seq = 1;
  }

  seed(rows: Record<string, unknown>[]): void {
    for (const r of rows) {
      const id = typeof r.id === 'string' ? r.id : makeObjectId(this.seq++);
      const validated = validateRecordFields(this.entityName, this.schema, r, {
        checkRequired: true,
        applyDefaults: true,
      });
      this.rows.push(
        cloneRow({
          ...validated,
          id,
          created_date: r.created_date ?? r.created_at ?? new Date().toISOString(),
          updated_date: r.updated_date ?? r.updated_at ?? new Date().toISOString(),
        })
      );
    }
  }

  allRows(): RecordRow[] {
    return this.rows.map((r) => cloneRow(r));
  }

  async list(sort?: string, limit = 500, skip = 0): Promise<RecordRow[]> {
    const sorted = sortRows(this.rows, sort);
    return sorted.slice(skip, skip + limit).map((r) => cloneRow(r));
  }

  async filter(
    query: Record<string, unknown>,
    sort?: string,
    limit = 500,
    skip = 0
  ): Promise<RecordRow[]> {
    const matched = this.rows.filter((r) => matchesQuery(r, query));
    const sorted = sortRows(matched, sort);
    return sorted.slice(skip, skip + limit).map((r) => cloneRow(r));
  }

  async get(id: string): Promise<RecordRow | null> {
    const found = this.rows.find((r) => r.id === id);
    return found ? cloneRow(found) : null;
  }

  async create(data: Partial<Record<string, unknown>>): Promise<RecordRow> {
    const validated = validateRecordFields(
      this.entityName,
      this.schema,
      data as Record<string, unknown>,
      { checkRequired: true, applyDefaults: true }
    );
    const id = typeof data.id === 'string' ? data.id : makeObjectId(this.seq++);
    const now = new Date().toISOString();
    const row: RecordRow = cloneRow({
      ...validated,
      id,
      created_date: (data.created_date as string | undefined) ?? now,
      updated_date: (data.updated_date as string | undefined) ?? now,
    });
    this.rows.push(row);
    return cloneRow(row);
  }

  async update(id: string, data: Partial<Record<string, unknown>>): Promise<RecordRow> {
    if (this.schema?.rls?.update === false) {
      throw new Error(`Entity ${this.entityName} is append-only and cannot be updated`);
    }
    const validated = validateRecordFields(
      this.entityName,
      this.schema,
      data as Record<string, unknown>,
      { checkRequired: false, applyDefaults: false }
    );
    const idx = this.rows.findIndex((r) => r.id === id);
    if (idx === -1) {
      throw new Error(`${this.entityName}.update: record "${id}" not found`);
    }
    const existing = this.rows[idx]!;
    const next: RecordRow = cloneRow({
      ...existing,
      ...validated,
      id: existing.id,
      updated_date: (data.updated_date as string | undefined) ?? new Date().toISOString(),
    });
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) {
        delete next[k];
      }
    }
    this.rows[idx] = next;
    return cloneRow(next);
  }

  async updateMany(
    query: Record<string, unknown>,
    data: Record<string, Record<string, unknown>>
  ): Promise<UpdateManyResult> {
    if (this.schema?.rls?.update === false) {
      throw new Error(`Entity ${this.entityName} is append-only and cannot be updated`);
    }
    const setFields = validateRecordFields(
      this.entityName,
      this.schema,
      data.$set ?? {},
      { checkRequired: false, applyDefaults: false }
    );
    const unsetFields = data.$unset ?? {};
    let updated = 0;

    for (let i = 0; i < this.rows.length; i += 1) {
      const row = this.rows[i]!;
      if (!matchesQuery(row, query)) continue;
      const next: RecordRow = cloneRow({
        ...row,
        ...setFields,
        id: row.id,
        updated_date: new Date().toISOString(),
      });
      for (const k of Object.keys(unsetFields)) {
        delete next[k];
      }
      this.rows[i] = next;
      updated += 1;
    }

    return { success: true, updated };
  }

  async delete(id: string): Promise<{ success: boolean }> {
    if (this.schema?.rls?.delete === false) {
      throw new Error(`Entity ${this.entityName} is append-only and cannot be deleted`);
    }
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => r.id !== id);
    return { success: this.rows.length < before };
  }

  async count(query: Record<string, unknown> = {}): Promise<number> {
    return this.rows.filter((r) => matchesQuery(r, query)).length;
  }
}

export interface StoredPrivateFile {
  readonly file_uri: string;
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly mimeType: string;
}

export interface MockBase44Harness {
  client: Base44ClientLike;
  setCurrentUser: (user: Base44AuthUser | null) => void;
  store: (entityName: string) => InMemoryEntityStore;
  privateFiles: Map<string, StoredPrivateFile>;
  putPrivateFile: (fileUri: string, bytes: Uint8Array, filename: string, mimeType: string) => void;
  signedUrlPrefix: string;
}

export function createMockBase44Client(initialUser: Base44AuthUser | null = null): MockBase44Harness {
  let currentUser: Base44AuthUser | null = initialUser;
  const stores = new Map<string, InMemoryEntityStore>();
  const privateFiles = new Map<string, StoredPrivateFile>();
  const signedUrlPrefix = 'https://mock-private-storage.local/';
  let fileSeq = 1;

  const getStore = (name: string): InMemoryEntityStore => {
    let s = stores.get(name);
    if (!s) {
      s = new InMemoryEntityStore(name);
      stores.set(name, s);
    }
    return s;
  };

  const entitiesProxy = new Proxy<Record<string, EntityStore<Record<string, unknown>>>>(
    {},
    {
      get(_target, prop: string) {
        return getStore(prop);
      },
    }
  );

  const client: Base44ClientLike = {
    auth: {
      async me() {
        return currentUser ? { ...currentUser } : null;
      },
    },
    asServiceRole: {
      entities: entitiesProxy,
      integrations: {
        Core: {
          async UploadPrivateFile({ file }: { file: File }) {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const uri = `base44-private://obj-${fileSeq++}-${file.name || 'file.bin'}`;
            privateFiles.set(uri, {
              file_uri: uri,
              bytes,
              filename: file.name || 'file.bin',
              mimeType: file.type || 'application/octet-stream',
            });
            return { file_uri: uri };
          },
          async CreateFileSignedUrl({
            file_uri,
            expires_in = 300,
          }: {
            file_uri: string;
            expires_in?: number;
          }) {
            return {
              signed_url: `${signedUrlPrefix}${encodeURIComponent(file_uri)}?expires_in=${expires_in}`,
            };
          },
        },
      },
    },
  };

  return {
    client,
    setCurrentUser(user) {
      currentUser = user;
    },
    store: getStore,
    privateFiles,
    putPrivateFile(fileUri, bytes, filename, mimeType) {
      privateFiles.set(fileUri, { file_uri: fileUri, bytes, filename, mimeType });
    },
    signedUrlPrefix,
  };
}

export function installMockPrivateFetch(harness: MockBase44Harness): () => void {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(harness.signedUrlPrefix)) {
      const withoutPrefix = url.slice(harness.signedUrlPrefix.length);
      const qIdx = withoutPrefix.indexOf('?');
      const encodedUri = qIdx >= 0 ? withoutPrefix.slice(0, qIdx) : withoutPrefix;
      const fileUri = decodeURIComponent(encodedUri);
      const stored = harness.privateFiles.get(fileUri);
      if (!stored) {
        return new Response('Not found', { status: 404 });
      }
      const copy = new Uint8Array(stored.bytes.byteLength);
      copy.set(stored.bytes);
      return new Response(copy.buffer, {
        status: 200,
        headers: { 'Content-Type': stored.mimeType },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  return () => {
    globalThis.fetch = origFetch;
  };
}

export function makeJsonReq(
  body: Record<string, unknown>,
  headers: Record<string, string> = {}
): Request {
  return new Request('https://functions.base44.local/invoke', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

export function makeMultipartReq(
  fields: Record<string, string>,
  file: File,
  headers: Record<string, string> = {}
): Request {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    form.append(k, v);
  }
  form.append('file', file);
  return new Request('https://functions.base44.local/invoke', {
    method: 'POST',
    headers,
    body: form,
  });
}
