import {
  AcknowledgeWatchdogAlertRequestSchema,
  canCaptureEvidence,
  canManageFactory,
  canReplayTraces,
  canViewFinancials,
  canViewTraces,
  CreateWatchdogRuleRequestSchema,
  PromoteFactoryTemplateRequestSchema,
  RollbackFactoryTemplateRequestSchema,
  ToggleWatchdogRuleRequestSchema,
  UuidSchema,
  VeriWasteError,
  VoiceSimulateRequestSchema,
  type ActionVerificationReceipt,
  type CustomerClass,
  type OutboundPolicy,
  type Site,
  type WasteStream,
  type WatchdogAlertDto,
  type WatchdogMetric,
  type WatchdogRuleDto,
  type WatchdogSummaryDto,
} from '../../shared/contracts/index.ts';
import {
  detectUnsupportedAutomationRequest,
  evaluateDailyMeasuredWeightWatchdog,
  evaluateInvoiceAudit,
  evaluateInvoiceDiscrepancyWatchdog,
  parseWatchdogUtterance,
  type AuditLineInput,
  type EvaluateDailyWeightWatchdogResult,
  type EvaluateInvoiceDiscrepancyWatchdogResult,
  type WatchdogClarificationContext,
} from '../../shared/domain/index.ts';
import {
  promoteTemplate,
  rollbackTemplate,
  type FactoryTemplateRecord,
} from '../../shared/factory/index.ts';
import {
  simulateVoiceCallEvent,
} from '../../shared/adapters/index.ts';
import {
  conditionalUpdateVersioned,
  emitTraceSpan,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapFactoryTemplateDto,
  mapMailboxMessageDto,
  mapSiteDto,
  mapTraceLogDto,
  mapVoiceCallEventDto,
  mapWeightTicketDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toCivilDate,
  todayLocalDate,
  toDtoId,
  toNullableIsoTs,
  toNullableNum,
  toNum,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function formatUsdMinorBrief(minorVal: unknown): string {
  const n = typeof minorVal === 'number' && Number.isFinite(minorVal) ? minorVal : 0;
  return `$${(n / 100).toFixed(2)}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function unwrapLlmText(val: unknown, depth = 0): string | null {
  if (depth > 4 || val == null) return null;
  if (typeof val === 'string') {
    const clean = val.trim();
    return clean.length > 0 ? clean : null;
  }
  if (typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (Array.isArray(rec.choices) && rec.choices.length > 0) {
      const first = rec.choices[0] as Record<string, unknown> | undefined;
      const msgContent =
        first && typeof first.message === 'object' && first.message
          ? (first.message as Record<string, unknown>).content
          : first?.text;
      const fromChoice = unwrapLlmText(msgContent, depth + 1);
      if (fromChoice) return fromChoice;
    }
    for (const k of ['response', 'output', 'text', 'content', 'answer', 'message', 'data']) {
      if (k in rec) {
        const found = unwrapLlmText(rec[k], depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

const ALLOWED_TTS_VOICES = new Set(['nova', 'coral', 'alloy', 'sage', 'marin', 'cedar']);

function stripAssistantSpeechText(raw: string): string {
  return raw
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, 'case record')
    .replace(/[«»`*_#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

const SUPPORT_CATEGORIES = [
  'billing_dispute',
  'rectification',
  'service_issue',
  'contract_review',
  'compliance_rsco',
  'general',
] as const;
const SUPPORT_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
const SUPPORT_STATUSES = [
  'open',
  'in_review',
  'waiting_on_carrier',
  'resolved',
  'closed',
] as const;
const SUPPORT_SOURCES = ['manual', 'ask_chat', 'voice_live'] as const;

type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];
type SupportStatus = (typeof SUPPORT_STATUSES)[number];
type SupportSource = (typeof SUPPORT_SOURCES)[number];

function pickEnumValue<T extends readonly string[]>(
  val: unknown,
  allowed: T,
  fallback: T[number]
): T[number] {
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    const hit = allowed.find((x) => x === clean);
    if (hit) return hit;
  }
  return fallback;
}

function isFinancialTicketCategory(category: string): boolean {
  return category === 'billing_dispute' || category === 'contract_review';
}

function canAccessTicketRow(
  session: { role: string; site_ids: readonly string[]; user_id: string },
  row: Record<string, unknown>
): boolean {
  const siteId = String(row.site_id ?? '');
  if (!hasSiteAccess(session.role as never, session.site_ids, siteId)) {
    return false;
  }
  if (!canViewFinancials(session.role as never) && isFinancialTicketCategory(String(row.category ?? ''))) {
    return String(row.requested_by_user_id ?? '') === session.user_id;
  }
  return true;
}

function mapSupportTicketDto(
  r: Record<string, unknown> & { id: string },
  sessionRole: string,
  siteNameById: Map<string, string>
) {
  const allowFin = canViewFinancials(sessionRole as never);
  const siteId = String(r.site_id ?? '');
  return {
    id: toDtoId(r),
    org_id: String(r.org_id ?? ''),
    site_id: siteId,
    site_name: siteNameById.get(siteId) ?? (siteId ? siteId.slice(0, 8) : 'Unknown site'),
    ticket_code: String(r.ticket_code ?? `VW-TKT-${toDtoId(r).slice(0, 6).toUpperCase()}`),
    title: String(r.title ?? 'Support Ticket'),
    category: pickEnumValue(r.category, SUPPORT_CATEGORIES, 'general'),
    priority: pickEnumValue(r.priority, SUPPORT_PRIORITIES, 'normal'),
    status: pickEnumValue(r.status, SUPPORT_STATUSES, 'open'),
    description: String(r.description ?? ''),
    audit_id: allowFin && typeof r.audit_id === 'string' && r.audit_id ? r.audit_id : null,
    invoice_number:
      allowFin && typeof r.invoice_number === 'string' && r.invoice_number
        ? r.invoice_number
        : null,
    dispute_id: allowFin && typeof r.dispute_id === 'string' && r.dispute_id ? r.dispute_id : null,
    source: pickEnumValue(r.source, SUPPORT_SOURCES, 'manual'),
    requested_by_user_id: String(r.requested_by_user_id ?? ''),
    requested_by_name: String(r.requested_by_name ?? 'User'),
    requested_by_role: String(r.requested_by_role ?? ''),
    assigned_team: String(r.assigned_team ?? 'Central Operations'),
    resolution_summary:
      typeof r.resolution_summary === 'string' && r.resolution_summary ? r.resolution_summary : null,
    unread_for_requester: Boolean(r.unread_for_requester),
    last_reply_by: typeof r.last_reply_by === 'string' && r.last_reply_by ? r.last_reply_by : null,
    last_reply_at: toNullableIsoTs(r.last_reply_at),
    message_count: toNum(r.message_count, 1),
    expected_version: toNum(r.expected_version, 1),
    created_at: toNullableIsoTs(r.created_at ?? r.created_date) ?? nowIso(),
    updated_at: toNullableIsoTs(r.updated_at ?? r.created_at ?? r.created_date) ?? nowIso(),
  };
}

function mapSupportTicketMessageDto(r: Record<string, unknown> & { id: string }) {
  const sideRaw = String(r.author_side ?? 'requester');
  const author_side =
    sideRaw === 'central_ops' || sideRaw === 'system' ? sideRaw : ('requester' as const);
  const srcRaw = String(r.source ?? 'manual');
  const source =
    srcRaw === 'ask_chat' || srcRaw === 'voice_live' || srcRaw === 'system'
      ? srcRaw
      : ('manual' as const);
  return {
    id: toDtoId(r),
    ticket_id: String(r.ticket_id ?? ''),
    author_user_id: String(r.author_user_id ?? ''),
    author_name: String(r.author_name ?? 'User'),
    author_role: String(r.author_role ?? ''),
    author_side,
    body: String(r.body ?? ''),
    source,
    created_at: toNullableIsoTs(r.created_at ?? r.created_date) ?? nowIso(),
  };
}

function summarizeTickets(tickets: Array<{ status: string; unread_for_requester: boolean }>) {
  return {
    total: tickets.length,
    open: tickets.filter((t) => t.status === 'open').length,
    in_review: tickets.filter((t) => t.status === 'in_review').length,
    waiting_on_carrier: tickets.filter((t) => t.status === 'waiting_on_carrier').length,
    resolved: tickets.filter((t) => t.status === 'resolved').length,
    closed: tickets.filter((t) => t.status === 'closed').length,
    unread_replies: tickets.filter((t) => t.unread_for_requester).length,
  };
}

function buildNextTicketCode(existingRows: Array<Record<string, unknown>>): string {
  let maxNum = existingRows.length;
  for (const r of existingRows) {
    const m = String(r.ticket_code ?? '').match(/VW-TKT-(\d+)/i);
    if (m?.[1]) {
      const parsed = Number.parseInt(m[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `VW-TKT-${String(maxNum + 1).padStart(3, '0')}`;
}

function normalizeProposalText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isWatchdogOwner(
  session: { user_id: string; email: string; org_id: string },
  row: Record<string, unknown>
): boolean {
  const rowOrgId = String(row.org_id ?? '');
  const rowOwnerId = String(row.owner_user_id ?? '');
  const rowOwnerEmail = String(row.owner_email ?? '').trim().toLowerCase();
  const sessionEmail = session.email.trim().toLowerCase();
  return (
    rowOrgId === session.org_id &&
    rowOwnerId === session.user_id &&
    rowOwnerEmail === sessionEmail
  );
}

function resolveWatchdogMetric(raw: unknown): WatchdogMetric {
  return raw === 'invoice_discrepancy' ? 'invoice_discrepancy' : 'daily_measured_weight_kg';
}

function canAccessWatchdogMetric(role: string, metric: WatchdogMetric): boolean {
  if (metric === 'invoice_discrepancy') {
    return canViewFinancials(role as never);
  }
  return true;
}

function mapWatchdogRuleDto(
  r: Record<string, unknown> & { id: string },
  siteMap: Map<string, Site>
): WatchdogRuleDto {
  const siteId = String(r.site_id ?? '');
  const site = siteMap.get(siteId);
  const metric = resolveWatchdogMetric(r.metric);
  const evalRaw = String(r.last_evaluation_state ?? 'no_data');
  const last_evaluation_state: WatchdogRuleDto['last_evaluation_state'] =
    evalRaw === 'alert_triggered' || evalRaw === 'within_limit' ? evalRaw : 'no_data';
  const statusRaw = String(r.status ?? 'active');
  const status: WatchdogRuleDto['status'] = statusRaw === 'paused' ? 'paused' : 'active';
  const thresholdMinor = Math.max(0, Math.round(toNum(r.threshold_minor, 0)));
  const thresholdKg =
    metric === 'invoice_discrepancy'
      ? Math.max(0, toNum(r.threshold_kg, 0))
      : toNum(r.threshold_kg, 200);
  const defaultName =
    metric === 'invoice_discrepancy'
      ? `Invoice Discrepancy Watchdog · ${site?.name ?? 'Site'} (${
          thresholdMinor > 0 ? `> ${formatUsdMinorBrief(thresholdMinor)}` : 'Any > $0.00'
        })`
      : `Daily Weight Watchdog · ${site?.name ?? 'Site'}`;

  return {
    id: toDtoId(r),
    org_id: String(r.org_id ?? ''),
    site_id: siteId,
    site_name: site?.name ?? (siteId ? siteId.slice(0, 8) : 'Unknown site'),
    site_timezone: site?.timezone ?? 'America/Los_Angeles',
    owner_user_id: String(r.owner_user_id ?? ''),
    owner_email: String(r.owner_email ?? ''),
    owner_name: String(r.owner_name ?? 'User'),
    name: String(r.name ?? defaultName),
    metric,
    operator: 'gt',
    threshold_kg: thresholdKg,
    threshold_minor: thresholdMinor,
    status,
    source: pickEnumValue(r.source, SUPPORT_SOURCES, 'manual'),
    last_evaluated_at: toNullableIsoTs(r.last_evaluated_at),
    last_evaluated_date: r.last_evaluated_date ? toCivilDate(r.last_evaluated_date) : null,
    last_observed_kg: toNullableNum(r.last_observed_kg),
    last_observed_minor: toNullableNum(r.last_observed_minor),
    has_observed_data: Boolean(r.has_observed_data),
    last_evaluation_state,
    last_ticket_ids: Array.isArray(r.last_ticket_ids) ? r.last_ticket_ids.map(String) : [],
    last_audit_ids: Array.isArray(r.last_audit_ids) ? r.last_audit_ids.map(String) : [],
    last_invoice_numbers: Array.isArray(r.last_invoice_numbers)
      ? r.last_invoice_numbers.map(String)
      : [],
    last_discrepancy_count: Math.max(0, Math.round(toNum(r.last_discrepancy_count, 0))),
    last_alert_id: typeof r.last_alert_id === 'string' && r.last_alert_id ? r.last_alert_id : null,
    expected_version: toNum(r.expected_version, 1),
    created_at: toNullableIsoTs(r.created_at ?? r.created_date) ?? nowIso(),
    updated_at: toNullableIsoTs(r.updated_at ?? r.created_at ?? r.created_date) ?? nowIso(),
  };
}

function mapWatchdogAlertDto(
  r: Record<string, unknown> & { id: string },
  siteMap: Map<string, Site>,
  ruleNameById: Map<string, string>
): WatchdogAlertDto {
  const siteId = String(r.site_id ?? '');
  const ruleId = String(r.rule_id ?? '');
  const metric = resolveWatchdogMetric(r.metric);
  const site = siteMap.get(siteId);
  const status: WatchdogAlertDto['status'] =
    String(r.status ?? 'open') === 'acknowledged' ? 'acknowledged' : 'open';
  const thresholdMinor = Math.max(0, Math.round(toNum(r.threshold_minor, 0)));
  const fallbackRuleName =
    metric === 'invoice_discrepancy'
      ? `Invoice Discrepancy > ${formatUsdMinorBrief(thresholdMinor)}`
      : `Daily Weight > ${toNum(r.threshold_kg, 0)} kg`;
  return {
    id: toDtoId(r),
    org_id: String(r.org_id ?? ''),
    site_id: siteId,
    site_name: site?.name ?? (siteId ? siteId.slice(0, 8) : 'Unknown site'),
    rule_id: ruleId,
    rule_name: ruleNameById.get(ruleId) ?? fallbackRuleName,
    owner_user_id: String(r.owner_user_id ?? ''),
    dedupe_key: String(r.dedupe_key ?? `${ruleId}:${toCivilDate(r.civil_date)}`),
    metric,
    civil_date: toCivilDate(r.civil_date),
    observed_kg: toNum(r.observed_kg, 0),
    threshold_kg: toNum(r.threshold_kg, 0),
    observed_minor: Math.max(0, Math.round(toNum(r.observed_minor, 0))),
    threshold_minor: thresholdMinor,
    ticket_ids: Array.isArray(r.ticket_ids) ? r.ticket_ids.map(String) : [],
    ticket_numbers: Array.isArray(r.ticket_numbers) ? r.ticket_numbers.map(String) : [],
    audit_ids: Array.isArray(r.audit_ids) ? r.audit_ids.map(String) : [],
    invoice_numbers: Array.isArray(r.invoice_numbers) ? r.invoice_numbers.map(String) : [],
    discrepancy_count: Math.max(0, Math.round(toNum(r.discrepancy_count, 0))),
    status,
    triggered_at: toNullableIsoTs(r.triggered_at ?? r.created_at) ?? nowIso(),
    last_evaluated_at: toNullableIsoTs(r.last_evaluated_at ?? r.updated_at ?? r.created_at) ?? nowIso(),
    acknowledged_at: toNullableIsoTs(r.acknowledged_at),
    expected_version: toNum(r.expected_version, 1),
    created_at: toNullableIsoTs(r.created_at ?? r.created_date) ?? nowIso(),
    updated_at: toNullableIsoTs(r.updated_at ?? r.created_at ?? r.created_date) ?? nowIso(),
  };
}

function summarizeWatchdogs(
  rules: readonly WatchdogRuleDto[],
  alerts: readonly WatchdogAlertDto[],
  siteMap: Map<string, Site>
): WatchdogSummaryDto {
  const openAlerts = alerts.filter((a) => a.status === 'open');
  const triggeredToday = openAlerts.filter((a) => {
    const tz = siteMap.get(a.site_id)?.timezone ?? 'America/Los_Angeles';
    return a.civil_date === todayLocalDate(tz);
  }).length;
  return {
    total_rules: rules.length,
    active_rules: rules.filter((r) => r.status === 'active').length,
    paused_rules: rules.filter((r) => r.status === 'paused').length,
    open_alerts: openAlerts.length,
    triggered_today: triggeredToday,
  };
}

async function evaluateAndPersistWatchdogRuleNow(
  base44: Base44ClientLike,
  ruleRow: Record<string, unknown> & { id: string },
  site: Site
): Promise<{
  ruleRow: Record<string, unknown> & { id: string };
  alertRow: (Record<string, unknown> & { id: string }) | null;
  evaluation: EvaluateDailyWeightWatchdogResult | EvaluateInvoiceDiscrepancyWatchdogResult;
}> {
  const srv = base44.asServiceRole;
  const orgId = String(ruleRow.org_id ?? '');
  const ruleId = toDtoId(ruleRow);
  const metric = resolveWatchdogMetric(ruleRow.metric);
  const civilDate = todayLocalDate(site.timezone || 'America/Los_Angeles');
  const evalTs = nowIso();

  let alertRow: (Record<string, unknown> & { id: string }) | null = null;
  let canonicalAlertId: string | null =
    typeof ruleRow.last_alert_id === 'string' && ruleRow.last_alert_id
      ? ruleRow.last_alert_id
      : null;

  if (metric === 'invoice_discrepancy') {
    const [rawAudits, rawFindings] = await Promise.all([
      filterAllByQuery(
        srv.entities.InvoiceAudit,
        { org_id: orgId, site_id: site.id },
        '-created_at',
        200
      ),
      filterAllByQuery(srv.entities.Finding, { org_id: orgId }, '-created_at', 500),
    ]);

    const evalOut = evaluateInvoiceDiscrepancyWatchdog({
      site_id: site.id,
      civil_date: civilDate,
      threshold_minor: Math.max(0, Math.round(toNum(ruleRow.threshold_minor, 0))),
      audits: rawAudits.map((a) => ({
        id: toDtoId(a),
        site_id: String(a.site_id ?? ''),
        invoice_number:
          typeof a.invoice_number === 'string' && a.invoice_number ? a.invoice_number : null,
        status: String(a.status ?? 'queued'),
        total_delta_minor: toNullableNum(a.total_delta_minor),
      })),
      findings: rawFindings.map((f) => ({
        audit_id: String(f.audit_id ?? ''),
        status: String(f.status ?? 'possible'),
        possible_minor: toNum(f.possible_minor, 0),
        validated_minor: toNum(f.validated_minor, 0),
      })),
    });

    if (evalOut.exceeded && evalOut.observed_minor !== null && srv.entities.WatchdogAlert) {
      const dedupeKey = `${ruleId}:${civilDate}`;
      const existing = await filterAllByQuery(
        srv.entities.WatchdogAlert,
        { org_id: orgId, dedupe_key: dedupeKey },
        'created_at',
        10
      );
      if (existing[0]) {
        canonicalAlertId = toDtoId(existing[0]);
        alertRow = await conditionalUpdateVersioned(
          srv.entities.WatchdogAlert,
          String(existing[0].id),
          toNum(existing[0].expected_version, 1),
          {
            observed_minor: evalOut.observed_minor,
            threshold_minor: evalOut.threshold_minor,
            audit_ids: [...evalOut.audit_ids],
            invoice_numbers: [...evalOut.invoice_numbers],
            discrepancy_count: evalOut.discrepancy_count,
            last_evaluated_at: evalTs,
          }
        );
      } else {
        const alertId = newUuid();
        canonicalAlertId = alertId;
        alertRow = await srv.entities.WatchdogAlert.create({
          vw_id: alertId,
          org_id: orgId,
          site_id: site.id,
          rule_id: ruleId,
          owner_user_id: String(ruleRow.owner_user_id ?? ''),
          owner_email: String(ruleRow.owner_email ?? ''),
          dedupe_key: dedupeKey,
          metric: 'invoice_discrepancy',
          civil_date: civilDate,
          observed_kg: 0,
          threshold_kg: 0,
          observed_minor: evalOut.observed_minor,
          threshold_minor: evalOut.threshold_minor,
          ticket_ids: [],
          ticket_numbers: [],
          audit_ids: [...evalOut.audit_ids],
          invoice_numbers: [...evalOut.invoice_numbers],
          discrepancy_count: evalOut.discrepancy_count,
          status: 'open',
          triggered_at: evalTs,
          last_evaluated_at: evalTs,
          expected_version: 1,
          created_at: evalTs,
          updated_at: evalTs,
        });
      }
    }

    const updatedRule = await conditionalUpdateVersioned(
      srv.entities.WatchdogRule,
      String(ruleRow.id),
      toNum(ruleRow.expected_version, 1),
      {
        last_evaluated_at: evalTs,
        last_evaluated_date: civilDate,
        last_observed_minor: evalOut.observed_minor,
        has_observed_data: evalOut.has_observed_data,
        last_evaluation_state: evalOut.evaluation_state,
        last_audit_ids: [...evalOut.audit_ids],
        last_invoice_numbers: [...evalOut.invoice_numbers],
        last_discrepancy_count: evalOut.discrepancy_count,
        ...(canonicalAlertId ? { last_alert_id: canonicalAlertId } : {}),
      },
      evalOut.observed_minor === null ? { last_observed_minor: '' } : undefined
    );

    return { ruleRow: updatedRule, alertRow, evaluation: evalOut };
  }

  const rawTickets = await filterAllByQuery(
    srv.entities.WeightTicket,
    { org_id: orgId, site_id: site.id, transfer_date: civilDate },
    'created_at',
    1000
  );
  const tickets = rawTickets.map(mapWeightTicketDto);
  const evalOut = evaluateDailyMeasuredWeightWatchdog({
    site_id: site.id,
    civil_date: civilDate,
    threshold_kg: toNum(ruleRow.threshold_kg, 0),
    tickets,
  });

  if (evalOut.exceeded && evalOut.observed_kg !== null && srv.entities.WatchdogAlert) {
    const dedupeKey = `${ruleId}:${civilDate}`;
    const existing = await filterAllByQuery(
      srv.entities.WatchdogAlert,
      { org_id: orgId, dedupe_key: dedupeKey },
      'created_at',
      10
    );
    if (existing[0]) {
      canonicalAlertId = toDtoId(existing[0]);
      alertRow = await conditionalUpdateVersioned(
        srv.entities.WatchdogAlert,
        String(existing[0].id),
        toNum(existing[0].expected_version, 1),
        {
          observed_kg: evalOut.observed_kg,
          threshold_kg: evalOut.threshold_kg,
          ticket_ids: [...evalOut.ticket_ids],
          ticket_numbers: [...evalOut.ticket_numbers],
          last_evaluated_at: evalTs,
        }
      );
    } else {
      const alertId = newUuid();
      canonicalAlertId = alertId;
      alertRow = await srv.entities.WatchdogAlert.create({
        vw_id: alertId,
        org_id: orgId,
        site_id: site.id,
        rule_id: ruleId,
        owner_user_id: String(ruleRow.owner_user_id ?? ''),
        owner_email: String(ruleRow.owner_email ?? ''),
        dedupe_key: dedupeKey,
        metric: 'daily_measured_weight_kg',
        civil_date: civilDate,
        observed_kg: evalOut.observed_kg,
        threshold_kg: evalOut.threshold_kg,
        observed_minor: 0,
        threshold_minor: 0,
        ticket_ids: [...evalOut.ticket_ids],
        ticket_numbers: [...evalOut.ticket_numbers],
        audit_ids: [],
        invoice_numbers: [],
        discrepancy_count: 0,
        status: 'open',
        triggered_at: evalTs,
        last_evaluated_at: evalTs,
        expected_version: 1,
        created_at: evalTs,
        updated_at: evalTs,
      });
    }
  }

  const updatedRule = await conditionalUpdateVersioned(
    srv.entities.WatchdogRule,
    String(ruleRow.id),
    toNum(ruleRow.expected_version, 1),
    {
      last_evaluated_at: evalTs,
      last_evaluated_date: civilDate,
      last_observed_kg: evalOut.observed_kg,
      has_observed_data: evalOut.has_observed_data,
      last_evaluation_state: evalOut.evaluation_state,
      last_ticket_ids: [...evalOut.ticket_ids],
      ...(canonicalAlertId ? { last_alert_id: canonicalAlertId } : {}),
    },
    evalOut.observed_kg === null ? { last_observed_kg: '' } : undefined
  );

  return { ruleRow: updatedRule, alertRow, evaluation: evalOut };
}

function buildVerificationReceipt(input: {
  entityName: string;
  recordId: string;
  recordCode?: string;
  triggerMode: string;
  detail: string;
}): ActionVerificationReceipt {
  return {
    verified_in_db: true,
    entity_name: input.entityName,
    record_id: input.recordId,
    ...(input.recordCode ? { record_code: input.recordCode } : {}),
    verified_at: nowIso(),
    trigger_mode: input.triggerMode,
    detail: input.detail,
  };
}

function toFactoryRecord(r: Record<string, unknown> & { id: string }): FactoryTemplateRecord {
  const evalObj = (r.eval_metrics as Record<string, unknown>) ?? {};
  return {
    id: toDtoId(r),
    template_name: String(r.template_name),
    version: String(r.version),
    status: (r.status as FactoryTemplateRecord['status']) ?? 'staging',
    changelog: Array.isArray(r.changelog) ? r.changelog.map(String) : [],
    client_mappings: Array.isArray(r.client_mappings) ? r.client_mappings.map(String) : [],
    financial_invariance_passed: r.financial_invariance_passed !== false,
    eval_metrics: {
      precision: toNum(evalObj.precision, 0),
      recall: toNum(evalObj.recall, 0),
      automation_coverage: toNum(evalObj.automation_coverage, 0),
      false_block_rate: toNum(evalObj.false_block_rate, 0),
      avg_cost_usd: toNum(evalObj.avg_cost_usd, 0),
    },
    created_at: toNullableIsoTs(r.created_at ?? r.created_date) ?? nowIso(),
  };
}

export async function handleOpsAgentsRequest(
  req: Request,
  base44: Base44ClientLike
): Promise<Response> {
  let traceId: string | undefined;
  try {
    const session = await resolveAuthenticatedSession(base44);
    const parsedReq = await parseRequestPayload(req);
    traceId = parsedReq.traceId;
    const action = parsedReq.action;
    const body = parsedReq.body;
    const srv = base44.asServiceRole;

    if (action === 'list_traces') {
      if (!canViewTraces(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot view agent traces`
        );
      }

      const siteFilter = body.site_id ? zodParse(UuidSchema, body.site_id) : null;
      if (siteFilter && !hasSiteAccess(session.role, session.site_ids, siteFilter)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteFilter}"`);
      }

      const query: Record<string, unknown> = {
        org_id: session.org_id,
        ...(siteFilter ? { site_id: siteFilter } : {}),
        ...(typeof body.run_id === 'string' && body.run_id ? { run_id: body.run_id } : {}),
        ...(typeof body.decision === 'string' && body.decision
          ? { decision: body.decision }
          : {}),
        ...(typeof body.is_replay === 'boolean' ? { is_replay: body.is_replay } : {}),
      };

      const rows = await filterAllByQuery(srv.entities.AgentTraceLog, query, '-created_at', 200);
      const traces = rows
        .filter((r) => !r.site_id || hasSiteAccess(session.role, session.site_ids, String(r.site_id)))
        .map((r) => mapTraceLogDto(r));

      return toJson({ traces });
    }

    if (action === 'get_trace_tree') {
      if (!canViewTraces(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot view trace trees`
        );
      }

      const reqTraceId = zodParse(UuidSchema, body.trace_id);
      const spanRows = await filterAllByQuery(srv.entities.AgentTraceLog, {
        org_id: session.org_id,
        trace_id: reqTraceId,
      });

      if (spanRows.length === 0) {
        throw new VeriWasteError('VW_NOT_FOUND', `Trace "${reqTraceId}" not found`);
      }

      for (const s of spanRows) {
        if (s.site_id && !hasSiteAccess(session.role, session.site_ids, String(s.site_id))) {
          throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${String(s.site_id)}"`);
        }
      }

      const spans = spanRows
        .map((r) => mapTraceLogDto(r))
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      const totalCostUsd = spans.reduce((acc, s) => acc + (s.cost_usd ?? 0), 0);
      const costIsEstimated = spans.some((s) => s.cost_is_estimated);

      return toJson({
        trace_id: reqTraceId,
        spans,
        total_cost_usd: Number(totalCostUsd.toFixed(6)),
        cost_is_estimated: costIsEstimated,
      });
    }

    if (action === 'replay_trace') {
      if (!canReplayTraces(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot replay traces`
        );
      }

      const reqTraceId = zodParse(UuidSchema, body.trace_id);
      const spanRows = await filterAllByQuery(srv.entities.AgentTraceLog, {
        org_id: session.org_id,
        trace_id: reqTraceId,
      });
      if (spanRows.length === 0) {
        throw new VeriWasteError('VW_NOT_FOUND', `Trace "${reqTraceId}" not found`);
      }

      const firstSiteId = spanRows.find((s) => s.site_id)?.site_id
        ? String(spanRows.find((s) => s.site_id)!.site_id)
        : null;
      if (firstSiteId && !hasSiteAccess(session.role, session.site_ids, firstSiteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${firstSiteId}"`);
      }

      let auditId: string | null = null;
      for (const s of spanRows) {
        const meta = (s.metadata_scrubbed as Record<string, unknown>) ?? {};
        if (typeof meta.audit_id === 'string') {
          auditId = meta.audit_id;
          break;
        }
        if (typeof s.run_id === 'string' && s.run_id.startsWith('audit:')) {
          auditId = s.run_id.slice('audit:'.length);
          break;
        }
      }
      if (!auditId && firstSiteId) {
        const siteAudits = await filterAllByQuery(srv.entities.InvoiceAudit, {
          org_id: session.org_id,
          site_id: firstSiteId,
        });
        if (siteAudits[0]) auditId = toDtoId(siteAudits[0]);
      }

      const replayRunId = newUuid();
      let parityVerified = true;
      let replayedTotalExpectedMinor: number | null = null;

      if (auditId) {
        const auditRow = await findOneByVwId(
          srv.entities.InvoiceAudit,
          auditId,
          session.org_id
        );
        if (auditRow) {
          const siteId = String(auditRow.site_id);
          const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
          const latestRevNum = toNum(auditRow.latest_revision, 1);
          const revRows = await filterAllByQuery(srv.entities.InvoiceRevision, {
            org_id: session.org_id,
            audit_id: auditId,
            revision_number: latestRevNum,
          });
          const revRow = revRows[0] ?? null;
          const revId = revRow
            ? toDtoId(revRow)
            : auditRow.current_revision_id
              ? String(auditRow.current_revision_id)
              : null;
          const [lineRows, findingRows, linkRows] = await Promise.all([
            filterAllByQuery(srv.entities.InvoiceLine, {
              org_id: session.org_id,
              audit_id: auditId,
              ...(revId ? { revision_id: revId } : {}),
            }),
            filterAllByQuery(srv.entities.Finding, {
              org_id: session.org_id,
              audit_id: auditId,
              ...(revId ? { revision_id: revId } : {}),
            }),
            filterAllByQuery(srv.entities.EvidenceLink, {
              org_id: session.org_id,
              audit_id: auditId,
            }),
          ]);

          const auditLines: AuditLineInput[] = lineRows
            .sort((a, b) => toNum(a.line_number, 1) - toNum(b.line_number, 1))
            .map((lr) => {
              const lineId = toDtoId(lr);
              const fr = findingRows.find((f) => String(f.line_id ?? '') === lineId);
              const steps = Array.isArray(lr.calculation_steps)
                ? (lr.calculation_steps as Array<Record<string, unknown>>)
                : [];
              const metaStep = steps.find((s) => s.label === '__line_meta__');
              const formulaStr =
                typeof lr.formula === 'string' && lr.formula.trim()
                  ? lr.formula
                  : typeof metaStep?.formula === 'string' && metaStep.formula.trim()
                    ? metaStep.formula
                    : typeof fr?.formula_text === 'string' && fr.formula_text.trim()
                      ? fr.formula_text
                      : 'replay';
              const lineLinks = linkRows.filter(
                (lk) => String(lk.line_id ?? '') === lineId && lk.corroborated !== false
              );
              const linkEvIds = lineLinks
                .flatMap((lk) => [
                  lk.photo_evidence_id ? String(lk.photo_evidence_id) : '',
                  lk.weight_ticket_id ? String(lk.weight_ticket_id) : '',
                  lk.service_event_id ? String(lk.service_event_id) : '',
                ])
                .filter(Boolean);
              const rawEvIds = Array.isArray(lr.evidence_ids)
                ? lr.evidence_ids.map(String)
                : [];
              const evidenceIds = [...new Set([...rawEvIds, ...linkEvIds])];

              return {
                line_id: lineId,
                line_number: toNum(lr.line_number, 1),
                service_date: lr.service_date ? String(lr.service_date) : null,
                stream: (lr.stream as WasteStream) ?? 'unknown',
                description: String(lr.description ?? 'Charge line'),
                quantity: toNullableNum(lr.quantity),
                unit: lr.unit ? String(lr.unit) : null,
                billed_minor: toNum(lr.billed_minor, 0),
                expected_minor: toNullableNum(lr.expected_minor),
                applied_base_minor: toNullableNum(lr.applied_base_minor),
                is_proxy_rate: Boolean(lr.is_proxy_rate),
                rule_id: lr.rule_id ? String(lr.rule_id) : null,
                rule_version: lr.rule_version ? String(lr.rule_version) : null,
                rule_source_type:
                  (lr.rule_source_type as AuditLineInput['rule_source_type']) ?? null,
                formula: formulaStr,
                citations: Array.isArray(lr.citations) ? (lr.citations as never[]) : [],
                evidence_ids: evidenceIds,
                missing_evidence_reason: lr.missing_evidence_reason
                  ? String(lr.missing_evidence_reason)
                  : null,
                force_abstain: Boolean(lr.abstained),
                abstention_reason: lr.abstention_reason
                  ? String(lr.abstention_reason)
                  : null,
                finding_code: lr.finding_code
                  ? String(lr.finding_code)
                  : fr?.finding_code
                    ? String(fr.finding_code)
                    : undefined,
              };
            });

          const totalBilledMinor = toNum(
            revRow?.total_due_minor ?? revRow?.total_billed_minor ?? auditRow.total_billed_minor,
            auditLines.reduce((acc, l) => acc + l.billed_minor, 0)
          );
          const lineSum = auditLines.reduce((acc, l) => acc + l.billed_minor, 0);

          const replayResult = evaluateInvoiceAudit({
            currency: String(auditRow.currency ?? 'USD'),
            customer_class: (siteRow?.customer_class as CustomerClass) ?? 'commercial',
            as_of_date: auditRow.invoice_issue_date
              ? String(auditRow.invoice_issue_date)
              : revRow?.invoice_date
                ? String(revRow.invoice_date)
                : '2026-01-15',
            balance_bridge: {
              prior_balance_minor: toNum(revRow?.prior_balance_minor, 0),
              current_charges_minor: toNum(revRow?.current_charges_minor, lineSum),
              taxes_minor: toNum(revRow?.taxes_minor, 0),
              discounts_minor: toNum(revRow?.discounts_minor, 0),
              payments_minor: toNum(revRow?.payments_minor, 0),
              credits_minor: toNum(revRow?.credits_minor, 0),
              adjustments_minor: toNum(revRow?.adjustments_minor, 0),
              total_due_minor: totalBilledMinor,
              line_billed_sum_minor: lineSum,
            },
            lines: auditLines,
          });

          replayedTotalExpectedMinor = replayResult.total_expected_minor;
          const storedExpectedMinor = toNullableNum(
            revRow?.total_expected_minor ?? auditRow.total_expected_minor
          );
          parityVerified = storedExpectedMinor === replayedTotalExpectedMinor;
        }
      }

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId: firstSiteId,
        traceId: reqTraceId,
        runId: replayRunId,
        actorRole: session.role,
        agentName: 'DeterministicRuleEngine',
        toolName: 'replay_trace',
        decision: parityVerified ? 'PASS' : 'IN_REVIEW',
        reasonCode: parityVerified ? 'REPLAY_PARITY_VERIFIED' : 'REPLAY_PARITY_DIFF',
        isReplay: true,
        metadata: {
          audit_id: auditId,
          replay_run_id: replayRunId,
          parity_verified: parityVerified,
          replayed_total_expected_minor: replayedTotalExpectedMinor,
        },
      });

      return toJson({
        trace_id: reqTraceId,
        replay_run_id: replayRunId,
        is_replay: true as const,
        parity_verified: parityVerified,
        replayed_total_expected_minor: replayedTotalExpectedMinor,
      });
    }

    if (action === 'list_factory_templates') {
      if (!canViewTraces(session.role) && !canManageFactory(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot view factory templates`
        );
      }

      const rows = await filterAllByQuery(srv.entities.FactoryTemplateVersion, {});
      const templates = rows.map((r) => mapFactoryTemplateDto(r));
      return toJson({ templates });
    }

    if (action === 'promote_factory_template') {
      if (!canManageFactory(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot promote factory templates`
        );
      }

      const templateName = typeof body.template_name === 'string' ? body.template_name.trim() : '';
      const version = typeof body.version === 'string' ? body.version.trim() : '';
      if (!templateName || !version) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          'template_name and version are required'
        );
      }
      const parsed = zodParse(PromoteFactoryTemplateRequestSchema, body);

      const rows = await filterAllByQuery(srv.entities.FactoryTemplateVersion, {
        template_name: templateName,
      });
      const records = rows.map(toFactoryRecord);
      const updatedRecords = promoteTemplate(records, {
        templateName,
        version,
        targetStatus: parsed.target_status,
        reviewerId: session.user_id,
        reason: parsed.reason,
      });

      const targetDto = updatedRecords.find(
        (r) => r.template_name === templateName && r.version === version
      );
      if (!targetDto) {
        throw new VeriWasteError('VW_NOT_FOUND', `Template ${templateName}@${version} not found`);
      }

      const now = nowIso();
      for (const rec of updatedRecords) {
        const raw = rows.find((row) => toDtoId(row) === rec.id);
        if (raw && String(raw.status) !== rec.status) {
          await srv.entities.FactoryTemplateVersion.update(String(raw.id), {
            status: rec.status,
            changelog: rec.changelog,
            updated_at: now,
          });
        }
      }

      const refreshed = rows.find((row) => String(row.version) === version);
      return toJson(
        refreshed
          ? mapFactoryTemplateDto({
              ...refreshed,
              status: targetDto.status,
              changelog: targetDto.changelog,
            })
          : targetDto
      );
    }

    if (action === 'rollback_factory_template') {
      if (!canManageFactory(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot rollback factory templates`
        );
      }

      const templateName = typeof body.template_name === 'string' ? body.template_name.trim() : '';
      if (!templateName) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'template_name is required');
      }
      const parsed = zodParse(RollbackFactoryTemplateRequestSchema, body);

      const rows = await filterAllByQuery(srv.entities.FactoryTemplateVersion, {
        template_name: templateName,
      });
      const records = rows.map(toFactoryRecord);
      const updatedRecords = rollbackTemplate(records, {
        templateName,
        targetVersion: parsed.target_version,
        reviewerId: session.user_id,
        reason: parsed.reason,
      });

      const targetDto = updatedRecords.find(
        (r) => r.template_name === templateName && r.version === parsed.target_version
      );
      if (!targetDto) {
        throw new VeriWasteError(
          'VW_NOT_FOUND',
          `Template ${templateName}@${parsed.target_version} not found`
        );
      }

      const now = nowIso();
      for (const rec of updatedRecords) {
        const raw = rows.find((row) => toDtoId(row) === rec.id);
        if (raw && String(raw.status) !== rec.status) {
          await srv.entities.FactoryTemplateVersion.update(String(raw.id), {
            status: rec.status,
            changelog: rec.changelog,
            updated_at: now,
          });
        }
      }

      const refreshed = rows.find((row) => String(row.version) === parsed.target_version);
      return toJson(
        refreshed
          ? mapFactoryTemplateDto({
              ...refreshed,
              status: targetDto.status,
              changelog: targetDto.changelog,
            })
          : targetDto
      );
    }

    if (action === 'list_mailbox') {
      if (!canViewFinancials(session.role) && !canViewTraces(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot view local mailbox`
        );
      }

      const rows = await filterAllByQuery(
        srv.entities.MailboxMessage,
        { org_id: session.org_id },
        '-created_at',
        200
      );
      return toJson({ messages: rows.map((r) => mapMailboxMessageDto(r)) });
    }

    if (action === 'simulate_voice_call') {
      if (!canViewFinancials(session.role) && !canViewTraces(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot simulate voice calls`
        );
      }

      const nestedPayload =
        body.payload && typeof body.payload === 'object'
          ? (body.payload as Record<string, unknown>)
          : {};
      const resolvedVoiceAction =
        body.voice_action ?? nestedPayload.action ?? body.voiceAction;

      const parsed = zodParse(VoiceSimulateRequestSchema, {
        ...nestedPayload,
        ...body,
        action: resolvedVoiceAction,
      });

      const disputeRow = await findOneByVwId(
        srv.entities.DisputeAction,
        parsed.dispute_id,
        session.org_id
      );
      if (!disputeRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Dispute "${parsed.dispute_id}" not found`);
      }

      const auditRow = await findOneByVwId(
        srv.entities.InvoiceAudit,
        String(disputeRow.audit_id),
        session.org_id
      );
      if (auditRow && !hasSiteAccess(session.role, session.site_ids, String(auditRow.site_id))) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `No access to site "${String(auditRow.site_id)}"`
        );
      }

      const orgRow = await findOneByVwId(srv.entities.Organization, session.org_id);
      const eventRec = simulateVoiceCallEvent({
        org_id: session.org_id,
        dispute_id: parsed.dispute_id,
        action: parsed.action,
        dtmf_digit: parsed.dtmf_digit,
        outboundPolicy: (orgRow?.outbound_policy as OutboundPolicy | undefined) ?? undefined,
        requireVoiceEnabledForLive: false,
      });

      const created = await srv.entities.VoiceCallEvent.create(
        omitNullish({
          vw_id: eventRec.id,
          org_id: eventRec.org_id,
          dispute_id: eventRec.dispute_id,
          call_sid: eventRec.call_sid,
          state: eventRec.state,
          dtmf_digit: eventRec.dtmf_digit ?? undefined,
          human_joined: eventRec.human_joined,
          recording_blocked: true,
          constitutes_financial_approval: false,
          created_at: eventRec.created_at,
        })
      );

      return toJson(mapVoiceCallEventDto(created), 201);
    }

    if (action === 'ask_assistant_llm') {
      const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!rawPrompt) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'prompt is required');
      }
      const prompt = rawPrompt.slice(0, 12000);
      const invokeLlm = srv.integrations?.Core?.InvokeLLM;

      if (invokeLlm) {
        for (const modelChoice of ['gemini_3_8_flash', undefined] as const) {
          try {
            const payload = modelChoice ? { prompt, model: modelChoice } : { prompt };
            const res = await invokeLlm(payload);
            const text = unwrapLlmText(res);
            if (text) {
              return toJson({
                text,
                model: modelChoice ?? 'default',
                source: 'base44_backend_llm',
              });
            }
          } catch {
            // Try next fallback below
          }
        }
      }

      if (srv.aiGateway?.connection) {
        try {
          const conn = srv.aiGateway.connection();
          const gwRes = await fetch(`${conn.baseURL}/chat/completions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${conn.token}`,
              'Content-Type': 'application/json',
              ...conn.headers,
            },
            body: JSON.stringify({
              model: 'automatic',
              messages: [{ role: 'user', content: prompt }],
            }),
          });
          if (gwRes.ok) {
            const gwJson = (await gwRes.json()) as unknown;
            const text = unwrapLlmText(gwJson);
            if (text) {
              return toJson({
                text,
                model: 'automatic',
                source: 'base44_ai_gateway',
              });
            }
          }
        } catch {
          // Fall through to unavailable response
        }
      }

      return toJson({ text: null, model: null, error: 'LLM_UNAVAILABLE' }, 502);
    }

    if (action === 'ask_assistant_tts') {
      const rawText = typeof body.text === 'string' ? body.text.trim() : '';
      const cleanText = stripAssistantSpeechText(rawText);
      if (!cleanText) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'text is required');
      }

      const locale = body.locale === 'es' ? 'es' : 'en';
      const requestedVoice = typeof body.voice === 'string' ? body.voice.trim() : 'nova';
      const voice = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : 'nova';

      if (!srv.aiGateway?.connection) {
        return toJson(
          { error: { code: 'VW_TTS_UNAVAILABLE', message: 'AI Gateway is unavailable.' } },
          502
        );
      }

      const conn = srv.aiGateway.connection();
      const instructions =
        locale === 'en'
          ? 'Speak in natural, warm, clear conversational English like a live voice assistant.'
          : 'Habla en español natural, cálido, claro y conversacional como un asistente en vivo.';

      const speechRes = await fetch(`${conn.baseURL}/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${conn.token}`,
          'Content-Type': 'application/json',
          ...conn.headers,
        },
        body: JSON.stringify({
          model: 'gpt_4o_mini_tts',
          input: cleanText,
          voice,
          response_format: 'mp3',
          language: locale,
          instructions,
        }),
      });

      if (!speechRes.ok) {
        const errDetail = (await speechRes.text().catch(() => '')).slice(0, 300);
        return toJson(
          {
            error: {
              code: 'VW_TTS_UNAVAILABLE',
              message: `Speech synthesis failed (${speechRes.status}): ${errDetail}`,
            },
          },
          502
        );
      }

      const bytes = new Uint8Array(await speechRes.arrayBuffer());
      if (bytes.byteLength === 0) {
        return toJson(
          { error: { code: 'VW_TTS_UNAVAILABLE', message: 'Empty audio buffer from gateway.' } },
          502
        );
      }

      return toJson({
        audio_base64: bytesToBase64(bytes),
        mime_type: 'audio/mpeg',
        model: 'gpt_4o_mini_tts',
        voice,
      });
    }

    if (action === 'create_live_voice_session') {
      const sdp = typeof body.sdp === 'string' ? body.sdp : '';
      if (!sdp.trim()) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'sdp is required');
      }
      if (!srv.voice?.createSession) {
        return toJson({ ok: false, error: 'VOICE_MODULE_UNAVAILABLE' }, 501);
      }

      const denoGlobal = (globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }).Deno;
      const appId = denoGlobal?.env?.get('BASE44_APP_ID') ?? '6b1481aa4d8b5efc5e182162';
      const probeOnly = body.probe_only === true;

      // Build comprehensive RBAC-scoped read-only snapshot strictly server-side
      const allowFinancials = canViewFinancials(session.role);
      const allowTraces = canViewTraces(session.role);

      const safeFilter = (
        store: { filter: (q: Record<string, unknown>, s?: string, l?: number, k?: number) => Promise<Array<Record<string, unknown> & { id: string }>> } | undefined,
        query: Record<string, unknown>,
        sort = '-created_at',
        limit = 30
      ): Promise<Array<Record<string, unknown> & { id: string }>> =>
        store ? filterAllByQuery(store as never, query, sort, limit).catch(() => []) : Promise.resolve([]);

      const [
        rawSites,
        rawCaptureSessions,
        rawWeightTickets,
        rawSupportTickets,
        rawWatchdogRules,
        rawWatchdogAlerts,
        rawCorrectiveActions,
      ] = await Promise.all([
        safeFilter(srv.entities.Site, { org_id: session.org_id }, 'name', 100),
        safeFilter(srv.entities.FieldCaptureSession, { org_id: session.org_id }, '-created_at', 20),
        safeFilter(srv.entities.WeightTicket, { org_id: session.org_id }, '-created_at', 20),
        safeFilter(srv.entities.SupportTicket, { org_id: session.org_id }, '-updated_at', 20),
        safeFilter(
          srv.entities.WatchdogRule,
          { org_id: session.org_id, owner_user_id: session.user_id },
          '-updated_at',
          20
        ),
        safeFilter(
          srv.entities.WatchdogAlert,
          { org_id: session.org_id, owner_user_id: session.user_id, status: 'open' },
          '-triggered_at',
          20
        ),
        safeFilter(
          srv.entities.CorrectiveAction,
          { org_id: session.org_id, status: 'open' },
          '-created_at',
          40
        ),
      ]);

      const accessibleSites = rawSites.filter((s) =>
        hasSiteAccess(session.role, session.site_ids, toDtoId(s))
      );
      const siteNameById = new Map<string, string>();
      for (const s of accessibleSites) {
        siteNameById.set(toDtoId(s), String(s.name ?? toDtoId(s).slice(0, 8)));
      }
      const labelSite = (id: unknown) => {
        const sid = String(id ?? '');
        return siteNameById.get(sid) ?? (sid ? sid.slice(0, 8) : 'Unknown site');
      };

      const requestedSiteId =
        typeof body.selected_site_id === 'string' && body.selected_site_id.trim()
          ? body.selected_site_id.trim()
          : null;
      const activeSite =
        (requestedSiteId
          ? accessibleSites.find((s) => toDtoId(s) === requestedSiteId)
          : null) ??
        accessibleSites[0] ??
        null;

      const permittedScreens = [
        'Home',
        ...(session.role !== 'client_cfo' ? ['Capture (FieldScan)'] : []),
        ...(allowFinancials ? ['Cases', 'Documents', 'Compliance (RSCO & ZWF)'] : ['Compliance (Weight Tickets)']),
        ...(allowTraces ? ['AI Oversight'] : []),
        'More',
      ];

      const sitesSection =
        accessibleSites.length > 0
          ? accessibleSites
              .slice(0, 10)
              .map((s) => {
                const sid = toDtoId(s);
                const activeTag = activeSite && toDtoId(activeSite) === sid ? ' [ACTIVE]' : '';
                return `${String(s.name ?? 'Site')}${activeTag} (${String(s.city ?? '')}, ${String(
                  s.state ?? ''
                )}, vendor=${String(s.vendor_name ?? 'N/A')}, acct=#${String(
                  s.vendor_account_number ?? 'N/A'
                )}, class=${String(s.customer_class ?? 'commercial')}, compactor=${Boolean(s.has_compactor)})`;
              })
              .join('; ')
          : 'No sites assigned.';

      const accessibleCaptures = rawCaptureSessions
        .filter((c) => hasSiteAccess(session.role, session.site_ids, String(c.site_id ?? '')))
        .slice(0, 6);
      const captureSection =
        accessibleCaptures.length > 0
          ? accessibleCaptures
              .map(
                (c) =>
                  `${labelSite(c.site_id)} (status=${String(c.status ?? 'open')}, bin=${String(
                    c.bin_id ?? 'N/A'
                  )}, batch=${String(c.batch_ref ?? 'N/A')})`
              )
              .join('; ')
          : 'No recent FieldScan capture sessions.';

      const accessibleTickets = rawWeightTickets
        .filter((t) => hasSiteAccess(session.role, session.site_ids, String(t.site_id ?? '')))
        .slice(0, 6);

      const accessibleSupportTickets = rawSupportTickets
        .filter((t) => canAccessTicketRow(session, t))
        .slice(0, 8);
      const supportTicketSection =
        accessibleSupportTickets.length > 0
          ? accessibleSupportTickets
              .map((t) => {
                const invTag =
                  allowFinancials && t.invoice_number
                    ? `, invoice=${String(t.invoice_number)}`
                    : '';
                const unreadTag = t.unread_for_requester ? ', unread_central_reply=yes' : '';
                return `${String(t.ticket_code ?? toDtoId(t).slice(0, 8))}: "${String(
                  t.title ?? 'Ticket'
                ).slice(0, 65)}" [site=${labelSite(t.site_id)}, status=${String(
                  t.status ?? 'open'
                )}, priority=${String(t.priority ?? 'normal')}, replies=${toNum(
                  t.message_count,
                  1
                )}${invTag}${unreadTag}]`;
              })
              .join('; ')
          : 'No Support & Central Operations tickets opened yet.';
      const ticketSection =
        accessibleTickets.length > 0
          ? accessibleTickets
              .map(
                (t) =>
                  `${String(t.ticket_number ?? toDtoId(t).slice(0, 8))} (${labelSite(
                    t.site_id
                  )}, stream=${String(t.stream ?? 'unknown')}, kg=${String(
                    t.normalized_kg ?? 'N/A'
                  )}, dest_verified=${Boolean(t.destination_verified)}, status=${String(
                    t.ticket_status ?? 'recorded'
                  )})`
              )
              .join('; ')
          : 'No weight tickets recorded.';

      let financialSection =
        'Financial invoice amounts, contract rates, dispute dollar totals, and deposit bond amounts are redacted for this role under RBAC.';
      let contractsSection =
        'Contract pricing details are redacted for this role under RBAC.';
      let depositsSection =
        'Deposit bond claim dollar figures are redacted for this role under RBAC.';
      let openDiscrepancyBySite = new Map<string, number>();
      let creditedBySite = new Map<string, number>();

      let openCaseNote = '';
      if (allowFinancials) {
        const [rawAudits, rawFindings, rawDisputes, rawContracts, rawRules, rawClaims] =
          await Promise.all([
            safeFilter(srv.entities.InvoiceAudit, { org_id: session.org_id }, '-created_at', 40),
            safeFilter(srv.entities.Finding, { org_id: session.org_id }, '-created_at', 40),
            safeFilter(srv.entities.DisputeAction, { org_id: session.org_id }, '-updated_at', 40),
            safeFilter(srv.entities.ContractReview, { org_id: session.org_id }, '-updated_at', 20),
            safeFilter(srv.entities.ContractRule, { org_id: session.org_id }, '-created_at', 30),
            safeFilter(srv.entities.DepositBondClaim, { org_id: session.org_id }, '-created_at', 20),
          ]);

        const accessibleAudits = rawAudits
          .filter((a) => hasSiteAccess(session.role, session.site_ids, String(a.site_id ?? '')))
          .slice(0, 20);

        const findingsByAudit = new Map<string, Array<Record<string, unknown>>>();
        for (const f of rawFindings) {
          const aid = String(f.audit_id ?? '');
          if (!findingsByAudit.has(aid)) findingsByAudit.set(aid, []);
          findingsByAudit.get(aid)!.push(f);
        }

        const disputesByAudit = new Map<string, Array<Record<string, unknown>>>();
        for (const d of rawDisputes) {
          const aid = String(d.audit_id ?? '');
          if (!disputesByAudit.has(aid)) disputesByAudit.set(aid, []);
          disputesByAudit.get(aid)!.push(d);
        }

        for (const a of accessibleAudits) {
          const sid = String(a.site_id ?? '');
          const aid = toDtoId(a);
          if (String(a.status ?? '') !== 'closed') {
            const delta = Math.max(0, toNum(a.total_delta_minor, 0));
            openDiscrepancyBySite.set(sid, (openDiscrepancyBySite.get(sid) ?? 0) + delta);
          }
          const ds = disputesByAudit.get(aid) ?? [];
          for (const d of ds) {
            const cred = Math.max(0, toNum(d.credited_minor, 0));
            creditedBySite.set(sid, (creditedBySite.get(sid) ?? 0) + cred);
          }
        }

        const displayAudits = accessibleAudits.slice(0, 10);
        if (displayAudits.length > 0) {
          const auditLines = displayAudits.map((a) => {
            const aid = toDtoId(a);
            const fs = (findingsByAudit.get(aid) ?? []).slice(0, 2);
            const fSummary =
              fs.length > 0
                ? fs
                    .map(
                      (f) =>
                        `${String(f.finding_code ?? 'FINDING')} (${formatUsdMinorBrief(
                          f.validated_minor ?? f.possible_minor ?? 0
                        )}: ${String(f.summary ?? '').slice(0, 70)})`
                    )
                    .join(' | ')
                : 'no findings';
            const ds = disputesByAudit.get(aid) ?? [];
            const dSummary =
              ds.length > 0
                ? ds
                    .map((d) => {
                      const ackNote =
                        d.status === 'acknowledged'
                          ? 'central_receipt=confirmed'
                          : 'central_receipt=not_confirmed';
                      return `${String(d.status)} via ${String(
                        d.recipient_channel ?? 'none'
                      )} (claimed=${formatUsdMinorBrief(d.claimed_minor)}, credited=${formatUsdMinorBrief(
                        d.credited_minor
                      )}, surplus=${formatUsdMinorBrief(d.surplus_minor)}, ${ackNote})`;
                    })
                    .join(' | ')
                : 'no disputes yet';
            return `${String(a.invoice_number ?? aid.slice(0, 8))} [site=${labelSite(
              a.site_id
            )}, vendor=${String(a.vendor_name ?? 'Vendor')}, period=${String(
              a.billing_period_start ?? ''
            )}..${String(a.billing_period_end ?? '')}, status=${String(
              a.status
            )}, billed=${formatUsdMinorBrief(a.total_billed_minor)}, expected=${formatUsdMinorBrief(
              a.total_expected_minor
            )}, delta=${formatUsdMinorBrief(a.total_delta_minor)}, findings: ${fSummary}, disputes: ${dSummary}]`;
          });
          financialSection = auditLines.join('; ');

          const requestedAuditId =
            typeof body.selected_audit_id === 'string' && body.selected_audit_id.trim()
              ? body.selected_audit_id.trim()
              : null;
          if (requestedAuditId) {
            const openAudit = accessibleAudits.find((a) => toDtoId(a) === requestedAuditId);
            if (openAudit) {
              openCaseNote = `User currently has invoice ${String(
                openAudit.invoice_number ?? toDtoId(openAudit).slice(0, 8)
              )} open on screen.`;
            }
          }
        } else {
          financialSection = 'No invoice audits loaded in this organization yet.';
        }

        const accessibleContracts = rawContracts
          .filter((c) => !c.site_id || hasSiteAccess(session.role, session.site_ids, String(c.site_id)))
          .slice(0, 6);
        const activeRules = rawRules
          .filter(
            (r) =>
              String(r.status ?? '') !== 'retired' &&
              (!r.site_id || hasSiteAccess(session.role, session.site_ids, String(r.site_id)))
          )
          .slice(0, 10);

        const contractSummaries = accessibleContracts.map(
          (c) =>
            `${String(c.contract_code ?? toDtoId(c).slice(0, 8))} (${labelSite(
              c.site_id
            )}, vendor=${String(c.vendor_name ?? 'Vendor')}, status=${String(
              c.status ?? 'draft'
            )}, term=${String(c.effective_from ?? '')}..${String(c.effective_to ?? 'open')})`
        );
        const ruleSummaries = activeRules.map((r) => {
          const cit = r.citation ? ` [${String(r.citation)}]` : '';
          const clause = String(r.clause_text ?? '').replace(/\s+/g, ' ').slice(0, 85);
          return `${String(r.contract_code ?? 'Rule')} ${String(r.rule_type ?? '')}${cit}: ${clause}`;
        });
        contractsSection =
          [...contractSummaries, ...ruleSummaries].length > 0
            ? [
                contractSummaries.length ? `Reviews: ${contractSummaries.join('; ')}` : '',
                ruleSummaries.length ? `Active rules: ${ruleSummaries.join('; ')}` : '',
              ]
                .filter(Boolean)
                .join(' | ')
            : 'No contracts or rules loaded yet.';

        const accessibleClaims = rawClaims
          .filter((c) => hasSiteAccess(session.role, session.site_ids, String(c.site_id ?? '')))
          .slice(0, 6);
        depositsSection =
          accessibleClaims.length > 0
            ? accessibleClaims
                .map(
                  (c) =>
                    `${String(c.claim_code ?? toDtoId(c).slice(0, 8))} (${labelSite(
                      c.site_id
                    )}, readiness=${String(c.readiness_status ?? 'unknown')}, mass_kg=${String(
                      c.eligible_mass_kg ?? 0
                    )}, potential=${formatUsdMinorBrief(
                      c.potential_amount_minor
                    )}, proposed=${formatUsdMinorBrief(
                      c.proposed_amount_minor
                    )}, received=${formatUsdMinorBrief(c.received_amount_minor)}, surplus=${formatUsdMinorBrief(
                      c.surplus_minor
                    )})`
                )
                .join('; ')
            : 'No deposit bond claims yet.';
      }

      let oversightSection = '';
      if (allowTraces) {
        const rawTraceRows = await safeFilter(
          srv.entities.AgentTraceLog,
          { org_id: session.org_id },
          '-created_at',
          12
        );
        const accessibleTraces = rawTraceRows
          .filter((t) => !t.site_id || hasSiteAccess(session.role, session.site_ids, String(t.site_id)))
          .slice(0, 6);
        oversightSection =
          accessibleTraces.length > 0
            ? accessibleTraces
                .map(
                  (t) =>
                    `${String(t.agent_name ?? 'Agent')}/${String(t.tool_name ?? 'tool')} -> ${String(
                      t.decision ?? 'INFO'
                    )} (${String(t.reason_code ?? '')})`
                )
                .join('; ')
            : 'No AI trace logs yet.';
      }

      const accessibleWatchdogs = rawWatchdogRules
        .filter((w) => {
          const metric = resolveWatchdogMetric(w.metric);
          return (
            isWatchdogOwner(session, w) &&
            hasSiteAccess(session.role, session.site_ids, String(w.site_id ?? '')) &&
            canAccessWatchdogMetric(session.role, metric)
          );
        })
        .slice(0, 8);
      const accessibleWatchdogAlerts = rawWatchdogAlerts
        .filter((a) => {
          const metric = resolveWatchdogMetric(a.metric);
          return (
            isWatchdogOwner(session, a) &&
            hasSiteAccess(session.role, session.site_ids, String(a.site_id ?? '')) &&
            canAccessWatchdogMetric(session.role, metric)
          );
        })
        .slice(0, 6);
      const watchdogSection =
        accessibleWatchdogs.length > 0
          ? accessibleWatchdogs
              .map((w) => {
                const metric = resolveWatchdogMetric(w.metric);
                if (metric === 'invoice_discrepancy') {
                  return `${String(w.name ?? 'Discrepancy Watchdog')} [metric=invoice_discrepancy, site=${labelSite(
                    w.site_id
                  )}, status=${String(w.status ?? 'active')}, state=${String(
                    w.last_evaluation_state ?? 'no_data'
                  )}, observed=${
                    w.last_observed_minor !== undefined && w.last_observed_minor !== null
                      ? formatUsdMinorBrief(w.last_observed_minor)
                      : 'no data'
                  }, threshold>${formatUsdMinorBrief(w.threshold_minor ?? 0)}]`;
                }
                return `${String(w.name ?? 'Weight Watchdog')} [metric=daily_measured_weight_kg, site=${labelSite(
                  w.site_id
                )}, status=${String(w.status ?? 'active')}, state=${String(
                  w.last_evaluation_state ?? 'no_data'
                )}, observed=${
                  w.last_observed_kg !== undefined && w.last_observed_kg !== null
                    ? `${String(w.last_observed_kg)} kg`
                    : 'no data'
                }, limit>${toNum(w.threshold_kg, 200)} kg]`;
              })
              .join('; ') +
            (accessibleWatchdogAlerts.length > 0
              ? ` | Open alerts (${accessibleWatchdogAlerts.length}): ${accessibleWatchdogAlerts
                  .map((a) => {
                    const metric = resolveWatchdogMetric(a.metric);
                    if (metric === 'invoice_discrepancy') {
                      return `${labelSite(a.site_id)} ${toCivilDate(a.civil_date)}: ${formatUsdMinorBrief(
                        a.observed_minor ?? 0
                      )} discrepancy across ${toNum(a.discrepancy_count, 0)} audit(s)`;
                    }
                    return `${labelSite(a.site_id)} ${toCivilDate(a.civil_date)}: ${toNum(
                      a.observed_kg,
                      0
                    )} kg > ${toNum(a.threshold_kg, 0)} kg`;
                  })
                  .join('; ')}`
              : '')
          : 'No Watchdog rules configured yet.';

      const accessibleCorrectiveActions = rawCorrectiveActions.filter((ca) =>
        hasSiteAccess(session.role, session.site_ids, String(ca.site_id ?? ''))
      );
      const siteTelemetrySummary =
        accessibleSites.length > 0
          ? accessibleSites
              .slice(0, 8)
              .map((s) => {
                const sid = toDtoId(s);
                const openTasks = accessibleCorrectiveActions.filter(
                  (ca) => String(ca.site_id ?? '') === sid
                ).length;
                const openAlertsCount = accessibleWatchdogAlerts.filter(
                  (al) => String(al.site_id ?? '') === sid
                ).length;
                const openTicketsCount = accessibleSupportTickets.filter(
                  (tk) =>
                    String(tk.site_id ?? '') === sid &&
                    ['open', 'in_review', 'waiting_on_carrier'].includes(String(tk.status ?? 'open'))
                ).length;
                const finPart = allowFinancials
                  ? `, discrepancy=${formatUsdMinorBrief(
                      openDiscrepancyBySite.get(sid) ?? 0
                    )}, credited=${formatUsdMinorBrief(creditedBySite.get(sid) ?? 0)}`
                  : '';
                return `${String(s.name ?? sid.slice(0, 8))}: open_tasks=${openTasks}, open_alerts=${openAlertsCount}, open_tickets=${openTicketsCount}${finPart}`;
              })
              .join('; ')
          : 'No accessible site telemetry.';

      const snapshotParts = [
        `User: ${session.display_name} (${session.email}), role=${session.role}.`,
        `Permitted screens: ${permittedScreens.join(', ')}.`,
        `Accessible sites: ${sitesSection}`,
        `Per-site live KPIs: ${siteTelemetrySummary}`,
        openCaseNote,
        `Active Watchdogs: ${watchdogSection}`,
        `Invoices & Disputes: ${financialSection}`,
        `Support & Central Tickets: ${supportTicketSection}`,
        `Contracts & Rules: ${contractsSection}`,
        `RSCO & Deposit Claims: ${depositsSection}`,
        `Weight Tickets: ${ticketSection}`,
        `FieldScan Sessions: ${captureSection}`,
        oversightSection ? `Recent AI Traces: ${oversightSection}` : '',
      ].filter(Boolean);

      const liveContextSnapshot = snapshotParts.join('\n').slice(0, 6000);

      const supportedCapabilitiesLine = allowFinancials
        ? 'EXECUTABLE CAPABILITIES (ONLY via on-screen Confirmation Card): (1) Daily Weight Watchdog (daily measured weight > kg threshold), (2) Invoice Discrepancy Watchdog (daily + real-time alert when invoice discrepancy > $0 or > $X on an authorized site), (3) Support & Central Operations Tickets (create/reply/status), (4) FieldScan Corrective Actions.'
        : 'EXECUTABLE CAPABILITIES (ONLY via on-screen Confirmation Card): (1) Daily Weight Watchdog (daily measured weight > kg threshold at authorized site), (2) Support & Central Operations Tickets (non-financial service/compliance), (3) FieldScan Corrective Actions. (Financial invoice discrepancy watchdogs require CFO/Admin role.)';

      const voiceInstructions = [
        'You are Ask VeriWaste, an instant full-duplex LIVE voice assistant inside VeriWaste OS with a real on-screen Action Bridge.',
        'ZERO-LYING HONESTY CONTRACT (MANDATORY):',
        '- Every verified fact for this signed-in user is ALREADY in VERIFIED LIVE ACCOUNT SNAPSHOT below (across ALL authorized sites and screens). You have NO MCP tools or background agents during voice audio.',
        '- NEVER delegate, NEVER invoke or wait on any background tool or agent, and NEVER say "let me check", "one moment while I look that up", or "waiting for account details".',
        '- NEVER say "Oh, something strange happened", "let me try again", or "let me regenerate the card". You cannot regenerate UI directly—instead, the VeriWaste Action Bridge reads your user request and places the Confirmation Card or Action Card Picker directly on screen.',
        `- ${supportedCapabilitiesLine}`,
        '- DEFAULT SITE RULE: Unless the user explicitly names another site, ALWAYS target the site marked [ACTIVE] in Accessible sites. Do NOT ask the user to choose between sites when an [ACTIVE] site is already present.',
        '- UNSUPPORTED REQUESTS — REFUSE IMMEDIATELY & HONESTLY: You CANNOT send outbound emails, WhatsApp, SMS, or phone calls; you CANNOT schedule arbitrary custom reminders/reports outside the closed Watchdog catalog; you CANNOT directly approve financial disputes or modify external carrier systems. NEVER say "Yes, I will do that", "I am doing it right now", "I set that up", or "Give me a moment" for an unsupported task. Refuse honestly in turn 1 and name the closest supported in-app option instead.',
        '- SUPPORTED ACTIONS — LIVE ACTION BRIDGE + CONFIRMATION CARD: When the user asks for a Watchdog, Ticket, Corrective Action, or "create a card", clearly state the exact action type and target site in 1 crisp sentence and say: ES -> "He preparado la tarjeta de confirmación (o selector de tarjetas) en pantalla para [sitio]; di «Sí, créalo» o toca Confirm & Execute." / EN -> "I prepared the confirmation card (or card picker) on screen for [site]; say \'Yes, confirm\' or tap Confirm & Execute." NEVER claim an action is saved until the card shows VERIFIED IN DATABASE or an ID appears in the snapshot.',
        '- HANDS-FREE BROWSING: Remind the user if helpful that they can minimize the chat drawer anytime to keep talking LIVE while inspecting Home, Capture, Cases, Disputes, Watchdog Center, or switching sites.',
        '- UI HONESTY: ONLY name real VeriWaste OS screens from Permitted screens (Home, Capture, Cases, Compliance, Documents, Support & Central Tickets, Watchdog Center, AI Oversight, More). NEVER invent menus like Settings > Notifications.',
        '- LANGUAGE & STYLE: Reply immediately in the same language the user speaks (Spanish or English), 1 to 3 crisp, direct sentences. Stop immediately when interrupted.',
        '- Never invent invoice numbers, dollar amounts, ticket codes, contract clauses, or central carrier receipts. Central receipt is confirmed ONLY when central_receipt=confirmed.',
        '',
        'VERIFIED LIVE ACCOUNT SNAPSHOT:',
        liveContextSnapshot,
      ].join('\n');

      const initialMessages: Array<{ role: string; text: string }> = [
        {
          role: 'developer',
          text: liveContextSnapshot,
        },
      ];

      if (Array.isArray(body.history)) {
        for (const item of body.history.slice(-6)) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as { role?: unknown; text?: unknown };
          const r = rec.role === 'user' || rec.role === 'assistant' ? rec.role : null;
          const txt = typeof rec.text === 'string' ? rec.text.trim().slice(0, 300) : '';
          if (r && txt) {
            initialMessages.push({ role: r, text: txt });
          }
        }
      }

      try {
        const sessionInfo = await srv.voice.createSession({
          sdp,
          mcpProfileId: appId,
          voiceModel: 'gpt_live_1',
          agentModel: 'gpt_6_luna',
          voice: 'cedar',
          voiceInstructions,
          agentInstructions:
            'No MCP tools are active. Do not call tools or perform external lookups.',
          initialMessages,
        });

        if (probeOnly) {
          await srv.voice.endSession(sessionInfo.sessionId).catch(() => {});
        }

        return toJson({
          ok: true,
          sessionId: sessionInfo.sessionId,
          sdp: probeOnly ? sessionInfo.sdp.slice(0, 160) : sessionInfo.sdp,
          sdpLength: sessionInfo.sdp.length,
          expiresAt: sessionInfo.expiresAt,
          environment: sessionInfo.environment,
          voiceModel: 'gpt_live_1',
          voice: 'cedar',
        });
      } catch (err) {
        const e = err as {
          status?: number;
          code?: string;
          message?: string;
          data?: unknown;
          response?: { status?: number; data?: { code?: string; [k: string]: unknown } };
        };
        const status = e?.status ?? e?.response?.status ?? null;
        const code = e?.code ?? e?.response?.data?.code ?? null;
        const message = e?.message ?? String(err);
        const data = e?.data ?? e?.response?.data ?? null;
        return toJson({ ok: false, status, code, message, data }, probeOnly ? 200 : 502);
      }
    }

    if (action === 'end_live_voice_session') {
      const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
      if (!sessionId) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'session_id is required');
      }
      if (srv.voice?.endSession) {
        await srv.voice.endSession(sessionId).catch(() => {});
      }
      return toJson({ ok: true });
    }

    if (action === 'list_support_tickets') {
      const siteFilter = body.site_id ? zodParse(UuidSchema, body.site_id) : null;
      if (siteFilter && !hasSiteAccess(session.role, session.site_ids, siteFilter)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteFilter}"`);
      }
      const auditFilter = body.audit_id ? zodParse(UuidSchema, body.audit_id) : null;
      const statusFilter =
        typeof body.status === 'string' && body.status.trim()
          ? pickEnumValue(body.status, SUPPORT_STATUSES, 'open')
          : null;

      const [siteRows, ticketRows] = await Promise.all([
        filterAllByQuery(srv.entities.Site, { org_id: session.org_id }, 'name', 100),
        filterAllByQuery(
          srv.entities.SupportTicket,
          {
            org_id: session.org_id,
            ...(siteFilter ? { site_id: siteFilter } : {}),
            ...(statusFilter ? { status: statusFilter } : {}),
            ...(auditFilter && canViewFinancials(session.role) ? { audit_id: auditFilter } : {}),
          },
          '-updated_at',
          100
        ),
      ]);

      const siteNameById = new Map<string, string>();
      for (const s of siteRows) {
        if (hasSiteAccess(session.role, session.site_ids, toDtoId(s))) {
          siteNameById.set(toDtoId(s), String(s.name ?? toDtoId(s).slice(0, 8)));
        }
      }

      const tickets = ticketRows
        .filter((row) => canAccessTicketRow(session, row))
        .map((row) => mapSupportTicketDto(row, session.role, siteNameById));

      return toJson({
        tickets,
        summary: summarizeTickets(tickets),
      });
    }

    if (action === 'get_support_ticket') {
      const ticketId = zodParse(UuidSchema, body.ticket_id);
      const row = await findOneByVwId(srv.entities.SupportTicket, ticketId, session.org_id);
      if (!row) {
        throw new VeriWasteError('VW_NOT_FOUND', `Support ticket "${ticketId}" not found`);
      }
      if (!canAccessTicketRow(session, row)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to support ticket "${ticketId}"`);
      }

      if (
        body.mark_read === true &&
        Boolean(row.unread_for_requester) &&
        String(row.requested_by_user_id ?? '') === session.user_id
      ) {
        await srv.entities.SupportTicket.update(String(row.id), {
          unread_for_requester: false,
        });
        row.unread_for_requester = false;
      }

      const [siteRows, msgRows] = await Promise.all([
        filterAllByQuery(srv.entities.Site, { org_id: session.org_id }, 'name', 100),
        filterAllByQuery(
          srv.entities.SupportTicketMessage,
          { org_id: session.org_id, ticket_id: ticketId },
          'created_at',
          200
        ),
      ]);
      const siteNameById = new Map<string, string>();
      for (const s of siteRows) {
        siteNameById.set(toDtoId(s), String(s.name ?? toDtoId(s).slice(0, 8)));
      }

      const messages = msgRows
        .map(mapSupportTicketMessageDto)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));

      return toJson({
        ticket: mapSupportTicketDto(row, session.role, siteNameById),
        messages,
      });
    }

    if (action === 'create_support_ticket') {
      const titleRaw = typeof body.title === 'string' ? body.title.trim() : '';
      const descRaw = typeof body.description === 'string' ? body.description.trim() : '';
      if (titleRaw.length < 3 || titleRaw.length > 180) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          'title must be between 3 and 180 characters'
        );
      }
      if (descRaw.length < 3 || descRaw.length > 2000) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          'description must be between 3 and 2000 characters'
        );
      }

      const category: SupportCategory = pickEnumValue(
        body.category,
        SUPPORT_CATEGORIES,
        'billing_dispute'
      );
      const priority: SupportPriority = pickEnumValue(body.priority, SUPPORT_PRIORITIES, 'normal');
      const source: SupportSource = pickEnumValue(body.source, SUPPORT_SOURCES, 'manual');

      if (!canViewFinancials(session.role) && isFinancialTicketCategory(category)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create financial category "${category}"`
        );
      }

      const allSites = await filterAllByQuery(
        srv.entities.Site,
        { org_id: session.org_id },
        'name',
        100
      );
      const accessibleSites = allSites.filter((s) =>
        hasSiteAccess(session.role, session.site_ids, toDtoId(s))
      );
      const requestedSiteId = body.site_id ? zodParse(UuidSchema, body.site_id) : null;
      const targetSiteId = requestedSiteId ?? (accessibleSites[0] ? toDtoId(accessibleSites[0]) : '');
      if (!targetSiteId) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'No accessible site found for ticket');
      }
      if (!hasSiteAccess(session.role, session.site_ids, targetSiteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${targetSiteId}"`);
      }

      const siteNameById = new Map<string, string>();
      for (const s of accessibleSites) {
        siteNameById.set(toDtoId(s), String(s.name ?? toDtoId(s).slice(0, 8)));
      }

      let linkedAuditId: string | undefined;
      let linkedInvoiceNumber: string | undefined;
      let linkedDisputeId: string | undefined;

      if (body.audit_id) {
        if (!canViewFinancials(session.role)) {
          throw new VeriWasteError(
            'VW_FORBIDDEN',
            `Role "${session.role}" cannot link financial invoice audits to tickets`
          );
        }
        const aid = zodParse(UuidSchema, body.audit_id);
        const auditRow = await findOneByVwId(srv.entities.InvoiceAudit, aid, session.org_id);
        if (!auditRow) {
          throw new VeriWasteError('VW_NOT_FOUND', `Audit "${aid}" not found`);
        }
        if (!hasSiteAccess(session.role, session.site_ids, String(auditRow.site_id))) {
          throw new VeriWasteError('VW_FORBIDDEN', `No access to audit "${aid}"`);
        }
        linkedAuditId = toDtoId(auditRow);
        linkedInvoiceNumber = auditRow.invoice_number
          ? String(auditRow.invoice_number)
          : linkedAuditId.slice(0, 8);
      }

      if (body.dispute_id) {
        if (!canViewFinancials(session.role)) {
          throw new VeriWasteError(
            'VW_FORBIDDEN',
            `Role "${session.role}" cannot link disputes to tickets`
          );
        }
        linkedDisputeId = zodParse(UuidSchema, body.dispute_id);
      }

      const existingTickets = await filterAllByQuery(srv.entities.SupportTicket, {
        org_id: session.org_id,
      });
      const ticketCode = buildNextTicketCode(existingTickets);
      const ticketId = newUuid();
      const now = nowIso();

      await srv.entities.SupportTicket.create(
        omitNullish({
          vw_id: ticketId,
          org_id: session.org_id,
          site_id: targetSiteId,
          ticket_code: ticketCode,
          title: titleRaw,
          category,
          priority,
          status: 'open',
          description: descRaw,
          audit_id: linkedAuditId,
          invoice_number: linkedInvoiceNumber,
          dispute_id: linkedDisputeId,
          source,
          requested_by_user_id: session.user_id,
          requested_by_name: session.display_name,
          requested_by_role: session.role,
          assigned_team: 'Central Operations',
          unread_for_requester: false,
          last_reply_by: session.display_name,
          last_reply_at: now,
          message_count: 1,
          expected_version: 1,
          created_at: now,
          updated_at: now,
        })
      );

      const createdMessage = await srv.entities.SupportTicketMessage.create({
        vw_id: newUuid(),
        org_id: session.org_id,
        site_id: targetSiteId,
        ticket_id: ticketId,
        author_user_id: session.user_id,
        author_name: session.display_name,
        author_role: session.role,
        author_side: 'requester',
        body: descRaw,
        source,
        created_at: now,
      });

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId: targetSiteId,
        traceId: traceId ?? newUuid(),
        runId: `ticket:${ticketId}`,
        actorRole: session.role,
        agentName: 'SupportDesk',
        toolName: 'create_support_ticket',
        decision: 'PASS',
        reasonCode: 'TICKET_CREATED',
        metadata: {
          ticket_id: ticketId,
          ticket_code: ticketCode,
          category,
          priority,
          source,
        },
      });

      const verifiedTicketRow = await findOneByVwId(
        srv.entities.SupportTicket,
        ticketId,
        session.org_id
      );
      if (!verifiedTicketRow) {
        throw new VeriWasteError(
          'VW_INTERNAL_ERROR',
          `SupportTicket "${ticketId}" failed post-write verification readback`
        );
      }

      return toJson(
        {
          ticket: mapSupportTicketDto(verifiedTicketRow, session.role, siteNameById),
          messages: [mapSupportTicketMessageDto(createdMessage)],
          verification: buildVerificationReceipt({
            entityName: 'SupportTicket',
            recordId: ticketId,
            recordCode: ticketCode,
            triggerMode: 'persisted_record',
            detail: `Confirmed in SupportTicket DB (${ticketCode}) at ${String(
              siteNameById.get(targetSiteId) ?? targetSiteId.slice(0, 8)
            )}.`,
          }),
        },
        201
      );
    }

    if (action === 'reply_support_ticket') {
      const ticketId = zodParse(UuidSchema, body.ticket_id);
      const msgText = typeof body.message === 'string' ? body.message.trim() : '';
      if (msgText.length < 1 || msgText.length > 2000) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          'message must be between 1 and 2000 characters'
        );
      }

      const row = await findOneByVwId(srv.entities.SupportTicket, ticketId, session.org_id);
      if (!row) {
        throw new VeriWasteError('VW_NOT_FOUND', `Support ticket "${ticketId}" not found`);
      }
      if (!canAccessTicketRow(session, row)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to support ticket "${ticketId}"`);
      }

      const wantsCentralOps = body.as_central_ops === true;
      if (wantsCentralOps && session.role !== 'admin_smartwaste') {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot post as Central Operations`
        );
      }

      let nextStatus: SupportStatus | undefined;
      if (typeof body.next_status === 'string' && body.next_status.trim()) {
        const candidate = pickEnumValue(body.next_status, SUPPORT_STATUSES, 'open');
        if (candidate !== body.next_status.trim().toLowerCase()) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            `Invalid ticket status "${String(body.next_status)}"`
          );
        }
        if (session.role !== 'admin_smartwaste' && candidate !== 'open' && candidate !== 'closed') {
          throw new VeriWasteError(
            'VW_FORBIDDEN',
            `Role "${session.role}" cannot set ticket status to "${candidate}"`
          );
        }
        nextStatus = candidate;
      }

      const resolutionSummary =
        typeof body.resolution_summary === 'string' && body.resolution_summary.trim()
          ? body.resolution_summary.trim().slice(0, 500)
          : undefined;
      const source: SupportSource = pickEnumValue(body.source, SUPPORT_SOURCES, 'manual');
      const authorSide = wantsCentralOps ? ('central_ops' as const) : ('requester' as const);
      const now = nowIso();
      const siteId = String(row.site_id);

      const createdMsg = await srv.entities.SupportTicketMessage.create({
        vw_id: newUuid(),
        org_id: session.org_id,
        site_id: siteId,
        ticket_id: ticketId,
        author_user_id: session.user_id,
        author_name: wantsCentralOps ? 'Central Operations' : session.display_name,
        author_role: session.role,
        author_side: authorSide,
        body: msgText,
        source,
        created_at: now,
      });

      const currentVer = toNum(row.expected_version, 1);
      const currentMsgCount = toNum(row.message_count, 1);
      const effectiveStatus = nextStatus ?? pickEnumValue(row.status, SUPPORT_STATUSES, 'open');

      const updatedTicket = await srv.entities.SupportTicket.update(
        String(row.id),
        omitNullish({
          status: effectiveStatus,
          resolution_summary: resolutionSummary ?? (row.resolution_summary as string | undefined),
          unread_for_requester: authorSide === 'central_ops',
          last_reply_by: wantsCentralOps ? 'Central Operations' : session.display_name,
          last_reply_at: now,
          message_count: currentMsgCount + 1,
          expected_version: currentVer + 1,
          updated_at: now,
        })
      );

      const siteRows = await filterAllByQuery(srv.entities.Site, { org_id: session.org_id }, 'name', 100);
      const siteNameById = new Map<string, string>();
      for (const s of siteRows) {
        siteNameById.set(toDtoId(s), String(s.name ?? toDtoId(s).slice(0, 8)));
      }

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId,
        traceId: traceId ?? newUuid(),
        runId: `ticket:${ticketId}`,
        actorRole: session.role,
        agentName: 'SupportDesk',
        toolName: 'reply_support_ticket',
        decision: 'PASS',
        reasonCode: wantsCentralOps ? 'CENTRAL_REPLY_POSTED' : 'REQUESTER_REPLY_POSTED',
        metadata: {
          ticket_id: ticketId,
          author_side: authorSide,
          status: effectiveStatus,
          source,
        },
      });

      const verifiedReplyRow =
        (await findOneByVwId(srv.entities.SupportTicket, ticketId, session.org_id)) ??
        updatedTicket;

      return toJson({
        ticket: mapSupportTicketDto(verifiedReplyRow, session.role, siteNameById),
        message: mapSupportTicketMessageDto(createdMsg),
        verification: buildVerificationReceipt({
          entityName: 'SupportTicket',
          recordId: ticketId,
          recordCode: String(verifiedReplyRow.ticket_code ?? ''),
          triggerMode: 'persisted_record',
          detail: `Reply saved and confirmed in SupportTicket DB (${String(
            verifiedReplyRow.ticket_code ?? ticketId.slice(0, 8)
          )}).`,
        }),
      });
    }

    if (action === 'update_support_ticket_status') {
      const ticketId = zodParse(UuidSchema, body.ticket_id);
      const rawStatus = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
      const nextStatus = SUPPORT_STATUSES.find((s) => s === rawStatus);
      if (!nextStatus) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `status must be one of: ${SUPPORT_STATUSES.join(', ')}`
        );
      }

      const row = await findOneByVwId(srv.entities.SupportTicket, ticketId, session.org_id);
      if (!row) {
        throw new VeriWasteError('VW_NOT_FOUND', `Support ticket "${ticketId}" not found`);
      }
      if (!canAccessTicketRow(session, row)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to support ticket "${ticketId}"`);
      }

      if (session.role !== 'admin_smartwaste' && nextStatus !== 'open' && nextStatus !== 'closed') {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot transition ticket status to "${nextStatus}"`
        );
      }

      const prevStatus = String(row.status ?? 'open');
      const currentVer = toNum(row.expected_version, 1);
      const expectedVer =
        typeof body.expected_version === 'number' && Number.isInteger(body.expected_version)
          ? body.expected_version
          : currentVer;

      const resolutionSummary =
        typeof body.resolution_summary === 'string' && body.resolution_summary.trim()
          ? body.resolution_summary.trim().slice(0, 500)
          : undefined;
      const nextPriority =
        typeof body.priority === 'string' && body.priority.trim()
          ? pickEnumValue(body.priority, SUPPORT_PRIORITIES, 'normal')
          : undefined;

      const now = nowIso();
      const currentMsgCount = toNum(row.message_count, 1);
      const patch = omitNullish({
        status: nextStatus,
        ...(nextPriority ? { priority: nextPriority } : {}),
        ...(resolutionSummary ? { resolution_summary: resolutionSummary } : {}),
        message_count: currentMsgCount + 1,
        updated_at: now,
      });

      const updatedTicket = await conditionalUpdateVersioned(
        srv.entities.SupportTicket,
        String(row.id),
        expectedVer,
        patch
      );

      const sysBody = resolutionSummary
        ? `Status updated from ${prevStatus} to ${nextStatus} by ${session.display_name}. Note: ${resolutionSummary}`
        : `Status updated from ${prevStatus} to ${nextStatus} by ${session.display_name}.`;

      const sysMsg = await srv.entities.SupportTicketMessage.create({
        vw_id: newUuid(),
        org_id: session.org_id,
        site_id: String(row.site_id),
        ticket_id: ticketId,
        author_user_id: session.user_id,
        author_name: 'VeriWaste System',
        author_role: session.role,
        author_side: 'system',
        body: sysBody,
        source: 'system',
        created_at: now,
      });

      const siteRows = await filterAllByQuery(srv.entities.Site, { org_id: session.org_id }, 'name', 100);
      const siteNameById = new Map<string, string>();
      for (const s of siteRows) {
        siteNameById.set(toDtoId(s), String(s.name ?? toDtoId(s).slice(0, 8)));
      }

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId: String(row.site_id),
        traceId: traceId ?? newUuid(),
        runId: `ticket:${ticketId}`,
        actorRole: session.role,
        agentName: 'SupportDesk',
        toolName: 'update_support_ticket_status',
        decision: 'PASS',
        reasonCode: 'TICKET_STATUS_UPDATED',
        metadata: { ticket_id: ticketId, prev_status: prevStatus, next_status: nextStatus },
      });

      const verifiedStatusRow =
        (await findOneByVwId(srv.entities.SupportTicket, ticketId, session.org_id)) ??
        updatedTicket;

      return toJson({
        ticket: mapSupportTicketDto(verifiedStatusRow, session.role, siteNameById),
        system_message: mapSupportTicketMessageDto(sysMsg),
        verification: buildVerificationReceipt({
          entityName: 'SupportTicket',
          recordId: ticketId,
          recordCode: String(verifiedStatusRow.ticket_code ?? ''),
          triggerMode: 'persisted_record',
          detail: `Status "${nextStatus}" confirmed in SupportTicket DB (${String(
            verifiedStatusRow.ticket_code ?? ticketId.slice(0, 8)
          )}).`,
        }),
      });
    }

    if (action === 'propose_assistant_action') {
      const utterance = typeof body.utterance === 'string' ? body.utterance.trim() : '';
      if (!utterance) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'utterance is required');
      }

      const source: SupportSource = pickEnumValue(body.source, SUPPORT_SOURCES, 'ask_chat');
      const allowFinancials = canViewFinancials(session.role);
      const allowCapture = canCaptureEvidence(session.role);
      const rawHistory: Array<{ role: 'user' | 'assistant'; text: string }> = Array.isArray(
        body.recent_history
      )
        ? body.recent_history
            .slice(-6)
            .filter(
              (item): item is { role?: unknown; text?: unknown } =>
                Boolean(item && typeof item === 'object')
            )
            .map((item) => ({
              role: (item.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
              text: typeof item.text === 'string' ? item.text.trim().slice(0, 300) : '',
            }))
            .filter((item) => item.text.length > 0)
        : [];
      const isCardRetryFollowUp =
        /\b(?:create|make|generate|regenerate|show|open|give me|prepare|build|send|crea|crear|haz|hazme|genera|regenera|muestra|prepara|dame)\s+(?:a|an|the|another|that|this|una|la|otra|esa)?\s*(?:confirmation\s+|action\s+)?(?:card|cards|tarjeta|tarjetas)\b/.test(
          normalizeProposalText(utterance)
        ) ||
        /^(?:try again|do it again|regenerate|regenerate it|set it up|create it|make it|do that|set that up|crealo|intenta de nuevo|intentalo de nuevo|hazlo de nuevo|generalo|regeneralo|yes create the card|si crea la tarjeta)$/.test(
          normalizeProposalText(utterance).replace(/[!.,;:?]+$/g, '').trim()
        );
      let effectiveUtterance = utterance;
      if (isCardRetryFollowUp && rawHistory.length > 0) {
        const rev = [...rawHistory].reverse();
        const isCtx = (txt: string) => {
          const nt = normalizeProposalText(txt);
          return (
            /\b(discrepanc|overcharg|billing|invoice|factura|weight|peso|kilo|watchdog|vigila|ticket|soporte|support|central|rectif|corrective|contaminat|prohibit|accion correctiva)/.test(
              nt
            ) || /\b(?:kg|kgs|lb|lbs)\b/.test(nt)
          );
        };
        const ctxTurn =
          rev.find((h) => h.role === 'user' && isCtx(h.text)) ??
          rev.find((h) => h.role === 'assistant' && isCtx(h.text));
        if (ctxTurn) {
          effectiveUtterance = `${utterance} — ${ctxTurn.text}`.trim();
        }
      }
      const nq = normalizeProposalText(effectiveUtterance);

      // Pure read-only guard: never write any entity here!
      const [allSitesRaw, rawTickets, rawAudits] = await Promise.all([
        filterAllByQuery(srv.entities.Site, {}, 'name', 200),
        filterAllByQuery(srv.entities.SupportTicket, { org_id: session.org_id }, '-updated_at', 40),
        allowFinancials
          ? filterAllByQuery(srv.entities.InvoiceAudit, { org_id: session.org_id }, '-created_at', 30)
          : Promise.resolve([]),
      ]);

      const rawSites = allSitesRaw.filter((s) => String(s.org_id ?? '') === session.org_id);
      const accessibleSites = rawSites.filter((s) =>
        hasSiteAccess(session.role, session.site_ids, toDtoId(s))
      );
      const allSiteDtos = allSitesRaw.map(mapSiteDto);
      const accessibleSiteDtos = accessibleSites.map(mapSiteDto);
      const siteNameById = new Map<string, string>();
      for (const s of accessibleSites) {
        siteNameById.set(toDtoId(s), String(s.name ?? toDtoId(s).slice(0, 8)));
      }

      const accessibleTickets = rawTickets.filter((t) => canAccessTicketRow(session, t));
      const accessibleAudits = rawAudits.filter((a) =>
        hasSiteAccess(session.role, session.site_ids, String(a.site_id))
      );

      // Direct financial dispute approval commands stay manual / read-only unless ticket/rectification requested
      const isDirectDisputeApproval =
        /\b(aprueba|approve|autoriza|authorize)\b/.test(nq) &&
        /\b(disputa|dispute)\b/.test(nq) &&
        !/\b(ticket|soporte|support|central|rectific|correo|alerta)\b/.test(nq);
      if (isDirectDisputeApproval) {
        return toJson({ has_action: false, proposal: null });
      }

      // Check Watchdog proposal before ticket heuristics
      const selectedSiteIdParam =
        typeof body.selected_site_id === 'string' && body.selected_site_id.trim()
          ? body.selected_site_id.trim()
          : '';
      const rawClarification =
        body.pending_clarification && typeof body.pending_clarification === 'object'
          ? (body.pending_clarification as Record<string, unknown>)
          : null;
      const pendingClarification: WatchdogClarificationContext | null =
        rawClarification &&
        (rawClarification.missing_field === 'threshold_kg' ||
          rawClarification.missing_field === 'site_id')
          ? {
              missing_field: rawClarification.missing_field,
              partial_site_id:
                typeof rawClarification.partial_site_id === 'string'
                  ? rawClarification.partial_site_id
                  : null,
              partial_threshold_kg:
                typeof rawClarification.partial_threshold_kg === 'number'
                  ? rawClarification.partial_threshold_kg
                  : null,
              partial_metric:
                rawClarification.partial_metric === 'invoice_discrepancy' ||
                rawClarification.partial_metric === 'daily_measured_weight_kg'
                  ? rawClarification.partial_metric
                  : null,
              partial_threshold_minor:
                typeof rawClarification.partial_threshold_minor === 'number'
                  ? rawClarification.partial_threshold_minor
                  : null,
            }
          : null;

      const watchdogParsed = parseWatchdogUtterance(
        pendingClarification ? utterance : effectiveUtterance,
        accessibleSiteDtos,
        selectedSiteIdParam,
        {
          allOrgSites: allSiteDtos,
          pendingClarification,
        }
      );

      if (watchdogParsed.matched) {
        const wdMetric: WatchdogMetric = watchdogParsed.metric ?? 'daily_measured_weight_kg';
        if (!canAccessWatchdogMetric(session.role, wdMetric)) {
          return toJson({
            has_action: false,
            proposal: null,
            denied_reason: `Role "${session.role}" cannot configure financial invoice discrepancy watchdogs.`,
          });
        }
        if (watchdogParsed.denied_reason) {
          return toJson({
            has_action: false,
            proposal: null,
            denied_reason: watchdogParsed.denied_reason,
          });
        }
        if (watchdogParsed.missing_field) {
          return toJson({
            has_action: false,
            proposal: null,
            needs_clarification: true,
            missing_field: watchdogParsed.missing_field,
            clarification_prompt: watchdogParsed.clarification_prompt,
            partial_watchdog: {
              site_id: watchdogParsed.site_id ?? undefined,
              site_name: watchdogParsed.site_name ?? undefined,
              threshold_kg: watchdogParsed.threshold_kg ?? undefined,
              metric: wdMetric,
              threshold_minor: watchdogParsed.threshold_minor ?? undefined,
            },
          });
        }
        if (watchdogParsed.site_id && wdMetric === 'invoice_discrepancy') {
          const siteDto = accessibleSiteDtos.find((s) => s.id === watchdogParsed.site_id)!;
          const civilDate = todayLocalDate(siteDto.timezone || 'America/Los_Angeles');
          const thresholdMinor = Math.max(0, Math.round(watchdogParsed.threshold_minor ?? 0));
          const thresholdLabel =
            thresholdMinor > 0 ? `> ${formatUsdMinorBrief(thresholdMinor)}` : 'Any > $0.00';
          const ruleTitle = `Invoice Discrepancy Watchdog · ${siteDto.name} (${thresholdLabel})`;
          return toJson({
            has_action: true,
            proposal: {
              proposal_id: newUuid(),
              action_type: 'create_watchdog_rule',
              requires_confirmation: true,
              title: ruleTitle,
              summary: `Monitor ${siteDto.name} invoices daily and on every audit update; alert in Watchdog Center if an open discrepancy exceeds ${formatUsdMinorBrief(
                thresholdMinor
              )}.`,
              site_id: siteDto.id,
              site_name: siteDto.name,
              threshold_kg: 0,
              threshold_minor: thresholdMinor,
              metric: 'invoice_discrepancy',
              civil_date: civilDate,
              condition_label: `Open invoice discrepancy ${thresholdLabel} (real-time + daily check)`,
              source,
              payload: {
                site_id: siteDto.id,
                metric: 'invoice_discrepancy',
                threshold_kg: 0,
                threshold_minor: thresholdMinor,
                name: ruleTitle,
                source,
              },
            },
          });
        }
        if (watchdogParsed.site_id && watchdogParsed.threshold_kg) {
          const siteDto = accessibleSiteDtos.find((s) => s.id === watchdogParsed.site_id)!;
          const civilDate = todayLocalDate(siteDto.timezone || 'America/Los_Angeles');
          const ruleTitle = `Daily Weight Watchdog · ${siteDto.name} (> ${watchdogParsed.threshold_kg} kg)`;
          return toJson({
            has_action: true,
            proposal: {
              proposal_id: newUuid(),
              action_type: 'create_watchdog_rule',
              requires_confirmation: true,
              title: ruleTitle,
              summary: `Watch ${siteDto.name} daily measured waste and alert if total exceeds ${watchdogParsed.threshold_kg} kg on ${civilDate}.`,
              site_id: siteDto.id,
              site_name: siteDto.name,
              threshold_kg: watchdogParsed.threshold_kg,
              metric: 'daily_measured_weight_kg',
              civil_date: civilDate,
              condition_label: `Daily measured weight > ${watchdogParsed.threshold_kg} kg`,
              source,
              payload: {
                site_id: siteDto.id,
                metric: 'daily_measured_weight_kg',
                threshold_kg: watchdogParsed.threshold_kg,
                name: ruleTitle,
                source,
              },
            },
          });
        }
      }

      const unsupportedCheck = detectUnsupportedAutomationRequest(utterance);
      if (unsupportedCheck.unsupported) {
        return toJson({
          has_action: false,
          proposal: null,
          unsupported_reason: unsupportedCheck.message_en,
        });
      }

      // Match referenced ticket strictly when a ticket code (or reply/status update) is requested
      const ticketCodeMatch = utterance.match(/\bVW-TKT-\d{1,4}\b/i);
      const wantsReplyIntent =
        Boolean(ticketCodeMatch) &&
        /\b(reply|respond|comment|add note|follow up|responde|contesta|agrega nota|seguimiento)\b/.test(
          nq
        );
      const wantsStatusIntent =
        Boolean(ticketCodeMatch) &&
        /\b(resolve|close|reopen|in review|waiting on carrier|resuelve|cierra|reabre|en revision)\b/.test(
          nq
        );
      const matchedTicket = ticketCodeMatch
        ? accessibleTickets.find(
            (t) => String(t.ticket_code ?? '').toLowerCase() === ticketCodeMatch[0]!.toLowerCase()
          ) ?? null
        : wantsReplyIntent || wantsStatusIntent
          ? accessibleTickets[0] ?? null
          : null;

      // Match referenced site
      const selectedSiteId =
        typeof body.selected_site_id === 'string' && body.selected_site_id.trim()
          ? body.selected_site_id.trim()
          : '';
      const mentionedSite = accessibleSites.find((s) => {
        const nm = normalizeProposalText(String(s.name ?? ''));
        return nm.length > 3 && nq.includes(nm);
      });
      const targetSite =
        mentionedSite ??
        accessibleSites.find((s) => toDtoId(s) === selectedSiteId) ??
        accessibleSites[0] ??
        null;

      // Match referenced invoice
      const selectedAuditId =
        typeof body.selected_audit_id === 'string' && body.selected_audit_id.trim()
          ? body.selected_audit_id.trim()
          : '';
      const invCodeMatch = utterance.match(/\b(?:VW|INV)[-\s]?(?:FIN|CIERRE|CAM|ZW)?[-\s]?\d+\b/i);
      const mentionedAudit = accessibleAudits.find((a) => {
        const inv = normalizeProposalText(String(a.invoice_number ?? ''));
        if (!inv) return false;
        if (nq.includes(inv)) return true;
        if (invCodeMatch && inv.includes(normalizeProposalText(invCodeMatch[0]!))) return true;
        return false;
      });
      const targetAudit =
        mentionedAudit ??
        accessibleAudits.find((a) => toDtoId(a) === selectedAuditId) ??
        null;

      const wantsCorrective =
        (/\b(corrective action|accion correctiva)\b/.test(nq) &&
          /\b(create|open|assign|log|make|add|card|crea|abre|asigna|registra|tarjeta)\b/.test(nq) &&
          !/\bticket\b/.test(nq)) ||
        (isCardRetryFollowUp && /\b(contaminat|prohibit|prohibido|contaminacion)/.test(nq) && !/\bticket\b/.test(nq));

      const wantsReply =
        Boolean(ticketCodeMatch) &&
        /\b(reply|respond|comment|add note|follow up|responde|contesta|agrega nota|seguimiento)\b/.test(
          nq
        );

      const wantsStatusUpdate =
        Boolean(ticketCodeMatch) &&
        /\b(resolve|close|reopen|in review|waiting on carrier|resuelve|cierra|reabre|en revision)\b/.test(
          nq
        );

      const wantsTicketCreation =
        /\b(ticket|support|rectif|rectification|complaint|escalate|central|soporte|reclamo|correccion|queja|solicita|solicitar)\b/.test(
          nq
        ) &&
        /\b(open|create|submit|send|file|raise|make|request|need|want|ask|start|card|abre|crea|envia|manda|genera|levanta|solicita|quiero|haz|hazme|tarjeta)\b/.test(
          nq
        );

      const wantsSemanticFallback =
        !wantsTicketCreation &&
        !wantsReply &&
        !wantsStatusUpdate &&
        !wantsCorrective &&
        (isCardRetryFollowUp ||
          /\b(alert|alerta|watchdog|vigila|card|tarjeta|monitor|discrepanc|overcharg|ticket|corrective)/.test(
            nq
          ));

      // Optionally refine wording or resolve ambiguous conversational intents via InvokeLLM when available
      let llmRefined: Record<string, unknown> | null = null;
      const coreInvoke = srv.integrations?.Core?.InvokeLLM;
      if (
        (wantsTicketCreation || wantsReply || wantsStatusUpdate || wantsCorrective || wantsSemanticFallback) &&
        typeof coreInvoke === 'function'
      ) {
        try {
          const siteNamesHint = accessibleSiteDtos.map((s) => s.name).join(', ');
          const historyLines = rawHistory
            .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`)
            .join('\n');
          const llmRes = await coreInvoke({
            model: 'gemini_3_8_flash',
            prompt: [
              'Extract a clean English action draft for VeriWaste OS from the user utterance and recent conversation below.',
              'Available actions: create_watchdog_rule (either metric="invoice_discrepancy" for invoice overcharges/discrepancies, OR metric="daily_measured_weight_kg" with positive threshold_kg), create_support_ticket, reply_support_ticket, update_support_ticket_status, create_corrective_action, or none.',
              'Keep title concise (<= 80 chars) and description/message clear and actionable.',
              siteNamesHint ? `Authorized sites: ${siteNamesHint}` : '',
              targetSite ? `Default active site: ${String(targetSite.name ?? '')}` : '',
              targetAudit
                ? `Linked invoice: ${String(targetAudit.invoice_number ?? '')} (vendor=${String(
                    targetAudit.vendor_name ?? ''
                  )})`
                : '',
              matchedTicket
                ? `Referenced ticket: ${String(matchedTicket.ticket_code ?? '')} (${String(
                    matchedTicket.title ?? ''
                  )})`
                : '',
              historyLines ? `Recent conversation:\n${historyLines}` : '',
              `Current utterance: ${utterance}`,
            ]
              .filter(Boolean)
              .join('\n'),
            response_json_schema: {
              type: 'object',
              properties: {
                action_type: {
                  type: 'string',
                  enum: [
                    'create_watchdog_rule',
                    'create_support_ticket',
                    'reply_support_ticket',
                    'update_support_ticket_status',
                    'create_corrective_action',
                    'none',
                  ],
                },
                watchdog_metric: {
                  type: 'string',
                  enum: ['invoice_discrepancy', 'daily_measured_weight_kg'],
                },
                threshold_kg: { type: 'number' },
                threshold_minor: { type: 'number' },
                site_name: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                category: { type: 'string', enum: [...SUPPORT_CATEGORIES] },
                priority: { type: 'string', enum: [...SUPPORT_PRIORITIES] },
                message: { type: 'string' },
                next_status: { type: 'string', enum: [...SUPPORT_STATUSES] },
              },
            },
          });
          if (llmRes && typeof llmRes === 'object') {
            llmRefined = llmRes as Record<string, unknown>;
          }
        } catch {
          // Deterministic proposal remains primary fallback
        }
      }

      const determinedType = wantsReply
        ? 'reply_support_ticket'
        : wantsStatusUpdate
          ? 'update_support_ticket_status'
          : wantsCorrective
            ? 'create_corrective_action'
            : wantsTicketCreation
              ? 'create_support_ticket'
              : llmRefined?.action_type && llmRefined.action_type !== 'none'
                ? String(llmRefined.action_type)
                : 'none';

      if (determinedType === 'create_watchdog_rule') {
        const llmSiteName =
          typeof llmRefined?.site_name === 'string'
            ? normalizeProposalText(llmRefined.site_name)
            : '';
        if (llmSiteName) {
          const foreignLlmSite = allSiteDtos.find(
            (s) =>
              !accessibleSites.some((acc) => toDtoId(acc) === s.id) &&
              normalizeProposalText(s.name).includes(llmSiteName)
          );
          if (foreignLlmSite) {
            return toJson({
              has_action: false,
              proposal: null,
              denied_reason: `You do not have authorized access to site "${foreignLlmSite.name}".`,
            });
          }
        }
        const matchedLlmSite =
          (llmSiteName
            ? accessibleSiteDtos.find((s) =>
                normalizeProposalText(s.name).includes(llmSiteName)
              )
            : null) ??
          (targetSite ? mapSiteDto(targetSite) : accessibleSiteDtos[0] ?? null);
        if (!matchedLlmSite) {
          return toJson({
            has_action: false,
            proposal: null,
            denied_reason: 'No authorized site is available for this account.',
          });
        }
        const inferredMetric: WatchdogMetric =
          llmRefined?.watchdog_metric === 'invoice_discrepancy'
            ? 'invoice_discrepancy'
            : 'daily_measured_weight_kg';
        if (!canAccessWatchdogMetric(session.role, inferredMetric)) {
          return toJson({
            has_action: false,
            proposal: null,
            denied_reason: `Role "${session.role}" cannot configure financial invoice discrepancy watchdogs.`,
          });
        }
        const civilDate = todayLocalDate(matchedLlmSite.timezone || 'America/Los_Angeles');
        if (inferredMetric === 'invoice_discrepancy') {
          const thresholdMinor =
            typeof llmRefined?.threshold_minor === 'number' &&
            Number.isFinite(llmRefined.threshold_minor) &&
            llmRefined.threshold_minor >= 0
              ? Math.round(llmRefined.threshold_minor)
              : 0;
          const thresholdLabel =
            thresholdMinor > 0 ? `> ${formatUsdMinorBrief(thresholdMinor)}` : 'Any > $0.00';
          const ruleTitle = `Invoice Discrepancy Watchdog · ${matchedLlmSite.name} (${thresholdLabel})`;
          return toJson({
            has_action: true,
            proposal: {
              proposal_id: newUuid(),
              action_type: 'create_watchdog_rule',
              requires_confirmation: true,
              title: ruleTitle,
              summary: `Monitor ${matchedLlmSite.name} invoices daily and on every audit update; alert in Watchdog Center if an open discrepancy exceeds ${formatUsdMinorBrief(
                thresholdMinor
              )}.`,
              site_id: matchedLlmSite.id,
              site_name: matchedLlmSite.name,
              threshold_kg: 0,
              threshold_minor: thresholdMinor,
              metric: 'invoice_discrepancy',
              civil_date: civilDate,
              condition_label: `Open invoice discrepancy ${thresholdLabel} (real-time + daily check)`,
              source,
              payload: {
                site_id: matchedLlmSite.id,
                metric: 'invoice_discrepancy',
                threshold_kg: 0,
                threshold_minor: thresholdMinor,
                name: ruleTitle,
                source,
              },
            },
          });
        }
        const kg =
          typeof llmRefined?.threshold_kg === 'number' &&
          Number.isFinite(llmRefined.threshold_kg) &&
          llmRefined.threshold_kg > 0
            ? Math.round(llmRefined.threshold_kg * 100) / 100
            : 200;
        const ruleTitle = `Daily Weight Watchdog · ${matchedLlmSite.name} (> ${kg} kg)`;
        return toJson({
          has_action: true,
          proposal: {
            proposal_id: newUuid(),
            action_type: 'create_watchdog_rule',
            requires_confirmation: true,
            title: ruleTitle,
            summary: `Watch ${matchedLlmSite.name} daily measured waste and alert if total exceeds ${kg} kg on ${civilDate}.`,
            site_id: matchedLlmSite.id,
            site_name: matchedLlmSite.name,
            threshold_kg: kg,
            metric: 'daily_measured_weight_kg',
            civil_date: civilDate,
            condition_label: `Daily measured weight > ${kg} kg`,
            source,
            payload: {
              site_id: matchedLlmSite.id,
              metric: 'daily_measured_weight_kg',
              threshold_kg: kg,
              name: ruleTitle,
              source,
            },
          },
        });
      }

      if (determinedType === 'none' || !targetSite) {
        return toJson({
          has_action: false,
          proposal: null,
          ...(isCardRetryFollowUp ? { needs_action_picker: true } : {}),
        });
      }

      const targetSiteId = toDtoId(targetSite);
      const targetSiteName = String(targetSite.name ?? targetSiteId.slice(0, 8));

      if (determinedType === 'create_corrective_action') {
        if (!allowCapture && session.role !== 'admin_smartwaste') {
          return toJson({
            has_action: false,
            proposal: null,
            denied_reason: `Role "${session.role}" cannot assign FieldScan corrective actions.`,
          });
        }
        const stream = /\brecycl/i.test(nq)
          ? 'recycling'
          : /\bcompost|organic/i.test(nq)
            ? 'compost'
            : 'trash';
        const materialCode =
          stream === 'recycling'
            ? 'MIXED_RECYCLING'
            : stream === 'compost'
              ? 'ORGANIC_FOOD'
              : 'MSW';
        const dueDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
        const instruction =
          typeof llmRefined?.description === 'string' && llmRefined.description.trim().length >= 5
            ? llmRefined.description.trim().slice(0, 400)
            : `Dock corrective inspection requested via VeriWaste Assistant: "${utterance.slice(
                0,
                220
              )}"`;
        return toJson({
          has_action: true,
          proposal: {
            proposal_id: newUuid(),
            action_type: 'create_corrective_action',
            requires_confirmation: true,
            title:
              typeof llmRefined?.title === 'string' && llmRefined.title.trim()
                ? llmRefined.title.trim().slice(0, 100)
                : `Corrective Action · ${targetSiteName}`,
            summary: `Assign ${stream} corrective action at ${targetSiteName}.`,
            site_id: targetSiteId,
            site_name: targetSiteName,
            source,
            payload: {
              site_id: targetSiteId,
              shift: 'AM',
              stream,
              issue_type: /\bprohibit/i.test(nq) ? 'prohibited_material' : 'contamination',
              material_code: materialCode,
              assigned_to: 'Dock Lead',
              instruction,
              due_date: dueDate,
            },
          },
        });
      }

      if (determinedType === 'reply_support_ticket' && matchedTicket) {
        const replyMsg =
          typeof llmRefined?.message === 'string' && llmRefined.message.trim()
            ? llmRefined.message.trim().slice(0, 1000)
            : utterance
                .replace(/^.*?\bsaying\b[:\s]*/i, '')
                .replace(/^.*?\bdiciendo\b[:\s]*/i, '')
                .trim() || 'Requesting status update from Central Operations.';
        const tId = toDtoId(matchedTicket);
        const tCode = String(matchedTicket.ticket_code ?? tId.slice(0, 8));
        return toJson({
          has_action: true,
          proposal: {
            proposal_id: newUuid(),
            action_type: 'reply_support_ticket',
            requires_confirmation: true,
            title: `Reply to ${tCode}`,
            summary: `Post follow-up reply on ${tCode} (${String(matchedTicket.title ?? '')}).`,
            site_id: String(matchedTicket.site_id ?? targetSiteId),
            site_name:
              siteNameById.get(String(matchedTicket.site_id ?? targetSiteId)) ?? targetSiteName,
            ticket_id: tId,
            ticket_code: tCode,
            source,
            payload: {
              ticket_id: tId,
              message: replyMsg,
              as_central_ops: false,
              source,
            },
          },
        });
      }

      if (determinedType === 'update_support_ticket_status' && matchedTicket) {
        const nextStatus: SupportStatus = /\breopen|reabre/i.test(nq)
          ? 'open'
          : /\bclose|cierra/i.test(nq)
            ? 'closed'
            : /\bwaiting/i.test(nq)
              ? 'waiting_on_carrier'
              : /\bin review|revision/i.test(nq)
                ? 'in_review'
                : 'resolved';
        if (session.role !== 'admin_smartwaste' && nextStatus !== 'open' && nextStatus !== 'closed') {
          return toJson({
            has_action: false,
            proposal: null,
            denied_reason: `Role "${session.role}" cannot transition ticket status to "${nextStatus}".`,
          });
        }
        const tId = toDtoId(matchedTicket);
        const tCode = String(matchedTicket.ticket_code ?? tId.slice(0, 8));
        return toJson({
          has_action: true,
          proposal: {
            proposal_id: newUuid(),
            action_type: 'update_support_ticket_status',
            requires_confirmation: true,
            title: `Update ${tCode} → ${nextStatus.replace(/_/g, ' ')}`,
            summary: `Change status of ${tCode} to "${nextStatus}".`,
            site_id: String(matchedTicket.site_id ?? targetSiteId),
            site_name:
              siteNameById.get(String(matchedTicket.site_id ?? targetSiteId)) ?? targetSiteName,
            ticket_id: tId,
            ticket_code: tCode,
            next_status: nextStatus,
            source,
            payload: {
              ticket_id: tId,
              status: nextStatus,
              expected_version: toNum(matchedTicket.expected_version, 1),
            },
          },
        });
      }

      // Default / primary write action: create_support_ticket
      const inferredCategory: SupportCategory = pickEnumValue(
        llmRefined?.category,
        SUPPORT_CATEGORIES,
        /\bcontract|claus/i.test(nq)
          ? 'contract_review'
          : /\brsco|sb1383|sb253|compliance|diversion|weight/i.test(nq)
            ? 'compliance_rsco'
            : /\bservice|pickup|miss|bin|contamin/i.test(nq)
              ? 'service_issue'
              : /\brectif|correct|ajuste|ajust/i.test(nq)
                ? 'rectification'
                : allowFinancials
                  ? 'billing_dispute'
                  : 'service_issue'
      );

      if (!allowFinancials && isFinancialTicketCategory(inferredCategory)) {
        return toJson({
          has_action: false,
          proposal: null,
          denied_reason: `Role "${session.role}" cannot open financial billing or contract tickets.`,
        });
      }

      const inferredPriority: SupportPriority = pickEnumValue(
        llmRefined?.priority,
        SUPPORT_PRIORITIES,
        /\burgent|asap|immediate|urgente/i.test(nq)
          ? 'urgent'
          : /\bhigh|priority|alta/i.test(nq)
            ? 'high'
            : 'normal'
      );

      const invNum = targetAudit?.invoice_number ? String(targetAudit.invoice_number) : null;
      const auditIdVal = targetAudit ? toDtoId(targetAudit) : null;
      const defaultTitle = invNum
        ? `Billing Rectification Request · ${invNum}`
        : `Central Operations Ticket · ${targetSiteName}`;
      const title =
        typeof llmRefined?.title === 'string' && llmRefined.title.trim().length >= 3
          ? llmRefined.title.trim().slice(0, 120)
          : defaultTitle;
      const description =
        typeof llmRefined?.description === 'string' && llmRefined.description.trim().length >= 8
          ? llmRefined.description.trim().slice(0, 1200)
          : invNum
            ? `Support and rectification request for invoice ${invNum} at ${targetSiteName}. User request: "${utterance.slice(
                0,
                500
              )}"`
            : `Support request for ${targetSiteName}. User request: "${utterance.slice(0, 500)}"`;

      return toJson({
        has_action: true,
        proposal: {
          proposal_id: newUuid(),
          action_type: 'create_support_ticket',
          requires_confirmation: true,
          title,
          summary: invNum
            ? `Open ${inferredPriority} ticket for ${targetSiteName} linked to ${invNum}.`
            : `Open ${inferredPriority} Central Operations ticket for ${targetSiteName}.`,
          site_id: targetSiteId,
          site_name: targetSiteName,
          audit_id: auditIdVal,
          invoice_number: invNum,
          category: inferredCategory,
          priority: inferredPriority,
          description,
          source,
          payload: {
            site_id: targetSiteId,
            title,
            description,
            category: inferredCategory,
            priority: inferredPriority,
            ...(auditIdVal ? { audit_id: auditIdVal } : {}),
            source,
          },
        },
      });
    }

    if (action === 'list_watchdogs') {
      const siteFilter = body.site_id ? zodParse(UuidSchema, body.site_id) : null;
      if (siteFilter && !hasSiteAccess(session.role, session.site_ids, siteFilter)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteFilter}"`);
      }

      const [siteRows, ruleRows, alertRows] = await Promise.all([
        filterAllByQuery(srv.entities.Site, { org_id: session.org_id }, 'name', 100),
        srv.entities.WatchdogRule
          ? filterAllByQuery(
              srv.entities.WatchdogRule,
              {
                org_id: session.org_id,
                owner_user_id: session.user_id,
                ...(siteFilter ? { site_id: siteFilter } : {}),
              },
              '-updated_at',
              200
            )
          : Promise.resolve([]),
        srv.entities.WatchdogAlert
          ? filterAllByQuery(
              srv.entities.WatchdogAlert,
              {
                org_id: session.org_id,
                owner_user_id: session.user_id,
                ...(siteFilter ? { site_id: siteFilter } : {}),
              },
              '-triggered_at',
              200
            )
          : Promise.resolve([]),
      ]);

      const siteMap = new Map<string, Site>();
      for (const s of siteRows) {
        const dto = mapSiteDto(s);
        if (hasSiteAccess(session.role, session.site_ids, dto.id)) {
          siteMap.set(dto.id, dto);
        }
      }

      const rules = ruleRows
        .filter((r) => {
          const metric = resolveWatchdogMetric(r.metric);
          return (
            isWatchdogOwner(session, r) &&
            siteMap.has(String(r.site_id ?? '')) &&
            hasSiteAccess(session.role, session.site_ids, String(r.site_id ?? '')) &&
            canAccessWatchdogMetric(session.role, metric)
          );
        })
        .map((r) => mapWatchdogRuleDto(r, siteMap));

      const ruleNameById = new Map<string, string>();
      for (const rule of rules) {
        ruleNameById.set(rule.id, rule.name);
      }

      const alerts = alertRows
        .filter((a) => {
          const metric = resolveWatchdogMetric(a.metric);
          return (
            isWatchdogOwner(session, a) &&
            siteMap.has(String(a.site_id ?? '')) &&
            hasSiteAccess(session.role, session.site_ids, String(a.site_id ?? '')) &&
            canAccessWatchdogMetric(session.role, metric)
          );
        })
        .map((a) => mapWatchdogAlertDto(a, siteMap, ruleNameById));

      return toJson({
        rules,
        alerts,
        summary: summarizeWatchdogs(rules, alerts, siteMap),
      });
    }

    if (action === 'get_watchdog_rule') {
      const ruleId = zodParse(UuidSchema, body.rule_id);
      const row = await findOneByVwId(srv.entities.WatchdogRule, ruleId, session.org_id);
      if (!row) {
        throw new VeriWasteError('VW_NOT_FOUND', `WatchdogRule "${ruleId}" not found`);
      }
      const ruleMetric = resolveWatchdogMetric(row.metric);
      if (
        !isWatchdogOwner(session, row) ||
        !hasSiteAccess(session.role, session.site_ids, String(row.site_id ?? '')) ||
        !canAccessWatchdogMetric(session.role, ruleMetric)
      ) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to WatchdogRule "${ruleId}"`);
      }
      const [siteRow, alertRows] = await Promise.all([
        findOneByVwId(srv.entities.Site, String(row.site_id ?? ''), session.org_id),
        filterAllByQuery(
          srv.entities.WatchdogAlert,
          { org_id: session.org_id, rule_id: ruleId },
          '-triggered_at',
          50
        ),
      ]);
      const siteMap = new Map<string, Site>();
      if (siteRow) {
        const dto = mapSiteDto(siteRow);
        siteMap.set(dto.id, dto);
      }
      const rule = mapWatchdogRuleDto(row, siteMap);
      const ruleNameById = new Map([[rule.id, rule.name]]);
      const alerts = alertRows
        .filter((a) => isWatchdogOwner(session, a))
        .map((a) => mapWatchdogAlertDto(a, siteMap, ruleNameById));

      return toJson({ rule, alerts });
    }

    if (action === 'create_watchdog_rule') {
      const reqDto = zodParse(CreateWatchdogRuleRequestSchema, body);
      if (!canAccessWatchdogMetric(session.role, reqDto.metric)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot create financial invoice discrepancy watchdogs`
        );
      }
      if (!hasSiteAccess(session.role, session.site_ids, reqDto.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${reqDto.site_id}"`);
      }
      const siteRow = await findOneByVwId(srv.entities.Site, reqDto.site_id, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_FORBIDDEN', `Site "${reqDto.site_id}" is not accessible in this organization`);
      }
      const siteDto = mapSiteDto(siteRow);
      const siteMap = new Map<string, Site>([[siteDto.id, siteDto]]);

      const ruleId = newUuid();
      const now = nowIso();
      const thresholdMinor =
        reqDto.metric === 'invoice_discrepancy'
          ? Math.max(0, Math.round(reqDto.threshold_minor ?? 0))
          : 0;
      const thresholdKg =
        reqDto.metric === 'invoice_discrepancy' ? 0 : reqDto.threshold_kg;
      const defaultName =
        reqDto.metric === 'invoice_discrepancy'
          ? `Invoice Discrepancy Watchdog · ${siteDto.name} (${
              thresholdMinor > 0 ? `> ${formatUsdMinorBrief(thresholdMinor)}` : 'Any > $0.00'
            })`
          : `Daily Weight Watchdog · ${siteDto.name} (> ${thresholdKg} kg)`;
      const ruleName = reqDto.name?.trim() || defaultName;

      const createdRuleRow = await srv.entities.WatchdogRule.create({
        vw_id: ruleId,
        org_id: session.org_id,
        site_id: siteDto.id,
        owner_user_id: session.user_id,
        owner_email: session.email.trim().toLowerCase(),
        owner_name: session.display_name,
        name: ruleName,
        metric: reqDto.metric,
        operator: 'gt',
        threshold_kg: thresholdKg,
        threshold_minor: thresholdMinor,
        status: 'active',
        source: reqDto.source,
        last_evaluated_at: now,
        last_evaluated_date: todayLocalDate(siteDto.timezone || 'America/Los_Angeles'),
        has_observed_data: false,
        last_evaluation_state: 'no_data',
        last_ticket_ids: [],
        last_audit_ids: [],
        last_invoice_numbers: [],
        last_discrepancy_count: 0,
        expected_version: 1,
        created_at: now,
        updated_at: now,
      });

      const evaluated = await evaluateAndPersistWatchdogRuleNow(base44, createdRuleRow, siteDto);
      const verifiedRuleRow = await findOneByVwId(
        srv.entities.WatchdogRule,
        ruleId,
        session.org_id
      );
      if (!verifiedRuleRow) {
        throw new VeriWasteError(
          'VW_INTERNAL_ERROR',
          `WatchdogRule "${ruleId}" failed post-write verification readback`
        );
      }

      const ruleDto = mapWatchdogRuleDto(verifiedRuleRow, siteMap);
      const ruleNameById = new Map([[ruleDto.id, ruleDto.name]]);
      const alertDto = evaluated.alertRow
        ? mapWatchdogAlertDto(evaluated.alertRow, siteMap, ruleNameById)
        : null;

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId: siteDto.id,
        traceId: traceId ?? newUuid(),
        runId: ruleId,
        actorRole: session.role,
        agentName: 'WatchdogEngine',
        toolName: 'create_watchdog_rule',
        decision: evaluated.evaluation.exceeded ? 'REVIEW' : 'PASS',
        reasonCode: 'WATCHDOG_RULE_CREATED',
        metadata: {
          rule_id: ruleId,
          metric: reqDto.metric,
          threshold_kg: thresholdKg,
          threshold_minor: thresholdMinor,
          source: reqDto.source,
          verified_in_db: true,
        },
      });

      const triggerDetail =
        reqDto.metric === 'invoice_discrepancy'
          ? `Confirmed in WatchdogRule DB; monitors ${siteDto.name} invoices on every audit update + daily cron (state=${ruleDto.last_evaluation_state}).`
          : `Confirmed in WatchdogRule DB; monitors ${siteDto.name} measured weight tickets on arrival + daily cron (state=${ruleDto.last_evaluation_state}).`;

      return toJson(
        {
          rule: ruleDto,
          alert: alertDto,
          evaluation: evaluated.evaluation,
          verification: buildVerificationReceipt({
            entityName: 'WatchdogRule',
            recordId: ruleDto.id,
            triggerMode: 'event_workflow+daily_cron',
            detail: triggerDetail,
          }),
        },
        201
      );
    }

    if (action === 'run_watchdog_check') {
      const requestedRuleId =
        typeof body.rule_id === 'string' && body.rule_id.trim()
          ? zodParse(UuidSchema, body.rule_id.trim())
          : null;

      if (requestedRuleId) {
        const existing = await findOneByVwId(
          srv.entities.WatchdogRule,
          requestedRuleId,
          session.org_id
        );
        if (!existing) {
          throw new VeriWasteError('VW_NOT_FOUND', `WatchdogRule "${requestedRuleId}" not found`);
        }
        const metric = resolveWatchdogMetric(existing.metric);
        if (
          !isWatchdogOwner(session, existing) ||
          !hasSiteAccess(session.role, session.site_ids, String(existing.site_id ?? '')) ||
          !canAccessWatchdogMetric(session.role, metric)
        ) {
          throw new VeriWasteError(
            'VW_FORBIDDEN',
            `No permission to verify WatchdogRule "${requestedRuleId}"`
          );
        }
        const siteId = String(existing.site_id ?? '');
        const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
        if (!siteRow) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
        }
        const siteDto = mapSiteDto(siteRow);
        const siteMap = new Map<string, Site>([[siteDto.id, siteDto]]);
        const evaluated = await evaluateAndPersistWatchdogRuleNow(base44, existing, siteDto);
        const verifiedRow =
          (await findOneByVwId(srv.entities.WatchdogRule, requestedRuleId, session.org_id)) ??
          evaluated.ruleRow;
        const ruleDto = mapWatchdogRuleDto(verifiedRow, siteMap);
        const ruleNameById = new Map([[ruleDto.id, ruleDto.name]]);
        const alertDto = evaluated.alertRow
          ? mapWatchdogAlertDto(evaluated.alertRow, siteMap, ruleNameById)
          : null;

        await emitTraceSpan(base44, {
          orgId: session.org_id,
          siteId,
          traceId: traceId ?? newUuid(),
          runId: requestedRuleId,
          actorRole: session.role,
          agentName: 'WatchdogEngine',
          toolName: 'run_watchdog_check',
          decision: evaluated.evaluation.exceeded ? 'REVIEW' : 'PASS',
          reasonCode: 'WATCHDOG_LIVE_VERIFIED',
          metadata: {
            rule_id: requestedRuleId,
            metric,
            exceeded: evaluated.evaluation.exceeded,
          },
        });

        const detail =
          metric === 'invoice_discrepancy'
            ? ruleDto.has_observed_data
              ? `Live DB check complete on ${siteDto.name}: ${ruleDto.last_discrepancy_count} discrepant audit(s) totaling ${formatUsdMinorBrief(
                  ruleDto.last_observed_minor ?? 0
                )}.`
              : `Live DB check complete on ${siteDto.name}: no invoice audits loaded yet.`
            : ruleDto.has_observed_data && ruleDto.last_observed_kg !== null
              ? `Live DB check complete on ${siteDto.name}: ${ruleDto.last_observed_kg} kg vs > ${ruleDto.threshold_kg} kg limit.`
              : `Live DB check complete on ${siteDto.name}: no measured weight tickets recorded today.`;

        return toJson({
          rule: ruleDto,
          alert: alertDto,
          evaluation: evaluated.evaluation,
          verification: buildVerificationReceipt({
            entityName: 'WatchdogRule',
            recordId: ruleDto.id,
            triggerMode: 'live_db_check',
            detail,
          }),
        });
      }

      const [siteRows, ruleRows, alertRows] = await Promise.all([
        filterAllByQuery(srv.entities.Site, { org_id: session.org_id }, 'name', 100),
        srv.entities.WatchdogRule
          ? filterAllByQuery(
              srv.entities.WatchdogRule,
              { org_id: session.org_id, owner_user_id: session.user_id },
              '-updated_at',
              200
            )
          : Promise.resolve([]),
        srv.entities.WatchdogAlert
          ? filterAllByQuery(
              srv.entities.WatchdogAlert,
              { org_id: session.org_id, owner_user_id: session.user_id },
              '-triggered_at',
              200
            )
          : Promise.resolve([]),
      ]);

      const siteMap = new Map<string, Site>();
      for (const s of siteRows) {
        const dto = mapSiteDto(s);
        if (hasSiteAccess(session.role, session.site_ids, dto.id)) {
          siteMap.set(dto.id, dto);
        }
      }

      let checkedCount = 0;
      const updatedById = new Map<string, Record<string, unknown> & { id: string }>();
      for (const r of ruleRows) {
        const metric = resolveWatchdogMetric(r.metric);
        const sid = String(r.site_id ?? '');
        const site = siteMap.get(sid);
        if (
          !isWatchdogOwner(session, r) ||
          !site ||
          !canAccessWatchdogMetric(session.role, metric) ||
          String(r.status ?? 'active') !== 'active'
        ) {
          continue;
        }
        const evaluated = await evaluateAndPersistWatchdogRuleNow(base44, r, site);
        updatedById.set(toDtoId(r), evaluated.ruleRow);
        checkedCount += 1;
      }

      const refreshedAlerts = srv.entities.WatchdogAlert
        ? await filterAllByQuery(
            srv.entities.WatchdogAlert,
            { org_id: session.org_id, owner_user_id: session.user_id },
            '-triggered_at',
            200
          )
        : alertRows;

      const rules = ruleRows
        .filter((r) => {
          const metric = resolveWatchdogMetric(r.metric);
          return (
            isWatchdogOwner(session, r) &&
            siteMap.has(String(r.site_id ?? '')) &&
            canAccessWatchdogMetric(session.role, metric)
          );
        })
        .map((r) => mapWatchdogRuleDto(updatedById.get(toDtoId(r)) ?? r, siteMap));

      const ruleNameById = new Map(rules.map((r) => [r.id, r.name] as const));
      const alerts = refreshedAlerts
        .filter((a) => {
          const metric = resolveWatchdogMetric(a.metric);
          return (
            isWatchdogOwner(session, a) &&
            siteMap.has(String(a.site_id ?? '')) &&
            canAccessWatchdogMetric(session.role, metric)
          );
        })
        .map((a) => mapWatchdogAlertDto(a, siteMap, ruleNameById));

      return toJson({
        rules,
        alerts,
        summary: summarizeWatchdogs(rules, alerts, siteMap),
        checked_count: checkedCount,
        verified_at: nowIso(),
      });
    }

    if (action === 'toggle_watchdog_rule') {
      const ruleId = zodParse(UuidSchema, body.rule_id);
      const reqDto = zodParse(ToggleWatchdogRuleRequestSchema, body);
      const existing = await findOneByVwId(srv.entities.WatchdogRule, ruleId, session.org_id);
      if (!existing) {
        throw new VeriWasteError('VW_NOT_FOUND', `WatchdogRule "${ruleId}" not found`);
      }
      const metric = resolveWatchdogMetric(existing.metric);
      if (
        !isWatchdogOwner(session, existing) ||
        !hasSiteAccess(session.role, session.site_ids, String(existing.site_id ?? '')) ||
        !canAccessWatchdogMetric(session.role, metric)
      ) {
        throw new VeriWasteError('VW_FORBIDDEN', `No permission to modify WatchdogRule "${ruleId}"`);
      }

      const siteId = String(existing.site_id ?? '');
      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
      }
      const siteDto = mapSiteDto(siteRow);
      const siteMap = new Map<string, Site>([[siteDto.id, siteDto]]);

      const currentVer = toNum(existing.expected_version, 1);
      const expectedVer = reqDto.expected_version ?? currentVer;
      let updatedRow = await conditionalUpdateVersioned(
        srv.entities.WatchdogRule,
        String(existing.id),
        expectedVer,
        { status: reqDto.status }
      );

      let alertRow: (Record<string, unknown> & { id: string }) | null = null;
      if (reqDto.status === 'active') {
        const evaluated = await evaluateAndPersistWatchdogRuleNow(base44, updatedRow, siteDto);
        updatedRow = evaluated.ruleRow;
        alertRow = evaluated.alertRow;
      }

      const ruleDto = mapWatchdogRuleDto(updatedRow, siteMap);
      const ruleNameById = new Map([[ruleDto.id, ruleDto.name]]);
      const alertDto = alertRow ? mapWatchdogAlertDto(alertRow, siteMap, ruleNameById) : null;

      await emitTraceSpan(base44, {
        orgId: session.org_id,
        siteId,
        traceId: traceId ?? newUuid(),
        runId: ruleId,
        actorRole: session.role,
        agentName: 'WatchdogEngine',
        toolName: 'toggle_watchdog_rule',
        decision: 'PASS',
        reasonCode: reqDto.status === 'paused' ? 'WATCHDOG_PAUSED' : 'WATCHDOG_REACTIVATED',
        metadata: { rule_id: ruleId, status: reqDto.status },
      });

      return toJson({ rule: ruleDto, alert: alertDto });
    }

    if (action === 'acknowledge_watchdog_alert') {
      const alertId = zodParse(UuidSchema, body.alert_id);
      const reqDto = zodParse(AcknowledgeWatchdogAlertRequestSchema, body);
      const existing = await findOneByVwId(srv.entities.WatchdogAlert, alertId, session.org_id);
      if (!existing) {
        throw new VeriWasteError('VW_NOT_FOUND', `WatchdogAlert "${alertId}" not found`);
      }
      const metric = resolveWatchdogMetric(existing.metric);
      if (
        !isWatchdogOwner(session, existing) ||
        !hasSiteAccess(session.role, session.site_ids, String(existing.site_id ?? '')) ||
        !canAccessWatchdogMetric(session.role, metric)
      ) {
        throw new VeriWasteError('VW_FORBIDDEN', `No permission to acknowledge WatchdogAlert "${alertId}"`);
      }
      const siteId = String(existing.site_id ?? '');
      const ruleId = String(existing.rule_id ?? '');
      const [siteRow, ruleRow] = await Promise.all([
        findOneByVwId(srv.entities.Site, siteId, session.org_id),
        findOneByVwId(srv.entities.WatchdogRule, ruleId, session.org_id),
      ]);
      const siteMap = new Map<string, Site>();
      if (siteRow) {
        const dto = mapSiteDto(siteRow);
        siteMap.set(dto.id, dto);
      }
      const ruleNameById = new Map<string, string>();
      if (ruleRow) {
        ruleNameById.set(toDtoId(ruleRow), String(ruleRow.name ?? 'Watchdog Rule'));
      }

      const expectedVer = reqDto.expected_version ?? toNum(existing.expected_version, 1);
      const updated = await conditionalUpdateVersioned(
        srv.entities.WatchdogAlert,
        String(existing.id),
        expectedVer,
        {
          status: 'acknowledged',
          acknowledged_at: nowIso(),
          acknowledged_by_user_id: session.user_id,
        }
      );

      return toJson({
        alert: mapWatchdogAlertDto(updated, siteMap, ruleNameById),
      });
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
