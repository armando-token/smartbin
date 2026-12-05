import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { simulateVoiceCallEvent } from '@veriwaste/adapters';
import {
  canViewFinancials,
  VeriWasteError,
  VoiceSimulateRequestSchema,
  type OutboundPolicy,
} from '@veriwaste/contracts';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import { toIsoString, withTenantTx } from '../db.js';

export function registerChannelRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/mailbox', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot view local test mailbox`
      );
    }

    const messages = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM mailbox_messages ORDER BY created_at DESC LIMIT 100`
        );
        return res.rows.map((r) => ({
          id: String(r.id),
          org_id: String(r.org_id),
          dispute_id: r.dispute_id === null ? null : String(r.dispute_id),
          outbox_id: r.outbox_id === null ? null : String(r.outbox_id),
          recipient: String(r.recipient),
          subject: String(r.subject),
          body_text: String(r.body_text),
          attachments: Array.isArray(r.attachments) ? r.attachments : [],
          channel_mode: String(r.channel_mode),
          external_ref: r.external_ref === null ? null : String(r.external_ref),
          delivery_status: String(r.delivery_status),
          created_at: toIsoString(r.created_at),
        }));
      }
    );

    return reply.status(200).send({ messages });
  });

  app.post('/api/v1/voice/simulate', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!canViewFinancials(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot simulate voice calls`
      );
    }

    const body = VoiceSimulateRequestSchema.parse(request.body);

    const eventRow = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const dispRes = await client.query<{ id: string }>(
          `SELECT id FROM dispute_actions WHERE id = $1`,
          [body.dispute_id]
        );
        if (dispRes.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Dispute "${body.dispute_id}" not found`
          );
        }

        const orgRes = await client.query<{ outbound_policy: OutboundPolicy }>(
          `SELECT outbound_policy FROM organizations WHERE id = $1`,
          [session.org_id]
        );

        const sim = simulateVoiceCallEvent({
          org_id: session.org_id,
          dispute_id: body.dispute_id,
          action: body.action,
          dtmf_digit: body.dtmf_digit,
          outboundPolicy: orgRes.rows[0]?.outbound_policy,
          requireVoiceEnabledForLive: false,
        });

        await client.query(
          `INSERT INTO voice_call_events (
             id, org_id, dispute_id, call_sid, state, dtmf_digit, human_joined, recording_blocked
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            sim.id,
            sim.org_id,
            sim.dispute_id,
            sim.call_sid,
            sim.state,
            sim.dtmf_digit,
            sim.human_joined,
            sim.recording_blocked,
          ]
        );

        return sim;
      }
    );

    return reply.status(200).send(eventRow);
  });
}
