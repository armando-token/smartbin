// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  VeriWasteError,
  type BinPhotoEvidence,
  type RscoAssessmentResult,
  type RscoAuditLevel,
  type RscoContaminationCheck,
  type RscoEligibilityStatus,
  type RscoMeasuredSampleDto,
} from '../contracts/index.ts';
import {
  divRational,
  mulRational,
  rational,
  rationalFromNumber,
  roundRationalToFixed,
} from './money.ts';

export const RSCO_CONTAMINATION_THRESHOLDS_PCT = {
  compost: 5,
  recycling: 10,
  trash: 25,
} as const;

export const RSCO_UNCOMPACTED_THRESHOLD_CY_WEEK = 40;

export type RscoProhibitedMaterial = 'glass_in_compost' | 'e_waste' | 'hazmat';
export type RscoStream = 'compost' | 'recycling' | 'trash';
export type RscoMeasurementInputSource =
  | 'measured_sample'
  | 'unmeasured_visual_only'
  | 'none';
export type RscoBoundaryComparison = 'below' | 'at_boundary' | 'above' | 'unmeasured';

const DISALLOWED_PIXEL_UNITS = new Set([
  'px',
  'pixel',
  'pixels',
  'px_area',
  'pixel_area',
  'pct_pixel_area',
  'image_area',
]);

function normalizeUnitToken(unit: string): string {
  return unit.trim().toLowerCase();
}

export interface RscoMeasuredSampleInput {
  readonly sample_id?: string | null;
  readonly site_id: string;
  readonly stream: RscoStream;
  readonly period_start?: string;
  readonly period_end?: string;
  readonly sample_method: string;
  readonly sample_unit: string;
  readonly numerator_unit?: string | null;
  readonly denominator_unit?: string | null;
  readonly sample_site_id?: string | null;
  readonly sample_stream?: RscoStream | null;
  readonly measured_numerator: number;
  readonly measured_denominator: number;
  readonly audit_level?: RscoAuditLevel;
  readonly artifact_id?: string | null;
  /**
   * Controls equality boundary (`observed_pct === threshold_pct`):
   * - `true`: `>= threshold` exceeds
   * - `false`: `> threshold` exceeds
   * - `null` or `undefined`: equality boundary is unresolved and MUST route to review
   */
  readonly equality_boundary_exceeds?: boolean | null;
  readonly has_contradictory_evidence?: boolean;
}

export interface RscoMeasuredSampleEvaluation {
  readonly sample_id: string | null;
  readonly site_id: string;
  readonly stream: RscoStream;
  readonly sample_method: string;
  readonly sample_unit: string;
  readonly measured_numerator: number;
  readonly measured_denominator: number;
  readonly observed_contamination_pct: number;
  readonly measurement_source: 'measured_sample';
  readonly threshold_pct: number;
  readonly boundary_comparison: 'below' | 'at_boundary' | 'above';
  readonly exceeds_threshold: boolean;
  readonly requires_review: boolean;
  readonly review_reasons: readonly string[];
  readonly applied_rule: string;
  readonly can_claim_official_audit: false;
  readonly audit_level_recorded: RscoAuditLevel;
}

export function evaluateMeasuredSample(
  input: RscoMeasuredSampleInput
): RscoMeasuredSampleEvaluation {
  const method = input.sample_method.trim();
  const unit = input.sample_unit.trim();
  if (!method) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'RSCO measured sample requires non-empty sample_method');
  }
  if (!unit) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'RSCO measured sample requires non-empty sample_unit');
  }

  const normalizedSampleUnit = normalizeUnitToken(unit);
  if (DISALLOWED_PIXEL_UNITS.has(normalizedSampleUnit)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Pixel-area unit "${unit}" cannot be converted to container volume/mass contamination percentage`
    );
  }

  if (input.numerator_unit !== undefined && input.numerator_unit !== null) {
    const normNum = normalizeUnitToken(input.numerator_unit);
    if (DISALLOWED_PIXEL_UNITS.has(normNum) || normNum !== normalizedSampleUnit) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `RSCO numerator unit "${input.numerator_unit}" must match sample unit "${unit}"`
      );
    }
  }
  if (input.denominator_unit !== undefined && input.denominator_unit !== null) {
    const normDen = normalizeUnitToken(input.denominator_unit);
    if (DISALLOWED_PIXEL_UNITS.has(normDen) || normDen !== normalizedSampleUnit) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `RSCO denominator unit "${input.denominator_unit}" must match sample unit "${unit}"`
      );
    }
  }
  if (input.sample_site_id !== undefined && input.sample_site_id !== null && input.sample_site_id !== input.site_id) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `RSCO sample site scope "${input.sample_site_id}" does not match target site "${input.site_id}"`
    );
  }
  if (input.sample_stream !== undefined && input.sample_stream !== null && input.sample_stream !== input.stream) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `RSCO sample stream "${input.sample_stream}" does not match target stream "${input.stream}"`
    );
  }

  if (!Number.isFinite(input.measured_numerator) || input.measured_numerator < 0) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'measured_numerator must be a finite non-negative number');
  }
  if (!Number.isFinite(input.measured_denominator) || input.measured_denominator <= 0) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'measured_denominator must be a finite positive number');
  }
  if (input.measured_numerator > input.measured_denominator) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      'measured_numerator cannot exceed measured_denominator in RSCO sample'
    );
  }

  const ratio = divRational(
    rationalFromNumber(input.measured_numerator),
    rationalFromNumber(input.measured_denominator)
  );
  const pct = roundRationalToFixed(mulRational(ratio, rational(100n, 1n)), 4);
  const threshold = RSCO_CONTAMINATION_THRESHOLDS_PCT[input.stream];

  const reviewReasons: string[] = [];
  let boundaryComparison: 'below' | 'at_boundary' | 'above';
  let exceedsThreshold = false;
  let appliedRule = `${input.stream}: strictly_gt_${threshold}pct`;

  if (pct < threshold) {
    boundaryComparison = 'below';
    exceedsThreshold = false;
    appliedRule = `${input.stream}: ${pct}% < ${threshold}% (compliant)`;
  } else if (pct > threshold) {
    boundaryComparison = 'above';
    exceedsThreshold = true;
    appliedRule = `${input.stream}: ${pct}% > ${threshold}% (exceeds_threshold)`;
  } else {
    boundaryComparison = 'at_boundary';
    if (input.equality_boundary_exceeds === true) {
      exceedsThreshold = true;
      appliedRule = `${input.stream}: ${pct}% == ${threshold}% (inclusive_threshold_exceeded)`;
    } else if (input.equality_boundary_exceeds === false) {
      exceedsThreshold = false;
      appliedRule = `${input.stream}: ${pct}% == ${threshold}% (strict_gt_compliant)`;
    } else {
      exceedsThreshold = false;
      appliedRule = `${input.stream}: ${pct}% == ${threshold}% (equality_unresolved_requires_review)`;
      reviewReasons.push('UNRESOLVED_EQUALITY_BOUNDARY_REQUIRES_REVIEW');
    }
  }

  if (input.has_contradictory_evidence) {
    reviewReasons.push('CONTRADICTORY_SAMPLE_EVIDENCE_REQUIRES_REVIEW');
  }

  // Sample evaluation NEVER claims official municipal audit status on its own
  const recordedLevel: RscoAuditLevel =
    input.audit_level === 'official_audit' ? 'self_assessment' : (input.audit_level ?? 'self_assessment');

  return {
    sample_id: input.sample_id ?? null,
    site_id: input.site_id,
    stream: input.stream,
    sample_method: method,
    sample_unit: unit,
    measured_numerator: input.measured_numerator,
    measured_denominator: input.measured_denominator,
    observed_contamination_pct: pct,
    measurement_source: 'measured_sample',
    threshold_pct: threshold,
    boundary_comparison: boundaryComparison,
    exceeds_threshold: exceedsThreshold,
    requires_review: reviewReasons.length > 0,
    review_reasons: reviewReasons,
    applied_rule: appliedRule,
    can_claim_official_audit: false,
    audit_level_recorded: recordedLevel,
  };
}

export interface RscoStreamObservation {
  readonly stream: RscoStream;
  readonly observed_contamination_pct: number | null;
  readonly measurement_source?: RscoMeasurementInputSource;
  readonly sample_id?: string | null;
  readonly sample_method?: string | null;
  readonly sample_unit?: string | null;
  readonly measured_numerator?: number | null;
  readonly measured_denominator?: number | null;
  readonly prohibited_materials_detected?: readonly RscoProhibitedMaterial[];
  readonly visual_prohibited_materials?: readonly RscoProhibitedMaterial[];
  readonly is_occluded?: boolean;
  readonly equality_boundary_exceeds?: boolean | null;
  readonly has_contradictory_evidence?: boolean;
}

export interface RscoContaminationCheckEvaluation extends RscoContaminationCheck {
  readonly measurement_source: 'measured_sample' | 'unmeasured_visual_only';
  readonly visual_prohibited_materials: readonly RscoProhibitedMaterial[];
  readonly requires_corrective_action: boolean;
  readonly boundary_comparison: RscoBoundaryComparison;
  readonly requires_review: boolean;
  readonly review_reasons: readonly string[];
  readonly uncertainty_preserved: boolean;
}

export interface RscoAccountEvaluation extends RscoAssessmentResult {
  readonly requires_eligibility_review: boolean;
  readonly requires_corrective_action: boolean;
  readonly has_unmeasured_observations: boolean;
  readonly has_unresolved_boundary_review: boolean;
  readonly contamination_checks: RscoContaminationCheckEvaluation[];
}

export interface EvaluateRscoInput {
  readonly site_id: string;
  readonly has_compactor: boolean | 'unknown' | null;
  readonly has_roll_off_compactor?: boolean;
  readonly uncompacted_weekly_cy: number | null;
  readonly service_data_complete: boolean;
  readonly audit_level: RscoAuditLevel;
  readonly official_municipal_audit_verified?: boolean;
  readonly equality_boundary_exceeds?: boolean | null;
  readonly stream_observations?: readonly RscoStreamObservation[];
  readonly has_ambiguous_boundary?: boolean;
}

export function evaluateRscoAccount(input: EvaluateRscoInput): RscoAccountEvaluation {
  let eligibilityStatus: RscoEligibilityStatus = 'PENDING_ELIGIBILITY';
  let eligibilityReason = 'INCOMPLETE_SERVICE_CONFIGURATION';
  let requiresEligibilityReview = false;

  const normalizedCompactor: boolean | null =
    input.has_roll_off_compactor === true
      ? true
      : input.has_compactor === 'unknown' || input.has_compactor === null
        ? null
        : input.has_compactor;

  if (normalizedCompactor === true) {
    eligibilityStatus = 'ELIGIBLE';
    eligibilityReason = 'ROLL_OFF_COMPACTOR_ACTIVE';
  } else if (normalizedCompactor === null) {
    eligibilityStatus = 'PENDING_ELIGIBILITY';
    eligibilityReason = 'COMPACTOR_STATUS_UNKNOWN_REQUIRES_DETERMINATION';
    requiresEligibilityReview = true;
  } else if (!input.service_data_complete || input.uncompacted_weekly_cy === null) {
    eligibilityStatus = 'PENDING_ELIGIBILITY';
    eligibilityReason = 'SERVICE_DATA_INCOMPLETE';
    requiresEligibilityReview = true;
  } else if (input.uncompacted_weekly_cy >= RSCO_UNCOMPACTED_THRESHOLD_CY_WEEK) {
    eligibilityStatus = 'ELIGIBLE';
    eligibilityReason = 'UNCOMPACTED_WEEKLY_CY_AT_OR_ABOVE_40';
  } else {
    eligibilityStatus = 'PENDING_ELIGIBILITY';
    eligibilityReason = 'UNCOMPACTED_WEEKLY_CY_BELOW_40';
  }

  const checks: RscoContaminationCheckEvaluation[] = (input.stream_observations ?? []).map((obs) => {
    const threshold = RSCO_CONTAMINATION_THRESHOLDS_PCT[obs.stream];
    const prohibitedSet = new Set<RscoProhibitedMaterial>([
      ...(obs.prohibited_materials_detected ?? []),
      ...(obs.visual_prohibited_materials ?? []),
    ]);
    const prohibited = [...prohibitedSet];
    const visualProhibited = [...(obs.visual_prohibited_materials ?? prohibited)];

    // If measured numerator/denominator are supplied without pixel units, evaluate via evaluateMeasuredSample
    const hasExplicitRatio =
      obs.measured_numerator !== undefined &&
      obs.measured_numerator !== null &&
      obs.measured_denominator !== undefined &&
      obs.measured_denominator !== null &&
      Boolean(obs.sample_method) &&
      Boolean(obs.sample_unit);

    const requestedUnmeasured =
      obs.measurement_source === 'unmeasured_visual_only' ||
      obs.measurement_source === 'none' ||
      (obs.observed_contamination_pct === null && !hasExplicitRatio);

    if (requestedUnmeasured) {
      const reviewReasons: string[] = [];
      if (prohibited.length > 0) {
        reviewReasons.push('VISUAL_PROHIBITED_MATERIAL_REQUIRES_CORRECTIVE_ACTION');
      }
      if (obs.is_occluded) {
        reviewReasons.push('OCCLUDED_OR_UNMEASURED_UNCERTAINTY_PRESERVED');
      }
      const requiresCorrectiveAction = prohibited.length > 0;
      return {
        stream: obs.stream,
        observed_contamination_pct: null, // NEVER invent 15% or 0% from photo labels!
        measurement_source: 'unmeasured_visual_only',
        sample_id: obs.sample_id ?? null,
        sample_method: obs.sample_method ?? null,
        sample_unit: obs.sample_unit ?? null,
        threshold_pct: threshold,
        exceeds_threshold: prohibited.length > 0,
        prohibited_materials_detected: prohibited,
        visual_prohibited_materials: visualProhibited,
        requires_corrective_action: requiresCorrectiveAction,
        boundary_comparison: 'unmeasured',
        requires_review: reviewReasons.length > 0,
        review_reasons: reviewReasons,
        uncertainty_preserved: true,
      };
    }

    if (hasExplicitRatio) {
      const sampleEval = evaluateMeasuredSample({
        sample_id: obs.sample_id ?? null,
        site_id: input.site_id,
        stream: obs.stream,
        sample_method: obs.sample_method!,
        sample_unit: obs.sample_unit!,
        measured_numerator: obs.measured_numerator!,
        measured_denominator: obs.measured_denominator!,
        audit_level: input.audit_level,
        equality_boundary_exceeds:
          obs.equality_boundary_exceeds ?? input.equality_boundary_exceeds,
        has_contradictory_evidence: obs.has_contradictory_evidence,
      });
      const reviewReasons = [...sampleEval.review_reasons];
      if (prohibited.length > 0) {
        reviewReasons.push('PROHIBITED_MATERIAL_REQUIRES_CORRECTIVE_ACTION');
      }
      const exceeds = sampleEval.exceeds_threshold || prohibited.length > 0;
      return {
        stream: obs.stream,
        observed_contamination_pct: sampleEval.observed_contamination_pct,
        measurement_source: 'measured_sample',
        sample_id: sampleEval.sample_id,
        sample_method: sampleEval.sample_method,
        sample_unit: sampleEval.sample_unit,
        threshold_pct: threshold,
        exceeds_threshold: exceeds,
        prohibited_materials_detected: prohibited,
        visual_prohibited_materials: visualProhibited,
        requires_corrective_action: exceeds || prohibited.length > 0,
        boundary_comparison: sampleEval.boundary_comparison,
        requires_review: sampleEval.requires_review || obs.is_occluded === true,
        review_reasons: reviewReasons,
        uncertainty_preserved: Boolean(obs.is_occluded),
      };
    }

    // Explicit numeric percentage from measured_sample
    const pct = obs.observed_contamination_pct;
    if (pct === null || !Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `Invalid observed_contamination_pct "${String(pct)}" for measured_sample`
      );
    }

    const reviewReasons: string[] = [];
    let boundaryComparison: RscoBoundaryComparison;
    let exceedsByPct = false;
    if (pct < threshold) {
      boundaryComparison = 'below';
    } else if (pct > threshold) {
      boundaryComparison = 'above';
      exceedsByPct = true;
    } else {
      boundaryComparison = 'at_boundary';
      const eqRule = obs.equality_boundary_exceeds ?? input.equality_boundary_exceeds;
      if (eqRule === true) {
        exceedsByPct = true;
      } else if (eqRule === false) {
        exceedsByPct = false;
      } else {
        reviewReasons.push('UNRESOLVED_EQUALITY_BOUNDARY_REQUIRES_REVIEW');
      }
    }
    if (obs.has_contradictory_evidence) {
      reviewReasons.push('CONTRADICTORY_SAMPLE_EVIDENCE_REQUIRES_REVIEW');
    }

    const exceeds = exceedsByPct || prohibited.length > 0;
    return {
      stream: obs.stream,
      observed_contamination_pct: pct,
      measurement_source: 'measured_sample',
      sample_id: obs.sample_id ?? null,
      sample_method: obs.sample_method ?? null,
      sample_unit: obs.sample_unit ?? null,
      threshold_pct: threshold,
      exceeds_threshold: exceeds,
      prohibited_materials_detected: prohibited,
      visual_prohibited_materials: visualProhibited,
      requires_corrective_action: exceeds || prohibited.length > 0,
      boundary_comparison: boundaryComparison,
      requires_review: reviewReasons.length > 0,
      review_reasons: reviewReasons,
      uncertainty_preserved: false,
    };
  });

  const hasUnmeasuredObservations = checks.some(
    (c) => c.measurement_source === 'unmeasured_visual_only'
  );
  const hasUnresolvedBoundaryReview = checks.some((c) => c.requires_review);
  const requiresCorrectiveAction = checks.some((c) => c.requires_corrective_action);

  const canClaimOfficialAudit =
    input.audit_level === 'official_audit' &&
    input.official_municipal_audit_verified !== false &&
    eligibilityStatus === 'ELIGIBLE' &&
    !hasUnresolvedBoundaryReview &&
    !hasUnmeasuredObservations;

  const requiresZwfEscalation =
    Boolean(input.has_ambiguous_boundary) ||
    requiresEligibilityReview ||
    eligibilityStatus === 'PENDING_ELIGIBILITY' ||
    hasUnresolvedBoundaryReview ||
    checks.some((c) => c.exceeds_threshold || c.requires_corrective_action);

  return {
    site_id: input.site_id,
    eligibility_status: eligibilityStatus,
    eligibility_reason: eligibilityReason,
    has_compactor: normalizedCompactor,
    uncompacted_weekly_cy: input.uncompacted_weekly_cy,
    audit_level: input.audit_level,
    can_claim_official_audit: canClaimOfficialAudit,
    requires_zwf_escalation: requiresZwfEscalation,
    requires_eligibility_review: requiresEligibilityReview,
    requires_corrective_action: requiresCorrectiveAction,
    has_unmeasured_observations: hasUnmeasuredObservations,
    has_unresolved_boundary_review: hasUnresolvedBoundaryReview,
    contamination_checks: checks,
  };
}

export function buildRscoStreamObservationsFromEvidence(params: {
  readonly photos: readonly BinPhotoEvidence[];
  readonly measured_samples?: readonly RscoMeasuredSampleDto[];
  readonly equality_boundary_exceeds?: boolean | null;
}): RscoStreamObservation[] {
  const streams: RscoStream[] = ['compost', 'recycling', 'trash'];
  const visualMap = new Map<
    RscoStream,
    { prohibited: Set<RscoProhibitedMaterial>; occluded: boolean; hasPhoto: boolean }
  >();

  for (const ev of params.photos) {
    if (ev.stream !== 'compost' && ev.stream !== 'recycling' && ev.stream !== 'trash') {
      continue;
    }
    if (ev.confirmation_status === 'rejected_duplicate' || ev.confirmation_status === 'rejected_out_of_scope') {
      continue;
    }
    if (!visualMap.has(ev.stream)) {
      visualMap.set(ev.stream, { prohibited: new Set(), occluded: false, hasPhoto: true });
    }
    const bucket = visualMap.get(ev.stream)!;
    if (ev.quality_status === 'occluded' || ev.quality_status === 'blurry' || ev.quality_status === 'dark') {
      bucket.occluded = true;
    }
    const labels = ev.confirmed_labels ?? ev.proposed_labels;
    for (const lbl of labels) {
      if (lbl.material_code === 'CONTAM_GLASS_IN_COMPOST' || lbl.material_code === 'glass_in_compost') {
        bucket.prohibited.add('glass_in_compost');
      } else if (lbl.material_code.startsWith('EWASTE') || lbl.material_code === 'e_waste') {
        bucket.prohibited.add('e_waste');
      } else if (lbl.material_code.startsWith('HAZMAT') || lbl.material_code === 'hazmat') {
        bucket.prohibited.add('hazmat');
      }
    }
  }

  const latestSampleByStream = new Map<RscoStream, RscoMeasuredSampleDto>();
  for (const s of params.measured_samples ?? []) {
    const existing = latestSampleByStream.get(s.stream);
    if (!existing || s.created_at > existing.created_at) {
      latestSampleByStream.set(s.stream, s);
    }
  }

  const out: RscoStreamObservation[] = [];
  for (const stream of streams) {
    const visual = visualMap.get(stream);
    const sample = latestSampleByStream.get(stream);
    if (!visual && !sample) continue;

    const visualProhibited = visual ? [...visual.prohibited] : [];
    if (sample) {
      out.push({
        stream,
        observed_contamination_pct: sample.observed_contamination_pct,
        measurement_source: 'measured_sample',
        sample_id: sample.id,
        sample_method: sample.sample_method,
        sample_unit: sample.sample_unit,
        measured_numerator: sample.measured_numerator,
        measured_denominator: sample.measured_denominator,
        prohibited_materials_detected: visualProhibited,
        visual_prohibited_materials: visualProhibited,
        is_occluded: visual?.occluded ?? false,
        equality_boundary_exceeds: params.equality_boundary_exceeds,
      });
    } else {
      out.push({
        stream,
        observed_contamination_pct: null,
        measurement_source: 'unmeasured_visual_only',
        prohibited_materials_detected: visualProhibited,
        visual_prohibited_materials: visualProhibited,
        is_occluded: visual?.occluded ?? false,
      });
    }
  }

  return out;
}
