import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { VeriWasteError } from '@veriwaste/contracts';
import {
  addCivilMonths,
  CalculationManifestBuilder,
  civilAddDays,
  civilDiffDays,
  civilSubDays,
  computeEvergreenReminderSchedule,
  computeNextRenewalDate,
  dollarsToMinorCents,
  evaluateCreditEligibilityClock,
  evaluateEvergreen60DayNotice,
  isLeapYear,
  localCivilDayDurationHours,
  minorCentsToDollarString,
  multiplyMinorByDecimalRateHalfUp,
  multiplyMinorByRateHalfUp,
  parseCivilDate,
  rational,
  rationalFromDecimalString,
  roundHalfUp,
  roundRationalToDecimalString,
  utcIsoToLocalCivilDate,
  utcIsoToLocalParts,
} from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const domainSrcDir = resolve(__dirname, '../src');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('@veriwaste/domain purity, money & civil calendar', () => {
  it('has zero dependencies on Node built-ins, React, pg, Fastify, or commercial SDKs in src/', () => {
    const forbidden =
      /(?:from|import)\s+['"](?:node:|fs|path|crypto|process|os|http|https|stream|buffer|util|react|react-dom|pg|fastify|@anthropic-ai|openai|@google)/;
    const files = collectTsFiles(domainSrcDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `Forbidden import in ${file}`).not.toMatch(forbidden);
    }
  });

  it('performs exact rational arithmetic and HALF_UP rounding without float drift', () => {
    expect(roundHalfUp(rational(5n, 2n))).toBe(3n);
    expect(roundHalfUp(rational(-5n, 2n))).toBe(-3n);
    expect(roundHalfUp(rational(249n, 100n))).toBe(2n);
    expect(rational(0.5, 2)).toEqual({ num: 1n, den: 4n });
    expect(rational(0.5, 0.25)).toEqual({ num: 2n, den: 1n });
    expect(rational(5n, 0.5)).toEqual({ num: 10n, den: 1n });
    expect(() => rational(Number.NaN)).toThrow(VeriWasteError);
    expect(() => rational(Number.POSITIVE_INFINITY)).toThrow(VeriWasteError);
    expect(() => rational(1, Number.NaN)).toThrow(VeriWasteError);
    expect(() => rational(1, Number.NEGATIVE_INFINITY)).toThrow(VeriWasteError);
    expect(() => rational(0.5, 0)).toThrow(VeriWasteError);
    expect(dollarsToMinorCents('214.02')).toBe(21402);
    expect(dollarsToMinorCents('0.145')).toBe(15); // HALF_UP on 14.5 cents -> 15 cents
    expect(minorCentsToDollarString(609957)).toBe('$6,099.57');

    // Exact decimal rational: 21402 * 28.5 = 609957
    const val = multiplyMinorByRateHalfUp(21402, rationalFromDecimalString('28.5'));
    expect(val).toBe(609957);

    const builder = new CalculationManifestBuilder('recology_sf_2026_10');
    builder.addStep('diversion', '(r+c)/t', { r: 12, c: 12, t: 42 }, 0.571429);
    const manifest = builder.build();
    expect(manifest.rounding_mode).toBe('HALF_UP');
    expect(manifest.step_log).toHaveLength(1);

    // Exact decimal string without float drift (260 * 0.45359237 = 117.9340162)
    expect(
      roundRationalToDecimalString(
        rationalFromDecimalString('117.9340162'),
        7
      )
    ).toBe('117.9340162');
    expect(multiplyMinorByDecimalRateHalfUp(1977, '0.5')).toBe(989);
  });

  it('handles leap years, Feb 29, month-end clamping, and 60-day evergreen windows (E17)', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2026)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);

    expect(parseCivilDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(() => parseCivilDate('2026-02-29')).toThrow();

    // Month-end clamping
    expect(addCivilMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addCivilMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addCivilMonths('2026-03-31', -1)).toBe('2026-02-28');

    // 60-day evergreen across leap year Feb 29 -> 2024-03-01 minus 60 days = 2024-01-01
    expect(civilSubDays('2024-03-01', 60)).toBe('2024-01-01');
    // Non-leap 2026-03-01 minus 60 days = 2025-12-31
    expect(civilSubDays('2026-03-01', 60)).toBe('2025-12-31');

    // Sent before deadline, received AFTER deadline => misses evergreen notice window
    const missedByReceipt = evaluateEvergreen60DayNotice({
      renewal_effective_local_date: '2026-05-01', // deadline 2026-03-02
      sent_local_date: '2026-03-01',
      received_local_date: '2026-03-03',
      required_channel: 'certified_mail',
      actual_channel: 'certified_mail',
    });
    expect(missedByReceipt.notice_deadline_local_date).toBe('2026-03-02');
    expect(missedByReceipt.sent_before_or_on_deadline).toBe(true);
    expect(missedByReceipt.received_before_or_on_deadline).toBe(false);
    expect(missedByReceipt.timely).toBe(false);
    expect(missedByReceipt.reason).toBe('RECEIVED_AFTER_DEADLINE');

    const timely = evaluateEvergreen60DayNotice({
      renewal_effective_local_date: '2026-05-01',
      sent_local_date: '2026-03-01',
      received_local_date: '2026-03-02',
    });
    expect(timely.timely).toBe(true);
  });

  it('handles America/Los_Angeles DST 23h spring-forward and 25h fall-back transitions', () => {
    // 2026-03-08 is 2nd Sunday of March (spring forward: 23h day)
    expect(localCivilDayDurationHours('2026-03-08', 'America/Los_Angeles')).toBe(23);
    // 2026-11-01 is 1st Sunday of November (fall back: 25h day)
    expect(localCivilDayDurationHours('2026-11-01', 'America/Los_Angeles')).toBe(25);
    // Normal day is 24h
    expect(localCivilDayDurationHours('2026-10-15', 'America/Los_Angeles')).toBe(24);

    // UTC -> Local civil date around midnight PST/PDT
    expect(utcIsoToLocalCivilDate('2026-03-08T07:30:00Z', 'America/Los_Angeles')).toBe(
      '2026-03-07'
    );
    expect(utcIsoToLocalParts('2026-03-08T10:05:00Z', 'America/Los_Angeles')).toMatchObject({
      year: 2026,
      month: 3,
      day: 8,
      hour: 3,
      minute: 5,
      offset_minutes: -420,
    });
    expect(utcIsoToLocalParts('2026-11-01T09:05:00Z', 'America/Los_Angeles')).toMatchObject({
      year: 2026,
      month: 11,
      day: 1,
      hour: 1,
      minute: 5,
      offset_minutes: -480,
    });
  });

  it('anchors credit eligibility clock to service_date + notification_date with <7d risk and uncertain_deadline', () => {
    const uncertain = evaluateCreditEligibilityClock({
      service_date: null,
      notification_date: null,
      as_of_date: '2026-10-25',
    });
    expect(uncertain.deadline_status).toBe('uncertain_deadline');

    const risk = evaluateCreditEligibilityClock({
      service_date: '2026-10-01', // deadline 2026-10-31
      notification_date: null,
      as_of_date: '2026-10-26', // 5 days remaining
      credit_window_days: 30,
    });
    expect(risk.deadline_status).toBe('risk_lt_7d');
    expect(risk.is_risk_lt_7d).toBe(true);
    expect(risk.days_remaining).toBe(5);
    expect(civilDiffDays(civilAddDays('2026-10-01', 30), '2026-10-26')).toBe(5);

    const notified = evaluateCreditEligibilityClock({
      service_date: '2026-10-01',
      received_date: '2026-10-05',
      notification_date: '2026-10-20',
      acknowledgment_date: '2026-10-22',
      as_of_date: '2026-11-15',
      credit_window_days: 30,
    });
    expect(notified.deadline_status).toBe('eligible');
    expect(notified.notified_within_window).toBe(true);
    expect(notified.received_date).toBe('2026-10-05');
    expect(notified.acknowledgment_date).toBe('2026-10-22');
    expect(notified.acknowledged).toBe(true);

    // FIN-14: Exact 30-day boundary (daysRemaining === 0 -> risk_lt_7d + is_on_boundary_day),
    // 7 days remaining -> eligible, 6 days -> risk_lt_7d, 31st day -> expired, late notification -> expired
    const onBoundaryDay = evaluateCreditEligibilityClock({
      service_date: '2026-10-01', // deadline 2026-10-31
      received_date: '2026-10-30', // upload/received date does NOT reset clock
      notification_date: null,
      as_of_date: '2026-10-31',
      credit_window_days: 30,
    });
    expect(onBoundaryDay.days_remaining).toBe(0);
    expect(onBoundaryDay.is_on_boundary_day).toBe(true);
    expect(onBoundaryDay.is_risk_lt_7d).toBe(true);
    expect(onBoundaryDay.deadline_status).toBe('risk_lt_7d');

    const exactly7Days = evaluateCreditEligibilityClock({
      service_date: '2026-10-01',
      notification_date: null,
      as_of_date: '2026-10-24',
      credit_window_days: 30,
    });
    expect(exactly7Days.days_remaining).toBe(7);
    expect(exactly7Days.is_risk_lt_7d).toBe(false);
    expect(exactly7Days.deadline_status).toBe('eligible');

    const past30Days = evaluateCreditEligibilityClock({
      service_date: '2026-10-01',
      notification_date: null,
      as_of_date: '2026-11-01',
      credit_window_days: 30,
    });
    expect(past30Days.days_remaining).toBe(-1);
    expect(past30Days.deadline_status).toBe('expired');

    const lateNotification = evaluateCreditEligibilityClock({
      service_date: '2026-10-01',
      notification_date: '2026-11-01',
      as_of_date: '2026-11-01',
      credit_window_days: 30,
    });
    expect(lateNotification.notified_within_window).toBe(false);
    expect(lateNotification.deadline_status).toBe('expired');

    const unknownAnchor = evaluateCreditEligibilityClock({
      service_date: '2026-10-01',
      notification_date: null,
      as_of_date: '2026-10-20',
      rule_anchor_known: false,
    });
    expect(unknownAnchor.deadline_status).toBe('uncertain_deadline');
    expect(unknownAnchor.eligibility_deadline).toBeNull();
  });

  it('computes FIN-15 evergreen renewal dates & deduplicated DST-aware reminders across leap years and US timezones', () => {
    expect(computeNextRenewalDate('2024-02-29', 12)).toBe('2025-02-28');
    expect(computeNextRenewalDate('2023-01-31', 13)).toBe('2024-02-29');

    expect(localCivilDayDurationHours('2026-03-08', 'America/New_York')).toBe(23);
    expect(localCivilDayDurationHours('2026-11-01', 'America/New_York')).toBe(25);
    expect(utcIsoToLocalCivilDate('2026-03-08T04:30:00Z', 'America/New_York')).toBe('2026-03-07');

    // Renewal 2024-05-01 - 60 days = 2024-03-02 (crossing Feb 29 leap year)
    const schedule = computeEvergreenReminderSchedule({
      contract_id: 'CONT-2024',
      renewal_effective_local_date: '2024-05-01',
      notice_days: 60,
      reminder_lead_days: [30, 14, 7, 14], // duplicate 14 deduplicated
      timezone: 'America/Los_Angeles',
    });
    expect(schedule.notice_deadline_local_date).toBe('2024-03-02');
    expect(schedule.deadline_day_hours).toBe(24);
    expect(schedule.reminders).toHaveLength(3);
    expect(schedule.reminders.map((r) => r.reminder_local_date)).toEqual([
      '2024-02-01',
      '2024-02-17',
      '2024-02-24',
    ]);
    expect(new Set(schedule.reminders.map((r) => r.dedupe_key)).size).toBe(3);
  });
});
