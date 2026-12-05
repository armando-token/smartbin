import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import {
  CreateDepositClaimRequestSchema,
  hasSiteAccess,
  ReconcileDepositPaymentRequestSchema,
  UuidSchema,
  VeriWasteError,
  type DepositBondPaymentDto,
  type Role,
} from '@veriwaste/contracts';
import { evaluateDepositClaimReadiness } from '@veriwaste/domain';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import { toNumber, withTenantTx } from '../db.js';
import {
  mapDepositBondClaimRow,
  mapDepositBondPaymentRow,
  mapWeightTicketRow,
} from '../mappers.js';

const ALLOWED_DEPOSIT_ROLES = new Set<Role>([
  'admin_smartwaste',
  'client_cfo',
  'zwf_partner',
]);

async function loadClaimPayments(
  client: PoolClient,
  claimId: string
): Promise<DepositBondPaymentDto[]> {
  const res = await client.query(
    `SELECT * FROM deposit_bond_payments WHERE claim_id = $1 ORDER BY created_at ASC`,
    [claimId]
  );
  return res.rows.map((r) => mapDepositBondPaymentRow(r));
}

function isMatchingPayment(
  existing: DepositBondPaymentDto,
  body: {
    received_amount_minor: number;
    payment_proof_object_id: string;
    payment_proof_ref: string;
  },
  idempotencyKey: string | null
): boolean {
  if (
    existing.payment_proof_ref !== body.payment_proof_ref ||
    existing.received_amount_minor !== body.received_amount_minor ||
    existing.payment_proof_object_id !== body.payment_proof_object_id
  ) {
    return false;
  }
  if (
    idempotencyKey !== null &&
    existing.idempotency_key !== null &&
    existing.idempotency_key !== idempotencyKey
  ) {
    return false;
  }
  return true;
}

export function registerDepositRoutes(app: FastifyInstance, pool: Pool): void {
  app.post('/api/v1/deposits', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!ALLOWED_DEPOSIT_ROLES.has(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot create deposit/bond claims`
      );
    }

    const body = CreateDepositClaimRequestSchema.parse(request.body);
    if (body.period_end < body.period_start) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `period_end (${body.period_end}) cannot precede period_start (${body.period_start})`
      );
    }
    if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    const created = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const siteRes = await client.query<{ id: string }>(
          'SELECT id FROM sites WHERE id = $1',
          [body.site_id]
        );
        if (siteRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
        }

        let tickets: ReturnType<typeof mapWeightTicketRow>[] = [];
        if (body.ticket_ids !== undefined) {
          const requestedIds = [...new Set(body.ticket_ids)];
          if (requestedIds.length > 0) {
            const tRes = await client.query(
              `SELECT * FROM weight_tickets
               WHERE id = ANY($1::uuid[])
               ORDER BY transfer_date ASC, created_at ASC`,
              [requestedIds]
            );
            if (tRes.rows.length !== requestedIds.length) {
              throw new VeriWasteError(
                'VW_NOT_FOUND',
                'One or more requested ticket_ids were not found'
              );
            }
            for (const row of tRes.rows) {
              if (String(row.site_id) !== body.site_id) {
                throw new VeriWasteError(
                  'VW_FORBIDDEN',
                  `Weight ticket "${String(row.id)}" belongs to a different site`
                );
              }
            }
            tickets = tRes.rows.map((r) => mapWeightTicketRow(r));
          }
        } else {
          const tRes = await client.query(
            `SELECT * FROM weight_tickets
             WHERE org_id = $1
               AND site_id = $2
               AND transfer_date >= $3
               AND transfer_date <= $4
             ORDER BY transfer_date ASC, created_at ASC`,
            [session.org_id, body.site_id, body.period_start, body.period_end]
          );
          tickets = tRes.rows.map((r) => mapWeightTicketRow(r));
        }

        const readiness = evaluateDepositClaimReadiness({
          tickets,
          period_start: body.period_start,
          period_end: body.period_end,
          site_id: body.site_id,
          proposed_amount_minor: body.potential_amount_minor,
        });

        const claimId = randomUUID();
        const insRes = await client.query(
          `INSERT INTO deposit_bond_claims (
             id, org_id, site_id, claim_code, period_start, period_end,
             eligible_mass_kg, potential_amount_minor, readiness_status, received_amount_minor,
             linked_ticket_ids, verified_eligible_mass_kg, proposed_amount_minor,
             lacks_verified_ticket_evidence
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, $10::jsonb, $11, $12, FALSE)
           RETURNING *`,
          [
            claimId,
            session.org_id,
            body.site_id,
            body.claim_code,
            body.period_start,
            body.period_end,
            readiness.verified_eligible_mass_kg,
            body.potential_amount_minor,
            readiness.readiness_status,
            JSON.stringify(readiness.linked_ticket_ids),
            readiness.verified_eligible_mass_kg,
            body.potential_amount_minor,
          ]
        );

        return mapDepositBondClaimRow(insRes.rows[0]!, []);
      }
    );

    return reply.status(201).send(created);
  });

  app.get('/api/v1/deposits', async (request, reply) => {
    const session = requireAuthSession(request);
    if (!ALLOWED_DEPOSIT_ROLES.has(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot view deposit/bond claims`
      );
    }
    const query = request.query as { site_id?: string };
    const siteFilter =
      query.site_id && UuidSchema.safeParse(query.site_id).success ? query.site_id : null;
    if (siteFilter && !hasSiteAccess(session.role, session.site_ids, siteFilter)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
    }

    const claims = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM deposit_bond_claims
           WHERE ($1::uuid IS NULL OR site_id = $1::uuid)
           ORDER BY created_at DESC`,
          [siteFilter]
        );
        const claimIds = res.rows.map((r) => String(r.id));
        const paymentsByClaim = new Map<string, DepositBondPaymentDto[]>();
        if (claimIds.length > 0) {
          const payRes = await client.query(
            `SELECT * FROM deposit_bond_payments
             WHERE claim_id = ANY($1::uuid[])
             ORDER BY created_at ASC`,
            [claimIds]
          );
          for (const pRow of payRes.rows) {
            const payment = mapDepositBondPaymentRow(pRow);
            const list = paymentsByClaim.get(payment.claim_id) ?? [];
            list.push(payment);
            paymentsByClaim.set(payment.claim_id, list);
          }
        }
        return res.rows.map((r) =>
          mapDepositBondClaimRow(r, paymentsByClaim.get(String(r.id)) ?? [])
        );
      }
    );

    return reply.status(200).send({ claims });
  });

  app.post('/api/v1/deposits/:id/reconcile-payment', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    if (!ALLOWED_DEPOSIT_ROLES.has(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot reconcile deposit/bond claim payments`
      );
    }

    const params = request.params as { id?: string };
    const idParsed = UuidSchema.safeParse(params.id);
    if (!idParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid deposit claim id');
    }
    const claimId = idParsed.data;
    const body = ReconcileDepositPaymentRequestSchema.parse(request.body);
    const rawIdemHeader = request.headers['idempotency-key'];
    const idempotencyKey =
      typeof rawIdemHeader === 'string' && rawIdemHeader.trim().length > 0
        ? rawIdemHeader.trim()
        : null;

    const updated = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const curRes = await client.query(
          `SELECT * FROM deposit_bond_claims WHERE id = $1 FOR UPDATE`,
          [claimId]
        );
        if (curRes.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Deposit claim "${claimId}" not found`);
        }
        const current = mapDepositBondClaimRow(curRes.rows[0]!);
        if (!hasSiteAccess(session.role, session.site_ids, current.site_id)) {
          throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
        }

        const objRes = await client.query<{ id: string; site_id: string | null; status: string }>(
          `SELECT id, site_id, status FROM stored_objects WHERE id = $1`,
          [body.payment_proof_object_id]
        );
        if (objRes.rows.length === 0) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Payment proof object "${body.payment_proof_object_id}" not found`
          );
        }
        const proofObj = objRes.rows[0]!;
        if (!['committed', 'available', 'confirmed'].includes(proofObj.status)) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Payment proof object "${body.payment_proof_object_id}" is not available (status=${proofObj.status})`
          );
        }
        if (proofObj.site_id !== null && proofObj.site_id !== current.site_id) {
          throw new VeriWasteError(
            'VW_FORBIDDEN',
            `Payment proof object "${body.payment_proof_object_id}" belongs to a different site`
          );
        }

        const findMatchingPayments = async () => {
          const existingRes = await client.query(
            `SELECT * FROM deposit_bond_payments
             WHERE org_id = $1
               AND claim_id = $2
               AND (
                 payment_proof_ref = $3
                 OR ($4::text IS NOT NULL AND idempotency_key = $4::text)
               )`,
            [session.org_id, claimId, body.payment_proof_ref, idempotencyKey]
          );
          return existingRes.rows.map((r) => mapDepositBondPaymentRow(r));
        };

        const resolveDuplicateOrThrow = async (existingMatches: DepositBondPaymentDto[]) => {
          if (existingMatches.length !== 1) {
            throw new VeriWasteError(
              'VW_IDEMPOTENCY_CONFLICT',
              'Payment reference or idempotency key conflicts with existing recorded payments'
            );
          }
          const existingPayment = existingMatches[0]!;
          if (!isMatchingPayment(existingPayment, body, idempotencyKey)) {
            throw new VeriWasteError(
              'VW_IDEMPOTENCY_CONFLICT',
              'Payment reference already recorded with conflicting amount, proof object, or reference'
            );
          }
          const allPayments = await loadClaimPayments(client, claimId);
          const replayClaim = mapDepositBondClaimRow(curRes.rows[0]!, allPayments);
          const surplusMinor = Math.max(
            0,
            replayClaim.received_amount_minor - replayClaim.potential_amount_minor
          );
          return {
            ...replayClaim,
            claim: replayClaim,
            payment: existingPayment,
            idempotent_replay: true,
            surplus_minor: surplusMinor,
          };
        };

        const preExisting = await findMatchingPayments();
        if (preExisting.length > 0) {
          return resolveDuplicateOrThrow(preExisting);
        }

        let insertedPayment: DepositBondPaymentDto | null = null;
        await client.query('SAVEPOINT sp_deposit_payment_insert');
        try {
          const payIns = await client.query(
            `INSERT INTO deposit_bond_payments (
               id, org_id, claim_id, payment_proof_object_id, payment_proof_ref,
               idempotency_key, received_amount_minor, created_by
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING *`,
            [
              randomUUID(),
              session.org_id,
              claimId,
              body.payment_proof_object_id,
              body.payment_proof_ref,
              idempotencyKey,
              body.received_amount_minor,
              session.user_id,
            ]
          );
          await client.query('RELEASE SAVEPOINT sp_deposit_payment_insert');
          insertedPayment = mapDepositBondPaymentRow(payIns.rows[0]!);
        } catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT sp_deposit_payment_insert');
          await client.query('RELEASE SAVEPOINT sp_deposit_payment_insert');
          const pgErr = err as { code?: string };
          if (pgErr?.code === '23505') {
            const raced = await findMatchingPayments();
            if (raced.length > 0) {
              return resolveDuplicateOrThrow(raced);
            }
            throw new VeriWasteError(
              'VW_IDEMPOTENCY_CONFLICT',
              'Duplicate or conflicting payment reference'
            );
          }
          throw err;
        }

        const potentialMinor = toNumber(current.potential_amount_minor, 0);
        const newReceived = current.received_amount_minor + body.received_amount_minor;
        const surplusMinor = Math.max(0, newReceived - potentialMinor);
        const newReadiness = newReceived >= potentialMinor ? 'recovered' : 'partially_recovered';

        const updRes = await client.query(
          `UPDATE deposit_bond_claims
           SET received_amount_minor = $2,
               payment_proof_object_id = $3,
               payment_proof_ref = $4,
               readiness_status = $5,
               updated_at = now()
           WHERE id = $1
           RETURNING *`,
          [
            claimId,
            newReceived,
            body.payment_proof_object_id,
            body.payment_proof_ref,
            newReadiness,
          ]
        );

        const allPayments = await loadClaimPayments(client, claimId);
        const updatedClaim = mapDepositBondClaimRow(updRes.rows[0]!, allPayments);
        return {
          ...updatedClaim,
          claim: updatedClaim,
          payment: insertedPayment,
          idempotent_replay: false,
          surplus_minor: surplusMinor,
        };
      }
    );

    return reply.status(200).send(updated);
  });
}
