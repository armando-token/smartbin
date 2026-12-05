// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import type {
  BinPhotoEvidence,
  ContractRule,
  ServiceEvent,
  ThreeWayMatchSignal,
  WasteStream,
  WeightTicket,
} from '../contracts/index.ts';
import {
  civilDiffDays,
  getTimezoneOffsetMinutes,
  isDateInInclusiveRange,
  parseIsoUtcTimestampMs,
  utcIsoToLocalParts,
} from './calendar.ts';

export const CLOCK_SKEW_WARNING_THRESHOLD_MS = 120_000;

export interface CaptureTimingContext {
  readonly id?: string;
  readonly device_timestamp_utc: string;
  readonly server_received_at?: string | null;
  readonly clock_skew_ms?: number | null;
  readonly clock_skew_warning?: boolean;
}

export interface TimestampAmbiguityAnalysis {
  readonly device_timestamp_utc: string;
  readonly server_received_at: string | null;
  readonly clock_skew_ms: number | null;
  readonly clock_skew_warning: boolean;
  readonly dst_ambiguous_hour: boolean;
  readonly local_civil_date: string;
  readonly local_offset_minutes: number;
}

export function analyzeTimestampAmbiguity(params: {
  readonly timestamp_utc: string;
  readonly server_received_at?: string | null;
  readonly clock_skew_ms?: number | null;
  readonly clock_skew_warning?: boolean;
  readonly timezone?: string;
  readonly clock_skew_threshold_ms?: number;
}): TimestampAmbiguityAnalysis {
  const timezone = params.timezone ?? 'America/Los_Angeles';
  const thresholdMs = params.clock_skew_threshold_ms ?? CLOCK_SKEW_WARNING_THRESHOLD_MS;
  const deviceMs = parseIsoUtcTimestampMs(params.timestamp_utc);
  const localParts = utcIsoToLocalParts(params.timestamp_utc, timezone);

  const offsetAtT = localParts.offset_minutes;
  const offsetBefore = getTimezoneOffsetMinutes(deviceMs - 3_600_000, timezone);
  const offsetAfter = getTimezoneOffsetMinutes(deviceMs + 3_600_000, timezone);

  let dstAmbiguousHour = false;
  if (offsetBefore > offsetAtT) {
    const dropMs = (offsetBefore - offsetAtT) * 60_000;
    dstAmbiguousHour = getTimezoneOffsetMinutes(deviceMs - dropMs, timezone) > offsetAtT;
  }
  if (!dstAmbiguousHour && offsetAtT > offsetAfter) {
    const dropMs = (offsetAtT - offsetAfter) * 60_000;
    dstAmbiguousHour = offsetAtT > getTimezoneOffsetMinutes(deviceMs + dropMs, timezone);
  }

  let clockSkewMs: number | null = params.clock_skew_ms ?? null;
  if (clockSkewMs === null && params.server_received_at) {
    const serverMs = parseIsoUtcTimestampMs(params.server_received_at);
    clockSkewMs = deviceMs - serverMs;
  }

  const clockSkewWarning =
    params.clock_skew_warning === true ||
    (clockSkewMs !== null && Math.abs(clockSkewMs) > thresholdMs);

  const localCivilDate = `${localParts.year.toString().padStart(4, '0')}-${localParts.month.toString().padStart(2, '0')}-${localParts.day.toString().padStart(2, '0')}`;

  return {
    device_timestamp_utc: params.timestamp_utc,
    server_received_at: params.server_received_at ?? null,
    clock_skew_ms: clockSkewMs,
    clock_skew_warning: clockSkewWarning,
    dst_ambiguous_hour: dstAmbiguousHour,
    local_civil_date: localCivilDate,
    local_offset_minutes: localParts.offset_minutes,
  };
}

export type ServiceLinkagePhase =
  | 'NOT_REQUIRED'
  | 'PRE_SERVICE'
  | 'CORROBORATED'
  | 'AMBIGUOUS'
  | 'CONTRADICTORY'
  | 'OUT_OF_SCOPE'
  | 'MISSING_EVIDENCE';

export interface ThreeWayMatchInput {
  readonly site_id: string;
  readonly site_timezone?: string;
  readonly line: {
    readonly id: string;
    readonly service_date: string | null;
    readonly stream: WasteStream;
    readonly bin_id?: string | null;
    readonly batch_id?: string | null;
    readonly requires_physical_evidence: boolean;
  };
  readonly contract_rule: ContractRule | null;
  readonly service_events: readonly ServiceEvent[];
  readonly photo_evidences: readonly BinPhotoEvidence[];
  readonly weight_tickets: readonly WeightTicket[];
  readonly capture_timings?: readonly CaptureTimingContext[];
  readonly date_tolerance_days?: number;
  readonly clock_skew_threshold_ms?: number;
  readonly resolved_choice?: {
    readonly selected_service_event_id?: string | null;
    readonly selected_photo_id?: string | null;
    readonly selected_ticket_id?: string | null;
    readonly resolution_reason: string;
  } | null;
}

export interface ThreeWayMatchEvaluation extends ThreeWayMatchSignal {
  readonly service_linkage_phase: ServiceLinkagePhase;
  readonly clock_skew_warning: boolean;
  readonly dst_ambiguous_hour: boolean;
  readonly timing_analyses: readonly TimestampAmbiguityAnalysis[];
}

export function evaluateThreeWayMatch(input: ThreeWayMatchInput): ThreeWayMatchEvaluation {
  const toleranceDays = input.date_tolerance_days ?? 1;
  const timezone = input.site_timezone ?? 'America/Los_Angeles';
  const reasons: string[] = [];
  const excludedDuplicateIds: string[] = [];
  const outOfScopeIds: string[] = [];

  // 1. Contract check
  const contractMatches =
    input.contract_rule !== null &&
    (input.contract_rule.site_id === input.site_id || input.contract_rule.site_id === null) &&
    input.contract_rule.status === 'approved' &&
    (input.line.service_date === null ||
      isDateInInclusiveRange(
        input.line.service_date,
        input.contract_rule.effective_from,
        input.contract_rule.effective_to
      ));

  if (!contractMatches) {
    reasons.push('CONTRACT_RULE_MISSING_OR_OUT_OF_EFFECTIVE_WINDOW');
  }

  if (!input.line.requires_physical_evidence && contractMatches) {
    return {
      contract_rule_id: input.contract_rule!.id,
      invoice_line_id: input.line.id,
      service_event_id: null,
      photo_evidence_ids: [],
      weight_ticket_ids: [],
      match_status: 'NOT_REQUIRED',
      confidence: 1,
      candidate_ids: [],
      reasons: ['PHYSICAL_EVIDENCE_NOT_REQUIRED_BY_RULE'],
      excluded_duplicate_ids: [],
      out_of_scope_ids: [],
      service_linkage_phase: 'NOT_REQUIRED',
      clock_skew_warning: false,
      dst_ambiguous_hour: false,
      timing_analyses: [],
    };
  }

  // 2. Scope & SHA-256 deduplication for photo evidence
  const seenHashes = new Map<string, string>();
  const validPhotos: BinPhotoEvidence[] = [];
  const lowQualityPhotos: BinPhotoEvidence[] = [];

  // Sort deterministically by captured_at_utc ascending so original capture wins over duplicate re-upload
  const sortedPhotos = [...input.photo_evidences].sort((a, b) =>
    a.captured_at_utc.localeCompare(b.captured_at_utc)
  );

  for (const photo of sortedPhotos) {
    if (photo.confirmation_status === 'rejected_duplicate') {
      excludedDuplicateIds.push(photo.id);
      reasons.push(`EXCLUDED_MARKED_DUPLICATE:${photo.id}`);
      continue;
    }
    if (photo.confirmation_status === 'rejected_out_of_scope') {
      outOfScopeIds.push(photo.id);
      reasons.push(`OUT_OF_SCOPE_MARKED:${photo.id}`);
      continue;
    }

    if (photo.site_id !== input.site_id) {
      outOfScopeIds.push(photo.id);
      reasons.push(`OUT_OF_SCOPE_WRONG_SITE:${photo.id}`);
      continue;
    }

    if (input.line.bin_id && photo.bin_id !== input.line.bin_id) {
      outOfScopeIds.push(photo.id);
      reasons.push(`OUT_OF_SCOPE_WRONG_BIN:${photo.id}`);
      continue;
    }

    if (input.line.service_date !== null) {
      const dayDelta = Math.abs(
        civilDiffDays(photo.captured_local_date, input.line.service_date)
      );
      if (dayDelta > toleranceDays) {
        outOfScopeIds.push(photo.id);
        reasons.push(`OUT_OF_SCOPE_DATE_MISMATCH:${photo.id}`);
        continue;
      }
    }

    // Deduplicate exact SHA-256 within site/window
    const existingId = seenHashes.get(photo.image_sha256);
    if (existingId !== undefined) {
      excludedDuplicateIds.push(photo.id);
      reasons.push(`EXCLUDED_EXACT_SHA256_DUPLICATE:${photo.id}->${existingId}`);
      continue;
    }
    seenHashes.set(photo.image_sha256, photo.id);

    if (photo.quality_status !== 'ok' || photo.confirmation_status === 'abstained') {
      lowQualityPhotos.push(photo);
      reasons.push(`LOW_QUALITY_OR_ABSTAINED_PHOTO:${photo.id}:${photo.quality_status}`);
      continue;
    }

    validPhotos.push(photo);
  }

  // Analyze clock-skew and DST fold ambiguity across capture timings & valid photos
  const timingAnalyses: TimestampAmbiguityAnalysis[] = [];
  for (const ct of input.capture_timings ?? []) {
    timingAnalyses.push(
      analyzeTimestampAmbiguity({
        timestamp_utc: ct.device_timestamp_utc,
        server_received_at: ct.server_received_at ?? null,
        clock_skew_ms: ct.clock_skew_ms ?? null,
        clock_skew_warning: ct.clock_skew_warning,
        timezone,
        clock_skew_threshold_ms: input.clock_skew_threshold_ms,
      })
    );
  }
  for (const photo of validPhotos) {
    timingAnalyses.push(
      analyzeTimestampAmbiguity({
        timestamp_utc: photo.captured_at_utc,
        timezone,
        clock_skew_threshold_ms: input.clock_skew_threshold_ms,
      })
    );
  }

  const hasClockSkewWarning = timingAnalyses.some((t) => t.clock_skew_warning);
  const hasDstAmbiguousHour = timingAnalyses.some((t) => t.dst_ambiguous_hour);
  if (hasClockSkewWarning) {
    reasons.push('CLOCK_SKEW_WARNING');
  }
  if (hasDstAmbiguousHour) {
    reasons.push('DST_AMBIGUOUS_HOUR');
  }

  // 3. Scope check for weight tickets & service events
  const validTickets: WeightTicket[] = [];
  const seenTicketFingerprints = new Set<string>();
  for (const ticket of input.weight_tickets) {
    if (ticket.site_id !== input.site_id) {
      outOfScopeIds.push(ticket.id);
      reasons.push(`OUT_OF_SCOPE_TICKET_SITE:${ticket.id}`);
      continue;
    }
    if (input.line.batch_id && ticket.batch_id && ticket.batch_id !== input.line.batch_id) {
      outOfScopeIds.push(ticket.id);
      reasons.push(`OUT_OF_SCOPE_TICKET_BATCH:${ticket.id}`);
      continue;
    }
    if (input.line.service_date !== null) {
      const dayDelta = Math.abs(
        civilDiffDays(ticket.transfer_date, input.line.service_date)
      );
      if (dayDelta > toleranceDays) {
        outOfScopeIds.push(ticket.id);
        reasons.push(`OUT_OF_SCOPE_TICKET_DATE:${ticket.id}`);
        continue;
      }
    }
    if (seenTicketFingerprints.has(ticket.dedupe_fingerprint)) {
      excludedDuplicateIds.push(ticket.id);
      reasons.push(`EXCLUDED_DUPLICATE_TICKET:${ticket.id}`);
      continue;
    }
    seenTicketFingerprints.add(ticket.dedupe_fingerprint);
    validTickets.push(ticket);
  }

  // Service event matching:
  // Exact date matches by default; when clock-skew or DST ambiguity exists, expand to +/- toleranceDays
  // so competing candidate service events in the ambiguous window cannot be silently auto-linked.
  const exactDateServiceEvents: ServiceEvent[] = [];
  const windowServiceEvents: ServiceEvent[] = [];
  for (const ev of input.service_events) {
    if (ev.site_id !== input.site_id) continue;
    if (input.line.bin_id && ev.bin_id !== input.line.bin_id) continue;
    if (
      input.line.stream !== 'unknown' &&
      ev.stream !== 'unknown' &&
      ev.stream !== input.line.stream
    ) {
      continue;
    }
    if (input.line.service_date === null) {
      exactDateServiceEvents.push(ev);
      windowServiceEvents.push(ev);
      continue;
    }
    const dayDelta = Math.abs(civilDiffDays(ev.service_date, input.line.service_date));
    if (dayDelta === 0) {
      exactDateServiceEvents.push(ev);
      windowServiceEvents.push(ev);
    } else if (dayDelta <= toleranceDays) {
      windowServiceEvents.push(ev);
    }
  }

  const candidateServiceEvents =
    hasClockSkewWarning || hasDstAmbiguousHour
      ? windowServiceEvents
      : exactDateServiceEvents.length > 0
        ? exactDateServiceEvents
        : windowServiceEvents.length > 1
          ? windowServiceEvents
          : [];

  // 4. Check for contradictions
  const hasMissedOrCancelledService = exactDateServiceEvents.some(
    (ev) => ev.status === 'missed' || ev.status === 'cancelled'
  );
  const hasPostPickupFull = validPhotos.some(
    (p) =>
      p.phase === 'post_pickup' &&
      (p.fill_band === '75_100' || p.fill_band === 'overflow')
  );
  const hasStreamMismatch = validPhotos.some(
    (p) =>
      input.line.stream !== 'unknown' &&
      p.stream !== 'unknown' &&
      p.stream !== input.line.stream
  );

  if (hasMissedOrCancelledService || hasPostPickupFull || hasStreamMismatch) {
    if (hasMissedOrCancelledService) reasons.push('CONTRADICTION_SERVICE_MISSED_OR_CANCELLED');
    if (hasPostPickupFull) reasons.push('CONTRADICTION_POST_PICKUP_STILL_FULL_OR_OVERFLOW');
    if (hasStreamMismatch) reasons.push('CONTRADICTION_PHOTO_STREAM_MISMATCH');

    return {
      contract_rule_id: input.contract_rule?.id ?? null,
      invoice_line_id: input.line.id,
      service_event_id: exactDateServiceEvents[0]?.id ?? null,
      photo_evidence_ids: validPhotos.map((p) => p.id),
      weight_ticket_ids: validTickets.map((t) => t.id),
      match_status: 'CONTRADICTORY',
      confidence: 0.2,
      candidate_ids: [
        ...exactDateServiceEvents.map((ev) => ev.id),
        ...validPhotos.map((p) => p.id),
        ...validTickets.map((t) => t.id),
      ],
      reasons,
      excluded_duplicate_ids: excludedDuplicateIds,
      out_of_scope_ids: outOfScopeIds,
      service_linkage_phase: 'CONTRADICTORY',
      clock_skew_warning: hasClockSkewWarning,
      dst_ambiguous_hour: hasDstAmbiguousHour,
      timing_analyses: timingAnalyses,
    };
  }

  // 5. If all submitted evidence was out-of-scope and nothing valid remains
  if (
    validPhotos.length === 0 &&
    validTickets.length === 0 &&
    candidateServiceEvents.length === 0 &&
    outOfScopeIds.length > 0
  ) {
    return {
      contract_rule_id: input.contract_rule?.id ?? null,
      invoice_line_id: input.line.id,
      service_event_id: null,
      photo_evidence_ids: [],
      weight_ticket_ids: [],
      match_status: 'BLOCKED_OUT_OF_SCOPE',
      confidence: 0,
      candidate_ids: [],
      reasons,
      excluded_duplicate_ids: excludedDuplicateIds,
      out_of_scope_ids: outOfScopeIds,
      service_linkage_phase: 'OUT_OF_SCOPE',
      clock_skew_warning: hasClockSkewWarning,
      dst_ambiguous_hour: hasDstAmbiguousHour,
      timing_analyses: timingAnalyses,
    };
  }

  // 6. Check tied competing candidates (service events, tickets, same-phase photos, or clock/DST multi-candidate ambiguity)
  const prePhotos = validPhotos.filter((p) => p.phase === 'pre_pickup');
  const postPhotos = validPhotos.filter((p) => p.phase === 'post_pickup');
  const hasMultipleCompetingServiceEvents =
    candidateServiceEvents.length > 1 && !input.resolved_choice?.selected_service_event_id;
  const hasMultipleCompetingTickets =
    validTickets.length > 1 && !input.resolved_choice?.selected_ticket_id;
  const hasCompetingSamePhasePhotos =
    (prePhotos.length > 1 || postPhotos.length > 1) &&
    !input.resolved_choice?.selected_photo_id;

  if (
    hasMultipleCompetingServiceEvents ||
    hasMultipleCompetingTickets ||
    hasCompetingSamePhasePhotos
  ) {
    const candidateIds = [
      ...candidateServiceEvents.map((ev) => ev.id),
      ...validPhotos.map((p) => p.id),
      ...validTickets.map((t) => t.id),
    ];
    if (hasMultipleCompetingServiceEvents) {
      reasons.push('MULTIPLE_CANDIDATE_SERVICE_EVENTS_IN_WINDOW');
    }
    if (hasMultipleCompetingTickets || hasCompetingSamePhasePhotos) {
      reasons.push('MULTIPLE_TIED_CANDIDATES_REQUIRE_MANUAL_TIE_BREAK');
    }
    return {
      contract_rule_id: input.contract_rule?.id ?? null,
      invoice_line_id: input.line.id,
      service_event_id: null, // Never auto-link when multiple candidates exist!
      photo_evidence_ids: validPhotos.map((p) => p.id),
      weight_ticket_ids: validTickets.map((t) => t.id),
      match_status: 'AMBIGUOUS',
      confidence: 0.5,
      candidate_ids: candidateIds,
      reasons,
      excluded_duplicate_ids: excludedDuplicateIds,
      out_of_scope_ids: outOfScopeIds,
      service_linkage_phase: 'AMBIGUOUS',
      clock_skew_warning: hasClockSkewWarning,
      dst_ambiguous_hour: hasDstAmbiguousHour,
      timing_analyses: timingAnalyses,
    };
  }

  // 7. Apply human resolution choice if provided
  const selectedServiceEvents = input.resolved_choice?.selected_service_event_id
    ? candidateServiceEvents.filter(
        (ev) => ev.id === input.resolved_choice!.selected_service_event_id
      )
    : candidateServiceEvents;
  const selectedPhotos = input.resolved_choice?.selected_photo_id
    ? validPhotos.filter((p) => p.id === input.resolved_choice!.selected_photo_id)
    : validPhotos;
  const selectedTickets = input.resolved_choice?.selected_ticket_id
    ? validTickets.filter((t) => t.id === input.resolved_choice!.selected_ticket_id)
    : validTickets;

  if (input.resolved_choice) {
    reasons.push(`HUMAN_RESOLUTION:${input.resolved_choice.resolution_reason}`);
  }

  const completedServiceEvent =
    selectedServiceEvents.find((ev) => ev.status === 'completed') ?? null;
  const hasPreAndPost =
    selectedPhotos.some((p) => p.phase === 'pre_pickup') &&
    selectedPhotos.some((p) => p.phase === 'post_pickup');
  const hasCorroboratedPickup =
    selectedTickets.length > 0 ||
    hasPreAndPost ||
    (completedServiceEvent !== null && selectedPhotos.some((p) => p.phase === 'post_pickup'));

  if (contractMatches && hasCorroboratedPickup) {
    reasons.push('THREE_WAY_MATCH_CORROBORATED');
    return {
      contract_rule_id: input.contract_rule!.id,
      invoice_line_id: input.line.id,
      service_event_id: completedServiceEvent?.id ?? selectedServiceEvents[0]?.id ?? null,
      photo_evidence_ids: selectedPhotos.map((p) => p.id),
      weight_ticket_ids: selectedTickets.map((t) => t.id),
      match_status: 'MATCHED',
      confidence: selectedTickets.length > 0 ? 0.98 : 0.9,
      candidate_ids: [],
      reasons,
      excluded_duplicate_ids: excludedDuplicateIds,
      out_of_scope_ids: outOfScopeIds,
      service_linkage_phase: 'CORROBORATED',
      clock_skew_warning: hasClockSkewWarning,
      dst_ambiguous_hour: hasDstAmbiguousHour,
      timing_analyses: timingAnalyses,
    };
  }

  // 8. Partial evidence (e.g., pre_pickup photo only -> PRE_SERVICE, or contract + single signal)
  if (
    selectedPhotos.length > 0 ||
    selectedServiceEvents.length > 0 ||
    selectedTickets.length > 0 ||
    lowQualityPhotos.length > 0
  ) {
    const isPreServiceOnly =
      selectedPhotos.some((p) => p.phase === 'pre_pickup') && !hasCorroboratedPickup;
    if (isPreServiceOnly) {
      reasons.push('PRE_SERVICE');
      reasons.push('PRE_PICKUP_PRESENTATION_ONLY_PICKUP_UNCONFIRMED');
    } else {
      reasons.push('PARTIAL_EVIDENCE_CORROBORATION');
    }
    return {
      contract_rule_id: input.contract_rule?.id ?? null,
      invoice_line_id: input.line.id,
      service_event_id: selectedServiceEvents[0]?.id ?? null,
      photo_evidence_ids: selectedPhotos.map((p) => p.id),
      weight_ticket_ids: selectedTickets.map((t) => t.id),
      match_status: 'PARTIAL',
      confidence: 0.55,
      candidate_ids: [
        ...selectedServiceEvents.map((ev) => ev.id),
        ...selectedPhotos.map((p) => p.id),
        ...selectedTickets.map((t) => t.id),
      ],
      reasons,
      excluded_duplicate_ids: excludedDuplicateIds,
      out_of_scope_ids: outOfScopeIds,
      service_linkage_phase: isPreServiceOnly ? 'PRE_SERVICE' : 'MISSING_EVIDENCE',
      clock_skew_warning: hasClockSkewWarning,
      dst_ambiguous_hour: hasDstAmbiguousHour,
      timing_analyses: timingAnalyses,
    };
  }

  reasons.push('NO_CORROBORATING_EVIDENCE_FOUND');
  return {
    contract_rule_id: input.contract_rule?.id ?? null,
    invoice_line_id: input.line.id,
    service_event_id: null,
    photo_evidence_ids: [],
    weight_ticket_ids: [],
    match_status: 'MISSING_EVIDENCE',
    confidence: 0,
    candidate_ids: [],
    reasons,
    excluded_duplicate_ids: excludedDuplicateIds,
    out_of_scope_ids: outOfScopeIds,
    service_linkage_phase: 'MISSING_EVIDENCE',
    clock_skew_warning: hasClockSkewWarning,
    dst_ambiguous_hour: hasDstAmbiguousHour,
    timing_analyses: timingAnalyses,
  };
}
