import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Compass,
  ExternalLink,
  Home,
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
import {
  apiClient,
  type CameraVisionResult,
  type DetectedLocationContext,
  type PulseSummaryResponse,
} from '../api/client';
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
  activeTab?: PrimaryTabId;
  pulseSummary?: PulseSummaryResponse | null;
  autoStartLiveNonce?: number;
  latestVision?: CameraVisionResult | null;
  detectedLocation?: DetectedLocationContext | null;
  cameraLiveActive?: boolean;
  uploadedPhotoName?: string | null;
  captureLiveFrameNow?: () => Promise<CameraVisionResult | null>;
  onRequestStartCamera?: () => void;
  onRequestCameraScan?: () => void;
  onLiveAutoFill?: (cmd: Omit<LiveAutoFillCommand, 'nonce'>) => void;
  onLivePhaseChange?: (phase: LiveVoicePhase) => void;
  onOpen?: () => void;
  onClose: () => void;
  onGoBack?: () => void;
  onGoHome?: () => void;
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
  if (/clean\s*cardboard|cardboard\s*box|carton\s*limpio/.test(norm)) {
    return 'clean_cardboard';
  }
  if (/aluminum\s*can|soda\s*can|lata\s*(de\s*)?aluminio/.test(norm)) {
    return 'aluminum_can';
  }
  if (/food\s*scraps|coffee\s*grounds|restos\s*de\s*comida/.test(norm)) {
    return 'food_scraps';
  }
  if (/coffee\s*cup|vaso\s*(de\s*)?cafe/.test(norm)) {
    return 'lined_coffee_cup';
  }
  if (/plastic\s*bag|plastic\s*film|bolsa\s*plastica/.test(norm)) {
    return 'dirty_plastic_film';
  }
  return null;
}

function detectNavigationTarget(norm: string): {
  tab?: PrimaryTabId;
  action?: 'back' | 'home';
  openQueue?: boolean;
  pathLabel?: string;
  pureNav: boolean;
} {
  if (
    /\b(go\s+back|back\s+to\s+previous|regresa|regresar|volver(\s+atras)?|ir\s+atras)\b/.test(
      norm
    )
  ) {
    return { action: 'back', pathLabel: 'Previous Screen', pureNav: true };
  }
  if (
    /\b(go\s+home|main\s+menu|home\s+screen|menu\s+principal|volver\s+al\s+inicio|ir\s+al\s+inicio)\b/.test(
      norm
    )
  ) {
    return { action: 'home', tab: 'capture', pathLabel: 'Main Screen', pureNav: true };
  }
  const isNavVerb =
    /\b(open|go\s+to|show|navigate|switch\s+to|view|take\s+me|abre|ir\s+a|muestra|ver|llevame)\b/.test(
      norm
    );
  const mentionsQueue = /offline\s*queue|on\s*device|cola\s*offline|sin\s*conexion/.test(norm);
  const mentionsPulse =
    /\bpulse\b|rewards?|shop|store|skin|block\s*league|leaderboard|streak|eco\s*coins?|recompensas|tienda|racha|liga/.test(
      norm
    );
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
  if (mentionsPulse) {
    return {
      tab: 'pulse',
      pathLabel: 'Pulse & Rewards',
      pureNav: isNavVerb || !detectSortingItem(norm),
    };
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
  readonly navigateAction?: 'back' | 'home';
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
  if (nav.action === 'back') {
    return {
      handled: true,
      navigateAction: 'back',
      pathLabel: nav.pathLabel,
      text: 'Returned to your previous screen.',
    };
  }
  if (nav.action === 'home') {
    return {
      handled: true,
      navigateTab: 'capture',
      navigateAction: 'home',
      pathLabel: nav.pathLabel,
      text: 'Returned to the Main Screen (Sort & Capture).',
    };
  }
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

  if (nav.pureNav && nav.tab === 'pulse') {
    return {
      handled: true,
      targetSiteId,
      navigateTab: 'pulse',
      pathLabel: 'Pulse & Rewards',
      text: `Opened SmartBin Pulse & Rewards for ${targetSite?.name ?? 'the active site'}.`,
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

function inferPreferredSpeechLocale(
  entries: readonly AskSmartBinEntry[],
  fallbackLocale: Locale
): Locale {
  const lastUser = [...entries].reverse().find((e) => e.role === 'user')?.text ?? '';
  if (
    /[áéíóúñ¿¡]|\b(hola|que|donde|como|porque|camara|basura|vidrio|tacho|contenedor|reciclaje|compostaje)\b/i.test(
      lastUser
    )
  ) {
    return 'es';
  }
  if (fallbackLocale === 'es') return 'es';
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('es')) {
    return 'es';
  }
  return 'en';
}

function buildProactiveLiveGreeting(params: {
  readonly vision: CameraVisionResult | null;
  readonly cameraLiveActive: boolean;
  readonly uploadedPhotoName: string | null;
  readonly detectedLocation: DetectedLocationContext | null;
  readonly activeSite: Site | null;
  readonly pulseSummary: PulseSummaryResponse | null;
  readonly speechLocale: Locale;
}): string {
  const areaLabel = params.detectedLocation
    ? `${params.detectedLocation.city}${params.detectedLocation.state ? `, ${params.detectedLocation.state}` : ''}`
    : params.activeSite?.name ?? 'San Francisco';
  const es = params.speechLocale === 'es';

  if (params.vision && !params.vision.abstained) {
    if (es) {
      return params.vision.is_wrong_bin
        ? `¡Hola! Veo ${params.vision.detected_item} en ${params.vision.visible_bin_stream}, pero en ${areaLabel} va en ${params.vision.recommended_bin}. Muévelo y dime "ya lo moví" para ganar 35 XP.`
        : `¡Hola! Veo ${params.vision.detected_item} listo para ${params.vision.recommended_bin} según las reglas de ${areaLabel}. ¿Quieres confirmar o preguntarme por qué va ahí?`;
    }
    return params.vision.is_wrong_bin
      ? `SmartBin Live ready at ${areaLabel}. I see ${params.vision.detected_item} in ${params.vision.visible_bin_stream}, but it belongs in ${params.vision.recommended_bin} — move it and say "I moved it" for +35 XP.`
      : `SmartBin Live ready at ${areaLabel}. I see ${params.vision.detected_item} for ${params.vision.recommended_bin}. Ask me why this rule applies or tap Confirm to log it.`;
  }

  if (params.cameraLiveActive) {
    return es
      ? `¡Hola! SmartBin Live ya está conectado con tu cámara en vivo en ${areaLabel}. Muéstrame el envase o el tacho y te digo al instante dónde tirarlo y por qué.`
      : `SmartBin Live is connected to your live camera at ${areaLabel}. Hold any item or bin in frame and I will identify the right bin and explain the local rule right away.`;
  }

  if (params.uploadedPhotoName) {
    return es
      ? `¡Hola! Veo que ya cargaste la foto ${params.uploadedPhotoName} en ${areaLabel}. ¿Quieres que repasemos el contenedor y las etiquetas o que encendamos la cámara en vivo?`
      : `SmartBin Live ready at ${areaLabel} — I see photo ${params.uploadedPhotoName} loaded on screen. Want to review the bin labels or switch to live camera?`;
  }

  const coins = params.pulseSummary?.profile.eco_coins_balance ?? 25;
  const streak = params.pulseSummary?.profile.current_streak_days ?? 0;
  return es
    ? `¡Hola! Soy SmartBin Live en ${areaLabel} (${coins} EcoCoins, racha ${streak}d). Enciende la cámara en vivo o dime qué vas a tirar para decirte el tacho correcto y por qué.`
    : `SmartBin Live ready at ${areaLabel} (${coins} EcoCoins, ${streak}-day streak). Point the live camera or tell me what you're tossing and I'll tell you which bin fits city rules and why.`;
}

export function AskSmartBinPanel({
  open,
  locale,
  session,
  sites,
  selectedSiteId,
  activeTab = 'capture',
  pulseSummary = null,
  autoStartLiveNonce = 0,
  latestVision = null,
  detectedLocation = null,
  cameraLiveActive = false,
  uploadedPhotoName = null,
  captureLiveFrameNow,
  onRequestStartCamera,
  onRequestCameraScan,
  onLiveAutoFill,
  onLivePhaseChange,
  onOpen,
  onClose,
  onGoBack,
  onGoHome,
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
  const cameraLiveActiveRef = useRef<boolean>(cameraLiveActive);
  cameraLiveActiveRef.current = cameraLiveActive;
  const uploadedPhotoNameRef = useRef<string | null>(uploadedPhotoName);
  uploadedPhotoNameRef.current = uploadedPhotoName;
  const activeTabRef = useRef<PrimaryTabId>(activeTab);
  activeTabRef.current = activeTab;
  const pulseSummaryRef = useRef<PulseSummaryResponse | null>(pulseSummary);
  pulseSummaryRef.current = pulseSummary;
  const captureLiveFrameRef = useRef(captureLiveFrameNow);
  captureLiveFrameRef.current = captureLiveFrameNow;
  const lastVisionAnalyzedAtRef = useRef<string | null>(latestVision?.analyzed_at ?? null);
  const lastSpokenVisionSigRef = useRef<string | null>(null);
  const pendingExplicitScanRef = useRef(false);
  const speakProactiveRef = useRef<(rawText: string, ttsLocale?: Locale) => Promise<void>>(
    async () => {}
  );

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
    if (nav.action === 'back') {
      onGoBack?.();
    } else if (nav.action === 'home') {
      onGoHome?.();
    } else if (nav.tab && nav.pureNav) {
      onSelectTab(nav.tab);
    }
    const autoFill = extractLiveCaptureAutoFill(rawText, activeSite);
    if (autoFill) {
      if (autoFill.triggerStartCamera) {
        onRequestStartCamera?.();
      }
      if (autoFill.triggerScanCamera) {
        pendingExplicitScanRef.current = true;
        if (cameraLiveActiveRef.current && captureLiveFrameRef.current) {
          void captureLiveFrameRef.current();
        } else {
          onRequestCameraScan?.();
        }
      }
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
    applyLiveNavigationEffects(clean);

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
      if (evaluated.navigateAction === 'back') {
        onGoBack?.();
      } else if (evaluated.navigateAction === 'home') {
        onGoHome?.();
      } else if (evaluated.navigateTab) {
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

      const visionLine = latestVisionRef.current
        ? `Live camera/photo inspection: detected_item="${latestVisionRef.current.detected_item}", visible_bin="${latestVisionRef.current.visible_bin_stream}", recommended_bin="${latestVisionRef.current.recommended_bin}", wrong_bin=${latestVisionRef.current.is_wrong_bin}.`
        : uploadedPhotoNameRef.current
          ? `Uploaded photo loaded on screen: ${uploadedPhotoNameRef.current}.`
          : cameraLiveActiveRef.current
            ? 'Live camera stream is currently active on screen.'
            : 'Camera is currently off.';
      const pulseLine = pulseSummaryRef.current
        ? `SmartBin Pulse: Level ${pulseSummaryRef.current.profile.level} (${pulseSummaryRef.current.profile.level_title}), ${pulseSummaryRef.current.profile.xp_total} XP, ${pulseSummaryRef.current.profile.eco_coins_balance} EcoCoins, ${pulseSummaryRef.current.profile.current_streak_days}d streak, BinHealth=${pulseSummaryRef.current.site_health.score ?? 'calibrating'}/100, AuditStatus=${pulseSummaryRef.current.roi_summary.headline}.`
        : '';
      const groundedPrompt = [
        'You are SmartBin Assistant, the AI camera, municipal sorting, and site zero-waste advisor inside SmartBin.',
        'Official San Francisco rules (sf-2026-12-05-v2) & WHY:',
        '- Empty glass bottle -> Blue recycling (glass shatters in compost and contaminates soil; infinitively recyclable in blue).',
        '- Greasy pizza box -> Green compost (food oil ruins recycled paper pulp, while soiled board composts cleanly).',
        '- Clean flattened cardboard -> Blue recycling; Empty aluminum can -> Blue recycling; Food scraps & coffee grounds -> Green compost.',
        '- Standard plastic-lined paper coffee cup -> Black landfill trash (inner plastic liner prevents composting/pulping; only BPI-certified compostable goes in green).',
        '- Loose plastic bag / soiled film -> Black landfill trash (NEVER loose in blue recycling; bags jam Recology SF optical/star-screen sorters).',
        '- Non-San-Francisco sites or batteries/hazmat -> abstain clearly on municipal bins and never guess city rules.',
        '- SF Audit thresholds: >10% recycling or >5% compost triggers 24 months mandatory Zero Waste Facilitator and up to $1,000/day in fines.',
        `User context: ${session.user.display_name} (role=${session.role}). Screen=${activeTabRef.current}. ${siteSummaryText}`,
        visionLine,
        pulseLine,
        `User question: ${clean}`,
        'Reply concisely in 1-3 factual sentences in the same language as the user:',
      ]
        .filter(Boolean)
        .join('\n');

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
    prepareFreshCameraVision: () =>
      cameraLiveActiveRef.current && captureLiveFrameRef.current
        ? captureLiveFrameRef.current()
        : Promise.resolve(latestVisionRef.current),
    getDetectedLocation: () => detectedLocationRef.current,
    getCameraLiveActive: () => cameraLiveActiveRef.current,
    getUploadedPhotoName: () => uploadedPhotoNameRef.current,
    getActiveTab: () => activeTabRef.current,
    createWebRtcSession: (params) => apiClient.createLiveVoiceSession(params),
    endWebRtcSession: (sessionId) => apiClient.endLiveVoiceSession(sessionId),
    synthesizeSpeech: (text, loc) => apiClient.synthesizeAskSpeech(text, loc),
    onWebRtcReady: ({ vision, isContextRefresh }) => {
      if (isContextRefresh) return;
      const speechLocale = inferPreferredSpeechLocale(entriesRef.current, locale);
      if (vision) {
        lastVisionAnalyzedAtRef.current = vision.analyzed_at;
        lastSpokenVisionSigRef.current = `${vision.detected_item}|${vision.visible_bin_stream}|${vision.recommended_bin}|${vision.is_wrong_bin}|${vision.abstained}`;
      }
      const greeting = buildProactiveLiveGreeting({
        vision,
        cameraLiveActive: cameraLiveActiveRef.current,
        uploadedPhotoName: uploadedPhotoNameRef.current,
        detectedLocation: detectedLocationRef.current,
        activeSite,
        pulseSummary: pulseSummaryRef.current,
        speechLocale,
      });
      appendEntry({
        id: `live-greeting-${Date.now()}`,
        role: 'assistant',
        text: greeting,
        time: 'LIVE',
        pathLabel: 'SmartBin Live · Camera & Rules Ready',
      });
      void speakProactiveRef.current(greeting, speechLocale);
    },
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

  speakProactiveRef.current = live.speakProactiveUpdate;

  useEffect(() => {
    if (!latestVision || latestVision.analyzed_at === lastVisionAnalyzedAtRef.current) return;
    lastVisionAnalyzedAtRef.current = latestVision.analyzed_at;
    const sig = `${latestVision.detected_item}|${latestVision.visible_bin_stream}|${latestVision.recommended_bin}|${latestVision.is_wrong_bin}|${latestVision.abstained}`;
    const changedSemantically = sig !== lastSpokenVisionSigRef.current;
    const explicitScan = pendingExplicitScanRef.current;
    pendingExplicitScanRef.current = false;

    if (live.active && (live.transport === 'webrtc' || live.transport === 'fallback')) {
      if (!changedSemantically && !explicitScan) {
        return;
      }
      lastSpokenVisionSigRef.current = sig;
      const speechLocale = inferPreferredSpeechLocale(entriesRef.current, locale);
      const summaryLine =
        speechLocale === 'es'
          ? latestVision.abstained
            ? `Cámara detecta ${latestVision.detected_item}. ${latestVision.action_instruction}`
            : latestVision.is_wrong_bin
              ? `¡Cuidado! Veo ${latestVision.detected_item} en ${latestVision.visible_bin_stream}. Cámbialo a ${latestVision.recommended_bin} y dime "ya lo moví" para ganar 35 XP.`
              : `Cámara detecta ${latestVision.detected_item} — va en ${latestVision.recommended_bin}. ${latestVision.action_instruction}`
          : latestVision.spoken_feedback ||
            `Camera sees ${latestVision.detected_item} — ${latestVision.action_instruction}`;

      appendEntry({
        id: `vision-${Date.now()}`,
        role: 'assistant',
        text: summaryLine,
        time: 'CAMERA',
        pathLabel: 'AI Vision + LIVE Bridge',
        sourceUrl: latestVision.source_url ?? undefined,
        sourceLabel: latestVision.source_label ?? undefined,
      });
      void live.speakProactiveUpdate(summaryLine, speechLocale);
      if (live.transport === 'webrtc') {
        live.restartLiveWithFreshContext(true);
      }
    }
  }, [latestVision, live, locale]);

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
            {live.canUseLoudspeakerMode && (
              <button
                type="button"
                className={`vw-btn vw-btn-xs vw-btn-secondary vw-live-audio-pill ${
                  live.transport === 'fallback' ? 'is-active' : ''
                }`}
                onClick={() =>
                  live.switchAudioMode(live.transport === 'fallback' ? 'webrtc' : 'loudspeaker')
                }
                aria-label={
                  live.transport === 'fallback' ? 'Switch to Call mode' : 'Switch to Loudspeaker mode'
                }
                data-testid="live-dock-audio-mode-btn"
              >
                <Volume2 size={12} aria-hidden="true" />
              </button>
            )}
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
          <div className="vw-row" style={{ gap: 8, minWidth: 0 }}>
            <button
              type="button"
              className="sb-nav-back-btn"
              onClick={() => (onGoBack ? onGoBack() : onClose())}
              aria-label="Back to screen"
              title="Back to previous screen"
              data-testid="ask-back-btn"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              <span>Back</span>
            </button>
            <MessageSquare size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} aria-hidden="true" />
            <div style={{ minWidth: 0 }}>
              <div className="vw-pane-title">Ask SmartBin</div>
              <div className="vw-ask-sub">
                ChatGPT Live Voice (WebRTC) + SF City Rules
              </div>
            </div>
          </div>
          <div className="vw-row" style={{ gap: 6 }}>
            {onGoHome && (
              <button
                type="button"
                className="sb-nav-home-btn"
                onClick={onGoHome}
                aria-label="Main menu"
                title="Return to Main Screen"
                data-testid="ask-home-btn"
              >
                <Home size={14} aria-hidden="true" />
              </button>
            )}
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
                  else if (live.transport === 'fallback' && live.tapToSpeakNeeded) {
                    live.resumeTapToSpeak();
                  }
                }}
                aria-label={livePhaseLabel}
                title={
                  live.phase === 'speaking'
                    ? 'Tap to interrupt and speak'
                    : live.transport === 'fallback' && live.tapToSpeakNeeded
                      ? 'Tap to speak'
                      : livePhaseLabel
                }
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
                    ? live.transport === 'fallback'
                      ? live.tapToSpeakNeeded
                        ? 'Tap the orb to speak (bottom loudspeaker active).'
                        : 'Loudspeaker ON (bottom speaker) — speak clearly, or tap orb to interrupt.'
                      : live.speakerBoost
                      ? 'WebRTC LIVE · Voice Boost ON — tap orb or speak when ready.'
                      : 'Full-duplex LIVE active — speak or interrupt anytime.'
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
              {cameraLiveActive && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={() => {
                    pendingExplicitScanRef.current = true;
                    if (captureLiveFrameNow) {
                      void captureLiveFrameNow();
                    } else {
                      onRequestCameraScan?.();
                    }
                  }}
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
              {live.transport === 'fallback' && live.tapToSpeakNeeded && (
                <button
                  type="button"
                  className="vw-btn vw-btn-xs vw-btn-primary"
                  onClick={live.resumeTapToSpeak}
                  data-testid="ask-live-tap-speak-btn"
                >
                  <Mic size={12} aria-hidden="true" />
                  Tap to Speak
                </button>
              )}
              {live.canUseLoudspeakerMode && (
                <button
                  type="button"
                  className={`vw-btn vw-btn-xs vw-btn-secondary vw-live-audio-pill ${
                    live.transport === 'fallback' ? 'is-active' : ''
                  }`}
                  onClick={() =>
                    live.switchAudioMode(live.transport === 'fallback' ? 'webrtc' : 'loudspeaker')
                  }
                  data-testid="ask-live-audio-mode-btn"
                >
                  <Volume2 size={12} aria-hidden="true" />
                  {live.transport === 'fallback'
                    ? 'Speaker ON · Switch to Call'
                    : 'Loudspeaker Mode'}
                </button>
              )}
              {live.transport === 'webrtc' && (
                <button
                  type="button"
                  className={`vw-btn vw-btn-xs vw-btn-secondary vw-live-audio-pill ${
                    live.speakerBoost ? 'is-active' : ''
                  }`}
                  onClick={live.toggleSpeakerBoost}
                  data-testid="ask-live-boost-btn"
                >
                  <Volume2 size={12} aria-hidden="true" />
                  {live.speakerBoost ? 'Boost +6dB' : 'Boost Off'}
                </button>
              )}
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
            {live.mobileHandset && live.transport === 'webrtc' && (
              <div className="vw-live-audio-tip" data-testid="ask-live-mobile-audio-tip">
                {live.canUseLoudspeakerMode
                  ? 'Hearing the quiet top earpiece? Tap Loudspeaker Mode for full bottom-speaker sound.'
                  : 'Voice Boost +6dB is active. For max bottom-speaker volume on mobile web, use Safari or headphones.'}
              </div>
            )}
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
