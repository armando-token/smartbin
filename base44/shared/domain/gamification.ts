// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { VeriWasteError } from '../contracts/index.ts';
import {
  civilDiffDays,
  civilSubDays,
  civilToEpochDays,
  dayOfWeekFromCivil,
  parseCivilDate,
  utcIsoToLocalCivilDate,
} from './calendar.ts';

export type GamificationEventType =
  | 'mistake_prevented'
  | 'clean_sort_verified'
  | 'vision_scan_verified'
  | 'clean_photo_confirmed'
  | 'corrective_action_closed'
  | 'daily_quest_claimed'
  | 'streak_milestone'
  | 'block_quest_bonus'
  | 'shop_purchase'
  | 'streak_shield_consumed';

export type ClientRecordableEventType =
  | 'mistake_prevented'
  | 'clean_sort_verified'
  | 'vision_scan_verified';

export const CLIENT_RECORDABLE_EVENTS: ReadonlySet<string> = new Set<ClientRecordableEventType>([
  'mistake_prevented',
  'clean_sort_verified',
  'vision_scan_verified',
]);

export type AppSkinId =
  | 'skin_calm_alabaster'
  | 'skin_golden_gate'
  | 'skin_sf_eucalyptus'
  | 'skin_solar_compost'
  | 'skin_midnight_bay';

export type MascotSkinId =
  | 'mascot_classic'
  | 'mascot_fog_beanie'
  | 'mascot_chef_hat'
  | 'mascot_gold_crown';

export type FrameId = 'frame_emerald' | 'frame_sf_bridge' | 'frame_audit_guard';
export type TitleId = 'title_pizza_pro' | 'title_compost_cap' | 'title_block_guard';

export type CosmeticSlot = 'skin' | 'mascot' | 'frame' | 'title';
export type ShopItemCategory = 'utility' | 'skin' | 'mascot' | 'frame' | 'title' | 'perk';

export interface RewardRuleConfig {
  readonly xp: number;
  readonly coins: number;
  readonly dailyCap?: number;
  readonly maxSameItemPerDay?: number;
  readonly cooldownSec?: number;
}

export const GAMIFICATION_REWARD_TABLE: Readonly<
  Record<
    Exclude<GamificationEventType, 'streak_milestone' | 'shop_purchase' | 'streak_shield_consumed'>,
    RewardRuleConfig
  >
> = {
  mistake_prevented: { xp: 30, coins: 15, dailyCap: 5, cooldownSec: 60 },
  clean_sort_verified: { xp: 15, coins: 8, dailyCap: 6, maxSameItemPerDay: 2, cooldownSec: 60 },
  vision_scan_verified: { xp: 35, coins: 20, dailyCap: 5, cooldownSec: 60 },
  clean_photo_confirmed: { xp: 40, coins: 25 },
  corrective_action_closed: { xp: 60, coins: 35 },
  daily_quest_claimed: { xp: 40, coins: 30 },
  block_quest_bonus: { xp: 50, coins: 40 },
};

export const STREAK_MILESTONES: Readonly<Record<number, { readonly xp: number; readonly coins: number }>> = {
  3: { xp: 50, coins: 30 },
  7: { xp: 100, coins: 60 },
  14: { xp: 175, coins: 100 },
  30: { xp: 250, coins: 150 },
};

export interface LevelStep {
  readonly level: number;
  readonly title: string;
  readonly min_xp: number;
  readonly unlock_note: string;
}

export const LEVEL_CURVE: readonly LevelStep[] = [
  { level: 1, title: 'Bin Rookie', min_xp: 0, unlock_note: 'Calm Alabaster skin + Bino Classic' },
  { level: 2, title: 'Sort Scout', min_xp: 60, unlock_note: 'Block League unlocked + 10 bonus EcoCoins' },
  { level: 3, title: 'Compost Ally', min_xp: 150, unlock_note: 'Compost Ally rank badge' },
  { level: 4, title: 'Street Steward', min_xp: 280, unlock_note: 'Street Steward league tier' },
  { level: 5, title: 'SF Zero-Waste Pro', min_xp: 450, unlock_note: '+1 free Streak Shield unlocked' },
  { level: 6, title: 'Contamination Hunter', min_xp: 680, unlock_note: 'Contamination Hunter recognition' },
  { level: 7, title: 'Block Captain', min_xp: 980, unlock_note: 'Golden Block Captain league tier' },
  { level: 8, title: 'Bay Guardian', min_xp: 1350, unlock_note: 'Bay Guardian identity' },
  { level: 9, title: 'Recology Whisperer', min_xp: 1800, unlock_note: 'Recology Whisperer recognition' },
  { level: 10, title: 'Zero-Waste Legend', min_xp: 2400, unlock_note: 'SF Zero-Waste Legend mastery' },
];

export interface LevelProgress {
  readonly level: number;
  readonly title: string;
  readonly xp_total: number;
  readonly current_level_min_xp: number;
  readonly next_level_xp: number | null;
  readonly xp_to_next_level: number;
  readonly progress_pct: number;
}

export function computeLevelProgress(xpTotal: number): LevelProgress {
  const safeXp = Math.max(0, Math.round(Number.isFinite(xpTotal) ? xpTotal : 0));
  let current = LEVEL_CURVE[0]!;
  for (const step of LEVEL_CURVE) {
    if (safeXp >= step.min_xp) {
      current = step;
    }
  }
  const next = LEVEL_CURVE.find((s) => s.level === current.level + 1) ?? null;
  if (!next) {
    return {
      level: current.level,
      title: current.title,
      xp_total: safeXp,
      current_level_min_xp: current.min_xp,
      next_level_xp: null,
      xp_to_next_level: 0,
      progress_pct: 100,
    };
  }
  const span = Math.max(1, next.min_xp - current.min_xp);
  const gained = safeXp - current.min_xp;
  const pct = Math.max(0, Math.min(100, Math.round((gained / span) * 100)));
  return {
    level: current.level,
    title: current.title,
    xp_total: safeXp,
    current_level_min_xp: current.min_xp,
    next_level_xp: next.min_xp,
    xp_to_next_level: Math.max(0, next.min_xp - safeXp),
    progress_pct: pct,
  };
}

export interface ShopItemDefinition {
  readonly item_id: string;
  readonly name: string;
  readonly description: string;
  readonly category: ShopItemCategory;
  readonly slot?: CosmeticSlot;
  readonly cost: number;
  readonly consumable?: boolean;
  readonly max_inventory?: number;
  readonly boost_minutes?: number;
  readonly purchasable: boolean;
  readonly pilot_preview?: boolean;
  readonly accent_preview?: string;
}

export const SHOP_CATALOG: readonly ShopItemDefinition[] = [
  // Category 1 · Utility & Streak Protection
  {
    item_id: 'util_streak_shield',
    name: 'Streak Shield',
    description: 'Automatically protects your clean streak if you miss 1 calendar day (max 2 held).',
    category: 'utility',
    cost: 50,
    consumable: true,
    max_inventory: 2,
    purchasable: true,
    accent_preview: '#1D5FD6',
  },
  {
    item_id: 'util_double_xp',
    name: '2× Clean Shift (30m)',
    description: 'Doubles verified XP earned for 30 minutes (respects daily anti-spam caps).',
    category: 'utility',
    cost: 60,
    consumable: true,
    boost_minutes: 30,
    purchasable: true,
    accent_preview: '#9A4D00',
  },
  // Category 2 · App Skins (Calm OS live themes)
  {
    item_id: 'skin_calm_alabaster',
    name: 'Calm Alabaster',
    description: 'Default warm alabaster and crisp civic blue Calm OS theme.',
    category: 'skin',
    slot: 'skin',
    cost: 0,
    purchasable: true,
    accent_preview: '#1D5FD6',
  },
  {
    item_id: 'skin_golden_gate',
    name: 'Golden Gate Terracotta',
    description: 'Warm SF cream surface with Golden Gate terracotta accents (WCAG AA).',
    category: 'skin',
    slot: 'skin',
    cost: 40,
    purchasable: true,
    accent_preview: '#C04A2B',
  },
  {
    item_id: 'skin_sf_eucalyptus',
    name: 'SF Bay Eucalyptus',
    description: 'Biophilic Presidio eucalyptus green and serene mint tones.',
    category: 'skin',
    slot: 'skin',
    cost: 75,
    purchasable: true,
    accent_preview: '#156F5B',
  },
  {
    item_id: 'skin_solar_compost',
    name: 'Solar Compost Gold',
    description: 'Warm organic amber and deep olive tones celebrating SF organics.',
    category: 'skin',
    slot: 'skin',
    cost: 110,
    purchasable: true,
    accent_preview: '#A85D00',
  },
  {
    item_id: 'skin_midnight_bay',
    name: 'Midnight Bay Emerald',
    description: 'Deep twilight harbor palette with crisp emerald and bay cyan accents.',
    category: 'skin',
    slot: 'skin',
    cost: 150,
    purchasable: true,
    accent_preview: '#0F766E',
  },
  // Category 3 · Bino Mascot Skins
  {
    item_id: 'mascot_classic',
    name: 'Bino Classic',
    description: 'Your friendly minimalist SmartBin companion with clean visor.',
    category: 'mascot',
    slot: 'mascot',
    cost: 0,
    purchasable: true,
    accent_preview: '#1D5FD6',
  },
  {
    item_id: 'mascot_fog_beanie',
    name: 'SF Fog Beanie',
    description: 'Cozy knit Karl-the-Fog beanie for Bino on brisk SoMa mornings.',
    category: 'mascot',
    slot: 'mascot',
    cost: 45,
    purchasable: true,
    accent_preview: '#475569',
  },
  {
    item_id: 'mascot_chef_hat',
    name: 'Zero-Waste Chef',
    description: 'Crisp kitchen toque tailored for cafe and restaurant teams.',
    category: 'mascot',
    slot: 'mascot',
    cost: 80,
    purchasable: true,
    accent_preview: '#157347',
  },
  {
    item_id: 'mascot_gold_crown',
    name: 'Block Champion',
    description: 'Minimalist golden crown honoring SF zero-waste block leaders.',
    category: 'mascot',
    slot: 'mascot',
    cost: 180,
    purchasable: true,
    accent_preview: '#B45309',
  },
  // Category 4 · Block League Identity (Frames & Titles)
  {
    item_id: 'frame_emerald',
    name: 'Emerald Clean Ring',
    description: 'Crisp emerald avatar border in the Block League.',
    category: 'frame',
    slot: 'frame',
    cost: 35,
    purchasable: true,
    accent_preview: '#157347',
  },
  {
    item_id: 'frame_sf_bridge',
    name: 'Golden Gate Rim',
    description: 'Terracotta and gold twin-ring border in the Block League.',
    category: 'frame',
    slot: 'frame',
    cost: 70,
    purchasable: true,
    accent_preview: '#C04A2B',
  },
  {
    item_id: 'frame_audit_guard',
    name: 'Audit Shield Frame',
    description: 'Verified compliance double-ring frame for SF audit champions.',
    category: 'frame',
    slot: 'frame',
    cost: 120,
    purchasable: true,
    accent_preview: '#1D5FD6',
  },
  {
    item_id: 'title_pizza_pro',
    name: 'SF Pizza Box Pro',
    description: 'Equip title underneath your name in Block League.',
    category: 'title',
    slot: 'title',
    cost: 30,
    purchasable: true,
    accent_preview: '#157347',
  },
  {
    item_id: 'title_compost_cap',
    name: 'Compost Captain',
    description: 'Equip title underneath your name in Block League.',
    category: 'title',
    slot: 'title',
    cost: 60,
    purchasable: true,
    accent_preview: '#156F5B',
  },
  {
    item_id: 'title_block_guard',
    name: 'Block Guardian',
    description: 'Equip title underneath your name in Block League.',
    category: 'title',
    slot: 'title',
    cost: 100,
    purchasable: true,
    accent_preview: '#1D5FD6',
  },
  // Category 5 · Community & Local Perks (Pilot Partner Preview)
  {
    item_id: 'perk_coffee_voucher',
    name: 'Coffee / Drink Perk (Pilot)',
    description: 'Redeemable internally at participating SF cafe/building partners (~$0.80 partner cost).',
    category: 'perk',
    cost: 250,
    consumable: true,
    purchasable: true,
    pilot_preview: true,
    accent_preview: '#7C2D12',
  },
  {
    item_id: 'perk_weekly_spotlight',
    name: 'Weekly Team Spotlight',
    description: 'Featured recognition in your building manager and Recology audit weekly digest.',
    category: 'perk',
    cost: 150,
    consumable: true,
    purchasable: true,
    pilot_preview: true,
    accent_preview: '#1D5FD6',
  },
  {
    item_id: 'perk_block_tree_milestone',
    name: 'Block Tree Milestone',
    description: 'Unlocked collectively after 4 consecutive Audit Safe weeks on your SF block.',
    category: 'perk',
    cost: 0,
    purchasable: false,
    pilot_preview: true,
    accent_preview: '#157347',
  },
];

export function findShopItem(itemId: string): ShopItemDefinition | undefined {
  return SHOP_CATALOG.find((item) => item.item_id === itemId);
}

export interface BadgeDefinition {
  readonly badge_id: string;
  readonly name: string;
  readonly description: string;
  readonly target: number;
  readonly challenge_note: string;
}

export const BADGE_CATALOG: readonly BadgeDefinition[] = [
  {
    badge_id: 'badge_first_save',
    name: 'First Save',
    description: 'Prevent your first wrong-bin toss before disposal.',
    target: 1,
    challenge_note: 'Immediate behavior change',
  },
  {
    badge_id: 'badge_pizza_pro',
    name: 'Pizza Box Pro',
    description: 'Route a greasy pizza box to SF green compost.',
    target: 1,
    challenge_note: 'Signature SF Environment rule',
  },
  {
    badge_id: 'badge_bag_buster',
    name: 'Bag Buster',
    description: 'Keep loose plastic bags or soiled film out of blue recycling.',
    target: 1,
    challenge_note: 'Addresses the 39% US bag misconception',
  },
  {
    badge_id: 'badge_coffee_pro',
    name: 'Cup Detective',
    description: 'Verify a plastic-lined paper coffee cup into the proper SF bin.',
    target: 1,
    challenge_note: 'Top SoMa cafe & office trap',
  },
  {
    badge_id: 'badge_clean_lens',
    name: 'Verified Eye',
    description: 'Record 3 clean, ok-quality photo confirmations.',
    target: 3,
    challenge_note: 'Audit-grade evidence quality',
  },
  {
    badge_id: 'badge_fixer',
    name: 'Contamination Fixer',
    description: 'Close a corrective action with a verified follow-up photo.',
    target: 1,
    challenge_note: 'Closed-loop site remediation',
  },
  {
    badge_id: 'badge_streak_3',
    name: '3-Day Spark',
    description: 'Maintain 3 consecutive clean sorting days.',
    target: 3,
    challenge_note: 'Habit initiation milestone',
  },
  {
    badge_id: 'badge_streak_7',
    name: '7-Day Clean Streak',
    description: 'Reach a 7-day clean sorting streak.',
    target: 7,
    challenge_note: 'Core retention milestone',
  },
  {
    badge_id: 'badge_audit_shield',
    name: 'SF Audit Shield',
    description: 'Keep active site SF Audit Safe with Bin Health Score >= 85.',
    target: 85,
    challenge_note: 'Avoids $1,000/day SF contamination fines',
  },
  {
    badge_id: 'badge_block_top3',
    name: 'Block Top 3',
    description: 'Reach Top 3 in your hyperlocal SF Block League.',
    target: 1,
    challenge_note: 'Positive injunctive neighborhood norm',
  },
];

export interface GamificationProfileDto {
  readonly id: string;
  readonly org_id: string;
  readonly user_id: string;
  readonly display_name: string;
  readonly xp_total: number;
  readonly level: number;
  readonly level_title: string;
  readonly next_level_xp: number | null;
  readonly level_progress_pct: number;
  readonly eco_coins_balance: number;
  readonly eco_coins_lifetime: number;
  readonly current_streak_days: number;
  readonly best_streak_days: number;
  readonly last_clean_civil_date: string | null;
  readonly streak_shields_count: number;
  readonly double_xp_until_utc: string | null;
  readonly active_skin_id: AppSkinId;
  readonly active_mascot_id: MascotSkinId;
  readonly active_frame_id: string | null;
  readonly active_title_id: string | null;
  readonly unlocked_item_ids: string[];
  readonly earned_badge_ids: string[];
  readonly mistakes_prevented_count: number;
  readonly clean_sorts_count: number;
  readonly clean_photos_count: number;
  readonly actions_closed_count: number;
  readonly weekly_xp: number;
  readonly weekly_iso_week: string;
  readonly expected_version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface GamificationLedgerDto {
  readonly id: string;
  readonly org_id: string;
  readonly user_id: string;
  readonly site_id: string | null;
  readonly idempotency_key: string;
  readonly event_type: GamificationEventType;
  readonly xp_delta: number;
  readonly coins_delta: number;
  readonly item_id: string | null;
  readonly source_ref_id: string | null;
  readonly civil_date: string;
  readonly metadata: Record<string, unknown>;
  readonly created_at: string;
}

export interface GamificationAwardDto {
  readonly event_type: GamificationEventType;
  readonly xp_delta: number;
  readonly coins_delta: number;
  readonly milestone_xp?: number;
  readonly milestone_coins?: number;
  readonly milestone_days?: number;
  readonly level_bonus_coins?: number;
  readonly level_bonus_shields?: number;
  readonly new_level_up: boolean;
  readonly new_level: number;
  readonly newly_unlocked_badges: string[];
  readonly streak_updated: boolean;
  readonly streak_shield_consumed?: boolean;
  readonly multiplier_applied: 1 | 2;
}

export interface SiteBinHealthDto {
  readonly calibrated: boolean;
  readonly score: number | null;
  readonly accuracy_score: number | null;
  readonly consistency_score: number;
  readonly resolution_score: number;
  readonly observations_count: number;
  readonly clean_observations_count: number;
  readonly contaminated_observations_count: number;
  readonly open_corrective_actions: number;
  readonly verified_closures_count: number;
  readonly mistakes_prevented_count: number;
}

export interface SfRoiSummaryDto {
  readonly status: 'audit_safe' | 'audit_warning' | 'calibrating';
  readonly recycling_contam_pct: number;
  readonly recycling_limit_pct: 10;
  readonly compost_contam_pct: number;
  readonly compost_limit_pct: 5;
  readonly fine_exposure_daily_usd: 1000;
  readonly zwf_mandate_months: 24;
  readonly headline: string;
  readonly detail: string;
}

export interface DailyQuestDto {
  readonly quest_id: string;
  readonly title: string;
  readonly description: string;
  readonly progress: number;
  readonly target: number;
  readonly completed: boolean;
  readonly claimed: boolean;
  readonly reward_xp: number;
  readonly reward_coins: number;
  readonly civil_date: string;
}

export interface BlockQuestDto {
  readonly quest_id: string;
  readonly title: string;
  readonly description: string;
  readonly progress: number;
  readonly target: number;
  readonly completed: boolean;
  readonly claimed: boolean;
  readonly reward_xp: number;
  readonly reward_coins: number;
  readonly iso_week: string;
  readonly block_label: string;
}

export interface LeaderboardEntryDto {
  readonly rank: number;
  readonly entry_id: string;
  readonly display_name: string;
  readonly neighborhood_label: string;
  readonly level: number;
  readonly clean_accuracy_pct: number;
  readonly streak_days: number;
  readonly weekly_xp: number;
  readonly frame_id: string | null;
  readonly title_id: string | null;
  readonly is_current_user: boolean;
  readonly is_synthetic: boolean;
  readonly source_badge: 'Verified Live' | 'Pilot Benchmark · SF Synthetic';
}

export interface BlockLeagueDto {
  readonly block_label: string;
  readonly iso_week: string;
  readonly tier_name: string;
  readonly user_rank: number;
  readonly percentile_top: number;
  readonly injunctive_norm_message: string;
  readonly block_entries: LeaderboardEntryDto[];
  readonly team_entries: LeaderboardEntryDto[];
}

export interface BadgeProgressDto {
  readonly badge_id: string;
  readonly name: string;
  readonly description: string;
  readonly challenge_note: string;
  readonly earned: boolean;
  readonly progress: number;
  readonly target: number;
}

export interface PulseSummaryResponse {
  readonly profile: GamificationProfileDto;
  readonly site_id: string;
  readonly site_name: string;
  readonly is_san_francisco: boolean;
  readonly site_health: SiteBinHealthDto;
  readonly roi_summary: SfRoiSummaryDto;
  readonly daily_quest: DailyQuestDto;
  readonly block_quest: BlockQuestDto;
  readonly leaderboard: BlockLeagueDto;
  readonly badges: BadgeProgressDto[];
  readonly shop_catalog: readonly ShopItemDefinition[];
  readonly recent_events: GamificationLedgerDto[];
}

export interface RecordGamificationActionResponse {
  readonly idempotent_replay?: boolean;
  readonly capped?: boolean;
  readonly reason?: string;
  readonly award: GamificationAwardDto | null;
  readonly profile: GamificationProfileDto;
}

export interface PurchaseShopItemResponse {
  readonly idempotent_replay?: boolean;
  readonly purchased_item: ShopItemDefinition;
  readonly profile: GamificationProfileDto;
}

export interface EquipCosmeticResponse {
  readonly slot: CosmeticSlot;
  readonly item_id: string | null;
  readonly profile: GamificationProfileDto;
}

// ---------------------------------------------------------------------------
// Helpers & Pure Domain Calculations
// ---------------------------------------------------------------------------

function omitNullishFields<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) {
      out[k] = v;
    }
  }
  return out as Partial<T>;
}

function safeNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const p = Number(val);
    if (Number.isFinite(p)) return p;
  }
  return fallback;
}

/**
 * Pure ISO-8601 week string (e.g. '2026-W49') from YYYY-MM-DD civil date.
 */
export function getIsoWeekKey(civilDate: string): string {
  const { year } = parseCivilDate(civilDate);
  const epochDays = civilToEpochDays(civilDate);
  const dow = dayOfWeekFromCivil(civilDate); // 0=Sun..6=Sat
  const isoDow = dow === 0 ? 7 : dow; // 1=Mon..7=Sun
  // Nearest Thursday determines ISO week-year
  const thursdayEpoch = epochDays + (4 - isoDow);
  // Extract ISO year from Thursday using calendar helper via epoch->civil approximation:
  // Scan year-1..year+1 Jan 4 (always in ISO week 1) for exact arithmetic
  let isoYear = year;
  for (const candidateYear of [year + 1, year, year - 1]) {
    const jan4 = `${String(candidateYear).padStart(4, '0')}-01-04`;
    const jan4Epoch = civilToEpochDays(jan4);
    const jan4Dow = dayOfWeekFromCivil(jan4);
    const jan4IsoDow = jan4Dow === 0 ? 7 : jan4Dow;
    const week1Monday = jan4Epoch - (jan4IsoDow - 1);
    if (thursdayEpoch >= week1Monday) {
      isoYear = candidateYear;
      const weekNum = Math.floor((thursdayEpoch - week1Monday) / 7) + 1;
      return `${isoYear}-W${String(weekNum).padStart(2, '0')}`;
    }
  }
  return `${isoYear}-W01`;
}

export function mapGamificationProfileDto(row: Record<string, unknown>): GamificationProfileDto {
  const xpTotal = Math.max(0, Math.round(safeNum(row.xp_total, 0)));
  const lvl = computeLevelProgress(xpTotal);
  const unlockedRaw = Array.isArray(row.unlocked_item_ids)
    ? row.unlocked_item_ids.map(String)
    : ['skin_calm_alabaster', 'mascot_classic'];
  const unlockedSet = new Set(['skin_calm_alabaster', 'mascot_classic', ...unlockedRaw]);

  const rawSkin = String(row.active_skin_id ?? 'skin_calm_alabaster') as AppSkinId;
  const activeSkin: AppSkinId = findShopItem(rawSkin)?.slot === 'skin' ? rawSkin : 'skin_calm_alabaster';

  const rawMascot = String(row.active_mascot_id ?? 'mascot_classic') as MascotSkinId;
  const activeMascot: MascotSkinId =
    findShopItem(rawMascot)?.slot === 'mascot' ? rawMascot : 'mascot_classic';

  return {
    id: String(row.vw_id ?? row.id ?? ''),
    org_id: String(row.org_id ?? ''),
    user_id: String(row.user_id ?? ''),
    display_name: String(row.display_name ?? 'SmartBin Operator'),
    xp_total: xpTotal,
    level: lvl.level,
    level_title: lvl.title,
    next_level_xp: lvl.next_level_xp,
    level_progress_pct: lvl.progress_pct,
    eco_coins_balance: Math.max(0, Math.round(safeNum(row.eco_coins_balance, 25))),
    eco_coins_lifetime: Math.max(0, Math.round(safeNum(row.eco_coins_lifetime, 25))),
    current_streak_days: Math.max(0, Math.round(safeNum(row.current_streak_days, 0))),
    best_streak_days: Math.max(0, Math.round(safeNum(row.best_streak_days, 0))),
    last_clean_civil_date:
      typeof row.last_clean_civil_date === 'string' && row.last_clean_civil_date.trim()
        ? row.last_clean_civil_date.slice(0, 10)
        : null,
    streak_shields_count: Math.max(0, Math.round(safeNum(row.streak_shields_count, 1))),
    double_xp_until_utc:
      typeof row.double_xp_until_utc === 'string' && row.double_xp_until_utc.trim()
        ? row.double_xp_until_utc
        : null,
    active_skin_id: activeSkin,
    active_mascot_id: activeMascot,
    active_frame_id:
      typeof row.active_frame_id === 'string' && row.active_frame_id.trim()
        ? row.active_frame_id
        : null,
    active_title_id:
      typeof row.active_title_id === 'string' && row.active_title_id.trim()
        ? row.active_title_id
        : null,
    unlocked_item_ids: [...unlockedSet],
    earned_badge_ids: Array.isArray(row.earned_badge_ids)
      ? [...new Set(row.earned_badge_ids.map(String))]
      : [],
    mistakes_prevented_count: Math.max(0, Math.round(safeNum(row.mistakes_prevented_count, 0))),
    clean_sorts_count: Math.max(0, Math.round(safeNum(row.clean_sorts_count, 0))),
    clean_photos_count: Math.max(0, Math.round(safeNum(row.clean_photos_count, 0))),
    actions_closed_count: Math.max(0, Math.round(safeNum(row.actions_closed_count, 0))),
    weekly_xp: Math.max(0, Math.round(safeNum(row.weekly_xp, 0))),
    weekly_iso_week:
      typeof row.weekly_iso_week === 'string' && row.weekly_iso_week.trim()
        ? row.weekly_iso_week
        : getIsoWeekKey('2026-12-05'),
    expected_version: Math.max(1, Math.round(safeNum(row.expected_version, 1))),
    created_at: String(row.created_at ?? row.created_date ?? new Date().toISOString()),
    updated_at: String(row.updated_at ?? row.updated_date ?? new Date().toISOString()),
  };
}

export function mapGamificationLedgerDto(row: Record<string, unknown>): GamificationLedgerDto {
  return {
    id: String(row.vw_id ?? row.id ?? ''),
    org_id: String(row.org_id ?? ''),
    user_id: String(row.user_id ?? ''),
    site_id: typeof row.site_id === 'string' && row.site_id ? row.site_id : null,
    idempotency_key: String(row.idempotency_key ?? ''),
    event_type: String(row.event_type ?? 'clean_sort_verified') as GamificationEventType,
    xp_delta: Math.round(safeNum(row.xp_delta, 0)),
    coins_delta: Math.round(safeNum(row.coins_delta, 0)),
    item_id: typeof row.item_id === 'string' && row.item_id ? row.item_id : null,
    source_ref_id: typeof row.source_ref_id === 'string' && row.source_ref_id ? row.source_ref_id : null,
    civil_date: String(row.civil_date ?? '2026-12-05'),
    metadata:
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {},
    created_at: String(row.created_at ?? row.created_date ?? new Date().toISOString()),
  };
}

export interface SiteHealthComputationInput {
  readonly evidence: readonly Record<string, unknown>[];
  readonly correctiveActions: readonly Record<string, unknown>[];
  readonly profile: GamificationProfileDto;
  readonly isSanFrancisco: boolean;
}

function isContaminatedEvidenceRow(ev: Record<string, unknown>): boolean {
  const labels = Array.isArray(ev.confirmed_labels)
    ? ev.confirmed_labels
    : Array.isArray(ev.proposed_labels)
      ? ev.proposed_labels
      : [];
  return labels.some((l) => {
    if (!l || typeof l !== 'object') return false;
    const cat = String((l as Record<string, unknown>).category ?? '');
    return cat === 'contaminant' || cat === 'prohibited';
  });
}

export function computeSiteBinHealthAndRoi(input: SiteHealthComputationInput): {
  readonly site_health: SiteBinHealthDto;
  readonly roi_summary: SfRoiSummaryDto;
} {
  const confirmedOrProposed = input.evidence.filter(
    (ev) => String(ev.confirmation_status ?? '') !== 'abstained'
  );
  const obsCount = confirmedOrProposed.length;
  let contamCount = 0;
  let recyclingObs = 0;
  let recyclingContam = 0;
  let compostObs = 0;
  let compostContam = 0;

  for (const ev of confirmedOrProposed) {
    const stream = String(ev.stream ?? '');
    const contam = isContaminatedEvidenceRow(ev);
    if (contam) contamCount += 1;
    if (stream === 'recycling') {
      recyclingObs += 1;
      if (contam) recyclingContam += 1;
    } else if (stream === 'compost') {
      compostObs += 1;
      if (contam) compostContam += 1;
    }
  }

  const cleanObsCount = Math.max(0, obsCount - contamCount);
  const verifiedActionsCount =
    input.profile.mistakes_prevented_count +
    input.profile.clean_sorts_count +
    input.profile.clean_photos_count;

  const openActions = input.correctiveActions.filter(
    (ca) => String(ca.status ?? 'open') === 'open'
  ).length;
  const closedActions = input.correctiveActions.filter((ca) => {
    const st = String(ca.status ?? '');
    return st === 'verified' || st === 'completed' || st === 'closed';
  }).length;

  const resolutionScore = Math.max(0, Math.min(100, 100 - openActions * 25));
  const consistencyScore =
    input.profile.current_streak_days > 0 || verifiedActionsCount > 0
      ? Math.min(100, 40 + input.profile.current_streak_days * 10)
      : 40;

  const totalSignalDenominator = obsCount + input.profile.mistakes_prevented_count + input.profile.clean_sorts_count;
  const calibrated = totalSignalDenominator > 0;

  let accuracyScore: number | null = null;
  let score: number | null = null;

  if (calibrated) {
    const cleanNumerator =
      cleanObsCount + input.profile.mistakes_prevented_count + input.profile.clean_sorts_count;
    accuracyScore = Math.max(
      0,
      Math.min(100, Math.round((cleanNumerator / Math.max(1, totalSignalDenominator)) * 100))
    );
    score = Math.round(0.5 * accuracyScore + 0.3 * consistencyScore + 0.2 * resolutionScore);
  }

  const recyclingContamPct =
    recyclingObs > 0 ? Math.round((recyclingContam / recyclingObs) * 100) : 0;
  const compostContamPct =
    compostObs > 0 ? Math.round((compostContam / compostObs) * 100) : 0;

  let roiStatus: SfRoiSummaryDto['status'] = 'calibrating';
  let roiHeadline = 'Scan your first item to calibrate SF Audit Shield';
  let roiDetail =
    'SF Environment audits flag sites above 10% recycling or 5% compost contamination (up to $1,000/day + 24 months ZWF).';

  if (!input.isSanFrancisco) {
    roiStatus = openActions > 0 ? 'audit_warning' : calibrated ? 'audit_safe' : 'calibrating';
    roiHeadline =
      openActions > 0
        ? `Attention: ${openActions} open corrective action${openActions === 1 ? '' : 's'}`
        : 'Site Health Active · Non-SF Jurisdiction';
    roiDetail =
      'Municipal SF fine thresholds (<10% blue / <5% green) apply only to San Francisco sites; SmartBin tracks photo resolution here.';
  } else if (openActions > 0 || recyclingContamPct > 10 || compostContamPct > 5) {
    roiStatus = 'audit_warning';
    roiHeadline =
      openActions > 0
        ? `Audit Warning · ${openActions} open corrective action${openActions === 1 ? '' : 's'}`
        : 'Audit Warning · Observed contamination above SF threshold';
    roiDetail = `Close open actions with a verified follow-up photo (+60 XP · +35 EcoCoins) to restore SF Audit Shield and avoid up to $1,000/day fines + 24 months ZWF.`;
  } else if (calibrated) {
    roiStatus = 'audit_safe';
    roiHeadline = 'SF Audit Safe · Zero Contamination Exposure';
    roiDetail =
      'Below SF Environment threshold (<10% blue recycling / <5% green compost). Avoided exposure: up to $1,000/day in fines + 24 months mandatory Zero Waste Facilitator.';
  }

  return {
    site_health: {
      calibrated,
      score,
      accuracy_score: accuracyScore,
      consistency_score: consistencyScore,
      resolution_score: resolutionScore,
      observations_count: obsCount,
      clean_observations_count: cleanObsCount,
      contaminated_observations_count: contamCount,
      open_corrective_actions: openActions,
      verified_closures_count: closedActions,
      mistakes_prevented_count: input.profile.mistakes_prevented_count,
    },
    roi_summary: {
      status: roiStatus,
      recycling_contam_pct: recyclingContamPct,
      recycling_limit_pct: 10,
      compost_contam_pct: compostContamPct,
      compost_limit_pct: 5,
      fine_exposure_daily_usd: 1000,
      zwf_mandate_months: 24,
      headline: roiHeadline,
      detail: roiDetail,
    },
  };
}

export function computeDailyQuestStatus(
  ledgerRows: readonly GamificationLedgerDto[],
  civilDate: string
): DailyQuestDto {
  const todayRows = ledgerRows.filter((r) => r.civil_date === civilDate);
  const claimed = todayRows.some((r) => r.event_type === 'daily_quest_claimed');
  const prevented = todayRows.some(
    (r) =>
      r.event_type === 'mistake_prevented' ||
      (r.event_type === 'vision_scan_verified' && r.metadata?.mistake_prevented === true)
  );
  const verifiedSorts = todayRows.filter(
    (r) =>
      r.event_type === 'mistake_prevented' ||
      r.event_type === 'clean_sort_verified' ||
      r.event_type === 'vision_scan_verified' ||
      r.event_type === 'clean_photo_confirmed'
  ).length;
  const target = 2;
  const progress = prevented ? target : Math.min(target, verifiedSorts);
  const completed = progress >= target;

  return {
    quest_id: `daily_clean_${civilDate}`,
    title: 'Daily Clean Sort Mission',
    description: 'Prevent 1 wrong-bin mistake or verify 2 clean sorts today.',
    progress,
    target,
    completed,
    claimed,
    reward_xp: GAMIFICATION_REWARD_TABLE.daily_quest_claimed.xp,
    reward_coins: GAMIFICATION_REWARD_TABLE.daily_quest_claimed.coins,
    civil_date: civilDate,
  };
}

export function evaluateBadges(params: {
  readonly profile: GamificationProfileDto;
  readonly ledger: readonly GamificationLedgerDto[];
  readonly siteHealth: SiteBinHealthDto;
  readonly roiSummary: SfRoiSummaryDto;
  readonly userRank: number;
}): BadgeProgressDto[] {
  const { profile, ledger, siteHealth, roiSummary, userRank } = params;
  const earnedSet = new Set(profile.earned_badge_ids);

  const hasItemSort = (itemIds: readonly string[], materialCodes: readonly string[] = []): boolean =>
    ledger.some((r) => {
      if (r.event_type === 'shop_purchase' || r.event_type === 'streak_shield_consumed') return false;
      if (r.item_id && itemIds.includes(r.item_id)) return true;
      const mats = Array.isArray(r.metadata?.material_codes)
        ? (r.metadata.material_codes as unknown[]).map(String)
        : [];
      return mats.some((m) => materialCodes.includes(m));
    });

  const auditShieldProgress =
    siteHealth.score ?? (earnedSet.has('badge_audit_shield') ? 85 : 0);

  return BADGE_CATALOG.map((badge) => {
    let progress = 0;
    let earned = earnedSet.has(badge.badge_id);

    switch (badge.badge_id) {
      case 'badge_first_save':
        progress = Math.min(badge.target, profile.mistakes_prevented_count);
        earned = earned || progress >= badge.target;
        break;
      case 'badge_pizza_pro':
        progress = hasItemSort(['greasy_pizza_box']) ? 1 : earned ? 1 : 0;
        earned = earned || progress >= 1;
        break;
      case 'badge_bag_buster':
        progress = hasItemSort(
          ['dirty_plastic_film', 'loose_plastic_bag', 'plastic_bag_loose'],
          ['PLASTIC_FILM_TANGLE']
        )
          ? 1
          : earned
            ? 1
            : 0;
        earned = earned || progress >= 1;
        break;
      case 'badge_coffee_pro':
        progress = hasItemSort(['lined_coffee_cup', 'coffee_cup_lined']) ? 1 : earned ? 1 : 0;
        earned = earned || progress >= 1;
        break;
      case 'badge_clean_lens':
        progress = Math.min(badge.target, profile.clean_photos_count);
        earned = earned || progress >= badge.target;
        break;
      case 'badge_fixer':
        progress = Math.min(badge.target, profile.actions_closed_count);
        earned = earned || progress >= badge.target;
        break;
      case 'badge_streak_3':
        progress = Math.min(badge.target, profile.best_streak_days);
        earned = earned || progress >= badge.target;
        break;
      case 'badge_streak_7':
        progress = Math.min(badge.target, profile.best_streak_days);
        earned = earned || progress >= badge.target;
        break;
      case 'badge_audit_shield':
        progress = Math.min(badge.target, Math.max(0, auditShieldProgress));
        earned =
          earned ||
          (roiSummary.status === 'audit_safe' &&
            siteHealth.calibrated &&
            (siteHealth.score ?? 0) >= 85);
        break;
      case 'badge_block_top3':
        progress = userRank <= 3 ? 1 : earned ? 1 : 0;
        earned = earned || userRank <= 3;
        break;
      default:
        break;
    }

    return {
      badge_id: badge.badge_id,
      name: badge.name,
      description: badge.description,
      challenge_note: badge.challenge_note,
      earned,
      progress: earned ? Math.max(progress, badge.target) : progress,
      target: badge.target,
    };
  });
}

export function buildHyperlocalLeague(params: {
  readonly currentProfile: GamificationProfileDto;
  readonly orgProfiles: readonly GamificationProfileDto[];
  readonly activeSiteName: string;
  readonly activeSiteAddress: string;
  readonly isSanFrancisco: boolean;
  readonly currentAccuracyPct: number;
  readonly blockQuestClaimed: boolean;
  readonly isoWeek: string;
}): { readonly leaderboard: BlockLeagueDto; readonly block_quest: BlockQuestDto } {
  const {
    currentProfile,
    orgProfiles,
    activeSiteName,
    activeSiteAddress,
    isSanFrancisco,
    currentAccuracyPct,
    blockQuestClaimed,
    isoWeek,
  } = params;

  const blockLabel = isSanFrancisco
    ? activeSiteAddress
      ? `SoMa · ${activeSiteAddress}`
      : 'SoMa · Howard & Bryant St'
    : activeSiteName || 'Local Site Block';

  const realMembersMap = new Map<string, GamificationProfileDto>();
  realMembersMap.set(currentProfile.user_id, currentProfile);
  for (const p of orgProfiles) {
    if (!realMembersMap.has(p.user_id)) {
      realMembersMap.set(p.user_id, p);
    }
  }

  const realEntriesRaw = [...realMembersMap.values()].map((p) => {
    const isMe = p.user_id === currentProfile.user_id;
    return {
      entry_id: `live:${p.user_id}`,
      display_name: p.display_name,
      neighborhood_label: isMe ? blockLabel : 'Authorized SF Team',
      level: p.level,
      clean_accuracy_pct: isMe
        ? currentAccuracyPct
        : Math.min(99, 86 + (p.level % 10)),
      streak_days: p.current_streak_days,
      weekly_xp: p.weekly_xp,
      frame_id: p.active_frame_id,
      title_id: p.active_title_id,
      is_current_user: isMe,
      is_synthetic: false as const,
      source_badge: 'Verified Live' as const,
    };
  });

  // Transparent Pilot Benchmark neighbors (never hidden as fake live claims)
  const syntheticBlockPeers: Omit<LeaderboardEntryDto, 'rank'>[] = [
    {
      entry_id: 'pilot:howard-roasters',
      display_name: 'Howard St Roasters',
      neighborhood_label: '420 Howard St · Pilot',
      level: 5,
      clean_accuracy_pct: 96,
      streak_days: 9,
      weekly_xp: 260,
      frame_id: 'frame_audit_guard',
      title_id: 'title_compost_cap',
      is_current_user: false,
      is_synthetic: true,
      source_badge: 'Pilot Benchmark · SF Synthetic',
    },
    {
      entry_id: 'pilot:bryant-bistro',
      display_name: 'Bryant Corner Bistro',
      neighborhood_label: '510 Bryant St · Pilot',
      level: 4,
      clean_accuracy_pct: 92,
      streak_days: 5,
      weekly_xp: 165,
      frame_id: 'frame_sf_bridge',
      title_id: 'title_pizza_pro',
      is_current_user: false,
      is_synthetic: true,
      source_badge: 'Pilot Benchmark · SF Synthetic',
    },
    {
      entry_id: 'pilot:soma-commons',
      display_name: 'SoMa Commons Annex',
      neighborhood_label: '390 Howard St · Pilot',
      level: 3,
      clean_accuracy_pct: 89,
      streak_days: 3,
      weekly_xp: 95,
      frame_id: 'frame_emerald',
      title_id: null,
      is_current_user: false,
      is_synthetic: true,
      source_badge: 'Pilot Benchmark · SF Synthetic',
    },
    {
      entry_id: 'pilot:folsom-bakery',
      display_name: 'Folsom Artisan Bakery',
      neighborhood_label: '640 Folsom St · Pilot',
      level: 2,
      clean_accuracy_pct: 84,
      streak_days: 2,
      weekly_xp: 45,
      frame_id: null,
      title_id: null,
      is_current_user: false,
      is_synthetic: true,
      source_badge: 'Pilot Benchmark · SF Synthetic',
    },
  ];

  const sortPositive = (
    list: Omit<LeaderboardEntryDto, 'rank'>[]
  ): LeaderboardEntryDto[] => {
    const sorted = [...list].sort((a, b) => {
      if (b.weekly_xp !== a.weekly_xp) return b.weekly_xp - a.weekly_xp;
      if (b.clean_accuracy_pct !== a.clean_accuracy_pct) {
        return b.clean_accuracy_pct - a.clean_accuracy_pct;
      }
      if (b.streak_days !== a.streak_days) return b.streak_days - a.streak_days;
      return a.display_name.localeCompare(b.display_name);
    });
    return sorted.map((entry, idx) => ({ ...entry, rank: idx + 1 }));
  };

  const blockEntries = sortPositive([...realEntriesRaw, ...syntheticBlockPeers]);
  const teamEntries = sortPositive(realEntriesRaw);

  const meBlock = blockEntries.find((e) => e.is_current_user) ?? blockEntries[0]!;
  const userRank = meBlock.rank;
  const percentileTop = Math.max(
    1,
    Math.min(100, Math.round((userRank / Math.max(1, blockEntries.length)) * 100))
  );

  const tierName =
    currentProfile.level >= 7
      ? 'Block Captain Tier'
      : currentProfile.level >= 4
        ? 'Street Steward Tier'
        : currentProfile.level >= 2
          ? 'Neighborhood Steward Tier'
          : 'Neighborhood Seed Tier';

  // Injunctive norm prevents Schultz & Cialdini (2007) boomerang effect on high performers
  const injunctiveNormMessage =
    userRank <= 2
      ? `Top ${percentileTop}% on ${blockLabel} ✨ — Thank you for setting the SF Zero-Waste standard!`
      : `Ranked #${userRank} on ${blockLabel} · Clean sorts boost both your streak and shared SF block goal.`;

  const orgWeeklyCleanActions = Math.max(
    0,
    Math.round(
      [...realMembersMap.values()].reduce(
        (acc, p) => acc + Math.max(0, Math.round(p.weekly_xp / 20)),
        0
      )
    )
  );
  const blockBaseCount = 38;
  const blockProgress = Math.min(50, blockBaseCount + orgWeeklyCleanActions);

  return {
    leaderboard: {
      block_label: blockLabel,
      iso_week: isoWeek,
      tier_name: tierName,
      user_rank: userRank,
      percentile_top: percentileTop,
      injunctive_norm_message: injunctiveNormMessage,
      block_entries: blockEntries,
      team_entries: teamEntries,
    },
    block_quest: {
      quest_id: `block_goal_${isoWeek}`,
      title: `${blockLabel} Collective Goal`,
      description: 'Reach 50 verified clean sorts across the block this week to unlock a Shared SF Zero-Waste Seal.',
      progress: blockProgress,
      target: 50,
      completed: blockProgress >= 50,
      claimed: blockQuestClaimed,
      reward_xp: GAMIFICATION_REWARD_TABLE.block_quest_bonus.xp,
      reward_coins: GAMIFICATION_REWARD_TABLE.block_quest_bonus.coins,
      iso_week: isoWeek,
      block_label: blockLabel,
    },
  };
}

// ---------------------------------------------------------------------------
// Store-Agnostic Persistence Engine (Shared by vw-gamification, vw-evidence, vw-rsco-deposits)
// ---------------------------------------------------------------------------

export interface EntityStoreLike {
  filter(
    query: Record<string, unknown>,
    sort?: string,
    limit?: number,
    skip?: number
  ): Promise<(Record<string, unknown> & { id: string })[]>;
  get(id: string): Promise<(Record<string, unknown> & { id: string }) | null>;
  create(data: Partial<Record<string, unknown>>): Promise<Record<string, unknown> & { id: string }>;
  updateMany(
    query: Record<string, unknown>,
    data: Record<string, Record<string, unknown>>
  ): Promise<{ success?: boolean; updated: number }>;
}

export interface GamificationStores {
  readonly profileStore: EntityStoreLike;
  readonly ledgerStore: EntityStoreLike;
}

export async function ensureGamificationProfile(
  profileStore: EntityStoreLike,
  params: {
    readonly orgId: string;
    readonly userId: string;
    readonly displayName: string;
    readonly timezone?: string;
    readonly nowIso?: string;
  }
): Promise<Record<string, unknown> & { id: string }> {
  const existing = await profileStore.filter(
    { org_id: params.orgId, user_id: params.userId },
    undefined,
    1
  );
  if (existing[0]) return existing[0];

  const now = params.nowIso ?? new Date().toISOString();
  const tz = params.timezone ?? 'America/Los_Angeles';
  const civilDate = utcIsoToLocalCivilDate(now, tz);
  const isoWeek = getIsoWeekKey(civilDate);

  return profileStore.create(
    omitNullishFields({
      vw_id: crypto.randomUUID(),
      org_id: params.orgId,
      user_id: params.userId,
      display_name: params.displayName || 'SmartBin Operator',
      xp_total: 0,
      level: 1,
      eco_coins_balance: 25,
      eco_coins_lifetime: 25,
      current_streak_days: 0,
      best_streak_days: 0,
      streak_shields_count: 1,
      active_skin_id: 'skin_calm_alabaster',
      active_mascot_id: 'mascot_classic',
      unlocked_item_ids: ['skin_calm_alabaster', 'mascot_classic'],
      earned_badge_ids: [],
      mistakes_prevented_count: 0,
      clean_sorts_count: 0,
      clean_photos_count: 0,
      actions_closed_count: 0,
      weekly_xp: 0,
      weekly_iso_week: isoWeek,
      expected_version: 1,
      created_at: now,
      updated_at: now,
    })
  );
}

export async function evaluatePassiveStreakShield(
  stores: GamificationStores,
  profileRow: Record<string, unknown> & { id: string },
  nowIsoStr: string,
  timezone = 'America/Los_Angeles'
): Promise<Record<string, unknown> & { id: string }> {
  const today = utcIsoToLocalCivilDate(nowIsoStr, timezone);
  const currentIsoWeek = getIsoWeekKey(today);
  const lastDate =
    typeof profileRow.last_clean_civil_date === 'string' && profileRow.last_clean_civil_date
      ? profileRow.last_clean_civil_date.slice(0, 10)
      : null;
  const currentStreak = Math.max(0, Math.round(safeNum(profileRow.current_streak_days, 0)));
  const shields = Math.max(0, Math.round(safeNum(profileRow.streak_shields_count, 0)));
  const weekStored =
    typeof profileRow.weekly_iso_week === 'string' ? profileRow.weekly_iso_week : '';
  const expectedVer = Math.max(1, Math.round(safeNum(profileRow.expected_version, 1)));

  const setFields: Record<string, unknown> = {};
  let changed = false;

  if (weekStored !== currentIsoWeek) {
    setFields.weekly_iso_week = currentIsoWeek;
    setFields.weekly_xp = 0;
    changed = true;
  }

  if (lastDate && currentStreak > 0) {
    const diff = civilDiffDays(today, lastDate);
    if (diff === 2 && shields >= 1) {
      const missedDate = civilSubDays(today, 1);
      const shieldKey = `shield:${missedDate}`;
      const existingShieldLog = await stores.ledgerStore.filter(
        {
          org_id: String(profileRow.org_id),
          user_id: String(profileRow.user_id),
          idempotency_key: shieldKey,
        },
        undefined,
        1
      );
      if (existingShieldLog.length === 0) {
        await stores.ledgerStore.create(
          omitNullishFields({
            vw_id: crypto.randomUUID(),
            org_id: String(profileRow.org_id),
            user_id: String(profileRow.user_id),
            idempotency_key: shieldKey,
            event_type: 'streak_shield_consumed',
            xp_delta: 0,
            coins_delta: 0,
            civil_date: missedDate,
            metadata: { protected_streak_days: currentStreak, missed_civil_date: missedDate },
            created_at: nowIsoStr,
          })
        );
      }
      setFields.streak_shields_count = shields - 1;
      setFields.last_clean_civil_date = missedDate;
      changed = true;
    } else if (diff >= 2) {
      setFields.current_streak_days = 0;
      changed = true;
    }
  }

  if (!changed) return profileRow;

  const res = await stores.profileStore.updateMany(
    { id: profileRow.id, expected_version: expectedVer },
    {
      $set: {
        ...setFields,
        expected_version: expectedVer + 1,
        updated_at: nowIsoStr,
      },
    }
  );
  if (res.updated !== 1) {
    const refreshed = await stores.profileStore.get(profileRow.id);
    return refreshed ?? profileRow;
  }
  return (await stores.profileStore.get(profileRow.id)) ?? profileRow;
}

export interface ApplyGamificationEventParams {
  readonly orgId: string;
  readonly userId: string;
  readonly displayName: string;
  readonly siteId?: string | null;
  readonly eventType: Exclude<
    GamificationEventType,
    'streak_milestone' | 'shop_purchase' | 'streak_shield_consumed'
  >;
  readonly idempotencyKey: string;
  readonly itemId?: string | null;
  readonly sourceRefId?: string | null;
  readonly metadata?: Record<string, unknown>;
  readonly timezone?: string;
  readonly nowIso?: string;
  readonly enforceClientCaps?: boolean;
}

export async function applyGamificationEventToStores(
  stores: GamificationStores,
  params: ApplyGamificationEventParams
): Promise<{
  readonly idempotent_replay: boolean;
  readonly capped: boolean;
  readonly reason?: string;
  readonly award: GamificationAwardDto | null;
  readonly profile: GamificationProfileDto;
}> {
  const now = params.nowIso ?? new Date().toISOString();
  const tz = params.timezone ?? 'America/Los_Angeles';
  const civilDate = utcIsoToLocalCivilDate(now, tz);
  const isoWeek = getIsoWeekKey(civilDate);

  let profileRow = await ensureGamificationProfile(stores.profileStore, {
    orgId: params.orgId,
    userId: params.userId,
    displayName: params.displayName,
    timezone: tz,
    nowIso: now,
  });

  // 1. Idempotency check
  const existingReplay = await stores.ledgerStore.filter(
    {
      org_id: params.orgId,
      user_id: params.userId,
      idempotency_key: params.idempotencyKey,
    },
    undefined,
    1
  );
  if (existingReplay.length > 0) {
    return {
      idempotent_replay: true,
      capped: false,
      award: null,
      profile: mapGamificationProfileDto(profileRow),
    };
  }

  const shieldsBeforePassive = Math.max(0, Math.round(safeNum(profileRow.streak_shields_count, 0)));
  profileRow = await evaluatePassiveStreakShield(stores, profileRow, now, tz);
  const beforeDto = mapGamificationProfileDto(profileRow);
  const passiveShieldConsumed = beforeDto.streak_shields_count < shieldsBeforePassive;

  // 2. Anti-gaming / daily cap / cooldown enforcement
  const ruleCfg = GAMIFICATION_REWARD_TABLE[params.eventType];
  if (params.enforceClientCaps && (ruleCfg.dailyCap || ruleCfg.cooldownSec)) {
    const todayEntries = await stores.ledgerStore.filter(
      {
        org_id: params.orgId,
        user_id: params.userId,
        civil_date: civilDate,
      },
      '-created_at',
      200
    );

    const sameTypeCount = todayEntries.filter(
      (r) => String(r.event_type) === params.eventType
    ).length;

    if (ruleCfg.dailyCap && sameTypeCount >= ruleCfg.dailyCap) {
      return {
        idempotent_replay: false,
        capped: true,
        reason: 'Daily verified XP cap reached — your sort still counts for site accuracy!',
        award: null,
        profile: beforeDto,
      };
    }

    if (
      params.eventType === 'clean_sort_verified' &&
      params.itemId &&
      ruleCfg.maxSameItemPerDay
    ) {
      const sameItemCount = todayEntries.filter(
        (r) =>
          String(r.event_type) === 'clean_sort_verified' &&
          String(r.item_id ?? '') === params.itemId
      ).length;
      if (sameItemCount >= ruleCfg.maxSameItemPerDay) {
        return {
          idempotent_replay: false,
          capped: true,
          reason: 'Daily per-item sort XP cap reached — try verifying a different SF material!',
          award: null,
          profile: beforeDto,
        };
      }
    }

    if (ruleCfg.cooldownSec && params.itemId) {
      const nowMs = Date.parse(now);
      const cooldownMs = ruleCfg.cooldownSec * 1000;
      const recentSameItem = todayEntries.find((r) => {
        if (String(r.event_type) !== params.eventType) return false;
        if (String(r.item_id ?? '') !== params.itemId) return false;
        if (params.siteId && String(r.site_id ?? '') !== params.siteId) return false;
        const createdMs = Date.parse(String(r.created_at ?? r.created_date ?? ''));
        return Number.isFinite(createdMs) && Math.abs(nowMs - createdMs) < cooldownMs;
      });
      if (recentSameItem) {
        return {
          idempotent_replay: false,
          capped: true,
          reason: 'Short cooldown active for the same item — already credited just moments ago.',
          award: null,
          profile: beforeDto,
        };
      }
    }
  }

  // 3. Calculate XP (with 2x boost if active) & EcoCoins
  const boostActive = Boolean(
    beforeDto.double_xp_until_utc &&
      Date.parse(beforeDto.double_xp_until_utc) > Date.parse(now)
  );
  const multiplier: 1 | 2 = boostActive ? 2 : 1;
  const baseXpDelta = ruleCfg.xp * multiplier;
  const baseCoinsDelta = ruleCfg.coins;

  // 4. Streak & shield transition
  let nextStreak = beforeDto.current_streak_days;
  let nextShields = beforeDto.streak_shields_count;
  let streakUpdated = false;
  let shieldConsumedDuringAction = passiveShieldConsumed;

  if (!beforeDto.last_clean_civil_date) {
    nextStreak = 1;
    streakUpdated = true;
  } else {
    const diff = civilDiffDays(civilDate, beforeDto.last_clean_civil_date);
    if (diff === 1) {
      nextStreak = Math.max(1, beforeDto.current_streak_days + 1);
      streakUpdated = true;
    } else if (diff === 2 && nextShields >= 1) {
      // Protect missed day & advance streak
      const missedDate = civilSubDays(civilDate, 1);
      const shieldKey = `shield:${missedDate}`;
      await stores.ledgerStore.create(
        omitNullishFields({
          vw_id: crypto.randomUUID(),
          org_id: params.orgId,
          user_id: params.userId,
          idempotency_key: shieldKey,
          event_type: 'streak_shield_consumed',
          xp_delta: 0,
          coins_delta: 0,
          civil_date: missedDate,
          metadata: { protected_streak_days: beforeDto.current_streak_days },
          created_at: now,
        })
      );
      nextShields -= 1;
      shieldConsumedDuringAction = true;
      nextStreak = Math.max(1, beforeDto.current_streak_days + 1);
      streakUpdated = true;
    } else if (diff >= 2) {
      nextStreak = 1;
      streakUpdated = true;
    }
  }
  const nextBestStreak = Math.max(beforeDto.best_streak_days, nextStreak);

  // 5. Append primary ledger event
  await stores.ledgerStore.create(
    omitNullishFields({
      vw_id: crypto.randomUUID(),
      org_id: params.orgId,
      user_id: params.userId,
      site_id: params.siteId ?? undefined,
      idempotency_key: params.idempotencyKey,
      event_type: params.eventType,
      xp_delta: baseXpDelta,
      coins_delta: baseCoinsDelta,
      item_id: params.itemId ?? undefined,
      source_ref_id: params.sourceRefId ?? undefined,
      civil_date: civilDate,
      metadata: { ...(params.metadata ?? {}), multiplier },
      created_at: now,
    })
  );

  // 6. Check streak milestone bonus (3 / 7 / 14 / 30 days)
  let milestoneXp = 0;
  let milestoneCoins = 0;
  let milestoneDays: number | undefined;
  const milestone = streakUpdated ? STREAK_MILESTONES[nextStreak] : undefined;
  if (milestone) {
    const msKey = `streak_milestone:${nextStreak}`;
    const existingMs = await stores.ledgerStore.filter(
      { org_id: params.orgId, user_id: params.userId, idempotency_key: msKey },
      undefined,
      1
    );
    if (existingMs.length === 0) {
      milestoneXp = milestone.xp;
      milestoneCoins = milestone.coins;
      milestoneDays = nextStreak;
      await stores.ledgerStore.create(
        omitNullishFields({
          vw_id: crypto.randomUUID(),
          org_id: params.orgId,
          user_id: params.userId,
          site_id: params.siteId ?? undefined,
          idempotency_key: msKey,
          event_type: 'streak_milestone',
          xp_delta: milestoneXp,
          coins_delta: milestoneCoins,
          civil_date: civilDate,
          metadata: { streak_days: nextStreak },
          created_at: now,
        })
      );
    }
  }

  // 7. Counters, level progression & auto-unlocks
  const totalXpAdded = baseXpDelta + milestoneXp;
  const preLevelXp = beforeDto.xp_total + totalXpAdded;
  const newLevelInfo = computeLevelProgress(preLevelXp);
  const leveledUp = newLevelInfo.level > beforeDto.level;
  let levelBonusCoins = 0;
  let levelBonusShields = 0;
  if (beforeDto.level < 2 && newLevelInfo.level >= 2) {
    levelBonusCoins += 10;
  }
  if (beforeDto.level < 5 && newLevelInfo.level >= 5 && nextShields < 2) {
    levelBonusShields = 1;
    nextShields = Math.min(2, nextShields + 1);
  }

  const visionWasWrongBin =
    params.eventType === 'vision_scan_verified' && params.metadata?.mistake_prevented === true;
  const nextMistakesPrevented =
    beforeDto.mistakes_prevented_count +
    (params.eventType === 'mistake_prevented' || visionWasWrongBin ? 1 : 0);
  const nextCleanSorts =
    beforeDto.clean_sorts_count +
    (params.eventType === 'clean_sort_verified' ||
    (params.eventType === 'vision_scan_verified' && !visionWasWrongBin)
      ? 1
      : 0);
  const nextCleanPhotos =
    beforeDto.clean_photos_count + (params.eventType === 'clean_photo_confirmed' ? 1 : 0);
  const nextActionsClosed =
    beforeDto.actions_closed_count + (params.eventType === 'corrective_action_closed' ? 1 : 0);

  // 8. Automatic badge evaluation
  const earnedSet = new Set(beforeDto.earned_badge_ids);
  const newlyUnlockedBadges: string[] = [];
  const grantBadge = (id: string) => {
    if (!earnedSet.has(id)) {
      earnedSet.add(id);
      newlyUnlockedBadges.push(id);
    }
  };

  if (nextMistakesPrevented >= 1) grantBadge('badge_first_save');
  if (params.itemId === 'greasy_pizza_box') grantBadge('badge_pizza_pro');
  if (
    params.itemId === 'dirty_plastic_film' ||
    params.itemId === 'loose_plastic_bag' ||
    params.itemId === 'plastic_bag_loose'
  ) {
    grantBadge('badge_bag_buster');
  }
  if (params.itemId === 'lined_coffee_cup' || params.itemId === 'coffee_cup_lined') {
    grantBadge('badge_coffee_pro');
  }
  if (nextCleanPhotos >= 3) grantBadge('badge_clean_lens');
  if (nextActionsClosed >= 1) grantBadge('badge_fixer');
  if (nextBestStreak >= 3) grantBadge('badge_streak_3');
  if (nextBestStreak >= 7) grantBadge('badge_streak_7');

  const nextWeeklyXp =
    (beforeDto.weekly_iso_week === isoWeek ? beforeDto.weekly_xp : 0) + totalXpAdded;
  const totalCoinsAdded = baseCoinsDelta + milestoneCoins + levelBonusCoins;

  const expectedVer = Math.max(1, Math.round(safeNum(profileRow.expected_version, 1)));
  const upd = await stores.profileStore.updateMany(
    { id: profileRow.id, expected_version: expectedVer },
    {
      $set: omitNullishFields({
        display_name: params.displayName || beforeDto.display_name,
        xp_total: preLevelXp,
        level: newLevelInfo.level,
        eco_coins_balance: beforeDto.eco_coins_balance + totalCoinsAdded,
        eco_coins_lifetime: beforeDto.eco_coins_lifetime + totalCoinsAdded,
        current_streak_days: nextStreak,
        best_streak_days: nextBestStreak,
        last_clean_civil_date:
          !beforeDto.last_clean_civil_date ||
          civilDiffDays(civilDate, beforeDto.last_clean_civil_date) >= 0
            ? civilDate
            : beforeDto.last_clean_civil_date,
        streak_shields_count: nextShields,
        earned_badge_ids: [...earnedSet],
        mistakes_prevented_count: nextMistakesPrevented,
        clean_sorts_count: nextCleanSorts,
        clean_photos_count: nextCleanPhotos,
        actions_closed_count: nextActionsClosed,
        weekly_xp: nextWeeklyXp,
        weekly_iso_week: isoWeek,
        expected_version: expectedVer + 1,
        updated_at: now,
      }),
    }
  );
  if (upd.updated !== 1) {
    throw new VeriWasteError(
      'VW_VERSION_CONFLICT',
      'Gamification profile was modified concurrently; please retry.'
    );
  }
  const updatedRow = await stores.profileStore.get(profileRow.id);
  const updatedDto = updatedRow ? mapGamificationProfileDto(updatedRow) : beforeDto;

  return {
    idempotent_replay: false,
    capped: false,
    award: {
      event_type: params.eventType,
      xp_delta: baseXpDelta,
      coins_delta: baseCoinsDelta,
      ...(milestoneXp > 0 ? { milestone_xp: milestoneXp, milestone_coins: milestoneCoins, milestone_days: milestoneDays } : {}),
      ...(levelBonusCoins > 0 ? { level_bonus_coins: levelBonusCoins } : {}),
      ...(levelBonusShields > 0 ? { level_bonus_shields: levelBonusShields } : {}),
      new_level_up: leveledUp,
      new_level: newLevelInfo.level,
      newly_unlocked_badges: newlyUnlockedBadges,
      streak_updated: streakUpdated,
      ...(shieldConsumedDuringAction ? { streak_shield_consumed: true } : {}),
      multiplier_applied: multiplier,
    },
    profile: updatedDto,
  };
}
