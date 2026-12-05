// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';
import {
  CivilDateSchema,
  CustomerClassSchema,
  EmissionFactorSchema,
} from '../contracts/index.ts';

export const RulesetSourceRefSchema = z.object({
  label: z.string().min(1),
  url: z.string().url(),
});

export const RecologySf202610RulesetSchema = z.object({
  ruleset_id: z.literal('recology_sf_2026_10'),
  version: z.string().min(1),
  jurisdiction: z.string().min(1),
  provider: z.string().min(1),
  customer_class: CustomerClassSchema,
  currency: z.string().length(3),
  rounding_mode: z.literal('HALF_UP'),
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable(),
  sources: z.array(RulesetSourceRefSchema).min(1),
  rules: z.object({
    weekly_volume: z.object({
      rule_id: z.string().min(1),
      formula: z.string().min(1),
      unit: z.string().min(1),
      zero_or_null_on_volumetric_rate_action: z.literal('IN_REVIEW'),
    }),
    diversion_discount: z.object({
      rule_id: z.string().min(1),
      formula: z.string().min(1),
      threshold_ratio: z.number().min(0).max(1),
      max_discount_ratio: z.number().min(0).max(1),
      applies_to: z.string().min(1),
      applies_to_fixed_by_default: z.boolean(),
      requires_separation_verification: z.boolean(),
    }),
    elevation_surcharge: z.object({
      rule_id: z.string().min(1),
      threshold_ft_inclusive: z.number().nonnegative(),
      surcharge_rate: z.number().nonnegative(),
      applies_above_or_below_grade: z.boolean(),
      missing_measurement_action: z.literal('IN_REVIEW'),
    }),
    distance_surcharge: z.object({
      rule_id: z.string().min(1),
      requires_location_type: z.literal('interior'),
      exterior_rate: z.number().nonnegative(),
      bands: z
        .array(
          z.object({
            label: z.string().min(1),
            min_ft_exclusive: z.number().nullable(),
            max_ft_inclusive: z.number().nullable(),
            surcharge_rate: z.number().nonnegative(),
          })
        )
        .min(1),
      missing_measurement_action: z.literal('IN_REVIEW'),
    }),
    access_gate_charge: z.object({
      rule_id: z.string().min(1),
      unit_rate_minor: z.number().int().nonnegative(),
      unit_rate_usd: z.number().nonnegative(),
      unit: z.string().min(1),
      requires_fields: z.array(z.string().min(1)).min(1),
      shared_gate_requires_contract_corroboration: z.boolean(),
      photo_alone_liquidates_credit: z.literal(false),
      weekend_multiplier_supported: z.boolean(),
    }),
    excess_cardboard: z.object({
      rule_id: z.string().min(1),
      unit_rate_minor: z.number().int().nonnegative(),
      unit_rate_usd: z.number().nonnegative(),
      increment_cuft: z.number().positive(),
      unit: z.string().min(1),
      requires_outside_bin_confirmation: z.boolean(),
      fractional_requires_explicit_basis: z.array(z.enum(['exact_prorate', 'ceil_8cuft'])).min(1),
      missing_basis_action: z.literal('IN_REVIEW'),
    }),
    contamination: z.object({
      rule_id: z.string().min(1),
      allowed_charge_bases: z.array(
        z.enum(['reclassification_as_trash', 'discount_loss', 'surcharge'])
      ),
      single_photo_auto_100pct_surcharge_allowed: z.literal(false),
      requires_prior_warning_check: z.boolean(),
    }),
    credit_eligibility_clock: z.object({
      rule_id: z.string().min(1),
      default_window_days: z.number().int().positive(),
      anchor: z.string().min(1),
      risk_threshold_days: z.number().int().positive(),
      missing_service_date_status: z.literal('uncertain_deadline'),
    }),
  }),
  proxy_rates: z.object({
    residential_multiunit_6plus_proxy: z.object({
      rate_minor_per_cy_wk_mo: z.number().int().positive(),
      rate_usd_per_cy_wk_mo: z.number().positive(),
      unit: z.string().min(1),
      source_customer_class: CustomerClassSchema,
      is_proxy_rate: z.literal(true),
      allow_historical_dispute_on_commercial: z.literal(false),
      note: z.string().min(1),
    }),
  }),
});
export type RecologySf202610Ruleset = z.infer<typeof RecologySf202610RulesetSchema>;

export const RscoSfV1RulesetSchema = z.object({
  ruleset_id: z.literal('rsco_sf_v1'),
  version: z.string().min(1),
  jurisdiction: z.string().min(1),
  authority: z.string().min(1),
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable(),
  sources: z.array(RulesetSourceRefSchema).min(1),
  eligibility: z.object({
    uncompacted_weekly_cy_threshold: z.number().positive(),
    compactor_rolloff_eligible: z.boolean(),
    count_all_streams: z.boolean(),
    pending_eligibility_when: z.array(z.string().min(1)),
    require_formal_service_change_to_reclassify: z.boolean(),
  }),
  contamination_thresholds_pct_by_volume: z.object({
    compost: z.number().nonnegative(),
    recycling: z.number().nonnegative(),
    trash: z.number().nonnegative(),
  }),
  prohibited_materials: z.array(
    z.object({
      material_code: z.enum(['glass_in_compost', 'e_waste', 'hazmat']),
      stream: z.string().min(1),
      severity: z.enum(['low', 'medium', 'high', 'critical']),
      requires_corrective_action: z.boolean(),
    })
  ),
  audit_levels: z.array(z.enum(['observation', 'self_assessment', 'official_audit'])),
  sampling_reference: z.object({
    note: z.string().min(1),
    default_bags_per_day: z.number().int().positive(),
    default_days: z.number().int().positive(),
    parameterizable_per_site: z.boolean(),
  }),
});
export type RscoSfV1Ruleset = z.infer<typeof RscoSfV1RulesetSchema>;

export const EsgFactorsV1BundleSchema = z.object({
  bundle_id: z.literal('esg_factors_v1'),
  version: z.string().min(1),
  effective_from: CivilDateSchema,
  effective_to: CivilDateSchema.nullable(),
  unit: z.string().min(1),
  official_export_policy: z.object({
    block_when_any_factor_is_synthetic: z.boolean(),
    block_reason_code: z.string().min(1),
  }),
  factors: z.array(EmissionFactorSchema).min(1),
  reference_sources: z.array(
    z.object({
      framework: z.string().min(1),
      name: z.string().min(1),
      url: z.string().url(),
    })
  ),
});
export type EsgFactorsV1Bundle = z.infer<typeof EsgFactorsV1BundleSchema>;

export const ContractTemplatesBundleSchema = z.object({
  bundle_id: z.literal('contract_templates_v1'),
  version: z.string().min(1),
  timezone: z.string().min(1),
  precedence_tiers: z
    .object({
      site_contract: z.number().int(),
      account_contract: z.number().int(),
      municipal_tariff: z.number().int(),
    })
    .optional(),
  clause_schemas: z.array(
    z.object({
      rule_type: z.string().min(1),
      required_fields: z.array(z.string().min(1)),
      supported_units: z.array(z.string().min(1)),
    })
  ),
  templates: z.object({
    evergreen_60_day_notice: z.object({
      template_id: z.string().min(1),
      name: z.string().min(1),
      notice_days: z.number().int().positive(),
      notice_anchor: z.string().min(1),
      timezone: z.string().min(1),
      required_channel: z.string().min(1),
      escalator_index: z.string().min(1),
      default_escalator_cap_pct: z.number().nonnegative(),
      calendar_rules: z.object({
        month_end_clamping: z.boolean(),
        leap_year_aware: z.boolean(),
        dst_aware: z.boolean(),
        deadline_formula: z.string().min(1),
        reminder_lead_days: z.array(z.number().int().positive()),
      }),
      notice_body_template: z.string().min(1),
    }),
  }),
});
export type ContractTemplatesBundle = z.infer<typeof ContractTemplatesBundleSchema>;

export interface RulesetBundle {
  readonly recology_sf_2026_10: RecologySf202610Ruleset;
  readonly rsco_sf_v1: RscoSfV1Ruleset;
  readonly esg_factors_v1: EsgFactorsV1Bundle;
  readonly contract_templates: ContractTemplatesBundle;
}
