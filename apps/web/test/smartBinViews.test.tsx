import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AuthMeResponse, Site } from '@veriwaste/contracts';
import type { ExtendedRscoSummary } from '../src/api/client';
import { AskSmartBinPanel, evaluateSmartBinChatQuery } from '../src/components/AskSmartBinPanel';
import { BottomActionBar } from '../src/components/BottomActionBar';
import { LoginView } from '../src/components/LoginView';
import { SidebarNav } from '../src/components/SidebarNav';
import { TopBar } from '../src/components/TopBar';
import { SmartBinCaptureView } from '../src/views/SmartBinCaptureView';
import { SupervisorEvidenceView } from '../src/views/SupervisorEvidenceView';

const ORG_ID = '10000000-0000-4000-8000-000000000101';
const USER_ID = '10000000-0000-4000-8000-000000000300';
const SF_SITE_ID = '10000000-0000-4000-8000-000000000201';
const OAK_SITE_ID = '10000000-0000-4000-8000-000000000203';

const ADMIN_SESSION: AuthMeResponse = {
  user: { id: USER_ID, email: 'admin@smartbin.local', display_name: 'SmartBin Admin' },
  org: {
    id: ORG_ID,
    slug: 'org_smartbin_sf',
    name: 'SmartBin SF Pilot',
    currency: 'USD',
    timezone: 'America/Los_Angeles',
    is_synthetic: true,
  },
  role: 'admin_smartwaste',
  csrf_token: 'csrf-sb',
  site_ids: [SF_SITE_ID, OAK_SITE_ID],
};

const CFO_SESSION: AuthMeResponse = {
  ...ADMIN_SESSION,
  role: 'client_cfo',
  site_ids: [SF_SITE_ID],
};

const SF_SITE: Site = {
  id: SF_SITE_ID,
  org_id: ORG_ID,
  vendor_account_number: 'SB-SF-001',
  vendor_name: 'Recology SF',
  name: 'Bayfront Cafe · SF',
  address_line1: '450 Howard St',
  city: 'San Francisco',
  state: 'CA',
  postal_code: '94105',
  customer_class: 'commercial',
  has_compactor: false,
  bins_config: [
    {
      bin_id: 'BIN-C1',
      stream: 'compost',
      bin_count: 2,
      bin_capacity_cy: 3,
      pickups_per_week: 3,
      has_compactor: false,
      location_type: 'exterior',
      distance_ft: 60,
      elevation_ft: 0,
    },
    {
      bin_id: 'BIN-R1',
      stream: 'recycling',
      bin_count: 2,
      bin_capacity_cy: 3,
      pickups_per_week: 3,
      has_compactor: false,
      location_type: 'exterior',
      distance_ft: 60,
      elevation_ft: 0,
    },
  ],
  service_config: {
    weekend_service: false,
    excess_cardboard_basis: 'ceil_8cuft',
    service_days: ['Mon', 'Wed', 'Fri'],
    evergreen_notice_days: 60,
    renewal_effective_date: '2027-01-01',
    credit_window_days: 30,
    proration_weight: 0.7,
  },
  effective_from: '2026-01-01',
  effective_to: null,
};

const OAK_SITE: Site = {
  ...SF_SITE,
  id: OAK_SITE_ID,
  name: 'Oakland Depot · Non-SF',
  city: 'Oakland',
  postal_code: '94612',
};

describe('SmartBin Camera-First & RBAC rendering', () => {
  it('renders SmartBinCaptureView with Live Camera AI Scanner Hero FIRST and zero On device clutter', () => {
    const html = renderToStaticMarkup(
      createElement(SmartBinCaptureView, {
        session: ADMIN_SESSION,
        locale: 'en',
        sites: [SF_SITE],
        selectedSiteId: SF_SITE_ID,
        onSelectSiteId: () => {},
        browserOnline: true,
        onQueueCountChange: () => {},
        onStartLiveWithCamera: () => {},
      })
    );

    expect(html).toContain('smartbin-camera-hero');
    expect(html).toContain('Live Camera AI Scanner');
    expect(html).toContain('Start Live Camera');
    expect(html).toContain('Take / Upload Photo');
    expect(html).toContain('camera-hero-live-btn');
    expect(html).toContain('San Francisco, CA');
    // Offline clutter must be gone when online with 0 queued captures
    expect(html).not.toContain('On device (0)');
    expect(html).not.toContain('Synced');
    // Ensure no invoice/contract strings leaked into SmartBinCaptureView
    expect(html).not.toContain('invoice_pdf');
    expect(html).not.toContain('Trigger Deterministic Audit');
  });

  it('renders Non-SF badge on Oakland site without guessing SF rules', () => {
    const html = renderToStaticMarkup(
      createElement(SmartBinCaptureView, {
        session: ADMIN_SESSION,
        locale: 'en',
        sites: [OAK_SITE],
        selectedSiteId: OAK_SITE_ID,
        onSelectSiteId: () => {},
        browserOnline: true,
        onQueueCountChange: () => {},
      })
    );

    expect(html).toContain('Oakland, CA · Non-SF');
    expect(html).not.toContain('Use the blue recycling bin');
  });

  it('renders SupervisorEvidenceView with site evidence and enforces read-only corrective actions for client_cfo (canEditRsco=false)', () => {
    const evId = '10000000-0000-4000-8000-000000000501';
    const caId = '10000000-0000-4000-8000-000000000601';
    const summary: ExtendedRscoSummary = {
      assessment: {
        site_id: SF_SITE_ID,
        has_compactor: false,
        has_roll_off_compactor: false,
        uncompacted_weekly_cy: 12,
        service_data_complete: true,
        rsco_applicable: true,
        rsco_status: 'non_compliant',
        reason_codes: [],
        audit_level: 'observation',
        observations: [],
        corrective_actions_required: true,
        rscop_required: false,
        sb1383_triggered: false,
        sb54_applicable: false,
        summary: 'Observation recorded',
      },
      evidence: [
        {
          id: evId,
          org_id: ORG_ID,
          site_id: SF_SITE_ID,
          bin_id: 'BIN-C1',
          stream: 'compost',
          phase: 'pre_pickup',
          captured_at_utc: '2026-12-05T18:00:00.000Z',
          captured_local_date: '2026-12-05',
          object_id: '10000000-0000-4000-8000-000000000401',
          sanitized_object_id: null,
          image_sha256: 'a'.repeat(64),
          quality_status: 'ok',
          fill_band: '50_75',
          proposed_labels: [],
          confirmed_labels: [
            { material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited', confidence: 0.95 },
          ],
          abstention_reason: null,
          confirmation_status: 'confirmed',
          confirmed_by: USER_ID,
          confirmed_at: '2026-12-05T18:01:00.000Z',
          expected_version: 2,
          created_at: '2026-12-05T18:00:00.000Z',
        },
      ],
      corrective_actions: [
        {
          id: caId,
          org_id: ORG_ID,
          site_id: SF_SITE_ID,
          shift: 'AM',
          stream: 'compost',
          issue_type: 'contamination',
          material_code: 'CONTAM_GLASS_IN_COMPOST',
          assigned_to: 'Shift Lead',
          instruction: 'Contamination confirmed on bin BIN-C1',
          due_date: '2026-12-06',
          status: 'open',
          source_evidence_id: evId,
          followup_photo_id: null,
          closed_by: null,
          closed_at: null,
          verified_by: null,
          verified_at: null,
          closure_notes: null,
          created_at: '2026-12-05T18:01:00.000Z',
          updated_at: '2026-12-05T18:01:00.000Z',
        },
      ],
      rscop_plans: [],
      weight_tickets: [],
      reports: [],
      measured_samples: [],
    };

    const cfoHtml = renderToStaticMarkup(
      createElement(SupervisorEvidenceView, {
        session: CFO_SESSION,
        locale: 'en',
        sites: [SF_SITE],
        selectedSiteId: SF_SITE_ID,
        initialSummary: summary,
        onSelectSiteId: () => {},
      })
    );
    expect(cfoHtml).toContain('BIN-C1');
    expect(cfoHtml).toContain('CONTAM_GLASS_IN_COMPOST');
    expect(cfoHtml).toContain('Read-only (client_cfo)');
    expect(cfoHtml).not.toContain('Close &amp; Verify');

    const adminHtml = renderToStaticMarkup(
      createElement(SupervisorEvidenceView, {
        session: ADMIN_SESSION,
        locale: 'en',
        sites: [SF_SITE],
        selectedSiteId: SF_SITE_ID,
        initialSummary: summary,
        onSelectSiteId: () => {},
      })
    );
    expect(adminHtml).toContain('Close &amp; Verify');
    expect(adminHtml).toContain('Follow-Up Photo (same site)');
  });

  it('renders Calm OS SidebarNav, TopBar, BottomActionBar, and LoginView with SmartBin identity', () => {
    const sharedHealth = {
      status: 'ready' as const,
      db_ok: true,
      object_store_ok: true,
      worker_heartbeat_ok: true,
      tariff_last_fetched_at: null,
      apify_status: 'disabled' as const,
      model_status: 'replay_only' as const,
      run_profile: 'synthetic_local' as const,
      canonical_run_profile: 'synthetic_local' as const,
    };

    const sidebarHtml = renderToStaticMarkup(
      createElement(SidebarNav, {
        session: ADMIN_SESSION,
        activeTab: 'capture',
        onSelectTab: () => {},
        theme: 'light',
        onToggleTheme: () => {},
        healthReady: sharedHealth,
        healthError: null,
        browserOnline: true,
        pendingQueueCount: 0,
        openTaskCount: 2,
        demoPresenterEnabled: true,
        demoPersona: 'worker',
        onSelectDemoPersona: () => {},
        onLogout: () => {},
      })
    );
    expect(sidebarHtml).toContain('SmartBin');
    expect(sidebarHtml).toContain('Sort &amp; Capture');
    expect(sidebarHtml).toContain('Supervisor Review');
    expect(sidebarHtml).not.toContain('On-device queue');
    expect(sidebarHtml).toContain('Worker');
    expect(sidebarHtml).toContain('Supervisor');

    const topHtml = renderToStaticMarkup(
      createElement(TopBar, {
        session: ADMIN_SESSION,
        activeTab: 'capture',
        onSelectTab: () => {},
        sites: [SF_SITE],
        selectedSiteId: SF_SITE_ID,
        onRequestSiteChange: () => {},
        detectedLocation: {
          source: 'gps',
          latitude: 37.7897,
          longitude: -122.3942,
          city: 'San Francisco',
          state: 'CA',
          country: 'US',
          is_san_francisco: true,
          nearest_site_id: SF_SITE_ID,
          nearest_site_name: 'Bayfront Cafe · SF',
          distance_km: 0.1,
          auto_matched_site: true,
          jurisdiction_label: 'San Francisco, CA · SF Rules Active',
          detected_at: '2026-12-05T23:00:00Z',
        },
        locationMode: 'auto',
        onRefreshGps: () => {},
        locale: 'en',
        theme: 'light',
        onToggleTheme: () => {},
        healthReady: sharedHealth,
        healthError: null,
        browserOnline: true,
        pendingQueueCount: 0,
        openTaskCount: 2,
        demoPresenterEnabled: true,
        demoPersona: 'worker',
        onSelectDemoPersona: () => {},
        askOpen: false,
        livePhase: 'off',
        onToggleAsk: () => {},
        onStartLive: () => {},
        onLogout: () => {},
      })
    );
    expect(topHtml).toContain('auto-location-pill');
    expect(topHtml).toContain('GPS');
    expect(topHtml).not.toContain('global-site-select');
    expect(topHtml).toContain('strip-live-btn');
    expect(topHtml).toContain('open-ask-panel-btn');
    expect(topHtml).toContain('SF Rules');

    const navHtml = renderToStaticMarkup(
      createElement(BottomActionBar, {
        activeTab: 'capture',
        locale: 'en',
        pendingQueueCount: 1,
        openTaskCount: 2,
        onSelectTab: () => {},
      })
    );
    expect(navHtml).toContain('Sort &amp; Capture');
    expect(navHtml).toContain('Supervisor Review');

    const loginHtml = renderToStaticMarkup(
      createElement(LoginView, {
        locale: 'en',
        theme: 'light',
        onToggleTheme: () => {},
        onAuthenticated: () => {},
        healthReady: null,
      })
    );
    expect(loginHtml).toContain('SmartBin Sign In');
    expect(loginHtml).toContain('worker@smartbin.local');
  });

  it('renders AskSmartBinPanel with ChatGPT Live controls and resolves SF sorting, Oakland abstention, and tab nav', () => {
    const oakSite: Site = {
      ...SF_SITE,
      id: OAK_SITE_ID,
      name: 'Oakland Depot · Non-SF',
      city: 'Oakland',
      state: 'CA',
      postal_code: '94612',
    };

    const panelHtml = renderToStaticMarkup(
      createElement(AskSmartBinPanel, {
        open: true,
        locale: 'en',
        session: ADMIN_SESSION,
        sites: [SF_SITE, oakSite],
        selectedSiteId: SF_SITE_ID,
        onClose: () => {},
        onSelectSiteId: () => {},
        onSelectTab: () => {},
      })
    );
    expect(panelHtml).toContain('Ask SmartBin');
    expect(panelHtml).toContain('ChatGPT Live Voice (WebRTC) + SF City Rules');
    expect(panelHtml).toContain('ask-live-toggle-btn');
    expect(panelHtml).toContain('ask-input');

    const sfAnswer = evaluateSmartBinChatQuery({
      query: 'Where does an empty glass bottle go?',
      sites: [SF_SITE, oakSite],
      selectedSiteId: SF_SITE_ID,
    });
    expect(sfAnswer.handled).toBe(true);
    expect(sfAnswer.abstained).toBeFalsy();
    expect(sfAnswer.text).toContain('Use the blue recycling bin');
    expect(sfAnswer.sourceUrl).toBe('https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty');

    const oakAbstain = evaluateSmartBinChatQuery({
      query: 'Where does an empty glass bottle go?',
      sites: [SF_SITE, oakSite],
      selectedSiteId: OAK_SITE_ID,
    });
    expect(oakAbstain.handled).toBe(true);
    expect(oakAbstain.abstained).toBe(true);

    const navReview = evaluateSmartBinChatQuery({
      query: 'Open Supervisor Review',
      sites: [SF_SITE, oakSite],
      selectedSiteId: SF_SITE_ID,
    });
    expect(navReview.handled).toBe(true);
    expect(navReview.navigateTab).toBe('review');
  });
});
