import { useCallback, useEffect, useRef, useState } from 'react';
import {
  apiClient,
  isBase44Mode,
  type AskSpeechResult,
  type CameraVisionResult,
  type DetectedLocationContext,
  type LiveVoiceSessionResult,
} from '../api/client';
import type { Locale } from '../i18n/translations';
import {
  attachRemoteWebRtcAudio,
  cancelLiveAudio,
  detachRemoteWebRtcAudio,
  getSharedAudioContext,
  hasExternalAudioOutput,
  inferSpeechLocaleFromText,
  isMobileHandset,
  kickRemoteAudioRoute,
  prepareAudioSessionForListening,
  replayLastBlockedAudio,
  routeAudioToLoudspeaker,
  setAudioSessionMode,
  setRemoteAudioBoost,
  setRemoteAudioMuted,
  speakAssistantText,
  stripForSpeech,
  unlockLiveAudio,
  waitForAudioRouteSwitch,
} from './liveAudioPlayer';

export { stripForSpeech };

export type LiveVoicePhase = 'off' | 'listening' | 'thinking' | 'speaking' | 'error';
export type LiveVoiceTransport = 'off' | 'webrtc' | 'fallback';
export type LiveAudioOutputMode = 'loudspeaker' | 'webrtc';

export type RealtimeParsedEvent =
  | { kind: 'user_speech_started' }
  | { kind: 'user_speech_stopped' }
  | { kind: 'user_transcript_delta'; delta: string }
  | { kind: 'user_transcript'; text: string }
  | { kind: 'assistant_speaking_started' }
  | { kind: 'assistant_speaking_stopped' }
  | { kind: 'assistant_transcript_delta'; responseId: string; delta: string }
  | { kind: 'assistant_transcript_done'; responseId: string; text: string }
  | { kind: 'error'; message: string }
  | { kind: 'ignored' };

export function parseRealtimeServerEvent(raw: string): RealtimeParsedEvent {
  try {
    const evt = JSON.parse(raw) as Record<string, unknown>;
    const type = typeof evt.type === 'string' ? evt.type : '';
    const responseId =
      typeof evt.response_id === 'string' && evt.response_id
        ? evt.response_id
        : typeof evt.item_id === 'string' && evt.item_id
        ? evt.item_id
        : 'live';

    switch (type) {
      case 'input_audio_buffer.speech_started':
        return { kind: 'user_speech_started' };
      case 'input_audio_buffer.speech_stopped':
        return { kind: 'user_speech_stopped' };
      case 'session.input_transcript.delta': {
        const delta = typeof evt.delta === 'string' ? evt.delta : '';
        return delta.length > 0 ? { kind: 'user_transcript_delta', delta } : { kind: 'ignored' };
      }
      case 'session.input_transcript.done':
      case 'session.input_transcript.completed':
      case 'conversation.item.input_audio_transcription.completed': {
        const text = typeof evt.transcript === 'string' ? evt.transcript.trim() : '';
        return text ? { kind: 'user_transcript', text } : { kind: 'ignored' };
      }
      case 'session.output_transcript.delta': {
        const delta = typeof evt.delta === 'string' ? evt.delta : '';
        const oaliveId = responseId !== 'live' ? responseId : 'oalive';
        return delta.length > 0
          ? { kind: 'assistant_transcript_delta', responseId: oaliveId, delta }
          : { kind: 'ignored' };
      }
      case 'session.output_transcript.done':
      case 'session.output_transcript.completed': {
        const text = typeof evt.transcript === 'string' ? evt.transcript.trim() : '';
        const oaliveId = responseId !== 'live' ? responseId : 'oalive';
        return text
          ? { kind: 'assistant_transcript_done', responseId: oaliveId, text }
          : { kind: 'ignored' };
      }
      case 'response.audio_transcript.delta':
      case 'response.output_audio_transcript.delta': {
        const delta = typeof evt.delta === 'string' ? evt.delta : '';
        return delta.length > 0
          ? { kind: 'assistant_transcript_delta', responseId, delta }
          : { kind: 'ignored' };
      }
      case 'response.audio_transcript.done':
      case 'response.output_audio_transcript.done': {
        const text = typeof evt.transcript === 'string' ? evt.transcript.trim() : '';
        return text ? { kind: 'assistant_transcript_done', responseId, text } : { kind: 'ignored' };
      }
      case 'output_audio_buffer.started':
      case 'response.audio.delta':
      case 'response.output_audio.delta':
        return { kind: 'assistant_speaking_started' };
      case 'output_audio_buffer.stopped':
      case 'response.done':
        return { kind: 'assistant_speaking_stopped' };
      case 'info':
      case 'session.usage.updated':
        return { kind: 'ignored' };
      case 'error': {
        const errObj =
          evt.error && typeof evt.error === 'object'
            ? (evt.error as Record<string, unknown>)
            : null;
        const code = typeof errObj?.code === 'string' ? errObj.code : '';
        const param = typeof errObj?.param === 'string' ? errObj.param : '';
        const msg =
          typeof errObj?.message === 'string'
            ? errObj.message
            : typeof evt.message === 'string'
            ? evt.message
            : 'Realtime session error';
        if (
          code === 'responses_validation_failed' ||
          param === 'session.delegation.responses' ||
          code === 'event_not_allowed' ||
          (/mcp server/i.test(msg) && /\b424\b/.test(msg))
        ) {
          return { kind: 'ignored' };
        }
        return { kind: 'error', message: msg };
      }
      default:
        return { kind: 'ignored' };
    }
  } catch {
    return { kind: 'ignored' };
  }
}

interface SpeechAlternativeLike {
  transcript: string;
}

interface SpeechResultLike {
  0?: SpeechAlternativeLike;
  isFinal?: boolean;
}

interface SpeechEventLike {
  results: ArrayLike<SpeechResultLike>;
  resultIndex?: number;
}

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

type SpeechRecCtorLike = new () => SpeechRecLike;

interface WindowLiveVoice extends Window {
  SpeechRecognition?: SpeechRecCtorLike;
  webkitSpeechRecognition?: SpeechRecCtorLike;
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

function getSpeechCtor(): SpeechRecCtorLike | null {
  if (typeof window === 'undefined') return null;
  const w = window as WindowLiveVoice;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface UseLiveVoiceOptions {
  locale: Locale;
  onFinalTranscript: (text: string) => Promise<string | null>;
  synthesizeSpeech?: (text: string, locale: Locale) => Promise<AskSpeechResult | null>;
  selectedSiteId?: string;
  selectedAuditId?: string | null;
  getRecentHistory?: () => Array<{ role: 'user' | 'assistant'; text: string }>;
  getCameraVision?: () => CameraVisionResult | null;
  prepareFreshCameraVision?: () => Promise<CameraVisionResult | null>;
  getDetectedLocation?: () => DetectedLocationContext | null;
  getCameraLiveActive?: () => boolean;
  getUploadedPhotoName?: () => string | null;
  getActiveTab?: () => string;
  createWebRtcSession?: (params: {
    sdp: string;
    selectedSiteId?: string;
    selectedAuditId?: string | null;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    cameraVision?: CameraVisionResult | null;
    detectedLocation?: DetectedLocationContext | null;
    cameraLiveActive?: boolean;
    uploadedPhotoName?: string | null;
    activeTab?: string;
  }) => Promise<LiveVoiceSessionResult | null>;
  endWebRtcSession?: (sessionId: string) => Promise<void>;
  onWebRtcReady?: (info: { vision: CameraVisionResult | null; isContextRefresh: boolean }) => void;
  onUserLiveTranscript?: (text: string) => void;
  onUserLiveDelta?: (turnId: string, delta: string) => void;
  onUserLiveDone?: (turnId: string, fullText: string) => void;
  onAssistantLiveDelta?: (responseId: string, delta: string) => void;
  onAssistantLiveDone?: (responseId: string, fullText: string) => void;
}

export interface UseLiveVoiceResult {
  sttSupported: boolean;
  ttsSupported: boolean;
  phase: LiveVoicePhase;
  transport: LiveVoiceTransport;
  audioMode: LiveAudioOutputMode;
  speakerBoost: boolean;
  mobileHandset: boolean;
  tapToSpeakNeeded: boolean;
  canUseLoudspeakerMode: boolean;
  active: boolean;
  muted: boolean;
  micMuted: boolean;
  micLevel: number;
  interimTranscript: string;
  voiceEngineLabel: string | null;
  audioBlockedText: string | null;
  error: string | null;
  startLive: (overrideMode?: LiveAudioOutputMode) => void;
  stopLive: () => void;
  interruptAndListen: () => void;
  toggleMute: () => void;
  toggleMicMute: () => void;
  switchAudioMode: (nextMode: LiveAudioOutputMode) => void;
  toggleSpeakerBoost: () => void;
  refreshAudioRoute: () => void;
  resumeTapToSpeak: () => void;
  replayBlockedAudio: () => void;
  speakText: (rawText: string) => Promise<void>;
  speakProactiveUpdate: (rawText: string, ttsLocale?: Locale) => Promise<void>;
  sendLiveText: (text: string) => boolean;
  restartLiveWithFreshContext: (silentRefresh?: boolean) => void;
}

async function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 600): Promise<void> {
  if (pc.iceGatheringState === 'complete') {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      pc.removeEventListener?.('icegatheringstatechange', onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') {
        done();
      }
    };
    const timer = window.setTimeout(done, timeoutMs);
    pc.addEventListener?.('icegatheringstatechange', onChange);
  });
}

/**
 * Hands-free two-way LIVE voice loop:
 * - Primary path (Base44 Cloud): True full-duplex WebRTC session via
 *   `base44.asServiceRole.voice.createSession` (`gpt_live_1` + `gpt_6_luna` + `oai-events`),
 *   enabling zero-turn-delay audio and genuine barge-in interruption.
 * - Fallback path (local preview / unsupported WebRTC): Turn-based SpeechRecognition -> AI -> audio.
 */
export function useLiveVoiceConversation({
  locale,
  onFinalTranscript,
  synthesizeSpeech,
  selectedSiteId,
  selectedAuditId,
  getRecentHistory,
  getCameraVision,
  prepareFreshCameraVision,
  getDetectedLocation,
  getCameraLiveActive,
  getUploadedPhotoName,
  getActiveTab,
  createWebRtcSession,
  endWebRtcSession,
  onWebRtcReady,
  onUserLiveTranscript,
  onUserLiveDelta,
  onUserLiveDone,
  onAssistantLiveDelta,
  onAssistantLiveDone,
}: UseLiveVoiceOptions): UseLiveVoiceResult {
  const [sttSupported, setSttSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [phase, setPhase] = useState<LiveVoicePhase>('off');
  const [transport, setTransport] = useState<LiveVoiceTransport>('off');
  const [mobileHandset, setMobileHandset] = useState(() => isMobileHandset());
  const [canUseLoudspeakerMode, setCanUseLoudspeakerMode] = useState(
    () => getSpeechCtor() !== null
  );
  const [audioMode, setAudioMode] = useState<LiveAudioOutputMode>(() =>
    isMobileHandset() && getSpeechCtor() !== null ? 'loudspeaker' : 'webrtc'
  );
  const [speakerBoost, setSpeakerBoost] = useState(() => isMobileHandset());
  const [tapToSpeakNeeded, setTapToSpeakNeeded] = useState(false);
  const [muted, setMuted] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceEngineLabel, setVoiceEngineLabel] = useState<string | null>(null);
  const [audioBlockedText, setAudioBlockedText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeRef = useRef(false);
  const phaseRef = useRef<LiveVoicePhase>('off');
  const transportRef = useRef<LiveVoiceTransport>('off');
  const audioModeRef = useRef<LiveAudioOutputMode>(audioMode);
  const speakerBoostRef = useRef(speakerBoost);
  const hasHeadsetRef = useRef(false);
  const userChoseModeRef = useRef(false);
  const aiSpeakingGatedMicRef = useRef(false);
  const micUngateTimerRef = useRef<number | null>(null);
  const mutedRef = useRef(false);
  const micMutedRef = useRef(false);

  // Fallback SpeechRecognition refs
  const recRef = useRef<SpeechRecLike | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const speechPulseUntilRef = useRef(0);
  const pulseTickRef = useRef(0);
  const restartTimerRef = useRef<number | null>(null);
  const consecutiveErrRef = useRef(0);
  const fastEmptyRestartsRef = useRef(0);

  // WebRTC Full-Duplex refs
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const analyserSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserNodeRef = useRef<AnalyserNode | null>(null);
  const analyserTimerRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const connectWatchdogRef = useRef<number | null>(null);
  const webrtcConnectedRef = useRef(false);
  const liveSubtitleRef = useRef<{ responseId: string; text: string }>({
    responseId: '',
    text: '',
  });
  const turnSeqRef = useRef(0);
  const liveUserTurnRef = useRef<{ turnId: string; text: string }>({ turnId: '', text: '' });
  const liveAssistantTurnRef = useRef<{ responseId: string; text: string }>({
    responseId: '',
    text: '',
  });
  const userTurnTimerRef = useRef<number | null>(null);
  const userTurnTimerShortRef = useRef(false);
  const assistantTurnTimerRef = useRef<number | null>(null);

  const onFinalRef = useRef(onFinalTranscript);
  onFinalRef.current = onFinalTranscript;
  const synthRef = useRef(
    synthesizeSpeech ?? ((text: string, loc: Locale) => apiClient.synthesizeAskSpeech(text, loc))
  );
  synthRef.current =
    synthesizeSpeech ?? ((text: string, loc: Locale) => apiClient.synthesizeAskSpeech(text, loc));
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const siteIdRef = useRef(selectedSiteId);
  siteIdRef.current = selectedSiteId;
  const auditIdRef = useRef(selectedAuditId);
  auditIdRef.current = selectedAuditId;
  const historyRef = useRef(getRecentHistory);
  historyRef.current = getRecentHistory;
  const cameraVisionRef = useRef(getCameraVision);
  cameraVisionRef.current = getCameraVision;
  const prepareVisionRef = useRef(prepareFreshCameraVision);
  prepareVisionRef.current = prepareFreshCameraVision;
  const detectedLocationRef = useRef(getDetectedLocation);
  detectedLocationRef.current = getDetectedLocation;
  const cameraLiveActiveRef = useRef(getCameraLiveActive);
  cameraLiveActiveRef.current = getCameraLiveActive;
  const uploadedPhotoNameRef = useRef(getUploadedPhotoName);
  uploadedPhotoNameRef.current = getUploadedPhotoName;
  const activeTabRef = useRef(getActiveTab);
  activeTabRef.current = getActiveTab;
  const onWebRtcReadyRef = useRef(onWebRtcReady);
  onWebRtcReadyRef.current = onWebRtcReady;

  const createWebRtcRef = useRef(
    createWebRtcSession ??
      ((p: Parameters<typeof apiClient.createLiveVoiceSession>[0]) =>
        apiClient.createLiveVoiceSession(p))
  );
  createWebRtcRef.current =
    createWebRtcSession ??
    ((p: Parameters<typeof apiClient.createLiveVoiceSession>[0]) =>
      apiClient.createLiveVoiceSession(p));
  const hasCustomWebRtcRef = useRef(Boolean(createWebRtcSession));
  hasCustomWebRtcRef.current = Boolean(createWebRtcSession);

  const endWebRtcRef = useRef(
    endWebRtcSession ?? ((sid: string) => apiClient.endLiveVoiceSession(sid))
  );
  endWebRtcRef.current = endWebRtcSession ?? ((sid: string) => apiClient.endLiveVoiceSession(sid));

  const onUserLiveRef = useRef(onUserLiveTranscript);
  onUserLiveRef.current = onUserLiveTranscript;
  const onUserDeltaRef = useRef(onUserLiveDelta);
  onUserDeltaRef.current = onUserLiveDelta;
  const onUserDoneRef = useRef(onUserLiveDone);
  onUserDoneRef.current = onUserLiveDone;
  const onAssistantDeltaRef = useRef(onAssistantLiveDelta);
  onAssistantDeltaRef.current = onAssistantLiveDelta;
  const onAssistantDoneRef = useRef(onAssistantLiveDone);
  onAssistantDoneRef.current = onAssistantLiveDone;

  const setPhaseSync = useCallback((next: LiveVoicePhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const setTransportSync = useCallback((next: LiveVoiceTransport) => {
    transportRef.current = next;
    setTransport(next);
  }, []);

  useEffect(() => {
    const mobile = isMobileHandset();
    const hasSpeechRec = getSpeechCtor() !== null;
    const hasWebRtc =
      typeof window !== 'undefined' &&
      typeof RTCPeerConnection !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia);
    setMobileHandset(mobile);
    setCanUseLoudspeakerMode(hasSpeechRec);
    setSttSupported(hasWebRtc || hasSpeechRec);
    const hasAudio = typeof window !== 'undefined' && typeof window.Audio !== 'undefined';
    const hasSpeechSynth =
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof window.SpeechSynthesisUtterance !== 'undefined';
    setTtsSupported(hasWebRtc || hasAudio || hasSpeechSynth);

    const refreshHeadsetState = () => {
      void hasExternalAudioOutput().then((external) => {
        hasHeadsetRef.current = external;
        if (mobile && hasSpeechRec && !userChoseModeRef.current && !activeRef.current) {
          const nextMode: LiveAudioOutputMode = external ? 'webrtc' : 'loudspeaker';
          audioModeRef.current = nextMode;
          setAudioMode(nextMode);
        }
      });
    };
    refreshHeadsetState();
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.addEventListener === 'function'
    ) {
      navigator.mediaDevices.addEventListener('devicechange', refreshHeadsetState);
      return () => {
        navigator.mediaDevices?.removeEventListener?.('devicechange', refreshHeadsetState);
      };
    }
    return undefined;
  }, []);

  const stopVisualActivityPulse = useCallback(() => {
    if (meterTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    speechPulseUntilRef.current = 0;
    setMicLevel(0);
  }, []);

  const startVisualActivityPulse = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (meterTimerRef.current !== null) return;
    meterTimerRef.current = window.setInterval(() => {
      if (!activeRef.current || phaseRef.current !== 'listening') {
        setMicLevel(0);
        return;
      }
      pulseTickRef.current = (pulseTickRef.current + 1) % 6;
      const now = Date.now();
      if (now < speechPulseUntilRef.current) {
        const highPattern = [68, 84, 72, 88, 66, 78];
        setMicLevel(highPattern[pulseTickRef.current]!);
      } else {
        const idlePattern = [16, 22, 28, 24, 18, 26];
        setMicLevel(idlePattern[pulseTickRef.current]!);
      }
    }, 110);
  }, []);

  const stopWebRtcAnalyser = useCallback(() => {
    if (analyserTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearInterval(analyserTimerRef.current);
      analyserTimerRef.current = null;
    }
    if (analyserSourceRef.current) {
      try {
        analyserSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      analyserSourceRef.current = null;
    }
    if (analyserNodeRef.current) {
      try {
        analyserNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      analyserNodeRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const startWebRtcAnalyser = useCallback((stream: MediaStream) => {
    const ctx = getSharedAudioContext();
    if (
      !ctx ||
      typeof ctx.createMediaStreamSource !== 'function' ||
      typeof ctx.createAnalyser !== 'function'
    ) {
      return;
    }
    try {
      stopWebRtcAnalyser();
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        void ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserSourceRef.current = source;
      analyserNodeRef.current = analyser;
      const buf = new Uint8Array(analyser.frequencyBinCount);
      analyserTimerRef.current = window.setInterval(() => {
        if (!activeRef.current || micMutedRef.current || aiSpeakingGatedMicRef.current) {
          setMicLevel(0);
          return;
        }
        analyser.getByteTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i += 1) {
          const norm = (buf[i]! - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / buf.length);
        setMicLevel(Math.min(100, Math.round(rms * 280)));
      }, 85);
    } catch {
      // Optional meter
    }
  }, [stopWebRtcAnalyser]);

  const gateLocalMicForBoost = useCallback((gated: boolean) => {
    if (micUngateTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(micUngateTimerRef.current);
      micUngateTimerRef.current = null;
    }
    aiSpeakingGatedMicRef.current = gated;
    const stream = localStreamRef.current;
    if (stream) {
      for (const tr of stream.getAudioTracks()) {
        tr.enabled = gated ? false : !micMutedRef.current;
      }
    }
    if (gated) {
      setMicLevel(0);
    }
  }, []);

  const scheduleMicUngate = useCallback(() => {
    if (micUngateTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(micUngateTimerRef.current);
      micUngateTimerRef.current = null;
    }
    if (!aiSpeakingGatedMicRef.current) return;
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      micUngateTimerRef.current = window.setTimeout(() => {
        micUngateTimerRef.current = null;
        gateLocalMicForBoost(false);
      }, 220);
    } else {
      gateLocalMicForBoost(false);
    }
  }, [gateLocalMicForBoost]);

  const flushUserTurn = useCallback(() => {
    if (userTurnTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(userTurnTimerRef.current);
      userTurnTimerRef.current = null;
    }
    userTurnTimerShortRef.current = false;
    const { turnId, text } = liveUserTurnRef.current;
    liveUserTurnRef.current = { turnId: '', text: '' };
    const clean = text.trim();
    if (!clean) return;
    if (onUserDoneRef.current) {
      onUserDoneRef.current(turnId || `u-${++turnSeqRef.current}`, clean);
    } else if (!onUserDeltaRef.current) {
      onUserLiveRef.current?.(clean);
    }
  }, []);

  const scheduleUserTurnTrailingFlush = useCallback(() => {
    if (typeof window === 'undefined' || !liveUserTurnRef.current.text.trim()) {
      return;
    }
    if (userTurnTimerShortRef.current && userTurnTimerRef.current !== null) {
      return;
    }
    if (userTurnTimerRef.current !== null) {
      window.clearTimeout(userTurnTimerRef.current);
      userTurnTimerRef.current = null;
    }
    userTurnTimerShortRef.current = true;
    userTurnTimerRef.current = window.setTimeout(() => {
      flushUserTurn();
    }, 650);
  }, [flushUserTurn]);

  const flushAssistantTurn = useCallback(() => {
    if (assistantTurnTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(assistantTurnTimerRef.current);
      assistantTurnTimerRef.current = null;
    }
    const { responseId, text } = liveAssistantTurnRef.current;
    liveAssistantTurnRef.current = { responseId: '', text: '' };
    liveSubtitleRef.current = { responseId: '', text: '' };
    const clean = text.trim();
    if (clean && responseId) {
      onAssistantDoneRef.current?.(responseId, clean);
    }
    if (activeRef.current && transportRef.current === 'webrtc') {
      if (aiSpeakingGatedMicRef.current) {
        scheduleMicUngate();
      }
      setInterimTranscript('');
      if (phaseRef.current === 'speaking' || phaseRef.current === 'thinking') {
        setPhaseSync('listening');
      }
    }
  }, [scheduleMicUngate, setPhaseSync]);

  const cleanupWebRtc = useCallback(() => {
    if (connectWatchdogRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(connectWatchdogRef.current);
      connectWatchdogRef.current = null;
    }
    if (micUngateTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(micUngateTimerRef.current);
      micUngateTimerRef.current = null;
    }
    aiSpeakingGatedMicRef.current = false;
    webrtcConnectedRef.current = false;
    if (userTurnTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(userTurnTimerRef.current);
      userTurnTimerRef.current = null;
    }
    if (assistantTurnTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(assistantTurnTimerRef.current);
      assistantTurnTimerRef.current = null;
    }
    stopWebRtcAnalyser();

    const dc = dcRef.current;
    dcRef.current = null;
    if (dc) {
      try {
        dc.onmessage = null;
        dc.onopen = null;
        dc.onclose = null;
        dc.onerror = null;
        dc.close();
      } catch {
        // ignore
      }
    }

    const pc = pcRef.current;
    pcRef.current = null;
    if (pc) {
      try {
        pc.ontrack = null;
        pc.oniceconnectionstatechange = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {
        // ignore
      }
    }

    const localStream = localStreamRef.current;
    localStreamRef.current = null;
    if (localStream) {
      for (const tr of localStream.getTracks()) {
        try {
          tr.stop();
        } catch {
          // ignore
        }
      }
    }

    remoteStreamRef.current = null;
    detachRemoteWebRtcAudio();

    const sid = sessionIdRef.current;
    sessionIdRef.current = null;
    if (sid) {
      void endWebRtcRef.current(sid).catch(() => {});
    }

    liveSubtitleRef.current = { responseId: '', text: '' };
    liveUserTurnRef.current = { turnId: '', text: '' };
    liveAssistantTurnRef.current = { responseId: '', text: '' };
    micMutedRef.current = false;
    setMicMuted(false);
  }, [stopWebRtcAnalyser]);

  const clearTimersAndRec = useCallback(() => {
    if (restartTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (recRef.current) {
      try {
        recRef.current.onresult = null;
        recRef.current.onerror = null;
        recRef.current.onend = null;
        recRef.current.stop();
      } catch {
        try {
          recRef.current.abort?.();
        } catch {
          // ignore
        }
      }
      recRef.current = null;
    }
  }, []);

  const stopRecAndWaitForRelease = useCallback((maxWaitMs = 180): Promise<void> => {
    if (restartTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    const rec = recRef.current;
    if (!rec) {
      return Promise.resolve();
    }
    recRef.current = null;
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (typeof window !== 'undefined') {
          window.clearTimeout(timer);
        }
        resolve();
      };
      const timer = typeof window !== 'undefined' ? window.setTimeout(done, maxWaitMs) : 0;
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = done;
        rec.stop();
      } catch {
        try {
          rec.abort?.();
        } catch {
          // ignore
        }
        done();
      }
    });
  }, []);

  const stopLive = useCallback(() => {
    activeRef.current = false;
    fastEmptyRestartsRef.current = 0;
    clearTimersAndRec();
    cleanupWebRtc();
    cancelLiveAudio({ preserveAudioSession: true });
    stopVisualActivityPulse();
    setTapToSpeakNeeded(false);
    setInterimTranscript('');
    setAudioBlockedText(null);
    setTransportSync('off');
    setPhaseSync('off');
  }, [cleanupWebRtc, clearTimersAndRec, setPhaseSync, setTransportSync, stopVisualActivityPulse]);

  const startListeningTurnRef = useRef<() => void>(() => {});

  const speakAndContinue = useCallback(
    async (rawText: string, overrideLocale?: Locale) => {
      if (!activeRef.current || transportRef.current === 'webrtc') return;
      const spoken = stripForSpeech(rawText);
      stopVisualActivityPulse();
      await stopRecAndWaitForRelease(220);
      routeAudioToLoudspeaker();
      await waitForAudioRouteSwitch(110);

      if (!activeRef.current) return;

      if (mutedRef.current || !spoken) {
        setPhaseSync('listening');
        restartTimerRef.current = window.setTimeout(() => {
          if (activeRef.current) startListeningTurnRef.current();
        }, 180);
        return;
      }

      setAudioBlockedText(null);
      setError(null);
      setPhaseSync('speaking');

      const speechLocale = inferSpeechLocaleFromText(rawText, overrideLocale ?? localeRef.current);
      const outcome = await speakAssistantText(rawText, {
        locale: speechLocale,
        synthesizeSpeech: synthRef.current,
      });

      if (!activeRef.current || phaseRef.current !== 'speaking') {
        return;
      }

      setVoiceEngineLabel(
        outcome.modelLabel
          ? `Loudspeaker · ${outcome.modelLabel}`
          : 'Loudspeaker · Bottom Speaker'
      );

      if (outcome.blockedByAutoplay) {
        setAudioBlockedText(rawText);
        setError('Browser blocked autoplay audio. Tap "Play reply" to enable audio.');
        activeRef.current = false;
        setPhaseSync('error');
        return;
      }

      if (!outcome.played) {
        setError('Could not play audio automatically on this device; tap "Listen" on the message.');
      }

      setPhaseSync('listening');
      restartTimerRef.current = window.setTimeout(() => {
        if (activeRef.current) startListeningTurnRef.current();
      }, 220);
    },
    [setPhaseSync, stopRecAndWaitForRelease, stopVisualActivityPulse]
  );

  const startListeningTurn = useCallback(() => {
    if (!activeRef.current) return;
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      setError('Browser speech recognition is unavailable here; please use text chat.');
      activeRef.current = false;
      setTransportSync('off');
      setPhaseSync('error');
      return;
    }

    clearTimersAndRec();
    setTapToSpeakNeeded(false);
    setTransportSync('fallback');
    setVoiceEngineLabel('Loudspeaker · Bottom Speaker');
    prepareAudioSessionForListening();
    setPhaseSync('listening');
    setInterimTranscript('');
    startVisualActivityPulse();

    try {
      const rec = new Ctor();
      const navLang =
        typeof navigator !== 'undefined' && typeof navigator.language === 'string'
          ? navigator.language
          : '';
      const prefersEs = localeRef.current === 'es' || navLang.toLowerCase().startsWith('es');
      rec.lang = prefersEs ? (navLang.toLowerCase().startsWith('es') ? navLang : 'es-ES') : 'en-US';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      let handledFinal = false;
      let latestInterim = '';
      const startedAt = Date.now();

      const commitFinalSpeech = (text: string) => {
        if (handledFinal || !activeRef.current) return;
        handledFinal = true;
        fastEmptyRestartsRef.current = 0;
        consecutiveErrRef.current = 0;
        setInterimTranscript(text);
        stopVisualActivityPulse();
        void stopRecAndWaitForRelease(180);
        routeAudioToLoudspeaker();
        setPhaseSync('thinking');

        void onFinalRef
          .current(text)
          .then((replyText) => {
            if (!activeRef.current) return;
            setInterimTranscript('');
            if (replyText) {
              void speakAndContinue(replyText);
            } else {
              startListeningTurnRef.current();
            }
          })
          .catch(() => {
            if (!activeRef.current) return;
            setInterimTranscript('');
            startListeningTurnRef.current();
          });
      };

      rec.onresult = (ev) => {
        if (!activeRef.current || handledFinal) return;
        let interimText = '';
        let finalText = '';
        const len = ev.results?.length ?? 0;
        for (let i = 0; i < len; i += 1) {
          const res = ev.results[i];
          const txt = res?.[0]?.transcript ?? '';
          if (res?.isFinal === true) {
            finalText += txt;
          } else if (res?.isFinal === false) {
            interimText += txt;
          } else {
            finalText += txt;
          }
        }

        if (interimText.trim()) {
          latestInterim = interimText.trim();
          speechPulseUntilRef.current = Date.now() + 380;
          setInterimTranscript(latestInterim);
        }

        const cleanFinal = finalText.trim();
        if (cleanFinal) {
          commitFinalSpeech(cleanFinal);
        }
      };

      rec.onerror = (ev) => {
        if (!activeRef.current) return;
        const code = ev?.error ?? 'error';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setError('Microphone permission denied. Enable microphone access to use LIVE.');
          stopLive();
          setPhaseSync('error');
          return;
        }
        if (code === 'no-speech' || code === 'aborted') {
          return;
        }
        consecutiveErrRef.current += 1;
        if (consecutiveErrRef.current >= 3) {
          setError(`Continuous listening interrupted (${code}). Use text input or restart LIVE.`);
          stopLive();
          setPhaseSync('error');
        }
      };

      rec.onend = () => {
        if (!activeRef.current || handledFinal) return;
        if (latestInterim.trim().length >= 2) {
          commitFinalSpeech(latestInterim.trim());
          return;
        }
        if (phaseRef.current === 'listening' && transportRef.current === 'fallback') {
          if (Date.now() - startedAt < 350) {
            fastEmptyRestartsRef.current += 1;
            if (fastEmptyRestartsRef.current >= 2) {
              stopVisualActivityPulse();
              setTapToSpeakNeeded(true);
              setInterimTranscript('');
              return;
            }
          } else {
            fastEmptyRestartsRef.current = 0;
          }
          restartTimerRef.current = window.setTimeout(() => {
            if (activeRef.current && phaseRef.current === 'listening') {
              startListeningTurnRef.current();
            }
          }, 240);
        }
      };

      recRef.current = rec;
      rec.start();
    } catch {
      setError('Failed to start LIVE speech recognition.');
      stopLive();
      setPhaseSync('error');
    }
  }, [
    clearTimersAndRec,
    setPhaseSync,
    setTransportSync,
    speakAndContinue,
    startVisualActivityPulse,
    stopLive,
    stopRecAndWaitForRelease,
    stopVisualActivityPulse,
  ]);

  startListeningTurnRef.current = startListeningTurn;

  const startWebRtcLive = useCallback(async (isContextRefresh = false) => {
    setVoiceEngineLabel(isContextRefresh ? 'Updating LIVE context…' : 'Connecting LIVE…');
    setPhaseSync('thinking');

    // iOS 16.4+ WebKit sequence: auto -> getUserMedia -> play-and-record
    setAudioSessionMode('auto');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError('Microphone permission denied. Enable microphone access to use LIVE.');
        activeRef.current = false;
        setTransportSync('off');
        setPhaseSync('error');
        return;
      }
      if (getSpeechCtor()) {
        startListeningTurn();
        return;
      }
      setError('Unable to access microphone for LIVE voice.');
      activeRef.current = false;
      setPhaseSync('error');
      return;
    }

    if (!activeRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    setAudioSessionMode('play-and-record');
    localStreamRef.current = stream;

    let initialVision = cameraVisionRef.current?.() ?? null;
    if (!isContextRefresh && cameraLiveActiveRef.current?.() && prepareVisionRef.current) {
      setVoiceEngineLabel('Scanning live camera…');
      try {
        const freshVision = await Promise.race([
          prepareVisionRef.current().catch(() => null),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4500)),
        ]);
        if (freshVision) initialVision = freshVision;
      } catch {
        // Proceed with existing context
      }
    }

    if (!activeRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    let pc: RTCPeerConnection;
    let dc: RTCDataChannel;
    let resolvedSessionMeta: { voiceModel: string; voice: string } | null = null;
    const markWebRtcReady = () => {
      if (!activeRef.current || webrtcConnectedRef.current || !resolvedSessionMeta) {
        return;
      }
      webrtcConnectedRef.current = true;
      if (connectWatchdogRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(connectWatchdogRef.current);
        connectWatchdogRef.current = null;
      }
      setError(null);
      setTransportSync('webrtc');
      setVoiceEngineLabel(
        `WebRTC Live · ${resolvedSessionMeta.voiceModel} (${resolvedSessionMeta.voice})`
      );
      setPhaseSync('listening');
      onWebRtcReadyRef.current?.({ vision: initialVision, isContextRefresh });
    };

    try {
      pc = new RTCPeerConnection({
        iceServers: [
          { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
        ],
      });
      pcRef.current = pc;

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      dc = pc.createDataChannel('oai-events');
      dcRef.current = dc;

      pc.ontrack = (ev) => {
        const remoteStream = ev.streams?.[0] ?? new MediaStream([ev.track]);
        remoteStreamRef.current = remoteStream;
        void attachRemoteWebRtcAudio(remoteStream, {
          boost: speakerBoostRef.current,
          muted: mutedRef.current,
        }).then((res) => {
          if (!res.played && activeRef.current) {
            setAudioBlockedText('live-stream');
            setError('Tap "Enable Audio" to unmute live voice output.');
          }
        });
      };

      pc.oniceconnectionstatechange = () => {
        const ice = pc.iceConnectionState;
        if (ice === 'connected' || ice === 'completed') {
          markWebRtcReady();
        } else if (ice === 'failed' || ice === 'closed') {
          if (activeRef.current && transportRef.current === 'webrtc') {
            setError('Live WebRTC audio connection closed. Tap the orb to reconnect.');
            stopLive();
            setPhaseSync('error');
          }
        }
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'failed' || st === 'closed') {
          if (activeRef.current && transportRef.current === 'webrtc') {
            setError('Live WebRTC audio connection closed. Tap the orb to reconnect.');
            stopLive();
            setPhaseSync('error');
          }
        }
      };

      dc.onopen = () => {
        markWebRtcReady();
      };

      dc.onclose = () => {
        if (activeRef.current && webrtcConnectedRef.current && transportRef.current === 'webrtc') {
          setError('Live voice data channel disconnected. Tap the orb to reconnect.');
          stopLive();
          setPhaseSync('error');
        }
      };

      dc.onerror = () => {
        if (activeRef.current && webrtcConnectedRef.current && transportRef.current === 'webrtc') {
          setError('Live voice data channel error. Tap the orb to reconnect.');
          stopLive();
          setPhaseSync('error');
        }
      };

      dc.onmessage = (ev) => {
        if (!activeRef.current || typeof ev.data !== 'string') return;
        const parsed = parseRealtimeServerEvent(ev.data);
        switch (parsed.kind) {
          case 'user_speech_started':
            if (liveAssistantTurnRef.current.text) {
              flushAssistantTurn();
            }
            liveSubtitleRef.current = { responseId: '', text: '' };
            setInterimTranscript('');
            setPhaseSync('listening');
            break;
          case 'user_speech_stopped':
            if (userTurnTimerRef.current !== null && typeof window !== 'undefined') {
              window.clearTimeout(userTurnTimerRef.current);
              userTurnTimerRef.current = null;
            }
            userTurnTimerShortRef.current = false;
            if (liveUserTurnRef.current.text.trim() && typeof window !== 'undefined') {
              userTurnTimerRef.current = window.setTimeout(() => {
                flushUserTurn();
              }, 900);
            }
            setPhaseSync('thinking');
            break;
          case 'user_transcript_delta': {
            if (liveAssistantTurnRef.current.text) {
              flushAssistantTurn();
            }
            if (userTurnTimerRef.current !== null && typeof window !== 'undefined') {
              window.clearTimeout(userTurnTimerRef.current);
              userTurnTimerRef.current = null;
            }
            userTurnTimerShortRef.current = false;
            if (!liveUserTurnRef.current.turnId) {
              liveUserTurnRef.current.turnId = `u-${++turnSeqRef.current}`;
            }
            const turnId = liveUserTurnRef.current.turnId;
            liveUserTurnRef.current.text += parsed.delta;
            onUserDeltaRef.current?.(turnId, parsed.delta);
            setInterimTranscript(liveUserTurnRef.current.text.trim().slice(-140));
            setPhaseSync('listening');
            if (typeof window !== 'undefined') {
              userTurnTimerRef.current = window.setTimeout(() => {
                flushUserTurn();
                if (activeRef.current && phaseRef.current === 'listening') {
                  setPhaseSync('thinking');
                }
              }, 1600);
            }
            break;
          }
          case 'user_transcript': {
            if (userTurnTimerRef.current !== null && typeof window !== 'undefined') {
              window.clearTimeout(userTurnTimerRef.current);
              userTurnTimerRef.current = null;
            }
            userTurnTimerShortRef.current = false;
            const resolvedTurnId = liveUserTurnRef.current.turnId || `u-${++turnSeqRef.current}`;
            liveUserTurnRef.current = { turnId: '', text: '' };
            if (onUserDoneRef.current) {
              onUserDoneRef.current(resolvedTurnId, parsed.text);
            } else {
              onUserLiveRef.current?.(parsed.text);
            }
            break;
          }
          case 'assistant_speaking_started':
            scheduleUserTurnTrailingFlush();
            if (speakerBoostRef.current) {
              gateLocalMicForBoost(true);
            }
            setPhaseSync('speaking');
            break;
          case 'assistant_transcript_delta': {
            if (liveUserTurnRef.current.text) {
              scheduleUserTurnTrailingFlush();
            }
            if (speakerBoostRef.current && !aiSpeakingGatedMicRef.current) {
              gateLocalMicForBoost(true);
            }
            if (assistantTurnTimerRef.current !== null && typeof window !== 'undefined') {
              window.clearTimeout(assistantTurnTimerRef.current);
              assistantTurnTimerRef.current = null;
            }
            const activeRespId =
              parsed.responseId === 'oalive'
                ? liveAssistantTurnRef.current.responseId || `a-${++turnSeqRef.current}`
                : parsed.responseId;
            if (liveAssistantTurnRef.current.responseId !== activeRespId) {
              liveAssistantTurnRef.current = { responseId: activeRespId, text: '' };
            }
            liveAssistantTurnRef.current.text += parsed.delta;
            liveSubtitleRef.current = {
              responseId: activeRespId,
              text: liveAssistantTurnRef.current.text,
            };
            setPhaseSync('speaking');
            setInterimTranscript(liveAssistantTurnRef.current.text.trim().slice(-140));
            onAssistantDeltaRef.current?.(activeRespId, parsed.delta);
            if (typeof window !== 'undefined') {
              assistantTurnTimerRef.current = window.setTimeout(() => {
                flushAssistantTurn();
              }, 1800);
            }
            break;
          }
          case 'assistant_transcript_done': {
            if (assistantTurnTimerRef.current !== null && typeof window !== 'undefined') {
              window.clearTimeout(assistantTurnTimerRef.current);
              assistantTurnTimerRef.current = null;
            }
            const doneId =
              parsed.responseId === 'oalive'
                ? liveAssistantTurnRef.current.responseId || `a-${++turnSeqRef.current}`
                : parsed.responseId;
            liveAssistantTurnRef.current = { responseId: '', text: '' };
            onAssistantDoneRef.current?.(doneId, parsed.text);
            break;
          }
          case 'assistant_speaking_stopped':
            flushAssistantTurn();
            if (aiSpeakingGatedMicRef.current) {
              scheduleMicUngate();
            }
            break;
          case 'error':
            setError(parsed.message);
            break;
          case 'ignored':
            break;
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc, 1000);

      if (!activeRef.current) {
        cleanupWebRtc();
        return;
      }

      const localSdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
      const sessionRes = await createWebRtcRef.current({
        sdp: localSdp,
        selectedSiteId: siteIdRef.current,
        selectedAuditId: auditIdRef.current,
        history: historyRef.current?.().slice(-6),
        cameraVision: initialVision,
        detectedLocation: detectedLocationRef.current?.() ?? null,
        cameraLiveActive: cameraLiveActiveRef.current?.(),
        uploadedPhotoName: uploadedPhotoNameRef.current?.() ?? null,
        activeTab: activeTabRef.current?.(),
      });

      if (!activeRef.current) {
        if (sessionRes?.sessionId) {
          void endWebRtcRef.current(sessionRes.sessionId).catch(() => {});
        }
        cleanupWebRtc();
        return;
      }

      if (!sessionRes) {
        // Fallback cleanly (e.g. non-Base44 local preview)
        cleanupWebRtc();
        startListeningTurn();
        return;
      }

      sessionIdRef.current = sessionRes.sessionId;
      await pc.setRemoteDescription({ type: 'answer', sdp: sessionRes.sdp });

      if (!activeRef.current) {
        cleanupWebRtc();
        return;
      }

      resolvedSessionMeta = {
        voiceModel: sessionRes.voiceModel,
        voice: sessionRes.voice,
      };
      startWebRtcAnalyser(stream);
      setTransportSync('webrtc');
      setVoiceEngineLabel('Connecting LIVE audio…');
      setPhaseSync('thinking');

      if (
        dc.readyState === 'open' ||
        pc.iceConnectionState === 'connected' ||
        pc.iceConnectionState === 'completed'
      ) {
        markWebRtcReady();
      } else if (typeof window !== 'undefined') {
        connectWatchdogRef.current = window.setTimeout(() => {
          connectWatchdogRef.current = null;
          if (!activeRef.current || webrtcConnectedRef.current) return;
          cleanupWebRtc();
          if (getSpeechCtor()) {
            startListeningTurn();
            return;
          }
          setError(
            'Live WebRTC audio could not connect on this network. Tap the orb to retry or use text chat.'
          );
          activeRef.current = false;
          setTransportSync('off');
          setPhaseSync('error');
        }, 10_000);
      }
    } catch (err) {
      cleanupWebRtc();
      if (getSpeechCtor()) {
        startListeningTurn();
        return;
      }
      setError(
        err instanceof Error ? `WebRTC Live failed: ${err.message}` : 'WebRTC Live failed.'
      );
      activeRef.current = false;
      setTransportSync('off');
      setPhaseSync('error');
    }
  }, [
    cleanupWebRtc,
    flushAssistantTurn,
    flushUserTurn,
    gateLocalMicForBoost,
    scheduleMicUngate,
    scheduleUserTurnTrailingFlush,
    setPhaseSync,
    setTransportSync,
    startListeningTurn,
    startWebRtcAnalyser,
    stopLive,
  ]);

  const startLive = useCallback(
    (overrideMode?: LiveAudioOutputMode) => {
      setError(null);
      setAudioBlockedText(null);
      setTapToSpeakNeeded(false);
      consecutiveErrRef.current = 0;
      fastEmptyRestartsRef.current = 0;
      if (activeRef.current) return;

      const hasSpeech = getSpeechCtor() !== null;
      const canWebRtc =
        typeof window !== 'undefined' &&
        typeof RTCPeerConnection !== 'undefined' &&
        typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices?.getUserMedia) &&
        (hasCustomWebRtcRef.current || isBase44Mode());

      if (!canWebRtc && !hasSpeech) {
        setError('Browser speech recognition is unavailable; please use text chat.');
        setPhaseSync('error');
        return;
      }

      let targetMode: LiveAudioOutputMode;
      if (overrideMode === 'loudspeaker' && hasSpeech) {
        targetMode = 'loudspeaker';
      } else if (overrideMode === 'webrtc' && canWebRtc) {
        targetMode = 'webrtc';
      } else if (
        !userChoseModeRef.current &&
        isMobileHandset() &&
        hasSpeech &&
        !hasHeadsetRef.current
      ) {
        targetMode = 'loudspeaker';
      } else if (audioModeRef.current === 'loudspeaker' && hasSpeech) {
        targetMode = 'loudspeaker';
      } else if (canWebRtc) {
        targetMode = 'webrtc';
      } else {
        targetMode = 'loudspeaker';
      }

      audioModeRef.current = targetMode;
      setAudioMode(targetMode);

      cancelLiveAudio({ preserveAudioSession: targetMode === 'webrtc' });
      unlockLiveAudio();
      activeRef.current = true;

      if (targetMode === 'webrtc' && canWebRtc) {
        void startWebRtcLive();
      } else {
        startListeningTurn();
      }
    },
    [setPhaseSync, startListeningTurn, startWebRtcLive]
  );

  const switchAudioMode = useCallback(
    (nextMode: LiveAudioOutputMode) => {
      userChoseModeRef.current = true;
      audioModeRef.current = nextMode;
      setAudioMode(nextMode);
      setError(null);
      setAudioBlockedText(null);
      setTapToSpeakNeeded(false);
      fastEmptyRestartsRef.current = 0;

      if (!activeRef.current) {
        return;
      }

      clearTimersAndRec();
      cleanupWebRtc();
      cancelLiveAudio({ preserveAudioSession: nextMode === 'webrtc' });
      stopVisualActivityPulse();
      activeRef.current = true;
      unlockLiveAudio();

      const canWebRtc =
        typeof window !== 'undefined' &&
        typeof RTCPeerConnection !== 'undefined' &&
        typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices?.getUserMedia) &&
        (hasCustomWebRtcRef.current || isBase44Mode());

      if (nextMode === 'webrtc' && canWebRtc) {
        void startWebRtcLive();
      } else if (getSpeechCtor()) {
        startListeningTurn();
      } else {
        setError('Loudspeaker turn-based speech recognition is unavailable in this browser.');
        activeRef.current = false;
        setTransportSync('off');
        setPhaseSync('error');
      }
    },
    [
      cleanupWebRtc,
      clearTimersAndRec,
      setPhaseSync,
      setTransportSync,
      startListeningTurn,
      startWebRtcLive,
      stopVisualActivityPulse,
    ]
  );

  const toggleSpeakerBoost = useCallback(() => {
    const next = !speakerBoostRef.current;
    speakerBoostRef.current = next;
    setSpeakerBoost(next);
    if (transportRef.current === 'webrtc') {
      setRemoteAudioBoost(next);
      if (next) {
        void kickRemoteAudioRoute();
      } else if (aiSpeakingGatedMicRef.current) {
        gateLocalMicForBoost(false);
      }
    }
  }, [gateLocalMicForBoost]);

  const refreshAudioRoute = useCallback(() => {
    if (transportRef.current === 'webrtc') {
      void kickRemoteAudioRoute();
    } else {
      routeAudioToLoudspeaker();
    }
  }, []);

  const resumeTapToSpeak = useCallback(() => {
    unlockLiveAudio();
    setTapToSpeakNeeded(false);
    fastEmptyRestartsRef.current = 0;
    if (activeRef.current && transportRef.current === 'fallback') {
      startListeningTurn();
    }
  }, [startListeningTurn]);

  const interruptAndListen = useCallback(() => {
    if (!activeRef.current) return;
    if (transportRef.current === 'webrtc') {
      // OAlive supports natural audio-track voice barge-in; frontend DataChannel rejects response.cancel.
      flushAssistantTurn();
      gateLocalMicForBoost(false);
      if (micMutedRef.current && localStreamRef.current) {
        micMutedRef.current = false;
        setMicMuted(false);
        for (const tr of localStreamRef.current.getAudioTracks()) {
          tr.enabled = true;
        }
      }
      setInterimTranscript('');
      setPhaseSync('listening');
      return;
    }
    cancelLiveAudio();
    unlockLiveAudio();
    clearTimersAndRec();
    startListeningTurn();
  }, [clearTimersAndRec, flushAssistantTurn, gateLocalMicForBoost, setPhaseSync, startListeningTurn]);

  const toggleMute = useCallback(() => {
    unlockLiveAudio();
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (transportRef.current === 'webrtc') {
        setRemoteAudioMuted(next);
        return next;
      }
      if (next && phaseRef.current === 'speaking') {
        cancelLiveAudio();
        clearTimersAndRec();
        if (activeRef.current) {
          startListeningTurn();
        }
      }
      return next;
    });
  }, [clearTimersAndRec, startListeningTurn]);

  const toggleMicMute = useCallback(() => {
    const next = !micMutedRef.current;
    micMutedRef.current = next;
    setMicMuted(next);
    if (!next && aiSpeakingGatedMicRef.current) {
      gateLocalMicForBoost(false);
    }
    const stream = localStreamRef.current;
    if (stream) {
      for (const tr of stream.getAudioTracks()) {
        tr.enabled = !next && !aiSpeakingGatedMicRef.current;
      }
    }
    if (next) {
      setMicLevel(0);
    }
  }, [gateLocalMicForBoost]);

  const replayBlockedAudio = useCallback(() => {
    unlockLiveAudio();
    const pendingText = audioBlockedText;
    setAudioBlockedText(null);
    setError(null);
    activeRef.current = true;
    mutedRef.current = false;
    setMuted(false);

    if (transportRef.current === 'webrtc' && remoteStreamRef.current) {
      void attachRemoteWebRtcAudio(remoteStreamRef.current, {
        boost: speakerBoostRef.current,
        muted: false,
      });
      setPhaseSync('listening');
      return;
    }

    setPhaseSync('speaking');
    void replayLastBlockedAudio().then((outcome) => {
      if (!activeRef.current) return;
      if (!outcome.played && pendingText) {
        void speakAndContinue(pendingText);
        return;
      }
      if (outcome.modelLabel) {
        setVoiceEngineLabel(outcome.modelLabel);
      }
      setPhaseSync('listening');
      restartTimerRef.current = window.setTimeout(() => {
        if (activeRef.current) startListeningTurnRef.current();
      }, 220);
    });
  }, [audioBlockedText, setPhaseSync, speakAndContinue]);

  const speakText = useCallback(
    async (rawText: string) => {
      if (!activeRef.current || transportRef.current === 'webrtc') return;
      await speakAndContinue(rawText);
    },
    [speakAndContinue]
  );

  const speakProactiveUpdate = useCallback(
    async (rawText: string, ttsLocale?: Locale) => {
      if (!activeRef.current || mutedRef.current || !rawText.trim()) return;
      if (phaseRef.current === 'speaking') return;
      const resolvedLocale = inferSpeechLocaleFromText(
        rawText,
        ttsLocale ?? localeRef.current
      );

      if (transportRef.current === 'fallback') {
        await speakAndContinue(rawText, resolvedLocale);
        return;
      }

      const stream = localStreamRef.current;
      if (stream) {
        for (const tr of stream.getAudioTracks()) {
          tr.enabled = false;
        }
      }
      try {
        setPhaseSync('speaking');
        await speakAssistantText(rawText, {
          locale: resolvedLocale,
          synthesizeSpeech: synthRef.current,
          preserveAudioSession: true,
        });
      } finally {
        if (localStreamRef.current) {
          for (const tr of localStreamRef.current.getAudioTracks()) {
            tr.enabled = !micMutedRef.current && !aiSpeakingGatedMicRef.current;
          }
        }
        if (activeRef.current && (phaseRef.current as LiveVoicePhase) === 'speaking') {
          setPhaseSync('listening');
        }
      }
    },
    [setPhaseSync, speakAndContinue]
  );

  const sendLiveText = useCallback((_text: string): boolean => {
    // OAlive's frontend DataChannel restricts client-sent item/response events (event_not_allowed);
    // return false so typed queries route cleanly through Ask VeriWaste backend/determinism.
    return false;
  }, []);

  const restartLiveWithFreshContext = useCallback(
    (silentRefresh = true) => {
      if (!activeRef.current || transportRef.current !== 'webrtc') return;
      cleanupWebRtc();
      clearTimersAndRec();
      setInterimTranscript('');
      setVoiceEngineLabel('Updating camera context…');
      setPhaseSync('thinking');
      void startWebRtcLive(silentRefresh);
    },
    [cleanupWebRtc, clearTimersAndRec, setPhaseSync, startWebRtcLive]
  );

  useEffect(() => {
    return () => {
      activeRef.current = false;
      clearTimersAndRec();
      cleanupWebRtc();
      cancelLiveAudio({ preserveAudioSession: true });
      stopVisualActivityPulse();
    };
  }, [cleanupWebRtc, clearTimersAndRec, stopVisualActivityPulse]);

  return {
    sttSupported,
    ttsSupported,
    phase,
    transport,
    audioMode,
    speakerBoost,
    mobileHandset,
    tapToSpeakNeeded,
    canUseLoudspeakerMode,
    active: phase === 'listening' || phase === 'thinking' || phase === 'speaking',
    muted,
    micMuted,
    micLevel,
    interimTranscript,
    voiceEngineLabel,
    audioBlockedText,
    error,
    startLive,
    stopLive,
    interruptAndListen,
    toggleMute,
    toggleMicMute,
    switchAudioMode,
    toggleSpeakerBoost,
    refreshAudioRoute,
    resumeTapToSpeak,
    replayBlockedAudio,
    speakText,
    speakProactiveUpdate,
    sendLiveText,
    restartLiveWithFreshContext,
  };
}
