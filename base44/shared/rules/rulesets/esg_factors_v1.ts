// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

const rulesetData = {
  "bundle_id": "esg_factors_v1",
  "version": "1.0.0",
  "effective_from": "2026-01-01",
  "effective_to": null,
  "unit": "kgCO2e/t",
  "official_export_policy": {
    "block_when_any_factor_is_synthetic": true,
    "block_reason_code": "SYNTHETIC_EMISSION_FACTOR_BLOCKED_FOR_OFFICIAL_EXPORT"
  },
  "factors": [
    {
      "id": "11111111-1111-4111-8111-111111111001",
      "org_id": null,
      "material_code": "MIXED_RECYCLING",
      "treatment": "recycling_mrf",
      "factor_kgco2e_per_tonne": 30,
      "unit": "kgCO2e/t",
      "source_name": "VeriWaste Synthetic Test Factor (DEMO ONLY)",
      "source_year": 2026,
      "is_synthetic": true,
      "effective_from": "2026-01-01",
      "effective_to": null
    },
    {
      "id": "11111111-1111-4111-8111-111111111002",
      "org_id": null,
      "material_code": "CARDBOARD_OCC",
      "treatment": "recycling_mrf",
      "factor_kgco2e_per_tonne": 21.3,
      "unit": "kgCO2e/t",
      "source_name": "EPA WARM v16 Reference Placeholder (Verify before CARB SB253 filing)",
      "source_year": 2024,
      "is_synthetic": true,
      "effective_from": "2026-01-01",
      "effective_to": null
    },
    {
      "id": "11111111-1111-4111-8111-111111111003",
      "org_id": null,
      "material_code": "FOOD_ORGANICS",
      "treatment": "composting_windrow",
      "factor_kgco2e_per_tonne": 45,
      "unit": "kgCO2e/t",
      "source_name": "EPA WARM / GHG Protocol Cat 5 Placeholder (Verify before filing)",
      "source_year": 2024,
      "is_synthetic": true,
      "effective_from": "2026-01-01",
      "effective_to": null
    },
    {
      "id": "11111111-1111-4111-8111-111111111004",
      "org_id": null,
      "material_code": "MSW_LANDFILL",
      "treatment": "landfill_with_gas_recovery",
      "factor_kgco2e_per_tonne": 520,
      "unit": "kgCO2e/t",
      "source_name": "GHG Protocol Cat 5 / CARB Placeholder (Verify before filing)",
      "source_year": 2024,
      "is_synthetic": true,
      "effective_from": "2026-01-01",
      "effective_to": null
    }
  ],
  "reference_sources": [
    {
      "framework": "SB_253_CAT5",
      "name": "GHG Protocol Technical Guidance for Calculating Scope 3 Emissions - Category 5",
      "url": "https://ghgprotocol.org/sites/default/files/2022-12/Ch5_GHGP_Tech.pdf"
    },
    {
      "framework": "TRUE_V2",
      "name": "TRUE Zero Waste Diversion Data Technical Guidance",
      "url": "https://true.gbci.org/sites/default/files/resources/TRUE-Diversion-Data-Technical-Guidance_1.pdf"
    }
  ]
} as const;

export default rulesetData;
