import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApiApp, hashPassword, type BuiltApiApp } from '../src/app.js';

const APP_DB_URL =
  process.env.DATABASE_URL ||
  'postgres://veriwaste_app:veriwaste_app_dev@127.0.0.1:55432/veriwaste';
const MIGRATOR_DB_URL =
  process.env.MIGRATOR_DATABASE_URL ||
  'postgres://veriwaste_migrator:veriwaste_migrator_dev@127.0.0.1:55432/veriwaste';

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const c of list) {
    if (c.startsWith('vw_session=')) {
      return c.split(';')[0]!;
    }
  }
  throw new Error('Missing vw_session Set-Cookie header');
}

describe('Gate 2 API v1 Cross-Org Foreign-Key & Error-Contract Regressions', () => {
  let migratorPool: Pool;
  let built: BuiltApiApp;
  let tmpObjectRoot: string;

  const orgAId = randomUUID();
  const orgBId = randomUUID();
  const siteA1Id = randomUUID();
  const siteA2Id = randomUUID();
  const siteB1Id = randomUUID();
  const cfoAId = randomUUID();
  const adminAId = randomUUID();
  const opsAId = randomUUID();
  const cfoBId = randomUUID();
  const passwordPlain = 'RegTest#2026!';

  const auditAId = randomUUID();
  const revAId = randomUUID();
  const lineAId = randomUUID();
  const linkAId = randomUUID();
  const disputeAId = randomUUID();

  const auditBId = randomUUID();
  const revBId = randomUUID();
  const lineBId = randomUUID();
  const photoBId = randomUUID();

  beforeAll(async () => {
    tmpObjectRoot = mkdtempSync(join(tmpdir(), 'vw-api-reg-'));
    migratorPool = new Pool({ connectionString: MIGRATOR_DB_URL });

    const pwHash = hashPassword(passwordPlain);
    await migratorPool.query('BEGIN');
    try {
      await migratorPool.query(
        `INSERT INTO organizations (id, slug, name, currency, timezone, outbound_policy, is_synthetic)
         VALUES
           ($1, $2, 'Reg Org A', 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox"],"allowed_recipient_domains":[],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true),
           ($3, $4, 'Reg Org B', 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox"],"allowed_recipient_domains":[],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true)`,
        [orgAId, `reg-org-a-${orgAId.slice(0, 8)}`, orgBId, `reg-org-b-${orgBId.slice(0, 8)}`]
      );
      await migratorPool.query(
        `INSERT INTO sites (id, org_id, vendor_account_number, vendor_name, name, address_line1, city, state, postal_code, customer_class, has_compactor, bins_config, effective_from)
         VALUES
           ($1, $2, 'ACCT-RA1', 'Recology SF', 'Reg A1', '100 Main St', 'San Francisco', 'CA', '94105', 'commercial', false, '[]'::jsonb, '2026-01-01'),
           ($3, $2, 'ACCT-RA2', 'Recology SF', 'Reg A2', '150 Main St', 'San Francisco', 'CA', '94105', 'commercial', false, '[]'::jsonb, '2026-01-01'),
           ($4, $5, 'ACCT-RB1', 'Recology SF', 'Reg B1', '200 Market St', 'San Francisco', 'CA', '94105', 'commercial', false, '[]'::jsonb, '2026-01-01')`,
        [siteA1Id, orgAId, siteA2Id, siteB1Id, orgBId]
      );
      await migratorPool.query(
        `INSERT INTO users (id, email, password_hash, display_name)
         VALUES
           ($1, $2, $3, 'Reg CFO A'),
           ($4, $5, $3, 'Reg Ops A'),
           ($6, $7, $3, 'Reg CFO B'),
           ($8, $9, $3, 'Reg Admin A')`,
        [
          cfoAId,
          `reg.cfo.a.${orgAId.slice(0, 8)}@veriwaste.local`,
          pwHash,
          opsAId,
          `reg.ops.a.${orgAId.slice(0, 8)}@veriwaste.local`,
          cfoBId,
          `reg.cfo.b.${orgBId.slice(0, 8)}@veriwaste.local`,
          adminAId,
          `reg.admin.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        ]
      );
      await migratorPool.query(
        `INSERT INTO memberships (org_id, user_id, role, status)
         VALUES
           ($1, $2, 'client_cfo', 'active'),
           ($1, $3, 'site_ops', 'active'),
           ($1, $6, 'admin_smartwaste', 'active'),
           ($4, $5, 'client_cfo', 'active')`,
        [orgAId, cfoAId, opsAId, orgBId, cfoBId, adminAId]
      );
      await migratorPool.query(
        `INSERT INTO site_grants (org_id, user_id, site_id, scope)
         VALUES ($1, $2, $3, 'read_write')`,
        [orgAId, opsAId, siteA1Id]
      );

      const objAId = randomUUID();
      const objBId = randomUUID();
      await migratorPool.query(
        `INSERT INTO stored_objects (id, org_id, site_id, purpose, filename, mime_type, byte_size, sha256, storage_rel_path, status, created_by)
         VALUES
           ($1, $2, $3, 'invoice_pdf', 'a.pdf', 'application/pdf', 10, 'aaaa', 'originals/a.pdf', 'committed', $4),
           ($5, $6, $7, 'bin_photo', 'b.jpg', 'image/jpeg', 10, 'bbbb', 'originals/b.jpg', 'committed', $8)`,
        [objAId, orgAId, siteA1Id, cfoAId, objBId, orgBId, siteB1Id, cfoBId]
      );
      await migratorPool.query(
        `INSERT INTO bin_photo_evidence (id, org_id, site_id, bin_id, stream, captured_at_utc, captured_local_date, phase, object_id, image_sha256, quality_status, confirmation_status)
         VALUES ($1, $2, $3, 'BIN-B1', 'trash', '2026-10-15T17:00:00Z', '2026-10-15', 'pre_pickup', $4, 'bbbb', 'ok', 'proposed')`,
        [photoBId, orgBId, siteB1Id, objBId]
      );

      await migratorPool.query(
        `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, status, active_run_id)
         VALUES
           ($1, $2, $3, 1, 'disputed', $4),
           ($5, $6, $7, 1, 'ready', $8)`,
        [auditAId, orgAId, siteA1Id, randomUUID(), auditBId, orgBId, siteB1Id, randomUUID()]
      );
      await migratorPool.query(
        `INSERT INTO invoice_revisions (id, org_id, audit_id, revision_number, object_id, object_sha256)
         VALUES
           ($1, $2, $3, 1, $4, 'aaaa'),
           ($5, $6, $7, 1, $8, 'bbbb')`,
        [revAId, orgAId, auditAId, objAId, revBId, orgBId, auditBId, objBId]
      );
      await migratorPool.query(
        `INSERT INTO invoice_lines (id, org_id, audit_id, revision_id, line_number, description, billed_minor)
         VALUES
           ($1, $2, $3, $4, 1, 'Line A', 10000),
           ($5, $6, $7, $8, 1, 'Line B', 10000)`,
        [lineAId, orgAId, auditAId, revAId, lineBId, orgBId, auditBId, revBId]
      );
      await migratorPool.query(
        `INSERT INTO evidence_links (id, org_id, site_id, audit_id, line_id, match_status, confidence)
         VALUES ($1, $2, $3, $4, $5, 'AMBIGUOUS', 0.5)`,
        [linkAId, orgAId, siteA1Id, auditAId, lineAId]
      );
      await migratorPool.query(
        `INSERT INTO dispute_actions (
           id, org_id, site_id, audit_id, revision_number, status, package_payload,
           package_digest, recipient_email, recipient_channel, expected_version, claimed_minor
         ) VALUES ($1, $2, $3, $4, 1, 'sent', '{}'::jsonb, 'deadbeef', 'billing@recology-demo.local', 'local_mailbox', 1, 10000)`,
        [disputeAId, orgAId, siteA1Id, auditAId]
      );

      await migratorPool.query('COMMIT');
    } catch (err) {
      await migratorPool.query('ROLLBACK');
      throw err;
    }

    built = await buildApiApp({
      databaseUrl: APP_DB_URL,
      objectRoot: tmpObjectRoot,
      runProfile: 'local_offline',
      replayMode: false,
      dispatchEnabled: true,
    });
  });

  afterAll(async () => {
    if (built) await built.app.close();
    await migratorPool.query(`DELETE FROM deposit_bond_payments WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM deposit_bond_claims WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM weight_ticket_revisions WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM weight_tickets WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM field_observations WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM capture_events WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM field_capture_sessions WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM evidence_links WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM dispute_credit_allocations WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM bin_photo_evidence WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM invoice_revisions WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM invoice_audits WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM organizations WHERE id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM users WHERE id IN ($1, $2, $3, $4)`, [cfoAId, opsAId, cfoBId, adminAId]);
    await migratorPool.end();
    rmSync(tmpObjectRoot, { recursive: true, force: true });
  });

  it('returns 4xx VW_NOT_FOUND / VW_VALIDATION_ERROR (never 500 VW_INTERNAL_ERROR) when cross-org IDs are passed to /evidence/links/:id/resolve or /disputes/:id/credits', async () => {
    const loginOps = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `reg.ops.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    const cookieOps = extractSessionCookie(loginOps.headers['set-cookie']);
    const csrfOps = loginOps.json().csrf_token as string;

    const resolveCross = await built.app.inject({
      method: 'POST',
      url: `/api/v1/evidence/links/${linkAId}/resolve`,
      headers: { cookie: cookieOps, 'x-csrf-token': csrfOps },
      payload: {
        selected_photo_id: photoBId,
        match_status: 'MATCHED',
        resolution_reason: 'cross-org photo id test',
      },
    });
    expect([400, 404]).toContain(resolveCross.statusCode);
    expect(resolveCross.json().error.code).not.toBe('VW_INTERNAL_ERROR');

    const loginCfoA = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `reg.cfo.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    const cookieCfoA = extractSessionCookie(loginCfoA.headers['set-cookie']);
    const csrfCfoA = loginCfoA.json().csrf_token as string;

    const creditCross = await built.app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${disputeAId}/credits`,
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        proof_ref: 'CM-CROSS-LINE',
        amount_minor: 1000,
        allocations: [{ line_id: lineBId, amount_minor: 1000 }],
      },
    });
    expect([400, 404]).toContain(creditCross.statusCode);
    expect(creditCross.json().error.code).not.toBe('VW_INTERNAL_ERROR');
  });

  it('INT-12 regression: GET /api/v1/field-sessions/:id must redact financial terms from session metadata, event payloads, and observation payloads for site_ops', async () => {
    const loginOps = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `reg.ops.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    const cookieOps = extractSessionCookie(loginOps.headers['set-cookie']);

    const fieldSessionId = randomUUID();
    const eventId = randomUUID();
    const obsId = randomUUID();

    await migratorPool.query(
      `INSERT INTO field_capture_sessions (
         id, org_id, site_id, operator_user_id, client_session_key,
         run_profile, status, device_started_at, metadata
       ) VALUES (
         $1, $2, $3, $4, $5, 'synthetic_local', 'active', now(),
         '{"safe_note":"bin ok","billed_minor":70000,"expected_minor":60000,"delta_minor":10000,"unit_rate_minor":12000,"contract_terms":"$120/cy","remit_to_address":"123 Secret St"}'::jsonb
       )`,
      [fieldSessionId, orgAId, siteA1Id, opsAId, `reg-int12-${fieldSessionId}`]
    );
    await migratorPool.query(
      `INSERT INTO capture_events (
         id, org_id, site_id, session_id, seq, idempotency_key,
         device_timestamp_utc, monotonic_offset_ms, source_mode, event_type, payload
       ) VALUES (
         $1, $2, $3, $4, 1, $5, now(), 0, 'manual_entry', 'manual_recorded',
         '{"note":"scale ok","unit_rate_minor":12000,"contract_terms":"$120/cy"}'::jsonb
       )`,
      [eventId, orgAId, siteA1Id, fieldSessionId, `reg-ev-${eventId}`]
    );
    await migratorPool.query(
      `INSERT INTO field_observations (
         id, org_id, site_id, session_id, observation_type, field_name,
         raw_value, raw_unit, status, proposed_by_source, proposed_payload
       ) VALUES (
         $1, $2, $3, $4, 'manual_measurement', 'scale_weight',
         '260', 'lb', 'proposed', 'operator_manual',
         '{"unit_rate_minor":12000,"contract_terms":"$120/cy","billed_minor":70000}'::jsonb
       )`,
      [obsId, orgAId, siteA1Id, fieldSessionId]
    );

    const res = await built.app.inject({
      method: 'GET',
      url: `/api/v1/field-sessions/${fieldSessionId}`,
      headers: { cookie: cookieOps },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.capabilities.can_view_financials).toBe(false);
    expect(body.session.metadata.safe_note).toBe('bin ok');
    for (const forbiddenFinKey of [
      'billed_minor',
      'expected_minor',
      'delta_minor',
      'unit_rate_minor',
      'contract_terms',
      'remit_to_address',
    ]) {
      expect(body.session.metadata).not.toHaveProperty(forbiddenFinKey);
      expect(body.events[0].payload).not.toHaveProperty(forbiddenFinKey);
      expect(body.observations[0].proposed_payload).not.toHaveProperty(forbiddenFinKey);
    }
  });

  it('M2 regression: enforces verifiable destination evidence on weight_tickets, verify-destination, and fieldSessions observation confirmation', async () => {
    const loginAdminA = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `reg.admin.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    const cookieAdminA = extractSessionCookie(loginAdminA.headers['set-cookie']);
    const csrfAdminA = loginAdminA.json().csrf_token as string;

    const loginCfoA = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `reg.cfo.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    const cookieCfoA = extractSessionCookie(loginCfoA.headers['set-cookie']);
    const csrfCfoA = loginCfoA.json().csrf_token as string;

    const loginOpsA = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `reg.ops.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    const cookieOpsA = extractSessionCookie(loginOpsA.headers['set-cookie']);
    const csrfOpsA = loginOpsA.json().csrf_token as string;

    // Seed stored_objects for siteA1 (committed, staging, orphaned), siteA2 (committed), and orgB (committed)
    const objA1ValidId = randomUUID();
    const objA1StagingId = randomUUID();
    const objA1OrphanedId = randomUUID();
    const objA2ValidId = randomUUID();
    const objBValidId = randomUUID();
    await migratorPool.query(
      `INSERT INTO stored_objects (id, org_id, site_id, purpose, filename, mime_type, byte_size, sha256, storage_rel_path, status, created_by)
       VALUES
         ($1, $2, $3, 'weight_ticket', 'a1_rcpt.pdf', 'application/pdf', 10, '1111', 'originals/a1_rcpt.pdf', 'committed', $4),
         ($5, $2, $3, 'weight_ticket', 'a1_stg.pdf', 'application/pdf', 10, '2222', 'originals/a1_stg.pdf', 'staging', $4),
         ($6, $2, $3, 'weight_ticket', 'a1_orp.pdf', 'application/pdf', 10, '3333', 'originals/a1_orp.pdf', 'orphaned', $4),
         ($7, $2, $8, 'weight_ticket', 'a2_rcpt.pdf', 'application/pdf', 10, '4444', 'originals/a2_rcpt.pdf', 'committed', $4),
         ($9, $10, $11, 'weight_ticket', 'b1_rcpt.pdf', 'application/pdf', 10, '5555', 'originals/b1_rcpt.pdf', 'committed', $12)`,
      [
        objA1ValidId,
        orgAId,
        siteA1Id,
        cfoAId,
        objA1StagingId,
        objA1OrphanedId,
        objA2ValidId,
        siteA2Id,
        objBValidId,
        orgBId,
        siteB1Id,
        cfoBId,
      ]
    );

    // 1. POST /weight-tickets rejects destination_verified=true and verified_destination without evidence
    const wtMissingEv1 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
      payload: {
        site_id: siteA1Id,
        ticket_number: 'REG-WT-NOEV-1',
        hauler_name: 'Recology SF',
        material_code: 'CARDBOARD',
        stream: 'recycling',
        raw_weight: 100,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 MRF',
        destination_verified: true,
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      },
    });
    expect(wtMissingEv1.statusCode).toBe(422);
    expect(wtMissingEv1.json().error.code).toBe('VW_EVIDENCE_REQUIRED');

    const wtMissingEv2 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
      payload: {
        site_id: siteA1Id,
        ticket_number: 'REG-WT-NOEV-2',
        hauler_name: 'Recology SF',
        material_code: 'CARDBOARD',
        stream: 'recycling',
        raw_weight: 100,
        raw_unit: 'kg',
        verified_destination: 'Pier 96 MRF',
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      },
    });
    expect(wtMissingEv2.statusCode).toBe(422);
    expect(wtMissingEv2.json().error.code).toBe('VW_EVIDENCE_REQUIRED');

    // 2. Rejects staging, orphaned, foreign-org (404) and same-org cross-site (403) evidence objects
    for (const badObjId of [randomUUID(), objBValidId, objA1StagingId, objA1OrphanedId]) {
      const wtBadObj = await built.app.inject({
        method: 'POST',
        url: '/api/v1/weight-tickets',
        headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
        payload: {
          site_id: siteA1Id,
          ticket_number: `REG-WT-BAD-${badObjId.slice(0, 6)}`,
          hauler_name: 'Recology SF',
          material_code: 'CARDBOARD',
          stream: 'recycling',
          raw_weight: 100,
          raw_unit: 'kg',
          destination_facility: 'Pier 96 MRF',
          destination_verified: true,
          destination_evidence_object_id: badObjId,
          allocation_method: 'measured',
          transfer_date: '2026-10-15',
        },
      });
      expect(wtBadObj.statusCode).toBe(404);
      expect(wtBadObj.json().error.code).toBe('VW_NOT_FOUND');
    }

    const wtCrossSite = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
      payload: {
        site_id: siteA1Id,
        ticket_number: 'REG-WT-XSITE',
        hauler_name: 'Recology SF',
        material_code: 'CARDBOARD',
        stream: 'recycling',
        raw_weight: 100,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 MRF',
        destination_verified: true,
        destination_evidence_object_id: objA2ValidId,
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      },
    });
    expect(wtCrossSite.statusCode).toBe(403);
    expect(wtCrossSite.json().error.code).toBe('VW_FORBIDDEN');

    // 3. Unverified ticket stays creatable as pending_destination, then verify-destination enforces evidence
    const wtPending = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieOpsA, 'x-csrf-token': csrfOpsA },
      payload: {
        site_id: siteA1Id,
        ticket_number: 'REG-WT-PEND-1',
        hauler_name: 'Recology SF',
        material_code: 'CARDBOARD',
        stream: 'recycling',
        raw_weight: 250,
        raw_unit: 'kg',
        declared_destination: 'Pier 96 MRF',
        destination_verified: false,
        allocation_method: 'measured',
        transfer_date: '2026-10-16',
      },
    });
    expect(wtPending.statusCode).toBe(201);
    expect(wtPending.json().ticket_status).toBe('pending_destination');
    expect(wtPending.json().destination_verified).toBe(false);
    const pendingWtId = wtPending.json().id as string;

    const verCrossSite = await built.app.inject({
      method: 'POST',
      url: `/api/v1/weight-tickets/${pendingWtId}/verify-destination`,
      headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
      payload: {
        verified_destination: 'Pier 96 MRF',
        destination_evidence_object_id: objA2ValidId,
      },
    });
    expect(verCrossSite.statusCode).toBe(403);

    const verOrphaned = await built.app.inject({
      method: 'POST',
      url: `/api/v1/weight-tickets/${pendingWtId}/verify-destination`,
      headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
      payload: {
        verified_destination: 'Pier 96 MRF',
        destination_evidence_object_id: objA1OrphanedId,
      },
    });
    expect(verOrphaned.statusCode).toBe(404);

    // 4. Historical ticket flagged requires_destination_evidence_review=true is excluded from deposits until verified
    const legacyTicketId = randomUUID();
    await migratorPool.query(
      `INSERT INTO weight_tickets (
         id, org_id, site_id, ticket_number, hauler_name, material_code, stream,
         raw_weight, raw_unit, normalized_kg, normalized_kg_exact,
         destination_facility, destination_verified, verified_destination,
         destination_evidence_object_id, requires_destination_evidence_review,
         ticket_status, allocation_method, transfer_date, dedupe_fingerprint, revision_number
       ) VALUES (
         $1, $2, $3, 'REG-LEGACY-REV', 'Recology SF', 'CARDBOARD', 'recycling',
         400, 'kg', 400, '400',
         'Legacy MRF', true, 'Legacy MRF',
         NULL, true,
         'verified', 'measured', '2026-09-10', $4, 1
       )`,
      [legacyTicketId, orgAId, siteA1Id, `fp-legacy-${legacyTicketId}`]
    );

    const depLegacyBefore = await built.app.inject({
      method: 'POST',
      url: '/api/v1/deposits',
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        site_id: siteA1Id,
        claim_code: 'REG-DEP-LEGACY-BEFORE',
        period_start: '2026-09-01',
        period_end: '2026-09-30',
        potential_amount_minor: 20000,
        ticket_ids: [legacyTicketId],
      },
    });
    expect(depLegacyBefore.statusCode).toBe(201);
    expect(depLegacyBefore.json().readiness_status).toBe('missing_receipt');
    expect(depLegacyBefore.json().verified_eligible_mass_kg).toBe(0);
    expect(depLegacyBefore.json().linked_ticket_ids).toEqual([]);

    const verLegacy = await built.app.inject({
      method: 'POST',
      url: `/api/v1/weight-tickets/${legacyTicketId}/verify-destination`,
      headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
      payload: {
        verified_destination: 'Legacy MRF Verified',
        verified_treatment: 'recycling_mrf',
        destination_evidence_object_id: objA1ValidId,
        destination_verified_ref: 'RCPT-LEGACY-1',
      },
    });
    expect(verLegacy.statusCode).toBe(200);
    expect(verLegacy.json().requires_destination_evidence_review).toBe(false);
    expect(verLegacy.json().destination_evidence_object_id).toBe(objA1ValidId);
    expect(verLegacy.json().revision_number).toBe(2);

    const depLegacyAfter = await built.app.inject({
      method: 'POST',
      url: '/api/v1/deposits',
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        site_id: siteA1Id,
        claim_code: 'REG-DEP-LEGACY-AFTER',
        period_start: '2026-09-01',
        period_end: '2026-09-30',
        potential_amount_minor: 20000,
        ticket_ids: [legacyTicketId],
      },
    });
    expect(depLegacyAfter.statusCode).toBe(201);
    expect(depLegacyAfter.json().readiness_status).toBe('ready_for_claim');
    expect(depLegacyAfter.json().verified_eligible_mass_kg).toBe(400);
    expect(depLegacyAfter.json().linked_ticket_ids).toEqual([legacyTicketId]);

    // 5. fieldSessions.ts bypass prevention
    const fsId = randomUUID();
    const obsBypassId = randomUUID();
    const obsRejectId = randomUUID();
    const obsValidId = randomUUID();
    await migratorPool.query(
      `INSERT INTO field_capture_sessions (
         id, org_id, site_id, operator_user_id, client_session_key, run_profile, status, device_started_at
       ) VALUES ($1, $2, $3, $4, $5, 'synthetic_local', 'active', now())`,
      [fsId, orgAId, siteA1Id, opsAId, `reg-fs-bypass-${fsId}`]
    );
    await migratorPool.query(
      `INSERT INTO field_observations (
         id, org_id, site_id, session_id, observation_type, field_name, raw_value, raw_unit, status, proposed_by_source
       ) VALUES
         ($1, $2, $3, $4, 'weight_ticket', 'net_weight', '150', 'kg', 'proposed', 'operator_manual'),
         ($5, $2, $3, $4, 'weight_ticket', 'net_weight', '160', 'kg', 'proposed', 'operator_manual'),
         ($6, $2, $3, $4, 'weight_ticket', 'net_weight', '170', 'kg', 'proposed', 'operator_manual')`,
      [obsBypassId, orgAId, siteA1Id, fsId, obsRejectId, obsValidId]
    );

    // 5a: verified_destination without evidence downgrades safely to pending_destination
    const confBypass = await built.app.inject({
      method: 'POST',
      url: `/api/v1/field-observations/${obsBypassId}/confirm`,
      headers: { cookie: cookieOpsA, 'x-csrf-token': csrfOpsA },
      payload: {
        expected_version: 1,
        action: 'confirm',
        confirmed_payload: {
          ticket_number: 'FS-BYPASS-01',
          verified_destination: 'Unproven MRF',
          verified_treatment: 'recycling_mrf',
          transfer_date: '2026-10-17',
        },
      },
    });
    expect(confBypass.statusCode).toBe(200);
    const bypassWtId = confBypass.json().published_entity_id as string;
    const bypassRow = await migratorPool.query<{
      destination_verified: boolean;
      declared_destination: string | null;
      verified_destination: string | null;
      ticket_status: string;
      destination_evidence_object_id: string | null;
    }>(
      `SELECT destination_verified, declared_destination, verified_destination, ticket_status, destination_evidence_object_id
       FROM weight_tickets WHERE id = $1`,
      [bypassWtId]
    );
    expect(bypassRow.rows[0]!.destination_verified).toBe(false);
    expect(bypassRow.rows[0]!.declared_destination).toBe('Unproven MRF');
    expect(bypassRow.rows[0]!.verified_destination).toBeNull();
    expect(bypassRow.rows[0]!.ticket_status).toBe('pending_destination');
    expect(bypassRow.rows[0]!.destination_evidence_object_id).toBeNull();

    // 5b: explicit destination_verified: true without evidence returns 422 VW_EVIDENCE_REQUIRED
    const confReject = await built.app.inject({
      method: 'POST',
      url: `/api/v1/field-observations/${obsRejectId}/confirm`,
      headers: { cookie: cookieOpsA, 'x-csrf-token': csrfOpsA },
      payload: {
        expected_version: 1,
        action: 'confirm',
        confirmed_payload: {
          ticket_number: 'FS-BYPASS-02',
          destination_verified: true,
          verified_destination: 'Unproven MRF',
          transfer_date: '2026-10-17',
        },
      },
    });
    expect(confReject.statusCode).toBe(422);
    expect(confReject.json().error.code).toBe('VW_EVIDENCE_REQUIRED');

    // 5c: valid destination_evidence_object_id allows verified ticket publication
    const confValid = await built.app.inject({
      method: 'POST',
      url: `/api/v1/field-observations/${obsValidId}/confirm`,
      headers: { cookie: cookieOpsA, 'x-csrf-token': csrfOpsA },
      payload: {
        expected_version: 1,
        action: 'confirm',
        confirmed_payload: {
          ticket_number: 'FS-VALID-03',
          verified_destination: 'Pier 96 MRF',
          verified_treatment: 'recycling_mrf',
          destination_evidence_object_id: objA1ValidId,
          transfer_date: '2026-10-17',
        },
      },
    });
    expect(confValid.statusCode).toBe(200);
    const validWtId = confValid.json().published_entity_id as string;
    const validRow = await migratorPool.query<{
      destination_verified: boolean;
      verified_destination: string | null;
      ticket_status: string;
      destination_evidence_object_id: string | null;
    }>(
      `SELECT destination_verified, verified_destination, ticket_status, destination_evidence_object_id
       FROM weight_tickets WHERE id = $1`,
      [validWtId]
    );
    expect(validRow.rows[0]!.destination_verified).toBe(true);
    expect(validRow.rows[0]!.verified_destination).toBe('Pier 96 MRF');
    expect(validRow.rows[0]!.ticket_status).toBe('verified');
    expect(validRow.rows[0]!.destination_evidence_object_id).toBe(objA1ValidId);
  });

  it('M2 regression: deposit ticket_ids scoping, partial payments, concurrent Promise.all idempotent reconciliation, and 409 conflicts', async () => {
    const loginAdminA = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `reg.admin.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    const cookieAdminA = extractSessionCookie(loginAdminA.headers['set-cookie']);
    const csrfAdminA = loginAdminA.json().csrf_token as string;

    const loginCfoA = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `reg.cfo.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    const cookieCfoA = extractSessionCookie(loginCfoA.headers['set-cookie']);
    const csrfCfoA = loginCfoA.json().csrf_token as string;

    const proofA1Id = randomUUID();
    const proofA1AltId = randomUUID();
    const proofA2Id = randomUUID();
    const proofA1StagingId = randomUUID();
    await migratorPool.query(
      `INSERT INTO stored_objects (id, org_id, site_id, purpose, filename, mime_type, byte_size, sha256, storage_rel_path, status, created_by)
       VALUES
         ($1, $2, $3, 'credit_proof', 'pay1.pdf', 'application/pdf', 10, 'p111', 'originals/pay1.pdf', 'available', $4),
         ($5, $2, $3, 'credit_proof', 'pay2.pdf', 'application/pdf', 10, 'p222', 'originals/pay2.pdf', 'confirmed', $4),
         ($6, $2, $7, 'credit_proof', 'paya2.pdf', 'application/pdf', 10, 'p333', 'originals/paya2.pdf', 'committed', $4),
         ($8, $2, $3, 'credit_proof', 'paystg.pdf', 'application/pdf', 10, 'p444', 'originals/paystg.pdf', 'staging', $4)`,
      [
        proofA1Id,
        orgAId,
        siteA1Id,
        cfoAId,
        proofA1AltId,
        proofA2Id,
        siteA2Id,
        proofA1StagingId,
      ]
    );

    const wtA1 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
      payload: {
        site_id: siteA1Id,
        ticket_number: 'REG-DEP-WT-A1',
        hauler_name: 'Recology SF',
        material_code: 'CRV_ALUMINUM',
        stream: 'recycling',
        raw_weight: 300,
        raw_unit: 'kg',
        destination_facility: 'CRV Center',
        destination_verified: true,
        destination_evidence_object_id: proofA1Id,
        allocation_method: 'measured',
        transfer_date: '2026-11-10',
      },
    });
    expect(wtA1.statusCode).toBe(201);
    const wtA1Id = wtA1.json().id as string;

    const wtA2 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieAdminA, 'x-csrf-token': csrfAdminA },
      payload: {
        site_id: siteA2Id,
        ticket_number: 'REG-DEP-WT-A2',
        hauler_name: 'Recology SF',
        material_code: 'CRV_ALUMINUM',
        stream: 'recycling',
        raw_weight: 100,
        raw_unit: 'kg',
        destination_facility: 'CRV Center',
        destination_verified: true,
        destination_evidence_object_id: proofA2Id,
        allocation_method: 'measured',
        transfer_date: '2026-11-10',
      },
    });
    expect(wtA2.statusCode).toBe(201);
    const wtA2Id = wtA2.json().id as string;

    // Cross-site ticket_ids -> 403 VW_FORBIDDEN; missing ticket_ids -> 404 VW_NOT_FOUND
    const depCrossSiteTicket = await built.app.inject({
      method: 'POST',
      url: '/api/v1/deposits',
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        site_id: siteA1Id,
        claim_code: 'REG-DEP-XSITE',
        period_start: '2026-11-01',
        period_end: '2026-11-30',
        potential_amount_minor: 50000,
        ticket_ids: [wtA2Id],
      },
    });
    expect(depCrossSiteTicket.statusCode).toBe(403);
    expect(depCrossSiteTicket.json().error.code).toBe('VW_FORBIDDEN');

    const depMissingTicket = await built.app.inject({
      method: 'POST',
      url: '/api/v1/deposits',
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        site_id: siteA1Id,
        claim_code: 'REG-DEP-NOTFOUND',
        period_start: '2026-11-01',
        period_end: '2026-11-30',
        potential_amount_minor: 50000,
        ticket_ids: [randomUUID()],
      },
    });
    expect(depMissingTicket.statusCode).toBe(404);
    expect(depMissingTicket.json().error.code).toBe('VW_NOT_FOUND');

    // Valid ready_for_claim deposit
    const depReady = await built.app.inject({
      method: 'POST',
      url: '/api/v1/deposits',
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        site_id: siteA1Id,
        claim_code: 'REG-DEP-READY-1',
        period_start: '2026-11-01',
        period_end: '2026-11-30',
        potential_amount_minor: 50000,
        ticket_ids: [wtA1Id],
      },
    });
    expect(depReady.statusCode).toBe(201);
    expect(depReady.json().readiness_status).toBe('ready_for_claim');
    expect(depReady.json().verified_eligible_mass_kg).toBe(300);
    expect(depReady.json().linked_ticket_ids).toEqual([wtA1Id]);
    expect(depReady.json().proposed_amount_minor).toBe(50000);
    const claimId = depReady.json().id as string;

    // Missing/staging/wrong-site payment proof object
    const payStaging = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        received_amount_minor: 20000,
        payment_proof_object_id: proofA1StagingId,
        payment_proof_ref: 'ACH-STG-1',
      },
    });
    expect(payStaging.statusCode).toBe(404);

    const payWrongSite = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        received_amount_minor: 20000,
        payment_proof_object_id: proofA2Id,
        payment_proof_ref: 'ACH-XSITE-1',
      },
    });
    expect(payWrongSite.statusCode).toBe(403);

    // Partial payment 1: 20000 / 50000 -> partially_recovered
    const pay1 = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: {
        cookie: cookieCfoA,
        'x-csrf-token': csrfCfoA,
        'idempotency-key': 'idem-reg-pay-1',
      },
      payload: {
        received_amount_minor: 20000,
        payment_proof_object_id: proofA1Id,
        payment_proof_ref: 'ACH-REG-1',
      },
    });
    expect(pay1.statusCode).toBe(200);
    expect(pay1.json().readiness_status).toBe('partially_recovered');
    expect(pay1.json().received_amount_minor).toBe(20000);
    expect(pay1.json().surplus_minor).toBe(0);
    expect(pay1.json().idempotent_replay).toBe(false);

    // Concurrent Promise.all duplicate payment 2 (30000 / 50000) -> 1 new, 1 replay, total = 50000 (recovered)
    const [raceA, raceB] = await Promise.all([
      built.app.inject({
        method: 'POST',
        url: `/api/v1/deposits/${claimId}/reconcile-payment`,
        headers: {
          cookie: cookieCfoA,
          'x-csrf-token': csrfCfoA,
          'idempotency-key': 'idem-reg-pay-2',
        },
        payload: {
          received_amount_minor: 30000,
          payment_proof_object_id: proofA1AltId,
          payment_proof_ref: 'ACH-REG-2',
        },
      }),
      built.app.inject({
        method: 'POST',
        url: `/api/v1/deposits/${claimId}/reconcile-payment`,
        headers: {
          cookie: cookieCfoA,
          'x-csrf-token': csrfCfoA,
          'idempotency-key': 'idem-reg-pay-2',
        },
        payload: {
          received_amount_minor: 30000,
          payment_proof_object_id: proofA1AltId,
          payment_proof_ref: 'ACH-REG-2',
        },
      }),
    ]);
    expect(raceA.statusCode).toBe(200);
    expect(raceB.statusCode).toBe(200);
    expect([raceA.json().idempotent_replay, raceB.json().idempotent_replay].sort()).toEqual([
      false,
      true,
    ]);
    expect(raceA.json().received_amount_minor).toBe(50000);
    expect(raceB.json().received_amount_minor).toBe(50000);
    expect(raceA.json().readiness_status).toBe('recovered');
    expect(raceB.json().readiness_status).toBe('recovered');

    // Conflict: same payment_proof_ref with different amount -> 409 VW_IDEMPOTENCY_CONFLICT
    const conflictAmount = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        received_amount_minor: 31000,
        payment_proof_object_id: proofA1AltId,
        payment_proof_ref: 'ACH-REG-2',
      },
    });
    expect(conflictAmount.statusCode).toBe(409);
    expect(conflictAmount.json().error.code).toBe('VW_IDEMPOTENCY_CONFLICT');

    // Conflict: same Idempotency-Key with different payment_proof_ref -> 409 VW_IDEMPOTENCY_CONFLICT
    const conflictKey = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: {
        cookie: cookieCfoA,
        'x-csrf-token': csrfCfoA,
        'idempotency-key': 'idem-reg-pay-2',
      },
      payload: {
        received_amount_minor: 30000,
        payment_proof_object_id: proofA1AltId,
        payment_proof_ref: 'ACH-REG-2-DIFFERENT',
      },
    });
    expect(conflictKey.statusCode).toBe(409);
    expect(conflictKey.json().error.code).toBe('VW_IDEMPOTENCY_CONFLICT');

    // Surplus payment 3 (10000) -> received = 60000, surplus_minor = 10000
    const pay3 = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: { cookie: cookieCfoA, 'x-csrf-token': csrfCfoA },
      payload: {
        received_amount_minor: 10000,
        payment_proof_object_id: proofA1Id,
        payment_proof_ref: 'ACH-REG-3',
      },
    });
    expect(pay3.statusCode).toBe(200);
    expect(pay3.json().received_amount_minor).toBe(60000);
    expect(pay3.json().surplus_minor).toBe(10000);
    expect(pay3.json().readiness_status).toBe('recovered');

    // GET /api/v1/deposits includes payments ledger and surplus_minor
    const listRes = await built.app.inject({
      method: 'GET',
      url: `/api/v1/deposits?site_id=${siteA1Id}`,
      headers: { cookie: cookieCfoA },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = listRes.json().claims.find((c: { id: string }) => c.id === claimId);
    expect(listed).toBeDefined();
    expect(listed.surplus_minor).toBe(10000);
    expect(listed.payments).toHaveLength(3);
    expect(listed.payments.map((p: { payment_proof_ref: string }) => p.payment_proof_ref)).toEqual([
      'ACH-REG-1',
      'ACH-REG-2',
      'ACH-REG-3',
    ]);
  });
});
