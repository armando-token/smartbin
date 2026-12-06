export {
  BADGE_CATALOG,
  CLIENT_RECORDABLE_EVENTS,
  GAMIFICATION_REWARD_TABLE,
  LEVEL_CURVE,
  SHOP_CATALOG,
  STREAK_MILESTONES,
  buildHyperlocalLeague,
  computeDailyQuestStatus,
  computeLevelProgress,
  computeSiteBinHealthAndRoi,
  evaluateBadges,
  findShopItem,
  getIsoWeekKey,
  type AppSkinId,
  type BadgeDefinition,
  type BadgeProgressDto,
  type BlockLeagueDto,
  type BlockQuestDto,
  type ClientRecordableEventType,
  type CosmeticSlot,
  type DailyQuestDto,
  type EquipCosmeticResponse,
  type FrameId,
  type GamificationAwardDto,
  type GamificationEventType,
  type GamificationLedgerDto,
  type GamificationProfileDto,
  type LeaderboardEntryDto,
  type LevelProgress,
  type MascotSkinId,
  type PulseSummaryResponse,
  type PurchaseShopItemResponse,
  type RecordGamificationActionResponse,
  type SfRoiSummaryDto,
  type ShopItemCategory,
  type ShopItemDefinition,
  type SiteBinHealthDto,
  type TitleId,
} from '@veriwaste/domain';
import type { PulseSummaryResponse } from '@veriwaste/domain';

const PULSE_CACHE_PREFIX = 'sb-pulse-cache:';

export function loadCachedPulseSummary(
  orgId: string,
  userId: string,
  siteId: string
): PulseSummaryResponse | null {
  if (typeof window === 'undefined' || !orgId || !userId || !siteId) return null;
  try {
    const raw = window.localStorage?.getItem(`${PULSE_CACHE_PREFIX}${orgId}:${userId}:${siteId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PulseSummaryResponse;
    return parsed && parsed.profile && parsed.site_id === siteId ? parsed : null;
  } catch {
    return null;
  }
}

export function saveCachedPulseSummary(
  orgId: string,
  userId: string,
  summary: PulseSummaryResponse
): void {
  if (typeof window === 'undefined' || !orgId || !userId || !summary?.site_id) return;
  try {
    window.localStorage?.setItem(
      `${PULSE_CACHE_PREFIX}${orgId}:${userId}:${summary.site_id}`,
      JSON.stringify(summary)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPulseCacheOnLogout(orgId?: string, userId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (orgId && userId) {
      const prefix = `${PULSE_CACHE_PREFIX}${orgId}:${userId}:`;
      for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
        const k = window.localStorage.key(i);
        if (k?.startsWith(prefix)) window.localStorage.removeItem(k);
      }
      return;
    }
    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(PULSE_CACHE_PREFIX)) window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function formatXpShort(xp: number): string {
  const safe = Math.max(0, Math.round(xp));
  return `${safe.toLocaleString()} XP`;
}

export function getFrameClassName(frameId: string | null | undefined): string {
  if (frameId === 'frame_emerald') return 'sb-avatar-frame-emerald';
  if (frameId === 'frame_sf_bridge') return 'sb-avatar-frame-bridge';
  if (frameId === 'frame_audit_guard') return 'sb-avatar-frame-guard';
  return '';
}

export function getTitleLabel(titleId: string | null | undefined): string | null {
  if (titleId === 'title_pizza_pro') return 'SF Pizza Box Pro';
  if (titleId === 'title_compost_cap') return 'Compost Captain';
  if (titleId === 'title_block_guard') return 'Block Guardian';
  return null;
}
