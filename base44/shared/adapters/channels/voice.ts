// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { randomUUID } from 'node:crypto';
import { VeriWasteError, type OutboundPolicy } from '../../contracts/index.ts';

export type VoiceCallState = 'ringing' | 'joined' | 'transferred' | 'ended' | 'no_answer';

export interface VoiceCallEventRecord {
  readonly id: string;
  readonly org_id: string;
  readonly dispute_id: string;
  readonly call_sid: string;
  readonly state: VoiceCallState;
  readonly dtmf_digit: string | null;
  readonly human_joined: boolean;
  readonly recording_blocked: true;
  readonly constitutes_financial_approval: false;
  readonly created_at: string;
}

export interface VoiceSimulateInput {
  readonly org_id: string;
  readonly dispute_id: string;
  readonly call_sid?: string;
  readonly action: 'initiate' | 'press_1' | 'transfer' | 'end' | 'no_answer';
  readonly dtmf_digit?: string;
  readonly outboundPolicy?: OutboundPolicy;
  readonly requireVoiceEnabledForLive?: boolean;
}

export function simulateVoiceCallEvent(input: VoiceSimulateInput): VoiceCallEventRecord {
  if (
    input.requireVoiceEnabledForLive &&
    input.outboundPolicy &&
    !input.outboundPolicy.voice_enabled
  ) {
    throw new VeriWasteError(
      'VW_CHANNEL_DISABLED',
      'Live voice channel is disabled by default until mandate and consent are verified'
    );
  }

  const callSid = input.call_sid ?? `SIM_CALL_${randomUUID().slice(0, 12)}`;
  let state: VoiceCallState;
  let dtmf: string | null = input.dtmf_digit ?? null;
  let humanJoined = false;

  switch (input.action) {
    case 'initiate':
      state = 'ringing';
      break;
    case 'press_1':
      state = 'joined';
      dtmf = input.dtmf_digit ?? '1';
      humanJoined = dtmf === '1';
      break;
    case 'transfer':
      state = 'transferred';
      humanJoined = true;
      break;
    case 'end':
      state = 'ended';
      break;
    case 'no_answer':
      state = 'no_answer';
      break;
  }

  return {
    id: randomUUID(),
    org_id: input.org_id,
    dispute_id: input.dispute_id,
    call_sid: callSid,
    state,
    dtmf_digit: dtmf,
    human_joined: humanJoined,
    // Always block recording by default and explicitly declare Press-1 is NOT financial approval
    recording_blocked: true,
    constitutes_financial_approval: false,
    created_at: new Date().toISOString(),
  };
}
