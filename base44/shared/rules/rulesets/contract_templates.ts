// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

const rulesetData = {
  "bundle_id": "contract_templates_v1",
  "version": "1.1.0",
  "timezone": "America/Los_Angeles",
  "precedence_tiers": {
    "site_contract": 10,
    "account_contract": 20,
    "municipal_tariff": 30
  },
  "clause_schemas": [
    {
      "rule_type": "fixed_fee",
      "required_fields": [
        "unit_rate_minor"
      ],
      "supported_units": [
        "USD/month",
        "USD/flat",
        "per_month"
      ]
    },
    {
      "rule_type": "per_pickup",
      "required_fields": [
        "unit_rate_minor"
      ],
      "supported_units": [
        "USD/pickup",
        "per_pickup",
        "USD/use"
      ]
    },
    {
      "rule_type": "volumetric_haul",
      "required_fields": [
        "unit_rate_minor"
      ],
      "supported_units": [
        "USD/CY-week/month",
        "USD/CY",
        "CY/week"
      ]
    },
    {
      "rule_type": "diversion_discount",
      "required_fields": [
        "threshold_ratio",
        "max_discount_ratio"
      ],
      "supported_units": [
        "ratio",
        "pct"
      ]
    },
    {
      "rule_type": "diversion_discount_override",
      "required_fields": [
        "applies_to_fixed",
        "min_diversion_ratio",
        "max_discount_ratio"
      ],
      "supported_units": [
        "ratio"
      ]
    },
    {
      "rule_type": "elevation_surcharge",
      "required_fields": [
        "threshold_ft_inclusive",
        "surcharge_rate"
      ],
      "supported_units": [
        "ratio",
        "ft",
        "pct"
      ]
    },
    {
      "rule_type": "distance_surcharge",
      "required_fields": [
        "bands"
      ],
      "supported_units": [
        "ratio",
        "ft",
        "pct"
      ]
    },
    {
      "rule_type": "access_gate",
      "required_fields": [
        "unit_rate_minor"
      ],
      "supported_units": [
        "per_use_per_bin_pickup",
        "USD/use",
        "USD/month"
      ]
    },
    {
      "rule_type": "access_gate_shared_treatment",
      "required_fields": [
        "gate_id",
        "shared_bin_count",
        "billing_mode"
      ],
      "supported_units": [
        "USD/use",
        "USD/month"
      ]
    },
    {
      "rule_type": "excess_cardboard",
      "required_fields": [
        "unit_rate_minor",
        "increment_cuft"
      ],
      "supported_units": [
        "per_8_cuft",
        "USD/8cuft"
      ]
    },
    {
      "rule_type": "excess_cardboard_basis",
      "required_fields": [
        "billing_basis",
        "unit_rate_minor",
        "increment_cuft"
      ],
      "supported_units": [
        "USD/8cuft",
        "per_8_cuft"
      ]
    },
    {
      "rule_type": "contamination",
      "required_fields": [
        "allowed_charge_bases"
      ],
      "supported_units": [
        "count",
        "ratio",
        "USD/event"
      ]
    },
    {
      "rule_type": "contamination_warning_policy",
      "required_fields": [
        "warning_required",
        "grace_warnings_count",
        "charge_basis"
      ],
      "supported_units": [
        "count",
        "ratio"
      ]
    },
    {
      "rule_type": "multi_property_proration",
      "required_fields": [
        "allocations"
      ],
      "supported_units": [
        "ratio"
      ]
    },
    {
      "rule_type": "evergreen_renewal",
      "required_fields": [
        "renewal_term_months",
        "notice_days",
        "notice_anchor",
        "required_channel",
        "escalator_index",
        "escalator_cap_pct"
      ],
      "supported_units": [
        "days",
        "months",
        "pct"
      ]
    }
  ],
  "templates": {
    "evergreen_60_day_notice": {
      "template_id": "EVERGREEN_60D_V1",
      "name": "Commercial Hauling 60-Day Evergreen Non-Renewal Template",
      "notice_days": 60,
      "notice_anchor": "received_local_date",
      "timezone": "America/Los_Angeles",
      "required_channel": "certified_mail_or_verified_email",
      "escalator_index": "CPI-U San Francisco-Oakland-Hayward",
      "default_escalator_cap_pct": 5,
      "calendar_rules": {
        "month_end_clamping": true,
        "leap_year_aware": true,
        "dst_aware": true,
        "deadline_formula": "civilSubDays(renewal_effective_local_date, 60)",
        "reminder_lead_days": [
          30,
          14,
          7
        ]
      },
      "notice_body_template": "Notice of Non-Renewal / Rate Review under Contract {{contract_code}} for Account {{vendor_account_number}} ({{site_name}}). Pursuant to the {{notice_days}}-day notice clause prior to {{renewal_effective_local_date}}, this notice must be received on or before {{notice_deadline_local_date}} ({{timezone}})."
    }
  }
} as const;

export default rulesetData;
