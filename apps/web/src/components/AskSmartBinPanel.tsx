import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUp,
  Compass,
  ExternalLink,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  PhoneOff,
  Radio,
  ShieldAlert,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AuthMeResponse, Site, WasteStream } from '@veriwaste/contracts';
import { apiClient, type CameraVisionResult, type DetectedLocationContext } from '../api/client';
import { cancelLiveAudio, speakAssistantText, unlockLiveAudio } from '../assistant/liveAudioPlayer';
import { useLiveVoiceConversation, type LiveVoicePhase } from '../assistant/useLiveVoiceConversation';
import { useSpeechDictation } from '../assistant/useSpeechDictation';
import type { Locale } from '../i18n/translations';
import { extractLiveCaptureAutoFill, type LiveAutoFillCommand } from '../utils/liveAutoFill';
import {
  findMatchingSiteBins,
  formatSortingComparisonCopy,
  formatSortingDestinationCopy,
  normalizeJurisdiction,
  resolveSortingGuidance,
  type SortingItemId,
} from '../utils/sortGuidance';
import type { PrimaryTabId } from './TopBar';

export interface AskSmartBinAction {
  label: string;
  tab?: PrimaryTabId;
  openQueue?: boolean;
  href?: string;
}

export interface AskSmartBinEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
  pathLabel?: string;
  abstained?: boolean;
  sourceUrl?: string;
  sourceLabel?: string;
  actions?: AskSmartBinAction[];
}

interface AskSmartBinPanelProps {
  open: boolean;
  locale: Locale;
  session: AuthMeResponse;
  sites: Site[];
  selectedSiteId: string;
  autoStartLiveNonce?: number;
  latestVision?: CameraVisionResult | null;
  detectedLocation?: DetectedLocationContext | null;
  cameraLiveActive?: boolean;
  onRequestCameraScan?: () => void;
  onLiveAutoFill?: (cmd: Omit<LiveAutoFillCommand, 'nonce'>) => void;
  onLivePhaseChange?: (phase: LiveVoicePhase) => void;
  onOpen?: () => void;
  onClose: () => void;
  onSelectSiteId: (siteId: string) => void;
  onSelectTab: (tab: PrimaryTabId) => void;
}

function nowTimeLabel(): string {
  try {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'NOW';
  }
}

function normalizeQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function detectSiteMention(norm: string, sites: Site[]): Site | null {
  for (const s of sites) {
    const full = normalizeQuery(s.name);
    if (full && norm.includes(full)) return s;
    const shortName = normalizeQuery(s.name.split('·')[0] ?? s.name);
    if (shortName.length >= 4 && norm.includes(shortName)) return s;
    const city = normalizeQuery(s.city);
    if (city === 'oakland' && norm.includes('oakland')) return s;
    if (normalizeQuery(s.name).includes('soma') && norm.includes('soma')) return s;
    if (normalizeQuery(s.name).includes('bayfront') && norm.includes('bayfront')) return s;
  }
  return null;
}

function detectIntendedStreamFromQuery(norm: string): WasteStream | null {
  if (/(in|into|en|a|al|put.*in)\s+(the\s+)?(green\s+)?(compost|organics?|verde)/.test(norm)) {
    return 'compost';
  }
  if (/(in|into|en|a|al|put.*in)\s+(the\s+)?(blue\s+)?(recycl|azul)/.test(norm)) {
    return 'recycling';
  }
  if (/(in|into|en|a|al|put.*in)\s+(the\s+)?(black\s+)?(trash|landfill|garbage|basura|negro)/.test(norm)) {
    return 'trash';
  }
  return null;
}

function detectSortingItem(norm: string): SortingItemId | null {
  if (/glass\s*bottle|botella\s*(de\s*)?vidrio|empty\s*glass|vidrio/.test(norm)) {
    return 'empty_glass_bottle';
  }
  if (/pizza\s*box|caja\s*(de\s*)?pizza|greasy\s*pizza|pizza\s*grasosa/.test(norm)) {
    return 'greasy_pizza_box';
  }
  return null;
}

function detectNavigationTarget(norm: string): {
  tab?: PrimaryTabId;
  openQueue?: boolean;
  pathLabel?: string;
  pureNav: boolean;
} {
  const isNavVerb =
    /\b(open|go\s+to|show|navigate|switch\s+to|view|take\s+me|abre|ir\s+a|muestra|ver|llevame)\b/.test(
      norm
    );
  const mentionsQueue = /offline\s*queue|on\s*device|cola\s*offline|sin\s*conexion/.test(norm);
  const mentionsReview =
    /supervisor\s*review|supervisor|corrective\s*action|accion(es)?\s*correctiv|follow.?up|evidencia/.test(
      norm
    );
  const mentionsCapture = /sort\s*&?\s*capture|which\s*bin|take\s*photo|camera|captura|que\s*contenedor/.test(
    norm
  );

  if (mentionsQueue) {
    return { tab: 'capture', openQueue: true, pathLabel: 'Sort & Capture · On device', pureNav: isNavVerb };
  }
  if (mentionsReview) {
    return {
      tab: 'review',
      pathLabel: 'Supervisor Review',
      pureNav: isNavVerb && !/count|how\s+many|summary|cuant|resumen/.test(norm),
    };
  }
  if (mentionsCapture) {
    return {
      tab: 'capture',
      pathLabel: 'Sort & Capture',
      pureNav: isNavVerb && !detectSortingItem(norm),
    };
  }
  return { pureNav: false };
}

export interface EvaluatedSmartBinChat {
  readonly handled: boolean;
  readonly text?: string;
  readonly targetSiteId?: string;
  readonly navigateTab?: PrimaryTabId;
  readonly openQueue?: boolean;
  readonly pathLabel?: string;
  readonly abstained?: boolean;
  readonly sourceUrl?: string;
  readonly sourceLabel?: string;
  readonly actions?: AskSmartBinAction[];
}

export function evaluateSmartBinChatQuery(input: {
  query: string;
  sites: Site[];
  selectedSiteId: string;
}): EvaluatedSmartBinChat {
  const clean = input.query.trim();
  const activeSite = input.sites.find((s) => s.id === input.selectedSiteId) ?? input.sites[0] ?? null;
  const norm = normalizeQuery(clean);
  const mentionedSite = detectSiteMention(norm, input.sites);
  const targetSite = mentionedSite ?? activeSite;
  const targetSiteId =
    mentionedSite && mentionedSite.id !== input.selectedSiteId ? mentionedSite.id : undefined;

  const nav = detectNavigationTarget(norm);
  if (nav.openQueue) {
    return {
      handled: true,
      targetSiteId,
      navigateTab: 'capture',
      openQueue: true,
      pathLabel: nav.pathLabel,
      text: `Opened the On-device offline capture queue for ${targetSite?.name ?? 'your active site'}.`,
      actions: [{ label: 'Open Sort & Capture', tab: 'capture' }],
    };
  }

  if (nav.pureNav && nav.tab === 'review') {
    return {
      handled: true,
      targetSiteId,
      navigateTab: 'review',
      pathLabel: 'Supervisor Review',
      text: `Opened Supervisor Review for ${targetSite?.name ?? 'the active site'}.`,
    };
  }

  if (nav.pureNav && nav.tab === 'capture') {
    return {
      handled: true,
      targetSiteId,
      navigateTab: 'capture',
      pathLabel: 'Sort & Capture',
      text: `Opened Sort & Capture for ${targetSite?.name ?? 'the active site'}.`,
    };
  }

  const itemId = detectSortingItem(norm);
  if (itemId) {
    const intended = detectIntendedStreamFromQuery(norm);
    const guidance = resolveSortingGuidance({
      site: targetSite,
      itemId,
      intendedStream: intended,
    });

    if (guidance.kind === 'unsupported_site') {
      const siteLabel = targetSite
        ? `${targetSite.name} (${targetSite.city}, ${targetSite.state})`
        : 'the selected site';
      return {
        handled: true,
        targetSiteId,
        abstained: true,
        text: `Municipal sorting rules are verified only for San Francisco, CA sites. I cannot verify sorting rules for ${siteLabel}, so SmartBin abstains instead of guessing.`,
      };
    }

    if (guidance.kind === 'guided') {
      const destCopy = formatSortingDestinationCopy(guidance.rule.destination, 'en');
      const comparisonCopy = formatSortingComparisonCopy(guidance, intended, 'en');
      const matchedBins = findMatchingSiteBins(targetSite, guidance.rule.destination);
      const binsNote =
        matchedBins.length > 0
          ? ` At ${targetSite?.name ?? 'this site'}, use ${matchedBins.map((b) => b.bin_id).join(', ')}.`
          : '';
      const text = `${destCopy}. ${guidance.rule.conditionNotes.en}${
        comparisonCopy ? ` ${comparisonCopy}.` : ''
      }${binsNote} Source: ${guidance.rule.authority}.`;

      return {
        handled: true,
        targetSiteId,
        pathLabel: 'San Francisco Environment Rules',
        sourceUrl: guidance.rule.sourceUrl,
        sourceLabel: guidance.rule.authority,
        text,
        actions: [
          { label: guidance.rule.sourceLinkLabel, href: guidance.rule.sourceUrl },
          { label: 'Open Sort & Capture', tab: 'capture' },
        ],
      };
    }
  }

  return {
    handled: false,
    targetSiteId,
    navigateTab: nav.tab,
  };
}

export function AskSmartBinPanel({
  open,
  locale,
  session,
  sites,
  selectedSiteId,
  autoStartLiveNonce = 0,
  latestVision = null,
  detectedLocation = null,
  cameraLiveActive = false,
  onRequestCameraScan,
  onLiveAutoFill,
  onLivePhaseChange,
  onOpen,
  onClose,
  onSelectSiteId,
  onSelectTab,
}: AskSmartBinPanelProps) {
  const [entries, setEntries] = useState<AskSmartBinEntry[]>(() => [
    {
      id: 'smartbin-ask-welcome',
      role: 'assistant',
      time: 'READY',
      text:
        locale === 'es'
          ? 'Hola, soy Ask SmartBin. Pregúntame en qué contenedor va un artículo en San Francisco, revisa evidencia u observaciones abiertas, o toca LIVE para hablar por voz en tiempo real.'
          : "Hi, I'm Ask SmartBin. Ask which San Francisco bin an item belongs in, check open corrective actions, or tap LIVE for real-time voice.",
    },
  ]);
  const [inputValue, setInputValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [speakingEntryId, setSpeakingEntryId] = useState<string | null>(null);
  const [manualSpeakError, setManualSpeakError] = useState<string | null>(null);

  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const entriesRef = useRef<AskSmartBinEntry[]>(entries);
  entriesRef.current = entries;
  const latestVisionRef = useRef<CameraVisionResult | null>(latestVision);
  latestVisionRef.current = latestVision;
  const detectedLocationRef = useRef<DetectedLocationContext | null>(detectedLocation);
  detectedLocationRef.current = detectedLocation;
  const lastVisionAnalyzedAtRef = useRef<string | null>(latestVision?.analyzed_at ?? null);

  const activeSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null;

  function appendEntry(entry: AskSmartBinEntry) {
    setEntries((prev) => [...prev.slice(-40), entry]);
  }

  function applyLiveNavigationEffects(rawText: string) {
    const norm = normalizeQuery(rawText);
    const mentionedSite = detectSiteMention(norm, sites);
    if (mentionedSite && mentionedSite.id !== selectedSiteId) {
      onSelectSiteId(mentionedSite.id);
    }
    const nav = detectNavigationTarget(norm);
    if (nav.tab && nav.pureNav) {
      onSelectTab(nav.tab);
    }
    const autoFill = extractLiveCaptureAutoFill(rawText, activeSite);
    if (autoFill) {
      onLiveAutoFill?.(autoFill);
    }
  }

  async function handleUserQuery(rawText: string): Promise<string | null> {
    const clean = rawText.trim();
    if (!clean) return null;

    const userEntry: AskSmartBinEntry = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: clean,
      time: nowTimeLabel(),
    };
    appendEntry(userEntry);

    const evaluated = evaluateSmartBinChatQuery({
      query: clean,
      sites,
      selectedSiteId,
    });
    const targetSite =
      (evaluated.targetSiteId ? sites.find((s) => s.id === evaluated.targetSiteId) : null) ??
      activeSite;
    if (evaluated.targetSiteId) {
      onSelectSiteId(evaluated.targetSiteId);
    }

    if (evaluated.handled && evaluated.text) {
      if (evaluated.navigateTab) {
        onSelectTab(evaluated.navigateTab);
      }
      appendEntry({
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: evaluated.text,
        time: nowTimeLabel(),
        pathLabel: evaluated.pathLabel,
        abstained: evaluated.abstained,
        sourceUrl: evaluated.sourceUrl,
        sourceLabel: evaluated.sourceLabel,
        actions: evaluated.actions,
      });
      return evaluated.text;
    }

    const norm = normalizeQuery(clean);
    const nav = { tab: evaluated.navigateTab };

    // Ground site observations + open corrective actions for factual answers or LLM prompt
    setBusy(true);
    try {
      let siteSummaryText = targetSite
        ? `Active site: ${targetSite.name} (${targetSite.city}, ${targetSite.state}, jurisdiction=${
            normalizeJurisdiction(targetSite) ?? 'non-sf'
          }).`
        : 'No site selected.';
      let openCount = 0;
      let evCount = 0;

      if (targetSite) {
        try {
          const summary = await apiClient.getRscoSiteSummary(targetSite.id);
          const evRows = summary.evidence ?? [];
          evCount = evRows.length;
          const openActions = summary.corrective_actions.filter(
            (ca) => ca.status !== 'verified' && ca.status !== 'completed'
          );
          openCount = openActions.length;
          siteSummaryText += ` Confirmed/recorded bin observations: ${evCount}. Open corrective actions: ${openCount}.`;
          const firstOpen = openActions[0];
          if (firstOpen) {
            siteSummaryText += ` Latest open action: ${firstOpen.stream} ${firstOpen.issue_type} — ${firstOpen.instruction}.`;
          }
        } catch {
          // Offline or summary unavailable; continue gracefully
        }
      }

      if (nav.tab === 'review' || /corrective\s*action|open\s*action|observat|supervisor|status/.test(norm)) {
        if (nav.tab === 'review') onSelectTab('review');
        const text = targetSite
          ? `${targetSite.name} currently has ${openCount} open corrective action(s) and ${evCount} recorded bin photo observation(s). Open Supervisor Review to inspect photos or verify follow-up closures.`
          : 'Select an authorized site to inspect observations and corrective actions.';
        appendEntry({
          id: `a-${Date.now()}`,
          role: 'assistant',
          text,
          time: nowTimeLabel(),
          actions: [{ label: 'Open Supervisor Review', tab: 'review' }],
        });
        return text;
      }

      const groundedPrompt = [
        'You are Ask SmartBin, a pre-disposal municipal waste sorting & evidence assistant for San Francisco.',
        'Facts:',
        '- Verified SF rules only: Empty glass bottle -> Blue recycling bin (sfenvironment.org/sfrecycles/item/glass-bottles-empty). Greasy pizza box -> Green compost bin (sfenvironment.org/sfrecycles/item/greasy-pizza-boxes).',
        '- For non-San-Francisco sites or unsupported items, abstain clearly and never guess city rules.',
        '- Never claim to inspect photos with automatic vision or close actions automatically; human confirmation is required.',
        `User context: ${session.user.display_name} (role=${session.role}). ${siteSummaryText}`,
        `User question: ${clean}`,
        'Reply concisely in 1-3 factual sentences in the user language:',
      ].join('\n');

      const llmRes = await apiClient.invokeAskLlm(groundedPrompt, {
        locale,
        voiceMode: false,
      });

      const replyText =
        llmRes?.text ??
        (normalizeJurisdiction(targetSite) === 'us-ca-san-francisco'
          ? `SmartBin covers San Francisco rules for empty glass bottles (blue recycling) and greasy pizza boxes (green compost) at ${
              targetSite?.name ?? 'San Francisco sites'
            }, and tracks ${openCount} open corrective action(s).`
          : `SmartBin verifies San Francisco municipal rules only and abstains on ${
              targetSite ? `${targetSite.name} (${targetSite.city}, ${targetSite.state})` : 'other cities'
            }.`);

      appendEntry({
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: replyText,
        time: nowTimeLabel(),
        abstained: normalizeJurisdiction(targetSite) !== 'us-ca-san-francisco',
        actions: [{ label: 'Open Sort & Capture', tab: 'capture' }],
      });
      return replyText;
    } finally {
      setBusy(false);
    }
  }

  function upsertStreamEntry(
    entryId: string,
    role: 'user' | 'assistant',
    chunk: string,
    isFinal: boolean
  ) {
    setEntries((prev) => {
      const idx = prev.findIndex((e) => e.id === entryId);
      const existing = idx >= 0 ? prev[idx] : undefined;
      if (existing) {
        const next = [...prev];
        next[idx] = {
          ...existing,
          text: isFinal ? chunk : `${existing.text}${chunk}`,
          time: isFinal ? nowTimeLabel() : 'LIVE',
        };
        return next;
      }
      return [
        ...prev.slice(-40),
        { id: entryId, role, text: chunk, time: isFinal ? nowTimeLabel() : 'LIVE' },
      ];
    });
  }

  const live = useLiveVoiceConversation({
    locale,
    selectedSiteId,
    selectedAuditId: null,
    getRecentHistory: () =>
      entriesRef.current.slice(-6).map((e) => ({ role: e.role, text: e.text })),
    getCameraVision: () => latestVisionRef.current,
    getDetectedLocation: () => detectedLocationRef.current,
    createWebRtcSession: (params) => apiClient.createLiveVoiceSession(params),
    endWebRtcSession: (sessionId) => apiClient.endLiveVoiceSession(sessionId),
    synthesizeSpeech: (text, loc) => apiClient.synthesizeAskSpeech(text, loc),
    onFinalTranscript: handleUserQuery,
    onUserLiveTranscript: (text) => {
      applyLiveNavigationEffects(text);
    },
    onUserLiveDelta: (turnId, delta) => upsertStreamEntry(turnId, 'user', delta, false),
    onUserLiveDone: (turnId, fullText) => {
      upsertStreamEntry(turnId, 'user', fullText, true);
      applyLiveNavigationEffects(fullText);
    },
    onAssistantLiveDelta: (responseId, delta) =>
      upsertStreamEntry(`live-${responseId}`, 'assistant', delta, false),
    onAssistantLiveDone: (responseId, fullText) =>
      upsertStreamEntry(`live-${responseId}`, 'assistant', fullText, true),
  });

  useEffect(() => {
    if (!latestVision || latestVision.analyzed_at === lastVisionAnalyzedAtRef.current) return;
    lastVisionAnalyzedAtRef.current = latestVision.analyzed_at;
    if (live.active && live.transport === 'webrtc') {
      appendEntry({
        id: `vision-${Date.now()}`,
        role: 'assistant',
        text: `Camera sees: ${latestVision.detected_item} (${latestVision.visible_bin_stream} bin) -> ${latestVision.action_instruction}`,
        time: 'CAMERA',
        pathLabel: 'AI Vision + LIVE Bridge',
        sourceUrl: latestVision.source_url ?? undefined,
        sourceLabel: latestVision.source_label ?? undefined,
      });
      live.restartLiveWithFreshContext();
    }
  }, [latestVision, live]);

  useEffect(() => {
    onLivePhaseChange?.(live.phase);
  }, [live.phase, onLivePhaseChange]);

  const lastAutoStartNonceRef = useRef(0);
  useEffect(() => {
    if (open && autoStartLiveNonce > 0 && autoStartLiveNonce !== lastAutoStartNonceRef.current) {
      lastAutoStartNonceRef.current = autoStartLiveNonce;
      if (!live.active) {
        live.startLive();
      }
    }
  }, [open, autoStartLiveNonce, live]);

  const dictation = useSpeechDictation(locale, (transcript) => {
    setInputValue('');
    void submitAndSpeakIfLive(transcript);
  });

  useEffect(() => {
    if (open) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [entries, open]);

  async function submitAndSpeakIfLive(text: string) {
    const clean = text.trim();
    if (!clean) return;
    setInputValue('');
    if (live.active && live.transport === 'webrtc') {
      if (live.sendLiveText(clean)) {
        appendEntry({
          id: `u-${Date.now()}`,
          role: 'user',
          text: clean,
          time: nowTimeLabel(),
        });
        applyLiveNavigationEffects(clean);
        return;
      }
    }
    const answer = await handleUserQuery(clean);
    if (live.active && live.transport === 'fallback' && answer) {
      await live.speakText(answer);
    }
  }

  async function handleSpeakMessage(entry: AskSmartBinEntry) {
    setManualSpeakError(null);
    if (speakingEntryId === entry.id) {
      cancelLiveAudio();
      setSpeakingEntryId(null);
      return;
    }
    unlockLiveAudio();
    setSpeakingEntryId(entry.id);
    const outcome = await speakAssistantText(entry.text, {
      locale,
      synthesizeSpeech: (t, loc) => apiClient.synthesizeAskSpeech(t, loc),
    });
    setSpeakingEntryId((curr) => (curr === entry.id ? null : curr));
    if (!outcome.played && outcome.error) {
      setManualSpeakError(outcome.error);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitAndSpeakIfLive(inputValue);
  }

  // Minimized LIVE floating dock: keep WebRTC voice active while navigating SmartBin
  if (!open && live.active) {
    return (
      <div
        className="vw-live-floating-wrap"
        role="region"
        aria-label="Active ChatGPT Live Voice"
        data-testid="live-floating-dock"
      >
        <div className="vw-live-floating-pill">
          <div className="vw-live-floating-copy">
            <div className="vw-live-floating-status">
              <span className="vw-live-dot" aria-hidden="true" />
              <span>
                {live.phase === 'speaking'
                  ? 'LIVE · Speaking…'
                  : live.phase === 'thinking'
                  ? 'LIVE · Thinking…'
                  : live.phase === 'error'
                  ? 'LIVE · Paused'
                  : 'LIVE · Listening…'}
              </span>
            </div>
            <div className="vw-live-floating-caption">
              {live.interimTranscript
                ? `“${live.interimTranscript}”`
                : 'Browse Sort & Capture or Supervisor Review while talking'}
            </div>
          </div>
          <div className="vw-live-floating-actions">
            {live.transport === 'webrtc' && (
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-secondary"
                onClick={live.toggleMicMute}
                aria-label={live.micMuted ? 'Unmute microphone' : 'Mute microphone'}
                data-testid="live-dock-mic-btn"
              >
                {live.micMuted ? <MicOff size={12} aria-hidden="true" /> : <Mic size={12} aria-hidden="true" />}
              </button>
            )}
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-secondary"
              onClick={live.toggleMute}
              aria-label={live.muted ? 'Unmute speaker' : 'Mute speaker'}
              data-testid="live-dock-mute-btn"
            >
              {live.muted ? <VolumeX size={12} aria-hidden="true" /> : <Volume2 size={12} aria-hidden="true" />}
            </button>
            {onOpen && (
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-primary"
                onClick={onOpen}
                aria-label="Expand chat"
                data-testid="live-dock-expand-btn"
              >
                <Maximize2 size={12} aria-hidden="true" />
                <span>Chat</span>
              </button>
            )}
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-danger"
              onClick={live.stopLive}
              aria-label="End LIVE"
              data-testid="live-dock-stop-btn"
            >
              <PhoneOff size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!open) {
    return null;
  }

  const quickPrompts = [
    'Where does an empty glass bottle go?',
    'Where does a greasy pizza box go?',
    'Show open corrective actions for this site',
    'Open Supervisor Review',
  ];

  const livePhaseLabel =
    live.phase === 'listening'
      ? 'LIVE · Listening…'
      : live.phase === 'thinking'
      ? 'LIVE · Thinking…'
      : live.phase === 'speaking'
      ? 'LIVE · Speaking…'
      : live.phase === 'error'
      ? 'LIVE paused'
      : '';

  return (
    <>
      <div
        className="vw-ask-backdrop"
        onClick={onClose}
        aria-hidden="true"
        data-testid="ask-panel-backdrop"
      />
      <aside
        className="vw-ask-panel"
        aria-label="Ask SmartBin"
        data-testid="ask-smartbin-panel"
      >
        <div className="vw-ask-head">
          <div className="vw-row">
            <MessageSquare size={16} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <div>
              <div className="vw-pane-title">Ask SmartBin</div>
              <div className="vw-ask-sub">
                ChatGPT Live Voice (WebRTC) + SF City Rules
              </div>
            </div>
          </div>
          <div className="vw-row" style={{ gap: 6 }}>
            <button
              type="button"
              className={`vw-live-toggle ${live.active ? 'is-active' : ''}`}
              onClick={() => {
                unlockLiveAudio();
                if (live.active) live.stopLive();
                else live.startLive();
              }}
              aria-pressed={live.active}
              title="Start or stop LIVE voice conversation"
              data-testid="ask-live-toggle-btn"
            >
              <span className="vw-live-dot" aria-hidden="true" />
              <Radio size={12} aria-hidden="true" />
              <span>LIVE</span>
            </button>
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-secondary"
              onClick={onClose}
              title={
                live.active
                  ? 'Minimize chat and keep LIVE voice talking while browsing'
                  : 'Minimize chat'
              }
              aria-label="Minimize chat"
              data-testid="ask-minimize-btn"
            >
              <Minimize2 size={13} aria-hidden="true" />
              <span>Minimize</span>
            </button>
            <button
              type="button"
              className="vw-btn vw-btn-xs"
              onClick={() => {
                if (live.active) live.stopLive();
                onClose();
              }}
              aria-label="Close panel"
              data-testid="ask-close-btn"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        {live.phase !== 'off' && (
          <div
            className={`vw-live-stage is-${live.phase}`}
            role="region"
            aria-label="Live Voice Session"
            data-testid="ask-live-stage"
          >
            <div className="vw-live-top">
              <button
                type="button"
                className={`vw-live-orb is-${live.phase}`}
                onClick={() => {
                  if (live.phase === 'speaking') live.interruptAndListen();
                  else if (live.phase === 'error') live.startLive();
                }}
                aria-label={livePhaseLabel}
                title={live.phase === 'speaking' ? 'Tap to interrupt and speak' : livePhaseLabel}
              >
                <span className="vw-live-orb-ring" aria-hidden="true" />
                <span className="vw-live-wave-bars" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
              </button>

              <div className="vw-live-info">
                <div className="vw-row-between" style={{ gap: 6 }}>
                  <div className="vw-live-phase">{livePhaseLabel}</div>
                  {live.voiceEngineLabel && (
                    <span className="vw-live-engine-badge" data-testid="ask-live-voice-badge">
                      {live.voiceEngineLabel}
                    </span>
                  )}
                </div>
                <div className="vw-live-transcript" data-testid="ask-live-transcript">
                  {live.interimTranscript
                    ? `“${live.interimTranscript}”`
                    : live.phase === 'listening'
                    ? live.transport === 'webrtc'
                      ? 'Full-duplex LIVE active — speak or interrupt anytime.'
                      : 'Speak now; hands-free listening active…'
                    : live.phase === 'speaking'
                    ? live.transport === 'webrtc'
                      ? 'Speaking reply… just speak anytime to interrupt.'
                      : 'Speaking reply… interrupt anytime or tap Interrupt.'
                    : 'Connecting / Thinking…'}
                </div>
                <div className="vw-live-meter-wrap" aria-hidden="true">
                  <div
                    className="vw-live-meter-fill"
                    style={{ width: `${Math.max(8, live.micLevel)}%` }}
                  />
                </div>
              </div>
            </div>

            {live.error && <div className="vw-alert-warn">{live.error}</div>}

            {latestVision && (
              <div className="vw-ask-path" data-testid="ask-live-camera-context">
                <span>
                  Camera sees: {latestVision.detected_item} → {latestVision.recommended_bin}
                </span>
              </div>
            )}

            <div className="vw-live-controls">
              {cameraLiveActive && onRequestCameraScan && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={onRequestCameraScan}
                  data-testid="ask-live-scan-camera-btn"
                >
                  Show Camera to LIVE
                </button>
              )}
              {live.audioBlockedText && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={live.replayBlockedAudio}
                  data-testid="ask-live-replay-blocked-btn"
                >
                  <Volume2 size={12} aria-hidden="true" />
                  {live.audioBlockedText === 'live-stream' ? 'Enable Audio' : 'Play reply'}
                </button>
              )}
              {live.phase === 'speaking' && live.transport !== 'webrtc' && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={live.interruptAndListen}
                  data-testid="ask-live-interrupt-btn"
                >
                  <Mic size={12} aria-hidden="true" />
                  Interrupt
                </button>
              )}
              {live.transport === 'webrtc' && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-secondary"
                  onClick={live.toggleMicMute}
                  data-testid="ask-live-mic-mute-btn"
                >
                  {live.micMuted ? (
                    <>
                      <MicOff size={12} aria-hidden="true" />
                      Mic Muted
                    </>
                  ) : (
                    <>
                      <Mic size={12} aria-hidden="true" />
                      Mic On
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-secondary"
                onClick={live.toggleMute}
                data-testid="ask-live-mute-btn"
              >
                {live.muted ? (
                  <>
                    <VolumeX size={12} aria-hidden="true" />
                    Muted
                  </>
                ) : (
                  <>
                    <Volume2 size={12} aria-hidden="true" />
                    Voice On
                  </>
                )}
              </button>
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-danger"
                onClick={live.stopLive}
                data-testid="ask-live-stop-btn"
              >
                <PhoneOff size={12} aria-hidden="true" />
                End LIVE
              </button>
            </div>
          </div>
        )}

        {entries.length <= 1 && (
          <div className="vw-ask-chips" aria-label="Suggested queries">
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                className="vw-ask-chip"
                onClick={() => void submitAndSpeakIfLive(qp)}
              >
                {qp}
              </button>
            ))}
          </div>
        )}

        {manualSpeakError && (
          <div className="vw-alert-warn" style={{ margin: '6px 12px 0' }}>
            {manualSpeakError}
          </div>
        )}

        <div className="vw-ask-messages" data-testid="ask-messages">
          {entries.map((entry) => {
            const isSpeakingThis = speakingEntryId === entry.id;
            return (
              <div
                key={entry.id}
                className={`vw-ask-msg ${entry.role === 'user' ? 'is-user' : 'is-assistant'}`}
              >
                <div className="vw-ask-meta">
                  <span>
                    {entry.role === 'user' ? session.user.display_name : 'SMARTBIN ASSISTANT'}
                  </span>
                  <div className="vw-row" style={{ gap: 6 }}>
                    {entry.role === 'assistant' && (
                      <button
                        type="button"
                        className={`vw-ask-speak-btn ${isSpeakingThis ? 'is-speaking' : ''}`}
                        onClick={() => void handleSpeakMessage(entry)}
                        data-testid="ask-speak-msg-btn"
                        aria-label={isSpeakingThis ? 'Stop audio' : 'Listen to reply'}
                      >
                        {isSpeakingThis ? (
                          <>
                            <Square size={10} aria-hidden="true" />
                            <span>Stop</span>
                          </>
                        ) : (
                          <>
                            <Volume2 size={11} aria-hidden="true" />
                            <span>Listen</span>
                          </>
                        )}
                      </button>
                    )}
                    <span>{entry.time}</span>
                  </div>
                </div>

                {entry.pathLabel && (
                  <div className="vw-ask-path">
                    <Compass size={12} aria-hidden="true" />
                    <span>{entry.pathLabel}</span>
                  </div>
                )}

                {entry.abstained && (
                  <div className="vw-ask-denied-pill">
                    <ShieldAlert size={11} aria-hidden="true" />
                    <span>Verified jurisdiction abstain</span>
                  </div>
                )}

                <div className="vw-ask-text">{entry.text}</div>

                {entry.sourceUrl && (
                  <div className="vw-ask-source">
                    <a
                      href={entry.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="sb-source-link"
                      data-testid="ask-source-link"
                    >
                      <ExternalLink size={12} aria-hidden="true" />
                      <span>{entry.sourceLabel ?? entry.sourceUrl}</span>
                    </a>
                  </div>
                )}

                {entry.actions && entry.actions.length > 0 && (
                  <div className="vw-ask-actions">
                    {entry.actions
                      .filter((a) => !a.href)
                      .map((act, idx) => (
                        <button
                          key={`${entry.id}-act-${idx}`}
                          type="button"
                          className="vw-btn vw-btn-xs vw-btn-secondary"
                          onClick={() => {
                            if (act.tab) onSelectTab(act.tab);
                          }}
                        >
                          {act.label}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
          {busy && (
            <div className="vw-ask-msg is-assistant">
              <div className="vw-ask-text muted">Checking site records…</div>
            </div>
          )}
          <div ref={feedEndRef} />
        </div>

        <form className="sb-ask-composer-wrap" onSubmit={handleFormSubmit}>
          {dictation.error && <div className="vw-alert-warn">{dictation.error}</div>}
          <div className="sb-ask-composer-pill">
            <input
              type="text"
              className="sb-ask-pill-input"
              placeholder="Ask about SF sorting rules, bins, or open actions…"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              data-testid="ask-input"
            />
            {dictation.supported && (
              <button
                type="button"
                className="sb-icon-btn"
                onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
                aria-label={dictation.listening ? 'Stop voice dictation' : 'Dictate question'}
                data-testid="ask-dictation-btn"
              >
                {dictation.listening ? (
                  <MicOff size={16} color="var(--red)" aria-hidden="true" />
                ) : (
                  <Mic size={16} aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="submit"
              className="sb-ask-send-circle"
              disabled={busy || !inputValue.trim()}
              aria-label="Send message"
              data-testid="ask-send-btn"
            >
              <ArrowUp size={16} aria-hidden="true" />
            </button>
          </div>
          <p className="sb-ask-disclaimer">
            SmartBin uses verified San Francisco rules and abstains outside supported cities.
          </p>
        </form>
      </aside>
    </>
  );
}
