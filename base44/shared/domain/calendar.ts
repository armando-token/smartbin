// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { VeriWasteError, type DeadlineStatus } from '../contracts/index.ts';

export interface CivilDateParts {
  readonly year: number;
  readonly month: number; // 1..12
  readonly day: number; // 1..31
}

export interface LocalDateTimeParts extends CivilDateParts {
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly offset_minutes: number;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month < 1 || month > 12 || !Number.isInteger(month)) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', `Invalid month: ${month}`);
  }
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

export function parseCivilDate(dateStr: string): CivilDateParts {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Invalid civil date format "${dateStr}"; expected YYYY-MM-DD`
    );
  }
  const year = parseInt(m[1]!, 10);
  const month = parseInt(m[2]!, 10);
  const day = parseInt(m[3]!, 10);
  if (month < 1 || month > 12) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', `Invalid civil date month: "${dateStr}"`);
  }
  const dim = daysInMonth(year, month);
  if (day < 1 || day > dim) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Invalid civil date day: "${dateStr}" (month ${month} of ${year} has ${dim} days)`
    );
  }
  return { year, month, day };
}

export function formatCivilDate(parts: CivilDateParts): string {
  const y = parts.year.toString().padStart(4, '0');
  const m = parts.month.toString().padStart(2, '0');
  const d = parts.day.toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Howard Hinnant civil-to-days algorithm (days since 1970-01-01).
 * Pure integer arithmetic, zero Date/timezone dependencies.
 */
export function civilToEpochDays(dateStr: string): number {
  const { year, month, day } = parseCivilDate(dateStr);
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y >= 0 ? y / 400 : (y - 399) / 400);
  const yoe = y - era * 400; // [0, 399]
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1; // [0, 365]
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy; // [0, 146096]
  return era * 146097 + doe - 719468;
}

export function epochDaysToCivil(days: number): string {
  if (!Number.isInteger(days)) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', `epochDays must be an integer: ${days}`);
  }
  const z = days + 719468;
  const era = Math.floor(z >= 0 ? z / 146097 : (z - 146096) / 146097);
  const doe = z - era * 146097; // [0, 146096]
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365
  ); // [0, 399]
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)); // [0, 365]
  const mp = Math.floor((5 * doy + 2) / 153); // [0, 11]
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1; // [1, 31]
  const m = mp + (mp < 10 ? 3 : -9); // [1, 12]
  const year = y + (m <= 2 ? 1 : 0);
  return formatCivilDate({ year, month: m, day: d });
}

export function civilAddDays(dateStr: string, deltaDays: number): string {
  if (!Number.isInteger(deltaDays)) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', `deltaDays must be integer: ${deltaDays}`);
  }
  return epochDaysToCivil(civilToEpochDays(dateStr) + deltaDays);
}

export function civilSubDays(dateStr: string, deltaDays: number): string {
  return civilAddDays(dateStr, -deltaDays);
}

export function civilDiffDays(laterDateStr: string, earlierDateStr: string): number {
  return civilToEpochDays(laterDateStr) - civilToEpochDays(earlierDateStr);
}

/**
 * Month arithmetic with month-end clamping (e.g. 2026-01-31 + 1 month -> 2026-02-28,
 * 2024-01-31 + 1 month -> 2024-02-29).
 */
export function addCivilMonths(dateStr: string, deltaMonths: number): string {
  if (!Number.isInteger(deltaMonths)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `deltaMonths must be integer: ${deltaMonths}`
    );
  }
  const { year, month, day } = parseCivilDate(dateStr);
  const zeroBasedTotalMonths = year * 12 + (month - 1) + deltaMonths;
  const targetYear = Math.floor(zeroBasedTotalMonths / 12);
  const targetMonth = (zeroBasedTotalMonths - targetYear * 12) + 1;
  const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return formatCivilDate({ year: targetYear, month: targetMonth, day: clampedDay });
}

export function isDateInInclusiveRange(
  dateStr: string,
  effectiveFrom: string,
  effectiveTo: string | null
): boolean {
  const d = civilToEpochDays(dateStr);
  const start = civilToEpochDays(effectiveFrom);
  if (d < start) return false;
  if (effectiveTo !== null && d > civilToEpochDays(effectiveTo)) return false;
  return true;
}

/**
 * Day of week: 0 = Sunday .. 6 = Saturday (1970-01-01 was Thursday = 4).
 */
export function dayOfWeekFromCivil(dateStr: string): number {
  const days = civilToEpochDays(dateStr);
  return (((days + 4) % 7) + 7) % 7;
}

function nthWeekdayOfMonth(year: number, month: number, targetDow: number, nth: number): string {
  const firstDay = formatCivilDate({ year, month, day: 1 });
  const firstDow = dayOfWeekFromCivil(firstDay);
  const offset = ((targetDow - firstDow) + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return formatCivilDate({ year, month, day });
}

/**
 * Computes UTC timestamp (epoch ms) for US DST transitions (2007+ rule):
 * - Spring forward: 2nd Sunday of March at 02:00 local standard time
 * - Fall back: 1st Sunday of November at 02:00 local daylight time
 */
export function getUsDstTransitionUtcMs(
  year: number,
  standardOffsetMinutes: number
): {
  springForwardUtcMs: number;
  fallBackUtcMs: number;
} {
  const marchSecondSunday = nthWeekdayOfMonth(year, 3, 0, 2);
  const novFirstSunday = nthWeekdayOfMonth(year, 11, 0, 1);

  const springDays = civilToEpochDays(marchSecondSunday);
  const fallDays = civilToEpochDays(novFirstSunday);

  const MS_PER_DAY = 86_400_000;
  const MS_PER_HOUR = 3_600_000;
  const MS_PER_MIN = 60_000;

  return {
    springForwardUtcMs:
      springDays * MS_PER_DAY + 2 * MS_PER_HOUR - standardOffsetMinutes * MS_PER_MIN,
    fallBackUtcMs:
      fallDays * MS_PER_DAY + 2 * MS_PER_HOUR - (standardOffsetMinutes + 60) * MS_PER_MIN,
  };
}

export function getPacificDstTransitionUtcMs(year: number): {
  springForwardUtcMs: number;
  fallBackUtcMs: number;
} {
  return getUsDstTransitionUtcMs(year, -480);
}

export function parseIsoUtcTimestampMs(isoUtc: string): number {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      isoUtc.trim()
    );
  if (!m) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', `Invalid ISO-8601 timestamp: "${isoUtc}"`);
  }
  const datePart = `${m[1]}-${m[2]}-${m[3]}`;
  const epochDays = civilToEpochDays(datePart);
  const hour = parseInt(m[4]!, 10);
  const minute = parseInt(m[5]!, 10);
  const second = parseInt(m[6]!, 10);
  const fracStr = (m[7] ?? '').slice(0, 3).padEnd(3, '0');
  const millis = parseInt(fracStr, 10);

  if (hour > 23 || minute > 59 || second > 59) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', `Invalid time component in "${isoUtc}"`);
  }

  let offsetMinutes = 0;
  const tz = m[8]!;
  if (tz !== 'Z') {
    const sign = tz[0] === '+' ? 1 : -1;
    const oh = parseInt(tz.slice(1, 3), 10);
    const om = parseInt(tz.slice(4, 6), 10);
    offsetMinutes = sign * (oh * 60 + om);
  }

  const localEpochMs =
    epochDays * 86_400_000 + hour * 3_600_000 + minute * 60_000 + second * 1000 + millis;
  return localEpochMs - offsetMinutes * 60_000;
}

function utcMsToParts(ms: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const MS_PER_DAY = 86_400_000;
  const days = Math.floor(ms / MS_PER_DAY);
  const rem = ms - days * MS_PER_DAY;
  const hour = Math.floor(rem / 3_600_000);
  const remH = rem - hour * 3_600_000;
  const minute = Math.floor(remH / 60_000);
  const second = Math.floor((remH - minute * 60_000) / 1000);
  const { year, month, day } = parseCivilDate(epochDaysToCivil(days));
  return { year, month, day, hour, minute, second };
}

const US_DST_STANDARD_OFFSETS: Record<string, number> = {
  'America/Los_Angeles': -480,
  'America/Denver': -420,
  'America/Chicago': -360,
  'America/New_York': -300,
};

const FIXED_OFFSETS: Record<string, number> = {
  UTC: 0,
  'Etc/UTC': 0,
  'America/Phoenix': -420,
};

function getIntlTimezoneOffsetMinutes(utcMs: number, timezone: string): number {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Unsupported or invalid timezone "${timezone}"`
    );
  }
  const parts = formatter.formatToParts(new Date(utcMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }
  const year = parseInt(map.year ?? '1970', 10);
  const month = parseInt(map.month ?? '1', 10);
  const day = parseInt(map.day ?? '1', 10);
  const hourRaw = parseInt(map.hour ?? '0', 10);
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = parseInt(map.minute ?? '0', 10);
  const second = parseInt(map.second ?? '0', 10);

  const localDays = civilToEpochDays(formatCivilDate({ year, month, day }));
  const localAsUtcMs =
    localDays * 86_400_000 + hour * 3_600_000 + minute * 60_000 + second * 1000;
  const utcSecFloor = Math.floor(utcMs / 1000) * 1000;
  return Math.round((localAsUtcMs - utcSecFloor) / 60_000);
}

export function getTimezoneOffsetMinutes(utcMs: number, timezone = 'America/Los_Angeles'): number {
  if (timezone in FIXED_OFFSETS) {
    return FIXED_OFFSETS[timezone]!;
  }
  if (timezone in US_DST_STANDARD_OFFSETS) {
    const stdOffset = US_DST_STANDARD_OFFSETS[timezone]!;
    const { year } = utcMsToParts(utcMs);
    const { springForwardUtcMs, fallBackUtcMs } = getUsDstTransitionUtcMs(year, stdOffset);
    if (utcMs >= springForwardUtcMs && utcMs < fallBackUtcMs) {
      return stdOffset + 60;
    }
    return stdOffset;
  }
  return getIntlTimezoneOffsetMinutes(utcMs, timezone);
}

export function utcIsoToLocalParts(
  isoUtc: string,
  timezone = 'America/Los_Angeles'
): LocalDateTimeParts {
  const utcMs = parseIsoUtcTimestampMs(isoUtc);
  const offsetMinutes = getTimezoneOffsetMinutes(utcMs, timezone);
  const localMs = utcMs + offsetMinutes * 60_000;
  const parts = utcMsToParts(localMs);
  return {
    ...parts,
    offset_minutes: offsetMinutes,
  };
}

export function utcIsoToLocalCivilDate(
  isoUtc: string,
  timezone = 'America/Los_Angeles'
): string {
  const parts = utcIsoToLocalParts(isoUtc, timezone);
  return formatCivilDate(parts);
}

/**
 * Exact hours in a local civil day in `timezone`:
 * returns 23 on spring-forward, 25 on fall-back, 24 on normal days.
 */
export function localCivilDayDurationHours(
  localDateStr: string,
  timezone = 'America/Los_Angeles'
): number {
  parseCivilDate(localDateStr);
  if (timezone in FIXED_OFFSETS) {
    return 24;
  }
  const startDays = civilToEpochDays(localDateStr);
  const nextDays = startDays + 1;

  if (timezone in US_DST_STANDARD_OFFSETS) {
    const stdOffset = US_DST_STANDARD_OFFSETS[timezone]!;
    const stdShiftMs = -stdOffset * 60_000;
    // Probe 1 hour before local midnight transition (US DST transitions happen at 02:00 local)
    const startOffset = getTimezoneOffsetMinutes(startDays * 86_400_000 + stdShiftMs, timezone);
    const startMidnightUtc = startDays * 86_400_000 - startOffset * 60_000;

    const nextOffset = getTimezoneOffsetMinutes(nextDays * 86_400_000 + stdShiftMs, timezone);
    const nextMidnightUtc = nextDays * 86_400_000 - nextOffset * 60_000;

    return (nextMidnightUtc - startMidnightUtc) / 3_600_000;
  }

  // General IANA timezone fallback
  const startNoonOffset = getTimezoneOffsetMinutes(startDays * 86_400_000 + 12 * 3_600_000, timezone);
  const startMidnightGuess = startDays * 86_400_000 - startNoonOffset * 60_000;
  const startOffset = getTimezoneOffsetMinutes(startMidnightGuess, timezone);
  const startMidnightUtc = startDays * 86_400_000 - startOffset * 60_000;

  const nextNoonOffset = getTimezoneOffsetMinutes(nextDays * 86_400_000 + 12 * 3_600_000, timezone);
  const nextMidnightGuess = nextDays * 86_400_000 - nextNoonOffset * 60_000;
  const nextOffset = getTimezoneOffsetMinutes(nextMidnightGuess, timezone);
  const nextMidnightUtc = nextDays * 86_400_000 - nextOffset * 60_000;

  return (nextMidnightUtc - startMidnightUtc) / 3_600_000;
}

export interface EvergreenNoticeInput {
  readonly renewal_effective_local_date: string;
  readonly notice_days?: number;
  readonly sent_local_date: string | null;
  readonly received_local_date: string | null;
  readonly required_channel?: string | null;
  readonly actual_channel?: string | null;
}

export interface EvergreenNoticeEvaluation {
  readonly renewal_effective_local_date: string;
  readonly notice_deadline_local_date: string;
  readonly notice_days: number;
  readonly sent_before_or_on_deadline: boolean | null;
  readonly received_before_or_on_deadline: boolean | null;
  readonly channel_compliant: boolean;
  readonly timely: boolean;
  readonly reason: string;
}

export function evaluateEvergreen60DayNotice(
  input: EvergreenNoticeInput
): EvergreenNoticeEvaluation {
  const noticeDays = input.notice_days ?? 60;
  const deadline = civilSubDays(input.renewal_effective_local_date, noticeDays);

  const sentOk =
    input.sent_local_date === null
      ? null
      : civilDiffDays(deadline, input.sent_local_date) >= 0;
  const receivedOk =
    input.received_local_date === null
      ? null
      : civilDiffDays(deadline, input.received_local_date) >= 0;

  const channelCompliant =
    input.required_channel == null ||
    input.actual_channel == null ||
    input.required_channel === input.actual_channel;

  let timely = false;
  let reason = 'NOTICE_NOT_RECEIVED';

  if (receivedOk === true && channelCompliant) {
    timely = true;
    reason = 'TIMELY_RECEIVED';
  } else if (receivedOk === false) {
    timely = false;
    reason = sentOk === true ? 'RECEIVED_AFTER_DEADLINE' : 'SENT_AND_RECEIVED_AFTER_DEADLINE';
  } else if (!channelCompliant) {
    timely = false;
    reason = 'CHANNEL_NON_COMPLIANT';
  } else if (sentOk === false) {
    timely = false;
    reason = 'SENT_AFTER_DEADLINE';
  }

  return {
    renewal_effective_local_date: input.renewal_effective_local_date,
    notice_deadline_local_date: deadline,
    notice_days: noticeDays,
    sent_before_or_on_deadline: sentOk,
    received_before_or_on_deadline: receivedOk,
    channel_compliant: channelCompliant,
    timely,
    reason,
  };
}

export interface EvergreenReminderItem {
  readonly contract_id: string;
  readonly renewal_effective_local_date: string;
  readonly notice_deadline_local_date: string;
  readonly lead_days: number;
  readonly reminder_local_date: string;
  readonly timezone: string;
  readonly dedupe_key: string;
}

export interface EvergreenReminderSchedule {
  readonly contract_id: string;
  readonly renewal_effective_local_date: string;
  readonly notice_deadline_local_date: string;
  readonly notice_days: number;
  readonly timezone: string;
  readonly deadline_day_hours: number;
  readonly reminders: readonly EvergreenReminderItem[];
}

export function computeNextRenewalDate(
  anchorLocalDate: string,
  termMonths: number
): string {
  return addCivilMonths(anchorLocalDate, termMonths);
}

export function computeEvergreenReminderSchedule(params: {
  readonly contract_id: string;
  readonly renewal_effective_local_date: string;
  readonly notice_days?: number;
  readonly reminder_lead_days?: readonly number[];
  readonly timezone?: string;
}): EvergreenReminderSchedule {
  const noticeDays = params.notice_days ?? 60;
  const timezone = params.timezone ?? 'America/Los_Angeles';
  const deadline = civilSubDays(params.renewal_effective_local_date, noticeDays);
  const deadlineDayHours = localCivilDayDurationHours(deadline, timezone);
  const uniqueLeads = [...new Set(params.reminder_lead_days ?? [30, 14, 7])].sort((a, b) => b - a);

  const reminders: EvergreenReminderItem[] = uniqueLeads.map((leadDays) => {
    const reminderDate = civilSubDays(deadline, leadDays);
    return {
      contract_id: params.contract_id,
      renewal_effective_local_date: params.renewal_effective_local_date,
      notice_deadline_local_date: deadline,
      lead_days: leadDays,
      reminder_local_date: reminderDate,
      timezone,
      dedupe_key: `${params.contract_id}:${params.renewal_effective_local_date}:${deadline}:${leadDays}`,
    };
  });

  return {
    contract_id: params.contract_id,
    renewal_effective_local_date: params.renewal_effective_local_date,
    notice_deadline_local_date: deadline,
    notice_days: noticeDays,
    timezone,
    deadline_day_hours: deadlineDayHours,
    reminders,
  };
}

export interface CreditEligibilityClockInput {
  readonly service_date: string | null;
  readonly received_date?: string | null;
  readonly notification_date: string | null;
  readonly acknowledgment_date?: string | null;
  readonly as_of_date: string;
  readonly credit_window_days?: number;
  readonly rule_anchor_known?: boolean;
}

export interface CreditEligibilityClockResult {
  readonly service_date: string | null;
  readonly received_date: string | null;
  readonly notification_date: string | null;
  readonly acknowledgment_date: string | null;
  readonly acknowledged: boolean;
  readonly eligibility_deadline: string | null;
  readonly days_remaining: number | null;
  readonly deadline_status: DeadlineStatus;
  readonly is_risk_lt_7d: boolean;
  readonly is_on_boundary_day: boolean;
  readonly notified_within_window: boolean | null;
}

export function evaluateCreditEligibilityClock(
  input: CreditEligibilityClockInput
): CreditEligibilityClockResult {
  parseCivilDate(input.as_of_date);
  const receivedDate = input.received_date ?? null;
  if (receivedDate !== null) parseCivilDate(receivedDate);
  if (input.notification_date !== null) parseCivilDate(input.notification_date);
  const acknowledgmentDate = input.acknowledgment_date ?? null;
  if (acknowledgmentDate !== null) parseCivilDate(acknowledgmentDate);

  const windowDays = input.credit_window_days ?? 30;
  const anchorKnown = input.rule_anchor_known ?? true;

  if (input.service_date === null || !anchorKnown) {
    return {
      service_date: input.service_date,
      received_date: receivedDate,
      notification_date: input.notification_date,
      acknowledgment_date: acknowledgmentDate,
      acknowledged: acknowledgmentDate !== null,
      eligibility_deadline: null,
      days_remaining: null,
      deadline_status: 'uncertain_deadline',
      is_risk_lt_7d: false,
      is_on_boundary_day: false,
      notified_within_window: null,
    };
  }

  parseCivilDate(input.service_date);
  const deadline = civilAddDays(input.service_date, windowDays);
  const daysRemaining = civilDiffDays(deadline, input.as_of_date);
  const notifiedWithinWindow =
    input.notification_date === null
      ? null
      : civilDiffDays(deadline, input.notification_date) >= 0;

  if (notifiedWithinWindow === true) {
    return {
      service_date: input.service_date,
      received_date: receivedDate,
      notification_date: input.notification_date,
      acknowledgment_date: acknowledgmentDate,
      acknowledged: acknowledgmentDate !== null,
      eligibility_deadline: deadline,
      days_remaining: daysRemaining,
      deadline_status: 'eligible',
      is_risk_lt_7d: false,
      is_on_boundary_day: daysRemaining === 0,
      notified_within_window: true,
    };
  }

  if (daysRemaining < 0 || notifiedWithinWindow === false) {
    return {
      service_date: input.service_date,
      received_date: receivedDate,
      notification_date: input.notification_date,
      acknowledgment_date: acknowledgmentDate,
      acknowledged: acknowledgmentDate !== null,
      eligibility_deadline: deadline,
      days_remaining: daysRemaining,
      deadline_status: 'expired',
      is_risk_lt_7d: false,
      is_on_boundary_day: false,
      notified_within_window: notifiedWithinWindow,
    };
  }

  if (daysRemaining < 7) {
    return {
      service_date: input.service_date,
      received_date: receivedDate,
      notification_date: input.notification_date,
      acknowledgment_date: acknowledgmentDate,
      acknowledged: acknowledgmentDate !== null,
      eligibility_deadline: deadline,
      days_remaining: daysRemaining,
      deadline_status: 'risk_lt_7d',
      is_risk_lt_7d: true,
      is_on_boundary_day: daysRemaining === 0,
      notified_within_window: notifiedWithinWindow,
    };
  }

  return {
    service_date: input.service_date,
    received_date: receivedDate,
    notification_date: input.notification_date,
    acknowledgment_date: acknowledgmentDate,
    acknowledged: acknowledgmentDate !== null,
    eligibility_deadline: deadline,
    days_remaining: daysRemaining,
    deadline_status: 'eligible',
    is_risk_lt_7d: false,
    is_on_boundary_day: false,
    notified_within_window: notifiedWithinWindow,
  };
}
