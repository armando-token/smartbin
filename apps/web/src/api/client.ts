import { createClient, getAccessToken } from '@base44/sdk';
import type {
  ActionVerificationReceipt,
  AgentTraceLog,
  ApiErrorPayload,
  ApproveDisputeRequest,
  AuditDetailResponse,
  AuditListItem,
  AuditOperationalView,
  AuthMeResponse,
  BinPhotoEvidence,
  CloseCorrectiveActionRequest,
  ConfirmEvidenceRequest,
  ConfirmEvidenceResponse,
  ContractReviewDto,
  CorrectiveActionDto,
  CreateAuditRequest,
  CreateAuditResponse,
  CreateContractReviewRequest,
  CreateCorrectiveActionRequest,
  CreateDepositClaimRequest,
  CreateDisputeRequest,
  CreateEvidenceRequest,
  CreateReportRequest,
  CreateReportResponse,
  CreateRscoMeasuredSampleRequest,
  CreateRscopPlanRequest,
  CreateWatchdogRuleRequest,
  CreateWeightTicketRequest,
  DemoPresenterStatus,
  DenyDisputeRequest,
  DepositBondClaimDto,
  DisputeAction,
  FactoryTemplateVersionDto,
  HealthLiveResponse,
  HealthReadyResponse,
  ListFactoryTemplatesResponse,
  ListSitesResponse,
  ListTariffsResponse,
  LoginRequest,
  LoginResponse,
  MunicipalTariffSnapshot,
  PublishContractReviewRequest,
  PublishContractReviewResponse,
  ReconcileDepositPaymentRequest,
  ReconcileDepositPaymentResponse,
  RecordCreditRequest,
  RecordCreditResponse,
  ReplayTraceResponse,
  ReportExportDto,
  ResolveEvidenceLinkRequest,
  RscoMeasuredSampleDto,
  RscoSiteSummaryResponse,
  RscopPlanDto,
  TariffSyncResponse,
  TraceTreeResponse,
  UpdateContractReviewClausesRequest,
  UploadPurpose,
  UploadResponse,
  VerifyTicketDestinationRequest,
  VoiceSimulateRequest,
  WatchdogAlertDto,
  WatchdogCenterResponse,
  WatchdogRuleDto,
  WatchdogSource,
  WatchdogSummaryDto,
  WeightTicket,
} from '@veriwaste/contracts';
import type {
  AssistantActionProposal,
  ListSupportTicketsResponse,
  ProposeAssistantActionResponse,
  SupportTicketCategory,
  SupportTicketDetailResponse,
  SupportTicketDto,
  SupportTicketMessageDto,
  SupportTicketPriority,
  SupportTicketSource,
  SupportTicketStatus,
  SupportTicketSummaryDto,
  WatchdogPendingClarification,
} from '../types/supportTickets';
import type {
  ClientRecordableEventType,
  CosmeticSlot,
  EquipCosmeticResponse,
  GamificationAwardDto,
  PulseSummaryResponse,
  PurchaseShopItemResponse,
  RecordGamificationActionResponse,
} from '@veriwaste/domain';
import type { SortingItemId } from '../utils/sortGuidance';
import { createClientUuid } from '../utils/format';

export type {
  ActionVerificationReceipt,
  AssistantActionProposal,
  CosmeticSlot,
  DemoPresenterStatus,
  EquipCosmeticResponse,
  GamificationAwardDto,
  ListSupportTicketsResponse,
  ProposeAssistantActionResponse,
  PulseSummaryResponse,
  PurchaseShopItemResponse,
  RecordGamificationActionResponse,
  SupportTicketCategory,
  SupportTicketDetailResponse,
  SupportTicketDto,
  SupportTicketMessageDto,
  SupportTicketPriority,
  SupportTicketSource,
  SupportTicketStatus,
  SupportTicketSummaryDto,
  WatchdogAlertDto,
  WatchdogCenterResponse,
  WatchdogPendingClarification,
  WatchdogRuleDto,
  WatchdogSource,
  WatchdogSummaryDto,
};

export interface MailboxMessageDto {
  id: string;
  org_id: string;
  dispute_id: string | null;
  outbox_id: string | null;
  recipient: string;
  subject: string;
  body_text: string;
  attachments: unknown[];
  channel_mode: string;
  external_ref: string | null;
  delivery_status: string;
  created_at: string;
}

export interface VoiceCallEventDto {
  id: string;
  org_id: string;
  dispute_id: string | null;
  call_sid: string;
  state: 'ringing' | 'joined' | 'transferred' | 'ended' | 'no_answer';
  dtmf_digit: string | null;
  human_joined: boolean;
  recording_blocked: boolean;
  created_at: string;
}

export interface ExtendedRscoSummary extends RscoSiteSummaryResponse {
  weight_tickets?: WeightTicket[];
  evidence?: BinPhotoEvidence[];
  reports?: ReportExportDto[];
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly traceId?: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    traceId?: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.traceId = traceId;
    this.details = details;
  }
}

export interface Base44RuntimeConfig {
  appId: string;
  appBaseUrl?: string;
  functionsVersion?: string;
}

export interface AskLlmResult {
  text: string;
  model: string;
}

export interface AskSpeechResult {
  audioBase64: string;
  mimeType: string;
  model: string;
  voice: string;
}

export interface LiveVoiceSessionResult {
  sessionId: string;
  sdp: string;
  expiresAt: string;
  environment: 'live' | 'draft';
  voiceModel: string;
  voice: string;
}

export interface DetectedLocationContext {
  source: 'gps' | 'manual';
  latitude: number;
  longitude: number;
  city: string;
  state: string;
  country: string;
  is_san_francisco: boolean;
  nearest_site_id: string | null;
  nearest_site_name: string | null;
  distance_km: number | null;
  auto_matched_site: boolean;
  jurisdiction_label: string;
  detected_at: string;
}

export interface CameraVisionResult {
  detected_item: string;
  matched_sf_rule_id: SortingItemId | null;
  visible_bin_stream: 'recycling' | 'compost' | 'trash' | 'mixed' | 'none' | 'unclear';
  recommended_bin: 'recycling' | 'compost' | 'trash' | 'abstain';
  matched_bin_id: string | null;
  is_wrong_bin: boolean;
  confidence: number;
  fill_band: '0_25' | '25_50' | '50_75' | '75_100' | 'overflow';
  quality_status: 'ok' | 'blurry' | 'dark' | 'occluded' | 'unreadable';
  material_codes: string[];
  headline: string;
  action_instruction: string;
  spoken_feedback: string;
  source_url: string | null;
  source_label: string | null;
  abstained: boolean;
  abstain_reason: string | null;
  model: string;
  analyzed_at: string;
}

export interface Base44WebClient {
  auth: {
    me(): Promise<{ id: string; email: string } | null>;
    loginViaEmailPassword(email: string, password: string): Promise<unknown>;
    loginWithProvider(provider: string, fromUrl?: string): void;
    logout(redirectUrl?: string): void;
  };
  functions: {
    invoke(
      functionName: string,
      data?: Record<string, unknown>
    ): Promise<{ data: unknown; headers?: Record<string, string | undefined> }>;
  };
  integrations?: {
    Core?: {
      InvokeLLM?: (params: { prompt: string; model?: string }) => Promise<unknown>;
    };
  };
}

// In-memory CSRF token ONLY (never persisted to localStorage/sessionStorage)
let inMemoryCsrfToken: string | null = null;
let lastTraceId: string | null = null;
let cachedBase44Client: Base44WebClient | null = null;
let cachedBase44ConfigKey: string | null = null;

export function getInMemoryCsrfToken(): string | null {
  return inMemoryCsrfToken;
}

export function setInMemoryCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

export function getLastTraceId(): string | null {
  return lastTraceId;
}

export function resetBase44ClientCache(): void {
  cachedBase44Client = null;
  cachedBase44ConfigKey = null;
}

export function getBase44RuntimeConfig(): Base44RuntimeConfig | null {
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      : undefined;
  const procEnv = (
    globalThis as unknown as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env;

  const appId = (metaEnv?.VITE_BASE44_APP_ID || procEnv?.VITE_BASE44_APP_ID || '').trim();
  if (!appId) {
    return null;
  }
  const appBaseUrl =
    (metaEnv?.VITE_BASE44_APP_BASE_URL || procEnv?.VITE_BASE44_APP_BASE_URL || '').trim() ||
    undefined;
  const functionsVersion =
    (
      metaEnv?.VITE_BASE44_FUNCTIONS_VERSION ||
      procEnv?.VITE_BASE44_FUNCTIONS_VERSION ||
      ''
    ).trim() || undefined;
  return {
    appId,
    ...(appBaseUrl ? { appBaseUrl } : {}),
    ...(functionsVersion ? { functionsVersion } : {}),
  };
}

export function isBase44Mode(): boolean {
  return getBase44RuntimeConfig() !== null;
}

export function getBase44Client(): Base44WebClient | null {
  const cfg = getBase44RuntimeConfig();
  if (!cfg) {
    resetBase44ClientCache();
    return null;
  }
  const token = typeof window !== 'undefined' ? getAccessToken() : undefined;
  const configKey = `${cfg.appId}|${cfg.appBaseUrl ?? ''}|${cfg.functionsVersion ?? ''}|${token ?? ''}`;
  if (cachedBase44Client && cachedBase44ConfigKey === configKey) {
    return cachedBase44Client;
  }
  cachedBase44Client = createClient({
    appId: cfg.appId,
    token: token ?? undefined,
    serverUrl: '',
    ...(cfg.appBaseUrl ? { appBaseUrl: cfg.appBaseUrl } : {}),
    ...(cfg.functionsVersion ? { functionsVersion: cfg.functionsVersion } : {}),
  } as Parameters<typeof createClient>[0]) as unknown as Base44WebClient;
  cachedBase44ConfigKey = configKey;
  return cachedBase44Client;
}

function unwrapBase44Error(err: unknown, fallbackMessage: string): Error {
  if (err instanceof ApiClientError || err instanceof TypeError) {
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
              details?: Record<string, unknown>;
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
  const headerTraceId =
    e?.response?.headers?.['x-trace-id'] ?? e?.response?.headers?.['X-Trace-Id'];
  const traceId =
    (typeof respError === 'object' && respError?.trace_id) || headerTraceId || undefined;
  if (traceId) {
    lastTraceId = traceId;
  }
  if (status === 401) {
    inMemoryCsrfToken = null;
  }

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
  const details =
    typeof respError === 'object' && respError?.details ? respError.details : undefined;

  return new ApiClientError(status, code, message, traceId, details);
}

async function invokeBase44<T>(
  functionName: string,
  payload: Record<string, unknown>,
  fallbackMessage: string
): Promise<T> {
  const client = getBase44Client();
  if (!client) {
    throw new ApiClientError(500, 'VW_VALIDATION_ERROR', 'Base44 client is not configured');
  }
  try {
    const res = await client.functions.invoke(functionName, payload);
    const traceHeader = res.headers?.['x-trace-id'] ?? res.headers?.['X-Trace-Id'];
    if (traceHeader) {
      lastTraceId = traceHeader;
    }
    return res.data as T;
  } catch (err) {
    throw unwrapBase44Error(err, fallbackMessage);
  }
}

async function requestJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    idempotencyKey?: string;
    skipCsrf?: boolean;
  } = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (!options.skipCsrf && method !== 'GET' && inMemoryCsrfToken) {
    headers['X-CSRF-Token'] = inMemoryCsrfToken;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const res = await fetch(path, {
    method,
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const traceHeader = res.headers.get('X-Trace-Id');
  if (traceHeader) {
    lastTraceId = traceHeader;
  }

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
      inMemoryCsrfToken = null;
    }
    throw new ApiClientError(
      res.status,
      errPayload?.error?.code ?? `HTTP_${res.status}`,
      errPayload?.error?.message ?? `Request failed (${res.status})`,
      errPayload?.error?.trace_id ?? traceHeader ?? undefined,
      errPayload?.error?.details
    );
  }

  return parsed as T;
}

export const apiClient = {
  // Health
  getHealthLive(): Promise<HealthLiveResponse> {
    if (isBase44Mode()) {
      return invokeBase44<HealthLiveResponse>(
        'vw-auth-health',
        { action: 'health_live' },
        'Health live check failed'
      );
    }
    return requestJson<HealthLiveResponse>('/health/live');
  },

  getHealthReady(): Promise<HealthReadyResponse> {
    if (isBase44Mode()) {
      return invokeBase44<HealthReadyResponse>(
        'vw-auth-health',
        { action: 'health_ready' },
        'Health ready check failed'
      );
    }
    return requestJson<HealthReadyResponse>('/health/ready');
  },

  // Auth
  async login(payload: LoginRequest): Promise<LoginResponse> {
    const client = getBase44Client();
    if (client) {
      try {
        await client.auth.loginViaEmailPassword(payload.email.trim(), payload.password);
        const me = await invokeBase44<AuthMeResponse>(
          'vw-auth-health',
          { action: 'me' },
          'Failed to resolve VeriWaste access profile'
        );
        setInMemoryCsrfToken(me.csrf_token);
        return me;
      } catch (err) {
        throw unwrapBase44Error(err, 'Sign in failed');
      }
    }
    const data = await requestJson<LoginResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: payload,
      skipCsrf: true,
    });
    setInMemoryCsrfToken(data.csrf_token);
    return data;
  },

  loginWithGoogle(): void {
    const client = getBase44Client();
    if (!client) return;
    const returnUrl = typeof window !== 'undefined' ? window.location.href : undefined;
    client.auth.loginWithProvider('google', returnUrl);
  },

  async logout(): Promise<void> {
    const client = getBase44Client();
    if (client) {
      setInMemoryCsrfToken(null);
      const redirectUrl = typeof window !== 'undefined' ? window.location.origin : undefined;
      client.auth.logout(redirectUrl);
      return;
    }
    try {
      await requestJson<{ ok?: boolean }>('/api/v1/auth/logout', {
        method: 'POST',
        body: {},
      });
    } finally {
      setInMemoryCsrfToken(null);
    }
  },

  async getMe(): Promise<AuthMeResponse> {
    const client = getBase44Client();
    if (client) {
      try {
        if (typeof window !== 'undefined' && getAccessToken()) {
          try {
            await client.auth.me();
          } catch {
            // Fall through to server session / scoped public guest
          }
        }
        const me = await invokeBase44<AuthMeResponse>(
          'vw-auth-health',
          { action: 'me' },
          'Unable to verify VeriWaste session'
        );
        setInMemoryCsrfToken(me.csrf_token);
        return me;
      } catch (err) {
        setInMemoryCsrfToken(null);
        throw unwrapBase44Error(err, 'Unable to verify Base44 session');
      }
    }
    const data = await requestJson<AuthMeResponse>('/api/v1/auth/me');
    setInMemoryCsrfToken(data.csrf_token);
    return data;
  },

  // Sites
  async listSites(): Promise<ListSitesResponse> {
    if (isBase44Mode()) {
      const data = await invokeBase44<ListSitesResponse | ListSitesResponse['sites']>(
        'vw-auth-health',
        { action: 'list_sites' },
        'Failed to load sites'
      );
      return Array.isArray(data) ? { sites: data } : data;
    }
    const data = await requestJson<ListSitesResponse | ListSitesResponse['sites']>('/api/v1/sites');
    return Array.isArray(data) ? { sites: data } : data;
  },

  // Uploads (multipart with Idempotency-Key + X-CSRF-Token)
  async uploadFile(params: {
    siteId: string;
    purpose: UploadPurpose;
    file: Blob;
    filename: string;
    idempotencyKey?: string;
  }): Promise<UploadResponse> {
    const idempotencyKey = params.idempotencyKey ?? createClientUuid();

    if (isBase44Mode()) {
      const fileObj = new File([params.file], params.filename, {
        type: params.file.type || 'application/octet-stream',
      });
      return invokeBase44<UploadResponse>(
        'vw-uploads',
        {
          action: 'upload_direct',
          site_id: params.siteId,
          purpose: params.purpose,
          file: fileObj,
          idempotency_key: idempotencyKey,
        },
        'Upload failed'
      );
    }

    const form = new FormData();
    form.append('site_id', params.siteId);
    form.append('purpose', params.purpose);
    form.append('file', params.file, params.filename);

    const headers: Record<string, string> = {
      'Idempotency-Key': idempotencyKey,
    };
    if (inMemoryCsrfToken) {
      headers['X-CSRF-Token'] = inMemoryCsrfToken;
    }

    const res = await fetch('/api/v1/uploads', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: form,
    });

    const traceHeader = res.headers.get('X-Trace-Id');
    if (traceHeader) lastTraceId = traceHeader;

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const errPayload = data as Partial<ApiErrorPayload> | null;
      throw new ApiClientError(
        res.status,
        errPayload?.error?.code ?? `HTTP_${res.status}`,
        errPayload?.error?.message ?? `Upload failed (${res.status})`,
        errPayload?.error?.trace_id ?? traceHeader ?? undefined,
        errPayload?.error?.details
      );
    }

    return data as UploadResponse;
  },

  getObjectDownloadUrl(objectId: string): string {
    return `/api/v1/objects/${encodeURIComponent(objectId)}/download`;
  },

  async getObjectSignedUrl(objectId: string): Promise<string> {
    if (isBase44Mode()) {
      const res = await invokeBase44<{ signed_url: string; expires_in?: number }>(
        'vw-uploads',
        { action: 'get_signed_url', object_id: objectId },
        'Failed to resolve signed download URL'
      );
      return res.signed_url;
    }
    return this.getObjectDownloadUrl(objectId);
  },

  // Audits
  createAudit(payload: CreateAuditRequest, idempotencyKey?: string): Promise<CreateAuditResponse> {
    const key = idempotencyKey ?? createClientUuid();
    if (isBase44Mode()) {
      return invokeBase44<CreateAuditResponse>(
        'vw-audits',
        { action: 'create_audit', ...payload, idempotency_key: key },
        'Failed to create audit'
      );
    }
    return requestJson<CreateAuditResponse>('/api/v1/audits', {
      method: 'POST',
      body: payload,
      idempotencyKey: key,
    });
  },

  // Contract Reviews (DEF-05)
  createContractReview(payload: CreateContractReviewRequest): Promise<ContractReviewDto> {
    if (isBase44Mode()) {
      return invokeBase44<ContractReviewDto>(
        'vw-contracts',
        { action: 'create_review', ...payload },
        'Failed to create contract review'
      );
    }
    return requestJson<ContractReviewDto>('/api/v1/contracts/reviews', {
      method: 'POST',
      body: payload,
      idempotencyKey: createClientUuid(),
    });
  },

  async listContractReviews(): Promise<ContractReviewDto[]> {
    if (isBase44Mode()) {
      const data = await invokeBase44<ContractReviewDto[] | { reviews: ContractReviewDto[] }>(
        'vw-contracts',
        { action: 'list_reviews' },
        'Failed to list contract reviews'
      );
      return Array.isArray(data) ? data : (data.reviews ?? []);
    }
    const data = await requestJson<ContractReviewDto[] | { reviews: ContractReviewDto[] }>(
      '/api/v1/contracts/reviews'
    );
    return Array.isArray(data) ? data : (data.reviews ?? []);
  },

  getContractReview(reviewId: string): Promise<ContractReviewDto> {
    if (isBase44Mode()) {
      return invokeBase44<ContractReviewDto>(
        'vw-contracts',
        { action: 'get_review', review_id: reviewId },
        'Failed to load contract review'
      );
    }
    return requestJson<ContractReviewDto>(
      `/api/v1/contracts/reviews/${encodeURIComponent(reviewId)}`
    );
  },

  updateContractReviewClauses(
    reviewId: string,
    payload: UpdateContractReviewClausesRequest
  ): Promise<ContractReviewDto> {
    if (isBase44Mode()) {
      return invokeBase44<ContractReviewDto>(
        'vw-contracts',
        { action: 'update_clauses', review_id: reviewId, ...payload },
        'Failed to update contract review clauses'
      );
    }
    return requestJson<ContractReviewDto>(
      `/api/v1/contracts/reviews/${encodeURIComponent(reviewId)}`,
      {
        method: 'PATCH',
        body: payload,
      }
    );
  },

  publishContractReview(
    reviewId: string,
    payload: PublishContractReviewRequest
  ): Promise<PublishContractReviewResponse> {
    if (isBase44Mode()) {
      return invokeBase44<PublishContractReviewResponse>(
        'vw-contracts',
        { action: 'publish_review', review_id: reviewId, ...payload },
        'Failed to publish contract review'
      );
    }
    return requestJson<PublishContractReviewResponse>(
      `/api/v1/contracts/reviews/${encodeURIComponent(reviewId)}/publish`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  async listAudits(): Promise<AuditListItem[]> {
    if (isBase44Mode()) {
      const data = await invokeBase44<AuditListItem[] | { audits: AuditListItem[] }>(
        'vw-audits',
        { action: 'list_audits' },
        'Failed to load audits'
      );
      return Array.isArray(data) ? data : (data.audits ?? []);
    }
    const data = await requestJson<AuditListItem[] | { audits: AuditListItem[] }>('/api/v1/audits');
    return Array.isArray(data) ? data : (data.audits ?? []);
  },

  getAuditDetail(auditId: string): Promise<AuditDetailResponse | AuditOperationalView> {
    if (isBase44Mode()) {
      return invokeBase44<AuditDetailResponse | AuditOperationalView>(
        'vw-audits',
        { action: 'get_audit_detail', audit_id: auditId },
        'Failed to load audit detail'
      );
    }
    return requestJson<AuditDetailResponse | AuditOperationalView>(
      `/api/v1/audits/${encodeURIComponent(auditId)}`
    );
  },

  // Evidence
  createEvidence(
    payload: CreateEvidenceRequest,
    idempotencyKey: string
  ): Promise<BinPhotoEvidence> {
    if (isBase44Mode()) {
      return invokeBase44<BinPhotoEvidence>(
        'vw-evidence',
        { action: 'create_evidence', ...payload, idempotency_key: idempotencyKey },
        'Failed to create evidence'
      );
    }
    return requestJson<BinPhotoEvidence>('/api/v1/evidence', {
      method: 'POST',
      body: payload,
      idempotencyKey,
    });
  },

  confirmEvidence(
    evidenceId: string,
    payload: ConfirmEvidenceRequest
  ): Promise<ConfirmEvidenceResponse & { gamification_award?: GamificationAwardDto | null }> {
    if (isBase44Mode()) {
      return invokeBase44<
        ConfirmEvidenceResponse & { gamification_award?: GamificationAwardDto | null }
      >(
        'vw-evidence',
        { action: 'confirm_evidence', evidence_id: evidenceId, ...payload },
        'Failed to confirm evidence'
      );
    }
    return requestJson<
      ConfirmEvidenceResponse & { gamification_award?: GamificationAwardDto | null }
    >(
      `/api/v1/evidence/${encodeURIComponent(evidenceId)}/confirm`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  resolveEvidenceLink(
    linkId: string,
    payload: ResolveEvidenceLinkRequest
  ): Promise<unknown> {
    if (isBase44Mode()) {
      return invokeBase44(
        'vw-evidence',
        { action: 'resolve_evidence_link', link_id: linkId, ...payload },
        'Failed to resolve evidence link'
      );
    }
    return requestJson(`/api/v1/evidence/links/${encodeURIComponent(linkId)}/resolve`, {
      method: 'POST',
      body: payload,
    });
  },

  // Tariffs
  async listTariffs(): Promise<MunicipalTariffSnapshot[]> {
    if (isBase44Mode()) {
      const data = await invokeBase44<ListTariffsResponse | MunicipalTariffSnapshot[]>(
        'vw-reports-tariffs',
        { action: 'list_tariffs' },
        'Failed to load tariffs'
      );
      return Array.isArray(data) ? data : (data.snapshots ?? []);
    }
    const data = await requestJson<ListTariffsResponse | MunicipalTariffSnapshot[]>('/api/v1/tariffs');
    return Array.isArray(data) ? data : (data.snapshots ?? []);
  },

  syncTariffs(): Promise<TariffSyncResponse> {
    if (isBase44Mode()) {
      return invokeBase44<TariffSyncResponse>(
        'vw-reports-tariffs',
        { action: 'sync_tariffs' },
        'Tariff sync failed'
      );
    }
    return requestJson<TariffSyncResponse>('/api/v1/tariffs/sync', {
      method: 'POST',
      body: {},
    });
  },

  publishTariffSnapshot(snapshotId: string): Promise<MunicipalTariffSnapshot> {
    if (isBase44Mode()) {
      return invokeBase44<MunicipalTariffSnapshot>(
        'vw-reports-tariffs',
        { action: 'publish_tariff_snapshot', snapshot_id: snapshotId },
        'Failed to publish tariff snapshot'
      );
    }
    return requestJson<MunicipalTariffSnapshot>(
      `/api/v1/tariffs/snapshots/${encodeURIComponent(snapshotId)}/publish`,
      {
        method: 'POST',
        body: {},
      }
    );
  },

  // Disputes
  createDispute(payload: CreateDisputeRequest): Promise<DisputeAction> {
    if (isBase44Mode()) {
      return invokeBase44<DisputeAction>(
        'vw-disputes',
        { action: 'create_dispute', ...payload },
        'Failed to create dispute'
      );
    }
    return requestJson<DisputeAction>('/api/v1/disputes', {
      method: 'POST',
      body: payload,
      idempotencyKey: createClientUuid(),
    });
  },

  approveDispute(disputeId: string, payload: ApproveDisputeRequest): Promise<DisputeAction> {
    if (isBase44Mode()) {
      return invokeBase44<DisputeAction>(
        'vw-disputes',
        { action: 'approve_dispute', dispute_id: disputeId, ...payload },
        'Failed to approve dispute'
      );
    }
    return requestJson<DisputeAction>(
      `/api/v1/disputes/${encodeURIComponent(disputeId)}/approve`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  recordDisputeCredit(
    disputeId: string,
    payload: RecordCreditRequest
  ): Promise<RecordCreditResponse> {
    if (isBase44Mode()) {
      return invokeBase44<RecordCreditResponse>(
        'vw-disputes',
        { action: 'record_credit', dispute_id: disputeId, ...payload },
        'Failed to record dispute credit'
      );
    }
    return requestJson<RecordCreditResponse>(
      `/api/v1/disputes/${encodeURIComponent(disputeId)}/credits`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  denyDispute(disputeId: string, payload: DenyDisputeRequest): Promise<DisputeAction> {
    if (isBase44Mode()) {
      return invokeBase44<DisputeAction>(
        'vw-disputes',
        { action: 'deny_dispute', dispute_id: disputeId, ...payload },
        'Failed to deny dispute'
      );
    }
    return requestJson<DisputeAction>(
      `/api/v1/disputes/${encodeURIComponent(disputeId)}/deny`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  // RSCO & Zero Waste
  getRscoSiteSummary(siteId: string): Promise<ExtendedRscoSummary> {
    if (isBase44Mode()) {
      return invokeBase44<ExtendedRscoSummary>(
        'vw-rsco-deposits',
        { action: 'get_rsco_summary', site_id: siteId },
        'Failed to load RSCO summary'
      );
    }
    return requestJson<ExtendedRscoSummary>(`/api/v1/rsco/${encodeURIComponent(siteId)}`);
  },

  createWeightTicket(payload: CreateWeightTicketRequest): Promise<WeightTicket> {
    if (isBase44Mode()) {
      return invokeBase44<WeightTicket>(
        'vw-rsco-deposits',
        { action: 'create_weight_ticket', ...payload },
        'Failed to create weight ticket'
      );
    }
    return requestJson<WeightTicket>('/api/v1/weight-tickets', {
      method: 'POST',
      body: payload,
    });
  },

  verifyTicketDestination(
    ticketId: string,
    payload: VerifyTicketDestinationRequest
  ): Promise<WeightTicket> {
    if (isBase44Mode()) {
      return invokeBase44<WeightTicket>(
        'vw-rsco-deposits',
        { action: 'verify_ticket_destination', ticket_id: ticketId, ...payload },
        'Failed to verify ticket destination'
      );
    }
    return requestJson<WeightTicket>(
      `/api/v1/weight-tickets/${encodeURIComponent(ticketId)}/verify-destination`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  async listDepositClaims(siteId?: string): Promise<DepositBondClaimDto[]> {
    if (isBase44Mode()) {
      const data = await invokeBase44<DepositBondClaimDto[] | { claims: DepositBondClaimDto[] }>(
        'vw-rsco-deposits',
        { action: 'list_deposit_claims', ...(siteId ? { site_id: siteId } : {}) },
        'Failed to load deposit claims'
      );
      return Array.isArray(data) ? data : (data.claims ?? []);
    }
    const query = siteId ? `?site_id=${encodeURIComponent(siteId)}` : '';
    const data = await requestJson<DepositBondClaimDto[] | { claims: DepositBondClaimDto[] }>(
      `/api/v1/deposits${query}`
    );
    return Array.isArray(data) ? data : (data.claims ?? []);
  },

  createDepositClaim(payload: CreateDepositClaimRequest): Promise<DepositBondClaimDto> {
    if (isBase44Mode()) {
      return invokeBase44<DepositBondClaimDto>(
        'vw-rsco-deposits',
        { action: 'create_deposit_claim', ...payload },
        'Failed to create deposit claim'
      );
    }
    return requestJson<DepositBondClaimDto>('/api/v1/deposits', {
      method: 'POST',
      body: payload,
      idempotencyKey: createClientUuid(),
    });
  },

  reconcileDepositPayment(
    claimId: string,
    payload: ReconcileDepositPaymentRequest,
    idempotencyKey?: string
  ): Promise<ReconcileDepositPaymentResponse> {
    const key = idempotencyKey ?? createClientUuid();
    if (isBase44Mode()) {
      return invokeBase44<ReconcileDepositPaymentResponse>(
        'vw-rsco-deposits',
        {
          action: 'reconcile_deposit_payment',
          claim_id: claimId,
          ...payload,
          idempotency_key: key,
        },
        'Failed to reconcile deposit payment'
      );
    }
    return requestJson<ReconcileDepositPaymentResponse>(
      `/api/v1/deposits/${encodeURIComponent(claimId)}/reconcile-payment`,
      {
        method: 'POST',
        body: payload,
        idempotencyKey: key,
      }
    );
  },

  createCorrectiveAction(
    payload: CreateCorrectiveActionRequest
  ): Promise<CorrectiveActionDto> {
    if (isBase44Mode()) {
      return invokeBase44<CorrectiveActionDto>(
        'vw-rsco-deposits',
        { action: 'create_corrective_action', ...payload },
        'Failed to create corrective action'
      );
    }
    return requestJson<CorrectiveActionDto>('/api/v1/corrective-actions', {
      method: 'POST',
      body: payload,
    });
  },

  closeCorrectiveAction(
    actionId: string,
    payload: CloseCorrectiveActionRequest
  ): Promise<CorrectiveActionDto> {
    if (isBase44Mode()) {
      return invokeBase44<CorrectiveActionDto>(
        'vw-rsco-deposits',
        { action: 'close_corrective_action', action_id: actionId, ...payload },
        'Failed to close corrective action'
      );
    }
    return requestJson<CorrectiveActionDto>(
      `/api/v1/corrective-actions/${encodeURIComponent(actionId)}/close`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  createRscoMeasuredSample(
    siteId: string,
    payload: CreateRscoMeasuredSampleRequest
  ): Promise<RscoMeasuredSampleDto> {
    if (isBase44Mode()) {
      return invokeBase44<RscoMeasuredSampleDto>(
        'vw-rsco-deposits',
        { action: 'create_rsco_sample', site_id: siteId, ...payload },
        'Failed to record measured sample'
      );
    }
    return requestJson<RscoMeasuredSampleDto>(
      `/api/v1/rsco/${encodeURIComponent(siteId)}/samples`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  createRscopPlan(payload: CreateRscopPlanRequest): Promise<RscopPlanDto> {
    if (isBase44Mode()) {
      return invokeBase44<RscopPlanDto>(
        'vw-rsco-deposits',
        { action: 'create_rscop_plan', ...payload },
        'Failed to create RSCOP plan'
      );
    }
    return requestJson<RscopPlanDto>('/api/v1/rscop-plans', {
      method: 'POST',
      body: payload,
    });
  },

  // Reports
  createReport(payload: CreateReportRequest): Promise<CreateReportResponse> {
    if (isBase44Mode()) {
      return invokeBase44<CreateReportResponse>(
        'vw-reports-tariffs',
        { action: 'create_report', ...payload },
        'Failed to create report'
      );
    }
    return requestJson<CreateReportResponse>('/api/v1/reports', {
      method: 'POST',
      body: payload,
    });
  },

  getReportExportUrl(reportId: string): string {
    return `/api/v1/reports/${encodeURIComponent(reportId)}/export`;
  },

  async getReportExportSignedUrl(reportId: string): Promise<string> {
    if (isBase44Mode()) {
      const res = await invokeBase44<{
        signed_url: string;
        expires_in?: number;
        filename?: string;
        package_sha256?: string;
      }>(
        'vw-reports-tariffs',
        { action: 'get_export_signed_url', report_id: reportId },
        'Failed to resolve report export signed URL'
      );
      return res.signed_url;
    }
    return this.getReportExportUrl(reportId);
  },

  // Traces & Replay
  async listTraces(filters?: {
    site_id?: string;
    run_id?: string;
    decision?: string;
    is_replay?: boolean;
  }): Promise<AgentTraceLog[]> {
    if (isBase44Mode()) {
      const data = await invokeBase44<AgentTraceLog[] | { traces: AgentTraceLog[] }>(
        'vw-ops-agents',
        {
          action: 'list_traces',
          ...(filters?.site_id ? { site_id: filters.site_id } : {}),
          ...(filters?.run_id ? { run_id: filters.run_id } : {}),
          ...(filters?.decision && filters.decision !== 'ALL'
            ? { decision: filters.decision }
            : {}),
          ...(filters?.is_replay !== undefined ? { is_replay: filters.is_replay } : {}),
        },
        'Failed to load traces'
      );
      return Array.isArray(data) ? data : (data.traces ?? []);
    }
    const qs = new URLSearchParams();
    if (filters?.site_id) qs.set('site_id', filters.site_id);
    if (filters?.run_id) qs.set('run_id', filters.run_id);
    if (filters?.decision && filters.decision !== 'ALL') qs.set('decision', filters.decision);
    if (filters?.is_replay !== undefined) qs.set('is_replay', String(filters.is_replay));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    const data = await requestJson<AgentTraceLog[] | { traces: AgentTraceLog[] }>(
      `/api/v1/traces${query}`
    );
    return Array.isArray(data) ? data : (data.traces ?? []);
  },

  getTraceTree(traceId: string): Promise<TraceTreeResponse> {
    if (isBase44Mode()) {
      return invokeBase44<TraceTreeResponse>(
        'vw-ops-agents',
        { action: 'get_trace_tree', trace_id: traceId },
        'Failed to load trace tree'
      );
    }
    return requestJson<TraceTreeResponse>(`/api/v1/traces/${encodeURIComponent(traceId)}`);
  },

  replayTrace(traceId: string): Promise<ReplayTraceResponse> {
    if (isBase44Mode()) {
      return invokeBase44<ReplayTraceResponse>(
        'vw-ops-agents',
        { action: 'replay_trace', trace_id: traceId },
        'Failed to replay trace'
      );
    }
    return requestJson<ReplayTraceResponse>(
      `/api/v1/traces/${encodeURIComponent(traceId)}/replay`,
      {
        method: 'POST',
        body: {},
      }
    );
  },

  // Factory Templates
  async listFactoryTemplates(): Promise<FactoryTemplateVersionDto[]> {
    if (isBase44Mode()) {
      const data = await invokeBase44<ListFactoryTemplatesResponse | FactoryTemplateVersionDto[]>(
        'vw-ops-agents',
        { action: 'list_factory_templates' },
        'Failed to load factory templates'
      );
      return Array.isArray(data) ? data : (data.templates ?? []);
    }
    const data = await requestJson<ListFactoryTemplatesResponse | FactoryTemplateVersionDto[]>(
      '/api/v1/factory/templates'
    );
    return Array.isArray(data) ? data : (data.templates ?? []);
  },

  promoteFactoryTemplate(
    templateName: string,
    version: string,
    target_status: FactoryTemplateVersionDto['status'],
    reason: string
  ): Promise<FactoryTemplateVersionDto> {
    if (isBase44Mode()) {
      return invokeBase44<FactoryTemplateVersionDto>(
        'vw-ops-agents',
        {
          action: 'promote_factory_template',
          template_name: templateName,
          version,
          target_status,
          reason,
        },
        'Failed to promote factory template'
      );
    }
    return requestJson<FactoryTemplateVersionDto>(
      `/api/v1/factory/templates/${encodeURIComponent(templateName)}/${encodeURIComponent(version)}/promote`,
      {
        method: 'POST',
        body: { target_status, reason },
      }
    );
  },

  rollbackFactoryTemplate(
    templateName: string,
    version: string,
    target_version: string,
    reason: string
  ): Promise<FactoryTemplateVersionDto> {
    if (isBase44Mode()) {
      return invokeBase44<FactoryTemplateVersionDto>(
        'vw-ops-agents',
        {
          action: 'rollback_factory_template',
          template_name: templateName,
          version,
          target_version,
          reason,
        },
        'Failed to rollback factory template'
      );
    }
    return requestJson<FactoryTemplateVersionDto>(
      `/api/v1/factory/templates/${encodeURIComponent(templateName)}/${encodeURIComponent(version)}/rollback`,
      {
        method: 'POST',
        body: { target_version, reason },
      }
    );
  },

  // Local Channel Simulators
  async listMailbox(): Promise<MailboxMessageDto[]> {
    if (isBase44Mode()) {
      const data = await invokeBase44<MailboxMessageDto[] | { messages: MailboxMessageDto[] }>(
        'vw-ops-agents',
        { action: 'list_mailbox' },
        'Failed to load mailbox'
      );
      return Array.isArray(data) ? data : (data.messages ?? []);
    }
    const data = await requestJson<MailboxMessageDto[] | { messages: MailboxMessageDto[] }>(
      '/api/v1/mailbox'
    );
    return Array.isArray(data) ? data : (data.messages ?? []);
  },

  simulateVoiceCall(payload: VoiceSimulateRequest): Promise<VoiceCallEventDto> {
    if (isBase44Mode()) {
      const { action: voiceAction, ...rest } = payload;
      return invokeBase44<VoiceCallEventDto>(
        'vw-ops-agents',
        { action: 'simulate_voice_call', voice_action: voiceAction, ...rest },
        'Voice call simulation failed'
      );
    }
    return requestJson<VoiceCallEventDto>('/api/v1/voice/simulate', {
      method: 'POST',
      body: payload,
    });
  },

  async invokeAskLlm(
    prompt: string,
    options?: { locale?: 'es' | 'en'; voiceMode?: boolean }
  ): Promise<AskLlmResult | null> {
    if (!isBase44Mode()) {
      return null;
    }

    const unwrap = (val: unknown, depth = 0): string | null => {
      if (depth > 3 || val == null) return null;
      if (typeof val === 'string') {
        const clean = val.trim();
        return clean.length > 0 ? clean : null;
      }
      if (typeof val === 'object') {
        const rec = val as Record<string, unknown>;
        for (const k of ['response', 'output', 'text', 'content', 'answer', 'message', 'data']) {
          if (k in rec) {
            const found = unwrap(rec[k], depth + 1);
            if (found) return found;
          }
        }
      }
      return null;
    };

    try {
      const res = await invokeBase44<{ text?: string | null; model?: string | null }>(
        'vw-ops-agents',
        {
          action: 'ask_assistant_llm',
          prompt,
          locale: options?.locale ?? 'en',
          voice_mode: Boolean(options?.voiceMode),
        },
        'Ask LLM failed'
      );
      const clean = typeof res?.text === 'string' ? res.text.trim() : '';
      if (clean.length > 0) {
        return {
          text: clean,
          model: typeof res.model === 'string' && res.model.trim() ? res.model.trim() : 'gemini_3_8_flash',
        };
      }
    } catch (err) {
      if (typeof console !== 'undefined') {
        console.warn('[AskVeriWaste] backend ask_assistant_llm failed:', err);
      }
    }

    const client = getBase44Client();
    const invoke = client?.integrations?.Core?.InvokeLLM;
    if (!invoke) {
      return null;
    }
    try {
      const res = await invoke({ prompt });
      const fallbackText = unwrap(res);
      return fallbackText ? { text: fallbackText, model: 'default' } : null;
    } catch (err) {
      if (typeof console !== 'undefined') {
        console.warn('[AskVeriWaste] Core.InvokeLLM failed:', err);
      }
      return null;
    }
  },

  async synthesizeAskSpeech(text: string, locale: 'es' | 'en' = 'en'): Promise<AskSpeechResult | null> {
    if (!isBase44Mode()) {
      return null;
    }
    const clean = text.trim();
    if (!clean) {
      return null;
    }
    try {
      const res = await invokeBase44<{
        audio_base64?: string;
        mime_type?: string;
        model?: string;
        voice?: string;
      }>(
        'vw-ops-agents',
        {
          action: 'ask_assistant_tts',
          text: clean,
          locale,
        },
        'Ask TTS failed'
      );
      if (typeof res?.audio_base64 === 'string' && res.audio_base64.trim().length > 0) {
        return {
          audioBase64: res.audio_base64.trim(),
          mimeType: typeof res.mime_type === 'string' && res.mime_type ? res.mime_type : 'audio/mpeg',
          model: typeof res.model === 'string' && res.model ? res.model : 'gpt_4o_mini_tts',
          voice: typeof res.voice === 'string' && res.voice ? res.voice : 'nova',
        };
      }
      return null;
    } catch (err) {
      if (typeof console !== 'undefined') {
        console.warn('[AskVeriWaste] ask_assistant_tts failed:', err);
      }
      return null;
    }
  },

  async resolveLocationContext(params: {
    latitude: number;
    longitude: number;
  }): Promise<DetectedLocationContext> {
    if (!isBase44Mode()) {
      throw new ApiClientError(503, 'VW_UNAVAILABLE', 'Location detection requires an active SmartBin connection.');
    }
    return invokeBase44<DetectedLocationContext>(
      'vw-ops-agents',
      {
        action: 'resolve_location_context',
        latitude: params.latitude,
        longitude: params.longitude,
      },
      'Location detection failed'
    );
  },

  async analyzeCameraFrame(params: {
    imageBase64: string;
    mimeType?: string;
    siteId: string;
    locale?: 'en' | 'es';
    detectedLocation?: DetectedLocationContext | null;
  }): Promise<CameraVisionResult> {
    if (!isBase44Mode()) {
      throw new ApiClientError(503, 'VW_UNAVAILABLE', 'AI Camera Vision requires an active SmartBin connection.');
    }
    return invokeBase44<CameraVisionResult>(
      'vw-ops-agents',
      {
        action: 'analyze_camera_frame',
        image_base64: params.imageBase64,
        mime_type: params.mimeType ?? 'image/jpeg',
        site_id: params.siteId,
        locale: params.locale ?? 'en',
        ...(params.detectedLocation ? { detected_location: params.detectedLocation } : {}),
      },
      'Camera AI vision analysis failed'
    );
  },

  async createLiveVoiceSession(params: {
    sdp: string;
    selectedSiteId?: string;
    selectedAuditId?: string | null;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    cameraVision?: CameraVisionResult | null;
    detectedLocation?: DetectedLocationContext | null;
    cameraLiveActive?: boolean;
    uploadedPhotoName?: string | null;
    activeTab?: string;
  }): Promise<LiveVoiceSessionResult | null> {
    if (!isBase44Mode()) {
      return null;
    }
    try {
      const res = await invokeBase44<{
        ok?: boolean;
        sessionId?: string;
        sdp?: string;
        expiresAt?: string;
        environment?: 'live' | 'draft';
        voiceModel?: string;
        voice?: string;
      }>(
        'vw-ops-agents',
        {
          action: 'create_live_voice_session',
          sdp: params.sdp,
          ...(params.selectedSiteId ? { selected_site_id: params.selectedSiteId } : {}),
          ...(params.selectedAuditId ? { selected_audit_id: params.selectedAuditId } : {}),
          ...(params.history ? { history: params.history } : {}),
          ...(params.cameraVision ? { camera_vision: params.cameraVision } : {}),
          ...(params.detectedLocation ? { detected_location: params.detectedLocation } : {}),
          ...(params.cameraLiveActive !== undefined
            ? { camera_live_active: params.cameraLiveActive }
            : {}),
          ...(params.uploadedPhotoName ? { uploaded_photo_name: params.uploadedPhotoName } : {}),
          ...(params.activeTab ? { active_tab: params.activeTab } : {}),
        },
        'Create live voice session failed'
      );
      if (res?.ok && typeof res.sdp === 'string' && typeof res.sessionId === 'string') {
        return {
          sessionId: res.sessionId,
          sdp: res.sdp,
          expiresAt: res.expiresAt ?? '',
          environment: res.environment === 'draft' ? 'draft' : 'live',
          voiceModel: res.voiceModel ?? 'gpt_live_1',
          voice: res.voice ?? 'cedar',
        };
      }
      return null;
    } catch (err) {
      if (typeof console !== 'undefined') {
        console.warn('[AskVeriWaste] create_live_voice_session failed:', err);
      }
      return null;
    }
  },

  async endLiveVoiceSession(sessionId: string): Promise<void> {
    if (!isBase44Mode() || !sessionId) {
      return;
    }
    try {
      await invokeBase44(
        'vw-ops-agents',
        {
          action: 'end_live_voice_session',
          session_id: sessionId,
        },
        'End live voice session failed'
      );
    } catch {
      // Best-effort remote cleanup
    }
  },

  async getPulseSummary(
    siteId: string,
    detectedLocation?: DetectedLocationContext | null
  ): Promise<PulseSummaryResponse> {
    if (!isBase44Mode()) {
      throw new ApiClientError(503, 'VW_UNAVAILABLE', 'SmartBin Pulse requires an active SmartBin connection.');
    }
    return invokeBase44<PulseSummaryResponse>(
      'vw-gamification',
      {
        action: 'get_pulse_summary',
        site_id: siteId,
        ...(detectedLocation ? { detected_location: detectedLocation } : {}),
      },
      'Failed to load SmartBin Pulse summary'
    );
  },

  async recordGamificationAction(params: {
    siteId: string;
    eventType: ClientRecordableEventType;
    itemId?: string;
    sourceRefId?: string;
    idempotencyKey?: string;
    metadata?: Record<string, unknown>;
  }): Promise<RecordGamificationActionResponse> {
    if (!isBase44Mode()) {
      throw new ApiClientError(503, 'VW_UNAVAILABLE', 'SmartBin Pulse requires an active SmartBin connection.');
    }
    return invokeBase44<RecordGamificationActionResponse>(
      'vw-gamification',
      {
        action: 'record_verified_action',
        site_id: params.siteId,
        event_type: params.eventType,
        idempotency_key: params.idempotencyKey ?? createClientUuid(),
        ...(params.itemId ? { item_id: params.itemId } : {}),
        ...(params.sourceRefId ? { source_ref_id: params.sourceRefId } : {}),
        ...(params.metadata ? { metadata: params.metadata } : {}),
      },
      'Failed to record verified sorting reward'
    );
  },

  async claimDailyQuest(siteId: string): Promise<RecordGamificationActionResponse> {
    if (!isBase44Mode()) {
      throw new ApiClientError(503, 'VW_UNAVAILABLE', 'SmartBin Pulse requires an active SmartBin connection.');
    }
    return invokeBase44<RecordGamificationActionResponse>(
      'vw-gamification',
      { action: 'claim_daily_quest', site_id: siteId },
      'Failed to claim daily quest reward'
    );
  },

  async claimBlockQuest(siteId: string): Promise<RecordGamificationActionResponse> {
    if (!isBase44Mode()) {
      throw new ApiClientError(503, 'VW_UNAVAILABLE', 'SmartBin Pulse requires an active SmartBin connection.');
    }
    return invokeBase44<RecordGamificationActionResponse>(
      'vw-gamification',
      { action: 'claim_block_quest', site_id: siteId },
      'Failed to claim block goal bonus'
    );
  },

  async purchaseShopItem(params: {
    itemId: string;
    expectedVersion: number;
    idempotencyKey?: string;
    autoEquip?: boolean;
  }): Promise<PurchaseShopItemResponse> {
    if (!isBase44Mode()) {
      throw new ApiClientError(503, 'VW_UNAVAILABLE', 'SmartBin Shop requires an active SmartBin connection.');
    }
    return invokeBase44<PurchaseShopItemResponse>(
      'vw-gamification',
      {
        action: 'purchase_shop_item',
        item_id: params.itemId,
        expected_version: params.expectedVersion,
        idempotency_key: params.idempotencyKey ?? createClientUuid(),
        auto_equip: params.autoEquip ?? true,
      },
      'Failed to purchase item from SmartBin Shop'
    );
  },

  async equipCosmetic(params: {
    slot: CosmeticSlot;
    itemId: string | null;
    expectedVersion: number;
  }): Promise<EquipCosmeticResponse> {
    if (!isBase44Mode()) {
      throw new ApiClientError(503, 'VW_UNAVAILABLE', 'SmartBin Shop requires an active SmartBin connection.');
    }
    return invokeBase44<EquipCosmeticResponse>(
      'vw-gamification',
      {
        action: 'equip_cosmetic',
        slot: params.slot,
        item_id: params.itemId,
        expected_version: params.expectedVersion,
      },
      'Failed to equip cosmetic item'
    );
  },

  // Support & Central Operations Tickets
  async listSupportTickets(params?: {
    siteId?: string;
    status?: SupportTicketStatus;
    auditId?: string;
  }): Promise<ListSupportTicketsResponse> {
    if (isBase44Mode()) {
      return invokeBase44<ListSupportTicketsResponse>(
        'vw-ops-agents',
        {
          action: 'list_support_tickets',
          ...(params?.siteId ? { site_id: params.siteId } : {}),
          ...(params?.status ? { status: params.status } : {}),
          ...(params?.auditId ? { audit_id: params.auditId } : {}),
        },
        'Failed to load support tickets'
      );
    }
    return localPreviewListTickets(params);
  },

  async getSupportTicket(
    ticketId: string,
    options?: { markRead?: boolean }
  ): Promise<SupportTicketDetailResponse> {
    if (isBase44Mode()) {
      return invokeBase44<SupportTicketDetailResponse>(
        'vw-ops-agents',
        {
          action: 'get_support_ticket',
          ticket_id: ticketId,
          mark_read: Boolean(options?.markRead),
        },
        'Failed to load support ticket details'
      );
    }
    return localPreviewGetTicket(ticketId, options);
  },

  async createSupportTicket(payload: {
    site_id: string;
    title: string;
    description: string;
    category: SupportTicketCategory;
    priority: SupportTicketPriority;
    audit_id?: string | null;
    dispute_id?: string | null;
    source?: SupportTicketSource;
  }): Promise<SupportTicketDetailResponse> {
    if (isBase44Mode()) {
      return invokeBase44<SupportTicketDetailResponse>(
        'vw-ops-agents',
        {
          action: 'create_support_ticket',
          site_id: payload.site_id,
          title: payload.title,
          description: payload.description,
          category: payload.category,
          priority: payload.priority,
          ...(payload.audit_id ? { audit_id: payload.audit_id } : {}),
          ...(payload.dispute_id ? { dispute_id: payload.dispute_id } : {}),
          ...(payload.source ? { source: payload.source } : {}),
        },
        'Failed to create support ticket'
      );
    }
    return localPreviewCreateTicket(payload);
  },

  async replySupportTicket(
    ticketId: string,
    payload: {
      message: string;
      as_central_ops?: boolean;
      next_status?: SupportTicketStatus;
      resolution_summary?: string;
      source?: SupportTicketSource;
    }
  ): Promise<{
    ticket: SupportTicketDto;
    message: SupportTicketMessageDto;
    verification?: ActionVerificationReceipt;
  }> {
    if (isBase44Mode()) {
      return invokeBase44<{
        ticket: SupportTicketDto;
        message: SupportTicketMessageDto;
        verification?: ActionVerificationReceipt;
      }>(
        'vw-ops-agents',
        {
          action: 'reply_support_ticket',
          ticket_id: ticketId,
          message: payload.message,
          ...(payload.as_central_ops !== undefined ? { as_central_ops: payload.as_central_ops } : {}),
          ...(payload.next_status ? { next_status: payload.next_status } : {}),
          ...(payload.resolution_summary ? { resolution_summary: payload.resolution_summary } : {}),
          ...(payload.source ? { source: payload.source } : {}),
        },
        'Failed to post ticket reply'
      );
    }
    return localPreviewReplyTicket(ticketId, payload);
  },

  async updateSupportTicketStatus(
    ticketId: string,
    payload: {
      status: SupportTicketStatus;
      resolution_summary?: string;
      priority?: SupportTicketPriority;
      expected_version?: number;
    }
  ): Promise<{
    ticket: SupportTicketDto;
    system_message: SupportTicketMessageDto;
    verification?: ActionVerificationReceipt;
  }> {
    if (isBase44Mode()) {
      return invokeBase44<{
        ticket: SupportTicketDto;
        system_message: SupportTicketMessageDto;
        verification?: ActionVerificationReceipt;
      }>(
        'vw-ops-agents',
        {
          action: 'update_support_ticket_status',
          ticket_id: ticketId,
          status: payload.status,
          ...(payload.resolution_summary ? { resolution_summary: payload.resolution_summary } : {}),
          ...(payload.priority ? { priority: payload.priority } : {}),
          ...(payload.expected_version !== undefined
            ? { expected_version: payload.expected_version }
            : {}),
        },
        'Failed to update ticket status'
      );
    }
    return localPreviewUpdateTicketStatus(ticketId, payload);
  },

  async proposeAssistantAction(payload: {
    utterance: string;
    selected_site_id?: string;
    selected_audit_id?: string | null;
    source?: 'ask_chat' | 'voice_live';
    pending_clarification?: WatchdogPendingClarification | null;
    recent_history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  }): Promise<ProposeAssistantActionResponse> {
    if (isBase44Mode()) {
      return invokeBase44<ProposeAssistantActionResponse>(
        'vw-ops-agents',
        {
          action: 'propose_assistant_action',
          utterance: payload.utterance,
          ...(payload.selected_site_id ? { selected_site_id: payload.selected_site_id } : {}),
          ...(payload.selected_audit_id ? { selected_audit_id: payload.selected_audit_id } : {}),
          ...(payload.source ? { source: payload.source } : {}),
          ...(payload.pending_clarification
            ? { pending_clarification: payload.pending_clarification }
            : {}),
          ...(payload.recent_history && payload.recent_history.length > 0
            ? { recent_history: payload.recent_history.slice(-6) }
            : {}),
        },
        'Failed to prepare assistant action'
      );
    }
    return { has_action: false, proposal: null };
  },

  async getDemoPresenterStatus(): Promise<DemoPresenterStatus> {
    if (isBase44Mode()) {
      return invokeBase44<DemoPresenterStatus>(
        'vw-auth-health',
        { action: 'demo_presenter_status' },
        'Failed to verify demo presenter authorization'
      );
    }
    try {
      return await requestJson<DemoPresenterStatus>('/api/v1/auth/demo-presenter-status');
    } catch {
      const me = await this.getMe().catch(() => null);
      const allowedEmails = new Set([
        'silvaguizado_arman01@student.smc.edu',
        'armando.silva.guizado@gmail.com',
        'soma.admin@veriwaste.local',
      ]);
      const verifiedOrgPairs = new Set([
        '00000000-0000-4000-8000-000000000101:org_soma',
        '11111111-1111-4111-8111-111111111111:synthetic-soma',
      ]);
      const orgVerified = Boolean(
        me && me.org.is_synthetic === true && verifiedOrgPairs.has(`${me.org.id}:${me.org.slug}`)
      );
      const presenterVerified = Boolean(
        me &&
          me.role === 'admin_smartwaste' &&
          allowedEmails.has(me.user.email.trim().toLowerCase())
      );
      const enabled = orgVerified && presenterVerified;
      return {
        enabled,
        allowed_personas: enabled ? ['worker', 'supervisor'] : [],
        default_persona: enabled ? 'worker' : null,
        org_verified: orgVerified,
        presenter_verified: presenterVerified,
      };
    }
  },

  async listWatchdogs(params?: { site_id?: string }): Promise<WatchdogCenterResponse> {
    if (isBase44Mode()) {
      return invokeBase44<WatchdogCenterResponse>(
        'vw-ops-agents',
        {
          action: 'list_watchdogs',
          ...(params?.site_id ? { site_id: params.site_id } : {}),
        },
        'Failed to load Watchdog Center'
      );
    }
    return localPreviewListWatchdogs(params);
  },

  async createWatchdogRule(
    payload: CreateWatchdogRuleRequest
  ): Promise<{
    rule: WatchdogRuleDto;
    alert: WatchdogAlertDto | null;
    verification?: ActionVerificationReceipt;
  }> {
    if (isBase44Mode()) {
      return invokeBase44<{
        rule: WatchdogRuleDto;
        alert: WatchdogAlertDto | null;
        verification?: ActionVerificationReceipt;
      }>(
        'vw-ops-agents',
        {
          action: 'create_watchdog_rule',
          site_id: payload.site_id,
          metric: payload.metric ?? 'daily_measured_weight_kg',
          threshold_kg: payload.threshold_kg ?? 0,
          ...(payload.threshold_minor !== undefined
            ? { threshold_minor: payload.threshold_minor }
            : {}),
          ...(payload.name ? { name: payload.name } : {}),
          ...(payload.source ? { source: payload.source } : {}),
        },
        'Failed to create watchdog rule'
      );
    }
    return localPreviewCreateWatchdog(payload);
  },

  async runWatchdogCheck(ruleId?: string): Promise<{
    rule?: WatchdogRuleDto;
    alert?: WatchdogAlertDto | null;
    rules?: WatchdogRuleDto[];
    alerts?: WatchdogAlertDto[];
    summary?: WatchdogSummaryDto;
    checked_count?: number;
    verified_at?: string;
    verification?: ActionVerificationReceipt;
  }> {
    if (isBase44Mode()) {
      return invokeBase44(
        'vw-ops-agents',
        {
          action: 'run_watchdog_check',
          ...(ruleId ? { rule_id: ruleId } : {}),
        },
        'Failed to run live watchdog verification check'
      );
    }
    return localPreviewRunWatchdogCheck(ruleId);
  },

  async toggleWatchdogRule(
    ruleId: string,
    payload: { status: 'active' | 'paused'; expected_version?: number }
  ): Promise<{ rule: WatchdogRuleDto; alert: WatchdogAlertDto | null }> {
    if (isBase44Mode()) {
      return invokeBase44<{ rule: WatchdogRuleDto; alert: WatchdogAlertDto | null }>(
        'vw-ops-agents',
        {
          action: 'toggle_watchdog_rule',
          rule_id: ruleId,
          status: payload.status,
          ...(payload.expected_version !== undefined
            ? { expected_version: payload.expected_version }
            : {}),
        },
        'Failed to update watchdog rule status'
      );
    }
    return localPreviewToggleWatchdog(ruleId, payload);
  },

  async acknowledgeWatchdogAlert(
    alertId: string,
    payload?: { expected_version?: number }
  ): Promise<{ alert: WatchdogAlertDto }> {
    if (isBase44Mode()) {
      return invokeBase44<{ alert: WatchdogAlertDto }>(
        'vw-ops-agents',
        {
          action: 'acknowledge_watchdog_alert',
          alert_id: alertId,
          ...(payload?.expected_version !== undefined
            ? { expected_version: payload.expected_version }
            : {}),
        },
        'Failed to acknowledge watchdog alert'
      );
    }
    return localPreviewAckWatchdogAlert(alertId);
  },
};

// Local preview in-memory support ticket store (used ONLY when !isBase44Mode())
const LOCAL_SEED_TICKET_ID = '99999999-9999-4999-8999-999999999001';
const LOCAL_SEED_SITE_ID = '33333333-3333-4333-8333-333333333331';
const localTicketStore: SupportTicketDto[] = [
  {
    id: LOCAL_SEED_TICKET_ID,
    org_id: '11111111-1111-4111-8111-111111111111',
    site_id: LOCAL_SEED_SITE_ID,
    site_name: 'SoMa Main Plaza',
    ticket_code: 'VW-TKT-001',
    title: 'Billing Rectification · VW-FIN-01 Diversion Discount',
    category: 'billing_dispute',
    priority: 'high',
    status: 'in_review',
    description:
      'Requesting Central Operations review of the 75% diversion discount mismatch ($100.00 overcharge) on invoice VW-FIN-01.',
    audit_id: '55555555-5555-4555-8555-555555555551',
    invoice_number: 'VW-FIN-01',
    dispute_id: null,
    source: 'manual',
    requested_by_user_id: '22222222-2222-4222-8222-222222222221',
    requested_by_name: 'SoMa Admin',
    requested_by_role: 'admin_smartwaste',
    assigned_team: 'Central Operations',
    resolution_summary: null,
    unread_for_requester: true,
    last_reply_by: 'Central Operations',
    last_reply_at: '2026-12-04T17:15:00Z',
    message_count: 2,
    expected_version: 2,
    created_at: '2026-12-04T16:40:00Z',
    updated_at: '2026-12-04T17:15:00Z',
  },
];

const localTicketMessages = new Map<string, SupportTicketMessageDto[]>([
  [
    LOCAL_SEED_TICKET_ID,
    [
      {
        id: '99999999-9999-4999-8999-999999999101',
        ticket_id: LOCAL_SEED_TICKET_ID,
        author_user_id: '22222222-2222-4222-8222-222222222221',
        author_name: 'SoMa Admin',
        author_role: 'admin_smartwaste',
        author_side: 'requester',
        body: 'Requesting Central Operations review of the 75% diversion discount mismatch ($100.00 overcharge) on invoice VW-FIN-01.',
        source: 'manual',
        created_at: '2026-12-04T16:40:00Z',
      },
      {
        id: '99999999-9999-4999-8999-999999999102',
        ticket_id: LOCAL_SEED_TICKET_ID,
        author_user_id: 'central-ops',
        author_name: 'Central Operations',
        author_role: 'admin_smartwaste',
        author_side: 'central_ops',
        body: 'Central Operations received this claim and verified contract clause §4.1. Escalating credit note review with carrier billing.',
        source: 'manual',
        created_at: '2026-12-04T17:15:00Z',
      },
    ],
  ],
]);

function summarizeLocalTickets(tickets: SupportTicketDto[]): SupportTicketSummaryDto {
  return {
    total: tickets.length,
    open: tickets.filter((t) => t.status === 'open').length,
    in_review: tickets.filter((t) => t.status === 'in_review').length,
    waiting_on_carrier: tickets.filter((t) => t.status === 'waiting_on_carrier').length,
    resolved: tickets.filter((t) => t.status === 'resolved').length,
    closed: tickets.filter((t) => t.status === 'closed').length,
    unread_replies: tickets.filter((t) => t.unread_for_requester).length,
  };
}

function localPreviewListTickets(params?: {
  siteId?: string;
  status?: SupportTicketStatus;
  auditId?: string;
}): ListSupportTicketsResponse {
  const filtered = localTicketStore.filter((t) => {
    if (params?.siteId && t.site_id !== params.siteId) return false;
    if (params?.status && t.status !== params.status) return false;
    if (params?.auditId && t.audit_id !== params.auditId) return false;
    return true;
  });
  return {
    tickets: filtered,
    summary: summarizeLocalTickets(localTicketStore),
  };
}

function localPreviewGetTicket(
  ticketId: string,
  options?: { markRead?: boolean }
): SupportTicketDetailResponse {
  const idx = localTicketStore.findIndex((t) => t.id === ticketId);
  if (idx < 0) {
    throw new ApiClientError(404, 'VW_NOT_FOUND', `Support ticket "${ticketId}" not found`);
  }
  const t = localTicketStore[idx]!;
  if (options?.markRead && t.unread_for_requester) {
    localTicketStore[idx] = { ...t, unread_for_requester: false };
  }
  return {
    ticket: localTicketStore[idx]!,
    messages: [...(localTicketMessages.get(ticketId) ?? [])],
  };
}

function localPreviewCreateTicket(payload: {
  site_id: string;
  title: string;
  description: string;
  category: SupportTicketCategory;
  priority: SupportTicketPriority;
  audit_id?: string | null;
  dispute_id?: string | null;
  source?: SupportTicketSource;
}): SupportTicketDetailResponse {
  const now = new Date().toISOString();
  const id = createClientUuid();
  const code = `VW-TKT-${String(localTicketStore.length + 1).padStart(3, '0')}`;
  const ticket: SupportTicketDto = {
    id,
    org_id: '11111111-1111-4111-8111-111111111111',
    site_id: payload.site_id,
    site_name: payload.site_id === LOCAL_SEED_SITE_ID ? 'SoMa Main Plaza' : payload.site_id.slice(0, 8),
    ticket_code: code,
    title: payload.title.trim(),
    category: payload.category,
    priority: payload.priority,
    status: 'open',
    description: payload.description.trim(),
    audit_id: payload.audit_id ?? null,
    invoice_number: payload.audit_id ? 'VW-FIN-01' : null,
    dispute_id: payload.dispute_id ?? null,
    source: payload.source ?? 'manual',
    requested_by_user_id: 'local-user',
    requested_by_name: 'VeriWaste User',
    requested_by_role: 'admin_smartwaste',
    assigned_team: 'Central Operations',
    resolution_summary: null,
    unread_for_requester: false,
    last_reply_by: 'VeriWaste User',
    last_reply_at: now,
    message_count: 1,
    expected_version: 1,
    created_at: now,
    updated_at: now,
  };
  const msg: SupportTicketMessageDto = {
    id: createClientUuid(),
    ticket_id: id,
    author_user_id: 'local-user',
    author_name: 'VeriWaste User',
    author_role: 'admin_smartwaste',
    author_side: 'requester',
    body: ticket.description,
    source: ticket.source,
    created_at: now,
  };
  localTicketStore.unshift(ticket);
  localTicketMessages.set(id, [msg]);
  return { ticket, messages: [msg] };
}

function localPreviewReplyTicket(
  ticketId: string,
  payload: {
    message: string;
    as_central_ops?: boolean;
    next_status?: SupportTicketStatus;
    resolution_summary?: string;
    source?: SupportTicketSource;
  }
): { ticket: SupportTicketDto; message: SupportTicketMessageDto } {
  const idx = localTicketStore.findIndex((t) => t.id === ticketId);
  if (idx < 0) {
    throw new ApiClientError(404, 'VW_NOT_FOUND', `Support ticket "${ticketId}" not found`);
  }
  const existing = localTicketStore[idx]!;
  const now = new Date().toISOString();
  const isCentral = Boolean(payload.as_central_ops);
  const msg: SupportTicketMessageDto = {
    id: createClientUuid(),
    ticket_id: ticketId,
    author_user_id: isCentral ? 'central-ops' : 'local-user',
    author_name: isCentral ? 'Central Operations' : 'VeriWaste User',
    author_role: 'admin_smartwaste',
    author_side: isCentral ? 'central_ops' : 'requester',
    body: payload.message.trim(),
    source: payload.source ?? 'manual',
    created_at: now,
  };
  const prevMsgs = localTicketMessages.get(ticketId) ?? [];
  localTicketMessages.set(ticketId, [...prevMsgs, msg]);
  const updated: SupportTicketDto = {
    ...existing,
    status: payload.next_status ?? existing.status,
    resolution_summary: payload.resolution_summary ?? existing.resolution_summary,
    unread_for_requester: isCentral,
    last_reply_by: msg.author_name,
    last_reply_at: now,
    message_count: existing.message_count + 1,
    expected_version: existing.expected_version + 1,
    updated_at: now,
  };
  localTicketStore[idx] = updated;
  return { ticket: updated, message: msg };
}

function localPreviewUpdateTicketStatus(
  ticketId: string,
  payload: {
    status: SupportTicketStatus;
    resolution_summary?: string;
    priority?: SupportTicketPriority;
    expected_version?: number;
  }
): { ticket: SupportTicketDto; system_message: SupportTicketMessageDto } {
  const idx = localTicketStore.findIndex((t) => t.id === ticketId);
  if (idx < 0) {
    throw new ApiClientError(404, 'VW_NOT_FOUND', `Support ticket "${ticketId}" not found`);
  }
  const existing = localTicketStore[idx]!;
  const now = new Date().toISOString();
  const sysMsg: SupportTicketMessageDto = {
    id: createClientUuid(),
    ticket_id: ticketId,
    author_user_id: 'system',
    author_name: 'VeriWaste System',
    author_role: 'admin_smartwaste',
    author_side: 'system',
    body: payload.resolution_summary
      ? `Status updated from ${existing.status} to ${payload.status}. Note: ${payload.resolution_summary}`
      : `Status updated from ${existing.status} to ${payload.status}.`,
    source: 'system',
    created_at: now,
  };
  const prevMsgs = localTicketMessages.get(ticketId) ?? [];
  localTicketMessages.set(ticketId, [...prevMsgs, sysMsg]);
  const updated: SupportTicketDto = {
    ...existing,
    status: payload.status,
    priority: payload.priority ?? existing.priority,
    resolution_summary: payload.resolution_summary ?? existing.resolution_summary,
    message_count: existing.message_count + 1,
    expected_version: existing.expected_version + 1,
    updated_at: now,
  };
  localTicketStore[idx] = updated;
  return { ticket: updated, system_message: sysMsg };
}

// Local preview in-memory Watchdog store (used ONLY when !isBase44Mode())
const localWatchdogRules: WatchdogRuleDto[] = [];
const localWatchdogAlerts: WatchdogAlertDto[] = [];

function summarizeLocalWatchdogs(): WatchdogSummaryDto {
  const openAlerts = localWatchdogAlerts.filter((a) => a.status === 'open');
  const todayStr = new Date().toISOString().slice(0, 10);
  return {
    total_rules: localWatchdogRules.length,
    active_rules: localWatchdogRules.filter((r) => r.status === 'active').length,
    paused_rules: localWatchdogRules.filter((r) => r.status === 'paused').length,
    open_alerts: openAlerts.length,
    triggered_today: openAlerts.filter((a) => a.civil_date === todayStr).length,
  };
}

function localPreviewListWatchdogs(params?: { site_id?: string }): WatchdogCenterResponse {
  const rules = localWatchdogRules.filter((r) =>
    params?.site_id ? r.site_id === params.site_id : true
  );
  const alerts = localWatchdogAlerts.filter((a) =>
    params?.site_id ? a.site_id === params.site_id : true
  );
  return {
    rules: [...rules],
    alerts: [...alerts],
    summary: summarizeLocalWatchdogs(),
  };
}

function localPreviewCreateWatchdog(
  payload: CreateWatchdogRuleRequest
): {
  rule: WatchdogRuleDto;
  alert: WatchdogAlertDto | null;
  verification?: ActionVerificationReceipt;
} {
  const now = new Date().toISOString();
  const civilDate = now.slice(0, 10);
  const id = createClientUuid();
  const metric = payload.metric ?? 'daily_measured_weight_kg';
  const thresholdMinor = Math.max(0, Math.round(payload.threshold_minor ?? 0));
  const thresholdKg = metric === 'invoice_discrepancy' ? 0 : payload.threshold_kg ?? 0;
  const siteName =
    payload.site_id === LOCAL_SEED_SITE_ID ? 'SoMa Main Plaza' : `Site ${payload.site_id.slice(0, 6)}`;
  const defaultName =
    metric === 'invoice_discrepancy'
      ? `Invoice Discrepancy Watchdog · ${siteName} (${
          thresholdMinor > 0 ? `> $${(thresholdMinor / 100).toFixed(2)}` : 'Any > $0.00'
        })`
      : `Daily Weight Watchdog · ${siteName} (> ${thresholdKg} kg)`;
  const rule: WatchdogRuleDto = {
    id,
    org_id: '11111111-1111-4111-8111-111111111111',
    site_id: payload.site_id,
    site_name: siteName,
    site_timezone: 'America/Los_Angeles',
    owner_user_id: '22222222-2222-4222-8222-222222222221',
    owner_email: 'soma.admin@veriwaste.local',
    owner_name: 'SoMa Admin',
    name: payload.name?.trim() || defaultName,
    metric,
    operator: 'gt',
    threshold_kg: thresholdKg,
    threshold_minor: thresholdMinor,
    status: 'active',
    source: (payload.source ?? 'manual') as WatchdogSource,
    last_evaluated_at: now,
    last_evaluated_date: civilDate,
    last_observed_kg: null,
    last_observed_minor: null,
    has_observed_data: false,
    last_evaluation_state: 'no_data',
    last_ticket_ids: [],
    last_audit_ids: [],
    last_invoice_numbers: [],
    last_discrepancy_count: 0,
    last_alert_id: null,
    expected_version: 1,
    created_at: now,
    updated_at: now,
  };
  localWatchdogRules.unshift(rule);
  return {
    rule,
    alert: null,
    verification: {
      verified_in_db: true,
      entity_name: 'WatchdogRule',
      record_id: rule.id,
      verified_at: now,
      trigger_mode: 'event_workflow+daily_cron',
      detail: `Confirmed WatchdogRule (${rule.id.slice(0, 8)}) for ${siteName}.`,
    },
  };
}

function localPreviewRunWatchdogCheck(ruleId?: string): {
  rule?: WatchdogRuleDto;
  alert?: WatchdogAlertDto | null;
  rules?: WatchdogRuleDto[];
  alerts?: WatchdogAlertDto[];
  summary?: WatchdogSummaryDto;
  checked_count?: number;
  verified_at?: string;
  verification?: ActionVerificationReceipt;
} {
  const now = new Date().toISOString();
  if (ruleId) {
    const idx = localWatchdogRules.findIndex((r) => r.id === ruleId);
    if (idx < 0) {
      throw new ApiClientError(404, 'VW_NOT_FOUND', `WatchdogRule "${ruleId}" not found`);
    }
    const updated: WatchdogRuleDto = {
      ...localWatchdogRules[idx]!,
      last_evaluated_at: now,
      updated_at: now,
    };
    localWatchdogRules[idx] = updated;
    return {
      rule: updated,
      alert: null,
      verified_at: now,
      verification: {
        verified_in_db: true,
        entity_name: 'WatchdogRule',
        record_id: updated.id,
        verified_at: now,
        trigger_mode: 'live_db_check',
        detail: `Live check complete on ${updated.site_name} (${updated.last_evaluation_state}).`,
      },
    };
  }
  for (let i = 0; i < localWatchdogRules.length; i += 1) {
    if (localWatchdogRules[i]!.status === 'active') {
      localWatchdogRules[i] = { ...localWatchdogRules[i]!, last_evaluated_at: now, updated_at: now };
    }
  }
  return {
    rules: [...localWatchdogRules],
    alerts: [...localWatchdogAlerts],
    summary: summarizeLocalWatchdogs(),
    checked_count: localWatchdogRules.filter((r) => r.status === 'active').length,
    verified_at: now,
  };
}

function localPreviewToggleWatchdog(
  ruleId: string,
  payload: { status: 'active' | 'paused'; expected_version?: number }
): { rule: WatchdogRuleDto; alert: WatchdogAlertDto | null } {
  const idx = localWatchdogRules.findIndex((r) => r.id === ruleId);
  if (idx < 0) {
    throw new ApiClientError(404, 'VW_NOT_FOUND', `WatchdogRule "${ruleId}" not found`);
  }
  const existing = localWatchdogRules[idx]!;
  const updated: WatchdogRuleDto = {
    ...existing,
    status: payload.status,
    expected_version: existing.expected_version + 1,
    updated_at: new Date().toISOString(),
  };
  localWatchdogRules[idx] = updated;
  return { rule: updated, alert: null };
}

function localPreviewAckWatchdogAlert(alertId: string): { alert: WatchdogAlertDto } {
  const idx = localWatchdogAlerts.findIndex((a) => a.id === alertId);
  if (idx < 0) {
    throw new ApiClientError(404, 'VW_NOT_FOUND', `WatchdogAlert "${alertId}" not found`);
  }
  const now = new Date().toISOString();
  const existing = localWatchdogAlerts[idx]!;
  const updated: WatchdogAlertDto = {
    ...existing,
    status: 'acknowledged',
    acknowledged_at: now,
    expected_version: existing.expected_version + 1,
    updated_at: now,
  };
  localWatchdogAlerts[idx] = updated;
  return { alert: updated };
}
