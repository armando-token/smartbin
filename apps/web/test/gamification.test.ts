import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildHyperlocalLeague,
  computeDailyQuestStatus,
  computeLevelProgress,
  computeSiteBinHealthAndRoi,
  getIsoWeekKey,
  SHOP_CATALOG,
  type GamificationLedgerDto,
  type GamificationProfileDto,
} from '../src/utils/gamification';
import { getInitialSkin, normalizeSkinId } from '../src/utils/skin';

function makeProfile(overrides: Partial<GamificationProfileDto> = {}): GamificationProfileDto {
  return {
    id: 'prof-1',
    org_id: 'org-1',
    user_id: 'user-1',
    display_name: 'SF Tester',
    xp_total: 0,
    level: 1,
    level_title: 'Bin Rookie',
    next_level_xp: 60,
    level_progress_pct: 0,
    eco_coins_balance: 25,
    eco_coins_lifetime: 25,
    current_streak_days: 0,
    best_streak_days: 0,
    last_clean_civil_date: null,
    streak_shields_count: 1,
    double_xp_until_utc: null,
    active_skin_id: 'skin_calm_alabaster',
    active_mascot_id: 'mascot_classic',
    active_frame_id: null,
    active_title_id: null,
    unlocked_item_ids: ['skin_calm_alabaster', 'mascot_classic'],
    earned_badge_ids: [],
    mistakes_prevented_count: 0,
    clean_sorts_count: 0,
    clean_photos_count: 0,
    actions_closed_count: 0,
    weekly_xp: 0,
    weekly_iso_week: '2026-W49',
    expected_version: 1,
    created_at: '2026-12-05T18:00:00Z',
    updated_at: '2026-12-05T18:00:00Z',
    ...overrides,
  };
}

describe('SmartBin Pulse domain & skin helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computes Endowed Progress level curve accurately from Lv 1 to Lv 10', () => {
    expect(computeLevelProgress(0)).toMatchObject({
      level: 1,
      title: 'Bin Rookie',
      next_level_xp: 60,
      progress_pct: 0,
    });
    expect(computeLevelProgress(30)).toMatchObject({
      level: 1,
      progress_pct: 50,
    });
    expect(computeLevelProgress(60)).toMatchObject({
      level: 2,
      title: 'Sort Scout',
      next_level_xp: 150,
    });
    expect(computeLevelProgress(2500)).toMatchObject({
      level: 10,
      title: 'Zero-Waste Legend',
      next_level_xp: null,
      progress_pct: 100,
    });
  });

  it('keeps Bin Health Score uncalibrated when zero verified sorts/observations exist, then computes SF Audit Safe ROI', () => {
    const uncalibrated = computeSiteBinHealthAndRoi({
      evidence: [],
      correctiveActions: [],
      profile: makeProfile(),
      isSanFrancisco: true,
    });
    expect(uncalibrated.site_health.calibrated).toBe(false);
    expect(uncalibrated.site_health.score).toBeNull();
    expect(uncalibrated.roi_summary.status).toBe('calibrating');

    const safe = computeSiteBinHealthAndRoi({
      evidence: [
        {
          stream: 'compost',
          confirmation_status: 'confirmed',
          confirmed_labels: [{ material_code: 'COMPOST_FOOD_SCRAPS', category: 'accepted' }],
        },
      ],
      correctiveActions: [{ status: 'verified' }],
      profile: makeProfile({
        mistakes_prevented_count: 2,
        clean_sorts_count: 3,
        current_streak_days: 4,
      }),
      isSanFrancisco: true,
    });
    expect(safe.site_health.calibrated).toBe(true);
    expect(safe.site_health.score).toBeGreaterThanOrEqual(85);
    expect(safe.roi_summary.status).toBe('audit_safe');
    expect(safe.roi_summary.fine_exposure_daily_usd).toBe(1000);
    expect(safe.roi_summary.zwf_mandate_months).toBe(24);
  });

  it('tracks daily quest completion on either 1 prevented mistake or 2 verified clean sorts', () => {
    const baseLedger: GamificationLedgerDto[] = [
      {
        id: 'l-1',
        org_id: 'o',
        user_id: 'u',
        site_id: 's',
        idempotency_key: 'k1',
        event_type: 'mistake_prevented',
        xp_delta: 30,
        coins_delta: 15,
        item_id: 'greasy_pizza_box',
        source_ref_id: null,
        civil_date: '2026-12-05',
        metadata: {},
        created_at: '2026-12-05T18:00:00Z',
      },
    ];
    const quest = computeDailyQuestStatus(baseLedger, '2026-12-05');
    expect(quest.completed).toBe(true);
    expect(quest.claimed).toBe(false);
  });

  it('builds positive hyperlocal Block League with transparent Pilot Benchmark · SF Synthetic tags', () => {
    const { leaderboard, block_quest } = buildHyperlocalLeague({
      currentProfile: makeProfile({ xp_total: 180, level: 3, weekly_xp: 120, current_streak_days: 3 }),
      orgProfiles: [],
      activeSiteName: 'Bayfront Cafe · SF',
      activeSiteAddress: '450 Howard St',
      isSanFrancisco: true,
      currentAccuracyPct: 95,
      blockQuestClaimed: false,
      isoWeek: getIsoWeekKey('2026-12-05'),
    });

    expect(leaderboard.block_entries.some((e) => e.is_current_user && e.source_badge === 'Verified Live')).toBe(true);
    expect(
      leaderboard.block_entries.some((e) => e.is_synthetic && e.source_badge === 'Pilot Benchmark · SF Synthetic')
    ).toBe(true);
    expect(leaderboard.injunctive_norm_message.length).toBeGreaterThan(10);
    expect(block_quest.target).toBe(50);
  });

  it('normalizes skins and persists via localStorage fallback cleanly', () => {
    expect(normalizeSkinId('skin_golden_gate')).toBe('skin_golden_gate');
    expect(normalizeSkinId('invalid_skin')).toBe('skin_calm_alabaster');
    expect(SHOP_CATALOG.some((i) => i.item_id === 'skin_golden_gate' && i.cost === 40)).toBe(true);

    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => (k === 'sb-app-skin' ? 'skin_sf_eucalyptus' : null),
      },
    });
    expect(getInitialSkin()).toBe('skin_sf_eucalyptus');
  });
});
