import {
  getVisualStateDescriptor,
  VISUAL_STATES,
  type DisputeAction,
  type InvoiceAudit,
  type VisualState,
} from '@veriwaste/contracts';
import type { Locale } from '../i18n/translations';

interface VisualStateBadgeProps {
  state: VisualState;
  locale: Locale;
  compact?: boolean;
}

const TONE_ICON: Record<string, string> = {
  neutral: '○',
  info: '●',
  warning: '▲',
  danger: '■',
  success: '✓',
};

export function VisualStateBadge({ state, locale, compact = false }: VisualStateBadgeProps) {
  const desc = getVisualStateDescriptor(state);
  const label = locale === 'es' ? desc.label_es : desc.label_en;

  return (
    <span
      className={`vs-badge vs-tone-${desc.tone}${compact ? ' vs-compact' : ''}`}
      data-visual-state={state}
      title={`${state}: ${label}`}
    >
      <span className="vs-icon" aria-hidden="true">
        {TONE_ICON[desc.tone] ?? '●'}
      </span>
      <span className="vs-text">{label}</span>
    </span>
  );
}

export function VisualStateLegend({ locale }: { locale: Locale }) {
  return (
    <div className="vs-legend" aria-label="Visual State Legend">
      {VISUAL_STATES.map((st) => (
        <VisualStateBadge key={st} state={st} locale={locale} compact />
      ))}
    </div>
  );
}

export function deriveAuditVisualState(
  audit: Pick<InvoiceAudit, 'status' | 'visual_state'> & {
    has_risk_lt_7d?: boolean;
    missing_evidence_count?: number;
  }
): VisualState {
  if (audit.visual_state) return audit.visual_state;
  switch (audit.status) {
    case 'queued':
    case 'extracting':
      return 'partial_upload';
    case 'extracted':
      return 'extracted';
    case 'in_review':
      return 'in_review';
    case 'blocked':
      return 'blocked_by_evidence';
    case 'disputed':
      return 'sent';
    case 'closed':
      return 'credited_reconciled';
    case 'CLEAN_NO_DISPUTE':
    case 'ready':
    default:
      if (audit.has_risk_lt_7d) return 'uncertain_deadline';
      if ((audit.missing_evidence_count ?? 0) > 0) return 'blocked_by_evidence';
      return 'extracted';
  }
}

export function deriveDisputeVisualState(dispute: DisputeAction): VisualState {
  if (dispute.visual_state) return dispute.visual_state;
  switch (dispute.status) {
    case 'needs_evidence':
      return 'blocked_by_evidence';
    case 'draft':
    case 'ready':
    case 'approved':
      return 'in_review';
    case 'queued':
      return dispute.recipient_channel === 'local_mailbox' ||
        dispute.recipient_channel === 'voice_sim'
        ? 'simulated_channel'
        : 'pending_network';
    case 'sent':
    case 'acknowledged':
      return dispute.recipient_channel === 'local_mailbox' ||
        dispute.recipient_channel === 'voice_sim'
        ? 'simulated_channel'
        : 'sent';
    case 'delivery_unknown':
      return 'uncertain_deadline';
    case 'credited_partial':
    case 'credited_full':
      return 'credited_reconciled';
    case 'denied':
    case 'withdrawn':
      return 'blocked_by_evidence';
  }
}
