// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  normalizeRunProfile,
  VeriWasteError,
  type OutboundPolicy,
  type RunProfile,
  type RecipientChannel,
} from '../../contracts/index.ts';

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

export function assertRecipientDomainAllowed(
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
