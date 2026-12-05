// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';
import {
  CivilDateSchema,
  EvidenceStatusSchema,
  IsoTimestampSchema,
  Sha256HexSchema,
  UuidSchema,
  WasteStreamSchema,
  WeightUnitSchema,
} from './domain.ts';

// RSCO DTOs
export const RscoEligibilityStatusSchema = z.enum(['ELIGIBLE', 'PENDING_ELIGIBILITY']);
export type RscoEligibilityStatus = z.infer<typeof RscoEligibilityStatusSchema>;

export const RscoAuditLevelSchema = z.enum([
  'observation',
  'self_assessment',
  'official_audit',
]);
export type RscoAuditLevel = z.infer<typeof RscoAuditLevelSchema>;

export const RscoMeasurementSourceSchema = z.enum([
  'measured_sample',
  'unmeasured_visual_only',
]);
export type RscoMeasurementSource = z.infer<typeof RscoMeasurementSourceSchema>;

export const RscoContaminationCheckSchema = z.object({
  stream: z.enum(['compost', 'recycling', 'trash']),
  observed_contamination_pct: z.number().min(0).max(100).nullable(),
  measurement_source: RscoMeasurementSourceSchema.optional(),
  sample_id: UuidSchema.nullable().optional(),
  sample_method: z.string().nullable().optional(),
  sample_unit: z.string().nullable().optional(),
  threshold_pct: z.number().min(0).max(100),
  exceeds_threshold: z.boolean(),
  prohibited_materials_detected: z.array(
    z.enum(['glass_in_compost', 'e_waste', 'hazmat'])
  ),
});
export type RscoContaminationCheck = z.infer<typeof RscoContaminationCheckSchema>;

export const RscoMeasuredSampleDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  stream: z.enum(['compost', 'recycling', 'trash']),
  period_start: CivilDateSchema,
  period_end: CivilDateSchema,
  sample_method: z.string().min(1),
  sample_unit: z.string().min(1),
  measured_numerator: z.number().nonnegative(),
  measured_denominator: z.number().positive(),
  observed_contamination_pct: z.number().min(0).max(100),
  audit_level: RscoAuditLevelSchema,
  artifact_id: UuidSchema.nullable(),
  recorded_by: UuidSchema.nullable(),
  created_at: IsoTimestampSchema,
});
export type RscoMeasuredSampleDto = z.infer<typeof RscoMeasuredSampleDtoSchema>;

export const RscoAssessmentResultSchema = z.object({
  site_id: UuidSchema,
  eligibility_status: RscoEligibilityStatusSchema,
  eligibility_reason: z.string(),
  has_compactor: z.boolean().nullable(),
  uncompacted_weekly_cy: z.number().nonnegative().nullable(),
  audit_level: RscoAuditLevelSchema,
  can_claim_official_audit: z.boolean(),
  requires_zwf_escalation: z.boolean(),
  contamination_checks: z.array(RscoContaminationCheckSchema),
});
export type RscoAssessmentResult = z.infer<typeof RscoAssessmentResultSchema>;

// Three-Way Match DTOs
export const ThreeWayMatchSignalSchema = z.object({
  contract_rule_id: UuidSchema.nullable(),
  invoice_line_id: UuidSchema,
  service_event_id: UuidSchema.nullable(),
  photo_evidence_ids: z.array(UuidSchema),
  weight_ticket_ids: z.array(UuidSchema),
  match_status: EvidenceStatusSchema,
  confidence: z.number().min(0).max(1),
  candidate_ids: z.array(UuidSchema),
  reasons: z.array(z.string()),
  excluded_duplicate_ids: z.array(UuidSchema).default([]),
  out_of_scope_ids: z.array(UuidSchema).default([]),
});
export type ThreeWayMatchSignal = z.infer<typeof ThreeWayMatchSignalSchema>;

// ESG DTOs
export const ESG_FRAMEWORKS = ['SB_1383', 'SB_253_CAT5', 'TRUE_V2', 'SB_54'] as const;
export const EsgFrameworkSchema = z.enum(ESG_FRAMEWORKS);
export type EsgFramework = z.infer<typeof EsgFrameworkSchema>;

export const EsgCoverageSummarySchema = z.object({
  total_transfers: z.number().int().nonnegative(),
  deduplicated_transfers: z.number().int().nonnegative(),
  duplicate_count_excluded: z.number().int().nonnegative(),
  verified_destination_count: z.number().int().nonnegative(),
  unverified_destination_count: z.number().int().nonnegative(),
  coverage_complete: z.boolean(),
  missing_evidence_reasons: z.array(z.string()),
});
export type EsgCoverageSummary = z.infer<typeof EsgCoverageSummarySchema>;

export const MassDiversionSummarySchema = z.object({
  recycled_kg: z.number().nonnegative(),
  composted_kg: z.number().nonnegative(),
  disposed_kg: z.number().nonnegative(),
  total_kg: z.number().nonnegative(),
  observed_kg: z.number().nonnegative().optional(),
  documented_kg: z.number().nonnegative().optional(),
  valid_kg: z.number().nonnegative().optional(),
  duplicate_kg: z.number().nonnegative().optional(),
  estimated_kg: z.number().nonnegative().optional(),
  verified_destination_kg: z.number().nonnegative().optional(),
  pending_destination_kg: z.number().nonnegative().optional(),
  coverage_pct: z.number().min(0).max(100).optional(),
  verified_destination_diversion_pct: z.number().min(0).max(100).nullable().optional(),
  raw_diversion_pct: z.number().min(0).max(100).nullable(),
  certified_diversion_pct: z.number().min(0).max(100).nullable(),
  coverage: EsgCoverageSummarySchema,
});
export type MassDiversionSummary = z.infer<typeof MassDiversionSummarySchema>;

export const Sb253Category5SummarySchema = z.object({
  reporting_role: z.enum(['obligated_entity', 'supplier']),
  total_kg_co2e: z.number().nonnegative(),
  verified_treatment_kg: z.number().nonnegative().optional(),
  pending_treatment_kg: z.number().nonnegative().optional(),
  coverage_pct: z.number().min(0).max(100).optional(),
  pending_transfers: z
    .array(
      z.object({
        ticket_id: z.string().optional(),
        ticket_number: z.string(),
        material_code: z.string(),
        mass_tonnes: z.number().nonnegative(),
        reason: z.string(),
      })
    )
    .optional(),
  contains_synthetic_factors: z.boolean(),
  official_export_blocked: z.boolean(),
  block_reason: z.string().nullable(),
  line_emissions: z.array(
    z.object({
      material_code: z.string(),
      treatment: z.string(),
      mass_tonnes: z.number().nonnegative(),
      factor_kgco2e_per_tonne: z.number().nonnegative(),
      kg_co2e: z.number().nonnegative(),
      factor_source_name: z.string(),
      factor_source_year: z.number().int(),
      is_synthetic: z.boolean(),
    })
  ),
});
export type Sb253Category5Summary = z.infer<typeof Sb253Category5SummarySchema>;

export const ReportTotalsDiffSchema = z.object({
  prior_export_id: UuidSchema,
  prior_revision_number: z.number().int().positive(),
  current_revision_number: z.number().int().positive(),
  delta_total_kg: z.number(),
  delta_diversion_pct: z.number().nullable(),
  delta_kg_co2e: z.number(),
  changed_fields: z.array(z.string()),
});
export type ReportTotalsDiff = z.infer<typeof ReportTotalsDiffSchema>;

export const ReportExportDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema.nullable(),
  framework: EsgFrameworkSchema,
  period_start: CivilDateSchema,
  period_end: CivilDateSchema,
  revision_number: z.number().int().positive(),
  parent_export_id: UuidSchema.nullable(),
  package_sha256: Sha256HexSchema,
  totals_snapshot: z.record(z.unknown()),
  diff_from_prior: ReportTotalsDiffSchema.nullable(),
  reviewed_by: UuidSchema.nullable(),
  signed_at: IsoTimestampSchema.nullable(),
  created_at: IsoTimestampSchema,
});
export type ReportExportDto = z.infer<typeof ReportExportDtoSchema>;

export const CorrectiveActionDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  shift: z.string().min(1),
  stream: WasteStreamSchema,
  issue_type: z.string().min(1),
  material_code: z.string().min(1),
  assigned_to: z.string().min(1),
  instruction: z.string().min(1),
  due_date: CivilDateSchema,
  status: z.enum(['open', 'in_progress', 'completed', 'verified', 'overdue']),
  followup_photo_id: UuidSchema.nullable(),
  rscop_plan_id: UuidSchema.nullable(),
  source_evidence_id: UuidSchema.nullable().optional(),
  source_observation_id: UuidSchema.nullable().optional(),
  closed_by: UuidSchema.nullable().optional(),
  closed_at: IsoTimestampSchema.nullable().optional(),
  closure_notes: z.string().nullable().optional(),
  verified_by: UuidSchema.nullable().optional(),
  verified_at: IsoTimestampSchema.nullable().optional(),
  created_at: IsoTimestampSchema,
});
export type CorrectiveActionDto = z.infer<typeof CorrectiveActionDtoSchema>;

export const RscopPlanDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  period_start: CivilDateSchema,
  period_end: CivilDateSchema,
  findings_summary: z.record(z.unknown()),
  training_log: z.array(z.record(z.unknown())),
  actions_summary: z.record(z.unknown()),
  signed_by: UuidSchema.nullable(),
  signed_at: IsoTimestampSchema.nullable(),
  status: z.enum(['draft', 'in_review', 'signed']),
});
export type RscopPlanDto = z.infer<typeof RscopPlanDtoSchema>;

// Factory & Arena DTOs
export const FACTORY_TEMPLATE_STATUSES = [
  'candidate',
  'staging',
  'canary',
  'active',
  'rolled_back',
] as const;
export const FactoryTemplateStatusSchema = z.enum(FACTORY_TEMPLATE_STATUSES);
export type FactoryTemplateStatus = z.infer<typeof FactoryTemplateStatusSchema>;

export const FactoryTemplateVersionDtoSchema = z.object({
  id: UuidSchema,
  template_name: z.string().min(1),
  version: z.string().min(1),
  status: FactoryTemplateStatusSchema,
  changelog: z.array(z.string()),
  eval_metrics: z.object({
    precision: z.number().min(0).max(1),
    recall: z.number().min(0).max(1),
    automation_coverage: z.number().min(0).max(1),
    false_block_rate: z.number().min(0).max(1),
    avg_cost_usd: z.number().nonnegative(),
  }),
  created_at: IsoTimestampSchema,
});
export type FactoryTemplateVersionDto = z.infer<typeof FactoryTemplateVersionDtoSchema>;

export const WeightConversionPreviewSchema = z.object({
  raw_weight: z.number().nonnegative(),
  raw_unit: WeightUnitSchema,
  normalized_kg: z.number().nonnegative(),
  normalized_kg_exact: z.string().optional(),
});
export type WeightConversionPreview = z.infer<typeof WeightConversionPreviewSchema>;

export const DepositBondClaimReadinessStatusSchema = z.enum([
  'missing_receipt',
  'ready_for_claim',
  'submitted',
  'partially_recovered',
  'recovered',
  'denied',
]);
export type DepositBondClaimReadinessStatus = z.infer<typeof DepositBondClaimReadinessStatusSchema>;

export const DepositBondPaymentDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  claim_id: UuidSchema,
  payment_proof_object_id: UuidSchema,
  payment_proof_ref: z.string().min(1),
  idempotency_key: z.string().nullable(),
  received_amount_minor: z.number().int().safe().positive(),
  created_by: UuidSchema.nullable(),
  created_at: IsoTimestampSchema,
});
export type DepositBondPaymentDto = z.infer<typeof DepositBondPaymentDtoSchema>;

export const DepositBondClaimDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  claim_code: z.string().min(1),
  period_start: CivilDateSchema,
  period_end: CivilDateSchema,
  eligible_mass_kg: z.number().nonnegative(),
  potential_amount_minor: z.number().int().nonnegative(),
  readiness_status: DepositBondClaimReadinessStatusSchema,
  received_amount_minor: z.number().int().nonnegative(),
  payment_proof_object_id: UuidSchema.nullable(),
  payment_proof_ref: z.string().nullable(),
  linked_ticket_ids: z.array(UuidSchema).default([]),
  verified_eligible_mass_kg: z.number().nonnegative().default(0),
  proposed_amount_minor: z.number().int().nonnegative().nullable().optional(),
  lacks_verified_ticket_evidence: z.boolean().default(false),
  surplus_minor: z.number().int().nonnegative().optional(),
  payments: z.array(DepositBondPaymentDtoSchema).optional(),
  created_at: IsoTimestampSchema,
  updated_at: IsoTimestampSchema,
});
export type DepositBondClaimDto = z.infer<typeof DepositBondClaimDtoSchema>;
