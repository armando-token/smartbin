import { VeriWasteError } from '../../shared/contracts/index.ts';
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

      const [rawSites, rawEvidence, rawCorrectiveActions] = await Promise.all([
        safeFilter(srv.entities.Site, { org_id: session.org_id }, 'name', 100),
        safeFilter(srv.entities.BinPhotoEvidence, { org_id: session.org_id }, '-created_at', 20),
        safeFilter(srv.entities.CorrectiveAction, { org_id: session.org_id }, '-created_at', 20),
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

      const sitesSection =
        accessibleSites.length > 0
          ? accessibleSites
              .slice(0, 10)
              .map((s) => {
                const sid = toDtoId(s);
                const activeTag = activeSite && toDtoId(activeSite) === sid ? ' [ACTIVE]' : '';
                const sfTag = isSanFranciscoSite(s)
                  ? 'San Francisco, CA [SF Environment rules active]'
                  : `${String(s.city ?? 'Unknown')}, ${String(s.state ?? '')} [Unverified jurisdiction — abstain]`;
                return `${String(s.name ?? 'Site')}${activeTag} (${sfTag}; bins: ${formatBinsList(
                  s.bins_config
                )})`;
              })
              .join('; ')
          : 'No accessible sites assigned.';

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
        'Official San Francisco sorting rules (version sf-2026-12-05-v1, active ONLY for San Francisco, CA sites):',
        '- Empty glass bottle -> Blue Recycling bin (empty glass bottles only; excludes drinking glasses, ceramics, and unidentified glass; official source: https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty). If the user was about to put it in compost or trash, tell them clearly to move it to the blue recycling bin before tossing.',
        '- Greasy pizza box -> Green Compost bin (greasy or food-soiled pizza boxes go in green compost; clean unsoiled cardboard goes in blue recycling; official source: https://www.sfenvironment.org/sfrecycles/item/greasy-pizza-boxes). If the user was about to put a greasy box in recycling or trash, tell them to put it in the green compost bin.',
        '- Non-San-Francisco sites or ambiguous/unclear items -> Explicitly ABSTAIN. Say you only provide verified municipal sorting rules for San Francisco, CA sites and supported items, and never guess city rules outside San Francisco.',
      ].join('\n');

      const snapshotParts = [
        `User: ${session.display_name} (${session.email}), role=${session.role}.`,
        'Permitted screens: Sort & Capture, Supervisor Review.',
        `Accessible sites: ${sitesSection}`,
        sfRulesSection,
        `Recent bin observations: ${evidenceSection}`,
        `Corrective actions: ${actionsSection}`,
      ];

      const liveContextSnapshot = snapshotParts.join('\n').slice(0, 6000);

      const voiceInstructions = [
        'You are Ask SmartBin, an instant full-duplex ChatGPT LIVE voice assistant inside SmartBin for pre-disposal municipal sorting guidance and site evidence tracking.',
        'ZERO-LYING & MUNICIPAL ACCURACY CONTRACT:',
        '- Every verified fact about the user, authorized sites, configured bins, recent observations, corrective actions, and San Francisco sorting rules is ALREADY in VERIFIED SMARTBIN LIVE SNAPSHOT below. You have NO MCP tools or background agents during voice audio.',
        '- NEVER delegate, NEVER invoke or wait on any background tool or agent, and NEVER say "let me check", "one moment while I look that up", or "waiting for account details".',
        '- NEVER claim to check external databases or call tools; answer immediately from the snapshot in 1 to 3 crisp, direct sentences in the same language the user speaks (English or Spanish).',
        '- GREETINGS & CHECK-INS: If the user simply greets you or asks if you can hear them ("Hola", "Hello", "¿Me escuchas?"), answer immediately in 1 short sentence in their language confirming you hear them clearly and can help with San Francisco sorting rules or site observations.',
        '- DEFAULT SITE RULE: Unless the user names another accessible site, answer for the site marked [ACTIVE].',
        '- JURISDICTION SAFETY: Only give municipal bin instructions when the target site is in San Francisco, CA and the item matches the verified SF ruleset (`empty glass bottle` -> blue recycling; `greasy pizza box` -> green compost). For Oakland or any non-SF site or unknown item, explicitly abstain rather than guessing.',
        '- HUMAN CONFIRMATION HONESTY: You CANNOT take photos, inspect live camera frames automatically, auto-label contamination, or close corrective actions yourself. Tell users that optional photo evidence uses the 2-step Sort & Capture flow with explicit human confirmation, and corrective actions are closed by an authorized supervisor with a confirmed same-site follow-up photo in Supervisor Review.',
        '- HANDS-FREE NAVIGATION: Remind users if helpful that they can minimize the chat drawer anytime to keep talking LIVE while switching between Sort & Capture and Supervisor Review.',
        '- Stop immediately when interrupted.',
        '',
        'VERIFIED SMARTBIN LIVE SNAPSHOT:',
        liveContextSnapshot,
      ].join('\n');

      const initialMessages: Array<{ role: string; text: string }> = [
        {
          role: 'developer',
          text: liveContextSnapshot,
        },
      ];

      if (Array.isArray(body.history)) {
        for (const item of body.history.slice(-6)) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as { role?: unknown; text?: unknown };
          const r = rec.role === 'user' || rec.role === 'assistant' ? rec.role : null;
          const txt = typeof rec.text === 'string' ? rec.text.trim().slice(0, 300) : '';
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
