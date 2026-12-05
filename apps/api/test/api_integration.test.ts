import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computePackageDigest } from '@veriwaste/contracts';
import {
  buildApiApp,
  hashPassword,
  scrubTraceMetadata,
  verifyPassword,
  type BuiltApiApp,
} from '../src/app.js';

const APP_DB_URL =
  process.env.DATABASE_URL ||
  'postgres://veriwaste_app:veriwaste_app_dev@127.0.0.1:55432/veriwaste';
const MIGRATOR_DB_URL =
  process.env.MIGRATOR_DATABASE_URL ||
  'postgres://veriwaste_migrator:veriwaste_migrator_dev@127.0.0.1:55432/veriwaste';

function buildMultipartPayload(params: {
  siteId: string;
  purpose: string;
  filename: string;
  mimeType: string;
  fileBytes: Buffer;
}) {
  const boundary = `----VeriWasteTestBoundary${randomUUID().replace(/-/g, '')}`;
  const chunks: Buffer[] = [];
  const pushStr = (s: string) => chunks.push(Buffer.from(s, 'utf8'));

  pushStr(`--${boundary}\r\nContent-Disposition: form-data; name="site_id"\r\n\r\n${params.siteId}\r\n`);
  pushStr(`--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\n${params.purpose}\r\n`);
  pushStr(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${params.filename}"\r\nContent-Type: ${params.mimeType}\r\n\r\n`
  );
  chunks.push(params.fileBytes);
  pushStr(`\r\n--${boundary}--\r\n`);

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

function makeMinimalPdf(lines: string[]): Buffer {
  const textOps = lines
    .map((l, idx) => `BT /F1 12 Tf 72 ${720 - idx * 18} Td (${l}) Tj ET`)
    .join('\n');
  const stream = Buffer.from(textOps, 'latin1');
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj',
    `4 0 obj << /Length ${stream.length} >> stream\n${stream.toString('latin1')}\nendstream endobj`,
  ];
  return Buffer.from(`%PDF-1.4\n${objs.join('\n')}\n%%EOF\n`, 'latin1');
}

function makeMinimalJpegWithExif(): Buffer {
  // SOI + APP1 (EXIF) + SOF0 + EOI
  const soi = Buffer.from([0xff, 0xd8]);
  const app1Payload = Buffer.from('Exif\0\0GPS_LAT_37.7749', 'ascii');
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1, 0x00, app1Payload.length + 2]),
    app1Payload,
  ]);
  const sof0 = Buffer.from([0xff, 0xc0, 0x00, 0x05, 0x08, 0x00, 0x01]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app1, sof0, eoi]);
}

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

describe('VeriWaste API v1 unit + PostgreSQL RLS integration', () => {
  let migratorPool: Pool;
  let built: BuiltApiApp;
  let tmpObjectRoot: string;

  const orgAId = randomUUID();
  const orgBId = randomUUID();
  const siteA1Id = randomUUID();
  const siteA2Id = randomUUID();
  const siteB1Id = randomUUID();
  const cfoAId = randomUUID();
  const opsAId = randomUUID();
  const cfoBId = randomUUID();
  const workerTestId = `test-worker-${randomUUID()}`;
  const passwordPlain = 'VeriWaste#Test2026!';

  beforeAll(async () => {
    tmpObjectRoot = mkdtempSync(join(tmpdir(), 'vw-api-test-'));
    migratorPool = new Pool({ connectionString: MIGRATOR_DB_URL });

    const pwHash = hashPassword(passwordPlain);
    await migratorPool.query('BEGIN');
    try {
      await migratorPool.query(
        `INSERT INTO organizations (id, slug, name, currency, timezone, outbound_policy, is_synthetic)
         VALUES
           ($1, $2, 'Org Alpha Synthetic', 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox","manual_export"],"allowed_recipient_domains":[],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true),
           ($3, $4, 'Org Beta Synthetic', 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox"],"allowed_recipient_domains":[],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true)`,
        [orgAId, `test-org-a-${orgAId.slice(0, 8)}`, orgBId, `test-org-b-${orgBId.slice(0, 8)}`]
      );

      await migratorPool.query(
        `INSERT INTO sites (id, org_id, vendor_account_number, vendor_name, name, address_line1, city, state, postal_code, customer_class, has_compactor, bins_config, effective_from)
         VALUES
           ($1, $2, 'ACCT-A1', 'Recology SF', 'Alpha Main', '100 Howard St', 'San Francisco', 'CA', '94105', 'commercial', false, '[{"bin_id":"BIN-R1","stream":"recycling","bin_count":3,"bin_capacity_cy":2,"pickups_per_week":3,"has_compactor":false,"location_type":"exterior"}]'::jsonb, '2026-01-01'),
           ($3, $2, 'ACCT-A2', 'Recology SF', 'Alpha Annex', '102 Howard St', 'San Francisco', 'CA', '94105', 'commercial', false, '[]'::jsonb, '2026-01-01'),
           ($4, $5, 'ACCT-B1', 'Recology SF', 'Beta North', '200 Market St', 'San Francisco', 'CA', '94105', 'commercial', false, '[]'::jsonb, '2026-01-01')`,
        [siteA1Id, orgAId, siteA2Id, siteB1Id, orgBId]
      );

      await migratorPool.query(
        `INSERT INTO users (id, email, password_hash, display_name)
         VALUES
           ($1, $2, $3, 'CFO Alpha'),
           ($4, $5, $3, 'Ops Alpha'),
           ($6, $7, $3, 'CFO Beta')`,
        [
          cfoAId,
          `cfo.a.${orgAId.slice(0, 8)}@veriwaste.local`,
          pwHash,
          opsAId,
          `ops.a.${orgAId.slice(0, 8)}@veriwaste.local`,
          cfoBId,
          `cfo.b.${orgBId.slice(0, 8)}@veriwaste.local`,
        ]
      );

      await migratorPool.query(
        `INSERT INTO memberships (org_id, user_id, role, status)
         VALUES
           ($1, $2, 'client_cfo', 'active'),
           ($1, $3, 'site_ops', 'active'),
           ($4, $5, 'client_cfo', 'active')`,
        [orgAId, cfoAId, opsAId, orgBId, cfoBId]
      );

      // Ops Alpha only has grant on siteA1Id (NOT siteA2Id)
      await migratorPool.query(
        `INSERT INTO site_grants (org_id, user_id, site_id, scope)
         VALUES ($1, $2, $3, 'read_write')`,
        [orgAId, opsAId, siteA1Id]
      );

      await migratorPool.query('COMMIT');
    } catch (err) {
      await migratorPool.query('ROLLBACK');
      throw err;
    }

    built = await buildApiApp({
      databaseUrl: APP_DB_URL,
      objectRoot: tmpObjectRoot,
      maxUploadBytes: 64 * 1024, // 64 KiB limit for fast 413 testing
      runProfile: 'local_offline',
      replayMode: false,
      dispatchEnabled: true,
    });
  });

  afterAll(async () => {
    if (built) {
      await built.app.close();
    }
    await migratorPool.query(`DELETE FROM worker_heartbeats WHERE worker_id = $1`, [
      workerTestId,
    ]);
    await migratorPool.query(`DELETE FROM corrective_actions WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM evidence_links WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM dispute_credit_allocations WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM report_exports WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM bin_photo_evidence WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM invoice_revisions WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM invoice_audits WHERE org_id IN ($1, $2)`, [orgAId, orgBId]);
    await migratorPool.query(`DELETE FROM organizations WHERE id IN ($1, $2)`, [
      orgAId,
      orgBId,
    ]);
    await migratorPool.query(`DELETE FROM users WHERE id IN ($1, $2, $3)`, [
      cfoAId,
      opsAId,
      cfoBId,
    ]);
    await migratorPool.end();
    rmSync(tmpObjectRoot, { recursive: true, force: true });
  });

  it('verifies scrypt password hashes and scrubs trace metadata strictly', () => {
    const h = hashPassword('Secret123!');
    expect(h.startsWith('scrypt:')).toBe(true);
    expect(verifyPassword('Secret123!', h)).toBe(true);
    expect(verifyPassword('Wrong!', h)).toBe(false);

    const scrubbed = scrubTraceMetadata({
      audit_id: 'abc',
      raw_text: 'CONFIDENTIAL PDF BODY',
      bank_account: '123456789012',
      email: 'cfo@example.com',
      nested: {
        absolute_path: '/Users/armando/secret.pdf',
        note: 'Contact user@test.com or acct 9876543210',
      },
    });
    expect(scrubbed.audit_id).toBe('abc');
    expect(scrubbed.raw_text).toBeUndefined();
    expect(scrubbed.bank_account).toBeUndefined();
    expect(scrubbed.email).toBeUndefined();
    expect((scrubbed.nested as Record<string, unknown>).absolute_path).toBeUndefined();
    expect(String((scrubbed.nested as Record<string, unknown>).note)).not.toContain('user@test.com');
    expect(String((scrubbed.nested as Record<string, unknown>).note)).not.toContain('9876543210');
  });

  it('serves /health/live, reflects worker heartbeat in /health/ready, and attaches X-Trace-Id', async () => {
    const live = await built.app.inject({ method: 'GET', url: '/health/live' });
    expect(live.statusCode).toBe(200);
    expect(live.headers['x-trace-id']).toBeTruthy();
    expect(live.json().status).toBe('ok');

    // Insert fresh worker heartbeat
    await migratorPool.query(
      `INSERT INTO worker_heartbeats (worker_id, last_seen_at, active_jobs, memory_mb, status)
       VALUES ($1, now(), 0, 64, 'healthy')
       ON CONFLICT (worker_id) DO UPDATE SET last_seen_at = now()`,
      [workerTestId]
    );

    const ready = await built.app.inject({ method: 'GET', url: '/health/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.headers['x-trace-id']).toBeTruthy();
    const readyBody = ready.json();
    expect(readyBody.db_ok).toBe(true);
    expect(readyBody.object_store_ok).toBe(true);
    expect(readyBody.worker_heartbeat_ok).toBe(true);
    expect(readyBody.model_status).toBe('absent');
  });

  it('enforces session auth, CSRF tokens, 413/415/idempotent uploads, E10 RLS, E07 dedupe, E08 race & invalidation, and E15/E19', async () => {
    // 1. Login CFO Alpha behind HTTPS header -> Secure cookie
    const loginA = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-forwarded-proto': 'https' },
      payload: {
        email: `cfo.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    expect(loginA.statusCode).toBe(200);
    const cookieA = extractSessionCookie(loginA.headers['set-cookie']);
    expect(String(loginA.headers['set-cookie'])).toContain('HttpOnly');
    expect(String(loginA.headers['set-cookie'])).toContain('Secure');
    const csrfA = loginA.json().csrf_token as string;

    // Login Ops Alpha (site_ops scoped ONLY to siteA1Id)
    const loginOps = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `ops.a.${orgAId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    expect(loginOps.statusCode).toBe(200);
    const cookieOps = extractSessionCookie(loginOps.headers['set-cookie']);
    const csrfOps = loginOps.json().csrf_token as string;

    // Login CFO Beta (Org B)
    const loginB = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: `cfo.b.${orgBId.slice(0, 8)}@veriwaste.local`,
        password: passwordPlain,
      },
    });
    expect(loginB.statusCode).toBe(200);
    const cookieB = extractSessionCookie(loginB.headers['set-cookie']);
    const csrfB = loginB.json().csrf_token as string;

    // 2. CSRF rejection on mutating endpoint without X-CSRF-Token
    const noCsrfRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieA },
      payload: {},
    });
    expect(noCsrfRes.statusCode).toBe(403);
    expect(noCsrfRes.json().error.code).toBe('VW_CSRF_INVALID');

    // 3. Site scoping check (E10)
    const opsSites = await built.app.inject({
      method: 'GET',
      url: '/api/v1/sites',
      headers: { cookie: cookieOps },
    });
    expect(opsSites.statusCode).toBe(200);
    expect(opsSites.json().sites.map((s: { id: string }) => s.id)).toEqual([siteA1Id]);

    // 4. Upload 415 magic-byte mismatch
    const badMime = buildMultipartPayload({
      siteId: siteA1Id,
      purpose: 'invoice_pdf',
      filename: 'fake.pdf',
      mimeType: 'application/pdf',
      fileBytes: Buffer.from('NOT_A_PDF_EXECUTABLE', 'utf8'),
    });
    const res415 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cookieA,
        'x-csrf-token': csrfA,
        'idempotency-key': 'idem-415',
        'content-type': badMime.contentType,
      },
      payload: badMime.body,
    });
    expect(res415.statusCode).toBe(415);
    expect(res415.json().error.code).toBe('VW_UNSUPPORTED_MEDIA_TYPE');

    // 5. Upload 413 payload too large (> 64 KiB)
    const oversizedPdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n', 'ascii'),
      Buffer.alloc(70 * 1024, 0x41),
    ]);
    const bigForm = buildMultipartPayload({
      siteId: siteA1Id,
      purpose: 'invoice_pdf',
      filename: 'huge.pdf',
      mimeType: 'application/pdf',
      fileBytes: oversizedPdf,
    });
    const res413 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cookieA,
        'x-csrf-token': csrfA,
        'idempotency-key': 'idem-413',
        'content-type': bigForm.contentType,
      },
      payload: bigForm.body,
    });
    expect(res413.statusCode).toBe(413);
    expect(res413.json().error.code).toBe('VW_PAYLOAD_TOO_LARGE');

    // 6. Valid PDF upload + Idempotency-Key replay + 409 conflict
    const pdfBytes = makeMinimalPdf([
      'Vendor: Recology SF',
      'Account: ACCT-A1',
      'Invoice #: INV-2026-1001',
      'Period: 2026-10-01 to 2026-10-31',
      'Issue Date: 2026-11-01',
      'Line 1 | 2026-10-15 | recycling | Volumetric Diversion | billed=$700.00 | base=$1000.00 | fixed=$100.00 | diversion=75%',
    ]);
    const pdfForm = buildMultipartPayload({
      siteId: siteA1Id,
      purpose: 'invoice_pdf',
      filename: 'inv_1001.pdf',
      mimeType: 'application/pdf',
      fileBytes: pdfBytes,
    });

    const upload1 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cookieA,
        'x-csrf-token': csrfA,
        'idempotency-key': 'idem-pdf-1',
        'content-type': pdfForm.contentType,
      },
      payload: pdfForm.body,
    });
    expect(upload1.statusCode).toBe(201);
    const pdfObjId = upload1.json().object_id as string;

    // Replay same Idempotency-Key + same body -> identical object_id
    const uploadReplay = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cookieA,
        'x-csrf-token': csrfA,
        'idempotency-key': 'idem-pdf-1',
        'content-type': pdfForm.contentType,
      },
      payload: pdfForm.body,
    });
    expect(uploadReplay.statusCode).toBe(201);
    expect(uploadReplay.json().object_id).toBe(pdfObjId);

    // Same Idempotency-Key + DIFFERENT PDF -> 409 VW_IDEMPOTENCY_CONFLICT
    const otherPdfForm = buildMultipartPayload({
      siteId: siteA1Id,
      purpose: 'invoice_pdf',
      filename: 'other.pdf',
      mimeType: 'application/pdf',
      fileBytes: makeMinimalPdf(['Different invoice']),
    });
    const uploadConflict = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cookieA,
        'x-csrf-token': csrfA,
        'idempotency-key': 'idem-pdf-1',
        'content-type': otherPdfForm.contentType,
      },
      payload: otherPdfForm.body,
    });
    expect(uploadConflict.statusCode).toBe(409);
    expect(uploadConflict.json().error.code).toBe('VW_IDEMPOTENCY_CONFLICT');

    // 7. Cross-org & role download checks (E10)
    const dlBeta = await built.app.inject({
      method: 'GET',
      url: `/api/v1/objects/${pdfObjId}/download`,
      headers: { cookie: cookieB },
    });
    expect(dlBeta.statusCode).toBe(404);

    const dlOps = await built.app.inject({
      method: 'GET',
      url: `/api/v1/objects/${pdfObjId}/download`,
      headers: { cookie: cookieOps },
    });
    expect(dlOps.statusCode).toBe(403);
    expect(dlOps.json().error.code).toBe('VW_FORBIDDEN');

    // 8. Create audit (202) + E07 deduplicate same SHA-256 (200)
    const audit1 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/audits',
      headers: { cookie: cookieA, 'x-csrf-token': csrfA },
      payload: { object_id: pdfObjId, site_id: siteA1Id },
    });
    expect(audit1.statusCode).toBe(202);
    const auditId = audit1.json().audit_id as string;

    const auditDup = await built.app.inject({
      method: 'POST',
      url: '/api/v1/audits',
      headers: { cookie: cookieA, 'x-csrf-token': csrfA },
      payload: { object_id: pdfObjId, site_id: siteA1Id },
    });
    expect(auditDup.statusCode).toBe(200);
    expect(auditDup.json().deduplicated).toBe(true);
    expect(auditDup.json().audit_id).toBe(auditId);

    // Cross-org audit read blocked (E10)
    const betaAuditRead = await built.app.inject({
      method: 'GET',
      url: `/api/v1/audits/${auditId}`,
      headers: { cookie: cookieB },
    });
    expect(betaAuditRead.statusCode).toBe(404);

    // site_ops cannot list financial audits (403)
    const opsAuditsList = await built.app.inject({
      method: 'GET',
      url: '/api/v1/audits',
      headers: { cookie: cookieOps },
    });
    expect(opsAuditsList.statusCode).toBe(403);

    // 9. Upload bin_photo as site_ops (sanitized derivative created!) + create evidence
    const jpegForm = buildMultipartPayload({
      siteId: siteA1Id,
      purpose: 'bin_photo',
      filename: 'bin_compost.jpg',
      mimeType: 'image/jpeg',
      fileBytes: makeMinimalJpegWithExif(),
    });
    const photoUpload = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cookieOps,
        'x-csrf-token': csrfOps,
        'idempotency-key': 'idem-photo-1',
        'content-type': jpegForm.contentType,
      },
      payload: jpegForm.body,
    });
    expect(photoUpload.statusCode).toBe(201);
    const photoObjId = photoUpload.json().object_id as string;

    // Verify sanitized download strips EXIF/GPS
    const dlSanitized = await built.app.inject({
      method: 'GET',
      url: `/api/v1/objects/${photoObjId}/download?sanitized=true`,
      headers: { cookie: cookieOps },
    });
    expect(dlSanitized.statusCode).toBe(200);
    expect(dlSanitized.rawPayload.toString('ascii')).not.toContain('GPS_LAT_37.7749');

    const evRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/evidence',
      headers: {
        cookie: cookieOps,
        'x-csrf-token': csrfOps,
        'idempotency-key': 'ev-create-1',
      },
      payload: {
        site_id: siteA1Id,
        bin_id: 'BIN-R1',
        stream: 'recycling',
        phase: 'pre_pickup',
        captured_at_utc: '2026-10-15T17:00:00Z',
        object_id: photoObjId,
        fill_band: '50_75',
        quality_status: 'ok',
        proposed_labels: [{ material_code: 'CARDBOARD_CLEAN', category: 'accepted' }],
      },
    });
    expect(evRes.statusCode).toBe(201);
    const evidenceId = evRes.json().id as string;

    // 10. Seed a validated finding + billing period on auditId for E08 & E15 tests
    const revRow = await migratorPool.query<{ id: string }>(
      `SELECT id FROM invoice_revisions WHERE audit_id = $1 LIMIT 1`,
      [auditId]
    );
    const revisionId = revRow.rows[0]!.id;
    const lineId = randomUUID();
    const findingId = randomUUID();

    await migratorPool.query(
      `UPDATE invoice_audits
       SET billing_period_start = '2026-10-01',
           billing_period_end = '2026-10-31',
           status = 'ready',
           total_billed_minor = 70000,
           total_expected_minor = 60000,
           total_delta_minor = 10000
       WHERE id = $1`,
      [auditId]
    );
    await migratorPool.query(
      `INSERT INTO invoice_lines (
         id, org_id, audit_id, revision_id, line_number, service_date, stream,
         description, billed_minor, expected_minor, delta_minor, evidence_status, deadline_status
       ) VALUES ($1, $2, $3, $4, 1, '2026-10-15', 'recycling', 'Diversion base', 70000, 60000, 10000, 'MATCHED', 'eligible')`,
      [lineId, orgAId, auditId, revisionId]
    );
    await migratorPool.query(
      `INSERT INTO findings (
         id, org_id, audit_id, revision_id, line_id, finding_code, category,
         severity, possible_minor, validated_minor, status, summary, formula_text, evidence_status
       ) VALUES ($1, $2, $3, $4, $5, 'INSUFFICIENT_DIVERSION_DISCOUNT', 'diversion_discount', 'high', 10000, 10000, 'validated', 'Golden $100 diff', '1000+100-500=600', 'MATCHED')`,
      [findingId, orgAId, auditId, revisionId, lineId]
    );
    await migratorPool.query(
      `INSERT INTO evidence_links (id, org_id, site_id, audit_id, line_id, photo_evidence_id, match_status, confidence)
       VALUES ($1, $2, $3, $4, $5, $6, 'MATCHED', 0.95)`,
      [randomUUID(), orgAId, siteA1Id, auditId, lineId, evidenceId]
    );

    // Create dispute draft
    const createDisp = await built.app.inject({
      method: 'POST',
      url: '/api/v1/disputes',
      headers: { cookie: cookieA, 'x-csrf-token': csrfA },
      payload: {
        audit_id: auditId,
        finding_ids: [findingId],
        recipient_email: 'billing@recology-demo.local',
        recipient_channel: 'local_mailbox',
      },
    });
    expect(createDisp.statusCode).toBe(201);
    const dispute = createDisp.json();
    expect(dispute.claimed_minor).toBe(10000);

    // E08 Concurrent Approval Race: two concurrent approvals -> max 1 succeeds (200), 1 fails (409)
    const [app1, app2] = await Promise.all([
      built.app.inject({
        method: 'POST',
        url: `/api/v1/disputes/${dispute.id}/approve`,
        headers: { cookie: cookieA, 'x-csrf-token': csrfA },
        payload: {
          expected_version: dispute.expected_version,
          package_digest: dispute.package_digest,
          recipient_email: 'billing@recology-demo.local',
          recipient_channel: 'local_mailbox',
        },
      }),
      built.app.inject({
        method: 'POST',
        url: `/api/v1/disputes/${dispute.id}/approve`,
        headers: { cookie: cookieA, 'x-csrf-token': csrfA },
        payload: {
          expected_version: dispute.expected_version,
          package_digest: dispute.package_digest,
          recipient_email: 'billing@recology-demo.local',
          recipient_channel: 'local_mailbox',
        },
      }),
    ]);

    const statuses = [app1.statusCode, app2.statusCode].sort();
    expect(statuses).toEqual([200, 409]);

    const outboxCnt = await migratorPool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM outbox WHERE aggregate_id = $1`,
      [dispute.id]
    );
    expect(Number(outboxCnt.rows[0]!.cnt)).toBe(1);

    // E08: Confirm/modify evidence BEFORE dispatch -> revokes approval, reverts dispute to needs_evidence
    const confirmEv = await built.app.inject({
      method: 'POST',
      url: `/api/v1/evidence/${evidenceId}/confirm`,
      headers: { cookie: cookieOps, 'x-csrf-token': csrfOps },
      payload: {
        expected_version: 1,
        confirmed_labels: [{ material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited' }],
        quality_status: 'ok',
        reason: 'Operator spotted glass contaminant',
      },
    });
    expect(confirmEv.statusCode).toBe(200);
    expect(confirmEv.json().invalidated_dispute_ids).toContain(dispute.id);

    const revokedCheck = await migratorPool.query<{ status: string }>(
      `SELECT status FROM approvals WHERE dispute_id = $1`,
      [dispute.id]
    );
    expect(revokedCheck.rows[0]!.status).toBe('revoked');

    const dispAfterInv = await migratorPool.query<{
      status: string;
      package_digest: string;
      expected_version: number;
    }>(`SELECT status, package_digest, expected_version FROM dispute_actions WHERE id = $1`, [
      dispute.id,
    ]);
    expect(dispAfterInv.rows[0]!.status).toBe('needs_evidence');
    expect(dispAfterInv.rows[0]!.package_digest).not.toBe(dispute.package_digest);

    // 11. E15 Partial ($40) + Excess ($80) credit reconciliation
    // Transition dispute to 'sent' for credit reconciliation test
    await migratorPool.query(
      `UPDATE dispute_actions SET status = 'sent' WHERE id = $1`,
      [dispute.id]
    );

    const credit1 = await built.app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${dispute.id}/credits`,
      headers: { cookie: cookieA, 'x-csrf-token': csrfA },
      payload: {
        proof_ref: 'CM-2026-001',
        amount_minor: 4000,
        allocations: [{ line_id: lineId, amount_minor: 4000 }],
      },
    });
    expect(credit1.statusCode).toBe(200);
    expect(credit1.json().credited_minor).toBe(4000);
    expect(credit1.json().remaining_minor).toBe(6000);
    expect(credit1.json().surplus_minor).toBe(0);
    expect(credit1.json().dispute.status).toBe('credited_partial');

    const credit2 = await built.app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${dispute.id}/credits`,
      headers: { cookie: cookieA, 'x-csrf-token': csrfA },
      payload: {
        proof_ref: 'CM-2026-002',
        amount_minor: 8000,
        allocations: [{ line_id: lineId, amount_minor: 8000 }],
      },
    });
    expect(credit2.statusCode).toBe(200);
    expect(credit2.json().credited_minor).toBe(10000);
    expect(credit2.json().surplus_minor).toBe(2000);
    expect(credit2.json().remaining_minor).toBe(0);
    expect(credit2.json().dispute.status).toBe('credited_full');

    // 12. E19 Weight tickets + Report export (blocks signed synthetic, allows unsigned + diff rev 2)
    // Negative check (DEF-04): weight ticket WITHOUT verified_treatment keeps kg_co2e pending and reports pending_treatment_kg
    const wtPending = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieOps, 'x-csrf-token': csrfOps },
      payload: {
        site_id: siteA1Id,
        ticket_number: 'WT-PENDING-99',
        hauler_name: 'Recology SF',
        material_code: 'MIXED_RECYCLING',
        stream: 'recycling',
        raw_weight: 500,
        raw_unit: 'kg',
        declared_destination: 'Unverified MRF',
        destination_verified: false,
        allocation_method: 'measured',
        transfer_date: '2026-10-14',
      },
    });
    expect(wtPending.statusCode).toBe(201);
    expect(wtPending.json().verified_treatment).toBeNull();

    const repPendingOnly = await built.app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      headers: { cookie: cookieA, 'x-csrf-token': csrfA },
      payload: {
        site_id: siteA1Id,
        framework: 'SB_253_CAT5',
        period_start: '2026-10-01',
        period_end: '2026-10-14',
        sign_export: false,
      },
    });
    expect(repPendingOnly.statusCode).toBe(201);
    expect(repPendingOnly.json().sb253_cat5.total_kg_co2e).toBe(0);
    expect(repPendingOnly.json().sb253_cat5.pending_treatment_kg).toBe(500);

    // Negative check: creating a verified weight ticket WITHOUT destination_evidence_object_id fails 422 VW_EVIDENCE_REQUIRED
    const wtNoEvidence = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieOps, 'x-csrf-token': csrfOps },
      payload: {
        site_id: siteA1Id,
        ticket_number: 'WT-NO-EVIDENCE-100',
        hauler_name: 'Recology SF',
        material_code: 'MIXED_RECYCLING',
        stream: 'recycling',
        raw_weight: 2000,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 MRF',
        destination_verified: true,
        verified_treatment: 'recycling_mrf',
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      },
    });
    expect(wtNoEvidence.statusCode).toBe(422);
    expect(wtNoEvidence.json().error.code).toBe('VW_EVIDENCE_REQUIRED');

    const wtReceiptForm = buildMultipartPayload({
      siteId: siteA1Id,
      purpose: 'weight_ticket',
      filename: 'wt100_receipt.pdf',
      mimeType: 'application/pdf',
      fileBytes: makeMinimalPdf(['Pier 96 MRF Receiving Receipt', 'Ticket WT-100', 'Net: 2000 kg']),
    });
    const wtReceiptUp = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cookieOps,
        'x-csrf-token': csrfOps,
        'idempotency-key': 'idem-wt100-receipt',
        'content-type': wtReceiptForm.contentType,
      },
      payload: wtReceiptForm.body,
    });
    expect(wtReceiptUp.statusCode).toBe(201);
    const wtReceiptObjId = wtReceiptUp.json().object_id as string;

    const wt = await built.app.inject({
      method: 'POST',
      url: '/api/v1/weight-tickets',
      headers: { cookie: cookieOps, 'x-csrf-token': csrfOps },
      payload: {
        site_id: siteA1Id,
        ticket_number: 'WT-100',
        hauler_name: 'Recology SF',
        material_code: 'MIXED_RECYCLING',
        stream: 'recycling',
        raw_weight: 2000,
        raw_unit: 'kg',
        destination_facility: 'Pier 96 MRF',
        destination_verified: true,
        destination_evidence_object_id: wtReceiptObjId,
        destination_verified_ref: 'RCPT-100',
        verified_treatment: 'recycling_mrf',
        allocation_method: 'measured',
        transfer_date: '2026-10-15',
      },
    });
    expect(wt.statusCode).toBe(201);
    expect(wt.json().normalized_kg).toBe(2000);
    expect(wt.json().destination_verified).toBe(true);
    expect(wt.json().destination_evidence_object_id).toBe(wtReceiptObjId);
    expect(wt.json().requires_destination_evidence_review).toBe(false);

    // Blocked signed official export due to synthetic emission factors
    const blockedReport = await built.app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      headers: { cookie: cookieA, 'x-csrf-token': csrfA },
      payload: {
        site_id: siteA1Id,
        framework: 'SB_253_CAT5',
        period_start: '2026-10-15',
        period_end: '2026-10-31',
        sign_export: true,
      },
    });
    expect(blockedReport.statusCode).toBe(400);
    expect(blockedReport.json().error.code).toBe('VW_VALIDATION_ERROR');

    const rep1 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      headers: { cookie: cookieA, 'x-csrf-token': csrfA },
      payload: {
        site_id: siteA1Id,
        framework: 'SB_253_CAT5',
        period_start: '2026-10-15',
        period_end: '2026-10-31',
        sign_export: false,
      },
    });
    expect(rep1.statusCode).toBe(201);
    expect(rep1.json().sb253_cat5.total_kg_co2e).toBe(60); // 2t * 30 kgCO2e/t
    expect(rep1.json().report.revision_number).toBe(1);

    const dlZip = await built.app.inject({
      method: 'GET',
      url: `/api/v1/reports/${rep1.json().report.id}/export`,
      headers: { cookie: cookieA },
    });
    expect(dlZip.statusCode).toBe(200);
    expect(dlZip.headers['content-type']).toBe('application/zip');
    // ZIP magic bytes PK\x03\x04
    expect(dlZip.rawPayload.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));

    // Unused variable guard
    void computePackageDigest;
    void csrfB;
  });
});
