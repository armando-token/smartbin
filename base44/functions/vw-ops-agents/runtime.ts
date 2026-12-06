import { z } from 'npm:zod@3.24.2';
import {
  DEFAULT_ORG_ID,
  getRoleCapabilities,
  hasSiteAccess,
  resolveVeriWasteSession,
  type AccessProfileInput,
  type Base44AuthUser,
  type RoleCapabilities,
  type VeriWasteRole,
  type VeriWasteSessionDto,
} from '../../shared/rbac.ts';
import {
  handleFunctionError,
  jsonErrorResponse,
  parseJsonBody,
  VeriWasteError,
} from '../../shared/errors.ts';
import {
  nowIso,
  sha256HexAsync,
  stripBase44Meta,
  toDtoId,
  todayLocalDate,
} from '../../shared/dto.ts';
import type {
  AgentTraceLog,
  AuditRevalidationDto,
  BinPhotoEvidence,
  CaptureArtifact,
  CaptureEvent,
  ContractReviewDto,
  ContractRule,
  CorrectiveActionDto,
  DepositBondClaimDto,
  DepositBondPaymentDto,
  DisputeAction,
  EvidenceLink,
  FactoryTemplateVersionDto,
  FieldCaptureSession,
  FieldObservation,
  Finding,
  InvoiceAudit,
  InvoiceLine,
  InvoiceRevision,
  MunicipalTariffSnapshot,
  OutboundPolicy,
  ReportExportDto,
  RscoMeasuredSampleDto,
  RscopPlanDto,
  Site,
  VendorMaster,
  WeightTicket,
} from '../../shared/contracts/index.ts';

export {
  handleFunctionError,
  hasSiteAccess,
  jsonErrorResponse,
  nowIso,
  parseJsonBody,
  sha256HexAsync,
  stripBase44Meta,
  toDtoId,
  todayLocalDate,
  VeriWasteError,
};

export interface UpdateManyResult {
  success?: boolean;
  updated: number;
  has_more?: boolean;
}

export interface EntityStore<T = Record<string, unknown>> {
  list(sort?: string, limit?: number, skip?: number): Promise<(T & { id: string })[]>;
  filter(
    query: Record<string, unknown>,
    sort?: string,
    limit?: number,
    skip?: number
  ): Promise<(T & { id: string })[]>;
  get(id: string): Promise<(T & { id: string }) | null>;
  create(data: Partial<T>): Promise<T & { id: string }>;
  update(id: string, data: Partial<T>): Promise<T & { id: string }>;
  updateMany(
    query: Record<string, unknown>,
    data: Record<string, Record<string, unknown>>
  ): Promise<UpdateManyResult>;
  delete?(id: string): Promise<{ success: boolean }>;
  count?(query?: Record<string, unknown>): Promise<number>;
}

export interface Base44CoreIntegrations {
  UploadPrivateFile(params: { file: File }): Promise<{ file_uri: string }>;
  CreateFileSignedUrl(params: {
    file_uri: string;
    expires_in?: number;
  }): Promise<{ signed_url: string }>;
  InvokeLLM?(params: Record<string, unknown>): Promise<unknown>;
  SendEmail?(params: Record<string, unknown>): Promise<unknown>;
}

export interface Base44ClientLike {
  auth: {
    me(): Promise<Base44AuthUser | null>;
  };
  asServiceRole: {
    entities: Record<string, EntityStore<Record<string, unknown>>>;
    integrations: {
      Core: Base44CoreIntegrations;
    };
    functions?: {
      invoke(name: string, data?: Record<string, unknown>): Promise<{ data: unknown }>;
    };
    aiGateway?: {
      connection(options?: { provider?: 'openai' | 'typesafe' }): {
        baseURL: string;
        token: string;
        headers: Record<string, string>;
      };
    };
    voice?: {
      createSession(options: {
        sdp: string;
        mcpProfileId?: string;
        voiceInstructions: string;
        agentInstructions: string;
        voiceModel?: string;
        agentModel?: string;
        voice?: string;
        initialMessages?: Array<{ role: string; text: string }>;
      }): Promise<{
        sessionId: string;
        sdp: string;
        expiresAt: string;
        environment: 'live' | 'draft';
      }>;
      endSession(sessionId: string): Promise<void>;
    };
  };
}

export interface SessionContext {
  readonly user_id: string;
  readonly email: string;
  readonly display_name: string;
  readonly org_id: string;
  readonly org_slug: string;
  readonly org_name: string;
  readonly org_currency: string;
  readonly org_timezone: string;
  readonly org_is_synthetic: boolean;
  readonly outbound_policy: OutboundPolicy | undefined;
  readonly role: VeriWasteRole;
  readonly site_ids: string[];
  readonly capabilities: RoleCapabilities;
  readonly session_dto: VeriWasteSessionDto;
}

export function newUuid(): string {
  return crypto.randomUUID();
}

export function omitNullish<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) {
      out[k] = v;
    }
  }
  return out as Partial<T>;
}

export function toNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function toNullableNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function toIsoTs(val: unknown, fallback?: string): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallback ?? nowIso();
}

export function toNullableIsoTs(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? val : d.toISOString();
  }
  return null;
}

export function toCivilDate(val: unknown, fallback = '2026-01-01'): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'string' && val.trim().length >= 10) return val.trim().slice(0, 10);
  return fallback;
}

export function toNullableCivilDate(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'string' && val.trim().length >= 10) return val.trim().slice(0, 10);
  return null;
}

export function zodParse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const pathStr = first?.path?.length ? `${first.path.join('.')}: ` : '';
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `${pathStr}${first?.message ?? 'Validation error'}`,
      { issues: parsed.error.issues }
    );
  }
  return parsed.data;
}

export interface ParsedRequestPayload {
  readonly isMultipart: boolean;
  readonly body: Record<string, unknown>;
  readonly files: Map<string, File>;
  readonly action: string;
  readonly idempotencyKey: string | null;
  readonly traceId: string;
}

export async function parseRequestPayload(req: Request): Promise<ParsedRequestPayload> {
  const traceId = req.headers.get('x-trace-id')?.trim() || newUuid();
  const headerIdem = req.headers.get('idempotency-key')?.trim() || null;
  const contentType = (req.headers.get('content-type') ?? '').toLowerCase();

  if (req.method === 'GET' || req.method === 'HEAD') {
    const url = new URL(req.url);
    const body: Record<string, unknown> = {};
    for (const [k, v] of url.searchParams.entries()) {
      body[k] = v;
    }
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    return {
      isMultipart: false,
      body,
      files: new Map(),
      action,
      idempotencyKey: headerIdem,
      traceId,
    };
  }

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const body: Record<string, unknown> = {};
    const files = new Map<string, File>();
    for (const [key, val] of form.entries()) {
      if (val instanceof File) {
        if (files.has(key)) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            'Only one file may be uploaded per field'
          );
        }
        files.set(key, val);
      } else {
        body[key] = String(val);
      }
    }
    const bodyIdem =
      typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
        ? body.idempotency_key.trim()
        : null;
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    return {
      isMultipart: true,
      body,
      files,
      action,
      idempotencyKey: bodyIdem ?? headerIdem,
      traceId,
    };
  }

  const body = await parseJsonBody(req);
  const bodyIdem =
    typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
      ? body.idempotency_key.trim()
      : null;
  const action = typeof body.action === 'string' ? body.action.trim() : '';
  return {
    isMultipart: false,
    body,
    files: new Map(),
    action,
    idempotencyKey: bodyIdem ?? headerIdem,
    traceId,
  };
}

export async function resolveAuthenticatedSession(
  client: Base44ClientLike | null
): Promise<SessionContext> {
  if (!client) {
    throw new VeriWasteError('VW_UNAUTHENTICATED', 'Authentication required');
  }
  let user: Base44AuthUser | null = null;
  try {
    user = await client.auth.me();
  } catch {
    user = null;
  }
  const isPublicGuest = !user || !user.id || !user.email;
  const effectiveUser: Base44AuthUser =
    !user || !user.id || !user.email
      ? {
          id: '10000000-0000-4000-8000-000000000399',
          email: 'guest@smartbin.public',
          full_name: 'SmartBin Guest',
          role: 'user',
        }
      : user;

  const normalizedEmail = effectiveUser.email.trim().toLowerCase();
  const profiles = isPublicGuest
    ? []
    : await client.asServiceRole.entities.UserAccessProfile.filter({
        email: normalizedEmail,
      });
  const profile = (profiles[0] ?? null) as AccessProfileInput | null;
  const resolved = resolveVeriWasteSession(effectiveUser, profile);

  if (!resolved.authorized || resolved.revoked || !resolved.session) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      resolved.denial_reason ?? 'Access denied to VeriWaste'
    );
  }

  let orgId = resolved.session.org.id;
  let orgRow: (Record<string, unknown> & { id: string }) | null = null;
  const orgByVw = await client.asServiceRole.entities.Organization.filter({ vw_id: orgId });
  if (orgByVw[0]) {
    orgRow = orgByVw[0];
  } else if (!profile && orgId === DEFAULT_ORG_ID) {
    const somaOrg = await client.asServiceRole.entities.Organization.filter({ slug: 'org_smartbin_sf' });
    if (somaOrg[0]) {
      orgRow = somaOrg[0];
      orgId = toDtoId(somaOrg[0]);
    }
  }

  const orgSlug = orgRow?.slug ? String(orgRow.slug) : resolved.session.org.slug;
  const orgName = orgRow?.name ? String(orgRow.name) : resolved.session.org.name;
  const orgCurrency = orgRow?.currency ? String(orgRow.currency).trim() : resolved.session.org.currency;
  const orgTimezone = orgRow?.timezone ? String(orgRow.timezone) : resolved.session.org.timezone;
  const orgIsSynthetic =
    orgRow?.is_synthetic !== undefined ? Boolean(orgRow.is_synthetic) : true;
  const outboundPolicy =
    orgRow?.outbound_policy && typeof orgRow.outbound_policy === 'object'
      ? (orgRow.outbound_policy as OutboundPolicy)
      : undefined;

  let siteIds = [...resolved.session.site_ids];
  if (
    !profile ||
    (siteIds.length === 0 &&
      (resolved.session.role === 'admin_smartwaste' || resolved.session.role === 'client_cfo'))
  ) {
    const orgSites = await client.asServiceRole.entities.Site.filter({ org_id: orgId });
    const orgSiteIds = orgSites.map((s) => toDtoId(s)).filter(Boolean);
    if (orgSiteIds.length > 0) {
      siteIds = orgSiteIds;
    }
  }

  const sessionDto: VeriWasteSessionDto = {
    user: resolved.session.user,
    org: {
      id: orgId,
      slug: orgSlug,
      name: orgName,
      currency: orgCurrency,
      timezone: orgTimezone,
      is_synthetic: orgIsSynthetic,
    },
    role: resolved.session.role,
    csrf_token: resolved.session.csrf_token,
    site_ids: siteIds,
  };

  return {
    user_id: sessionDto.user.id,
    email: sessionDto.user.email,
    display_name: sessionDto.user.display_name,
    org_id: orgId,
    org_slug: orgSlug,
    org_name: orgName,
    org_currency: orgCurrency,
    org_timezone: orgTimezone,
    org_is_synthetic: orgIsSynthetic,
    outbound_policy: outboundPolicy,
    role: sessionDto.role,
    site_ids: siteIds,
    capabilities: getRoleCapabilities(sessionDto.role),
    session_dto: sessionDto,
  };
}

export async function findOneByVwId<T extends Record<string, unknown>>(
  store: EntityStore<T>,
  vwId: string,
  orgId?: string
): Promise<(T & { id: string }) | null> {
  const query: Record<string, unknown> = { vw_id: vwId };
  if (orgId !== undefined) query.org_id = orgId;
  const rows = await store.filter(query, undefined, 1);
  if (rows[0]) return rows[0];
  try {
    const byId = await store.get(vwId);
    if (byId && (orgId === undefined || byId.org_id === orgId)) {
      return byId;
    }
  } catch {
    // ignore non-ObjectId format errors
  }
  return null;
}

export async function filterAllByQuery<T extends Record<string, unknown>>(
  store: EntityStore<T>,
  query: Record<string, unknown>,
  sort?: string,
  limit = 1000
): Promise<(T & { id: string })[]> {
  return store.filter(query, sort, limit);
}

export async function conditionalUpdateVersioned<T extends Record<string, unknown>>(
  store: EntityStore<T>,
  recordId: string,
  expectedVersion: number,
  setFields: Record<string, unknown>,
  unsetFields?: Record<string, unknown>,
  conflictMessage = 'Version conflict: record was modified concurrently'
): Promise<T & { id: string }> {
  const payload: Record<string, Record<string, unknown>> = {
    $set: omitNullish({
      ...setFields,
      expected_version: expectedVersion + 1,
      updated_at: nowIso(),
    }),
  };
  if (unsetFields && Object.keys(unsetFields).length > 0) {
    payload.$unset = unsetFields;
  }
  const res = await store.updateMany(
    { id: recordId, expected_version: expectedVersion },
    payload
  );
  if (!res || res.updated !== 1) {
    throw new VeriWasteError('VW_VERSION_CONFLICT', conflictMessage);
  }
  const updated = await store.get(recordId);
  if (!updated) {
    throw new VeriWasteError('VW_NOT_FOUND', 'Updated record could not be re-fetched');
  }
  return updated;
}

export async function conditionalClaimByStatus<T extends Record<string, unknown>>(
  store: EntityStore<T>,
  recordId: string,
  allowedStatuses: readonly string[],
  setFields: Record<string, unknown>
): Promise<boolean> {
  const statusCond =
    allowedStatuses.length === 1 ? allowedStatuses[0]! : { $in: [...allowedStatuses] };
  const res = await store.updateMany(
    { id: recordId, status: statusCond },
    {
      $set: omitNullish({
        ...setFields,
        updated_at: nowIso(),
      }),
    }
  );
  return Boolean(res && res.updated === 1);
}

export async function assertValidStoredObject(
  client: Base44ClientLike,
  orgId: string,
  objectId: string,
  siteId: string | null,
  label: string
): Promise<Record<string, unknown> & { id: string }> {
  const obj = await findOneByVwId(client.asServiceRole.entities.StoredObject, objectId, orgId);
  if (!obj) {
    throw new VeriWasteError('VW_NOT_FOUND', `${label} "${objectId}" not found`);
  }
  const status = String(obj.status ?? '');
  if (!['committed', 'available', 'confirmed'].includes(status)) {
    throw new VeriWasteError(
      'VW_NOT_FOUND',
      `${label} "${objectId}" is not available (status=${status})`
    );
  }
  const objSiteId = obj.site_id ? String(obj.site_id) : null;
  if (siteId && objSiteId !== null && objSiteId !== siteId) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      `${label} "${objectId}" belongs to a different site`
    );
  }
  return obj;
}

export async function fetchPrivateObjectBytes(
  client: Base44ClientLike,
  fileUri: string
): Promise<Uint8Array> {
  const { signed_url } = await client.asServiceRole.integrations.Core.CreateFileSignedUrl({
    file_uri: fileUri,
    expires_in: 300,
  });
  const res = await fetch(signed_url);
  if (!res.ok) {
    throw new VeriWasteError(
      'VW_UPLOAD_INTEGRITY_ERROR',
      `Failed to read private storage object (${res.status})`
    );
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

// ---------------------------------------------------------------------------
// Trace scrubbing & emission (verbatim from apps/api/src/scrub.ts)
// ---------------------------------------------------------------------------
const FORBIDDEN_KEY_PATTERN =
  /^(?:raw_text|raw_pdf|pdf_text|pdf_bytes|base64|image_base64|audio_base64|video_base64|media_base64|data_url|data_uri|password|password_hash|secret|api_key|apikey|token|access_token|refresh_token|bridge_token|authorization|auth_header|cookie|set_cookie|csrf_token|storage_rel_path|sanitized_rel_path|absolute_path|file_path|bank_account|routing_number|ssn|email|phone|remit_to_address|support_snippet|clause_text|.*_secret|.*_token|.*_password|.*_base64)$/i;

const FINANCIAL_KEY_PATTERN =
  /^(?:billed_minor|expected_minor|delta_minor|unit_rate_minor|rate_minor|claimed_minor|credited_minor|surplus_minor|total_due_minor|unit_price_minor|contract_code|prior_balance_minor|payments_minor|vendor_account_number|contract_terms|remit_to_address|monetary_.*|.*_amount_minor|.*_cost_usd)$/i;

const BANK_OR_EMAIL_REGEX =
  /(?:[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|\b\d{9,17}\b|\/Users\/|\/var\/|\/tmp\/|data:[^;\s]+;base64,[A-Za-z0-9+/=_-]+|data:image\/|Bearer\s+[A-Za-z0-9._~+/-]+=*|\bvwb_[A-Za-z0-9._-]{12,})/gi;

export function scrubTraceString(value: string): string {
  return value.replace(BANK_OR_EMAIL_REGEX, '[REDACTED]').slice(0, 240);
}

export function scrubFinancialTerms<T>(value: T, depth = 0): T {
  if (value === null || value === undefined || depth > 8) return value;
  if (Array.isArray(value)) {
    return value.map((item) => scrubFinancialTerms(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FINANCIAL_KEY_PATTERN.test(key)) continue;
      out[key] = scrubFinancialTerms(val, depth + 1);
    }
    return out as T;
  }
  return value;
}

export function scrubTraceMetadata(
  input: Record<string, unknown> | null | undefined,
  depth = 0
): Record<string, unknown> {
  if (!input || depth > 4) return {};
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (FORBIDDEN_KEY_PATTERN.test(key)) continue;
    if (val === null || typeof val === 'number' || typeof val === 'boolean') {
      out[key] = val;
    } else if (typeof val === 'string') {
      out[key] = scrubTraceString(val);
    } else if (Array.isArray(val)) {
      out[key] = val.slice(0, 25).map((item) => {
        if (item === null || typeof item === 'number' || typeof item === 'boolean') return item;
        if (typeof item === 'string') return scrubTraceString(item);
        if (typeof item === 'object') {
          return scrubTraceMetadata(item as Record<string, unknown>, depth + 1);
        }
        return null;
      });
    } else if (typeof val === 'object') {
      out[key] = scrubTraceMetadata(val as Record<string, unknown>, depth + 1);
    }
  }
  return out;
}

export async function emitTraceSpan(
  client: Base44ClientLike,
  params: {
    readonly orgId: string;
    readonly siteId?: string | null;
    readonly traceId: string;
    readonly spanId?: string;
    readonly parentSpanId?: string | null;
    readonly jobId?: string | null;
    readonly runId?: string | null;
    readonly actorRole: string;
    readonly agentName: string;
    readonly toolName: string;
    readonly promptVersion?: string;
    readonly modelId?: string;
    readonly modelVersion?: string;
    readonly latencyMs?: number;
    readonly tokensIn?: number | null;
    readonly tokensCached?: number | null;
    readonly tokensOut?: number | null;
    readonly costUsd?: number;
    readonly costIsEstimated?: boolean;
    readonly decision: string;
    readonly reasonCode?: string | null;
    readonly metadata?: Record<string, unknown>;
    readonly isReplay?: boolean;
  }
): Promise<void> {
  const vwId = newUuid();
  await client.asServiceRole.entities.AgentTraceLog.create(
    omitNullish({
      vw_id: vwId,
      org_id: params.orgId,
      site_id: params.siteId ?? null,
      trace_id: params.traceId,
      span_id: params.spanId ?? newUuid(),
      parent_span_id: params.parentSpanId ?? null,
      job_id: params.jobId ?? null,
      run_id: params.runId ?? null,
      actor_role: params.actorRole,
      agent_name: params.agentName,
      tool_name: params.toolName,
      prompt_version: params.promptVersion ?? '1.0.0',
      model_id: params.modelId ?? 'deterministic',
      model_version: params.modelVersion ?? '1.0',
      latency_ms: Math.max(0, Math.round(params.latencyMs ?? 0)),
      tokens_in: params.tokensIn ?? null,
      tokens_cached: params.tokensCached ?? null,
      tokens_out: params.tokensOut ?? null,
      cost_usd: params.costUsd ?? 0,
      cost_is_estimated: Boolean(params.costIsEstimated),
      decision: params.decision,
      reason_code: params.reasonCode ?? null,
      metadata_scrubbed: scrubTraceMetadata(params.metadata ?? {}),
      is_replay: Boolean(params.isReplay),
      created_at: nowIso(),
    })
  );
}

// ---------------------------------------------------------------------------
// DTO Mappers (ensure canonical vw_id -> id & strict contract schema match)
// ---------------------------------------------------------------------------

export function mapSiteDto(r: Record<string, unknown>): Site {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    vendor_account_number: String(r.vendor_account_number),
    vendor_name: String(r.vendor_name),
    name: String(r.name),
    address_line1: String(r.address_line1 ?? ''),
    city: String(r.city ?? 'San Francisco'),
    state: String(r.state ?? 'CA'),
    postal_code: String(r.postal_code ?? '94105'),
    customer_class: r.customer_class as Site['customer_class'],
    has_compactor: r.has_compactor === undefined || r.has_compactor === null ? null : Boolean(r.has_compactor),
    bins_config: Array.isArray(r.bins_config) ? r.bins_config : [],
    service_config: (r.service_config as Site['service_config']) ?? {
      weekend_service: false,
      excess_cardboard_basis: null,
      service_days: [],
      evergreen_notice_days: null,
      renewal_effective_date: null,
      credit_window_days: 30,
      proration_weight: 1,
    },
    effective_from: toCivilDate(r.effective_from),
    effective_to: toNullableCivilDate(r.effective_to),
    timezone: r.timezone ? String(r.timezone) : 'America/Los_Angeles',
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapVendorMasterDto(r: Record<string, unknown>): VendorMaster {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: r.site_id ? String(r.site_id) : null,
    vendor_name: String(r.vendor_name),
    vendor_account_number: String(r.vendor_account_number),
    remit_to_name: String(r.remit_to_name ?? ''),
    remit_to_address: String(r.remit_to_address ?? ''),
    bank_routing_last4: String(r.bank_routing_last4 ?? ''),
    bank_account_fingerprint: String(r.bank_account_fingerprint ?? ''),
    approved_recipients: Array.isArray(r.approved_recipients)
      ? r.approved_recipients.map(String)
      : [],
    status: (r.status as VendorMaster['status']) ?? 'active',
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapContractReviewDto(r: Record<string, unknown>): ContractReviewDto {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: r.site_id ? String(r.site_id) : null,
    object_id: String(r.object_id),
    vendor_name: String(r.vendor_name),
    vendor_account_number: String(r.vendor_account_number),
    contract_code: String(r.contract_code),
    currency: String(r.currency ?? 'USD'),
    precedence_tier: toNum(r.precedence_tier, 10),
    effective_from: toCivilDate(r.effective_from),
    effective_to: toNullableCivilDate(r.effective_to),
    status: (r.status as ContractReviewDto['status']) ?? 'draft',
    proposed_clauses: Array.isArray(r.proposed_clauses)
      ? (r.proposed_clauses as ContractReviewDto['proposed_clauses'])
      : [],
    reviewer_notes: r.reviewer_notes ? String(r.reviewer_notes) : null,
    expected_version: toNum(r.expected_version, 1),
    created_by: String(r.created_by),
    published_by: r.published_by ? String(r.published_by) : null,
    published_at: toNullableIsoTs(r.published_at),
    created_at: toIsoTs(r.created_at ?? r.created_date),
    updated_at: toIsoTs(r.updated_at ?? r.updated_date ?? r.created_at ?? r.created_date),
  };
}

export function mapContractRuleDto(
  r: Record<string, unknown>,
  options: { treatSupersededAsApproved?: boolean } = {}
): ContractRule {
  const rawStatus = String(r.status ?? 'approved') as ContractRule['status'];
  const status: ContractRule['status'] =
    options.treatSupersededAsApproved && rawStatus === 'superseded' ? 'approved' : rawStatus;
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: r.site_id ? String(r.site_id) : null,
    contract_code: String(r.contract_code),
    revision: toNum(r.revision, 1),
    rule_id: String(r.rule_id),
    rule_type: String(r.rule_type),
    page_number: toNum(r.page_number, 1),
    clause_text: String(r.clause_text),
    typed_rule: (r.typed_rule as Record<string, unknown>) ?? {},
    unit: String(r.unit),
    priority: toNum(r.priority, 100),
    precedence_tier: toNum(r.precedence_tier, r.site_id ? 10 : 20),
    contract_review_id: r.contract_review_id ? String(r.contract_review_id) : null,
    source_object_id: r.source_object_id ? String(r.source_object_id) : null,
    vendor_account_number: r.vendor_account_number ? String(r.vendor_account_number) : null,
    effective_from: toCivilDate(r.effective_from),
    effective_to: toNullableCivilDate(r.effective_to),
    status,
    citation: String(r.citation),
    approved_by: r.approved_by ? String(r.approved_by) : null,
    approved_at: toNullableIsoTs(r.approved_at),
    retired_at: toNullableIsoTs(r.retired_at),
    retired_by: r.retired_by ? String(r.retired_by) : null,
    publication_event_id: r.publication_event_id ? String(r.publication_event_id) : null,
    publication_digest: r.publication_digest ? String(r.publication_digest) : null,
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapTariffSnapshotDto(
  r: Record<string, unknown>,
  options: { treatSupersededAsApproved?: boolean } = {}
): MunicipalTariffSnapshot {
  const rawStatus = String(r.status ?? 'candidate') as MunicipalTariffSnapshot['status'];
  const status: MunicipalTariffSnapshot['status'] =
    options.treatSupersededAsApproved && rawStatus === 'superseded' ? 'approved' : rawStatus;
  return {
    id: toDtoId(r),
    org_id: r.org_id ? String(r.org_id) : null,
    source_id: String(r.source_id),
    jurisdiction: String(r.jurisdiction),
    source_url: String(r.source_url),
    customer_class: r.customer_class as MunicipalTariffSnapshot['customer_class'],
    fetched_at: toIsoTs(r.fetched_at),
    effective_from: toCivilDate(r.effective_from),
    effective_to: toNullableCivilDate(r.effective_to),
    raw_object_sha256: String(r.raw_object_sha256),
    parser_version: String(r.parser_version),
    parsed_rules: (r.parsed_rules as Record<string, unknown>) ?? {},
    raw_content_ref: String(r.raw_content_ref ?? ''),
    is_live: Boolean(r.is_live),
    is_replay: Boolean(r.is_replay),
    status,
    reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewed_at: toNullableIsoTs(r.reviewed_at),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapAuditDto(r: Record<string, unknown>): InvoiceAudit {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    vendor_name: r.vendor_name ? String(r.vendor_name) : null,
    vendor_account_number: r.vendor_account_number ? String(r.vendor_account_number) : null,
    invoice_number: r.invoice_number ? String(r.invoice_number) : null,
    latest_revision: toNum(r.latest_revision, 1),
    billing_period_start: toNullableCivilDate(r.billing_period_start),
    billing_period_end: toNullableCivilDate(r.billing_period_end),
    invoice_issue_date: toNullableCivilDate(r.invoice_issue_date),
    total_billed_minor: toNullableNum(r.total_billed_minor),
    total_expected_minor: toNullableNum(r.total_expected_minor),
    total_delta_minor: toNullableNum(r.total_delta_minor),
    status: (r.status as InvoiceAudit['status']) ?? 'queued',
    revalidation_status:
      (r.revalidation_status as InvoiceAudit['revalidation_status']) ?? 'current',
    active_run_id: String(r.active_run_id ?? toDtoId(r)),
    calculation_manifest: (r.calculation_manifest as Record<string, unknown>) ?? {},
    created_at: toIsoTs(r.created_at ?? r.created_date),
    updated_at: toIsoTs(r.updated_at ?? r.updated_date ?? r.created_at ?? r.created_date),
  };
}

export function mapRevisionDto(r: Record<string, unknown>): InvoiceRevision {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    audit_id: String(r.audit_id),
    revision_number: toNum(r.revision_number, 1),
    object_id: String(r.object_id),
    object_sha256: String(r.object_sha256),
    prior_balance_minor: toNullableNum(r.prior_balance_minor),
    current_charges_minor: toNullableNum(r.current_charges_minor),
    taxes_minor: toNullableNum(r.taxes_minor),
    discounts_minor: toNullableNum(r.discounts_minor),
    payments_minor: toNullableNum(r.payments_minor),
    credits_minor: toNullableNum(r.credits_minor),
    adjustments_minor: toNullableNum(r.adjustments_minor),
    total_due_minor: toNullableNum(r.total_due_minor),
    extracted_payload: (r.extracted_payload as InvoiceRevision['extracted_payload']) ?? null,
    manifest: (r.manifest as InvoiceRevision['manifest']) ?? null,
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapInvoiceLineDto(r: Record<string, unknown>): InvoiceLine {
  const steps = Array.isArray(r.calculation_steps)
    ? (r.calculation_steps as InvoiceLine['calculation_steps'])
    : [];
  const metaStep = steps.find(
    (s) => s && typeof s === 'object' && (s as Record<string, unknown>).label === '__line_meta__'
  ) as { inputs?: Record<string, unknown> } | undefined;
  const metaInputs = metaStep?.inputs ?? {};

  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    audit_id: String(r.audit_id),
    revision_id: String(r.revision_id),
    line_number: toNum(r.line_number, 1),
    service_date: toNullableCivilDate(r.service_date),
    stream: (r.stream as InvoiceLine['stream']) ?? 'unknown',
    description: String(r.description ?? ''),
    quantity: toNullableNum(r.quantity),
    unit: r.unit ? String(r.unit) : null,
    billed_minor: toNum(r.billed_minor, 0),
    expected_minor: toNullableNum(r.expected_minor),
    delta_minor: toNullableNum(r.delta_minor),
    currency: String(r.currency ?? 'USD'),
    rule_id: r.rule_id ? String(r.rule_id) : null,
    rule_version: r.rule_version ? String(r.rule_version) : null,
    applied_base_minor: toNullableNum(r.applied_base_minor),
    calculation_steps: steps,
    citations: Array.isArray(r.citations) ? (r.citations as InvoiceLine['citations']) : [],
    evidence_status: (r.evidence_status as InvoiceLine['evidence_status']) ?? 'NOT_REQUIRED',
    priority_score: toNum(r.priority_score, 0),
    approval_required: Boolean(r.approval_required),
    eligibility_deadline: toNullableCivilDate(r.eligibility_deadline),
    deadline_status: (r.deadline_status as InvoiceLine['deadline_status']) ?? 'uncertain_deadline',
    is_proxy_rate:
      r.is_proxy_rate !== undefined ? Boolean(r.is_proxy_rate) : Boolean(metaInputs.is_proxy_rate),
    abstained: r.abstained !== undefined ? Boolean(r.abstained) : Boolean(metaInputs.abstained),
    abstention_reason: r.abstention_reason
      ? String(r.abstention_reason)
      : metaInputs.abstention_reason
        ? String(metaInputs.abstention_reason)
        : null,
    notification_date: toNullableCivilDate(r.notification_date),
    rule_source_type: r.rule_source_type
      ? (String(r.rule_source_type) as InvoiceLine['rule_source_type'])
      : metaInputs.rule_source_type
        ? (String(metaInputs.rule_source_type) as InvoiceLine['rule_source_type'])
        : null,
    contract_rule_id: r.contract_rule_id
      ? String(r.contract_rule_id)
      : metaInputs.contract_rule_id
        ? String(metaInputs.contract_rule_id)
        : null,
  };
}

export function mapFindingDto(r: Record<string, unknown>): Finding {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    audit_id: String(r.audit_id),
    revision_id: String(r.revision_id),
    line_id: r.line_id ? String(r.line_id) : null,
    finding_code: String(r.finding_code),
    category: String(r.category),
    severity: (r.severity as Finding['severity']) ?? 'medium',
    possible_minor: toNum(r.possible_minor, 0),
    validated_minor: toNum(r.validated_minor, 0),
    status: (r.status as Finding['status']) ?? 'possible',
    summary: String(r.summary ?? ''),
    formula_text: String(r.formula_text ?? ''),
    citations: Array.isArray(r.citations) ? (r.citations as Finding['citations']) : [],
    evidence_status: (r.evidence_status as Finding['evidence_status']) ?? 'NOT_REQUIRED',
    is_proxy_rate: Boolean(r.is_proxy_rate),
  };
}

export function mapEvidenceLinkDto(r: Record<string, unknown>): EvidenceLink {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    audit_id: String(r.audit_id),
    line_id: String(r.line_id ?? ''),
    service_event_id: r.service_event_id ? String(r.service_event_id) : null,
    photo_evidence_id: r.photo_evidence_id ? String(r.photo_evidence_id) : null,
    weight_ticket_id: r.weight_ticket_id ? String(r.weight_ticket_id) : null,
    match_status: (r.match_status as EvidenceLink['match_status']) ?? 'MATCHED',
    confidence: toNum(r.confidence, 1),
    candidate_ids: Array.isArray(r.candidate_ids) ? r.candidate_ids.map(String) : [],
    resolved_by: r.resolved_by ? String(r.resolved_by) : null,
    resolution_reason: r.resolution_reason ? String(r.resolution_reason) : null,
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapDisputeDto(r: Record<string, unknown>): DisputeAction {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    audit_id: String(r.audit_id),
    revision_number: toNum(r.revision_number, 1),
    status: (r.status as DisputeAction['status']) ?? 'draft',
    finding_ids: Array.isArray(r.finding_ids) ? r.finding_ids.map(String) : [],
    package_payload: (r.package_payload as DisputeAction['package_payload']) ?? {
      account_number: null,
      vendor_name: null,
      site_id: String(r.site_id),
      site_name: null,
      billing_period_start: '2026-01-01',
      billing_period_end: '2026-01-31',
      currency: 'USD',
      lines: [],
      total_claimed_minor: 0,
      requested_action: 'Issue credit adjustment',
      recipient_email: null,
      attachment_object_ids: [],
      draft_summary: '',
    },
    package_digest: String(r.package_digest ?? ''),
    recipient_email: r.recipient_email ? String(r.recipient_email) : null,
    recipient_channel: (r.recipient_channel as DisputeAction['recipient_channel']) ?? 'local_mailbox',
    expected_version: toNum(r.expected_version, 1),
    approved_by: r.approved_by ? String(r.approved_by) : null,
    approved_at: toNullableIsoTs(r.approved_at),
    sent_at: toNullableIsoTs(r.sent_at),
    external_ref: r.external_ref ? String(r.external_ref) : null,
    claimed_minor: toNum(r.claimed_minor, 0),
    credited_minor: toNum(r.credited_minor, 0),
    surplus_minor: toNum(r.surplus_minor, 0),
    denial_reason: r.denial_reason ? String(r.denial_reason) : null,
    created_at: toIsoTs(r.created_at ?? r.created_date),
    updated_at: toIsoTs(r.updated_at ?? r.updated_date ?? r.created_at ?? r.created_date),
  };
}

export function mapAuditRevalidationDto(r: Record<string, unknown>): AuditRevalidationDto {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    audit_id: String(r.audit_id),
    prior_revision_id: String(r.prior_revision_id),
    new_revision_id: r.new_revision_id ? String(r.new_revision_id) : null,
    revalidation_status:
      (r.revalidation_status as AuditRevalidationDto['revalidation_status']) ??
      'pending_revalidation',
    lacks_source_provenance: Boolean(r.lacks_source_provenance),
    reason_codes: Array.isArray(r.reason_codes) ? r.reason_codes.map(String) : [],
    preserved_dispute_ids: Array.isArray(r.preserved_dispute_ids)
      ? r.preserved_dispute_ids.map(String)
      : [],
    created_at: toIsoTs(r.created_at ?? r.created_date),
    completed_at: toNullableIsoTs(r.completed_at),
  };
}

export function mapBinPhotoEvidenceDto(r: Record<string, unknown>): BinPhotoEvidence {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    bin_id: String(r.bin_id),
    stream: (r.stream as BinPhotoEvidence['stream']) ?? 'unknown',
    captured_at_utc: toIsoTs(r.captured_at_utc),
    captured_local_date: toCivilDate(r.captured_local_date),
    phase: (r.phase as BinPhotoEvidence['phase']) ?? 'audit_sample',
    object_id: String(r.object_id),
    sanitized_object_id: r.sanitized_object_id ? String(r.sanitized_object_id) : null,
    image_sha256: String(r.image_sha256),
    quality_status: (r.quality_status as BinPhotoEvidence['quality_status']) ?? 'ok',
    fill_band: (r.fill_band as BinPhotoEvidence['fill_band']) ?? null,
    proposed_labels: Array.isArray(r.proposed_labels)
      ? (r.proposed_labels as BinPhotoEvidence['proposed_labels'])
      : [],
    confirmed_labels: Array.isArray(r.confirmed_labels)
      ? (r.confirmed_labels as BinPhotoEvidence['confirmed_labels'])
      : null,
    confirmation_status:
      (r.confirmation_status as BinPhotoEvidence['confirmation_status']) ?? 'proposed',
    abstention_reason: r.abstention_reason ? String(r.abstention_reason) : null,
    expected_version: toNum(r.expected_version, 1),
    confirmed_by: r.confirmed_by ? String(r.confirmed_by) : null,
    confirmed_at: toNullableIsoTs(r.confirmed_at),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapFieldSessionDto(r: Record<string, unknown>): FieldCaptureSession {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    operator_user_id: String(r.operator_user_id),
    bin_id: r.bin_id ? String(r.bin_id) : null,
    batch_ref: r.batch_ref ? String(r.batch_ref) : null,
    client_session_key: String(r.client_session_key),
    run_profile: (r.run_profile as FieldCaptureSession['run_profile']) ?? 'synthetic_local',
    app_surface: String(r.app_surface ?? 'veriwaste_web'),
    app_version: String(r.app_version ?? '1.0.0'),
    status: (r.status as FieldCaptureSession['status']) ?? 'active',
    device_started_at: toIsoTs(r.device_started_at),
    server_started_at: toIsoTs(r.server_started_at ?? r.created_at),
    device_ended_at: toNullableIsoTs(r.device_ended_at),
    server_ended_at: toNullableIsoTs(r.server_ended_at),
    expected_version: toNum(r.expected_version, 1),
    metadata: (r.metadata as Record<string, unknown>) ?? {},
    created_at: toIsoTs(r.created_at ?? r.created_date),
    updated_at: toIsoTs(r.updated_at ?? r.updated_date ?? r.created_at ?? r.created_date),
  };
}

export function mapCaptureEventDto(r: Record<string, unknown>): CaptureEvent {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    session_id: String(r.session_id),
    seq: toNum(r.seq, 1),
    idempotency_key: String(r.idempotency_key),
    device_timestamp_utc: toIsoTs(r.device_timestamp_utc),
    server_received_at: toIsoTs(r.server_received_at),
    monotonic_offset_ms: toNum(r.monotonic_offset_ms, 0),
    clock_skew_ms: toNullableNum(r.clock_skew_ms),
    clock_skew_warning: Boolean(r.clock_skew_warning),
    source_mode: (r.source_mode as CaptureEvent['source_mode']) ?? 'camera_manual',
    event_type: (r.event_type as CaptureEvent['event_type']) ?? 'frame_captured',
    payload_sha256: r.payload_sha256 ? String(r.payload_sha256) : null,
    state: (r.state as CaptureEvent['state']) ?? 'accepted',
    payload: (r.payload as Record<string, unknown>) ?? {},
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapCaptureArtifactDto(r: Record<string, unknown>): CaptureArtifact {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    session_id: String(r.session_id),
    event_id: r.event_id ? String(r.event_id) : null,
    stored_object_id: String(r.stored_object_id),
    derived_object_id: r.derived_object_id ? String(r.derived_object_id) : null,
    artifact_kind: (r.artifact_kind as CaptureArtifact['artifact_kind']) ?? 'other',
    source_origin: (r.source_origin as CaptureArtifact['source_origin']) ?? 'camera',
    sha256: String(r.sha256),
    mime_type: String(r.mime_type),
    byte_size: toNum(r.byte_size, 0),
    duration_ms: toNullableNum(r.duration_ms),
    clip_offset_ms: toNullableNum(r.clip_offset_ms),
    quality_metrics: (r.quality_metrics as Record<string, unknown>) ?? {},
    status: (r.status as CaptureArtifact['status']) ?? 'available',
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapFieldObservationDto(r: Record<string, unknown>): FieldObservation {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    session_id: r.session_id ? String(r.session_id) : null,
    artifact_id: r.artifact_id ? String(r.artifact_id) : null,
    observation_type: (r.observation_type as FieldObservation['observation_type']) ?? 'manual_measurement',
    field_name: String(r.field_name ?? 'measurement'),
    raw_value: r.raw_value !== null && r.raw_value !== undefined ? String(r.raw_value) : null,
    raw_unit: r.raw_unit ? String(r.raw_unit) : null,
    normalized_value:
      r.normalized_value !== null && r.normalized_value !== undefined
        ? String(r.normalized_value)
        : null,
    normalized_unit: r.normalized_unit ? String(r.normalized_unit) : null,
    weight_kind: (r.weight_kind as FieldObservation['weight_kind']) ?? null,
    exact_source_ref: (r.exact_source_ref as Record<string, unknown>) ?? {},
    proposed_payload: (r.proposed_payload as Record<string, unknown>) ?? {},
    confirmed_payload:
      r.confirmed_payload && typeof r.confirmed_payload === 'object'
        ? (r.confirmed_payload as Record<string, unknown>)
        : null,
    status: (r.status as FieldObservation['status']) ?? 'proposed',
    contradiction_details:
      r.contradiction_details && typeof r.contradiction_details === 'object'
        ? (r.contradiction_details as Record<string, unknown>)
        : null,
    prior_value:
      r.prior_value && typeof r.prior_value === 'object'
        ? (r.prior_value as Record<string, unknown>)
        : null,
    correction_reason: r.correction_reason ? String(r.correction_reason) : null,
    expected_version: toNum(r.expected_version, 1),
    proposed_by_source:
      (r.proposed_by_source as FieldObservation['proposed_by_source']) ?? 'deterministic_ocr',
    confirmed_by: r.confirmed_by ? String(r.confirmed_by) : null,
    confirmed_at: toNullableIsoTs(r.confirmed_at),
    published_entity_type: r.published_entity_type ? String(r.published_entity_type) : null,
    published_entity_id: r.published_entity_id ? String(r.published_entity_id) : null,
    created_at: toIsoTs(r.created_at ?? r.created_date),
    updated_at: toIsoTs(r.updated_at ?? r.updated_date ?? r.created_at ?? r.created_date),
  };
}

export function mapWeightTicketDto(r: Record<string, unknown>): WeightTicket {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    ticket_number: String(r.ticket_number),
    hauler_name: String(r.hauler_name),
    hauler_account_number: r.hauler_account_number ? String(r.hauler_account_number) : null,
    material_code: String(r.material_code),
    stream: (r.stream as WeightTicket['stream']) ?? 'unknown',
    raw_weight: toNum(r.raw_weight, 0),
    raw_unit: (r.raw_unit as WeightTicket['raw_unit']) ?? 'kg',
    normalized_kg: toNum(r.normalized_kg, 0),
    normalized_kg_exact:
      r.normalized_kg_exact !== undefined && r.normalized_kg_exact !== null
        ? String(r.normalized_kg_exact)
        : String(toNum(r.normalized_kg, 0)),
    destination_facility: String(r.destination_facility ?? ''),
    declared_destination: r.declared_destination ? String(r.declared_destination) : null,
    verified_destination: r.verified_destination ? String(r.verified_destination) : null,
    verified_treatment: r.verified_treatment ? String(r.verified_treatment) : null,
    destination_evidence_object_id: r.destination_evidence_object_id
      ? String(r.destination_evidence_object_id)
      : null,
    destination_verified: Boolean(r.destination_verified),
    destination_verified_at: toNullableIsoTs(r.destination_verified_at),
    destination_verified_ref: r.destination_verified_ref
      ? String(r.destination_verified_ref)
      : null,
    requires_destination_evidence_review: Boolean(r.requires_destination_evidence_review),
    gross_weight: toNullableNum(r.gross_weight),
    tare_weight: toNullableNum(r.tare_weight),
    net_weight: toNullableNum(r.net_weight),
    scale_resolution: toNullableNum(r.scale_resolution),
    ticket_status:
      (r.ticket_status as WeightTicket['ticket_status']) ??
      (Boolean(r.destination_verified) ? 'verified' : 'pending_destination'),
    batch_id: r.batch_id ? String(r.batch_id) : null,
    source_session_id: r.source_session_id ? String(r.source_session_id) : null,
    source_observation_id: r.source_observation_id ? String(r.source_observation_id) : null,
    revision_number: toNum(r.revision_number, 1),
    allocation_method: (r.allocation_method as WeightTicket['allocation_method']) ?? 'measured',
    transfer_date: toCivilDate(r.transfer_date),
    manifest_ref: r.manifest_ref ? String(r.manifest_ref) : null,
    object_id: r.object_id ? String(r.object_id) : null,
    dedupe_fingerprint: String(r.dedupe_fingerprint ?? ''),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapRscoMeasuredSampleDto(r: Record<string, unknown>): RscoMeasuredSampleDto {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    stream: (r.stream as RscoMeasuredSampleDto['stream']) ?? 'compost',
    period_start: toCivilDate(r.period_start),
    period_end: toCivilDate(r.period_end),
    sample_method: String(r.sample_method ?? 'weight_audit'),
    sample_unit: String(r.sample_unit ?? 'kg'),
    measured_numerator: toNum(r.measured_numerator, 0),
    measured_denominator: toNum(r.measured_denominator, 1),
    observed_contamination_pct: toNum(r.observed_contamination_pct, 0),
    audit_level: (r.audit_level as RscoMeasuredSampleDto['audit_level']) ?? 'self_assessment',
    artifact_id: r.artifact_id ? String(r.artifact_id) : null,
    recorded_by: String(r.recorded_by),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapCorrectiveActionDto(r: Record<string, unknown>): CorrectiveActionDto {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    shift: String(r.shift ?? 'Day'),
    stream: (r.stream as CorrectiveActionDto['stream']) ?? 'unknown',
    issue_type: String(r.issue_type),
    material_code: String(r.material_code),
    assigned_to: String(r.assigned_to ?? 'Site Lead'),
    instruction: String(r.instruction),
    due_date: toCivilDate(r.due_date, todayLocalDate()),
    status: (r.status as CorrectiveActionDto['status']) ?? 'open',
    followup_photo_id: r.followup_photo_id ? String(r.followup_photo_id) : null,
    rscop_plan_id: r.rscop_plan_id ? String(r.rscop_plan_id) : null,
    source_evidence_id: r.source_evidence_id ? String(r.source_evidence_id) : null,
    source_observation_id: r.source_observation_id ? String(r.source_observation_id) : null,
    closed_by: r.closed_by ? String(r.closed_by) : null,
    closed_at: toNullableIsoTs(r.closed_at),
    closure_notes: r.closure_notes ? String(r.closure_notes) : null,
    verified_by: r.verified_by ? String(r.verified_by) : null,
    verified_at: toNullableIsoTs(r.verified_at),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapRscopPlanDto(r: Record<string, unknown>): RscopPlanDto {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    period_start: toCivilDate(r.period_start),
    period_end: toCivilDate(r.period_end),
    findings_summary: (r.findings_summary as Record<string, unknown>) ?? {},
    training_log: Array.isArray(r.training_log)
      ? (r.training_log as Record<string, unknown>[])
      : [],
    actions_summary: (r.actions_summary as Record<string, unknown>) ?? {},
    signed_by: r.signed_by ? String(r.signed_by) : null,
    signed_at: toNullableIsoTs(r.signed_at),
    status: (r.status as RscopPlanDto['status']) ?? 'draft',
  };
}

export function mapDepositBondPaymentDto(r: Record<string, unknown>): DepositBondPaymentDto {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    claim_id: String(r.claim_id),
    payment_proof_object_id: String(r.payment_proof_object_id),
    payment_proof_ref: String(r.payment_proof_ref),
    idempotency_key: r.idempotency_key ? String(r.idempotency_key) : null,
    received_amount_minor: toNum(r.received_amount_minor, 0),
    created_by: String(r.created_by),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapDepositBondClaimDto(
  r: Record<string, unknown>,
  payments?: DepositBondPaymentDto[]
): DepositBondClaimDto {
  const potentialMinor = toNum(r.potential_amount_minor, 0);
  const receivedMinor = toNum(r.received_amount_minor, 0);
  const surplusMinor =
    r.surplus_minor !== undefined && r.surplus_minor !== null
      ? toNum(r.surplus_minor, 0)
      : Math.max(0, receivedMinor - potentialMinor);
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    claim_code: String(r.claim_code),
    period_start: toCivilDate(r.period_start),
    period_end: toCivilDate(r.period_end),
    eligible_mass_kg: toNum(r.eligible_mass_kg, 0),
    potential_amount_minor: potentialMinor,
    readiness_status: (r.readiness_status as DepositBondClaimDto['readiness_status']) ?? 'missing_receipt',
    received_amount_minor: receivedMinor,
    surplus_minor: surplusMinor,
    payment_proof_object_id: r.payment_proof_object_id ? String(r.payment_proof_object_id) : null,
    payment_proof_ref: r.payment_proof_ref ? String(r.payment_proof_ref) : null,
    linked_ticket_ids: Array.isArray(r.linked_ticket_ids)
      ? r.linked_ticket_ids.map(String)
      : [],
    verified_eligible_mass_kg:
      r.verified_eligible_mass_kg !== undefined && r.verified_eligible_mass_kg !== null
        ? toNum(r.verified_eligible_mass_kg, 0)
        : toNum(r.eligible_mass_kg, 0),
    proposed_amount_minor:
      r.proposed_amount_minor !== undefined && r.proposed_amount_minor !== null
        ? toNum(r.proposed_amount_minor, potentialMinor)
        : potentialMinor,
    lacks_verified_ticket_evidence: Boolean(r.lacks_verified_ticket_evidence),
    ...(payments !== undefined ? { payments } : {}),
    created_at: toIsoTs(r.created_at ?? r.created_date),
    updated_at: toIsoTs(r.updated_at ?? r.updated_date ?? r.created_at ?? r.created_date),
  };
}

export function mapReportExportDto(r: Record<string, unknown>): ReportExportDto {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: r.site_id ? String(r.site_id) : null,
    framework: (r.framework as ReportExportDto['framework']) ?? 'SB_253_CAT5',
    period_start: toCivilDate(r.period_start),
    period_end: toCivilDate(r.period_end),
    revision_number: toNum(r.revision_number, 1),
    parent_export_id: r.parent_export_id ? String(r.parent_export_id) : null,
    totals_snapshot: (r.totals_snapshot as Record<string, unknown>) ?? {},
    diff_from_prior:
      r.diff_from_prior && typeof r.diff_from_prior === 'object'
        ? (r.diff_from_prior as ReportExportDto['diff_from_prior'])
        : null,
    package_sha256: String(r.package_sha256),
    reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
    signed_at: toNullableIsoTs(r.signed_at),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapTraceLogDto(r: Record<string, unknown>): AgentTraceLog {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: r.site_id ? String(r.site_id) : null,
    trace_id: String(r.trace_id),
    span_id: String(r.span_id),
    parent_span_id: r.parent_span_id ? String(r.parent_span_id) : null,
    job_id: r.job_id ? String(r.job_id) : null,
    run_id: r.run_id ? String(r.run_id) : null,
    actor_role: (r.actor_role as AgentTraceLog['actor_role']) ?? 'worker_system',
    agent_name: (r.agent_name as AgentTraceLog['agent_name']) ?? 'Coordinator',
    tool_name: String(r.tool_name),
    prompt_version: String(r.prompt_version ?? '1.0.0'),
    model_id: String(r.model_id ?? 'deterministic'),
    model_version: String(r.model_version ?? '1.0'),
    latency_ms: toNum(r.latency_ms, 0),
    tokens_in: toNullableNum(r.tokens_in),
    tokens_cached: toNullableNum(r.tokens_cached),
    tokens_out: toNullableNum(r.tokens_out),
    cost_usd: toNum(r.cost_usd, 0),
    cost_is_estimated: Boolean(r.cost_is_estimated),
    decision: (r.decision as AgentTraceLog['decision']) ?? 'COMPLETE',
    reason_code: r.reason_code ? String(r.reason_code) : null,
    metadata_scrubbed: (r.metadata_scrubbed as Record<string, unknown>) ?? {},
    is_replay: Boolean(r.is_replay),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapFactoryTemplateDto(r: Record<string, unknown>): FactoryTemplateVersionDto {
  const evalObj = (r.eval_metrics as Record<string, unknown>) ?? {};
  return {
    id: toDtoId(r),
    template_name: String(r.template_name),
    version: String(r.version),
    status: (r.status as FactoryTemplateVersionDto['status']) ?? 'staging',
    changelog: Array.isArray(r.changelog) ? r.changelog.map(String) : [],
    eval_metrics: {
      precision: toNum(evalObj.precision, 0),
      recall: toNum(evalObj.recall, 0),
      automation_coverage: toNum(evalObj.automation_coverage, 0),
      false_block_rate: toNum(evalObj.false_block_rate, 0),
      avg_cost_usd: toNum(evalObj.avg_cost_usd, 0),
    },
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapMailboxMessageDto(r: Record<string, unknown>) {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    dispute_id: r.dispute_id ? String(r.dispute_id) : null,
    outbox_id: r.outbox_id ? String(r.outbox_id) : null,
    recipient: String(r.recipient),
    subject: String(r.subject),
    body_text: String(r.body_text),
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    channel_mode: String(r.channel_mode ?? 'local_mailbox'),
    external_ref: r.external_ref ? String(r.external_ref) : null,
    delivery_status: String(r.delivery_status ?? 'sent'),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}

export function mapVoiceCallEventDto(r: Record<string, unknown>) {
  return {
    id: toDtoId(r),
    org_id: String(r.org_id),
    dispute_id: r.dispute_id ? String(r.dispute_id) : null,
    call_sid: String(r.call_sid),
    state: (r.state as 'ringing' | 'joined' | 'transferred' | 'ended' | 'no_answer') ?? 'ringing',
    dtmf_digit: r.dtmf_digit ? String(r.dtmf_digit) : null,
    human_joined: Boolean(r.human_joined),
    recording_blocked: r.recording_blocked !== undefined ? Boolean(r.recording_blocked) : true,
    created_at: toIsoTs(r.created_at ?? r.created_date),
  };
}
