import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AuthMeResponse, Site } from '@veriwaste/contracts';
import type { ExtendedRscoSummary } from '../src/api/client';
import { AskSmartBinPanel, evaluateSmartBinChatQuery } from '../src/components/AskSmartBinPanel';
import { BottomActionBar } from '../src/components/BottomActionBar';
import { LoginView } from '../src/components/LoginView';
import { SidebarNav } from '../src/components/SidebarNav';
import { SortingVerdictSignal } from '../src/components/SortingVerdictSignal';
import { TopBar } from '../src/components/TopBar';
import type { PulseSummaryResponse } from '../src/utils/gamification';
import { SmartBinCaptureView } from '../src/views/SmartBinCaptureView';
import { SmartBinPulseView } from '../src/views/SmartBinPulseView';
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
    expect(sidebarHtml).toContain('sidebar-brand-home-btn');
    expect(sidebarHtml).toContain('Sort &amp; Capture');
    expect(sidebarHtml).toContain('Supervisor Review');
    expect(sidebarHtml).not.toContain('On-device queue');
    expect(sidebarHtml).toContain('Worker');
    expect(sidebarHtml).toContain('Supervisor');

    const topHtml = renderToStaticMarkup(
      createElement(TopBar, {
        session: ADMIN_SESSION,
        activeTab: 'pulse',
        onSelectTab: () => {},
        canGoBack: true,
        isHome: false,
        onGoBack: () => {},
        onGoHome: () => {},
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
        pulseSummary: {
          profile: {
            id: 'p1',
            org_id: ORG_ID,
            user_id: USER_ID,
            display_name: 'SmartBin Admin',
            xp_total: 90,
            level: 2,
            level_title: 'Sort Scout',
            next_level_xp: 150,
            level_progress_pct: 33,
            eco_coins_balance: 70,
            eco_coins_lifetime: 70,
            current_streak_days: 4,
            best_streak_days: 4,
            last_clean_civil_date: '2026-12-05',
            streak_shields_count: 1,
            double_xp_until_utc: null,
            active_skin_id: 'skin_calm_alabaster',
            active_mascot_id: 'mascot_classic',
            active_frame_id: null,
            active_title_id: null,
            unlocked_item_ids: ['skin_calm_alabaster', 'mascot_classic'],
            earned_badge_ids: [],
            mistakes_prevented_count: 1,
            clean_sorts_count: 2,
            clean_photos_count: 0,
            actions_closed_count: 0,
            weekly_xp: 90,
            weekly_iso_week: '2026-W49',
            expected_version: 1,
            created_at: '2026-12-05T18:00:00Z',
            updated_at: '2026-12-05T18:00:00Z',
          },
          site_id: SF_SITE_ID,
          site_name: SF_SITE.name,
          is_san_francisco: true,
          site_health: {
            calibrated: true,
            score: 92,
            accuracy_score: 100,
            consistency_score: 80,
            resolution_score: 100,
            observations_count: 1,
            clean_observations_count: 1,
            contaminated_observations_count: 0,
            open_corrective_actions: 0,
            verified_closures_count: 1,
            mistakes_prevented_count: 1,
          },
          roi_summary: {
            status: 'audit_safe',
            recycling_contam_pct: 0,
            recycling_limit_pct: 10,
            compost_contam_pct: 0,
            compost_limit_pct: 5,
            fine_exposure_daily_usd: 1000,
            zwf_mandate_months: 24,
            headline: 'SF Audit Safe · Zero Contamination Exposure',
            detail: 'Below SF limit.',
          },
          daily_quest: {
            quest_id: 'dq-1',
            title: 'Daily Clean Sort Mission',
            description: 'Verify 2 clean sorts.',
            progress: 1,
            target: 2,
            completed: false,
            claimed: false,
            reward_xp: 40,
            reward_coins: 30,
            civil_date: '2026-12-05',
          },
          block_quest: {
            quest_id: 'bq-1',
            title: 'SoMa · 450 Howard St Collective Goal',
            description: '50 clean sorts.',
            progress: 40,
            target: 50,
            completed: false,
            claimed: false,
            reward_xp: 50,
            reward_coins: 40,
            iso_week: '2026-W49',
            block_label: 'SoMa · 450 Howard St',
          },
          leaderboard: {
            block_label: 'SoMa · 450 Howard St',
            iso_week: '2026-W49',
            tier_name: 'Neighborhood Steward Tier',
            user_rank: 2,
            percentile_top: 40,
            injunctive_norm_message: 'Top 40% on SoMa · 450 Howard St',
            block_entries: [],
            team_entries: [],
          },
          badges: [],
          shop_catalog: [],
          recent_events: [],
        } satisfies PulseSummaryResponse,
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
    expect(topHtml).toContain('topbar-back-btn');
    expect(topHtml).toContain('topbar-home-btn');
    expect(topHtml).toContain('GPS');
    expect(topHtml).not.toContain('global-site-select');
    expect(topHtml).toContain('topbar-pulse-pill');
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
    expect(navHtml).toContain('Pulse');
    expect(navHtml).toContain('Supervisor Review');

    const pulseHtml = renderToStaticMarkup(
      createElement(SmartBinPulseView, {
        session: ADMIN_SESSION,
        sites: [SF_SITE],
        selectedSiteId: SF_SITE_ID,
        summary: {
          profile: {
            id: 'p1',
            org_id: ORG_ID,
            user_id: USER_ID,
            display_name: 'SmartBin Admin',
            xp_total: 90,
            level: 2,
            level_title: 'Sort Scout',
            next_level_xp: 150,
            level_progress_pct: 33,
            eco_coins_balance: 70,
            eco_coins_lifetime: 70,
            current_streak_days: 4,
            best_streak_days: 4,
            last_clean_civil_date: '2026-12-05',
            streak_shields_count: 1,
            double_xp_until_utc: null,
            active_skin_id: 'skin_calm_alabaster',
            active_mascot_id: 'mascot_classic',
            active_frame_id: null,
            active_title_id: null,
            unlocked_item_ids: ['skin_calm_alabaster', 'mascot_classic'],
            earned_badge_ids: [],
            mistakes_prevented_count: 1,
            clean_sorts_count: 2,
            clean_photos_count: 0,
            actions_closed_count: 0,
            weekly_xp: 90,
            weekly_iso_week: '2026-W49',
            expected_version: 1,
            created_at: '2026-12-05T18:00:00Z',
            updated_at: '2026-12-05T18:00:00Z',
          },
          site_id: SF_SITE_ID,
          site_name: SF_SITE.name,
          is_san_francisco: true,
          site_health: {
            calibrated: true,
            score: 92,
            accuracy_score: 100,
            consistency_score: 80,
            resolution_score: 100,
            observations_count: 1,
            clean_observations_count: 1,
            contaminated_observations_count: 0,
            open_corrective_actions: 0,
            verified_closures_count: 1,
            mistakes_prevented_count: 1,
          },
          roi_summary: {
            status: 'audit_safe',
            recycling_contam_pct: 0,
            recycling_limit_pct: 10,
            compost_contam_pct: 0,
            compost_limit_pct: 5,
            fine_exposure_daily_usd: 1000,
            zwf_mandate_months: 24,
            headline: 'SF Audit Safe · Zero Contamination Exposure',
            detail: 'Below SF limit.',
          },
          daily_quest: {
            quest_id: 'dq-1',
            title: 'Daily Clean Sort Mission',
            description: 'Verify 2 clean sorts.',
            progress: 1,
            target: 2,
            completed: false,
            claimed: false,
            reward_xp: 40,
            reward_coins: 30,
            civil_date: '2026-12-05',
          },
          block_quest: {
            quest_id: 'bq-1',
            title: 'SoMa · 450 Howard St Collective Goal',
            description: '50 clean sorts.',
            progress: 40,
            target: 50,
            completed: false,
            claimed: false,
            reward_xp: 50,
            reward_coins: 40,
            iso_week: '2026-W49',
            block_label: 'SoMa · 450 Howard St',
          },
          leaderboard: {
            block_label: 'SoMa · 450 Howard St',
            iso_week: '2026-W49',
            tier_name: 'Neighborhood Steward Tier',
            user_rank: 2,
            percentile_top: 40,
            injunctive_norm_message: 'Top 40% on SoMa · 450 Howard St',
            block_entries: [],
            team_entries: [],
          },
          badges: [],
          shop_catalog: [],
          recent_events: [],
        },
        loading: false,
        error: null,
        onRefresh: () => {},
        onClaimDailyQuest: () => {},
        onClaimBlockQuest: () => {},
        onPurchaseItem: () => {},
        onEquipCosmetic: () => {},
        onNavigateTab: () => {},
      })
    );
    expect(pulseHtml).toContain('SmartBin Pulse &amp; Rewards');
    expect(pulseHtml).toContain('pulse-back-btn');
    expect(pulseHtml).toContain('pulse-home-btn');
    expect(pulseHtml).toContain('sb-view-action-row');
    expect(pulseHtml).toContain('bin-health-ring');
    expect(pulseHtml).toContain('SF Audit Safe');
    expect(pulseHtml).toContain('70 EcoCoins');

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
    expect(panelHtml).toContain('ask-back-btn');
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

    const navBack = evaluateSmartBinChatQuery({
      query: 'Go back',
      sites: [SF_SITE, oakSite],
      selectedSiteId: SF_SITE_ID,
    });
    expect(navBack.handled).toBe(true);
    expect(navBack.navigateAction).toBe('back');

    const navHome = evaluateSmartBinChatQuery({
      query: 'Go to main menu',
      sites: [SF_SITE, oakSite],
      selectedSiteId: SF_SITE_ID,
    });
    expect(navHome.handled).toBe(true);
    expect(navHome.navigateAction).toBe('home');
  });

  it('renders Traffic Light RED $1,000/day fine alert on wrong bin and GREEN OK hand on correct sort', () => {
    const redHtml = renderToStaticMarkup(
      createElement(SortingVerdictSignal, {
        state: 'danger',
        locale: 'en',
        itemLabel: 'Greasy pizza box',
        wrongBinStream: 'recycling',
        recommendedBin: 'compost',
        testIdPrefix: 'test-red',
        onConfirmAction: () => {},
      })
    );
    expect(redHtml).toContain('data-active-light="red"');
    expect(redHtml).toContain('UP TO $1,000/DAY');
    expect(redHtml).toContain('$30,000/mo');
    expect(redHtml).toContain('&gt;10% limit');
    expect(redHtml).toContain('24 mos ZWF');
    expect(redHtml).toContain('Dodge $1,000/day fine');

    const greenHtml = renderToStaticMarkup(
      createElement(SortingVerdictSignal, {
        state: 'safe',
        rescued: true,
        locale: 'en',
        itemLabel: 'Greasy pizza box',
        recommendedBin: 'compost',
        testIdPrefix: 'test-green',
        onConfirmAction: () => {},
      })
    );
    expect(greenHtml).toContain('data-active-light="green"');
    expect(greenHtml).toContain('test-green-ok-hand-btn');
    expect(greenHtml).toContain('GREAT JOB!');
    expect(greenHtml).toContain('$0 Fine Risk');
    expect(greenHtml).toContain('AWESOME SAVE!');

    const trashRedEsHtml = renderToStaticMarkup(
      createElement(SortingVerdictSignal, {
        state: 'danger',
        locale: 'es',
        itemLabel: 'Botella de vidrio vacía',
        wrongBinStream: 'trash',
        recommendedBin: 'recycling',
        testIdPrefix: 'test-red-es',
        onConfirmAction: () => {},
      })
    );
    expect(trashRedEsHtml).toContain('data-active-light="red"');
    expect(trashRedEsHtml).toContain('¡CUIDADO!');
    expect(trashRedEsHtml).toContain('UP TO $1,000/DAY');
    expect(trashRedEsHtml).toContain('&gt;25% limit');

    const safeEsHtml = renderToStaticMarkup(
      createElement(SortingVerdictSignal, {
        state: 'safe',
        locale: 'es',
        itemLabel: 'Botella de vidrio vacía',
        recommendedBin: 'recycling',
        testIdPrefix: 'test-green-es',
      })
    );
    expect(safeEsHtml).toContain('¡MUY BIEN!');
    expect(safeEsHtml).toContain('$0 Fine Risk');

    // Verify SmartBinCaptureView integrates RED Traffic Light when camera spots wrong bin
    const captureWrongHtml = renderToStaticMarkup(
      createElement(SmartBinCaptureView, {
        session: ADMIN_SESSION,
        locale: 'en',
        sites: [SF_SITE],
        selectedSiteId: SF_SITE_ID,
        browserOnline: true,
        onQueueCountChange: () => {},
        latestVision: {
          detected_item: 'Greasy pizza box',
          matched_sf_rule_id: 'greasy_pizza_box',
          visible_bin_stream: 'recycling',
          recommended_bin: 'compost',
          matched_bin_id: 'BIN-R1',
          is_wrong_bin: true,
          confidence: 0.94,
          fill_band: '25_50',
          quality_status: 'ok',
          material_codes: ['COMPOST_FOOD_SCRAPS'],
          headline: 'Greasy pizza box in recycling -> Move to Green Compost',
          action_instruction: 'Move to Green Compost.',
          spoken_feedback: 'STOP! Up to $1,000 a day fine!',
          source_url: 'https://www.sfenvironment.org/sfrecycles/item/greasy-pizza-boxes',
          source_label: 'SF Environment',
          abstained: false,
          abstain_reason: null,
          model: 'automatic',
          analyzed_at: '2026-12-05T23:30:00Z',
        },
      })
    );
    expect(captureWrongHtml).toContain('camera-verdict-traffic-light');
    expect(captureWrongHtml).toContain('data-active-light="red"');
    expect(captureWrongHtml).toContain('UP TO $1,000/DAY');
    expect(captureWrongHtml).toContain('vision-mistake-prevented-btn');

    // Verify SmartBinCaptureView integrates GREEN Traffic Light + OK Hand when item matches visible bin
    const captureRightHtml = renderToStaticMarkup(
      createElement(SmartBinCaptureView, {
        session: ADMIN_SESSION,
        locale: 'en',
        sites: [SF_SITE],
        selectedSiteId: SF_SITE_ID,
        browserOnline: true,
        onQueueCountChange: () => {},
        latestVision: {
          detected_item: 'Empty glass bottle',
          matched_sf_rule_id: 'empty_glass_bottle',
          visible_bin_stream: 'recycling',
          recommended_bin: 'recycling',
          matched_bin_id: 'BIN-R1',
          is_wrong_bin: false,
          confidence: 0.96,
          fill_band: '25_50',
          quality_status: 'ok',
          material_codes: ['GLASS_BOTTLE_CLEAN'],
          headline: 'Empty glass bottle -> Blue Recycling bin',
          action_instruction: 'Great job!',
          spoken_feedback: 'Green light! Zero fine risk!',
          source_url: 'https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty',
          source_label: 'SF Environment',
          abstained: false,
          abstain_reason: null,
          model: 'automatic',
          analyzed_at: '2026-12-05T23:31:00Z',
        },
      })
    );
    expect(captureRightHtml).toContain('data-active-light="green"');
    expect(captureRightHtml).toContain('camera-verdict-ok-hand-btn');
    expect(captureRightHtml).toContain('$0 Fine Risk');
  });
});
