// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

const rulesetData = {
  "ruleset_id": "rsco_sf_v1",
  "version": "1.0.0",
  "jurisdiction": "San Francisco, CA",
  "authority": "SF Environment (Refuse Separation Compliance Ordinance)",
  "effective_from": "2019-07-01",
  "effective_to": null,
  "sources": [
    {
      "label": "SF Environment RSCO Ordinance & FAQ",
      "url": "https://www.sfenvironment.org/es/node/3775"
    }
  ],
  "eligibility": {
    "uncompacted_weekly_cy_threshold": 40,
    "compactor_rolloff_eligible": true,
    "count_all_streams": true,
    "pending_eligibility_when": [
      "has_compactor === null",
      "service_data_complete === false",
      "uncompacted_weekly_cy < 40"
    ],
    "require_formal_service_change_to_reclassify": true
  },
  "contamination_thresholds_pct_by_volume": {
    "compost": 5,
    "recycling": 10,
    "trash": 25
  },
  "prohibited_materials": [
    {
      "material_code": "glass_in_compost",
      "stream": "compost",
      "severity": "critical",
      "requires_corrective_action": true
    },
    {
      "material_code": "e_waste",
      "stream": "all",
      "severity": "critical",
      "requires_corrective_action": true
    },
    {
      "material_code": "hazmat",
      "stream": "all",
      "severity": "critical",
      "requires_corrective_action": true
    }
  ],
  "audit_levels": [
    "observation",
    "self_assessment",
    "official_audit"
  ],
  "sampling_reference": {
    "note": "8 bags per day for 1 week is a configurable site sampling reference, not a universal legal minimum.",
    "default_bags_per_day": 8,
    "default_days": 7,
    "parameterizable_per_site": true
  }
} as const;

export default rulesetData;
