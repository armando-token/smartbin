// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';
import {
  CivilDateSchema,
  IsoTimestampSchema,
  UuidSchema,
} from './domain.ts';

export const WATCHDOG_METRICS = ['daily_measured_weight_kg', 'invoice_discrepancy'] as const;
export const WatchdogMetricSchema = z.enum(WATCHDOG_METRICS);
export type WatchdogMetric = z.infer<typeof WatchdogMetricSchema>;

export const WatchdogRuleStatusSchema = z.enum(['active', 'paused']);
export type WatchdogRuleStatus = z.infer<typeof WatchdogRuleStatusSchema>;

export const WatchdogAlertStatusSchema = z.enum(['open', 'acknowledged']);
export type WatchdogAlertStatus = z.infer<typeof WatchdogAlertStatusSchema>;

export const WatchdogEvaluationStateSchema = z.enum([
  'alert_triggered',
  'within_limit',
  'no_data',
]);
export type WatchdogEvaluationState = z.infer<typeof WatchdogEvaluationStateSchema>;

export const WatchdogSourceSchema = z.enum(['manual', 'ask_chat', 'voice_live']);
export type WatchdogSource = z.infer<typeof WatchdogSourceSchema>;

export const DemoPersonaSchema = z.enum(['worker', 'supervisor']);
export type DemoPersona = z.infer<typeof DemoPersonaSchema>;

export const DemoPresenterStatusSchema = z.object({
  enabled: z.boolean(),
  allowed_personas: z.array(DemoPersonaSchema),
  default_persona: DemoPersonaSchema.nullable(),
  org_verified: z.boolean(),
  presenter_verified: z.boolean(),
});
export type DemoPresenterStatus = z.infer<typeof DemoPresenterStatusSchema>;

export const WatchdogRuleDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  site_name: z.string().min(1),
  site_timezone: z.string().min(1),
  owner_user_id: z.string().min(1),
  owner_email: z.string().email(),
  owner_name: z.string(),
  name: z.string().min(1),
  metric: WatchdogMetricSchema,
  operator: z.literal('gt'),
  threshold_kg: z.number().nonnegative(),
  threshold_minor: z.number().int().nonnegative().default(0),
  status: WatchdogRuleStatusSchema,
  source: WatchdogSourceSchema,
  last_evaluated_at: IsoTimestampSchema.nullable(),
  last_evaluated_date: CivilDateSchema.nullable(),
  last_observed_kg: z.number().nonnegative().nullable(),
  last_observed_minor: z.number().int().nonnegative().nullable().default(null),
  has_observed_data: z.boolean(),
  last_evaluation_state: WatchdogEvaluationStateSchema,
  last_ticket_ids: z.array(UuidSchema),
  last_audit_ids: z.array(UuidSchema).default([]),
  last_invoice_numbers: z.array(z.string()).default([]),
  last_discrepancy_count: z.number().int().nonnegative().default(0),
  last_alert_id: UuidSchema.nullable(),
  expected_version: z.number().int().positive(),
  created_at: IsoTimestampSchema,
  updated_at: IsoTimestampSchema,
});
export type WatchdogRuleDto = z.infer<typeof WatchdogRuleDtoSchema>;

export const WatchdogAlertDtoSchema = z.object({
  id: UuidSchema,
  org_id: UuidSchema,
  site_id: UuidSchema,
  site_name: z.string().min(1),
  rule_id: UuidSchema,
  rule_name: z.string().min(1),
  owner_user_id: z.string().min(1),
  dedupe_key: z.string().min(1),
  metric: WatchdogMetricSchema,
  civil_date: CivilDateSchema,
  observed_kg: z.number().nonnegative(),
  threshold_kg: z.number().nonnegative(),
  observed_minor: z.number().int().nonnegative().default(0),
  threshold_minor: z.number().int().nonnegative().default(0),
  ticket_ids: z.array(UuidSchema),
  ticket_numbers: z.array(z.string()),
  audit_ids: z.array(UuidSchema).default([]),
  invoice_numbers: z.array(z.string()).default([]),
  discrepancy_count: z.number().int().nonnegative().default(0),
  status: WatchdogAlertStatusSchema,
  triggered_at: IsoTimestampSchema,
  last_evaluated_at: IsoTimestampSchema,
  acknowledged_at: IsoTimestampSchema.nullable(),
  expected_version: z.number().int().positive(),
  created_at: IsoTimestampSchema,
  updated_at: IsoTimestampSchema,
});
export type WatchdogAlertDto = z.infer<typeof WatchdogAlertDtoSchema>;

export const CreateWatchdogRuleRequestSchema = z
  .object({
    site_id: UuidSchema,
    metric: WatchdogMetricSchema.default('daily_measured_weight_kg'),
    threshold_kg: z.number().finite().nonnegative().max(1_000_000).default(0),
    threshold_minor: z.number().int().nonnegative().max(100_000_000).default(0),
    name: z.string().trim().min(3).max(160).optional(),
    source: WatchdogSourceSchema.default('manual'),
  })
  .superRefine((val, ctx) => {
    if (val.metric === 'daily_measured_weight_kg' && val.threshold_kg <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['threshold_kg'],
        message: 'threshold_kg must be positive for daily_measured_weight_kg rules',
      });
    }
  });
export type CreateWatchdogRuleRequest = z.infer<typeof CreateWatchdogRuleRequestSchema>;

export const ActionVerificationReceiptSchema = z.object({
  verified_in_db: z.boolean(),
  entity_name: z.string().min(1),
  record_id: z.string().min(1),
  record_code: z.string().optional(),
  verified_at: IsoTimestampSchema,
  trigger_mode: z.string().min(1),
  detail: z.string().min(1),
});
export type ActionVerificationReceipt = z.infer<typeof ActionVerificationReceiptSchema>;

export const ToggleWatchdogRuleRequestSchema = z.object({
  status: WatchdogRuleStatusSchema,
  expected_version: z.number().int().positive().optional(),
});
export type ToggleWatchdogRuleRequest = z.infer<typeof ToggleWatchdogRuleRequestSchema>;

export const AcknowledgeWatchdogAlertRequestSchema = z.object({
  expected_version: z.number().int().positive().optional(),
});
export type AcknowledgeWatchdogAlertRequest = z.infer<
  typeof AcknowledgeWatchdogAlertRequestSchema
>;

export const WatchdogSummarySchema = z.object({
  total_rules: z.number().int().nonnegative(),
  active_rules: z.number().int().nonnegative(),
  paused_rules: z.number().int().nonnegative(),
  open_alerts: z.number().int().nonnegative(),
  triggered_today: z.number().int().nonnegative(),
});
export type WatchdogSummaryDto = z.infer<typeof WatchdogSummarySchema>;

export const WatchdogCenterResponseSchema = z.object({
  rules: z.array(WatchdogRuleDtoSchema),
  alerts: z.array(WatchdogAlertDtoSchema),
  summary: WatchdogSummarySchema,
});
export type WatchdogCenterResponse = z.infer<typeof WatchdogCenterResponseSchema>;
