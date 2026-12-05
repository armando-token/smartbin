import { Bot, MessageSquare, Radio } from 'lucide-react';
import type { Locale } from '../i18n/translations';
import type { LiveVoicePhase } from '../assistant/useLiveVoiceConversation';

export type AiOrbState = 'idle' | 'listening' | 'recording' | 'thinking';

export interface AiStripStatus {
  state: AiOrbState;
  message: string;
  stepLabel: string;
}

interface AiStatusStripProps {
  status: AiStripStatus;
  locale?: Locale;
  askOpen?: boolean;
  livePhase?: LiveVoicePhase;
  onToggleAsk?: () => void;
  onStartLive?: () => void;
}

export function AiStatusStrip({
  status,
  locale = 'en',
  askOpen = false,
  livePhase = 'off',
  onToggleAsk,
  onStartLive,
}: AiStatusStripProps) {
  const effectiveOrbState: AiOrbState =
    livePhase === 'listening'
      ? 'listening'
      : livePhase === 'thinking'
      ? 'thinking'
      : livePhase === 'speaking'
      ? 'recording'
      : status.state;

  const stateClass =
    effectiveOrbState === 'listening'
      ? 'listening'
      : effectiveOrbState === 'recording'
      ? 'recording'
      : effectiveOrbState === 'thinking'
      ? 'thinking'
      : '';

  const isLiveActive =
    livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking';

  return (
    <div className={`ai-strip ${stateClass}`} role="status" aria-live="polite">
      <div className="ai-orb" aria-hidden="true">
        <Bot />
        <div className="ai-waves">
          <span className="ai-wave-bar" />
          <span className="ai-wave-bar" />
          <span className="ai-wave-bar" />
          <span className="ai-wave-bar" />
          <span className="ai-wave-bar" />
        </div>
      </div>
      <div className="ai-msg">
        {isLiveActive
          ? !askOpen
            ? locale === 'es'
              ? 'LIVE activo — Hablando mientras navegas · Toca para abrir chat'
              : 'LIVE active — Talking while you browse · Tap to open chat'
            : livePhase === 'listening'
            ? locale === 'es'
              ? 'LIVE activo — Escuchando tu voz…'
              : 'LIVE active — Listening…'
            : livePhase === 'speaking'
            ? locale === 'es'
              ? 'LIVE activo — Respondiendo en voz alta…'
              : 'LIVE active — Speaking reply…'
            : locale === 'es'
            ? 'LIVE activo — Consultando…'
            : 'LIVE active — Thinking…'
          : status.message}
      </div>
      {onStartLive && (
        <button
          type="button"
          className={`vw-live-toggle ${isLiveActive ? 'is-active' : ''}`}
          onClick={onStartLive}
          aria-pressed={isLiveActive}
          data-testid="strip-live-btn"
        >
          <span className="vw-live-dot" aria-hidden="true" />
          <Radio size={11} aria-hidden="true" />
          <span>LIVE</span>
        </button>
      )}
      {onToggleAsk && (
        <button
          type="button"
          className={`vw-btn vw-btn-xs ${askOpen ? 'vw-btn-primary' : ''}`}
          onClick={onToggleAsk}
          aria-expanded={askOpen}
          data-testid="strip-ask-btn"
        >
          <MessageSquare size={12} aria-hidden="true" />
          {locale === 'es' ? 'Preguntar' : 'Ask'}
        </button>
      )}
      <span className="ai-step">{status.stepLabel}</span>
    </div>
  );
}
