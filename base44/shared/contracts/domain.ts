// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';
import { RoleSchema } from './roles.ts';
import { VisualStateSchema } from './visualStates.ts';

export const UuidSchema = z.string().uuid();
export const CivilDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD civil date');
export const IsoTimestampSchema = z.string().datetime({ offset: true });
export const MinorCentsSchema = z.number().int().safe();
export const NonNegativeMinorCentsSchema = z.number().int().safe().nonnegative();
export const Sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/i, 'Expected 64-char hex SHA-256');
export const CurrencyCodeSchema = z.string().length(3).default('USD');

// Runtime Profiles (canonical + legacy aliases)
export const CANONICAL_RUN_PROFILES = [
  'synthetic_local',
  'synthetic_connected',
  'synthetic_replay',
  'demo',
] as const;
export const CanonicalRunProfileSchema = z.enum(CANONICAL_RUN_PROFILES);
export type CanonicalRunProfile = z.infer<typeof CanonicalRunProfileSchema>;

export const LEGACY_RUN_PROFILES = [
  'local_offline',
  'local_connected',
  'pilot',
] as const;
export const LegacyRunProfileSchema = z.enum(LEGACY_RUN_PROFILES);
export type LegacyRunProfile = z.infer<typeof LegacyRunProfileSchema>;

export const RUN_PROFILES = [
  ...CANONICAL_RUN_PROFILES,
  ...LEGACY_RUN_PROFILES,
] as const;
export const RunProfileSchema = z.enum(RUN_PROFILES);
export type RunProfile = z.infer<typeof RunProfileSchema>;

export interface NormalizedRunProfile {
  readonly canonical_profile: CanonicalRunProfile;
  readonly legacy_profile: LegacyRunProfile;
  readonly is_replay: boolean;
}

export function normalizeRunProfile(
  rawProfile?: string | null,
  replayMode = false
): NormalizedRunProfile {
  const trimmed = rawProfile?.trim() || 'synthetic_local';
  const parsed = RunProfileSchema.safeParse(trimmed);
  if (!parsed.success) {
    throw new Error(
      `Invalid RUN_PROFILE "${trimmed}". Expected one of: ${RUN_PROFILES.join(', ')}`
    );
  }
  const value = parsed.data;
  const isReplay = replayMode || value === 'synthetic_replay';

  if (isReplay) {
    return {
      canonical_profile: 'synthetic_replay',
      legacy_profile: 'local_offline',
      is_replay: true,
    };
  }

  switch (value) {
    case 'synthetic_local':
    case 'local_offline':
      return {
        canonical_profile: 'synthetic_local',
        legacy_profile: 'local_offline',
        is_replay: false,
      };
    case 'synthetic_connected':
    case 'local_connected':
      return {
        canonical_profile: 'synthetic_connected',
        legacy_profile: 'local_connected',
        is_replay: false,
      };
    case 'demo':
    case 'pilot':
      return {
        canonical_profile: 'demo',
        legacy_profile: 'pilot',
        is_replay: false,
      };
  }
}

export const WASTE_STREAMS = ['trash', 'recycling', 'compost', 'mixed', 'unknown'] as const;
export const WasteStreamSchema = z.enum(WASTE_STREAMS);
export type WasteStream = z.infer<typeof WasteStreamSchema>;

export const CUSTOMER_CLASSES = [
  'commercial',
  'residential_multiunit',
  'municipal',
  'industrial',
] as const;
export const CustomerClassSchema = z.enum(CUSTOMER_CLASSES);
export type CustomerClass = z.infer<typeof CustomerClassSchema>;

export const EVIDENCE_STATUSES = [
  'MATCHED',
  'PARTIAL',
  'AMBIGUOUS',
  'CONTRADICTORY',
  'MISSING_EVIDENCE',
  'BLOCKED_OUT_OF_SCOPE',
  'NOT_REQUIRED',
] as const;
export const EvidenceStatusSchema = z.enum(EVIDENCE_STATUSES);
export type EvidenceStatus = z.infer<typeof EvidenceStatusSchema>;

export const FinancialSummaryBucketsSchema = z.object({
  possible_minor: NonNegativeMinorCentsSchema,
  validated_minor: NonNegativeMinorCentsSchema,
  reclaimed_minor: NonNegativeMinorCentsSchema,
  credited_minor: NonNegativeMinorCentsSchema,
  prospective_annual_minor: NonNegativeMinorCentsSchema.default(0),
});
export type FinancialSummaryBuckets = z.infer<typeof FinancialSummaryBucketsSchema>;

// Extraction segments & fields (distinguishing null = absent vs 0 = explicit zero)
export const BoundingBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type BoundingBox = z.infer<typeof BoundingBoxSchema>;

export const ExtractionSegmentSchema = z.object({
  segment_id: z.string().min(1),
  page_number: z.number().int().positive(),
  bbox: BoundingBoxSchema.nullable(),
  raw_text: z.string(),
  source: z.enum(['native_pdf', 'ocr', 'manual']),
  token_refs: z.array(z.string()).default([]),
});
export type ExtractionSegment = z.infer<typeof ExtractionSegmentSchema>;

export const ExtractedFieldStatusSchema = z.enum([
  'extracted',
  'explicit_zero',
  'missing',
  'unreadable',
  'in_review',
  'corrected',
]);
export type ExtractedFieldStatus = z.infer<typeof ExtractedFieldStatusSchema>;

export function createExtractedFieldSchema<T extends z.ZodTypeAny>(valueSchema: T) {
  return z.object({
    value: valueSchema.nullable(),
    unit: z.string().nullable(),
    page_number: z.number().int().positive().nullable(),
    segment_id: z.string().nullable(),
    support_snippet: z.string().nullable(),
    status: ExtractedFieldStatusSchema,
    confidence: z.number().min(0).max(1).nullable().optional(),
  });
}

export interface ExtractedField<T> {
  value: T | null;
  unit: string | null;
  page_number: number | null;
  segment_id: string | null;
  support_snippet: string | null;
  status: ExtractedFieldStatus;
  confidence?: number | null;
}

export const ExtractedInvoiceLineSchema = z.object({
  line_number: z.number().int().positive(),
  service_date: createExtractedFieldSchema(CivilDateSchema),
  stream: createExtractedFieldSchema(WasteStreamSchema),
  description: createExtractedFieldSchema(z.string()),
  quantity: createExtractedFieldSchema(z.number()),
  unit: createExtractedFieldSchema(z.string()),
  unit_price_minor: createExtractedFieldSchema(MinorCentsSchema).optional(),
  billed_minor: createExtractedFieldSchema(MinorCentsSchema),
  category_hint: z.string().nullable().optional(),
  metadata: z.record(z.unknown()).default({}),
});
export type ExtractedInvoiceLine = z.infer<typeof ExtractedInvoiceLineSchema>;

export const ExtractedInvoicePayloadSchema = z.object({
  vendor_name: createExtractedFieldSchema(z.string()),
  vendor_account_number: createExtractedFieldSchema(z.string()),
  invoice_number: createExtractedFieldSchema(z.string()),
  billing_period_start: createExtractedFieldSchema(CivilDateSchema),
  billing_period_end: createExtractedFieldSchema(CivilDateSchema),
  invoice_issue_date: createExtractedFieldSchema(CivilDateSchema),
  remit_to_name: createExtractedFieldSchema(z.string()).optional(),
  remit_to_address: createExtractedFieldSchema(z.string()).optional(),
  bank_routing_last4: createExtractedFieldSchema(z.string()).optional(),
  bank_account_fingerprint: createExtractedFieldSchema(z.string()).optional(),
  prior_balance_minor: createExtractedFieldSchema(MinorCentsSchema),
  current_charges_minor: createExtractedFieldSchema(MinorCentsSchema),
  taxes_minor: createExtractedFieldSchema(MinorCentsSchema),
  discounts_minor: createExtractedFieldSchema(MinorCentsSchema),
  payments_minor: createExtractedFieldSchema(MinorCentsSchema),
  credits_minor: createExtractedFieldSchema(MinorCentsSchema),
  adjustments_minor: createExtractedFieldSchema(MinorCentsSchema),
  total_due_minor: createExtractedFieldSchema(MinorCentsSchema),
  lines: z.array(ExtractedInvoiceLineSchema),
  segments: z.array(ExtractionSegmentSchema).default([]),
  is_replay: z.boolean().default(false),
});
export type ExtractedInvoicePayload = z.infer<typeof ExtractedInvoicePayloadSchema>;

// Calculation manifest
export const CalculationStepSchema = z.object({
  step_index: z.number().int().nonnegative(),
  label: z.string(),
  formula: z.string(),
  inputs: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])),
  output_value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  unit: z.string().optional(),
});
export type CalculationStep = z.infer<typeof CalculationStepSchema>;

export const CalculationManifestSchema = z.object({
  ruleset_version: z.string().min(1),
  rounding_mode: z.literal('HALF_UP'),
  currency: CurrencyCodeSchema,
  computed_at: z.string().optional(),
  step_log: z.array(CalculationStepSchema),
});
export type CalculationManifest = z.infer<typeof CalculationManifestSchema>;

// 1. Organization
export const OutboundPolicySchema = z.object({
  allowed_channels: z.array(
    z.enum(['local_mailbox', 'email', 'whatsapp', 'voice_sim', 'manual_export'])
  ),
  allowed_recipient_domains: z.array(z.string()).default([]),
  require_cfo_approval: z.boolean().default(true),
  voice_enabled: z.boolean().default(false),
  recording_blocked: z.boolean().default(true),
});
export type OutboundPolicy = z.infer<typeof OutboundPolicySchema>;

export const OrganizationSchema = z.object({
  id: UuidSchema,
  slug: z.string().min(1),
  name: z.string().min(1),
  currency: CurrencyCodeSchema,
  timezone: z.string().default('America/Los_Angeles'),
  retention_days: z.number().int().positive().default(2555),
  outbound_policy: OutboundPolicySchema,
  is_synthetic: z.boolean().default(false),
  created_at: IsoTimestampSchema,
});
export type Organization = z.infer<typeof OrganizationSchema>;

// 2. Site
export const BinConfigSchema = z.object({
  bin_id: z.string().min(1),
  stream: WasteStreamSchema,
  bin_count: z.number().int().nonnegative(),
  bin_capacity_cy: z.number().nonnegative(),
  pickups_per_week: z.number().nonnegative(),
  has_compactor: z.boolean().default(false),
  location_type: z.enum(['exterior', 'interior']).default('exterior'),
  distance_ft: z.number().nonnegative().nullable().default(null),
  elevation_ft: z.number().nullable().default(null),
  gate_id: z.string().nullable().default(null),
  shared_gate_bin_count: z.number().int().positive().nullable().default(null),
});
export type BinConfig = z.infer<typeof BinConfigSchema>;

export const ServiceConfigSchema = z.object({
  weekend_service: z.boolean().default(false),
  excess_cardboard_basis: z.enum(['exact_prorate', 'ceil_8cuft']).nullable().default(null),
  service_days: z.array(z.string()).default([]),
  evergreen_notice_days: z.number().int().positive().nullable().default(null),
  renewal_effective_date: CivilDateSchema.nullable().default(null),
  credit_window_days: z.number().int().positive().default(30),
  proration_weight: z.number().positive().max(1).default(1),
});
export type ServiceConfig = z.infer<typeof ServiceConfigSchema>;

export const SiteSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  vendor_account_number: z.string().min(1),
  vendor_name: z.string().min(1),
  name: z.string().min(1),
  address_line1: z.string().min(1),
  city: z.string().min(1),
  state: z.string().min(1),
  postal_code: z.string().min(1),
  customer_class: CustomerClassSchema,
  has_compactor: z.boolean().nullable(),
  bins_config: z.array(BinConfigSchema),
  service_config: ServiceConfigSchema,
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable(),
  timezone: z.string().min(1).optional(),
  created_at: IsoTimestampSchema,
});
export type Site = z.infer<typeof SiteSchema>;

// 3. ContractRule
export const ContractRuleStatusSchema = z.enum([
  'draft',
  'approved',
  'in_review',
  'superseded',
  'rejected',
]);
export type ContractRuleStatus = z.infer<typeof ContractRuleStatusSchema>;

export const ContractRuleSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema.nullable(),
  contract_code: z.string().min(1),
  revision: z.number().int().positive(),
  rule_id: z.string().min(1),
  rule_type: z.string().min(1),
  page_number: z.number().int().positive(),
  clause_text: z.string().min(1),
  typed_rule: z.record(z.unknown()),
  unit: z.string().min(1),
  priority: z.number().int().default(100),
  precedence_tier: z.number().int().optional(),
  contract_review_id: UuidSchema.nullable().optional(),
  source_object_id: UuidSchema.nullable().optional(),
  vendor_account_number: z.string().nullable().optional(),
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable(),
  status: ContractRuleStatusSchema,
  citation: z.string().min(1),
  approved_by: UuidSchema.nullable(),
  approved_at: IsoTimestampSchema.nullable(),
  retired_at: IsoTimestampSchema.nullable().optional(),
  retired_by: UuidSchema.nullable().optional(),
  publication_event_id: UuidSchema.nullable().optional(),
  publication_digest: z.string().nullable().optional(),
  created_at: IsoTimestampSchema,
});
export type ContractRule = z.infer<typeof ContractRuleSchema>;

// 4. MunicipalTariffSnapshot
export const TariffSnapshotStatusSchema = z.enum([
  'candidate',
  'approved',
  'rejected',
  'superseded',
]);
export type TariffSnapshotStatus = z.infer<typeof TariffSnapshotStatusSchema>;

export const MunicipalTariffSnapshotSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema.nullable(),
  source_id: UuidSchema,
  jurisdiction: z.string().min(1),
  source_url: z.string().min(1),
  customer_class: CustomerClassSchema,
  fetched_at: IsoTimestampSchema,
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable(),
  raw_object_sha256: Sha256HexSchema,
  parser_version: z.string().min(1),
  parsed_rules: z.record(z.unknown()),
  raw_content_ref: z.string().min(1),
  is_live: z.boolean(),
  is_replay: z.boolean().default(false),
  status: TariffSnapshotStatusSchema,
  reviewed_by: UuidSchema.nullable(),
  reviewed_at: IsoTimestampSchema.nullable(),
  created_at: IsoTimestampSchema,
});
export type MunicipalTariffSnapshot = z.infer<typeof MunicipalTariffSnapshotSchema>;

// 5. InvoiceAudit + auxiliary lines/findings/revisions
export const InvoiceAuditStatusSchema = z.enum([
  'queued',
  'extracting',
  'extracted',
  'in_review',
  'ready',
  'blocked',
  'disputed',
  'CLEAN_NO_DISPUTE',
  'closed',
]);
export type InvoiceAuditStatus = z.infer<typeof InvoiceAuditStatusSchema>;

export const CitationSchema = z.object({
  source_type: z.enum(['contract_rule', 'tariff_snapshot', 'invoice_line', 'evidence', 'manual']),
  source_id: z.string().min(1),
  rule_id: z.string().optional(),
  page_number: z.number().int().positive().nullable().optional(),
  clause_text: z.string().optional(),
  label: z.string(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const DeadlineStatusSchema = z.enum([
  'eligible',
  'risk_lt_7d',
  'expired',
  'uncertain_deadline',
]);
export type DeadlineStatus = z.infer<typeof DeadlineStatusSchema>;

export const InvoiceLineSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  audit_id: UuidSchema,
  revision_id: UuidSchema,
  line_number: z.number().int().positive(),
  service_date: CivilDateSchema.nullable(),
  stream: WasteStreamSchema,
  description: z.string(),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  billed_minor: MinorCentsSchema,
  expected_minor: MinorCentsSchema.nullable(),
  delta_minor: MinorCentsSchema.nullable(),
  currency: CurrencyCodeSchema,
  rule_id: z.string().nullable(),
  rule_version: z.string().nullable(),
  applied_base_minor: MinorCentsSchema.nullable(),
  calculation_steps: z.array(CalculationStepSchema),
  citations: z.array(CitationSchema),
  evidence_status: EvidenceStatusSchema,
  priority_score: z.number().int(),
  approval_required: z.boolean(),
  eligibility_deadline: CivilDateSchema.nullable(),
  deadline_status: DeadlineStatusSchema,
  is_proxy_rate: z.boolean().default(false),
  abstained: z.boolean().default(false),
  abstention_reason: z.string().nullable().default(null),
  notification_date: CivilDateSchema.nullable().optional(),
  rule_source_type: z.string().nullable().optional(),
  contract_rule_id: UuidSchema.nullable().optional(),
});
export type InvoiceLine = z.infer<typeof InvoiceLineSchema>;

export const FindingStatusSchema = z.enum([
  'possible',
  'validated',
  'in_review',
  'abstained',
  'disputed',
  'credited',
  'denied',
]);
export type FindingStatus = z.infer<typeof FindingStatusSchema>;

export const FindingSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  audit_id: UuidSchema,
  revision_id: UuidSchema,
  line_id: UuidSchema.nullable(),
  finding_code: z.string().min(1),
  category: z.string().min(1),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  possible_minor: MinorCentsSchema,
  validated_minor: MinorCentsSchema,
  status: FindingStatusSchema,
  summary: z.string(),
  formula_text: z.string(),
  citations: z.array(CitationSchema),
  evidence_status: EvidenceStatusSchema,
  is_proxy_rate: z.boolean().default(false),
});
export type Finding = z.infer<typeof FindingSchema>;

export const InvoiceRevisionSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  audit_id: UuidSchema,
  revision_number: z.number().int().positive(),
  object_id: UuidSchema,
  object_sha256: Sha256HexSchema,
  prior_balance_minor: MinorCentsSchema.nullable(),
  current_charges_minor: MinorCentsSchema.nullable(),
  taxes_minor: MinorCentsSchema.nullable(),
  discounts_minor: MinorCentsSchema.nullable(),
  payments_minor: MinorCentsSchema.nullable(),
  credits_minor: MinorCentsSchema.nullable(),
  adjustments_minor: MinorCentsSchema.nullable(),
  total_due_minor: MinorCentsSchema.nullable(),
  extracted_payload: ExtractedInvoicePayloadSchema.nullable(),
  manifest: CalculationManifestSchema.nullable(),
  created_at: IsoTimestampSchema,
});
export type InvoiceRevision = z.infer<typeof InvoiceRevisionSchema>;

export const InvoiceAuditSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  vendor_name: z.string().nullable(),
  vendor_account_number: z.string().nullable(),
  invoice_number: z.string().nullable(),
  latest_revision: z.number().int().positive().default(1),
  billing_period_start: CivilDateSchema.nullable(),
  billing_period_end: CivilDateSchema.nullable(),
  invoice_issue_date: CivilDateSchema.nullable(),
  total_billed_minor: MinorCentsSchema.nullable(),
  total_expected_minor: MinorCentsSchema.nullable(),
  total_delta_minor: MinorCentsSchema.nullable(),
  status: InvoiceAuditStatusSchema,
  revalidation_status: z
    .enum(['current', 'pending_revalidation', 'revalidated', 'lacks_source_provenance'])
    .optional(),
  visual_state: VisualStateSchema.optional(),
  active_run_id: UuidSchema,
  calculation_manifest: CalculationManifestSchema.or(z.record(z.unknown())),
  created_at: IsoTimestampSchema,
  updated_at: IsoTimestampSchema,
});
export type InvoiceAudit = z.infer<typeof InvoiceAuditSchema>;

// 6. BinPhotoEvidence
export const EvidencePhaseSchema = z.enum(['pre_pickup', 'post_pickup', 'audit_sample']);
export type EvidencePhase = z.infer<typeof EvidencePhaseSchema>;

export const PhotoQualityStatusSchema = z.enum([
  'ok',
  'blurry',
  'dark',
  'occluded',
  'empty',
  'wrong_bin',
  'unreadable',
]);
export type PhotoQualityStatus = z.infer<typeof PhotoQualityStatusSchema>;

export const FillBandSchema = z.enum(['0_25', '25_50', '50_75', '75_100', 'overflow', 'unknown']);
export type FillBand = z.infer<typeof FillBandSchema>;

export const ConfirmationStatusSchema = z.enum([
  'proposed',
  'confirmed',
  'corrected',
  'abstained',
  'rejected_duplicate',
  'rejected_out_of_scope',
]);
export type ConfirmationStatus = z.infer<typeof ConfirmationStatusSchema>;

export const MaterialLabelSchema = z.object({
  material_code: z.string().min(1),
  category: z.enum(['accepted', 'prohibited', 'contaminant', 'special_attention', 'unknown']),
  confidence: z.number().min(0).max(1).optional(),
  bbox: BoundingBoxSchema.optional(),
});
export type MaterialLabel = z.infer<typeof MaterialLabelSchema>;

export const BinPhotoEvidenceSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  bin_id: z.string().min(1),
  stream: WasteStreamSchema,
  captured_at_utc: IsoTimestampSchema,
  captured_local_date: CivilDateSchema,
  phase: EvidencePhaseSchema,
  object_id: UuidSchema,
  sanitized_object_id: UuidSchema.nullable(),
  image_sha256: Sha256HexSchema,
  quality_status: PhotoQualityStatusSchema,
  fill_band: FillBandSchema.nullable(),
  proposed_labels: z.array(MaterialLabelSchema),
  confirmed_labels: z.array(MaterialLabelSchema).nullable(),
  confirmation_status: ConfirmationStatusSchema,
  abstention_reason: z.string().nullable(),
  expected_version: z.number().int().positive(),
  confirmed_by: UuidSchema.nullable(),
  confirmed_at: IsoTimestampSchema.nullable(),
  session_id: UuidSchema.nullable().optional(),
  source_mode: z.string().optional(),
  created_at: IsoTimestampSchema,
});
export type BinPhotoEvidence = z.infer<typeof BinPhotoEvidenceSchema>;

// 7. DisputeAction
export const DISPUTE_STATUSES = [
  'draft',
  'needs_evidence',
  'ready',
  'approved',
  'queued',
  'sent',
  'acknowledged',
  'delivery_unknown',
  'credited_partial',
  'credited_full',
  'denied',
  'withdrawn',
] as const;
export const DisputeStatusSchema = z.enum(DISPUTE_STATUSES);
export type DisputeStatus = z.infer<typeof DisputeStatusSchema>;

export const RECIPIENT_CHANNELS = [
  'local_mailbox',
  'email',
  'whatsapp',
  'voice_sim',
  'manual_export',
] as const;
export const RecipientChannelSchema = z.enum(RECIPIENT_CHANNELS);
export type RecipientChannel = z.infer<typeof RecipientChannelSchema>;

export const DisputePackagePayloadSchema = z.object({
  account_number: z.string().min(1),
  vendor_name: z.string().min(1),
  site_id: UuidSchema,
  site_name: z.string().min(1),
  billing_period_start: CivilDateSchema,
  billing_period_end: CivilDateSchema,
  currency: CurrencyCodeSchema,
  lines: z.array(
    z.object({
      line_id: UuidSchema,
      line_number: z.number().int().positive(),
      service_date: CivilDateSchema.nullable(),
      description: z.string(),
      billed_minor: MinorCentsSchema,
      expected_minor: MinorCentsSchema,
      delta_minor: MinorCentsSchema,
      formula: z.string(),
      citations: z.array(CitationSchema),
      evidence_ids: z.array(UuidSchema),
    })
  ),
  total_claimed_minor: NonNegativeMinorCentsSchema,
  requested_action: z.string().min(1),
  recipient_email: z.string().email().nullable(),
  attachment_object_ids: z.array(UuidSchema).default([]),
  draft_summary: z.string().optional(),
});
export type DisputePackagePayload = z.infer<typeof DisputePackagePayloadSchema>;

export const DisputeActionSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  audit_id: UuidSchema,
  revision_number: z.number().int().positive(),
  status: DisputeStatusSchema,
  visual_state: VisualStateSchema.optional(),
  finding_ids: z.array(UuidSchema),
  package_payload: DisputePackagePayloadSchema,
  package_digest: Sha256HexSchema,
  recipient_email: z.string().email().nullable(),
  recipient_channel: RecipientChannelSchema,
  expected_version: z.number().int().positive(),
  approved_by: UuidSchema.nullable(),
  approved_at: IsoTimestampSchema.nullable(),
  sent_at: IsoTimestampSchema.nullable(),
  external_ref: z.string().nullable(),
  claimed_minor: NonNegativeMinorCentsSchema,
  credited_minor: NonNegativeMinorCentsSchema,
  surplus_minor: NonNegativeMinorCentsSchema,
  denial_reason: z.string().nullable(),
  created_at: IsoTimestampSchema,
  updated_at: IsoTimestampSchema,
});
export type DisputeAction = z.infer<typeof DisputeActionSchema>;

// 8. AgentTraceLog
export const TraceDecisionSchema = z.enum([
  'PASS',
  'BLOCK',
  'REVIEW',
  'ABSTAIN',
  'COMPLETE',
  'ERROR',
]);
export type TraceDecision = z.infer<typeof TraceDecisionSchema>;

export const AgentTraceLogSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema.nullable(),
  trace_id: UuidSchema,
  span_id: UuidSchema,
  parent_span_id: UuidSchema.nullable(),
  job_id: UuidSchema.nullable(),
  run_id: UuidSchema.nullable(),
  actor_role: z.string().min(1),
  agent_name: z.string().min(1),
  tool_name: z.string().nullable(),
  prompt_version: z.string().nullable(),
  model_id: z.string().nullable(),
  model_version: z.string().nullable(),
  latency_ms: z.number().int().nonnegative(),
  tokens_in: z.number().int().nonnegative().nullable(),
  tokens_cached: z.number().int().nonnegative().nullable(),
  tokens_out: z.number().int().nonnegative().nullable(),
  cost_usd: z.number().nonnegative().nullable(),
  cost_is_estimated: z.boolean(),
  decision: TraceDecisionSchema,
  reason_code: z.string().nullable(),
  metadata_scrubbed: z.record(z.unknown()),
  is_replay: z.boolean(),
  created_at: IsoTimestampSchema,
});
export type AgentTraceLog = z.infer<typeof AgentTraceLogSchema>;

// Auxiliary domain records
export const VendorMasterSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema.nullable(),
  vendor_name: z.string().min(1),
  vendor_account_number: z.string().min(1),
  remit_to_name: z.string().min(1),
  remit_to_address: z.string().min(1),
  bank_routing_last4: z.string().length(4),
  bank_account_fingerprint: z.string().min(1),
  approved_recipients: z.array(z.string().email()),
  status: z.enum(['active', 'frozen', 'archived']),
  created_at: IsoTimestampSchema,
});
export type VendorMaster = z.infer<typeof VendorMasterSchema>;

export const ServiceEventSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  bin_id: z.string().min(1),
  stream: WasteStreamSchema,
  scheduled_start: IsoTimestampSchema,
  scheduled_end: IsoTimestampSchema,
  service_date: CivilDateSchema,
  status: z.enum(['scheduled', 'completed', 'missed', 'cancelled']),
});
export type ServiceEvent = z.infer<typeof ServiceEventSchema>;

export const EvidenceLinkSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  audit_id: UuidSchema,
  line_id: UuidSchema,
  service_event_id: UuidSchema.nullable(),
  photo_evidence_id: UuidSchema.nullable(),
  weight_ticket_id: UuidSchema.nullable(),
  match_status: z.enum([
    'MATCHED',
    'PARTIAL',
    'AMBIGUOUS',
    'CONTRADICTORY',
    'MISSING_EVIDENCE',
    'BLOCKED_OUT_OF_SCOPE',
  ]),
  confidence: z.number().min(0).max(1),
  candidate_ids: z.array(UuidSchema),
  resolved_by: UuidSchema.nullable(),
  resolution_reason: z.string().nullable(),
  session_id: UuidSchema.nullable().optional(),
  observation_id: UuidSchema.nullable().optional(),
  created_at: IsoTimestampSchema,
});
export type EvidenceLink = z.infer<typeof EvidenceLinkSchema>;

export const WeightUnitSchema = z.enum(['lb', 'kg', 'ton', 'short_ton', 'metric_ton']);
export type WeightUnit = z.infer<typeof WeightUnitSchema>;

export const WeightTicketStatusSchema = z.enum([
  'draft',
  'pending_destination',
  'verified',
  'contradictory',
  'superseded',
]);
export type WeightTicketStatus = z.infer<typeof WeightTicketStatusSchema>;

export const WeightTicketSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  ticket_number: z.string().min(1),
  hauler_name: z.string().min(1),
  material_code: z.string().min(1),
  stream: WasteStreamSchema,
  raw_weight: z.number().nonnegative(),
  raw_unit: WeightUnitSchema,
  normalized_kg: z.number().nonnegative(),
  normalized_kg_exact: z.string().nullable().optional(),
  destination_facility: z.string().default(''),
  destination_verified: z.boolean(),
  declared_destination: z.string().nullable().optional(),
  verified_destination: z.string().nullable().optional(),
  verified_treatment: z.string().nullable().optional(),
  destination_evidence_object_id: UuidSchema.nullable().optional(),
  destination_verified_at: IsoTimestampSchema.nullable().optional(),
  destination_verified_ref: z.string().nullable().optional(),
  requires_destination_evidence_review: z.boolean().optional(),
  gross_weight: z.number().nonnegative().nullable().optional(),
  tare_weight: z.number().nonnegative().nullable().optional(),
  net_weight: z.number().nonnegative().nullable().optional(),
  scale_resolution: z.number().positive().nullable().optional(),
  ticket_status: WeightTicketStatusSchema.optional(),
  hauler_account_number: z.string().nullable().optional(),
  batch_id: z.string().nullable().optional(),
  source_session_id: UuidSchema.nullable().optional(),
  source_observation_id: UuidSchema.nullable().optional(),
  revision_number: z.number().int().positive().optional(),
  allocation_method: z.enum(['measured', 'prorated', 'estimated']),
  transfer_date: CivilDateSchema,
  manifest_ref: z.string().nullable(),
  object_id: UuidSchema.nullable(),
  dedupe_fingerprint: z.string().min(1),
  created_at: IsoTimestampSchema,
});
export type WeightTicket = z.infer<typeof WeightTicketSchema>;

export const DisputeCreditAllocationSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  dispute_id: UuidSchema,
  line_id: UuidSchema.nullable(),
  proof_object_id: UuidSchema.nullable(),
  proof_ref: z.string().min(1),
  credit_voucher_key: z.string().nullable().optional(),
  currency: CurrencyCodeSchema.optional(),
  allocated_minor: NonNegativeMinorCentsSchema,
  surplus_minor: NonNegativeMinorCentsSchema,
  reconciled_by: UuidSchema.nullable(),
  created_at: IsoTimestampSchema,
});
export type DisputeCreditAllocation = z.infer<typeof DisputeCreditAllocationSchema>;

export const EmissionFactorSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema.nullable(),
  material_code: z.string().min(1),
  treatment: z.string().min(1),
  factor_kgco2e_per_tonne: z.number().nonnegative(),
  unit: z.string().default('kgCO2e/t'),
  source_name: z.string().min(1),
  source_year: z.number().int(),
  is_synthetic: z.boolean(),
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable(),
});
export type EmissionFactor = z.infer<typeof EmissionFactorSchema>;

export const RoleSessionContextSchema = z.object({
  user_id: UuidSchema,
  email: z.string().email(),
  display_name: z.string(),
  org_id: UuidSchema,
  org_name: z.string(),
  org_is_synthetic: z.boolean(),
  role: RoleSchema,
  site_ids: z.array(UuidSchema),
});
export type RoleSessionContext = z.infer<typeof RoleSessionContextSchema>;
