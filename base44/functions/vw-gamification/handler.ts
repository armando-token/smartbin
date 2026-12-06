import {
  UuidSchema,
  VeriWasteError,
} from '../../shared/contracts/index.ts';
import {
  applyGamificationEventToStores,
  buildHyperlocalLeague,
  CLIENT_RECORDABLE_EVENTS,
  computeDailyQuestStatus,
  computeSiteBinHealthAndRoi,
  ensureGamificationProfile,
  evaluateBadges,
  evaluatePassiveStreakShield,
  findShopItem,
  getIsoWeekKey,
  mapGamificationLedgerDto,
  mapGamificationProfileDto,
  SHOP_CATALOG,
  type ClientRecordableEventType,
  type CosmeticSlot,
  type EntityStoreLike,
} from '../../shared/domain/gamification.ts';
import { utcIsoToLocalCivilDate } from '../../shared/domain/index.ts';
import {
  conditionalUpdateVersioned,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toNum,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isSanFranciscoSite(
  site: Record<string, unknown>,
  detectedLocation?: Record<string, unknown> | null
): boolean {
  if (detectedLocation && typeof detectedLocation.is_san_francisco === 'boolean') {
    return detectedLocation.is_san_francisco;
  }
  const city = String(site.city ?? '').trim().toLowerCase();
  const state = String(site.state ?? '').trim().toLowerCase();
  return city === 'san francisco' && (state === 'ca' || state === 'california');
}

function getStores(base44: Base44ClientLike): {
  readonly profileStore: EntityStoreLike;
  readonly ledgerStore: EntityStoreLike;
} {
  const srv = base44.asServiceRole;
  return {
    profileStore: srv.entities.GamificationProfile as unknown as EntityStoreLike,
    ledgerStore: srv.entities.GamificationEventLedger as unknown as EntityStoreLike,
  };
}

export async function handleGamificationRequest(
  req: Request,
  base44: Base44ClientLike,
  options?: { readonly nowIso?: string }
): Promise<Response> {
  let traceId: string | undefined;
  try {
    const session = await resolveAuthenticatedSession(base44);
    const parsedReq = await parseRequestPayload(req);
    traceId = parsedReq.traceId;
    const action = parsedReq.action;
    const body = parsedReq.body;
    const srv = base44.asServiceRole;
    const stores = getStores(base44);
    const currentNowIso = options?.nowIso ?? nowIso();

    if (action === 'get_pulse_summary') {
      const siteId = zodParse(UuidSchema, body.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }
      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
      }

      const siteTz =
        typeof siteRow.timezone === 'string' && siteRow.timezone
          ? siteRow.timezone
          : session.org_timezone;
      const civilDate = utcIsoToLocalCivilDate(currentNowIso, siteTz);
      const isoWeek = getIsoWeekKey(civilDate);

      let profileRow = await ensureGamificationProfile(stores.profileStore, {
        orgId: session.org_id,
        userId: session.user_id,
        displayName: session.display_name,
        timezone: siteTz,
        nowIso: currentNowIso,
      });
      profileRow = await evaluatePassiveStreakShield(stores, profileRow, currentNowIso, siteTz);

      const [evRows, caRows, orgProfileRows, ledgerRows] = await Promise.all([
        filterAllByQuery(srv.entities.BinPhotoEvidence, {
          org_id: session.org_id,
          site_id: siteId,
        }),
        filterAllByQuery(srv.entities.CorrectiveAction, {
          org_id: session.org_id,
          site_id: siteId,
        }),
        filterAllByQuery(
          srv.entities.GamificationProfile,
          { org_id: session.org_id },
          '-weekly_xp',
          100
        ),
        filterAllByQuery(
          srv.entities.GamificationEventLedger,
          { org_id: session.org_id, user_id: session.user_id },
          '-created_at',
          250
        ),
      ]);

      let profileDto = mapGamificationProfileDto(profileRow);
      const ledgerDtos = ledgerRows.map(mapGamificationLedgerDto);
      const detectedLoc =
        body.detected_location && typeof body.detected_location === 'object'
          ? (body.detected_location as Record<string, unknown>)
          : null;
      const isSf = isSanFranciscoSite(siteRow, detectedLoc);

      const { site_health, roi_summary } = computeSiteBinHealthAndRoi({
        evidence: evRows,
        correctiveActions: caRows,
        profile: profileDto,
        isSanFrancisco: isSf,
      });

      const daily_quest = computeDailyQuestStatus(ledgerDtos, civilDate);
      const blockClaimed = ledgerDtos.some(
        (r) =>
          r.event_type === 'block_quest_bonus' &&
          r.idempotency_key === `block_quest:${isoWeek}:${siteId}`
      );

      const orgProfileDtos = orgProfileRows.map(mapGamificationProfileDto);
      const { leaderboard, block_quest } = buildHyperlocalLeague({
        currentProfile: profileDto,
        orgProfiles: orgProfileDtos,
        activeSiteName: String(siteRow.name ?? 'SF Site'),
        activeSiteAddress: String(siteRow.address_line1 ?? ''),
        isSanFrancisco: isSf,
        currentAccuracyPct: site_health.accuracy_score ?? 94,
        blockQuestClaimed: blockClaimed,
        isoWeek,
      });

      const badges = evaluateBadges({
        profile: profileDto,
        ledger: ledgerDtos,
        siteHealth: site_health,
        roiSummary: roi_summary,
        userRank: leaderboard.user_rank,
      });

      const computedEarned = badges.filter((b) => b.earned).map((b) => b.badge_id);
      const mergedEarned = [...new Set([...profileDto.earned_badge_ids, ...computedEarned])];
      if (mergedEarned.length > profileDto.earned_badge_ids.length) {
        try {
          const updatedRow = await conditionalUpdateVersioned(
            srv.entities.GamificationProfile,
            profileRow.id,
            profileDto.expected_version,
            {
              earned_badge_ids: mergedEarned,
            }
          );
          profileDto = mapGamificationProfileDto(updatedRow);
        } catch {
          // Concurrent update is harmless on read refresh
        }
      }

      return toJson({
        profile: profileDto,
        site_id: siteId,
        site_name: String(siteRow.name ?? ''),
        is_san_francisco: isSf,
        site_health,
        roi_summary,
        daily_quest,
        block_quest,
        leaderboard,
        badges,
        shop_catalog: SHOP_CATALOG,
        recent_events: ledgerDtos.slice(0, 15),
      });
    }

    if (action === 'record_verified_action') {
      const siteId = zodParse(UuidSchema, body.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }
      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
      }

      const eventTypeRaw = typeof body.event_type === 'string' ? body.event_type.trim() : '';
      if (!CLIENT_RECORDABLE_EVENTS.has(eventTypeRaw)) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `Unsupported client event_type "${eventTypeRaw}"`
        );
      }

      const idempotencyKey =
        (typeof body.idempotency_key === 'string' && body.idempotency_key.trim()) ||
        parsedReq.idempotencyKey;
      if (!idempotencyKey) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'idempotency_key is required');
      }

      const siteTz =
        typeof siteRow.timezone === 'string' && siteRow.timezone
          ? siteRow.timezone
          : session.org_timezone;

      const result = await applyGamificationEventToStores(stores, {
        orgId: session.org_id,
        userId: session.user_id,
        displayName: session.display_name,
        siteId,
        eventType: eventTypeRaw as ClientRecordableEventType,
        idempotencyKey,
        itemId: typeof body.item_id === 'string' ? body.item_id.trim() : undefined,
        sourceRefId: typeof body.source_ref_id === 'string' ? body.source_ref_id.trim() : undefined,
        metadata:
          body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
            ? (body.metadata as Record<string, unknown>)
            : {},
        timezone: siteTz,
        nowIso: currentNowIso,
        enforceClientCaps: true,
      });

      return toJson(result);
    }

    if (action === 'claim_daily_quest') {
      const siteId = zodParse(UuidSchema, body.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }
      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
      }
      const siteTz =
        typeof siteRow.timezone === 'string' && siteRow.timezone
          ? siteRow.timezone
          : session.org_timezone;
      const civilDate = utcIsoToLocalCivilDate(currentNowIso, siteTz);

      const ledgerRows = await filterAllByQuery(
        srv.entities.GamificationEventLedger,
        { org_id: session.org_id, user_id: session.user_id, civil_date: civilDate },
        '-created_at',
        200
      );
      const quest = computeDailyQuestStatus(ledgerRows.map(mapGamificationLedgerDto), civilDate);
      if (!quest.completed) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          'Complete 1 mistake save or 2 verified clean sorts today before claiming the daily quest.'
        );
      }

      const result = await applyGamificationEventToStores(stores, {
        orgId: session.org_id,
        userId: session.user_id,
        displayName: session.display_name,
        siteId,
        eventType: 'daily_quest_claimed',
        idempotencyKey: `daily_quest:${civilDate}`,
        metadata: { quest_id: quest.quest_id },
        timezone: siteTz,
        nowIso: currentNowIso,
        enforceClientCaps: false,
      });
      return toJson(result);
    }

    if (action === 'claim_block_quest') {
      const siteId = zodParse(UuidSchema, body.site_id);
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', `No access to site "${siteId}"`);
      }
      const siteRow = await findOneByVwId(srv.entities.Site, siteId, session.org_id);
      if (!siteRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
      }
      const siteTz =
        typeof siteRow.timezone === 'string' && siteRow.timezone
          ? siteRow.timezone
          : session.org_timezone;
      const civilDate = utcIsoToLocalCivilDate(currentNowIso, siteTz);
      const isoWeek = getIsoWeekKey(civilDate);

      const profileRow = await ensureGamificationProfile(stores.profileStore, {
        orgId: session.org_id,
        userId: session.user_id,
        displayName: session.display_name,
        timezone: siteTz,
        nowIso: currentNowIso,
      });
      const orgProfileRows = await filterAllByQuery(
        srv.entities.GamificationProfile,
        { org_id: session.org_id },
        '-weekly_xp',
        100
      );
      const { block_quest } = buildHyperlocalLeague({
        currentProfile: mapGamificationProfileDto(profileRow),
        orgProfiles: orgProfileRows.map(mapGamificationProfileDto),
        activeSiteName: String(siteRow.name ?? 'SF Site'),
        activeSiteAddress: String(siteRow.address_line1 ?? ''),
        isSanFrancisco: isSanFranciscoSite(siteRow),
        currentAccuracyPct: 95,
        blockQuestClaimed: false,
        isoWeek,
      });
      if (!block_quest.completed) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `Block collective goal is ${block_quest.progress}/${block_quest.target}; reach ${block_quest.target} verified clean sorts first.`
        );
      }

      const result = await applyGamificationEventToStores(stores, {
        orgId: session.org_id,
        userId: session.user_id,
        displayName: session.display_name,
        siteId,
        eventType: 'block_quest_bonus',
        idempotencyKey: `block_quest:${isoWeek}:${siteId}`,
        metadata: { quest_id: block_quest.quest_id },
        timezone: siteTz,
        nowIso: currentNowIso,
        enforceClientCaps: false,
      });
      return toJson(result);
    }

    if (action === 'purchase_shop_item') {
      const itemId = typeof body.item_id === 'string' ? body.item_id.trim() : '';
      const item = findShopItem(itemId);
      if (!item || !item.purchasable) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          item ? `Item "${itemId}" cannot be purchased individually.` : `Unknown shop item "${itemId}"`
        );
      }
      const idempotencyKey =
        (typeof body.idempotency_key === 'string' && body.idempotency_key.trim()) ||
        parsedReq.idempotencyKey ||
        `shop:${itemId}:${newUuid()}`;

      let profileRow = await ensureGamificationProfile(stores.profileStore, {
        orgId: session.org_id,
        userId: session.user_id,
        displayName: session.display_name,
        timezone: session.org_timezone,
        nowIso: currentNowIso,
      });
      profileRow = await evaluatePassiveStreakShield(
        stores,
        profileRow,
        currentNowIso,
        session.org_timezone
      );

      const existingPurchase = await filterAllByQuery(
        srv.entities.GamificationEventLedger,
        {
          org_id: session.org_id,
          user_id: session.user_id,
          idempotency_key: idempotencyKey,
        },
        undefined,
        1
      );
      if (existingPurchase.length > 0) {
        return toJson({
          idempotent_replay: true,
          purchased_item: item,
          profile: mapGamificationProfileDto(profileRow),
        });
      }

      const profileDto = mapGamificationProfileDto(profileRow);
      const expectedVersion = toNum(body.expected_version, profileDto.expected_version);
      if (expectedVersion !== profileDto.expected_version) {
        throw new VeriWasteError(
          'VW_VERSION_CONFLICT',
          'Profile version changed; refresh before purchasing.'
        );
      }

      if (profileDto.eco_coins_balance < item.cost) {
        throw new VeriWasteError(
          'VW_INSUFFICIENT_COINS',
          `Need ${item.cost} EcoCoins for ${item.name}, but current balance is ${profileDto.eco_coins_balance}.`
        );
      }

      const setFields: Record<string, unknown> = {
        eco_coins_balance: profileDto.eco_coins_balance - item.cost,
      };
      const unlockedSet = new Set(profileDto.unlocked_item_ids);

      if (item.item_id === 'util_streak_shield') {
        if (profileDto.streak_shields_count >= (item.max_inventory ?? 2)) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            'You already hold the maximum of 2 Streak Shields.'
          );
        }
        setFields.streak_shields_count = profileDto.streak_shields_count + 1;
      } else if (item.item_id === 'util_double_xp') {
        const currentEndMs = profileDto.double_xp_until_utc
          ? Date.parse(profileDto.double_xp_until_utc)
          : 0;
        const baseMs = Math.max(Date.parse(currentNowIso), Number.isFinite(currentEndMs) ? currentEndMs : 0);
        const boostMinutes = item.boost_minutes ?? 30;
        setFields.double_xp_until_utc = new Date(baseMs + boostMinutes * 60_000).toISOString();
      } else if (!item.consumable) {
        if (unlockedSet.has(item.item_id)) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            `${item.name} is already unlocked in your inventory.`
          );
        }
        unlockedSet.add(item.item_id);
        setFields.unlocked_item_ids = [...unlockedSet];

        const autoEquip = body.auto_equip !== false;
        if (autoEquip && item.slot) {
          if (item.slot === 'skin') setFields.active_skin_id = item.item_id;
          if (item.slot === 'mascot') setFields.active_mascot_id = item.item_id;
          if (item.slot === 'frame') setFields.active_frame_id = item.item_id;
          if (item.slot === 'title') setFields.active_title_id = item.item_id;
        }
      }

      const updatedProfileRow = await conditionalUpdateVersioned(
        srv.entities.GamificationProfile,
        profileRow.id,
        expectedVersion,
        setFields
      );

      const civilDate = utcIsoToLocalCivilDate(currentNowIso, session.org_timezone);
      await srv.entities.GamificationEventLedger.create(
        omitNullish({
          vw_id: newUuid(),
          org_id: session.org_id,
          user_id: session.user_id,
          idempotency_key: idempotencyKey,
          event_type: 'shop_purchase',
          xp_delta: 0,
          coins_delta: -item.cost,
          item_id: item.item_id,
          civil_date: civilDate,
          metadata: {
            category: item.category,
            item_name: item.name,
            xp_preserved: profileDto.xp_total,
          },
          created_at: currentNowIso,
        })
      );

      return toJson({
        purchased_item: item,
        profile: mapGamificationProfileDto(updatedProfileRow),
      });
    }

    if (action === 'equip_cosmetic') {
      const slot = (typeof body.slot === 'string' ? body.slot.trim() : '') as CosmeticSlot;
      if (!['skin', 'mascot', 'frame', 'title'].includes(slot)) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', `Invalid cosmetic slot "${slot}"`);
      }

      const rawItemId = body.item_id;
      const itemId =
        rawItemId === null || rawItemId === undefined || rawItemId === ''
          ? null
          : String(rawItemId).trim();

      let profileRow = await ensureGamificationProfile(stores.profileStore, {
        orgId: session.org_id,
        userId: session.user_id,
        displayName: session.display_name,
        timezone: session.org_timezone,
        nowIso: currentNowIso,
      });
      const profileDto = mapGamificationProfileDto(profileRow);
      const expectedVersion = toNum(body.expected_version, profileDto.expected_version);

      const setFields: Record<string, unknown> = {};
      const unsetFields: Record<string, unknown> = {};

      if (itemId === null) {
        if (slot === 'skin') {
          setFields.active_skin_id = 'skin_calm_alabaster';
        } else if (slot === 'mascot') {
          setFields.active_mascot_id = 'mascot_classic';
        } else if (slot === 'frame') {
          unsetFields.active_frame_id = true;
        } else if (slot === 'title') {
          unsetFields.active_title_id = true;
        }
      } else {
        const item = findShopItem(itemId);
        if (!item || item.slot !== slot) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            `Item "${itemId}" is not valid for slot "${slot}"`
          );
        }
        if (!profileDto.unlocked_item_ids.includes(itemId)) {
          throw new VeriWasteError(
            'VW_FORBIDDEN',
            `Cosmetic "${item.name}" is locked. Unlock it in SmartBin Shop first.`
          );
        }
        if (slot === 'skin') setFields.active_skin_id = itemId;
        if (slot === 'mascot') setFields.active_mascot_id = itemId;
        if (slot === 'frame') setFields.active_frame_id = itemId;
        if (slot === 'title') setFields.active_title_id = itemId;
      }

      const updatedRow = await conditionalUpdateVersioned(
        srv.entities.GamificationProfile,
        profileRow.id,
        expectedVersion,
        setFields,
        Object.keys(unsetFields).length > 0 ? unsetFields : undefined
      );

      return toJson({
        slot,
        item_id: itemId,
        profile: mapGamificationProfileDto(updatedRow),
      });
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
