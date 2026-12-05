// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';
import {
  AgentTraceLogSchema,
  BinPhotoEvidenceSchema,
  CanonicalRunProfileSchema,
  CivilDateSchema,
  CurrencyCodeSchema,
  DisputeActionSchema,
  EvidenceLinkSchema,
  EvidencePhaseSchema,
  FillBandSchema,
  FinancialSummaryBucketsSchema,
  FindingSchema,
  InvoiceAuditSchema,
  InvoiceLineSchema,
  InvoiceRevisionSchema,
  IsoTimestampSchema,
  MaterialLabelSchema,
  MinorCentsSchema,
  MunicipalTariffSnapshotSchema,
  NonNegativeMinorCentsSchema,
  PhotoQualityStatusSchema,
  RecipientChannelSchema,
  RunProfileSchema,
  Sha256HexSchema,
  SiteSchema,
  UuidSchema,
  WasteStreamSchema,
  WeightTicketStatusSchema,
  WeightUnitSchema,
} from './domain.ts';
import { canViewFinancials, RoleSchema, type Role } from './roles.ts';
import {
  CorrectiveActionDtoSchema,
  DepositBondClaimDtoSchema,
  DepositBondPaymentDtoSchema,
  EsgFrameworkSchema,
  FactoryTemplateStatusSchema,
  FactoryTemplateVersionDtoSchema,
  MassDiversionSummarySchema,
  ReportExportDtoSchema,
  RscoAssessmentResultSchema,
  RscopPlanDtoSchema,
  Sb253Category5SummarySchema,
} from './rscoEsg.ts';

// Health
export const HealthLiveResponseSchema = z.object({
  status: z.literal('ok'),
  pid: z.number().int().positive(),
  uptime_s: z.number().nonnegative(),
});
export type HealthLiveResponse = z.infer<typeof HealthLiveResponseSchema>;

export const HealthReadyResponseSchema = z.object({
  status: z.enum(['ready', 'degraded', 'not_ready']),
  db_ok: z.boolean(),
  object_store_ok: z.boolean(),
  worker_heartbeat_ok: z.boolean(),
  tariff_last_fetched_at: z.string().nullable(),
  apify_status: z.enum(['ok', 'disabled', 'offline', 'error']),
  model_status: z.enum(['ok', 'absent', 'offline', 'replay_only']),
  run_profile: RunProfileSchema,
  canonical_run_profile: CanonicalRunProfileSchema.optional(),
});
export type HealthReadyResponse = z.infer<typeof HealthReadyResponseSchema>;

// Auth
export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthUserDtoSchema = z.object({
  id: UuidSchema,
  email: z.string().email(),
  display_name: z.string(),
});
export type AuthUserDto = z.infer<typeof AuthUserDtoSchema>;

export const AuthOrgDtoSchema = z.object({
  id: UuidSchema,
  slug: z.string(),
  name: z.string(),
  currency: z.string(),
  timezone: z.string(),
  is_synthetic: z.boolean(),
});
export type AuthOrgDto = z.infer<typeof AuthOrgDtoSchema>;

export const LoginResponseSchema = z.object({
  user: AuthUserDtoSchema,
  org: AuthOrgDtoSchema,
  role: RoleSchema,
  csrf_token: z.string().min(1),
  site_ids: z.array(UuidSchema),
  bridge_token: z.string().optional(),
  bridge_token_expires_at: z.string().optional(),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const AuthMeResponseSchema = LoginResponseSchema;
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

// Sites
export const ListSitesResponseSchema = z.object({
  sites: z.array(SiteSchema),
});
export type ListSitesResponse = z.infer<typeof ListSitesResponseSchema>;

// Uploads
export const UploadPurposeSchema = z.enum([
  'invoice_pdf',
  'contract_pdf',
  'bin_photo',
  'weight_ticket',
  'credit_proof',
  'field_audio',
  'field_clip',
  'scale_photo',
  'field_frame',
]);
export type UploadPurpose = z.infer<typeof UploadPurposeSchema>;

export const UploadStatusSchema = z.enum([
  'staging',
  'available',
  'confirmed',
  'deleted',
]);
export type UploadStatus = z.infer<typeof UploadStatusSchema>;

export const CreateUploadGrantRequestSchema = z.object({
  site_id: UuidSchema,
  purpose: UploadPurposeSchema,
  filename: z.string().min(1),
  mime_type: z.string().min(1),
  expected_byte_size: z.number().int().positive(),
  expected_sha256: Sha256HexSchema,
  duration_ms: z.number().int().nonnegative().nullable().optional(),
  session_id: UuidSchema.nullable().optional(),
});
export type CreateUploadGrantRequest = z.infer<typeof CreateUploadGrantRequestSchema>;

export const CreateUploadGrantResponseSchema = z.object({
  object_id: UuidSchema,
  upload_token: z.string().min(1),
  upload_url: z.string().min(1),
  expires_at: IsoTimestampSchema,
  expected_byte_size: z.number().int().positive(),
  expected_sha256: Sha256HexSchema,
  object_status: UploadStatusSchema,
});
export type CreateUploadGrantResponse = z.infer<typeof CreateUploadGrantResponseSchema>;

export const UploadResponseSchema = z.object({
  object_id: UuidSchema,
  sha256: Sha256HexSchema,
  mime_type: z.string().min(1),
  byte_size: z.number().int().positive(),
  object_status: UploadStatusSchema.optional(),
  duplicate_of_object_id: UuidSchema.optional(),
});
export type UploadResponse = z.infer<typeof UploadResponseSchema>;

// Audits
export const CreateAuditRequestSchema = z.object({
  object_id: UuidSchema,
  site_id: UuidSchema,
  contract_revision: z.number().int().positive().optional(),
});
export type CreateAuditRequest = z.infer<typeof CreateAuditRequestSchema>;

export const CreateAuditResponseSchema = z.union([
  z.object({
    audit_id: UuidSchema,
    revision_number: z.number().int().positive(),
    deduplicated: z.literal(true),
  }),
  z.object({
    audit_id: UuidSchema,
    revision_number: z.number().int().positive(),
    job_id: UuidSchema,
    trace_id: UuidSchema,
    deduplicated: z.literal(false).optional(),
  }),
]);
export type CreateAuditResponse = z.infer<typeof CreateAuditResponseSchema>;

export const AuditListItemSchema = InvoiceAuditSchema.extend({
  buckets: FinancialSummaryBucketsSchema,
  has_risk_lt_7d: z.boolean(),
  missing_evidence_count: z.number().int().nonnegative(),
});
export type AuditListItem = z.infer<typeof AuditListItemSchema>;

export const AuditDetailResponseSchema = z.object({
  audit: InvoiceAuditSchema,
  buckets: FinancialSummaryBucketsSchema,
  revisions: z.array(InvoiceRevisionSchema),
  lines: z.array(InvoiceLineSchema),
  findings: z.array(FindingSchema),
  evidence_links: z.array(EvidenceLinkSchema),
  disputes: z.array(DisputeActionSchema),
  allowed_actions: z.array(z.string()),
});
export type AuditDetailResponse = z.infer<typeof AuditDetailResponseSchema>;

// Role-redacted operational projection for site_ops / zwf_partner
export const AuditOperationalViewSchema = z.object({
  audit_id: UuidSchema,
  site_id: UuidSchema,
  status: InvoiceAuditSchema.shape.status,
  billing_period_start: CivilDateSchema.nullable(),
  billing_period_end: CivilDateSchema.nullable(),
  evidence_links: z.array(EvidenceLinkSchema),
  financials_redacted: z.literal(true),
});
export type AuditOperationalView = z.infer<typeof AuditOperationalViewSchema>;

// Evidence
export const CreateEvidenceRequestSchema = z.object({
  site_id: UuidSchema,
  bin_id: z.string().min(1),
  stream: WasteStreamSchema,
  phase: EvidencePhaseSchema,
  captured_at_utc: z.string().datetime({ offset: true }),
  object_id: UuidSchema,
  fill_band: FillBandSchema.optional(),
  quality_status: PhotoQualityStatusSchema.optional(),
  proposed_labels: z.array(MaterialLabelSchema).optional(),
  session_id: UuidSchema.nullable().optional(),
  source_mode: z.string().min(1).optional(),
});
export type CreateEvidenceRequest = z.infer<typeof CreateEvidenceRequestSchema>;

export const ConfirmEvidenceRequestSchema = z.object({
  expected_version: z.number().int().positive(),
  confirmed_labels: z.array(MaterialLabelSchema),
  quality_status: PhotoQualityStatusSchema,
  fill_band: FillBandSchema.optional(),
  abstention_reason: z.string().nullable().optional(),
  reason: z.string().min(1).optional(),
});
export type ConfirmEvidenceRequest = z.infer<typeof ConfirmEvidenceRequestSchema>;

export const ConfirmEvidenceResponseSchema = z.object({
  evidence: BinPhotoEvidenceSchema,
  invalidated_dispute_ids: z.array(UuidSchema),
});
export type ConfirmEvidenceResponse = z.infer<typeof ConfirmEvidenceResponseSchema>;

export const ResolveEvidenceLinkRequestSchema = z.object({
  selected_photo_id: UuidSchema.optional(),
  selected_ticket_id: UuidSchema.optional(),
  match_status: z.enum(['MATCHED', 'PARTIAL', 'CONTRADICTORY', 'BLOCKED_OUT_OF_SCOPE']),
  resolution_reason: z.string().min(1),
});
export type ResolveEvidenceLinkRequest = z.infer<typeof ResolveEvidenceLinkRequestSchema>;

// Tariffs
export const ListTariffsResponseSchema = z.object({
  snapshots: z.array(MunicipalTariffSnapshotSchema),
});
export type ListTariffsResponse = z.infer<typeof ListTariffsResponseSchema>;

export const TariffSyncResponseSchema = z.object({
  candidate_snapshot_id: UuidSchema.nullable(),
  status: z.enum(['unchanged', 'candidate_created', 'upstream_error_preserved']),
  diff_summary: z.record(z.unknown()).nullable(),
  message: z.string(),
});
export type TariffSyncResponse = z.infer<typeof TariffSyncResponseSchema>;

// Disputes
export const CreateDisputeRequestSchema = z.object({
  audit_id: UuidSchema,
  finding_ids: z.array(UuidSchema).min(1),
  recipient_email: z.string().email().nullable().optional(),
  recipient_channel: RecipientChannelSchema.default('local_mailbox'),
  requested_action: z.string().min(1).optional(),
});
export type CreateDisputeRequest = z.infer<typeof CreateDisputeRequestSchema>;

export const ApproveDisputeRequestSchema = z.object({
  expected_version: z.number().int().positive(),
  package_digest: Sha256HexSchema,
  recipient_email: z.string().email().nullable(),
  recipient_channel: RecipientChannelSchema,
});
export type ApproveDisputeRequest = z.infer<typeof ApproveDisputeRequestSchema>;

export const RecordCreditRequestSchema = z.object({
  proof_object_id: UuidSchema.nullable().optional(),
  proof_ref: z.string().min(1),
  credit_voucher_key: z.string().min(1).optional(),
  currency: CurrencyCodeSchema.optional(),
  amount_minor: NonNegativeMinorCentsSchema.positive(),
  allocations: z.array(
    z.object({
      line_id: UuidSchema,
      amount_minor: NonNegativeMinorCentsSchema.positive(),
    })
  ),
});
export type RecordCreditRequest = z.infer<typeof RecordCreditRequestSchema>;

export const RecordCreditResponseSchema = z.object({
  dispute: DisputeActionSchema,
  credited_minor: NonNegativeMinorCentsSchema,
  surplus_minor: NonNegativeMinorCentsSchema,
  remaining_minor: NonNegativeMinorCentsSchema,
});
export type RecordCreditResponse = z.infer<typeof RecordCreditResponseSchema>;

export const DenyDisputeRequestSchema = z.object({
  expected_version: z.number().int().positive(),
  denial_reason: z.string().min(1),
});
export type DenyDisputeRequest = z.infer<typeof DenyDisputeRequestSchema>;

// Reports
export const CreateReportRequestSchema = z.object({
  site_id: UuidSchema.nullable().optional(),
  framework: EsgFrameworkSchema,
  period_start: CivilDateSchema,
  period_end: CivilDateSchema,
  sign_export: z.boolean().default(false),
});
export type CreateReportRequest = z.infer<typeof CreateReportRequestSchema>;

export const CreateReportResponseSchema = z.object({
  report: ReportExportDtoSchema,
  mass_diversion: MassDiversionSummarySchema.optional(),
  sb253_cat5: Sb253Category5SummarySchema.optional(),
});
export type CreateReportResponse = z.infer<typeof CreateReportResponseSchema>;

// Traces
export const TraceTreeResponseSchema = z.object({
  trace_id: UuidSchema,
  spans: z.array(AgentTraceLogSchema),
  total_cost_usd: z.number().nonnegative(),
  cost_is_estimated: z.boolean(),
});
export type TraceTreeResponse = z.infer<typeof TraceTreeResponseSchema>;

export const ReplayTraceResponseSchema = z.object({
  trace_id: UuidSchema,
  replay_run_id: UuidSchema,
  is_replay: z.literal(true),
  parity_verified: z.boolean(),
  replayed_total_expected_minor: MinorCentsSchema.nullable(),
});
export type ReplayTraceResponse = z.infer<typeof ReplayTraceResponseSchema>;

// RSCO & Ledger
export const RscoSiteSummaryResponseSchema = z.object({
  assessment: RscoAssessmentResultSchema,
  corrective_actions: z.array(CorrectiveActionDtoSchema),
  rscop_plans: z.array(RscopPlanDtoSchema),
});
export type RscoSiteSummaryResponse = z.infer<typeof RscoSiteSummaryResponseSchema>;

export const CreateWeightTicketRequestSchema = z
  .object({
    site_id: UuidSchema,
    ticket_number: z.string().min(1),
    hauler_name: z.string().min(1),
    material_code: z.string().min(1),
    stream: WasteStreamSchema,
    raw_weight: z.number().nonnegative(),
    raw_unit: WeightUnitSchema,
    destination_facility: z.string().min(1).nullable().optional(),
    destination_verified: z.boolean().default(false),
    declared_destination: z.string().min(1).nullable().optional(),
    verified_destination: z.string().min(1).nullable().optional(),
    verified_treatment: z.string().min(1).nullable().optional(),
    destination_evidence_object_id: UuidSchema.nullable().optional(),
    destination_verified_ref: z.string().min(1).nullable().optional(),
    gross_weight: z.number().nonnegative().nullable().optional(),
    tare_weight: z.number().nonnegative().nullable().optional(),
    net_weight: z.number().nonnegative().nullable().optional(),
    scale_resolution: z.number().positive().nullable().optional(),
    ticket_status: WeightTicketStatusSchema.optional(),
    hauler_account_number: z.string().min(1).nullable().optional(),
    batch_id: z.string().min(1).nullable().optional(),
    source_session_id: UuidSchema.nullable().optional(),
    source_observation_id: UuidSchema.nullable().optional(),
    allocation_method: z.enum(['measured', 'prorated', 'estimated']),
    transfer_date: CivilDateSchema,
    manifest_ref: z.string().nullable().optional(),
    object_id: UuidSchema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    const isDraftOrPending =
      val.ticket_status === 'draft' ||
      val.ticket_status === 'pending_destination' ||
      (val.ticket_status === undefined &&
        !val.destination_verified &&
        Boolean(val.declared_destination));
    if (!isDraftOrPending && !val.destination_facility && !val.verified_destination) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['destination_facility'],
        message:
          'destination_facility (or verified_destination; or draft/pending_destination ticket_status) is required',
      });
    }
  });
export type CreateWeightTicketRequest = z.infer<typeof CreateWeightTicketRequestSchema>;

export const VerifyTicketDestinationRequestSchema = z.object({
  verified_destination: z.string().min(1),
  verified_treatment: z.string().min(1).nullable().optional(),
  destination_evidence_object_id: UuidSchema.nullable().optional(),
  destination_verified_ref: z.string().min(1).nullable().optional(),
  reason: z.string().min(1).default('Destination verified against receiving facility receipt'),
});
export type VerifyTicketDestinationRequest = z.infer<typeof VerifyTicketDestinationRequestSchema>;

export const CreateRscoMeasuredSampleRequestSchema = z.object({
  stream: z.enum(['compost', 'recycling', 'trash']),
  period_start: CivilDateSchema,
  period_end: CivilDateSchema,
  sample_method: z.string().min(1),
  sample_unit: z.string().min(1),
  measured_numerator: z.number().nonnegative(),
  measured_denominator: z.number().positive(),
  audit_level: z.enum(['observation', 'self_assessment', 'official_audit']).default('self_assessment'),
  artifact_id: UuidSchema.nullable().optional(),
});
export type CreateRscoMeasuredSampleRequest = z.infer<typeof CreateRscoMeasuredSampleRequestSchema>;

export const CloseCorrectiveActionRequestSchema = z.object({
  followup_photo_id: UuidSchema,
  closure_notes: z.string().min(1),
  verify: z.boolean().default(false),
});
export type CloseCorrectiveActionRequest = z.infer<typeof CloseCorrectiveActionRequestSchema>;

// Contract Review & Historical Audit Revalidation (M01)
export const ContractReviewStatusSchema = z.enum([
  'draft',
  'in_review',
  'published',
  'superseded',
  'rejected',
]);
export type ContractReviewStatus = z.infer<typeof ContractReviewStatusSchema>;

export const ProposedContractClauseSchema = z.object({
  rule_id: z.string().min(1),
  rule_type: z.string().min(1),
  page_number: z.number().int().positive(),
  clause_text: z.string().min(1),
  snippet: z.string().min(1).optional(),
  typed_rule: z.record(z.unknown()),
  unit: z.string().min(1),
  priority: z.number().int().default(100),
  citation: z.string().min(1),
});
export type ProposedContractClause = z.infer<typeof ProposedContractClauseSchema>;

export const ContractReviewDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema.nullable(),
  object_id: UuidSchema,
  vendor_name: z.string().min(1),
  vendor_account_number: z.string().min(1),
  contract_code: z.string().min(1),
  currency: CurrencyCodeSchema,
  precedence_tier: z.number().int(),
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable(),
  status: ContractReviewStatusSchema,
  proposed_clauses: z.array(ProposedContractClauseSchema),
  reviewer_notes: z.string().nullable(),
  expected_version: z.number().int().positive(),
  created_by: UuidSchema,
  published_by: UuidSchema.nullable(),
  published_at: IsoTimestampSchema.nullable(),
  created_at: IsoTimestampSchema,
  updated_at: IsoTimestampSchema,
});
export type ContractReviewDto = z.infer<typeof ContractReviewDtoSchema>;

export const CreateContractReviewRequestSchema = z.object({
  object_id: UuidSchema,
  site_id: UuidSchema.nullable().optional(),
  vendor_name: z.string().min(1),
  vendor_account_number: z.string().min(1),
  contract_code: z.string().min(1),
  currency: CurrencyCodeSchema.optional(),
  precedence_tier: z.union([z.literal(10), z.literal(20)]).default(10),
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable().optional(),
  proposed_clauses: z.array(ProposedContractClauseSchema).default([]),
  reviewer_notes: z.string().nullable().optional(),
});
export type CreateContractReviewRequest = z.infer<typeof CreateContractReviewRequestSchema>;

export const UpdateContractReviewClausesRequestSchema = z.object({
  expected_version: z.number().int().positive(),
  proposed_clauses: z.array(ProposedContractClauseSchema),
  reviewer_notes: z.string().nullable().optional(),
  effective_from: CivilDateSchema.optional(),
  effective_to: CivilDateSchema.nullable().optional(),
});
export type UpdateContractReviewClausesRequest = z.infer<
  typeof UpdateContractReviewClausesRequestSchema
>;

export const PublishContractReviewRequestSchema = z.object({
  expected_version: z.number().int().positive(),
  reviewer_notes: z.string().nullable().optional(),
});
export type PublishContractReviewRequest = z.infer<typeof PublishContractReviewRequestSchema>;

export const PublishContractReviewResponseSchema = z.object({
  review: ContractReviewDtoSchema,
  published_rule_ids: z.array(UuidSchema),
  publication_event_id: UuidSchema,
  publication_digest: Sha256HexSchema,
  invalidated_dispute_ids: z.array(UuidSchema).default([]),
});
export type PublishContractReviewResponse = z.infer<typeof PublishContractReviewResponseSchema>;

export const RetireContractRuleRequestSchema = z.object({
  reason: z.string().min(1),
});
export type RetireContractRuleRequest = z.infer<typeof RetireContractRuleRequestSchema>;

export const AuditRevalidationStatusSchema = z.enum([
  'pending_revalidation',
  'revalidated_unchanged',
  'revalidated_updated',
  'preserved_sent_immutable_lacks_source',
]);
export type AuditRevalidationStatus = z.infer<typeof AuditRevalidationStatusSchema>;

export const AuditRevalidationDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  audit_id: UuidSchema,
  prior_revision_id: UuidSchema,
  new_revision_id: UuidSchema.nullable(),
  revalidation_status: AuditRevalidationStatusSchema,
  lacks_source_provenance: z.boolean(),
  reason_codes: z.array(z.string()),
  preserved_dispute_ids: z.array(UuidSchema),
  created_at: IsoTimestampSchema,
  completed_at: IsoTimestampSchema.nullable(),
});
export type AuditRevalidationDto = z.infer<typeof AuditRevalidationDtoSchema>;

export const RevalidateHistoricalAuditsRequestSchema = z.object({
  audit_ids: z.array(UuidSchema).optional(),
  site_id: UuidSchema.optional(),
});
export type RevalidateHistoricalAuditsRequest = z.infer<
  typeof RevalidateHistoricalAuditsRequestSchema
>;

export const RevalidateHistoricalAuditsResponseSchema = z.object({
  revalidations: z.array(AuditRevalidationDtoSchema),
  enqueued_job_ids: z.array(UuidSchema),
  preserved_sent_count: z.number().int().nonnegative(),
});
export type RevalidateHistoricalAuditsResponse = z.infer<
  typeof RevalidateHistoricalAuditsResponseSchema
>;

// Deposit / Bond Claims (M04)
export const CreateDepositClaimRequestSchema = z.object({
  site_id: UuidSchema,
  claim_code: z.string().min(1),
  period_start: CivilDateSchema,
  period_end: CivilDateSchema,
  eligible_mass_kg: z.number().nonnegative().default(0),
  potential_amount_minor: NonNegativeMinorCentsSchema,
  ticket_ids: z.array(UuidSchema).optional(),
});
export type CreateDepositClaimRequest = z.infer<typeof CreateDepositClaimRequestSchema>;

export const ReconcileDepositPaymentRequestSchema = z.object({
  received_amount_minor: NonNegativeMinorCentsSchema.positive(),
  payment_proof_object_id: UuidSchema,
  payment_proof_ref: z.string().min(1),
});
export type ReconcileDepositPaymentRequest = z.infer<typeof ReconcileDepositPaymentRequestSchema>;

export const ReconcileDepositPaymentResponseSchema = z.object({
  claim: DepositBondClaimDtoSchema,
  payment: DepositBondPaymentDtoSchema,
  idempotent_replay: z.boolean(),
  surplus_minor: NonNegativeMinorCentsSchema,
});
export type ReconcileDepositPaymentResponse = z.infer<
  typeof ReconcileDepositPaymentResponseSchema
>;

// Provider Runs Telemetry DTO (M03/M05)
export const ProviderRunDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema.nullable(),
  run_profile: RunProfileSchema,
  provider_type: z.enum(['bedrock', 'apify', 'ocr', 'email', 'whatsapp', 'voice']),
  model_or_actor_id: z.string().min(1),
  replay_key: z.string().nullable(),
  is_replay: z.boolean(),
  status: z.enum(['ok', 'error', 'blocked_budget', 'blocked_policy', 'replay_hit']),
  latency_ms: z.number().int().nonnegative(),
  tokens_in: z.number().int().nonnegative().nullable(),
  tokens_out: z.number().int().nonnegative().nullable(),
  cost_usd: z.number().nonnegative().nullable(),
  rejected_fields: z.array(z.string()).default([]),
  request_digest: z.string().min(1),
  response_digest: z.string().nullable(),
  replay_payload_ref: z.string().nullable(),
  created_at: IsoTimestampSchema,
});
export type ProviderRunDto = z.infer<typeof ProviderRunDtoSchema>;

export const CreateCorrectiveActionRequestSchema = z.object({
  site_id: UuidSchema,
  shift: z.string().min(1),
  stream: WasteStreamSchema,
  issue_type: z.string().min(1),
  material_code: z.string().min(1),
  assigned_to: z.string().min(1),
  instruction: z.string().min(1),
  due_date: CivilDateSchema,
  source_evidence_id: UuidSchema.optional(),
  source_observation_id: UuidSchema.optional(),
});
export type CreateCorrectiveActionRequest = z.infer<typeof CreateCorrectiveActionRequestSchema>;

export const CreateRscopPlanRequestSchema = z.object({
  site_id: UuidSchema,
  period_start: CivilDateSchema,
  period_end: CivilDateSchema,
  findings_summary: z.record(z.unknown()),
  training_log: z.array(z.record(z.unknown())).default([]),
  actions_summary: z.record(z.unknown()),
});
export type CreateRscopPlanRequest = z.infer<typeof CreateRscopPlanRequestSchema>;

// Local Channel Simulators
export const VoiceSimulateRequestSchema = z.object({
  dispute_id: UuidSchema,
  dtmf_digit: z.string().max(2).optional(),
  action: z.enum(['initiate', 'press_1', 'transfer', 'end', 'no_answer']),
});
export type VoiceSimulateRequest = z.infer<typeof VoiceSimulateRequestSchema>;

// Factory API
export const ListFactoryTemplatesResponseSchema = z.object({
  templates: z.array(FactoryTemplateVersionDtoSchema),
});
export type ListFactoryTemplatesResponse = z.infer<typeof ListFactoryTemplatesResponseSchema>;

export const PromoteFactoryTemplateRequestSchema = z.object({
  target_status: FactoryTemplateStatusSchema,
  reason: z.string().min(1),
});
export type PromoteFactoryTemplateRequest = z.infer<typeof PromoteFactoryTemplateRequestSchema>;

export const RollbackFactoryTemplateRequestSchema = z.object({
  target_version: z.string().min(1),
  reason: z.string().min(1),
});
export type RollbackFactoryTemplateRequest = z.infer<typeof RollbackFactoryTemplateRequestSchema>;

export function projectAuditForRole(
  detail: AuditDetailResponse,
  role: Role
): AuditDetailResponse | AuditOperationalView {
  if (canViewFinancials(role)) {
    return detail;
  }
  return {
    audit_id: detail.audit.id,
    site_id: detail.audit.site_id,
    status: detail.audit.status,
    billing_period_start: detail.audit.billing_period_start,
    billing_period_end: detail.audit.billing_period_end,
    evidence_links: detail.evidence_links,
    financials_redacted: true,
  };
}
