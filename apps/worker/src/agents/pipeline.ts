import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  BedrockModelRunner,
  classifyArtifactKind,
  checkScaleTicketBalance,
  createBedrockModelRunner,
  LocalObjectStore,
  M1ModelRouter,
  parseScaleDisplayReading,
  reconcileVoiceAndDocument,
  type BedrockProviderRunTelemetry,
} from '@veriwaste/adapters';
import {
  computePackageDigest,
  ExtractedInvoicePayloadSchema,
  type BinPhotoEvidence,
  type Citation,
  type ContractRule,
  type CustomerClass,
  type DisputePackagePayload,
  type ExtractedInvoiceLine,
  type ExtractedInvoicePayload,
  type FieldObservationSource,
  type FieldObservationStatus,
  type FieldObservationType,
  type FrameQualityStatus,
  type MunicipalTariffSnapshot,
  type ServiceEvent,
  type Site,
  type VendorMaster,
  type WeightKind,
  type WeightTicket,
  type WeightUnit,
} from '@veriwaste/contracts';
import {
  computeDisputeSealingDigest,
  computeWeeklyCy,
  detectVendorMasterMutation,
  evaluateInvoiceFromRules,
  evaluateThreeWayMatch,
  selectEffectiveRuleForLine,
  type EvaluatedTypedLineResult,
  type EvaluateInvoiceFromRulesResult,
  type LineServiceFactsInput,
  type SiteIdentityTarget,
} from '@veriwaste/domain';
import {
  assertAgentBudgetWithinLimits,
  assertOperationalToolAllowed,
} from '@veriwaste/factory';
import {
  applyConflictIsolationToLines,
  detectContractTariffConflicts,
} from '@veriwaste/rules';
import { z } from 'zod';
import type { WorkerConfig } from '../config.js';
import { withWorkerTenantTx } from '../db.js';
import { recordKnownOrgId } from '../knownOrgs.js';
import {
  type ClaimedJob,
  loadJobCheckpoints,
  renewJobLease,
  saveJobCheckpointAndVerifyLease,
  scopeForJob,
} from '../lease.js';
import { emitWorkerTraceSpan, getOrgDailySpendUsd } from '../traces.js';
import {
  extractCustomerClassFromSegments,
  extractInvoiceDeterministically,
  type DeterministicExtractionOutcome,
} from './extractor.js';

const InvoiceVisionProposalSchema = z.object({
  payload: ExtractedInvoicePayloadSchema,
  needs_manual_review: z.boolean().default(false),
  review_reasons: z.array(z.string()).default([]),
  extracted_customer_class: z
    .enum(['commercial', 'residential_multiunit', 'municipal', 'industrial'])
    .nullable()
    .default(null),
});

const CaptureVisionProposalSchema = z.object({
  detected_kind: z.enum(['scale_display', 'weight_ticket', 'invoice', 'container', 'other']),
  numeric_value: z.number().finite().nullable(),
  unit: z.string().min(1).nullable(),
  weight_kind: z.enum(['gross', 'tare', 'net']).nullable().optional(),
  contamination_pct: z.number().min(0).max(100).nullable().optional(),
  notes: z.string().optional(),
});

async function getOrgDailyProviderSpendUsd(
  client: PoolClient,
  orgId: string
): Promise<number> {
  const res = await client.query<{ total_spent: number | string | null }>(
    `SELECT COALESCE(SUM(cost_usd), 0)::double precision AS total_spent
     FROM provider_runs
     WHERE org_id = $1
       AND created_at >= date_trunc('day', now())`,
    [orgId]
  );
  const val = Number(res.rows[0]?.total_spent ?? 0);
  return Number.isFinite(val) ? val : 0;
}

function resolveSiteCloudAuthorized(params: {
  readonly payloadFlag: unknown;
  readonly siteServiceConfig: Record<string, unknown> | null | undefined;
  readonly config: WorkerConfig;
}): boolean {
  const siteCfg = params.siteServiceConfig ?? {};
  const explicitDeny =
    params.payloadFlag === false ||
    siteCfg.cloud_llm_authorized === false ||
    siteCfg.cloud_authorized === false;
  if (explicitDeny) return false;

  const explicitAllow =
    params.payloadFlag === true ||
    siteCfg.cloud_llm_authorized === true ||
    siteCfg.cloud_authorized === true;
  if (explicitAllow) return true;

  return (
    params.config.bedrockEnabled &&
    params.config.canonicalRunProfile === 'synthetic_connected'
  );
}

function detectImageFormatFromMime(mimeType: string | null | undefined): 'png' | 'jpeg' | 'webp' | null {
  const m = (mimeType ?? '').trim().toLowerCase();
  if (m === 'image/png') return 'png';
  if (m === 'image/jpeg' || m === 'image/jpg') return 'jpeg';
  if (m === 'image/webp') return 'webp';
  return null;
}

function getEffectiveModelRouter(
  baseRouter: M1ModelRouter | undefined,
  config: WorkerConfig,
  siteCloudAuthorized: boolean
): M1ModelRouter {
  if (
    baseRouter &&
    (!config.bedrockEnabled || !siteCloudAuthorized || baseRouter.getModelStatus() !== 'absent')
  ) {
    return baseRouter;
  }
  return new M1ModelRouter({
    runProfile: config.rawRunProfile,
    replayMode: config.replayMode,
    bedrockEnabled: config.bedrockEnabled,
    cloudModelId: config.bedrockModelId ?? undefined,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? val : d.toISOString();
  }
  return new Date().toISOString();
}

function toCivil(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'string') return val.slice(0, 10);
  return '';
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function mapSite(row: Record<string, unknown>): Site {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    vendor_account_number: String(row.vendor_account_number),
    vendor_name: String(row.vendor_name),
    name: String(row.name),
    address_line1: String(row.address_line1),
    city: String(row.city),
    state: String(row.state),
    postal_code: String(row.postal_code),
    customer_class: row.customer_class as Site['customer_class'],
    has_compactor: row.has_compactor === null ? null : Boolean(row.has_compactor),
    bins_config: Array.isArray(row.bins_config) ? row.bins_config : [],
    service_config: (row.service_config as Site['service_config']) ?? {
      weekend_service: false,
      excess_cardboard_basis: null,
      service_days: [],
      evergreen_notice_days: null,
      renewal_effective_date: null,
      credit_window_days: 30,
      proration_weight: 1,
    },
    effective_from: toCivil(row.effective_from),
    effective_to: row.effective_to ? toCivil(row.effective_to) : null,
    timezone: row.timezone ? String(row.timezone) : 'America/Los_Angeles',
    created_at: toIso(row.created_at),
  };
}

function mapContractRule(
  row: Record<string, unknown>,
  options: { readonly treatSupersededAsApprovedForPin?: boolean } = {}
): ContractRule {
  const rawStatus = String(row.status) as ContractRule['status'];
  const effectiveStatus: ContractRule['status'] =
    options.treatSupersededAsApprovedForPin && rawStatus === 'superseded'
      ? 'approved'
      : rawStatus;

  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: row.site_id ? String(row.site_id) : null,
    contract_code: String(row.contract_code),
    revision: Number(row.revision),
    rule_id: String(row.rule_id),
    rule_type: String(row.rule_type),
    page_number: Number(row.page_number),
    clause_text: String(row.clause_text),
    typed_rule: (row.typed_rule as Record<string, unknown>) ?? {},
    unit: String(row.unit),
    priority: Number(row.priority),
    precedence_tier:
      row.precedence_tier !== undefined && row.precedence_tier !== null
        ? Number(row.precedence_tier)
        : row.site_id
          ? 10
          : 20,
    contract_review_id: row.contract_review_id ? String(row.contract_review_id) : null,
    source_object_id: row.source_object_id ? String(row.source_object_id) : null,
    vendor_account_number: row.vendor_account_number
      ? String(row.vendor_account_number)
      : null,
    effective_from: toCivil(row.effective_from),
    effective_to: row.effective_to ? toCivil(row.effective_to) : null,
    status: effectiveStatus,
    citation: String(row.citation),
    approved_by: row.approved_by ? String(row.approved_by) : null,
    approved_at: row.approved_at ? toIso(row.approved_at) : null,
    retired_at: row.retired_at ? toIso(row.retired_at) : null,
    retired_by: row.retired_by ? String(row.retired_by) : null,
    publication_event_id: row.publication_event_id ? String(row.publication_event_id) : null,
    publication_digest: row.publication_digest ? String(row.publication_digest) : null,
    created_at: toIso(row.created_at),
  };
}

function mapTariff(
  row: Record<string, unknown>,
  options: { readonly treatSupersededAsApprovedForPin?: boolean } = {}
): MunicipalTariffSnapshot {
  const rawStatus = String(row.status) as MunicipalTariffSnapshot['status'];
  const effectiveStatus: MunicipalTariffSnapshot['status'] =
    options.treatSupersededAsApprovedForPin && rawStatus === 'superseded'
      ? 'approved'
      : rawStatus;

  return {
    id: String(row.id),
    org_id: row.org_id ? String(row.org_id) : null,
    source_id: String(row.source_id),
    jurisdiction: String(row.jurisdiction),
    source_url: String(row.source_url),
    customer_class: row.customer_class as MunicipalTariffSnapshot['customer_class'],
    fetched_at: toIso(row.fetched_at),
    effective_from: toCivil(row.effective_from),
    effective_to: row.effective_to ? toCivil(row.effective_to) : null,
    raw_object_sha256: String(row.raw_object_sha256),
    parser_version: String(row.parser_version),
    parsed_rules: (row.parsed_rules as Record<string, unknown>) ?? {},
    raw_content_ref: String(row.raw_content_ref),
    is_live: Boolean(row.is_live),
    is_replay: Boolean(row.is_replay),
    status: effectiveStatus,
    reviewed_by: row.reviewed_by ? String(row.reviewed_by) : null,
    reviewed_at: row.reviewed_at ? toIso(row.reviewed_at) : null,
    created_at: toIso(row.created_at),
  };
}

async function persistProviderRun(
  client: PoolClient,
  params: {
    readonly id?: string;
    readonly orgId: string | null;
    readonly runProfile: string;
    readonly providerType: 'bedrock' | 'apify' | 'ocr' | 'email' | 'whatsapp' | 'voice';
    readonly modelOrActorId: string;
    readonly replayKey?: string | null;
    readonly isReplay: boolean;
    readonly status: 'ok' | 'error' | 'blocked_budget' | 'blocked_policy' | 'replay_hit';
    readonly latencyMs: number;
    readonly tokensIn?: number | null;
    readonly tokensOut?: number | null;
    readonly costUsd?: number | null;
    readonly rejectedFields?: readonly string[];
    readonly requestDigest: string;
    readonly responseDigest?: string | null;
    readonly replayPayloadRef?: string | null;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO provider_runs (
       id, org_id, run_profile, provider_type, model_or_actor_id, replay_key, is_replay,
       status, latency_ms, tokens_in, tokens_out, cost_usd, rejected_fields,
       request_digest, response_digest, replay_payload_ref
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      params.id ?? randomUUID(),
      params.orgId,
      params.runProfile,
      params.providerType,
      params.modelOrActorId,
      params.replayKey ?? null,
      params.isReplay,
      params.status,
      Math.max(0, Math.round(params.latencyMs)),
      params.tokensIn ?? null,
      params.tokensOut ?? null,
      params.costUsd ?? null,
      JSON.stringify(params.rejectedFields ?? []),
      params.requestDigest,
      params.responseDigest ?? null,
      params.replayPayloadRef ?? null,
    ]
  );
}

const KNOWN_TYPED_RULE_TYPES = new Set([
  'fixed_fee',
  'per_pickup',
  'volumetric_haul',
  'diversion_discount',
  'elevation_surcharge',
  'distance_surcharge',
  'access_gate',
  'excess_cardboard',
  'contamination',
]);

function inferRuleTypeForLine(
  extLine: ExtractedInvoiceLine,
  contractRules: readonly ContractRule[]
): string | null {
  const meta = (extLine.metadata ?? {}) as Record<string, unknown>;
  if (typeof meta.rule_type === 'string' && meta.rule_type.trim()) {
    return meta.rule_type.trim();
  }
  if (extLine.category_hint && KNOWN_TYPED_RULE_TYPES.has(extLine.category_hint)) {
    return extLine.category_hint;
  }
  if (typeof meta.category === 'string' && KNOWN_TYPED_RULE_TYPES.has(meta.category)) {
    return meta.category;
  }

  const lowerDesc = (extLine.description.value ?? '').toLowerCase();
  if (lowerDesc.includes('diversion')) return 'diversion_discount';
  if (lowerDesc.includes('elevation')) return 'elevation_surcharge';
  if (lowerDesc.includes('distance')) return 'distance_surcharge';
  if (lowerDesc.includes('access') || lowerDesc.includes('gate')) return 'access_gate';
  if (lowerDesc.includes('cardboard')) return 'excess_cardboard';
  if (lowerDesc.includes('contamination')) return 'contamination';
  if (lowerDesc.includes('fixed') || lowerDesc.includes('flat fee')) return 'fixed_fee';
  if (lowerDesc.includes('pickup')) return 'per_pickup';
  if (lowerDesc.includes('volumetric') || lowerDesc.includes('haul') || lowerDesc.includes('compactor')) {
    return 'volumetric_haul';
  }

  const distinctTypes = new Set(
    contractRules.filter((r) => r.status === 'approved').map((r) => r.rule_type)
  );
  if (distinctTypes.size === 1) {
    return [...distinctTypes][0]!;
  }
  return null;
}

export interface GuardianDisputeVerificationInput {
  readonly package_payload: DisputePackagePayload;
  readonly package_digest: string;
  readonly expected_sealing_digest?: string | null;
  readonly credit_window_days?: number;
  readonly recipient_channel?: 'local_mailbox' | 'email' | 'whatsapp' | 'voice_sim' | 'manual_export';
  readonly line_provenance?: ReadonlyArray<{
    readonly line_id: string;
    readonly rule_source_type: string | null;
    readonly contract_rule_id: string | null;
    readonly evidence_corroborated?: boolean;
    readonly eligibility_deadline?: string | null;
    readonly deadline_status?: 'eligible' | 'risk_lt_7d' | 'expired' | 'uncertain_deadline';
  }>;
}

export interface GuardianDisputeVerificationResult {
  readonly passed: boolean;
  readonly decision: 'PASS' | 'BLOCK';
  readonly reason_codes: readonly string[];
}

/**
 * INT-06: Deterministic Guardian gate validating dispute package amounts,
 * line citations, rule provenance, evidence presence, and sealing digest.
 */
export function validateDisputePackageWithGuardian(
  input: GuardianDisputeVerificationInput
): GuardianDisputeVerificationResult {
  const reasons: string[] = [];
  const pkg = input.package_payload;

  const recomputedDigest = computePackageDigest(pkg);
  if (recomputedDigest !== input.package_digest) {
    reasons.push('GUARDIAN_PACKAGE_DIGEST_MISMATCH');
  }

  if (!Array.isArray(pkg.lines) || pkg.lines.length === 0) {
    reasons.push('GUARDIAN_EMPTY_DISPUTE_LINES');
  }

  if (pkg.total_claimed_minor <= 0) {
    reasons.push('GUARDIAN_NON_POSITIVE_CLAIMED_AMOUNT');
  }

  let linesDeltaSum = 0;
  for (const line of pkg.lines) {
    if (line.expected_minor === null || line.expected_minor === undefined) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_MISSING_EXPECTED_MINOR`);
    }
    if (line.delta_minor <= 0) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_NON_POSITIVE_DELTA`);
    }
    if (
      line.expected_minor !== null &&
      line.billed_minor - line.expected_minor < line.delta_minor
    ) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_UNBACKED_CLAIMED_DELTA`);
    }
    if (!line.formula || !line.formula.trim()) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_MISSING_FORMULA`);
    }
    if (!Array.isArray(line.citations) || line.citations.length === 0) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_MISSING_CITATIONS`);
    } else {
      const hasMonetarySource = line.citations.some(
        (c) =>
          (c.source_type === 'contract_rule' || c.source_type === 'tariff_snapshot') &&
          Boolean(c.source_id)
      );
      if (!hasMonetarySource) {
        reasons.push(`GUARDIAN_LINE_${line.line_number}_LACKS_RULE_PROVENANCE_CITATION`);
      }
    }

    const prov = input.line_provenance?.find((p) => p.line_id === line.line_id);
    if (prov) {
      if (!prov.rule_source_type) {
        reasons.push(`GUARDIAN_LINE_${line.line_number}_MISSING_RULE_SOURCE_TYPE`);
      }
      if (prov.evidence_corroborated === false) {
        reasons.push(`GUARDIAN_LINE_${line.line_number}_EVIDENCE_NOT_CORROBORATED`);
      }
    }
    linesDeltaSum += line.delta_minor;
  }

  if (pkg.lines.length > 0 && linesDeltaSum !== pkg.total_claimed_minor) {
    reasons.push('GUARDIAN_TOTAL_CLAIMED_MISMATCH');
  }

  if (input.expected_sealing_digest && pkg.lines.length > 0) {
    const computedSealing = computeDisputeSealingDigest({
      account_number: pkg.account_number,
      vendor_name: pkg.vendor_name,
      site_id: pkg.site_id,
      currency: pkg.currency,
      total_claimed_minor: pkg.total_claimed_minor,
      recipient_email: pkg.recipient_email,
      recipient_channel: input.recipient_channel ?? 'local_mailbox',
      credit_window_days: input.credit_window_days ?? 30,
      attachment_object_ids: pkg.attachment_object_ids ?? [],
      lines: pkg.lines.map((l) => {
        const prov = input.line_provenance?.find((p) => p.line_id === l.line_id);
        return {
          line_id: l.line_id,
          line_number: l.line_number,
          service_date: l.service_date,
          billed_minor: l.billed_minor,
          expected_minor: l.expected_minor,
          delta_minor: l.delta_minor,
          formula: l.formula,
          citations: l.citations,
          evidence_ids: l.evidence_ids,
          rule_source_type: prov?.rule_source_type ?? null,
          contract_rule_id: prov?.contract_rule_id ?? null,
          eligibility_deadline: prov?.eligibility_deadline ?? null,
          deadline_status: prov?.deadline_status,
        };
      }),
    });
    if (computedSealing !== input.expected_sealing_digest) {
      reasons.push('GUARDIAN_SEALING_DIGEST_MISMATCH');
    }
  }

  const deduped = [...new Set(reasons)];
  return {
    passed: deduped.length === 0,
    decision: deduped.length === 0 ? 'PASS' : 'BLOCK',
    reason_codes: deduped,
  };
}

interface EvaluatedStageOutput {
  readonly evalStatus: string;
  readonly evalResult: EvaluateInvoiceFromRulesResult;
  readonly totalExpectedMinor: number | null;
  readonly validatedCount: number;
  readonly unbackedFindingDetected: boolean;
  readonly conflictCount: number;
  readonly lineIds: readonly string[];
}

async function evaluateAndPersistAuditLines(params: {
  readonly client: PoolClient;
  readonly orgId: string;
  readonly siteId: string;
  readonly auditId: string;
  readonly revisionId: string;
  readonly extractedPayload: ExtractedInvoicePayload;
  readonly extractedCustomerClass: CustomerClass | null;
  readonly needsManualReview: boolean;
  readonly injectionDetected: boolean;
  readonly vendorMutationBlocked: boolean;
  readonly vendorMutationReasons: readonly string[];
  readonly pinnedContractRuleIds?: readonly string[] | null;
  readonly pinnedTariffSnapshotIds?: readonly string[] | null;
}): Promise<EvaluatedStageOutput> {
  const { client, orgId, siteId, auditId, revisionId, extractedPayload } = params;

  const siteRes = await client.query(`SELECT * FROM sites WHERE id = $1`, [siteId]);
  if (siteRes.rows.length === 0) {
    throw new Error(`Site ${siteId} not found`);
  }
  const site = mapSite(siteRes.rows[0]!);

  // INT-05: In-flight pinning — resolve exact pinned IDs when provided instead of querying live rows
  let rawContractRules: ContractRule[];
  if (Array.isArray(params.pinnedContractRuleIds)) {
    if (params.pinnedContractRuleIds.length === 0) {
      rawContractRules = [];
    } else {
      const contractRes = await client.query(
        `SELECT * FROM contract_rules
         WHERE id = ANY($1::uuid[])
           AND status IN ('approved', 'superseded')`,
        [params.pinnedContractRuleIds]
      );
      rawContractRules = contractRes.rows.map((r) =>
        mapContractRule(r, { treatSupersededAsApprovedForPin: true })
      );
    }
  } else {
    const contractRes = await client.query(
      `SELECT * FROM contract_rules
       WHERE status = 'approved'
         AND (
           site_id = $1
           OR (
             site_id IS NULL
             AND (
               vendor_account_number IS NULL
               OR lower(trim(vendor_account_number)) = lower(trim($2))
             )
           )
         )`,
      [siteId, site.vendor_account_number]
    );
    rawContractRules = contractRes.rows.map((r) => mapContractRule(r));
  }

  let tariffs: MunicipalTariffSnapshot[];
  if (Array.isArray(params.pinnedTariffSnapshotIds)) {
    if (params.pinnedTariffSnapshotIds.length === 0) {
      tariffs = [];
    } else {
      const tariffRes = await client.query(
        `SELECT * FROM municipal_tariff_snapshots
         WHERE id = ANY($1::uuid[])
           AND status IN ('approved', 'superseded')
         ORDER BY effective_from ASC`,
        [params.pinnedTariffSnapshotIds]
      );
      tariffs = tariffRes.rows.map((r) =>
        mapTariff(r, { treatSupersededAsApprovedForPin: true })
      );
    }
  } else {
    const tariffRes = await client.query(
      `SELECT * FROM municipal_tariff_snapshots
       WHERE status = 'approved' AND (org_id IS NULL OR org_id = $1)
       ORDER BY effective_from ASC`,
      [orgId]
    );
    tariffs = tariffRes.rows.map((r) => mapTariff(r));
  }

  const conflictCheck = detectContractTariffConflicts(rawContractRules, tariffs);
  const contractRules = conflictCheck.updated_contract_rules;

  const evRes = await client.query(`SELECT * FROM service_events WHERE site_id = $1`, [siteId]);
  const photoRes = await client.query(`SELECT * FROM bin_photo_evidence WHERE site_id = $1`, [
    siteId,
  ]);
  const ticketRes = await client.query(`SELECT * FROM weight_tickets WHERE site_id = $1`, [
    siteId,
  ]);

  const serviceEvents: ServiceEvent[] = evRes.rows.map((r) => ({
    id: String(r.id),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    bin_id: String(r.bin_id),
    stream: r.stream as ServiceEvent['stream'],
    scheduled_start: toIso(r.scheduled_start),
    scheduled_end: toIso(r.scheduled_end),
    service_date: toCivil(r.service_date),
    status: r.status as ServiceEvent['status'],
  }));

  const photos: BinPhotoEvidence[] = photoRes.rows.map((r) => ({
    id: String(r.id),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    bin_id: String(r.bin_id),
    stream: r.stream as BinPhotoEvidence['stream'],
    captured_at_utc: toIso(r.captured_at_utc),
    captured_local_date: toCivil(r.captured_local_date),
    phase: r.phase as BinPhotoEvidence['phase'],
    object_id: String(r.object_id),
    sanitized_object_id: r.sanitized_object_id ? String(r.sanitized_object_id) : null,
    image_sha256: String(r.image_sha256),
    quality_status: r.quality_status as BinPhotoEvidence['quality_status'],
    fill_band: (r.fill_band ?? null) as BinPhotoEvidence['fill_band'],
    proposed_labels: Array.isArray(r.proposed_labels) ? r.proposed_labels : [],
    confirmed_labels: Array.isArray(r.confirmed_labels) ? r.confirmed_labels : null,
    confirmation_status: r.confirmation_status as BinPhotoEvidence['confirmation_status'],
    abstention_reason: r.abstention_reason ? String(r.abstention_reason) : null,
    expected_version: Number(r.expected_version),
    confirmed_by: r.confirmed_by ? String(r.confirmed_by) : null,
    confirmed_at: r.confirmed_at ? toIso(r.confirmed_at) : null,
    created_at: toIso(r.created_at),
  }));

  const weightTickets: WeightTicket[] = ticketRes.rows.map((r) => ({
    id: String(r.id),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    ticket_number: String(r.ticket_number),
    hauler_name: String(r.hauler_name),
    material_code: String(r.material_code),
    stream: r.stream as WeightTicket['stream'],
    raw_weight: Number(r.raw_weight),
    raw_unit: r.raw_unit as WeightTicket['raw_unit'],
    normalized_kg: Number(r.normalized_kg),
    destination_facility: String(r.destination_facility ?? ''),
    destination_verified: Boolean(r.destination_verified),
    allocation_method: r.allocation_method as WeightTicket['allocation_method'],
    transfer_date: toCivil(r.transfer_date),
    manifest_ref: r.manifest_ref ? String(r.manifest_ref) : null,
    object_id: r.object_id ? String(r.object_id) : null,
    dedupe_fingerprint: String(r.dedupe_fingerprint),
    created_at: toIso(r.created_at),
  }));

  const weeklyCy = computeWeeklyCy(site.bins_config, true);

  const periodStart = extractedPayload.billing_period_start.value ?? site.effective_from;
  const periodEnd =
    extractedPayload.billing_period_end.value ??
    extractedPayload.invoice_issue_date.value ??
    periodStart;
  const asOfDate = extractedPayload.invoice_issue_date.value ?? periodEnd;

  const siteTarget: SiteIdentityTarget = {
    id: site.id,
    vendor_name: site.vendor_name,
    vendor_account_number: site.vendor_account_number,
    customer_class: site.customer_class,
    timezone: site.timezone ?? 'America/Los_Angeles',
  };

  const detectedCustomerClass =
    params.extractedCustomerClass ??
    extractCustomerClassFromSegments(extractedPayload.segments ?? []);

  const extractedIdentity = {
    site_id: siteId,
    vendor_name: extractedPayload.vendor_name.value,
    vendor_account_number: extractedPayload.vendor_account_number.value,
    customer_class: detectedCustomerClass,
  };

  const matchSignalMap = new Map<string, ReturnType<typeof evaluateThreeWayMatch>>();
  const lineInputsForDomain: Array<{
    readonly line_id: string;
    readonly line_number: number;
    readonly service_date: string | null;
    readonly site_id?: string;
    readonly stream: ExtractedInvoiceLine['stream']['value'] & string;
    readonly description: string;
    readonly unit: string | null;
    readonly original_unit: string | null;
    readonly billed_minor: number;
    readonly rule_type: string | null;
    readonly service_facts: LineServiceFactsInput;
    readonly evidence_corroborated: boolean;
    readonly declared_expected_minor_note?: string | number | null;
    readonly metadata: Record<string, unknown>;
  }> = [];

  for (const extLine of extractedPayload.lines) {
    const lineId = randomUUID();
    const billedMinor = extLine.billed_minor.value ?? 0;
    const meta = (extLine.metadata ?? {}) as Record<string, unknown>;
    const serviceDate = extLine.service_date.value;
    const desc = extLine.description.value ?? `Line ${extLine.line_number}`;
    const stream = extLine.stream.value ?? 'unknown';
    const inferredRuleType = inferRuleTypeForLine(extLine, contractRules);

    const previewSel = selectEffectiveRuleForLine({
      service_date: serviceDate,
      site_timezone: siteTarget.timezone,
      billing_period_start: periodStart,
      billing_period_end: periodEnd,
      rule_type: inferredRuleType ?? undefined,
      site_id: site.id,
      vendor_account_number: site.vendor_account_number,
      customer_class: site.customer_class,
      contract_rules: contractRules,
      tariff_snapshots: tariffs,
    });

    const requiresPhysicalEvidence =
      Boolean(meta.requires_physical_evidence) ||
      ['access_gate', 'excess_cardboard', 'contamination'].includes(
        inferredRuleType ?? previewSel.contract_rule?.rule_type ?? ''
      );

    const matchSignal = evaluateThreeWayMatch({
      site_id: siteId,
      site_timezone: siteTarget.timezone,
      line: {
        id: lineId,
        service_date: serviceDate,
        stream,
        bin_id: typeof meta.bin_id === 'string' ? meta.bin_id : null,
        requires_physical_evidence: requiresPhysicalEvidence,
      },
      contract_rule: previewSel.contract_rule ?? contractRules[0] ?? null,
      service_events: serviceEvents,
      photo_evidences: photos,
      weight_tickets: weightTickets,
    });
    matchSignalMap.set(lineId, matchSignal);

    const evidenceCorroborated =
      !requiresPhysicalEvidence ||
      matchSignal.match_status === 'MATCHED' ||
      matchSignal.match_status === 'NOT_REQUIRED';

    const matchedBin =
      typeof meta.bin_id === 'string'
        ? site.bins_config.find((b) => b.bin_id === meta.bin_id)
        : site.bins_config.find((b) => b.stream === stream) ?? site.bins_config[0];

    const serviceFacts: LineServiceFactsInput = {
      weekly_cy_result: weeklyCy.abstained ? null : weeklyCy,
      recycling_cy_week:
        !weeklyCy.abstained
          ? weeklyCy.by_stream.recycling
          : typeof meta.recycling_cy_week === 'number'
            ? meta.recycling_cy_week
            : null,
      compost_cy_week:
        !weeklyCy.abstained
          ? weeklyCy.by_stream.compost
          : typeof meta.compost_cy_week === 'number'
            ? meta.compost_cy_week
            : null,
      trash_cy_week:
        !weeklyCy.abstained
          ? weeklyCy.by_stream.trash
          : typeof meta.trash_cy_week === 'number'
            ? meta.trash_cy_week
            : null,
      quantity: extLine.quantity.value,
      quantity_status: extLine.quantity.status,
      pickup_count: extLine.quantity.value,
      pickup_count_status: extLine.quantity.status,
      elevation_ft:
        typeof meta.elevation_ft === 'number'
          ? meta.elevation_ft
          : matchedBin?.elevation_ft ?? null,
      location_type:
        meta.location_type === 'interior' || meta.location_type === 'exterior'
          ? meta.location_type
          : matchedBin?.location_type ?? null,
      distance_ft:
        typeof meta.distance_ft === 'number'
          ? meta.distance_ft
          : matchedBin?.distance_ft ?? null,
      gate_id:
        typeof meta.gate_id === 'string' ? meta.gate_id : matchedBin?.gate_id ?? null,
      bin_id:
        typeof meta.bin_id === 'string' ? meta.bin_id : matchedBin?.bin_id ?? null,
      use_count: typeof meta.use_count === 'number' ? meta.use_count : null,
      shared_gate_bin_count: matchedBin?.shared_gate_bin_count ?? null,
      physical_proof_verified: requiresPhysicalEvidence
        ? matchSignal.match_status === 'MATCHED'
        : true,
      placed_outside_bin: Boolean(meta.placed_outside_bin),
      documented_cubic_ft:
        typeof meta.documented_cubic_ft === 'number' ? meta.documented_cubic_ft : null,
      billing_basis:
        meta.billing_basis === 'exact_prorate' || meta.billing_basis === 'ceil_8cuft'
          ? meta.billing_basis
          : site.service_config.excess_cardboard_basis,
    };

    const originalUnit = extLine.unit.value;
    const ruleUnit = previewSel.contract_rule?.unit ?? null;
    const isCompositeVolumetricOnPercentageRule =
      (inferredRuleType === 'diversion_discount' ||
        inferredRuleType === 'elevation_surcharge' ||
        inferredRuleType === 'distance_surcharge') &&
      originalUnit !== null &&
      /cy/i.test(originalUnit) &&
      ruleUnit !== null &&
      ['ratio', 'pct', '%', 'ft'].includes(ruleUnit.toLowerCase());

    lineInputsForDomain.push({
      line_id: lineId,
      line_number: extLine.line_number,
      service_date: serviceDate,
      stream,
      description: desc,
      unit: isCompositeVolumetricOnPercentageRule ? null : originalUnit,
      original_unit: originalUnit,
      billed_minor: billedMinor,
      rule_type: inferredRuleType,
      service_facts: serviceFacts,
      evidence_corroborated: evidenceCorroborated,
      declared_expected_minor_note:
        (meta.declared_expected_minor_note as string | number | undefined) ?? null,
      metadata: meta,
    });
  }

  const lineBilledSum = lineInputsForDomain.reduce((acc, l) => acc + l.billed_minor, 0);
  const evalResult = evaluateInvoiceFromRules({
    site: siteTarget,
    extracted_identity: extractedIdentity,
    billing_period_start: periodStart,
    billing_period_end: periodEnd,
    as_of_date: asOfDate,
    credit_window_days: site.service_config.credit_window_days ?? 30,
    balance_bridge: {
      prior_balance_minor: extractedPayload.prior_balance_minor.value ?? 0,
      current_charges_minor: extractedPayload.current_charges_minor.value ?? lineBilledSum,
      taxes_minor: extractedPayload.taxes_minor.value ?? 0,
      discounts_minor: extractedPayload.discounts_minor.value ?? 0,
      payments_minor: extractedPayload.payments_minor.value ?? 0,
      credits_minor: extractedPayload.credits_minor.value ?? 0,
      adjustments_minor: extractedPayload.adjustments_minor.value ?? 0,
      total_due_minor: extractedPayload.total_due_minor.value ?? lineBilledSum,
      line_billed_sum_minor: lineBilledSum,
    },
    contract_rules: contractRules,
    tariff_snapshots: tariffs,
    vendor_mutation: params.vendorMutationBlocked
      ? {
          mutated: true,
          blocked: true,
          changed_fields: [...params.vendorMutationReasons],
          reason_codes: [...params.vendorMutationReasons],
        }
      : null,
    lines: lineInputsForDomain.map((l) => ({
      line_id: l.line_id,
      line_number: l.line_number,
      service_date: l.service_date,
      stream: l.stream,
      description: l.description,
      unit: l.unit,
      billed_minor: l.billed_minor,
      rule_type: l.rule_type,
      service_facts: l.service_facts,
      evidence_corroborated: l.evidence_corroborated,
      declared_expected_minor_note: l.declared_expected_minor_note,
      metadata: l.metadata,
    })),
  });

  // Apply contract-tariff conflict isolation on top if conflicts exist
  const isolatedAuditLines = conflictCheck.has_conflicts
    ? applyConflictIsolationToLines(
        evalResult.line_evaluations.map((le) => le.audit_line_input),
        conflictCheck
      )
    : evalResult.line_evaluations.map((le) => le.audit_line_input);

  const hasIsolatedConflict = isolatedAuditLines.some((l) => l.force_in_review);

  let evalStatus: string =
    params.injectionDetected || params.vendorMutationBlocked
      ? 'blocked'
      : params.needsManualReview || hasIsolatedConflict || extractedPayload.lines.length === 0
        ? 'in_review'
        : evalResult.status;

  let validatedCount = 0;
  let unbackedFindingDetected = false;

  await client.query(`DELETE FROM findings WHERE revision_id = $1`, [revisionId]);
  await client.query(`DELETE FROM invoice_lines WHERE revision_id = $1`, [revisionId]);

  const insertedLineIds: string[] = [];

  for (let i = 0; i < evalResult.line_evaluations.length; i += 1) {
    const typedEval: EvaluatedTypedLineResult = evalResult.line_evaluations[i]!;
    const evLine = evalResult.evaluated_lines[i]!;
    const isolatedInp = isolatedAuditLines[i]!;
    const matchSignal = matchSignalMap.get(typedEval.line_id)!;
    const domainInput = lineInputsForDomain[i]!;

    const lineAbstained = evLine.abstained || Boolean(isolatedInp.force_in_review);
    const lineAbstentionReason =
      evLine.abstention_reason ??
      (isolatedInp.force_in_review ? isolatedInp.abstention_reason ?? null : null);
    const effectiveExpectedMinor = lineAbstained ? null : evLine.expected_minor;
    const effectiveDeltaMinor = lineAbstained ? null : evLine.delta_minor;

    const stepsWithMeta = [
      ...typedEval.calculation_steps,
      {
        step_index: 999,
        label: '__line_meta__',
        formula: typedEval.formula_text,
        inputs: {
          is_proxy_rate: evLine.is_proxy_rate,
          abstained: lineAbstained,
          abstention_reason: lineAbstentionReason,
          rule_source_type: typedEval.rule_source_type,
          contract_rule_id: typedEval.contract_rule_id,
        },
        output_value: effectiveExpectedMinor,
      },
    ];

    await client.query(
      `INSERT INTO invoice_lines (
         id, org_id, audit_id, revision_id, line_number, service_date, stream,
         description, quantity, unit, billed_minor, expected_minor, delta_minor,
         currency, rule_id, rule_version, applied_base_minor, calculation_steps,
         citations, evidence_status, priority_score, approval_required,
         eligibility_deadline, deadline_status,
         is_proxy_rate, abstained, abstention_reason, notification_date,
         rule_source_type, contract_rule_id
       ) VALUES (
         $1, $2, $3, $4, $5, $6::date, $7,
         $8, $9, $10, $11, $12, $13,
         'USD', $14, $15, $16, $17,
         $18, $19, $20, $21,
         $22::date, $23,
         $24, $25, $26, $27::date,
         $28, $29
       )`,
      [
        typedEval.line_id,
        orgId,
        auditId,
        revisionId,
        typedEval.line_number,
        typedEval.service_date,
        domainInput.stream,
        domainInput.description,
        typedEval.audit_line_input.quantity,
        domainInput.original_unit ?? typedEval.audit_line_input.unit,
        evLine.billed_minor,
        effectiveExpectedMinor,
        effectiveDeltaMinor,
        typedEval.rule_id,
        typedEval.rule_version,
        typedEval.applied_base_minor,
        JSON.stringify(stepsWithMeta),
        JSON.stringify(typedEval.citations),
        matchSignal.match_status,
        evLine.priority_score,
        !lineAbstained && evLine.finding_status === 'validated',
        evLine.eligibility_deadline,
        evLine.deadline_status,
        evLine.is_proxy_rate,
        lineAbstained,
        lineAbstentionReason,
        typedEval.audit_line_input.notification_date ?? null,
        typedEval.rule_source_type,
        typedEval.contract_rule_id,
      ]
    );
    insertedLineIds.push(typedEval.line_id);

    await client.query(
      `INSERT INTO evidence_links (
         id, org_id, site_id, audit_id, line_id, service_event_id,
         photo_evidence_id, weight_ticket_id, match_status, confidence, candidate_ids
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        randomUUID(),
        orgId,
        siteId,
        auditId,
        typedEval.line_id,
        matchSignal.service_event_id,
        matchSignal.photo_evidence_ids[0] ?? null,
        matchSignal.weight_ticket_ids[0] ?? null,
        matchSignal.match_status === 'NOT_REQUIRED' ? 'MATCHED' : matchSignal.match_status,
        matchSignal.confidence,
        JSON.stringify(matchSignal.candidate_ids),
      ]
    );

    if ((evLine.finding_status && (effectiveDeltaMinor ?? 0) !== 0) || lineAbstained) {
      const possibleMinor =
        evalResult.site_account_mismatch || lineAbstained
          ? 0
          : Math.max(0, effectiveDeltaMinor ?? 0);
      let findingStatus =
        params.injectionDetected ||
        params.vendorMutationBlocked ||
        evalResult.site_account_mismatch ||
        lineAbstained
          ? 'abstained'
          : evLine.finding_status ?? 'possible';

      // Guardian INT-06 provenance guard on validated findings
      if (findingStatus === 'validated') {
        const hasProvenance =
          Boolean(typedEval.rule_source_type) &&
          typedEval.citations.length > 0 &&
          effectiveExpectedMinor !== null &&
          typedEval.evidence_corroborated;
        if (!hasProvenance) {
          unbackedFindingDetected = true;
          findingStatus = 'abstained';
        }
      }

      const validatedMinor = findingStatus === 'validated' ? possibleMinor : 0;
      if (findingStatus === 'validated') validatedCount += 1;

      await client.query(
        `INSERT INTO findings (
           id, org_id, audit_id, revision_id, line_id, finding_code, category,
           severity, possible_minor, validated_minor, status, summary,
           formula_text, citations, evidence_status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          randomUUID(),
          orgId,
          auditId,
          revisionId,
          typedEval.line_id,
          evLine.finding_code ?? typedEval.finding_code ?? 'LINE_VARIANCE',
          typedEval.category,
          possibleMinor >= 5000 ? 'high' : 'medium',
          possibleMinor,
          validatedMinor,
          findingStatus,
          lineAbstained
            ? `Abstained (${lineAbstentionReason ?? 'INSUFFICIENT_MONETARY_SOURCE_OR_FACTS'})`
            : `${domainInput.description}: billed $${(evLine.billed_minor / 100).toFixed(2)}, expected $${((effectiveExpectedMinor ?? 0) / 100).toFixed(2)}`,
          typedEval.formula_text,
          JSON.stringify(typedEval.citations),
          matchSignal.match_status,
        ]
      );
    }
  }

  if (unbackedFindingDetected && evalStatus === 'ready') {
    evalStatus = 'in_review';
  }

  const totalExpectedMinor =
    hasIsolatedConflict || evalResult.site_account_mismatch
      ? null
      : evalResult.total_expected_minor;
  const totalDeltaMinor =
    hasIsolatedConflict || evalResult.site_account_mismatch
      ? null
      : evalResult.total_delta_minor;

  await client.query(
    `UPDATE invoice_revisions
     SET manifest = $2
     WHERE id = $1`,
    [revisionId, JSON.stringify(evalResult.manifest)]
  );

  await client.query(
    `UPDATE invoice_audits
     SET total_billed_minor = $2,
         total_expected_minor = $3,
         total_delta_minor = $4,
         status = $5,
         calculation_manifest = $6,
         updated_at = now()
     WHERE id = $1`,
    [
      auditId,
      evalResult.total_billed_minor,
      totalExpectedMinor,
      totalDeltaMinor,
      evalStatus,
      JSON.stringify(evalResult.manifest),
    ]
  );

  return {
    evalStatus,
    evalResult,
    totalExpectedMinor,
    validatedCount,
    unbackedFindingDetected,
    conflictCount: conflictCheck.conflicts.length,
    lineIds: insertedLineIds,
  };
}

export interface ProcessAuditJobOptions {
  readonly bedrockRunner?: BedrockModelRunner | null;
  readonly modelRouter?: M1ModelRouter;
}

export async function processAuditJob(
  params: {
    readonly pool: Pool;
    readonly config: WorkerConfig;
    readonly objectStore: LocalObjectStore;
    readonly modelRouter: M1ModelRouter;
    readonly job: ClaimedJob;
  } & ProcessAuditJobOptions
): Promise<void> {
  const { pool, config, objectStore, modelRouter, job } = params;
  const scope = scopeForJob(job);

  const initialAuditId = String(job.payload.audit_id ?? job.aggregate_id ?? '');
  const initialRevisionId = String(job.payload.revision_id ?? '');
  const objectId = String(job.payload.object_id ?? '');
  const siteId = String(job.payload.site_id ?? job.site_id ?? '');
  const traceId = String(job.payload.trace_id ?? randomUUID());
  const runId = String(job.payload.run_id ?? randomUUID());

  if (!initialAuditId || !objectId || !siteId) {
    throw new Error(`Invalid audit job payload on job ${job.id}`);
  }

  const leaseRenewer = setInterval(() => {
    void renewJobLease(pool, job, config.leaseSeconds).catch(() => false);
  }, Math.max(2000, Math.floor((config.leaseSeconds * 1000) / 3)));
  leaseRenewer.unref();

  try {
    const checkpoints = await loadJobCheckpoints(pool, job);

    // -------------------------------------------------------------------------
    // STAGE 1: Extractor (PDF/OCR + Injection Guard + VendorMaster + Site Guard)
    // -------------------------------------------------------------------------
    let activeAuditId = initialAuditId;
    let activeRevisionId = initialRevisionId;
    let extractedPayload: ExtractedInvoicePayload;
    let extractedCustomerClass: CustomerClass | null = null;
    let injectionDetected = false;
    let injectionReasons: string[] = [];
    let needsManualReview = false;
    let reviewReasons: string[] = [];
    let vendorMutationBlocked = false;
    let vendorMutationReasons: string[] = [];
    let siteAccountMismatch = false;

    if (checkpoints.has('extract')) {
      const cp = checkpoints.get('extract')!;
      activeAuditId = String(cp.audit_id ?? initialAuditId);
      activeRevisionId = String(cp.revision_id ?? initialRevisionId);
      extractedPayload = cp.extracted_payload as ExtractedInvoicePayload;
      extractedCustomerClass = (cp.extracted_customer_class as CustomerClass | null) ?? null;
      injectionDetected = Boolean(cp.injection_detected);
      injectionReasons = Array.isArray(cp.injection_reasons)
        ? cp.injection_reasons.map(String)
        : [];
      needsManualReview = Boolean(cp.needs_manual_review);
      reviewReasons = Array.isArray(cp.review_reasons) ? cp.review_reasons.map(String) : [];
      vendorMutationBlocked = Boolean(cp.vendor_mutation_blocked);
      vendorMutationReasons = Array.isArray(cp.vendor_mutation_reasons)
        ? cp.vendor_mutation_reasons.map(String)
        : [];
      siteAccountMismatch = Boolean(cp.site_account_mismatch);
    } else {
      assertOperationalToolAllowed('Extractor', 'pdf.extract_segments');
      assertOperationalToolAllowed('Extractor', 'pdf.sanitize_injection');

      const preCtx = await withWorkerTenantTx(pool, scope, async (client) => {
        const res = await client.query<{
          storage_rel_path: string;
          sha256: string;
          page_count: number | null;
        }>(
          `SELECT storage_rel_path, sha256, page_count FROM stored_objects WHERE id = $1`,
          [objectId]
        );
        const siteRes = await client.query<{ service_config: Record<string, unknown> | null }>(
          `SELECT service_config FROM sites WHERE id = $1`,
          [siteId]
        );
        const orgDailySpentUsd = await getOrgDailyProviderSpendUsd(client, job.org_id);
        return {
          objRow: res.rows[0] ?? null,
          siteServiceConfig: siteRes.rows[0]?.service_config ?? null,
          orgDailySpentUsd,
        };
      });
      const objRow = preCtx.objRow;
      if (!objRow) {
        throw new Error(`Stored object ${objectId} not found`);
      }

      const pdfBytes = objectStore.readBytes(job.org_id, objRow.storage_rel_path);

      // INT-17: Honor INFERENCE_DELAY_MS outside DB transactions so API/events never stall
      const delayMs =
        config.inferenceDelayMs > 0
          ? config.inferenceDelayMs
          : Number(process.env.INFERENCE_DELAY_MS || 0);
      if (delayMs > 0) {
        await sleep(delayMs);
      }

      const siteCloudAuthorized = resolveSiteCloudAuthorized({
        payloadFlag: job.payload.site_cloud_authorized,
        siteServiceConfig: preCtx.siteServiceConfig,
        config,
      });

      const bedrockTelemetries: BedrockProviderRunTelemetry[] = [];
      const bedrockRunner =
        params.bedrockRunner !== undefined
          ? params.bedrockRunner
          : config.bedrockEnabled
            ? createBedrockModelRunner({
                runProfile: config.rawRunProfile,
                replayMode: config.replayMode,
                bedrockEnabled: config.bedrockEnabled,
                awsRegion: config.awsRegion,
                modelId: config.bedrockModelId ?? undefined,
                maxJobCostUsd: config.maxJobCostUsd,
                orgDailyBudgetUsd: config.orgDailyBudgetUsd,
                orgDailySpentUsd: preCtx.orgDailySpentUsd,
                onTelemetry: (t) => {
                  bedrockTelemetries.push(t);
                },
              })
            : null;

      const liveModelRunner =
        bedrockRunner && (config.bedrockEnabled || config.replayMode) && siteCloudAuthorized
          ? async () => {
              const res = await bedrockRunner.invokeStructured({
                prompt: `Extract invoice fields deterministically for sha256=${objRow.sha256}`,
                replayKey: `extract:${objRow.sha256}`,
                outputSchema: InvoiceVisionProposalSchema,
              });
              if (!res.ok || !res.output) {
                throw new Error(res.error_code ?? 'BEDROCK_STRUCTURED_OUTPUT_FAILED');
              }
              const detScan = await extractInvoiceDeterministically(pdfBytes, {
                replayMode: config.replayMode,
                runProfile: config.rawRunProfile,
              });
              const parsedPayload: ExtractedInvoicePayload =
                ExtractedInvoicePayloadSchema.parse(res.output.payload);
              const mergedOutcome: DeterministicExtractionOutcome = {
                payload: parsedPayload,
                injection_scan: detScan.injection_scan,
                needs_manual_review:
                  res.output.needs_manual_review || detScan.needs_manual_review,
                review_reasons: Array.from(
                  new Set([
                    ...(res.output.review_reasons ?? []),
                    ...detScan.review_reasons,
                  ])
                ),
                ocr_applied_pages: detScan.ocr_applied_pages,
                failed_pages: detScan.failed_pages,
                extracted_customer_class:
                  res.output.extracted_customer_class ?? detScan.extracted_customer_class,
                pdf_sha256: objRow.sha256,
              };
              return {
                output: mergedOutcome,
                latency_ms: res.telemetry.latency_ms,
                tokens_in: res.telemetry.tokens_in,
                tokens_out: res.telemetry.tokens_out,
              };
            }
          : undefined;

      const activeRouter = getEffectiveModelRouter(modelRouter, config, siteCloudAuthorized);
      const startMs = Date.now();
      const routerOut = await activeRouter.execute({
        task_type: 'extract_pdf',
        role: 'Extractor',
        replay_key: `extract:${objRow.sha256}`,
        page_count: 1,
        site_cloud_authorized: siteCloudAuthorized,
        liveModelRunner,
        deterministicFallback: () =>
          extractInvoiceDeterministically(pdfBytes, {
            replayMode: config.replayMode,
            runProfile: config.rawRunProfile,
          }),
      });
      const extractLatencyMs = Date.now() - startMs;

      let ocrAppliedPages: readonly number[] = [];
      let ocrFailedPages: readonly number[] = [];

      if (routerOut.escalated_to_manual_review || !routerOut.output) {
        needsManualReview = true;
        reviewReasons = [routerOut.reason_code ?? 'M1_MEMORY_PRESSURE_REVIEW'];
        extractedPayload = {
          vendor_name: { value: null, unit: null, page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          vendor_account_number: { value: null, unit: null, page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          invoice_number: { value: null, unit: null, page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          billing_period_start: { value: null, unit: null, page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          billing_period_end: { value: null, unit: null, page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          invoice_issue_date: { value: null, unit: null, page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          prior_balance_minor: { value: null, unit: 'USD_minor', page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          current_charges_minor: { value: null, unit: 'USD_minor', page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          taxes_minor: { value: null, unit: 'USD_minor', page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          discounts_minor: { value: null, unit: 'USD_minor', page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          payments_minor: { value: null, unit: 'USD_minor', page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          credits_minor: { value: null, unit: 'USD_minor', page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          adjustments_minor: { value: null, unit: 'USD_minor', page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          total_due_minor: { value: null, unit: 'USD_minor', page_number: null, segment_id: null, support_snippet: null, status: 'in_review' },
          lines: [],
          segments: [],
          is_replay: config.replayMode,
        };
      } else {
        extractedPayload = routerOut.output.payload;
        extractedCustomerClass = routerOut.output.extracted_customer_class ?? null;
        injectionDetected = routerOut.output.injection_scan.detected;
        injectionReasons = [...routerOut.output.injection_scan.reason_codes];
        needsManualReview = routerOut.output.needs_manual_review;
        reviewReasons = [...routerOut.output.review_reasons];
        ocrAppliedPages = routerOut.output.ocr_applied_pages;
        ocrFailedPages = routerOut.output.failed_pages ?? [];
      }

      await withWorkerTenantTx(pool, scope, async (client) => {
        for (const t of bedrockTelemetries) {
          await persistProviderRun(client, {
            id: t.id,
            orgId: job.org_id,
            runProfile: t.run_profile,
            providerType: 'bedrock',
            modelOrActorId: t.model_or_actor_id,
            replayKey: t.replay_key,
            isReplay: t.is_replay,
            status: t.status,
            latencyMs: t.latency_ms,
            tokensIn: t.tokens_in,
            tokensOut: t.tokens_out,
            costUsd: t.cost_usd,
            rejectedFields: t.rejected_fields,
            requestDigest: t.request_digest,
            responseDigest: t.response_digest,
          });
        }

        if (ocrAppliedPages.length > 0 || ocrFailedPages.length > 0) {
          await persistProviderRun(client, {
            orgId: job.org_id,
            runProfile: config.canonicalRunProfile,
            providerType: 'ocr',
            modelOrActorId: config.replayMode ? 'ocr-replay-hook' : 'tesseract-pdftoppm-hook',
            replayKey: `ocr:${objRow.sha256}`,
            isReplay: config.replayMode,
            status: ocrFailedPages.length > 0 && ocrAppliedPages.length === 0 ? 'error' : config.replayMode ? 'replay_hit' : 'ok',
            latencyMs: extractLatencyMs,
            rejectedFields: ocrFailedPages.map((p) => `page_${p}`),
            requestDigest: objRow.sha256,
            responseDigest: sha256Hex(JSON.stringify(ocrAppliedPages)),
          });
        }

        const siteRes = await client.query(`SELECT * FROM sites WHERE id = $1`, [siteId]);
        const site = siteRes.rows[0] ? mapSite(siteRes.rows[0]) : null;

        const extractedVendorName = extractedPayload.vendor_name.value;
        const extractedVendorAccount = extractedPayload.vendor_account_number.value;
        const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

        // FIN-19: Cross-account / cross-site conflict check — NEVER silently fall back to site.vendor_account_number on conflict!
        if (site) {
          const accountConflicts =
            Boolean(extractedVendorAccount) &&
            norm(extractedVendorAccount!) !== norm(site.vendor_account_number);
          const vendorConflicts =
            Boolean(extractedVendorName) &&
            norm(extractedVendorName!) !== norm(site.vendor_name);
          const classConflicts =
            Boolean(extractedCustomerClass) &&
            extractedCustomerClass !== site.customer_class;
          siteAccountMismatch = accountConflicts || vendorConflicts || classConflicts;
        }

        const vendorName = extractedVendorName ?? site?.vendor_name ?? null;
        const vendorAccount = extractedVendorAccount ?? site?.vendor_account_number ?? null;
        const invoiceNumber = extractedPayload.invoice_number.value ?? null;

        // Check VendorMaster for E12 remit-to/bank mutations
        const lookupVendorName = site?.vendor_name ?? vendorName;
        const lookupVendorAccount = site?.vendor_account_number ?? vendorAccount;
        if (lookupVendorName && lookupVendorAccount) {
          const vmRes = await client.query(
            `SELECT * FROM vendor_masters
             WHERE org_id = $1 AND vendor_name = $2 AND vendor_account_number = $3
             LIMIT 1`,
            [job.org_id, lookupVendorName, lookupVendorAccount]
          );
          if (vmRes.rows[0]) {
            const r = vmRes.rows[0];
            const vm: VendorMaster = {
              id: String(r.id),
              org_id: String(r.org_id),
              site_id: r.site_id ? String(r.site_id) : null,
              vendor_name: String(r.vendor_name),
              vendor_account_number: String(r.vendor_account_number),
              remit_to_name: String(r.remit_to_name),
              remit_to_address: String(r.remit_to_address),
              bank_routing_last4: String(r.bank_routing_last4 ?? ''),
              bank_account_fingerprint: String(r.bank_account_fingerprint ?? ''),
              approved_recipients: Array.isArray(r.approved_recipients)
                ? r.approved_recipients.map(String)
                : [],
              status: r.status as VendorMaster['status'],
              created_at: toIso(r.created_at),
            };
            const mut = detectVendorMasterMutation(extractedPayload, vm);
            vendorMutationBlocked = mut.blocked || vm.status === 'frozen';
            vendorMutationReasons = [...mut.reason_codes];
            if (vm.status === 'frozen') {
              vendorMutationReasons.push('VENDOR_MASTER_FROZEN');
            }
          }
        }

        // E07: Revision+1 linking only when identity matches target site (never merge across mismatched accounts!)
        if (!siteAccountMismatch && vendorName && vendorAccount && invoiceNumber) {
          const existingAuditRes = await client.query<{
            id: string;
            latest_revision: number;
          }>(
            `SELECT id, latest_revision
             FROM invoice_audits
             WHERE org_id = $1
               AND site_id = $5
               AND vendor_name = $2
               AND vendor_account_number = $3
               AND invoice_number = $4
               AND id <> $6
             FOR UPDATE`,
            [job.org_id, vendorName, vendorAccount, invoiceNumber, siteId, initialAuditId]
          );
          if (existingAuditRes.rows[0]) {
            const parentAudit = existingAuditRes.rows[0];
            const nextRev = parentAudit.latest_revision + 1;
            const newRevId = randomUUID();

            await client.query(
              `INSERT INTO invoice_revisions (
                 id, org_id, audit_id, revision_number, object_id, object_sha256,
                 prior_balance_minor, current_charges_minor, taxes_minor, discounts_minor,
                 payments_minor, credits_minor, adjustments_minor, total_due_minor, extracted_payload
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
              [
                newRevId,
                job.org_id,
                parentAudit.id,
                nextRev,
                objectId,
                objRow.sha256,
                extractedPayload.prior_balance_minor.value,
                extractedPayload.current_charges_minor.value,
                extractedPayload.taxes_minor.value,
                extractedPayload.discounts_minor.value,
                extractedPayload.payments_minor.value,
                extractedPayload.credits_minor.value,
                extractedPayload.adjustments_minor.value,
                extractedPayload.total_due_minor.value,
                JSON.stringify(extractedPayload),
              ]
            );

            await client.query(
              `UPDATE invoice_audits
               SET latest_revision = $2,
                   active_run_id = $3,
                   billing_period_start = COALESCE($4::date, billing_period_start),
                   billing_period_end = COALESCE($5::date, billing_period_end),
                   invoice_issue_date = COALESCE($6::date, invoice_issue_date),
                   status = 'extracted',
                   updated_at = now()
               WHERE id = $1`,
              [
                parentAudit.id,
                nextRev,
                runId,
                extractedPayload.billing_period_start.value,
                extractedPayload.billing_period_end.value,
                extractedPayload.invoice_issue_date.value,
              ]
            );

            await client.query(`DELETE FROM invoice_revisions WHERE id = $1`, [initialRevisionId]);
            await client.query(`DELETE FROM invoice_audits WHERE id = $1`, [initialAuditId]);

            activeAuditId = parentAudit.id;
            activeRevisionId = newRevId;
          } else {
            await client.query(
              `UPDATE invoice_audits
               SET vendor_name = $2,
                   vendor_account_number = $3,
                   invoice_number = $4,
                   billing_period_start = $5::date,
                   billing_period_end = $6::date,
                   invoice_issue_date = $7::date,
                   status = 'extracted',
                   updated_at = now()
               WHERE id = $1`,
              [
                activeAuditId,
                vendorName,
                vendorAccount,
                invoiceNumber,
                extractedPayload.billing_period_start.value,
                extractedPayload.billing_period_end.value,
                extractedPayload.invoice_issue_date.value,
              ]
            );
            await client.query(
              `UPDATE invoice_revisions
               SET prior_balance_minor = $2,
                   current_charges_minor = $3,
                   taxes_minor = $4,
                   discounts_minor = $5,
                   payments_minor = $6,
                   credits_minor = $7,
                   adjustments_minor = $8,
                   total_due_minor = $9,
                   extracted_payload = $10
               WHERE id = $1`,
              [
                activeRevisionId,
                extractedPayload.prior_balance_minor.value,
                extractedPayload.current_charges_minor.value,
                extractedPayload.taxes_minor.value,
                extractedPayload.discounts_minor.value,
                extractedPayload.payments_minor.value,
                extractedPayload.credits_minor.value,
                extractedPayload.adjustments_minor.value,
                extractedPayload.total_due_minor.value,
                JSON.stringify(extractedPayload),
              ]
            );
          }
        } else {
          await client.query(
            `UPDATE invoice_audits
             SET vendor_name = COALESCE($2, vendor_name),
                 vendor_account_number = COALESCE($3, vendor_account_number),
                 invoice_number = COALESCE($4, invoice_number),
                 billing_period_start = $5::date,
                 billing_period_end = $6::date,
                 invoice_issue_date = $7::date,
                 status = 'extracted',
                 updated_at = now()
             WHERE id = $1`,
            [
              activeAuditId,
              vendorName,
              vendorAccount,
              invoiceNumber,
              extractedPayload.billing_period_start.value,
              extractedPayload.billing_period_end.value,
              extractedPayload.invoice_issue_date.value,
            ]
          );
          await client.query(
            `UPDATE invoice_revisions
             SET prior_balance_minor = $2,
                 current_charges_minor = $3,
                 taxes_minor = $4,
                 discounts_minor = $5,
                 payments_minor = $6,
                 credits_minor = $7,
                 adjustments_minor = $8,
                 total_due_minor = $9,
                 extracted_payload = $10
             WHERE id = $1`,
            [
              activeRevisionId,
              extractedPayload.prior_balance_minor.value,
              extractedPayload.current_charges_minor.value,
              extractedPayload.taxes_minor.value,
              extractedPayload.discounts_minor.value,
              extractedPayload.payments_minor.value,
              extractedPayload.credits_minor.value,
              extractedPayload.adjustments_minor.value,
              extractedPayload.total_due_minor.value,
              JSON.stringify(extractedPayload),
            ]
          );
        }

        await emitWorkerTraceSpan(client, {
          orgId: job.org_id,
          siteId,
          traceId,
          jobId: job.id,
          runId,
          actorRole: job.actor_role,
          agentName: 'Extractor',
          toolName: 'pdf.extract_segments',
          modelId: routerOut.model_id ?? 'deterministic',
          latencyMs: routerOut.latency_ms ?? extractLatencyMs,
          tokensIn: routerOut.tokens_in,
          tokensOut: routerOut.tokens_out,
          costUsd: 0,
          decision: injectionDetected
            ? 'BLOCK'
            : needsManualReview || siteAccountMismatch
              ? 'REVIEW'
              : 'COMPLETE',
          reasonCode: injectionDetected
            ? 'VW_PROMPT_INJECTION_BLOCKED'
            : siteAccountMismatch
              ? 'SITE_OR_ACCOUNT_MISMATCH'
              : needsManualReview
                ? reviewReasons[0] ?? 'MANUAL_REVIEW_REQUIRED'
                : 'EXTRACTION_COMPLETE',
          metadata: {
            audit_id: activeAuditId,
            revision_id: activeRevisionId,
            line_count: extractedPayload.lines.length,
            injection_detected: injectionDetected,
            injection_reasons: injectionReasons,
            vendor_mutation_blocked: vendorMutationBlocked,
            site_account_mismatch: siteAccountMismatch,
            failed_pages: ocrFailedPages,
          },
          isReplay: config.replayMode || routerOut.is_replay,
        });

        await saveJobCheckpointAndVerifyLease(client, {
          job,
          stage: 'extract',
          state: {
            audit_id: activeAuditId,
            revision_id: activeRevisionId,
            extracted_payload: extractedPayload,
            extracted_customer_class: extractedCustomerClass,
            injection_detected: injectionDetected,
            injection_reasons: injectionReasons,
            needs_manual_review: needsManualReview,
            review_reasons: reviewReasons,
            vendor_mutation_blocked: vendorMutationBlocked,
            vendor_mutation_reasons: vendorMutationReasons,
            site_account_mismatch: siteAccountMismatch,
          },
          nextStatus: 'running',
        });
      });
    }

    // -------------------------------------------------------------------------
    // STAGE 2: Match, Rules & Deterministic Financial Calculation (ZERO PDF authority)
    // -------------------------------------------------------------------------
    let evalStatus: string = 'in_review';
    let totalExpectedMinor: number | null = null;
    let validatedCount = 0;
    let unbackedFindingDetected = false;

    if (checkpoints.has('match_and_calculate')) {
      const cp = checkpoints.get('match_and_calculate')!;
      evalStatus = String(cp.status ?? 'in_review');
      totalExpectedMinor =
        cp.total_expected_minor === null || cp.total_expected_minor === undefined
          ? null
          : Number(cp.total_expected_minor);
      validatedCount = Number(cp.validated_count ?? 0);
      unbackedFindingDetected = Boolean(cp.unbacked_finding_detected);
      siteAccountMismatch = Boolean(cp.site_account_mismatch ?? siteAccountMismatch);
    } else {
      await withWorkerTenantTx(pool, scope, async (client) => {
        const pinnedContractRuleIds = Array.isArray(job.payload.contract_rule_ids)
          ? job.payload.contract_rule_ids.map(String)
          : null;
        const pinnedTariffSnapshotIds = Array.isArray(job.payload.tariff_snapshot_ids)
          ? job.payload.tariff_snapshot_ids.map(String)
          : null;

        const out = await evaluateAndPersistAuditLines({
          client,
          orgId: job.org_id,
          siteId,
          auditId: activeAuditId,
          revisionId: activeRevisionId,
          extractedPayload,
          extractedCustomerClass,
          needsManualReview,
          injectionDetected,
          vendorMutationBlocked,
          vendorMutationReasons,
          pinnedContractRuleIds,
          pinnedTariffSnapshotIds,
        });

        evalStatus = out.evalStatus;
        totalExpectedMinor = out.totalExpectedMinor;
        validatedCount = out.validatedCount;
        unbackedFindingDetected = out.unbackedFindingDetected;
        siteAccountMismatch = out.evalResult.site_account_mismatch || siteAccountMismatch;

        await emitWorkerTraceSpan(client, {
          orgId: job.org_id,
          siteId,
          traceId,
          jobId: job.id,
          runId,
          actorRole: job.actor_role,
          agentName: 'Coordinator',
          toolName: 'jobs.route',
          decision:
            evalStatus === 'blocked'
              ? 'BLOCK'
              : evalStatus === 'in_review'
                ? 'REVIEW'
                : 'COMPLETE',
          reasonCode: out.evalResult.site_account_mismatch
            ? 'SITE_OR_ACCOUNT_MISMATCH'
            : `AUDIT_${evalStatus.toUpperCase()}`,
          metadata: {
            audit_id: activeAuditId,
            status: evalStatus,
            total_billed_minor: out.evalResult.total_billed_minor,
            total_expected_minor: out.totalExpectedMinor,
            total_delta_minor: out.evalResult.total_delta_minor,
            conflicts_detected: out.conflictCount,
            site_account_mismatch: out.evalResult.site_account_mismatch,
            review_reasons: out.evalResult.review_reasons,
          },
          isReplay: config.replayMode,
        });

        await saveJobCheckpointAndVerifyLease(client, {
          job,
          stage: 'match_and_calculate',
          state: {
            audit_id: activeAuditId,
            status: evalStatus,
            total_expected_minor: out.totalExpectedMinor,
            validated_count: validatedCount,
            unbacked_finding_detected: unbackedFindingDetected,
            site_account_mismatch: siteAccountMismatch,
          },
          nextStatus: 'running',
        });
      });
    }

    // -------------------------------------------------------------------------
    // STAGE 3: Drafter + Guardian Final Policy, Provenance & Budget Gate (INT-06)
    // -------------------------------------------------------------------------
    if (!checkpoints.has('draft_and_guardian')) {
      assertOperationalToolAllowed('Drafter', 'disputes.compute_digest');
      assertOperationalToolAllowed('Guardian', 'guardian.check_budget');

      await withWorkerTenantTx(pool, scope, async (client) => {
        const dailySpent = await getOrgDailySpendUsd(client, job.org_id);
        let budgetExceeded = false;
        try {
          assertAgentBudgetWithinLimits({
            role: 'Guardian',
            taskCostUsd: 0,
            orgDailySpentUsd: dailySpent,
            maxJobCostOverrideUsd: config.maxJobCostUsd,
            orgDailyBudgetOverrideUsd: config.orgDailyBudgetUsd,
          });
        } catch {
          budgetExceeded = true;
        }

        if (
          validatedCount > 0 &&
          !injectionDetected &&
          !vendorMutationBlocked &&
          !budgetExceeded &&
          !siteAccountMismatch &&
          !unbackedFindingDetected
        ) {
          const previewDigest = computePackageDigest({
            audit_id: activeAuditId,
            validated_count: validatedCount,
          });
          await emitWorkerTraceSpan(client, {
            orgId: job.org_id,
            siteId,
            traceId,
            jobId: job.id,
            runId,
            actorRole: job.actor_role,
            agentName: 'Drafter',
            toolName: 'disputes.compute_digest',
            decision: 'COMPLETE',
            reasonCode: 'DISPUTE_CANDIDATE_PREPARED',
            metadata: {
              audit_id: activeAuditId,
              validated_findings: validatedCount,
              preview_digest: previewDigest,
            },
            isReplay: config.replayMode,
          });
        }

        const guardianBlocked =
          injectionDetected ||
          vendorMutationBlocked ||
          budgetExceeded ||
          unbackedFindingDetected;
        const guardianReason = injectionDetected
          ? 'VW_PROMPT_INJECTION_BLOCKED'
          : vendorMutationBlocked
            ? vendorMutationReasons[0] ?? 'VENDOR_MASTER_MUTATION_BLOCKED'
            : budgetExceeded
              ? 'VW_BUDGET_EXCEEDED'
              : unbackedFindingDetected
                ? 'GUARDIAN_UNBACKED_FINDING_OR_MISSING_PROVENANCE'
                : siteAccountMismatch
                  ? 'SITE_OR_ACCOUNT_MISMATCH'
                  : evalStatus === 'in_review'
                    ? 'REQUIRES_HUMAN_REVIEW'
                    : 'GUARDIAN_POLICY_PASS';

        await emitWorkerTraceSpan(client, {
          orgId: job.org_id,
          siteId,
          traceId,
          jobId: job.id,
          runId,
          actorRole: job.actor_role,
          agentName: 'Guardian',
          toolName: 'guardian.check_vendor_master',
          decision: guardianBlocked
            ? 'BLOCK'
            : evalStatus === 'in_review'
              ? 'REVIEW'
              : 'PASS',
          reasonCode: guardianReason,
          metadata: {
            audit_id: activeAuditId,
            total_expected_minor: totalExpectedMinor,
            injection_detected: injectionDetected,
            vendor_mutation_blocked: vendorMutationBlocked,
            budget_exceeded: budgetExceeded,
            site_account_mismatch: siteAccountMismatch,
            unbacked_finding_detected: unbackedFindingDetected,
          },
          isReplay: config.replayMode,
        });

        await saveJobCheckpointAndVerifyLease(client, {
          job,
          stage: 'draft_and_guardian',
          state: {
            audit_id: activeAuditId,
            guardian_decision: guardianBlocked ? 'BLOCK' : 'PASS',
            guardian_reason: guardianReason,
          },
          nextStatus:
            needsManualReview || evalStatus === 'in_review'
              ? 'needs_review'
              : 'completed',
        });
      });
    }
  } finally {
    clearInterval(leaseRenewer);
  }
}

/**
 * FIN-18: Historical Audit Revalidation Handler (`revalidate_audit`).
 * Leaves dispatched/credited disputes immutable (flagged `preserved_sent_immutable_lacks_source`),
 * and re-evaluates pre-dispatch audits against approved contract rules / tariffs.
 */
export async function processRevalidateAuditJob(params: {
  readonly pool: Pool;
  readonly config: WorkerConfig;
  readonly job: ClaimedJob;
}): Promise<void> {
  const { pool, config, job } = params;
  const scope = scopeForJob(job);
  const auditId = String(job.payload.audit_id ?? job.aggregate_id ?? '');
  const revalidationId = job.payload.revalidation_id
    ? String(job.payload.revalidation_id)
    : randomUUID();
  const traceId = String(job.payload.trace_id ?? randomUUID());
  const runId = String(job.payload.run_id ?? randomUUID());

  if (!auditId) {
    throw new Error(`Invalid revalidate_audit payload on job ${job.id}`);
  }

  const leaseRenewer = setInterval(() => {
    void renewJobLease(pool, job, config.leaseSeconds).catch(() => false);
  }, Math.max(2000, Math.floor((config.leaseSeconds * 1000) / 3)));
  leaseRenewer.unref();

  try {
    await withWorkerTenantTx(pool, scope, async (client) => {
      const auditRes = await client.query<{
        id: string;
        site_id: string;
        latest_revision: number;
        total_expected_minor: string | null;
        total_delta_minor: string | null;
        status: string;
      }>(
        `SELECT id, site_id, latest_revision, total_expected_minor, total_delta_minor, status
         FROM invoice_audits
         WHERE id = $1
         FOR UPDATE`,
        [auditId]
      );
      const audit = auditRes.rows[0];
      if (!audit) {
        throw new Error(`Audit ${auditId} not found for revalidation`);
      }

      const revRes = await client.query<{
        id: string;
        extracted_payload: ExtractedInvoicePayload;
      }>(
        `SELECT id, extracted_payload
         FROM invoice_revisions
         WHERE audit_id = $1
         ORDER BY revision_number DESC
         LIMIT 1`,
        [auditId]
      );
      const revision = revRes.rows[0];
      if (!revision) {
        throw new Error(`No invoice_revision found for audit ${auditId}`);
      }

      const linesRes = await client.query<{
        id: string;
        rule_source_type: string | null;
        contract_rule_id: string | null;
        abstained: boolean;
      }>(
        `SELECT id, rule_source_type, contract_rule_id, abstained
         FROM invoice_lines
         WHERE revision_id = $1`,
        [revision.id]
      );
      const lacksSourceProvenance =
        linesRes.rows.length === 0 ||
        linesRes.rows.some((l) => !l.abstained && !l.rule_source_type && !l.contract_rule_id);

      const dispRes = await client.query<{
        id: string;
        status: string;
      }>(
        `SELECT id, status
         FROM dispute_actions
         WHERE audit_id = $1
         FOR UPDATE`,
        [auditId]
      );

      const immutableStatuses = new Set([
        'sent',
        'acknowledged',
        'delivery_unknown',
        'credited_partial',
        'credited_full',
      ]);
      const dispatchedDisputes = dispRes.rows.filter((d) => immutableStatuses.has(d.status));

      if (dispatchedDisputes.length > 0) {
        const preservedIds = dispatchedDisputes.map((d) => d.id);
        const sentRevalStatus = lacksSourceProvenance
          ? 'preserved_sent_immutable_lacks_source'
          : 'revalidated_unchanged';
        const reasonCodes = lacksSourceProvenance
          ? ['MISSING_RULE_SOURCE_TYPE', 'SENT_DISPUTE_IMMUTABLE']
          : ['SENT_DISPUTE_IMMUTABLE'];

        await client.query(
          `INSERT INTO audit_revalidations (
             id, org_id, audit_id, prior_revision_id, new_revision_id,
             revalidation_status, lacks_source_provenance, reason_codes,
             preserved_dispute_ids, completed_at
           ) VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8::uuid[], now())
           ON CONFLICT (org_id, id) DO UPDATE SET
             revalidation_status = EXCLUDED.revalidation_status,
             lacks_source_provenance = EXCLUDED.lacks_source_provenance,
             reason_codes = EXCLUDED.reason_codes,
             preserved_dispute_ids = EXCLUDED.preserved_dispute_ids,
             completed_at = now()`,
          [
            revalidationId,
            job.org_id,
            auditId,
            revision.id,
            sentRevalStatus,
            lacksSourceProvenance,
            JSON.stringify(reasonCodes),
            preservedIds,
          ]
        );

        await client.query(
          `UPDATE invoice_audits
           SET revalidation_status = $2,
               updated_at = now()
           WHERE id = $1`,
          [auditId, lacksSourceProvenance ? 'lacks_source_provenance' : 'revalidated']
        );

        await emitWorkerTraceSpan(client, {
          orgId: job.org_id,
          siteId: audit.site_id,
          traceId,
          jobId: job.id,
          runId,
          actorRole: job.actor_role,
          agentName: 'Guardian',
          toolName: 'guardian.check_digest',
          decision: 'REVIEW',
          reasonCode: sentRevalStatus.toUpperCase(),
          metadata: {
            audit_id: auditId,
            revalidation_id: revalidationId,
            revalidation_status: sentRevalStatus,
            lacks_source_provenance: lacksSourceProvenance,
            preserved_dispute_count: preservedIds.length,
          },
          isReplay: config.replayMode,
        });

        await saveJobCheckpointAndVerifyLease(client, {
          job,
          stage: 'revalidate_audit',
          state: {
            audit_id: auditId,
            revalidation_id: revalidationId,
            revalidation_status: sentRevalStatus,
          },
          nextStatus: 'completed',
        });
        return;
      }

      // Pre-dispatch audit -> re-evaluate deterministically against approved rules/tariffs
      const priorExpected =
        audit.total_expected_minor === null ? null : Number(audit.total_expected_minor);
      const priorDelta =
        audit.total_delta_minor === null ? null : Number(audit.total_delta_minor);

      const pinnedContractRuleIds = Array.isArray(job.payload.contract_rule_ids)
        ? job.payload.contract_rule_ids.map(String)
        : null;
      const pinnedTariffSnapshotIds = Array.isArray(job.payload.tariff_snapshot_ids)
        ? job.payload.tariff_snapshot_ids.map(String)
        : null;

      const evalOut = await evaluateAndPersistAuditLines({
        client,
        orgId: job.org_id,
        siteId: audit.site_id,
        auditId,
        revisionId: revision.id,
        extractedPayload: revision.extracted_payload,
        extractedCustomerClass: null,
        needsManualReview: false,
        injectionDetected: audit.status === 'blocked',
        vendorMutationBlocked: audit.status === 'blocked',
        vendorMutationReasons: audit.status === 'blocked' ? ['PRIOR_AUDIT_BLOCKED'] : [],
        pinnedContractRuleIds,
        pinnedTariffSnapshotIds,
      });

      const changed =
        priorExpected !== evalOut.totalExpectedMinor ||
        priorDelta !== evalOut.evalResult.total_delta_minor ||
        audit.status !== evalOut.evalStatus;

      if (changed) {
        // Revoke any pre-dispatch approvals/disputes on stale totals
        const preDispatchIds = dispRes.rows.map((d) => d.id);
        if (preDispatchIds.length > 0) {
          await client.query(
            `UPDATE approvals
             SET status = 'revoked',
                 revoked_reason = 'REVALIDATION_CHANGED_TOTALS'
             WHERE dispute_id = ANY($1::uuid[]) AND status = 'active'`,
            [preDispatchIds]
          );
          await client.query(
            `UPDATE dispute_actions
             SET status = 'needs_evidence',
                 expected_version = expected_version + 1,
                 updated_at = now()
             WHERE id = ANY($1::uuid[])
               AND status IN ('draft','ready','approved','queued')`,
            [preDispatchIds]
          );
        }
      }

      const revalidationStatus = changed ? 'revalidated_updated' : 'revalidated_unchanged';
      const stillLacksSource =
        evalOut.evalResult.line_evaluations.length === 0 ||
        evalOut.evalResult.line_evaluations.some(
          (l) => !l.abstained && !l.rule_source_type
        );

      await client.query(
        `INSERT INTO audit_revalidations (
           id, org_id, audit_id, prior_revision_id, new_revision_id,
           revalidation_status, lacks_source_provenance, reason_codes,
           preserved_dispute_ids, completed_at
         ) VALUES ($1, $2, $3, $4, $4, $5, $6, $7, '{}'::uuid[], now())
         ON CONFLICT (org_id, id) DO UPDATE SET
           revalidation_status = EXCLUDED.revalidation_status,
           lacks_source_provenance = EXCLUDED.lacks_source_provenance,
           reason_codes = EXCLUDED.reason_codes,
           completed_at = now()`,
        [
          revalidationId,
          job.org_id,
          auditId,
          revision.id,
          revalidationStatus,
          stillLacksSource,
          JSON.stringify(
            changed ? ['REVALIDATED_TOTALS_OR_STATUS_UPDATED'] : ['REVALIDATED_UNCHANGED']
          ),
        ]
      );

      await client.query(
        `UPDATE invoice_audits
         SET revalidation_status = $2,
             updated_at = now()
         WHERE id = $1`,
        [auditId, stillLacksSource ? 'lacks_source_provenance' : 'revalidated']
      );

      await emitWorkerTraceSpan(client, {
        orgId: job.org_id,
        siteId: audit.site_id,
        traceId,
        jobId: job.id,
        runId,
        actorRole: job.actor_role,
        agentName: 'Coordinator',
        toolName: 'jobs.route',
        decision: 'COMPLETE',
        reasonCode: revalidationStatus.toUpperCase(),
        metadata: {
          audit_id: auditId,
          revalidation_id: revalidationId,
          revalidation_status: revalidationStatus,
          total_expected_minor: evalOut.totalExpectedMinor,
        },
        isReplay: config.replayMode,
      });

      await saveJobCheckpointAndVerifyLease(client, {
        job,
        stage: 'revalidate_audit',
        state: {
          audit_id: auditId,
          revalidation_id: revalidationId,
          revalidation_status: revalidationStatus,
        },
        nextStatus: 'completed',
      });
    });
  } finally {
    clearInterval(leaseRenewer);
  }
}

function parseWeightTicketNumbersFromText(text: string): {
  gross: number | null;
  tare: number | null;
  net: number | null;
  unit: string | null;
} {
  const grossM = /\bgross(?:\s*(?:wt|weight))?\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(lb|lbs|kg|kgs|ton|tons|short_ton|metric_ton)?/i.exec(text);
  const tareM = /\btare(?:\s*(?:wt|weight))?\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(lb|lbs|kg|kgs|ton|tons|short_ton|metric_ton)?/i.exec(text);
  const netM = /\bnet(?:\s*(?:wt|weight))?\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(lb|lbs|kg|kgs|ton|tons|short_ton|metric_ton)?/i.exec(text);
  const unitM = /\b(short_ton|metric_ton|lbs?|kgs?|tons?)\b/i.exec(text);
  const toNum = (m: RegExpExecArray | null) =>
    m?.[1] ? Number(m[1].replace(/,/g, '')) : null;
  return {
    gross: toNum(grossM),
    tare: toNum(tareM),
    net: toNum(netM),
    unit: netM?.[2] ?? grossM?.[2] ?? tareM?.[2] ?? unitM?.[1] ?? null,
  };
}

/**
 * M03: Field Capture Perception Job (`analyze_capture_artifact`).
 * Classifies artifact, parses scale/ticket/voice readings, detects contradictions,
 * and persists `field_observations` (`proposed` | `needs_review` | `contradictory` | `abstained`)
 * — NEVER auto-confirming any observation!
 */
export async function processAnalyzeCaptureArtifactJob(
  params: {
    readonly pool: Pool;
    readonly config: WorkerConfig;
    readonly objectStore: LocalObjectStore;
    readonly job: ClaimedJob;
  } & ProcessAuditJobOptions
): Promise<void> {
  const { pool, config, job } = params;
  const scope = scopeForJob(job);

  const sessionId = job.payload.session_id ? String(job.payload.session_id) : null;
  const siteId = String(job.payload.site_id ?? job.site_id ?? '');
  const eventId = job.payload.event_id ? String(job.payload.event_id) : null;
  const artifactId = job.payload.artifact_id ? String(job.payload.artifact_id) : null;
  const payloadObservationId = job.payload.observation_id
    ? String(job.payload.observation_id)
    : null;
  const traceId = String(job.payload.trace_id ?? randomUUID());
  const runId = String(job.payload.run_id ?? randomUUID());

  if (!siteId) {
    throw new Error(`Invalid analyze_capture_artifact payload on job ${job.id}`);
  }

  assertOperationalToolAllowed('VisualAnalyst', 'perception.classify_artifact');
  assertOperationalToolAllowed('VisualAnalyst', 'perception.parse_scale');
  assertOperationalToolAllowed('VisualAnalyst', 'perception.reconcile_voice_doc');

  const leaseRenewer = setInterval(() => {
    void renewJobLease(pool, job, config.leaseSeconds).catch(() => false);
  }, Math.max(2000, Math.floor((config.leaseSeconds * 1000) / 3)));
  leaseRenewer.unref();

  try {
    // INT-17: Honor INFERENCE_DELAY_MS outside DB transactions
    const delayMs =
      config.inferenceDelayMs > 0
        ? config.inferenceDelayMs
        : Number(process.env.INFERENCE_DELAY_MS || 0);
    if (delayMs > 0) {
      await sleep(delayMs);
    }

    // Step 1: Load artifact, event, and sibling observations quickly
    const ctx = await withWorkerTenantTx(pool, scope, async (client) => {
      const artRes = artifactId
        ? await client.query<{
            id: string;
            stored_object_id: string;
            artifact_kind: string;
            source_origin: string;
            sha256: string;
            mime_type: string;
            quality_metrics: Record<string, unknown>;
          }>(
            `SELECT id, stored_object_id, artifact_kind, source_origin, sha256, mime_type, quality_metrics
             FROM capture_artifacts WHERE id = $1`,
            [artifactId]
          )
        : { rows: [] };

      const evRes = eventId
        ? await client.query<{
            id: string;
            event_type: string;
            source_mode: string;
            device_timestamp_utc: Date | string;
            payload: Record<string, unknown>;
          }>(
            `SELECT id, event_type, source_mode, device_timestamp_utc, payload
             FROM capture_events WHERE id = $1`,
            [eventId]
          )
        : { rows: [] };

      const targetObsRes = payloadObservationId
        ? await client.query<{
            id: string;
            status: string;
            confirmed_by: string | null;
          }>(
            `SELECT id, status, confirmed_by
             FROM field_observations
             WHERE id = $1 AND org_id = $2
             LIMIT 1`,
            [payloadObservationId, job.org_id]
          )
        : artifactId
          ? await client.query<{
              id: string;
              status: string;
              confirmed_by: string | null;
            }>(
              `SELECT id, status, confirmed_by
               FROM field_observations
               WHERE artifact_id = $1 AND org_id = $2
               ORDER BY created_at ASC
               LIMIT 1`,
              [artifactId, job.org_id]
            )
          : { rows: [] };

      const targetObservation = targetObsRes.rows[0] ?? null;
      const excludeObsId = targetObservation?.id ?? payloadObservationId;

      const siblingRes = sessionId
        ? await client.query<{
            id: string;
            observation_type: string;
            field_name: string;
            raw_value: string | null;
            raw_unit: string | null;
            proposed_payload: Record<string, unknown>;
            exact_source_ref: Record<string, unknown>;
            status: string;
          }>(
            `SELECT id, observation_type, field_name, raw_value, raw_unit, proposed_payload, exact_source_ref, status
             FROM field_observations
             WHERE session_id = $1
               AND ($2::uuid IS NULL OR id <> $2)
             ORDER BY created_at DESC`,
            [sessionId, excludeObsId]
          )
        : { rows: [] };

      const storedObjectId =
        artRes.rows[0]?.stored_object_id ??
        (job.payload.stored_object_id ? String(job.payload.stored_object_id) : null);

      const storedObjRes = storedObjectId
        ? await client.query<{
            id: string;
            storage_rel_path: string;
            mime_type: string;
            sha256: string;
          }>(
            `SELECT id, storage_rel_path, mime_type, sha256
             FROM stored_objects WHERE id = $1`,
            [storedObjectId]
          )
        : { rows: [] };

      const siteRes = await client.query<{
        id: string;
        service_config: Record<string, unknown> | null;
      }>(`SELECT id, service_config FROM sites WHERE id = $1`, [siteId]);

      const orgDailySpentUsd = await getOrgDailyProviderSpendUsd(client, job.org_id);

      return {
        artifact: artRes.rows[0] ?? null,
        event: evRes.rows[0] ?? null,
        targetObservation,
        siblings: siblingRes.rows,
        storedObject: storedObjRes.rows[0] ?? null,
        siteServiceConfig: siteRes.rows[0]?.service_config ?? null,
        orgDailySpentUsd,
      };
    });

    const eventPayload = ctx.event?.payload ?? {};
    const rawOcrText =
      (typeof job.payload.ocr_text === 'string' ? job.payload.ocr_text : null) ??
      (typeof eventPayload.ocr_text === 'string' ? eventPayload.ocr_text : null) ??
      (typeof eventPayload.text === 'string' ? eventPayload.text : null) ??
      '';
    const rawVoiceTranscript =
      (typeof job.payload.voice_transcript === 'string' ? job.payload.voice_transcript : null) ??
      (typeof eventPayload.voice_transcript === 'string' ? eventPayload.voice_transcript : null) ??
      (typeof eventPayload.transcript === 'string' ? eventPayload.transcript : null) ??
      null;
    const textHint =
      (typeof job.payload.text_hint === 'string' ? job.payload.text_hint : null) ??
      (typeof eventPayload.text_hint === 'string' ? eventPayload.text_hint : null) ??
      null;

    const qualityMetrics = ctx.artifact?.quality_metrics ?? {};
    const qualityStatus =
      (typeof job.payload.quality_status === 'string'
        ? (job.payload.quality_status as FrameQualityStatus)
        : null) ??
      (typeof qualityMetrics.quality_status === 'string'
        ? (qualityMetrics.quality_status as FrameQualityStatus)
        : null);

    const isAudio =
      ctx.artifact?.artifact_kind === 'audio' ||
      ctx.event?.event_type === 'audio_recorded' ||
      Boolean(rawVoiceTranscript);

    const exactSourceRef: Record<string, unknown> = {
      session_id: sessionId,
      event_id: eventId,
      artifact_id: artifactId,
      sha256: ctx.artifact?.sha256 ?? null,
    };

    const bedrockTelemetries: BedrockProviderRunTelemetry[] = [];
    const siteCloudAuthorized = resolveSiteCloudAuthorized({
      payloadFlag: job.payload.site_cloud_authorized,
      siteServiceConfig: ctx.siteServiceConfig,
      config,
    });

    const resolvedMime = ctx.artifact?.mime_type ?? ctx.storedObject?.mime_type ?? null;
    const imageFormat = detectImageFormatFromMime(resolvedMime);
    let imageBytes: Uint8Array | undefined;
    if (!isAudio && ctx.storedObject && imageFormat) {
      try {
        const loaded = params.objectStore.readBytes(
          job.org_id,
          ctx.storedObject.storage_rel_path
        );
        if (loaded.length > 0) {
          imageBytes = loaded;
        }
      } catch {
        // Metadata-only synthetic tests may omit local blob files
        imageBytes = undefined;
      }
    }

    let usedBedrock = false;
    let escalatedReason: string | null = null;
    let bedrockProposal: z.infer<typeof CaptureVisionProposalSchema> | null = null;

    const bedrockRunner =
      params.bedrockRunner !== undefined
        ? params.bedrockRunner
        : config.bedrockEnabled
          ? createBedrockModelRunner({
              runProfile: config.rawRunProfile,
              replayMode: config.replayMode,
              bedrockEnabled: config.bedrockEnabled,
              awsRegion: config.awsRegion,
              modelId: config.bedrockModelId ?? undefined,
              maxJobCostUsd: config.maxJobCostUsd,
              orgDailyBudgetUsd: config.orgDailyBudgetUsd,
              orgDailySpentUsd: ctx.orgDailySpentUsd,
              onTelemetry: (t) => {
                bedrockTelemetries.push(t);
              },
            })
          : null;

    if (!isAudio) {
      const replayKey = `capture:${ctx.artifact?.sha256 ?? ctx.storedObject?.sha256 ?? job.id}`;
      const prompt = `Classify and read field capture artifact (${ctx.artifact?.artifact_kind ?? 'unknown'}): ${rawOcrText || textHint || ''}`;

      const liveVisionRunner =
        bedrockRunner && (config.bedrockEnabled || config.replayMode) && siteCloudAuthorized
          ? async () => {
              assertOperationalToolAllowed('VisualAnalyst', 'llm.bedrock_vision');
              const res = await bedrockRunner.invokeStructured({
                prompt,
                imageBytes,
                imageFormat: imageBytes ? imageFormat ?? undefined : undefined,
                replayKey,
                outputSchema: CaptureVisionProposalSchema,
              });
              if (!res.ok || !res.output) {
                throw new Error(res.error_code ?? 'BEDROCK_STRUCTURED_OUTPUT_FAILED');
              }
              return {
                output: res.output,
                latency_ms: res.telemetry.latency_ms,
                tokens_in: res.telemetry.tokens_in,
                tokens_out: res.telemetry.tokens_out,
              };
            }
          : undefined;

      const activeRouter = getEffectiveModelRouter(
        params.modelRouter,
        config,
        siteCloudAuthorized
      );
      const routerOut = await activeRouter.execute<z.infer<typeof CaptureVisionProposalSchema> | null>({
        task_type: 'vision_bin',
        role: 'VisualAnalyst',
        replay_key: replayKey,
        image_count: 1,
        site_cloud_authorized: siteCloudAuthorized,
        liveModelRunner: liveVisionRunner,
        deterministicFallback: async () => {
          if (
            config.replayMode &&
            bedrockRunner &&
            siteCloudAuthorized
          ) {
            try {
              const rep = await bedrockRunner.invokeStructured({
                prompt,
                imageBytes,
                imageFormat: imageBytes ? imageFormat ?? undefined : undefined,
                replayKey,
                outputSchema: CaptureVisionProposalSchema,
              });
              if (rep.ok && rep.output) {
                return rep.output;
              }
            } catch (err) {
              if (
                err instanceof Error &&
                'code' in err &&
                (err as { code?: unknown }).code === 'VW_BUDGET_EXCEEDED'
              ) {
                escalatedReason = 'VW_BUDGET_EXCEEDED';
                return null;
              }
              escalatedReason = 'BEDROCK_REPLAY_FALLBACK_ERROR';
              return null;
            }
          }
          return null;
        },
      });

      if (routerOut.escalated_to_manual_review) {
        escalatedReason = routerOut.reason_code ?? 'VISION_ESCALATED_TO_REVIEW';
      } else if (routerOut.output) {
        bedrockProposal = routerOut.output;
        usedBedrock = true;
      }
    }

    let observationType: FieldObservationType = 'manual_measurement';
    let fieldName = 'capture_observation';
    let rawValue: string | null = null;
    let rawUnit: string | null = null;
    let normalizedValue: string | null = null;
    let normalizedUnit: string | null = null;
    let weightKind: WeightKind | null = null;
    let status: FieldObservationStatus = 'needs_review';
    let proposedBySource: FieldObservationSource = usedBedrock
      ? 'bedrock_vision'
      : 'deterministic_ocr';
    let contradictionDetails: Record<string, unknown> | null = null;
    const proposedPayload: Record<string, unknown> = {
      auto_confirmed: false,
      requires_human_review: true,
      ...(bedrockProposal ? { bedrock_proposal: bedrockProposal } : {}),
      ...(escalatedReason ? { escalation_reason: escalatedReason } : {}),
    };

    if (escalatedReason) {
      status = 'needs_review';
      observationType =
        ctx.artifact?.artifact_kind === 'scale_display'
          ? 'scale_weight'
          : ctx.artifact?.artifact_kind === 'weight_ticket'
            ? 'weight_ticket'
            : ctx.artifact?.artifact_kind === 'container'
              ? 'container_contamination'
              : 'service_confirmation';
      fieldName =
        observationType === 'scale_weight'
          ? 'scale_weight'
          : observationType === 'weight_ticket'
            ? 'net_weight'
            : observationType === 'container_contamination'
              ? 'container_observation'
              : 'capture_observation';
    } else if (isAudio) {
      observationType = 'voice_note';
      fieldName = 'voice_reading';
      proposedBySource = 'audio_asr';

      const docReadingInput =
        (job.payload.document_reading as
          | { value: number; unit: string; source_ref?: Record<string, unknown> }
          | undefined) ??
        (() => {
          const sibDoc = ctx.siblings.find(
            (s) =>
              (s.observation_type === 'scale_weight' ||
                s.observation_type === 'weight_ticket') &&
              s.raw_value !== null &&
              s.raw_unit !== null &&
              Number.isFinite(Number(s.raw_value))
          );
          if (!sibDoc) return null;
          return {
            value: Number(sibDoc.raw_value),
            unit: sibDoc.raw_unit!,
            source_ref: { observation_id: sibDoc.id, ...sibDoc.exact_source_ref },
          };
        })();

      const recon = reconcileVoiceAndDocument({
        voice_transcript: rawVoiceTranscript ?? '',
        document_reading: docReadingInput,
        voice_source_ref: exactSourceRef,
      });

      status = recon.status;
      rawValue =
        recon.voice_reading.value !== null ? String(recon.voice_reading.value) : null;
      rawUnit = recon.voice_reading.unit;
      normalizedValue = recon.voice_reading.normalized_kg_exact;
      normalizedUnit = recon.voice_reading.normalized_kg !== null ? 'kg' : null;
      contradictionDetails = recon.contradiction_details;
      proposedPayload.voice_reading = recon.voice_reading;
      proposedPayload.document_reading = recon.document_reading;
      proposedPayload.declared_destination = recon.declared_destination;
      proposedPayload.destination_status = recon.destination_status;
      proposedPayload.destination_verified = false;
    } else {
      const bedrockTextHint =
        bedrockProposal && bedrockProposal.numeric_value !== null
          ? bedrockProposal.unit
            ? `${bedrockProposal.numeric_value} ${bedrockProposal.unit}`
            : String(bedrockProposal.numeric_value)
          : bedrockProposal?.notes ?? null;
      const effectiveText = rawOcrText || textHint || bedrockTextHint || '';

      const classification = classifyArtifactKind({
        mime_type: ctx.artifact?.mime_type ?? null,
        ocr_text: rawOcrText || bedrockTextHint || '',
        text_hint: textHint ?? bedrockProposal?.notes ?? null,
        operator_selected_kind:
          (ctx.artifact?.artifact_kind as Parameters<typeof classifyArtifactKind>[0]['operator_selected_kind']) ??
          bedrockProposal?.detected_kind ??
          null,
        quality_status: qualityStatus,
      });

      proposedPayload.detected_kind = classification.detected_kind;
      proposedPayload.operator_mode_mismatch = classification.operator_mode_mismatch;
      proposedPayload.classification_confidence = classification.confidence;

      if (classification.abstained || !classification.should_process) {
        observationType = 'manual_measurement';
        fieldName = 'artifact_quality';
        status = 'abstained';
        proposedPayload.abstention_reason = classification.abstention_reason;
      } else if (classification.detected_kind === 'scale_display') {
        observationType = 'scale_weight';
        fieldName = 'scale_weight';
        const parsedScale = parseScaleDisplayReading({
          text: effectiveText,
          weight_kind:
            bedrockProposal?.weight_kind ??
            (typeof eventPayload.weight_kind === 'string'
              ? (eventPayload.weight_kind as WeightKind)
              : null),
          scale_resolution:
            typeof eventPayload.scale_resolution === 'number'
              ? eventPayload.scale_resolution
              : null,
          source_ref: exactSourceRef,
        });
        rawValue = parsedScale.raw_value;
        rawUnit = parsedScale.raw_unit;
        normalizedValue = parsedScale.normalized_kg_exact;
        normalizedUnit = parsedScale.normalized_unit;
        weightKind = parsedScale.weight_kind;
        status = parsedScale.status;
        proposedPayload.scale_reading = parsedScale;

        // Check sibling voice_note in same session for contradiction (VW-CAM-02)
        const sibVoice = ctx.siblings.find(
          (s) =>
            s.observation_type === 'voice_note' &&
            typeof s.proposed_payload?.voice_reading === 'object'
        );
        const voiceTranscript =
          typeof sibVoice?.exact_source_ref?.transcript === 'string'
            ? sibVoice.exact_source_ref.transcript
            : sibVoice?.raw_value && sibVoice?.raw_unit
              ? `${sibVoice.raw_value} ${sibVoice.raw_unit}`
              : null;
        if (
          voiceTranscript &&
          parsedScale.numeric_value !== null &&
          parsedScale.raw_unit !== null
        ) {
          const voiceRecon = reconcileVoiceAndDocument({
            voice_transcript: voiceTranscript,
            document_reading: {
              value: parsedScale.numeric_value,
              unit: parsedScale.raw_unit,
              source_ref: exactSourceRef,
            },
            voice_source_ref: { observation_id: sibVoice!.id },
          });
          if (voiceRecon.status === 'contradictory') {
            status = 'contradictory';
            contradictionDetails = voiceRecon.contradiction_details;
          }
        }
      } else if (classification.detected_kind === 'weight_ticket') {
        observationType = 'weight_ticket';
        fieldName = 'net_weight';
        const parsedNums = parseWeightTicketNumbersFromText(effectiveText);
        const gross =
          typeof eventPayload.gross_weight === 'number'
            ? eventPayload.gross_weight
            : parsedNums.gross;
        const tare =
          typeof eventPayload.tare_weight === 'number'
            ? eventPayload.tare_weight
            : parsedNums.tare;
        const net =
          typeof eventPayload.net_weight === 'number'
            ? eventPayload.net_weight
            : parsedNums.net;
        const rawUnitInput =
          typeof eventPayload.raw_unit === 'string'
            ? (eventPayload.raw_unit as WeightUnit)
            : parsedNums.unit;

        const balance = checkScaleTicketBalance({
          gross,
          tare,
          net,
          unit: rawUnitInput,
          scale_resolution:
            typeof eventPayload.scale_resolution === 'number'
              ? eventPayload.scale_resolution
              : null,
        });

        status = balance.status;
        rawValue = balance.net !== null ? String(balance.net) : null;
        rawUnit = balance.unit;
        normalizedValue = balance.net_kg_exact;
        normalizedUnit = balance.net_kg !== null ? 'kg' : null;
        weightKind = 'net';
        proposedPayload.ticket_balance = balance;
        if (!balance.valid && balance.status === 'contradictory') {
          contradictionDetails = {
            reason: balance.reason,
            formula: balance.formula,
            gross: balance.gross,
            tare: balance.tare,
            net: balance.net,
            discrepancy: balance.discrepancy,
          };
        }

        // Cross-check sibling voice_note if ticket balanced cleanly
        const sibVoice = ctx.siblings.find(
          (s) => s.observation_type === 'voice_note' && s.raw_value && s.raw_unit
        );
        if (sibVoice && balance.valid && balance.net !== null && balance.unit !== null) {
          const voiceRecon = reconcileVoiceAndDocument({
            voice_transcript: `${sibVoice.raw_value} ${sibVoice.raw_unit}`,
            document_reading: {
              value: balance.net,
              unit: balance.unit,
              source_ref: exactSourceRef,
            },
            voice_source_ref: { observation_id: sibVoice.id },
          });
          if (voiceRecon.status === 'contradictory') {
            status = 'contradictory';
            contradictionDetails = voiceRecon.contradiction_details;
          }
        }
      } else if (classification.detected_kind === 'container') {
        observationType = 'container_contamination';
        fieldName = 'container_observation';
        status = 'needs_review';
        proposedPayload.observed_contamination_pct =
          bedrockProposal?.contamination_pct ?? null;
        proposedPayload.measurement_source = bedrockProposal
          ? 'bedrock_vision_proposal'
          : 'unmeasured_visual_only';
        proposedPayload.note =
          rawOcrText || textHint || bedrockProposal?.notes || 'Visual container observation';
      } else {
        observationType = 'service_confirmation';
        fieldName = 'document_capture';
        status = 'needs_review';
        if (bedrockProposal?.numeric_value !== null && bedrockProposal?.numeric_value !== undefined) {
          rawValue = String(bedrockProposal.numeric_value);
          rawUnit = bedrockProposal.unit ?? null;
        }
        proposedPayload.note =
          rawOcrText || textHint || bedrockProposal?.notes || 'Capture artifact requires review';
      }
    }

    // Hard safety guard: workers may NEVER auto-confirm field_observations
    if (
      status !== 'proposed' &&
      status !== 'needs_review' &&
      status !== 'contradictory' &&
      status !== 'abstained'
    ) {
      status = 'needs_review';
    }

    // Step 2: Persist field_observation (update in place if pre-created by API, NEVER confirmed!), provider_runs, trace, and checkpoint
    await withWorkerTenantTx(pool, scope, async (client) => {
      for (const t of bedrockTelemetries) {
        await persistProviderRun(client, {
          id: t.id,
          orgId: job.org_id,
          runProfile: t.run_profile,
          providerType: 'bedrock',
          modelOrActorId: t.model_or_actor_id,
          replayKey: t.replay_key,
          isReplay: t.is_replay,
          status: t.status,
          latencyMs: t.latency_ms,
          tokensIn: t.tokens_in,
          tokensOut: t.tokens_out,
          costUsd: t.cost_usd,
          rejectedFields: t.rejected_fields,
          requestDigest: t.request_digest,
          responseDigest: t.response_digest,
        });
      }

      const persistedObsId = ctx.targetObservation
        ? ctx.targetObservation.id
        : randomUUID();

      if (ctx.targetObservation && ctx.targetObservation.confirmed_by === null) {
        await client.query(
          `UPDATE field_observations
           SET observation_type = $2,
               field_name = $3,
               raw_value = $4,
               raw_unit = $5,
               normalized_value = $6,
               normalized_unit = $7,
               weight_kind = $8,
               exact_source_ref = $9,
               proposed_payload = $10,
               status = $11,
               contradiction_details = $12,
               proposed_by_source = $13,
               expected_version = expected_version + 1
           WHERE id = $1
             AND org_id = $14
             AND confirmed_by IS NULL`,
          [
            persistedObsId,
            observationType,
            fieldName,
            rawValue,
            rawUnit,
            normalizedValue,
            normalizedUnit,
            weightKind,
            JSON.stringify(exactSourceRef),
            JSON.stringify(proposedPayload),
            status,
            contradictionDetails ? JSON.stringify(contradictionDetails) : null,
            proposedBySource,
            job.org_id,
          ]
        );
      } else if (!ctx.targetObservation) {
        await client.query(
          `INSERT INTO field_observations (
             id, org_id, site_id, session_id, artifact_id,
             observation_type, field_name, raw_value, raw_unit,
             normalized_value, normalized_unit, weight_kind,
             exact_source_ref, proposed_payload, confirmed_payload,
             status, contradiction_details, expected_version, proposed_by_source,
             confirmed_by, confirmed_at
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9,
             $10, $11, $12,
             $13, $14, NULL,
             $15, $16, 1, $17,
             NULL, NULL
           )`,
          [
            persistedObsId,
            job.org_id,
            siteId,
            sessionId,
            artifactId,
            observationType,
            fieldName,
            rawValue,
            rawUnit,
            normalizedValue,
            normalizedUnit,
            weightKind,
            JSON.stringify(exactSourceRef),
            JSON.stringify(proposedPayload),
            status,
            contradictionDetails ? JSON.stringify(contradictionDetails) : null,
            proposedBySource,
          ]
        );
      }

      await emitWorkerTraceSpan(client, {
        orgId: job.org_id,
        siteId,
        traceId,
        jobId: job.id,
        runId,
        actorRole: job.actor_role,
        agentName: 'VisualAnalyst',
        toolName: isAudio ? 'perception.reconcile_voice_doc' : 'perception.parse_scale',
        decision:
          status === 'proposed'
            ? 'COMPLETE'
            : status === 'abstained'
              ? 'ABSTAIN'
              : 'REVIEW',
        reasonCode:
          status === 'contradictory'
            ? 'FIELD_OBSERVATION_CONTRADICTORY'
            : status === 'proposed'
              ? 'FIELD_OBSERVATION_PROPOSED'
              : 'FIELD_OBSERVATION_NEEDS_REVIEW',
        metadata: {
          session_id: sessionId,
          artifact_id: artifactId,
          observation_id: persistedObsId,
          observation_type: observationType,
          status,
          proposed_by_source: proposedBySource,
        },
        isReplay: config.replayMode,
      });

      await saveJobCheckpointAndVerifyLease(client, {
        job,
        stage: 'analyze_capture_artifact',
        state: {
          session_id: sessionId,
          artifact_id: artifactId,
          observation_id: persistedObsId,
          observation_type: observationType,
          status,
        },
        nextStatus: 'completed',
      });
    });
  } finally {
    clearInterval(leaseRenewer);
  }
}

export async function processClaimedJob(
  params: {
    readonly pool: Pool;
    readonly config: WorkerConfig;
    readonly objectStore: LocalObjectStore;
    readonly modelRouter: M1ModelRouter;
    readonly job: ClaimedJob;
  } & ProcessAuditJobOptions
): Promise<void> {
  recordKnownOrgId(params.config.objectRoot, params.job.org_id);
  if (params.job.job_type === 'audit_invoice') {
    await processAuditJob(params);
    return;
  }
  if (params.job.job_type === 'revalidate_audit') {
    await processRevalidateAuditJob(params);
    return;
  }
  if (params.job.job_type === 'analyze_capture_artifact') {
    await processAnalyzeCaptureArtifactJob(params);
    return;
  }

  // Generic fallback checkpointed job handler
  await withWorkerTenantTx(params.pool, scopeForJob(params.job), async (client: PoolClient) => {
    await saveJobCheckpointAndVerifyLease(client, {
      job: params.job,
      stage: 'completed',
      state: { handled_job_type: params.job.job_type },
      nextStatus: 'completed',
    });
  });
}
