import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  Coins,
  Flame,
  Home,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import type { AuthMeResponse, Site } from '@veriwaste/contracts';
import type { DetectedLocationContext } from '../api/client';
import { BinHealthRing } from '../components/BinHealthRing';
import { BinMascot, type BinMascotMood } from '../components/BinMascot';
import type { PrimaryTabId } from '../components/TopBar';
import { DisclosureCard } from '../components/ui/DisclosureCard';
import { formatDateTimeShort } from '../utils/format';
import {
  formatXpShort,
  getFrameClassName,
  getTitleLabel,
  type CosmeticSlot,
  type PulseSummaryResponse,
  type ShopItemCategory,
  type ShopItemDefinition,
} from '../utils/gamification';

export type PulseSubTab = 'overview' | 'league' | 'shop';
type LeagueScope = 'block' | 'team';
type ShopFilter = 'all' | ShopItemCategory;

interface SmartBinPulseViewProps {
  readonly session: AuthMeResponse;
  readonly sites: Site[];
  readonly selectedSiteId: string;
  readonly detectedLocation?: DetectedLocationContext | null;
  readonly summary: PulseSummaryResponse | null;
  readonly initialSummary?: PulseSummaryResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly busyActionId?: string | null;
  readonly subTab?: PulseSubTab;
  readonly onSelectSubTab?: (next: PulseSubTab) => void;
  readonly onGoBack?: () => void;
  readonly onGoHome?: () => void;
  readonly onRefresh: () => void;
  readonly onClaimDailyQuest: () => Promise<void> | void;
  readonly onClaimBlockQuest: () => Promise<void> | void;
  readonly onPurchaseItem: (item: ShopItemDefinition) => Promise<void> | void;
  readonly onEquipCosmetic: (slot: CosmeticSlot, itemId: string | null) => Promise<void> | void;
  readonly onNavigateTab: (tab: PrimaryTabId) => void;
}

const SHOP_FILTERS: readonly { readonly id: ShopFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'utility', label: 'Boosts & Shields' },
  { id: 'skin', label: 'App Skins' },
  { id: 'mascot', label: 'Mascot' },
  { id: 'frame', label: 'Frames' },
  { id: 'title', label: 'Titles' },
  { id: 'perk', label: 'Local Perks' },
];

export function SmartBinPulseView({
  sites,
  selectedSiteId,
  detectedLocation = null,
  summary: summaryProp,
  initialSummary = null,
  loading,
  error,
  busyActionId = null,
  subTab: controlledSubTab,
  onSelectSubTab,
  onGoBack,
  onGoHome,
  onRefresh,
  onClaimDailyQuest,
  onClaimBlockQuest,
  onPurchaseItem,
  onEquipCosmetic,
  onNavigateTab,
}: SmartBinPulseViewProps) {
  const [internalSubTab, setInternalSubTab] = useState<PulseSubTab>('overview');
  const subTab = controlledSubTab ?? internalSubTab;
  const setSubTab = (next: PulseSubTab) => {
    if (onSelectSubTab) {
      onSelectSubTab(next);
    } else {
      setInternalSubTab(next);
    }
  };
  const [leagueScope, setLeagueScope] = useState<LeagueScope>('block');
  const [shopFilter, setShopFilter] = useState<ShopFilter>('all');
  const [activityOpen, setActivityOpen] = useState(false);

  const summary = summaryProp ?? initialSummary;
  const activeSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );

  const mascotMood: BinMascotMood = useMemo(() => {
    if (!summary) return 'happy';
    if (summary.roi_summary.status === 'audit_warning') return 'alert';
    if (summary.profile.mistakes_prevented_count > 0 || summary.profile.current_streak_days >= 3) {
      return 'celebrate';
    }
    return 'happy';
  }, [summary]);

  const doubleXpRemainingMin = useMemo(() => {
    if (!summary?.profile.double_xp_until_utc) return 0;
    const diff = Date.parse(summary.profile.double_xp_until_utc) - Date.now();
    return diff > 0 ? Math.max(1, Math.ceil(diff / 60_000)) : 0;
  }, [summary?.profile.double_xp_until_utc]);

  const filteredShopItems = useMemo(() => {
    const items = summary?.shop_catalog ?? [];
    if (shopFilter === 'all') return items;
    return items.filter((item) => item.category === shopFilter);
  }, [summary?.shop_catalog, shopFilter]);

  const activeFrameLabel = getTitleLabel(summary?.profile.active_title_id);

  function renderCosmeticAction(item: ShopItemDefinition) {
    if (!summary) return null;
    const { profile } = summary;
    const isBusy = busyActionId === item.item_id;
    const unlocked = profile.unlocked_item_ids.includes(item.item_id);

    if (!item.purchasable) {
      return (
        <span className="badge-info" style={{ alignSelf: 'flex-start' }}>
          4-Week Collective Milestone
        </span>
      );
    }

    if (item.consumable) {
      const canAfford = profile.eco_coins_balance >= item.cost;
      const atShieldCap =
        item.item_id === 'util_streak_shield' && profile.streak_shields_count >= 2;
      return (
        <button
          type="button"
          className="vw-btn vw-btn-primary vw-btn-sm"
          disabled={isBusy || !canAfford || atShieldCap}
          data-testid={`shop-buy-${item.item_id}`}
          onClick={() => void onPurchaseItem(item)}
        >
          {atShieldCap
            ? 'Max 2 shields held'
            : isBusy
              ? 'Unlocking…'
              : `Unlock (${item.cost} 🪙)`}
        </button>
      );
    }

    if (!unlocked) {
      const canAfford = profile.eco_coins_balance >= item.cost;
      return (
        <button
          type="button"
          className="vw-btn vw-btn-primary vw-btn-sm"
          disabled={isBusy || !canAfford}
          data-testid={`shop-buy-${item.item_id}`}
          onClick={() => void onPurchaseItem(item)}
        >
          {isBusy ? 'Unlocking…' : `Unlock (${item.cost} 🪙)`}
        </button>
      );
    }

    const slot = item.slot;
    const isEquipped =
      (slot === 'skin' && profile.active_skin_id === item.item_id) ||
      (slot === 'mascot' && profile.active_mascot_id === item.item_id) ||
      (slot === 'frame' && profile.active_frame_id === item.item_id) ||
      (slot === 'title' && profile.active_title_id === item.item_id);

    if (isEquipped) {
      return (
        <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="badge-success" data-testid={`shop-equipped-${item.item_id}`}>
            <CheckCircle2 size={12} aria-hidden="true" style={{ marginRight: 4 }} />
            Equipped ✓
          </span>
          {(slot === 'frame' || slot === 'title') && (
            <button
              type="button"
              className="vw-btn vw-btn-ghost vw-btn-xs"
              disabled={isBusy}
              data-testid={`shop-unequip-${item.item_id}`}
              onClick={() => void onEquipCosmetic(slot, null)}
            >
              Clear
            </button>
          )}
        </div>
      );
    }

    return (
      <button
        type="button"
        className="vw-btn vw-btn-secondary vw-btn-sm"
        disabled={isBusy || !slot}
        data-testid={`shop-equip-${item.item_id}`}
        onClick={() => slot && void onEquipCosmetic(slot, item.item_id)}
      >
        {isBusy ? 'Equipping…' : 'Equip'}
      </button>
    );
  }

  return (
    <div className="vw-stage" data-testid="smartbin-pulse-view">
      <div className="vw-stage-scroll">
        <div className="sb-editorial-wrap">
          <div className="vw-page-intro">
            <div>
              <h2 className="vw-page-intro-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Flame size={19} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                <span>SmartBin Pulse &amp; Rewards</span>
              </h2>
              <div className="vw-page-intro-sub">
                {detectedLocation
                  ? `${detectedLocation.city}${detectedLocation.state ? `, ${detectedLocation.state}` : ''} · ${activeSite?.name ?? 'Authorized Site'}`
                  : activeSite
                    ? `${activeSite.name} · ${activeSite.city}, ${activeSite.state}`
                    : 'Bin Health Ring, Block League & SmartBin Shop'}
              </div>
            </div>

            <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="vw-btn vw-btn-secondary vw-btn-sm"
                data-testid="pulse-back-btn"
                onClick={() => (onGoBack ? onGoBack() : onNavigateTab('capture'))}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                Back
              </button>
              <button
                type="button"
                className="vw-btn vw-btn-ghost vw-btn-sm"
                data-testid="pulse-home-btn"
                onClick={() => (onGoHome ? onGoHome() : onNavigateTab('capture'))}
              >
                <Home size={13} aria-hidden="true" />
                Main Menu
              </button>
              <button
                type="button"
                className="vw-btn vw-btn-ghost vw-btn-sm"
                disabled={loading}
                data-testid="pulse-refresh-btn"
                onClick={onRefresh}
              >
                <RefreshCw size={13} aria-hidden="true" />
                {loading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>

          <div className="sb-subtabs-inline" role="tablist" aria-label="SmartBin Pulse sections">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'overview'}
              className={`sb-subtab-btn ${subTab === 'overview' ? 'active' : ''}`}
              data-testid="pulse-subtab-overview"
              onClick={() => setSubTab('overview')}
            >
              Overview &amp; Quests
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'league'}
              className={`sb-subtab-btn ${subTab === 'league' ? 'active' : ''}`}
              data-testid="pulse-subtab-league"
              onClick={() => setSubTab('league')}
            >
              Block League
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'shop'}
              className={`sb-subtab-btn ${subTab === 'shop' ? 'active' : ''}`}
              data-testid="pulse-subtab-shop"
              onClick={() => setSubTab('shop')}
            >
              Badges &amp; Shop
            </button>
          </div>

          {error && (
            <div className="vw-alert-danger" data-testid="pulse-error-banner">
              {error}
            </div>
          )}

          {!summary ? (
            <div className="vw-card" style={{ padding: 24, textAlign: 'center' }}>
              <div className="muted">
                {loading
                  ? 'Loading your Bin Health Ring, SF Block League, and EcoCoins…'
                  : 'Select an authorized SmartBin site to load SmartBin Pulse.'}
              </div>
            </div>
          ) : (
            <>
              {subTab === 'overview' && (
                <>
                  {/* HERO: OURA-STYLE BIN HEALTH RING + BINO MASCOT + DUAL ECONOMY */}
                  <section className="vw-card sb-pulse-hero" data-testid="pulse-hero-card">
                    <div className="sb-pulse-hero-grid">
                      <BinHealthRing
                        siteHealth={summary.site_health}
                        isAuditWarning={summary.roi_summary.status === 'audit_warning'}
                      />

                      <div className="sb-pulse-meta-col">
                        <div className="sb-mascot-header">
                          <BinMascot
                            skinId={summary.profile.active_mascot_id}
                            mood={mascotMood}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: 16 }}>
                                Lv {summary.profile.level} · {summary.profile.level_title}
                              </strong>
                              {activeFrameLabel && (
                                <span className="badge-info">{activeFrameLabel}</span>
                              )}
                            </div>
                            <div className="muted" style={{ fontSize: 12.5 }}>
                              {summary.profile.display_name} · {summary.profile.mistakes_prevented_count}{' '}
                              mistake{summary.profile.mistakes_prevented_count === 1 ? '' : 's'} prevented
                            </div>
                          </div>
                        </div>

                        <div>
                          <div
                            className="vw-row-between tabular-nums"
                            style={{ fontSize: 12.5, marginBottom: 4 }}
                          >
                            <span style={{ fontWeight: 650 }} data-testid="pulse-xp-total">
                              {formatXpShort(summary.profile.xp_total)}
                            </span>
                            <span className="muted">
                              {summary.profile.next_level_xp !== null
                                ? `${summary.profile.next_level_xp - summary.profile.xp_total} XP to Lv ${summary.profile.level + 1}`
                                : 'Max Mastery Level'}
                            </span>
                          </div>
                          <div
                            className="sb-xp-bar-track"
                            role="progressbar"
                            aria-valuenow={summary.profile.level_progress_pct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label="XP progress to next level"
                          >
                            <div
                              className="sb-xp-bar-fill"
                              style={{ width: `${summary.profile.level_progress_pct}%` }}
                            />
                          </div>
                        </div>

                        <div className="sb-stat-pills tabular-nums">
                          <span className="sb-stat-pill" data-testid="pulse-streak-stat">
                            <Flame size={14} style={{ color: 'var(--amber)' }} aria-hidden="true" />
                            {summary.profile.current_streak_days}d streak
                          </span>
                          <span className="sb-stat-pill" data-testid="pulse-shields-stat">
                            <Shield size={14} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                            {summary.profile.streak_shields_count} shield
                            {summary.profile.streak_shields_count === 1 ? '' : 's'}
                          </span>
                          <span className="sb-stat-pill" data-testid="pulse-coins-stat">
                            <Coins size={14} style={{ color: 'var(--amber)' }} aria-hidden="true" />
                            {summary.profile.eco_coins_balance} EcoCoins
                          </span>
                          {doubleXpRemainingMin > 0 && (
                            <span className="badge-warn" data-testid="pulse-double-xp-badge">
                              <Zap size={12} aria-hidden="true" style={{ marginRight: 3 }} />
                              2× XP ({doubleXpRemainingMin}m left)
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* SF AUDIT SHIELD & FINE RISK ROI */}
                  <section
                    className={`vw-card sb-roi-card ${
                      summary.roi_summary.status === 'audit_warning' ? 'is-warn' : 'is-safe'
                    }`}
                    data-testid="pulse-roi-card"
                  >
                    <div className="vw-row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                      <div className="vw-row" style={{ gap: 8 }}>
                        {summary.roi_summary.status === 'audit_warning' ? (
                          <ShieldAlert size={18} style={{ color: 'var(--amber)' }} aria-hidden="true" />
                        ) : (
                          <ShieldCheck size={18} style={{ color: 'var(--green)' }} aria-hidden="true" />
                        )}
                        <strong style={{ fontSize: 14.5 }}>{summary.roi_summary.headline}</strong>
                      </div>
                      <span
                        className={
                          summary.roi_summary.status === 'audit_warning'
                            ? 'badge-warn'
                            : 'badge-success'
                        }
                      >
                        {summary.roi_summary.status === 'audit_warning'
                          ? 'Action Needed'
                          : summary.roi_summary.status === 'audit_safe'
                            ? 'SF Audit Safe'
                            : 'Calibrating'}
                      </span>
                    </div>

                    <div className="muted" style={{ fontSize: 13 }}>
                      {summary.roi_summary.detail}
                    </div>

                    <div className="sb-stat-pills tabular-nums">
                      <span className="sb-stat-pill">
                        Blue recycling: {summary.roi_summary.recycling_contam_pct}% (limit &lt;10%)
                      </span>
                      <span className="sb-stat-pill">
                        Green compost: {summary.roi_summary.compost_contam_pct}% (limit &lt;5%)
                      </span>
                      <span className="sb-stat-pill">
                        SF exposure: up to $1,000/day + 24 mo ZWF
                      </span>
                    </div>

                    {summary.site_health.open_corrective_actions > 0 && (
                      <div>
                        <button
                          type="button"
                          className="vw-btn vw-btn-secondary vw-btn-sm"
                          data-testid="pulse-open-review-btn"
                          onClick={() => onNavigateTab('review')}
                        >
                          Resolve {summary.site_health.open_corrective_actions} open action(s) in
                          Supervisor Review (+60 XP)
                        </button>
                      </div>
                    )}
                  </section>

                  {/* ACTIVE MISSIONS: DAILY PERSONAL + COLLECTIVE BLOCK GOAL */}
                  <section className="vw-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="pulse-quests-card">
                    <h3 className="vw-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <Sparkles size={16} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                      <span>Active Quests</span>
                    </h3>

                    <div className="sb-quest-row" data-testid="pulse-daily-quest">
                      <div className="vw-row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <strong>{summary.daily_quest.title}</strong>
                        <span className="badge-info tabular-nums">
                          +{summary.daily_quest.reward_xp} XP · +{summary.daily_quest.reward_coins} 🪙
                        </span>
                      </div>
                      <div className="muted" style={{ fontSize: 12.5 }}>
                        {summary.daily_quest.description}
                      </div>
                      <div className="sb-xp-bar-track">
                        <div
                          className="sb-xp-bar-fill"
                          style={{
                            width: `${Math.round(
                              (summary.daily_quest.progress / Math.max(1, summary.daily_quest.target)) *
                                100
                            )}%`,
                          }}
                        />
                      </div>
                      <div className="vw-row-between" style={{ gap: 8 }}>
                        <span className="muted tabular-nums" style={{ fontSize: 12 }}>
                          Progress: {summary.daily_quest.progress}/{summary.daily_quest.target}
                        </span>
                        {summary.daily_quest.claimed ? (
                          <span className="badge-success" data-testid="daily-quest-claimed-badge">
                            Claimed ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="vw-btn vw-btn-primary vw-btn-sm"
                            disabled={!summary.daily_quest.completed || busyActionId === 'claim_daily'}
                            data-testid="claim-daily-quest-btn"
                            onClick={() => void onClaimDailyQuest()}
                          >
                            {busyActionId === 'claim_daily' ? 'Claiming…' : 'Claim Daily Bonus'}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="sb-quest-row" data-testid="pulse-block-quest">
                      <div className="vw-row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <strong>{summary.block_quest.title}</strong>
                        <span className="badge-info tabular-nums">
                          +{summary.block_quest.reward_xp} XP · +{summary.block_quest.reward_coins} 🪙
                        </span>
                      </div>
                      <div className="muted" style={{ fontSize: 12.5 }}>
                        {summary.block_quest.description}
                      </div>
                      <div className="sb-xp-bar-track">
                        <div
                          className="sb-xp-bar-fill"
                          style={{
                            width: `${Math.round(
                              (summary.block_quest.progress / Math.max(1, summary.block_quest.target)) *
                                100
                            )}%`,
                          }}
                        />
                      </div>
                      <div className="vw-row-between" style={{ gap: 8 }}>
                        <span className="muted tabular-nums" style={{ fontSize: 12 }}>
                          Block progress ({summary.block_quest.iso_week}):{' '}
                          {summary.block_quest.progress}/{summary.block_quest.target}
                        </span>
                        {summary.block_quest.claimed ? (
                          <span className="badge-success" data-testid="block-quest-claimed-badge">
                            Claimed ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="vw-btn vw-btn-secondary vw-btn-sm"
                            disabled={!summary.block_quest.completed || busyActionId === 'claim_block'}
                            data-testid="claim-block-quest-btn"
                            onClick={() => void onClaimBlockQuest()}
                          >
                            {busyActionId === 'claim_block' ? 'Claiming…' : 'Claim Block Bonus'}
                          </button>
                        )}
                      </div>
                    </div>
                  </section>

                  <DisclosureCard
                    title="Recent Verified Ledger Activity"
                    summary={`${summary.recent_events.length} append-only verified event(s)`}
                    open={activityOpen}
                    onOpenChange={setActivityOpen}
                    testId="pulse-ledger-disclosure"
                    triggerTestId="pulse-ledger-trigger"
                  >
                    {summary.recent_events.length === 0 ? (
                      <div className="muted" style={{ fontSize: 13 }}>
                        No verified sorting or shop ledger events yet. Verify a sort or scan an item to earn your first XP!
                      </div>
                    ) : (
                      <div className="vw-stack" style={{ gap: 8 }}>
                        {summary.recent_events.map((ev) => (
                          <div
                            key={ev.id}
                            className="vw-row-between"
                            style={{
                              padding: '8px 10px',
                              borderRadius: 8,
                              background: 'var(--surface-sunken)',
                              fontSize: 12.5,
                              gap: 8,
                            }}
                          >
                            <div>
                              <strong>{ev.event_type.replace(/_/g, ' ')}</strong>
                              {ev.item_id && <span className="muted"> · {ev.item_id}</span>}
                              <div className="muted" style={{ fontSize: 11.5 }}>
                                {formatDateTimeShort(ev.created_at)}
                              </div>
                            </div>
                            <div className="tabular-nums" style={{ fontWeight: 700 }}>
                              {ev.xp_delta > 0 ? `+${ev.xp_delta} XP ` : ''}
                              {ev.coins_delta > 0
                                ? `+${ev.coins_delta} 🪙`
                                : ev.coins_delta < 0
                                  ? `${ev.coins_delta} 🪙`
                                  : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </DisclosureCard>
                </>
              )}

              {subTab === 'league' && (
                <section
                  className="vw-card"
                  style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}
                  data-testid="pulse-league-view"
                >
                  <div className="vw-row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                    <div>
                      <h3 className="vw-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <Trophy size={17} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                        <span>{summary.leaderboard.block_label}</span>
                      </h3>
                      <div className="muted" style={{ fontSize: 12.5 }}>
                        {summary.leaderboard.tier_name} · ISO Week {summary.leaderboard.iso_week}
                      </div>
                    </div>

                    <div className="sb-subtabs-inline" role="group" aria-label="League scope">
                      <button
                        type="button"
                        className={`sb-subtab-btn ${leagueScope === 'block' ? 'active' : ''}`}
                        data-testid="league-scope-block"
                        onClick={() => setLeagueScope('block')}
                      >
                        My Block (SF)
                      </button>
                      <button
                        type="button"
                        className={`sb-subtab-btn ${leagueScope === 'team' ? 'active' : ''}`}
                        data-testid="league-scope-team"
                        onClick={() => setLeagueScope('team')}
                      >
                        <Users size={13} aria-hidden="true" style={{ marginRight: 4 }} />
                        My Team
                      </button>
                    </div>
                  </div>

                  {/* Injunctive norm banner to prevent boomerang effect */}
                  <div className="vw-alert-success" data-testid="league-injunctive-banner">
                    {summary.leaderboard.injunctive_norm_message}
                  </div>

                  <div className="sb-league-list">
                    {(leagueScope === 'block'
                      ? summary.leaderboard.block_entries
                      : summary.leaderboard.team_entries
                    ).map((entry) => {
                      const titleText = getTitleLabel(entry.title_id);
                      const initial = entry.display_name.slice(0, 1).toUpperCase() || 'S';
                      return (
                        <div
                          key={entry.entry_id}
                          className={`sb-league-row ${entry.is_current_user ? 'is-me' : ''}`}
                          data-testid={
                            entry.is_current_user
                              ? 'league-current-user-row'
                              : `league-row-${entry.rank}`
                          }
                        >
                          <div className="vw-row" style={{ gap: 10, minWidth: 0 }}>
                            <span className="sb-league-rank tabular-nums">#{entry.rank}</span>
                            <span className={`sb-avatar-circle ${getFrameClassName(entry.frame_id)}`}>
                              {initial}
                            </span>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <strong>{entry.display_name}</strong>
                                {entry.is_current_user && <span className="badge-info">You</span>}
                                <span
                                  className={entry.is_synthetic ? 'badge-warn' : 'badge-success'}
                                  style={{ fontSize: 10.5 }}
                                >
                                  {entry.source_badge}
                                </span>
                              </div>
                              <div className="muted" style={{ fontSize: 12 }}>
                                {entry.neighborhood_label} · Lv {entry.level}
                                {titleText ? ` · ${titleText}` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="sb-stat-pills tabular-nums">
                            <span className="sb-stat-pill">{entry.clean_accuracy_pct}% clean</span>
                            <span className="sb-stat-pill">🔥 {entry.streak_days}d</span>
                            <span className="sb-stat-pill">{entry.weekly_xp} XP</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {subTab === 'shop' && (
                <>
                  {/* BADGES SHOWCASE */}
                  <section
                    className="vw-card"
                    style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}
                    data-testid="pulse-badges-section"
                  >
                    <div className="vw-row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <h3 className="vw-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                        <Award size={17} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                        <span>SF Mastery Badges</span>
                      </h3>
                      <span className="badge-info tabular-nums">
                        {summary.badges.filter((b) => b.earned).length}/{summary.badges.length} earned
                      </span>
                    </div>

                    <div className="sb-badge-grid">
                      {summary.badges.map((badge) => (
                        <div
                          key={badge.badge_id}
                          className={`sb-badge-card ${badge.earned ? '' : 'is-locked'}`}
                          data-testid={`badge-card-${badge.badge_id}`}
                        >
                          <div className="vw-row-between" style={{ gap: 6 }}>
                            <strong style={{ fontSize: 13.5 }}>{badge.name}</strong>
                            <span className={badge.earned ? 'badge-success' : 'badge-info'}>
                              {badge.earned ? 'Earned ✓' : `${badge.progress}/${badge.target}`}
                            </span>
                          </div>
                          <div className="muted" style={{ fontSize: 12.5 }}>
                            {badge.description}
                          </div>
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            {badge.challenge_note}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* VIRTUAL SHOP */}
                  <section
                    className="vw-card"
                    style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}
                    data-testid="pulse-shop-section"
                  >
                    <div className="vw-row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                      <div>
                        <h3 className="vw-card-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                          <ShoppingBag size={17} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                          <span>SmartBin Virtual Shop</span>
                        </h3>
                        <div className="muted" style={{ fontSize: 12.5 }}>
                          XP raises your rank forever · EcoCoins unlock skins &amp; shields in the Shop.
                        </div>
                      </div>
                      <span className="sb-stat-pill tabular-nums" data-testid="shop-coins-balance">
                        <Coins size={14} style={{ color: 'var(--amber)' }} aria-hidden="true" />
                        {summary.profile.eco_coins_balance} EcoCoins
                      </span>
                    </div>

                    <div className="sb-chip-row" role="group" aria-label="Shop category filters">
                      {SHOP_FILTERS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className={`sb-choice-chip ${shopFilter === f.id ? 'is-active' : ''}`}
                          style={{ minHeight: 34, padding: '5px 11px', fontSize: 12 }}
                          data-testid={`shop-filter-${f.id}`}
                          onClick={() => setShopFilter(f.id)}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    {(shopFilter === 'perk' || shopFilter === 'all') && (
                      <div className="vw-alert-info" style={{ fontSize: 12.5 }}>
                        Community &amp; Local Perks are marked as{' '}
                        <strong>Pilot Partner Preview</strong> — near-zero cost to local SF businesses compared to $1,000/day contamination fines.
                      </div>
                    )}

                    <div className="sb-shop-grid">
                      {filteredShopItems.map((item) => (
                        <div
                          key={item.item_id}
                          className="sb-shop-card"
                          data-testid={`shop-item-${item.item_id}`}
                        >
                          <div>
                            <div className="vw-row-between" style={{ gap: 6, marginBottom: 4 }}>
                              <div className="vw-row" style={{ gap: 7 }}>
                                {item.accent_preview && (
                                  <span
                                    className="sb-shop-swatch"
                                    style={{ background: item.accent_preview }}
                                    aria-hidden="true"
                                  />
                                )}
                                <strong style={{ fontSize: 13.5 }}>{item.name}</strong>
                              </div>
                              {item.pilot_preview && (
                                <span className="badge-info" style={{ fontSize: 10.5 }}>
                                  Pilot Partner Preview
                                </span>
                              )}
                            </div>
                            <div className="muted" style={{ fontSize: 12.5 }}>
                              {item.description}
                            </div>
                          </div>

                          <div>{renderCosmeticAction(item)}</div>
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
