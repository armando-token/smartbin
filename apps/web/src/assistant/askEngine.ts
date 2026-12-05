import {
  canViewFinancials,
  canViewTraces,
  hasSiteAccess,
  type AuditDetailResponse,
  type AuditListItem,
  type AuditOperationalView,
  type AuthMeResponse,
  type DisputeAction,
  type Site,
} from '@veriwaste/contracts';
import {
  apiClient,
  ApiClientError,
  type AskLlmResult,
  type AskSpeechResult,
  type AssistantActionProposal,
  type MailboxMessageDto,
  type ProposeAssistantActionResponse,
  type WatchdogPendingClarification,
} from '../api/client';
import { detectUnsupportedAutomationRequest } from '@veriwaste/domain';
import type { Locale } from '../i18n/translations';
import { formatUsdMinor } from '../utils/format';
import { buildLocalActionProposal, looksLikeActionRequest } from './askActionHelpers';
import {
  ASSISTANT_DESTINATIONS,
  getDestinationById,
  normalizeAssistantText,
  type AssistantDestination,
  type AssistantDestinationId,
  type AssistantOpenParams,
} from './destinations';

export type DisputeDeliveryStateCode =
  | 'saved'
  | 'queued'
  | 'sent_sandbox'
  | 'sent_unacknowledged'
  | 'acknowledged'
  | 'credited'
  | 'denied'
  | 'withdrawn';

export interface ClassifiedDisputeState {
  disputeId: string;
  code: DisputeDeliveryStateCode;
  labelEs: string;
  labelEn: string;
  detailEs: string;
  detailEn: string;
  hasCentralReceipt: boolean;
  claimedMinor: number;
  creditedMinor: number;
  surplusMinor: number;
  externalRef: string | null;
}

export interface AskActionItem {
  id: string;
  label: string;
  kind: 'navigate' | 'select_case' | 'ask_followup';
  destinationId?: AssistantDestinationId;
  params?: AssistantOpenParams;
  auditId?: string;
  followupQuery?: string;
}

export interface AskCaseSummary {
  auditId: string;
  invoiceLabel: string;
  vendorName: string;
  findingsText: string;
  disputeStates: ClassifiedDisputeState[];
  creditText?: string;
  redacted: boolean;
}

export type AskReplyIntent =
  | 'open_destination'
  | 'where_to_do'
  | 'case_status'
  | 'disambiguate_case'
  | 'disambiguate_destination'
  | 'permission_denied'
  | 'read_only_refusal'
  | 'action_proposal'
  | 'live_ai'
  | 'fallback';

export interface AskAssistantReply {
  intent: AskReplyIntent;
  text: string;
  pathLabel?: string;
  source?: string;
  caseSummary?: AskCaseSummary;
  pendingAction?: AssistantActionProposal;
  actionPicker?: boolean;
  needsClarification?: WatchdogPendingClarification | null;
  clearClarification?: boolean;
  autoNavigate?: {
    destinationId: AssistantDestinationId;
    params?: AssistantOpenParams;
  };
  actions: AskActionItem[];
}

export interface AskDataClient {
  listAudits: () => Promise<AuditListItem[]>;
  getAuditDetail: (auditId: string) => Promise<AuditDetailResponse | AuditOperationalView>;
  listMailbox?: (disputeId?: string) => Promise<MailboxMessageDto[]>;
  invokeLlm?: (prompt: string) => Promise<string | AskLlmResult | null>;
  synthesizeSpeech?: (text: string, locale: Locale) => Promise<AskSpeechResult | null>;
  proposeAction?: (payload: {
    utterance: string;
    selected_site_id?: string;
    selected_audit_id?: string | null;
    source?: 'ask_chat' | 'voice_live';
    pending_clarification?: WatchdogPendingClarification | null;
    recent_history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  }) => Promise<ProposeAssistantActionResponse>;
}

export interface AskHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AskEngineContext {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  audits: AuditListItem[];
  selectedSiteId: string;
  selectedAuditId: string | null;
  pendingClarification?: WatchdogPendingClarification | null;
  history?: readonly AskHistoryTurn[];
  dataClient?: AskDataClient;
}

const DEFAULT_DATA_CLIENT: AskDataClient = {
  listAudits: () => apiClient.listAudits(),
  getAuditDetail: (id) => apiClient.getAuditDetail(id),
  listMailbox: () => apiClient.listMailbox(),
  invokeLlm: (prompt) => apiClient.invokeAskLlm(prompt, { locale: 'en' }),
  synthesizeSpeech: (text, locale) => apiClient.synthesizeAskSpeech(text, locale),
  proposeAction: (payload) => apiClient.proposeAssistantAction(payload),
};

function isOperationalDetail(
  detail: AuditDetailResponse | AuditOperationalView
): detail is AuditOperationalView {
  return 'financials_redacted' in detail && detail.financials_redacted === true;
}

function hasCentralAckProvenance(
  dispute: DisputeAction,
  matchedMailbox?: MailboxMessageDto
): boolean {
  if (dispute.status === 'acknowledged') {
    return true;
  }
  const ref = (dispute.external_ref ?? '').trim();
  const isSandboxChannel =
    dispute.recipient_channel === 'local_mailbox' ||
    dispute.recipient_channel === 'voice_sim' ||
    ref.toLowerCase().startsWith('sandbox:') ||
    Boolean(matchedMailbox?.channel_mode.toLowerCase().includes('sandbox'));

  // Only affirm central receipt when explicitly confirmed outside sandbox simulation
  return (
    !isSandboxChannel &&
    ref.length > 0 &&
    (ref.toLowerCase().startsWith('ack:') || ref.toLowerCase().startsWith('central:'))
  );
}

/**
 * Classifies a dispute into the 5 explicit delivery/settlement states:
 * saved, queued, sent_sandbox (vs sent_unacknowledged), acknowledged, credited (+ denied/withdrawn).
 * Only returns `hasCentralReceipt: true` when explicit central acknowledgment exists.
 */
export function classifyDisputeDeliveryState(
  dispute: DisputeAction,
  mailboxMessages: readonly MailboxMessageDto[] = []
): ClassifiedDisputeState {
  const matchedMailbox = mailboxMessages.find((m) => m.dispute_id === dispute.id);
  const extRef = dispute.external_ref ?? matchedMailbox?.external_ref ?? null;
  const isSandbox =
    dispute.recipient_channel === 'local_mailbox' ||
    dispute.recipient_channel === 'voice_sim' ||
    Boolean(extRef && extRef.toLowerCase().startsWith('sandbox:')) ||
    Boolean(matchedMailbox?.channel_mode.toLowerCase().includes('sandbox'));

  if (dispute.status === 'credited_partial' || dispute.status === 'credited_full') {
    const balance = Math.max(0, dispute.claimed_minor - dispute.credited_minor);
    const hasAck = hasCentralAckProvenance(dispute, matchedMailbox);
    return {
      disputeId: dispute.id,
      code: 'credited',
      labelEs:
        dispute.status === 'credited_full' ? 'Crédito completo registrado' : 'Crédito parcial registrado',
      labelEn:
        dispute.status === 'credited_full' ? 'Full credit recorded' : 'Partial credit recorded',
      detailEs: `Abonado ${formatUsdMinor(dispute.credited_minor)} de ${formatUsdMinor(
        dispute.claimed_minor
      )} (saldo pendiente ${formatUsdMinor(balance)})${
        dispute.surplus_minor > 0 ? `, excedente ${formatUsdMinor(dispute.surplus_minor)}` : ''
      }.${hasAck ? ' Acuse de central confirmado.' : ' Sin acuse independiente de central.'}`,
      detailEn: `Credited ${formatUsdMinor(dispute.credited_minor)} of ${formatUsdMinor(
        dispute.claimed_minor
      )} (balance ${formatUsdMinor(balance)})${
        dispute.surplus_minor > 0 ? `, surplus ${formatUsdMinor(dispute.surplus_minor)}` : ''
      }.${hasAck ? ' Central acknowledgment confirmed.' : ' No standalone central receipt recorded.'}`,
      hasCentralReceipt: hasAck,
      claimedMinor: dispute.claimed_minor,
      creditedMinor: dispute.credited_minor,
      surplusMinor: dispute.surplus_minor,
      externalRef: extRef,
    };
  }

  if (dispute.status === 'acknowledged') {
    return {
      disputeId: dispute.id,
      code: 'acknowledged',
      labelEs: 'Recepción confirmada por la central',
      labelEn: 'Central receipt confirmed',
      detailEs: `La central confirmó recepción${extRef ? ` (acuse ${extRef})` : ''}.`,
      detailEn: `Central carrier confirmed receipt${extRef ? ` (receipt ${extRef})` : ''}.`,
      hasCentralReceipt: true,
      claimedMinor: dispute.claimed_minor,
      creditedMinor: dispute.credited_minor,
      surplusMinor: dispute.surplus_minor,
      externalRef: extRef,
    };
  }

  if (dispute.status === 'sent' || dispute.status === 'delivery_unknown') {
    if (isSandbox) {
      return {
        disputeId: dispute.id,
        code: 'sent_sandbox',
        labelEs: 'Enviado al sandbox (sin acuse de central)',
        labelEn: 'Sent to sandbox (no central receipt)',
        detailEs: `Despachado solo al buzón/canal de prueba (${dispute.recipient_channel})${
          extRef ? ` · ref ${extRef}` : ''
        }. No confirma recepción de la central.`,
        detailEn: `Dispatched to test sandbox channel (${dispute.recipient_channel})${
          extRef ? ` · ref ${extRef}` : ''
        }. Does not confirm central receipt.`,
        hasCentralReceipt: false,
        claimedMinor: dispute.claimed_minor,
        creditedMinor: dispute.credited_minor,
        surplusMinor: dispute.surplus_minor,
        externalRef: extRef,
      };
    }
    return {
      disputeId: dispute.id,
      code: 'sent_unacknowledged',
      labelEs:
        dispute.status === 'delivery_unknown'
          ? 'Entrega sin confirmar (sin acuse)'
          : 'Enviado sin acuse de la central',
      labelEn:
        dispute.status === 'delivery_unknown'
          ? 'Delivery unknown (no receipt)'
          : 'Sent without central receipt',
      detailEs: `Enviado vía ${dispute.recipient_channel}, pendiente de confirmación/acuse por parte de la central.`,
      detailEn: `Sent via ${dispute.recipient_channel}; awaiting acknowledgment from central carrier.`,
      hasCentralReceipt: false,
      claimedMinor: dispute.claimed_minor,
      creditedMinor: dispute.credited_minor,
      surplusMinor: dispute.surplus_minor,
      externalRef: extRef,
    };
  }

  if (dispute.status === 'queued') {
    return {
      disputeId: dispute.id,
      code: 'queued',
      labelEs: 'En cola de envío',
      labelEn: 'Queued for dispatch',
      detailEs: 'Aprobado y en cola del despachador (vw-worker-dispatch). Todavía no enviado ni con acuse.',
      detailEn: 'Approved and waiting in dispatch queue (vw-worker-dispatch). Not yet sent or acknowledged.',
      hasCentralReceipt: false,
      claimedMinor: dispute.claimed_minor,
      creditedMinor: dispute.credited_minor,
      surplusMinor: dispute.surplus_minor,
      externalRef: extRef,
    };
  }

  if (dispute.status === 'denied') {
    return {
      disputeId: dispute.id,
      code: 'denied',
      labelEs: 'Reclamo rechazado',
      labelEn: 'Claim denied',
      detailEs: dispute.denial_reason ? `Motivo: ${dispute.denial_reason}` : 'Rechazado por el proveedor.',
      detailEn: dispute.denial_reason ? `Reason: ${dispute.denial_reason}` : 'Denied by vendor.',
      hasCentralReceipt: false,
      claimedMinor: dispute.claimed_minor,
      creditedMinor: dispute.credited_minor,
      surplusMinor: dispute.surplus_minor,
      externalRef: extRef,
    };
  }

  if (dispute.status === 'withdrawn') {
    return {
      disputeId: dispute.id,
      code: 'withdrawn',
      labelEs: 'Reclamo retirado',
      labelEn: 'Claim withdrawn',
      detailEs: 'Reclamo cerrado sin envío activo.',
      detailEn: 'Claim withdrawn.',
      hasCentralReceipt: false,
      claimedMinor: dispute.claimed_minor,
      creditedMinor: dispute.credited_minor,
      surplusMinor: dispute.surplus_minor,
      externalRef: extRef,
    };
  }

  // draft / needs_evidence / ready / approved
  return {
    disputeId: dispute.id,
    code: 'saved',
    labelEs: `Guardado en VeriWaste (${dispute.status})`,
    labelEn: `Saved in VeriWaste (${dispute.status})`,
    detailEs: 'Borrador o reclamo guardado internamente; aún no está en cola ni enviado a la central.',
    detailEn: 'Saved internally; not yet queued or dispatched to central carrier.',
    hasCentralReceipt: false,
    claimedMinor: dispute.claimed_minor,
    creditedMinor: dispute.credited_minor,
    surplusMinor: dispute.surplus_minor,
    externalRef: extRef,
  };
}

function extractUuid(text: string): string | null {
  const m = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return m ? m[0] : null;
}

function isMutationCommand(nq: string): boolean {
  if (/^(donde|donde |como |como |que |cual |abre |abrir |ir a |llevame |muestra |ver |where |how |what |open |go to |show )/.test(nq)) {
    return false;
  }
  return /\b(aprueba|aprobar|envia|enviar|despacha|publica|publicar|borra|borrar|elimina|eliminar|registra un credito|crear disputa|deniega|cierra la accion|approve|send dispute|dispatch|publish contract|delete|record credit|deny dispute)\b/.test(
    nq
  );
}

function isOpenImperative(nq: string): boolean {
  return /^(abre|abrir|llevame a|ir a|entra a|ve a|open|go to|launch|navigate to)\b/.test(nq);
}

function isWhereQuestion(nq: string): boolean {
  return /\b(donde|en que parte|en que seccion|ruta|como llego|como entro|where|which screen|how do i find|how to get to)\b/.test(
    nq
  );
}

function isCaseQuery(nq: string, raw: string): boolean {
  // Always treat explicit invoice codes (VW-..., INV-...) or UUIDs as case lookup
  if (/\b(?:vw|inv|wt|dep)-[a-z0-9-]+\b/i.test(raw) || extractUuid(raw) !== null) {
    return true;
  }

  // Conceptual "what is / explain / how does X work?" questions should go to conversational AI,
  // unless they explicitly refer to "este caso" / "this case" / "esta factura".
  const isConceptualQuestion =
    /^(que es|que son|que significa|explica|explicame|como funciona|para que sirve|por que |cual es la diferencia|what is|what are|explain|how does)\b/.test(
      nq
    ) && !/\b(este caso|esta factura|caso actual|this case|current case|this invoice)\b/.test(nq);
  if (isConceptualQuestion) {
    return false;
  }

  return /\b(que paso|estado del caso|estado de la factura|con este caso|este caso|esta factura|caso actual|estado del reclamo|estado de la disputa|se envio el reclamo|llego el credito|tiene acuse|what happened|case status|invoice status|claim status|central receipt)\b/.test(
    nq
  );
}

function isShortDestinationShortcut(nq: string, scored: readonly ScoredDestination[]): boolean {
  if (scored.length === 0) return false;
  const wordCount = nq.split(' ').filter(Boolean).length;
  return wordCount <= 3 && scored[0]!.score >= 14;
}

interface ScoredDestination {
  dest: AssistantDestination;
  score: number;
  params: AssistantOpenParams;
}

function scoreDestinations(nq: string): ScoredDestination[] {
  const results: ScoredDestination[] = [];
  for (const dest of ASSISTANT_DESTINATIONS) {
    let score = 0;
    for (const phrase of dest.recognizedPhrases) {
      if (nq === phrase) {
        score += 100;
      } else if (nq.includes(phrase)) {
        score += phrase.includes(' ') ? 30 : 14;
      }
    }
    if (score > 0) {
      results.push({
        dest,
        score,
        params: dest.inferParams(nq),
      });
    }
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}

function matchAudits(
  audits: readonly AuditListItem[],
  rawQuery: string,
  nq: string,
  selectedAuditId: string | null
): AuditListItem[] {
  const uuid = extractUuid(rawQuery);
  if (uuid) {
    const byId = audits.filter((a) => a.id.toLowerCase() === uuid.toLowerCase());
    if (byId.length > 0) return byId;
  }

  // Invoice code pattern like VW-FIN-01, INV-2026-1184, INV-QUEUED-02
  const codeMatch = rawQuery.match(/\b(?:VW|INV)[A-Z0-9-]*-\d+\b/i);
  if (codeMatch) {
    const targetCode = codeMatch[0].toLowerCase();
    const exactCode = audits.filter(
      (a) => (a.invoice_number ?? '').toLowerCase() === targetCode
    );
    if (exactCode.length > 0) return exactCode;
    const partialCode = audits.filter((a) =>
      (a.invoice_number ?? '').toLowerCase().includes(targetCode)
    );
    if (partialCode.length > 0) return partialCode;
  }

  // Substring match against known invoice numbers or vendor names
  const byToken = audits.filter((a) => {
    const inv = normalizeAssistantText(a.invoice_number ?? '');
    const vendor = normalizeAssistantText(a.vendor_name ?? '');
    if (inv && nq.includes(inv)) return true;
    if (vendor && vendor.length > 4 && nq.includes(vendor)) return true;
    return false;
  });
  if (byToken.length > 0) return byToken;

  // Explicit reference to current selected case ("este caso" / "this case")
  const refersCurrent = /\b(este caso|esta factura|caso actual|this case|current case|this invoice)\b/.test(
    nq
  );
  if (refersCurrent && selectedAuditId) {
    const current = audits.filter((a) => a.id === selectedAuditId);
    if (current.length > 0) return current;
  }

  // Generic question when only 1 audit exists or none match unambiguously
  if (audits.length === 1 && selectedAuditId === audits[0]!.id) {
    return [audits[0]!];
  }
  return [];
}

function formatDisambiguationActions(
  audits: readonly AuditListItem[],
  locale: Locale
): AskActionItem[] {
  return audits.slice(0, 5).map((a) => ({
    id: `pick-case-${a.id}`,
    label: `${a.invoice_number ?? a.id.slice(0, 8)} · ${a.vendor_name ?? 'Vendor'} (${a.status})`,
    kind: 'select_case',
    auditId: a.id,
    followupQuery:
      locale === 'es'
        ? `¿Qué pasó con ${a.invoice_number ?? a.id}?`
        : `What happened with ${a.invoice_number ?? a.id}?`,
  }));
}

async function handleCaseStatusQuery(
  rawQuery: string,
  nq: string,
  ctx: AskEngineContext
): Promise<AskAssistantReply> {
  const { session, locale, sites } = ctx;
  const client = ctx.dataClient ?? DEFAULT_DATA_CLIENT;
  const allowFinancials = canViewFinancials(session.role);

  // Operational roles (site_ops / zwf_partner) CANNOT list financial audits; lookup only by explicit UUID or selectedAuditId
  if (!allowFinancials) {
    const targetAuditId = extractUuid(rawQuery) ?? ctx.selectedAuditId;
    if (!targetAuditId) {
      return {
        intent: 'disambiguate_case',
        text:
          locale === 'es'
            ? 'Para consultar un caso operativo con tu rol necesitas indicar el ID (UUID) del expediente o abrir primero un caso.'
            : 'With your operational role, please provide the case UUID or open an operational case first.',
        actions: [
          {
            id: 'open-cases-redacted',
            label: locale === 'es' ? 'Abrir Casos (vista operativa)' : 'Open Cases (Operational View)',
            kind: 'navigate',
            destinationId: 'cases_evidence',
            params: { casesSubTab: 'evidence' },
          },
        ],
      };
    }

    try {
      const detail = await client.getAuditDetail(targetAuditId);
      const targetSiteId = isOperationalDetail(detail) ? detail.site_id : detail.audit.site_id;
      if (!hasSiteAccess(session.role, session.site_ids, targetSiteId)) {
        return {
          intent: 'permission_denied',
          text:
            locale === 'es'
              ? 'Acceso denegado: este caso pertenece a un sitio fuera de tus permisos.'
              : 'Access denied: this case belongs to a site outside your permissions.',
          actions: [],
        };
      }

      const siteObj = sites.find((s) => s.id === targetSiteId);
      const evLinks = detail.evidence_links ?? [];
      const missingCount = evLinks.filter((l) => l.match_status === 'MISSING_EVIDENCE').length;
      const ambCount = evLinks.filter((l) => l.match_status === 'AMBIGUOUS').length;
      const matchedCount = evLinks.filter((l) => l.match_status === 'MATCHED').length;
      const statusStr = isOperationalDetail(detail) ? detail.status : detail.audit.status;
      const periodStr = isOperationalDetail(detail)
        ? `${detail.billing_period_start ?? '—'} → ${detail.billing_period_end ?? '—'}`
        : `${detail.audit.billing_period_start ?? '—'} → ${detail.audit.billing_period_end ?? '—'}`;

      const textEs = [
        `Caso operativo ${targetAuditId.slice(0, 8)} (${siteObj?.name ?? targetSiteId.slice(0, 8)}): estado "${statusStr}", periodo ${periodStr}.`,
        `Montos, hallazgos financieros y reclamos están redactados para tu rol (${session.role}).`,
        `Evidencias vinculadas: ${evLinks.length} total (${matchedCount} emparejada(s), ${missingCount} pendiente(s), ${ambCount} ambigua(s)).`,
      ].join(' ');
      const textEn = [
        `Operational case ${targetAuditId.slice(0, 8)} (${siteObj?.name ?? targetSiteId.slice(0, 8)}): status "${statusStr}", period ${periodStr}.`,
        `Financial amounts, findings, and claims are redacted for your role (${session.role}).`,
        `Linked evidence: ${evLinks.length} total (${matchedCount} matched, ${missingCount} missing, ${ambCount} ambiguous).`,
      ].join(' ');

      return {
        intent: 'case_status',
        text: locale === 'es' ? textEs : textEn,
        source: `vw-audits (get_audit_detail · vista operativa redactada) · ${targetAuditId.slice(0, 8)}`,
        caseSummary: {
          auditId: targetAuditId,
          invoiceLabel: `Caso ${targetAuditId.slice(0, 8)}`,
          vendorName: siteObj?.name ?? targetSiteId.slice(0, 8),
          findingsText:
            locale === 'es'
              ? `Datos financieros redactados (${evLinks.length} enlace(s) de evidencia)`
              : `Financials redacted (${evLinks.length} evidence link(s))`,
          disputeStates: [],
          redacted: true,
        },
        actions: [
          {
            id: 'open-case-op',
            label: locale === 'es' ? 'Abrir caso' : 'Open Case',
            kind: 'navigate',
            destinationId: 'cases_evidence',
            params: { auditId: targetAuditId, casesSubTab: 'lines', siteId: targetSiteId },
          },
          {
            id: 'open-ev-op',
            label: locale === 'es' ? 'Ver evidencia' : 'View Evidence',
            kind: 'navigate',
            destinationId: 'cases_evidence',
            params: { auditId: targetAuditId, casesSubTab: 'evidence', siteId: targetSiteId },
          },
        ],
      };
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 403) {
        return {
          intent: 'permission_denied',
          text:
            locale === 'es'
              ? 'Acceso denegado por el servidor (403): no tienes permiso sobre este sitio o caso.'
              : 'Server denied access (403): you lack permission for this site or case.',
          actions: [],
        };
      }
      return {
        intent: 'fallback',
        text:
          locale === 'es'
            ? `No pude consultar el caso operativo ${targetAuditId.slice(0, 8)}: ${
                err instanceof Error ? err.message : 'error de consulta'
              }.`
            : `Could not query operational case ${targetAuditId.slice(0, 8)}: ${
                err instanceof Error ? err.message : 'query error'
              }.`,
        actions: [],
      };
    }
  }

  // Financial role (admin_smartwaste | client_cfo)
  let availableAudits = ctx.audits;
  if (availableAudits.length === 0) {
    try {
      availableAudits = await client.listAudits();
    } catch {
      availableAudits = [];
    }
  }

  if (availableAudits.length === 0) {
    return {
      intent: 'disambiguate_case',
      text:
        locale === 'es'
          ? 'No encontré casos cargados todavía. Indica el número de factura o abre Casos para actualizar la lista.'
          : 'No audit cases loaded yet. Provide an invoice number or open Cases to refresh.',
      actions: [
        {
          id: 'open-cases-empty',
          label: locale === 'es' ? 'Abrir Casos' : 'Open Cases',
          kind: 'navigate',
          destinationId: 'cases_evidence',
        },
      ],
    };
  }

  const matched = matchAudits(availableAudits, rawQuery, nq, ctx.selectedAuditId);
  if (matched.length !== 1) {
    const candidates = matched.length > 1 ? matched : availableAudits;
    return {
      intent: 'disambiguate_case',
      text:
        matched.length > 1
          ? locale === 'es'
            ? `Encontré ${matched.length} coincidencias. Indícame el número de factura exacto o elige el caso:`
            : `Found ${matched.length} matching cases. Enter the exact invoice number or pick one:`
          : locale === 'es'
          ? 'Necesito saber a qué factura te refieres. Escribe el número de factura (ej. VW-FIN-01) o elige uno de estos casos:'
          : 'Please specify which invoice you mean (e.g. VW-FIN-01) or choose one of these cases:',
      actions: formatDisambiguationActions(candidates, locale),
    };
  }

  const chosen = matched[0]!;
  if (!hasSiteAccess(session.role, session.site_ids, chosen.site_id)) {
    return {
      intent: 'permission_denied',
      text:
        locale === 'es'
          ? 'No tienes permiso para consultar casos de ese sitio.'
          : 'You do not have permission to view cases for that site.',
      actions: [],
    };
  }

  let detail: AuditDetailResponse | AuditOperationalView;
  try {
    detail = await client.getAuditDetail(chosen.id);
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 403) {
      return {
        intent: 'permission_denied',
        text:
          locale === 'es'
            ? 'Acceso denegado por el servidor (403) al consultar este caso.'
            : 'Server denied access (403) when fetching this case.',
        actions: [],
      };
    }
    return {
      intent: 'fallback',
      text:
        locale === 'es'
          ? `No pude cargar el detalle del caso ${chosen.invoice_number ?? chosen.id.slice(0, 8)}.`
          : `Failed to load case detail for ${chosen.invoice_number ?? chosen.id.slice(0, 8)}.`,
      actions: [],
    };
  }

  if (isOperationalDetail(detail)) {
    return {
      intent: 'case_status',
      text:
        locale === 'es'
          ? `Caso ${chosen.invoice_number ?? chosen.id.slice(0, 8)} en modo operativo redactado (${detail.status}).`
          : `Case ${chosen.invoice_number ?? chosen.id.slice(0, 8)} in operational redacted mode (${detail.status}).`,
      source: `vw-audits (get_audit_detail · redactado) · ${chosen.id.slice(0, 8)}`,
      actions: [
        {
          id: 'open-case-redacted',
          label: locale === 'es' ? 'Abrir caso' : 'Open Case',
          kind: 'navigate',
          destinationId: 'cases_evidence',
          params: { auditId: chosen.id, casesSubTab: 'lines' },
        },
      ],
    };
  }

  let mailboxRows: MailboxMessageDto[] = [];
  if (canViewTraces(session.role) && client.listMailbox) {
    try {
      mailboxRows = await client.listMailbox();
    } catch {
      mailboxRows = [];
    }
  }

  const invoiceLabel = detail.audit.invoice_number ?? detail.audit.id.slice(0, 8);
  const vendorName = detail.audit.vendor_name ?? 'Vendor';
  const latestRev = detail.revisions[detail.revisions.length - 1]?.revision_number ?? detail.audit.latest_revision;

  // Findings & abstained summary
  const validatedMinor = detail.buckets.validated_minor;
  const abstainedMinor = Math.max(0, detail.buckets.possible_minor - detail.buckets.validated_minor);
  const abstainedLines = detail.lines.filter((l) => l.abstained).length;
  const primaryCitation =
    detail.lines.find((l) => (l.delta_minor ?? 0) > 0 && l.citations.length > 0)?.citations[0] ??
    detail.findings[0]?.citations[0] ??
    null;
  const citationStr = primaryCitation ? ` (${primaryCitation.label})` : '';

  const abstainedDetailEs = abstainedLines > 0 ? ` (${abstainedLines} línea(s) abstenidas)` : '';
  const abstainedDetailEn = abstainedLines > 0 ? ` (${abstainedLines} line(s) abstained)` : '';
  const findingsText =
    locale === 'es'
      ? `Hallazgo: ${formatUsdMinor(validatedMinor)} respaldado${citationStr}, ${formatUsdMinor(
          abstainedMinor
        )} pendiente de evidencia${abstainedDetailEs}.`
      : `Findings: ${formatUsdMinor(validatedMinor)} backed${citationStr}, ${formatUsdMinor(
          abstainedMinor
        )} pending evidence${abstainedDetailEn}.`;

  // Disputes classification (distinct 5 states)
  const disputeStates = detail.disputes.map((d) => classifyDisputeDeliveryState(d, mailboxRows));

  // Credits breakdown
  const totalClaimed = detail.disputes.reduce((s, d) => s + d.claimed_minor, 0);
  const totalCredited =
    detail.buckets.credited_minor || detail.disputes.reduce((s, d) => s + d.credited_minor, 0);
  const totalSurplus = detail.disputes.reduce((s, d) => s + d.surplus_minor, 0);
  const balanceMinor = Math.max(0, totalClaimed - totalCredited);

  let disputeSentence: string;
  if (disputeStates.length === 0) {
    disputeSentence =
      locale === 'es'
        ? 'Reclamo: aún no se ha creado ninguna disputa para este caso.'
        : 'Claim: no dispute created yet for this case.';
  } else {
    disputeSentence = disputeStates
      .map((ds) =>
        locale === 'es' ? `Reclamo: ${ds.labelEs}. ${ds.detailEs}` : `Claim: ${ds.labelEn}. ${ds.detailEn}`
      )
      .join(' ');
  }

  let creditText: string;
  if (totalCredited > 0 || detail.disputes.length > 0) {
    creditText =
      locale === 'es'
        ? `Crédito registrado: ${formatUsdMinor(totalCredited)} abonado de ${formatUsdMinor(
            totalClaimed
          )} reclamado (saldo ${formatUsdMinor(balanceMinor)}${
            totalSurplus > 0 ? `, excedente ${formatUsdMinor(totalSurplus)}` : ''
          }).`
        : `Credit recorded: ${formatUsdMinor(totalCredited)} credited out of ${formatUsdMinor(
            totalClaimed
          )} claimed (balance ${formatUsdMinor(balanceMinor)}${
            totalSurplus > 0 ? `, surplus ${formatUsdMinor(totalSurplus)}` : ''
          }).`;
  } else {
    creditText =
      locale === 'es'
        ? 'Crédito registrado: $0.00 todavía.'
        : 'Credit recorded: $0.00 so far.';
  }

  const centralReceiptLine = disputeStates.some((d) => d.hasCentralReceipt)
    ? locale === 'es'
      ? 'Acuse de central: confirmado.'
      : 'Central receipt: confirmed.'
    : locale === 'es'
    ? 'Acuse de central: sin confirmación registrada.'
    : 'Central receipt: not confirmed.';

  const sourceLine = `vw-audits (get_audit_detail) · ${invoiceLabel} · Rev ${latestRev}${
    detail.disputes.length > 0 ? ' + vw-disputes' : ''
  }${primaryCitation ? ` · ${primaryCitation.label}` : ''}`;

  return {
    intent: 'case_status',
    text: `${invoiceLabel} (${vendorName}, ${
      locale === 'es' ? 'estado' : 'status'
    } "${detail.audit.status}"). ${findingsText} ${disputeSentence} ${creditText} ${centralReceiptLine}`,
    source: sourceLine,
    caseSummary: {
      auditId: detail.audit.id,
      invoiceLabel,
      vendorName,
      findingsText,
      disputeStates,
      creditText,
      redacted: false,
    },
    actions: [
      {
        id: 'ask-open-case',
        label: locale === 'es' ? 'Abrir caso' : 'Open Case',
        kind: 'navigate',
        destinationId: 'cases_evidence',
        params: { auditId: detail.audit.id, casesSubTab: 'lines', siteId: detail.audit.site_id },
      },
      {
        id: 'ask-view-evidence',
        label: locale === 'es' ? 'Ver evidencia' : 'View Evidence',
        kind: 'navigate',
        destinationId: 'cases_evidence',
        params: { auditId: detail.audit.id, casesSubTab: 'evidence', siteId: detail.audit.site_id },
      },
    ],
  };
}

/**
 * Deterministic decision tree for «Preguntar a VeriWaste» (no AI provider).
 * Classifies into navigation help («¿Dónde…?», «Abre…») or case lookup («¿Qué pasó con este caso?»).
 */
export async function runAskDecisionTree(
  rawQuery: string,
  ctx: AskEngineContext
): Promise<AskAssistantReply> {
  const { session, locale } = ctx;
  const trimmed = rawQuery.trim();
  const nq = normalizeAssistantText(trimmed);

  if (!trimmed) {
    return {
      intent: 'fallback',
      text:
        locale === 'es'
          ? 'Escribe una pregunta sobre dónde hacer una tarea (ej. «¿Dónde subo un contrato?» o «Abre FieldScan») o pregunta «¿Qué pasó con este caso?».'
          : 'Ask where to perform a task (e.g. "Where do I upload a contract?" or "Open FieldScan") or ask "What happened with this case?".',
      actions: [],
    };
  }

  // 1. Action proposal flow (Watchdog Rules, Support Tickets & Corrective Actions with mandatory human confirmation)
  if (looksLikeActionRequest(trimmed, ctx.pendingClarification, ctx.history)) {
    const proposer = ctx.dataClient?.proposeAction ?? DEFAULT_DATA_CLIENT.proposeAction;
    const recentHistory = ctx.history ? [...ctx.history.slice(-6)] : undefined;
    let proposalRes: ProposeAssistantActionResponse = { has_action: false, proposal: null };
    if (proposer) {
      try {
        proposalRes = await proposer({
          utterance: trimmed,
          selected_site_id: ctx.selectedSiteId,
          selected_audit_id: ctx.selectedAuditId,
          source: 'ask_chat',
          pending_clarification: ctx.pendingClarification ?? undefined,
          recent_history: recentHistory,
        });
      } catch {
        proposalRes = { has_action: false, proposal: null };
      }
    }
    if (
      !proposalRes.has_action &&
      !proposalRes.denied_reason &&
      !proposalRes.needs_clarification &&
      !proposalRes.needs_action_picker
    ) {
      proposalRes = buildLocalActionProposal(trimmed, {
        session: ctx.session,
        sites: ctx.sites,
        audits: ctx.audits,
        selectedSiteId: ctx.selectedSiteId,
        selectedAuditId: ctx.selectedAuditId,
        source: 'ask_chat',
        pendingClarification: ctx.pendingClarification ?? null,
        recentHistory: ctx.history,
      });
    }
    if (proposalRes.denied_reason) {
      return {
        intent: 'permission_denied',
        text: proposalRes.denied_reason,
        clearClarification: true,
        actions: [],
      };
    }
    if (proposalRes.unsupported_reason) {
      return {
        intent: 'read_only_refusal',
        text: proposalRes.unsupported_reason,
        clearClarification: true,
        source: 'VeriWaste Capability Guard',
        actions: [],
      };
    }
    if (proposalRes.needs_clarification && proposalRes.missing_field && proposalRes.clarification_prompt) {
      return {
        intent: 'action_proposal',
        text: proposalRes.clarification_prompt,
        source: 'VeriWaste Watchdog Assistant',
        needsClarification: {
          missing_field: proposalRes.missing_field,
          partial_site_id: proposalRes.partial_watchdog?.site_id,
          partial_site_name: proposalRes.partial_watchdog?.site_name,
          partial_threshold_kg: proposalRes.partial_watchdog?.threshold_kg,
          partial_metric: proposalRes.partial_watchdog?.metric,
          partial_threshold_minor: proposalRes.partial_watchdog?.threshold_minor,
        },
        actions: [],
      };
    }
    if (proposalRes.has_action && proposalRes.proposal) {
      return {
        intent: 'action_proposal',
        text: `Ready to create: "${proposalRes.proposal.title}". Review what will be monitored and confirm below.`,
        source: 'VeriWaste Action Assistant (confirmation required)',
        pendingAction: proposalRes.proposal,
        clearClarification: true,
        actions: [],
      };
    }
    if (proposalRes.needs_action_picker) {
      return {
        intent: 'action_proposal',
        text: 'Select which confirmation card you want to prepare:',
        source: 'VeriWaste Action Card Picker',
        actionPicker: true,
        actions: [],
      };
    }
  }

  // 2. Catch unsupported automations / outbound emails deterministically BEFORE calling conversational LLM
  const unsupportedAuto = detectUnsupportedAutomationRequest(trimmed);
  if (unsupportedAuto.unsupported) {
    const actions: AskActionItem[] = [];
    if (canViewFinancials(session.role)) {
      actions.push({
        id: 'unsupported-suggest-discrepancy-wd',
        label: 'Alert me on invoice discrepancy',
        kind: 'ask_followup',
        followupQuery: 'Alert me daily if an invoice discrepancy appears',
      });
    }
    actions.push({
      id: 'unsupported-suggest-weight-wd',
      label: 'Set 200 kg Weight Watchdog',
      kind: 'ask_followup',
      followupQuery: 'Alert me if today we exceed 200 kg of waste at this site',
    });
    return {
      intent: 'read_only_refusal',
      text: unsupportedAuto.message_en ?? 'That automation is not supported yet.',
      source: 'VeriWaste Capability Guard',
      actions,
    };
  }

  // 2b. Refuse unconfirmed direct financial mutation attempts cleanly
  if (isMutationCommand(nq)) {
    const scored = scoreDestinations(nq);
    const actions: AskActionItem[] = [];
    if (scored[0]) {
      const perm = scored[0].dest.checkPermission(session, scored[0].params);
      if (perm.allowed) {
        actions.push({
          id: `readonly-nav-${scored[0].dest.id}`,
          label:
            locale === 'es'
              ? `Ir a ${scored[0].dest.name.es}`
              : `Go to ${scored[0].dest.name.en}`,
          kind: 'navigate',
          destinationId: scored[0].dest.id,
          params: scored[0].params,
        });
      }
    }
    return {
      intent: 'read_only_refusal',
      text:
        locale === 'es'
          ? 'Este asistente solo consulta información y navega a la pantalla correspondiente; no aprueba, envía ni modifica registros por ti.'
          : 'This assistant only queries data and navigates to the right screen; it never approves, sends, or edits records.',
      actions,
    };
  }

  const wantsOpen = isOpenImperative(nq);
  const scored = scoreDestinations(nq);

  // 2. Route ONLY explicit navigation («Abre…», «¿Dónde…?», or short 1–3 word destination shortcuts)
  // Open-ended / conceptual / conversational questions fall through to Case Lookup or Base44 Core.InvokeLLM!
  if (wantsOpen || isWhereQuestion(nq) || isShortDestinationShortcut(nq, scored)) {
    // Disambiguate when two distinct destinations tie cleanly or query is too generic ("¿Dónde hago esto?")
    if (
      scored.length === 0 ||
      (scored.length >= 2 && scored[0]!.score === scored[1]!.score)
    ) {
      const allowedDests = ASSISTANT_DESTINATIONS.filter(
        (d) => d.checkPermission(session).allowed
      );
      const candidates = scored.length >= 2 ? scored.slice(0, 3).map((s) => s.dest) : allowedDests;
      return {
        intent: 'disambiguate_destination',
        text:
          locale === 'es'
            ? '¿A cuál de estas secciones quieres ir?'
            : 'Which of these sections do you want to open?',
        actions: candidates.map((d) => {
          const perm = d.checkPermission(session);
          if (!perm.allowed) {
            return {
              id: `ask-dest-${d.id}`,
              label: d.name[locale],
              kind: 'ask_followup' as const,
              followupQuery: locale === 'es' ? `Abre ${d.name.es}` : `Open ${d.name.en}`,
            };
          }
          return {
            id: `nav-dest-${d.id}`,
            label: `${locale === 'es' ? 'Abrir' : 'Open'} ${d.name[locale]}`,
            kind: 'navigate' as const,
            destinationId: d.id,
            params: d.inferParams(nq),
          };
        }),
      };
    }

    const top = scored[0]!;
    const dest = top.dest;
    const params: AssistantOpenParams = {
      ...top.params,
      ...(dest.id === 'cases_evidence' && ctx.selectedAuditId ? { auditId: ctx.selectedAuditId } : {}),
    };
    const perm = dest.checkPermission(session, params);

    if (!perm.allowed) {
      return {
        intent: 'permission_denied',
        pathLabel: dest.pathLabel[locale],
        text:
          locale === 'es'
            ? `No puedo abrir «${dest.name.es}»: ${perm.reasonEs}`
            : `Cannot open "${dest.name.en}": ${perm.reasonEn}`,
        actions: [],
      };
    }

    if (wantsOpen) {
      return {
        intent: 'open_destination',
        pathLabel: dest.pathLabel[locale],
        text:
          locale === 'es'
            ? `Abriendo ${dest.name.es} (${dest.pathLabel.es}).`
            : `Opening ${dest.name.en} (${dest.pathLabel.en}).`,
        autoNavigate: {
          destinationId: dest.id,
          params,
        },
        actions: [
          {
            id: `open-now-${dest.id}`,
            label: `${locale === 'es' ? 'Abrir' : 'Open'} ${dest.name[locale]}`,
            kind: 'navigate',
            destinationId: dest.id,
            params,
          },
        ],
      };
    }

    return {
      intent: 'where_to_do',
      pathLabel: dest.pathLabel[locale],
      text:
        locale === 'es'
          ? `Ruta: ${dest.pathLabel.es}. ${dest.description.es}`
          : `Path: ${dest.pathLabel.en}. ${dest.description.en}`,
      actions: [
        {
          id: `where-open-${dest.id}`,
          label: `${locale === 'es' ? 'Abrir' : 'Open'} ${dest.name[locale]}`,
          kind: 'navigate',
          destinationId: dest.id,
          params,
        },
      ],
    };
  }

  // 3. Case status / findings / disputes / credit question
  if (isCaseQuery(nq, trimmed)) {
    return handleCaseStatusQuery(trimmed, nq, ctx);
  }

  // 4. Conversational AI fallback (Base44 Core.InvokeLLM, RBAC-scoped & read-only) -> deterministic fallback
  const quickDests = ASSISTANT_DESTINATIONS.filter((d) => d.checkPermission(session).allowed);
  const contextualDestActions: AskActionItem[] = scored
    .filter((s) => s.dest.checkPermission(session, s.params).allowed)
    .slice(0, 2)
    .map((s) => ({
      id: `ai-open-${s.dest.id}`,
      label: `${locale === 'es' ? 'Abrir' : 'Open'} ${s.dest.name[locale]}`,
      kind: 'navigate' as const,
      destinationId: s.dest.id,
      params: s.params,
    }));

  const fallbackActions: AskActionItem[] = [
    ...contextualDestActions,
    {
      id: 'fallback-case-q',
      label: locale === 'es' ? '¿Qué pasó con este caso?' : 'What happened with this case?',
      kind: 'ask_followup',
      followupQuery: locale === 'es' ? '¿Qué pasó con este caso?' : 'What happened with this case?',
    },
    ...quickDests
      .filter((d) => !contextualDestActions.some((a) => a.destinationId === d.id))
      .slice(0, 2)
      .map((d) => ({
        id: `fallback-dest-${d.id}`,
        label: `${locale === 'es' ? 'Abrir' : 'Open'} ${d.name[locale]}`,
        kind: 'navigate' as const,
        destinationId: d.id,
        params: d.inferParams(''),
      })),
  ];

  const llmInvoker = ctx.dataClient?.invokeLlm ?? DEFAULT_DATA_CLIENT.invokeLlm;
  if (llmInvoker) {
    const activeSite = ctx.sites.find((s) => s.id === ctx.selectedSiteId) ?? ctx.sites[0] ?? null;
    const recentHistory = (ctx.history ?? [])
      .slice(-8)
      .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`)
      .join('\n');
    const allowFin = canViewFinancials(session.role);
    const allowedDestList = quickDests
      .map((d) => `${d.name[locale]} (${d.pathLabel[locale]}): ${d.description[locale]}`)
      .join('\n- ');
    const safeCaseList =
      allowFin && ctx.audits.length > 0
        ? ctx.audits
            .slice(0, 6)
            .map(
              (a) =>
                `${a.invoice_number ?? a.id.slice(0, 8)} (${a.vendor_name ?? 'Vendor'}, status=${
                  a.status
                }, billed=${formatUsdMinor(a.total_billed_minor)}, expected=${formatUsdMinor(
                  a.total_expected_minor
                )}, delta=${formatUsdMinor(a.total_delta_minor)}, reval=${
                  a.revalidation_status ?? 'current'
                })`
            )
            .join('; ')
        : locale === 'es'
        ? 'No exponer cifras ni listados financieros por restricciones de rol/contexto.'
        : 'Do not disclose financial figures or lists under current role/context.';

    const prompt = [
      'You are "Ask VeriWaste", an intelligent conversational AI + LIVE voice assistant inside VeriWaste OS (commercial waste auditing, FieldScan capture, RSCO/Zero Waste SB1383/SB253 compliance).',
      `Reply in ${
        locale === 'es'
          ? 'Spanish — natural, helpful, direct, 1 to 4 concise sentences (suitable both to read and for spoken LIVE voice).'
          : 'English — natural, helpful, direct, 1 to 4 concise sentences (suitable both to read and for spoken LIVE voice).'
      }`,
      `Current user role: ${session.role}. Active site: ${
        activeSite
          ? `${activeSite.name} (${activeSite.city}, ${activeSite.state}, vendor=${activeSite.vendor_name}, account=#${activeSite.vendor_account_number})`
          : 'None'
      }.`,
      'Strict Zero-Lying Guardrails:',
      '1) Answer domain, operational, or audit questions directly using ONLY verified facts from Context below.',
      '2) Plain chat replies execute ZERO database changes. Executable actions (Daily Weight Watchdog, Invoice Discrepancy Watchdog, Support Tickets, FieldScan Corrective Actions) happen ONLY when the UI presents a confirmation card and the user clicks Confirm.',
      '3) NEVER claim you created, scheduled, enabled, sent, or are working on any task, reminder, email, or background job. NEVER say "Yes, I will do that" or "Give me a moment".',
      '4) If the user asks for anything unsupported (such as outbound email/WhatsApp/SMS alerts, custom reminders, or auto-approving disputes), refuse honestly right away and suggest the closest executable Watchdog or Support Ticket option.',
      '5) ONLY reference real Permitted screens listed below. NEVER invent menu paths (like "Settings > Notifications").',
      '6) Never invent invoice numbers, dollar figures, ticket codes, or central carrier acknowledgments.',
      '7) Respect RBAC strictly: only suggest permitted screens below, and never expose financial data if restricted.',
      `Permitted screens for this role:\n- ${allowedDestList}`,
      `Cases visible in context: ${safeCaseList}`,
      recentHistory ? `Conversation so far:\n${recentHistory}` : '',
      `User question: ${trimmed}`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const llmRaw = await llmInvoker(prompt);
      const llmText = typeof llmRaw === 'string' ? llmRaw : llmRaw?.text ?? null;
      const llmModel =
        typeof llmRaw === 'object' && llmRaw?.model ? llmRaw.model : 'Core.InvokeLLM';
      if (llmText && llmText.trim().length > 0) {
        return {
          intent: 'live_ai',
          text: llmText.trim(),
          source:
            locale === 'es'
              ? `Base44 IA (${llmModel} · conversacional)`
              : `Base44 AI (${llmModel} · conversational)`,
          actions: contextualDestActions.length > 0 ? contextualDestActions : fallbackActions,
        };
      }
    } catch {
      // Smoothly degrade to deterministic fallback below
    }
  }

  return {
    intent: 'fallback',
    text:
      locale === 'es'
        ? 'Puedo ayudarte con cualquier pregunta cuando estés conectado a Base44 IA, o ahora mismo en modo local para abrir módulos («¿Dónde subo un contrato?», «Abre FieldScan») y consultar casos («¿Qué pasó con VW-FIN-01?»).'
        : 'I can answer general questions when connected to Base44 AI, or right now locally open modules ("Where do I upload a contract?", "Open FieldScan") and look up cases ("What happened with VW-FIN-01?").',
    actions: fallbackActions,
  };
}

export function tryResolveLiveNavigationCommand(
  rawText: string,
  session: AuthMeResponse,
  selectedAuditId: string | null
): { destinationId: AssistantDestinationId; params: AssistantOpenParams } | null {
  const nq = normalizeAssistantText(rawText);
  if (!nq || !isOpenImperative(nq)) {
    return null;
  }
  const scored = scoreDestinations(nq);
  const top = scored[0];
  if (!top) {
    return null;
  }
  const params: AssistantOpenParams = {
    ...top.params,
    ...(top.dest.id === 'cases_evidence' && selectedAuditId ? { auditId: selectedAuditId } : {}),
  };
  const perm = top.dest.checkPermission(session, params);
  if (!perm.allowed) {
    return null;
  }
  return { destinationId: top.dest.id, params };
}

export { getDestinationById };
