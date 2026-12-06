import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('liveAudioPlayer WebRTC reliability', () => {
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
    MediaStream?: new (tracks?: unknown[]) => { getAudioTracks: () => unknown[] };
  };
  let origWindow: Record<string, unknown> | undefined;

  beforeEach(() => {
    vi.resetModules();
    origWindow = g.window;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    g.window = origWindow;
  });

  it('does not call setSinkId on desktop outputs that have no earpiece/receiver device', async () => {
    const setSinkCalls: string[] = [];

    class MockAudioEl {
      src = '';
      srcObject: unknown = null;
      autoplay = false;
      preload = '';
      muted = false;
      volume = 1;
      paused = true;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      setAttribute() {}
      removeAttribute(name: string) {
        if (name === 'src') this.src = '';
      }
      async setSinkId(id: string) {
        setSinkCalls.push(id);
      }
      async play() {
        this.paused = false;
      }
      pause() {
        this.paused = true;
      }
    }

    g.window = {
      Audio: MockAudioEl,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audiooutput', deviceId: 'spk-1', label: 'MacBook Pro Speakers' },
          { kind: 'audiooutput', deviceId: 'bt-1', label: 'AirPods Pro' },
        ],
      },
    });

    const { attachRemoteWebRtcAudio, detachRemoteWebRtcAudio } = await import(
      '../src/assistant/liveAudioPlayer'
    );
    const stream = { getAudioTracks: () => [] } as unknown as MediaStream;
    const res = await attachRemoteWebRtcAudio(stream);

    expect(res.played).toBe(true);
    expect(setSinkCalls).toEqual([]);
    detachRemoteWebRtcAudio();
  });

  it('uses a dedicated WebRTC audio element, retries play() on track unmute, and flags any play() failure', async () => {
    const createdEls: MockAudioEl[] = [];
    let failFirstRtcPlay = true;

    class MockAudioEl {
      src = '';
      srcObject: unknown = null;
      autoplay = false;
      preload = '';
      muted = false;
      volume = 1;
      paused = true;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      playCount = 0;
      constructor() {
        createdEls.push(this);
      }
      setAttribute() {}
      removeAttribute(name: string) {
        if (name === 'src') this.src = '';
      }
      async play() {
        this.playCount += 1;
        if (this.srcObject && failFirstRtcPlay) {
          failFirstRtcPlay = false;
          const err = new Error('Interrupted audio start');
          err.name = 'AbortError';
          throw err;
        }
        this.paused = false;
      }
      pause() {
        this.paused = true;
      }
    }

    g.window = {
      Audio: MockAudioEl,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
    vi.stubGlobal('navigator', {});

    const unmuteListeners: Array<() => void> = [];
    const fakeTrack = {
      kind: 'audio',
      addEventListener(ev: string, fn: () => void) {
        if (ev === 'unmute') unmuteListeners.push(fn);
      },
      removeEventListener(ev: string, fn: () => void) {
        if (ev === 'unmute') {
          const idx = unmuteListeners.indexOf(fn);
          if (idx >= 0) unmuteListeners.splice(idx, 1);
        }
      },
    };
    const stream = { getAudioTracks: () => [fakeTrack] } as unknown as MediaStream;

    const { unlockLiveAudio, attachRemoteWebRtcAudio, detachRemoteWebRtcAudio } = await import(
      '../src/assistant/liveAudioPlayer'
    );

    unlockLiveAudio();
    const res = await attachRemoteWebRtcAudio(stream);

    // Unlock element (index 0) and dedicated WebRTC element (index 1) must be separate
    expect(createdEls).toHaveLength(2);
    expect(createdEls[0]!.src).toContain('data:audio/wav;base64');
    expect(createdEls[1]!.src).toBe('');
    expect(createdEls[1]!.srcObject).toBe(stream);

    // Even non-NotAllowedError failure must signal blockedByAutoplay so UI renders Enable Audio
    expect(res.played).toBe(false);
    expect(res.blockedByAutoplay).toBe(true);
    expect(unmuteListeners).toHaveLength(1);

    // Simulate first RTP packet unmuting the remote track
    unmuteListeners[0]!();
    await Promise.resolve();
    expect(createdEls[1]!.playCount).toBe(2);
    expect(createdEls[1]!.paused).toBe(false);

    detachRemoteWebRtcAudio();
    expect(unmuteListeners).toHaveLength(0);
    expect(createdEls[1]!.srcObject).toBeNull();
  });

  it('builds Web Audio Voice Boost (Gain + Compressor), keeps Chromium <audio>.muted=true, and falls back when AudioContext is suspended', async () => {
    vi.useFakeTimers();
    const createdEls: MockAudioEl[] = [];
    const createdNodes: Array<{ kind: string; connectedTo: unknown[]; gain?: { value: number } }> =
      [];

    class MockAudioEl {
      src = '';
      srcObject: unknown = null;
      autoplay = false;
      preload = '';
      muted = false;
      volume = 1;
      paused = true;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        createdEls.push(this);
      }
      setAttribute() {}
      removeAttribute() {}
      async play() {
        this.paused = false;
      }
      pause() {
        this.paused = true;
      }
    }

    let mockCtxState: AudioContextState = 'running';
    class MockAudioContext {
      get state() {
        return mockCtxState;
      }
      destination = { kind: 'destination' };
      async resume() {}
      createMediaStreamSource() {
        const n = { kind: 'source', connectedTo: [] as unknown[], connect(t: unknown) { n.connectedTo.push(t); }, disconnect() {} };
        createdNodes.push(n);
        return n;
      }
      createBiquadFilter() {
        const n = {
          kind: 'biquad',
          type: 'lowpass',
          frequency: { value: 0 },
          gain: { value: 0 },
          Q: { value: 1 },
          connectedTo: [] as unknown[],
          connect(t: unknown) { n.connectedTo.push(t); },
          disconnect() {},
        };
        createdNodes.push(n);
        return n;
      }
      createDynamicsCompressor() {
        const n = {
          kind: 'compressor',
          threshold: { value: 0 },
          knee: { value: 0 },
          ratio: { value: 1 },
          attack: { value: 0 },
          release: { value: 0 },
          connectedTo: [] as unknown[],
          connect(t: unknown) { n.connectedTo.push(t); },
          disconnect() {},
        };
        createdNodes.push(n);
        return n;
      }
      createGain() {
        const n = {
          kind: 'gain',
          gain: { value: 1 },
          connectedTo: [] as unknown[],
          connect(t: unknown) { n.connectedTo.push(t); },
          disconnect() {},
        };
        createdNodes.push(n);
        return n;
      }
    }

    const audioSession = { type: 'play-and-record' as const };
    g.window = {
      Audio: MockAudioEl,
      AudioContext: MockAudioContext,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
    vi.stubGlobal('navigator', { audioSession });

    const {
      attachRemoteWebRtcAudio,
      detachRemoteWebRtcAudio,
      inferSpeechLocaleFromText,
      setRemoteAudioMuted,
      speakAssistantText,
    } = await import('../src/assistant/liveAudioPlayer');

    expect(inferSpeechLocaleFromText('¡Hola! ¿Dónde va la botella de vidrio?', 'en')).toBe('es');
    expect(inferSpeechLocaleFromText('Where does an empty glass bottle go?', 'en')).toBe('en');

    const stream = { getAudioTracks: () => [] } as unknown as MediaStream;
    const res = await attachRemoteWebRtcAudio(stream, { boost: true, muted: false });

    expect(res.played).toBe(true);
    expect(res.boostActive).toBe(true);
    const gainNode = createdNodes.find((n) => n.kind === 'gain');
    expect(gainNode?.gain?.value).toBeCloseTo(2.15, 2);
    expect(createdNodes.filter((n) => n.kind === 'compressor')).toHaveLength(2);
    // Keep hidden <audio> pulling WebRTC stream cleanly in Chromium while Web Audio outputs boost
    expect(createdEls[0]!.muted).toBe(true);

    setRemoteAudioMuted(true);
    expect(gainNode?.gain?.value).toBe(0);
    expect(createdEls[0]!.muted).toBe(true);

    setRemoteAudioMuted(false);
    expect(gainNode?.gain?.value).toBeCloseTo(2.15, 2);

    // Mid-WebRTC proactive TTS with preserveAudioSession must NOT stomp play-and-record
    await speakAssistantText('Test update', {
      locale: 'en',
      preserveAudioSession: true,
    });
    expect(audioSession.type).toBe('play-and-record');

    // Suspended AudioContext falls back to direct unmuted <audio> output (no silent audio!)
    mockCtxState = 'suspended';
    const suspendedRes = await attachRemoteWebRtcAudio(stream, { boost: true, muted: false });
    expect(suspendedRes.played).toBe(true);
    expect(suspendedRes.boostActive).toBe(false);
    expect(createdEls[0]!.muted).toBe(false);

    // Detach performs deferred iOS audioSession reset: playback -> 50ms -> auto
    detachRemoteWebRtcAudio();
    expect(audioSession.type).toBe('playback');
    await vi.advanceTimersByTimeAsync(60);
    expect(audioSession.type).toBe('auto');
    vi.useRealTimers();
  });
});

describe('useLiveVoiceConversation WebRTC readiness gate and watchdog', () => {
  const g = globalThis as unknown as {
    window?: Record<string, unknown>;
    RTCPeerConnection?: unknown;
  };
  let origWindow: Record<string, unknown> | undefined;
  let origRtc: unknown;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    origWindow = g.window;
    origRtc = g.RTCPeerConnection;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('react');
    vi.unstubAllGlobals();
    g.window = origWindow;
    g.RTCPeerConnection = origRtc;
  });

  function installMinimalReactMock() {
    const states: unknown[] = [];
    const refs: Array<{ current: unknown }> = [];
    let stateIdx = 0;
    let refIdx = 0;

    vi.doMock('react', () => ({
      useState<T>(init: T | (() => T)) {
        const idx = stateIdx++;
        if (!(idx in states)) {
          states[idx] = typeof init === 'function' ? (init as () => T)() : init;
        }
        const setter = (val: T | ((prev: T) => T)) => {
          states[idx] = typeof val === 'function' ? (val as (prev: T) => T)(states[idx] as T) : val;
        };
        return [states[idx] as T, setter] as const;
      },
      useRef<T>(init: T) {
        const idx = refIdx++;
        if (!(idx in refs)) {
          refs[idx] = { current: init };
        }
        return refs[idx] as { current: T };
      },
      useCallback<T extends (...args: never[]) => unknown>(fn: T) {
        return fn;
      },
      useEffect() {},
    }));

    return {
      resetHookCursor() {
        stateIdx = 0;
        refIdx = 0;
      },
    };
  }

  it('configures STUN iceServers, waits for dc.onopen before listening, and times out stalled sessions cleanly', async () => {
    const reactMock = installMinimalReactMock();
    const pcConfigs: Array<RTCConfiguration | undefined> = [];
    const createdDcs: Array<{
      readyState: string;
      onopen: (() => void) | null;
      onclose: (() => void) | null;
      onerror: (() => void) | null;
      onmessage: ((ev: { data: string }) => void) | null;
      close: () => void;
    }> = [];

    class FakePeerConnection {
      iceGatheringState = 'complete';
      iceConnectionState = 'new';
      connectionState = 'new';
      localDescription = { sdp: 'v=0\r\nfake-offer\r\n' };
      ontrack: ((ev: unknown) => void) | null = null;
      oniceconnectionstatechange: (() => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      constructor(cfg?: RTCConfiguration) {
        pcConfigs.push(cfg);
      }
      addTrack() {}
      createDataChannel() {
        const dc = {
          readyState: 'connecting',
          onopen: null as (() => void) | null,
          onclose: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onmessage: null as ((ev: { data: string }) => void) | null,
          close() {
            dc.readyState = 'closed';
          },
        };
        createdDcs.push(dc);
        return dc;
      }
      async createOffer() {
        return { type: 'offer', sdp: 'v=0\r\nfake-offer\r\n' };
      }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      addEventListener() {}
      removeEventListener() {}
      close() {}
    }

    class FakeAudio {
      src = '';
      srcObject: unknown = null;
      muted = false;
      volume = 1;
      paused = true;
      setAttribute() {}
      async play() {
        this.paused = false;
      }
      pause() {
        this.paused = true;
      }
    }

    g.RTCPeerConnection = FakePeerConnection;
    g.window = {
      Audio: FakeAudio,
      RTCPeerConnection: FakePeerConnection,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop() {}, enabled: true }],
          getAudioTracks: () => [{ stop() {}, enabled: true }],
        }),
      },
    });

    const { useLiveVoiceConversation } = await import(
      '../src/assistant/useLiveVoiceConversation'
    );

    const capturedCreatePayloads: Array<Record<string, unknown>> = [];
    let scanCalledBeforeSession = false;

    const renderHook = () => {
      reactMock.resetHookCursor();
      return useLiveVoiceConversation({
        locale: 'en',
        onFinalTranscript: async () => null,
        getCameraLiveActive: () => true,
        getUploadedPhotoName: () => 'live_bin.jpg',
        getActiveTab: () => 'capture',
        prepareFreshCameraVision: async () => {
          scanCalledBeforeSession = true;
          return {
            detected_item: 'Empty glass bottle',
            matched_sf_rule_id: 'empty_glass_bottle',
            visible_bin_stream: 'compost',
            recommended_bin: 'recycling',
            matched_bin_id: 'BIN-C1',
            is_wrong_bin: true,
            confidence: 0.95,
            fill_band: '25_50',
            quality_status: 'ok',
            material_codes: ['CONTAM_GLASS_IN_COMPOST'],
            headline: 'Move glass bottle to Blue Recycling',
            action_instruction: 'Move empty glass bottle to recycling.',
            spoken_feedback: 'Move empty glass bottle to blue recycling.',
            source_url: 'https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty',
            source_label: 'SF Environment',
            abstained: false,
            abstain_reason: null,
            model: 'gemini',
            analyzed_at: '2026-12-05T23:00:00Z',
          };
        },
        createWebRtcSession: async (params) => {
          capturedCreatePayloads.push(params as unknown as Record<string, unknown>);
          return {
            sessionId: 'sess-test-1',
            sdp: 'v=0\r\nfake-answer\r\n',
            expiresAt: '2026-12-06T00:00:00Z',
            environment: 'live',
            voiceModel: 'gpt_live_1',
            voice: 'cedar',
          };
        },
        endWebRtcSession: async () => {},
      });
    };

    // Session 1: verify STUN config, pre-session fresh camera vision capture, & thinking -> listening after dc.onopen
    let hook = renderHook();
    hook.startLive();
    await vi.advanceTimersByTimeAsync(10);
    hook = renderHook();

    expect(scanCalledBeforeSession).toBe(true);
    expect(capturedCreatePayloads[0]?.cameraLiveActive).toBe(true);
    expect(capturedCreatePayloads[0]?.uploadedPhotoName).toBe('live_bin.jpg');
    expect((capturedCreatePayloads[0]?.cameraVision as { detected_item?: string })?.detected_item).toBe(
      'Empty glass bottle'
    );
    expect(pcConfigs[0]?.iceServers?.[0]?.urls).toContain('stun:stun.l.google.com:19302');
    expect(hook.speakerBoost).toBe(false);
    expect(hook.audioMode).toBe('webrtc');
    expect(hook.phase).toBe('thinking');
    expect(hook.voiceEngineLabel).toBe('Connecting LIVE audio…');

    createdDcs[0]!.readyState = 'open';
    createdDcs[0]!.onopen?.();
    hook = renderHook();
    expect(hook.phase).toBe('listening');
    expect(hook.voiceEngineLabel).toBe('WebRTC Live · gpt_live_1 (cedar)');

    hook.stopLive();

    // Session 2: neither dc.onopen nor ICE connected arrives within 10s -> watchdog fails cleanly
    hook = renderHook();
    hook.startLive();
    await vi.advanceTimersByTimeAsync(10);
    hook = renderHook();
    expect(hook.phase).toBe('thinking');

    await vi.advanceTimersByTimeAsync(10_050);
    hook = renderHook();
    expect(hook.phase).toBe('error');
    expect(hook.error).toContain('could not connect');
  });

  it('defaults iPhone/mobile to Loudspeaker Mode (playback route + interim-onend fix) and gates local mic when switching to boosted WebRTC', async () => {
    const reactMock = installMinimalReactMock();
    const audioSession = { type: 'auto' as string };
    const localTrack = { enabled: true, stop() {} };
    const createdDcs: Array<{
      readyState: string;
      onopen: (() => void) | null;
      onclose: (() => void) | null;
      onerror: (() => void) | null;
      onmessage: ((ev: { data: string }) => void) | null;
      close: () => void;
    }> = [];
    const createdRecs: Array<{
      lang: string;
      onresult: ((ev: { results: ArrayLike<{ 0?: { transcript: string }; isFinal?: boolean }> }) => void) | null;
      onerror: ((ev: { error?: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    }> = [];

    class FakeSpeechRecognition {
      lang = 'en-US';
      interimResults = false;
      continuous = false;
      maxAlternatives = 1;
      onresult: ((ev: { results: ArrayLike<{ 0?: { transcript: string }; isFinal?: boolean }> }) => void) | null =
        null;
      onerror: ((ev: { error?: string }) => void) | null = null;
      onend: (() => void) | null = null;
      constructor() {
        createdRecs.push(this);
      }
      start() {}
      stop() {
        this.onend?.();
      }
    }

    class FakePeerConnection {
      iceGatheringState = 'complete';
      iceConnectionState = 'new';
      connectionState = 'new';
      localDescription = { sdp: 'v=0\r\nfake-offer\r\n' };
      ontrack: ((ev: unknown) => void) | null = null;
      oniceconnectionstatechange: (() => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      addTrack() {}
      createDataChannel() {
        const dc = {
          readyState: 'connecting',
          onopen: null as (() => void) | null,
          onclose: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onmessage: null as ((ev: { data: string }) => void) | null,
          close() {
            dc.readyState = 'closed';
          },
        };
        createdDcs.push(dc);
        return dc;
      }
      async createOffer() {
        return { type: 'offer', sdp: 'v=0\r\nfake-offer\r\n' };
      }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      addEventListener() {}
      removeEventListener() {}
      close() {}
    }

    class FakeAudio {
      src = '';
      srcObject: unknown = null;
      muted = false;
      volume = 1;
      paused = true;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      setAttribute() {}
      removeAttribute() {}
      async play() {
        this.paused = false;
        this.onended?.();
      }
      pause() {
        this.paused = true;
      }
    }

    g.RTCPeerConnection = FakePeerConnection;
    g.window = {
      Audio: FakeAudio,
      RTCPeerConnection: FakePeerConnection,
      webkitSpeechRecognition: FakeSpeechRecognition,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      language: 'es-ES',
      audioSession,
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [localTrack],
          getAudioTracks: () => [localTrack],
        }),
      },
    });

    const { useLiveVoiceConversation } = await import(
      '../src/assistant/useLiveVoiceConversation'
    );

    const receivedFinalTranscripts: string[] = [];
    const renderHook = () => {
      reactMock.resetHookCursor();
      return useLiveVoiceConversation({
        locale: 'en',
        onFinalTranscript: async (text) => {
          receivedFinalTranscripts.push(text);
          return 'Va en el reciclaje azul.';
        },
        synthesizeSpeech: async () => ({
          audioBase64: 'AAAA',
          mimeType: 'audio/mpeg',
          model: 'gpt_4o_mini_tts',
          voice: 'nova',
        }),
        createWebRtcSession: async () => ({
          sessionId: 'sess-mobile-1',
          sdp: 'v=0\r\nfake-answer\r\n',
          expiresAt: '2026-12-06T00:00:00Z',
          environment: 'live',
          voiceModel: 'gpt_live_1',
          voice: 'cedar',
        }),
        endWebRtcSession: async () => {},
      });
    };

    let hook = renderHook();
    expect(hook.mobileHandset).toBe(true);
    expect(hook.canUseLoudspeakerMode).toBe(true);
    expect(hook.audioMode).toBe('loudspeaker');
    expect(hook.speakerBoost).toBe(true);

    hook.startLive();
    hook = renderHook();
    expect(hook.transport).toBe('fallback');
    expect(createdRecs).toHaveLength(1);

    // Simulate iOS Safari firing only interim results before onend
    createdRecs[0]!.onresult?.({
      results: [{ 0: { transcript: 'donde va el vidrio' }, isFinal: false }],
    });
    createdRecs[0]!.onend?.();
    await vi.advanceTimersByTimeAsync(150);
    expect(receivedFinalTranscripts).toEqual(['donde va el vidrio']);
    // Audio playback shifts iOS audioSession to 'playback' (bottom loudspeaker)
    expect(audioSession.type).toBe('playback');

    // After 220ms turnaround delay, turn 2 resumes listening cleanly
    await vi.advanceTimersByTimeAsync(250);
    expect(createdRecs).toHaveLength(2);
    expect(audioSession.type).toBe('auto');

    // Switch 1-tap to WebRTC Call mode -> enables play-and-record + speakerBoost mic-gating
    hook.switchAudioMode('webrtc');
    await vi.advanceTimersByTimeAsync(10);
    hook = renderHook();
    expect(hook.transport).toBe('webrtc');
    expect(hook.speakerBoost).toBe(true);
    expect(audioSession.type).toBe('play-and-record');

    createdDcs[0]!.readyState = 'open';
    createdDcs[0]!.onopen?.();
    expect(localTrack.enabled).toBe(true);

    // AI starts speaking -> local mic track auto-gates to prevent loudspeaker echo
    createdDcs[0]!.onmessage?.({
      data: JSON.stringify({ type: 'output_audio_buffer.started' }),
    });
    expect(localTrack.enabled).toBe(false);

    // AI stops speaking -> waits 220ms echo tail before restoring local mic track
    createdDcs[0]!.onmessage?.({
      data: JSON.stringify({ type: 'output_audio_buffer.stopped' }),
    });
    expect(localTrack.enabled).toBe(false);
    await vi.advanceTimersByTimeAsync(230);
    expect(localTrack.enabled).toBe(true);

    hook.stopLive();
  });
});
