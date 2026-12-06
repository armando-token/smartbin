import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const authMeMock = vi.fn();
const loginViaEmailPasswordMock = vi.fn();
const loginWithProviderMock = vi.fn();
const logoutMock = vi.fn();

vi.mock('@base44/sdk', () => ({
  getAccessToken: () => 'mock-access-token',
  createClient: () => ({
    auth: {
      me: authMeMock,
      loginViaEmailPassword: loginViaEmailPasswordMock,
      loginWithProvider: loginWithProviderMock,
      logout: logoutMock,
    },
    functions: {
      invoke: invokeMock,
    },
  }),
}));

import { apiClient, ApiClientError, isBase44Mode } from '../src/api/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');

const SITE_ID = '10000000-0000-4000-8000-000000000201';
const OBJ_ID = '10000000-0000-4000-8000-000000000401';
const EV_ID = '10000000-0000-4000-8000-000000000501';
const ACTION_ID = '10000000-0000-4000-8000-000000000601';

function collectDistFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectDistFiles(full));
    } else if (entry.isFile() && /\.(js|mjs|html|css)$/i.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

describe('SmartBin apiClient Base44 mode routing & isolation (T09)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_BASE44_APP_ID', '6b1481aa4d8b5efc5e182162');
    (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_BASE44_APP_ID =
      '6b1481aa4d8b5efc5e182162';
    invokeMock.mockReset();
    authMeMock.mockReset();
    loginViaEmailPasswordMock.mockReset();
  });

  afterEach(() => {
    delete (import.meta as unknown as { env: Record<string, string | undefined> }).env
      .VITE_BASE44_APP_ID;
    vi.unstubAllEnvs();
  });

  it('routes SmartBin capture, evidence, and supervisor review calls to the 4 SmartBin functions', async () => {
    expect(isBase44Mode()).toBe(true);

    authMeMock.mockResolvedValue({ id: 'u-1', email: 'worker@smartbin.local' });
    invokeMock.mockImplementation(async (fnName: string, payload: Record<string, unknown>) => {
      if (fnName === 'vw-auth-health' && payload.action === 'me') {
        return {
          data: {
            user: {
              id: '10000000-0000-4000-8000-000000000302',
              email: 'worker@smartbin.local',
              display_name: 'SF Line Worker',
            },
            org: {
              id: '10000000-0000-4000-8000-000000000101',
              slug: 'org_smartbin_sf',
              name: 'SmartBin SF Pilot',
              currency: 'USD',
              timezone: 'America/Los_Angeles',
              is_synthetic: true,
            },
            role: 'site_ops',
            csrf_token: 'base44-native-session',
            site_ids: [SITE_ID],
          },
        };
      }
      if (fnName === 'vw-uploads' && payload.action === 'get_signed_url') {
        return { data: { signed_url: 'https://private.base44.test/obj?sig=1', expires_in: 300 } };
      }
      if (fnName === 'vw-ops-agents' && payload.action === 'create_live_voice_session') {
        return {
          data: {
            ok: true,
            sessionId: 'sess-1',
            sdp: 'v=0',
            expiresAt: '2026-12-06T00:00:00Z',
            environment: 'live',
            voiceModel: 'gpt_live_1',
            voice: 'cedar',
          },
        };
      }
      if (fnName === 'vw-ops-agents' && payload.action === 'ask_assistant_llm') {
        return { data: { text: 'Use the blue recycling bin.', model: 'gemini_3_8_flash' } };
      }
      if (fnName === 'vw-ops-agents' && payload.action === 'ask_assistant_tts') {
        return { data: { audio_base64: 'QQ==', mime_type: 'audio/mpeg', model: 'gpt_4o_mini_tts', voice: 'nova' } };
      }
      return { data: {} };
    });

    await apiClient.getHealthLive();
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'health_live' });

    await apiClient.getHealthReady();
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'health_ready' });

    const me = await apiClient.getMe();
    expect(me.role).toBe('site_ops');
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'me' });

    await apiClient.listSites();
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'list_sites' });

    const blob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
    await apiClient.uploadFile({
      siteId: SITE_ID,
      purpose: 'bin_photo',
      file: blob,
      filename: 'bin.png',
      idempotencyKey: 'idem-sb-1',
    });
    expect(invokeMock.mock.calls.at(-1)?.[0]).toBe('vw-uploads');

    await apiClient.createEvidence(
      {
        site_id: SITE_ID,
        bin_id: 'BIN-R1',
        stream: 'recycling',
        phase: 'pre_pickup',
        captured_at_utc: '2026-12-05T18:00:00Z',
        object_id: OBJ_ID,
        fill_band: '25_50',
        quality_status: 'ok',
        proposed_labels: [],
      },
      'idem-ev-1'
    );
    expect(invokeMock).toHaveBeenLastCalledWith(
      'vw-evidence',
      expect.objectContaining({ action: 'create_evidence', site_id: SITE_ID, bin_id: 'BIN-R1' })
    );

    await apiClient.confirmEvidence(EV_ID, {
      expected_version: 1,
      confirmed_labels: [{ material_code: 'CARDBOARD_CLEAN', category: 'accepted', confidence: 0.95 }],
      quality_status: 'ok',
      fill_band: '25_50',
      abstention_reason: null,
      reason: 'Human confirmation',
    });
    expect(invokeMock).toHaveBeenLastCalledWith(
      'vw-evidence',
      expect.objectContaining({ action: 'confirm_evidence', evidence_id: EV_ID })
    );

    await apiClient.getRscoSiteSummary(SITE_ID);
    expect(invokeMock).toHaveBeenLastCalledWith('vw-rsco-deposits', {
      action: 'get_rsco_summary',
      site_id: SITE_ID,
    });

    await apiClient.closeCorrectiveAction(ACTION_ID, {
      followup_photo_id: EV_ID,
      closure_notes: 'Verified clean',
      verify: true,
    });
    expect(invokeMock).toHaveBeenLastCalledWith('vw-rsco-deposits', {
      action: 'close_corrective_action',
      action_id: ACTION_ID,
      followup_photo_id: EV_ID,
      closure_notes: 'Verified clean',
      verify: true,
    });

    const signed = await apiClient.getObjectSignedUrl(OBJ_ID);
    expect(signed).toBe('https://private.base44.test/obj?sig=1');

    const liveSess = await apiClient.createLiveVoiceSession({
      sdp: 'v=0',
      selectedSiteId: SITE_ID,
    });
    expect(liveSess?.sessionId).toBe('sess-1');
    expect(liveSess?.voiceModel).toBe('gpt_live_1');
    expect(invokeMock).toHaveBeenLastCalledWith(
      'vw-ops-agents',
      expect.objectContaining({ action: 'create_live_voice_session', sdp: 'v=0', selected_site_id: SITE_ID })
    );

    await apiClient.endLiveVoiceSession('sess-1');
    expect(invokeMock).toHaveBeenLastCalledWith('vw-ops-agents', {
      action: 'end_live_voice_session',
      session_id: 'sess-1',
    });

    const llmOut = await apiClient.invokeAskLlm('Where does glass go?', { locale: 'en' });
    expect(llmOut?.text).toContain('blue recycling');
    expect(invokeMock).toHaveBeenLastCalledWith(
      'vw-ops-agents',
      expect.objectContaining({ action: 'ask_assistant_llm', prompt: 'Where does glass go?' })
    );

    const ttsOut = await apiClient.synthesizeAskSpeech('Use blue recycling.', 'en');
    expect(ttsOut?.model).toBe('gpt_4o_mini_tts');
    expect(invokeMock).toHaveBeenLastCalledWith(
      'vw-ops-agents',
      expect.objectContaining({ action: 'ask_assistant_tts', text: 'Use blue recycling.' })
    );
  });

  it('unwraps VW_FORBIDDEN errors cleanly into ApiClientError', async () => {
    invokeMock.mockRejectedValueOnce({
      response: {
        status: 403,
        data: { error: { code: 'VW_FORBIDDEN', message: 'site_ops cannot close actions' } },
      },
    });
    await expect(
      apiClient.closeCorrectiveAction(ACTION_ID, {
        followup_photo_id: EV_ID,
        closure_notes: 'Attempt',
        verify: true,
      })
    ).rejects.toBeInstanceOf(ApiClientError);
  });

  it('returns the public guest session from getMe() even when Base44 auth.me() is null or rejects', async () => {
    const guestDto = {
      user: {
        id: '10000000-0000-4000-8000-000000000399',
        email: 'guest@smartbin.public',
        display_name: 'SmartBin Guest',
      },
      org: {
        id: '10000000-0000-4000-8000-000000000101',
        slug: 'org_smartbin_sf',
        name: 'SmartBin SF Pilot',
        currency: 'USD',
        timezone: 'America/Los_Angeles',
        is_synthetic: true,
      },
      role: 'zwf_partner',
      csrf_token: 'base44-native-session',
      site_ids: [SITE_ID],
    };

    authMeMock.mockResolvedValueOnce(null);
    invokeMock.mockResolvedValueOnce({ data: guestDto });
    const meNull = await apiClient.getMe();
    expect(meNull.user.email).toBe('guest@smartbin.public');
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'me' });

    authMeMock.mockRejectedValueOnce(new Error('No anonymous session'));
    invokeMock.mockResolvedValueOnce({ data: guestDto });
    const meRejected = await apiClient.getMe();
    expect(meRejected.user.email).toBe('guest@smartbin.public');
  });

  it('verifies built dist (if present) has zero origin App IDs, zero origin URLs, and zero secrets', () => {
    const distDir = path.join(WEB_ROOT, 'dist');
    const distFiles = collectDistFiles(distDir);
    for (const filePath of distFiles) {
      const content = readFileSync(filePath, 'utf8');
      expect(content).not.toContain('6b12f9a07e7914de2426f670');
      expect(content).not.toContain('veri-waste-os-full');
      expect(content).not.toContain('data.controlnautas.com');
      expect(content).not.toContain('VW_WORKFLOW_SECRET');
    }
  });
});
