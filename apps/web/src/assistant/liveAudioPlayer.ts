import type { AskSpeechResult } from '../api/client';
import type { Locale } from '../i18n/translations';

const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
const REMOTE_BOOST_GAIN = 2.15;

interface WindowAudioLike extends Window {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

export type AudioSessionType =
  | 'auto'
  | 'playback'
  | 'transient'
  | 'transient-solo'
  | 'ambient'
  | 'play-and-record';

export interface NavigatorWithAudioSession extends Navigator {
  audioSession?: {
    type: AudioSessionType;
  };
}

export interface SpeakAssistantOptions {
  locale: Locale;
  synthesizeSpeech?: (text: string, locale: Locale) => Promise<AskSpeechResult | null>;
  preserveAudioSession?: boolean;
}

export interface SpeakAssistantOutcome {
  played: boolean;
  engine: 'ai_tts' | 'browser_tts' | 'none';
  modelLabel?: string;
  blockedByAutoplay?: boolean;
  error?: string;
}

let playbackGen = 0;
let persistentAudioEl: HTMLAudioElement | null = null;
let remoteWebRtcAudioEl: HTMLAudioElement | null = null;
let remoteWebRtcStream: MediaStream | null = null;
let remoteTrackUnmuteCleanups: Array<() => void> = [];
let remoteDeviceChangeCleanup: (() => void) | null = null;
let sharedAudioCtx: AudioContext | null = null;
let remoteBoostEnabled = false;
let remoteOutputMuted = false;
let remoteBoostNodes: AudioNode[] = [];
let remoteBoostGain: GainNode | null = null;
let audioSessionResetTimer: number | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activeBlobUrl: string | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let activeKeepaliveTimer: number | null = null;
let activeWatchdogTimer: number | null = null;
let isSilentUnlockPlayback = false;
let activeCancelWaiter: (() => void) | null = null;

let lastBlockedAudio: {
  audioBase64: string;
  mimeType: string;
  text: string;
  locale: Locale;
  modelLabel?: string;
} | null = null;

export function isMobileHandset(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  return /iPhone|iPod|Android.*Mobile|Mobile Safari/i.test(ua);
}

export async function hasExternalAudioOutput(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return false;
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.some(
      (d) =>
        d.kind === 'audiooutput' &&
        /airpods|bluetooth|headphone|headset|earbuds|wired|usb audio/i.test(d.label || '')
    );
  } catch {
    return false;
  }
}

export function inferSpeechLocaleFromText(text: string, fallback: Locale): Locale {
  if (
    /[áéíóúñ¿¡]/i.test(text) ||
    /\b(hola|tacho|contenedor|reciclaje|compostaje|basura|vidrio|botella|donde|como|porque|puedes|gracias|mover|movi|caja|pizza|carton|aluminio|camara|altavoz)\b/i.test(
      text
    )
  ) {
    return 'es';
  }
  return fallback;
}

export function stripForSpeech(text: string): string {
  return text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, 'case record')
    .replace(/[«»`*_#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function setAudioSessionMode(mode: AudioSessionType): void {
  if (audioSessionResetTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(audioSessionResetTimer);
    audioSessionResetTimer = null;
  }
  if (typeof navigator === 'undefined') return;
  try {
    const nav = navigator as NavigatorWithAudioSession;
    if (nav.audioSession && nav.audioSession.type !== mode) {
      nav.audioSession.type = mode;
    }
  } catch {
    // Unsupported or read-only in this browser
  }
}

/**
 * Forces iOS Safari / WebKit (16.4+) AVAudioSession into 'playback' mode so
 * sound routes through the phone's loud bottom stereo speakers instead of the
 * quiet top earpiece receiver.
 */
export function routeAudioToLoudspeaker(): void {
  setAudioSessionMode('playback');
}

/**
 * Releases explicit 'playback' override back to 'auto' when starting microphone
 * SpeechRecognition so the browser can acquire speech input cleanly.
 */
export function prepareAudioSessionForListening(): void {
  setAudioSessionMode('auto');
}

export function waitForAudioRouteSwitch(ms = 60): Promise<void> {
  if (ms <= 0 || typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function preferLoudspeakerSink(el: HTMLAudioElement): Promise<void> {
  const sinkEl = el as unknown as { setSinkId?: (sinkId: string) => Promise<void> };
  if (typeof sinkEl.setSinkId !== 'function') return;
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    // Only override the output sink on mobile handsets that actually expose an earpiece/receiver;
    // on desktop macOS/Windows, overriding to "MacBook Pro Speakers" hijacks active headphones/AirPods.
    const hasEarpieceSplit = devices.some(
      (d) => d.kind === 'audiooutput' && /earpiece|receiver|handset/i.test(d.label)
    );
    if (!hasEarpieceSplit) return;
    const speaker = devices.find(
      (d) =>
        d.kind === 'audiooutput' &&
        /speaker|loudspeaker/i.test(d.label) &&
        !/earpiece|receiver|handset/i.test(d.label)
    );
    if (speaker?.deviceId) {
      await sinkEl.setSinkId(speaker.deviceId);
    }
  } catch {
    // Safe fallback to OS default media route
  }
}

function configureHiddenAudioElement(el: HTMLAudioElement): void {
  el.preload = 'auto';
  el.muted = false;
  el.volume = 1;
  el.setAttribute?.('playsinline', 'true');
  el.setAttribute?.('webkit-playsinline', 'true');
  try {
    if (
      typeof document !== 'undefined' &&
      document.body &&
      typeof document.body.appendChild === 'function' &&
      typeof HTMLElement !== 'undefined' &&
      el instanceof HTMLElement
    ) {
      if (el.style) {
        el.style.position = 'fixed';
        el.style.width = '0px';
        el.style.height = '0px';
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      }
      document.body.appendChild(el);
    }
  } catch {
    // Ignore in mocked/headless environments
  }
}

function getOrCreateAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof window.Audio === 'undefined') {
    return null;
  }
  if (!persistentAudioEl) {
    const el = new window.Audio();
    configureHiddenAudioElement(el);
    persistentAudioEl = el;
  }
  return persistentAudioEl;
}

function getOrCreateRemoteWebRtcAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof window.Audio === 'undefined') {
    return null;
  }
  if (!remoteWebRtcAudioEl) {
    const el = new window.Audio();
    el.autoplay = true;
    configureHiddenAudioElement(el);
    remoteWebRtcAudioEl = el;
  }
  return remoteWebRtcAudioEl;
}

function clearRemoteTrackUnmuteListeners(): void {
  const cleanups = remoteTrackUnmuteCleanups;
  remoteTrackUnmuteCleanups = [];
  for (const fn of cleanups) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

function clearRemoteDeviceChangeListener(): void {
  if (remoteDeviceChangeCleanup) {
    try {
      remoteDeviceChangeCleanup();
    } catch {
      // ignore
    }
    remoteDeviceChangeCleanup = null;
  }
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as WindowAudioLike;
  const Ctx = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function getSharedAudioContext(): AudioContext | null {
  return getOrCreateAudioContext();
}

function teardownRemoteBoostGraph(): void {
  for (const node of remoteBoostNodes) {
    try {
      node.disconnect?.();
    } catch {
      // ignore
    }
  }
  remoteBoostNodes = [];
  remoteBoostGain = null;
}

function applyRemoteBoostGraph(stream: MediaStream, el: HTMLAudioElement): boolean {
  teardownRemoteBoostGraph();
  const ctx = getOrCreateAudioContext();
  if (
    !ctx ||
    typeof ctx.createMediaStreamSource !== 'function' ||
    typeof ctx.createGain !== 'function' ||
    typeof ctx.createDynamicsCompressor !== 'function'
  ) {
    el.muted = remoteOutputMuted;
    el.volume = 1;
    return false;
  }

  if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
    void ctx.resume().catch(() => {});
  }
  if (ctx.state !== 'running') {
    el.muted = remoteOutputMuted;
    el.volume = 1;
    return false;
  }

  try {
    const nodes: AudioNode[] = [];
    const source = ctx.createMediaStreamSource(stream);
    nodes.push(source);
    let tail: AudioNode = source;

    if (typeof ctx.createBiquadFilter === 'function') {
      const highPass = ctx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 110;
      nodes.push(highPass);
      tail.connect(highPass);
      tail = highPass;

      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 2800;
      presence.gain.value = 2.5;
      presence.Q.value = 1.0;
      nodes.push(presence);
      tail.connect(presence);
      tail = presence;
    }

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -20;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.12;
    nodes.push(compressor);
    tail.connect(compressor);
    tail = compressor;

    const gain = ctx.createGain();
    gain.gain.value = remoteOutputMuted ? 0 : REMOTE_BOOST_GAIN;
    nodes.push(gain);
    tail.connect(gain);
    tail = gain;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.05;
    nodes.push(limiter);
    tail.connect(limiter);
    limiter.connect(ctx.destination);

    remoteBoostNodes = nodes;
    remoteBoostGain = gain;
    // CRITICAL Chromium rule: keep the hidden <audio> element attached & pulling the WebRTC stream,
    // muted so only the boosted Web Audio graph is heard without double-playback echo.
    el.muted = true;
    el.volume = 1;
    return true;
  } catch {
    teardownRemoteBoostGraph();
    el.muted = remoteOutputMuted;
    el.volume = 1;
    return false;
  }
}

function clearTimers() {
  if (typeof window === 'undefined') return;
  if (activeKeepaliveTimer !== null) {
    window.clearInterval(activeKeepaliveTimer);
    activeKeepaliveTimer = null;
  }
  if (activeWatchdogTimer !== null) {
    window.clearTimeout(activeWatchdogTimer);
    activeWatchdogTimer = null;
  }
}

function revokeActiveBlobUrl() {
  if (activeBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(activeBlobUrl);
    } catch {
      // ignore
    }
  }
  activeBlobUrl = null;
}

/**
 * Call synchronously inside user click/tap handlers so Chrome/Safari/iOS unlock
 * future async `<audio>` / `AudioContext` playback and pre-enumerate voices.
 */
export function unlockLiveAudio(): void {
  if (typeof window === 'undefined') return;
  routeAudioToLoudspeaker();
  try {
    const el = getOrCreateAudioElement();
    if (el) {
      el.muted = false;
      el.volume = 1;
      if (!el.src || el.paused) {
        isSilentUnlockPlayback = true;
        el.onended = () => {
          isSilentUnlockPlayback = false;
        };
        el.onerror = () => {
          isSilentUnlockPlayback = false;
        };
        el.src = SILENT_WAV_DATA_URI;
        const p = el.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            isSilentUnlockPlayback = false;
          });
        }
      }
    }
  } catch {
    isSilentUnlockPlayback = false;
  }

  try {
    const rtcEl = getOrCreateRemoteWebRtcAudioElement();
    if (rtcEl && !(rtcEl as HTMLMediaElement).srcObject) {
      rtcEl.muted = false;
      rtcEl.volume = 1;
    }
  } catch {
    // ignore
  }

  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // ignore
  }

  try {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices?.();
    }
  } catch {
    // ignore
  }
}

export function cancelLiveAudio(options?: { preserveAudioSession?: boolean }): void {
  playbackGen += 1;
  clearTimers();

  const waiter = activeCancelWaiter;
  activeCancelWaiter = null;
  if (waiter) {
    try {
      waiter();
    } catch {
      // ignore
    }
  }

  if (persistentAudioEl && !isSilentUnlockPlayback) {
    try {
      persistentAudioEl.onended = null;
      persistentAudioEl.onerror = null;
      persistentAudioEl.pause?.();
      persistentAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
  }
  revokeActiveBlobUrl();

  if (activeBufferSource) {
    try {
      activeBufferSource.onended = null;
      activeBufferSource.stop();
      activeBufferSource.disconnect();
    } catch {
      // ignore
    }
    activeBufferSource = null;
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      if (!options?.preserveAudioSession) {
        routeAudioToLoudspeaker();
      }
      const ss = window.speechSynthesis;
      if (ss.speaking || ss.pending) {
        ss.cancel();
      }
    } catch {
      // ignore
    }
  }
  activeUtterance = null;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function playViaAudioContext(
  bytes: Uint8Array,
  gen: number
): Promise<{ played: boolean; blockedByAutoplay?: boolean; error?: string }> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    return { played: false, error: 'audiocontext_unavailable' };
  }
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') {
      return { played: false, blockedByAutoplay: true, error: 'audiocontext_suspended' };
    }
    const arrayCopy = bytes.slice().buffer;
    const decoded = await ctx.decodeAudioData(arrayCopy);
    if (gen !== playbackGen) {
      return { played: false };
    }
    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.connect(ctx.destination);
      activeBufferSource = source;
      let done = false;
      const finishCtx = () => {
        if (done) return;
        done = true;
        if (activeCancelWaiter === finishCtx) {
          activeCancelWaiter = null;
        }
        if (activeBufferSource === source) {
          activeBufferSource = null;
        }
        resolve();
      };
      activeCancelWaiter = finishCtx;
      source.onended = finishCtx;
      source.start(0);
    });
    if (gen !== playbackGen) {
      return { played: false };
    }
    return { played: true };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const blocked = name === 'NotAllowedError' || ctx.state === 'suspended';
    return {
      played: false,
      blockedByAutoplay: blocked,
      error: err instanceof Error ? err.message : 'audiocontext_failed',
    };
  }
}

export async function playBase64Audio(
  audioBase64: string,
  mimeType: string,
  gen: number,
  options?: { preserveAudioSession?: boolean }
): Promise<{ played: boolean; blockedByAutoplay?: boolean; error?: string }> {
  if (gen !== playbackGen) {
    return { played: false };
  }

  let bytes: Uint8Array;
  try {
    bytes = base64ToUint8Array(audioBase64);
  } catch (err) {
    return {
      played: false,
      error: err instanceof Error ? err.message : 'invalid_base64_audio',
    };
  }

  const el = getOrCreateAudioElement();
  const canBlob =
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function';

  if (el && canBlob) {
    const blob = new Blob([bytes.slice()], { type: mimeType || 'audio/mpeg' });
    const blobUrl = URL.createObjectURL(blob);
    revokeActiveBlobUrl();
    activeBlobUrl = blobUrl;

    let cancelEl: (() => void) | null = null;
    try {
      isSilentUnlockPlayback = false;
      const finished = new Promise<'ended' | 'error' | 'cancelled'>((resolve) => {
        let done = false;
        const finish = (state: 'ended' | 'error' | 'cancelled') => {
          if (done) return;
          done = true;
          if (activeCancelWaiter === cancelEl) {
            activeCancelWaiter = null;
          }
          resolve(state);
        };
        cancelEl = () => finish('cancelled');
        activeCancelWaiter = cancelEl;
        el.onended = () => finish('ended');
        el.onerror = () => finish('error');
      });
      el.muted = false;
      el.volume = 1;
      if (!options?.preserveAudioSession) {
        routeAudioToLoudspeaker();
      }
      await preferLoudspeakerSink(el);
      if (gen !== playbackGen) {
        if (cancelEl) {
          (cancelEl as () => void)();
        }
        return { played: false };
      }
      el.src = blobUrl;
      await el.play();
      if (gen !== playbackGen) {
        if (cancelEl) {
          (cancelEl as () => void)();
        }
        return { played: false };
      }
      const outcome = await finished;
      if (outcome === 'ended') {
        revokeActiveBlobUrl();
        return { played: true };
      }
      if (outcome === 'cancelled') {
        revokeActiveBlobUrl();
        return { played: false };
      }
    } catch (err) {
      if (cancelEl && activeCancelWaiter === cancelEl) {
        activeCancelWaiter = null;
      }
      revokeActiveBlobUrl();
      const name = err instanceof Error ? err.name : '';
      const ctxAttempt = await playViaAudioContext(bytes, gen);
      if (ctxAttempt.played) {
        return ctxAttempt;
      }
      if (name === 'NotAllowedError' || ctxAttempt.blockedByAutoplay) {
        return {
          played: false,
          blockedByAutoplay: true,
          error: err instanceof Error ? err.message : 'autoplay_blocked',
        };
      }
      return {
        played: false,
        error: err instanceof Error ? err.message : 'audio_play_error',
      };
    } finally {
      if (activeBlobUrl === blobUrl) {
        revokeActiveBlobUrl();
      }
    }
  }

  return playViaAudioContext(bytes, gen);
}

function pickPreferredVoice(locale: Locale): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices?.() ?? [];
  if (voices.length === 0) return null;
  const prefix = locale === 'es' ? 'es' : 'en';
  const localMatch = voices.find(
    (v) => v.lang?.toLowerCase().startsWith(prefix) && v.localService
  );
  if (localMatch) return localMatch;
  const anyMatch = voices.find((v) => v.lang?.toLowerCase().startsWith(prefix));
  return anyMatch ?? null;
}

export async function speakWithBrowserTts(
  spokenText: string,
  locale: Locale,
  gen: number,
  options?: { preserveAudioSession?: boolean }
): Promise<{ played: boolean; error?: string }> {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof window.SpeechSynthesisUtterance === 'undefined'
  ) {
    return { played: false, error: 'speech_synthesis_unavailable' };
  }

  if (!options?.preserveAudioSession) {
    routeAudioToLoudspeaker();
  }
  const ss = window.speechSynthesis;
  if (ss.speaking || ss.pending) {
    try {
      ss.cancel();
    } catch {
      // ignore
    }
    await new Promise<void>((r) => window.setTimeout(r, 80));
  }
  if (gen !== playbackGen) {
    return { played: false };
  }

  return new Promise<{ played: boolean; error?: string }>((resolve) => {
    let settled = false;
    let started = false;

    const finish = (res: { played: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimers();
      if (activeCancelWaiter === cancelTts) {
        activeCancelWaiter = null;
      }
      if (activeUtterance === utt) {
        activeUtterance = null;
      }
      resolve(res);
    };
    const cancelTts = () => finish({ played: false });
    activeCancelWaiter = cancelTts;

    const utt = new window.SpeechSynthesisUtterance(spokenText);
    activeUtterance = utt;
    utt.lang = locale === 'es' ? 'es-ES' : 'en-US';
    utt.rate = 1.0;
    utt.volume = 1.0;
    const preferred = pickPreferredVoice(locale);
    if (preferred) {
      utt.voice = preferred;
    }

    utt.onstart = () => {
      started = true;
    };
    utt.onend = () => {
      finish({ played: true });
    };
    utt.onerror = (ev: Event & { error?: string }) => {
      finish({ played: false, error: ev?.error ?? 'speech_synthesis_error' });
    };

    try {
      ss.resume?.();
      ss.speak(utt);
    } catch (err) {
      finish({
        played: false,
        error: err instanceof Error ? err.message : 'speech_synthesis_throw',
      });
      return;
    }

    // Chromium workaround for paused long utterances + startup watchdog
    activeKeepaliveTimer = window.setInterval(() => {
      if (gen !== playbackGen) {
        finish({ played: false });
        return;
      }
      if (ss.paused) {
        ss.resume?.();
      }
    }, 9000);

    activeWatchdogTimer = window.setTimeout(() => {
      if (!settled && !started && !ss.speaking && !ss.pending) {
        finish({ played: false, error: 'browser_tts_did_not_start' });
      }
    }, 2500);
  });
}

export async function speakAssistantText(
  rawText: string,
  options: SpeakAssistantOptions
): Promise<SpeakAssistantOutcome> {
  const preserveAudioSession = Boolean(options.preserveAudioSession);
  cancelLiveAudio({ preserveAudioSession });
  if (!preserveAudioSession) {
    routeAudioToLoudspeaker();
  }
  const gen = playbackGen;
  const spoken = stripForSpeech(rawText);
  if (!spoken) {
    return { played: false, engine: 'none' };
  }

  lastBlockedAudio = null;

  if (options.synthesizeSpeech) {
    const speech = await options.synthesizeSpeech(spoken, options.locale);
    if (gen !== playbackGen) {
      return { played: false, engine: 'none' };
    }
    if (speech?.audioBase64) {
      const modelLabel = `${speech.model} (${speech.voice})`;
      const playRes = await playBase64Audio(speech.audioBase64, speech.mimeType, gen, {
        preserveAudioSession,
      });
      if (gen !== playbackGen) {
        return { played: false, engine: 'ai_tts', modelLabel };
      }
      if (playRes.played) {
        return { played: true, engine: 'ai_tts', modelLabel };
      }
      if (playRes.blockedByAutoplay) {
        lastBlockedAudio = {
          audioBase64: speech.audioBase64,
          mimeType: speech.mimeType,
          text: spoken,
          locale: options.locale,
          modelLabel,
        };
        return {
          played: false,
          engine: 'ai_tts',
          modelLabel,
          blockedByAutoplay: true,
          error: playRes.error,
        };
      }
    }
  }

  const ttsRes = await speakWithBrowserTts(spoken, options.locale, gen, {
    preserveAudioSession,
  });
  return {
    played: ttsRes.played,
    engine: 'browser_tts',
    modelLabel: options.locale === 'es' ? 'Voz navegador' : 'Browser Voice',
    error: ttsRes.error,
  };
}

export async function replayLastBlockedAudio(): Promise<SpeakAssistantOutcome> {
  const cached = lastBlockedAudio;
  if (!cached) {
    return { played: false, engine: 'none' };
  }
  cancelLiveAudio();
  routeAudioToLoudspeaker();
  try {
    const rtcEl = getOrCreateRemoteWebRtcAudioElement();
    if (rtcEl && !(rtcEl as HTMLMediaElement).srcObject) {
      rtcEl.muted = false;
      rtcEl.volume = 1;
    }
  } catch {
    // ignore
  }

  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // ignore
  }
  const gen = playbackGen;
  const playRes = await playBase64Audio(cached.audioBase64, cached.mimeType, gen);
  if (playRes.played) {
    lastBlockedAudio = null;
    return { played: true, engine: 'ai_tts', modelLabel: cached.modelLabel };
  }
  const fallback = await speakWithBrowserTts(cached.text, cached.locale, gen);
  if (fallback.played) {
    lastBlockedAudio = null;
  }
  return {
    played: fallback.played,
    engine: 'browser_tts',
    modelLabel: cached.locale === 'es' ? 'Voz navegador' : 'Browser Voice',
    blockedByAutoplay: playRes.blockedByAutoplay,
    error: fallback.error ?? playRes.error,
  };
}

export async function attachRemoteWebRtcAudio(
  stream: MediaStream,
  options?: { boost?: boolean; muted?: boolean }
): Promise<{
  played: boolean;
  blockedByAutoplay?: boolean;
  error?: string;
  element: HTMLAudioElement | null;
  boostActive?: boolean;
}> {
  const el = getOrCreateRemoteWebRtcAudioElement();
  if (!el) {
    return { played: false, element: null };
  }
  clearRemoteTrackUnmuteListeners();
  clearRemoteDeviceChangeListener();
  teardownRemoteBoostGraph();
  remoteWebRtcStream = stream;
  remoteBoostEnabled = Boolean(options?.boost);
  remoteOutputMuted = Boolean(options?.muted);

  el.onended = null;
  el.onerror = null;
  el.autoplay = true;
  el.muted = remoteOutputMuted;
  el.volume = 1;
  (el as HTMLMediaElement).srcObject = stream;

  const tracks = typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks() : [];
  for (const track of tracks) {
    if (typeof track.addEventListener === 'function') {
      const onUnmute = () => {
        if ((el as HTMLMediaElement).srcObject === stream && el.paused) {
          void el
            .play()
            .then(() => {
              if (remoteBoostEnabled) {
                applyRemoteBoostGraph(stream, el);
              }
            })
            .catch(() => {});
        }
      };
      track.addEventListener('unmute', onUnmute);
      remoteTrackUnmuteCleanups.push(() => {
        track.removeEventListener?.('unmute', onUnmute);
      });
    }
  }

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.addEventListener === 'function'
  ) {
    const onDeviceChange = () => {
      if (remoteWebRtcAudioEl && (remoteWebRtcAudioEl as HTMLMediaElement).srcObject === stream) {
        void preferLoudspeakerSink(remoteWebRtcAudioEl);
      }
    };
    navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);
    remoteDeviceChangeCleanup = () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }

  await preferLoudspeakerSink(el);
  try {
    await el.play();
    const boostActive = remoteBoostEnabled ? applyRemoteBoostGraph(stream, el) : false;
    if (!boostActive) {
      el.muted = remoteOutputMuted;
    }
    return { played: true, element: el, boostActive };
  } catch (err) {
    return {
      played: false,
      blockedByAutoplay: true,
      error: err instanceof Error ? err.message : 'audio_play_failed',
      element: el,
      boostActive: false,
    };
  }
}

export function setRemoteAudioBoost(enabled: boolean): boolean {
  remoteBoostEnabled = enabled;
  if (remoteWebRtcAudioEl && remoteWebRtcStream) {
    if (enabled) {
      return applyRemoteBoostGraph(remoteWebRtcStream, remoteWebRtcAudioEl);
    }
    teardownRemoteBoostGraph();
    remoteWebRtcAudioEl.muted = remoteOutputMuted;
    remoteWebRtcAudioEl.volume = 1;
    return false;
  }
  return false;
}

export function setRemoteAudioMuted(muted: boolean): void {
  remoteOutputMuted = muted;
  if (remoteBoostGain) {
    remoteBoostGain.gain.value = muted ? 0 : REMOTE_BOOST_GAIN;
    if (remoteWebRtcAudioEl) {
      remoteWebRtcAudioEl.muted = true;
    }
    return;
  }
  if (remoteWebRtcAudioEl) {
    remoteWebRtcAudioEl.muted = muted;
  }
}

export async function kickRemoteAudioRoute(): Promise<boolean> {
  try {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      await ctx.resume().catch(() => {});
    }
    if (
      ctx &&
      ctx.state === 'running' &&
      typeof ctx.createBuffer === 'function' &&
      typeof ctx.createBufferSource === 'function'
    ) {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    }
  } catch {
    // ignore wake-up errors
  }

  if (!remoteWebRtcAudioEl || !remoteWebRtcStream) {
    return false;
  }

  const el = remoteWebRtcAudioEl;
  const stream = remoteWebRtcStream;
  try {
    (el as HTMLMediaElement).srcObject = null;
    (el as HTMLMediaElement).srcObject = stream;
    await preferLoudspeakerSink(el);
    await el.play();
    const boostActive = remoteBoostEnabled ? applyRemoteBoostGraph(stream, el) : false;
    if (!boostActive) {
      el.muted = remoteOutputMuted;
    }
    return true;
  } catch {
    return false;
  }
}

export function detachRemoteWebRtcAudio(): void {
  isSilentUnlockPlayback = false;
  clearRemoteTrackUnmuteListeners();
  clearRemoteDeviceChangeListener();
  teardownRemoteBoostGraph();
  remoteWebRtcStream = null;
  remoteBoostEnabled = false;
  remoteOutputMuted = false;

  if (remoteWebRtcAudioEl) {
    try {
      remoteWebRtcAudioEl.onended = null;
      remoteWebRtcAudioEl.onerror = null;
      remoteWebRtcAudioEl.pause?.();
      (remoteWebRtcAudioEl as HTMLMediaElement).srcObject = null;
      remoteWebRtcAudioEl.muted = false;
    } catch {
      // ignore
    }
  }
  if (persistentAudioEl) {
    persistentAudioEl.muted = false;
  }
  // Step down from iOS telephony category cleanly (deferred reset avoids WebKit coalescing)
  setAudioSessionMode('playback');
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    audioSessionResetTimer = window.setTimeout(() => {
      audioSessionResetTimer = null;
      setAudioSessionMode('auto');
    }, 50);
  } else {
    setAudioSessionMode('auto');
  }
}
