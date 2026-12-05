import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Compass,
  FileSearch,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  PhoneOff,
  Radio,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  apiClient,
  type ActionVerificationReceipt,
  type AssistantActionProposal,
  type ProposeAssistantActionResponse,
  type SupportTicketCategory,
  type SupportTicketPriority,
  type SupportTicketStatus,
  type WatchdogPendingClarification,
} from '../api/client';
import {
  assistantClaimedCardReady,
  buildLocalActionProposal,
  buildQuickProposalForType,
  classifyVoiceConfirmationResponse,
  extractAuthorizedSiteFromUtterance,
  looksLikeActionRequest,
  type QuickActionKind,
} from '../assistant/askActionHelpers';
import {
  cancelLiveAudio,
  speakAssistantText,
  unlockLiveAudio,
} from '../assistant/liveAudioPlayer';
import {
  canCaptureEvidence,
  canViewFinancials,
  canViewTraces,
  type AuditListItem,
  type AuthMeResponse,
  type Site,
} from '@veriwaste/contracts';
import { detectUnsupportedAutomationRequest } from '@veriwaste/domain';
import type { Locale } from '../i18n/translations';
import {
  runAskDecisionTree,
  tryResolveLiveNavigationCommand,
  type AskActionItem,
  type AskAssistantReply,
  type AskDataClient,
} from '../assistant/askEngine';
import type {
  AssistantDestinationId,
  AssistantOpenParams,
} from '../assistant/destinations';
import {
  useLiveVoiceConversation,
  type LiveVoicePhase,
} from '../assistant/useLiveVoiceConversation';
import { useSpeechDictation } from '../assistant/useSpeechDictation';

export interface AskThreadEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
  reply?: AskAssistantReply;
}

interface AskVeriWastePanelProps {
  open: boolean;
  locale: Locale;
  session: AuthMeResponse;
  sites: Site[];
  audits: AuditListItem[];
  selectedSiteId: string;
  selectedAuditId: string | null;
  autoStartLiveNonce?: number;
  clearPendingProposalNonce?: number;
  onLivePhaseChange?: (phase: LiveVoicePhase) => void;
  onPendingProposalChange?: (hasPending: boolean) => void;
  onOpen?: () => void;
  onClose: () => void;
  onRequestSiteChange?: (siteId: string) => void;
  onExecuteNavigation: (destinationId: AssistantDestinationId, params?: AssistantOpenParams) => void;
  onActionExecuted?: (info: {
    actionType: string;
    ticketId?: string;
    ticketCode?: string;
    watchdogRuleId?: string;
    siteId?: string;
    summary: string;
  }) => void;
  initialEntries?: AskThreadEntry[];
  dataClient?: AskDataClient;
}

interface PendingActionUiState {
  status: 'pending' | 'executing' | 'executed' | 'cancelled' | 'error';
  resultText?: string;
  ticketId?: string;
  ticketCode?: string;
  watchdogRuleId?: string;
  verification?: ActionVerificationReceipt;
  liveCheckBusy?: boolean;
  liveCheckNote?: string;
  error?: string;
}

export function AskVeriWastePanel({
  open,
  locale,
  session,
  sites,
  audits,
  selectedSiteId,
  selectedAuditId,
  autoStartLiveNonce = 0,
  clearPendingProposalNonce = 0,
  onLivePhaseChange,
  onPendingProposalChange,
  onOpen,
  onClose,
  onRequestSiteChange,
  onExecuteNavigation,
  onActionExecuted,
  initialEntries,
  dataClient,
}: AskVeriWastePanelProps) {
  const allowFinancials = canViewFinancials(session.role);
  const allowCapture = canCaptureEvidence(session.role);
  const allowTraces = canViewTraces(session.role);

  const [entries, setEntries] = useState<AskThreadEntry[]>(
    () =>
      initialEntries ?? [
        {
          id: 'ask-welcome',
          role: 'assistant',
          time: 'READY',
          text:
            locale === 'es'
              ? 'Hola, soy VeriWaste IA. Pregúntame cualquier duda sobre residuos, RSCO, contratos, facturas o tus casos, o pídeme abrir cualquier módulo — por texto o tocando LIVE.'
              : "Hi, I'm VeriWaste AI. Ask me anything about waste auditing, RSCO, contracts, invoices, or your cases, or ask me to open any module — via text or LIVE voice.",
        },
      ]
  );
  const [inputValue, setInputValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [speakingEntryId, setSpeakingEntryId] = useState<string | null>(null);
  const [manualSpeakError, setManualSpeakError] = useState<string | null>(null);
  const [actionStates, setActionStates] = useState<Record<string, PendingActionUiState>>({});
  const [activePendingState, setActivePendingState] = useState<{
    entryId: string;
    proposal: AssistantActionProposal;
  } | null>(null);
  const [dockActionPickerOpen, setDockActionPickerOpen] = useState(false);
  const [dockVerifiedToast, setDockVerifiedToast] = useState<{
    summary: string;
    watchdogRuleId?: string;
    ticketId?: string;
    ticketCode?: string;
    siteId?: string;
  } | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const entriesRef = useRef<AskThreadEntry[]>(entries);
  entriesRef.current = entries;
  const latestPendingRef = useRef<{ entryId: string; proposal: AssistantActionProposal } | null>(
    null
  );
  const pendingClarificationRef = useRef<WatchdogPendingClarification | null>(null);
  const processedLiveTurnIdsRef = useRef<Set<string>>(new Set());
  const lastProcessedLiveTurnRef = useRef<{ normalizedText: string; at: number } | null>(null);
  const recentLiveUserFragmentRef = useRef<{ text: string; at: number } | null>(null);
  const lastProposalCreatedAtRef = useRef<number>(0);
  const panelOpenRef = useRef(open);
  panelOpenRef.current = open;
  const executingEntryIdsRef = useRef<Set<string>>(new Set());
  const onPendingProposalChangeRef = useRef(onPendingProposalChange);
  onPendingProposalChangeRef.current = onPendingProposalChange;

  function setPendingProposal(
    next: { entryId: string; proposal: AssistantActionProposal } | null
  ) {
    latestPendingRef.current = next;
    setActivePendingState(next);
  }

  useEffect(() => {
    const hasPending = Object.values(actionStates).some(
      (s) => s.status === 'pending' || s.status === 'executing'
    );
    onPendingProposalChangeRef.current?.(hasPending);
  }, [actionStates]);

  useEffect(() => {
    if (clearPendingProposalNonce === 0) return;
    const activePending = latestPendingRef.current;
    setPendingProposal(null);
    pendingClarificationRef.current = null;
    setDockActionPickerOpen(false);
    if (activePending) {
      setActionStates((prev) => ({
        ...prev,
        [activePending.entryId]: { status: 'cancelled' },
      }));
    } else {
      setActionStates((prev) => {
        const next: Record<string, PendingActionUiState> = { ...prev };
        for (const [k, v] of Object.entries(next)) {
          if (v.status === 'pending') {
            next[k] = { status: 'cancelled' };
          }
        }
        return next;
      });
    }
  }, [clearPendingProposalNonce]);

  async function executePendingAction(entryId: string, proposal: AssistantActionProposal) {
    if (executingEntryIdsRef.current.has(entryId)) {
      return;
    }
    executingEntryIdsRef.current.add(entryId);
    if (latestPendingRef.current?.entryId === entryId) {
      setPendingProposal(null);
    }
    setDockActionPickerOpen(false);
    setActionStates((prev) => ({
      ...prev,
      [entryId]: { status: 'executing' },
    }));

    const p = proposal.payload;
    try {
      let summaryText = '';
      let ticketId: string | undefined;
      let ticketCode: string | undefined;
      let watchdogRuleId: string | undefined;
      let verification: ActionVerificationReceipt | undefined;

      if (proposal.action_type === 'create_watchdog_rule') {
        const metric =
          p.metric === 'invoice_discrepancy' || proposal.metric === 'invoice_discrepancy'
            ? 'invoice_discrepancy'
            : 'daily_measured_weight_kg';
        const thresholdKg =
          metric === 'invoice_discrepancy' ? 0 : Number(p.threshold_kg ?? proposal.threshold_kg ?? 0);
        const thresholdMinor =
          metric === 'invoice_discrepancy'
            ? Math.max(0, Math.round(Number(p.threshold_minor ?? proposal.threshold_minor ?? 0)))
            : 0;
        const res = await apiClient.createWatchdogRule({
          site_id: String(p.site_id ?? proposal.site_id),
          metric,
          threshold_kg: thresholdKg,
          threshold_minor: thresholdMinor,
          ...(typeof p.name === 'string' && p.name.trim() ? { name: p.name.trim() } : {}),
          source: proposal.source,
        });
        if (!res.rule?.id || (res.verification && !res.verification.verified_in_db)) {
          throw new Error('Backend failed database verification readback for WatchdogRule.');
        }
        watchdogRuleId = res.rule.id;
        verification =
          res.verification ?? {
            verified_in_db: true,
            entity_name: 'WatchdogRule',
            record_id: res.rule.id,
            verified_at: new Date().toISOString(),
            trigger_mode: 'event_workflow+daily_cron',
            detail: `Confirmed in DB for ${res.rule.site_name}.`,
          };
        if (metric === 'invoice_discrepancy') {
          const observedUsd = `$${((res.rule.last_observed_minor ?? 0) / 100).toFixed(2)}`;
          const limitUsd = `$${(res.rule.threshold_minor / 100).toFixed(2)}`;
          summaryText = res.alert
            ? `Discrepancy watchdog created (ID ${res.rule.id}): Monitoring ${res.rule.site_name} (> ${limitUsd}). Active alert triggered: ${res.alert.discrepancy_count} invoice(s), ${observedUsd}.`
            : res.rule.has_observed_data
              ? `Discrepancy watchdog created (ID ${res.rule.id}): Monitoring ${res.rule.site_name} (> ${limitUsd}). Current open discrepancy: ${observedUsd}.`
              : `Discrepancy watchdog created (ID ${res.rule.id}): Monitoring ${res.rule.site_name} (> ${limitUsd}).`;
        } else {
          summaryText = res.alert
            ? `Watchdog created (ID ${res.rule.id}): Monitoring ${res.rule.site_name} (> ${res.rule.threshold_kg} kg). Already triggered today at ${res.alert.observed_kg} kg.`
            : res.rule.has_observed_data && res.rule.last_observed_kg !== null
              ? `Watchdog created (ID ${res.rule.id}): Monitoring ${res.rule.site_name} (> ${res.rule.threshold_kg} kg). Current daily total: ${res.rule.last_observed_kg} kg.`
              : `Watchdog created (ID ${res.rule.id}): Monitoring ${res.rule.site_name} (> ${res.rule.threshold_kg} kg).`;
        }
      } else if (proposal.action_type === 'create_support_ticket') {
        const res = await apiClient.createSupportTicket({
          site_id: String(p.site_id ?? proposal.site_id),
          title: String(p.title ?? proposal.title),
          description: String(p.description ?? proposal.description ?? proposal.summary),
          category: ((p.category ?? proposal.category ?? 'billing_dispute') as SupportTicketCategory),
          priority: ((p.priority ?? proposal.priority ?? 'normal') as SupportTicketPriority),
          audit_id: (p.audit_id as string | undefined) ?? proposal.audit_id ?? null,
          source: proposal.source,
        });
        if (!res.ticket?.id || (res.verification && !res.verification.verified_in_db)) {
          throw new Error('SupportTicket creation failed database verification readback.');
        }
        ticketId = res.ticket.id;
        ticketCode = res.ticket.ticket_code;
        verification =
          res.verification ?? {
            verified_in_db: true,
            entity_name: 'SupportTicket',
            record_id: res.ticket.id,
            record_code: res.ticket.ticket_code,
            verified_at: new Date().toISOString(),
            trigger_mode: 'persisted_record',
            detail: `Confirmed ${res.ticket.ticket_code} in SupportTicket DB.`,
          };
        summaryText = `Created ticket ${res.ticket.ticket_code}: ${res.ticket.title}.`;
      } else if (proposal.action_type === 'reply_support_ticket') {
        const targetId = String(p.ticket_id ?? proposal.ticket_id ?? '');
        const res = await apiClient.replySupportTicket(targetId, {
          message: String(p.message ?? 'Requesting Central Operations update.'),
          as_central_ops: Boolean(p.as_central_ops),
          source: proposal.source,
        });
        ticketId = res.ticket.id;
        ticketCode = res.ticket.ticket_code;
        verification =
          res.verification ?? {
            verified_in_db: true,
            entity_name: 'SupportTicket',
            record_id: res.ticket.id,
            record_code: res.ticket.ticket_code,
            verified_at: new Date().toISOString(),
            trigger_mode: 'persisted_record',
            detail: `Confirmed reply saved on ${res.ticket.ticket_code}.`,
          };
        summaryText = `Posted reply on ticket ${res.ticket.ticket_code}.`;
      } else if (proposal.action_type === 'update_support_ticket_status') {
        const targetId = String(p.ticket_id ?? proposal.ticket_id ?? '');
        const res = await apiClient.updateSupportTicketStatus(targetId, {
          status: ((p.status ?? proposal.next_status ?? 'resolved') as SupportTicketStatus),
          ...(typeof p.expected_version === 'number'
            ? { expected_version: p.expected_version }
            : {}),
        });
        ticketId = res.ticket.id;
        ticketCode = res.ticket.ticket_code;
        verification =
          res.verification ?? {
            verified_in_db: true,
            entity_name: 'SupportTicket',
            record_id: res.ticket.id,
            record_code: res.ticket.ticket_code,
            verified_at: new Date().toISOString(),
            trigger_mode: 'persisted_record',
            detail: `Confirmed status "${res.ticket.status}" on ${res.ticket.ticket_code}.`,
          };
        summaryText = `Updated ${res.ticket.ticket_code} status to "${res.ticket.status}".`;
      } else if (proposal.action_type === 'create_corrective_action') {
        const dueDate =
          typeof p.due_date === 'string' && p.due_date
            ? p.due_date
            : new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
        const createdCa = await apiClient.createCorrectiveAction({
          site_id: String(p.site_id ?? proposal.site_id),
          shift: String(p.shift ?? 'AM'),
          stream: (p.stream ?? 'trash') as 'trash' | 'recycling' | 'compost' | 'mixed' | 'unknown',
          issue_type: String(p.issue_type ?? 'contamination'),
          material_code: String(p.material_code ?? 'MSW'),
          assigned_to: String(p.assigned_to ?? 'Dock Lead'),
          instruction: String(p.instruction ?? proposal.summary),
          due_date: dueDate,
        });
        verification = {
          verified_in_db: true,
          entity_name: 'CorrectiveAction',
          record_id: createdCa.id,
          verified_at: new Date().toISOString(),
          trigger_mode: 'persisted_record',
          detail: `Confirmed CorrectiveAction (${createdCa.stream}) saved for ${proposal.site_name}.`,
        };
        summaryText = `Assigned corrective action ${createdCa.id.slice(0, 8)} (${createdCa.stream}).`;
      }

      setActionStates((prev) => ({
        ...prev,
        [entryId]: {
          status: 'executed',
          resultText: summaryText,
          ticketId,
          ticketCode,
          watchdogRuleId,
          verification,
        },
      }));
      if (live.transport === 'webrtc' || proposal.source === 'voice_live') {
        const doneLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setEntries((prev) => [
          ...prev,
          {
            id: `live-exec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: 'assistant',
            text: `VERIFIED IN DATABASE · ${summaryText}`,
            time: doneLabel,
            reply: {
              intent: 'action_proposal',
              text: summaryText,
              source: 'VeriWaste Action Engine · VERIFIED IN DATABASE',
              actions: [],
            },
          },
        ]);
      }
      if (!panelOpenRef.current) {
        setDockVerifiedToast({
          summary: summaryText,
          watchdogRuleId,
          ticketId,
          ticketCode,
          siteId: proposal.site_id,
        });
      }
      onActionExecuted?.({
        actionType: proposal.action_type,
        ticketId,
        ticketCode,
        watchdogRuleId,
        siteId: proposal.site_id,
        summary: summaryText,
      });
    } catch (err) {
      setActionStates((prev) => ({
        ...prev,
        [entryId]: {
          status: 'error',
          error: err instanceof Error ? err.message : 'Action execution failed.',
        },
      }));
    } finally {
      executingEntryIdsRef.current.delete(entryId);
    }
  }

  async function verifyWatchdogNowFromCard(entryId: string, ruleId: string) {
    setActionStates((prev) => ({
      ...prev,
      [entryId]: {
        ...(prev[entryId] ?? { status: 'executed' }),
        liveCheckBusy: true,
        liveCheckNote: undefined,
      },
    }));
    try {
      const checkRes = await apiClient.runWatchdogCheck(ruleId);
      const checkedTime = new Date(
        checkRes.verification?.verified_at ?? checkRes.verified_at ?? Date.now()
      ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const detail =
        checkRes.verification?.detail ??
        (checkRes.rule
          ? `Confirmed active in DB (${checkRes.rule.last_evaluation_state}) at ${checkedTime}.`
          : `Verified live at ${checkedTime}.`);
      setActionStates((prev) => ({
        ...prev,
        [entryId]: {
          ...(prev[entryId] ?? { status: 'executed' }),
          liveCheckBusy: false,
          verification: checkRes.verification ?? prev[entryId]?.verification,
          liveCheckNote: `${detail} (Checked at ${checkedTime})`,
        },
      }));
      onActionExecuted?.({
        actionType: 'run_watchdog_check',
        watchdogRuleId: ruleId,
        siteId: checkRes.rule?.site_id,
        summary: detail,
      });
    } catch (err) {
      setActionStates((prev) => ({
        ...prev,
        [entryId]: {
          ...(prev[entryId] ?? { status: 'executed' }),
          liveCheckBusy: false,
          liveCheckNote:
            err instanceof Error
              ? `Verification failed: ${err.message}`
              : 'Live verification failed.',
        },
      }));
    }
  }

  function cancelPendingAction(entryId: string) {
    if (latestPendingRef.current?.entryId === entryId) {
      setPendingProposal(null);
    }
    setActionStates((prev) => ({
      ...prev,
      [entryId]: { status: 'cancelled' },
    }));
  }

  function spawnQuickActionCard(kind: QuickActionKind) {
    const res = buildQuickProposalForType(kind, {
      session,
      sites,
      audits,
      selectedSiteId,
      selectedAuditId,
      source: live.active ? 'voice_live' : 'ask_chat',
    });
    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setDockActionPickerOpen(false);
    setDockVerifiedToast(null);
    if (res.denied_reason) {
      setEntries((prev) => [
        ...prev,
        {
          id: `quick-denied-${Date.now()}`,
          role: 'assistant',
          text: res.denied_reason!,
          time: nowLabel,
          reply: { intent: 'permission_denied', text: res.denied_reason!, actions: [] },
        },
      ]);
      return;
    }
    if (res.has_action && res.proposal) {
      const entryId = `quick-act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      lastProposalCreatedAtRef.current = Date.now();
      setPendingProposal({ entryId, proposal: res.proposal });
      setActionStates((prev) => ({ ...prev, [entryId]: { status: 'pending' } }));
      setEntries((prev) => [
        ...prev,
        {
          id: entryId,
          role: 'assistant',
          text: `Prepared action: ${res.proposal!.title}. Tap "Confirm & Execute" or say "Yes, confirm".`,
          time: nowLabel,
          reply: {
            intent: 'action_proposal',
            text: res.proposal!.summary,
            source: 'VeriWaste Action Assistant (confirmation required)',
            pendingAction: res.proposal!,
            actions: [],
          },
        },
      ]);
    }
  }

  async function proposeActionForLiveTurn(
    utterance: string,
    extraHistory?: Array<{ role: 'user' | 'assistant'; text: string }>
  ): Promise<boolean> {
    const activeClarification = pendingClarificationRef.current;
    const unsupportedCheck = detectUnsupportedAutomationRequest(utterance);
    if (unsupportedCheck.unsupported && !activeClarification) {
      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const msg = unsupportedCheck.message_en ?? 'That automation is not supported yet.';
      setEntries((prev) => [
        ...prev,
        {
          id: `live-act-unsupported-${Date.now()}`,
          role: 'assistant',
          text: msg,
          time: nowLabel,
          reply: {
            intent: 'read_only_refusal',
            text: msg,
            source: 'VeriWaste Capability Guard',
            actions: [],
          },
        },
      ]);
      return true;
    }
    const recentHistory = (
      extraHistory ??
      entriesRef.current
        .filter((e) => e.id !== 'ask-welcome')
        .slice(-6)
        .map((e) => ({ role: e.role, text: e.text }))
    ).slice(-6);
    if (!looksLikeActionRequest(utterance, activeClarification, recentHistory)) return false;

    let proposalRes: ProposeAssistantActionResponse = await (dataClient?.proposeAction
      ? dataClient.proposeAction({
          utterance,
          selected_site_id: selectedSiteId,
          selected_audit_id: selectedAuditId,
          source: 'voice_live',
          pending_clarification: activeClarification ?? undefined,
          recent_history: recentHistory,
        })
      : apiClient.proposeAssistantAction({
          utterance,
          selected_site_id: selectedSiteId,
          selected_audit_id: selectedAuditId,
          source: 'voice_live',
          pending_clarification: activeClarification ?? undefined,
          recent_history: recentHistory,
        })
    ).catch(
      (): ProposeAssistantActionResponse => ({ has_action: false, proposal: null })
    );

    if (
      !proposalRes.has_action &&
      !proposalRes.denied_reason &&
      !proposalRes.needs_clarification &&
      !proposalRes.needs_action_picker
    ) {
      proposalRes = buildLocalActionProposal(utterance, {
        session,
        sites,
        audits,
        selectedSiteId,
        selectedAuditId,
        source: 'voice_live',
        pendingClarification: activeClarification,
        recentHistory,
      });
    }

    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (proposalRes.denied_reason) {
      pendingClarificationRef.current = null;
      setDockActionPickerOpen(false);
      setEntries((prev) => [
        ...prev,
        {
          id: `live-act-denied-${Date.now()}`,
          role: 'assistant',
          text: proposalRes.denied_reason!,
          time: nowLabel,
          reply: { intent: 'permission_denied', text: proposalRes.denied_reason!, actions: [] },
        },
      ]);
      return true;
    }

    if (proposalRes.unsupported_reason) {
      pendingClarificationRef.current = null;
      setDockActionPickerOpen(false);
      setEntries((prev) => [
        ...prev,
        {
          id: `live-act-unsupported-${Date.now()}`,
          role: 'assistant',
          text: proposalRes.unsupported_reason!,
          time: nowLabel,
          reply: {
            intent: 'read_only_refusal',
            text: proposalRes.unsupported_reason!,
            source: 'VeriWaste Capability Guard',
            actions: [],
          },
        },
      ]);
      return true;
    }

    if (
      proposalRes.needs_clarification &&
      proposalRes.missing_field &&
      proposalRes.clarification_prompt
    ) {
      pendingClarificationRef.current = {
        missing_field: proposalRes.missing_field,
        partial_site_id: proposalRes.partial_watchdog?.site_id,
        partial_site_name: proposalRes.partial_watchdog?.site_name,
        partial_threshold_kg: proposalRes.partial_watchdog?.threshold_kg,
        partial_metric: proposalRes.partial_watchdog?.metric,
        partial_threshold_minor: proposalRes.partial_watchdog?.threshold_minor,
      };
      setEntries((prev) => [
        ...prev,
        {
          id: `live-act-clarify-${Date.now()}`,
          role: 'assistant',
          text: proposalRes.clarification_prompt!,
          time: nowLabel,
          reply: {
            intent: 'action_proposal',
            text: proposalRes.clarification_prompt!,
            source: 'VeriWaste Watchdog Assistant',
            actions: [],
          },
        },
      ]);
      return true;
    }

    if (proposalRes.has_action && proposalRes.proposal) {
      pendingClarificationRef.current = null;
      setDockActionPickerOpen(false);
      setDockVerifiedToast(null);
      const proposal = proposalRes.proposal;
      const entryId = `live-act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      lastProposalCreatedAtRef.current = Date.now();
      setPendingProposal({ entryId, proposal });
      setActionStates((prev) => ({ ...prev, [entryId]: { status: 'pending' } }));
      setEntries((prev) => [
        ...prev,
        {
          id: entryId,
          role: 'assistant',
          text: `Prepared action: ${proposal.title}. Tap "Confirm & Execute" or say "Yes, confirm".`,
          time: nowLabel,
          reply: {
            intent: 'action_proposal',
            text: proposal.summary,
            source: 'VeriWaste Action Assistant (confirmation required)',
            pendingAction: proposal,
            actions: [],
          },
        },
      ]);
      return true;
    }

    if (proposalRes.needs_action_picker) {
      pendingClarificationRef.current = null;
      lastProposalCreatedAtRef.current = Date.now();
      setDockActionPickerOpen(true);
      setEntries((prev) => [
        ...prev,
        {
          id: `live-picker-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: 'Select which confirmation card you want to prepare:',
          time: nowLabel,
          reply: {
            intent: 'action_proposal',
            text: 'Select an action card below to review and confirm:',
            source: 'VeriWaste Action Card Picker',
            actionPicker: true,
            actions: [],
          },
        },
      ]);
      return true;
    }
    return false;
  }

  useEffect(() => {
    if (open) {
      feedEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
    }
  }, [entries.length, open]);

  async function submitQuery(queryText: string): Promise<string | null> {
    const clean = queryText.trim();
    if (!clean || busy) return null;

    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const historySnapshot = entriesRef.current
      .filter((e) => e.id !== 'ask-welcome')
      .slice(-6)
      .map((e) => ({ role: e.role, text: e.text }));

    const userEntry: AskThreadEntry = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: clean,
      time: nowLabel,
    };

    setEntries((prev) => [...prev, userEntry]);
    setInputValue('');
    setBusy(true);

    try {
      const reply = await runAskDecisionTree(clean, {
        session,
        locale,
        sites,
        audits,
        selectedSiteId,
        selectedAuditId,
        pendingClarification: pendingClarificationRef.current,
        history: historySnapshot,
        dataClient,
      });

      if (reply.needsClarification) {
        pendingClarificationRef.current = reply.needsClarification;
      } else if (reply.clearClarification || reply.pendingAction) {
        pendingClarificationRef.current = null;
      }

      const assistantEntry: AskThreadEntry = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: reply.text,
        time: nowLabel,
        reply,
      };
      if (reply.pendingAction) {
        lastProposalCreatedAtRef.current = Date.now();
        setPendingProposal({ entryId: assistantEntry.id, proposal: reply.pendingAction });
        setActionStates((prev) => ({ ...prev, [assistantEntry.id]: { status: 'pending' } }));
      } else if (reply.actionPicker) {
        lastProposalCreatedAtRef.current = Date.now();
        setDockActionPickerOpen(true);
      }
      setEntries((prev) => [...prev, assistantEntry]);

      if (reply.autoNavigate) {
        onExecuteNavigation(reply.autoNavigate.destinationId, reply.autoNavigate.params);
      }
      return reply.text;
    } finally {
      setBusy(false);
    }
  }

  function handleFinalLiveUserUtterance(turnId: string, fullText: string) {
    const targetId = `live-u-${turnId}`;
    const clean = fullText.trim();
    if (!clean) return;

    // Process each final LIVE turn idempotently once even if channel emits duplicate events
    if (processedLiveTurnIdsRef.current.has(turnId)) {
      return;
    }
    const normKey = clean.toLowerCase().replace(/\s+/g, ' ');
    const nowMs = Date.now();
    if (
      lastProcessedLiveTurnRef.current &&
      lastProcessedLiveTurnRef.current.normalizedText === normKey &&
      nowMs - lastProcessedLiveTurnRef.current.at < 2500
    ) {
      return;
    }
    processedLiveTurnIdsRef.current.add(turnId);
    lastProcessedLiveTurnRef.current = { normalizedText: normKey, at: nowMs };

    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setEntries((prev) => {
      const idx = prev.findIndex((e) => e.id === targetId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx]!, text: clean };
        return next;
      }
      return [
        ...prev,
        {
          id: targetId,
          role: 'user',
          text: clean,
          time: nowLabel,
        },
      ];
    });

    const pending = latestPendingRef.current;
    if (pending) {
      const retargetSite = extractAuthorizedSiteFromUtterance(clean, sites, session);
      let activeProposal = pending.proposal;
      if (retargetSite && retargetSite.id !== pending.proposal.site_id) {
        const nextTitle = pending.proposal.title.includes(pending.proposal.site_name)
          ? pending.proposal.title.replace(pending.proposal.site_name, retargetSite.name)
          : pending.proposal.title;
        const nextSummary = pending.proposal.summary.includes(pending.proposal.site_name)
          ? pending.proposal.summary.replace(pending.proposal.site_name, retargetSite.name)
          : pending.proposal.summary;
        activeProposal = {
          ...pending.proposal,
          site_id: retargetSite.id,
          site_name: retargetSite.name,
          title: nextTitle,
          summary: nextSummary,
          payload: {
            ...pending.proposal.payload,
            site_id: retargetSite.id,
            name: nextTitle,
          },
        };
        latestPendingRef.current = { entryId: pending.entryId, proposal: activeProposal };
        setActivePendingState({ entryId: pending.entryId, proposal: activeProposal });
        setEntries((prev) =>
          prev.map((e) =>
            e.id === pending.entryId && e.reply
              ? {
                  ...e,
                  text: `Prepared action: ${activeProposal.title}. Tap "Confirm & Execute" or say "Yes, confirm".`,
                  reply: { ...e.reply, text: activeProposal.summary, pendingAction: activeProposal },
                }
              : e
          )
        );
      }

      const decision = classifyVoiceConfirmationResponse(clean);
      if (decision === 'confirm' || (retargetSite && /\b(si|yes|crealo|create|activalo|activate|confirmo|confirm|hazlo|dale)\b/i.test(clean))) {
        recentLiveUserFragmentRef.current = null;
        void executePendingAction(pending.entryId, activeProposal);
        return;
      }
      if (decision === 'cancel') {
        recentLiveUserFragmentRef.current = null;
        cancelPendingAction(pending.entryId);
        return;
      }
      if (retargetSite) {
        return;
      }
    }

    const prevFrag = recentLiveUserFragmentRef.current;
    recentLiveUserFragmentRef.current = { text: clean, at: nowMs };
    void (async () => {
      const handled = await proposeActionForLiveTurn(clean);
      if (handled) return;
      if (prevFrag && nowMs - prevFrag.at < 10_000) {
        const merged = `${prevFrag.text} ${clean}`.trim();
        const mergedHandled = await proposeActionForLiveTurn(merged);
        if (mergedHandled) {
          recentLiveUserFragmentRef.current = null;
          return;
        }
      }
      if (!detectUnsupportedAutomationRequest(clean).unsupported) {
        if (/\b(switch|change|cambia|selecciona|select site|use site)\b/i.test(clean)) {
          const nextSite = extractAuthorizedSiteFromUtterance(clean, sites, session);
          if (nextSite && nextSite.id !== selectedSiteId && onRequestSiteChange) {
            onRequestSiteChange(nextSite.id);
            return;
          }
        }
        const navCmd = tryResolveLiveNavigationCommand(clean, session, selectedAuditId);
        if (navCmd) {
          onExecuteNavigation(navCmd.destinationId, navCmd.params);
        }
      }
    })();
  }

  const synthFn = dataClient?.synthesizeSpeech ?? apiClient.synthesizeAskSpeech;

  const live = useLiveVoiceConversation({
    locale,
    onFinalTranscript: (transcript) => submitQuery(transcript),
    synthesizeSpeech: synthFn,
    selectedSiteId,
    selectedAuditId,
    getRecentHistory: () => entriesRef.current.slice(-6).map((e) => ({ role: e.role, text: e.text })),
    onUserLiveTranscript: (userText) => {
      handleFinalLiveUserUtterance(
        `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        userText
      );
    },
    onUserLiveDelta: (turnId, delta) => {
      const targetId = `live-u-${turnId}`;
      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setEntries((prev) => {
        const idx = prev.findIndex((e) => e.id === targetId);
        if (idx >= 0) {
          const next = [...prev];
          const existing = next[idx]!;
          next[idx] = { ...existing, text: `${existing.text}${delta}` };
          return next;
        }
        const initial = delta.trimStart();
        if (!initial) return prev;
        return [
          ...prev,
          {
            id: targetId,
            role: 'user',
            text: initial,
            time: nowLabel,
          },
        ];
      });
    },
    onUserLiveDone: (turnId, fullText) => {
      handleFinalLiveUserUtterance(turnId, fullText);
    },
    onAssistantLiveDelta: (responseId, delta) => {
      const targetId = `live-a-${responseId}`;
      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setEntries((prev) => {
        const idx = prev.findIndex((e) => e.id === targetId);
        if (idx >= 0) {
          const next = [...prev];
          const existing = next[idx]!;
          next[idx] = { ...existing, text: `${existing.text}${delta}` };
          return next;
        }
        return [
          ...prev,
          {
            id: targetId,
            role: 'assistant',
            text: delta,
            time: nowLabel,
            reply: {
              intent: 'live_ai',
              text: delta,
              source: 'Base44 WebRTC Live (gpt_live_1 · Voice + Action Bridge)',
              actions: [],
            },
          },
        ];
      });
    },
    onAssistantLiveDone: (responseId, fullText) => {
      const targetId = `live-a-${responseId}`;
      const clean = fullText.trim();
      if (!clean) return;
      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const finalReply: AskAssistantReply = {
        intent: 'live_ai',
        text: clean,
        source: 'Base44 WebRTC Live (gpt_live_1 · Voice + Action Bridge)',
        actions: [],
      };
      setEntries((prev) => {
        const idx = prev.findIndex((e) => e.id === targetId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx]!, text: clean, reply: finalReply };
          return next;
        }
        return [
          ...prev,
          {
            id: targetId,
            role: 'assistant',
            text: clean,
            time: nowLabel,
            reply: finalReply,
          },
        ];
      });
      // Safety net: if LIVE AI verbally promised/claimed a confirmation card is appearing, materialize a real card or picker
      if (
        assistantClaimedCardReady(clean) &&
        !latestPendingRef.current &&
        Date.now() - lastProposalCreatedAtRef.current > 3500
      ) {
        const augmentedHistory = [
          ...entriesRef.current.slice(-5).map((e) => ({ role: e.role, text: e.text })),
          { role: 'assistant' as const, text: clean },
        ];
        void proposeActionForLiveTurn('Create a card', augmentedHistory);
      }
    },
  });

  async function submitAndSpeakIfLive(queryText: string) {
    const clean = queryText.trim();
    if (!clean) return;
    if (live.transport === 'webrtc') {
      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (live.sendLiveText(clean)) {
        setEntries((prev) => [
          ...prev,
          {
            id: `live-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: 'user',
            text: clean,
            time: nowLabel,
          },
        ]);
        setInputValue('');
        return;
      }
    }
    const replyText = await submitQuery(clean);
    if (replyText && live.active && live.transport !== 'webrtc') {
      await live.speakText(replyText);
    }
  }

  async function handleSpeakMessage(entry: AskThreadEntry) {
    unlockLiveAudio();
    setManualSpeakError(null);
    if (speakingEntryId === entry.id) {
      cancelLiveAudio();
      setSpeakingEntryId(null);
      return;
    }
    if (live.active) {
      live.stopLive();
    }
    setSpeakingEntryId(entry.id);
    const outcome = await speakAssistantText(entry.text, {
      locale,
      synthesizeSpeech: synthFn,
    });
    setSpeakingEntryId((prev) => (prev === entry.id ? null : prev));
    if (!outcome.played && outcome.error) {
      setManualSpeakError(
        locale === 'es'
          ? 'Tu navegador bloqueó o no pudo reproducir la voz. Revisa el volumen o permisos de audio.'
          : 'Your browser blocked or could not play audio. Check volume or audio permissions.'
      );
    }
  }

  useEffect(() => {
    onLivePhaseChange?.(live.phase);
  }, [live.phase, onLivePhaseChange]);

  useEffect(() => {
    if (open && autoStartLiveNonce > 0) {
      live.startLive();
    }
  }, [open, autoStartLiveNonce]);

  const dictation = useSpeechDictation(locale, (transcript) => {
    setInputValue(transcript);
    void submitAndSpeakIfLive(transcript);
  });

  function handleMinimizePanel() {
    onClose();
  }

  function handleClosePanel() {
    if (live.active) {
      handleMinimizePanel();
      return;
    }
    cancelLiveAudio();
    setSpeakingEntryId(null);
    live.stopLive();
    onClose();
  }

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (live.active) {
          onClose();
        } else {
          live.stopLive();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, live.active, live.stopLive, onClose]);

  const activeDockPending =
    activePendingState &&
    (!actionStates[activePendingState.entryId] ||
      actionStates[activePendingState.entryId]?.status === 'pending' ||
      actionStates[activePendingState.entryId]?.status === 'executing' ||
      actionStates[activePendingState.entryId]?.status === 'error')
      ? activePendingState
      : null;

  if (!open) {
    if (!live.active && live.phase !== 'error' && !activeDockPending && !dockActionPickerOpen && !dockVerifiedToast) {
      return null;
    }
    return (
      <div
        className="vw-live-floating-wrap"
        role="region"
        aria-label="Persistent LIVE Voice Dock"
        data-testid="live-floating-dock"
      >
        {activeDockPending && (
          <div className="vw-live-floating-card" data-testid="live-dock-pending-card">
            <div className="vw-row-between" style={{ gap: 6 }}>
              <span className="badge-warn">Confirmation Required</span>
              <span className="muted" style={{ fontSize: 11 }}>
                {activeDockPending.proposal.site_name}
              </span>
            </div>
            <strong style={{ fontSize: 12.5 }}>{activeDockPending.proposal.title}</strong>
            <div className="vw-ask-case-detail">{activeDockPending.proposal.summary}</div>
            {actionStates[activeDockPending.entryId]?.error && (
              <div className="vw-alert-warn">{actionStates[activeDockPending.entryId]?.error}</div>
            )}
            <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-primary"
                disabled={actionStates[activeDockPending.entryId]?.status === 'executing'}
                data-testid="live-dock-confirm-btn"
                onClick={() =>
                  void executePendingAction(activeDockPending.entryId, activeDockPending.proposal)
                }
              >
                {actionStates[activeDockPending.entryId]?.status === 'executing'
                  ? 'Submitting…'
                  : 'Confirm & Execute'}
              </button>
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-secondary"
                data-testid="live-dock-cancel-btn"
                onClick={() => cancelPendingAction(activeDockPending.entryId)}
              >
                Cancel
              </button>
              {onOpen && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs"
                  data-testid="live-dock-card-chat-btn"
                  onClick={onOpen}
                >
                  Open Chat
                </button>
              )}
            </div>
          </div>
        )}

        {!activeDockPending && dockActionPickerOpen && (
          <div className="vw-live-floating-card" data-testid="live-dock-action-picker">
            <div className="vw-row-between">
              <strong style={{ fontSize: 12 }}>Select Action Card to Prepare</strong>
              <button
                type="button"
                className="vw-btn vw-btn-xs"
                aria-label="Dismiss picker"
                onClick={() => setDockActionPickerOpen(false)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
            <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {allowFinancials && (
                <button
                  type="button"
                  className="vw-ask-quick-pill"
                  data-testid="dock-pick-discrepancy"
                  onClick={() => spawnQuickActionCard('discrepancy_watchdog')}
                >
                  + Discrepancy Watchdog
                </button>
              )}
              <button
                type="button"
                className="vw-ask-quick-pill"
                data-testid="dock-pick-weight"
                onClick={() => spawnQuickActionCard('weight_watchdog')}
              >
                + Daily Weight Watchdog
              </button>
              <button
                type="button"
                className="vw-ask-quick-pill"
                data-testid="dock-pick-ticket"
                onClick={() => spawnQuickActionCard('support_ticket')}
              >
                + Support Ticket
              </button>
              {allowCapture && (
                <button
                  type="button"
                  className="vw-ask-quick-pill"
                  data-testid="dock-pick-corrective"
                  onClick={() => spawnQuickActionCard('corrective_action')}
                >
                  + Corrective Action
                </button>
              )}
            </div>
          </div>
        )}

        {dockVerifiedToast && (
          <div
            className="vw-live-floating-card"
            style={{ borderColor: 'var(--green)' }}
            data-testid="live-dock-verified-toast"
          >
            <div className="vw-row-between">
              <span className="badge-success">VERIFIED IN DATABASE</span>
              <button
                type="button"
                className="vw-btn vw-btn-xs"
                aria-label="Dismiss verification notice"
                onClick={() => setDockVerifiedToast(null)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
            <div style={{ fontSize: 12, fontWeight: 600 }}>{dockVerifiedToast.summary}</div>
            <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {dockVerifiedToast.watchdogRuleId && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={() => {
                    onExecuteNavigation('watchdog_center', { siteId: dockVerifiedToast.siteId });
                    setDockVerifiedToast(null);
                  }}
                >
                  Open Watchdog Center
                </button>
              )}
              {dockVerifiedToast.ticketId && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={() => {
                    onExecuteNavigation('support_tickets', { ticketId: dockVerifiedToast.ticketId });
                    setDockVerifiedToast(null);
                  }}
                >
                  Open Ticket {dockVerifiedToast.ticketCode ?? ''}
                </button>
              )}
            </div>
          </div>
        )}

        <div className="vw-live-floating-pill" data-testid="live-floating-pill">
          <span
            className={`vw-live-orb is-${live.phase}`}
            style={{ width: 32, height: 32 }}
            aria-hidden="true"
          >
            <span className="vw-live-wave-bars" style={{ height: 14 }}>
              <span />
              <span />
              <span />
            </span>
          </span>
          <div className="vw-live-floating-copy">
            <div className="vw-live-floating-status">
              <span className="vw-live-dot" aria-hidden="true" />
              <span>
                {live.phase === 'speaking'
                  ? 'LIVE · Speaking…'
                  : live.phase === 'thinking'
                  ? 'LIVE · Thinking…'
                  : live.phase === 'error'
                  ? 'LIVE · Paused'
                  : 'LIVE · Listening…'}
              </span>
            </div>
            <div className="vw-live-floating-caption">
              {live.interimTranscript
                ? `“${live.interimTranscript}”`
                : 'Browse screens & check data while talking'}
            </div>
          </div>
          <div className="vw-live-floating-actions">
            {live.transport === 'webrtc' && (
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-secondary"
                onClick={live.toggleMicMute}
                aria-label={live.micMuted ? 'Unmute microphone' : 'Mute microphone'}
                data-testid="live-dock-mic-btn"
              >
                {live.micMuted ? <MicOff size={12} aria-hidden="true" /> : <Mic size={12} aria-hidden="true" />}
              </button>
            )}
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-secondary"
              onClick={live.toggleMute}
              aria-label={live.muted ? 'Unmute speaker' : 'Mute speaker'}
              data-testid="live-dock-mute-btn"
            >
              {live.muted ? <VolumeX size={12} aria-hidden="true" /> : <Volume2 size={12} aria-hidden="true" />}
            </button>
            {onOpen && (
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-primary"
                onClick={onOpen}
                aria-label="Expand chat"
                data-testid="live-dock-expand-btn"
              >
                <Maximize2 size={12} aria-hidden="true" />
                <span>Chat</span>
              </button>
            )}
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-danger"
              onClick={() => {
                live.stopLive();
                setDockVerifiedToast(null);
              }}
              aria-label="End LIVE"
              data-testid="live-dock-stop-btn"
            >
              <PhoneOff size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  const quickPrompts: string[] = [
    locale === 'es' ? '¿Qué es RSCO y cómo aplica?' : 'What is RSCO and how does it apply?',
  ];
  if (allowFinancials) {
    quickPrompts.push(
      locale === 'es'
        ? 'Avísame cada día si aparece una discrepancia'
        : 'Alert me daily if an invoice discrepancy appears',
      locale === 'es' ? '¿Qué pasó con este caso?' : 'What happened with this case?',
      locale === 'es' ? '¿Dónde reviso un contrato?' : 'Where do I review a contract?'
    );
  }
  if (allowCapture) {
    quickPrompts.push(
      locale === 'es' ? 'Abre FieldScan' : 'Open FieldScan'
    );
  }
  if (allowTraces) {
    quickPrompts.push(locale === 'es' ? 'Abre Supervisión de IA' : 'Open AI Oversight');
  }

  function handleActionClick(act: AskActionItem) {
    if (act.kind === 'navigate' && act.destinationId) {
      onExecuteNavigation(act.destinationId, act.params);
      return;
    }
    if (act.kind === 'select_case' && act.auditId) {
      const q =
        act.followupQuery ??
        (locale === 'es' ? `¿Qué pasó con ${act.auditId}?` : `What happened with ${act.auditId}?`);
      void submitAndSpeakIfLive(q);
      return;
    }
    if (act.kind === 'ask_followup' && act.followupQuery) {
      void submitAndSpeakIfLive(act.followupQuery);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitAndSpeakIfLive(inputValue);
  }

  const livePhaseLabel =
    live.phase === 'listening'
      ? locale === 'es'
        ? 'EN VIVO · Escuchando…'
        : 'LIVE · Listening…'
      : live.phase === 'thinking'
      ? locale === 'es'
        ? 'EN VIVO · Consultando IA…'
        : 'LIVE · Thinking…'
      : live.phase === 'speaking'
      ? locale === 'es'
        ? 'EN VIVO · Hablando…'
        : 'LIVE · Speaking…'
      : live.phase === 'error'
      ? locale === 'es'
        ? 'LIVE en pausa'
        : 'LIVE paused'
      : '';

  return (
    <>
      <div
        className="vw-ask-backdrop"
        onClick={handleClosePanel}
        aria-hidden="true"
        data-testid="ask-panel-backdrop"
      />
      <aside
        className="vw-ask-panel"
        aria-label={locale === 'es' ? 'Preguntar a VeriWaste' : 'Ask VeriWaste'}
        data-testid="ask-veriwaste-panel"
      >
        <div className="vw-ask-head">
          <div className="vw-row">
            <MessageSquare size={16} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <div>
              <div className="vw-pane-title">
                {locale === 'es' ? 'Preguntar a VeriWaste' : 'Ask VeriWaste'}
              </div>
              <div className="vw-ask-sub">
                Verified Actions + LIVE Voice · Confirmation Required
              </div>
            </div>
          </div>
          <div className="vw-row" style={{ gap: 6 }}>
            <button
              type="button"
              className={`vw-live-toggle ${live.active ? 'is-active' : ''}`}
              onClick={() => {
                unlockLiveAudio();
                if (live.active) live.stopLive();
                else live.startLive();
              }}
              aria-pressed={live.active}
              title={
                locale === 'es'
                  ? 'Iniciar o detener conversación de voz LIVE'
                  : 'Start or stop LIVE voice conversation'
              }
              data-testid="ask-live-toggle-btn"
            >
              <span className="vw-live-dot" aria-hidden="true" />
              <Radio size={12} aria-hidden="true" />
              <span>LIVE</span>
            </button>
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-secondary"
              onClick={handleMinimizePanel}
              title={
                live.active
                  ? 'Minimize chat and keep LIVE voice talking while browsing'
                  : 'Minimize chat'
              }
              aria-label="Minimize chat"
              data-testid="ask-minimize-btn"
            >
              <Minimize2 size={13} aria-hidden="true" />
              <span>Minimize</span>
            </button>
            <button
              type="button"
              className="vw-btn vw-btn-xs"
              onClick={handleClosePanel}
              aria-label={live.active ? 'Minimize chat' : locale === 'es' ? 'Cerrar panel' : 'Close panel'}
              data-testid="ask-close-btn"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        {live.phase !== 'off' && (
          <div
            className={`vw-live-stage is-${live.phase}`}
            role="region"
            aria-label={locale === 'es' ? 'Sesión de voz en vivo' : 'Live Voice Session'}
            data-testid="ask-live-stage"
          >
            <div className="vw-live-top">
              <button
                type="button"
                className={`vw-live-orb is-${live.phase}`}
                onClick={() => {
                  if (live.phase === 'speaking') live.interruptAndListen();
                  else if (live.phase === 'error') live.startLive();
                }}
                aria-label={livePhaseLabel}
                title={
                  live.phase === 'speaking'
                    ? locale === 'es'
                      ? 'Tocar para interrumpir y hablar'
                      : 'Tap to interrupt and speak'
                    : livePhaseLabel
                }
              >
                <span className="vw-live-orb-ring" aria-hidden="true" />
                <span className="vw-live-wave-bars" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
              </button>

              <div className="vw-live-info">
                <div className="vw-row-between" style={{ gap: 6 }}>
                  <div className="vw-live-phase">{livePhaseLabel}</div>
                  {live.voiceEngineLabel && (
                    <span className="vw-live-engine-badge" data-testid="ask-live-voice-badge">
                      {live.voiceEngineLabel}
                    </span>
                  )}
                </div>
                <div className="vw-live-transcript" data-testid="ask-live-transcript">
                  {live.interimTranscript
                    ? `“${live.interimTranscript}”`
                    : live.phase === 'listening'
                    ? live.transport === 'webrtc'
                      ? 'Full-duplex LIVE active — speak or interrupt anytime.'
                      : 'Speak now; hands-free listening active…'
                    : live.phase === 'speaking'
                    ? live.transport === 'webrtc'
                      ? 'Speaking reply… just speak anytime to interrupt.'
                      : 'Speaking reply… interrupt anytime or tap Interrupt.'
                    : 'Connecting / Thinking…'}
                </div>
                <div className="vw-live-meter-wrap" aria-hidden="true">
                  <div
                    className="vw-live-meter-fill"
                    style={{ width: `${Math.max(8, live.micLevel)}%` }}
                  />
                </div>
              </div>
            </div>

            {live.error && <div className="vw-alert-warn">{live.error}</div>}

            <div className="vw-live-controls">
              {live.audioBlockedText && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={live.replayBlockedAudio}
                  data-testid="ask-live-replay-blocked-btn"
                >
                  <Volume2 size={12} aria-hidden="true" />
                  {locale === 'es' ? 'Escuchar respuesta' : 'Play reply'}
                </button>
              )}
              {live.phase === 'speaking' && live.transport !== 'webrtc' && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={live.interruptAndListen}
                  data-testid="ask-live-interrupt-btn"
                >
                  <Mic size={12} aria-hidden="true" />
                  Interrupt
                </button>
              )}
              {live.transport === 'webrtc' && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-secondary"
                  onClick={live.toggleMicMute}
                  data-testid="ask-live-mic-mute-btn"
                >
                  {live.micMuted ? (
                    <>
                      <MicOff size={12} aria-hidden="true" />
                      Mic Muted
                    </>
                  ) : (
                    <>
                      <Mic size={12} aria-hidden="true" />
                      Mic On
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-secondary"
                onClick={live.toggleMute}
                data-testid="ask-live-mute-btn"
              >
                {live.muted ? (
                  <>
                    <VolumeX size={12} aria-hidden="true" />
                    {locale === 'es' ? 'Silenciado' : 'Muted'}
                  </>
                ) : (
                  <>
                    <Volume2 size={12} aria-hidden="true" />
                    {locale === 'es' ? 'Voz activa' : 'Voice On'}
                  </>
                )}
              </button>
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-danger"
                onClick={live.stopLive}
                data-testid="ask-live-stop-btn"
              >
                <PhoneOff size={12} aria-hidden="true" />
                {locale === 'es' ? 'Finalizar LIVE' : 'End LIVE'}
              </button>
            </div>
          </div>
        )}

        <div className="vw-ask-chips" aria-label={locale === 'es' ? 'Consultas sugeridas' : 'Suggested queries'}>
          {quickPrompts.map((qp) => (
            <button
              key={qp}
              type="button"
              className="vw-ask-chip"
              onClick={() => void submitAndSpeakIfLive(qp)}
            >
              {qp}
            </button>
          ))}
        </div>

        {manualSpeakError && (
          <div className="vw-alert-warn" style={{ margin: '6px 12px 0' }}>
            {manualSpeakError}
          </div>
        )}

        <div className="vw-ask-messages" data-testid="ask-messages">
          {entries.map((entry, idx) => {
            const reply = entry.reply;
            const isSpeakingThis = speakingEntryId === entry.id;
            const nearbyHasAction = entries
              .slice(Math.max(0, idx - 2), Math.min(entries.length, idx + 3))
              .some(
                (neighbor) =>
                  neighbor.id !== entry.id &&
                  (Boolean(neighbor.reply?.pendingAction) ||
                    Boolean(neighbor.reply?.actionPicker) ||
                    neighbor.id.startsWith('live-exec-'))
              );
            const pairedWithActionCard = nearbyHasAction;
            return (
              <div
                key={entry.id}
                className={`vw-ask-msg ${entry.role === 'user' ? 'is-user' : 'is-assistant'}`}
              >
                <div className="vw-ask-meta">
                  <span>
                    {entry.role === 'user'
                      ? session.user.display_name
                      : locale === 'es'
                      ? 'ASISTENTE VERIWASTE'
                      : 'VERIWASTE ASSISTANT'}
                  </span>
                  <div className="vw-row" style={{ gap: 6 }}>
                    {entry.role === 'assistant' && (
                      <button
                        type="button"
                        className={`vw-ask-speak-btn ${isSpeakingThis ? 'is-speaking' : ''}`}
                        onClick={() => void handleSpeakMessage(entry)}
                        data-testid="ask-speak-msg-btn"
                        aria-label={
                          isSpeakingThis
                            ? locale === 'es'
                              ? 'Detener audio'
                              : 'Stop audio'
                            : locale === 'es'
                            ? 'Escuchar respuesta'
                            : 'Listen to reply'
                        }
                      >
                        {isSpeakingThis ? (
                          <>
                            <Square size={10} aria-hidden="true" />
                            <span>{locale === 'es' ? 'Detener' : 'Stop'}</span>
                          </>
                        ) : (
                          <>
                            <Volume2 size={11} aria-hidden="true" />
                            <span>{locale === 'es' ? 'Escuchar' : 'Listen'}</span>
                          </>
                        )}
                      </button>
                    )}
                    <span>{entry.time}</span>
                  </div>
                </div>

                {reply?.pathLabel && (
                  <div className="vw-ask-path">
                    <Compass size={12} aria-hidden="true" />
                    <span>{reply.pathLabel}</span>
                  </div>
                )}

                {reply?.intent === 'permission_denied' && (
                  <div className="vw-ask-denied-pill">
                    <Lock size={11} aria-hidden="true" />
                    <span>
                      {locale === 'es' ? 'Acceso restringido por permiso/sitio' : 'Restricted by role/site'}
                    </span>
                  </div>
                )}

                {reply?.intent === 'live_ai' &&
                  !reply.pendingAction &&
                  !reply.actionPicker &&
                  !pairedWithActionCard && (
                  <div
                    className="badge-info"
                    style={{ alignSelf: 'flex-start', marginBottom: 4, fontSize: 10 }}
                    data-testid="ask-chat-only-badge"
                  >
                    Chat Reply Only · No Action Created
                  </div>
                )}

                <div className="vw-ask-text">{entry.text}</div>

                {reply?.actionPicker && (
                  <div className="vw-ask-action-picker" data-testid="ask-action-picker">
                    <div className="vw-row-between">
                      <strong style={{ fontSize: 12 }}>Choose a Confirmation Card</strong>
                      <span className="muted" style={{ fontSize: 10 }}>1-tap preview before saving</span>
                    </div>
                    <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {allowFinancials && (
                        <button
                          type="button"
                          className="vw-ask-quick-pill"
                          data-testid="picker-discrepancy-watchdog"
                          onClick={() => spawnQuickActionCard('discrepancy_watchdog')}
                        >
                          + Discrepancy Watchdog
                        </button>
                      )}
                      <button
                        type="button"
                        className="vw-ask-quick-pill"
                        data-testid="picker-weight-watchdog"
                        onClick={() => spawnQuickActionCard('weight_watchdog')}
                      >
                        + Daily Weight Watchdog
                      </button>
                      <button
                        type="button"
                        className="vw-ask-quick-pill"
                        data-testid="picker-support-ticket"
                        onClick={() => spawnQuickActionCard('support_ticket')}
                      >
                        + Support Ticket
                      </button>
                      {allowCapture && (
                        <button
                          type="button"
                          className="vw-ask-quick-pill"
                          data-testid="picker-corrective-action"
                          onClick={() => spawnQuickActionCard('corrective_action')}
                        >
                          + Corrective Action
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {reply?.caseSummary && (
                  <div className="vw-ask-case-card" data-testid="ask-case-card">
                    <div className="vw-row-between">
                      <strong>{reply.caseSummary.invoiceLabel}</strong>
                      <span className="muted">{reply.caseSummary.vendorName}</span>
                    </div>
                    <div className="vw-ask-case-detail">{reply.caseSummary.findingsText}</div>
                    {reply.caseSummary.disputeStates.map((ds) => (
                      <div key={ds.disputeId} className="vw-ask-dispute-row">
                        <span
                          className={`vw-ask-status-pill is-${ds.code}`}
                          data-testid={`ask-dispute-state-${ds.code}`}
                        >
                          {locale === 'es' ? ds.labelEs : ds.labelEn}
                        </span>
                        <span
                          className={`badge-${ds.hasCentralReceipt ? 'success' : 'warn'}`}
                          data-testid={`ask-central-receipt-${ds.hasCentralReceipt ? 'yes' : 'no'}`}
                        >
                          <ShieldCheck size={11} aria-hidden="true" />
                          {ds.hasCentralReceipt
                            ? locale === 'es'
                              ? 'Acuse central confirmado'
                              : 'Central receipt confirmed'
                            : locale === 'es'
                            ? 'Sin acuse de central'
                            : 'No central receipt'}
                        </span>
                      </div>
                    ))}
                    {reply.caseSummary.creditText && (
                      <div className="vw-ask-case-detail">{reply.caseSummary.creditText}</div>
                    )}
                  </div>
                )}

                {reply?.pendingAction && (
                  <div
                    className={`vw-action-confirm-card ${
                      actionStates[entry.id]?.status === 'executed'
                        ? 'is-executed'
                        : actionStates[entry.id]?.status === 'cancelled'
                        ? 'is-cancelled'
                        : ''
                    }`}
                    data-testid="ask-action-confirm-card"
                  >
                    <div className="vw-row-between" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span
                        className={
                          actionStates[entry.id]?.status === 'executed'
                            ? 'badge-success'
                            : actionStates[entry.id]?.status === 'cancelled'
                            ? 'badge-info'
                            : 'badge-warn'
                        }
                      >
                        {actionStates[entry.id]?.status === 'executed'
                          ? 'Executed'
                          : actionStates[entry.id]?.status === 'executing'
                          ? 'Submitting…'
                          : actionStates[entry.id]?.status === 'cancelled'
                          ? 'Cancelled'
                          : actionStates[entry.id]?.status === 'error'
                          ? 'Failed — Retry'
                          : 'Confirmation Required'}
                      </span>
                      <span className="muted">{reply.pendingAction.site_name}</span>
                    </div>

                    <strong>{reply.pendingAction.title}</strong>
                    <div className="vw-ask-case-detail">{reply.pendingAction.summary}</div>

                    <div className="vw-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                      {reply.pendingAction.condition_label && (
                        <span className="badge-info">{reply.pendingAction.condition_label}</span>
                      )}
                      {reply.pendingAction.civil_date && (
                        <span className="badge-info">Date: {reply.pendingAction.civil_date}</span>
                      )}
                      {reply.pendingAction.category && (
                        <span className="badge-info">{reply.pendingAction.category}</span>
                      )}
                      {reply.pendingAction.priority && (
                        <span className="badge-info">{reply.pendingAction.priority}</span>
                      )}
                      {reply.pendingAction.invoice_number && (
                        <span className="badge-info">{reply.pendingAction.invoice_number}</span>
                      )}
                      {reply.pendingAction.ticket_code && (
                        <span className="badge-info">{reply.pendingAction.ticket_code}</span>
                      )}
                    </div>

                    {reply.pendingAction.description && (
                      <div className="muted" style={{ fontSize: 11 }}>
                        {reply.pendingAction.description}
                      </div>
                    )}

                    {actionStates[entry.id]?.resultText && (
                      <div className="vw-row" style={{ gap: 6, color: 'var(--green)', fontWeight: 700, fontSize: 12 }}>
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>{actionStates[entry.id]?.resultText}</span>
                      </div>
                    )}

                    {actionStates[entry.id]?.status === 'executed' &&
                      actionStates[entry.id]?.verification && (
                        <div
                          className="vw-alert-success"
                          style={{ marginTop: 4, fontSize: 11, padding: '6px 8px' }}
                          data-testid="ask-action-verified-receipt"
                        >
                          <div className="vw-row-between" style={{ gap: 6, flexWrap: 'wrap' }}>
                            <strong>
                              VERIFIED IN DATABASE · {actionStates[entry.id]!.verification!.entity_name} (
                              {actionStates[entry.id]!.verification!.record_code ??
                                actionStates[entry.id]!.verification!.record_id.slice(0, 8)}
                              )
                            </strong>
                            <span className="muted" style={{ fontSize: 10 }}>
                              {actionStates[entry.id]!.verification!.trigger_mode}
                            </span>
                          </div>
                          <div>{actionStates[entry.id]!.verification!.detail}</div>
                          {actionStates[entry.id]?.liveCheckNote && (
                            <div style={{ marginTop: 3, fontWeight: 600 }} data-testid="ask-action-live-check-note">
                              {actionStates[entry.id]!.liveCheckNote}
                            </div>
                          )}
                        </div>
                      )}

                    {actionStates[entry.id]?.error && (
                      <div className="vw-alert-warn">{actionStates[entry.id]?.error}</div>
                    )}

                    {(!actionStates[entry.id] ||
                      actionStates[entry.id]?.status === 'pending' ||
                      actionStates[entry.id]?.status === 'error') && (
                      <div className="vw-stack" style={{ gap: 6 }}>
                        <div className="vw-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-primary"
                            data-testid="ask-action-confirm-btn"
                            onClick={() =>
                              void executePendingAction(entry.id, reply.pendingAction!)
                            }
                          >
                            Confirm &amp; Execute
                          </button>
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-secondary"
                            data-testid="ask-action-cancel-btn"
                            onClick={() => cancelPendingAction(entry.id)}
                          >
                            Cancel
                          </button>
                        </div>
                        <div className="muted" style={{ fontSize: 10 }}>
                          Tap Confirm or say &ldquo;Yes, confirm&rdquo; in LIVE voice.
                        </div>
                      </div>
                    )}

                    {actionStates[entry.id]?.status === 'executed' &&
                      actionStates[entry.id]?.watchdogRuleId && (
                        <div className="vw-row" style={{ marginTop: 4, gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-primary"
                            data-testid="ask-action-open-watchdog-btn"
                            onClick={() =>
                              onExecuteNavigation('watchdog_center', {
                                siteId: reply.pendingAction?.site_id,
                              })
                            }
                          >
                            Open Watchdog Center
                          </button>
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-secondary"
                            disabled={Boolean(actionStates[entry.id]?.liveCheckBusy)}
                            data-testid="ask-action-verify-now-btn"
                            onClick={() =>
                              void verifyWatchdogNowFromCard(
                                entry.id,
                                actionStates[entry.id]!.watchdogRuleId!
                              )
                            }
                          >
                            {actionStates[entry.id]?.liveCheckBusy ? 'Checking DB…' : 'Verify Live Now'}
                          </button>
                        </div>
                      )}

                    {actionStates[entry.id]?.status === 'executed' &&
                      actionStates[entry.id]?.ticketId && (
                        <div className="vw-row" style={{ marginTop: 4 }}>
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-primary"
                            data-testid="ask-action-open-ticket-btn"
                            onClick={() =>
                              onExecuteNavigation('support_tickets', {
                                ticketId: actionStates[entry.id]?.ticketId,
                              })
                            }
                          >
                            Open Ticket {actionStates[entry.id]?.ticketCode ?? ''}
                          </button>
                        </div>
                      )}
                  </div>
                )}

                {reply?.source && (
                  <div className="vw-ask-source" data-testid="ask-source">
                    <FileSearch size={11} aria-hidden="true" />
                    <span>
                      {locale === 'es' ? 'Fuente' : 'Source'}: {reply.source}
                    </span>
                  </div>
                )}

                {reply && reply.actions.length > 0 && (
                  <div className="vw-ask-actions">
                    {reply.actions.map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        className={`vw-btn vw-btn-xs ${
                          act.kind === 'navigate' ? 'vw-btn-primary' : 'vw-btn-secondary'
                        }`}
                        data-testid={act.id}
                        onClick={() => handleActionClick(act)}
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <div ref={feedEndRef} />
        </div>

        <form className="vw-ask-composer" onSubmit={handleFormSubmit}>
          <div className="vw-ask-quick-bar" data-testid="ask-quick-create-bar">
            <span className="muted" style={{ fontSize: 10, fontWeight: 700 }}>Quick Cards:</span>
            {allowFinancials && (
              <button
                type="button"
                className="vw-ask-quick-pill"
                data-testid="quick-card-discrepancy"
                onClick={() => spawnQuickActionCard('discrepancy_watchdog')}
              >
                + Discrepancy Alert
              </button>
            )}
            <button
              type="button"
              className="vw-ask-quick-pill"
              data-testid="quick-card-weight"
              onClick={() => spawnQuickActionCard('weight_watchdog')}
            >
              + Weight Watchdog
            </button>
            <button
              type="button"
              className="vw-ask-quick-pill"
              data-testid="quick-card-ticket"
              onClick={() => spawnQuickActionCard('support_ticket')}
            >
              + Support Ticket
            </button>
          </div>
          {dictation.error && <div className="vw-alert-warn">{dictation.error}</div>}
          <div className="vw-ask-input-row">
            <input
              type="text"
              className="vw-input"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={
                locale === 'es'
                  ? 'Pregúntame cualquier cosa o pide abrir un módulo…'
                  : 'Ask me anything or request a module…'
              }
              aria-label={locale === 'es' ? 'Pregunta a VeriWaste' : 'Ask VeriWaste'}
              data-testid="ask-input"
              disabled={busy}
            />
            {dictation.supported && (
              <button
                type="button"
                className={`vw-btn vw-btn-sm ${
                  dictation.listening ? 'vw-btn-danger' : 'vw-btn-secondary'
                }`}
                onClick={dictation.listening ? dictation.stop : dictation.start}
                title={locale === 'es' ? 'Dictado por voz (mismo flujo de texto)' : 'Voice dictation'}
                data-testid="ask-speak-btn"
              >
                {dictation.listening ? (
                  <>
                    <MicOff size={14} aria-hidden="true" />
                    {locale === 'es' ? 'Parar' : 'Stop'}
                  </>
                ) : (
                  <>
                    <Mic size={14} aria-hidden="true" />
                    {locale === 'es' ? 'Hablar' : 'Speak'}
                  </>
                )}
              </button>
            )}
            <button
              type="submit"
              className="vw-btn vw-btn-primary vw-btn-sm"
              disabled={busy || !inputValue.trim()}
              aria-label={locale === 'es' ? 'Enviar pregunta' : 'Send question'}
              data-testid="ask-submit-btn"
            >
              <Send size={14} aria-hidden="true" />
            </button>
          </div>
        </form>
      </aside>
    </>
  );
}
