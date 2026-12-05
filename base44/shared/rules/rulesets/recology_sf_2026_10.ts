// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

const rulesetData = {
  "ruleset_id": "recology_sf_2026_10",
  "version": "2026.10.0",
  "jurisdiction": "San Francisco, CA",
  "provider": "Recology San Francisco",
  "customer_class": "commercial",
  "currency": "USD",
  "rounding_mode": "HALF_UP",
  "effective_from": "2026-10-01",
  "effective_to": null,
  "sources": [
    {
      "label": "Recology SF Commercial Bill Backer (Oct 2026)",
      "url": "https://www.recology.com/wp-content/uploads/2026/09/SFO_BillBacker_COM_2026.10.pdf"
    },
    {
      "label": "Recology San Francisco Rates by Customer Class",
      "url": "https://www.recology.com/recology-san-francisco/rates/"
    }
  ],
  "rules": {
    "weekly_volume": {
      "rule_id": "REC_SF_WEEKLY_CY_V1",
      "formula": "sum(bin_count * bin_capacity_cy * pickups_per_week)",
      "unit": "CY/week",
      "zero_or_null_on_volumetric_rate_action": "IN_REVIEW"
    },
    "diversion_discount": {
      "rule_id": "REC_SF_DIVERSION_DISCOUNT_2026_10",
      "formula": "clamp((recycling_cy_week + compost_cy_week) / total_cy_week - 0.25, 0, 0.75)",
      "threshold_ratio": 0.25,
      "max_discount_ratio": 0.75,
      "applies_to": "eligible_volumetric_base_minor",
      "applies_to_fixed_by_default": false,
      "requires_separation_verification": true
    },
    "elevation_surcharge": {
      "rule_id": "REC_SF_ELEVATION_2026_10",
      "threshold_ft_inclusive": 4,
      "surcharge_rate": 0.25,
      "applies_above_or_below_grade": true,
      "missing_measurement_action": "IN_REVIEW"
    },
    "distance_surcharge": {
      "rule_id": "REC_SF_DISTANCE_2026_10",
      "requires_location_type": "interior",
      "exterior_rate": 0,
      "bands": [
        {
          "label": "interior_up_to_100ft",
          "min_ft_exclusive": null,
          "max_ft_inclusive": 100,
          "surcharge_rate": 0.1
        },
        {
          "label": "interior_over_100ft",
          "min_ft_exclusive": 100,
          "max_ft_inclusive": null,
          "surcharge_rate": 0.25
        }
      ],
      "missing_measurement_action": "IN_REVIEW"
    },
    "access_gate_charge": {
      "rule_id": "REC_SF_ACCESS_GATE_2026_10",
      "unit_rate_minor": 1864,
      "unit_rate_usd": 18.64,
      "unit": "per_use_per_bin_pickup",
      "requires_fields": [
        "gate_id",
        "bin_id",
        "use_count",
        "service_date"
      ],
      "shared_gate_requires_contract_corroboration": true,
      "photo_alone_liquidates_credit": false,
      "weekend_multiplier_supported": true
    },
    "excess_cardboard": {
      "rule_id": "REC_SF_EXCESS_CARDBOARD_2026_10",
      "unit_rate_minor": 1977,
      "unit_rate_usd": 19.77,
      "increment_cuft": 8,
      "unit": "per_8_cuft",
      "requires_outside_bin_confirmation": true,
      "fractional_requires_explicit_basis": [
        "exact_prorate",
        "ceil_8cuft"
      ],
      "missing_basis_action": "IN_REVIEW"
    },
    "contamination": {
      "rule_id": "REC_SF_CONTAMINATION_2026_10",
      "allowed_charge_bases": [
        "reclassification_as_trash",
        "discount_loss",
        "surcharge"
      ],
      "single_photo_auto_100pct_surcharge_allowed": false,
      "requires_prior_warning_check": true
    },
    "credit_eligibility_clock": {
      "rule_id": "REC_SF_CREDIT_WINDOW_30D",
      "default_window_days": 30,
      "anchor": "service_date_and_notification_date",
      "risk_threshold_days": 7,
      "missing_service_date_status": "uncertain_deadline"
    }
  },
  "proxy_rates": {
    "residential_multiunit_6plus_proxy": {
      "rate_minor_per_cy_wk_mo": 21402,
      "rate_usd_per_cy_wk_mo": 214.02,
      "unit": "USD/CY-week/month",
      "source_customer_class": "residential_multiunit",
      "is_proxy_rate": true,
      "allow_historical_dispute_on_commercial": false,
      "note": "Residential 6+ unit rate used strictly for prospective illustration when commercial contracted rate is absent; never generates historical disputes on commercial accounts."
    }
  }
} as const;

export default rulesetData;
