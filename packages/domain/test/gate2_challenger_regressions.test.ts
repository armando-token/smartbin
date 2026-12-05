import { describe, expect, it } from 'vitest';
import type { ContractRule } from '@veriwaste/contracts';
import {
  evaluateContractOrTariffLine,
  resolveEffectiveRuleWithPrecedence,
} from '../src/index.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const SITE_ID = '22222222-2222-4222-8222-222222222222';

const BASE_RULE: Omit<ContractRule, 'id' | 'rule_id' | 'rule_type' | 'unit' | 'typed_rule'> = {
  org_id: ORG_ID,
  site_id: SITE_ID,
  contract_code: 'CONT-REG-1',
  revision: 1,
  page_number: 1,
  clause_text: 'Regression test rule',
  priority: 100,
  precedence_tier: 10,
  vendor_account_number: 'ACC-1',
  effective_from: '2026-01-01',
  effective_to: null,
  status: 'approved',
  citation: 'CONT-REG-1 p.1',
  approved_by: null,
  approved_at: null,
  created_at: '2026-01-01T00:00:00Z',
};

describe('Gate 2 Challenger Regressions: Financial rule evaluation & precedence', () => {
  it('abstains with MISSING_RATE_OR_UNIT when access_gate or excess_cardboard lacks unit_rate_minor/rate_minor (DEF-02 / FIN-03)', () => {
    const accessRule: ContractRule = {
      ...BASE_RULE,
      id: '11111111-0000-4000-8000-000000000001',
      rule_id: 'ACCESS_NO_RATE',
      rule_type: 'access_gate',
      unit: 'USD/use',
      typed_rule: {},
    };
    const accessRes = evaluateContractOrTariffLine({
      line_id: 'line-access-1',
      line_number: 1,
      service_date: '2026-10-15',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Gate access fee',
      unit: 'USD/use',
      billed_minor: 5000,
      rule_type: 'access_gate',
      contract_rules: [accessRule],
      tariff_snapshots: [],
      service_facts: {
        physical_proof_verified: true,
        gate_id: 'G1',
        bin_id: 'B1',
        use_count: 2,
      },
    });
    expect(accessRes.abstained).toBe(true);
    expect(accessRes.expected_minor).toBeNull();
    expect(accessRes.delta_minor).toBeNull();
    expect(accessRes.abstention_reason).toBe('MISSING_RATE_OR_UNIT');

    const cardboardRule: ContractRule = {
      ...BASE_RULE,
      id: '11111111-0000-4000-8000-000000000002',
      rule_id: 'CARDBOARD_NO_RATE',
      rule_type: 'excess_cardboard',
      unit: 'USD/8cuft',
      typed_rule: {},
    };
    const cardboardRes = evaluateContractOrTariffLine({
      line_id: 'line-cardboard-1',
      line_number: 2,
      service_date: '2026-10-15',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'recycling',
      description: 'Excess cardboard',
      unit: 'USD/8cuft',
      billed_minor: 5000,
      rule_type: 'excess_cardboard',
      contract_rules: [cardboardRule],
      tariff_snapshots: [],
      service_facts: {
        placed_outside_bin: true,
        documented_cubic_ft: 8,
      },
    });
    expect(cardboardRes.abstained).toBe(true);
    expect(cardboardRes.expected_minor).toBeNull();
    expect(cardboardRes.delta_minor).toBeNull();
    expect(cardboardRes.abstention_reason).toBe('MISSING_RATE_OR_UNIT');
  });

  it('does not falsely abstain as mid-period rate change when site and account rules both cover the full billing period with service_date=null', () => {
    const siteRule: ContractRule = {
      ...BASE_RULE,
      id: '22222222-0000-4000-8000-000000000001',
      site_id: SITE_ID,
      precedence_tier: 10,
      priority: 100,
      rule_id: 'SITE_PICKUP',
      rule_type: 'per_pickup',
      unit: 'USD/pickup',
      typed_rule: { unit_rate_minor: 3000 },
    };
    const accountRule: ContractRule = {
      ...BASE_RULE,
      id: '22222222-0000-4000-8000-000000000002',
      site_id: null,
      precedence_tier: 20,
      priority: 500,
      rule_id: 'ACCT_PICKUP',
      rule_type: 'per_pickup',
      unit: 'USD/pickup',
      typed_rule: { unit_rate_minor: 4000 },
    };

    const res = resolveEffectiveRuleWithPrecedence({
      service_date: null,
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      rule_type: 'per_pickup',
      site_id: SITE_ID,
      vendor_account_number: 'ACC-1',
      customer_class: 'commercial',
      contract_rules: [siteRule, accountRule],
      tariff_snapshots: [],
    });

    expect(res.abstained).toBe(false);
    expect(res.status).toBe('MATCHED');
    expect(res.winning_precedence_tier).toBe(10);
    expect(res.contract_rule?.id).toBe(siteRule.id);
  });
});
