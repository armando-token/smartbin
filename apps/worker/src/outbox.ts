import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  createOutboundChannelAdapter,
  evaluateChannelPolicy,
  reconcileDeliveryUnknown as reconcileDeliveryUnknownAdapter,
  type OutboundChannelKind,
  type ReconcileDeliveryUnknownInput,
} from '@veriwaste/adapters';
import {
  computePackageDigest,
  VeriWasteError,
  type DisputePackagePayload,
  type OutboundPolicy,
  type RecipientChannel,
} from '@veriwaste/contracts';
import { validateDisputePackageWithGuardian } from './agents/pipeline.js';
import type { WorkerConfig } from './config.js';
import { withWorkerTenantTx, withWorkerTx } from './db.js';
import { loadKnownOrgIds, recordKnownOrgId } from './knownOrgs.js';
import { emitWorkerTraceSpan } from './traces.js';

export interface ClaimedOutboxRow {
  readonly id: string;
  readonly org_id: string;
  readonly aggregate_type: string;
  readonly aggregate_id: string;
  readonly event_id: string;
  readonly event_type: string;
  readonly schema_version: string;
  readonly payload: Record<string, unknown>;
  readonly idempotency_key: string;
  readonly lease_token: string;
  readonly lease_expires_at: Date | string;
  readonly attempt_count: number;
}

export async function claimNextOutbox(
  pool: Pool,
  workerId: string,
  leaseSeconds = 30
): Promise<ClaimedOutboxRow | null> {
  return withWorkerTx(pool, async (client) => {
    const res = await client.query<ClaimedOutboxRow>(
      `SELECT * FROM claim_next_outbox($1, $2)`,
      [workerId, leaseSeconds]
    );
    return res.rows[0] ?? null;
  });
}

function resolveOutboundChannelKind(
  recipientChannel: RecipientChannel,
  config: WorkerConfig,
  payload: Record<string, unknown>
): OutboundChannelKind {
  const override = payload.channel_override;
  if (
    override === 'local_mailbox' ||
    override === 'in_app_notice' ||
    override === 'webhook_email' ||
    override === 'voice_sim'
  ) {
    return override;
  }
  switch (recipientChannel) {
    case 'voice_sim':
      return 'voice_sim';
    case 'manual_export':
      return 'in_app_notice';
    case 'email':
      return config.channelMode === 'live_restricted' ? 'webhook_email' : 'local_mailbox';
    case 'local_mailbox':
    default:
      return 'local_mailbox';
  }
}

export interface DispatchOutboxOptions {
  readonly webhookEmailUrl?: string | null;
  readonly fetchFn?: typeof fetch;
}

export async function dispatchClaimedOutbox(
  params: {
    readonly pool: Pool;
    readonly config: WorkerConfig;
    readonly row: ClaimedOutboxRow;
    readonly simulateTimeoutAfterSubmit?: boolean;
  } & DispatchOutboxOptions
): Promise<'sent' | 'delivery_unknown' | 'blocked' | 'deduplicated'> {
  const { pool, config, row } = params;
  recordKnownOrgId(config.objectRoot, row.org_id);
  if (!config.dispatchEnabled || config.replayMode) {
    return 'blocked';
  }

  return withWorkerTenantTx(
    pool,
    {
      orgId: row.org_id,
      systemActor: 'worker_system',
    },
    async (client) => {
      // E20 / INT-07 Pre-Dispatch Lease Verification
      const leaseCheck = await client.query<{ id: string }>(
        `SELECT id FROM outbox
         WHERE id = $1
           AND lease_token = $2
           AND status = 'dispatching'
           AND lease_expires_at > now()
         FOR UPDATE`,
        [row.id, row.lease_token]
      );
      if (leaseCheck.rows.length === 0) {
        throw new VeriWasteError(
          'VW_LEASE_EXPIRED',
          `Stale outbox lease detected before dispatch for outbox "${row.id}"`,
          { outbox_id: row.id, lease_token: row.lease_token }
        );
      }

      // Event consumer deduplication
      const dupCheck = await client.query<{ event_id: string }>(
        `SELECT event_id FROM consumed_events
         WHERE consumer_name = 'outbox_dispatcher' AND event_id = $1`,
        [row.event_id]
      );
      if (dupCheck.rows.length > 0) {
        const dupUpd = await client.query(
          `UPDATE outbox SET status = 'sent', updated_at = now()
           WHERE id = $1 AND lease_token = $2 AND status = 'dispatching'`,
          [row.id, row.lease_token]
        );
        if ((dupUpd.rowCount ?? 0) === 0) {
          throw new VeriWasteError(
            'VW_LEASE_EXPIRED',
            `Stale outbox lease on dedup completion for outbox "${row.id}"`
          );
        }
        return 'deduplicated';
      }

      const dispRes = await client.query<{
        id: string;
        site_id: string;
        audit_id: string;
        status: string;
        package_digest: string;
        package_payload: DisputePackagePayload;
        recipient_email: string | null;
        recipient_channel: RecipientChannel;
      }>(
        `SELECT id, site_id, audit_id, status, package_digest, package_payload,
                recipient_email, recipient_channel
         FROM dispute_actions
         WHERE id = $1
         FOR UPDATE`,
        [row.aggregate_id]
      );
      const dispute = dispRes.rows[0];

      const appRes = await client.query<{
        id: string;
        package_digest: string;
        status: string;
      }>(
        `SELECT id, package_digest, status
         FROM approvals
         WHERE dispute_id = $1 AND status = 'active'
         ORDER BY created_at DESC
         LIMIT 1`,
        [row.aggregate_id]
      );
      const approval = appRes.rows[0];

      if (
        !dispute ||
        !approval ||
        approval.package_digest !== dispute.package_digest ||
        !['approved', 'queued'].includes(dispute.status)
      ) {
        await client.query(
          `UPDATE outbox SET status = 'failed', updated_at = now()
           WHERE id = $1 AND lease_token = $2`,
          [row.id, row.lease_token]
        );
        await emitWorkerTraceSpan(client, {
          orgId: row.org_id,
          siteId: dispute?.site_id ?? null,
          traceId: randomUUID(),
          actorRole: 'worker_system',
          agentName: 'Dispatcher',
          toolName: 'outbox.mark_status',
          decision: 'BLOCK',
          reasonCode: 'APPROVAL_REVOKED_OR_DIGEST_MISMATCH',
          metadata: {
            outbox_id: row.id,
            dispute_id: row.aggregate_id,
            dispute_status: dispute?.status ?? null,
            has_active_approval: Boolean(approval),
          },
          isReplay: config.replayMode,
        });
        return 'blocked';
      }

      // INT-06: Pre-dispatch Guardian verification of package digest & lines
      const recomputedDigest = computePackageDigest(dispute.package_payload);
      if (recomputedDigest !== dispute.package_digest) {
        await client.query(
          `UPDATE outbox SET status = 'failed', updated_at = now()
           WHERE id = $1 AND lease_token = $2`,
          [row.id, row.lease_token]
        );
        await emitWorkerTraceSpan(client, {
          orgId: row.org_id,
          siteId: dispute.site_id,
          traceId: randomUUID(),
          actorRole: 'worker_system',
          agentName: 'Guardian',
          toolName: 'guardian.check_digest',
          decision: 'BLOCK',
          reasonCode: 'GUARDIAN_PACKAGE_DIGEST_MISMATCH',
          metadata: {
            outbox_id: row.id,
            dispute_id: dispute.id,
          },
          isReplay: config.replayMode,
        });
        return 'blocked';
      }

      if (Array.isArray(dispute.package_payload.lines) && dispute.package_payload.lines.length > 0) {
        const gCheck = validateDisputePackageWithGuardian({
          package_payload: dispute.package_payload,
          package_digest: dispute.package_digest,
          recipient_channel: dispute.recipient_channel,
        });
        if (!gCheck.passed) {
          await client.query(
            `UPDATE outbox SET status = 'failed', updated_at = now()
             WHERE id = $1 AND lease_token = $2`,
            [row.id, row.lease_token]
          );
          await emitWorkerTraceSpan(client, {
            orgId: row.org_id,
            siteId: dispute.site_id,
            traceId: randomUUID(),
            actorRole: 'worker_system',
            agentName: 'Guardian',
            toolName: 'guardian.check_digest',
            decision: 'BLOCK',
            reasonCode: gCheck.reason_codes[0] ?? 'GUARDIAN_PACKAGE_INVALID',
            metadata: {
              outbox_id: row.id,
              dispute_id: dispute.id,
              reason_codes: gCheck.reason_codes,
            },
            isReplay: config.replayMode,
          });
          return 'blocked';
        }
      }

      const orgRes = await client.query<{ outbound_policy: OutboundPolicy }>(
        `SELECT outbound_policy FROM organizations WHERE id = $1`,
        [row.org_id]
      );
      const outboundPolicy = orgRes.rows[0]?.outbound_policy;

      const vmRes = await client.query<{ approved_recipients: string[] }>(
        `SELECT approved_recipients FROM vendor_masters
         WHERE org_id = $1 AND vendor_name = $2 AND vendor_account_number = $3
         LIMIT 1`,
        [row.org_id, dispute.package_payload.vendor_name, dispute.package_payload.account_number]
      );
      const approvedRecipients = Array.isArray(vmRes.rows[0]?.approved_recipients)
        ? vmRes.rows[0]!.approved_recipients.map(String)
        : undefined;

      evaluateChannelPolicy({
        runProfile: config.rawRunProfile,
        dispatchEnabled: config.dispatchEnabled,
        channelMode: config.channelMode,
        recipientChannel: dispute.recipient_channel,
        recipientEmail: dispute.recipient_email,
        outboundPolicy,
        approvedRecipients,
      });

      const simulateTimeout =
        params.simulateTimeoutAfterSubmit === true ||
        process.env.SIMULATE_DELIVERY_TIMEOUT === 'true' ||
        Boolean(row.payload?.simulate_timeout);

      const channelKind = resolveOutboundChannelKind(
        dispute.recipient_channel,
        config,
        row.payload ?? {}
      );

      const effectiveAllowedDomains =
        channelKind === 'local_mailbox' &&
        config.channelMode === 'local_mailbox' &&
        (!outboundPolicy?.allowed_recipient_domains ||
          outboundPolicy.allowed_recipient_domains.length === 0)
          ? [...new Set([...config.allowedRecipientDomains, 'recology-demo.local'])]
          : config.allowedRecipientDomains;

      const adapter = createOutboundChannelAdapter({
        runProfile: config.rawRunProfile,
        replayMode: config.replayMode,
        dispatchEnabled: config.dispatchEnabled,
        channelMode: config.channelMode,
        mailboxLogPath: config.mailboxLogPath,
        webhookEmailUrl:
          params.webhookEmailUrl ?? (process.env.WEBHOOK_EMAIL_URL?.trim() || null),
        allowedRecipientDomains: effectiveAllowedDomains,
        fetchFn: params.fetchFn,
      });

      const pkg = dispute.package_payload;
      const subject = `VeriWaste Dispute ${dispute.id.slice(0, 8)} — Acct ${pkg.account_number ?? ''} ($${((pkg.total_claimed_minor ?? 0) / 100).toFixed(2)})`;
      const bodyText =
        pkg.draft_summary ||
        `Dispute package ${dispute.package_digest} for ${pkg.site_name ?? 'site'}.`;
      const recipient = dispute.recipient_email || 'billing@veriwaste.local';

      const voiceAction =
        (row.payload?.voice_action as
          | 'initiate'
          | 'press_1'
          | 'transfer'
          | 'end'
          | 'no_answer'
          | undefined) ?? 'initiate';
      const dtmfDigit =
        typeof row.payload?.dtmf_digit === 'string' ? row.payload.dtmf_digit : undefined;

      const startMs = Date.now();
      const sendOutcome = await adapter.send({
        channel: channelKind,
        org_id: row.org_id,
        dispute_id: dispute.id,
        outbox_id: row.id,
        idempotency_key: row.idempotency_key,
        recipient: channelKind === 'voice_sim' || channelKind === 'in_app_notice' ? null : recipient,
        subject,
        body_text: bodyText,
        attachments: [],
        outboundPolicy,
        approvedRecipients,
        voiceAction,
        dtmfDigit,
        simulateTimeoutAfterSubmit: simulateTimeout,
      });
      const latencyMs = Date.now() - startMs;

      // Record voice_call_events when channel is voice_sim — NEVER mutating approvals! (INT-09)
      if (sendOutcome.channel === 'voice_sim' && sendOutcome.voice_event) {
        const ve = sendOutcome.voice_event;
        await client.query(
          `INSERT INTO voice_call_events (
             id, org_id, dispute_id, call_sid, state, dtmf_digit, human_joined, recording_blocked
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            ve.id,
            ve.org_id,
            ve.dispute_id,
            ve.call_sid,
            ve.state,
            ve.dtmf_digit,
            ve.human_joined,
            ve.recording_blocked,
          ]
        );
      } else {
        await client.query(
          `INSERT INTO mailbox_messages (
             id, org_id, dispute_id, outbox_id, recipient, subject, body_text,
             attachments, channel_mode, external_ref, delivery_status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            randomUUID(),
            row.org_id,
            dispute.id,
            row.id,
            channelKind === 'in_app_notice' ? 'in_app_notice' : recipient,
            subject,
            bodyText,
            '[]',
            channelKind === 'webhook_email' ? 'live_restricted' : config.channelMode,
            sendOutcome.external_ref,
            sendOutcome.delivery_status,
          ]
        );
      }

      if (sendOutcome.channel === 'webhook_email' || sendOutcome.channel === 'voice_sim') {
        await client.query(
          `INSERT INTO provider_runs (
             id, org_id, run_profile, provider_type, model_or_actor_id,
             replay_key, is_replay, status, latency_ms, request_digest, response_digest
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            randomUUID(),
            row.org_id,
            config.canonicalRunProfile,
            sendOutcome.channel === 'voice_sim' ? 'voice' : 'email',
            sendOutcome.channel,
            `outbox:${row.idempotency_key}`,
            false,
            sendOutcome.delivery_status === 'sent' ? 'ok' : 'error',
            latencyMs,
            createHash('sha256').update(row.idempotency_key).digest('hex'),
            createHash('sha256').update(sendOutcome.external_ref).digest('hex'),
          ]
        );
      }

      if (sendOutcome.delivery_status === 'delivery_unknown') {
        const duUpd = await client.query(
          `UPDATE outbox
           SET status = 'delivery_unknown',
               external_ref = $3,
               updated_at = now()
           WHERE id = $1 AND lease_token = $2 AND status = 'dispatching'`,
          [row.id, row.lease_token, sendOutcome.external_ref]
        );
        if ((duUpd.rowCount ?? 0) === 0) {
          throw new VeriWasteError(
            'VW_LEASE_EXPIRED',
            `Stale outbox lease during delivery_unknown commit for outbox "${row.id}"`
          );
        }
        await client.query(
          `UPDATE dispute_actions
           SET status = 'delivery_unknown',
               external_ref = $2,
               updated_at = now()
           WHERE id = $1`,
          [dispute.id, sendOutcome.external_ref]
        );
        await emitWorkerTraceSpan(client, {
          orgId: row.org_id,
          siteId: dispute.site_id,
          traceId: randomUUID(),
          actorRole: 'worker_system',
          agentName: 'Dispatcher',
          toolName:
            sendOutcome.channel === 'webhook_email'
              ? 'channels.send_webhook_email'
              : 'channels.send_local_mailbox',
          decision: 'REVIEW',
          reasonCode: 'DELIVERY_UNKNOWN_RECONCILIATION_REQUIRED',
          metadata: {
            event_type: 'DeliveryUnknown',
            outbox_id: row.id,
            dispute_id: dispute.id,
            external_ref: sendOutcome.external_ref,
          },
          isReplay: config.replayMode,
        });
        return 'delivery_unknown';
      }

      const sentUpd = await client.query(
        `UPDATE outbox
         SET status = 'sent',
             external_ref = $3,
             updated_at = now()
         WHERE id = $1 AND lease_token = $2 AND status = 'dispatching'`,
        [row.id, row.lease_token, sendOutcome.external_ref]
      );
      if ((sentUpd.rowCount ?? 0) === 0) {
        throw new VeriWasteError(
          'VW_LEASE_EXPIRED',
          `Stale outbox lease detected before commit for outbox "${row.id}"`
        );
      }
      await client.query(
        `UPDATE dispute_actions
         SET status = 'sent',
             sent_at = now(),
             external_ref = $2,
             updated_at = now()
         WHERE id = $1`,
        [dispute.id, sendOutcome.external_ref]
      );
      await client.query(
        `INSERT INTO consumed_events (consumer_name, event_id)
         VALUES ('outbox_dispatcher', $1)
         ON CONFLICT (consumer_name, event_id) DO NOTHING`,
        [row.event_id]
      );

      const toolName =
        sendOutcome.channel === 'voice_sim'
          ? 'channels.voice_sim'
          : sendOutcome.channel === 'in_app_notice'
            ? 'channels.send_in_app_notice'
            : sendOutcome.channel === 'webhook_email'
              ? 'channels.send_webhook_email'
              : 'channels.send_local_mailbox';

      await emitWorkerTraceSpan(client, {
        orgId: row.org_id,
        siteId: dispute.site_id,
        traceId: randomUUID(),
        actorRole: 'worker_system',
        agentName: 'Dispatcher',
        toolName,
        decision: 'COMPLETE',
        reasonCode: 'DISPUTE_DISPATCHED',
        metadata: {
          outbox_id: row.id,
          dispute_id: dispute.id,
          channel_mode: sendOutcome.channel,
          external_ref: sendOutcome.external_ref,
          constitutes_financial_approval: sendOutcome.constitutes_financial_approval,
        },
        isReplay: config.replayMode,
      });

      return 'sent';
    }
  );
}

/**
 * E09 / INT-08: Reconciles `delivery_unknown` outbox rows against the local mailbox sink
 * or external provider receipt BEFORE allowing any retry, preventing duplicate sends.
 */
export async function reconcileDeliveryUnknown(
  pool: Pool,
  config: WorkerConfig,
  explicitOrgIds?: readonly string[],
  options?: {
    readonly lookupProviderReceipt?: ReconcileDeliveryUnknownInput['lookupProviderReceipt'];
  }
): Promise<{ reconciled_sent: number; reset_for_retry: number; kept_unknown: number }> {
  const orgIds = [
    ...new Set([
      ...(explicitOrgIds ?? []),
      ...loadKnownOrgIds(config.objectRoot),
    ]),
  ];

  let reconciledSent = 0;
  let resetForRetry = 0;
  let keptUnknown = 0;

  for (const orgId of orgIds) {
    await withWorkerTenantTx(
      pool,
      { orgId, systemActor: 'worker_system' },
      async (client) => {
        const unknownRes = await client.query<{
          id: string;
          aggregate_id: string;
          event_id: string;
          external_ref: string | null;
        }>(
          `SELECT id, aggregate_id, event_id, external_ref
           FROM outbox
           WHERE status = 'delivery_unknown'
           FOR UPDATE`
        );

        for (const row of unknownRes.rows) {
          const adapterRecon = await reconcileDeliveryUnknownAdapter({
            outbox_id: row.id,
            external_ref: row.external_ref,
            mailboxLogPath: config.mailboxLogPath,
            lookupProviderReceipt: options?.lookupProviderReceipt,
          });

          const mboxRes = await client.query<{ id: string; external_ref: string | null }>(
            `SELECT id, external_ref FROM mailbox_messages
             WHERE outbox_id = $1 AND delivery_status = 'sent'
             LIMIT 1`,
            [row.id]
          );

          const verifiedRef =
            adapterRecon.external_ref ?? mboxRes.rows[0]?.external_ref ?? null;

          if (adapterRecon.action === 'mark_sent' || mboxRes.rows.length > 0) {
            await client.query(
              `UPDATE outbox
               SET status = 'sent',
                   external_ref = COALESCE($2, external_ref),
                   updated_at = now()
               WHERE id = $1`,
              [row.id, verifiedRef]
            );
            await client.query(
              `UPDATE dispute_actions
               SET status = 'sent',
                   sent_at = COALESCE(sent_at, now()),
                   external_ref = COALESCE($2, external_ref),
                   updated_at = now()
               WHERE id = $1 AND status = 'delivery_unknown'`,
              [row.aggregate_id, verifiedRef]
            );
            await client.query(
              `UPDATE mailbox_messages
               SET delivery_status = 'sent'
               WHERE outbox_id = $1 AND delivery_status = 'delivery_unknown'`,
              [row.id]
            );
            await client.query(
              `INSERT INTO consumed_events (consumer_name, event_id)
               VALUES ('outbox_dispatcher', $1)
               ON CONFLICT (consumer_name, event_id) DO NOTHING`,
              [row.event_id]
            );
            await emitWorkerTraceSpan(client, {
              orgId,
              traceId: randomUUID(),
              actorRole: 'worker_system',
              agentName: 'Dispatcher',
              toolName: 'channels.reconcile_delivery_unknown',
              decision: 'COMPLETE',
              reasonCode: 'RECONCILED_DELIVERY_UNKNOWN_AS_SENT',
              metadata: {
                outbox_id: row.id,
                dispute_id: row.aggregate_id,
                external_ref: verifiedRef,
                reconcile_reason: adapterRecon.reason,
              },
              isReplay: config.replayMode,
            });
            reconciledSent += 1;
          } else if (adapterRecon.action === 'keep_unknown') {
            keptUnknown += 1;
          } else {
            await client.query(
              `UPDATE outbox
               SET status = 'pending',
                   lease_token = NULL,
                   lease_expires_at = NULL,
                   claimed_by = NULL,
                   next_attempt_at = now(),
                   updated_at = now()
               WHERE id = $1`,
              [row.id]
            );
            await client.query(
              `UPDATE dispute_actions
               SET status = 'queued',
                   updated_at = now()
               WHERE id = $1 AND status = 'delivery_unknown'`,
              [row.aggregate_id]
            );
            resetForRetry += 1;
          }
        }
      }
    );
  }

  return {
    reconciled_sent: reconciledSent,
    reset_for_retry: resetForRetry,
    kept_unknown: keptUnknown,
  };
}
