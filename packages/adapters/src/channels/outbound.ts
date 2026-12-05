import { randomUUID } from 'node:crypto';
import {
  normalizeRunProfile,
  VeriWasteError,
  type OutboundPolicy,
  type RunProfile,
} from '@veriwaste/contracts';
import {
  evaluateChannelPolicy,
  readLocalMailboxSink,
  sendLocalMailbox,
  type ChannelMode,
} from './mailbox.js';
import { simulateVoiceCallEvent, type VoiceCallEventRecord } from './voice.js';

export type OutboundChannelKind =
  | 'local_mailbox'
  | 'in_app_notice'
  | 'webhook_email'
  | 'voice_sim';

export interface OutboundChannelAdapterOptions {
  readonly runProfile?: RunProfile;
  readonly replayMode?: boolean;
  readonly dispatchEnabled?: boolean;
  readonly channelMode?: ChannelMode;
  readonly mailboxLogPath?: string;
  readonly webhookEmailUrl?: string | null;
  readonly allowedRecipientDomains?: readonly string[];
  readonly timeoutMs?: number;
  readonly fetchFn?: typeof fetch;
}

export interface OutboundSendRequest {
  readonly channel: OutboundChannelKind;
  readonly org_id: string;
  readonly dispute_id: string;
  readonly outbox_id: string;
  readonly idempotency_key: string;
  readonly recipient?: string | null;
  readonly subject?: string;
  readonly body_text?: string;
  readonly attachments?: readonly Record<string, unknown>[];
  readonly outboundPolicy?: OutboundPolicy;
  readonly approvedRecipients?: readonly string[];
  readonly voiceAction?: 'initiate' | 'press_1' | 'transfer' | 'end' | 'no_answer';
  readonly dtmfDigit?: string;
  readonly callSid?: string;
  readonly simulateTimeoutAfterSubmit?: boolean;
}

export interface OutboundSendOutcome {
  readonly channel: OutboundChannelKind;
  readonly delivery_status: 'sent' | 'delivery_unknown';
  readonly external_ref: string;
  readonly is_simulated: boolean;
  readonly error_code: string | null;
  readonly constitutes_financial_approval: false;
  readonly voice_event?: VoiceCallEventRecord;
  readonly in_app_notice?: {
    readonly id: string;
    readonly org_id: string;
    readonly dispute_id: string;
    readonly title: string;
    readonly message: string;
    readonly created_at: string;
  };
  readonly created_at: string;
}

function assertRecipientDomainAllowed(
  recipientEmail: string,
  allowedDomains: readonly string[]
): void {
  const atIdx = recipientEmail.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === recipientEmail.length - 1) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Invalid recipient email address: "${recipientEmail}"`
    );
  }
  const domain = recipientEmail.slice(atIdx + 1).toLowerCase().trim();
  const normalized = allowedDomains.map((d) => d.toLowerCase().trim()).filter(Boolean);
  if (normalized.length > 0 && !normalized.includes(domain)) {
    throw new VeriWasteError(
      'VW_CHANNEL_DISABLED',
      `Recipient domain "${domain}" is not in ALLOWED_RECIPIENT_DOMAINS (${normalized.join(', ')})`
    );
  }
}

export function createOutboundChannelAdapter(
  options: OutboundChannelAdapterOptions = {}
) {
  const normalized = normalizeRunProfile(
    options.runProfile ?? process.env.RUN_PROFILE,
    options.replayMode ?? process.env.REPLAY_MODE === 'true'
  );
  const dispatchEnabled =
    options.dispatchEnabled ?? process.env.DISPATCH_ENABLED !== 'false';
  const channelMode: ChannelMode =
    options.channelMode ?? ((process.env.CHANNEL_MODE as ChannelMode) || 'local_mailbox');
  const allowedDomains = options.allowedRecipientDomains ?? [
    'recology.example',
    'smartwaste.example',
    'veriwaste.local',
  ];
  const timeoutMs = options.timeoutMs ?? 8000;
  const fetchFn = options.fetchFn ?? fetch;

  return {
    async send(req: OutboundSendRequest): Promise<OutboundSendOutcome> {
      if (!dispatchEnabled) {
        throw new VeriWasteError(
          'VW_CHANNEL_DISABLED',
          'Outbound dispatch is disabled (DISPATCH_ENABLED=false)'
        );
      }

      if (normalized.is_replay) {
        throw new VeriWasteError(
          'VW_CHANNEL_DISABLED',
          'Outbound dispatch is strictly disabled in synthetic_replay mode'
        );
      }

      const nowIso = new Date().toISOString();

      if (req.channel === 'voice_sim') {
        const voiceEvent = simulateVoiceCallEvent({
          org_id: req.org_id,
          dispute_id: req.dispute_id,
          call_sid: req.callSid,
          action: req.voiceAction ?? 'initiate',
          dtmf_digit: req.dtmfDigit,
          outboundPolicy: req.outboundPolicy,
          requireVoiceEnabledForLive: false,
        });
        return {
          channel: 'voice_sim',
          delivery_status: 'sent',
          external_ref: voiceEvent.call_sid,
          is_simulated: true,
          error_code: null,
          constitutes_financial_approval: false,
          voice_event: voiceEvent,
          created_at: nowIso,
        };
      }

      if (req.channel === 'in_app_notice') {
        const noticeId = randomUUID();
        return {
          channel: 'in_app_notice',
          delivery_status: 'sent',
          external_ref: `inapp-${noticeId.slice(0, 12)}`,
          is_simulated: true,
          error_code: null,
          constitutes_financial_approval: false,
          in_app_notice: {
            id: noticeId,
            org_id: req.org_id,
            dispute_id: req.dispute_id,
            title: req.subject ?? 'VeriWaste Notice',
            message: req.body_text ?? '',
            created_at: nowIso,
          },
          created_at: nowIso,
        };
      }

      if (req.channel === 'local_mailbox') {
        if (req.recipient) {
          assertRecipientDomainAllowed(req.recipient, allowedDomains);
        }
        const rec = sendLocalMailbox({
          org_id: req.org_id,
          dispute_id: req.dispute_id,
          outbox_id: req.outbox_id,
          recipient: req.recipient ?? 'billing@veriwaste.local',
          subject: req.subject ?? `Dispute ${req.dispute_id}`,
          body_text: req.body_text ?? '',
          attachments: req.attachments,
          mailboxLogPath: options.mailboxLogPath,
          runProfile: normalized.canonical_profile,
          dispatchEnabled,
          channelMode,
          outboundPolicy: req.outboundPolicy,
          approvedRecipients: req.approvedRecipients,
          simulateTimeoutAfterSubmit: req.simulateTimeoutAfterSubmit,
        });
        return {
          channel: 'local_mailbox',
          delivery_status: rec.delivery_status,
          external_ref: rec.external_ref,
          is_simulated: rec.is_simulated,
          error_code: rec.error_code,
          constitutes_financial_approval: false,
          created_at: rec.created_at,
        };
      }

      // webhook_email: strictly requires non-offline profile, live_restricted (or explicit webhook URL), and ALLOWED_RECIPIENT_DOMAINS
      if (normalized.canonical_profile === 'synthetic_local') {
        throw new VeriWasteError(
          'VW_CHANNEL_DISABLED',
          'webhook_email is disabled in synthetic_local mode'
        );
      }
      if (!req.recipient) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          'Recipient email is required for webhook_email channel'
        );
      }
      assertRecipientDomainAllowed(req.recipient, allowedDomains);

      evaluateChannelPolicy({
        runProfile: normalized.canonical_profile,
        dispatchEnabled,
        channelMode: 'live_restricted',
        recipientChannel: 'email',
        recipientEmail: req.recipient,
        outboundPolicy: req.outboundPolicy,
        approvedRecipients: req.approvedRecipients,
      });

      if (!options.webhookEmailUrl) {
        throw new VeriWasteError(
          'VW_CHANNEL_DISABLED',
          'webhookEmailUrl is not configured for webhook_email channel'
        );
      }

      const externalRef = `wh-email-${req.outbox_id.slice(0, 8)}-${randomUUID().slice(0, 8)}`;

      try {
        const resp = await fetchFn(options.webhookEmailUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': req.idempotency_key,
          },
          body: JSON.stringify({
            org_id: req.org_id,
            dispute_id: req.dispute_id,
            outbox_id: req.outbox_id,
            external_ref: externalRef,
            recipient: req.recipient,
            subject: req.subject ?? '',
            body_text: req.body_text ?? '',
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (req.simulateTimeoutAfterSubmit) {
          return {
            channel: 'webhook_email',
            delivery_status: 'delivery_unknown',
            external_ref: externalRef,
            is_simulated: false,
            error_code: 'VW_DELIVERY_TIMEOUT_AFTER_SUBMIT',
            constitutes_financial_approval: false,
            created_at: nowIso,
          };
        }

        if (!resp.ok) {
          return {
            channel: 'webhook_email',
            delivery_status: 'delivery_unknown',
            external_ref: externalRef,
            is_simulated: false,
            error_code: `WEBHOOK_EMAIL_HTTP_${resp.status}`,
            constitutes_financial_approval: false,
            created_at: nowIso,
          };
        }

        return {
          channel: 'webhook_email',
          delivery_status: 'sent',
          external_ref: externalRef,
          is_simulated: false,
          error_code: null,
          constitutes_financial_approval: false,
          created_at: nowIso,
        };
      } catch {
        return {
          channel: 'webhook_email',
          delivery_status: 'delivery_unknown',
          external_ref: externalRef,
          is_simulated: false,
          error_code: 'VW_DELIVERY_TIMEOUT_AFTER_SUBMIT',
          constitutes_financial_approval: false,
          created_at: nowIso,
        };
      }
    },
  };
}

export interface ReconcileDeliveryUnknownInput {
  readonly outbox_id: string;
  readonly external_ref?: string | null;
  readonly mailboxLogPath?: string;
  readonly lookupProviderReceipt?: (params: {
    readonly outbox_id: string;
    readonly external_ref?: string | null;
  }) => Promise<{ readonly status: 'accepted' | 'not_found' | 'unknown'; readonly external_ref?: string | null }>;
}

export interface ReconcileDeliveryUnknownOutcome {
  readonly outbox_id: string;
  readonly action: 'mark_sent' | 'safe_to_retry' | 'keep_unknown';
  readonly external_ref: string | null;
  readonly duplicate_prevented: boolean;
  readonly reason: string;
}

/**
 * Reconciles uncertain (`delivery_unknown`) deliveries against the local mailbox sink
 * or external provider receipt BEFORE permitting any retry (INT-08).
 */
export async function reconcileDeliveryUnknown(
  input: ReconcileDeliveryUnknownInput
): Promise<ReconcileDeliveryUnknownOutcome> {
  if (input.mailboxLogPath) {
    const entries = readLocalMailboxSink(input.mailboxLogPath);
    const matched = entries.find(
      (e) =>
        e.outbox_id === input.outbox_id ||
        (input.external_ref && e.external_ref === input.external_ref)
    );
    if (matched) {
      return {
        outbox_id: input.outbox_id,
        action: 'mark_sent',
        external_ref: matched.external_ref,
        duplicate_prevented: true,
        reason: 'ACCEPTED_IN_LOCAL_MAILBOX_SINK',
      };
    }
  }

  if (input.lookupProviderReceipt) {
    try {
      const receipt = await input.lookupProviderReceipt({
        outbox_id: input.outbox_id,
        external_ref: input.external_ref,
      });
      if (receipt.status === 'accepted') {
        return {
          outbox_id: input.outbox_id,
          action: 'mark_sent',
          external_ref: receipt.external_ref ?? input.external_ref ?? null,
          duplicate_prevented: true,
          reason: 'ACCEPTED_BY_PROVIDER_RECEIPT',
        };
      }
      if (receipt.status === 'unknown') {
        return {
          outbox_id: input.outbox_id,
          action: 'keep_unknown',
          external_ref: input.external_ref ?? null,
          duplicate_prevented: true,
          reason: 'PROVIDER_STATUS_STILL_UNCERTAIN',
        };
      }
    } catch {
      return {
        outbox_id: input.outbox_id,
        action: 'keep_unknown',
        external_ref: input.external_ref ?? null,
        duplicate_prevented: true,
        reason: 'PROVIDER_RECONCILE_LOOKUP_FAILED',
      };
    }
  }

  return {
    outbox_id: input.outbox_id,
    action: 'safe_to_retry',
    external_ref: null,
    duplicate_prevented: false,
    reason: 'NO_SINK_OR_PROVIDER_RECEIPT_FOUND',
  };
}
