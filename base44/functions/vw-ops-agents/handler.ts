import { VeriWasteError } from '../../shared/contracts/index.ts';
import {
  computeSiteBinHealthAndRoi,
  mapGamificationProfileDto,
} from '../../shared/domain/gamification.ts';
import {
  filterAllByQuery,
  handleFunctionError,
  hasSiteAccess,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toDtoId,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function unwrapLlmText(val: unknown, depth = 0): string | null {
  if (depth > 4 || val == null) return null;
  if (typeof val === 'string') {
    const clean = val.trim();
    return clean.length > 0 ? clean : null;
  }
  if (typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (Array.isArray(rec.choices) && rec.choices.length > 0) {
      const first = rec.choices[0] as Record<string, unknown> | undefined;
      const msgContent =
        first && typeof first.message === 'object' && first.message
          ? (first.message as Record<string, unknown>).content
          : first?.text;
      const fromChoice = unwrapLlmText(msgContent, depth + 1);
      if (fromChoice) return fromChoice;
    }
    for (const k of ['response', 'output', 'text', 'content', 'answer', 'message', 'data']) {
      if (k in rec) {
        const found = unwrapLlmText(rec[k], depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

const ALLOWED_TTS_VOICES = new Set(['nova', 'coral', 'alloy', 'sage', 'marin', 'cedar']);

function stripAssistantSpeechText(raw: string): string {
  return raw
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, 'record')
    .replace(/[«»`*_#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

function isSanFranciscoSite(site: Record<string, unknown>): boolean {
  const city = String(site.city ?? '').trim().toLowerCase();
  const state = String(site.state ?? '').trim().toLowerCase();
  return city === 'san francisco' && (state === 'ca' || state === 'california');
}

function formatBinsList(binsConfig: unknown): string {
  if (!Array.isArray(binsConfig) || binsConfig.length === 0) return 'none configured';
  return binsConfig
    .slice(0, 8)
    .map((b) => {
      if (!b || typeof b !== 'object') return '';
      const rec = b as Record<string, unknown>;
      const id = String(rec.bin_id ?? 'BIN');
      const stream = String(rec.stream ?? 'unknown');
      return `${id} (${stream})`;
    })
    .filter(Boolean)
    .join(', ');
}

const ALLOWED_VISION_MATERIAL_CODES = new Set([
  'GLASS_BOTTLE_CLEAN',
  'PLASTIC_RIGID_RECYCLING',
  'CARDBOARD_CLEAN',
  'COMPOST_FOOD_SCRAPS',
  'PAPER_MIXED_CLEAN',
  'METAL_ALUMINUM_STEEL',
  'CONTAM_GLASS_IN_COMPOST',
  'PLASTIC_FILM_TANGLE',
  'EWASTE_BATTERY',
  'HAZMAT_LIQUID_SOLVENT',
  'TRASH_RESIDUAL',
  'UNSORTED_MIXED',
]);

const ALLOWED_VISIBLE_STREAMS = new Set(['recycling', 'compost', 'trash', 'mixed', 'none', 'unclear']);
const ALLOWED_RECOMMENDED_BINS = new Set(['recycling', 'compost', 'trash', 'abstain']);
const ALLOWED_FILL_BANDS = new Set(['0_25', '25_50', '50_75', '75_100', 'overflow']);
const ALLOWED_QUALITY_STATUSES = new Set(['ok', 'blurry', 'dark', 'occluded', 'unreadable']);

function parseJsonObjectFromText(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const candidates = [trimmed];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next candidate
    }
  }
  return {};
}

function findMatchedBinId(binsConfig: unknown, targetStream: string): string | null {
  if (!Array.isArray(binsConfig) || !targetStream) return null;
  for (const b of binsConfig) {
    if (!b || typeof b !== 'object') continue;
    const rec = b as Record<string, unknown>;
    if (String(rec.stream ?? '').trim().toLowerCase() === targetStream) {
      const id = String(rec.bin_id ?? '').trim();
      if (id) return id;
    }
  }
  return null;
}

const KNOWN_SITE_COORDS: Record<string, { lat: number; lng: number }> = {
  '10000000-0000-4000-8000-000000000201': { lat: 37.7897, lng: -122.3942 },
  '10000000-0000-4000-8000-000000000202': { lat: 37.7606, lng: -122.4216 },
  '10000000-0000-4000-8000-000000000203': { lat: 37.8037, lng: -122.2719 },
};

function getSiteCoords(site: Record<string, unknown>): { lat: number; lng: number } | null {
  const lat = typeof site.latitude === 'number' ? site.latitude : Number(site.latitude);
  const lng = typeof site.longitude === 'number' ? site.longitude : Number(site.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return { lat, lng };
  }
  const id = toDtoId(site);
  if (id && KNOWN_SITE_COORDS[id]) {
    return KNOWN_SITE_COORDS[id]!;
  }
  const city = String(site.city ?? '').trim().toLowerCase();
  if (city === 'san francisco') return { lat: 37.7749, lng: -122.4194 };
  if (city === 'oakland') return { lat: 37.8044, lng: -122.2712 };
  return null;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isInsideSfBoundingBox(lat: number, lon: number): boolean {
  return lat >= 37.703 && lat <= 37.812 && lon >= -122.515 && lon <= -122.355;
}

function isInsideOaklandBoundingBox(lat: number, lon: number): boolean {
  return lat >= 37.73 && lat <= 37.88 && lon >= -122.34 && lon <= -122.12;
}

async function reverseGeocodeCoords(
  lat: number,
  lon: number
): Promise<{ city: string; state: string; country: string }> {
  let fallback = { city: 'Unknown City', state: '', country: 'US' };
  if (isInsideSfBoundingBox(lat, lon)) {
    fallback = { city: 'San Francisco', state: 'CA', country: 'US' };
  } else if (isInsideOaklandBoundingBox(lat, lon)) {
    fallback = { city: 'Oakland', state: 'CA', country: 'US' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(lat)
    )}&lon=${encodeURIComponent(String(lon))}&zoom=14`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'SmartBin/1.0 (ITCHATHON)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      address?: {
        city?: string;
        town?: string;
        village?: string;
        municipality?: string;
        county?: string;
        state?: string;
        'ISO3166-2-lvl4'?: string;
        country_code?: string;
      };
    };
    const addr = data?.address;
    if (!addr) return fallback;
    const rawCity =
      addr.city || addr.town || addr.village || addr.municipality || addr.county || fallback.city;
    const isoLvl = typeof addr['ISO3166-2-lvl4'] === 'string' ? addr['ISO3166-2-lvl4'] : '';
    const stateShort = isoLvl.includes('-') ? isoLvl.split('-')[1] ?? '' : '';
    const rawState = stateShort || addr.state || fallback.state;
    const rawCountry = String(addr.country_code ?? fallback.country).toUpperCase();
    return {
      city: String(rawCity).trim() || fallback.city,
      state: String(rawState).trim() || fallback.state,
      country: rawCountry || fallback.country,
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

function parseDetectedLocationInput(raw: unknown): {
  city: string;
  state: string;
  is_san_francisco: boolean;
  source: string;
} | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const city = typeof r.city === 'string' ? r.city.trim().slice(0, 80) : '';
  const state = typeof r.state === 'string' ? r.state.trim().slice(0, 40) : '';
  const source = typeof r.source === 'string' ? r.source.trim().slice(0, 20) : 'gps';
  if (!city) return null;
  const isSf =
    typeof r.is_san_francisco === 'boolean'
      ? r.is_san_francisco
      : city.toLowerCase() === 'san francisco' && /^(ca|california)$/i.test(state);
  return { city, state, is_san_francisco: isSf, source };
}

function formatVisionContextBlock(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const item = typeof v.detected_item === 'string' ? v.detected_item.trim().slice(0, 100) : '';
  const visible = typeof v.visible_bin_stream === 'string' ? v.visible_bin_stream.trim().slice(0, 30) : 'unclear';
  const recBin = typeof v.recommended_bin === 'string' ? v.recommended_bin.trim().slice(0, 30) : 'abstain';
  const binId = typeof v.matched_bin_id === 'string' ? v.matched_bin_id.trim().slice(0, 40) : '';
  const fill = typeof v.fill_band === 'string' ? v.fill_band.trim().slice(0, 16) : '';
  const action = typeof v.action_instruction === 'string' ? v.action_instruction.trim().slice(0, 140) : '';
  const codes = Array.isArray(v.material_codes)
    ? v.material_codes.map((c) => String(c ?? '').trim()).filter(Boolean).slice(0, 3).join(', ')
    : '';
  const abstained = Boolean(v.abstained);
  const wrongBin = Boolean(v.is_wrong_bin);
  if (!item && !action) return null;
  return [
    'LIVE CAMERA VISION SNAPSHOT:',
    `item=${item || 'unknown'} | visible_bin=${visible}${binId ? ` (${binId})` : ''} | rec=${recBin}${wrongBin ? ' [WRONG BIN]' : ''}${abstained ? ' [ABSTAINED]' : ''}${fill ? ` | fill=${fill}` : ''}${codes ? ` | codes=${codes}` : ''}`,
    action ? `action=${action}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export async function handleOpsAgentsRequest(
  req: Request,
  base44: Base44ClientLike
): Promise<Response> {
  let traceId: string | undefined;
  try {
    const session = await resolveAuthenticatedSession(base44);
    const parsedReq = await parseRequestPayload(req);
    traceId = parsedReq.traceId;
    const action = parsedReq.action;
    const body = parsedReq.body;
    const srv = base44.asServiceRole;

    if (action === 'ask_assistant_llm') {
      const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!rawPrompt) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'prompt is required');
      }
      const prompt = rawPrompt.slice(0, 12000);
      const invokeLlm = srv.integrations?.Core?.InvokeLLM;

      if (invokeLlm) {
        for (const modelChoice of ['gemini_3_8_flash', undefined] as const) {
          try {
            const payload = modelChoice ? { prompt, model: modelChoice } : { prompt };
            const res = await invokeLlm(payload);
            const text = unwrapLlmText(res);
            if (text) {
              return toJson({
                text,
                model: modelChoice ?? 'default',
                source: 'base44_backend_llm',
              });
            }
          } catch {
            // Try next fallback below
          }
        }
      }

      if (srv.aiGateway?.connection) {
        try {
          const conn = srv.aiGateway.connection();
          const gwRes = await fetch(`${conn.baseURL}/chat/completions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${conn.token}`,
              'Content-Type': 'application/json',
              ...conn.headers,
            },
            body: JSON.stringify({
              model: 'automatic',
              messages: [{ role: 'user', content: prompt }],
            }),
          });
          if (gwRes.ok) {
            const gwJson = (await gwRes.json()) as unknown;
            const text = unwrapLlmText(gwJson);
            if (text) {
              return toJson({
                text,
                model: 'automatic',
                source: 'base44_ai_gateway',
              });
            }
          }
        } catch {
          // Fall through to unavailable response
        }
      }

      return toJson({ text: null, model: null, error: 'LLM_UNAVAILABLE' }, 502);
    }

    if (action === 'ask_assistant_tts') {
      const rawText = typeof body.text === 'string' ? body.text.trim() : '';
      const cleanText = stripAssistantSpeechText(rawText);
      if (!cleanText) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'text is required');
      }

      const locale = body.locale === 'es' ? 'es' : 'en';
      const requestedVoice = typeof body.voice === 'string' ? body.voice.trim() : 'nova';
      const voice = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : 'nova';

      if (!srv.aiGateway?.connection) {
        return toJson(
          { error: { code: 'VW_TTS_UNAVAILABLE', message: 'AI Gateway is unavailable.' } },
          502
        );
      }

      const conn = srv.aiGateway.connection();
      const instructions =
        locale === 'en'
          ? 'Speak in natural, warm, clear conversational English like a live voice assistant.'
          : 'Habla en español natural, cálido, claro y conversacional como un asistente en vivo.';

      const speechRes = await fetch(`${conn.baseURL}/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${conn.token}`,
          'Content-Type': 'application/json',
          ...conn.headers,
        },
        body: JSON.stringify({
          model: 'gpt_4o_mini_tts',
          input: cleanText,
          voice,
          response_format: 'mp3',
          language: locale,
          instructions,
        }),
      });

      if (!speechRes.ok) {
        const errDetail = (await speechRes.text().catch(() => '')).slice(0, 300);
        return toJson(
          {
            error: {
              code: 'VW_TTS_UNAVAILABLE',
              message: `Speech synthesis failed (${speechRes.status}): ${errDetail}`,
            },
          },
          502
        );
      }

      const bytes = new Uint8Array(await speechRes.arrayBuffer());
      if (bytes.byteLength === 0) {
        return toJson(
          { error: { code: 'VW_TTS_UNAVAILABLE', message: 'Empty audio buffer from gateway.' } },
          502
        );
      }

      return toJson({
        audio_base64: bytesToBase64(bytes),
        mime_type: 'audio/mpeg',
        model: 'gpt_4o_mini_tts',
        voice,
      });
    }

    if (action === 'resolve_location_context') {
      const lat = typeof body.latitude === 'number' ? body.latitude : Number(body.latitude);
      const lon = typeof body.longitude === 'number' ? body.longitude : Number(body.longitude);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'Valid numeric latitude and longitude are required');
      }

      const rawSites = srv.entities.Site
        ? await filterAllByQuery(srv.entities.Site as never, { org_id: session.org_id }, 'name', 100).catch(
            () => [] as Array<Record<string, unknown> & { id: string }>
          )
        : [];
      const accessibleSites = rawSites.filter((s) =>
        hasSiteAccess(session.role, session.site_ids, toDtoId(s))
      );

      let nearestSite: (Record<string, unknown> & { id: string }) | null = null;
      let nearestDistKm: number | null = null;
      for (const s of accessibleSites) {
        const coords = getSiteCoords(s);
        if (!coords) continue;
        const d = haversineKm(lat, lon, coords.lat, coords.lng);
        if (nearestDistKm === null || d < nearestDistKm) {
          nearestDistKm = d;
          nearestSite = s;
        }
      }

      const geo = await reverseGeocodeCoords(lat, lon);
      let city = geo.city;
      let state = geo.state;
      const country = geo.country;
      const autoMatchedSite = Boolean(nearestSite && nearestDistKm !== null && nearestDistKm <= 25);

      if (autoMatchedSite && nearestSite && (city === 'Unknown City' || !city)) {
        city = String(nearestSite.city ?? city);
        state = String(nearestSite.state ?? state);
      }

      const isSanFrancisco = autoMatchedSite && nearestSite
        ? isSanFranciscoSite(nearestSite) || isInsideSfBoundingBox(lat, lon)
        : (city.toLowerCase() === 'san francisco' && /^(ca|california)$/i.test(state)) ||
          isInsideSfBoundingBox(lat, lon);

      const cityStateLabel = state ? `${city}, ${state}` : city;
      const jurisdictionLabel = isSanFrancisco
        ? 'San Francisco, CA · SF Rules Active'
        : `${cityStateLabel} · Outside SF (Unverified)`;

      return toJson({
        source: 'gps',
        latitude: lat,
        longitude: lon,
        city,
        state,
        country,
        is_san_francisco: isSanFrancisco,
        nearest_site_id: nearestSite ? toDtoId(nearestSite) : null,
        nearest_site_name: nearestSite ? String(nearestSite.name ?? 'Site') : null,
        distance_km: nearestDistKm !== null ? Number(nearestDistKm.toFixed(2)) : null,
        auto_matched_site: autoMatchedSite,
        jurisdiction_label: jurisdictionLabel,
        detected_at: new Date().toISOString(),
      });
    }

    if (action === 'analyze_camera_frame') {
      const rawImage = typeof body.image_base64 === 'string' ? body.image_base64.trim() : '';
      const siteId = typeof body.site_id === 'string' ? body.site_id.trim() : '';
      const rawMime = typeof body.mime_type === 'string' ? body.mime_type.trim().toLowerCase() : 'image/jpeg';
      const mimeType =
        rawMime === 'image/png' || rawMime === 'image/webp' || rawMime === 'image/jpeg'
          ? rawMime
          : 'image/jpeg';
      const cleanBase64 = rawImage.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
      if (!cleanBase64) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'image_base64 is required');
      }
      if (cleanBase64.length > 5_500_000) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'image_base64 exceeds max size limit');
      }
      if (!siteId) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'site_id is required');
      }

      const rawSites = srv.entities.Site
        ? await filterAllByQuery(srv.entities.Site as never, { org_id: session.org_id }, 'name', 100).catch(
            () => [] as Array<Record<string, unknown> & { id: string }>
          )
        : [];
      const site = rawSites.find((s) => toDtoId(s) === siteId);
      if (!site) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site ${siteId} was not found`);
      }
      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', 'You do not have access to this site');
      }

      if (!srv.aiGateway?.connection) {
        return toJson(
          { error: { code: 'VW_VISION_UNAVAILABLE', message: 'AI Gateway is unavailable.' } },
          502
        );
      }

      const detectedLoc = parseDetectedLocationInput(body.detected_location);
      const sfActive = detectedLoc ? detectedLoc.is_san_francisco : isSanFranciscoSite(site);
      const siteName = String(site.name ?? siteId);
      const effectiveLocationLabel = detectedLoc
        ? `${detectedLoc.city}${detectedLoc.state ? `, ${detectedLoc.state}` : ''} (GPS)`
        : `${String(site.city ?? 'Unknown')}, ${String(site.state ?? '')}`;
      const binsSummary = formatBinsList(site.bins_config);
      const visionPrompt = [
        'Inspect this waste sorting / bin camera frame and return STRICT JSON ONLY.',
        `Active area: ${siteName} — User location: ${effectiveLocationLabel}. Configured site bins: ${binsSummary}.`,
        'Return this exact JSON object schema:',
        '{',
        '  "detected_item": string (short name of waste item or contents seen; "unclear" if unreadable),',
        '  "matched_sf_rule_id": "empty_glass_bottle" | "greasy_pizza_box" | "clean_cardboard" | "aluminum_can" | "food_scraps" | "lined_coffee_cup" | "dirty_plastic_film" | null,',
        '  "visible_bin_stream": "recycling" | "compost" | "trash" | "mixed" | "none" | "unclear",',
        '  "recommended_bin": "recycling" | "compost" | "trash" | "abstain",',
        '  "fill_band": "0_25" | "25_50" | "50_75" | "75_100" | "overflow",',
        '  "quality_status": "ok" | "blurry" | "dark" | "occluded" | "unreadable",',
        '  "material_codes": string[] (1 to 2 codes from: GLASS_BOTTLE_CLEAN, PLASTIC_RIGID_RECYCLING, CARDBOARD_CLEAN, COMPOST_FOOD_SCRAPS, PAPER_MIXED_CLEAN, METAL_ALUMINUM_STEEL, CONTAM_GLASS_IN_COMPOST, PLASTIC_FILM_TANGLE, EWASTE_BATTERY, HAZMAT_LIQUID_SOLVENT, TRASH_RESIDUAL, UNSORTED_MIXED),',
        '  "confidence": number (0.0 to 1.0),',
        '  "headline": string (concise <= 12 words),',
        '  "action_instruction": string (1 crisp sentence telling user what bin to use or move to),',
        '  "spoken_feedback": string (1 crisp spoken sentence in English)',
        '}',
        sfActive
          ? 'San Francisco rules: empty glass bottles/jars -> recycling (NEVER compost; if in compost/green bin use material_code CONTAM_GLASS_IN_COMPOST). Greasy/soiled pizza boxes & food scraps/coffee grounds -> compost (green). Clean flattened cardboard, aluminum cans & rigid plastic bottles -> recycling (blue). Standard plastic-lined paper coffee cups & loose/dirty plastic bags/film -> trash (black, never loose in blue). Non-item / unreadable -> "abstain".'
          : 'Site is OUTSIDE San Francisco: still describe detected_item, visible_bin_stream, fill_band, quality_status, and material_codes, but ALWAYS set recommended_bin="abstain" because municipal rules are unverified outside SF.',
      ].join('\n');

      const conn = srv.aiGateway.connection();
      const gwRes = await fetch(`${conn.baseURL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${conn.token}`,
          'Content-Type': 'application/json',
          ...conn.headers,
        },
        body: JSON.stringify({
          model: 'automatic',
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: visionPrompt },
                { type: 'image_url', image_url: { url: `data:${mimeType};base64,${cleanBase64}` } },
              ],
            },
          ],
        }),
      });

      if (!gwRes.ok) {
        const errText = (await gwRes.text().catch(() => '')).slice(0, 300);
        return toJson(
          {
            error: {
              code: 'VW_VISION_UNAVAILABLE',
              message: `AI Vision failed (${gwRes.status}): ${errText}`,
            },
          },
          502
        );
      }

      const gwJson = (await gwRes.json()) as Record<string, unknown>;
      const modelUsed = typeof gwJson.model === 'string' && gwJson.model ? gwJson.model : 'automatic';
      const rawContent = unwrapLlmText(gwJson) ?? '{}';
      const parsed = parseJsonObjectFromText(rawContent);

      const detectedItem =
        typeof parsed.detected_item === 'string' && parsed.detected_item.trim()
          ? parsed.detected_item.trim().slice(0, 120)
          : 'Unclear item';
      const rawRule = parsed.matched_sf_rule_id;
      const ALLOWED_SF_RULE_IDS = new Set([
        'empty_glass_bottle',
        'greasy_pizza_box',
        'clean_cardboard',
        'aluminum_can',
        'food_scraps',
        'lined_coffee_cup',
        'dirty_plastic_film',
      ]);
      const matchedSfRuleId =
        typeof rawRule === 'string' && ALLOWED_SF_RULE_IDS.has(rawRule)
          ? (rawRule as
              | 'empty_glass_bottle'
              | 'greasy_pizza_box'
              | 'clean_cardboard'
              | 'aluminum_can'
              | 'food_scraps'
              | 'lined_coffee_cup'
              | 'dirty_plastic_film')
          : null;

      const rawVisible = String(parsed.visible_bin_stream ?? 'unclear').trim().toLowerCase();
      const visibleBinStream = (ALLOWED_VISIBLE_STREAMS.has(rawVisible) ? rawVisible : 'unclear') as
        | 'recycling'
        | 'compost'
        | 'trash'
        | 'mixed'
        | 'none'
        | 'unclear';

      const rawFill = String(parsed.fill_band ?? '25_50').trim().toLowerCase();
      const fillBand = (ALLOWED_FILL_BANDS.has(rawFill) ? rawFill : '25_50') as
        | '0_25'
        | '25_50'
        | '50_75'
        | '75_100'
        | 'overflow';

      const rawQuality = String(parsed.quality_status ?? 'ok').trim().toLowerCase();
      const normalizedQuality = rawQuality === 'obstructed' ? 'occluded' : rawQuality;
      const qualityStatus = (ALLOWED_QUALITY_STATUSES.has(normalizedQuality) ? normalizedQuality : 'ok') as
        | 'ok'
        | 'blurry'
        | 'dark'
        | 'occluded'
        | 'unreadable';

      const rawRec = String(parsed.recommended_bin ?? 'abstain').trim().toLowerCase();
      let recommendedBin = (ALLOWED_RECOMMENDED_BINS.has(rawRec) ? rawRec : 'abstain') as
        | 'recycling'
        | 'compost'
        | 'trash'
        | 'abstain';

      const rawConf = typeof parsed.confidence === 'number' ? parsed.confidence : 0.7;
      const confidence = Math.max(0, Math.min(1, Number.isFinite(rawConf) ? rawConf : 0.7));

      let materialCodes = Array.isArray(parsed.material_codes)
        ? parsed.material_codes
            .map((c) => String(c ?? '').trim().toUpperCase())
            .filter((c) => ALLOWED_VISION_MATERIAL_CODES.has(c))
            .slice(0, 3)
        : [];
      if (materialCodes.length === 0) {
        materialCodes = ['UNSORTED_MIXED'];
      }

      let isWrongBin = false;
      let abstained = false;
      let abstainReason: string | null = null;
      let sourceUrl: string | null = null;
      let sourceLabel: string | null = null;
      let headline =
        typeof parsed.headline === 'string' && parsed.headline.trim()
          ? parsed.headline.trim().slice(0, 140)
          : `${detectedItem}`;
      let actionInstruction =
        typeof parsed.action_instruction === 'string' && parsed.action_instruction.trim()
          ? parsed.action_instruction.trim().slice(0, 260)
          : 'Confirm the detected bin and labels below to save evidence.';
      let spokenFeedback =
        typeof parsed.spoken_feedback === 'string' && parsed.spoken_feedback.trim()
          ? parsed.spoken_feedback.trim().slice(0, 240)
          : actionInstruction;

      const unclearItem = /^(none|unknown|unclear|unreadable)$/i.test(detectedItem);

      if (!sfActive) {
        recommendedBin = 'abstain';
        abstained = true;
        isWrongBin = false;
        sourceUrl = null;
        sourceLabel = null;
        abstainReason = `Municipal sorting rules are verified only for San Francisco, CA sites (${effectiveLocationLabel} is outside SF).`;
        headline = `Unverified city · SmartBin abstains (${detectedItem})`;
        actionInstruction = abstainReason;
        spokenFeedback = `SmartBin abstains on municipal rules outside San Francisco. Your detected location ${effectiveLocationLabel} is outside San Francisco.`;
      } else if (qualityStatus !== 'ok' || unclearItem) {
        recommendedBin = 'abstain';
        abstained = true;
        isWrongBin = false;
        abstainReason = 'Item or bin could not be identified clearly from this frame; move closer or adjust lighting.';
        headline = 'Unclear frame — cannot confirm item';
        actionInstruction = abstainReason;
        spokenFeedback = 'The camera frame is unclear. Point closer at the item and container to scan again.';
      } else if (matchedSfRuleId === 'empty_glass_bottle') {
        recommendedBin = 'recycling';
        sourceUrl = 'https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty';
        sourceLabel = 'SF Environment · Glass bottles (empty)';
        isWrongBin = visibleBinStream === 'compost' || visibleBinStream === 'trash';
        if (visibleBinStream === 'compost') {
          materialCodes = ['CONTAM_GLASS_IN_COMPOST'];
          headline = 'Empty glass bottle in Compost -> Move to Blue Recycling';
          actionInstruction =
            'Move this empty glass bottle out of green compost into the blue recycling bin (contamination flagged).';
          spokenFeedback =
            'Stop — empty glass bottles go in the blue recycling bin in San Francisco, not compost.';
        } else {
          materialCodes = ['GLASS_BOTTLE_CLEAN'];
          headline = 'Empty glass bottle -> Blue Recycling bin';
          actionInstruction = 'Place empty glass bottles and jars in the blue recycling bin.';
          spokenFeedback = 'Empty glass bottles belong in the blue recycling bin in San Francisco.';
        }
      } else if (matchedSfRuleId === 'greasy_pizza_box') {
        recommendedBin = 'compost';
        sourceUrl = 'https://www.sfenvironment.org/sfrecycles/item/greasy-pizza-boxes';
        sourceLabel = 'SF Environment · Greasy pizza boxes';
        isWrongBin = visibleBinStream === 'recycling' || visibleBinStream === 'trash';
        materialCodes = ['COMPOST_FOOD_SCRAPS'];
        headline =
          isWrongBin
            ? `Greasy pizza box in ${visibleBinStream} -> Move to Green Compost`
            : 'Greasy pizza box -> Green Compost bin';
        actionInstruction =
          'Food-soiled or greasy pizza boxes go in the green compost bin in San Francisco.';
        spokenFeedback = 'Greasy pizza boxes go in the green compost bin in San Francisco.';
      } else if (matchedSfRuleId === 'clean_cardboard') {
        recommendedBin = 'recycling';
        sourceUrl = 'https://www.sfenvironment.org/sfrecycles';
        sourceLabel = 'SF Environment · Clean Cardboard';
        isWrongBin = visibleBinStream === 'compost' || visibleBinStream === 'trash';
        materialCodes = ['CARDBOARD_CLEAN'];
        headline = isWrongBin
          ? `Clean cardboard in ${visibleBinStream} -> Move to Blue Recycling`
          : 'Clean cardboard -> Blue Recycling bin';
        actionInstruction =
          'Flatten clean, dry cardboard and place it in the blue recycling bin.';
        spokenFeedback = 'Clean dry cardboard belongs in the blue recycling bin in San Francisco.';
      } else if (matchedSfRuleId === 'aluminum_can') {
        recommendedBin = 'recycling';
        sourceUrl = 'https://www.sfenvironment.org/sfrecycles';
        sourceLabel = 'SF Environment · Aluminum Cans';
        isWrongBin = visibleBinStream === 'compost' || visibleBinStream === 'trash';
        materialCodes = ['METAL_ALUMINUM_STEEL'];
        headline = isWrongBin
          ? `Aluminum can in ${visibleBinStream} -> Move to Blue Recycling`
          : 'Empty aluminum can -> Blue Recycling bin';
        actionInstruction = 'Place empty aluminum cans in the blue recycling bin.';
        spokenFeedback = 'Empty aluminum cans belong in the blue recycling bin in San Francisco.';
      } else if (matchedSfRuleId === 'food_scraps') {
        recommendedBin = 'compost';
        sourceUrl = 'https://www.sfenvironment.org/sfrecycles';
        sourceLabel = 'SF Environment · Food Scraps & Organics';
        isWrongBin = visibleBinStream === 'recycling' || visibleBinStream === 'trash';
        materialCodes = ['COMPOST_FOOD_SCRAPS'];
        headline = isWrongBin
          ? `Food scraps in ${visibleBinStream} -> Move to Green Compost`
          : 'Food scraps -> Green Compost bin';
        actionInstruction = 'Place food scraps and coffee grounds in the green compost bin.';
        spokenFeedback = 'Food scraps and coffee grounds go in the green compost bin in San Francisco.';
      } else if (matchedSfRuleId === 'lined_coffee_cup') {
        recommendedBin = 'trash';
        sourceUrl = 'https://www.sfenvironment.org/sfrecycles';
        sourceLabel = 'SF Environment · Paper Coffee Cups';
        isWrongBin = visibleBinStream === 'recycling' || visibleBinStream === 'compost';
        materialCodes = ['TRASH_RESIDUAL'];
        headline = isWrongBin
          ? `Lined coffee cup in ${visibleBinStream} -> Move to Black Trash`
          : 'Plastic-lined coffee cup -> Black Trash bin';
        actionInstruction =
          'Standard plastic-lined paper coffee cups go in the black landfill trash bin (only BPI-compostable cups go in compost).';
        spokenFeedback =
          'Plastic-lined paper coffee cups belong in the black landfill trash bin in San Francisco.';
      } else if (matchedSfRuleId === 'dirty_plastic_film') {
        recommendedBin = 'trash';
        sourceUrl = 'https://www.sfenvironment.org/sfrecycles';
        sourceLabel = 'SF Environment · Plastic Bags & Film';
        isWrongBin = visibleBinStream === 'recycling' || visibleBinStream === 'compost';
        materialCodes = ['PLASTIC_FILM_TANGLE'];
        headline = isWrongBin
          ? `Loose plastic bag/film in ${visibleBinStream} -> Move to Black Trash`
          : 'Loose plastic bag / film -> Black Trash bin';
        actionInstruction =
          'Never put loose plastic bags in blue recycling — they jam Recology sorters. Place soiled film in black trash.';
        spokenFeedback =
          'Never put loose plastic bags in blue recycling in San Francisco; place soiled plastic film in black trash.';
      } else if (recommendedBin === 'abstain') {
        abstained = true;
        abstainReason = 'Item does not match a clear verified San Francisco bin stream.';
      } else {
        sourceUrl = 'https://www.sfenvironment.org/sfrecycles';
        sourceLabel = 'SF Environment · SF Recycles';
        isWrongBin =
          visibleBinStream !== 'none' &&
          visibleBinStream !== 'unclear' &&
          visibleBinStream !== 'mixed' &&
          visibleBinStream !== recommendedBin;
      }

      // Escalate spoken feedback dramatically for wrong-bin fine risks, and celebrate green-light matches
      if (!abstained && sfActive && isWrongBin && recommendedBin !== 'abstain') {
        const limitPct =
          visibleBinStream === 'compost'
            ? '5%'
            : visibleBinStream === 'trash'
              ? '25%'
              : '10%';
        spokenFeedback = `STOP! Careful — putting ${detectedItem} in ${visibleBinStream} can hit you with up to $1,000 a day or $30,000 a month in San Francisco contamination fines! Crossing ${limitPct} triggers 24 months of mandatory oversight. Move it to the ${recommendedBin} bin right now!`;
        actionInstruction = `FINE ALERT (up to $1,000/day · $30,000/mo SF penalty · >${limitPct} audit limit): Move ${detectedItem} out of ${visibleBinStream} into ${recommendedBin} right now.`;
      } else if (
        !abstained &&
        sfActive &&
        !isWrongBin &&
        recommendedBin !== 'abstain' &&
        visibleBinStream === recommendedBin
      ) {
        spokenFeedback = `Green light! Great job — ${detectedItem} goes right in the ${recommendedBin} bin. Zero fine risk!`;
      }

      // If visible contamination is inside an active bin, attach to that physical bin so supervisor review tracks it;
      // otherwise pick the configured bin matching the recommended destination.
      const matchedBinId =
        (isWrongBin && visibleBinStream !== 'none' && visibleBinStream !== 'unclear'
          ? findMatchedBinId(site.bins_config, visibleBinStream)
          : null) ??
        (recommendedBin !== 'abstain' ? findMatchedBinId(site.bins_config, recommendedBin) : null) ??
        findMatchedBinId(site.bins_config, visibleBinStream);

      return toJson({
        detected_item: detectedItem,
        matched_sf_rule_id: matchedSfRuleId,
        visible_bin_stream: visibleBinStream,
        recommended_bin: recommendedBin,
        matched_bin_id: matchedBinId,
        is_wrong_bin: isWrongBin,
        confidence,
        fill_band: fillBand,
        quality_status: qualityStatus,
        material_codes: materialCodes,
        headline,
        action_instruction: actionInstruction,
        spoken_feedback: spokenFeedback,
        source_url: sourceUrl,
        source_label: sourceLabel,
        abstained,
        abstain_reason: abstainReason,
        model: modelUsed,
        analyzed_at: new Date().toISOString(),
      });
    }

    if (action === 'create_live_voice_session') {
      const sdp = typeof body.sdp === 'string' ? body.sdp : '';
      if (!sdp.trim()) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'sdp is required');
      }
      if (!srv.voice?.createSession) {
        return toJson({ ok: false, error: 'VOICE_MODULE_UNAVAILABLE' }, 501);
      }

      const denoGlobal = (
        globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }
      ).Deno;
      const appId = denoGlobal?.env?.get('BASE44_APP_ID') ?? '6b1481aa4d8b5efc5e182162';
      const probeOnly = body.probe_only === true;

      const safeFilter = (
        store:
          | {
              filter: (
                q: Record<string, unknown>,
                s?: string,
                l?: number,
                k?: number
              ) => Promise<Array<Record<string, unknown> & { id: string }>>;
            }
          | undefined,
        query: Record<string, unknown>,
        sort = '-created_at',
        limit = 30
      ): Promise<Array<Record<string, unknown> & { id: string }>> =>
        store ? filterAllByQuery(store as never, query, sort, limit).catch(() => []) : Promise.resolve([]);

      const [rawSites, rawEvidence, rawCorrectiveActions, rawProfiles] = await Promise.all([
        safeFilter(srv.entities.Site, { org_id: session.org_id }, 'name', 100),
        safeFilter(srv.entities.BinPhotoEvidence, { org_id: session.org_id }, '-created_at', 20),
        safeFilter(srv.entities.CorrectiveAction, { org_id: session.org_id }, '-created_at', 20),
        safeFilter(
          srv.entities.GamificationProfile,
          { org_id: session.org_id, user_id: session.user_id },
          undefined,
          1
        ),
      ]);

      const accessibleSites = rawSites.filter((s) =>
        hasSiteAccess(session.role, session.site_ids, toDtoId(s))
      );
      const siteNameById = new Map<string, string>();
      for (const s of accessibleSites) {
        siteNameById.set(toDtoId(s), String(s.name ?? toDtoId(s).slice(0, 8)));
      }
      const labelSite = (id: unknown) => {
        const sid = String(id ?? '');
        return siteNameById.get(sid) ?? (sid ? sid.slice(0, 8) : 'Unknown site');
      };

      const requestedSiteId =
        typeof body.selected_site_id === 'string' && body.selected_site_id.trim()
          ? body.selected_site_id.trim()
          : null;
      const activeSite =
        (requestedSiteId
          ? accessibleSites.find((s) => toDtoId(s) === requestedSiteId)
          : null) ??
        accessibleSites[0] ??
        null;

      const orderedSites = activeSite
        ? [activeSite, ...accessibleSites.filter((s) => toDtoId(s) !== toDtoId(activeSite))]
        : accessibleSites;
      const sitesSection =
        orderedSites.length > 0
          ? orderedSites
              .slice(0, 5)
              .map((s) => {
                const sid = toDtoId(s);
                const activeTag = activeSite && toDtoId(activeSite) === sid ? ' [ACTIVE]' : '';
                const sfTag = isSanFranciscoSite(s)
                  ? 'SF, CA [SF Rules ON]'
                  : `${String(s.city ?? 'Unknown')}, ${String(s.state ?? '')} [Abstain]`;
                return `${String(s.name ?? 'Site')}${activeTag} (${sfTag}; bins: ${formatBinsList(
                  s.bins_config
                )})`;
              })
              .join('; ')
          : 'No accessible sites.';

      const accessibleEvidence = rawEvidence
        .filter((ev) => hasSiteAccess(session.role, session.site_ids, String(ev.site_id ?? '')))
        .slice(0, 8);
      const evidenceSection =
        accessibleEvidence.length > 0
          ? accessibleEvidence
              .map((ev) => {
                const labels = Array.isArray(ev.confirmed_labels)
                  ? ev.confirmed_labels
                      .map((l) =>
                        l && typeof l === 'object'
                          ? String((l as Record<string, unknown>).material_code ?? '')
                          : ''
                      )
                      .filter(Boolean)
                      .join(',')
                  : '';
                return `${labelSite(ev.site_id)} ${String(ev.bin_id ?? 'BIN')} (${String(
                  ev.stream ?? 'unknown'
                )}, phase=${String(ev.phase ?? 'pre_pickup')}, status=${String(
                  ev.confirmation_status ?? 'proposed'
                )}${labels ? `, labels=${labels}` : ''})`;
              })
              .join('; ')
          : 'No bin photo observations recorded yet.';

      const accessibleActions = rawCorrectiveActions
        .filter((ca) => hasSiteAccess(session.role, session.site_ids, String(ca.site_id ?? '')))
        .slice(0, 8);
      const openActionsCount = accessibleActions.filter(
        (ca) => !['verified', 'completed', 'closed', 'resolved'].includes(String(ca.status ?? 'open'))
      ).length;
      const actionsSection =
        accessibleActions.length > 0
          ? `open_total=${openActionsCount}; ` +
            accessibleActions
              .map(
                (ca) =>
                  `${labelSite(ca.site_id)} [${String(ca.status ?? 'open')}, ${String(
                    ca.stream ?? 'unknown'
                  )}/${String(ca.issue_type ?? 'contamination')}]: ${String(
                    ca.instruction ?? 'Action'
                  ).slice(0, 80)}`
              )
              .join('; ')
          : 'No corrective actions recorded yet.';

      const sfRulesSection = [
        'SF Rules (sf-2026-12-05-v2, SF ONLY) & WHY:',
        '- Empty glass bottle->Blue(shatters in compost)',
        '- Greasy pizza box->Green(grease ruins pulp)',
        '- Clean cardboard/Aluminum can->Blue(95% energy saved)',
        '- Food scraps/coffee->Green(cuts methane, SB1383)',
        '- Plastic-lined paper coffee cup->Black(liner fails pulp; BPI->Green)',
        '- Loose plastic bag/film->Black(jams sorters)',
        '- Non-SF/batteries->ABSTAIN. >10% blue/>5% green = 24mo ZWF+$1,000/day.',
      ].join('\n');

      const gpsLocation = parseDetectedLocationInput(body.detected_location);
      const activeIsSf =
        gpsLocation !== null
          ? gpsLocation.is_san_francisco
          : activeSite
            ? isSanFranciscoSite(activeSite)
            : false;

      const defaultProfileRow: Record<string, unknown> = rawProfiles[0] ?? {
        vw_id: 'preview-profile',
        org_id: session.org_id,
        user_id: session.user_id,
        display_name: session.display_name,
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
        weekly_iso_week: '2026-W49',
        expected_version: 1,
      };
      const pulseProfile = mapGamificationProfileDto(defaultProfileRow);
      const pulseCalc = computeSiteBinHealthAndRoi({
        evidence: accessibleEvidence,
        correctiveActions: accessibleActions,
        profile: pulseProfile,
        isSanFrancisco: activeIsSf,
      });
      const pulseBlock = `SMARTBIN PULSE & SHOP: Lv ${pulseProfile.level} (${pulseProfile.level_title}), ${pulseProfile.xp_total} XP, ${pulseProfile.eco_coins_balance}c, ${pulseProfile.current_streak_days}d streak, ${pulseProfile.streak_shields_count} shield, BinHealth=${pulseCalc.site_health.calibrated && pulseCalc.site_health.score !== null ? `${pulseCalc.site_health.score}/100` : 'calibrating'}, Audit=${pulseCalc.roi_summary.headline}. Shop: Golden Gate Terracotta 40c, Streak Shield 50c.`;

      const cameraLiveActive = body.camera_live_active === true;
      const uploadedPhotoName =
        typeof body.uploaded_photo_name === 'string' && body.uploaded_photo_name.trim()
          ? body.uploaded_photo_name.trim().slice(0, 60)
          : null;
      const activeTabLabel =
        typeof body.active_tab === 'string' && body.active_tab.trim()
          ? body.active_tab.trim().slice(0, 20)
          : 'capture';

      const visionBlock = formatVisionContextBlock(body.camera_vision);
      const cameraStatusLine = [
        'LIVE CAMERA & PHOTO STATUS:',
        `live_camera_stream=${cameraLiveActive ? 'ACTIVE' : 'OFF'}`,
        `photo=${uploadedPhotoName ? `LOADED (${uploadedPhotoName})` : 'NONE'}`,
        `tab=${activeTabLabel}`,
        `vision=${visionBlock ? 'READY' : 'NONE'}`,
      ].join(' | ');

      const gpsLine = gpsLocation
        ? `GPS: ${gpsLocation.city}${gpsLocation.state ? `, ${gpsLocation.state}` : ''} (${gpsLocation.is_san_francisco ? 'SF rules ON' : 'Non-SF abstain'}).`
        : activeSite
          ? `SITE: ${String(activeSite.city ?? 'Unknown')}, ${String(activeSite.state ?? '')} (${activeIsSf ? 'SF rules ON' : 'Non-SF abstain'}).`
          : '';

      const snapshotParts = [
        cameraStatusLine,
        visionBlock ?? '',
        gpsLine,
        `User: ${session.display_name} (${session.role}). Screens: Sort & Capture, Pulse & Rewards, Supervisor Review.`,
        `Sites: ${sitesSection.slice(0, 220)}`,
        pulseBlock,
        sfRulesSection,
        `Obs: ${evidenceSection.slice(0, 120)}`,
        `Actions: ${actionsSection.slice(0, 120)}`,
      ].filter(Boolean);

      const liveContextSnapshot = snapshotParts.join('\n').slice(0, 1450);

      const voiceInstructions = [
        'You are SmartBin Live, the proactive camera, SF sorting & zero-waste companion across SmartBin.',
        'Be proactive from turn 1 (never generic). Answer in 1-3 crisp sentences (EN/ES). NEVER delegate, NEVER say "let me check", Do not call tools.',
        'Check developer snapshot: name item, visible bin & rec bin. Wrong bin=dramatic alert ($1,000/day · $30,000/mo fine + 24mo ZWF), urge moving & saying "I moved it" (+35 XP); right bin=celebrate ("Green light! Great job — $0 fine risk!"). Camera ACTIVE & vision NONE=invite item. Photo LOADED=review. Explain WHY rules apply; guide Pulse, Shop & Supervisor.',
      ]
        .join('\n')
        .slice(0, 700);

      const initialMessages: Array<{ role: string; text: string }> = [
        {
          role: 'developer',
          text: `VERIFIED SMARTBIN LIVE SNAPSHOT:\n${liveContextSnapshot}`,
        },
      ];

      if (Array.isArray(body.history)) {
        for (const item of body.history.slice(-4)) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as { role?: unknown; text?: unknown };
          const r = rec.role === 'user' || rec.role === 'assistant' ? rec.role : null;
          const txt = typeof rec.text === 'string' ? rec.text.trim().slice(0, 200) : '';
          if (r && txt) {
            initialMessages.push({ role: r, text: txt });
          }
        }
      }

      try {
        const sessionInfo = await srv.voice.createSession({
          sdp,
          mcpProfileId: appId,
          voiceModel: 'gpt_live_1',
          agentModel: 'gpt_6_luna',
          voice: 'cedar',
          voiceInstructions,
          agentInstructions:
            'No MCP tools are active. Do not call tools or perform external lookups.',
          initialMessages,
        });

        if (probeOnly) {
          await srv.voice.endSession(sessionInfo.sessionId).catch(() => {});
        }

        return toJson({
          ok: true,
          sessionId: sessionInfo.sessionId,
          sdp: probeOnly ? sessionInfo.sdp.slice(0, 160) : sessionInfo.sdp,
          sdpLength: sessionInfo.sdp.length,
          expiresAt: sessionInfo.expiresAt,
          environment: sessionInfo.environment,
          voiceModel: 'gpt_live_1',
          voice: 'cedar',
        });
      } catch (err) {
        const e = err as {
          status?: number;
          code?: string;
          message?: string;
          data?: unknown;
          response?: { status?: number; data?: { code?: string; [k: string]: unknown } };
        };
        const status = e?.status ?? e?.response?.status ?? null;
        const code = e?.code ?? e?.response?.data?.code ?? null;
        const message = e?.message ?? String(err);
        const data = e?.data ?? e?.response?.data ?? null;
        return toJson({ ok: false, status, code, message, data }, probeOnly ? 200 : 502);
      }
    }

    if (action === 'end_live_voice_session') {
      const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
      if (!sessionId) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'session_id is required');
      }
      if (srv.voice?.endSession) {
        await srv.voice.endSession(sessionId).catch(() => {});
      }
      return toJson({ ok: true });
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
