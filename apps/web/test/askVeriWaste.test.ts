import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  AuditDetailResponse,
  AuditListItem,
  AuditOperationalView,
  AuthMeResponse,
  DisputeAction,
  Site,
} from '@veriwaste/contracts';
import {
  detectUnsupportedAutomationRequest,
  evaluateInvoiceDiscrepancyWatchdog,
  parseWatchdogUtterance,
} from '@veriwaste/domain';
import {
  ASSISTANT_DESTINATIONS,
  getDestinationById,
  type AssistantAppControllers,
} from '../src/assistant/destinations';
import {
  assistantClaimedCardReady,
  buildLocalActionProposal,
  buildQuickProposalForType,
  classifyVoiceConfirmationResponse,
  extractAuthorizedSiteFromUtterance,
  isCardFollowUpOrRetryRequest,
  looksLikeActionRequest,
} from '../src/assistant/askActionHelpers';
import {
  classifyDisputeDeliveryState,
  runAskDecisionTree,
  type AskDataClient,
} from '../src/assistant/askEngine';
import {
  cancelLiveAudio,
  prepareAudioSessionForListening,
  routeAudioToLoudspeaker,
  speakAssistantText,
  unlockLiveAudio,
} from '../src/assistant/liveAudioPlayer';
import { parseRealtimeServerEvent } from '../src/assistant/useLiveVoiceConversation';
import { AskVeriWastePanel } from '../src/components/AskVeriWastePanel';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SITE_1_ID = '33333333-3333-4333-8333-333333333331';
const SITE_2_ID = '33333333-3333-4333-8333-333333333332';
const AUDIT_FIN_ID = '44444444-4444-4444-8444-444444444441';
const AUDIT_QUEUED_ID = '44444444-4444-4444-8444-444444444442';
const REV_ID = '55555555-5555-4555-8555-555555555551';
const OBJ_ID = '66666666-6666-4666-8666-666666666661';
const LINE_1_ID = '77777777-7777-4777-8777-777777777771';
const FND_1_ID = '88888888-8888-4888-8888-888888888881';
const DISP_1_ID = '99999999-9999-4999-8999-999999999991';
const RUN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const ADMIN_SESSION: AuthMeResponse = {
  user: { id: USER_ID, email: 'admin@synthetic.test', display_name: 'Admin User' },
  org: {
    id: ORG_ID,
    slug: 'synthetic-org',
    name: 'Synthetic Bay Co',
    currency: 'USD',
    timezone: 'America/Los_Angeles',
    is_synthetic: true,
  },
  role: 'admin_smartwaste',
  csrf_token: 'csrf-123',
  site_ids: [SITE_1_ID, SITE_2_ID],
};

const SITE_OPS_SESSION: AuthMeResponse = {
  ...ADMIN_SESSION,
  role: 'site_ops',
  site_ids: [SITE_1_ID],
};

const SITES: Site[] = [
  {
    id: SITE_1_ID,
    org_id: ORG_ID,
    vendor_account_number: 'ACC-001',
    vendor_name: 'Recology SF',
    name: 'Dock A',
    address_line1: '100 Main St',
    city: 'San Francisco',
    state: 'CA',
    postal_code: '94105',
    customer_class: 'commercial',
    has_compactor: false,
    bins_config: [],
    service_config: {
      weekend_service: false,
      excess_cardboard_basis: null,
      service_days: ['Mon'],
      evergreen_notice_days: 60,
      renewal_effective_date: null,
      credit_window_days: 30,
      proration_weight: 1,
    },
    effective_from: '2026-01-01',
    effective_to: null,
    created_at: '2026-01-01T00:00:00Z',
  },
];

function makeDispute(overrides: Partial<DisputeAction>): DisputeAction {
  return {
    id: DISP_1_ID,
    org_id: ORG_ID,
    site_id: SITE_1_ID,
    audit_id: AUDIT_FIN_ID,
    revision_number: 1,
    status: 'draft',
    finding_ids: [FND_1_ID],
    package_payload: {
      account_number: 'ACC-001',
      vendor_name: 'Recology SF',
      site_id: SITE_1_ID,
      site_name: 'Dock A',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      currency: 'USD',
      lines: [],
      total_claimed_minor: 10000,
      requested_action: 'Issue $100.00 credit',
      recipient_email: 'billing@recology-demo.local',
      attachment_object_ids: [],
    },
    package_digest: 'a'.repeat(64),
    recipient_email: 'billing@recology-demo.local',
    recipient_channel: 'local_mailbox',
    expected_version: 1,
    approved_by: USER_ID,
    approved_at: '2026-11-01T10:00:00Z',
    sent_at: null,
    external_ref: null,
    claimed_minor: 10000,
    credited_minor: 0,
    surplus_minor: 0,
    denial_reason: null,
    created_at: '2026-11-01T09:00:00Z',
    updated_at: '2026-11-01T09:00:00Z',
    ...overrides,
  };
}

const AUDITS: AuditListItem[] = [
  {
    id: AUDIT_FIN_ID,
    org_id: ORG_ID,
    site_id: SITE_1_ID,
    vendor_name: 'Recology SF',
    vendor_account_number: 'ACC-001',
    invoice_number: 'VW-FIN-01',
    latest_revision: 1,
    billing_period_start: '2026-10-01',
    billing_period_end: '2026-10-31',
    invoice_issue_date: '2026-11-01',
    total_billed_minor: 70000,
    total_expected_minor: 60000,
    total_delta_minor: 10000,
    status: 'disputed',
    active_run_id: RUN_ID,
    calculation_manifest: {},
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-01T10:00:00Z',
    buckets: {
      possible_minor: 14500,
      validated_minor: 10000,
      reclaimed_minor: 10000,
      credited_minor: 4000,
      prospective_annual_minor: 0,
    },
    has_risk_lt_7d: false,
    missing_evidence_count: 1,
  },
  {
    id: AUDIT_QUEUED_ID,
    org_id: ORG_ID,
    site_id: SITE_1_ID,
    vendor_name: 'Republic Bay',
    vendor_account_number: 'REP-02',
    invoice_number: 'INV-QUEUED-02',
    latest_revision: 1,
    billing_period_start: '2026-11-01',
    billing_period_end: '2026-11-30',
    invoice_issue_date: '2026-12-01',
    total_billed_minor: 25000,
    total_expected_minor: 20000,
    total_delta_minor: 5000,
    status: 'disputed',
    active_run_id: RUN_ID,
    calculation_manifest: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    buckets: {
      possible_minor: 5000,
      validated_minor: 5000,
      reclaimed_minor: 5000,
      credited_minor: 0,
      prospective_annual_minor: 0,
    },
    has_risk_lt_7d: true,
    missing_evidence_count: 0,
  },
];

const FIN_DETAIL: AuditDetailResponse = {
  audit: AUDITS[0]!,
  buckets: AUDITS[0]!.buckets,
  revisions: [
    {
      id: REV_ID,
      org_id: ORG_ID,
      audit_id: AUDIT_FIN_ID,
      revision_number: 1,
      object_id: OBJ_ID,
      object_sha256: 'b'.repeat(64),
      prior_balance_minor: 0,
      current_charges_minor: 70000,
      taxes_minor: 0,
      discounts_minor: 0,
      payments_minor: 0,
      credits_minor: 4000,
      adjustments_minor: 0,
      total_due_minor: 66000,
      extracted_payload: null,
      manifest: null,
      created_at: '2026-11-01T10:00:00Z',
    },
  ],
  lines: [
    {
      id: LINE_1_ID,
      org_id: ORG_ID,
      audit_id: AUDIT_FIN_ID,
      revision_id: REV_ID,
      line_number: 1,
      service_date: '2026-10-15',
      stream: 'trash',
      description: 'Compactor Base Service Overcharge',
      quantity: 1,
      unit: 'mo',
      billed_minor: 70000,
      expected_minor: 60000,
      delta_minor: 10000,
      currency: 'USD',
      rule_id: 'CONTRACT_BASE_CAP',
      rule_version: '1.0',
      applied_base_minor: 60000,
      calculation_steps: [],
      citations: [
        {
          source_type: 'contract_rule',
          source_id: 'CONTRACT_BASE_CAP',
          page_number: 2,
          clause_text: 'Base capped at $600.00.',
          label: 'p. 2 §4.1',
        },
      ],
      evidence_status: 'verified',
      priority_score: 90,
      approval_required: false,
      eligibility_deadline: '2026-12-01',
      deadline_status: 'eligible',
      is_proxy_rate: false,
      abstained: false,
      abstention_reason: null,
    },
  ],
  findings: [],
  evidence_links: [],
  disputes: [
    makeDispute({
      status: 'credited_partial',
      recipient_channel: 'local_mailbox',
      external_ref: 'sandbox:ob-1',
      claimed_minor: 10000,
      credited_minor: 4000,
    }),
  ],
  allowed_actions: ['create_dispute'],
};

const QUEUED_DETAIL: AuditDetailResponse = {
  ...FIN_DETAIL,
  audit: AUDITS[1]!,
  buckets: AUDITS[1]!.buckets,
  disputes: [
    makeDispute({
      audit_id: AUDIT_QUEUED_ID,
      status: 'queued',
      recipient_channel: 'email',
      claimed_minor: 5000,
      credited_minor: 0,
    }),
  ],
};

function makeDataClient(): AskDataClient {
  return {
    listAudits: async () => AUDITS,
    getAuditDetail: async (id) => (id === AUDIT_QUEUED_ID ? QUEUED_DETAIL : FIN_DETAIL),
    listMailbox: async () => [],
  };
}

describe('Preguntar a VeriWaste — Typed Directory, Decision Tree, Status Distinction & RBAC', () => {
  it('exposes all 7 typed destinations with EN/ES names, phrases, permissions, params & app controllers', () => {
    expect(ASSISTANT_DESTINATIONS.map((d) => d.id)).toEqual([
      'documents_contracts',
      'fieldscan',
      'cases_evidence',
      'compliance_deposits',
      'ai_oversight',
      'support_tickets',
      'watchdog_center',
    ]);

    const controllers: AssistantAppControllers = {
      openDocuments: vi.fn(),
      openFieldScan: vi.fn(),
      openCases: vi.fn(),
      openCompliance: vi.fn(),
      openAiOversight: vi.fn(),
      openSupportTickets: vi.fn(),
      openWatchdogCenter: vi.fn(),
    };

    getDestinationById('documents_contracts').open(controllers, { documentsSubTab: 'contracts' });
    getDestinationById('fieldscan').open(controllers, { captureMode: 'fieldscan' });
    getDestinationById('cases_evidence').open(controllers, { auditId: AUDIT_FIN_ID, casesSubTab: 'evidence' });
    getDestinationById('compliance_deposits').open(controllers, { complianceSubTab: 'deposits' });
    getDestinationById('ai_oversight').open(controllers, { aiSubTab: 'traces' });
    getDestinationById('support_tickets').open(controllers, { ticketId: 'tkt-1' });
    getDestinationById('watchdog_center').open(controllers, { siteId: SITE_1_ID });

    expect(controllers.openDocuments).toHaveBeenCalledWith('contracts');
    expect(controllers.openFieldScan).toHaveBeenCalledWith('fieldscan');
    expect(controllers.openCases).toHaveBeenCalledWith({ auditId: AUDIT_FIN_ID, subTab: 'evidence' });
    expect(controllers.openCompliance).toHaveBeenCalledWith('deposits');
    expect(controllers.openAiOversight).toHaveBeenCalledWith({
      traceId: undefined,
      auditId: undefined,
      subTab: 'traces',
    });
    expect(controllers.openSupportTickets).toHaveBeenCalledWith({ ticketId: 'tkt-1' });
    expect(controllers.openWatchdogCenter).toHaveBeenCalledWith({ siteId: SITE_1_ID });
  });

  it('distinguishes saved, queued, sent_sandbox, sent_unacknowledged, acknowledged, and credited; affirms central receipt ONLY on acknowledged', () => {
    const saved = classifyDisputeDeliveryState(makeDispute({ status: 'approved' }));
    expect(saved.code).toBe('saved');
    expect(saved.hasCentralReceipt).toBe(false);

    const queued = classifyDisputeDeliveryState(makeDispute({ status: 'queued', recipient_channel: 'email' }));
    expect(queued.code).toBe('queued');
    expect(queued.hasCentralReceipt).toBe(false);

    const sandbox = classifyDisputeDeliveryState(
      makeDispute({ status: 'sent', recipient_channel: 'local_mailbox', external_ref: 'sandbox:ob-1' })
    );
    expect(sandbox.code).toBe('sent_sandbox');
    expect(sandbox.hasCentralReceipt).toBe(false);

    const sentNoAck = classifyDisputeDeliveryState(
      makeDispute({ status: 'sent', recipient_channel: 'email', external_ref: null })
    );
    expect(sentNoAck.code).toBe('sent_unacknowledged');
    expect(sentNoAck.hasCentralReceipt).toBe(false);

    const acknowledged = classifyDisputeDeliveryState(
      makeDispute({ status: 'acknowledged', recipient_channel: 'email', external_ref: 'ack:central-77' })
    );
    expect(acknowledged.code).toBe('acknowledged');
    expect(acknowledged.hasCentralReceipt).toBe(true);

    const creditedSandbox = classifyDisputeDeliveryState(
      makeDispute({
        status: 'credited_partial',
        recipient_channel: 'local_mailbox',
        external_ref: 'sandbox:ob-1',
        claimed_minor: 10000,
        credited_minor: 4000,
      })
    );
    expect(creditedSandbox.code).toBe('credited');
    expect(creditedSandbox.hasCentralReceipt).toBe(false);
  });

  it('handles "¿Dónde hago esto?" vs imperative "Abre…" across all 5 destinations without unauthorized navigation', async () => {
    const ctx = {
      session: ADMIN_SESSION,
      locale: 'es' as const,
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: makeDataClient(),
    };

    const whereContracts = await runAskDecisionTree('¿Dónde subo y reviso un contrato?', ctx);
    expect(whereContracts.intent).toBe('where_to_do');
    expect(whereContracts.autoNavigate).toBeUndefined();
    expect(whereContracts.actions[0]?.destinationId).toBe('documents_contracts');
    expect(whereContracts.actions[0]?.params?.documentsSubTab).toBe('contracts');

    const openFieldScan = await runAskDecisionTree('Abre FieldScan', ctx);
    expect(openFieldScan.intent).toBe('open_destination');
    expect(openFieldScan.autoNavigate?.destinationId).toBe('fieldscan');

    const openCompliance = await runAskDecisionTree('Abre Fianzas y cumplimiento', ctx);
    expect(openCompliance.intent).toBe('open_destination');
    expect(openCompliance.autoNavigate?.destinationId).toBe('compliance_deposits');
    expect(openCompliance.autoNavigate?.params?.complianceSubTab).toBe('deposits');

    const openAi = await runAskDecisionTree('Abre Supervisión de IA', ctx);
    expect(openAi.intent).toBe('open_destination');
    expect(openAi.autoNavigate?.destinationId).toBe('ai_oversight');
  });

  it('answers "¿Qué pasó con este caso?" with finding, discrepancy, credit, source, Abrir caso and Ver evidencia', async () => {
    const reply = await runAskDecisionTree('¿Qué pasó con VW-FIN-01?', {
      session: ADMIN_SESSION,
      locale: 'es',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: makeDataClient(),
    });

    expect(reply.intent).toBe('case_status');
    expect(reply.text).toContain('$100.00');
    expect(reply.text).toContain('$40.00');
    expect(reply.text).toContain('$60.00');
    expect(reply.text).toContain('sin confirmación');
    expect(reply.source).toContain('vw-audits (get_audit_detail)');
    expect(reply.source).toContain('p. 2 §4.1');
    expect(reply.actions.map((a) => a.label)).toEqual(['Abrir caso', 'Ver evidencia']);
  });

  it('reports queued claims honestly without claiming central receipt and disambiguates ambiguous queries', async () => {
    const queuedReply = await runAskDecisionTree('¿Qué pasó con INV-QUEUED-02?', {
      session: ADMIN_SESSION,
      locale: 'es',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      dataClient: makeDataClient(),
    });
    expect(queuedReply.intent).toBe('case_status');
    expect(queuedReply.caseSummary?.disputeStates[0]?.code).toBe('queued');
    expect(queuedReply.caseSummary?.disputeStates[0]?.hasCentralReceipt).toBe(false);
    expect(queuedReply.text).toContain('En cola de envío');

    const ambiguousReply = await runAskDecisionTree('¿Qué pasó con el caso?', {
      session: ADMIN_SESSION,
      locale: 'es',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      dataClient: makeDataClient(),
    });
    expect(ambiguousReply.intent).toBe('disambiguate_case');
    expect(ambiguousReply.actions.length).toBe(2);
    expect(ambiguousReply.text).toContain('factura');
  });

  it('enforces RBAC on unauthorized destinations, preserves redacted site_ops case lookup, and refuses mutations', async () => {
    const deniedAi = await runAskDecisionTree('Abre Supervisión de IA', {
      session: SITE_OPS_SESSION,
      locale: 'es',
      sites: SITES,
      audits: [],
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      dataClient: makeDataClient(),
    });
    expect(deniedAi.intent).toBe('permission_denied');
    expect(deniedAi.autoNavigate).toBeUndefined();
    expect(deniedAi.actions).toHaveLength(0);

    const deniedDeposits = await runAskDecisionTree('Abre Fianzas y Pagos', {
      session: SITE_OPS_SESSION,
      locale: 'es',
      sites: SITES,
      audits: [],
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      dataClient: makeDataClient(),
    });
    expect(deniedDeposits.intent).toBe('permission_denied');
    expect(deniedDeposits.autoNavigate).toBeUndefined();

    const redactedDetail: AuditOperationalView = {
      audit_id: AUDIT_FIN_ID,
      site_id: SITE_1_ID,
      status: 'disputed',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      evidence_links: [],
      financials_redacted: true,
    };
    const opsCaseReply = await runAskDecisionTree('¿Qué pasó con este caso?', {
      session: SITE_OPS_SESSION,
      locale: 'es',
      sites: SITES,
      audits: [],
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: {
        listAudits: async () => [],
        getAuditDetail: async () => redactedDetail,
      },
    });
    expect(opsCaseReply.intent).toBe('case_status');
    expect(opsCaseReply.caseSummary?.redacted).toBe(true);
    expect(opsCaseReply.text).not.toContain('$100.00');
    expect(opsCaseReply.text).toContain('redactados');

    // Site isolation: site_ops querying an audit at unauthorized SITE_2_ID
    const forbiddenSiteReply = await runAskDecisionTree('¿Qué pasó con este caso?', {
      session: SITE_OPS_SESSION,
      locale: 'es',
      sites: SITES,
      audits: [],
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: {
        listAudits: async () => [],
        getAuditDetail: async () => ({ ...redactedDetail, site_id: SITE_2_ID }),
      },
    });
    expect(forbiddenSiteReply.intent).toBe('permission_denied');

    const mutationRefusal = await runAskDecisionTree('Aprueba la disputa ahora', {
      session: ADMIN_SESSION,
      locale: 'es',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: makeDataClient(),
    });
    expect(mutationRefusal.intent).toBe('read_only_refusal');
    expect(mutationRefusal.autoNavigate).toBeUndefined();
  });

  it('renders AskVeriWastePanel SSR markup cleanly with close control and text composer', () => {
    const html = renderToStaticMarkup(
      createElement(AskVeriWastePanel, {
        open: true,
        locale: 'es',
        session: ADMIN_SESSION,
        sites: SITES,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: AUDIT_FIN_ID,
        onClose: () => {},
        onExecuteNavigation: () => {},
      })
    );
    expect(html).toContain('Preguntar a VeriWaste');
    expect(html).toContain('ask-close-btn');
    expect(html).toContain('ask-input');
    expect(html).toContain('ask-live-toggle-btn');
    expect(html).toContain('ask-speak-msg-btn');
  });

  it('surfaces backend model label from AskLlmResult objects in runAskDecisionTree', async () => {
    const reply = await runAskDecisionTree('Explícame qué hace VeriWaste', {
      session: ADMIN_SESSION,
      locale: 'es',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: {
        ...makeDataClient(),
        invokeLlm: async () => ({
          text: 'VeriWaste audita facturas y verifica evidencia de campo.',
          model: 'gemini_3_8_flash',
        }),
      },
    });
    expect(reply.intent).toBe('live_ai');
    expect(reply.source).toContain('gemini_3_8_flash');
  });

  it('plays AI TTS primary audio via AudioContext and falls back cleanly to browser speechSynthesis', async () => {
    const g = globalThis as unknown as {
      window?: Record<string, unknown>;
      SpeechSynthesisUtterance?: unknown;
    };
    const origWindow = g.window;
    const origUttCtor = g.SpeechSynthesisUtterance;

    try {
      // 1. Primary AI TTS via mocked AudioContext when HTMLAudio is absent
      let bufferStarted = false;
      class MockAudioContext {
        state = 'running';
        destination = {};
        async resume() {
          this.state = 'running';
        }
        async decodeAudioData() {
          return { duration: 0.2 };
        }
        createBufferSource() {
          const src = {
            buffer: null,
            onended: null as null | (() => void),
            connect() {},
            start() {
              bufferStarted = true;
              setTimeout(() => src.onended?.(), 5);
            },
            stop() {},
            disconnect() {},
          };
          return src;
        }
      }

      const spokenUtterances: Array<{ text: string; lang: string; voice?: { name: string } }> = [];
      class MockUtterance {
        text: string;
        lang = '';
        rate = 1;
        volume = 1;
        voice: { name: string } | undefined;
        onstart: null | (() => void) = null;
        onend: null | (() => void) = null;
        onerror: null | ((ev: unknown) => void) = null;
        constructor(t: string) {
          this.text = t;
        }
      }

      const mockWindow: Record<string, unknown> = {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        AudioContext: MockAudioContext,
        SpeechSynthesisUtterance: MockUtterance,
        speechSynthesis: {
          speaking: false,
          pending: false,
          paused: false,
          getVoices: () => [{ name: 'Paulina', lang: 'es-MX', localService: true }],
          resume: () => {},
          cancel: () => {},
          speak: (u: MockUtterance) => {
            spokenUtterances.push({ text: u.text, lang: u.lang, voice: u.voice });
            u.onstart?.();
            setTimeout(() => u.onend?.(), 5);
          },
        },
      };

      g.window = mockWindow;
      g.SpeechSynthesisUtterance = MockUtterance;

      const aiOutcome = await speakAssistantText('Hola, **VW-FIN-01** tiene un reclamo.', {
        locale: 'es',
        synthesizeSpeech: async () => ({
          audioBase64: btoa('ID3mockmp3bytes'),
          mimeType: 'audio/mpeg',
          model: 'gpt_4o_mini_tts',
          voice: 'nova',
        }),
      });

      expect(bufferStarted).toBe(true);
      expect(aiOutcome.played).toBe(true);
      expect(aiOutcome.engine).toBe('ai_tts');
      expect(aiOutcome.modelLabel).toBe('gpt_4o_mini_tts (nova)');
      expect(spokenUtterances).toHaveLength(0);

      // 2. Fallback to browser SpeechSynthesis when synthesizeSpeech returns null
      const fallbackOutcome = await speakAssistantText('Respuesta en voz de respaldo.', {
        locale: 'es',
        synthesizeSpeech: async () => null,
      });

      expect(fallbackOutcome.played).toBe(true);
      expect(fallbackOutcome.engine).toBe('browser_tts');
      expect(spokenUtterances).toHaveLength(1);
      expect(spokenUtterances[0]?.text).toBe('Respuesta en voz de respaldo.');
      expect(spokenUtterances[0]?.voice?.name).toBe('Paulina');

      cancelLiveAudio();
    } finally {
      g.window = origWindow;
      g.SpeechSynthesisUtterance = origUttCtor;
    }
  });

  it('uses Base44 Core.InvokeLLM for open conversational LIVE questions while preserving RBAC scoping', async () => {
    const promptsSeen: string[] = [];
    const reply = await runAskDecisionTree('Hola, explícamelo en resumen ejecutivo por favor', {
      session: ADMIN_SESSION,
      locale: 'es',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: {
        ...makeDataClient(),
        invokeLlm: async (prompt) => {
          promptsSeen.push(prompt);
          return 'Tienes el caso VW-FIN-01 abierto en Dock A. Puedes consultarlo en Casos y evidencia.';
        },
      },
    });

    expect(reply.intent).toBe('live_ai');
    expect(reply.text).toContain('VW-FIN-01');
    expect(reply.source).toContain('Core.InvokeLLM');

    // site_ops prompt must NOT expose financial invoice codes/amounts
    const opsPrompts: string[] = [];
    const opsReply = await runAskDecisionTree('Hola, ¿cómo empiezo mi turno hoy?', {
      session: SITE_OPS_SESSION,
      locale: 'es',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      dataClient: {
        ...makeDataClient(),
        invokeLlm: async (prompt) => {
          opsPrompts.push(prompt);
          return 'Puedes iniciar tu turno en FieldScan para capturar fotos de contenedores.';
        },
      },
    });
    expect(opsReply.intent).toBe('live_ai');
    expect(opsPrompts[0]).not.toContain('VW-FIN-01');
    expect(opsPrompts[0]).not.toContain('$100');

    // Regression: conceptual questions mentioning RSCO, disputes/credits, or FieldScan must reach Core.InvokeLLM (NOT hardcoded routing)
    for (const conceptualQ of [
      '¿Qué es RSCO y cómo aplica a mi edificio?',
      'Explícame qué significa una disputa y un crédito parcial',
      '¿Cómo funciona FieldScan en un muelle sin internet?',
    ]) {
      let called = false;
      const conceptualRes = await runAskDecisionTree(conceptualQ, {
        session: ADMIN_SESSION,
        locale: 'es',
        sites: SITES,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: AUDIT_FIN_ID,
        dataClient: {
          ...makeDataClient(),
          invokeLlm: async () => {
            called = true;
            return `Respuesta IA en vivo para: ${conceptualQ}`;
          },
        },
      });
      expect(called).toBe(true);
      expect(conceptualRes.intent).toBe('live_ai');
      expect(conceptualRes.source).toContain('Core.InvokeLLM');
    }
  });

  it('preserves silent unlock playback across cancelLiveAudio and resolves active playback promptly on cancel', async () => {
    const g = globalThis as unknown as {
      window?: Record<string, unknown>;
      SpeechSynthesisUtterance?: unknown;
    };
    const origWindow = g.window;
    const origUttCtor = g.SpeechSynthesisUtterance;

    try {
      let pauseCalls = 0;
      let playCalls = 0;

      class MockAudioEl {
        preload = '';
        muted = false;
        volume = 1;
        src = '';
        paused = true;
        currentTime = 0;
        onended: null | (() => void) = null;
        onerror: null | (() => void) = null;
        setAttribute() {}
        async play() {
          playCalls += 1;
          this.paused = false;
        }
        pause() {
          pauseCalls += 1;
          this.paused = true;
        }
      }

      class NeverEndingUtterance {
        text: string;
        lang = '';
        rate = 1;
        volume = 1;
        onstart: null | (() => void) = null;
        onend: null | (() => void) = null;
        onerror: null | ((ev: unknown) => void) = null;
        constructor(t: string) {
          this.text = t;
        }
      }

      g.window = {
        Audio: MockAudioEl,
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        SpeechSynthesisUtterance: NeverEndingUtterance,
        speechSynthesis: {
          speaking: false,
          pending: false,
          paused: false,
          getVoices: () => [],
          resume: () => {},
          cancel: () => {},
          speak: () => {
            // Deliberately never fires onend/onerror unless cancelLiveAudio resolves it
          },
        },
      };
      g.SpeechSynthesisUtterance = NeverEndingUtterance;

      // 1. unlockLiveAudio() followed by cancelLiveAudio() must NOT pause the silent unlock playback
      unlockLiveAudio();
      cancelLiveAudio();
      expect(playCalls).toBe(1);
      expect(pauseCalls).toBe(0);

      // 2. cancelLiveAudio() during an active speakAssistantText resolves promptly without hanging
      const speakPromise = speakAssistantText('Texto largo en vivo.', {
        locale: 'es',
      });
      await new Promise((r) => setTimeout(r, 20));
      cancelLiveAudio();
      const outcome = await speakPromise;
      expect(outcome.played).toBe(false);
    } finally {
      g.window = origWindow;
      g.SpeechSynthesisUtterance = origUttCtor;
    }
  });

  it('routes mobile audioSession to playback loudspeaker before speaking and avoids getUserMedia earpiece lock', async () => {
    const g = globalThis as unknown as {
      window?: Record<string, unknown>;
      SpeechSynthesisUtterance?: unknown;
    };
    const origWindow = g.window;
    const origUttCtor = g.SpeechSynthesisUtterance;
    const sessionHistory: string[] = [];
    const mockAudioSession = {
      _type: 'play-and-record',
      get type() {
        return this._type;
      },
      set type(val: string) {
        this._type = val;
        sessionHistory.push(val);
      },
    };
    vi.stubGlobal('navigator', { audioSession: mockAudioSession });

    try {
      let typeWhenSpoken = '';
      class UtteranceStub {
        text: string;
        lang = '';
        rate = 1;
        volume = 1;
        onstart: null | (() => void) = null;
        onend: null | (() => void) = null;
        onerror: null | ((ev: unknown) => void) = null;
        constructor(t: string) {
          this.text = t;
        }
      }

      g.window = {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        SpeechSynthesisUtterance: UtteranceStub,
        speechSynthesis: {
          speaking: false,
          pending: false,
          paused: false,
          getVoices: () => [],
          resume: () => {},
          cancel: () => {},
          speak: (u: UtteranceStub) => {
            typeWhenSpoken = mockAudioSession.type;
            u.onstart?.();
            setTimeout(() => u.onend?.(), 5);
          },
        },
      };
      g.SpeechSynthesisUtterance = UtteranceStub;

      prepareAudioSessionForListening();
      expect(mockAudioSession.type).toBe('auto');

      routeAudioToLoudspeaker();
      expect(mockAudioSession.type).toBe('playback');

      // Simulate OS switching back to auto during recognition, then speaking switches back to playback
      prepareAudioSessionForListening();
      expect(mockAudioSession.type).toBe('auto');

      const out = await speakAssistantText('Hello, this is VeriWaste Live.', { locale: 'en' });
      expect(out.played).toBe(true);
      expect(typeWhenSpoken).toBe('playback');
      expect(sessionHistory).toContain('playback');
      expect(sessionHistory).toContain('auto');

      // Guardrail: WebRTC primary path uses echoCancellation + play-and-record audioSession
      const hookSrc = readFileSync(
        path.resolve(__dirname, '../src/assistant/useLiveVoiceConversation.ts'),
        'utf8'
      );
      expect(hookSrc).toContain('echoCancellation: true');
      expect(hookSrc).toContain("setAudioSessionMode('play-and-record')");
      expect(hookSrc).toContain("createDataChannel('oai-events')");
      cancelLiveAudio();
    } finally {
      vi.unstubAllGlobals();
      g.window = origWindow;
      g.SpeechSynthesisUtterance = origUttCtor;
    }
  });

  it('parses full-duplex oai-events WebRTC server messages accurately', () => {
    expect(
      parseRealtimeServerEvent(JSON.stringify({ type: 'input_audio_buffer.speech_started' }))
    ).toEqual({ kind: 'user_speech_started' });
    expect(
      parseRealtimeServerEvent(JSON.stringify({ type: 'input_audio_buffer.speech_stopped' }))
    ).toEqual({ kind: 'user_speech_stopped' });
    expect(
      parseRealtimeServerEvent(
        JSON.stringify({
          type: 'conversation.item.input_audio_transcription.completed',
          transcript: '  What happened with VW-FIN-01? ',
        })
      )
    ).toEqual({ kind: 'user_transcript', text: 'What happened with VW-FIN-01?' });
    expect(
      parseRealtimeServerEvent(
        JSON.stringify({
          type: 'response.audio_transcript.delta',
          response_id: 'resp-1',
          delta: 'Invoice VW-FIN-01 ',
        })
      )
    ).toEqual({
      kind: 'assistant_transcript_delta',
      responseId: 'resp-1',
      delta: 'Invoice VW-FIN-01 ',
    });
    expect(
      parseRealtimeServerEvent(
        JSON.stringify({
          type: 'response.audio_transcript.done',
          response_id: 'resp-1',
          transcript: 'Invoice VW-FIN-01 has a $100 discrepancy.',
        })
      )
    ).toEqual({
      kind: 'assistant_transcript_done',
      responseId: 'resp-1',
      text: 'Invoice VW-FIN-01 has a $100 discrepancy.',
    });
    expect(
      parseRealtimeServerEvent(JSON.stringify({ type: 'output_audio_buffer.stopped' }))
    ).toEqual({ kind: 'assistant_speaking_stopped' });

    // OAlive streaming transcript deltas & non-fatal startup/channel event filtering
    expect(
      parseRealtimeServerEvent(
        JSON.stringify({ type: 'session.input_transcript.delta', delta: ' What' })
      )
    ).toEqual({ kind: 'user_transcript_delta', delta: ' What' });

    expect(
      parseRealtimeServerEvent(
        JSON.stringify({ type: 'session.output_transcript.delta', delta: ' One invoice' })
      )
    ).toEqual({ kind: 'assistant_transcript_delta', responseId: 'oalive', delta: ' One invoice' });

    expect(
      parseRealtimeServerEvent(
        JSON.stringify({
          type: 'error',
          error: {
            type: 'invalid_request_error',
            code: 'responses_validation_failed',
            message:
              "Responses configuration validation failed: Error retrieving tool list from MCP server: 'app'. Http status code: 424 (Failed Dependency)",
            param: 'session.delegation.responses',
          },
        })
      )
    ).toEqual({ kind: 'ignored' });

    expect(
      parseRealtimeServerEvent(
        JSON.stringify({
          type: 'error',
          error: { code: 'event_not_allowed', message: 'This event is not allowed on the frontend data channel.' },
        })
      )
    ).toEqual({ kind: 'ignored' });

    expect(
      parseRealtimeServerEvent(JSON.stringify({ type: 'info', code: 'data_channel_permissions' }))
    ).toEqual({ kind: 'ignored' });

    expect(
      parseRealtimeServerEvent(JSON.stringify({ type: 'session.usage.updated' }))
    ).toEqual({ kind: 'ignored' });

    expect(
      parseRealtimeServerEvent(
        JSON.stringify({
          type: 'error',
          error: { code: 'session_expired', message: 'Session expired' },
        })
      )
    ).toEqual({ kind: 'error', message: 'Session expired' });
  });

  it('classifies LIVE voice confirmations, detects action requests, proposes confirmed tickets, and preserves dispute approval guard', async () => {
    expect(classifyVoiceConfirmationResponse('Yes, confirm')).toBe('confirm');
    expect(classifyVoiceConfirmationResponse('go ahead')).toBe('confirm');
    expect(classifyVoiceConfirmationResponse('sí, hazlo')).toBe('confirm');
    expect(classifyVoiceConfirmationResponse('cancel')).toBe('cancel');
    expect(classifyVoiceConfirmationResponse('no')).toBe('cancel');
    expect(classifyVoiceConfirmationResponse('Tell me more about this invoice')).toBe('none');

    expect(looksLikeActionRequest('Open a support ticket for VW-FIN-01 to request a billing correction')).toBe(
      true
    );
    expect(looksLikeActionRequest('Assign a corrective action for cardboard contamination')).toBe(true);
    expect(looksLikeActionRequest('What happened with VW-FIN-01?')).toBe(false);
    expect(looksLikeActionRequest('Aprueba la disputa ahora')).toBe(false);

    const localProp = buildLocalActionProposal(
      'Open a support ticket for VW-FIN-01 to request a billing correction',
      {
        session: ADMIN_SESSION,
        sites: SITES,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: AUDIT_FIN_ID,
      }
    );
    expect(localProp.has_action).toBe(true);
    expect(localProp.proposal?.action_type).toBe('create_support_ticket');
    expect(localProp.proposal?.requires_confirmation).toBe(true);
    expect(localProp.proposal?.invoice_number).toBe('VW-FIN-01');

    const treeReply = await runAskDecisionTree(
      'Open a support ticket for VW-FIN-01 to request a billing correction',
      {
        session: ADMIN_SESSION,
        locale: 'en',
        sites: SITES,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: AUDIT_FIN_ID,
        dataClient: makeDataClient(),
      }
    );
    expect(treeReply.intent).toBe('action_proposal');
    expect(treeReply.pendingAction?.action_type).toBe('create_support_ticket');
    expect(treeReply.pendingAction?.requires_confirmation).toBe(true);

    const openTicketsReply = await runAskDecisionTree('Open Support Tickets', {
      session: ADMIN_SESSION,
      locale: 'en',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: makeDataClient(),
    });
    expect(openTicketsReply.intent).toBe('open_destination');
    expect(openTicketsReply.autoNavigate?.destinationId).toBe('support_tickets');

    // Preserved safety invariant: direct financial dispute approval stays manual
    const disputeApproval = await runAskDecisionTree('Aprueba la disputa ahora', {
      session: ADMIN_SESSION,
      locale: 'en',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: makeDataClient(),
    });
    expect(disputeApproval.intent).toBe('read_only_refusal');
  });

  it('proposes Watchdog rules from ES/EN utterances, clarifies missing threshold/site, blocks foreign sites, and routes Watchdog Center navigation', async () => {
    const esUtterance = 'Avísame si hoy superamos los 200 kilos de residuos en este sitio';
    const enUtterance = 'Alert me if today we exceed 200 kg of waste at this site';

    expect(looksLikeActionRequest(esUtterance)).toBe(true);
    expect(looksLikeActionRequest(enUtterance)).toBe(true);
    expect(looksLikeActionRequest('Open Watchdog Center')).toBe(false);

    const esProposal = buildLocalActionProposal(esUtterance, {
      session: ADMIN_SESSION,
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      source: 'voice_live',
    });
    expect(esProposal.has_action).toBe(true);
    expect(esProposal.proposal?.action_type).toBe('create_watchdog_rule');
    expect(esProposal.proposal?.requires_confirmation).toBe(true);
    expect(esProposal.proposal?.threshold_kg).toBe(200);
    expect(esProposal.proposal?.site_id).toBe(SITE_1_ID);

    const enProposal = buildLocalActionProposal(enUtterance, {
      session: ADMIN_SESSION,
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      source: 'ask_chat',
    });
    expect(enProposal.has_action).toBe(true);
    expect(enProposal.proposal?.action_type).toBe('create_watchdog_rule');
    expect(enProposal.proposal?.threshold_kg).toBe(200);

    // Missing threshold triggers clarification instead of hallucinating a number
    const missingThreshold = await runAskDecisionTree(
      'Avísame si superamos el peso de residuos en este sitio',
      {
        session: ADMIN_SESSION,
        locale: 'en',
        sites: SITES,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: null,
        dataClient: makeDataClient(),
      }
    );
    expect(missingThreshold.intent).toBe('action_proposal');
    expect(missingThreshold.pendingAction).toBeUndefined();
    expect(missingThreshold.needsClarification?.missing_field).toBe('threshold_kg');

    // Follow-up reply completes clarification into typed proposal
    const completedFollowup = await runAskDecisionTree('200 kilos', {
      session: ADMIN_SESSION,
      locale: 'en',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      pendingClarification: missingThreshold.needsClarification,
      dataClient: makeDataClient(),
    });
    expect(completedFollowup.intent).toBe('action_proposal');
    expect(completedFollowup.pendingAction?.action_type).toBe('create_watchdog_rule');
    expect(completedFollowup.pendingAction?.threshold_kg).toBe(200);

    // Foreign / unauthorized site mention must be denied, not silently fallback
    const opsSession: AuthMeResponse = {
      ...ADMIN_SESSION,
      role: 'site_ops',
      site_ids: [SITE_1_ID],
    };
    const twoSites: Site[] = [
      ...SITES,
      { ...SITES[0]!, id: SITE_2_ID, name: 'South Annex' },
    ];
    const foreignDenied = buildLocalActionProposal(
      'Alert me if South Annex exceeds 200 kg of waste today',
      {
        session: opsSession,
        sites: twoSites,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: null,
      }
    );
    expect(foreignDenied.has_action).toBe(false);
    expect(foreignDenied.denied_reason).toContain('South Annex');

    // Pure navigation opens Watchdog Center
    const navWatchdog = await runAskDecisionTree('Open Watchdog Center', {
      session: ADMIN_SESSION,
      locale: 'en',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      dataClient: makeDataClient(),
    });
    expect(navWatchdog.intent).toBe('open_destination');
    expect(navWatchdog.autoNavigate?.destinationId).toBe('watchdog_center');
  });

  it('handles Spanish/English Invoice Discrepancy Watchdog proposals, evaluates discrepancies deterministically, and refuses unsupported email automation without LLM lies', async () => {
    // 1. Exact user Spanish discrepancy prompt parses cleanly into invoice_discrepancy watchdog
    const userPrompt =
      'Que me diga cada día, que me mande una alerta si es que aparece una discrepancia';
    const parsedExact = parseWatchdogUtterance(userPrompt, SITES, SITE_1_ID);
    expect(parsedExact.matched).toBe(true);
    expect(parsedExact.metric).toBe('invoice_discrepancy');
    expect(parsedExact.site_id).toBe(SITE_1_ID);
    expect(parsedExact.threshold_minor).toBe(0);

    const parsedDollar = parseWatchdogUtterance(
      'Que me avise si hay una discrepancia mayor a $50',
      SITES,
      SITE_1_ID
    );
    expect(parsedDollar.matched).toBe(true);
    expect(parsedDollar.metric).toBe('invoice_discrepancy');
    expect(parsedDollar.threshold_minor).toBe(5000);

    const prop = buildLocalActionProposal(userPrompt, {
      session: ADMIN_SESSION,
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      source: 'voice_live',
    });
    expect(prop.has_action).toBe(true);
    expect(prop.proposal?.action_type).toBe('create_watchdog_rule');
    expect(prop.proposal?.metric).toBe('invoice_discrepancy');
    expect(prop.proposal?.threshold_minor).toBe(0);

    // 2. Deterministic Invoice Discrepancy evaluator covers no_data, within_limit, alert_triggered, closed audits
    const noData = evaluateInvoiceDiscrepancyWatchdog({
      site_id: SITE_1_ID,
      civil_date: '2026-12-05',
      threshold_minor: 0,
      audits: [],
    });
    expect(noData.evaluation_state).toBe('no_data');
    expect(noData.exceeded).toBe(false);

    const withinLimit = evaluateInvoiceDiscrepancyWatchdog({
      site_id: SITE_1_ID,
      civil_date: '2026-12-05',
      threshold_minor: 15000,
      audits: [
        { id: AUDIT_FIN_ID, site_id: SITE_1_ID, invoice_number: 'VW-FIN-01', status: 'in_review', total_delta_minor: 10000 },
        { id: AUDIT_QUEUED_ID, site_id: SITE_1_ID, invoice_number: 'INV-CLOSED', status: 'closed', total_delta_minor: 50000 },
      ],
    });
    expect(withinLimit.evaluation_state).toBe('within_limit');
    expect(withinLimit.exceeded).toBe(false);

    const triggered = evaluateInvoiceDiscrepancyWatchdog({
      site_id: SITE_1_ID,
      civil_date: '2026-12-05',
      threshold_minor: 0,
      audits: [
        { id: AUDIT_FIN_ID, site_id: SITE_1_ID, invoice_number: 'VW-FIN-01', status: 'in_review', total_delta_minor: 10000 },
        { id: AUDIT_QUEUED_ID, site_id: SITE_1_ID, invoice_number: 'INV-CLEAN', status: 'CLEAN_NO_DISPUTE', total_delta_minor: 0 },
      ],
    });
    expect(triggered.evaluation_state).toBe('alert_triggered');
    expect(triggered.exceeded).toBe(true);
    expect(triggered.observed_minor).toBe(10000);
    expect(triggered.audit_ids).toEqual([AUDIT_FIN_ID]);
    expect(triggered.invoice_numbers).toEqual(['VW-FIN-01']);

    // 3. Unsupported email request refuses honestly BEFORE invokeLlm can hallucinate
    const emailReq = 'Mándame un correo todos los lunes con el resumen';
    expect(detectUnsupportedAutomationRequest(emailReq).unsupported).toBe(true);
    const invokeLlmSpy = vi.fn(async () => 'Sure, I will send it!');
    const emailReply = await runAskDecisionTree(emailReq, {
      session: ADMIN_SESSION,
      locale: 'es',
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: AUDIT_FIN_ID,
      dataClient: { ...makeDataClient(), invokeLlm: invokeLlmSpy },
    });
    expect(emailReply.intent).toBe('read_only_refusal');
    expect(invokeLlmSpy).not.toHaveBeenCalled();

    // 4. site_ops denied from creating invoice_discrepancy watchdog
    const opsSession: AuthMeResponse = { ...ADMIN_SESSION, role: 'site_ops', site_ids: [SITE_1_ID] };
    const opsDenied = buildLocalActionProposal(userPrompt, {
      session: opsSession,
      sites: SITES,
      audits: [],
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
    });
    expect(opsDenied.has_action).toBe(false);
    expect(opsDenied.denied_reason).toContain('cannot configure financial invoice discrepancy');

    // 5. AskVeriWastePanel renders Chat Reply Only badge for plain live_ai replies & realtime transcription parses completion event
    const panelHtml = renderToStaticMarkup(
      createElement(AskVeriWastePanel, {
        open: true,
        locale: 'en',
        session: ADMIN_SESSION,
        sites: SITES,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: AUDIT_FIN_ID,
        onClose: () => {},
        onExecuteNavigation: () => {},
        initialEntries: [
          {
            id: 'ai-1',
            role: 'assistant',
            text: 'RSCO applies when landfill waste is tracked.',
            time: '12:00',
            reply: { intent: 'live_ai', text: 'RSCO applies when landfill waste is tracked.', actions: [] },
          },
        ],
      })
    );
    expect(panelHtml).toContain('ask-chat-only-badge');
    expect(panelHtml).toContain('Chat Reply Only');

    const completedEvt = parseRealtimeServerEvent(
      JSON.stringify({
        type: 'conversation.item.input_audio_transcription.completed',
        transcript: 'Avísame si aparece una discrepancia',
      })
    );
    expect(completedEvt).toEqual({
      kind: 'user_transcript',
      text: 'Avísame si aparece una discrepancia',
    });

    // 6. Natural ES & EN voice confirmations, invoice monitoring phrasing, and LIVE Voice+Action Bridge labels
    for (const phrase of [
      'Sí, por favor',
      'Sí, créalo',
      'Actívalo',
      'Claro, hazlo',
      'Perfecto, adelante',
      'Yes, please',
      'Yes, create it',
      'Go ahead and create it',
      'Activate it',
    ]) {
      expect(classifyVoiceConfirmationResponse(phrase)).toBe('confirm');
    }
    for (const rejectPhrase of ['No lo crees', 'No lo hagas', 'Espera', 'Cancela']) {
      expect(classifyVoiceConfirmationResponse(rejectPhrase)).toBe('cancel');
    }

    const invoiceWatchParsed = parseWatchdogUtterance(
      'Vigila mis facturas cada día y avísame si me cobran de más',
      SITES,
      SITE_1_ID
    );
    expect(invoiceWatchParsed.matched).toBe(true);
    expect(invoiceWatchParsed.metric).toBe('invoice_discrepancy');
    expect(invoiceWatchParsed.site_id).toBe(SITE_1_ID);

    const opsRetargetSession: AuthMeResponse = {
      ...ADMIN_SESSION,
      role: 'site_ops',
      site_ids: [SITE_1_ID],
    };
    const twoSitesForRetarget: Site[] = [
      ...SITES,
      { ...SITES[0]!, id: SITE_2_ID, name: 'SoMa Annex' },
    ];
    expect(
      extractAuthorizedSiteFromUtterance('Créalo en SoMa Annex', twoSitesForRetarget, ADMIN_SESSION)
        ?.id
    ).toBe(SITE_2_ID);
    expect(
      extractAuthorizedSiteFromUtterance(
        'Créalo en SoMa Annex',
        twoSitesForRetarget,
        opsRetargetSession
      )
    ).toBeNull();

    const liveBridgeHtml = renderToStaticMarkup(
      createElement(AskVeriWastePanel, {
        open: true,
        locale: 'en',
        session: ADMIN_SESSION,
        sites: SITES,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: AUDIT_FIN_ID,
        onClose: () => {},
        onExecuteNavigation: () => {},
        initialEntries: [
          {
            id: 'live-bridge-1',
            role: 'assistant',
            text: 'Prepared the confirmation card on screen.',
            time: '12:01',
            reply: {
              intent: 'live_ai',
              text: 'Prepared the confirmation card on screen.',
              source: 'Base44 WebRTC Live (gpt_live_1 · Voice + Action Bridge)',
              actions: [],
            },
          },
          {
            id: 'live-act-1',
            role: 'assistant',
            text: 'Prepared action',
            time: '12:01',
            reply: {
              intent: 'action_proposal',
              text: 'Monitor SoMa Main Plaza invoices.',
              pendingAction: prop.proposal!,
              actions: [],
            },
          },
        ],
      })
    );
    expect(liveBridgeHtml).not.toContain('gpt_live_1 · read-only');
    expect(liveBridgeHtml).not.toContain('ask-chat-only-badge');
    expect(liveBridgeHtml).toContain('data-testid="ask-minimize-btn"');
    expect(liveBridgeHtml).toContain('data-testid="ask-quick-create-bar"');
    expect(liveBridgeHtml).toContain('data-testid="quick-card-discrepancy"');
  });

  it('resolves natural English alert phrases, "Create a card" follow-ups with history, Action Picker fallback, and RBAC quick-card controls', async () => {
    const enDiscrepancy = parseWatchdogUtterance(
      'Create an alert for discrepancies on Dock A',
      SITES,
      SITE_1_ID
    );
    expect(enDiscrepancy.matched).toBe(true);
    expect(enDiscrepancy.metric).toBe('invoice_discrepancy');
    expect(enDiscrepancy.site_id).toBe(SITE_1_ID);

    const enWeight = parseWatchdogUtterance(
      'Set up a daily alert if weight exceeds 250 kg',
      SITES,
      SITE_1_ID
    );
    expect(enWeight.matched).toBe(true);
    expect(enWeight.metric).toBe('daily_measured_weight_kg');
    expect(enWeight.threshold_kg).toBe(250);

    // Follow-up "Create a card" / "Try again" / "Regenerate the card" after discussing an overcharge
    for (const retryPhrase of ['Create a card', 'Try again', 'Regenerate the card']) {
      expect(isCardFollowUpOrRetryRequest(retryPhrase)).toBe(true);
      const res = buildLocalActionProposal(retryPhrase, {
        session: ADMIN_SESSION,
        sites: SITES,
        audits: AUDITS,
        selectedSiteId: SITE_1_ID,
        selectedAuditId: AUDIT_FIN_ID,
        source: 'voice_live',
        recentHistory: [
          { role: 'user', text: 'What is going on with the overcharge on Dock A?' },
          { role: 'assistant', text: 'Invoice VW-FIN-01 has an open discrepancy.' },
        ],
      });
      expect(res.has_action).toBe(true);
      expect(res.proposal?.action_type).toBe('create_watchdog_rule');
      expect(res.proposal?.metric).toBe('invoice_discrepancy');
    }

    // Overcharge-only context (without mentioning "invoice") MUST also resolve directly on "Create a card"
    const overchargeOnlyRes = buildLocalActionProposal('Create a card', {
      session: ADMIN_SESSION,
      sites: SITES,
      audits: [],
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      source: 'voice_live',
      recentHistory: [{ role: 'user', text: 'What is going on with the overcharge on Dock A?' }],
    });
    expect(overchargeOnlyRes.has_action).toBe(true);
    expect(overchargeOnlyRes.proposal?.action_type).toBe('create_watchdog_rule');
    expect(overchargeOnlyRes.proposal?.metric).toBe('invoice_discrepancy');

    // Bare "Create a card" with zero prior topic context opens Action Card Picker (never silent failure)
    const bareRes = buildLocalActionProposal('Create a card', {
      session: ADMIN_SESSION,
      sites: SITES,
      audits: [],
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      source: 'voice_live',
      recentHistory: [{ role: 'assistant', text: 'How can I help today?' }],
    });
    expect(bareRes.has_action).toBe(false);
    expect(bareRes.needs_action_picker).toBe(true);

    // Decision tree surfaces Action Card Picker cleanly too
    const pickerReply = await runAskDecisionTree('Create a card', {
      session: ADMIN_SESSION,
      locale: 'en',
      sites: SITES,
      audits: [],
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
      history: [{ role: 'assistant', text: 'Ready to help.' }],
    });
    expect(pickerReply.intent).toBe('action_proposal');
    expect(pickerReply.actionPicker).toBe(true);

    // Assistant verbal promise detector + RBAC fail-closed on Quick Card creation
    expect(assistantClaimedCardReady('The confirmation card will appear here, you have to accept.')).toBe(true);
    expect(assistantClaimedCardReady('RSCO requires tracking diversion tonnage.')).toBe(false);

    const opsDiscrepancyQuick = buildQuickProposalForType('discrepancy_watchdog', {
      session: { ...ADMIN_SESSION, role: 'site_ops' },
      sites: SITES,
      audits: AUDITS,
      selectedSiteId: SITE_1_ID,
      selectedAuditId: null,
    });
    expect(opsDiscrepancyQuick.has_action).toBe(false);
    expect(opsDiscrepancyQuick.denied_reason).toContain('cannot configure financial invoice discrepancy');

    const opsPanelHtml = renderToStaticMarkup(
      createElement(AskVeriWastePanel, {
        open: true,
        locale: 'en',
        session: { ...ADMIN_SESSION, role: 'site_ops' },
        sites: SITES,
        audits: [],
        selectedSiteId: SITE_1_ID,
        selectedAuditId: null,
        onClose: () => {},
        onExecuteNavigation: () => {},
      })
    );
    expect(opsPanelHtml).toContain('data-testid="ask-minimize-btn"');
    expect(opsPanelHtml).toContain('data-testid="quick-card-weight"');
    expect(opsPanelHtml).not.toContain('data-testid="quick-card-discrepancy"');
  });
});
