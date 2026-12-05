// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  VeriWasteError,
  type Site,
  type WatchdogEvaluationState,
  type WatchdogMetric,
  type WeightTicket,
  type WeightUnit,
} from '../contracts/index.ts';
import {
  addRational,
  compareRational,
  rationalFromNumber,
  roundRationalToFixed,
  type ExactRational,
} from './money.ts';
import { convertWeightToKg } from './esg.ts';

export interface EvaluateDailyWeightWatchdogInput {
  readonly site_id: string;
  readonly civil_date: string;
  readonly threshold_kg: number;
  readonly tickets: readonly WeightTicket[];
}

export interface EvaluateDailyWeightWatchdogResult {
  readonly civil_date: string;
  readonly threshold_kg: number;
  readonly has_observed_data: boolean;
  readonly observed_kg: number | null;
  readonly ticket_count: number;
  readonly ticket_ids: readonly string[];
  readonly ticket_numbers: readonly string[];
  readonly excluded_duplicate_count: number;
  readonly exceeded: boolean;
  readonly evaluation_state: WatchdogEvaluationState;
}

const VALID_WATCHDOG_TICKET_STATUSES = new Set(['pending_destination', 'verified']);

/**
 * Evaluates a daily measured weight watchdog rule deterministically using exact
 * rational arithmetic and strict `>` threshold comparison.
 *
 * Only canonical active tickets on `input.site_id` + `input.civil_date` with
 * `allocation_method === 'measured'`, `ticket_status` in
 * `['pending_destination', 'verified']`, and without destination review flags
 * are summed. Each weighing is counted once across ID, dedupe_fingerprint, and
 * source_observation_id.
 */
export function evaluateDailyMeasuredWeightWatchdog(
  input: EvaluateDailyWeightWatchdogInput
): EvaluateDailyWeightWatchdogResult {
  if (!Number.isFinite(input.threshold_kg) || input.threshold_kg <= 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Watchdog threshold_kg must be positive; got ${String(input.threshold_kg)}`
    );
  }

  const candidates = [...input.tickets]
    .filter((tk) => {
      if (tk.site_id !== input.site_id) return false;
      if (tk.transfer_date !== input.civil_date) return false;
      if (tk.allocation_method !== 'measured') return false;
      if (tk.requires_destination_evidence_review === true) return false;
      const status = tk.ticket_status ?? 'draft';
      return VALID_WATCHDOG_TICKET_STATUSES.has(status);
    })
    .sort((a, b) => {
      const ca = a.created_at ?? '';
      const cb = b.created_at ?? '';
      if (ca !== cb) return ca.localeCompare(cb);
      return a.id.localeCompare(b.id);
    });

  const seenIds = new Set<string>();
  const seenFingerprints = new Set<string>();
  const seenObservations = new Set<string>();

  let sumRational: ExactRational = { num: 0n, den: 1n };
  const includedIds: string[] = [];
  const includedNumbers: string[] = [];
  let excludedDuplicates = 0;

  for (const tk of candidates) {
    const fp = (tk.dedupe_fingerprint ?? '').trim();
    const obsId = (tk.source_observation_id ?? '').trim();

    if (
      seenIds.has(tk.id) ||
      (fp.length > 0 && seenFingerprints.has(fp)) ||
      (obsId.length > 0 && seenObservations.has(obsId))
    ) {
      excludedDuplicates += 1;
      continue;
    }

    seenIds.add(tk.id);
    if (fp.length > 0) seenFingerprints.add(fp);
    if (obsId.length > 0) seenObservations.add(obsId);

    const kgVal =
      typeof tk.normalized_kg === 'number' && Number.isFinite(tk.normalized_kg) && tk.normalized_kg >= 0
        ? tk.normalized_kg
        : convertWeightToKg(tk.raw_weight, tk.raw_unit);

    sumRational = addRational(sumRational, rationalFromNumber(kgVal));
    includedIds.push(tk.id);
    includedNumbers.push(tk.ticket_number);
  }

  const hasObservedData = includedIds.length > 0;
  const observedKg = hasObservedData ? roundRationalToFixed(sumRational, 4) : null;
  const thresholdRational = rationalFromNumber(input.threshold_kg);
  const exceeded = hasObservedData && compareRational(sumRational, thresholdRational) > 0;

  const evaluationState: WatchdogEvaluationState = !hasObservedData
    ? 'no_data'
    : exceeded
      ? 'alert_triggered'
      : 'within_limit';

  return {
    civil_date: input.civil_date,
    threshold_kg: input.threshold_kg,
    has_observed_data: hasObservedData,
    observed_kg: observedKg,
    ticket_count: includedIds.length,
    ticket_ids: includedIds,
    ticket_numbers: includedNumbers,
    excluded_duplicate_count: excludedDuplicates,
    exceeded,
    evaluation_state: evaluationState,
  };
}

export interface WatchdogAuditSummaryInput {
  readonly id: string;
  readonly site_id: string;
  readonly invoice_number?: string | null;
  readonly status: string;
  readonly total_delta_minor?: number | null;
}

export interface WatchdogFindingSummaryInput {
  readonly audit_id: string;
  readonly status: string;
  readonly possible_minor: number;
  readonly validated_minor: number;
}

export interface EvaluateInvoiceDiscrepancyWatchdogInput {
  readonly site_id: string;
  readonly civil_date: string;
  readonly threshold_minor: number;
  readonly audits: readonly WatchdogAuditSummaryInput[];
  readonly findings?: readonly WatchdogFindingSummaryInput[];
}

export interface EvaluateInvoiceDiscrepancyWatchdogResult {
  readonly civil_date: string;
  readonly threshold_minor: number;
  readonly has_observed_data: boolean;
  readonly observed_minor: number | null;
  readonly discrepancy_count: number;
  readonly audit_ids: readonly string[];
  readonly invoice_numbers: readonly string[];
  readonly exceeded: boolean;
  readonly evaluation_state: WatchdogEvaluationState;
}

const CLOSED_DISCREPANCY_AUDIT_STATUSES = new Set(['closed', 'CLEAN_NO_DISPUTE']);
const ACTIVE_DISCREPANCY_FINDING_STATUSES = new Set([
  'possible',
  'validated',
  'in_review',
  'disputed',
]);

/**
 * Deterministically evaluates an invoice discrepancy watchdog on a site.
 * Ignores closed and clean audits, computes each audit's discrepancy minor total
 * from its positive delta or active findings, and triggers strictly above
 * `input.threshold_minor` (default 0 -> any discrepancy > $0.00).
 */
export function evaluateInvoiceDiscrepancyWatchdog(
  input: EvaluateInvoiceDiscrepancyWatchdogInput
): EvaluateInvoiceDiscrepancyWatchdogResult {
  if (!Number.isFinite(input.threshold_minor) || input.threshold_minor < 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Watchdog threshold_minor must be non-negative; got ${String(input.threshold_minor)}`
    );
  }
  const thresholdMinor = Math.round(input.threshold_minor);

  const siteAudits = [...input.audits]
    .filter((a) => a.site_id === input.site_id)
    .sort((a, b) => a.id.localeCompare(b.id));

  if (siteAudits.length === 0) {
    return {
      civil_date: input.civil_date,
      threshold_minor: thresholdMinor,
      has_observed_data: false,
      observed_minor: null,
      discrepancy_count: 0,
      audit_ids: [],
      invoice_numbers: [],
      exceeded: false,
      evaluation_state: 'no_data',
    };
  }

  const findingSumByAudit = new Map<string, number>();
  for (const f of input.findings ?? []) {
    if (!ACTIVE_DISCREPANCY_FINDING_STATUSES.has(f.status)) continue;
    const val = Math.max(
      0,
      Math.round(Math.max(f.validated_minor ?? 0, f.possible_minor ?? 0))
    );
    if (val > 0) {
      findingSumByAudit.set(f.audit_id, (findingSumByAudit.get(f.audit_id) ?? 0) + val);
    }
  }

  let totalObservedDiscrepancyMinor = 0;
  const flaggedAuditIds: string[] = [];
  const flaggedInvoiceNumbers: string[] = [];
  const seenAuditIds = new Set<string>();

  for (const audit of siteAudits) {
    if (seenAuditIds.has(audit.id)) continue;
    seenAuditIds.add(audit.id);
    if (CLOSED_DISCREPANCY_AUDIT_STATUSES.has(audit.status)) continue;

    const deltaMinor =
      typeof audit.total_delta_minor === 'number' && Number.isFinite(audit.total_delta_minor)
        ? Math.max(0, Math.round(audit.total_delta_minor))
        : 0;
    const activeFindingMinor = findingSumByAudit.get(audit.id) ?? 0;
    const discrepancyMinor = Math.max(deltaMinor, activeFindingMinor);

    if (discrepancyMinor > thresholdMinor) {
      totalObservedDiscrepancyMinor += discrepancyMinor;
      flaggedAuditIds.push(audit.id);
      flaggedInvoiceNumbers.push(
        audit.invoice_number?.trim() || `INV-${audit.id.slice(0, 8)}`
      );
    }
  }

  const exceeded = flaggedAuditIds.length > 0;
  return {
    civil_date: input.civil_date,
    threshold_minor: thresholdMinor,
    has_observed_data: true,
    observed_minor: totalObservedDiscrepancyMinor,
    discrepancy_count: flaggedAuditIds.length,
    audit_ids: flaggedAuditIds,
    invoice_numbers: flaggedInvoiceNumbers,
    exceeded,
    evaluation_state: exceeded ? 'alert_triggered' : 'within_limit',
  };
}

export interface WatchdogClarificationContext {
  readonly partial_site_id?: string | null;
  readonly partial_threshold_kg?: number | null;
  readonly partial_metric?: WatchdogMetric | null;
  readonly partial_threshold_minor?: number | null;
  readonly missing_field: 'threshold_kg' | 'site_id';
}

export interface WatchdogUtteranceParseResult {
  readonly matched: boolean;
  readonly metric?: WatchdogMetric;
  readonly threshold_kg: number | null;
  readonly threshold_minor?: number | null;
  readonly site_id: string | null;
  readonly site_name: string | null;
  readonly foreign_site_mentioned?: boolean;
  readonly denied_reason?: string;
  readonly missing_field?: 'threshold_kg' | 'site_id';
  readonly clarification_prompt?: string;
}

function normalizeWatchdogText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.,$\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasDisabledOutboundChannelCue(normalized: string): boolean {
  return /\b(correo|email|e-mail|gmail|outlook|whatsapp|sms|text message|mensaje de texto|llamada telefonica|llama por telefono|phone call)\b/.test(
    normalized
  );
}

function extractThresholdMinorFromText(normalized: string): number {
  const dollarBefore = /\$\s*(\d+(?:[.,]\d{1,2})?)/.exec(normalized);
  if (dollarBefore?.[1]) {
    const dollars = Number(dollarBefore[1].replace(',', '.'));
    if (Number.isFinite(dollars) && dollars >= 0) {
      return Math.round(dollars * 100);
    }
  }
  const currencyUnit =
    /(\d+(?:[.,]\d{1,2})?)\s*(?:usd|dollars?|dolares?|bucks?)\b/i.exec(normalized);
  if (currencyUnit?.[1]) {
    const dollars = Number(currencyUnit[1].replace(',', '.'));
    if (Number.isFinite(dollars) && dollars >= 0) {
      return Math.round(dollars * 100);
    }
  }
  const usdBefore = /\busd\s*(\d+(?:[.,]\d{1,2})?)\b/i.exec(normalized);
  if (usdBefore?.[1]) {
    const dollars = Number(usdBefore[1].replace(',', '.'));
    if (Number.isFinite(dollars) && dollars >= 0) {
      return Math.round(dollars * 100);
    }
  }
  const comparatorNum =
    /\b(?:mayor a|mas de|over|above|exceeds?|more than|supera)\s*(\d+(?:[.,]\d{1,2})?)\b/i.exec(
      normalized
    );
  if (comparatorNum?.[1]) {
    const dollars = Number(comparatorNum[1].replace(',', '.'));
    if (Number.isFinite(dollars) && dollars >= 0) {
      return Math.round(dollars * 100);
    }
  }
  return 0;
}

function extractThresholdKgFromText(
  normalized: string,
  allowBareNumber: boolean
): number | null {
  const unitRegex =
    /(-?\d+(?:[.,]\d+)?)\s*(kilos?|kilogramos?|kilograms?|kgs?|lbs?|libras?|pounds?|metric\s+tons?|short\s+tons?|toneladas?|tonnes?|tons?)\b/i;
  const unitMatch = unitRegex.exec(normalized);

  if (unitMatch?.[1] && unitMatch?.[2]) {
    const rawVal = Number(unitMatch[1].replace(',', '.'));
    if (!Number.isFinite(rawVal) || rawVal <= 0) return null;
    const rawUnitToken = unitMatch[2].trim().toLowerCase().replace(/\s+/g, '_');

    let unit: WeightUnit = 'kg';
    if (
      rawUnitToken.startsWith('lb') ||
      rawUnitToken.startsWith('libra') ||
      rawUnitToken.startsWith('pound')
    ) {
      unit = 'lb';
    } else if (
      rawUnitToken.startsWith('metric_ton') ||
      rawUnitToken.startsWith('tonelada') ||
      rawUnitToken.startsWith('tonne')
    ) {
      unit = 'metric_ton';
    } else if (rawUnitToken.startsWith('short_ton') || rawUnitToken.startsWith('ton')) {
      unit = 'short_ton';
    }

    if (unit === 'kg') {
      return Math.round(rawVal * 100) / 100;
    }
    return Math.round(convertWeightToKg(rawVal, unit) * 100) / 100;
  }

  if (allowBareNumber) {
    const bareMatch = /\b(\d+(?:[.,]\d+)?)\b/.exec(normalized);
    if (bareMatch?.[1]) {
      const val = Number(bareMatch[1].replace(',', '.'));
      if (Number.isFinite(val) && val > 0) {
        return Math.round(val * 100) / 100;
      }
    }
  }

  return null;
}

/**
 * Recognizes ES/EN weight-watchdog and invoice-discrepancy-watchdog creation
 * requests and clarifies missing threshold or authorized site before confirmation.
 */
export function parseWatchdogUtterance(
  utterance: string,
  accessibleSites: readonly Site[],
  selectedSiteId: string,
  options?: {
    readonly allOrgSites?: readonly Site[];
    readonly pendingClarification?: WatchdogClarificationContext | null;
  }
): WatchdogUtteranceParseResult {
  const nq = normalizeWatchdogText(utterance);
  const pending = options?.pendingClarification ?? null;

  if (!nq) {
    return { matched: false, threshold_kg: null, site_id: null, site_name: null };
  }

  // Never disguise disabled external notification channels (email/WhatsApp/SMS/phone) as an active rule
  if (!pending && hasDisabledOutboundChannelCue(nq)) {
    return { matched: false, threshold_kg: null, site_id: null, site_name: null };
  }

  const explicitlyWantsTicketOnly =
    /\b(ticket|soporte|support|central operations|rectific|billing dispute)\b/.test(nq) &&
    !/\b(watchdog|vigila|vigilancia|avisame|alert me|notify me|superamos|exceed|threshold|umbral|discrepancia|discrepancy)\b/.test(
      nq
    );
  if (!pending && explicitlyWantsTicketOnly) {
    return { matched: false, threshold_kg: null, site_id: null, site_name: null };
  }

  const isPureNavigation =
    !pending &&
    /^(open|abre|go to|ve a|ir a|show|muestra|ver|view)\b/.test(nq) &&
    !/\b(create|crea|set|configura|add|new|superamos|exceed|more than|mas de|over|above|\d|discrepancia|discrepancy)\b/.test(
      nq
    );
  if (isPureNavigation) {
    return { matched: false, threshold_kg: null, site_id: null, site_name: null };
  }

  const isPureQuestion =
    !pending &&
    /^(?:what|where|why|how|who|which|explain|tell me about|donde|como|por que|cual|explica|que\s+(?:es|son|fue|fueron|hace|hacen|significa|puedo|pueden|pasa|paso|hay|esta|estan|tiene|tienen))\b/.test(
      nq
    ) &&
    !/\b(create|crea|set up|setup|configura|enable|activa|add|new|haz|pon|mandame|manda|mande|enviame|envia|avisame|avisa|avise|alertame|alerte|alerta|alertas|alert me|notify me|notificame|watch|monitorea|card|tarjeta)\b/.test(
      nq
    );
  if (isPureQuestion) {
    return { matched: false, threshold_kg: null, site_id: null, site_name: null };
  }

  const hasAlertOrWatchVerb =
    /\b(watchdog|vigila|vigilar|vigilancia|avisame|avisa|avise|avisen|alertame|alerte|alerta|alertas|aviso|avisos|notifica|notifique|notificame|alert|alerts|alert me|notify|notify me|notification|notifications|warn|warn me|let me know|watch|watcher|monitorea|monitor|tracking|track|mandame|manda|mande|enviame|envia|envie|dime|diga|send me|tell me|set up|setup|enable|activate|superamos|supera|excedemos|excede|pasamos|exceed|exceeds)\b/.test(
      nq
    ) ||
    (/\b(create|make|add|new|build|generate|regenerate|try again|do it again|set it up|crea|haz|genera|pon)\b/.test(
      nq
    ) &&
      /\b(card|tarjeta|rule|regla|alert|alerta|watchdog|vigilancia|discrepancy|discrepancies|discrepancia|discrepancias|overcharge|overcharges|sobrecargo|sobrecargos|peso|weight|kg|kilos)\b/.test(
        nq
      ));
  const hasWeightOrWasteCue =
    /\b(kilo|kilos|kilogramo|kilogramos|kilogram|kilograms|kg|kgs|lb|lbs|libra|libras|pound|pounds|ton|tons|tonelada|toneladas|tonne|tonnes|peso|weight|residuo|residuos|basura|waste|umbral|limite|limit|threshold|watchdog|vigilancia)\b/.test(
      nq
    );
  const hasInvoiceNoun = /\b(factura|facturas|invoice|invoices)\b/.test(nq);
  const hasInvoiceMonitorCue =
    hasInvoiceNoun &&
    /\b(alerta|alertas|alert|alerts|avisame|avisa|avise|avisen|vigila|vigilar|vigilancia|watchdog|monitorea|monitor|cada dia|todos los dias|diariamente|daily|every day)\b/.test(
      nq
    ) &&
    !/\b(ticket|soporte|support|central|abre|abrir|open|crea un ticket|create a ticket)\b/.test(nq);
  const hasDiscrepancyCue =
    /\b(discrepancia|discrepancias|discrepancy|discrepancies|sobrecargo|sobrecargos|overcharge|overcharges|error de factura|errores de factura|billing error|diferencia en factura|hallazgo|hallazgos|finding|findings|cobran de mas|cobro de mas|cobro extra|cargo extra|extra charge|overbilling|billing mismatch|problema en factura|problemas en factura)\b/.test(
      nq
    ) || hasInvoiceMonitorCue;
  const explicitWatchdogNoun =
    /\b(watchdog|vigilancia)\b/.test(nq) &&
    /\b(create|crea|set|set up|setup|configura|add|new|make|build|generate|regenerate|quiero|haz|pon|abre|activa|enable|turn on|card|tarjeta|rule|regla)\b/.test(
      nq
    );

  const matchedDiscrepancy =
    pending?.partial_metric === 'invoice_discrepancy' ||
    (!pending && hasDiscrepancyCue && (hasAlertOrWatchVerb || explicitWatchdogNoun));
  const matchedWeight =
    pending?.partial_metric === 'daily_measured_weight_kg' ||
    (!pending && !matchedDiscrepancy && ((hasAlertOrWatchVerb && hasWeightOrWasteCue) || explicitWatchdogNoun));

  if (!pending && !matchedDiscrepancy && !matchedWeight) {
    return { matched: false, threshold_kg: null, site_id: null, site_name: null };
  }

  // Check if utterance mentions a site name that belongs to the org (or foreign site) outside accessibleSites
  const accessibleIds = new Set(accessibleSites.map((s) => s.id));
  const foreignNamedSite = options?.allOrgSites?.find((s) => {
    if (accessibleIds.has(s.id)) return false;
    const nm = normalizeWatchdogText(s.name);
    return nm.length > 3 && nq.includes(nm);
  });
  if (foreignNamedSite) {
    return {
      matched: true,
      metric: matchedDiscrepancy ? 'invoice_discrepancy' : 'daily_measured_weight_kg',
      threshold_kg: null,
      threshold_minor: null,
      site_id: null,
      site_name: null,
      foreign_site_mentioned: true,
      denied_reason: `You do not have authorized access to site "${foreignNamedSite.name}".`,
    };
  }

  const explicitAccessibleSite =
    accessibleSites.find((s) => {
      const nm = normalizeWatchdogText(s.name);
      return nm.length > 3 && nq.includes(nm);
    }) ?? null;

  const partialSite = pending?.partial_site_id
    ? accessibleSites.find((s) => s.id === pending.partial_site_id) ?? null
    : null;
  const currentSelectedSite = selectedSiteId
    ? accessibleSites.find((s) => s.id === selectedSiteId) ?? null
    : null;

  const targetSite =
    explicitAccessibleSite ??
    partialSite ??
    currentSelectedSite ??
    (accessibleSites.length === 1 ? accessibleSites[0]! : null);

  if (matchedDiscrepancy) {
    const parsedThresholdMinor =
      typeof pending?.partial_threshold_minor === 'number' && pending.partial_threshold_minor >= 0
        ? pending.partial_threshold_minor
        : extractThresholdMinorFromText(nq);

    if (accessibleSites.length === 0) {
      return {
        matched: true,
        metric: 'invoice_discrepancy',
        threshold_kg: 0,
        threshold_minor: parsedThresholdMinor,
        site_id: null,
        site_name: null,
        denied_reason: 'No authorized site is available for this account.',
      };
    }

    if (!targetSite) {
      const names = accessibleSites.map((s) => s.name).join(', ');
      return {
        matched: true,
        metric: 'invoice_discrepancy',
        threshold_kg: 0,
        threshold_minor: parsedThresholdMinor,
        site_id: null,
        site_name: null,
        missing_field: 'site_id',
        clarification_prompt: `Which authorized site should this invoice discrepancy watchdog monitor? (${names})`,
      };
    }

    return {
      matched: true,
      metric: 'invoice_discrepancy',
      threshold_kg: 0,
      threshold_minor: parsedThresholdMinor,
      site_id: targetSite.id,
      site_name: targetSite.name,
    };
  }

  const allowBare =
    Boolean(pending && pending.missing_field === 'threshold_kg') ||
    /\b(watchdog|vigilancia|umbral|limite|limit|threshold|superamos|exceed|over|above|mas de|more than)\b/.test(
      nq
    );
  const parsedThreshold =
    extractThresholdKgFromText(nq, allowBare) ??
    (typeof pending?.partial_threshold_kg === 'number' && pending.partial_threshold_kg > 0
      ? pending.partial_threshold_kg
      : null);

  if (accessibleSites.length === 0) {
    return {
      matched: true,
      metric: 'daily_measured_weight_kg',
      threshold_kg: parsedThreshold,
      site_id: null,
      site_name: null,
      denied_reason: 'No authorized site is available for this account.',
    };
  }

  if (!targetSite) {
    const names = accessibleSites.map((s) => s.name).join(', ');
    return {
      matched: true,
      metric: 'daily_measured_weight_kg',
      threshold_kg: parsedThreshold,
      site_id: null,
      site_name: null,
      missing_field: 'site_id',
      clarification_prompt: `Which authorized site should this weight watchdog monitor? (${names})`,
    };
  }

  if (parsedThreshold === null || parsedThreshold <= 0) {
    return {
      matched: true,
      metric: 'daily_measured_weight_kg',
      threshold_kg: null,
      site_id: targetSite.id,
      site_name: targetSite.name,
      missing_field: 'threshold_kg',
      clarification_prompt: `What daily measured weight threshold in kg should trigger an alert at ${targetSite.name}? For example, reply "200 kg".`,
    };
  }

  return {
    matched: true,
    metric: 'daily_measured_weight_kg',
    threshold_kg: parsedThreshold,
    site_id: targetSite.id,
    site_name: targetSite.name,
  };
}

export interface UnsupportedAutomationDetection {
  readonly unsupported: boolean;
  readonly reason_code?: 'outbound_channel_disabled' | 'unsupported_automation';
  readonly message_en?: string;
  readonly message_es?: string;
}

/**
 * Deterministically catches automation or outbound messaging requests that the
 * platform cannot currently execute, so Ask VeriWaste refuses honestly on turn
 * 1 instead of hallucinating promises.
 */
export function detectUnsupportedAutomationRequest(
  utterance: string
): UnsupportedAutomationDetection {
  const nq = normalizeWatchdogText(utterance);
  if (!nq) return { unsupported: false };

  // Ignore pure questions/explanations like "what watchdogs do you support?"
  if (
    /^(what|how|why|which|where|que|como|cuales|donde)\b/.test(nq) &&
    !/\b(mandame|manda|enviame|envia|programa|schedule|avisame|alert me|notify me|remind me|recordatorio)\b/.test(
      nq
    )
  ) {
    return { unsupported: false };
  }

  if (hasDisabledOutboundChannelCue(nq)) {
    const wantsAction =
      /\b(send|email|mail|whatsapp|sms|text|call|notify|alert|schedule|daily|weekly|every|manda|mandame|envia|enviame|escribe|llama|notifica|alerta|programa|cada|todos los)\b/.test(
        nq
      );
    if (wantsAction) {
      return {
        unsupported: true,
        reason_code: 'outbound_channel_disabled',
        message_en:
          'I cannot send outbound emails, WhatsApp/SMS messages, or automated phone calls. What I CAN create for you right now (saved in Watchdog Center after confirmation) is an in-app Daily Weight Watchdog or Invoice Discrepancy Watchdog, or a Support Ticket.',
        message_es:
          'No puedo enviar correos electrónicos salientes, mensajes de WhatsApp/SMS ni llamadas automáticas. Lo que SÍ puedo crear ahora mismo en la app (tras tu confirmación y con ID verificado en base de datos) es una Vigilancia de Peso Diario, una Vigilancia de Discrepancias en Facturas, o un Ticket de Soporte.',
      };
    }
  }

  const wantsAutomation =
    /\b(cada dia|todos los dias|diariamente|semanalmente|cada semana|cada lunes|cada viernes|every day|daily|weekly|every monday|every friday|recordatorio|remind me|cron|schedule a|programa una|programame)\b/.test(
      nq
    ) &&
    /\b(alerta|aviso|avisame|mandame|enviame|notify|alert|report|resumen|summary|revisa|check|remind|recordar|dime|diga)\b/.test(
      nq
    );

  if (wantsAutomation) {
    // If parseWatchdogUtterance matches it, it IS supported!
    const wd = parseWatchdogUtterance(utterance, [], '');
    if (wd.matched) {
      return { unsupported: false };
    }
    return {
      unsupported: true,
      reason_code: 'unsupported_automation',
      message_en:
        'I cannot schedule arbitrary custom reports or reminders yet, and I will never pretend an automation is running when it is not saved. Currently supported executable automations (requiring your confirmation card) are: (1) Daily Weight Watchdog (> kg threshold), (2) Invoice Discrepancy Watchdog (> $0 or > $X threshold), (3) Support & Central Operations Tickets, and (4) FieldScan Corrective Actions.',
      message_es:
        'Aún no puedo programar recordatorios o reportes periódicos arbitrarios, y nunca te diré que algo está corriendo si no quedó guardado en base de datos. Hoy SÍ puedo ejecutar con tarjeta de confirmación: (1) Vigilancia de Peso Diario (> kg), (2) Vigilancia de Discrepancias en Facturas (> $0 o > $X), (3) Tickets de Soporte y (4) Acciones Correctivas de FieldScan.',
    };
  }

  return { unsupported: false };
}
