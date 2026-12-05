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
  livePhase?: LiveVoicePhase;
}

export function AiStatusStrip({
  status,
  livePhase = 'off',
}: AiStatusStripProps) {
  const isLiveActive =
    livePhase === 'listening' || livePhase === 'thinking' || livePhase === 'speaking';

  const label = isLiveActive
    ? livePhase === 'listening'
      ? 'LIVE active — Listening…'
      : livePhase === 'speaking'
      ? 'LIVE active — Speaking reply…'
      : 'LIVE active — Thinking…'
    : status.message;

  return (
    <footer
      className={`sb-ai-footer ${isLiveActive ? 'is-live-urgent' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="sb-ai-footer-left">
        <span className={isLiveActive ? 'badge-danger' : 'badge-info'}>{status.stepLabel}</span>
        <span className="sb-ai-footer-msg">{label}</span>
      </div>
    </footer>
  );
}
