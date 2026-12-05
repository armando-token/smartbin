import { describe, expect, it } from 'vitest';
import type { ContractRule, EmissionFactor, MunicipalTariffSnapshot } from '@veriwaste/contracts';
import { evaluateInvoiceAudit, type AuditLineInput } from '@veriwaste/domain';
import {
  applyConflictIsolationToLines,
  detectContractTariffConflicts,
  detectOverlappingApprovedRules,
  getContractTemplates,
  getEsgFactorsV1,
  getRecologySf202610Ruleset,
  getRscoSfV1Ruleset,
  getRulePrecedenceTier,
  loadRulesetBundle,
  selectEmissionFactorForTransferDate,
  validateContractClauseCompatibility,
} from '../src/index.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const SITE_ID = '22222222-2222-4222-8222-222222222222';
const SOURCE_ID = '33333333-3333-4333-8333-333333333333';

function makeRule(overrides: Partial<ContractRule>): ContractRule {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    org_id: ORG_ID,
    site_id: SITE_ID,
    contract_code: 'SOMA-2026',
    revision: 1,
    rule_id: 'RULE_1',
    rule_type: 'excess_cardboard',
    page_number: 2,
    clause_text: 'Excess cardboard billed at $19.77 per 8 cu ft',
    typed_rule: { unit_rate_minor: 1977, increment_cuft: 8 },
    unit: 'per_8_cuft',
    priority: 100,
    effective_from: '2026-01-01',
    effective_to: '2026-12-31',
    status: 'approved',
    citation: 'SOMA-2026 p.2',
    approved_by: null,
    approved_at: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeTariff(overrides: Partial<MunicipalTariffSnapshot> = {}): MunicipalTariffSnapshot {
  return {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
    org_id: null,
    source_id: SOURCE_ID,
    jurisdiction: 'San Francisco, CA',
    source_url: 'https://www.recology.com/wp-content/uploads/2026/09/SFO_BillBacker_COM_2026.10.pdf',
    customer_class: 'commercial',
    fetched_at: '2026-10-01T00:00:00Z',
    effective_from: '2026-10-01',
    effective_to: null,
    raw_object_sha256: 'a'.repeat(64),
    parser_version: '1.0.0',
    parsed_rules: {
      rules: {
        excess_cardboard: {
          unit_rate_minor: 1977,
          increment_cuft: 8,
          unit: 'per_8_cuft',
        },
        access_gate_charge: {
          unit_rate_minor: 1864,
          unit: 'per_use_per_bin_pickup',
        },
      },
    },
    raw_content_ref: 'tariffs/recology_2026_10.pdf',
    is_live: false,
    is_replay: true,
    status: 'approved',
    reviewed_by: null,
    reviewed_at: null,
    created_at: '2026-10-01T00:00:00Z',
    ...overrides,
  };
}

describe('@veriwaste/rules loader & schemas', () => {
  it('loads and validates the complete config/rulesets bundle', () => {
    const bundle = loadRulesetBundle();
    expect(bundle.recology_sf_2026_10.ruleset_id).toBe('recology_sf_2026_10');
    expect(bundle.recology_sf_2026_10.rules.access_gate_charge.unit_rate_minor).toBe(1864);
    expect(bundle.recology_sf_2026_10.rules.excess_cardboard.unit_rate_minor).toBe(1977);
    expect(bundle.recology_sf_2026_10.proxy_rates.residential_multiunit_6plus_proxy.is_proxy_rate).toBe(true);
    expect(bundle.recology_sf_2026_10.proxy_rates.residential_multiunit_6plus_proxy.rate_minor_per_cy_wk_mo).toBe(21402);

    const rsco = getRscoSfV1Ruleset();
    expect(rsco.eligibility.uncompacted_weekly_cy_threshold).toBe(40);
    expect(rsco.contamination_thresholds_pct_by_volume).toEqual({
      compost: 5,
      recycling: 10,
      trash: 25,
    });

    const esg = getEsgFactorsV1();
    expect(esg.factors.every((f) => f.is_synthetic)).toBe(true);
    expect(esg.factors.some((f) => f.factor_kgco2e_per_tonne === 30)).toBe(true);

    const templates = getContractTemplates();
    expect(templates.templates.evergreen_60_day_notice.notice_days).toBe(60);
    expect(getRecologySf202610Ruleset().rules.elevation_surcharge.threshold_ft_inclusive).toBe(4);
  });
});

describe('@veriwaste/rules conflict & overlap detection', () => {
  it('detects overlapping approved rules matching DB GIST constraint', () => {
    const r1 = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      effective_from: '2026-01-01',
      effective_to: '2026-10-31',
      priority: 100,
      status: 'approved',
    });
    const r2Overlap = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      effective_from: '2026-10-01',
      effective_to: '2026-12-31',
      priority: 100,
      status: 'approved',
    });
    const r3DisjointPriority = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      effective_from: '2026-10-01',
      effective_to: '2026-12-31',
      priority: 200,
      status: 'approved',
    });
    const r4InReview = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
      effective_from: '2026-10-01',
      effective_to: '2026-12-31',
      priority: 100,
      status: 'in_review',
    });

    const result = detectOverlappingApprovedRules([r1, r2Overlap, r3DisjointPriority, r4InReview]);
    expect(result.has_overlaps).toBe(true);
    expect(result.overlaps).toHaveLength(1);
    expect(result.overlaps[0]).toMatchObject({
      rule_a_id: r1.id,
      rule_b_id: r2Overlap.id,
      overlap_start: '2026-10-01',
      overlap_end: '2026-10-31',
    });
  });

  it('marks conflicting contract/tariff rules IN_REVIEW while isolating independent lines cleanly', () => {
    const conflictingRule = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      rule_id: 'REC_CARDBOARD_CONFLICT',
      rule_type: 'excess_cardboard',
      typed_rule: { unit_rate_minor: 2500, increment_cuft: 8 },
      unit: 'per_8_cuft',
      effective_from: '2026-09-01',
      effective_to: null,
    });
    const independentRule = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      rule_id: 'REC_ACCESS_MATCH',
      rule_type: 'access_gate_charge',
      typed_rule: { unit_rate_minor: 1864 },
      unit: 'per_use_per_bin_pickup',
      effective_from: '2026-09-01',
      effective_to: null,
    });
    const authorizedOverrideRule = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      rule_id: 'REC_CARDBOARD_OVERRIDE',
      rule_type: 'excess_cardboard',
      typed_rule: { unit_rate_minor: 1500, increment_cuft: 8, override_authorized: true },
      unit: 'per_8_cuft',
      priority: 200,
      effective_from: '2026-09-01',
      effective_to: null,
    });

    const tariff = makeTariff();
    const conflictRes = detectContractTariffConflicts(
      [conflictingRule, independentRule, authorizedOverrideRule],
      [tariff]
    );

    expect(conflictRes.has_conflicts).toBe(true);
    expect(conflictRes.conflicts).toHaveLength(1);
    expect(conflictRes.conflicting_rule_ids).toEqual([conflictingRule.id]);
    expect(conflictRes.independent_rule_ids).toEqual([
      independentRule.id,
      authorizedOverrideRule.id,
    ]);
    expect(
      conflictRes.updated_contract_rules.find((r) => r.id === conflictingRule.id)?.status
    ).toBe('in_review');
    expect(
      conflictRes.updated_contract_rules.find((r) => r.id === independentRule.id)?.status
    ).toBe('approved');

    const rawLines: AuditLineInput[] = [
      {
        line_id: '44444444-4444-4444-8444-444444444401',
        line_number: 1,
        service_date: '2026-10-05',
        stream: 'recycling',
        description: 'Excess cardboard',
        quantity: 1,
        unit: 'per_8_cuft',
        billed_minor: 2500,
        expected_minor: 1977,
        applied_base_minor: 1977,
        rule_id: 'REC_CARDBOARD_CONFLICT',
        rule_version: '1',
      },
      {
        line_id: '44444444-4444-4444-8444-444444444402',
        line_number: 2,
        service_date: '2026-10-05',
        stream: 'trash',
        description: 'Access gate charge',
        quantity: 1,
        unit: 'per_use_per_bin_pickup',
        billed_minor: 2500,
        expected_minor: 1864,
        applied_base_minor: 1864,
        rule_id: 'REC_ACCESS_MATCH',
        rule_version: '1',
        finding_code: 'ACCESS_OVERCHARGE',
      },
    ];

    const isolated = applyConflictIsolationToLines(rawLines, conflictRes);
    expect(isolated[0]!.force_in_review).toBe(true);
    expect(isolated[1]!.force_in_review).toBeUndefined();

    const audit = evaluateInvoiceAudit({
      customer_class: 'commercial',
      as_of_date: '2026-10-15',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 5000,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 5000,
        line_billed_sum_minor: 5000,
      },
      lines: isolated,
    });

    // Line 1 abstained due to conflict; Line 2 computed cleanly ($25.00 - $18.64 = $6.36 validated)
    expect(audit.evaluated_lines[0]!.abstained).toBe(true);
    expect(audit.evaluated_lines[1]!.abstained).toBe(false);
    expect(audit.evaluated_lines[1]!.delta_minor).toBe(636);
    expect(audit.buckets.validated_minor).toBe(636);
  });

  it('detects overlaps on account-level (site_id = null) rules and allows distinct vendor_account_number', () => {
    const acctA1 = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11',
      site_id: null,
      vendor_account_number: 'ACC-1',
      precedence_tier: 20,
      rule_type: 'fixed_fee',
      unit: 'USD/month',
      effective_from: '2026-01-01',
      effective_to: '2026-12-31',
    });
    const acctA2Overlap = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
      site_id: null,
      vendor_account_number: 'ACC-1',
      precedence_tier: 20,
      rule_type: 'fixed_fee',
      unit: 'USD/month',
      effective_from: '2026-06-01',
      effective_to: null,
    });
    const acctBDisjoint = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13',
      site_id: null,
      vendor_account_number: 'ACC-2',
      precedence_tier: 20,
      rule_type: 'fixed_fee',
      unit: 'USD/month',
      effective_from: '2026-01-01',
      effective_to: null,
    });

    const overlaps = detectOverlappingApprovedRules([acctA1, acctA2Overlap, acctBDisjoint]);
    expect(overlaps.has_overlaps).toBe(true);
    expect(overlaps.overlaps).toHaveLength(1);
    expect(overlaps.overlaps[0]).toMatchObject({
      rule_a_id: acctA1.id,
      rule_b_id: acctA2Overlap.id,
      site_id: null,
      vendor_account_number: 'ACC-1',
    });
    expect(getRulePrecedenceTier(acctA1)).toBe(20);
    expect(getRulePrecedenceTier(makeRule({}))).toBe(10);
  });

  it('validates M01 contract clause compatibility against contract_templates.json and selects mid-period emission factors', () => {
    const templates = getContractTemplates();
    expect(
      validateContractClauseCompatibility(
        {
          rule_type: 'per_pickup',
          unit: 'USD/pickup',
          typed_rule: { unit_rate_minor: 3600 },
        },
        templates
      ).valid
    ).toBe(true);

    const badUnit = validateContractClauseCompatibility(
      {
        rule_type: 'volumetric_haul',
        unit: 'USD/kg',
        typed_rule: { unit_rate_minor: 100000 },
      },
      templates
    );
    expect(badUnit.valid).toBe(false);
    expect(badUnit.reason_code).toBe('INCOMPATIBLE_CLAUSE_UNIT');

    const missingField = validateContractClauseCompatibility(
      {
        rule_type: 'fixed_fee',
        unit: 'USD/month',
        typed_rule: {},
      },
      templates
    );
    expect(missingField.valid).toBe(false);
    expect(missingField.reason_code).toBe('MISSING_REQUIRED_CLAUSE_FIELD');

    const factors: EmissionFactor[] = [
      {
        id: '11111111-1111-4111-8111-111111111011',
        org_id: null,
        material_code: 'CARDBOARD_OCC',
        treatment: 'recycling_mrf',
        factor_kgco2e_per_tonne: 20,
        unit: 'kgCO2e/t',
        source_name: 'Public EPA H1',
        source_year: 2026,
        is_synthetic: true,
        effective_from: '2026-01-01',
        effective_to: '2026-06-30',
      },
      {
        id: '11111111-1111-4111-8111-111111111012',
        org_id: null,
        material_code: 'CARDBOARD_OCC',
        treatment: 'recycling_mrf',
        factor_kgco2e_per_tonne: 25,
        unit: 'kgCO2e/t',
        source_name: 'Public EPA H2',
        source_year: 2026,
        is_synthetic: true,
        effective_from: '2026-07-01',
        effective_to: null,
      },
    ];

    expect(
      selectEmissionFactorForTransferDate(factors, 'CARDBOARD_OCC', 'recycling_mrf', '2026-06-30')
        ?.factor_kgco2e_per_tonne
    ).toBe(20);
    expect(
      selectEmissionFactorForTransferDate(factors, 'CARDBOARD_OCC', 'recycling_mrf', '2026-07-01')
        ?.factor_kgco2e_per_tonne
    ).toBe(25);
  });

  it('normalizes rule_type aliases such as access_gate <-> access_gate_charge in tariff conflict detection', () => {
    const accessGateConflict = makeRule({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99',
      rule_id: 'REC_ACCESS_GATE_CONFLICT',
      rule_type: 'access_gate',
      typed_rule: { unit_rate_minor: 2500 },
      unit: 'per_use_per_bin_pickup',
      effective_from: '2026-10-01',
      effective_to: null,
    });
    const tariff = makeTariff();
    const res = detectContractTariffConflicts([accessGateConflict], [tariff]);
    expect(res.has_conflicts).toBe(true);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]).toMatchObject({
      contract_rule_id: accessGateConflict.id,
      rule_type: 'access_gate',
      reason_code: 'CONTRACT_TARIFF_PARAMETER_CONFLICT',
    });
    expect(res.updated_contract_rules[0]?.status).toBe('in_review');
  });
});
