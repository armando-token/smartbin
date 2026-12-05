import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type {
  AgentTraceLog,
  AuditDetailResponse,
  AuditListItem,
  AuditOperationalView,
  AuthMeResponse,
  DepositBondClaimDto,
  Site,
} from '@veriwaste/contracts';
import { convertWeightToKg } from '@veriwaste/domain';
import { syncBadgeLabel } from '@veriwaste/fieldscan-ui';
import { apiClient, type ExtendedRscoSummary } from '../src/api/client';
import {
  IndicatorsStrip,
  computeSiteTelemetryKpi,
  getEngineHealthVisual,
  resolveTelemetryProfile,
} from '../src/components/IndicatorsStrip';
import { LoginView } from '../src/components/LoginView';
import { TopBar } from '../src/components/TopBar';
import { TRANSLATIONS } from '../src/i18n/translations';
import { AgentsWatchView } from '../src/views/AgentsWatchView';
import { AuditCockpitView } from '../src/views/AuditCockpitView';
import { FieldCaptureView } from '../src/views/FieldCaptureView';
import { HomeView } from '../src/views/HomeView';
import { IntakeUploadView } from '../src/views/IntakeUploadView';
import { MoreHubView } from '../src/views/MoreHubView';
import { RscoLedgerView } from '../src/views/RscoLedgerView';
import { SupportTicketsView } from '../src/views/SupportTicketsView';
import { WatchdogCenterView } from '../src/views/WatchdogCenterView';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SITE_ID = '33333333-3333-4333-8333-333333333333';

const SESSION: AuthMeResponse = {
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
  site_ids: [SITE_ID],
};

const SITE: Site = {
  id: SITE_ID,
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
  bins_config: [
    {
      bin_id: 'BIN-COMPOST-1',
      stream: 'compost',
      bin_count: 1,
      bin_capacity_cy: 4,
      pickups_per_week: 3,
      has_compactor: false,
      location_type: 'exterior',
      distance_ft: null,
      elevation_ft: null,
      gate_id: null,
      shared_gate_bin_count: null,
    },
  ],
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
};

describe('Web App M-C3 Views (DEF-03, DEF-05, FieldCaptureView)', () => {
  it('renders "Review Contract" instead of "Trigger Deterministic Audit" when purpose=contract_pdf (DEF-05)', () => {
    const html = renderToStaticMarkup(
      createElement(IntakeUploadView, {
        session: SESSION,
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onSelectSiteId: () => {},
        browserOnline: true,
        simulatedOffline: false,
        onToggleSimulatedOffline: () => {},
        onOpenAudit: () => {},
        onOpenTrace: () => {},
        onQueueCountChange: () => {},
        initialUploadPurpose: 'contract_pdf',
        initialUploadResult: {
          object_id: '44444444-4444-4444-8444-444444444444',
          sha256: 'a'.repeat(64),
          mime_type: 'application/pdf',
          byte_size: 1024,
        },
      })
    );

    expect(html).toContain('>Review Contract</button>');
    expect(html).not.toContain('Revisar contrato');
    expect(html).not.toContain('Trigger Deterministic Audit');

    // Invoice PDF keeps Trigger Deterministic Audit
    const invoiceHtml = renderToStaticMarkup(
      createElement(IntakeUploadView, {
        session: SESSION,
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onSelectSiteId: () => {},
        browserOnline: true,
        simulatedOffline: false,
        onToggleSimulatedOffline: () => {},
        onOpenAudit: () => {},
        onOpenTrace: () => {},
        onQueueCountChange: () => {},
        initialUploadPurpose: 'invoice_pdf',
        initialUploadResult: {
          object_id: '44444444-4444-4444-8444-444444444444',
          sha256: 'a'.repeat(64),
          mime_type: 'application/pdf',
          byte_size: 1024,
        },
      })
    );
    expect(invoiceHtml).toContain('Trigger Deterministic Audit');
    expect(invoiceHtml).not.toContain('>Review Contract</button>');
  });

  it('renders unmeasured visual-only state for null observed_contamination_pct instead of null% or 15% (DEF-03)', () => {
    const summary: ExtendedRscoSummary = {
      assessment: {
        site_id: SITE_ID,
        eligibility_status: 'PENDING_ELIGIBILITY',
        eligibility_reason: 'BELOW_40_CY_THRESHOLD',
        has_compactor: false,
        uncompacted_weekly_cy: 12,
        audit_level: 'observation',
        can_claim_official_audit: false,
        requires_zwf_escalation: true,
        contamination_checks: [
          {
            stream: 'compost',
            observed_contamination_pct: null,
            measurement_source: 'unmeasured_visual_only',
            threshold_pct: 5,
            exceeds_threshold: false,
            prohibited_materials_detected: ['glass_in_compost'],
          },
        ],
      },
      corrective_actions: [
        {
          id: '55555555-5555-4555-8555-555555555555',
          org_id: ORG_ID,
          site_id: SITE_ID,
          shift: 'AM',
          stream: 'compost',
          issue_type: 'prohibited_material_detected',
          material_code: 'CONTAM_GLASS_IN_COMPOST',
          assigned_to: 'Kitchen Lead',
          instruction: 'Remove glass from compost',
          due_date: '2026-10-20',
          status: 'open',
          followup_photo_id: null,
          rscop_plan_id: null,
          created_at: '2026-10-15T12:00:00Z',
        },
      ],
      rscop_plans: [],
    };

    const html = renderToStaticMarkup(
      createElement(RscoLedgerView, {
        session: SESSION,
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onSelectSiteId: () => {},
        initialSummary: summary,
      })
    );

    expect(html).toContain('Unmeasured (visual observation only)');
    expect(html).toContain('unmeasured_visual_only');
    expect(html).not.toContain('null%');
    expect(html).not.toContain('15%');
    expect(html).toContain('Record Measured Contamination Sample');
    expect(html).toContain('Close Action');
  });

  it('renders FieldCaptureView wrapping @veriwaste/fieldscan-ui <CaptureSession />', () => {
    const html = renderToStaticMarkup(
      createElement(FieldCaptureView, {
        session: SESSION,
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        simulatedOffline: false,
      })
    );
    expect(html).toContain('FieldScan Capture Session');
    expect(html).toContain('data-surface="veriwaste_web"');
  });

  it('defaults weight ticket Destination Verified to false and renders verify-destination + Deposit Claims panels in RscoLedgerView', () => {
    const ticketId = '66666666-6666-4666-8666-666666666661';
    const claimId = '77777777-7777-4777-8777-777777777771';
    const summary: ExtendedRscoSummary = {
      assessment: {
        site_id: SITE_ID,
        eligibility_status: 'ELIGIBLE',
        eligibility_reason: 'MEETS_THRESHOLD',
        has_compactor: false,
        uncompacted_weekly_cy: 48,
        audit_level: 'self_assessment',
        can_claim_official_audit: true,
        requires_zwf_escalation: false,
        contamination_checks: [],
      },
      corrective_actions: [],
      rscop_plans: [],
      weight_tickets: [
        {
          id: ticketId,
          org_id: ORG_ID,
          site_id: SITE_ID,
          ticket_number: 'WT-2026-001',
          hauler_name: 'Recology SF',
          material_code: 'CARDBOARD_CLEAN',
          stream: 'recycling',
          raw_weight: 500,
          raw_unit: 'kg',
          normalized_kg: 500,
          destination_facility: 'Pier 96 MRF',
          destination_verified: false,
          declared_destination: 'Pier 96 MRF',
          ticket_status: 'pending_destination',
          allocation_method: 'measured',
          transfer_date: '2026-10-15',
          manifest_ref: null,
          object_id: null,
          dedupe_fingerprint: 'fp-1',
          created_at: '2026-10-15T12:00:00Z',
        },
      ],
    };

    const claims: DepositBondClaimDto[] = [
      {
        id: claimId,
        org_id: ORG_ID,
        site_id: SITE_ID,
        claim_code: 'DEP-2026-Q4',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        eligible_mass_kg: 0,
        potential_amount_minor: 25000,
        readiness_status: 'missing_receipt',
        received_amount_minor: 0,
        payment_proof_object_id: null,
        payment_proof_ref: null,
        linked_ticket_ids: [ticketId],
        verified_eligible_mass_kg: 0,
        proposed_amount_minor: 25000,
        lacks_verified_ticket_evidence: true,
        surplus_minor: 0,
        created_at: '2026-10-16T12:00:00Z',
        updated_at: '2026-10-16T12:00:00Z',
      },
    ];

    const html = renderToStaticMarkup(
      createElement(RscoLedgerView, {
        session: SESSION,
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onSelectSiteId: () => {},
        initialSummary: summary,
        initialClaims: claims,
      })
    );

    // Default destVerified is false (checkbox unchecked, no initial evidence fields shown)
    expect(html).toContain('data-testid="wt-dest-verified-checkbox"');
    expect(html).not.toContain('data-testid="wt-create-evidence-fields"');
    expect(html).not.toMatch(/data-testid="wt-dest-verified-checkbox"[^>]*checked/);

    // Verify-destination panel present
    expect(html).toContain('data-testid="verify-destination-panel"');
    expect(html).toContain('Verify Weight Ticket Destination');
    expect(html).toContain('Destination Evidence Object ID (UUID)');
    expect(html).toContain('Verified Treatment');
    expect(html).toContain('Receiving Facility Receipt Ref');

    // Deposit Claims & Reconcile Payment panel present with server fields
    expect(html).toContain('data-testid="deposit-claims-panel"');
    expect(html).toContain('DEP-2026-Q4');
    expect(html).toContain('missing_receipt');
    expect(html).toContain('lacks_verified_ticket_evidence');
    expect(html).toContain('Verified Eligible Mass:');
    expect(html).toContain('Linked Tickets (1):');
    expect(html).toContain(`data-testid="reconcile-payment-form-${claimId}"`);
    expect(html).toContain('Payment Proof Object ID (UUID)');
    expect(html).toContain('Payment Proof Ref');
    expect(html).toContain('Received Amount (minor cents)');
    expect(html).toContain('Surplus (minor cents)');

    // site_ops role cannot view/manage deposit claims
    const siteOpsHtml = renderToStaticMarkup(
      createElement(RscoLedgerView, {
        session: { ...SESSION, role: 'site_ops' },
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onSelectSiteId: () => {},
        initialSummary: summary,
        initialClaims: claims,
      })
    );
    expect(siteOpsHtml).not.toContain('data-testid="deposit-claims-panel"');

    // apiClient exposes new M3 methods
    expect(typeof apiClient.verifyTicketDestination).toBe('function');
    expect(typeof apiClient.listDepositClaims).toBe('function');
    expect(typeof apiClient.createDepositClaim).toBe('function');
    expect(typeof apiClient.reconcileDepositPayment).toBe('function');
  });

  it('renders unified "Subir y revisar" invoice CTA without simulated offline toggles and shows exact offline invoice notice when offline', () => {
    const onlineHtml = renderToStaticMarkup(
      createElement(IntakeUploadView, {
        session: SESSION,
        locale: 'es',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onSelectSiteId: () => {},
        browserOnline: true,
        onOpenAudit: () => {},
        onOpenTrace: () => {},
        onQueueCountChange: () => {},
        initialUploadPurpose: 'invoice_pdf',
      })
    );

    expect(onlineHtml).toContain('Subir y revisar');
    expect(onlineHtml).not.toContain('Simular Sin Conexión');
    expect(onlineHtml).not.toContain('Simulate Offline Mode');

    const offlineHtml = renderToStaticMarkup(
      createElement(IntakeUploadView, {
        session: SESSION,
        locale: 'es',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onSelectSiteId: () => {},
        browserOnline: false,
        onOpenAudit: () => {},
        onOpenTrace: () => {},
        onQueueCountChange: () => {},
        initialUploadPurpose: 'invoice_pdf',
      })
    );

    expect(offlineHtml).toContain('Sin conexión. Vuelve a intentarlo cuando tengas internet.');
  });

  it('adapts HomeView primary CTA and MoreHubView modules by role', () => {
    const noop = () => {};
    const adminHome = renderToStaticMarkup(
      createElement(HomeView, {
        session: SESSION,
        locale: 'es',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 0,
        audits: [],
        onGoToCapture: noop,
        onGoToCases: noop,
        onOpenAudit: noop,
        onGoToDocuments: noop,
        onGoToCompliance: noop,
      })
    );
    expect(adminHome).toContain('Revisar factura');

    const cfoHome = renderToStaticMarkup(
      createElement(HomeView, {
        session: { ...SESSION, role: 'client_cfo' },
        locale: 'es',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 0,
        audits: [],
        onGoToCapture: noop,
        onGoToCases: noop,
        onOpenAudit: noop,
        onGoToDocuments: noop,
        onGoToCompliance: noop,
      })
    );
    expect(cfoHome).toContain('Revisar factura');

    const opsHome = renderToStaticMarkup(
      createElement(HomeView, {
        session: { ...SESSION, role: 'site_ops' },
        locale: 'es',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 2,
        audits: [],
        onGoToCapture: noop,
        onGoToCases: noop,
        onOpenAudit: noop,
        onGoToDocuments: noop,
        onGoToCompliance: noop,
      })
    );
    expect(opsHome).toContain('Registrar evidencia');
    expect(opsHome).not.toContain('Revisar factura');

    const adminMore = renderToStaticMarkup(
      createElement(MoreHubView, {
        session: SESSION,
        locale: 'es',
        theme: 'dark',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 0,
        healthReady: null,
        onSelectSiteId: noop,
        onOpenSubView: noop,
        onToggleLocale: noop,
        onToggleTheme: noop,
        onLogout: noop,
      })
    );
    expect(adminMore).toContain('Documentos y contratos');
    expect(adminMore).toContain('Cumplimiento');
    expect(adminMore).toContain('Supervisión de IA');

    const opsMore = renderToStaticMarkup(
      createElement(MoreHubView, {
        session: { ...SESSION, role: 'site_ops' },
        locale: 'es',
        theme: 'dark',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 0,
        healthReady: null,
        onSelectSiteId: noop,
        onOpenSubView: noop,
        onToggleLocale: noop,
        onToggleTheme: noop,
        onLogout: noop,
      })
    );
    expect(opsMore).toContain('Documentos y contratos');
    expect(opsMore).toContain('Cumplimiento');
    expect(opsMore).not.toContain('Supervisión de IA');
  });

  it('renders AuditCockpitView with Actualizar casos, VW-FIN-01 backed figures, pending evidence, balance, and redacted site_ops view', () => {
    const AUDIT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const REV_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const OBJ_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const LINE_1_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const LINE_2_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const DISP_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const RUN_ID = '99999999-9999-4999-8999-999999999999';

    const listItem: AuditListItem = {
      id: AUDIT_ID,
      org_id: ORG_ID,
      site_id: SITE_ID,
      vendor_name: 'Recology SF',
      vendor_account_number: 'ACC-001',
      invoice_number: 'INV-FIN-01',
      latest_revision: 1,
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      invoice_issue_date: '2026-11-01',
      total_billed_minor: 70000,
      total_expected_minor: 60000,
      total_delta_minor: 10000,
      status: 'in_review',
      revalidation_status: 'pending_revalidation',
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
    };

    const fullDetail: AuditDetailResponse = {
      audit: listItem,
      buckets: listItem.buckets,
      revisions: [
        {
          id: REV_ID,
          org_id: ORG_ID,
          audit_id: AUDIT_ID,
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
          audit_id: AUDIT_ID,
          revision_id: REV_ID,
          line_number: 1,
          service_date: '2026-10-15',
          stream: 'compost',
          description: 'Base service fee overcharge',
          quantity: 1,
          unit: 'mo',
          billed_minor: 70000,
          expected_minor: 60000,
          delta_minor: 10000,
          currency: 'USD',
          rule_id: 'RULE-BASE-4-1',
          rule_version: '1.0',
          applied_base_minor: 60000,
          calculation_steps: [],
          citations: [
            {
              source_type: 'contract_rule',
              source_id: 'RULE-BASE-4-1',
              page_number: 2,
              clause_text: 'Monthly commercial base rate capped at $600.00.',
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
        {
          id: LINE_2_ID,
          org_id: ORG_ID,
          audit_id: AUDIT_ID,
          revision_id: REV_ID,
          line_number: 2,
          service_date: '2026-10-18',
          stream: 'recycling',
          description: 'Extra haul charge pending photo evidence',
          quantity: 1,
          unit: 'haul',
          billed_minor: 4500,
          expected_minor: null,
          delta_minor: null,
          currency: 'USD',
          rule_id: null,
          rule_version: null,
          applied_base_minor: null,
          calculation_steps: [],
          citations: [],
          evidence_status: 'missing',
          priority_score: 40,
          approval_required: false,
          eligibility_deadline: null,
          deadline_status: 'uncertain_deadline',
          is_proxy_rate: false,
          abstained: true,
          abstention_reason: 'missing_field_photo',
        },
      ],
      findings: [],
      evidence_links: [],
      disputes: [
        {
          id: DISP_ID,
          org_id: ORG_ID,
          site_id: SITE_ID,
          audit_id: AUDIT_ID,
          revision_number: 1,
          status: 'credited_partial',
          finding_ids: [],
          package_payload: {
            account_number: 'ACC-001',
            vendor_name: 'Recology SF',
            site_id: SITE_ID,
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
          package_digest: 'c'.repeat(64),
          recipient_email: 'billing@recology-demo.local',
          recipient_channel: 'local_mailbox',
          expected_version: 1,
          approved_by: USER_ID,
          approved_at: '2026-11-02T10:00:00Z',
          sent_at: '2026-11-02T11:00:00Z',
          external_ref: 'CR-001',
          claimed_minor: 10000,
          credited_minor: 4000,
          surplus_minor: 0,
          denial_reason: null,
          created_at: '2026-11-02T09:00:00Z',
          updated_at: '2026-11-03T09:00:00Z',
        },
      ],
      allowed_actions: ['create_dispute'],
    };

    const cockpitHtml = renderToStaticMarkup(
      createElement(AuditCockpitView, {
        session: SESSION,
        locale: 'es',
        sites: [SITE],
        selectedAuditId: AUDIT_ID,
        initialAudits: [listItem],
        initialDetail: fullDetail,
        onSelectAuditId: () => {},
        onGoToIntake: () => {},
        onOpenTrace: () => {},
      })
    );

    expect(cockpitHtml).toContain('Actualizar casos');
    expect(cockpitHtml).not.toContain('Revalidar reglas');
    expect(cockpitHtml).toContain('Pendiente de revalidación');
    expect(cockpitHtml).toContain('$100.00');
    expect(cockpitHtml).toContain('$45.00');
    expect(cockpitHtml).toContain('$60.00');
    expect(cockpitHtml).toContain('Ver evidencia');
    expect(cockpitHtml).toContain('p. 2 §4.1');

    const opView: AuditOperationalView = {
      audit_id: AUDIT_ID,
      site_id: SITE_ID,
      status: 'in_review',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      evidence_links: [],
      financials_redacted: true,
    };
    const opsCockpitHtml = renderToStaticMarkup(
      createElement(AuditCockpitView, {
        session: { ...SESSION, role: 'site_ops' },
        locale: 'es',
        sites: [SITE],
        selectedAuditId: AUDIT_ID,
        initialDetail: opView,
        onSelectAuditId: () => {},
        onGoToIntake: () => {},
        onOpenTrace: () => {},
      })
    );
    expect(opsCockpitHtml).toContain('operational-redacted-detail');
    expect(opsCockpitHtml).toContain('Evidencia operativa del caso (finanzas redactadas)');
    expect(opsCockpitHtml).not.toContain('$100.00');
  });

  it('orders human Decision/Reason/Site before technical trace_id in AgentsWatchView and shows Volver al caso', () => {
    const TRACE_UUID = '12121212-1212-4121-8121-121212121212';
    const traceRow: AgentTraceLog = {
      id: '23232323-2323-4232-8232-232323232323',
      org_id: ORG_ID,
      site_id: SITE_ID,
      trace_id: TRACE_UUID,
      span_id: '34343434-3434-4343-8343-343434343434',
      parent_span_id: null,
      job_id: null,
      run_id: null,
      actor_role: 'admin_smartwaste',
      agent_name: 'invoice_auditor',
      tool_name: 'verify_tariff',
      prompt_version: 'v1',
      model_id: 'deterministic',
      model_version: '1.0',
      latency_ms: 42,
      tokens_in: 120,
      tokens_cached: 0,
      tokens_out: 40,
      cost_usd: 0,
      cost_is_estimated: false,
      decision: 'REVIEW',
      reason_code: 'OVERCHARGE_DETECTED',
      metadata_scrubbed: {},
      is_replay: false,
      created_at: '2026-11-01T12:00:00Z',
    };

    const html = renderToStaticMarkup(
      createElement(AgentsWatchView, {
        session: SESSION,
        locale: 'es',
        sites: [SITE],
        selectedTraceId: TRACE_UUID,
        initialTraces: [traceRow],
        returnAuditId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        onSelectTraceId: () => {},
        onReturnToCase: () => {},
        onBackToMore: () => {},
      })
    );

    expect(html).toContain('Volver al caso');
    expect(html).toContain('Dock A');
    expect(html).toContain('OVERCHARGE_DETECTED');
    expect(html.indexOf('OVERCHARGE_DETECTED')).toBeLessThan(html.indexOf(TRACE_UUID.slice(0, 8)));
  });

  it('renders Contradictorio, Pendiente, Verificado badges & pending count in RscoLedgerView, and validates VW-CAM-01 lb->kg conversion', () => {
    const tVerified = '71111111-1111-4111-8111-111111111111';
    const tPending = '72222222-2222-4222-8222-222222222222';
    const tContradictory = '73333333-3333-4333-8333-333333333333';

    const summary: ExtendedRscoSummary = {
      assessment: {
        site_id: SITE_ID,
        eligibility_status: 'ELIGIBLE',
        eligibility_reason: 'MEETS_THRESHOLD',
        has_compactor: false,
        uncompacted_weekly_cy: 45,
        audit_level: 'self_assessment',
        can_claim_official_audit: true,
        requires_zwf_escalation: false,
        contamination_checks: [],
      },
      corrective_actions: [],
      rscop_plans: [],
      weight_tickets: [
        {
          id: tVerified,
          org_id: ORG_ID,
          site_id: SITE_ID,
          ticket_number: 'WT-OK',
          hauler_name: 'Recology',
          material_code: 'CARDBOARD_CLEAN',
          stream: 'recycling',
          raw_weight: 100,
          raw_unit: 'kg',
          normalized_kg: 100,
          destination_facility: 'MRF 1',
          destination_verified: true,
          requires_destination_evidence_review: false,
          declared_destination: 'MRF 1',
          verified_destination: 'MRF 1',
          ticket_status: 'verified',
          allocation_method: 'measured',
          transfer_date: '2026-10-10',
          manifest_ref: null,
          object_id: null,
          dedupe_fingerprint: 'fp-ok',
          created_at: '2026-10-10T10:00:00Z',
        },
        {
          id: tPending,
          org_id: ORG_ID,
          site_id: SITE_ID,
          ticket_number: 'WT-PEND',
          hauler_name: 'Recology',
          material_code: 'CARDBOARD_CLEAN',
          stream: 'recycling',
          raw_weight: 260,
          raw_unit: 'lb',
          normalized_kg: convertWeightToKg(260, 'lb'),
          destination_facility: 'MRF 1',
          destination_verified: false,
          requires_destination_evidence_review: false,
          declared_destination: 'MRF 1',
          ticket_status: 'pending_destination',
          allocation_method: 'measured',
          transfer_date: '2026-10-11',
          manifest_ref: null,
          object_id: null,
          dedupe_fingerprint: 'fp-pend',
          created_at: '2026-10-11T10:00:00Z',
        },
        {
          id: tContradictory,
          org_id: ORG_ID,
          site_id: SITE_ID,
          ticket_number: 'WT-CONTRA',
          hauler_name: 'Recology',
          material_code: 'ORGANICS',
          stream: 'compost',
          raw_weight: 50,
          raw_unit: 'kg',
          normalized_kg: 50,
          destination_facility: 'Compost 1',
          destination_verified: false,
          requires_destination_evidence_review: true,
          declared_destination: 'Compost 1',
          ticket_status: 'pending_destination',
          allocation_method: 'measured',
          transfer_date: '2026-10-12',
          manifest_ref: null,
          object_id: null,
          dedupe_fingerprint: 'fp-contra',
          created_at: '2026-10-12T10:00:00Z',
        },
      ],
    };

    const htmlEs = renderToStaticMarkup(
      createElement(RscoLedgerView, {
        session: SESSION,
        locale: 'es',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onSelectSiteId: () => {},
        initialSummary: summary,
        onBackToMore: () => {},
      })
    );

    expect(htmlEs).toContain('rsco-back-to-more-btn');
    expect(htmlEs).toContain('Evidencia pendiente: 2');
    expect(htmlEs).toContain('Verificado');
    expect(htmlEs).toContain('Pendiente · Sin verificar');
    expect(htmlEs).toContain('Contradictorio · Requiere revisión de evidencia');

    // VW-CAM-01 deterministic weight conversion oracle (260 lb = 117.9340162 kg)
    expect(convertWeightToKg(260, 'lb')).toBeCloseTo(117.9340162, 6);
    expect(syncBadgeLabel('saved_local', 'es')).toBe('Guardado en este dispositivo');
    expect(syncBadgeLabel('received_by_server', 'es')).toBe('Enviado');
    expect(syncBadgeLabel('confirmed', 'es')).toBe('Enviado');
  });

  it('keeps TopBar, LoginView, MoreHubView, and TRANSLATIONS.en 100% English without language toggles', () => {
    const noop = () => {};
    const topHtml = renderToStaticMarkup(
      createElement(TopBar, {
        session: SESSION,
        activeTab: 'home',
        onSelectTab: noop,
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onRequestSiteChange: noop,
        locale: 'en',
        theme: 'light',
        onToggleTheme: noop,
        healthReady: null,
        healthError: null,
        browserOnline: true,
        pendingQueueCount: 0,
        unreadActivityCount: 0,
        onOpenActivity: noop,
        onToggleAsk: noop,
      })
    );
    const loginHtml = renderToStaticMarkup(
      createElement(LoginView, {
        locale: 'en',
        theme: 'light',
        onToggleTheme: noop,
        onAuthenticated: noop,
        healthReady: null,
      })
    );
    const moreHtml = renderToStaticMarkup(
      createElement(MoreHubView, {
        session: SESSION,
        locale: 'en',
        theme: 'light',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 0,
        healthReady: null,
        onSelectSiteId: noop,
        onOpenSubView: noop,
        onToggleTheme: noop,
        onLogout: noop,
      })
    );

    for (const html of [topHtml, loginHtml, moreHtml]) {
      expect(html).not.toContain('lang-toggle-btn');
      expect(html).not.toContain('Cambiar a Español');
      expect(html).not.toContain('Idioma');
      expect(html).not.toContain('EN → ES');
      expect(html).not.toContain('ES → EN');
      expect(html).not.toContain('vw-lang-pill');
    }

    const enValues = Object.values(TRANSLATIONS.en).join(' | ');
    for (const banned of [
      'DEMO SINTÉTICO',
      'Posible',
      'Validado',
      'Reclamado',
      'Abonado',
      'Revisar contrato',
      'EN / ES',
    ]) {
      expect(enValues).not.toContain(banned);
    }
  });

  it('renders SupportTicketsView in 100% English with Central Ops desk for admin and hidden for site_ops', () => {
    const sampleTicket = {
      id: '99999999-9999-4999-8999-999999999001',
      org_id: ORG_ID,
      site_id: SITE_ID,
      site_name: 'SoMa Main Plaza',
      ticket_code: 'VW-TKT-001',
      title: 'Billing Rectification · VW-FIN-01',
      category: 'billing_dispute' as const,
      priority: 'high' as const,
      status: 'in_review' as const,
      description: 'Review diversion discount overcharge.',
      audit_id: '55555555-5555-4555-8555-555555555551',
      invoice_number: 'VW-FIN-01',
      dispute_id: null,
      source: 'voice_live' as const,
      requested_by_user_id: USER_ID,
      requested_by_name: 'Admin User',
      requested_by_role: 'admin_smartwaste',
      assigned_team: 'Central Operations',
      resolution_summary: null,
      unread_for_requester: true,
      last_reply_by: 'Central Operations',
      last_reply_at: '2026-12-04T17:15:00Z',
      message_count: 2,
      expected_version: 2,
      created_at: '2026-12-04T16:40:00Z',
      updated_at: '2026-12-04T17:15:00Z',
    };
    const sampleDetail = {
      ticket: sampleTicket,
      messages: [
        {
          id: '99999999-9999-4999-8999-999999999101',
          ticket_id: sampleTicket.id,
          author_user_id: USER_ID,
          author_name: 'Admin User',
          author_role: 'admin_smartwaste',
          author_side: 'requester' as const,
          body: 'Review diversion discount overcharge.',
          source: 'voice_live' as const,
          created_at: '2026-12-04T16:40:00Z',
        },
        {
          id: '99999999-9999-4999-8999-999999999102',
          ticket_id: sampleTicket.id,
          author_user_id: 'central-ops',
          author_name: 'Central Operations',
          author_role: 'admin_smartwaste',
          author_side: 'central_ops' as const,
          body: 'Central Operations is reviewing this claim.',
          source: 'manual' as const,
          created_at: '2026-12-04T17:15:00Z',
        },
      ],
    };

    const adminHtml = renderToStaticMarkup(
      createElement(SupportTicketsView, {
        session: SESSION,
        sites: [SITE],
        audits: [],
        selectedSiteId: SITE_ID,
        initialTickets: [sampleTicket],
        initialDetail: sampleDetail,
        onBackToMore: () => {},
      })
    );
    expect(adminHtml).toContain('Support &amp; Central Tickets');
    expect(adminHtml).toContain('VW-TKT-001');
    expect(adminHtml).toContain('Central Operations Desk');
    expect(adminHtml).toContain('Send reply as Central Operations');
    expect(adminHtml).toContain('New Reply');

    const opsSession: AuthMeResponse = {
      ...SESSION,
      role: 'site_ops',
    };
    const opsHtml = renderToStaticMarkup(
      createElement(SupportTicketsView, {
        session: opsSession,
        sites: [SITE],
        audits: [],
        selectedSiteId: SITE_ID,
        initialTickets: [{ ...sampleTicket, audit_id: null, invoice_number: null, category: 'service_issue' }],
        initialDetail: {
          ...sampleDetail,
          ticket: { ...sampleTicket, audit_id: null, invoice_number: null, category: 'service_issue' },
        },
        onBackToMore: () => {},
      })
    );
    expect(opsHtml).toContain('Support &amp; Central Tickets');
    expect(opsHtml).not.toContain('Central Operations Desk');
    expect(opsHtml).not.toContain('Send reply as Central Operations');
  });

  it('renders TopBar Demo · Worker / Supervisor switcher ONLY when server presenter is authorized, and renders WatchdogCenterView with distinct rule vs alert states', () => {
    const presenterTopHtml = renderToStaticMarkup(
      createElement(TopBar, {
        session: SESSION,
        activeTab: 'capture',
        onSelectTab: () => {},
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onRequestSiteChange: () => {},
        locale: 'en',
        theme: 'light',
        onToggleTheme: () => {},
        healthReady: {
          status: 'ready',
          db_ok: true,
          object_store_ok: true,
          worker_heartbeat_ok: true,
          tariff_last_fetched_at: null,
          apify_status: 'disabled',
          model_status: 'replay_only',
          run_profile: 'synthetic_local',
        },
        healthError: null,
        browserOnline: true,
        pendingQueueCount: 0,
        unreadActivityCount: 0,
        openWatchdogAlertCount: 1,
        onOpenActivity: () => {},
        demoPresenterEnabled: true,
        demoPersona: 'worker',
        onSelectDemoPersona: () => {},
      })
    );
    expect(presenterTopHtml).toContain('data-testid="demo-persona-switcher"');
    expect(presenterTopHtml).toContain('Demo ·');
    expect(presenterTopHtml).toContain('Worker');
    expect(presenterTopHtml).toContain('Supervisor');
    expect(presenterTopHtml).toContain('data-testid="topbar-watchdog-alert-badge"');

    const hiddenTopHtml = renderToStaticMarkup(
      createElement(TopBar, {
        session: { ...SESSION, role: 'site_ops' },
        activeTab: 'capture',
        onSelectTab: () => {},
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onRequestSiteChange: () => {},
        locale: 'en',
        theme: 'light',
        onToggleTheme: () => {},
        healthReady: null,
        healthError: null,
        browserOnline: true,
        pendingQueueCount: 0,
        unreadActivityCount: 0,
        onOpenActivity: () => {},
        demoPresenterEnabled: false,
      })
    );
    expect(hiddenTopHtml).not.toContain('data-testid="demo-persona-switcher"');

    const RULE_ID = '88888888-8888-4888-8888-888888888801';
    const ALERT_ID = '88888888-8888-4888-8888-888888888802';
    const TICKET_1 = '88888888-8888-4888-8888-888888888803';
    const TICKET_2 = '88888888-8888-4888-8888-888888888804';
    const watchdogHtml = renderToStaticMarkup(
      createElement(WatchdogCenterView, {
        session: SESSION,
        sites: [SITE],
        selectedSiteId: SITE_ID,
        onBackToMore: () => {},
        onViewWeights: () => {},
        initialData: {
          rules: [
            {
              id: RULE_ID,
              org_id: ORG_ID,
              site_id: SITE_ID,
              site_name: SITE.name,
              site_timezone: 'America/Los_Angeles',
              owner_user_id: USER_ID,
              owner_email: 'admin@synthetic.test',
              owner_name: 'Admin User',
              name: 'Daily Weight Watchdog · SoMa Main Plaza (> 200 kg)',
              metric: 'daily_measured_weight_kg',
              operator: 'gt',
              threshold_kg: 200,
              status: 'paused',
              source: 'voice_live',
              last_evaluated_at: '2026-12-04T20:10:00Z',
              last_evaluated_date: '2026-12-04',
              last_observed_kg: 225,
              has_observed_data: true,
              last_evaluation_state: 'alert_triggered',
              last_ticket_ids: [TICKET_1, TICKET_2],
              last_alert_id: ALERT_ID,
              expected_version: 2,
              created_at: '2026-12-04T20:00:00Z',
              updated_at: '2026-12-04T20:10:00Z',
            },
          ],
          alerts: [
            {
              id: ALERT_ID,
              org_id: ORG_ID,
              site_id: SITE_ID,
              site_name: SITE.name,
              rule_id: RULE_ID,
              rule_name: 'Daily Weight Watchdog · SoMa Main Plaza (> 200 kg)',
              owner_user_id: USER_ID,
              dedupe_key: `${RULE_ID}:2026-12-04`,
              metric: 'daily_measured_weight_kg',
              civil_date: '2026-12-04',
              observed_kg: 225,
              threshold_kg: 200,
              ticket_ids: [TICKET_1, TICKET_2],
              ticket_numbers: ['WT-180', 'WT-045'],
              status: 'open',
              triggered_at: '2026-12-04T20:10:00Z',
              last_evaluated_at: '2026-12-04T20:10:00Z',
              acknowledged_at: null,
              expected_version: 1,
              created_at: '2026-12-04T20:10:00Z',
              updated_at: '2026-12-04T20:10:00Z',
            },
          ],
          summary: {
            total_rules: 1,
            active_rules: 0,
            paused_rules: 1,
            open_alerts: 1,
            triggered_today: 1,
          },
        },
      })
    );
    expect(watchdogHtml).toContain('Watchdog Center');
    expect(watchdogHtml).toContain('225 kg');
    expect(watchdogHtml).toContain('200 kg');
    expect(watchdogHtml).toContain('Rule: Paused');
    expect(watchdogHtml).toContain('Alert Triggered (Pending)');
    expect(watchdogHtml).toContain('Reactivate');
    expect(watchdogHtml).toContain('View Weights');
    expect(watchdogHtml).toContain('WT-180, WT-045');

    const moreHtml = renderToStaticMarkup(
      createElement(MoreHubView, {
        session: SESSION,
        locale: 'en',
        theme: 'light',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 0,
        healthReady: null,
        watchdogSummary: { activeRules: 1, openAlerts: 1 },
        onSelectSiteId: () => {},
        onOpenSubView: () => {},
        onToggleTheme: () => {},
        onLogout: () => {},
      })
    );
    expect(moreHtml).toContain('data-testid="more-card-watchdog"');
    expect(moreHtml).toContain('Watchdog Center');
  });

  it('computes site-scoped KPIs using reconciled buckets.credited_minor instead of closed total_delta_minor', () => {
    const SITE_ANNEX = '33333333-3333-4333-8333-333333333334';
    const OTHER_SITE = '33333333-3333-4333-8333-333333333399';
    const sampleAudits: AuditListItem[] = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        org_id: ORG_ID,
        site_id: SITE_ID,
        active_run_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
        status: 'dispute_sent',
        invoice_number: 'INV-MAIN-1',
        vendor_name: 'Recology',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        total_billed_minor: 100000,
        total_expected_minor: 80000,
        total_delta_minor: 20000,
        has_risk_lt_7d: true,
        buckets: {
          possible_minor: 20000,
          validated_minor: 20000,
          reclaimed_minor: 20000,
          credited_minor: 7500, // Partial reconciled credit on an open audit!
          prospective_annual_minor: 0,
        },
        created_at: '2026-10-10T00:00:00Z',
        updated_at: '2026-10-12T00:00:00Z',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
        org_id: ORG_ID,
        site_id: SITE_ID,
        active_run_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
        status: 'closed',
        invoice_number: 'INV-MAIN-2',
        vendor_name: 'Recology',
        billing_period_start: '2026-09-01',
        billing_period_end: '2026-09-30',
        total_billed_minor: 50000,
        total_expected_minor: 35000,
        total_delta_minor: 15000, // Closed with $150 delta, but only $100 reconciled credit!
        has_risk_lt_7d: false,
        buckets: {
          possible_minor: 15000,
          validated_minor: 15000,
          reclaimed_minor: 15000,
          credited_minor: 10000,
          prospective_annual_minor: 0,
        },
        created_at: '2026-09-10T00:00:00Z',
        updated_at: '2026-09-20T00:00:00Z',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
        org_id: ORG_ID,
        site_id: SITE_ANNEX,
        active_run_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
        status: 'audited',
        invoice_number: 'INV-ANNEX-1',
        vendor_name: 'Recology',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        total_billed_minor: 40000,
        total_expected_minor: 32000,
        total_delta_minor: 8000,
        has_risk_lt_7d: false,
        buckets: {
          possible_minor: 8000,
          validated_minor: 8000,
          reclaimed_minor: 0,
          credited_minor: 2500,
          prospective_annual_minor: 0,
        },
        created_at: '2026-10-15T00:00:00Z',
        updated_at: '2026-10-15T00:00:00Z',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
        org_id: ORG_ID,
        site_id: OTHER_SITE,
        active_run_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
        status: 'audited',
        invoice_number: 'INV-OTHER-9',
        vendor_name: 'Recology',
        billing_period_start: '2026-10-01',
        billing_period_end: '2026-10-31',
        total_billed_minor: 999999,
        total_expected_minor: 0,
        total_delta_minor: 999999,
        has_risk_lt_7d: false,
        buckets: {
          possible_minor: 999999,
          validated_minor: 999999,
          reclaimed_minor: 999999,
          credited_minor: 888888,
          prospective_annual_minor: 0,
        },
        created_at: '2026-10-15T00:00:00Z',
        updated_at: '2026-10-15T00:00:00Z',
      },
    ];

    const mainKpi = computeSiteTelemetryKpi(sampleAudits, SITE_ID);
    expect(mainKpi).toEqual({
      auditCount: 2,
      openDiscrepancyMinor: 20000,
      creditedMinor: 17500, // 7500 + 10000 (NOT 15000 from closed total_delta_minor)
    });

    const annexKpi = computeSiteTelemetryKpi(sampleAudits, SITE_ANNEX);
    expect(annexKpi).toEqual({
      auditCount: 1,
      openDiscrepancyMinor: 8000,
      creditedMinor: 2500,
    });

    const missingKpi = computeSiteTelemetryKpi(sampleAudits, '33333333-3333-4333-8333-333333333300');
    expect(missingKpi).toEqual({
      auditCount: 0,
      openDiscrepancyMinor: 0,
      creditedMinor: 0,
    });
  });

  it('enforces RBAC on telemetry profile and renders contextual Worker vs Supervisor IndicatorsStrip', () => {
    expect(resolveTelemetryProfile('site_ops', true, 'supervisor')).toBe('worker');
    expect(resolveTelemetryProfile('zwf_partner', true, 'supervisor')).toBe('worker');
    expect(resolveTelemetryProfile('admin_smartwaste', true, 'worker')).toBe('worker');
    expect(resolveTelemetryProfile('admin_smartwaste', true, 'supervisor')).toBe('supervisor');
    expect(resolveTelemetryProfile('client_cfo', false, 'worker')).toBe('supervisor');

    expect(
      getEngineHealthVisual(
        {
          status: 'ready',
          run_profile: 'demo',
          model_status: 'ready',
          dependencies: {},
          timestamp: '2026-12-04T00:00:00Z',
        },
        null
      )
    ).toEqual({ isFault: false, tone: 'green', label: 'Ready' });
    expect(
      getEngineHealthVisual(
        {
          status: 'degraded',
          run_profile: 'demo',
          model_status: 'degraded',
          dependencies: {},
          timestamp: '2026-12-04T00:00:00Z',
        },
        null
      )
    ).toEqual({ isFault: true, tone: 'amber', label: 'DEGRADED' });

    const healthyReady = {
      status: 'ready' as const,
      run_profile: 'demo',
      model_status: 'ready',
      dependencies: {},
      timestamp: '2026-12-04T00:00:00Z',
    };

    const workerHtml = renderToStaticMarkup(
      createElement(IndicatorsStrip, {
        session: { ...SESSION, role: 'site_ops' },
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        kpiSummary: { auditCount: 2, openDiscrepancyMinor: 99999, creditedMinor: 50000 },
        healthReady: healthyReady,
        healthError: null,
        browserOnline: true,
        pendingQueueCount: 2,
        profile: resolveTelemetryProfile('site_ops', true, 'supervisor'),
        openTaskCount: 3,
        openAlertCount: 1,
        onOpenTools: () => {},
        onJumpToCockpit: () => {},
        onJumpToAgents: () => {},
      })
    );
    expect(workerHtml).toContain('data-telemetry-profile="worker"');
    expect(workerHtml).toContain('data-testid="telemetry-ind-site"');
    expect(workerHtml).toContain('data-testid="telemetry-ind-tasks"');
    expect(workerHtml).toContain('3 open');
    expect(workerHtml).toContain('data-testid="telemetry-ind-alerts"');
    expect(workerHtml).toContain('1 open');
    expect(workerHtml).toContain('data-testid="telemetry-ind-net-queue"');
    expect(workerHtml).toContain('On device: 2');
    expect(workerHtml).not.toContain('telemetry-ind-discrepancy');
    expect(workerHtml).not.toContain('telemetry-ind-credited');
    expect(workerHtml).not.toContain('telemetry-ind-engine');

    const supervisorHealthyHtml = renderToStaticMarkup(
      createElement(IndicatorsStrip, {
        session: SESSION,
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        kpiSummary: { auditCount: 2, openDiscrepancyMinor: 20000, creditedMinor: 17500 },
        healthReady: healthyReady,
        healthError: null,
        browserOnline: true,
        pendingQueueCount: 0,
        profile: 'supervisor',
        openTaskCount: 3,
        openAlertCount: 0,
        onOpenTools: () => {},
        onJumpToCockpit: () => {},
        onJumpToAgents: () => {},
      })
    );
    expect(supervisorHealthyHtml).toContain('data-telemetry-profile="supervisor"');
    expect(supervisorHealthyHtml).toContain('data-testid="telemetry-ind-discrepancy"');
    expect(supervisorHealthyHtml).toContain('$200.00');
    expect(supervisorHealthyHtml).toContain('data-testid="telemetry-ind-credited"');
    expect(supervisorHealthyHtml).toContain('$175.00');
    expect(supervisorHealthyHtml).toContain('data-testid="telemetry-ind-alerts"');
    expect(supervisorHealthyHtml).toContain('0 open');
    expect(supervisorHealthyHtml).not.toContain('telemetry-ind-tasks');
    expect(supervisorHealthyHtml).not.toContain('telemetry-ind-engine');
    expect(supervisorHealthyHtml).not.toContain('telemetry-ind-net-queue');

    const supervisorFaultHtml = renderToStaticMarkup(
      createElement(IndicatorsStrip, {
        session: SESSION,
        locale: 'en',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        kpiSummary: { auditCount: 1, openDiscrepancyMinor: 8000, creditedMinor: 2500 },
        healthReady: { ...healthyReady, status: 'degraded' },
        healthError: null,
        browserOnline: false,
        pendingQueueCount: 1,
        profile: 'supervisor',
        openAlertCount: 2,
        onOpenTools: () => {},
        onJumpToCockpit: () => {},
        onJumpToAgents: () => {},
      })
    );
    expect(supervisorFaultHtml).toContain('data-testid="telemetry-ind-engine"');
    expect(supervisorFaultHtml).toContain('DEGRADED');
    expect(supervisorFaultHtml).toContain('data-testid="telemetry-ind-net-queue"');
    expect(supervisorFaultHtml).toContain('Offline (1)');
  });

  it('shows Engine status & capture-only queue button in MoreHubView, and empty Disputes & Credits state in AuditCockpitView', () => {
    const moreAdminHtml = renderToStaticMarkup(
      createElement(MoreHubView, {
        session: SESSION,
        locale: 'en',
        theme: 'light',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 0,
        healthReady: {
          status: 'ready',
          run_profile: 'demo',
          model_status: 'ready',
          dependencies: {},
          timestamp: '2026-12-04T00:00:00Z',
        },
        healthError: null,
        onSelectSiteId: () => {},
        onOpenSubView: () => {},
        onOpenQueue: () => {},
        onToggleTheme: () => {},
        onLogout: () => {},
      })
    );
    expect(moreAdminHtml).toContain('data-testid="more-settings-panel"');
    expect(moreAdminHtml).toContain('Quick Settings');
    expect(moreAdminHtml).toContain('data-testid="more-ai-engine-status"');
    expect(moreAdminHtml).toContain('ENGINE: Ready');
    expect(moreAdminHtml).toContain('data-testid="more-open-queue-btn"');

    const moreCfoHtml = renderToStaticMarkup(
      createElement(MoreHubView, {
        session: { ...SESSION, role: 'client_cfo' },
        locale: 'en',
        theme: 'light',
        sites: [SITE],
        selectedSiteId: SITE_ID,
        browserOnline: true,
        pendingQueueCount: 0,
        healthReady: null,
        healthError: 'Health timeout',
        onSelectSiteId: () => {},
        onOpenSubView: () => {},
        onOpenQueue: () => {},
        onToggleTheme: () => {},
        onLogout: () => {},
      })
    );
    expect(moreCfoHtml).toContain('ENGINE: Fault');
    expect(moreCfoHtml).not.toContain('data-testid="more-open-queue-btn"');

    const emptyDisputesHtml = renderToStaticMarkup(
      createElement(AuditCockpitView, {
        session: SESSION,
        locale: 'en',
        sites: [SITE],
        activeSiteId: SITE_ID,
        selectedAuditId: null,
        navigationRequest: { tab: 'disputes', nonce: 1, siteId: SITE_ID },
        onSelectAuditId: () => {},
        onGoToIntake: () => {},
        onOpenTrace: () => {},
      })
    );
    expect(emptyDisputesHtml).toContain('data-testid="disputes-empty-state"');
    expect(emptyDisputesHtml).toContain(SITE.name);
  });
});
