import type {
  ApiErrorPayload,
  AuthMeResponse,
  ConfirmFieldObservationRequest,
  ConfirmFieldObservationResponse,
  CreateFieldSessionRequest,
  CreateUploadGrantRequest,
  CreateUploadGrantResponse,
  FieldCaptureSession,
  FieldSessionDetailResponse,
  FinalizeFieldSessionResponse,
  IngestCaptureEventRequest,
  IngestCaptureEventResponse,
  ListSitesResponse,
  Site,
  UploadPurpose,
  UploadResponse,
} from '@veriwaste/contracts';

export type FieldScanSurface = 'veriwaste_web' | 'base44_app';

export class FieldScanAdapterError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly traceId?: string;

  constructor(status: number, code: string, message: string, traceId?: string) {
    super(message);
    this.name = 'FieldScanAdapterError';
    this.status = status;
    this.code = code;
    this.traceId = traceId;
  }
}

export interface FieldScanApiAdapter {
  readonly surface: FieldScanSurface;
  readonly apiOrigin: string;
  getMe(): Promise<AuthMeResponse>;
  listSites(): Promise<Site[]>;
  createFieldSession(
    req: CreateFieldSessionRequest,
    idempotencyKey?: string
  ): Promise<FieldCaptureSession>;
  ingestCaptureEvent(
    sessionId: string,
    req: IngestCaptureEventRequest
  ): Promise<IngestCaptureEventResponse>;
  getFieldSession(sessionId: string): Promise<FieldSessionDetailResponse>;
  finalizeFieldSession(sessionId: string): Promise<FinalizeFieldSessionResponse>;
  confirmFieldObservation(
    observationId: string,
    req: ConfirmFieldObservationRequest
  ): Promise<ConfirmFieldObservationResponse>;
  createUploadGrant(req: CreateUploadGrantRequest): Promise<CreateUploadGrantResponse>;
  uploadWithGrant(params: {
    grant: CreateUploadGrantResponse;
    blob: Uint8Array;
    mimeType: string;
    filename: string;
    idempotencyKey: string;
  }): Promise<UploadResponse>;
  uploadDirect(params: {
    siteId: string;
    purpose: UploadPurpose;
    blob: Uint8Array;
    mimeType: string;
    filename: string;
    idempotencyKey: string;
  }): Promise<UploadResponse>;
}

export interface BaseAdapterOptions {
  apiOrigin?: string;
  fetchImpl?: typeof fetch;
  getCsrfToken?: () => string | null;
  setCsrfToken?: (token: string | null) => void;
  getBearerToken?: () => string | null;
}

function normalizeOrigin(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

abstract class HttpFieldScanAdapter implements FieldScanApiAdapter {
  public abstract readonly surface: FieldScanSurface;
  public readonly apiOrigin: string;
  protected readonly fetchImpl: typeof fetch;
  protected csrfToken: string | null = null;
  protected readonly getCsrfExternal?: () => string | null;
  protected readonly setCsrfExternal?: (token: string | null) => void;
  protected readonly getBearerExternal?: () => string | null;

  constructor(options: BaseAdapterOptions) {
    this.apiOrigin = normalizeOrigin(options.apiOrigin);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.getCsrfExternal = options.getCsrfToken;
    this.setCsrfExternal = options.setCsrfToken;
    this.getBearerExternal = options.getBearerToken;
  }

  protected resolveUrl(pathOrUrl: string): string {
    if (/^https?:\/\//i.test(pathOrUrl)) {
      return pathOrUrl;
    }
    const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
    return `${this.apiOrigin}${cleanPath}`;
  }

  protected currentCsrfToken(): string | null {
    return this.getCsrfExternal?.() ?? this.csrfToken;
  }

  protected updateCsrfToken(token: string | null): void {
    this.csrfToken = token;
    this.setCsrfExternal?.(token);
  }

  protected buildHeaders(options: {
    method: string;
    contentType?: string;
    idempotencyKey?: string;
  }): Record<string, string> {
    const headers: Record<string, string> = {};
    if (options.contentType) {
      headers['Content-Type'] = options.contentType;
    }
    const bearer = this.getBearerExternal?.();
    if (bearer) {
      headers['Authorization'] = `Bearer ${bearer}`;
    }
    if (options.method !== 'GET') {
      const csrf = this.currentCsrfToken();
      if (csrf) {
        headers['X-CSRF-Token'] = csrf;
      }
    }
    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }
    return headers;
  }

  protected async requestJson<T>(
    path: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: unknown;
      idempotencyKey?: string;
    } = {}
  ): Promise<T> {
    const method = options.method ?? 'GET';
    const headers = this.buildHeaders({
      method,
      contentType: options.body !== undefined ? 'application/json' : undefined,
      idempotencyKey: options.idempotencyKey,
    });
    const res = await this.fetchImpl(this.resolveUrl(path), {
      method,
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const traceId = res.headers.get('X-Trace-Id') ?? undefined;
    const text = await res.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { message: text };
      }
    }

    if (!res.ok) {
      const errPayload = parsed as Partial<ApiErrorPayload> | null;
      if (res.status === 401) {
        this.updateCsrfToken(null);
      }
      throw new FieldScanAdapterError(
        res.status,
        errPayload?.error?.code ?? `HTTP_${res.status}`,
        errPayload?.error?.message ?? `Request failed (${res.status})`,
        errPayload?.error?.trace_id ?? traceId
      );
    }

    return parsed as T;
  }

  async getMe(): Promise<AuthMeResponse> {
    const me = await this.requestJson<AuthMeResponse>('/api/v1/auth/me');
    if (me.csrf_token) {
      this.updateCsrfToken(me.csrf_token);
    }
    return me;
  }

  async listSites(): Promise<Site[]> {
    const data = await this.requestJson<ListSitesResponse | Site[]>('/api/v1/sites');
    return Array.isArray(data) ? data : data.sites;
  }

  createFieldSession(
    req: CreateFieldSessionRequest,
    idempotencyKey?: string
  ): Promise<FieldCaptureSession> {
    return this.requestJson<FieldCaptureSession>('/api/v1/field-sessions', {
      method: 'POST',
      body: req,
      idempotencyKey: idempotencyKey ?? req.client_session_key,
    });
  }

  ingestCaptureEvent(
    sessionId: string,
    req: IngestCaptureEventRequest
  ): Promise<IngestCaptureEventResponse> {
    return this.requestJson<IngestCaptureEventResponse>(
      `/api/v1/field-sessions/${encodeURIComponent(sessionId)}/events`,
      {
        method: 'POST',
        body: req,
        idempotencyKey: req.idempotency_key,
      }
    );
  }

  getFieldSession(sessionId: string): Promise<FieldSessionDetailResponse> {
    return this.requestJson<FieldSessionDetailResponse>(
      `/api/v1/field-sessions/${encodeURIComponent(sessionId)}`
    );
  }

  finalizeFieldSession(sessionId: string): Promise<FinalizeFieldSessionResponse> {
    return this.requestJson<FinalizeFieldSessionResponse>(
      `/api/v1/field-sessions/${encodeURIComponent(sessionId)}/finalize`,
      {
        method: 'POST',
        body: {},
      }
    );
  }

  confirmFieldObservation(
    observationId: string,
    req: ConfirmFieldObservationRequest
  ): Promise<ConfirmFieldObservationResponse> {
    return this.requestJson<ConfirmFieldObservationResponse>(
      `/api/v1/field-observations/${encodeURIComponent(observationId)}/confirm`,
      {
        method: 'POST',
        body: req,
      }
    );
  }

  createUploadGrant(req: CreateUploadGrantRequest): Promise<CreateUploadGrantResponse> {
    return this.requestJson<CreateUploadGrantResponse>('/api/v1/uploads/grants', {
      method: 'POST',
      body: req,
    });
  }

  async uploadWithGrant(params: {
    grant: CreateUploadGrantResponse;
    blob: Uint8Array;
    mimeType: string;
    filename: string;
    idempotencyKey: string;
  }): Promise<UploadResponse> {
    const copy = new Uint8Array(params.blob.byteLength);
    copy.set(params.blob);
    const fileBlob = new Blob([copy.buffer], { type: params.mimeType });
    const form = new FormData();
    form.append('upload_token', params.grant.upload_token);
    form.append('file', fileBlob, params.filename);

    const headers = this.buildHeaders({
      method: 'POST',
      idempotencyKey: params.idempotencyKey,
    });
    const res = await this.fetchImpl(this.resolveUrl(params.grant.upload_url), {
      method: 'POST',
      credentials: 'include',
      headers,
      body: form,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const errPayload = data as Partial<ApiErrorPayload> | null;
      throw new FieldScanAdapterError(
        res.status,
        errPayload?.error?.code ?? `HTTP_${res.status}`,
        errPayload?.error?.message ?? `Staged upload failed (${res.status})`,
        errPayload?.error?.trace_id
      );
    }
    return data as UploadResponse;
  }

  async uploadDirect(params: {
    siteId: string;
    purpose: UploadPurpose;
    blob: Uint8Array;
    mimeType: string;
    filename: string;
    idempotencyKey: string;
  }): Promise<UploadResponse> {
    const copy = new Uint8Array(params.blob.byteLength);
    copy.set(params.blob);
    const fileBlob = new Blob([copy.buffer], { type: params.mimeType });
    const form = new FormData();
    form.append('site_id', params.siteId);
    form.append('purpose', params.purpose);
    form.append('file', fileBlob, params.filename);

    const headers = this.buildHeaders({
      method: 'POST',
      idempotencyKey: params.idempotencyKey,
    });
    const res = await this.fetchImpl(this.resolveUrl('/api/v1/uploads'), {
      method: 'POST',
      credentials: 'include',
      headers,
      body: form,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const errPayload = data as Partial<ApiErrorPayload> | null;
      throw new FieldScanAdapterError(
        res.status,
        errPayload?.error?.code ?? `HTTP_${res.status}`,
        errPayload?.error?.message ?? `Upload failed (${res.status})`,
        errPayload?.error?.trace_id
      );
    }
    return data as UploadResponse;
  }
}

/**
 * Local VeriWaste Portal adapter (same-origin relative path by default, or explicit apiOrigin).
 * Contains zero hardcoded `localhost` URLs.
 */
export class VeriWasteLocalAdapter extends HttpFieldScanAdapter {
  public readonly surface = 'veriwaste_web' as const;

  constructor(options: BaseAdapterOptions = {}) {
    super(options);
  }
}

export interface Base44AdapterOptions extends BaseAdapterOptions {
  /** Configured VeriWaste API origin (e.g. from VITE_VERIWASTE_API_ORIGIN); never hardcoded localhost */
  apiOrigin: string;
}

/**
 * Portable Base44 operator surface adapter using configured API origin + credentials/Bearer bridge + CSRF.
 * Rejects missing apiOrigin so no accidental localhost fallback occurs (B44-04).
 */
export class Base44SdkAdapter extends HttpFieldScanAdapter {
  public readonly surface = 'base44_app' as const;

  constructor(options: Base44AdapterOptions) {
    const normalized = normalizeOrigin(options.apiOrigin);
    if (!normalized) {
      throw new Error(
        'Base44SdkAdapter requires a configured non-empty apiOrigin (VITE_VERIWASTE_API_ORIGIN)'
      );
    }
    super({ ...options, apiOrigin: normalized });
  }
}

export interface Base44SdkClientLike {
  auth?: {
    me(): Promise<{ id: string; email: string } | null>;
  };
  functions: {
    invoke(functionName: string, data?: Record<string, unknown>): Promise<{ data: unknown }>;
  };
}

export interface Base44FunctionsFieldScanAdapterOptions {
  client: Base44SdkClientLike;
  apiOrigin?: string;
}

function unwrapBase44FieldScanError(err: unknown, fallbackMessage: string): Error {
  if (err instanceof FieldScanAdapterError || err instanceof TypeError) {
    return err;
  }
  const e = err as {
    code?: string;
    status?: number;
    message?: string;
    response?: {
      status?: number;
      headers?: Record<string, string | undefined>;
      data?: {
        error?:
          | {
              code?: string;
              message?: string;
              trace_id?: string;
            }
          | string;
        message?: string;
      };
    };
  };

  if (
    !e?.response &&
    typeof e?.status !== 'number' &&
    (e?.code === 'ERR_NETWORK' || e?.message === 'Network Error')
  ) {
    return new TypeError(e.message || 'Network Error');
  }

  const status = e?.response?.status ?? e?.status ?? 500;
  const respError = e?.response?.data?.error;
  const code =
    typeof respError === 'object' && respError?.code
      ? respError.code
      : status === 401
        ? 'VW_UNAUTHENTICATED'
        : status === 403
          ? 'VW_FORBIDDEN'
          : `HTTP_${status}`;
  const message =
    (typeof respError === 'object' && respError?.message) ||
    (typeof respError === 'string' && respError) ||
    e?.response?.data?.message ||
    e?.message ||
    fallbackMessage;
  const traceId =
    (typeof respError === 'object' && respError?.trace_id) ||
    e?.response?.headers?.['x-trace-id'] ||
    e?.response?.headers?.['X-Trace-Id'] ||
    undefined;

  return new FieldScanAdapterError(status, code, message, traceId);
}

/**
 * Native Base44 Backend Functions adapter for FieldScan capture sessions.
 * Routes all operations through `@base44/sdk` `functions.invoke(...)` per FUNCTION_CONTRACT.md.
 */
export class Base44FunctionsFieldScanAdapter implements FieldScanApiAdapter {
  public readonly surface = 'base44_app' as const;
  public readonly apiOrigin: string;
  private readonly client: Base44SdkClientLike;

  constructor(options: Base44FunctionsFieldScanAdapterOptions) {
    this.client = options.client;
    this.apiOrigin = normalizeOrigin(options.apiOrigin);
  }

  private async invoke<T>(
    functionName: string,
    payload: Record<string, unknown>,
    fallbackMessage: string
  ): Promise<T> {
    try {
      const res = await this.client.functions.invoke(functionName, payload);
      return res.data as T;
    } catch (err) {
      throw unwrapBase44FieldScanError(err, fallbackMessage);
    }
  }

  getMe(): Promise<AuthMeResponse> {
    return this.invoke<AuthMeResponse>('vw-auth-health', { action: 'me' }, 'Failed to fetch user session');
  }

  async listSites(): Promise<Site[]> {
    const data = await this.invoke<ListSitesResponse | Site[]>(
      'vw-auth-health',
      { action: 'list_sites' },
      'Failed to load sites'
    );
    return Array.isArray(data) ? data : (data.sites ?? []);
  }

  createFieldSession(
    req: CreateFieldSessionRequest,
    idempotencyKey?: string
  ): Promise<FieldCaptureSession> {
    return this.invoke<FieldCaptureSession>(
      'vw-field-sessions',
      {
        action: 'create_session',
        ...req,
        idempotency_key: idempotencyKey ?? req.client_session_key,
      },
      'Failed to create field session'
    );
  }

  ingestCaptureEvent(
    sessionId: string,
    req: IngestCaptureEventRequest
  ): Promise<IngestCaptureEventResponse> {
    return this.invoke<IngestCaptureEventResponse>(
      'vw-field-sessions',
      {
        action: 'ingest_event',
        session_id: sessionId,
        ...req,
      },
      'Failed to ingest capture event'
    );
  }

  getFieldSession(sessionId: string): Promise<FieldSessionDetailResponse> {
    return this.invoke<FieldSessionDetailResponse>(
      'vw-field-sessions',
      {
        action: 'get_session',
        session_id: sessionId,
      },
      'Failed to load field session'
    );
  }

  finalizeFieldSession(sessionId: string): Promise<FinalizeFieldSessionResponse> {
    return this.invoke<FinalizeFieldSessionResponse>(
      'vw-field-sessions',
      {
        action: 'finalize_session',
        session_id: sessionId,
      },
      'Failed to finalize field session'
    );
  }

  confirmFieldObservation(
    observationId: string,
    req: ConfirmFieldObservationRequest
  ): Promise<ConfirmFieldObservationResponse> {
    const { action: confirmAction, ...rest } = req;
    return this.invoke<ConfirmFieldObservationResponse>(
      'vw-field-sessions',
      {
        action: 'confirm_observation',
        observation_id: observationId,
        confirm_action: confirmAction,
        ...rest,
      },
      'Failed to confirm field observation'
    );
  }

  createUploadGrant(req: CreateUploadGrantRequest): Promise<CreateUploadGrantResponse> {
    return this.invoke<CreateUploadGrantResponse>(
      'vw-uploads',
      {
        action: 'create_grant',
        ...req,
      },
      'Failed to create upload grant'
    );
  }

  uploadWithGrant(params: {
    grant: CreateUploadGrantResponse;
    blob: Uint8Array;
    mimeType: string;
    filename: string;
    idempotencyKey: string;
  }): Promise<UploadResponse> {
    const copy = new Uint8Array(params.blob.byteLength);
    copy.set(params.blob);
    const file = new File([copy], params.filename, {
      type: params.mimeType || 'application/octet-stream',
    });
    return this.invoke<UploadResponse>(
      'vw-uploads',
      {
        action: 'upload_staged',
        upload_token: params.grant.upload_token,
        file,
        idempotency_key: params.idempotencyKey,
      },
      'Staged upload failed'
    );
  }

  uploadDirect(params: {
    siteId: string;
    purpose: UploadPurpose;
    blob: Uint8Array;
    mimeType: string;
    filename: string;
    idempotencyKey: string;
  }): Promise<UploadResponse> {
    const copy = new Uint8Array(params.blob.byteLength);
    copy.set(params.blob);
    const file = new File([copy], params.filename, {
      type: params.mimeType || 'application/octet-stream',
    });
    return this.invoke<UploadResponse>(
      'vw-uploads',
      {
        action: 'upload_direct',
        site_id: params.siteId,
        purpose: params.purpose,
        file,
        idempotency_key: params.idempotencyKey,
      },
      'Upload failed'
    );
  }
}
