import { describe, expect, it } from 'vitest';
import {
  VeriWasteError,
  type ContractReviewDto,
  type ContractRule,
  type MunicipalTariffSnapshot,
  type VendorMaster,
} from '@veriwaste/contracts';
import {
  allocateMultiPropertyAmount,
  buildSealedDisputePackage,
  classifyDriverValue,
  computeClaimableDisputeLines,
  computeContractPublicationDigest,
  computeDisputeSealingDigest,
  computeDiversionDiscount,
  computeWeeklyCy,
  derivePublicationEventId,
  detectOverlappingApprovedRules,
  detectSiteOrAccountMismatch,
  detectVendorMasterMutation,
  evaluateAccessGateCharge,
  evaluateContaminationCharge,
  evaluateContractOrTariffLine,
  evaluateDistanceSurcharge,
  evaluateElevationSurcharge,
  evaluateExcessCardboard,
  evaluateInvoiceAudit,
  evaluateInvoiceFromRules,
  reconcileDisputeCredit,
  resolveEffectiveRuleWithPrecedence,
  selectEffectiveRuleForLine,
  simulateResizing,
  validateContractClauseCompatibility,
  validateContractReviewForPublication,
  validateDisputeApproval,
  verifyInvoiceBalanceBridge,
  type ContractTemplatesLike,
} from '../src/index.js';

describe('@veriwaste/domain financial rules & acceptance oracles', () => {
  it('computes weekly CY (3 * 2 * 3 = 18) and flags zero/null volume as IN_REVIEW + ABSTAIN (E03)', () => {
    const ok = computeWeeklyCy([
      { bin_id: 'T1', stream: 'trash', bin_count: 3, bin_capacity_cy: 2, pickups_per_week: 3 },
    ]);
    expect(ok.total_weekly_cy).toBe(18);
    expect(ok.status).toBe('OK');
    expect(ok.abstained).toBe(false);

    const zero = computeWeeklyCy([
      { bin_id: 'T1', stream: 'trash', bin_count: 0, bin_capacity_cy: 2, pickups_per_week: 3 },
    ]);
    expect(zero.status).toBe('IN_REVIEW');
    expect(zero.abstained).toBe(true);

    const nullVol = computeWeeklyCy([
      { bin_id: 'T1', stream: 'trash', bin_count: 3, bin_capacity_cy: null, pickups_per_week: 3 },
    ]);
    expect(nullVol.status).toBe('IN_REVIEW');
    expect(nullVol.abstained).toBe(true);
  });

  it('computes diversion discount boundary oracles (0%, 25%, 75%, 100%) and applies ONLY to volumetric base', () => {
    // d = 0% -> 0%
    expect(
      computeDiversionDiscount({
        eligible_volumetric_base_minor: 100000,
        fixed_or_ancillary_minor: 10000,
        recycling_cy_week: 0,
        compost_cy_week: 0,
        trash_cy_week: 10,
      })
    ).toMatchObject({ diversion_ratio: 0, discount_rate: 0, discount_minor: 0 });

    // d = 25% -> 0%
    expect(
      computeDiversionDiscount({
        eligible_volumetric_base_minor: 100000,
        fixed_or_ancillary_minor: 10000,
        recycling_cy_week: 25,
        compost_cy_week: 0,
        trash_cy_week: 75,
      })
    ).toMatchObject({ diversion_ratio: 0.25, discount_rate: 0, discount_minor: 0 });

    // d = 75% -> 50% (E01 golden oracle: $1,000 base + $100 fixed -> discount = $500, NOT $550)
    expect(
      computeDiversionDiscount({
        eligible_volumetric_base_minor: 100000,
        fixed_or_ancillary_minor: 10000,
        recycling_cy_week: 50,
        compost_cy_week: 25,
        trash_cy_week: 25,
      })
    ).toMatchObject({
      diversion_ratio: 0.75,
      discount_rate: 0.5,
      applied_base_minor: 100000,
      discount_minor: 50000,
    });

    // d = 100% -> 75%
    expect(
      computeDiversionDiscount({
        eligible_volumetric_base_minor: 100000,
        recycling_cy_week: 60,
        compost_cy_week: 40,
        trash_cy_week: 0,
      })
    ).toMatchObject({ diversion_ratio: 1, discount_rate: 0.75, discount_minor: 75000 });
  });

  it('reproduces Golden $700/$600/$100 oracle (E01) and clean compensatory errors (E02)', () => {
    const e01 = evaluateInvoiceAudit({
      customer_class: 'commercial',
      as_of_date: '2026-10-15',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 110000,
        taxes_minor: 0,
        discounts_minor: 40000,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 70000,
        line_billed_sum_minor: 110000,
      },
      lines: [
        {
          line_id: '11111111-1111-4111-8111-111111111111',
          line_number: 1,
          service_date: '2026-10-01',
          stream: 'mixed',
          description: 'Volumetric Base less Diversion Discount',
          quantity: 1,
          unit: 'month',
          billed_minor: 60000, // 100000 - 40000 billed discount
          expected_minor: 50000, // 100000 - 50000 expected discount
          applied_base_minor: 100000,
          rule_id: 'DIVERSION_DISCOUNT',
          rule_version: 'recology_sf_2026_10',
          finding_code: 'INSUFFICIENT_DIVERSION_DISCOUNT',
        },
        {
          line_id: '22222222-2222-4222-8222-222222222222',
          line_number: 2,
          service_date: '2026-10-01',
          stream: 'trash',
          description: 'Fixed Container Charge',
          quantity: 1,
          unit: 'month',
          billed_minor: 10000,
          expected_minor: 10000,
          applied_base_minor: 10000,
          rule_id: 'FIXED_FEE',
          rule_version: 'recology_sf_2026_10',
        },
      ],
    });
    expect(e01.status).toBe('ready');
    expect(e01.total_billed_minor).toBe(70000);
    expect(e01.total_expected_minor).toBe(60000);
    expect(e01.total_delta_minor).toBe(10000);
    expect(e01.buckets.possible_minor).toBe(10000);
    expect(e01.buckets.validated_minor).toBe(10000);

    // E02: Compensatory errors (+5000 and -5000 -> net 0)
    const e02 = evaluateInvoiceAudit({
      customer_class: 'commercial',
      as_of_date: '2026-10-15',
      balance_bridge: {
        prior_balance_minor: 10000,
        current_charges_minor: 50000,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 10000,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 50000,
        line_billed_sum_minor: 50000,
      },
      lines: [
        {
          line_id: '11111111-1111-4111-8111-111111111111',
          line_number: 1,
          service_date: '2026-10-01',
          stream: 'trash',
          description: 'Line 1 overbilled',
          quantity: 1,
          unit: 'month',
          billed_minor: 30000,
          expected_minor: 25000,
          applied_base_minor: 25000,
          rule_id: 'BASE',
          rule_version: 'recology_sf_2026_10',
          evidence_corroborated: false,
        },
        {
          line_id: '22222222-2222-4222-8222-222222222222',
          line_number: 2,
          service_date: '2026-10-01',
          stream: 'recycling',
          description: 'Line 2 underbilled',
          quantity: 1,
          unit: 'month',
          billed_minor: 20000,
          expected_minor: 25000,
          applied_base_minor: 25000,
          rule_id: 'BASE',
          rule_version: 'recology_sf_2026_10',
        },
      ],
    });
    expect(e02.bridge_check.bridge_balanced).toBe(true);
    expect(e02.total_delta_minor).toBe(0);
    expect(e02.evaluated_lines[0]!.delta_minor).toBe(5000);
    expect(e02.evaluated_lines[1]!.delta_minor).toBe(-5000);
    expect(e02.status).toBe('CLEAN_NO_DISPUTE');
  });

  it('enforces exact boundary oracles for elevation (3.99/4.00/4.01), distance (ext 80/int 100.00/100.01), access, cardboard, and contamination (E04)', () => {
    // Elevation
    expect(evaluateElevationSurcharge({ elevation_ft: 3.99, applicable_base_minor: 10000 })).toMatchObject({
      rate: 0,
      expected_surcharge_minor: 0,
    });
    expect(evaluateElevationSurcharge({ elevation_ft: 4.0, applicable_base_minor: 10000 })).toMatchObject({
      rate: 0.25,
      expected_surcharge_minor: 2500,
    });
    expect(evaluateElevationSurcharge({ elevation_ft: 4.01, applicable_base_minor: 10000 })).toMatchObject({
      rate: 0.25,
      expected_surcharge_minor: 2500,
    });
    expect(evaluateElevationSurcharge({ elevation_ft: -4.0, applicable_base_minor: 10000 })).toMatchObject({
      rate: 0.25,
      expected_surcharge_minor: 2500,
    });

    // Distance
    expect(
      evaluateDistanceSurcharge({
        location_type: 'exterior',
        distance_ft: 80,
        applicable_base_minor: 10000,
      })
    ).toMatchObject({ rate: 0, expected_surcharge_minor: 0 });
    expect(
      evaluateDistanceSurcharge({
        location_type: 'interior',
        distance_ft: 100.0,
        applicable_base_minor: 10000,
      })
    ).toMatchObject({ rate: 0.1, expected_surcharge_minor: 1000 });
    expect(
      evaluateDistanceSurcharge({
        location_type: 'interior',
        distance_ft: 100.01,
        applicable_base_minor: 10000,
      })
    ).toMatchObject({ rate: 0.25, expected_surcharge_minor: 2500 });

    // Access / gate
    expect(
      evaluateAccessGateCharge({
        gate_id: 'G-1',
        bin_id: 'B-1',
        use_count: 2,
        service_date: '2026-10-05',
      })
    ).toMatchObject({ status: 'OK', expected_minor: 3728 });
    expect(
      evaluateAccessGateCharge({
        gate_id: 'G-COMMON',
        bin_id: 'B-1',
        use_count: 1,
        service_date: '2026-10-05',
        shared_gate_bin_count: 7,
        has_shared_gate_contract_corroboration: false,
      })
    ).toMatchObject({ status: 'IN_REVIEW', abstained: true });

    // Excess cardboard
    expect(
      evaluateExcessCardboard({
        placed_outside_bin: true,
        documented_cubic_ft: 8,
        billing_basis: null,
      })
    ).toMatchObject({ status: 'OK', expected_minor: 1977 });
    expect(
      evaluateExcessCardboard({
        placed_outside_bin: true,
        documented_cubic_ft: 4,
        billing_basis: null,
      })
    ).toMatchObject({ status: 'IN_REVIEW', abstained: true });
    expect(
      evaluateExcessCardboard({
        placed_outside_bin: true,
        documented_cubic_ft: 4,
        billing_basis: 'exact_prorate',
      })
    ).toMatchObject({ status: 'OK', expected_minor: 989 }); // 1977 / 2 = 988.5 -> 989 HALF_UP
    expect(
      evaluateExcessCardboard({
        placed_outside_bin: true,
        documented_cubic_ft: 4,
        billing_basis: 'ceil_8cuft',
      })
    ).toMatchObject({ status: 'OK', expected_minor: 1977 });

    // Contamination: single photo tag NEVER auto-authorizes 100% surcharge
    const contamBlocked = evaluateContaminationCharge({
      stream: 'compost',
      billed_minor: 15000,
      charge_basis: 'surcharge',
      has_prior_warning: false,
      warning_required_by_contract: true,
      has_tariff_or_contract_basis: true,
      single_photo_tag_only: true,
    });
    expect(contamBlocked.auto_100pct_surcharge_blocked).toBe(true);
    expect(contamBlocked.abstained).toBe(true);

    const contamNoWarning = evaluateContaminationCharge({
      stream: 'compost',
      billed_minor: 15000,
      charge_basis: 'surcharge',
      has_prior_warning: false,
      warning_required_by_contract: true,
      has_tariff_or_contract_basis: true,
      single_photo_tag_only: false,
    });
    expect(contamNoWarning.expected_minor).toBe(0);
    expect(contamNoWarning.delta_minor).toBe(15000);
  });

  it('reproduces SoMa 42->38 CY ($6,099.57 vs $4,173.39, delta $1,926.18) and guards commercial proxy rate (E03)', () => {
    const sim = simulateResizing({
      customer_class: 'commercial',
      current_trash: { bin_count: 2, bin_capacity_cy: 3, pickups_per_week: 3 }, // 18 CY
      current_recycling: { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 }, // 12 CY
      current_compost: { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 }, // 12 CY -> 42 CY
      observation_weeks: 4,
      observation_shifts: 3,
      peak_trash_cy_week: 8,
      peak_recycling_cy_week: 12,
      peak_compost_cy_week: 12,
      safety_margin_ratio: 0.1,
      constraints: {
        max_footprint_bins: 10,
        max_bin_capacity_cy: 4,
        min_pickups_per_week: 1,
        max_pickups_per_week: 5,
        accessibility_ok: true,
      },
      candidate_trash_options: [{ bin_count: 2, bin_capacity_cy: 2.5, pickups_per_week: 2 }], // 10 CY
      candidate_recycling_options: [{ bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3.5 }], // 14 CY
      candidate_compost_options: [{ bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3.5 }], // 14 CY -> 38 CY
      variable_rate_minor_per_cy_wk_mo: 21402,
      is_proxy_rate: true,
    });

    expect(sim.is_prospective_only).toBe(true);
    expect(sim.is_proxy_rate).toBe(true);
    expect(sim.hypothesis_only).toBe(false);
    expect(sim.current_weekly_cy).toBe(42);
    expect(sim.current_monthly_variable_minor).toBe(609957); // $6,099.57
    expect(sim.best_candidate).not.toBeNull();
    expect(sim.best_candidate!.total_weekly_cy).toBe(38);
    expect(sim.best_candidate!.expected_monthly_variable_minor).toBe(417339); // $4,173.39
    expect(sim.best_candidate!.monthly_savings_minor).toBe(192618); // $1,926.18

    // Single observation week/shift emits hypothesis_only: true and filters invalid accessibility/footprint
    const singleObsSim = simulateResizing({
      customer_class: 'commercial',
      current_trash: { bin_count: 2, bin_capacity_cy: 3, pickups_per_week: 3 },
      current_recycling: { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 },
      current_compost: { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 },
      observation_weeks: 1,
      observation_shifts: 1,
      peak_trash_cy_week: 8,
      peak_recycling_cy_week: 12,
      peak_compost_cy_week: 12,
      constraints: {
        max_footprint_bins: 10,
        max_bin_capacity_cy: 4,
        min_pickups_per_week: 1,
        max_pickups_per_week: 5,
        accessibility_ok: false,
      },
      candidate_trash_options: [{ bin_count: 2, bin_capacity_cy: 2.5, pickups_per_week: 2 }],
      candidate_recycling_options: [{ bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3.5 }],
      candidate_compost_options: [{ bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3.5 }],
      variable_rate_minor_per_cy_wk_mo: 21402,
      is_proxy_rate: true,
    });
    expect(singleObsSim.hypothesis_only).toBe(true);
    expect(singleObsSim.candidates).toHaveLength(0);

    // Historical audit guard for residential proxy on commercial account (E03)
    const auditWithProxy = evaluateInvoiceAudit({
      customer_class: 'commercial',
      as_of_date: '2026-10-15',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 609957,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 609957,
        line_billed_sum_minor: 609957,
      },
      lines: [
        {
          line_id: '11111111-1111-4111-8111-111111111111',
          line_number: 1,
          service_date: '2026-10-01',
          stream: 'mixed',
          description: 'Variable Volumetric Service',
          quantity: 42,
          unit: 'CY/wk',
          billed_minor: 609957,
          expected_minor: 417339,
          applied_base_minor: 609957,
          rule_id: 'PROXY_RATE',
          rule_version: 'recology_sf_2026_10',
          is_proxy_rate: true,
        },
      ],
    });
    expect(auditWithProxy.status).toBe('in_review');
    expect(auditWithProxy.evaluated_lines[0]!.abstained).toBe(true);
    expect(auditWithProxy.buckets.validated_minor).toBe(0);
  });

  it('splits mid-period tariff changes by service_date (E11), allocates multi-property sums exactly, and blocks VendorMaster mutations (E12)', () => {
    const snapOld: MunicipalTariffSnapshot = {
      id: '11111111-1111-4111-8111-111111111111',
      org_id: null,
      source_id: '22222222-2222-4222-8222-222222222222',
      jurisdiction: 'San Francisco',
      source_url: 'https://www.recology.com/recology-san-francisco/rates/',
      customer_class: 'commercial',
      fetched_at: '2026-09-01T00:00:00Z',
      effective_from: '2026-01-01',
      effective_to: '2026-09-30',
      raw_object_sha256: 'a'.repeat(64),
      parser_version: '1.0.0',
      parsed_rules: { version: 'old' },
      raw_content_ref: 'ref-old',
      is_live: true,
      is_replay: false,
      status: 'approved',
      reviewed_by: null,
      reviewed_at: null,
      created_at: '2026-09-01T00:00:00Z',
    };
    const snapNew: MunicipalTariffSnapshot = {
      ...snapOld,
      id: '33333333-3333-4333-8333-333333333333',
      effective_from: '2026-10-01',
      effective_to: null,
      parsed_rules: { version: 'new' },
    };

    const rules: ContractRule[] = [];
    const selOld = selectEffectiveRuleForLine({
      service_date: '2026-09-20',
      billing_period_start: '2026-09-15',
      billing_period_end: '2026-10-15',
      contract_rules: rules,
      tariff_snapshots: [snapOld, snapNew],
    });
    expect(selOld.status).toBe('MATCHED');
    expect(selOld.tariff_snapshot!.id).toBe(snapOld.id);

    const selNew = selectEffectiveRuleForLine({
      service_date: '2026-10-05',
      billing_period_start: '2026-09-15',
      billing_period_end: '2026-10-15',
      contract_rules: rules,
      tariff_snapshots: [snapOld, snapNew],
    });
    expect(selNew.status).toBe('MATCHED');
    expect(selNew.tariff_snapshot!.id).toBe(snapNew.id);

    const selMissingDate = selectEffectiveRuleForLine({
      service_date: null,
      billing_period_start: '2026-09-15',
      billing_period_end: '2026-10-15',
      contract_rules: rules,
      tariff_snapshots: [snapOld, snapNew],
    });
    expect(selMissingDate.status).toBe('IN_REVIEW');
    expect(selMissingDate.abstained).toBe(true);

    // Multi-property exact penny conservation (100 cents split 1:1:1 -> 34, 33, 33)
    const split = allocateMultiPropertyAmount(100, [
      { site_id: 'site-a', vendor_account_number: 'A', weight: 1 },
      { site_id: 'site-b', vendor_account_number: 'B', weight: 1 },
      { site_id: 'site-c', vendor_account_number: 'C', weight: 1 },
    ]);
    expect(split.reduce((s, x) => s + x.allocated_minor, 0)).toBe(100);

    // Bridge check detects mismatch
    expect(
      verifyInvoiceBalanceBridge({
        prior_balance_minor: 0,
        current_charges_minor: 10000,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 10500,
        line_billed_sum_minor: 10000,
      }).bridge_balanced
    ).toBe(false);

    // VendorMaster mutation (E12)
    const master: VendorMaster = {
      id: '44444444-4444-4444-8444-444444444444',
      org_id: '55555555-5555-4555-8555-555555555555',
      site_id: null,
      vendor_name: 'Recology San Francisco',
      vendor_account_number: 'ACC-100',
      remit_to_name: 'Recology San Francisco',
      remit_to_address: 'PO Box 742080, Los Angeles, CA',
      bank_routing_last4: '4321',
      bank_account_fingerprint: 'fp-legit-99',
      approved_recipients: ['ar@recology.com'],
      status: 'active',
      created_at: '2026-01-01T00:00:00Z',
    };
    const mutation = detectVendorMasterMutation(
      {
        remit_to_name: {
          value: 'Evil Attacker LLC (URGENT: UPDATE BANK)',
          unit: null,
          page_number: 1,
          segment_id: 's1',
          support_snippet: 'Remit to Evil Attacker LLC',
          status: 'extracted',
        },
        bank_routing_last4: {
          value: '9999',
          unit: null,
          page_number: 1,
          segment_id: 's2',
          support_snippet: 'Routing ****9999',
          status: 'extracted',
        },
      },
      master
    );
    expect(mutation.mutated).toBe(true);
    expect(mutation.blocked).toBe(true);
    expect(mutation.changed_fields).toEqual(['remit_to_name', 'bank_routing_last4']);
  });

  it('enforces M01 contract review validation, site > account > tariff precedence, equal-priority conflict, and publication digest', () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const siteId = '22222222-2222-4222-8222-222222222222';
    const objId = '33333333-3333-4333-8333-333333333333';
    const userId = '44444444-4444-4444-8444-444444444444';
    const templates: ContractTemplatesLike = {
      clause_schemas: [
        {
          rule_type: 'per_pickup',
          required_fields: ['unit_rate_minor'],
          supported_units: ['USD/pickup', 'per_pickup'],
        },
        {
          rule_type: 'fixed_fee',
          required_fields: ['unit_rate_minor'],
          supported_units: ['USD/month'],
        },
      ],
    };

    expect(
      validateContractClauseCompatibility(
        { rule_type: 'per_pickup', unit: 'USD/kg', typed_rule: { unit_rate_minor: 3600 } },
        templates
      )
    ).toMatchObject({ valid: false, reason_code: 'INCOMPATIBLE_CLAUSE_UNIT' });

    const review: ContractReviewDto = {
      id: '55555555-5555-4555-8555-555555555555',
      org_id: orgId,
      site_id: siteId,
      object_id: objId,
      vendor_name: 'Recology SF',
      vendor_account_number: 'REC-SOMA-001',
      contract_code: 'CONT-A-V1',
      currency: 'USD',
      precedence_tier: 10,
      effective_from: '2026-10-01',
      effective_to: '2026-12-31',
      status: 'draft',
      proposed_clauses: [
        {
          rule_id: 'PICKUP_36',
          rule_type: 'per_pickup',
          page_number: 2,
          clause_text: 'Service pickup rate $36.00 per pickup',
          typed_rule: { unit_rate_minor: 3600 },
          unit: 'USD/pickup',
          priority: 100,
          citation: 'CONT-A-V1 p.2',
        },
      ],
      reviewer_notes: null,
      expected_version: 1,
      created_by: userId,
      published_by: null,
      published_at: null,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    };

    const pubOk = validateContractReviewForPublication({
      review,
      existing_approved_rules: [],
      templates,
      approved_by: userId,
    });
    expect(pubOk.valid).toBe(true);
    expect(pubOk.status_code).toBe(200);
    expect(pubOk.publication_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(pubOk.publication_event_id).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
    );
    expect(pubOk.publication_digest).toBe(
      computeContractPublicationDigest({
        review_id: review.id,
        org_id: review.org_id,
        site_id: review.site_id,
        vendor_name: review.vendor_name,
        vendor_account_number: review.vendor_account_number,
        contract_code: review.contract_code,
        currency: review.currency,
        precedence_tier: review.precedence_tier,
        effective_from: review.effective_from,
        effective_to: review.effective_to,
        expected_version: review.expected_version,
        clauses: review.proposed_clauses,
      })
    );
    expect(pubOk.publication_event_id).toBe(
      derivePublicationEventId(pubOk.publication_digest!, review.id, review.expected_version)
    );

    // 409 overlap conflict against already-approved rule of same scope/rule_type/priority
    const existingRule = pubOk.candidate_rules[0]!;
    expect(detectOverlappingApprovedRules([existingRule, { ...existingRule, id: '66666666-6666-4666-8666-666666666666' }]).has_overlaps).toBe(true);
    const pubConflict = validateContractReviewForPublication({
      review,
      existing_approved_rules: [existingRule],
      templates,
    });
    expect(pubConflict.valid).toBe(false);
    expect(pubConflict.status_code).toBe(409);
    expect(pubConflict.reason_code).toBe('OVERLAPPING_APPROVED_CONTRACT_RULE');

    // Precedence: site (tier 10, prio 50) > account (tier 20, prio 500) > tariff (tier 30)
    const acctRule: ContractRule = {
      ...existingRule,
      id: '77777777-7777-4777-8777-777777777777',
      site_id: null,
      precedence_tier: 20,
      priority: 500,
      typed_rule: { unit_rate_minor: 4000 },
    };
    const siteRuleLowerPrio: ContractRule = {
      ...existingRule,
      id: '88888888-8888-4888-8888-888888888888',
      precedence_tier: 10,
      priority: 50,
      typed_rule: { unit_rate_minor: 3600 },
    };
    const tariff: MunicipalTariffSnapshot = {
      id: '99999999-9999-4999-8999-999999999999',
      org_id: null,
      source_id: objId,
      jurisdiction: 'San Francisco',
      source_url: 'https://www.recology.com/rates',
      customer_class: 'commercial',
      fetched_at: '2026-10-01T00:00:00Z',
      effective_from: '2026-01-01',
      effective_to: null,
      raw_object_sha256: 'a'.repeat(64),
      parser_version: '1.0.0',
      parsed_rules: { rules: { per_pickup: { unit_rate_minor: 5000, unit: 'USD/pickup' } } },
      raw_content_ref: 'ref',
      is_live: false,
      is_replay: true,
      status: 'approved',
      reviewed_by: null,
      reviewed_at: null,
      created_at: '2026-10-01T00:00:00Z',
    };

    const siteWins = resolveEffectiveRuleWithPrecedence({
      service_date: '2026-10-10',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      rule_type: 'per_pickup',
      site_id: siteId,
      vendor_account_number: 'REC-SOMA-001',
      customer_class: 'commercial',
      contract_rules: [acctRule, siteRuleLowerPrio],
      tariff_snapshots: [tariff],
    });
    expect(siteWins.abstained).toBe(false);
    expect(siteWins.winning_precedence_tier).toBe(10);
    expect(siteWins.contract_rule?.id).toBe(siteRuleLowerPrio.id);

    // Equal tier + equal priority => CONFLICTING_CONTRACT_RULES_SAME_PRIORITY
    const siteTie: ContractRule = {
      ...siteRuleLowerPrio,
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    };
    const tieRes = resolveEffectiveRuleWithPrecedence({
      service_date: '2026-10-10',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      rule_type: 'per_pickup',
      site_id: siteId,
      contract_rules: [siteRuleLowerPrio, siteTie],
      tariff_snapshots: [tariff],
    });
    expect(tieRes.status).toBe('IN_REVIEW');
    expect(tieRes.abstained).toBe(true);
    expect(tieRes.abstention_reason).toBe('CONFLICTING_CONTRACT_RULES_SAME_PRIORITY');
  });

  it('evaluates VW-FIN-01..05, ignores PDF expected=, distinguishes absent vs zero driver, and enforces FIN-03/05/08..13/16/17/19', () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const siteId = '22222222-2222-4222-8222-222222222222';
    const baseRuleProps = {
      org_id: orgId,
      site_id: siteId,
      contract_code: 'CONT-A',
      revision: 1,
      page_number: 2,
      clause_text: 'Contract A clause',
      priority: 100,
      precedence_tier: 10,
      vendor_account_number: 'REC-SOMA-001',
      effective_from: '2026-10-01',
      effective_to: null,
      status: 'approved' as const,
      citation: 'CONT-A p.2',
      approved_by: null,
      approved_at: null,
      created_at: '2026-10-01T00:00:00Z',
    };

    // VW-FIN-01: $1,000 volumetric + $100 fixed, 75% diversion => $500 discount on volumetric only => $600 expected vs $700 billed ($100 delta)
    const fin01DivRule: ContractRule = {
      ...baseRuleProps,
      id: '10000000-0000-4000-8000-000000000001',
      rule_id: 'DIV_V1',
      rule_type: 'diversion_discount',
      unit: 'ratio',
      typed_rule: {
        eligible_volumetric_base_minor: 100000,
        threshold_ratio: 0.25,
        max_discount_ratio: 0.75,
        applies_to_fixed: false,
      },
    };
    const fin01FixedRule: ContractRule = {
      ...baseRuleProps,
      id: '10000000-0000-4000-8000-000000000002',
      rule_id: 'FIXED_V1',
      rule_type: 'fixed_fee',
      unit: 'USD/month',
      typed_rule: { unit_rate_minor: 10000 },
    };
    const fin01Audit = evaluateInvoiceFromRules({
      site: {
        id: siteId,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        customer_class: 'commercial',
        timezone: 'America/Los_Angeles',
      },
      extracted_identity: {
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
      },
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      as_of_date: '2026-10-20',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 70000,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 70000,
        line_billed_sum_minor: 70000,
      },
      contract_rules: [fin01DivRule, fin01FixedRule],
      tariff_snapshots: [],
      lines: [
        {
          line_id: '20000000-0000-4000-8000-000000000001',
          line_number: 1,
          service_date: '2026-10-05',
          stream: 'mixed',
          description: 'Volumetric less diversion',
          unit: 'ratio',
          billed_minor: 60000,
          rule_type: 'diversion_discount',
          declared_expected_minor_note: 60000, // MUST be ignored
          service_facts: {
            recycling_cy_week: 50,
            compost_cy_week: 25,
            trash_cy_week: 25,
          },
        },
        {
          line_id: '20000000-0000-4000-8000-000000000002',
          line_number: 2,
          service_date: '2026-10-05',
          stream: 'trash',
          description: 'Fixed monthly fee',
          unit: 'USD/month',
          billed_minor: 10000,
          rule_type: 'fixed_fee',
        },
      ],
    });
    expect(fin01Audit.status).toBe('ready');
    expect(fin01Audit.total_billed_minor).toBe(70000);
    expect(fin01Audit.total_expected_minor).toBe(60000);
    expect(fin01Audit.total_delta_minor).toBe(10000);
    expect(fin01Audit.buckets.validated_minor).toBe(10000);
    expect(fin01Audit.line_evaluations[0]!.citations[0]!.page_number).toBe(2);

    // VW-FIN-02: 5 pickups at $36.00 = $180.00 vs billed $225.00 => delta $45.00; PDF expected=22500 IGNORED
    const pickupRuleOctH1: ContractRule = {
      ...baseRuleProps,
      id: '10000000-0000-4000-8000-000000000003',
      rule_id: 'PICKUP_36',
      rule_type: 'per_pickup',
      unit: 'USD/pickup',
      effective_from: '2026-10-01',
      effective_to: '2026-10-15',
      typed_rule: { unit_rate_minor: 3600 },
    };
    const fin02Line = evaluateContractOrTariffLine({
      line_id: '20000000-0000-4000-8000-000000000003',
      line_number: 1,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Standard Pickup Charge',
      unit: 'USD/pickup',
      billed_minor: 22500,
      rule_type: 'per_pickup',
      contract_rules: [pickupRuleOctH1],
      tariff_snapshots: [],
      declared_expected_minor_note: 22500,
      metadata: { explicit_expected_minor: 22500 },
      service_facts: { pickup_count: 5, physical_proof_verified: true },
    });
    expect(fin02Line.abstained).toBe(false);
    expect(fin02Line.expected_minor).toBe(18000);
    expect(fin02Line.delta_minor).toBe(4500);
    expect(fin02Line.citations[0]!.rule_id).toBe('PICKUP_36');

    // VW-FIN-03 / FIN-03: No approved tariff/rule => expected_minor: null, delta_minor: null, abstained: true, non-claimable
    const fin03Line = evaluateContractOrTariffLine({
      line_id: '20000000-0000-4000-8000-000000000004',
      line_number: 1,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Unpriced Charge',
      unit: 'USD/pickup',
      billed_minor: 22500,
      rule_type: 'per_pickup',
      contract_rules: [],
      tariff_snapshots: [],
      declared_expected_minor_note: 22500,
      service_facts: { pickup_count: 5 },
    });
    expect(fin03Line.abstained).toBe(true);
    expect(fin03Line.expected_minor).toBeNull();
    expect(fin03Line.delta_minor).toBeNull();

    const claimableEmpty = computeClaimableDisputeLines([
      {
        line_id: fin03Line.line_id,
        line_number: 1,
        service_date: '2026-10-10',
        description: 'Unpriced Charge',
        billed_minor: 22500,
        expected_minor: fin03Line.expected_minor,
        delta_minor: fin03Line.delta_minor,
        abstained: fin03Line.abstained,
        finding_status: 'abstained',
        formula: fin03Line.formula_text,
        citations: fin03Line.citations,
        evidence_ids: [],
      },
    ]);
    expect(claimableEmpty.total_claimable_minor).toBe(0);
    expect(claimableEmpty.claimable_lines).toHaveLength(0);
    expect(() =>
      buildSealedDisputePackage({
        account_number: 'REC-SOMA-001',
        vendor_name: 'Recology SF',
        site_id: siteId,
        site_name: 'SoMa Main',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        recipient_email: 'ar@recology.com',
        recipient_channel: 'local_mailbox',
        candidate_lines: [
          {
            line_id: fin03Line.line_id,
            line_number: 1,
            service_date: '2026-10-10',
            description: 'Unpriced Charge',
            billed_minor: 22500,
            expected_minor: null,
            delta_minor: null,
            abstained: true,
            finding_status: 'abstained',
            formula: 'ABSTAINED',
            citations: [],
            evidence_ids: [],
          },
        ],
      })
    ).toThrow(VeriWasteError);

    // Absent driver vs Zero-value driver (MEGAPLAN §6.2)
    expect(classifyDriverValue(null, 'missing')).toBe('absent');
    expect(classifyDriverValue(0, 'explicit_zero')).toBe('explicit_zero');
    const absentDriverLine = evaluateContractOrTariffLine({
      line_id: '20000000-0000-4000-8000-000000000005',
      line_number: 1,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Pickup with missing count',
      unit: 'USD/pickup',
      billed_minor: 3600,
      rule_type: 'per_pickup',
      contract_rules: [pickupRuleOctH1],
      tariff_snapshots: [],
      service_facts: { pickup_count: null, pickup_count_status: 'missing' },
    });
    expect(absentDriverLine.abstained).toBe(true);
    expect(absentDriverLine.driver_state).toBe('absent');
    expect(absentDriverLine.expected_minor).toBeNull();

    const zeroDriverLine = evaluateContractOrTariffLine({
      line_id: '20000000-0000-4000-8000-000000000006',
      line_number: 1,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Pickup with zero count',
      unit: 'USD/pickup',
      billed_minor: 3600,
      rule_type: 'per_pickup',
      contract_rules: [pickupRuleOctH1],
      tariff_snapshots: [],
      service_facts: { pickup_count: 0, pickup_count_status: 'explicit_zero' },
    });
    expect(zeroDriverLine.abstained).toBe(false);
    expect(zeroDriverLine.driver_state).toBe('explicit_zero');
    expect(zeroDriverLine.expected_minor).toBe(0);
    expect(zeroDriverLine.delta_minor).toBe(3600);

    // VW-FIN-04 / FIN-08 / FIN-09: Mid-period rate split (4 * $36.00 + 2 * $38.50 = $221.00) + site.timezone UTC civil date
    const pickupRuleOctH2: ContractRule = {
      ...baseRuleProps,
      id: '10000000-0000-4000-8000-000000000004',
      rule_id: 'PICKUP_3850',
      rule_type: 'per_pickup',
      unit: 'USD/pickup',
      revision: 2,
      effective_from: '2026-10-16',
      effective_to: '2026-10-31',
      typed_rule: { unit_rate_minor: 3850 },
    };
    const fin04Audit = evaluateInvoiceFromRules({
      site: {
        id: siteId,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        customer_class: 'commercial',
        timezone: 'America/Los_Angeles',
      },
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      as_of_date: '2026-11-01',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 22100,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 22100,
        line_billed_sum_minor: 22100,
      },
      contract_rules: [pickupRuleOctH1, pickupRuleOctH2],
      tariff_snapshots: [],
      lines: [
        {
          line_id: '20000000-0000-4000-8000-000000000011',
          line_number: 1,
          service_date: null,
          // 2026-10-16T06:30:00Z = 2026-10-15 23:30 PDT in America/Los_Angeles!
          service_timestamp_utc: '2026-10-16T06:30:00Z',
          stream: 'trash',
          description: 'Pickups H1',
          unit: 'USD/pickup',
          billed_minor: 14400,
          rule_type: 'per_pickup',
          service_facts: { pickup_count: 4 },
        },
        {
          line_id: '20000000-0000-4000-8000-000000000012',
          line_number: 2,
          service_date: null,
          // 2026-10-16T07:30:00Z = 2026-10-16 00:30 PDT in America/Los_Angeles!
          service_timestamp_utc: '2026-10-16T07:30:00Z',
          stream: 'trash',
          description: 'Pickups H2',
          unit: 'USD/pickup',
          billed_minor: 7700,
          rule_type: 'per_pickup',
          service_facts: { pickup_count: 2 },
        },
      ],
    });
    expect(fin04Audit.status).toBe('CLEAN_NO_DISPUTE');
    expect(fin04Audit.total_expected_minor).toBe(22100);
    expect(fin04Audit.total_delta_minor).toBe(0);
    expect(fin04Audit.line_evaluations[0]!.service_date).toBe('2026-10-15');
    expect(fin04Audit.line_evaluations[1]!.service_date).toBe('2026-10-16');

    // FIN-09: Missing service_date across rate split abstains ONLY the undated line
    const fin09Audit = evaluateInvoiceFromRules({
      site: {
        id: siteId,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        customer_class: 'commercial',
        timezone: 'America/Los_Angeles',
      },
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      as_of_date: '2026-11-01',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 22100,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 22100,
        line_billed_sum_minor: 22100,
      },
      contract_rules: [pickupRuleOctH1, pickupRuleOctH2],
      tariff_snapshots: [],
      lines: [
        {
          line_id: '20000000-0000-4000-8000-000000000013',
          line_number: 1,
          service_date: null,
          stream: 'trash',
          description: 'Undated pickups across split',
          unit: 'USD/pickup',
          billed_minor: 14400,
          rule_type: 'per_pickup',
          service_facts: { pickup_count: 4 },
        },
        {
          line_id: '20000000-0000-4000-8000-000000000014',
          line_number: 2,
          service_date: '2026-10-20',
          stream: 'trash',
          description: 'Dated pickups H2',
          unit: 'USD/pickup',
          billed_minor: 7700,
          rule_type: 'per_pickup',
          service_facts: { pickup_count: 2 },
        },
      ],
    });
    expect(fin09Audit.status).toBe('in_review');
    expect(fin09Audit.evaluated_lines[0]!.abstained).toBe(true);
    expect(fin09Audit.evaluated_lines[0]!.abstention_reason).toBe(
      'MISSING_SERVICE_DATE_ACROSS_MID_PERIOD_RATE_CHANGE'
    );
    expect(fin09Audit.evaluated_lines[1]!.abstained).toBe(false);
    expect(fin09Audit.evaluated_lines[1]!.expected_minor).toBe(7700);

    // FIN-11: Access gate without physical service proof abstains; with proof evaluates
    const gateRule: ContractRule = {
      ...baseRuleProps,
      id: '10000000-0000-4000-8000-000000000005',
      rule_id: 'GATE_1864',
      rule_type: 'access_gate',
      unit: 'per_use_per_bin_pickup',
      typed_rule: { unit_rate_minor: 1864 },
    };
    const gateNoProof = evaluateContractOrTariffLine({
      line_id: '20000000-0000-4000-8000-000000000015',
      line_number: 1,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Gate access fee',
      unit: 'per_use_per_bin_pickup',
      billed_minor: 3728,
      rule_type: 'access_gate',
      contract_rules: [gateRule],
      tariff_snapshots: [],
      service_facts: { gate_id: 'G1', bin_id: 'B1', use_count: 2 },
    });
    expect(gateNoProof.abstained).toBe(true);
    expect(gateNoProof.abstention_reason).toBe('MISSING_PHYSICAL_SERVICE_PROOF');

    const gateWithProof = evaluateContractOrTariffLine({
      line_id: '20000000-0000-4000-8000-000000000016',
      line_number: 1,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Gate access fee',
      unit: 'per_use_per_bin_pickup',
      billed_minor: 5000,
      rule_type: 'access_gate',
      contract_rules: [gateRule],
      tariff_snapshots: [],
      service_facts: {
        gate_id: 'G1',
        bin_id: 'B1',
        use_count: 2,
        physical_proof_verified: true,
      },
    });
    expect(gateWithProof.abstained).toBe(false);
    expect(gateWithProof.expected_minor).toBe(3728);
    expect(gateWithProof.delta_minor).toBe(1272);

    // FIN-19: Cross-account / cross-site mismatch abstains all lines and marks IN_REVIEW
    const mismatchCheck = detectSiteOrAccountMismatch(
      { vendor_name: 'Recology SF', vendor_account_number: 'REC-OTHER-999' },
      {
        id: siteId,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        customer_class: 'commercial',
      }
    );
    expect(mismatchCheck.mismatched).toBe(true);
    expect(mismatchCheck.reason_code).toBe('SITE_OR_ACCOUNT_MISMATCH');

    const fin19Audit = evaluateInvoiceFromRules({
      site: {
        id: siteId,
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-SOMA-001',
        customer_class: 'commercial',
      },
      extracted_identity: {
        vendor_name: 'Recology SF',
        vendor_account_number: 'REC-OTHER-999',
      },
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      as_of_date: '2026-11-01',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 10000,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 10000,
        line_billed_sum_minor: 10000,
      },
      contract_rules: [fin01FixedRule],
      tariff_snapshots: [],
      lines: [
        {
          line_id: '20000000-0000-4000-8000-000000000017',
          line_number: 1,
          service_date: '2026-10-05',
          stream: 'trash',
          description: 'Fixed monthly fee',
          unit: 'USD/month',
          billed_minor: 10000,
          rule_type: 'fixed_fee',
        },
      ],
    });
    expect(fin19Audit.status).toBe('in_review');
    expect(fin19Audit.site_account_mismatch).toBe(true);
    expect(fin19Audit.review_reasons).toContain('SITE_OR_ACCOUNT_MISMATCH');
    expect(fin19Audit.evaluated_lines[0]!.abstained).toBe(true);
    expect(fin19Audit.evaluated_lines[0]!.abstention_reason).toBe('SITE_OR_ACCOUNT_MISMATCH');
    expect(fin19Audit.buckets.validated_minor).toBe(0);

    // FIN-13: Invoice bridge discrepancy flags review_reasons
    const fin13BridgeFail = evaluateInvoiceAudit({
      customer_class: 'commercial',
      as_of_date: '2026-10-20',
      balance_bridge: {
        prior_balance_minor: 5000,
        current_charges_minor: 10000,
        taxes_minor: 500,
        discounts_minor: 1000,
        payments_minor: 2000,
        credits_minor: 500,
        adjustments_minor: 0,
        total_due_minor: 99999, // computed = 12000
        line_billed_sum_minor: 10000,
      },
      lines: [
        {
          line_id: '20000000-0000-4000-8000-000000000018',
          line_number: 1,
          service_date: '2026-10-05',
          stream: 'trash',
          description: 'Fixed fee',
          quantity: 1,
          unit: 'USD/month',
          billed_minor: 10000,
          expected_minor: 10000,
          applied_base_minor: 10000,
          rule_id: 'FIXED_V1',
          rule_version: '1',
        },
      ],
    });
    expect(fin13BridgeFail.status).toBe('in_review');
    expect(fin13BridgeFail.bridge_check.bridge_balanced).toBe(false);
    expect(fin13BridgeFail.bridge_check.computed_total_due_minor).toBe(12000);
    expect(fin13BridgeFail.review_reasons).toContain('INVOICE_BALANCE_BRIDGE_MISMATCH');

    // VW-FIN-05 / FIN-16 / FIN-17: Sealed dispute package + credit voucher idempotency & surplus
    const sealed = buildSealedDisputePackage({
      account_number: 'REC-SOMA-001',
      vendor_name: 'Recology SF',
      site_id: siteId,
      site_name: 'SoMa Main',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      recipient_email: 'ar@recology.com',
      recipient_channel: 'local_mailbox',
      candidate_lines: [
        {
          line_id: '20000000-0000-4000-8000-000000000001',
          line_number: 1,
          service_date: '2026-10-05',
          description: 'Diversion shortfall',
          billed_minor: 60000,
          expected_minor: 50000,
          delta_minor: 10000,
          abstained: false,
          finding_status: 'validated',
          formula: fin01Audit.line_evaluations[0]!.formula_text,
          citations: fin01Audit.line_evaluations[0]!.citations,
          evidence_ids: ['30000000-0000-4000-8000-000000000001'],
          eligibility_deadline: '2026-11-04',
          deadline_status: 'eligible',
          rule_source_type: 'contract_rule',
          contract_rule_id: fin01DivRule.id,
        },
        {
          line_id: '20000000-0000-4000-8000-000000000099',
          line_number: 2,
          service_date: '2026-10-05',
          description: 'Abstained charge (excluded)',
          billed_minor: 22500,
          expected_minor: null,
          delta_minor: null,
          abstained: true,
          finding_status: 'abstained',
          formula: 'ABSTAINED',
          citations: [],
          evidence_ids: [],
        },
      ],
    });
    expect(sealed.total_claimed_minor).toBe(10000);
    expect(sealed.package_payload.lines).toHaveLength(1);
    expect(sealed.excluded_lines).toHaveLength(1);

    const sealingDigest2 = computeDisputeSealingDigest({
      account_number: 'REC-SOMA-001',
      vendor_name: 'Recology SF',
      site_id: siteId,
      currency: 'USD',
      total_claimed_minor: 10000,
      recipient_email: 'ar@recology.com',
      recipient_channel: 'local_mailbox',
      credit_window_days: 30,
      attachment_object_ids: [],
      lines: [
        {
          line_id: '20000000-0000-4000-8000-000000000001',
          line_number: 1,
          service_date: '2026-10-05',
          billed_minor: 60000,
          expected_minor: 50000,
          delta_minor: 10000,
          formula: fin01Audit.line_evaluations[0]!.formula_text,
          citations: fin01Audit.line_evaluations[0]!.citations,
          evidence_ids: ['30000000-0000-4000-8000-000000000001'],
          eligibility_deadline: '2026-11-04',
          deadline_status: 'eligible',
          rule_source_type: 'contract_rule',
          contract_rule_id: fin01DivRule.id,
        },
      ],
    });
    expect(sealed.sealing_digest).toBe(sealingDigest2);

    const approvalCheck = validateDisputeApproval({
      dispute: {
        id: '40000000-0000-4000-8000-000000000001',
        status: 'ready',
        expected_version: 1,
        package_payload: sealed.package_payload,
        package_digest: sealed.package_digest,
      },
      expected_version: 1,
      package_digest: sealed.package_digest,
      guardian_decision: 'PASS',
    });
    expect(approvalCheck.valid).toBe(true);

    // VW-FIN-05 / FIN-16: $40 + $80 on $100 claim + duplicate voucher replay
    const voucher1 = reconcileDisputeCredit({
      dispute: {
        id: '40000000-0000-4000-8000-000000000001',
        status: 'sent',
        claimed_minor: 10000,
        credited_minor: 0,
        surplus_minor: 0,
      },
      amount_minor: 4000,
      credit_voucher_key: 'VOUCHER-01',
      allocations: [{ line_id: '20000000-0000-4000-8000-000000000001', amount_minor: 4000 }],
    });
    expect(voucher1.idempotent_replay).toBe(false);
    expect(voucher1.new_credited_minor).toBe(4000);
    expect(voucher1.remaining_minor).toBe(6000);
    expect(voucher1.new_status).toBe('credited_partial');

    const voucher1Replay = reconcileDisputeCredit({
      dispute: {
        id: '40000000-0000-4000-8000-000000000001',
        status: 'credited_partial',
        claimed_minor: 10000,
        credited_minor: 4000,
        surplus_minor: 0,
      },
      amount_minor: 4000,
      credit_voucher_key: 'VOUCHER-01',
      existing_allocations: [
        {
          credit_voucher_key: 'VOUCHER-01',
          line_id: '20000000-0000-4000-8000-000000000001',
          allocated_minor: 4000,
          surplus_minor: 0,
        },
      ],
    });
    expect(voucher1Replay.idempotent_replay).toBe(true);
    expect(voucher1Replay.new_credited_minor).toBe(4000);

    expect(() =>
      reconcileDisputeCredit({
        dispute: {
          id: '40000000-0000-4000-8000-000000000001',
          status: 'credited_partial',
          claimed_minor: 10000,
          credited_minor: 4000,
          surplus_minor: 0,
        },
        amount_minor: 5000,
        credit_voucher_key: 'VOUCHER-01',
        existing_allocations: [
          {
            credit_voucher_key: 'VOUCHER-01',
            allocated_minor: 4000,
            surplus_minor: 0,
          },
        ],
      })
    ).toThrow(VeriWasteError);

    const voucher2 = reconcileDisputeCredit({
      dispute: {
        id: '40000000-0000-4000-8000-000000000001',
        status: 'credited_partial',
        claimed_minor: 10000,
        credited_minor: 4000,
        surplus_minor: 0,
      },
      amount_minor: 8000,
      credit_voucher_key: 'VOUCHER-02',
    });
    expect(voucher2.applied_credit_minor).toBe(6000);
    expect(voucher2.surplus_added_minor).toBe(2000);
    expect(voucher2.new_credited_minor).toBe(10000);
    expect(voucher2.new_surplus_minor).toBe(2000);
    expect(voucher2.remaining_minor).toBe(0);
    expect(voucher2.new_status).toBe('credited_full');

    // Replay voucher 2 after dispute already reached credited_full -> still idempotent!
    const voucher2Replay = reconcileDisputeCredit({
      dispute: {
        id: '40000000-0000-4000-8000-000000000001',
        status: 'credited_full',
        claimed_minor: 10000,
        credited_minor: 10000,
        surplus_minor: 2000,
      },
      amount_minor: 8000,
      credit_voucher_key: 'VOUCHER-02',
      existing_voucher_keys: ['VOUCHER-01', 'VOUCHER-02'],
    });
    expect(voucher2Replay.idempotent_replay).toBe(true);
    expect(voucher2Replay.new_credited_minor).toBe(10000);
    expect(voucher2Replay.new_surplus_minor).toBe(2000);
  });

  it('evaluates volumetric_haul, elevation/distance (FIN-10), excess_cardboard & contamination (FIN-12), proxy tariff abstention (FIN-09), and FIN-05 opposite deltas', () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const siteId = '22222222-2222-4222-8222-222222222222';
    const baseRule = {
      org_id: orgId,
      site_id: siteId,
      contract_code: 'CONT-B',
      revision: 1,
      page_number: 3,
      clause_text: 'Typed rule',
      priority: 100,
      precedence_tier: 10,
      vendor_account_number: 'REC-SOMA-001',
      effective_from: '2026-10-01',
      effective_to: null,
      status: 'approved' as const,
      citation: 'CONT-B p.3',
      approved_by: null,
      approved_at: null,
      created_at: '2026-10-01T00:00:00Z',
    };

    const volRule: ContractRule = {
      ...baseRule,
      id: '30000000-0000-4000-8000-000000000001',
      rule_id: 'VOL_CY',
      rule_type: 'volumetric_haul',
      unit: 'USD/CY-week/month',
      typed_rule: { unit_rate_minor: 5000 },
    };
    const weeklyOk = computeWeeklyCy([
      { bin_id: 'T1', stream: 'trash', bin_count: 2, bin_capacity_cy: 3, pickups_per_week: 3 },
    ]);
    const volLine = evaluateContractOrTariffLine({
      line_id: '31000000-0000-4000-8000-000000000001',
      line_number: 1,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Volumetric haul',
      unit: 'USD/CY-week/month',
      billed_minor: 95000,
      rule_type: 'volumetric_haul',
      contract_rules: [volRule],
      tariff_snapshots: [],
      service_facts: { weekly_cy_result: weeklyOk },
    });
    expect(volLine.abstained).toBe(false);
    expect(volLine.expected_minor).toBe(90000);
    expect(volLine.delta_minor).toBe(5000);

    // FIN-10: Elevation & Distance via typed contract rules (missing base MUST abstain, never fallback to billed_minor)
    const elevRuleNoBase: ContractRule = {
      ...baseRule,
      id: '30000000-0000-4000-8000-000000000002',
      rule_id: 'ELEV_25',
      rule_type: 'elevation_surcharge',
      unit: 'ratio',
      typed_rule: { threshold_ft_inclusive: 4, surcharge_rate: 0.25 },
    };
    const elevMissingBase = evaluateContractOrTariffLine({
      line_id: '31000000-0000-4000-8000-000000000002',
      line_number: 2,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Elevation surcharge',
      unit: 'ratio',
      billed_minor: 2500,
      rule_type: 'elevation_surcharge',
      contract_rules: [elevRuleNoBase],
      tariff_snapshots: [],
      service_facts: { elevation_ft: 4.0 },
    });
    expect(elevMissingBase.abstained).toBe(true);
    expect(elevMissingBase.abstention_reason).toBe('MISSING_APPLICABLE_BASE');

    const elevRuleWithBase: ContractRule = {
      ...elevRuleNoBase,
      typed_rule: { threshold_ft_inclusive: 4, surcharge_rate: 0.25, applicable_base_minor: 10000 },
    };
    expect(
      evaluateContractOrTariffLine({
        line_id: '31000000-0000-4000-8000-000000000003',
        line_number: 3,
        service_date: '2026-10-10',
        customer_class: 'commercial',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        stream: 'trash',
        description: 'Elevation surcharge -4ft',
        unit: 'ratio',
        billed_minor: 2500,
        rule_type: 'elevation_surcharge',
        contract_rules: [elevRuleWithBase],
        tariff_snapshots: [],
        service_facts: { elevation_ft: -4.0 },
      }).expected_minor
    ).toBe(2500);

    const distRule: ContractRule = {
      ...baseRule,
      id: '30000000-0000-4000-8000-000000000003',
      rule_id: 'DIST_BAND',
      rule_type: 'distance_surcharge',
      unit: 'ratio',
      typed_rule: { applicable_base_minor: 10000, bands: [] },
    };
    expect(
      evaluateContractOrTariffLine({
        line_id: '31000000-0000-4000-8000-000000000004',
        line_number: 4,
        service_date: '2026-10-10',
        customer_class: 'commercial',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        stream: 'trash',
        description: 'Distance interior 100.01ft',
        unit: 'ratio',
        billed_minor: 2500,
        rule_type: 'distance_surcharge',
        contract_rules: [distRule],
        tariff_snapshots: [],
        service_facts: { location_type: 'interior', distance_ft: 100.01 },
      }).expected_minor
    ).toBe(2500);

    // FIN-12: Excess cardboard & contamination
    const cardboardRule: ContractRule = {
      ...baseRule,
      id: '30000000-0000-4000-8000-000000000004',
      rule_id: 'CARDBOARD_8',
      rule_type: 'excess_cardboard',
      unit: 'per_8_cuft',
      typed_rule: { unit_rate_minor: 1977, increment_cuft: 8 },
    };
    expect(
      evaluateContractOrTariffLine({
        line_id: '31000000-0000-4000-8000-000000000005',
        line_number: 5,
        service_date: '2026-10-10',
        customer_class: 'commercial',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        stream: 'recycling',
        description: 'Excess cardboard 4 cuft without basis',
        unit: 'per_8_cuft',
        billed_minor: 1977,
        rule_type: 'excess_cardboard',
        contract_rules: [cardboardRule],
        tariff_snapshots: [],
        service_facts: { placed_outside_bin: true, documented_cubic_ft: 4, billing_basis: null },
      })
    ).toMatchObject({ abstained: true, abstention_reason: 'MISSING_FRACTIONAL_BILLING_BASIS' });

    const contamRule: ContractRule = {
      ...baseRule,
      id: '30000000-0000-4000-8000-000000000005',
      rule_id: 'CONTAM_POL',
      rule_type: 'contamination',
      unit: 'count',
      typed_rule: { allowed_charge_bases: ['surcharge'] },
    };
    expect(
      evaluateContractOrTariffLine({
        line_id: '31000000-0000-4000-8000-000000000006',
        line_number: 6,
        service_date: '2026-10-10',
        customer_class: 'commercial',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        stream: 'compost',
        description: 'Contamination photo only',
        unit: 'count',
        billed_minor: 15000,
        rule_type: 'contamination',
        contract_rules: [contamRule],
        tariff_snapshots: [],
        service_facts: { single_photo_tag_only: true, physical_proof_verified: true },
      })
    ).toMatchObject({
      abstained: true,
      abstention_reason: 'SINGLE_PHOTO_TAG_CANNOT_AUTHORIZE_100PCT_SURCHARGE',
    });

    // FIN-09: Residential proxy tariff on commercial account -> abstained + is_proxy_rate = true
    const proxyTariff: MunicipalTariffSnapshot = {
      id: '32000000-0000-4000-8000-000000000001',
      org_id: null,
      source_id: siteId,
      jurisdiction: 'San Francisco',
      source_url: 'https://www.recology.com/rates',
      customer_class: 'residential_multiunit',
      fetched_at: '2026-10-01T00:00:00Z',
      effective_from: '2026-01-01',
      effective_to: null,
      raw_object_sha256: 'b'.repeat(64),
      parser_version: '1.0.0',
      parsed_rules: {
        is_proxy_rate: true,
        rules: { volumetric_haul: { unit_rate_minor: 21402, unit: 'USD/CY-week/month' } },
      },
      raw_content_ref: 'proxy',
      is_live: false,
      is_replay: true,
      status: 'approved',
      reviewed_by: null,
      reviewed_at: null,
      created_at: '2026-10-01T00:00:00Z',
    };
    const proxyLine = evaluateContractOrTariffLine({
      line_id: '31000000-0000-4000-8000-000000000007',
      line_number: 7,
      service_date: '2026-10-10',
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: 'trash',
      description: 'Volumetric haul',
      unit: 'USD/CY-week/month',
      billed_minor: 609957,
      rule_type: 'volumetric_haul',
      contract_rules: [],
      tariff_snapshots: [proxyTariff],
      service_facts: { weekly_cy_result: weeklyOk },
    });
    expect(proxyLine.abstained).toBe(true);
    expect(proxyLine.is_proxy_rate).toBe(true);
    expect(proxyLine.expected_minor).toBeNull();
    expect(proxyLine.abstention_reason).toBe('RESIDENTIAL_PROXY_RATE_ON_COMMERCIAL_ACCOUNT');

    // FIN-05: Opposite deltas (+5000 and -5000) both visible even when corroborated
    const fin05 = evaluateInvoiceAudit({
      customer_class: 'commercial',
      as_of_date: '2026-10-20',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 50000,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 50000,
        line_billed_sum_minor: 50000,
      },
      lines: [
        {
          line_id: '31000000-0000-4000-8000-000000000008',
          line_number: 1,
          service_date: '2026-10-05',
          stream: 'trash',
          description: 'Overcharged line (+$50)',
          quantity: 1,
          unit: 'USD/month',
          billed_minor: 30000,
          expected_minor: 25000,
          applied_base_minor: 25000,
          rule_id: 'BASE',
          rule_version: '1',
          evidence_corroborated: true,
        },
        {
          line_id: '31000000-0000-4000-8000-000000000009',
          line_number: 2,
          service_date: '2026-10-05',
          stream: 'recycling',
          description: 'Undercharged line (-$50)',
          quantity: 1,
          unit: 'USD/month',
          billed_minor: 20000,
          expected_minor: 25000,
          applied_base_minor: 25000,
          rule_id: 'BASE',
          rule_version: '1',
          evidence_corroborated: true,
        },
      ],
    });
    expect(fin05.total_delta_minor).toBe(0);
    expect(fin05.evaluated_lines[0]!.delta_minor).toBe(5000);
    expect(fin05.evaluated_lines[1]!.delta_minor).toBe(-5000);
    expect(fin05.evaluated_lines[1]!.finding_code).toBe('LINE_VARIANCE');
  });

  it('guards negative fixed_fee quantity, abstained weekly_cy_result on diversion_discount, custom distance bands, and undated partial-period rules', () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const siteId = '22222222-2222-4222-8222-222222222222';
    const baseRule = {
      org_id: orgId,
      site_id: siteId,
      contract_code: 'CONT-P2',
      revision: 1,
      page_number: 1,
      clause_text: 'P2 edge rule',
      priority: 100,
      precedence_tier: 10,
      vendor_account_number: 'REC-SOMA-001',
      effective_from: '2026-10-01',
      effective_to: '2026-10-31',
      status: 'approved' as const,
      citation: 'CONT-P2 p.1',
      approved_by: null,
      approved_at: null,
      created_at: '2026-10-01T00:00:00Z',
    };

    // Negative quantity on fixed_fee abstains
    const fixedRule: ContractRule = {
      ...baseRule,
      id: '40000000-0000-4000-8000-000000000001',
      rule_id: 'FIXED_P2',
      rule_type: 'fixed_fee',
      unit: 'USD/month',
      typed_rule: { unit_rate_minor: 10000 },
    };
    expect(
      evaluateContractOrTariffLine({
        line_id: '41000000-0000-4000-8000-000000000001',
        line_number: 1,
        service_date: '2026-10-10',
        customer_class: 'commercial',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        stream: 'trash',
        description: 'Fixed fee negative qty',
        unit: 'USD/month',
        billed_minor: 10000,
        rule_type: 'fixed_fee',
        contract_rules: [fixedRule],
        tariff_snapshots: [],
        service_facts: { quantity: -1 },
      })
    ).toMatchObject({ abstained: true, expected_minor: null, abstention_reason: 'INVALID_QUANTITY' });

    // Abstained weekly_cy_result propagates to diversion_discount
    const divRule: ContractRule = {
      ...baseRule,
      id: '40000000-0000-4000-8000-000000000002',
      rule_id: 'DIV_P2',
      rule_type: 'diversion_discount',
      unit: 'ratio',
      typed_rule: { eligible_volumetric_base_minor: 100000, threshold_ratio: 0.25, max_discount_ratio: 0.75 },
    };
    const abstainedWeekly = computeWeeklyCy([
      { bin_id: 'T1', stream: 'trash', bin_count: 1, bin_capacity_cy: 2, pickups_per_week: 3 },
      { bin_id: 'R1', stream: 'recycling', bin_count: 1, bin_capacity_cy: null, pickups_per_week: 3 },
    ]);
    expect(abstainedWeekly.abstained).toBe(true);
    expect(
      evaluateContractOrTariffLine({
        line_id: '41000000-0000-4000-8000-000000000002',
        line_number: 2,
        service_date: '2026-10-10',
        customer_class: 'commercial',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        stream: 'mixed',
        description: 'Diversion with abstained weekly volume',
        unit: 'ratio',
        billed_minor: 60000,
        rule_type: 'diversion_discount',
        contract_rules: [divRule],
        tariff_snapshots: [],
        service_facts: { weekly_cy_result: abstainedWeekly },
      })
    ).toMatchObject({
      abstained: true,
      expected_minor: null,
      abstention_reason: 'ZERO_OR_NULL_VOLUME_ON_ACTIVE_VOLUMETRIC_RATE',
    });

    // Custom distance bands honored
    const customDistRule: ContractRule = {
      ...baseRule,
      id: '40000000-0000-4000-8000-000000000003',
      rule_id: 'DIST_CUSTOM',
      rule_type: 'distance_surcharge',
      unit: 'ratio',
      typed_rule: {
        applicable_base_minor: 10000,
        exterior_rate: 0.05,
        bands: [
          { min_ft_exclusive: null, max_ft_inclusive: 50, surcharge_rate: 0.15 },
          { min_ft_exclusive: 50, max_ft_inclusive: null, surcharge_rate: 0.3 },
        ],
      },
    };
    expect(
      evaluateContractOrTariffLine({
        line_id: '41000000-0000-4000-8000-000000000003',
        line_number: 3,
        service_date: '2026-10-10',
        customer_class: 'commercial',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        stream: 'trash',
        description: 'Custom band <= 50ft',
        unit: 'ratio',
        billed_minor: 1500,
        rule_type: 'distance_surcharge',
        contract_rules: [customDistRule],
        tariff_snapshots: [],
        service_facts: { location_type: 'interior', distance_ft: 40 },
      }).expected_minor
    ).toBe(1500);
    expect(
      evaluateContractOrTariffLine({
        line_id: '41000000-0000-4000-8000-000000000004',
        line_number: 4,
        service_date: '2026-10-10',
        customer_class: 'commercial',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        stream: 'trash',
        description: 'Custom exterior rate',
        unit: 'ratio',
        billed_minor: 500,
        rule_type: 'distance_surcharge',
        contract_rules: [customDistRule],
        tariff_snapshots: [],
        service_facts: { location_type: 'exterior', distance_ft: 10 },
      }).expected_minor
    ).toBe(500);

    // Partial coverage on undated line abstains
    const partialSiteRule: ContractRule = {
      ...fixedRule,
      effective_from: '2026-10-15',
      effective_to: '2026-10-31',
    };
    expect(
      resolveEffectiveRuleWithPrecedence({
        service_date: null,
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        rule_type: 'fixed_fee',
        site_id: siteId,
        contract_rules: [partialSiteRule],
        tariff_snapshots: [],
      })
    ).toMatchObject({
      abstained: true,
      abstention_reason: 'MISSING_SERVICE_DATE_ACROSS_MID_PERIOD_RATE_CHANGE',
    });
  });
});
