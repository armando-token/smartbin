import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  normalizeRunProfile,
  VeriWasteError,
  type OutboundPolicy,
  type RunProfile,
  type RecipientChannel,
} from '@veriwaste/contracts';

export type ChannelMode = 'local_mailbox' | 'live_restricted';

export interface ChannelPolicyCheckInput {
  readonly runProfile: RunProfile;
  readonly dispatchEnabled: boolean;
  readonly channelMode: ChannelMode;
  readonly recipientChannel: RecipientChannel;
  readonly recipientEmail: string | null;
  readonly outboundPolicy?: OutboundPolicy;
  readonly approvedRecipients?: readonly string[];
}

export function evaluateChannelPolicy(input: ChannelPolicyCheckInput): {
  readonly allowed: true;
  readonly effective_channel_mode: ChannelMode;
  readonly is_simulated: boolean;
} {
  if (!input.dispatchEnabled) {
    throw new VeriWasteError(
      'VW_CHANNEL_DISABLED',
      'Outbound dispatch is disabled (DISPATCH_ENABLED=false)'
    );
  }

  if (input.outboundPolicy && !input.outboundPolicy.allowed_channels.includes(input.recipientChannel)) {
    throw new VeriWasteError(
      'VW_CHANNEL_DISABLED',
      `Channel "${input.recipientChannel}" is not permitted by organization outbound_policy`
    );
  }

  const normalized = normalizeRunProfile(input.runProfile);

  if (
    (normalized.is_replay ||
      normalized.canonical_profile === 'synthetic_local' ||
      input.channelMode === 'local_mailbox') &&
    input.recipientChannel !== 'local_mailbox' &&
    input.recipientChannel !== 'manual_export' &&
    input.recipientChannel !== 'voice_sim'
  ) {
    throw new VeriWasteError(
      'VW_CHANNEL_DISABLED',
      `External channel "${input.recipientChannel}" is disabled in ${input.runProfile} / ${input.channelMode} mode`
    );
  }

  if (input.recipientEmail && input.outboundPolicy?.allowed_recipient_domains.length) {
    const domain = input.recipientEmail.split('@')[1]?.toLowerCase() ?? '';
    const allowed = input.outboundPolicy.allowed_recipient_domains.map((d) => d.toLowerCase());
    if (!allowed.includes(domain)) {
      throw new VeriWasteError(
        'VW_CHANNEL_DISABLED',
        `Recipient domain "${domain}" is not in organization allowed_recipient_domains`
      );
    }
  }

  if (
    normalized.canonical_profile === 'demo' &&
    input.recipientEmail &&
    input.approvedRecipients &&
    !input.approvedRecipients.map((r) => r.toLowerCase()).includes(input.recipientEmail.toLowerCase())
  ) {
    throw new VeriWasteError(
      'VW_CHANNEL_DISABLED',
      `Recipient "${input.recipientEmail}" is not in vendor_masters.approved_recipients for pilot profile`
    );
  }

  const isSimulated =
    input.channelMode === 'local_mailbox' ||
    input.recipientChannel === 'local_mailbox' ||
    input.recipientChannel === 'voice_sim';

  return {
    allowed: true,
    effective_channel_mode: input.channelMode,
    is_simulated: isSimulated,
  };
}

export interface LocalMailboxSendParams {
  readonly org_id: string;
  readonly dispute_id: string;
  readonly outbox_id: string;
  readonly recipient: string;
  readonly subject: string;
  readonly body_text: string;
  readonly attachments?: readonly Record<string, unknown>[];
  readonly mailboxLogPath?: string;
  readonly runProfile?: RunProfile;
  readonly dispatchEnabled?: boolean;
  readonly channelMode?: ChannelMode;
  readonly outboundPolicy?: OutboundPolicy;
  readonly approvedRecipients?: readonly string[];
  readonly simulateTimeoutAfterSubmit?: boolean;
}

export interface LocalMailboxMessageRecord {
  readonly id: string;
  readonly org_id: string;
  readonly dispute_id: string;
  readonly outbox_id: string;
  readonly recipient: string;
  readonly subject: string;
  readonly body_text: string;
  readonly attachments: readonly Record<string, unknown>[];
  readonly channel_mode: ChannelMode;
  readonly external_ref: string;
  readonly delivery_status: 'sent' | 'delivery_unknown';
  readonly is_simulated: boolean;
  readonly error_code: string | null;
  readonly created_at: string;
}

export function sendLocalMailbox(
  params: LocalMailboxSendParams
): LocalMailboxMessageRecord {
  const policy = evaluateChannelPolicy({
    runProfile: params.runProfile ?? ((process.env.RUN_PROFILE as RunProfile) || 'local_offline'),
    dispatchEnabled: params.dispatchEnabled ?? process.env.DISPATCH_ENABLED !== 'false',
    channelMode: params.channelMode ?? ((process.env.CHANNEL_MODE as ChannelMode) || 'local_mailbox'),
    recipientChannel: 'local_mailbox',
    recipientEmail: params.recipient,
    outboundPolicy: params.outboundPolicy,
    approvedRecipients: params.approvedRecipients,
  });

  const externalRef = `local-mbox-${params.outbox_id.slice(0, 8)}-${randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();

  // Persist into verifiable local mailbox sink BEFORE simulating timeout (E09),
  // so reconciliation can detect the accepted message and avoid duplicate send.
  const record: LocalMailboxMessageRecord = {
    id: randomUUID(),
    org_id: params.org_id,
    dispute_id: params.dispute_id,
    outbox_id: params.outbox_id,
    recipient: params.recipient,
    subject: params.subject,
    body_text: params.body_text,
    attachments: [...(params.attachments ?? [])],
    channel_mode: policy.effective_channel_mode,
    external_ref: externalRef,
    delivery_status: params.simulateTimeoutAfterSubmit ? 'delivery_unknown' : 'sent',
    is_simulated: policy.is_simulated,
    error_code: params.simulateTimeoutAfterSubmit ? 'VW_DELIVERY_TIMEOUT_AFTER_SUBMIT' : null,
    created_at: nowIso,
  };

  if (params.mailboxLogPath) {
    const absLog = resolve(params.mailboxLogPath);
    mkdirSync(dirname(absLog), { recursive: true });
    appendFileSync(absLog, `${JSON.stringify({ ...record, delivery_status: 'accepted_by_sink' })}\n`, 'utf8');
  }

  return record;
}

export function readLocalMailboxSink(mailboxLogPath: string): LocalMailboxMessageRecord[] {
  const absLog = resolve(mailboxLogPath);
  if (!existsSync(absLog)) return [];
  return readFileSync(absLog, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as LocalMailboxMessageRecord);
}
