import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readZipEntries } from '@veriwaste/adapters';
import {
  buildApiApp,
  hashPassword,
  scrubTraceMetadata,
  type BuiltApiApp,
} from '../src/app.js';
import { LoginResponseSchema } from '@veriwaste/contracts';

const APP_DB_URL =
  process.env.DATABASE_URL ||
  'postgres://veriwaste_app:veriwaste_app_dev@127.0.0.1:55432/veriwaste';
const MIGRATOR_DB_URL =
  process.env.MIGRATOR_DATABASE_URL ||
  'postgres://veriwaste_migrator:veriwaste_migrator_dev@127.0.0.1:55432/veriwaste';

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

function makeMinimalJpeg(): Buffer {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0xff, 0xc0, 0x00, 0x05, 0x08, 0x00, 0x01, 0xff, 0xd9,
  ]);
}

function makeMinimalWav(): Buffer {
  const buf = Buffer.alloc(44);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(0, 40);
  return buf;
}

function buildMultipartPayload(params: {
  siteId: string;
  purpose: string;
  filename: string;
  mimeType: string;
  fileBytes: Buffer;
}) {
  const boundary = `----VeriWasteM01M06Boundary${randomUUID().replace(/-/g, '')}`;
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

describe('VeriWaste API M01–M06 Integration Suite', () => {
  let migratorPool: Pool;
  let built: BuiltApiApp;
  let tmpObjectRoot: string;

  const orgId = randomUUID();
  const orgBId = randomUUID();
  const site1Id = randomUUID();
  const site2Id = randomUUID();
  const siteBId = randomUUID();
  const cfoId = randomUUID();
  const adminId = randomUUID();
  const opsId = randomUUID();
  const cfoBId = randomUUID();
  const passwordPlain = 'VeriWaste#M01M06!';

  const base44Origin = 'https://app.base44.example';

  beforeAll(async () => {
    tmpObjectRoot = mkdtempSync(join(tmpdir(), 'vw-api-m01-m06-'));
    migratorPool = new Pool({ connectionString: MIGRATOR_DB_URL });

    const pwHash = hashPassword(passwordPlain);
    await migratorPool.query('BEGIN');
    try {
      await migratorPool.query(
        `INSERT INTO organizations (id, slug, name, currency, timezone, outbound_policy, is_synthetic)
         VALUES
           ($1, $2, 'M01-M06 Org A', 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox","manual_export"],"allowed_recipient_domains":[],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true),
           ($3, $4, 'M01-M06 Org B', 'USD', 'America/Los_Angeles', '{"allowed_channels":["local_mailbox"],"allowed_recipient_domains":[],"require_cfo_approval":true,"voice_enabled":false,"recording_blocked":true}'::jsonb, true)`,
        [orgId, `m01-org-a-${orgId.slice(0, 8)}`, orgBId, `m01-org-b-${orgBId.slice(0, 8)}`]
      );

      await migratorPool.query(
        `INSERT INTO sites (id, org_id, vendor_account_number, vendor_name, name, address_line1, city, state, postal_code, customer_class, has_compactor, bins_config, effective_from, timezone)
         VALUES
           ($1, $2, 'ACCT-M1', 'Recology SF', 'M01 Site 1', '100 Howard St', 'San Francisco', 'CA', '94105', 'commercial', false, '[{"bin_id":"BIN-C1","stream":"compost","bin_count":2,"bin_capacity_cy":2,"pickups_per_week":3,"has_compactor":false,"location_type":"exterior"}]'::jsonb, '2026-01-01', 'America/Los_Angeles'),
           ($3, $2, 'ACCT-M2', 'Recology SF', 'M01 Site 2', '102 Howard St', 'San Francisco', 'CA', '94105', 'commercial', false, '[]'::jsonb, '2026-01-01', 'America/Los_Angeles'),
           ($4, $5, 'ACCT-B1', 'Recology SF', 'Org B Site', '200 Market St', 'San Francisco', 'CA', '94105', 'commercial', false, '[]'::jsonb, '2026-01-01', 'America/Los_Angeles')`,
        [site1Id, orgId, site2Id, siteBId, orgBId]
      );

      await migratorPool.query(
        `INSERT INTO users (id, email, password_hash, display_name)
         VALUES
           ($1, $2, $3, 'CFO M01'),
           ($4, $5, $3, 'Admin M01'),
           ($6, $7, $3, 'Ops M01'),
           ($8, $9, $3, 'CFO Org B')`,
        [
          cfoId,
          `cfo.${orgId.slice(0, 8)}@veriwaste.local`,
          pwHash,
          adminId,
          `admin.${orgId.slice(0, 8)}@veriwaste.local`,
          opsId,
          `ops.${orgId.slice(0, 8)}@veriwaste.local`,
          cfoBId,
          `cfob.${orgBId.slice(0, 8)}@veriwaste.local`,
        ]
      );

      await migratorPool.query(
        `INSERT INTO memberships (org_id, user_id, role, status)
         VALUES
           ($1, $2, 'client_cfo', 'active'),
           ($1, $3, 'admin_smartwaste', 'active'),
           ($1, $4, 'site_ops', 'active'),
           ($5, $6, 'client_cfo', 'active')`,
        [orgId, cfoId, adminId, opsId, orgBId, cfoBId]
      );

      // Ops only has access to site1Id
      await migratorPool.query(
        `INSERT INTO site_grants (org_id, user_id, site_id, scope)
         VALUES ($1, $2, $3, 'read_write')`,
        [orgId, opsId, site1Id]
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
      canonicalRunProfile: 'synthetic_local',
      rawRunProfile: 'synthetic_local',
      replayMode: false,
      dispatchEnabled: true,
      base44AppOrigins: [base44Origin],
      clockSkewWarningMs: 120_000,
    });
  });

  afterAll(async () => {
    if (built) await built.app.close();
    await migratorPool.query(`DELETE FROM corrective_actions WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM rsco_measured_samples WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM deposit_bond_payments WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM deposit_bond_claims WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM evidence_links WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM weight_ticket_revisions WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM weight_tickets WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM field_observations WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM capture_artifacts WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM capture_events WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM field_capture_sessions WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM dispute_credit_allocations WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM report_exports WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM bin_photo_evidence WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM audit_revalidations WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM invoice_revisions WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM invoice_audits WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM contract_rules WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM contract_reviews WHERE org_id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM organizations WHERE id IN ($1, $2)`, [orgId, orgBId]);
    await migratorPool.query(`DELETE FROM users WHERE id IN ($1, $2, $3, $4)`, [
      cfoId,
      adminId,
      opsId,
      cfoBId,
    ]);
    await migratorPool.end();
    rmSync(tmpObjectRoot, { recursive: true, force: true });
  });

  async function loginAs(email: string, extraHeaders?: Record<string, string>) {
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: extraHeaders,
      payload: { email, password: passwordPlain },
    });
    expect(res.statusCode).toBe(200);
    return {
      res,
      cookie: extractSessionCookie(res.headers['set-cookie']),
      csrf: res.json().csrf_token as string,
      bridgeToken: res.json().bridge_token as string | undefined,
    };
  }

  it('surfaces canonical + legacy RunProfile on /health/ready', async () => {
    const ready = await built.app.inject({ method: 'GET', url: '/health/ready' });
    expect([200, 503]).toContain(ready.statusCode);
    const body = ready.json();
    expect(body.run_profile).toBe('synthetic_local');
    expect(body.canonical_run_profile).toBe('synthetic_local');
    expect(body.apify_status).toBe('disabled');
  });

  it('enforces expiring upload grants, SHA-256/size integrity, and idempotency conflicts (INT-15)', async () => {
    const ops = await loginAs(`ops.${orgId.slice(0, 8)}@veriwaste.local`);
    const wavBytes = makeMinimalWav();
    const wavSha = createHash('sha256').update(wavBytes).digest('hex');

    // 1. Create upload grant for field_audio
    const grantRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads/grants',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        purpose: 'field_audio',
        filename: 'scale_voice.wav',
        mime_type: 'audio/wav',
        expected_byte_size: wavBytes.length,
        expected_sha256: wavSha,
        duration_ms: 4200,
      },
    });
    expect(grantRes.statusCode).toBe(201);
    const grant = grantRes.json();
    expect(grant.object_status).toBe('staging');

    // 2. Expired upload token -> 410 VW_UPLOAD_TOKEN_EXPIRED
    const expiredGrant = built.objectStore.createSignedUploadGrant({
      orgId,
      siteId: site1Id,
      userId: opsId,
      purpose: 'scale_photo',
      filename: 'scale.jpg',
      mimeType: 'image/jpeg',
      expectedByteSize: makeMinimalJpeg().length,
      expectedSha256: createHash('sha256').update(makeMinimalJpeg()).digest('hex'),
      ttlSeconds: 10,
      secret: built.config.downloadTokenSecret,
      nowEpochSeconds: Math.floor(Date.now() / 1000) - 60,
    });
    const expiredPut = await built.app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/staged/${expiredGrant.token}`,
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'content-type': 'image/jpeg',
      },
      payload: makeMinimalJpeg(),
    });
    expect(expiredPut.statusCode).toBe(410);
    expect(expiredPut.json().error.code).toBe('VW_UPLOAD_TOKEN_EXPIRED');

    // 3. Partial / truncated stream -> 400 VW_UPLOAD_INTEGRITY_ERROR, zero visible available object
    const truncatedPut = await built.app.inject({
      method: 'PUT',
      url: grant.upload_url,
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'content-type': 'audio/wav',
      },
      payload: wavBytes.subarray(0, wavBytes.length - 4),
    });
    expect(truncatedPut.statusCode).toBe(400);
    expect(truncatedPut.json().error.code).toBe('VW_UPLOAD_INTEGRITY_ERROR');

    const dlCheck = await built.app.inject({
      method: 'GET',
      url: `/api/v1/objects/${grant.object_id}/download`,
      headers: { cookie: ops.cookie },
    });
    expect(dlCheck.statusCode).toBe(404);

    // 4. Valid staged upload -> 201 object_status = available
    const validPut = await built.app.inject({
      method: 'PUT',
      url: grant.upload_url,
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'staged-wav-1',
        'content-type': 'audio/wav',
      },
      payload: wavBytes,
    });
    expect(validPut.statusCode).toBe(201);
    expect(validPut.json().object_status).toBe('available');
    expect(validPut.json().sha256).toBe(wavSha);

    // 4b. Idempotent replay of staged upload must preserve live file on disk (P1-4)
    const replayPut = await built.app.inject({
      method: 'PUT',
      url: grant.upload_url,
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'staged-wav-1',
        'content-type': 'audio/wav',
      },
      payload: wavBytes,
    });
    expect(replayPut.statusCode).toBe(201);
    expect(replayPut.json().object_id).toBe(grant.object_id);
    const dlAfterReplay = await built.app.inject({
      method: 'GET',
      url: `/api/v1/objects/${grant.object_id}/download`,
      headers: { cookie: ops.cookie },
    });
    expect(dlAfterReplay.statusCode).toBe(200);
    expect(dlAfterReplay.rawPayload.equals(wavBytes)).toBe(true);

    // 4c. Direct multipart upload with file part BEFORE site_id/purpose fields (F5) + replay survival (P1-4)
    const boundary = '----vwFileFirstBoundary987';
    const fileFirstBody = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ordered.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
      ),
      makeMinimalJpeg(),
      Buffer.from(
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="site_id"\r\n\r\n${site1Id}`
      ),
      Buffer.from(
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nscale_photo\r\n--${boundary}--\r\n`
      ),
    ]);
    const fileFirstUp = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'file-first-1',
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: fileFirstBody,
    });
    expect(fileFirstUp.statusCode).toBe(201);
    const fileFirstObjId = fileFirstUp.json().object_id as string;
    const fileFirstReplay = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'file-first-1',
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: fileFirstBody,
    });
    expect(fileFirstReplay.statusCode).toBe(201);
    expect(fileFirstReplay.json().object_id).toBe(fileFirstObjId);
    const dlFileFirst = await built.app.inject({
      method: 'GET',
      url: `/api/v1/objects/${fileFirstObjId}/download`,
      headers: { cookie: ops.cookie },
    });
    expect(dlFileFirst.statusCode).toBe(200);
    expect(dlFileFirst.rawPayload.equals(makeMinimalJpeg())).toBe(true);

    // 5. Conflicting Idempotency-Key reuse with another valid staged grant -> 409 VW_IDEMPOTENCY_CONFLICT
    const jpgBytes = makeMinimalJpeg();
    const jpgSha = createHash('sha256').update(jpgBytes).digest('hex');
    const grant2Res = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads/grants',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        purpose: 'scale_photo',
        filename: 'scale.jpg',
        mime_type: 'image/jpeg',
        expected_byte_size: jpgBytes.length,
        expected_sha256: jpgSha,
      },
    });
    expect(grant2Res.statusCode).toBe(201);
    const conflictPut = await built.app.inject({
      method: 'PUT',
      url: grant2Res.json().upload_url,
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'staged-wav-1',
        'content-type': 'image/jpeg',
      },
      payload: jpgBytes,
    });
    expect(conflictPut.statusCode).toBe(409);
    expect(conflictPut.json().error.code).toBe('VW_IDEMPOTENCY_CONFLICT');
  });

  it('enforces contract reviews, overlap check, purpose guard on /audits, in-flight pinning, revalidation & credit voucher idempotency', async () => {
    const cfo = await loginAs(`cfo.${orgId.slice(0, 8)}@veriwaste.local`);
    const ops = await loginAs(`ops.${orgId.slice(0, 8)}@veriwaste.local`);

    // Upload contract_pdf & invoice_pdf
    const contractPdf = makeMinimalPdf([
      'Master Waste Hauling Agreement',
      'Fixed monthly base charge: $100.00 per month',
      'Diversion discount up to 50% when diversion >= 75%',
    ]);
    const contractForm = buildMultipartPayload({
      siteId: site1Id,
      purpose: 'contract_pdf',
      filename: 'contract_m1.pdf',
      mimeType: 'application/pdf',
      fileBytes: contractPdf,
    });
    const upContract = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cfo.cookie,
        'x-csrf-token': cfo.csrf,
        'idempotency-key': 'up-contract-1',
        'content-type': contractForm.contentType,
      },
      payload: contractForm.body,
    });
    expect(upContract.statusCode).toBe(201);
    const contractObjId = upContract.json().object_id as string;

    const invoicePdf = makeMinimalPdf([
      'Vendor: Recology SF',
      'Account: ACCT-M1',
      'Invoice #: INV-M01-1',
      'Line 1 | 2026-10-15 | recycling | Volumetric | billed=$700.00',
    ]);
    const invoiceForm = buildMultipartPayload({
      siteId: site1Id,
      purpose: 'invoice_pdf',
      filename: 'invoice_m1.pdf',
      mimeType: 'application/pdf',
      fileBytes: invoicePdf,
    });
    const upInvoice = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: cfo.cookie,
        'x-csrf-token': cfo.csrf,
        'idempotency-key': 'up-invoice-1',
        'content-type': invoiceForm.contentType,
      },
      payload: invoiceForm.body,
    });
    expect(upInvoice.statusCode).toBe(201);
    const invoiceObjId = upInvoice.json().object_id as string;

    // DEF-05 / FIN-06: POST /api/v1/audits MUST reject contract_pdf
    const badAudit = await built.app.inject({
      method: 'POST',
      url: '/api/v1/audits',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: { object_id: contractObjId, site_id: site1Id },
    });
    expect(badAudit.statusCode).toBe(400);
    expect(badAudit.json().error.code).toBe('VW_VALIDATION_ERROR');
    expect(badAudit.json().error.details?.reason_code).toBe('INVALID_OBJECT_PURPOSE_FOR_AUDIT');

    // site_ops cannot create contract reviews
    const opsReview = await built.app.inject({
      method: 'POST',
      url: '/api/v1/contracts/reviews',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        object_id: contractObjId,
        site_id: site1Id,
        vendor_name: 'Recology SF',
        vendor_account_number: 'ACCT-M1',
        contract_code: 'CONT-M1',
        effective_from: '2026-01-01',
      },
    });
    expect(opsReview.statusCode).toBe(403);

    // Create draft review (auto-extracts clause proposals citing page_number & snippet)
    const createRev = await built.app.inject({
      method: 'POST',
      url: '/api/v1/contracts/reviews',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        object_id: contractObjId,
        site_id: site1Id,
        vendor_name: 'Recology SF',
        vendor_account_number: 'ACCT-M1',
        contract_code: 'CONT-M1',
        precedence_tier: 10,
        effective_from: '2026-01-01',
        effective_to: '2026-12-31',
      },
    });
    expect(createRev.statusCode).toBe(201);
    const rev = createRev.json();
    expect(rev.status).toBe('draft');
    expect(rev.proposed_clauses.length).toBeGreaterThan(0);
    expect(rev.proposed_clauses[0].page_number).toBe(1);
    expect(rev.proposed_clauses[0].snippet).toBeTruthy();

    // Stale expected_version -> 409 VW_VERSION_CONFLICT
    const stalePatch = await built.app.inject({
      method: 'PATCH',
      url: `/api/v1/contracts/reviews/${rev.id}`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        expected_version: 99,
        proposed_clauses: rev.proposed_clauses,
      },
    });
    expect(stalePatch.statusCode).toBe(409);

    // Valid clause edit
    const patchRev = await built.app.inject({
      method: 'PATCH',
      url: `/api/v1/contracts/reviews/${rev.id}`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        expected_version: 1,
        proposed_clauses: [
          {
            rule_id: 'R-FIXED-M1',
            rule_type: 'fixed_fee',
            page_number: 1,
            clause_text: 'Fixed monthly base charge $100.00',
            snippet: 'Fixed monthly base charge $100.00',
            typed_rule: { unit_rate_minor: 10000 },
            unit: 'USD/month',
            priority: 100,
            citation: 'Page 1, Clause 1',
          },
        ],
        reviewer_notes: 'Verified fixed monthly charge',
      },
    });
    expect(patchRev.statusCode).toBe(200);
    expect(patchRev.json().expected_version).toBe(2);

    // Publish review
    const pubRev = await built.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/reviews/${rev.id}/publish`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: { expected_version: 2 },
    });
    expect(pubRev.statusCode).toBe(200);
    const pubBody = pubRev.json();
    expect(pubBody.published_rule_ids.length).toBe(1);
    expect(pubBody.publication_event_id).toBeTruthy();
    expect(pubBody.publication_digest).toMatch(/^[a-f0-9]{64}$/);
    const publishedRuleId = pubBody.published_rule_ids[0] as string;

    // Overlapping review publish -> 409
    const overlapRev = await built.app.inject({
      method: 'POST',
      url: '/api/v1/contracts/reviews',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        object_id: contractObjId,
        site_id: site1Id,
        vendor_name: 'Recology SF',
        vendor_account_number: 'ACCT-M1',
        contract_code: 'CONT-M1-DUP',
        precedence_tier: 10,
        effective_from: '2026-06-01',
        effective_to: '2026-12-31',
        proposed_clauses: [
          {
            rule_id: 'R-FIXED-OVERLAP',
            rule_type: 'fixed_fee',
            page_number: 1,
            clause_text: 'Overlapping fixed fee',
            typed_rule: { unit_rate_minor: 12000 },
            unit: 'USD/month',
            priority: 100,
            citation: 'Page 1',
          },
        ],
      },
    });
    expect(overlapRev.statusCode).toBe(201);
    const overlapPub = await built.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/reviews/${overlapRev.json().id}/publish`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: { expected_version: 1 },
    });
    expect(overlapPub.statusCode).toBe(409);

    // INT-05: POST /api/v1/audits pins contract_rule_ids & tariff_snapshot_ids onto jobs.payload
    const auditRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/audits',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: { object_id: invoiceObjId, site_id: site1Id },
    });
    expect(auditRes.statusCode).toBe(202);
    const auditId = auditRes.json().audit_id as string;
    const jobId = auditRes.json().job_id as string;

    const jobRow = await migratorPool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM jobs WHERE id = $1`,
      [jobId]
    );
    expect(jobRow.rows[0]!.payload.contract_rule_ids).toContain(publishedRuleId);
    expect(Array.isArray(jobRow.rows[0]!.payload.tariff_snapshot_ids)).toBe(true);

    // Retire rule -> superseded, row preserved
    const retireRes = await built.app.inject({
      method: 'POST',
      url: `/api/v1/contracts/rules/${publishedRuleId}/retire`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: { reason: 'Replaced by new amendment' },
    });
    expect(retireRes.statusCode).toBe(200);
    expect(retireRes.json().status).toBe('superseded');

    // FIN-18: Historical revalidation (1 sent audit lacking rule_source_type, 1 pre-dispatch audit)
    const sentAuditId = randomUUID();
    const sentRevId = randomUUID();
    const sentLineId = randomUUID();
    const sentDisputeId = randomUUID();

    await migratorPool.query(
      `UPDATE invoice_audits SET status = 'ready', billing_period_start = '2026-10-01', billing_period_end = '2026-10-31' WHERE id = $1`,
      [auditId]
    );
    const preRevRes = await migratorPool.query<{ id: string }>(
      `SELECT id FROM invoice_revisions WHERE audit_id = $1 LIMIT 1`,
      [auditId]
    );
    await migratorPool.query(
      `INSERT INTO invoice_lines (id, org_id, audit_id, revision_id, line_number, description, billed_minor, expected_minor, delta_minor)
       VALUES ($1, $2, $3, $4, 1, 'Legacy pre-dispatch line', 10000, 5000, 5000)`,
      [randomUUID(), orgId, auditId, preRevRes.rows[0]!.id]
    );

    await migratorPool.query(
      `INSERT INTO invoice_audits (id, org_id, site_id, latest_revision, status, active_run_id, billing_period_start, billing_period_end, total_billed_minor, total_expected_minor, total_delta_minor)
       VALUES ($1, $2, $3, 1, 'disputed', $4, '2026-09-01', '2026-09-30', 20000, 10000, 10000)`,
      [sentAuditId, orgId, site1Id, randomUUID()]
    );
    await migratorPool.query(
      `INSERT INTO invoice_revisions (id, org_id, audit_id, revision_number, object_id, object_sha256)
       VALUES ($1, $2, $3, 1, $4, 'abcd')`,
      [sentRevId, orgId, sentAuditId, invoiceObjId]
    );
    await migratorPool.query(
      `INSERT INTO invoice_lines (id, org_id, audit_id, revision_id, line_number, description, billed_minor, expected_minor, delta_minor)
       VALUES ($1, $2, $3, $4, 1, 'Sent line lacking rule_source_type', 20000, 10000, 10000)`,
      [sentLineId, orgId, sentAuditId, sentRevId]
    );
    await migratorPool.query(
      `INSERT INTO dispute_actions (id, org_id, site_id, audit_id, revision_number, status, package_payload, package_digest, recipient_channel, expected_version, claimed_minor)
       VALUES ($1, $2, $3, $4, 1, 'sent', '{}'::jsonb, $5, 'local_mailbox', 1, 10000)`,
      [sentDisputeId, orgId, site1Id, sentAuditId, 'a'.repeat(64)]
    );

    const revalRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/audits/revalidate-historical',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: { audit_ids: [auditId, sentAuditId] },
    });
    expect(revalRes.statusCode).toBe(200);
    const revalBody = revalRes.json();
    expect(revalBody.preserved_sent_count).toBe(1);
    expect(revalBody.enqueued_job_ids.length).toBe(1);
    const sentReval = revalBody.revalidations.find(
      (r: { audit_id: string }) => r.audit_id === sentAuditId
    );
    expect(sentReval.revalidation_status).toBe('preserved_sent_immutable_lacks_source');
    expect(sentReval.lacks_source_provenance).toBe(true);

    // FIN-16: Credit voucher idempotency & surplus routing
    const cred1 = await built.app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${sentDisputeId}/credits`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        proof_ref: 'VOUCHER-1',
        credit_voucher_key: 'vk-001',
        amount_minor: 4000,
        allocations: [{ line_id: sentLineId, amount_minor: 4000 }],
      },
    });
    expect(cred1.statusCode).toBe(200);
    expect(cred1.json().credited_minor).toBe(4000);

    // Replay same credit_voucher_key + same amount -> idempotent, no double counting
    const credReplay = await built.app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${sentDisputeId}/credits`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        proof_ref: 'VOUCHER-1',
        credit_voucher_key: 'vk-001',
        amount_minor: 4000,
        allocations: [{ line_id: sentLineId, amount_minor: 4000 }],
      },
    });
    expect(credReplay.statusCode).toBe(200);
    expect(credReplay.json().credited_minor).toBe(4000);

    // Replay same credit_voucher_key with DIFFERENT amount -> 409 VW_IDEMPOTENCY_CONFLICT
    const credConflict = await built.app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${sentDisputeId}/credits`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        proof_ref: 'VOUCHER-1',
        credit_voucher_key: 'vk-001',
        amount_minor: 5000,
        allocations: [{ line_id: sentLineId, amount_minor: 5000 }],
      },
    });
    expect(credConflict.statusCode).toBe(409);
    expect(credConflict.json().error.code).toBe('VW_IDEMPOTENCY_CONFLICT');
  });

  it('supports FieldScan sessions, ordered events with gap & clock-skew detection, optimistic confirm concurrency (CAM-21), and destination verification (ZW-05)', async () => {
    const ops = await loginAs(`ops.${orgId.slice(0, 8)}@veriwaste.local`);
    const jpgBytes = makeMinimalJpeg();
    const jpgSha = createHash('sha256').update(jpgBytes).digest('hex');

    // Upload scale photo via grant
    const grantRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads/grants',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        purpose: 'scale_photo',
        filename: 'scale_260lb.jpg',
        mime_type: 'image/jpeg',
        expected_byte_size: jpgBytes.length,
        expected_sha256: jpgSha,
      },
    });
    expect(grantRes.statusCode).toBe(201);
    const putRes = await built.app.inject({
      method: 'PUT',
      url: grantRes.json().upload_url,
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'content-type': 'image/jpeg',
      },
      payload: jpgBytes,
    });
    expect(putRes.statusCode).toBe(201);
    const scaleObjId = putRes.json().object_id as string;

    // QR mismatch rejected
    const badQr = await built.app.inject({
      method: 'POST',
      url: '/api/v1/field-sessions',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        client_session_key: 'sess-bad-qr',
        device_started_at: new Date().toISOString(),
        qr_payload: `${site2Id}:BIN-1`,
      },
    });
    expect(badQr.statusCode).toBe(400);

    // Create session (idempotent)
    const sess1 = await built.app.inject({
      method: 'POST',
      url: '/api/v1/field-sessions',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        bin_id: 'BIN-C1',
        client_session_key: 'sess-key-001',
        device_started_at: new Date().toISOString(),
        qr_payload: `${site1Id}:BIN-C1`,
      },
    });
    expect(sess1.statusCode).toBe(201);
    const fieldSessionId = sess1.json().id as string;

    const sessReplay = await built.app.inject({
      method: 'POST',
      url: '/api/v1/field-sessions',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        bin_id: 'BIN-C1',
        client_session_key: 'sess-key-001',
        device_started_at: new Date().toISOString(),
      },
    });
    expect(sessReplay.statusCode).toBe(200);
    expect(sessReplay.json().id).toBe(fieldSessionId);

    // Ingest seq=1 (session_started) and seq=3 (scale photo with clock skew > 120s -> gap seq=2 detected)
    const ev1 = await built.app.inject({
      method: 'POST',
      url: `/api/v1/field-sessions/${fieldSessionId}/events`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        seq: 1,
        idempotency_key: 'ev-1',
        device_timestamp_utc: new Date().toISOString(),
        monotonic_offset_ms: 0,
        source_mode: 'camera_auto',
        event_type: 'session_started',
        payload: {},
      },
    });
    expect(ev1.statusCode).toBe(201);
    expect(ev1.json().missing_seqs).toEqual([]);

    const skewedDeviceTime = new Date(Date.now() + 600_000).toISOString();
    const ev3 = await built.app.inject({
      method: 'POST',
      url: `/api/v1/field-sessions/${fieldSessionId}/events`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        seq: 3,
        idempotency_key: 'ev-3',
        device_timestamp_utc: skewedDeviceTime,
        monotonic_offset_ms: 1500,
        source_mode: 'camera_auto',
        event_type: 'frame_captured',
        payload: {
          ocr_text: 'NET 260 lb',
          ticket_number: 'FS-WT-260',
          hauler_name: 'Recology SF',
          material_code: 'MIXED_RECYCLING',
          stream: 'recycling',
        },
        artifact: {
          stored_object_id: scaleObjId,
          artifact_kind: 'scale_display',
          source_origin: 'camera',
          sha256: jpgSha,
          mime_type: 'image/jpeg',
          byte_size: jpgBytes.length,
        },
      },
    });
    expect(ev3.statusCode).toBe(201);
    expect(ev3.json().missing_seqs).toEqual([2]);
    expect(ev3.json().event.clock_skew_warning).toBe(true);
    expect(ev3.json().queued_job_id).toBeTruthy();
    const obsId = ev3.json().observation.id as string;
    expect(ev3.json().observation.normalized_value).toBe('117.9340162');

    // GET session detail (site_ops sees observations & gaps, can_view_financials: false)
    const detailRes = await built.app.inject({
      method: 'GET',
      url: `/api/v1/field-sessions/${fieldSessionId}`,
      headers: { cookie: ops.cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().missing_seqs).toEqual([2]);
    expect(detailRes.json().capabilities.can_view_financials).toBe(false);

    // Finalize preserves pending observation & gaps
    const finRes = await built.app.inject({
      method: 'POST',
      url: `/api/v1/field-sessions/${fieldSessionId}/finalize`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {},
    });
    expect(finRes.statusCode).toBe(200);
    expect(finRes.json().session.status).toBe('finalized');
    expect(finRes.json().pending_observation_count).toBe(1);
    expect(finRes.json().missing_seqs).toEqual([2]);

    // CAM-21: Concurrent observation confirmation race -> 1 succeeds (200), 1 gets 409 VW_VERSION_CONFLICT
    const [conf1, conf2] = await Promise.all([
      built.app.inject({
        method: 'POST',
        url: `/api/v1/field-observations/${obsId}/confirm`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          expected_version: 1,
          action: 'confirm',
          confirmed_payload: {
            ticket_number: 'FS-WT-260',
            hauler_name: 'Recology SF',
            material_code: 'MIXED_RECYCLING',
            stream: 'recycling',
            declared_destination: 'Pier 96 MRF',
            transfer_date: '2026-10-15',
          },
        },
      }),
      built.app.inject({
        method: 'POST',
        url: `/api/v1/field-observations/${obsId}/confirm`,
        headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
        payload: {
          expected_version: 1,
          action: 'correct',
          confirmed_value: '265',
          confirmed_unit: 'lb',
          correction_reason: 'Race correction',
        },
      }),
    ]);
    const confStatuses = [conf1.statusCode, conf2.statusCode].sort();
    expect(confStatuses).toEqual([200, 409]);

    const winner = conf1.statusCode === 200 ? conf1.json() : conf2.json();
    expect(winner.published_entity_type).toBe('weight_tickets');
    const publishedTicketId = winner.published_entity_id as string;

    // ZW-05: Verify destination requires destination_evidence_object_id (422 if missing)
    const verDestMissing = await built.app.inject({
      method: 'POST',
      url: `/api/v1/weight-tickets/${publishedTicketId}/verify-destination`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        verified_destination: 'Pier 96 MRF Official',
        verified_treatment: 'recycling_mrf',
        destination_verified_ref: 'RCPT-96-001',
      },
    });
    expect(verDestMissing.statusCode).toBe(422);
    expect(verDestMissing.json().error.code).toBe('VW_EVIDENCE_REQUIRED');

    const receiptForm = buildMultipartPayload({
      siteId: site1Id,
      purpose: 'weight_ticket',
      filename: 'mrf_receipt_96.pdf',
      mimeType: 'application/pdf',
      fileBytes: makeMinimalPdf(['Pier 96 MRF Receipt RCPT-96-001']),
    });
    const receiptUp = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'zw05-receipt-up-1',
        'content-type': receiptForm.contentType,
      },
      payload: receiptForm.body,
    });
    expect(receiptUp.statusCode).toBe(201);
    const receiptObjId = receiptUp.json().object_id as string;

    // ZW-05: Verify destination with valid evidence object -> creates weight_ticket_revisions rev 2
    const verDest = await built.app.inject({
      method: 'POST',
      url: `/api/v1/weight-tickets/${publishedTicketId}/verify-destination`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        verified_destination: 'Pier 96 MRF Official',
        verified_treatment: 'recycling_mrf',
        destination_evidence_object_id: receiptObjId,
        destination_verified_ref: 'RCPT-96-001',
      },
    });
    expect(verDest.statusCode).toBe(200);
    expect(verDest.json().destination_verified).toBe(true);
    expect(verDest.json().verified_treatment).toBe('recycling_mrf');
    expect(verDest.json().destination_evidence_object_id).toBe(receiptObjId);
    expect(verDest.json().requires_destination_evidence_review).toBe(false);
    expect(verDest.json().revision_number).toBe(2);
  });

  it('implements RSCO null pct on photo-only, measured samples, corrective close, ESG framework branching & deposit claims', async () => {
    const ops = await loginAs(`ops.${orgId.slice(0, 8)}@veriwaste.local`);
    const cfo = await loginAs(`cfo.${orgId.slice(0, 8)}@veriwaste.local`);

    // Upload bin_photo with prohibited material label
    const jpgForm = buildMultipartPayload({
      siteId: site1Id,
      purpose: 'bin_photo',
      filename: 'compost_glass.jpg',
      mimeType: 'image/jpeg',
      fileBytes: makeMinimalJpeg(),
    });
    const upPhoto = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'rsco-photo-1',
        'content-type': jpgForm.contentType,
      },
      payload: jpgForm.body,
    });
    expect(upPhoto.statusCode).toBe(201);
    const photoObjId = upPhoto.json().object_id as string;

    const evRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/evidence',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        bin_id: 'BIN-C1',
        stream: 'compost',
        phase: 'pre_pickup',
        captured_at_utc: '2026-10-16T18:00:00Z',
        object_id: photoObjId,
        proposed_labels: [{ material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited' }],
      },
    });
    expect(evRes.statusCode).toBe(201);
    const evId = evRes.json().id as string;

    // DEF-03 / ZW-08: Photo-only prohibited label MUST return observed_contamination_pct: null
    const rsco1 = await built.app.inject({
      method: 'GET',
      url: `/api/v1/rsco/${site1Id}`,
      headers: { cookie: ops.cookie },
    });
    expect(rsco1.statusCode).toBe(200);
    const compostCheck1 = rsco1.json().assessment.contamination_checks.find(
      (c: { stream: string }) => c.stream === 'compost'
    );
    expect(compostCheck1.observed_contamination_pct).toBeNull();
    expect(compostCheck1.measurement_source).toBe('unmeasured_visual_only');

    // Pixel unit rejected on measured sample
    const badSample = await built.app.inject({
      method: 'POST',
      url: `/api/v1/rsco/${site1Id}/samples`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        stream: 'compost',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        sample_method: 'visual_pixel_guess',
        sample_unit: 'px_area',
        measured_numerator: 15,
        measured_denominator: 100,
      },
    });
    expect(badSample.statusCode).toBe(400);

    // ZW-09: Valid measured sample (5 L / 100 L = 5%)
    const goodSample = await built.app.inject({
      method: 'POST',
      url: `/api/v1/rsco/${site1Id}/samples`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        stream: 'compost',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        sample_method: 'volumetric_bucket_sort',
        sample_unit: 'liters',
        measured_numerator: 5,
        measured_denominator: 100,
        audit_level: 'self_assessment',
      },
    });
    expect(goodSample.statusCode).toBe(201);
    expect(goodSample.json().sample.observed_contamination_pct).toBe(5);

    const rsco2 = await built.app.inject({
      method: 'GET',
      url: `/api/v1/rsco/${site1Id}`,
      headers: { cookie: ops.cookie },
    });
    expect(rsco2.statusCode).toBe(200);
    const compostCheck2 = rsco2.json().assessment.contamination_checks.find(
      (c: { stream: string }) => c.stream === 'compost'
    );
    expect(compostCheck2.observed_contamination_pct).toBe(5);
    expect(compostCheck2.measurement_source).toBe('measured_sample');

    // ZW-10: Create and close corrective action with followup_photo_id
    const caCreate = await built.app.inject({
      method: 'POST',
      url: '/api/v1/corrective-actions',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        shift: 'AM',
        stream: 'compost',
        issue_type: 'prohibited_material',
        material_code: 'CONTAM_GLASS_IN_COMPOST',
        assigned_to: 'Dock Lead',
        instruction: 'Remove glass bottles from compost bin',
        due_date: '2026-10-17',
      },
    });
    expect(caCreate.statusCode).toBe(201);
    const caId = caCreate.json().id as string;

    const caClose = await built.app.inject({
      method: 'POST',
      url: `/api/v1/corrective-actions/${caId}/close`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        followup_photo_id: evId,
        closure_notes: 'Glass removed and bin re-sorted',
        verify: true,
      },
    });
    expect(caClose.statusCode).toBe(200);
    expect(caClose.json().status).toBe('verified');
    expect(caClose.json().followup_photo_id).toBe(evId);

    // ZW-13: Report branching on TRUE_V2 (incomplete 1-month series) + ZIP entries
    const repTrue = await built.app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        site_id: site1Id,
        framework: 'TRUE_V2',
        period_start: '2026-01-01',
        period_end: '2026-12-31',
        sign_export: false,
      },
    });
    expect(repTrue.statusCode).toBe(201);
    expect(repTrue.json().framework_evaluation.framework).toBe('TRUE_V2');
    expect(repTrue.json().framework_evaluation.has_twelve_months_records).toBe(false);

    const zipRes = await built.app.inject({
      method: 'GET',
      url: `/api/v1/reports/${repTrue.json().report.id}/export`,
      headers: { cookie: cfo.cookie },
    });
    expect(zipRes.statusCode).toBe(200);
    const entries = readZipEntries(zipRes.rawPayload);
    expect(entries['framework_template.json']).toBeDefined();
    expect(entries['WATERMARK.txt']).toBeDefined();
    expect(entries['facts.csv']).toBeDefined();

    // ZW-15: Deposit / bond claims — server derives readiness from verified tickets (no client spoofing)
    const depUnbacked = await built.app.inject({
      method: 'POST',
      url: '/api/v1/deposits',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        site_id: site1Id,
        claim_code: 'CRV-2025-EMPTY',
        period_start: '2025-01-01',
        period_end: '2025-01-31',
        eligible_mass_kg: 999,
        potential_amount_minor: 50000,
      },
    });
    expect(depUnbacked.statusCode).toBe(201);
    expect(depUnbacked.json().readiness_status).toBe('missing_receipt');
    expect(depUnbacked.json().verified_eligible_mass_kg).toBe(0);
    expect(depUnbacked.json().linked_ticket_ids).toEqual([]);

    const depCreate = await built.app.inject({
      method: 'POST',
      url: '/api/v1/deposits',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        site_id: site1Id,
        claim_code: 'CRV-2026-Q4',
        period_start: '2026-10-01',
        period_end: '2026-12-31',
        eligible_mass_kg: 117.934,
        potential_amount_minor: 50000,
      },
    });
    expect(depCreate.statusCode).toBe(201);
    expect(depCreate.json().readiness_status).toBe('ready_for_claim');
    expect(depCreate.json().linked_ticket_ids.length).toBeGreaterThan(0);
    expect(depCreate.json().verified_eligible_mass_kg).toBeGreaterThan(0);
    const claimId = depCreate.json().id as string;

    const depRec = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        received_amount_minor: 50000,
        payment_proof_object_id: photoObjId,
        payment_proof_ref: 'ACH-CRV-9001',
      },
    });
    expect(depRec.statusCode).toBe(200);
    expect(depRec.json().readiness_status).toBe('recovered');
    expect(depRec.json().idempotent_replay).toBe(false);
    expect(depRec.json().surplus_minor).toBe(0);
    expect(depRec.json().payment.payment_proof_ref).toBe('ACH-CRV-9001');

    // Idempotent replay with same proof ref + amount
    const depRecReplay = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        received_amount_minor: 50000,
        payment_proof_object_id: photoObjId,
        payment_proof_ref: 'ACH-CRV-9001',
      },
    });
    expect(depRecReplay.statusCode).toBe(200);
    expect(depRecReplay.json().idempotent_replay).toBe(true);
    expect(depRecReplay.json().received_amount_minor).toBe(50000);

    // Conflicting amount on same proof ref -> 409 VW_IDEMPOTENCY_CONFLICT
    const depRecConflict = await built.app.inject({
      method: 'POST',
      url: `/api/v1/deposits/${claimId}/reconcile-payment`,
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        received_amount_minor: 45000,
        payment_proof_object_id: photoObjId,
        payment_proof_ref: 'ACH-CRV-9001',
      },
    });
    expect(depRecConflict.statusCode).toBe(409);
    expect(depRecConflict.json().error.code).toBe('VW_IDEMPOTENCY_CONFLICT');
  });

  it('enforces strict BASE44_APP_ORIGIN CORS, SameSite=None cookies, and Bearer bridge auth (B44-03, B44-04) + Tariffs SSRF guard', async () => {
    // 1. OPTIONS preflight with allowlisted BASE44_APP_ORIGIN
    const preflightOk = await built.app.inject({
      method: 'OPTIONS',
      url: '/api/v1/field-sessions',
      headers: {
        origin: base44Origin,
        'access-control-request-method': 'POST',
      },
    });
    expect(preflightOk.statusCode).toBe(204);
    expect(preflightOk.headers['access-control-allow-origin']).toBe(base44Origin);
    expect(preflightOk.headers['access-control-allow-credentials']).toBe('true');
    expect(preflightOk.headers['vary']).toContain('Origin');

    // 2. OPTIONS preflight with non-allowlisted origin -> 403, no ACAO
    const preflightEvil = await built.app.inject({
      method: 'OPTIONS',
      url: '/api/v1/field-sessions',
      headers: {
        origin: 'https://evil.attacker.example',
        'access-control-request-method': 'POST',
      },
    });
    expect(preflightEvil.statusCode).toBe(403);
    expect(preflightEvil.headers['access-control-allow-origin']).toBeUndefined();

    // 3. Cross-origin HTTPS login from BASE44_APP_ORIGIN -> SameSite=None; Secure + bridge_token
    const bridgeLogin = await loginAs(`ops.${orgId.slice(0, 8)}@veriwaste.local`, {
      origin: base44Origin,
      'x-forwarded-proto': 'https',
    });
    const setCookieStr = String(bridgeLogin.res.headers['set-cookie']);
    expect(setCookieStr).toContain('SameSite=None');
    expect(setCookieStr).toContain('Secure');
    expect(bridgeLogin.bridgeToken).toBeTruthy();

    // 4. Bearer bridge mutating request without Origin -> 403 VW_CSRF_INVALID
    const bridgeNoOrigin = await built.app.inject({
      method: 'POST',
      url: '/api/v1/field-sessions',
      headers: {
        authorization: `Bearer ${bridgeLogin.bridgeToken}`,
      },
      payload: {
        site_id: site1Id,
        client_session_key: 'bridge-no-origin',
        device_started_at: new Date().toISOString(),
      },
    });
    expect(bridgeNoOrigin.statusCode).toBe(403);
    expect(bridgeNoOrigin.json().error.code).toBe('VW_CSRF_INVALID');

    // 5. Bearer bridge mutating request WITH allowlisted Origin -> 201
    const bridgeOk = await built.app.inject({
      method: 'POST',
      url: '/api/v1/field-sessions',
      headers: {
        authorization: `Bearer ${bridgeLogin.bridgeToken}`,
        origin: base44Origin,
      },
      payload: {
        site_id: site1Id,
        client_session_key: 'bridge-ok-sess',
        device_started_at: new Date().toISOString(),
      },
    });
    expect(bridgeOk.statusCode).toBe(201);

    // 6. Tariffs SSRF guard (disallowed URL -> 403 VW_FORBIDDEN) + offline sync
    const admin = await loginAs(`admin.${orgId.slice(0, 8)}@veriwaste.local`);
    const badTariffUrl = await built.app.inject({
      method: 'POST',
      url: '/api/v1/tariffs/sync',
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
      payload: { source_url: 'http://169.254.169.254/latest/meta-data/' },
    });
    expect(badTariffUrl.statusCode).toBe(403);

    const syncRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/tariffs/sync',
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
      payload: {},
    });
    expect(syncRes.statusCode).toBe(200);
    expect(['unchanged', 'candidate_created', 'upstream_error_preserved']).toContain(
      syncRes.json().status
    );
  });

  it('enforces Gate 2 security & domain invariants (F3 report_export/deposits RBAC, F4 CA auto-open + provenance, INT-14 scrub, factory/report gates, login schema)', async () => {
    const cfo = await loginAs(`cfo.${orgId.slice(0, 8)}@veriwaste.local`);
    const ops = await loginAs(`ops.${orgId.slice(0, 8)}@veriwaste.local`);
    const admin = await loginAs(`admin.${orgId.slice(0, 8)}@veriwaste.local`);

    // Login response validates cleanly against LoginResponseSchema
    expect(LoginResponseSchema.safeParse(cfo.res.json()).success).toBe(true);

    // INT-14: scrubTraceMetadata strips secrets, auth headers, tokens, and data:*;base64,* strings
    const scrubbed = scrubTraceMetadata({
      safe_key: 'ok',
      auth_header: 'Bearer secret-jwt',
      api_key: 'sk-123456',
      bridge_token: 'vwb_abcdef1234567890',
      audio_base64: 'UklGRg==',
      nested: {
        note: 'Authorization Bearer abc.def.ghi and data:audio/webm;base64,AAAA1234==',
      },
    });
    expect(scrubbed).not.toHaveProperty('auth_header');
    expect(scrubbed).not.toHaveProperty('api_key');
    expect(scrubbed).not.toHaveProperty('bridge_token');
    expect(scrubbed).not.toHaveProperty('audio_base64');
    expect(String((scrubbed.nested as Record<string, unknown>).note)).not.toContain('abc.def.ghi');
    expect(String((scrubbed.nested as Record<string, unknown>).note)).not.toContain('AAAA1234==');

    // F3: site_ops cannot download report_export objects
    const repZipObjId = randomUUID();
    await migratorPool.query(
      `INSERT INTO stored_objects (
         id, org_id, site_id, purpose, filename, mime_type, byte_size, sha256, storage_rel_path, status
       ) VALUES ($1, $2, $3, 'report_export', 'report.zip', 'application/zip', 4, $4, 'exports/report.zip', 'available')`,
      [repZipObjId, orgId, site1Id, createHash('sha256').update('zip!').digest('hex')]
    );
    const opsDlReport = await built.app.inject({
      method: 'GET',
      url: `/api/v1/objects/${repZipObjId}/download`,
      headers: { cookie: ops.cookie },
    });
    expect(opsDlReport.statusCode).toBe(403);
    expect(opsDlReport.json().error.code).toBe('VW_FORBIDDEN');

    // F3: site_ops is blocked from /api/v1/deposits (POST, GET, reconcile)
    const opsDepPost = await built.app.inject({
      method: 'POST',
      url: '/api/v1/deposits',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        claim_code: 'CRV-OPS-BLOCK',
        period_start: '2026-10-01',
        period_end: '2026-12-31',
        eligible_mass_kg: 10,
        potential_amount_minor: 1000,
      },
    });
    expect(opsDepPost.statusCode).toBe(403);

    const opsDepGet = await built.app.inject({
      method: 'GET',
      url: '/api/v1/deposits',
      headers: { cookie: ops.cookie },
    });
    expect(opsDepGet.statusCode).toBe(403);

    // F4: Confirming prohibited-material visual observation auto-opens a linked corrective action (idempotently)
    const sessRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/field-sessions',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        client_session_key: 'ca-auto-open-sess',
        device_started_at: new Date().toISOString(),
      },
    });
    expect(sessRes.statusCode).toBe(201);
    const sessId = sessRes.json().id as string;

    const jpgBytes = makeMinimalJpeg();
    const jpgSha = createHash('sha256').update(jpgBytes).digest('hex');
    const objUp = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'ca-auto-photo-1',
        'content-type': 'multipart/form-data; boundary=----vwCaPhoto1',
      },
      payload: Buffer.concat([
        Buffer.from(
          '------vwCaPhoto1\r\nContent-Disposition: form-data; name="site_id"\r\n\r\n' +
            site1Id +
            '\r\n------vwCaPhoto1\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nfield_frame' +
            '\r\n------vwCaPhoto1\r\nContent-Disposition: form-data; name="file"; filename="contam.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'
        ),
        jpgBytes,
        Buffer.from('\r\n------vwCaPhoto1--\r\n'),
      ]),
    });
    expect(objUp.statusCode).toBe(201);
    const photoObjId = objUp.json().object_id as string;

    const evRes = await built.app.inject({
      method: 'POST',
      url: `/api/v1/field-sessions/${sessId}/events`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        seq: 1,
        idempotency_key: 'ca-ev-1',
        device_timestamp_utc: new Date().toISOString(),
        monotonic_offset_ms: 100,
        source_mode: 'camera_auto',
        event_type: 'frame_captured',
        payload: {
          stream: 'compost',
          bin_id: 'BIN-COMPOST-1',
          total_due_minor: 9900,
          unit_price_minor: 450,
          contract_code: 'CTR-SECRET-99',
          prior_balance_minor: 1200,
          payments_minor: 500,
          vendor_account_number: 'ACCT-998877',
          auth_header: 'Bearer secret-leak',
        },
        artifact: {
          stored_object_id: photoObjId,
          artifact_kind: 'container',
          source_origin: 'camera',
          sha256: jpgSha,
          mime_type: 'image/jpeg',
          byte_size: jpgBytes.length,
        },
      },
    });
    expect(evRes.statusCode).toBe(201);
    const obsId = evRes.json().observation.id as string;

    // site_ops GET /field-sessions/:id scrubs extended financial keys & trace secrets on events + observations
    const opsSessGet = await built.app.inject({
      method: 'GET',
      url: `/api/v1/field-sessions/${sessId}`,
      headers: { cookie: ops.cookie },
    });
    expect(opsSessGet.statusCode).toBe(200);
    const opsSessBody = JSON.stringify(opsSessGet.json());
    for (const leakedKey of [
      'total_due_minor',
      'unit_price_minor',
      'contract_code',
      'prior_balance_minor',
      'payments_minor',
      'vendor_account_number',
      'auth_header',
      'secret-leak',
    ]) {
      expect(opsSessBody).not.toContain(leakedKey);
    }

    const confirmObsRes = await built.app.inject({
      method: 'POST',
      url: `/api/v1/field-observations/${obsId}/confirm`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        expected_version: 1,
        action: 'correct',
        confirmed_payload: {
          stream: 'compost',
          bin_id: 'BIN-COMPOST-1',
          confirmed_labels: [{ code: 'glass_in_compost', category: 'prohibited' }],
        },
        correction_reason: 'Glass bottle visible in compost bin',
      },
    });
    expect(confirmObsRes.statusCode).toBe(200);

    const caRows = await migratorPool.query<{
      id: string;
      source_observation_id: string | null;
      source_evidence_id: string | null;
      material_code: string | null;
    }>(
      `SELECT id, source_observation_id, source_evidence_id, material_code
       FROM corrective_actions
       WHERE org_id = $1 AND source_observation_id = $2`,
      [orgId, obsId]
    );
    expect(caRows.rows.length).toBe(1);
    expect(caRows.rows[0]!.material_code).toBe('glass_in_compost');

    // Explicit POST /api/v1/corrective-actions persists source_observation_id & source_evidence_id
    const manualCaRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/corrective-actions',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        shift: 'PM',
        stream: 'compost',
        issue_type: 'contamination',
        material_code: 'glass_in_compost',
        assigned_to: 'Dock Lead',
        instruction: 'Re-sort compost tote',
        due_date: '2026-12-31',
        source_observation_id: obsId,
      },
    });
    expect(manualCaRes.statusCode).toBe(201);
    expect(manualCaRes.json().source_observation_id).toBe(obsId);

    // Confirming MaterialLabelSchema { material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'contaminant' }
    // via POST /api/v1/evidence/:id/confirm auto-opens corrective_actions with material_code = 'CONTAM_GLASS_IN_COMPOST'
    const uniqueContamJpg = Buffer.concat([
      jpgBytes.subarray(0, jpgBytes.length - 2),
      Buffer.from([0xfe, 0x00, 0x06, 0x63, 0x6f, 0x6e, 0x74, 0xff, 0xd9]),
    ]);
    const uniqueContamUp = await built.app.inject({
      method: 'POST',
      url: '/api/v1/uploads',
      headers: {
        cookie: ops.cookie,
        'x-csrf-token': ops.csrf,
        'idempotency-key': 'ca-unique-contam-ev-1',
        'content-type': 'multipart/form-data; boundary=----vwUniqueContam1',
      },
      payload: Buffer.concat([
        Buffer.from(
          '------vwUniqueContam1\r\nContent-Disposition: form-data; name="site_id"\r\n\r\n' +
            site1Id +
            '\r\n------vwUniqueContam1\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nbin_photo' +
            '\r\n------vwUniqueContam1\r\nContent-Disposition: form-data; name="file"; filename="unique_contam.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'
        ),
        uniqueContamJpg,
        Buffer.from('\r\n------vwUniqueContam1--\r\n'),
      ]),
    });
    expect(uniqueContamUp.statusCode).toBe(201);
    const uniqueContamObjId = uniqueContamUp.json().object_id as string;

    const evCreateRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/evidence',
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        site_id: site1Id,
        bin_id: 'BIN-COMPOST-2',
        stream: 'compost',
        captured_at_utc: new Date().toISOString(),
        phase: 'audit_sample',
        object_id: uniqueContamObjId,
      },
    });
    expect(evCreateRes.statusCode).toBe(201);
    const contamEvId = evCreateRes.json().id as string;
    const evConfirmRes = await built.app.inject({
      method: 'POST',
      url: `/api/v1/evidence/${contamEvId}/confirm`,
      headers: { cookie: ops.cookie, 'x-csrf-token': ops.csrf },
      payload: {
        expected_version: 1,
        quality_status: 'ok',
        fill_band: '50_75',
        confirmed_labels: [
          { material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'contaminant', confidence: 0.94 },
        ],
      },
    });
    expect(evConfirmRes.statusCode).toBe(200);
    const evCaRows = await migratorPool.query<{
      id: string;
      source_evidence_id: string | null;
      material_code: string | null;
    }>(
      `SELECT id, source_evidence_id, material_code
       FROM corrective_actions
       WHERE org_id = $1 AND source_evidence_id = $2`,
      [orgId, contamEvId]
    );
    expect(evCaRows.rows.length).toBe(1);
    expect(evCaRows.rows[0]!.source_evidence_id).toBe(contamEvId);
    expect(evCaRows.rows[0]!.material_code).toBe('CONTAM_GLASS_IN_COMPOST');

    // Synthetic sign_export blocked even with zero synthetic factors in DB if session/runProfile is synthetic
    const synSignRes = await built.app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      headers: { cookie: cfo.cookie, 'x-csrf-token': cfo.csrf },
      payload: {
        site_id: site1Id,
        framework: 'SB_253_CAT5',
        period_start: '2026-10-01',
        period_end: '2026-10-31',
        sign_export: true,
      },
    });
    expect(synSignRes.statusCode).toBe(400);
    expect(synSignRes.json().error.code).toBe('VW_VALIDATION_ERROR');

    // Factory promotion gate refuses to fabricate financial_invariance_passed=true from precision/recall
    const tplName = `gate-test-${orgId.slice(0, 8)}`;
    await migratorPool.query(
      `INSERT INTO factory_template_versions (
         id, template_name, version, status, eval_metrics, changelog
       ) VALUES ($1, $2, '1.0.0', 'canary', $3, '[]'::jsonb)`,
      [
        randomUUID(),
        tplName,
        JSON.stringify({
          precision: 0.99,
          recall: 0.99,
          false_block_rate: 0.01,
          automation_coverage: 0.95,
          avg_cost_usd: 0.02,
          // financial_invariance_passed omitted intentionally!
        }),
      ]
    );
    const badPromote = await built.app.inject({
      method: 'POST',
      url: `/api/v1/factory/templates/${tplName}/1.0.0/promote`,
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
      payload: {
        target_status: 'active',
        reason: 'Attempt promote without financial invariance',
      },
    });
    expect(badPromote.statusCode).toBe(400);
    expect(badPromote.json().error.code).toBe('VW_VALIDATION_ERROR');
    await migratorPool.query(
      `DELETE FROM factory_template_versions WHERE template_name = $1`,
      [tplName]
    );
  });
});
