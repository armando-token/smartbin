import {
  canCaptureEvidence,
  canViewFinancials,
  hasSiteAccess,
  type AuditListItem,
  type AuthMeResponse,
  type Site,
} from '@veriwaste/contracts';
import {
  detectUnsupportedAutomationRequest,
  parseWatchdogUtterance,
  type WatchdogClarificationContext,
} from '@veriwaste/domain';
import type {
  AssistantActionProposal,
  ProposeAssistantActionResponse,
  SupportTicketCategory,
  SupportTicketPriority,
  SupportTicketSource,
  WatchdogPendingClarification,
} from '../types/supportTickets';
import { createClientUuid } from '../utils/format';
import { normalizeAssistantText } from './destinations';

export function classifyVoiceConfirmationResponse(
  rawText: string
): 'confirm' | 'cancel' | 'none' {
  if (rawText.includes('?') || rawText.includes('¿')) return 'none';
  const clean = normalizeAssistantText(rawText)
    .replace(/[!.,;:]+$/g, '')
    .trim();
  if (!clean) return 'none';
  if (clean.split(/\s+/).length > 10) {
    return 'none';
  }

  // Reject/cancel phrases (evaluated before confirm so "no lo hagas" / "no lo crees" cancels cleanly)
  if (
    /^(?:no|nope|nah|cancel|cancel it|stop|wait|hold on|never mind|nevermind|dont|do not|abort|cancela|cancelar|no lo hagas|no lo crees|no lo envies|no gracias|detente|espera|olvidalo)(?:\s+(?:please|por favor|todavia|yet))?$/.test(
      clean
    )
  ) {
    return 'cancel';
  }

  if (/\b(?:no|not|dont|never|cancel|cancela|espera|wait|stop|detente)\b/.test(clean)) {
    return 'none';
  }

  // Exact/short affirmative phrases
  if (
    /^(?:yes|yeah|yep|yup|ok|okay|sure|of course|si|claro|bueno|vale|perfecto|listo|de acuerdo)?\s*(?:please|por favor|confirm|confirmed|do it|go ahead|go ahead and create it|create it|activate it|enable it|submit|submit it|send it|save it|proceed|sounds good|confirmo|confirma|confirmar|adelante|hazlo|crealo|activalo|ponlo|guardalo|envialo|enviar|dale)$|^(?:yes|yeah|yep|yup|confirm|confirmed|ok|okay|si|claro|dale|adelante|confirmo|hazlo|crealo|activalo|de acuerdo)$/.test(
      clean
    )
  ) {
    return 'confirm';
  }

  // Compound confirmation cues like "si por favor crealo ahora" or "yes please activate it now"
  const hasConfirmVerb =
    /\b(?:confirm|confirmed|create it|activate it|enable it|do it|go ahead|submit|proceed|confirmo|confirma|confirmar|hazlo|crealo|activalo|ponlo|guardalo|envialo|adelante|dale)\b/.test(
      clean
    );
  if (hasConfirmVerb) {
    return 'confirm';
  }

  return 'none';
}

export function extractAuthorizedSiteFromUtterance(
  rawText: string,
  sites: readonly Site[],
  session: AuthMeResponse
): Site | null {
  const nq = normalizeAssistantText(rawText);
  if (!nq) return null;
  const accessibleSites = sites.filter((s) =>
    hasSiteAccess(session.role, session.site_ids, s.id)
  );
  return (
    accessibleSites.find((s) => {
      const nm = normalizeAssistantText(s.name);
      return nm.length > 3 && nq.includes(nm);
    }) ?? null
  );
}

export type QuickActionKind =
  | 'discrepancy_watchdog'
  | 'weight_watchdog'
  | 'support_ticket'
  | 'corrective_action';

export interface HistoryTurnRef {
  role: 'user' | 'assistant';
  text: string;
}

export function isCardFollowUpOrRetryRequest(rawText: string): boolean {
  const nq = normalizeAssistantText(rawText)
    .replace(/[!.,;:?]+$/g, '')
    .trim();
  if (!nq) return false;
  if (
    /\b(?:create|make|generate|regenerate|show|open|give me|prepare|build|send|crea|crear|haz|hazme|genera|regenera|muestra|prepara|dame)\s+(?:a|an|the|another|that|this|una|la|otra|esa)?\s*(?:confirmation\s+|action\s+)?(?:card|cards|tarjeta|tarjetas)\b/.test(
      nq
    )
  ) {
    return true;
  }
  if (
    /^(?:try again|do it again|regenerate|regenerate it|set it up|create it|make it|do that|set that up|crealo|intenta de nuevo|intentalo de nuevo|hazlo de nuevo|generalo|regeneralo|yes create the card|si crea la tarjeta)$/.test(
      nq
    )
  ) {
    return true;
  }
  return false;
}

export function assistantClaimedCardReady(assistantText: string): boolean {
  if (!assistantText || !assistantText.trim()) return false;
  const norm = normalizeAssistantText(assistantText);
  return /(confirmation card|tarjeta de confirmacion|confirm execute|prepared.*card|card will appear|card is.*screen|regenerat.*card|trying again.*card|tap confirm|toca confirm|accept the card|you have to accept|quieres que cree la tarjeta|listo.*tarjeta)/.test(
    norm
  );
}

export function resolveActionUtteranceFromHistory(
  utterance: string,
  recentHistory?: readonly HistoryTurnRef[]
): string {
  if (!recentHistory || recentHistory.length === 0) {
    return utterance;
  }
  if (
    !isCardFollowUpOrRetryRequest(utterance) &&
    !/\b(that|this|it|them|eso|esa|esto)\b/i.test(normalizeAssistantText(utterance))
  ) {
    return utterance;
  }

  const turns = recentHistory.slice(-8).reverse();
  const isContextRelevant = (text: string): boolean => {
    const nt = normalizeAssistantText(text);
    if (!nt) return false;
    if (isCardFollowUpOrRetryRequest(text)) return false;
    if (nt.includes('ask me anything about waste auditing') || nt.includes('preguntame cualquier duda sobre residuos')) {
      return false;
    }
    return (
      /\b(discrepanc|overcharg|billing|invoice|factura|weight|peso|kilo|watchdog|vigila|ticket|soporte|support|central|rectif|corrective|contaminat|prohibit|accion correctiva)/.test(
        nt
      ) || /\b(?:kg|kgs|lb|lbs)\b/.test(nt)
    );
  };

  // Prefer user's prior domain utterance first, then assistant turn (put current imperative first)
  const matchedUser = turns.find((t) => t.role === 'user' && isContextRelevant(t.text));
  if (matchedUser) {
    return `${utterance} — ${matchedUser.text}`.trim();
  }
  const matchedAssistant = turns.find((t) => t.role === 'assistant' && isContextRelevant(t.text));
  if (matchedAssistant) {
    return `${utterance} — ${matchedAssistant.text}`.trim();
  }
  return utterance;
}

export function looksLikeActionRequest(
  rawText: string,
  pendingClarification?: WatchdogPendingClarification | null,
  recentHistory?: readonly HistoryTurnRef[]
): boolean {
  if (pendingClarification) {
    return normalizeAssistantText(rawText).length > 0;
  }
  const nq = normalizeAssistantText(rawText);
  if (!nq) return false;

  // Keep direct financial dispute approvals manual / read-only unless ticket/rectification explicitly requested
  const isDirectDisputeApproval =
    /\b(aprueba|approve|autoriza|authorize)\b/.test(nq) &&
    /\b(disputa|dispute)\b/.test(nq) &&
    !/\b(ticket|soporte|support|central|rectif|rectificacion|reclamo|correccion)\b/.test(nq);
  if (isDirectDisputeApproval) {
    return false;
  }

  // Catch unsupported outbound messaging or arbitrary scheduling early so backend/local returns honest refusal
  if (detectUnsupportedAutomationRequest(rawText).unsupported) {
    return false;
  }

  if (isCardFollowUpOrRetryRequest(rawText)) {
    return true;
  }

  // Check Weight & Discrepancy Watchdog setup intents (ES + EN)
  const effectiveText = resolveActionUtteranceFromHistory(rawText, recentHistory);
  const parsedWatchdog = parseWatchdogUtterance(effectiveText, [], '');
  if (parsedWatchdog.matched) {
    return true;
  }

  // Pure navigation imperatives or info queries should not trigger write proposals
  if (
    /^(open|abre|go to|ve a|ir a|show|muestra)\b/.test(nq) &&
    !/\b(ticket|rectif|corrective|accion correctiva|watchdog|vigilancia|alert|alerta)\b/.test(nq)
  ) {
    return false;
  }
  if (
    /^(what|where|why|how|who|when|which|que|donde|como|cual|cuando|quien)\b/.test(nq) &&
    !/\b(create|open|submit|send|file|raise|assign|reply|respond|resolve|close|crea|abre|envia|manda|asigna|responde|resuelve|cierra)\b/.test(
      nq
    )
  ) {
    return false;
  }

  const effectiveNorm = normalizeAssistantText(effectiveText);
  const wantsTicketCreate =
    /\b(ticket|support|rectif|rectification|complaint|escalate|central|soporte|reclamo|correccion|queja)\b/.test(
      effectiveNorm
    ) &&
    /\b(open|create|submit|send|file|raise|make|request|need|want|start|ask|prepare|card|abre|crea|envia|manda|genera|levanta|solicita|pide|quiero|haz|hazme|tarjeta)\b/.test(
      effectiveNorm
    );

  const wantsTicketReplyOrStatus =
    /\bvw tkt \d+\b/.test(effectiveNorm) &&
    /\b(reply|respond|comment|note|follow|resolve|close|reopen|review|waiting|responde|contesta|nota|seguimiento|resuelve|cierra|reabre)\b/.test(
      effectiveNorm
    );

  const wantsCorrectiveAction =
    /\b(corrective action|accion correctiva)\b/.test(effectiveNorm) &&
    /\b(create|open|assign|log|make|add|card|crea|abre|asigna|registra|tarjeta)\b/.test(
      effectiveNorm
    );

  return wantsTicketCreate || wantsTicketReplyOrStatus || wantsCorrectiveAction;
}

function getTodayCivilDateForTimezone(timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function buildLocalActionProposal(
  utterance: string,
  ctx: {
    session: AuthMeResponse;
    sites: readonly Site[];
    audits: readonly AuditListItem[];
    selectedSiteId: string;
    selectedAuditId: string | null;
    source?: SupportTicketSource;
    pendingClarification?: WatchdogPendingClarification | null;
    recentHistory?: readonly HistoryTurnRef[];
  }
): ProposeAssistantActionResponse {
  if (!looksLikeActionRequest(utterance, ctx.pendingClarification, ctx.recentHistory)) {
    return { has_action: false, proposal: null };
  }

  const effectiveUtterance = ctx.pendingClarification
    ? utterance
    : resolveActionUtteranceFromHistory(utterance, ctx.recentHistory);

  const { session, sites, audits, selectedSiteId, selectedAuditId } = ctx;
  const source: SupportTicketSource = ctx.source ?? 'ask_chat';
  const nq = normalizeAssistantText(effectiveUtterance);
  const allowFin = canViewFinancials(session.role);
  const allowCapture = canCaptureEvidence(session.role);

  const accessibleSites = sites.filter((s) =>
    hasSiteAccess(session.role, session.site_ids, s.id)
  );

  // Watchdog proposal path (handles weight & discrepancy watchdogs, missing field clarification, and foreign site denial)
  const clarificationCtx: WatchdogClarificationContext | null = ctx.pendingClarification
    ? {
        missing_field: ctx.pendingClarification.missing_field,
        partial_site_id: ctx.pendingClarification.partial_site_id ?? null,
        partial_threshold_kg: ctx.pendingClarification.partial_threshold_kg ?? null,
        partial_metric: ctx.pendingClarification.partial_metric ?? null,
        partial_threshold_minor: ctx.pendingClarification.partial_threshold_minor ?? null,
      }
    : null;
  const parsedWatchdog = parseWatchdogUtterance(effectiveUtterance, accessibleSites, selectedSiteId, {
    allOrgSites: sites,
    pendingClarification: clarificationCtx,
  });

  if (parsedWatchdog.matched) {
    const wdMetric = parsedWatchdog.metric ?? 'daily_measured_weight_kg';
    if (wdMetric === 'invoice_discrepancy' && !allowFin) {
      return {
        has_action: false,
        proposal: null,
        denied_reason: `Role "${session.role}" cannot configure financial invoice discrepancy watchdogs.`,
      };
    }
    if (parsedWatchdog.denied_reason) {
      return {
        has_action: false,
        proposal: null,
        denied_reason: parsedWatchdog.denied_reason,
      };
    }
    if (parsedWatchdog.missing_field) {
      return {
        has_action: false,
        proposal: null,
        needs_clarification: true,
        missing_field: parsedWatchdog.missing_field,
        clarification_prompt: parsedWatchdog.clarification_prompt,
        partial_watchdog: {
          site_id: parsedWatchdog.site_id ?? undefined,
          site_name: parsedWatchdog.site_name ?? undefined,
          threshold_kg: parsedWatchdog.threshold_kg ?? undefined,
          metric: wdMetric,
          threshold_minor: parsedWatchdog.threshold_minor ?? undefined,
        },
      };
    }
    if (parsedWatchdog.site_id && wdMetric === 'invoice_discrepancy') {
      const target = accessibleSites.find((s) => s.id === parsedWatchdog.site_id);
      if (target) {
        const civilDate = getTodayCivilDateForTimezone(target.timezone ?? 'America/Los_Angeles');
        const thresholdMinor = Math.max(0, Math.round(parsedWatchdog.threshold_minor ?? 0));
        const thresholdLabel =
          thresholdMinor > 0 ? `> $${(thresholdMinor / 100).toFixed(2)}` : 'Any > $0.00';
        const title = `Invoice Discrepancy Watchdog · ${target.name} (${thresholdLabel})`;
        return {
          has_action: true,
          proposal: {
            proposal_id: createClientUuid(),
            action_type: 'create_watchdog_rule',
            requires_confirmation: true,
            title,
            summary: `Monitor ${target.name} invoices daily and on every audit update; alert if an open discrepancy exceeds $${(
              thresholdMinor / 100
            ).toFixed(2)}.`,
            site_id: target.id,
            site_name: target.name,
            threshold_kg: 0,
            threshold_minor: thresholdMinor,
            metric: 'invoice_discrepancy',
            civil_date: civilDate,
            condition_label: `Open invoice discrepancy ${thresholdLabel} (real-time + daily check)`,
            source,
            payload: {
              site_id: target.id,
              metric: 'invoice_discrepancy',
              threshold_kg: 0,
              threshold_minor: thresholdMinor,
              name: title,
              source,
            },
          },
        };
      }
    }
    if (parsedWatchdog.site_id && parsedWatchdog.threshold_kg) {
      const target = accessibleSites.find((s) => s.id === parsedWatchdog.site_id);
      if (target) {
        const civilDate = getTodayCivilDateForTimezone(target.timezone ?? 'America/Los_Angeles');
        const title = `Daily Weight Watchdog · ${target.name} (> ${parsedWatchdog.threshold_kg} kg)`;
        return {
          has_action: true,
          proposal: {
            proposal_id: createClientUuid(),
            action_type: 'create_watchdog_rule',
            requires_confirmation: true,
            title,
            summary: `Watch ${target.name} daily measured waste and alert if total exceeds ${parsedWatchdog.threshold_kg} kg on ${civilDate}.`,
            site_id: target.id,
            site_name: target.name,
            threshold_kg: parsedWatchdog.threshold_kg,
            metric: 'daily_measured_weight_kg',
            civil_date: civilDate,
            condition_label: `Daily measured weight > ${parsedWatchdog.threshold_kg} kg`,
            source,
            payload: {
              site_id: target.id,
              metric: 'daily_measured_weight_kg',
              threshold_kg: parsedWatchdog.threshold_kg,
              name: title,
              source,
            },
          },
        };
      }
    }
  }
  const targetSite =
    accessibleSites.find((s) => {
      const nm = normalizeAssistantText(s.name);
      return nm.length > 3 && nq.includes(nm);
    }) ??
    accessibleSites.find((s) => s.id === selectedSiteId) ??
    accessibleSites[0] ??
    null;

  if (!targetSite) {
    return { has_action: false, proposal: null };
  }

  const wantsTicketFollowUp =
    /\b(ticket|support|rectif|rectification|complaint|escalate|central|soporte|reclamo|correccion|queja)\b/.test(
      nq
    );
  const wantsCorrectiveFollowUp =
    (/\b(corrective action|accion correctiva)\b/.test(nq) ||
      (isCardFollowUpOrRetryRequest(utterance) &&
        /\b(contaminat|prohibit|prohibido|contaminacion)/.test(nq))) &&
    !/\bticket\b/.test(nq);

  if (!wantsTicketFollowUp && !wantsCorrectiveFollowUp && isCardFollowUpOrRetryRequest(utterance)) {
    return {
      has_action: false,
      proposal: null,
      needs_action_picker: true,
    };
  }

  if (wantsCorrectiveFollowUp) {
    if (!allowCapture && session.role !== 'admin_smartwaste') {
      return {
        has_action: false,
        proposal: null,
        denied_reason: `Role "${session.role}" cannot assign FieldScan corrective actions.`,
      };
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
    return {
      has_action: true,
      proposal: {
        proposal_id: createClientUuid(),
        action_type: 'create_corrective_action',
        requires_confirmation: true,
        title: `Corrective Action · ${targetSite.name}`,
        summary: `Assign ${stream} corrective action at ${targetSite.name}.`,
        site_id: targetSite.id,
        site_name: targetSite.name,
        source,
        payload: {
          site_id: targetSite.id,
          shift: 'AM',
          stream,
          issue_type: 'contamination',
          material_code: materialCode,
          assigned_to: 'Dock Lead',
          instruction: `Corrective inspection requested via Assistant: "${utterance.slice(0, 220)}"`,
          due_date: dueDate,
        },
      },
    };
  }

  const matchedAudit = allowFin
    ? audits.find((a) => {
        if (!hasSiteAccess(session.role, session.site_ids, a.site_id)) return false;
        const inv = normalizeAssistantText(a.invoice_number ?? '');
        return Boolean(inv) && nq.includes(inv);
      }) ??
      audits.find(
        (a) =>
          a.id === selectedAuditId && hasSiteAccess(session.role, session.site_ids, a.site_id)
      ) ??
      null
    : null;

  const category: SupportTicketCategory = /\bcontract|claus/i.test(nq)
    ? 'contract_review'
    : /\brsco|sb1383|sb253|compliance|diversion|weight/i.test(nq)
      ? 'compliance_rsco'
      : /\bservice|pickup|miss|bin|contamin/i.test(nq)
        ? 'service_issue'
        : /\brectif|correct|ajuste|ajust/i.test(nq)
          ? 'rectification'
          : allowFin
            ? 'billing_dispute'
            : 'service_issue';

  if (!allowFin && (category === 'billing_dispute' || category === 'contract_review')) {
    return {
      has_action: false,
      proposal: null,
      denied_reason: `Role "${session.role}" cannot open financial billing or contract tickets.`,
    };
  }

  const priority: SupportTicketPriority = /\burgent|asap|immediate|urgente/i.test(nq)
    ? 'urgent'
    : /\bhigh|priority|alta/i.test(nq)
      ? 'high'
      : 'normal';

  const invNum = matchedAudit?.invoice_number ?? null;
  const title = invNum
    ? `Billing Rectification Request · ${invNum}`
    : `Central Operations Ticket · ${targetSite.name}`;
  const description = invNum
    ? `Support and rectification request for invoice ${invNum} at ${targetSite.name}. User request: "${utterance.slice(
        0,
        400
      )}"`
    : `Support request for ${targetSite.name}. User request: "${utterance.slice(0, 400)}"`;

  return {
    has_action: true,
    proposal: {
      proposal_id: createClientUuid(),
      action_type: 'create_support_ticket',
      requires_confirmation: true,
      title,
      summary: invNum
        ? `Open ${priority} ticket for ${targetSite.name} linked to ${invNum}.`
        : `Open ${priority} Central Operations ticket for ${targetSite.name}.`,
      site_id: targetSite.id,
      site_name: targetSite.name,
      audit_id: matchedAudit?.id ?? null,
      invoice_number: invNum,
      category,
      priority,
      description,
      source,
      payload: {
        site_id: targetSite.id,
        title,
        description,
        category,
        priority,
        ...(matchedAudit?.id ? { audit_id: matchedAudit.id } : {}),
        source,
      },
    },
  };
}

export function buildQuickProposalForType(
  kind: QuickActionKind,
  ctx: {
    session: AuthMeResponse;
    sites: readonly Site[];
    audits: readonly AuditListItem[];
    selectedSiteId: string;
    selectedAuditId: string | null;
    source?: SupportTicketSource;
    thresholdKg?: number;
    thresholdMinor?: number;
  }
): ProposeAssistantActionResponse {
  const { session, sites, audits, selectedSiteId, selectedAuditId } = ctx;
  const source: SupportTicketSource = ctx.source ?? 'voice_live';
  const allowFin = canViewFinancials(session.role);
  const allowCapture = canCaptureEvidence(session.role);
  const accessibleSites = sites.filter((s) => hasSiteAccess(session.role, session.site_ids, s.id));
  const targetSite =
    accessibleSites.find((s) => s.id === selectedSiteId) ?? accessibleSites[0] ?? null;
  if (!targetSite) {
    return {
      has_action: false,
      proposal: null,
      denied_reason: 'No authorized site is available for this account.',
    };
  }
  const civilDate = getTodayCivilDateForTimezone(targetSite.timezone ?? 'America/Los_Angeles');

  if (kind === 'discrepancy_watchdog') {
    if (!allowFin) {
      return {
        has_action: false,
        proposal: null,
        denied_reason: `Role "${session.role}" cannot configure financial invoice discrepancy watchdogs.`,
      };
    }
    const thresholdMinor = Math.max(0, Math.round(ctx.thresholdMinor ?? 0));
    const thresholdLabel =
      thresholdMinor > 0 ? `> $${(thresholdMinor / 100).toFixed(2)}` : 'Any > $0.00';
    const title = `Invoice Discrepancy Watchdog · ${targetSite.name} (${thresholdLabel})`;
    return {
      has_action: true,
      proposal: {
        proposal_id: createClientUuid(),
        action_type: 'create_watchdog_rule',
        requires_confirmation: true,
        title,
        summary: `Monitor ${targetSite.name} invoices daily and on every audit update; alert if an open discrepancy exceeds $${(
          thresholdMinor / 100
        ).toFixed(2)}.`,
        site_id: targetSite.id,
        site_name: targetSite.name,
        threshold_kg: 0,
        threshold_minor: thresholdMinor,
        metric: 'invoice_discrepancy',
        civil_date: civilDate,
        condition_label: `Open invoice discrepancy ${thresholdLabel} (real-time + daily check)`,
        source,
        payload: {
          site_id: targetSite.id,
          metric: 'invoice_discrepancy',
          threshold_kg: 0,
          threshold_minor: thresholdMinor,
          name: title,
          source,
        },
      },
    };
  }

  if (kind === 'weight_watchdog') {
    const kg = typeof ctx.thresholdKg === 'number' && ctx.thresholdKg > 0 ? ctx.thresholdKg : 200;
    const title = `Daily Weight Watchdog · ${targetSite.name} (> ${kg} kg)`;
    return {
      has_action: true,
      proposal: {
        proposal_id: createClientUuid(),
        action_type: 'create_watchdog_rule',
        requires_confirmation: true,
        title,
        summary: `Watch ${targetSite.name} daily measured waste and alert if total exceeds ${kg} kg on ${civilDate}.`,
        site_id: targetSite.id,
        site_name: targetSite.name,
        threshold_kg: kg,
        metric: 'daily_measured_weight_kg',
        civil_date: civilDate,
        condition_label: `Daily measured weight > ${kg} kg`,
        source,
        payload: {
          site_id: targetSite.id,
          metric: 'daily_measured_weight_kg',
          threshold_kg: kg,
          name: title,
          source,
        },
      },
    };
  }

  if (kind === 'corrective_action') {
    if (!allowCapture && session.role !== 'admin_smartwaste') {
      return {
        has_action: false,
        proposal: null,
        denied_reason: `Role "${session.role}" cannot assign FieldScan corrective actions.`,
      };
    }
    const dueDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    return {
      has_action: true,
      proposal: {
        proposal_id: createClientUuid(),
        action_type: 'create_corrective_action',
        requires_confirmation: true,
        title: `Corrective Action · ${targetSite.name}`,
        summary: `Assign trash corrective inspection at ${targetSite.name}.`,
        site_id: targetSite.id,
        site_name: targetSite.name,
        source,
        payload: {
          site_id: targetSite.id,
          shift: 'AM',
          stream: 'trash',
          issue_type: 'contamination',
          material_code: 'MSW',
          assigned_to: 'Dock Lead',
          instruction: `Corrective inspection requested via Assistant for ${targetSite.name}.`,
          due_date: dueDate,
        },
      },
    };
  }

  const matchedAudit = allowFin
    ? audits.find(
        (a) =>
          a.id === selectedAuditId && hasSiteAccess(session.role, session.site_ids, a.site_id)
      ) ??
      audits.find(
        (a) => a.site_id === targetSite.id && hasSiteAccess(session.role, session.site_ids, a.site_id)
      ) ??
      null
    : null;
  const invNum = matchedAudit?.invoice_number ?? null;
  const category: SupportTicketCategory = allowFin ? 'billing_dispute' : 'service_issue';
  const title = invNum
    ? `Billing Rectification Request · ${invNum}`
    : `Central Operations Ticket · ${targetSite.name}`;
  const description = invNum
    ? `Support and rectification request for invoice ${invNum} at ${targetSite.name}.`
    : `Support and service request for ${targetSite.name}.`;

  return {
    has_action: true,
    proposal: {
      proposal_id: createClientUuid(),
      action_type: 'create_support_ticket',
      requires_confirmation: true,
      title,
      summary: invNum
        ? `Open normal ticket for ${targetSite.name} linked to ${invNum}.`
        : `Open normal Central Operations ticket for ${targetSite.name}.`,
      site_id: targetSite.id,
      site_name: targetSite.name,
      audit_id: matchedAudit?.id ?? null,
      invoice_number: invNum,
      category,
      priority: 'normal',
      description,
      source,
      payload: {
        site_id: targetSite.id,
        title,
        description,
        category,
        priority: 'normal',
        ...(matchedAudit?.id ? { audit_id: matchedAudit.id } : {}),
        source,
      },
    },
  };
}
