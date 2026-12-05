import { createHash, randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  getMaxBytesForPurpose,
  LocalObjectStore,
  sanitizeImageDerivative,
  validateMediaDurationMs,
} from '@veriwaste/adapters';
import {
  canCaptureEvidence,
  canEditRsco,
  canExportReports,
  canViewFinancials,
  CreateUploadGrantRequestSchema,
  hasSiteAccess,
  UploadPurposeSchema,
  UuidSchema,
  VeriWasteError,
  type Role,
  type UploadPurpose,
} from '@veriwaste/contracts';
import { assertCsrfIfMutating, requireAuthSession } from '../auth.js';
import type { ApiConfig } from '../config.js';
import { withTenantTx } from '../db.js';

const UPLOAD_GRANT_TTL_SECONDS = 900;

function assertUploadPurposeAllowed(role: Role, purpose: UploadPurpose): void {
  if (
    purpose === 'invoice_pdf' ||
    purpose === 'contract_pdf' ||
    purpose === 'credit_proof'
  ) {
    if (!canViewFinancials(role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${role}" cannot upload ${purpose}`
      );
    }
    return;
  }

  if (purpose === 'weight_ticket') {
    if (!canCaptureEvidence(role) && !canEditRsco(role) && !canViewFinancials(role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${role}" cannot upload ${purpose}`
      );
    }
    return;
  }

  if (!canCaptureEvidence(role)) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      `Role "${role}" cannot capture or upload ${purpose}`
    );
  }
}

function isImagePurpose(purpose: UploadPurpose): boolean {
  return purpose === 'bin_photo' || purpose === 'scale_photo' || purpose === 'field_frame';
}

export function registerUploadRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig,
  objectStore: LocalObjectStore
): void {
  app.post('/api/v1/uploads/grants', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    const body = CreateUploadGrantRequestSchema.parse(request.body);
    if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied for upload grant');
    }
    assertUploadPurposeAllowed(session.role, body.purpose);

    const maxAllowedForPurpose = getMaxBytesForPurpose(body.purpose, config.maxUploadBytes);
    if (body.expected_byte_size > maxAllowedForPurpose) {
      throw new VeriWasteError(
        'VW_PAYLOAD_TOO_LARGE',
        `Declared upload size ${body.expected_byte_size} exceeds limit ${maxAllowedForPurpose} for purpose ${body.purpose}`,
        { max_bytes: maxAllowedForPurpose, declared_bytes: body.expected_byte_size }
      );
    }

    const objectId = randomUUID();
    const grant = objectStore.createSignedUploadGrant({
      orgId: session.org_id,
      siteId: body.site_id,
      userId: session.user_id,
      objectId,
      purpose: body.purpose,
      filename: body.filename,
      mimeType: body.mime_type,
      expectedByteSize: body.expected_byte_size,
      expectedSha256: body.expected_sha256,
      durationMs: body.duration_ms ?? null,
      maxDurationMs: config.maxFieldMediaDurationMs,
      sessionId: body.session_id ?? null,
      ttlSeconds: UPLOAD_GRANT_TTL_SECONDS,
      secret: config.downloadTokenSecret,
    });

    await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const siteCheck = await client.query<{ id: string }>(
          'SELECT id FROM sites WHERE id = $1',
          [body.site_id]
        );
        if (siteCheck.rows.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
        }

        if (body.session_id) {
          const sessCheck = await client.query<{ id: string }>(
            'SELECT id FROM field_capture_sessions WHERE id = $1 AND site_id = $2',
            [body.session_id, body.site_id]
          );
          if (sessCheck.rows.length === 0) {
            throw new VeriWasteError(
              'VW_NOT_FOUND',
              `Field capture session "${body.session_id}" not found for site`
            );
          }
        }

        await client.query(
          `INSERT INTO stored_objects (
             id, org_id, site_id, purpose, filename, mime_type, byte_size,
             sha256, storage_rel_path, status, expected_byte_size, expected_sha256,
             duration_ms, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, 'staging', $9, $10, $11, $12)`,
          [
            objectId,
            session.org_id,
            body.site_id,
            body.purpose,
            body.filename,
            body.mime_type,
            grant.claims.expected_sha256,
            `staging/${objectId}`,
            body.expected_byte_size,
            grant.claims.expected_sha256,
            grant.claims.duration_ms,
            session.user_id,
          ]
        );
      }
    );

    return reply.status(201).send({
      object_id: objectId,
      upload_token: grant.token,
      upload_url: `/api/v1/uploads/staged/${grant.token}`,
      expires_at: grant.expires_at,
      expected_byte_size: body.expected_byte_size,
      expected_sha256: grant.claims.expected_sha256,
      object_status: 'staging' as const,
    });
  });

  const handleStagedUpload = async (request: FastifyRequest, reply: FastifyReply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    const params = request.params as { token?: string };
    const token = params.token?.trim() || '';
    const claims = objectStore.verifySignedUploadGrant(token, config.downloadTokenSecret, {
      orgId: session.org_id,
      userId: session.user_id,
    });

    if (!hasSiteAccess(session.role, session.site_ids, claims.site_id)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied for staged upload');
    }
    assertUploadPurposeAllowed(session.role, claims.purpose);

    const rawIdempotencyKey = request.headers['idempotency-key'];
    const idempotencyKey =
      typeof rawIdempotencyKey === 'string' && rawIdempotencyKey.trim().length > 0
        ? `staged:${rawIdempotencyKey.trim()}`
        : null;

    // Check before ingesting whether this staged grant or idempotency key already committed a live object,
    // so we never overwrite or unlink a live object file on disk during a replay check (P1-4).
    const preState = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const objRes = await client.query<{ status: string }>(
          `SELECT status FROM stored_objects WHERE id = $1`,
          [claims.object_id]
        );
        let hasIdem = false;
        if (idempotencyKey) {
          const idemRes = await client.query<{ id: string }>(
            `SELECT id FROM upload_idempotency WHERE org_id = $1 AND idempotency_key = $2`,
            [session.org_id, idempotencyKey]
          );
          hasIdem = idemRes.rows.length > 0;
        }
        const st = objRes.rows[0]?.status ?? null;
        return {
          notFound: st === null || st === 'deleted',
          alreadyCommitted: hasIdem || (st !== null && st !== 'staging'),
        };
      }
    );

    if (preState.notFound) {
      throw new VeriWasteError('VW_NOT_FOUND', `Staged upload object "${claims.object_id}" not found`);
    }

    const ingestObjectId = preState.alreadyCommitted ? randomUUID() : claims.object_id;

    let ingested: Awaited<ReturnType<LocalObjectStore['ingestStream']>> | null = null;
    const cleanupIngested = () => {
      if (ingested && existsSync(ingested.absolute_path)) {
        try {
          rmSync(ingested.absolute_path, { force: true });
        } catch {
          // ignore
        }
      }
    };

    try {
      let uploadStream: Readable | AsyncIterable<Uint8Array>;
      let filename = claims.filename;
      let claimedMime = claims.mime_type;

      if (request.isMultipart()) {
        let foundFile = false;
        let fileChunks: Buffer[] = [];
        let fileBytes = 0;
        for await (const part of request.parts()) {
          if (part.type === 'file') {
            if (foundFile) {
              throw new VeriWasteError(
                'VW_VALIDATION_ERROR',
                'Only one file may be uploaded per request'
              );
            }
            foundFile = true;
            filename = part.filename || claims.filename;
            claimedMime = part.mimetype || claims.mime_type;
            for await (const chunk of part.file) {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              fileBytes += buf.length;
              if (fileBytes > config.maxUploadBytes) {
                throw new VeriWasteError(
                  'VW_PAYLOAD_TOO_LARGE',
                  `Upload size exceeds maximum ${config.maxUploadBytes} bytes`
                );
              }
              fileChunks.push(buf);
            }
          }
        }
        if (!foundFile) {
          throw new VeriWasteError('VW_VALIDATION_ERROR', 'Missing multipart file field');
        }
        ingested = await objectStore.ingestStream({
          orgId: session.org_id,
          objectId: ingestObjectId,
          filename,
          claimedMimeType: claimedMime,
          purpose: claims.purpose,
          durationMs: claims.duration_ms,
          maxDurationMs: config.maxFieldMediaDurationMs,
          expectedByteSize: claims.expected_byte_size,
          expectedSha256: claims.expected_sha256,
          stream: Readable.from([Buffer.concat(fileChunks)]),
          maxBytes: config.maxUploadBytes,
        });
      } else {
        const body = request.body;
        if (Buffer.isBuffer(body)) {
          uploadStream = Readable.from([body]);
        } else if (body instanceof Uint8Array) {
          uploadStream = Readable.from([Buffer.from(body)]);
        } else if (typeof body === 'string') {
          uploadStream = Readable.from([Buffer.from(body, 'utf8')]);
        } else {
          throw new VeriWasteError('VW_VALIDATION_ERROR', 'Missing binary upload body');
        }
        ingested = await objectStore.ingestStream({
          orgId: session.org_id,
          objectId: ingestObjectId,
          filename,
          claimedMimeType: claimedMime,
          purpose: claims.purpose,
          durationMs: claims.duration_ms,
          maxDurationMs: config.maxFieldMediaDurationMs,
          expectedByteSize: claims.expected_byte_size,
          expectedSha256: claims.expected_sha256,
          stream: uploadStream,
          maxBytes: config.maxUploadBytes,
        });
      }
    } catch (err) {
      if (preState.alreadyCommitted) {
        cleanupIngested();
      } else if (!preState.alreadyCommitted) {
        cleanupIngested();
      }
      throw err;
    }

    if (!ingested) {
      throw new VeriWasteError('VW_UPLOAD_INTEGRITY_ERROR', 'Upload stream produced no data');
    }

    const requestSha256 = createHash('sha256')
      .update(`${session.org_id}|${claims.site_id}|${claims.purpose}|${ingested.sha256}`)
      .digest('hex');

    const txOutcome = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        if (idempotencyKey) {
          const existingIdem = await client.query<{
            request_sha256: string;
            response_status: number;
            response_body: Record<string, unknown>;
          }>(
            `SELECT request_sha256, response_status, response_body
             FROM upload_idempotency
             WHERE org_id = $1 AND idempotency_key = $2`,
            [session.org_id, idempotencyKey]
          );
          if (existingIdem.rows[0]) {
            if (existingIdem.rows[0].request_sha256 !== requestSha256) {
              return { kind: 'conflict' as const };
            }
            return {
              kind: 'replay' as const,
              status: existingIdem.rows[0].response_status,
              body: existingIdem.rows[0].response_body,
            };
          }
        }

        const objRes = await client.query<{
          id: string;
          status: string;
          sha256: string;
          byte_size: string | number;
          mime_type: string;
        }>(
          `SELECT id, status, sha256, byte_size, mime_type
           FROM stored_objects
           WHERE id = $1
           FOR UPDATE`,
          [claims.object_id]
        );
        const existingObj = objRes.rows[0];
        if (!existingObj || existingObj.status === 'deleted') {
          return { kind: 'not_found' as const };
        }

        if (existingObj.status !== 'staging') {
          if (
            existingObj.sha256 === ingested!.sha256 &&
            Number(existingObj.byte_size) === ingested!.byte_size
          ) {
            return {
              kind: 'replay' as const,
              status: 200,
              body: {
                object_id: existingObj.id,
                sha256: existingObj.sha256,
                mime_type: existingObj.mime_type,
                byte_size: Number(existingObj.byte_size),
                object_status: 'available' as const,
              },
            };
          }
          return { kind: 'conflict' as const };
        }

        const dupRes = await client.query<{ id: string }>(
          `SELECT id FROM stored_objects
           WHERE org_id = $1 AND id <> $2 AND sha256 = $3
             AND status IN ('committed', 'available', 'confirmed')
           ORDER BY created_at ASC
           LIMIT 1`,
          [session.org_id, claims.object_id, ingested!.sha256]
        );
        const duplicateOfId = dupRes.rows[0]?.id ?? undefined;

        let sanitizedRelPath: string | null = null;
        if (
          isImagePurpose(claims.purpose) &&
          (ingested!.mime_type === 'image/jpeg' || ingested!.mime_type === 'image/png')
        ) {
          const sourceBytes = objectStore.readBytes(session.org_id, ingested!.storage_rel_path);
          const sanitized = await sanitizeImageDerivative({
            objectRoot: config.objectRoot,
            orgId: session.org_id,
            objectId: ingested!.object_id,
            sourceBytes,
            mimeType: ingested!.mime_type,
          });
          sanitizedRelPath = sanitized.sanitized_rel_path;
        }

        await client.query(
          `UPDATE stored_objects
           SET filename = $2,
               mime_type = $3,
               byte_size = $4,
               sha256 = $5,
               storage_rel_path = $6,
               sanitized_rel_path = $7,
               gps_precision = $8,
               status = 'available'
           WHERE id = $1 AND org_id = $9`,
          [
            claims.object_id,
            ingested!.filename,
            ingested!.mime_type,
            ingested!.byte_size,
            ingested!.sha256,
            ingested!.storage_rel_path,
            sanitizedRelPath,
            isImagePurpose(claims.purpose) ? 'stripped' : null,
            session.org_id,
          ]
        );

        const responseBody = {
          object_id: claims.object_id,
          sha256: ingested!.sha256,
          mime_type: ingested!.mime_type,
          byte_size: ingested!.byte_size,
          object_status: 'available' as const,
          ...(duplicateOfId ? { duplicate_of_object_id: duplicateOfId } : {}),
        };

        if (idempotencyKey) {
          await client.query(
            `INSERT INTO upload_idempotency (
               id, org_id, user_id, idempotency_key, request_sha256, response_status, response_body
             ) VALUES ($1, $2, $3, $4, $5, 201, $6)`,
            [
              randomUUID(),
              session.org_id,
              session.user_id,
              idempotencyKey,
              requestSha256,
              JSON.stringify(responseBody),
            ]
          );
        }

        return {
          kind: 'created' as const,
          status: 201,
          body: responseBody,
        };
      }
    );

    if (txOutcome.kind === 'not_found') {
      cleanupIngested();
      throw new VeriWasteError('VW_NOT_FOUND', `Staged upload object "${claims.object_id}" not found`);
    }
    if (txOutcome.kind === 'conflict') {
      if (ingestObjectId !== claims.object_id) {
        cleanupIngested();
      }
      throw new VeriWasteError(
        'VW_IDEMPOTENCY_CONFLICT',
        'Upload token or Idempotency-Key already used with different bytes'
      );
    }
    if (txOutcome.kind === 'replay') {
      if (ingestObjectId !== claims.object_id) {
        cleanupIngested();
      }
      return reply.status(txOutcome.status).send(txOutcome.body);
    }

    return reply.status(txOutcome.status).send(txOutcome.body);
  };

  app.put('/api/v1/uploads/staged/:token', handleStagedUpload);
  app.post('/api/v1/uploads/staged/:token', handleStagedUpload);

  app.post('/api/v1/uploads', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    const rawIdempotencyKey = request.headers['idempotency-key'];
    const idempotencyKey =
      typeof rawIdempotencyKey === 'string' ? rawIdempotencyKey.trim() : '';
    if (!idempotencyKey) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        'Idempotency-Key header is required for uploads'
      );
    }

    if (!request.isMultipart()) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        'Expected multipart/form-data request'
      );
    }

    let siteIdRaw = '';
    let purposeRaw = '';
    let uploadTokenRaw = '';
    let durationMsRaw = '';
    let expectedByteSizeRaw = '';
    let expectedSha256Raw = '';
    let fileChunks: Buffer[] = [];
    let fileBytes = 0;
    let fileCount = 0;
    let fileName = 'upload.bin';
    let fileMime: string | null = null;

    // Collect ALL multipart fields and file bytes first so field order never breaks uploads (F5)
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        fileCount += 1;
        if (fileCount > 1) {
          throw new VeriWasteError(
            'VW_VALIDATION_ERROR',
            'Only one file may be uploaded per request'
          );
        }
        fileName = part.filename || 'upload.bin';
        fileMime = part.mimetype || null;
        for await (const chunk of part.file) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          fileBytes += buf.length;
          if (fileBytes > config.maxUploadBytes) {
            throw new VeriWasteError(
              'VW_PAYLOAD_TOO_LARGE',
              `Upload size exceeds maximum ${config.maxUploadBytes} bytes`
            );
          }
          fileChunks.push(buf);
        }
      } else {
        const val = String(part.value ?? '').trim();
        if (part.fieldname === 'site_id') siteIdRaw = val;
        else if (part.fieldname === 'purpose') purposeRaw = val;
        else if (part.fieldname === 'upload_token') uploadTokenRaw = val;
        else if (part.fieldname === 'duration_ms') durationMsRaw = val;
        else if (part.fieldname === 'expected_byte_size') expectedByteSizeRaw = val;
        else if (part.fieldname === 'expected_sha256') expectedSha256Raw = val;
      }
    }

    if (fileCount === 0) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Missing multipart file field');
    }

    let expectedByteSize: number | undefined;
    let expectedSha256: string | undefined;
    let grantObjectId: string | undefined;
    let durationMs: number | null | undefined;

    if (uploadTokenRaw) {
      const claims = objectStore.verifySignedUploadGrant(
        uploadTokenRaw,
        config.downloadTokenSecret,
        { orgId: session.org_id, userId: session.user_id }
      );
      expectedByteSize = claims.expected_byte_size;
      expectedSha256 = claims.expected_sha256;
      grantObjectId = claims.object_id;
      durationMs = claims.duration_ms;
      if (!siteIdRaw) siteIdRaw = claims.site_id;
      if (!purposeRaw) purposeRaw = claims.purpose;
    } else {
      if (expectedByteSizeRaw) {
        const parsedSize = Number(expectedByteSizeRaw);
        if (!Number.isInteger(parsedSize) || parsedSize <= 0) {
          throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid expected_byte_size');
        }
        expectedByteSize = parsedSize;
      }
      if (expectedSha256Raw) {
        expectedSha256 = expectedSha256Raw.toLowerCase();
      }
      if (durationMsRaw) {
        durationMs = validateMediaDurationMs(
          Number(durationMsRaw),
          config.maxFieldMediaDurationMs
        );
      }
    }

    const siteIdParsed = UuidSchema.safeParse(siteIdRaw);
    if (!siteIdParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Valid site_id (UUID) is required');
    }
    const siteId = siteIdParsed.data;

    const purposeParsed = UploadPurposeSchema.safeParse(purposeRaw);
    if (!purposeParsed.success) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `Valid purpose is required (${UploadPurposeSchema.options.join(', ')})`
      );
    }
    const purpose: UploadPurpose = purposeParsed.data;

    if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
      throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied for upload');
    }

    assertUploadPurposeAllowed(session.role, purpose);

    const purposeMaxBytes = getMaxBytesForPurpose(purpose, config.maxUploadBytes);
    const fileBuffer = Buffer.concat(fileChunks);
    if (fileBuffer.length > purposeMaxBytes) {
      throw new VeriWasteError(
        'VW_PAYLOAD_TOO_LARGE',
        `Upload size ${fileBuffer.length} exceeds maximum ${purposeMaxBytes} bytes for purpose ${purpose}`
      );
    }

    // Check before ingesting whether idempotency key or grant object already exists so live files are never deleted on replay (P1-4)
    const preUploadState = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const idemRes = await client.query<{ id: string }>(
          'SELECT id FROM upload_idempotency WHERE org_id = $1 AND idempotency_key = $2',
          [session.org_id, idempotencyKey]
        );
        let grantAlreadyCommitted = false;
        if (grantObjectId) {
          const objRes = await client.query<{ status: string }>(
            'SELECT status FROM stored_objects WHERE id = $1',
            [grantObjectId]
          );
          const st = objRes.rows[0]?.status ?? null;
          grantAlreadyCommitted = st !== null && st !== 'staging';
        }
        return {
          hasIdem: idemRes.rows.length > 0,
          grantAlreadyCommitted,
        };
      }
    );

    const targetObjectId =
      preUploadState.hasIdem || preUploadState.grantAlreadyCommitted
        ? randomUUID()
        : grantObjectId;

    let ingested: Awaited<ReturnType<LocalObjectStore['ingestStream']>> | null = null;
    const cleanupIngested = () => {
      if (ingested && existsSync(ingested.absolute_path)) {
        try {
          rmSync(ingested.absolute_path, { force: true });
        } catch {
          // ignore
        }
      }
    };

    try {
      ingested = await objectStore.ingestStream({
        orgId: session.org_id,
        objectId: targetObjectId,
        filename: fileName,
        claimedMimeType: fileMime,
        purpose,
        durationMs,
        maxDurationMs: config.maxFieldMediaDurationMs,
        expectedByteSize,
        expectedSha256,
        stream: Readable.from([fileBuffer]),
        maxBytes: config.maxUploadBytes,
      });
    } catch (err) {
      cleanupIngested();
      throw err;
    }

    if (!ingested) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Missing multipart file field');
    }

    const requestSha256 = createHash('sha256')
      .update(`${session.org_id}|${siteId}|${purpose}|${ingested.sha256}`)
      .digest('hex');

    // Check idempotency and duplicate SHA-256 inside tenant tx
    const txOutcome = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        // Verify site exists in org (also enforced by RLS)
        const siteCheck = await client.query<{ id: string }>(
          'SELECT id FROM sites WHERE id = $1',
          [siteId]
        );
        if (siteCheck.rows.length === 0) {
          return { kind: 'site_not_found' as const };
        }

        const existingIdem = await client.query<{
          request_sha256: string;
          response_status: number;
          response_body: Record<string, unknown>;
        }>(
          'SELECT request_sha256, response_status, response_body FROM upload_idempotency WHERE org_id = $1 AND idempotency_key = $2',
          [session.org_id, idempotencyKey]
        );

        if (existingIdem.rows[0]) {
          const row = existingIdem.rows[0];
          if (row.request_sha256 !== requestSha256) {
            return { kind: 'conflict' as const };
          }
          return {
            kind: 'replay' as const,
            status: row.response_status,
            body: row.response_body,
          };
        }

        // Check if identical SHA-256 object already exists in this org
        const dupRes = await client.query<{ id: string }>(
          `SELECT id FROM stored_objects
           WHERE org_id = $1 AND sha256 = $2 AND status IN ('committed', 'available', 'confirmed')
           ORDER BY created_at ASC
           LIMIT 1`,
          [session.org_id, ingested!.sha256]
        );
        const duplicateOfId = dupRes.rows[0]?.id ?? undefined;

        let sanitizedRelPath: string | null = null;
        if (
          isImagePurpose(purpose) &&
          (ingested!.mime_type === 'image/jpeg' || ingested!.mime_type === 'image/png')
        ) {
          const sourceBytes = objectStore.readBytes(session.org_id, ingested!.storage_rel_path);
          const sanitized = await sanitizeImageDerivative({
            objectRoot: config.objectRoot,
            orgId: session.org_id,
            objectId: ingested!.object_id,
            sourceBytes,
            mimeType: ingested!.mime_type,
          });
          sanitizedRelPath = sanitized.sanitized_rel_path;
        }

        await client.query(
          `INSERT INTO stored_objects (
             id, org_id, site_id, purpose, filename, mime_type, byte_size,
             sha256, storage_rel_path, sanitized_rel_path, gps_precision, status,
             duration_ms, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'committed', $12, $13)
           ON CONFLICT (id) DO UPDATE SET
             filename = EXCLUDED.filename,
             mime_type = EXCLUDED.mime_type,
             byte_size = EXCLUDED.byte_size,
             sha256 = EXCLUDED.sha256,
             storage_rel_path = EXCLUDED.storage_rel_path,
             sanitized_rel_path = EXCLUDED.sanitized_rel_path,
             gps_precision = EXCLUDED.gps_precision,
             status = 'committed',
             duration_ms = EXCLUDED.duration_ms`,
          [
            ingested!.object_id,
            session.org_id,
            siteId,
            purpose,
            ingested!.filename,
            ingested!.mime_type,
            ingested!.byte_size,
            ingested!.sha256,
            ingested!.storage_rel_path,
            sanitizedRelPath,
            isImagePurpose(purpose) ? 'stripped' : null,
            ingested!.duration_ms,
            session.user_id,
          ]
        );

        const responseBody = {
          object_id: ingested!.object_id,
          sha256: ingested!.sha256,
          mime_type: ingested!.mime_type,
          byte_size: ingested!.byte_size,
          object_status: 'available' as const,
          ...(duplicateOfId ? { duplicate_of_object_id: duplicateOfId } : {}),
        };

        await client.query(
          `INSERT INTO upload_idempotency (
             id, org_id, user_id, idempotency_key, request_sha256, response_status, response_body
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            randomUUID(),
            session.org_id,
            session.user_id,
            idempotencyKey,
            requestSha256,
            201,
            JSON.stringify(responseBody),
          ]
        );

        return {
          kind: 'created' as const,
          status: 201,
          body: responseBody,
        };
      }
    );

    if (txOutcome.kind === 'site_not_found') {
      cleanupIngested();
      throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
    }
    if (txOutcome.kind === 'conflict') {
      if (targetObjectId !== grantObjectId || !grantObjectId) {
        cleanupIngested();
      }
      throw new VeriWasteError(
        'VW_IDEMPOTENCY_CONFLICT',
        `Idempotency-Key "${idempotencyKey}" already used with a different payload`
      );
    }
    if (txOutcome.kind === 'replay') {
      const replayedId =
        typeof txOutcome.body?.object_id === 'string' ? txOutcome.body.object_id : null;
      if (!replayedId || replayedId !== ingested.object_id) {
        cleanupIngested();
      }
      return reply.status(txOutcome.status).send(txOutcome.body);
    }

    return reply.status(txOutcome.status).send(txOutcome.body);
  });

  app.get('/api/v1/objects/:id/download', async (request, reply) => {
    const params = request.params as { id?: string };
    const query = request.query as { token?: string; sanitized?: string };
    const objectIdParsed = UuidSchema.safeParse(params.id);
    if (!objectIdParsed.success) {
      throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid object id');
    }
    const objectId = objectIdParsed.data;
    const wantSanitized = query.sanitized === 'true';

    if (query.token) {
      const claims = objectStore.verifyDownloadToken(query.token, config.downloadTokenSecret, {
        objectId,
      });

      const objRow = await withTenantTx(
        pool,
        {
          orgId: claims.org_id,
          userId: claims.user_id,
          systemActor: 'worker_system',
        },
        async (client) => {
          const res = await client.query<{
            id: string;
            org_id: string;
            purpose: string;
            filename: string;
            mime_type: string;
            storage_rel_path: string;
            sanitized_rel_path: string | null;
            status: string;
          }>(
            `SELECT id, org_id, purpose, filename, mime_type, storage_rel_path, sanitized_rel_path, status
             FROM stored_objects
             WHERE id = $1 AND org_id = $2 AND purpose = $3 AND status IN ('committed', 'available', 'confirmed')`,
            [objectId, claims.org_id, claims.purpose]
          );
          return res.rows[0] ?? null;
        }
      );

      if (!objRow) {
        throw new VeriWasteError('VW_NOT_FOUND', 'Object not found');
      }

      const relPath =
        wantSanitized && objRow.sanitized_rel_path
          ? objRow.sanitized_rel_path
          : objRow.storage_rel_path;

      const stream = objectStore.openReadStream(objRow.org_id, relPath);
      reply.header('Content-Type', objRow.mime_type);
      reply.header(
        'Content-Disposition',
        `inline; filename="${objRow.filename.replace(/["\\\r\n]/g, '_')}"`
      );
      return reply.send(stream);
    }

    const session = requireAuthSession(request);

    const objRow = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query<{
          id: string;
          org_id: string;
          site_id: string | null;
          purpose: string;
          filename: string;
          mime_type: string;
          storage_rel_path: string;
          sanitized_rel_path: string | null;
          status: string;
        }>(
          `SELECT id, org_id, site_id, purpose, filename, mime_type, storage_rel_path, sanitized_rel_path, status
           FROM stored_objects
           WHERE id = $1 AND status IN ('committed', 'available', 'confirmed')`,
          [objectId]
        );
        return res.rows[0] ?? null;
      }
    );

    if (!objRow) {
      throw new VeriWasteError('VW_NOT_FOUND', 'Object not found');
    }

    if (
      (objRow.purpose === 'invoice_pdf' ||
        objRow.purpose === 'contract_pdf' ||
        objRow.purpose === 'credit_proof') &&
      !canViewFinancials(session.role)
    ) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot download financial object "${objRow.purpose}"`
      );
    }

    if (objRow.purpose === 'report_export' && !canExportReports(session.role)) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Role "${session.role}" cannot download report export "${objRow.purpose}"`
      );
    }

    const relPath =
      wantSanitized && objRow.sanitized_rel_path
        ? objRow.sanitized_rel_path
        : objRow.storage_rel_path;

    const stream = objectStore.openReadStream(session.org_id, relPath);
    reply.header('Content-Type', objRow.mime_type);
    reply.header(
      'Content-Disposition',
      `inline; filename="${objRow.filename.replace(/["\\\r\n]/g, '_')}"`
    );
    return reply.send(stream);
  });
}
