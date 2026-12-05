import { describe, expect, it } from 'vitest';
import {
  computePackageDigest,
  type BinPhotoEvidence,
  type ContractRule,
  type DisputeAction,
  type EmissionFactor,
  type ServiceEvent,
  type WeightTicket,
} from '@veriwaste/contracts';
import {
  analyzeTimestampAmbiguity,
  assertDisputeTransition,
  buildRscoStreamObservationsFromEvidence,
  buildTransferDedupeFingerprint,
  computeMassDiversion,
  computeReportTotalsDiff,
  computeSb253Category5,
  computeSb253Category5FromTickets,
  convertVolumeWithExplicitDensity,
  convertWeightToKg,
  convertWeightToKgExact,
  evaluateDepositClaimReadiness,
  evaluateMeasuredSample,
  evaluateRscoAccount,
  evaluateSb1383Compliance,
  evaluateSb54Watch,
  evaluateThreeWayMatch,
  evaluateTrueV2Readiness,
  invalidateDisputeOnEvidenceChange,
  reconcileDisputeCredit,
  validateDisputeApproval,
} from '../src/index.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const SITE_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_SITE_ID = '99999999-9999-4999-8999-999999999999';

function makeRule(): ContractRule {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    org_id: ORG_ID,
    site_id: SITE_ID,
    contract_code: 'SW-2026',
    revision: 1,
    rule_id: 'PICKUP_TRASH',
    rule_type: 'pickup',
    page_number: 1,
    clause_text: '3x/wk trash pickup',
    typed_rule: {},
    unit: 'pickup',
    priority: 100,
    effective_from: '2026-01-01',
    effective_to: null,
    status: 'approved',
    citation: 'p.1 §2',
    approved_by: null,
    approved_at: null,
    created_at: '2026-01-01T00:00:00Z',
  };
}

function makePhoto(overrides: Partial<BinPhotoEvidence>): BinPhotoEvidence {
  return {
    id: '44444444-4444-4444-8444-444444444441',
    org_id: ORG_ID,
    site_id: SITE_ID,
    bin_id: 'BIN-1',
    stream: 'trash',
    captured_at_utc: '2026-10-05T14:00:00Z',
    captured_local_date: '2026-10-05',
    phase: 'pre_pickup',
    object_id: '55555555-5555-4555-8555-555555555551',
    sanitized_object_id: null,
    image_sha256: 'a'.repeat(64),
    quality_status: 'ok',
    fill_band: '75_100',
    proposed_labels: [],
    confirmed_labels: [],
    confirmation_status: 'confirmed',
    abstention_reason: null,
    expected_version: 1,
    confirmed_by: null,
    confirmed_at: null,
    created_at: '2026-10-05T14:00:00Z',
    ...overrides,
  };
}

function makeWeightTicket(overrides: Partial<WeightTicket> & { id: string }): WeightTicket {
  const { id, ...rest } = overrides;
  return {
    id,
    org_id: ORG_ID,
    site_id: SITE_ID,
    ticket_number: id,
    hauler_name: 'Recology',
    material_code: 'MIXED_RECYCLING',
    stream: 'recycling',
    raw_weight: 100,
    raw_unit: 'kg',
    normalized_kg: 100,
    destination_facility: 'Pier 96 MRF',
    destination_verified: true,
    allocation_method: 'measured',
    transfer_date: '2026-10-05',
    manifest_ref: null,
    object_id: null,
    dedupe_fingerprint: `fp-${id}`,
    created_at: '2026-10-05T12:00:00Z',
    ...rest,
  };
}

describe('@veriwaste/domain 3-way match, RSCO, ESG, and dispute machine', () => {
  it('handles 3-way match deduplication, out-of-scope blocking, ambiguity, and corroboration (E06)', () => {
    const rule = makeRule();
    const serviceEvent: ServiceEvent = {
      id: '66666666-6666-4666-8666-666666666661',
      org_id: ORG_ID,
      site_id: SITE_ID,
      bin_id: 'BIN-1',
      stream: 'trash',
      scheduled_start: '2026-10-05T13:00:00Z',
      scheduled_end: '2026-10-05T16:00:00Z',
      service_date: '2026-10-05',
      status: 'completed',
    };

    const pre = makePhoto({
      id: '44444444-4444-4444-8444-444444444441',
      phase: 'pre_pickup',
      image_sha256: 'a'.repeat(64),
    });
    const dupPre = makePhoto({
      id: '44444444-4444-4444-8444-444444444442',
      phase: 'pre_pickup',
      captured_at_utc: '2026-10-05T14:05:00Z',
      image_sha256: 'a'.repeat(64),
    });
    const post = makePhoto({
      id: '44444444-4444-4444-8444-444444444443',
      phase: 'post_pickup',
      fill_band: '0_25',
      image_sha256: 'b'.repeat(64),
    });
    const wrongSite = makePhoto({
      id: '44444444-4444-4444-8444-444444444444',
      site_id: OTHER_SITE_ID,
      image_sha256: 'c'.repeat(64),
    });

    const matched = evaluateThreeWayMatch({
      site_id: SITE_ID,
      line: {
        id: '77777777-7777-4777-8777-777777777771',
        service_date: '2026-10-05',
        stream: 'trash',
        bin_id: 'BIN-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [serviceEvent],
      photo_evidences: [pre, dupPre, post, wrongSite],
      weight_tickets: [],
    });
    expect(matched.match_status).toBe('MATCHED');
    expect(matched.excluded_duplicate_ids).toContain(dupPre.id);
    expect(matched.out_of_scope_ids).toContain(wrongSite.id);
    expect(matched.photo_evidence_ids).toEqual([pre.id, post.id]);

    // Wrong date only => BLOCKED_OUT_OF_SCOPE
    const outOfScopeOnly = evaluateThreeWayMatch({
      site_id: SITE_ID,
      line: {
        id: '77777777-7777-4777-8777-777777777771',
        service_date: '2026-10-05',
        stream: 'trash',
        bin_id: 'BIN-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [],
      photo_evidences: [
        makePhoto({ captured_local_date: '2026-10-20', image_sha256: 'd'.repeat(64) }),
      ],
      weight_tickets: [],
    });
    expect(outOfScopeOnly.match_status).toBe('BLOCKED_OUT_OF_SCOPE');

    // Two distinct pre-pickup candidates -> AMBIGUOUS
    const ambiguous = evaluateThreeWayMatch({
      site_id: SITE_ID,
      line: {
        id: '77777777-7777-4777-8777-777777777771',
        service_date: '2026-10-05',
        stream: 'trash',
        bin_id: 'BIN-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [serviceEvent],
      photo_evidences: [
        pre,
        makePhoto({ id: '44444444-4444-4444-8444-444444444449', image_sha256: 'e'.repeat(64) }),
      ],
      weight_tickets: [],
    });
    expect(ambiguous.match_status).toBe('AMBIGUOUS');
    expect(ambiguous.candidate_ids.length).toBeGreaterThanOrEqual(2);
  });

  it('handles pre-haul vs corroborated link (ZW-03), multi-service ambiguity (ZW-04), clock skew & DST fold (CAM-17), and identical-weight batches (CAM-16)', () => {
    const rule = makeRule();
    const pre = makePhoto({
      id: '44444444-4444-4444-8444-444444444441',
      phase: 'pre_pickup',
      image_sha256: 'a'.repeat(64),
    });

    // ZW-03: Pre-haul photo without pickup corroboration -> PARTIAL (PRE_SERVICE)
    const preOnly = evaluateThreeWayMatch({
      site_id: SITE_ID,
      line: {
        id: '77777777-7777-4777-8777-777777777771',
        service_date: '2026-10-05',
        stream: 'trash',
        bin_id: 'BIN-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [],
      photo_evidences: [pre],
      weight_tickets: [],
    });
    expect(preOnly.match_status).toBe('PARTIAL');
    expect(preOnly.service_linkage_phase).toBe('PRE_SERVICE');
    expect(preOnly.reasons).toContain('PRE_SERVICE');

    // ZW-03: Adding matching weight ticket transitions to MATCHED (CORROBORATED)
    const ticket = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888881',
      stream: 'trash',
      material_code: 'MSW_LANDFILL',
      batch_id: 'BATCH-1',
      transfer_date: '2026-10-05',
    });
    const corroborated = evaluateThreeWayMatch({
      site_id: SITE_ID,
      line: {
        id: '77777777-7777-4777-8777-777777777771',
        service_date: '2026-10-05',
        stream: 'trash',
        bin_id: 'BIN-1',
        batch_id: 'BATCH-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [],
      photo_evidences: [pre],
      weight_tickets: [ticket],
    });
    expect(corroborated.match_status).toBe('MATCHED');
    expect(corroborated.service_linkage_phase).toBe('CORROBORATED');

    // ZW-04: Two valid service events within window -> AMBIGUOUS, never auto-linked; human tie-break resolves
    const se1: ServiceEvent = {
      id: '66666666-6666-4666-8666-666666666661',
      org_id: ORG_ID,
      site_id: SITE_ID,
      bin_id: 'BIN-1',
      stream: 'trash',
      scheduled_start: '2026-10-05T08:00:00Z',
      scheduled_end: '2026-10-05T10:00:00Z',
      service_date: '2026-10-05',
      status: 'completed',
    };
    const se2: ServiceEvent = {
      id: '66666666-6666-4666-8666-666666666662',
      org_id: ORG_ID,
      site_id: SITE_ID,
      bin_id: 'BIN-1',
      stream: 'trash',
      scheduled_start: '2026-10-05T15:00:00Z',
      scheduled_end: '2026-10-05T17:00:00Z',
      service_date: '2026-10-05',
      status: 'completed',
    };
    const multiEvent = evaluateThreeWayMatch({
      site_id: SITE_ID,
      line: {
        id: '77777777-7777-4777-8777-777777777771',
        service_date: '2026-10-05',
        stream: 'trash',
        bin_id: 'BIN-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [se1, se2],
      photo_evidences: [pre],
      weight_tickets: [ticket],
    });
    expect(multiEvent.match_status).toBe('AMBIGUOUS');
    expect(multiEvent.service_event_id).toBeNull();
    expect(multiEvent.candidate_ids).toContain(se1.id);
    expect(multiEvent.candidate_ids).toContain(se2.id);

    const resolvedEvent = evaluateThreeWayMatch({
      site_id: SITE_ID,
      line: {
        id: '77777777-7777-4777-8777-777777777771',
        service_date: '2026-10-05',
        stream: 'trash',
        bin_id: 'BIN-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [se1, se2],
      photo_evidences: [pre],
      weight_tickets: [ticket],
      resolved_choice: {
        selected_service_event_id: se2.id,
        resolution_reason: 'Operator confirmed afternoon haul',
      },
    });
    expect(resolvedEvent.match_status).toBe('MATCHED');
    expect(resolvedEvent.service_event_id).toBe(se2.id);

    // CAM-17: DST fall-back ambiguous hour (2026-11-01 01:30 PDT = 08:30Z, 01:30 PST = 09:30Z) & clock skew
    const dstAnalysis = analyzeTimestampAmbiguity({
      timestamp_utc: '2026-11-01T08:30:00Z',
      server_received_at: '2026-11-01T08:35:00Z', // 5-min skew > 2-min threshold
      timezone: 'America/Los_Angeles',
    });
    expect(dstAnalysis.dst_ambiguous_hour).toBe(true);
    expect(dstAnalysis.clock_skew_warning).toBe(true);
    expect(dstAnalysis.clock_skew_ms).toBe(-300_000);

    // Generalized IANA DST fall-back detection across America/New_York and Europe/London
    expect(
      analyzeTimestampAmbiguity({
        timestamp_utc: '2026-11-01T05:30:00Z',
        timezone: 'America/New_York',
      }).dst_ambiguous_hour
    ).toBe(true);
    expect(
      analyzeTimestampAmbiguity({
        timestamp_utc: '2026-11-01T06:30:00Z',
        timezone: 'America/New_York',
      }).dst_ambiguous_hour
    ).toBe(true);
    expect(
      analyzeTimestampAmbiguity({
        timestamp_utc: '2026-11-01T07:30:00Z',
        timezone: 'America/New_York',
      }).dst_ambiguous_hour
    ).toBe(false);
    expect(
      analyzeTimestampAmbiguity({
        timestamp_utc: '2026-10-25T00:30:00Z',
        timezone: 'Europe/London',
      }).dst_ambiguous_hour
    ).toBe(true);
    expect(
      analyzeTimestampAmbiguity({
        timestamp_utc: '2026-10-25T01:30:00Z',
        timezone: 'Europe/London',
      }).dst_ambiguous_hour
    ).toBe(true);
    expect(
      analyzeTimestampAmbiguity({
        timestamp_utc: '2026-10-25T02:30:00Z',
        timezone: 'Europe/London',
      }).dst_ambiguous_hour
    ).toBe(false);

    const dstEv1: ServiceEvent = {
      ...se1,
      id: '66666666-6666-4666-8666-666666666663',
      service_date: '2026-11-01',
    };
    const dstEv2: ServiceEvent = {
      ...se2,
      id: '66666666-6666-4666-8666-666666666664',
      service_date: '2026-11-02',
    };
    const dstAmbiguous = evaluateThreeWayMatch({
      site_id: SITE_ID,
      site_timezone: 'America/Los_Angeles',
      line: {
        id: '77777777-7777-4777-8777-777777777772',
        service_date: '2026-11-01',
        stream: 'trash',
        bin_id: 'BIN-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [dstEv1, dstEv2],
      photo_evidences: [
        makePhoto({
          captured_at_utc: '2026-11-01T08:30:00Z',
          captured_local_date: '2026-11-01',
        }),
      ],
      weight_tickets: [],
      capture_timings: [
        {
          device_timestamp_utc: '2026-11-01T08:30:00Z',
          server_received_at: '2026-11-01T08:35:00Z',
        },
      ],
    });
    expect(dstAmbiguous.match_status).toBe('AMBIGUOUS');
    expect(dstAmbiguous.clock_skew_warning).toBe(true);
    expect(dstAmbiguous.dst_ambiguous_hour).toBe(true);
    expect(dstAmbiguous.candidate_ids).toContain(dstEv1.id);
    expect(dstAmbiguous.candidate_ids).toContain(dstEv2.id);

    // CAM-16: Identical weights in separate batches are kept scoped (batch_id filters cleanly)
    const batch2Ticket = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888882',
      stream: 'trash',
      material_code: 'MSW_LANDFILL',
      batch_id: 'BATCH-2',
      transfer_date: '2026-10-05',
      dedupe_fingerprint: 'fp-batch-2',
    });
    const batch1Match = evaluateThreeWayMatch({
      site_id: SITE_ID,
      line: {
        id: '77777777-7777-4777-8777-777777777773',
        service_date: '2026-10-05',
        stream: 'trash',
        bin_id: 'BIN-1',
        batch_id: 'BATCH-1',
        requires_physical_evidence: true,
      },
      contract_rule: rule,
      service_events: [se1],
      photo_evidences: [pre],
      weight_tickets: [ticket, batch2Ticket],
    });
    expect(batch1Match.match_status).toBe('MATCHED');
    expect(batch1Match.weight_ticket_ids).toEqual([ticket.id]);
    expect(batch1Match.out_of_scope_ids).toContain(batch2Ticket.id);
  });

  it('classifies RSCO eligibility and contamination thresholds accurately (E05)', () => {
    const eligible42 = evaluateRscoAccount({
      site_id: SITE_ID,
      has_compactor: false,
      uncompacted_weekly_cy: 42,
      service_data_complete: true,
      audit_level: 'self_assessment',
      stream_observations: [
        {
          stream: 'compost',
          observed_contamination_pct: 6,
          measurement_source: 'measured_sample',
          prohibited_materials_detected: ['glass_in_compost'],
        },
        {
          stream: 'recycling',
          observed_contamination_pct: 8,
          measurement_source: 'measured_sample',
        },
        {
          stream: 'trash',
          observed_contamination_pct: 20,
          measurement_source: 'measured_sample',
        },
      ],
    });
    expect(eligible42.eligibility_status).toBe('ELIGIBLE');
    expect(eligible42.can_claim_official_audit).toBe(false); // self_assessment != official_audit
    expect(eligible42.contamination_checks[0]!.exceeds_threshold).toBe(true);
    expect(eligible42.contamination_checks[1]!.exceeds_threshold).toBe(false);
    expect(eligible42.requires_zwf_escalation).toBe(true);

    const pending38 = evaluateRscoAccount({
      site_id: SITE_ID,
      has_compactor: false,
      uncompacted_weekly_cy: 38,
      service_data_complete: true,
      audit_level: 'official_audit',
    });
    expect(pending38.eligibility_status).toBe('PENDING_ELIGIBILITY');
    expect(pending38.can_claim_official_audit).toBe(false);

    const eligible40 = evaluateRscoAccount({
      site_id: SITE_ID,
      has_compactor: false,
      uncompacted_weekly_cy: 40,
      service_data_complete: true,
      audit_level: 'self_assessment',
    });
    expect(eligible40.eligibility_status).toBe('ELIGIBLE');

    const compactorTrue = evaluateRscoAccount({
      site_id: SITE_ID,
      has_compactor: true,
      uncompacted_weekly_cy: 12,
      service_data_complete: true,
      audit_level: 'official_audit',
    });
    expect(compactorTrue.eligibility_status).toBe('ELIGIBLE');
    expect(compactorTrue.can_claim_official_audit).toBe(true);

    const compactorUnknown = evaluateRscoAccount({
      site_id: SITE_ID,
      has_compactor: 'unknown',
      uncompacted_weekly_cy: 42,
      service_data_complete: true,
      audit_level: 'official_audit',
    });
    expect(compactorUnknown.eligibility_status).toBe('PENDING_ELIGIBILITY');
    expect(compactorUnknown.has_compactor).toBeNull();
    expect(compactorUnknown.can_claim_official_audit).toBe(false);
    expect(compactorUnknown.requires_eligibility_review).toBe(true);
    expect(compactorUnknown.requires_zwf_escalation).toBe(true);
  });

  it('never fabricates contamination % from photo labels (DEF-03, VW-RSC-01, ZW-08) and evaluates measured samples with boundary review (VW-RSC-02, ZW-09)', () => {
    // VW-RSC-01 / ZW-08: Photo-only glass_in_compost, clean photo, and occluded photo -> all null pct!
    const photoOnlyObservations = buildRscoStreamObservationsFromEvidence({
      photos: [
        makePhoto({
          id: '44444444-4444-4444-8444-444444444451',
          stream: 'compost',
          proposed_labels: [{ material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited' }],
          confirmed_labels: [{ material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited' }],
        }),
        makePhoto({
          id: '44444444-4444-4444-8444-444444444452',
          stream: 'recycling',
          proposed_labels: [],
          confirmed_labels: [],
          quality_status: 'ok',
        }),
        makePhoto({
          id: '44444444-4444-4444-8444-444444444453',
          stream: 'trash',
          proposed_labels: [],
          confirmed_labels: [],
          quality_status: 'occluded',
        }),
      ],
    });

    const vwRsc01 = evaluateRscoAccount({
      site_id: SITE_ID,
      has_compactor: false,
      uncompacted_weekly_cy: 42,
      service_data_complete: true,
      audit_level: 'official_audit',
      stream_observations: photoOnlyObservations,
    });

    expect(vwRsc01.eligibility_status).toBe('ELIGIBLE');
    // Unmeasured visual observations prevent claiming official audit status
    expect(vwRsc01.can_claim_official_audit).toBe(false);
    expect(vwRsc01.requires_corrective_action).toBe(true);

    const compostCheck = vwRsc01.contamination_checks.find((c) => c.stream === 'compost')!;
    expect(compostCheck.observed_contamination_pct).toBeNull();
    expect(compostCheck.measurement_source).toBe('unmeasured_visual_only');
    expect(compostCheck.visual_prohibited_materials).toEqual(['glass_in_compost']);
    expect(compostCheck.requires_corrective_action).toBe(true);
    expect(compostCheck.exceeds_threshold).toBe(true);

    const recyclingCheck = vwRsc01.contamination_checks.find((c) => c.stream === 'recycling')!;
    expect(recyclingCheck.observed_contamination_pct).toBeNull();
    expect(recyclingCheck.measurement_source).toBe('unmeasured_visual_only');
    expect(recyclingCheck.requires_corrective_action).toBe(false);
    expect(recyclingCheck.exceeds_threshold).toBe(false);

    const trashCheck = vwRsc01.contamination_checks.find((c) => c.stream === 'trash')!;
    expect(trashCheck.observed_contamination_pct).toBeNull();
    expect(trashCheck.measurement_source).toBe('unmeasured_visual_only');
    expect(trashCheck.uncertainty_preserved).toBe(true);
    expect(trashCheck.requires_review).toBe(true);

    // VW-RSC-02: 5 L / 100 L = 5% in compost (at equality boundary -> routes to review when rule leaves equality unresolved)
    const sampleAtBoundary = evaluateMeasuredSample({
      site_id: SITE_ID,
      stream: 'compost',
      sample_method: 'volumetric_bucket_sort',
      sample_unit: 'L',
      numerator_unit: 'L',
      denominator_unit: 'L',
      measured_numerator: 5,
      measured_denominator: 100,
      audit_level: 'official_audit',
    });
    expect(sampleAtBoundary.observed_contamination_pct).toBe(5);
    expect(sampleAtBoundary.measurement_source).toBe('measured_sample');
    expect(sampleAtBoundary.boundary_comparison).toBe('at_boundary');
    expect(sampleAtBoundary.requires_review).toBe(true);
    expect(sampleAtBoundary.review_reasons).toContain('UNRESOLVED_EQUALITY_BOUNDARY_REQUIRES_REVIEW');
    expect(sampleAtBoundary.can_claim_official_audit).toBe(false);

    // Boundary <, =, > across all 3 streams with explicit equality rule
    expect(
      evaluateMeasuredSample({
        site_id: SITE_ID,
        stream: 'recycling',
        sample_method: 'volumetric_sort',
        sample_unit: 'L',
        measured_numerator: 9.9,
        measured_denominator: 100,
      }).boundary_comparison
    ).toBe('below');
    expect(
      evaluateMeasuredSample({
        site_id: SITE_ID,
        stream: 'recycling',
        sample_method: 'volumetric_sort',
        sample_unit: 'L',
        measured_numerator: 10,
        measured_denominator: 100,
        equality_boundary_exceeds: false,
      }).exceeds_threshold
    ).toBe(false);
    expect(
      evaluateMeasuredSample({
        site_id: SITE_ID,
        stream: 'trash',
        sample_method: 'volumetric_sort',
        sample_unit: 'L',
        measured_numerator: 26,
        measured_denominator: 100,
      }).exceeds_threshold
    ).toBe(true);

    // Rejects pixel-area conversion & unit mismatch
    expect(() =>
      evaluateMeasuredSample({
        site_id: SITE_ID,
        stream: 'compost',
        sample_method: 'image_pixels',
        sample_unit: 'pixel_area',
        measured_numerator: 15,
        measured_denominator: 100,
      })
    ).toThrow(/Pixel-area/i);
    expect(() =>
      evaluateMeasuredSample({
        site_id: SITE_ID,
        stream: 'compost',
        sample_method: 'volumetric_sort',
        sample_unit: 'L',
        numerator_unit: 'kg',
        denominator_unit: 'L',
        measured_numerator: 5,
        measured_denominator: 100,
      })
    ).toThrow(/must match/i);
  });

  it('enforces exact 7dp weight conversions (DEF-07, VW-CAM-01), rejects unmethodized volume (ZW-06), and computes Zero Waste ledger (VW-ZW-01, ZW-02)', () => {
    // DEF-07 / VW-CAM-01 / E14
    expect(convertWeightToKg(260, 'lb')).toBe(117.9340162);
    expect(convertWeightToKg(1000, 'lb')).toBe(453.59237);
    expect(convertWeightToKg(1, 'ton')).toBe(907.18474);
    expect(convertWeightToKg(1, 'short_ton')).toBe(907.18474);
    expect(convertWeightToKg(2, 'metric_ton')).toBe(2000);

    const exact260 = convertWeightToKgExact(260, 'lb');
    expect(exact260.normalized_kg).toBe(117.9340162);
    expect(exact260.normalized_kg_exact).toBe('117.9340162');
    expect(exact260.display_rounded_kg).toBe(117.93);

    // ZW-06: Volume -> mass rejected without explicit density & method
    expect(() => convertVolumeWithExplicitDensity({ value: 10, unit: 'm3' })).toThrow(
      /VOLUME_TO_MASS_REQUIRES_EXPLICIT_DENSITY_AND_METHOD/
    );
    expect(() =>
      convertVolumeWithExplicitDensity({
        value: 5,
        unit: 'cy',
        density_kg_per_unit: 0,
        conversion_method: 'EPA_VOLUME_TABLE',
      })
    ).toThrow(/VOLUME_TO_MASS_REQUIRES_EXPLICIT_DENSITY_AND_METHOD/);

    const validVol = convertVolumeWithExplicitDensity({
      value: 5,
      unit: 'cy',
      density_kg_per_unit: 68.5,
      conversion_method: 'EPA_OCC_BALED_DENSITY',
    });
    expect(validVol.normalized_kg).toBe(342.5);
    expect(validVol.normalized_kg_exact).toBe('342.5');

    // VW-ZW-01 / ZW-01: 900 kg verified diversion + 100 kg verified disposal + 500 kg pending + transcoded duplicate of 900 kg
    const fp900 = buildTransferDedupeFingerprint({
      site_id: SITE_ID,
      transfer_date: '2026-10-05',
      material_code: 'CARDBOARD',
      normalized_kg: 900,
      manifest_ref: 'MAN-VW-ZW-01',
    });
    const vwZw01 = computeMassDiversion([
      makeWeightTicket({
        id: 'WT-900',
        stream: 'recycling',
        material_code: 'CARDBOARD',
        raw_weight: 900,
        normalized_kg: 900,
        destination_verified: true,
        ticket_status: 'verified',
        manifest_ref: 'MAN-VW-ZW-01',
        dedupe_fingerprint: fp900,
      }),
      makeWeightTicket({
        id: 'WT-900-TRANSCODED-DUP',
        stream: 'recycling',
        material_code: 'CARDBOARD',
        raw_weight: 900,
        normalized_kg: 900,
        destination_verified: true,
        ticket_status: 'verified',
        manifest_ref: 'MAN-VW-ZW-01',
        dedupe_fingerprint: fp900,
      }),
      makeWeightTicket({
        id: 'WT-100',
        stream: 'trash',
        material_code: 'MSW_LANDFILL',
        raw_weight: 100,
        normalized_kg: 100,
        destination_verified: true,
        ticket_status: 'verified',
        dedupe_fingerprint: 'fp-100',
      }),
      makeWeightTicket({
        id: 'WT-500-PENDING',
        stream: 'compost',
        material_code: 'FOOD_ORGANICS',
        raw_weight: 500,
        normalized_kg: 500,
        destination_facility: '',
        declared_destination: 'Altamont Organics (unverified)',
        destination_verified: false,
        ticket_status: 'pending_destination',
        dedupe_fingerprint: 'fp-500',
      }),
    ]);

    expect(vwZw01.valid_kg).toBe(1500);
    expect(vwZw01.total_kg).toBe(1500);
    expect(vwZw01.duplicate_kg).toBe(900);
    expect(vwZw01.observed_kg).toBe(1500);
    expect(vwZw01.documented_kg).toBe(1500);
    expect(vwZw01.estimated_kg).toBe(0);
    expect(vwZw01.verified_destination_kg).toBe(1000);
    expect(vwZw01.pending_destination_kg).toBe(500);
    expect(vwZw01.coverage_pct).toBe(66.6667);
    expect(vwZw01.verified_destination_diversion_pct).toBe(90);
    expect(vwZw01.certified_diversion_pct).toBeNull();

    // ZW-02: Identical ticket_number across distinct haulers/accounts/dates retained separately
    const haulerA = makeWeightTicket({
      id: 'WT-HAULER-A',
      ticket_number: '1001',
      hauler_name: 'Hauler A',
      hauler_account_number: 'ACC-A',
      raw_weight: 400,
      normalized_kg: 400,
      dedupe_fingerprint: '',
    });
    const haulerB = makeWeightTicket({
      id: 'WT-HAULER-B',
      ticket_number: '1001',
      hauler_name: 'Hauler B',
      hauler_account_number: 'ACC-B',
      raw_weight: 400,
      normalized_kg: 400,
      dedupe_fingerprint: '',
    });
    const distinctHaulers = computeMassDiversion([haulerA, haulerB]);
    expect(distinctHaulers.coverage.deduplicated_transfers).toBe(2);
    expect(distinctHaulers.coverage.duplicate_count_excluded).toBe(0);
    expect(distinctHaulers.valid_kg).toBe(800);

    // Contradictory tickets excluded are transparently surfaced in missing_evidence_reasons
    const withContradictory = computeMassDiversion([
      haulerA,
      makeWeightTicket({
        id: 'WT-CONTRADICTORY',
        ticket_number: 'WT-CONTRADICTORY',
        ticket_status: 'contradictory',
        raw_weight: 250,
        normalized_kg: 250,
        dedupe_fingerprint: 'fp-contradictory',
      }),
    ]);
    expect(withContradictory.valid_kg).toBe(400);
    expect(withContradictory.coverage.coverage_complete).toBe(false);
    expect(withContradictory.certified_diversion_pct).toBeNull();
    expect(withContradictory.coverage.missing_evidence_reasons).toContain(
      'CONTRADICTORY_TICKETS_EXCLUDED'
    );
  });

  it('requires explicit verified_treatment and transfer_date-matched EmissionFactors for SB 253 Cat 5 (DEF-04, ZW-11, ZW-12) and reports incomplete TRUE v2 / SB 1383 / SB 54 (ZW-13)', () => {
    const factorH1: EmissionFactor = {
      id: '88888888-8888-4888-8888-888888888881',
      org_id: null,
      material_code: 'MIXED_PLASTIC',
      treatment: 'recycling_mrf',
      factor_kgco2e_per_tonne: 30,
      unit: 'kgCO2e/t',
      source_name: 'Synthetic Factor H1',
      source_year: 2026,
      is_synthetic: true,
      effective_from: '2026-01-01',
      effective_to: '2026-06-30',
    };
    const factorH2: EmissionFactor = {
      ...factorH1,
      id: '88888888-8888-4888-8888-888888888882',
      factor_kgco2e_per_tonne: 45,
      source_name: 'Official Factor H2',
      is_synthetic: false,
      effective_from: '2026-07-01',
      effective_to: null,
    };

    // ZW-11: Ticket with stream='recycling' but missing verified_treatment -> pending_treatment_kg!
    const pendingTicket = makeWeightTicket({
      id: 'WT-NO-TREATMENT',
      ticket_number: 'WT-NO-TREATMENT',
      stream: 'recycling',
      material_code: 'MIXED_PLASTIC',
      raw_weight: 1000,
      normalized_kg: 1000,
      verified_treatment: null,
      transfer_date: '2026-05-15',
    });
    // ZW-12: Mid-period factor switch (H1 vs H2)
    const h1Ticket = makeWeightTicket({
      id: 'WT-H1',
      ticket_number: 'WT-H1',
      stream: 'recycling',
      material_code: 'MIXED_PLASTIC',
      raw_weight: 2000,
      normalized_kg: 2000,
      verified_treatment: 'recycling_mrf',
      transfer_date: '2026-05-15',
    });
    const h2Ticket = makeWeightTicket({
      id: 'WT-H2',
      ticket_number: 'WT-H2',
      stream: 'recycling',
      material_code: 'MIXED_PLASTIC',
      raw_weight: 2000,
      normalized_kg: 2000,
      verified_treatment: 'recycling_mrf',
      transfer_date: '2026-08-15',
    });

    const sb253FromTickets = computeSb253Category5FromTickets(
      [pendingTicket, h1Ticket, h2Ticket],
      [factorH1, factorH2]
    );
    expect(sb253FromTickets.verified_treatment_kg).toBe(4000);
    expect(sb253FromTickets.pending_treatment_kg).toBe(1000);
    expect(sb253FromTickets.coverage_pct).toBe(80);
    expect(sb253FromTickets.pending_transfers).toHaveLength(1);
    expect(sb253FromTickets.pending_transfers![0]!.reason).toBe('MISSING_VERIFIED_TREATMENT');
    // 2t * 30 + 2t * 45 = 60 + 90 = 150 kgCO2e
    expect(sb253FromTickets.total_kg_co2e).toBe(150);
    expect(sb253FromTickets.contains_synthetic_factors).toBe(true);
    expect(sb253FromTickets.official_export_blocked).toBe(true);

    // Direct E19 call preserved
    const sb253Direct = computeSb253Category5(
      [{ material_code: 'MIXED_PLASTIC', treatment: 'recycling_mrf', mass_tonnes: 2, transfer_date: '2026-05-15' }],
      [factorH1, factorH2]
    );
    expect(sb253Direct.total_kg_co2e).toBe(60);
    expect(sb253Direct.official_export_blocked).toBe(true);

    // ZW-13: 11-month TRUE v2 incomplete series, SB 1383, SB 54 Watch
    const true11 = evaluateTrueV2Readiness({
      months_covered: 11,
      tickets: [h1Ticket],
      relies_only_on_contracted_cy: false,
      is_synthetic: true,
    });
    expect(true11.has_twelve_months_records).toBe(false);
    expect(true11.certification_eligible).toBe(false);
    expect(true11.incomplete_series_indicator).toBe('INCOMPLETE_11_OF_12_MONTHS');
    expect(true11.blocking_gaps).toContain('REQUIRES_12_MONTHS_DATA_FOUND_11');
    expect(true11.synthetic_label).toBe('SYNTHETIC_QUALIFICATION_ONLY');

    const sb1383 = evaluateSb1383Compliance({
      site_id: SITE_ID,
      generator_tier: 'tier_1',
      organics_service_active: true,
      education_completed: true,
      inspection_logs_present: true,
      food_recovery_agreement_present: false,
      is_synthetic: true,
    });
    expect(sb1383.compliant).toBe(false);
    expect(sb1383.readiness_status).toBe('incomplete_obligations');
    expect(sb1383.missing_obligations).toContain('EDIBLE_FOOD_RECOVERY_AGREEMENT');

    const sb54 = evaluateSb54Watch({
      subject_defined: false,
      units_defined: true,
      applicable_obligation_defined: false,
      is_synthetic: true,
    });
    expect(sb54.calculations_enabled).toBe(false);
    expect(sb54.watch_status).toBe('monitoring_only');
    expect(sb54.missing_definitions).toEqual(['SUBJECT_UNDEFINED', 'APPLICABLE_OBLIGATION_UNDEFINED']);

    const diff = computeReportTotalsDiff({
      prior_export_id: 'exp-1',
      prior_revision_number: 1,
      current_revision_number: 2,
      prior: { total_kg: 1000, certified_diversion_pct: 90, total_kg_co2e: 60 },
      current: { total_kg: 1200, certified_diversion_pct: 85, total_kg_co2e: 72 },
    });
    expect(diff.delta_total_kg).toBe(200);
    expect(diff.delta_diversion_pct).toBe(-5);
    expect(diff.changed_fields).toEqual(['total_kg', 'certified_diversion_pct', 'total_kg_co2e']);
  });

  it('enforces dispute state transitions, digest-bound approval, surplus reconciliation (E15), and PackageInvalidated (E08)', () => {
    assertDisputeTransition('ready', 'approved');
    expect(() => assertDisputeTransition('draft', 'sent')).toThrow();

    const pkg = {
      account_number: 'ACC-1',
      vendor_name: 'Recology SF',
      site_id: SITE_ID,
      site_name: 'SoMa Main Plaza',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      currency: 'USD',
      lines: [
        {
          line_id: '77777777-7777-4777-8777-777777777771',
          line_number: 1,
          service_date: '2026-10-05',
          description: 'Volumetric haul overcharge',
          billed_minor: 70000,
          expected_minor: 60000,
          delta_minor: 10000,
          formula: 'billed - expected = 10000',
          citations: [
            {
              source_type: 'contract_rule' as const,
              source_id: '33333333-3333-4333-8333-333333333333',
              rule_id: 'PICKUP_TRASH',
              page_number: 1,
              clause_text: '3x/wk trash pickup',
              label: 'p.1 §2',
            },
          ],
          evidence_ids: ['44444444-4444-4444-8444-444444444441'],
        },
      ],
      total_claimed_minor: 10000,
      requested_action: 'Issue $100.00 credit',
      recipient_email: 'ar@recology.example',
      attachment_object_ids: [],
    };
    const digest = computePackageDigest(pkg);

    const dispute: DisputeAction = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      org_id: ORG_ID,
      site_id: SITE_ID,
      audit_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      revision_number: 1,
      status: 'ready',
      finding_ids: [],
      package_payload: pkg,
      package_digest: digest,
      recipient_email: 'ar@recology.example',
      recipient_channel: 'local_mailbox',
      expected_version: 1,
      approved_by: null,
      approved_at: null,
      sent_at: null,
      external_ref: null,
      claimed_minor: 10000,
      credited_minor: 0,
      surplus_minor: 0,
      denial_reason: null,
      created_at: '2026-10-10T00:00:00Z',
      updated_at: '2026-10-10T00:00:00Z',
    };

    expect(
      validateDisputeApproval({
        dispute,
        expected_version: 1,
        package_digest: digest,
        guardian_decision: 'PASS',
      }).valid
    ).toBe(true);

    // FIN-03 / FIN-17: Empty lines cannot be approved even with matching digest
    const emptyLinesPkg = { ...pkg, lines: [] };
    expect(() =>
      validateDisputeApproval({
        dispute: {
          ...dispute,
          package_payload: emptyLinesPkg,
          package_digest: computePackageDigest(emptyLinesPkg),
        },
        expected_version: 1,
        package_digest: computePackageDigest(emptyLinesPkg),
        guardian_decision: 'PASS',
      })
    ).toThrow(/positive claimable validated lines/i);

    expect(() =>
      validateDisputeApproval({
        dispute,
        expected_version: 1,
        package_digest: '0'.repeat(64),
        guardian_decision: 'PASS',
      })
    ).toThrow(/digest/i);

    // Partial credit $40 (E01) + excess credit $80 on remaining $60 (E15)
    const partial = reconcileDisputeCredit({
      dispute: { ...dispute, status: 'sent' },
      amount_minor: 4000,
    });
    expect(partial).toMatchObject({
      idempotent_replay: false,
      credit_voucher_key: null,
      applied_credit_minor: 4000,
      surplus_added_minor: 0,
      new_credited_minor: 4000,
      new_surplus_minor: 0,
      remaining_minor: 6000,
      new_status: 'credited_partial',
      line_allocations: [],
    });

    const excess = reconcileDisputeCredit({
      dispute: {
        ...dispute,
        status: 'credited_partial',
        credited_minor: 4000,
        surplus_minor: 0,
      },
      amount_minor: 8000,
    });
    expect(excess).toMatchObject({
      idempotent_replay: false,
      credit_voucher_key: null,
      applied_credit_minor: 6000,
      surplus_added_minor: 2000,
      new_credited_minor: 10000,
      new_surplus_minor: 2000,
      remaining_minor: 0,
      new_status: 'credited_full',
      line_allocations: [],
    });

    // E08: Evidence mutation invalidates approved/queued dispute
    const inv = invalidateDisputeOnEvidenceChange({
      dispute: { ...dispute, status: 'approved' },
      updated_package_payload: { ...pkg, total_claimed_minor: 8000 },
      reason: 'Evidence photo corrected',
      triggered_by_event_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      active_approval_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    });
    expect(inv.invalidated).toBe(true);
    if (inv.invalidated) {
      expect(inv.new_status).toBe('needs_evidence');
      expect(inv.new_expected_version).toBe(2);
      expect(inv.event_payload.prior_digest).toBe(digest);
      expect(inv.event_payload.new_digest).not.toBe(digest);
    }
  });

  it('evaluates deposit claim readiness strictly from site/period-scoped evidence-backed weight tickets', () => {
    const evidenceObj1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const evidenceObj2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';

    const verified1 = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888801',
      ticket_number: 'WT-VER-1',
      raw_weight: 260,
      raw_unit: 'lb',
      normalized_kg: 117.9340162,
      normalized_kg_exact: '117.9340162',
      destination_verified: true,
      destination_evidence_object_id: evidenceObj1,
      requires_destination_evidence_review: false,
      ticket_status: 'verified',
      transfer_date: '2026-10-05',
      dedupe_fingerprint: 'fp-ver-1',
    });

    const verified2 = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888802',
      ticket_number: 'WT-VER-2',
      raw_weight: 200.5,
      raw_unit: 'kg',
      normalized_kg: 200.5,
      normalized_kg_exact: '200.5',
      destination_verified: true,
      destination_evidence_object_id: evidenceObj2,
      requires_destination_evidence_review: false,
      ticket_status: 'verified',
      transfer_date: '2026-10-31',
      dedupe_fingerprint: 'fp-ver-2',
    });

    const dupOfVerified1 = makeWeightTicket({
      ...verified1,
      id: '88888888-8888-4888-8888-888888888803',
      ticket_number: 'WT-VER-1-DUP',
    });

    const missingEvidence = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888804',
      ticket_number: 'WT-NO-EVID',
      destination_verified: true,
      destination_evidence_object_id: null,
      ticket_status: 'verified',
      transfer_date: '2026-10-10',
      dedupe_fingerprint: 'fp-no-evid',
    });

    const flaggedReview = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888805',
      ticket_number: 'WT-REVIEW-FLAG',
      destination_verified: true,
      destination_evidence_object_id: evidenceObj1,
      requires_destination_evidence_review: true,
      ticket_status: 'verified',
      transfer_date: '2026-10-12',
      dedupe_fingerprint: 'fp-review-flag',
    });

    const wrongSite = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888806',
      site_id: OTHER_SITE_ID,
      ticket_number: 'WT-OTHER-SITE',
      destination_verified: true,
      destination_evidence_object_id: evidenceObj1,
      ticket_status: 'verified',
      transfer_date: '2026-10-15',
      dedupe_fingerprint: 'fp-other-site',
    });

    const outOfPeriod = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888807',
      ticket_number: 'WT-OUT-PERIOD',
      destination_verified: true,
      destination_evidence_object_id: evidenceObj1,
      ticket_status: 'verified',
      transfer_date: '2026-11-01',
      dedupe_fingerprint: 'fp-out-period',
    });

    const pendingDest = makeWeightTicket({
      id: '88888888-8888-4888-8888-888888888808',
      ticket_number: 'WT-PENDING',
      destination_verified: false,
      destination_evidence_object_id: evidenceObj1,
      ticket_status: 'pending_destination',
      transfer_date: '2026-10-18',
      dedupe_fingerprint: 'fp-pending',
    });

    // Without eligible verified tickets -> missing_receipt with explicit missing_reasons
    const unbacked = evaluateDepositClaimReadiness({
      tickets: [missingEvidence, flaggedReview, wrongSite, outOfPeriod, pendingDest],
      period_start: '2026-10-01',
      period_end: '2026-10-31',
      site_id: SITE_ID,
      proposed_amount_minor: 50000,
    });
    expect(unbacked.readiness_status).toBe('missing_receipt');
    expect(unbacked.linked_ticket_ids).toEqual([]);
    expect(unbacked.verified_eligible_mass_kg).toBe(0);
    expect(unbacked.missing_reasons).toContain('MISSING_DESTINATION_EVIDENCE:WT-NO-EVID');
    expect(unbacked.missing_reasons).toContain('REQUIRES_DESTINATION_EVIDENCE_REVIEW:WT-REVIEW-FLAG');
    expect(unbacked.missing_reasons).toContain('UNVERIFIED_DESTINATION:WT-PENDING');
    expect(unbacked.missing_reasons).toContain('NO_VERIFIED_ELIGIBLE_TICKETS');

    // With verified evidence-backed tickets -> ready_for_claim & 6dp exact rational mass sum
    const ready = evaluateDepositClaimReadiness({
      tickets: [
        verified1,
        verified2,
        dupOfVerified1,
        missingEvidence,
        flaggedReview,
        wrongSite,
        outOfPeriod,
        pendingDest,
      ],
      period_start: '2026-10-01',
      period_end: '2026-10-31',
      site_id: SITE_ID,
      proposed_amount_minor: 50000,
    });
    expect(ready.readiness_status).toBe('ready_for_claim');
    expect(ready.linked_ticket_ids).toEqual([verified1.id, verified2.id]);
    // 117.9340162 + 200.5 = 318.4340162 -> rounded HALF_UP to 6dp = 318.434016
    expect(ready.verified_eligible_mass_kg).toBe(318.434016);
    expect(ready.missing_reasons).toEqual([]);

    // Zero proposed amount -> missing_receipt even with verified mass
    const zeroAmount = evaluateDepositClaimReadiness({
      tickets: [verified1],
      period_start: '2026-10-01',
      period_end: '2026-10-31',
      site_id: SITE_ID,
      proposed_amount_minor: 0,
    });
    expect(zeroAmount.readiness_status).toBe('missing_receipt');
    expect(zeroAmount.missing_reasons).toContain('NON_POSITIVE_PROPOSED_AMOUNT');
  });
});
