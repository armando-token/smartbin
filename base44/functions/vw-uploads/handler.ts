import {
  canCaptureEvidence,
  canEditRsco,
  canExportReports,
  canViewFinancials,
  CreateUploadGrantRequestSchema,
  UploadPurposeSchema,
  UuidSchema,
  type Role,
  type UploadPurpose,
} from '../../shared/contracts/index.ts';
import {
  detectMagicMimeType,
  getMaxBytesForPurpose,
  isMimeCompatible,
  normalizeClaimedMimeType,
  sanitizeImageBytesInMemory,
  validateMediaDurationMs,
  verifyUploadIntegrity,
  type SupportedMimeType,
} from '../../shared/adapters/index.ts';
import {
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  jsonErrorResponse,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  sha256HexAsync,
  toDtoId,
  VeriWasteError,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

const UPLOAD_GRANT_TTL_SECONDS = 900;
const SIGNED_URL_EXPIRES_IN = 300;
const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_DURATION_MS = 180_000;

function assertUploadPurposeAllowed(role: Role, purpose: UploadPurpose): void {
  if (
    purpose === 'invoice_pdf' ||
    purpose === 'contract_pdf' ||
    purpose === 'credit_proof'
  ) {
    if (!canViewFinancials(role)) {
      throw new VeriWasteError('VW_FORBIDDEN', `Role "${role}" cannot upload ${purpose}`);
    }
    return;
  }
  if (purpose === 'weight_ticket') {
    if (!canCaptureEvidence(role) && !canEditRsco(role) && !canViewFinancials(role)) {
      throw new VeriWasteError('VW_FORBIDDEN', `Role "${role}" cannot upload ${purpose}`);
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

function assertMimeAllowedForPurpose(
  purpose: UploadPurpose,
  detectedMime: SupportedMimeType
): void {
  if (purpose === 'invoice_pdf' || purpose === 'contract_pdf') {
    if (detectedMime !== 'application/pdf') {
      throw new VeriWasteError(
        'VW_UNSUPPORTED_MEDIA_TYPE',
        `Purpose "${purpose}" requires application/pdf, got ${detectedMime}`
      );
    }
    return;
  }
  if (isImagePurpose(purpose)) {
    if (detectedMime !== 'image/png' && detectedMime !== 'image/jpeg') {
      throw new VeriWasteError(
        'VW_UNSUPPORTED_MEDIA_TYPE',
        `Purpose "${purpose}" requires PNG or JPEG, got ${detectedMime}`
      );
    }
    return;
  }
  if (purpose === 'field_audio') {
    if (!detectedMime.startsWith('audio/')) {
      throw new VeriWasteError(
        'VW_UNSUPPORTED_MEDIA_TYPE',
        `Purpose "field_audio" requires audio media, got ${detectedMime}`
      );
    }
    return;
  }
  if (purpose === 'field_clip') {
    if (detectedMime !== 'video/mp4' && detectedMime !== 'video/webm') {
      throw new VeriWasteError(
        'VW_UNSUPPORTED_MEDIA_TYPE',
        `Purpose "field_clip" requires video/mp4 or video/webm, got ${detectedMime}`
      );
    }
  }
}

function validateAndDetectFile(params: {
  bytes: Uint8Array;
  claimedMime: string | null;
  purpose: UploadPurpose;
  durationMs: number | null;
  expectedByteSize?: number;
  expectedSha256?: string;
  actualSha256: string;
}): SupportedMimeType {
  const maxForPurpose = getMaxBytesForPurpose(params.purpose, DEFAULT_MAX_UPLOAD_BYTES);
  if (params.bytes.byteLength === 0) {
    throw new VeriWasteError('VW_UPLOAD_INTEGRITY_ERROR', 'Upload file is empty');
  }
  if (params.bytes.byteLength > maxForPurpose) {
    throw new VeriWasteError(
      'VW_PAYLOAD_TOO_LARGE',
      `Upload size ${params.bytes.byteLength} exceeds maximum ${maxForPurpose} bytes for purpose ${params.purpose}`
    );
  }

  validateMediaDurationMs(params.durationMs, DEFAULT_MAX_DURATION_MS);

  const detectedMime = detectMagicMimeType(params.bytes, params.claimedMime);
  if (!detectedMime) {
    throw new VeriWasteError(
      'VW_UNSUPPORTED_MEDIA_TYPE',
      'Unsupported or unrecognized file magic bytes'
    );
  }

  const claimedBase = normalizeClaimedMimeType(params.claimedMime);
  if (
    claimedBase &&
    claimedBase !== 'application/octet-stream' &&
    !isMimeCompatible(claimedBase, detectedMime)
  ) {
    throw new VeriWasteError(
      'VW_UNSUPPORTED_MEDIA_TYPE',
      `Claimed MIME "${claimedBase}" does not match detected magic MIME "${detectedMime}"`
    );
  }

  assertMimeAllowedForPurpose(params.purpose, detectedMime);

  verifyUploadIntegrity({
    actualByteSize: params.bytes.byteLength,
    actualSha256: params.actualSha256,
    expectedByteSize: params.expectedByteSize,
    expectedSha256: params.expectedSha256,
  });

  return detectedMime;
}

async function uploadBytesToPrivateStorage(
  client: Base44ClientLike,
  bytes: Uint8Array,
  filename: string,
  mimeType: string
): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy], filename, { type: mimeType });
  const res = await client.asServiceRole.integrations.Core.UploadPrivateFile({ file });
  if (!res?.file_uri) {
    throw new VeriWasteError('VW_UPLOAD_INTEGRITY_ERROR', 'Private storage did not return file_uri');
  }
  return res.file_uri;
}

export async function handleUploadsRequest(
  req: Request,
  client: Base44ClientLike
): Promise<Response> {
  let traceId: string | undefined;
  try {
    const session = await resolveAuthenticatedSession(client);
    const parsed = await parseRequestPayload(req);
    traceId = parsed.traceId;
    const action =
      parsed.action || (parsed.isMultipart ? 'upload_direct' : 'get_signed_url');

    if (action === 'create_grant') {
      const body = zodParse(CreateUploadGrantRequestSchema, parsed.body);
      if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied for upload grant');
      }
      assertUploadPurposeAllowed(session.role, body.purpose);

      const maxAllowed = getMaxBytesForPurpose(body.purpose, DEFAULT_MAX_UPLOAD_BYTES);
      if (body.expected_byte_size > maxAllowed) {
        throw new VeriWasteError(
          'VW_PAYLOAD_TOO_LARGE',
          `Declared upload size ${body.expected_byte_size} exceeds limit ${maxAllowed} for purpose ${body.purpose}`
        );
      }

      const durationMs = validateMediaDurationMs(body.duration_ms ?? null, DEFAULT_MAX_DURATION_MS);

      const site = await findOneByVwId(client.asServiceRole.entities.Site, body.site_id, session.org_id);
      if (!site) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
      }

      if (body.session_id && client.asServiceRole.entities.FieldCaptureSession) {
        const sess = await findOneByVwId(
          client.asServiceRole.entities.FieldCaptureSession,
          body.session_id,
          session.org_id
        );
        if (!sess || String(sess.site_id) !== body.site_id) {
          throw new VeriWasteError(
            'VW_NOT_FOUND',
            `Field capture session "${body.session_id}" not found for site`
          );
        }
      }

      const objectId = newUuid();
      const uploadToken = `vwtok_${newUuid().replace(/-/g, '')}`;
      const expiresAt = new Date(Date.now() + UPLOAD_GRANT_TTL_SECONDS * 1000).toISOString();
      const normalizedSha = body.expected_sha256.toLowerCase();

      await client.asServiceRole.entities.StoredObject.create(
        omitNullish({
          vw_id: objectId,
          org_id: session.org_id,
          site_id: body.site_id,
          purpose: body.purpose,
          filename: body.filename,
          mime_type: body.mime_type,
          byte_size: 0,
          sha256: normalizedSha,
          status: 'staging',
          expected_byte_size: body.expected_byte_size,
          expected_sha256: normalizedSha,
          duration_ms: durationMs,
          upload_token: uploadToken,
          upload_expires_at: expiresAt,
          created_by: session.user_id,
          created_at: nowIso(),
        })
      );

      return Response.json(
        {
          object_id: objectId,
          upload_token: uploadToken,
          upload_url: `vw-uploads://staged/${uploadToken}`,
          expires_at: expiresAt,
          expected_byte_size: body.expected_byte_size,
          expected_sha256: normalizedSha,
          object_status: 'staging' as const,
        },
        { status: 201 }
      );
    }

    if (action === 'upload_staged') {
      const uploadToken =
        typeof parsed.body.upload_token === 'string' ? parsed.body.upload_token.trim() : '';
      if (!uploadToken) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'upload_token is required');
      }

      const file = parsed.files.get('file');
      if (!file) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'Missing multipart file field');
      }

      const matches = await client.asServiceRole.entities.StoredObject.filter({
        org_id: session.org_id,
        upload_token: uploadToken,
      });
      const staged = matches[0] ?? null;
      if (!staged || staged.status === 'deleted') {
        throw new VeriWasteError('VW_NOT_FOUND', 'Staged upload token not found');
      }

      const siteId = staged.site_id ? String(staged.site_id) : '';
      if (siteId && !hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied for staged upload');
      }
      const purpose = zodParse(UploadPurposeSchema, staged.purpose);
      assertUploadPurposeAllowed(session.role, purpose);

      if (staged.upload_expires_at && Date.parse(String(staged.upload_expires_at)) < Date.now()) {
        if (staged.status === 'staging') {
          throw new VeriWasteError('VW_UPLOAD_TOKEN_EXPIRED', 'Staged upload token has expired');
        }
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const actualSha = await sha256HexAsync(bytes);
      const idempotencyKey = parsed.idempotencyKey ? `staged:${parsed.idempotencyKey}` : null;
      const requestSha = await sha256HexAsync(
        new TextEncoder().encode(`${session.org_id}|${siteId}|${purpose}|${actualSha}`)
      );

      if (idempotencyKey) {
        const existingIdem = await client.asServiceRole.entities.UploadIdempotency.filter({
          org_id: session.org_id,
          idempotency_key: idempotencyKey,
        });
        if (existingIdem[0]) {
          if (String(existingIdem[0].request_sha256) !== requestSha) {
            throw new VeriWasteError(
              'VW_IDEMPOTENCY_CONFLICT',
              'Upload token or Idempotency-Key already used with different bytes'
            );
          }
          return Response.json(existingIdem[0].response_body, {
            status: Number(existingIdem[0].response_status ?? 200),
          });
        }
      }

      const detectedMime = validateAndDetectFile({
        bytes,
        claimedMime: file.type || String(staged.mime_type ?? ''),
        purpose,
        durationMs: staged.duration_ms !== undefined && staged.duration_ms !== null
          ? Number(staged.duration_ms)
          : null,
        expectedByteSize: staged.expected_byte_size !== undefined
          ? Number(staged.expected_byte_size)
          : undefined,
        expectedSha256: staged.expected_sha256 ? String(staged.expected_sha256) : undefined,
        actualSha256: actualSha,
      });

      const canonicalId = toDtoId(staged);
      if (staged.status !== 'staging') {
        if (
          String(staged.sha256) === actualSha &&
          Number(staged.byte_size) === bytes.byteLength
        ) {
          return Response.json(
            {
              object_id: canonicalId,
              sha256: actualSha,
              mime_type: String(staged.mime_type),
              byte_size: bytes.byteLength,
              object_status: 'available' as const,
            },
            { status: 200 }
          );
        }
        throw new VeriWasteError(
          'VW_IDEMPOTENCY_CONFLICT',
          'Upload token already committed with different bytes'
        );
      }

      const filename = file.name || String(staged.filename || 'upload.bin');
      const fileUri = await uploadBytesToPrivateStorage(client, bytes, filename, detectedMime);

      let sanitizedFileUri: string | null = null;
      if (
        isImagePurpose(purpose) &&
        (detectedMime === 'image/jpeg' || detectedMime === 'image/png')
      ) {
        const sanitized = sanitizeImageBytesInMemory(bytes, detectedMime);
        sanitizedFileUri = await uploadBytesToPrivateStorage(
          client,
          sanitized.sanitized_bytes,
          `sanitized_${filename}`,
          detectedMime
        );
      }

      const existingSameSha = await client.asServiceRole.entities.StoredObject.filter({
        org_id: session.org_id,
        sha256: actualSha,
        status: { $in: ['committed', 'available', 'confirmed'] },
      });
      const dupMatch = existingSameSha.find((r) => toDtoId(r) !== canonicalId);
      const duplicateOfId = dupMatch ? toDtoId(dupMatch) : undefined;

      const updRes = await client.asServiceRole.entities.StoredObject.updateMany(
        { id: staged.id, status: 'staging' },
        {
          $set: omitNullish({
            filename,
            mime_type: detectedMime,
            byte_size: bytes.byteLength,
            sha256: actualSha,
            file_uri: fileUri,
            sanitized_file_uri: sanitizedFileUri,
            gps_precision: isImagePurpose(purpose) ? 'stripped' : null,
            status: 'available',
          }),
        }
      );

      if (!updRes || updRes.updated !== 1) {
        const reRead = await client.asServiceRole.entities.StoredObject.get(staged.id);
        if (
          reRead &&
          reRead.status !== 'staging' &&
          String(reRead.sha256) === actualSha &&
          Number(reRead.byte_size) === bytes.byteLength
        ) {
          return Response.json(
            {
              object_id: canonicalId,
              sha256: actualSha,
              mime_type: String(reRead.mime_type),
              byte_size: bytes.byteLength,
              object_status: 'available' as const,
            },
            { status: 200 }
          );
        }
        throw new VeriWasteError(
          'VW_IDEMPOTENCY_CONFLICT',
          'Upload token already committed concurrently'
        );
      }

      const responseBody = {
        object_id: canonicalId,
        sha256: actualSha,
        mime_type: detectedMime,
        byte_size: bytes.byteLength,
        object_status: 'available' as const,
        ...(duplicateOfId ? { duplicate_of_object_id: duplicateOfId } : {}),
      };

      if (idempotencyKey) {
        await client.asServiceRole.entities.UploadIdempotency.create({
          vw_id: newUuid(),
          org_id: session.org_id,
          user_id: session.user_id,
          idempotency_key: idempotencyKey,
          request_sha256: requestSha,
          response_status: 201,
          response_body: responseBody,
        });
      }

      return Response.json(responseBody, { status: 201 });
    }

    if (action === 'upload_direct') {
      const idempotencyKey = parsed.idempotencyKey;
      if (!idempotencyKey) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          'idempotency_key is required for direct uploads'
        );
      }

      const file = parsed.files.get('file');
      if (!file) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'Missing multipart file field');
      }

      const siteId = zodParse(UuidSchema, parsed.body.site_id);
      const purpose = zodParse(UploadPurposeSchema, parsed.body.purpose);

      if (!hasSiteAccess(session.role, session.site_ids, siteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied for upload');
      }
      assertUploadPurposeAllowed(session.role, purpose);

      const site = await findOneByVwId(client.asServiceRole.entities.Site, siteId, session.org_id);
      if (!site) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const actualSha = await sha256HexAsync(bytes);
      const requestSha = await sha256HexAsync(
        new TextEncoder().encode(`${session.org_id}|${siteId}|${purpose}|${actualSha}`)
      );

      const existingIdem = await client.asServiceRole.entities.UploadIdempotency.filter({
        org_id: session.org_id,
        idempotency_key: idempotencyKey,
      });
      if (existingIdem[0]) {
        if (String(existingIdem[0].request_sha256) !== requestSha) {
          throw new VeriWasteError(
            'VW_IDEMPOTENCY_CONFLICT',
            `Idempotency-Key "${idempotencyKey}" already used with a different payload`
          );
        }
        return Response.json(existingIdem[0].response_body, {
          status: Number(existingIdem[0].response_status ?? 200),
        });
      }

      const durationMsRaw = parsed.body.duration_ms;
      const durationMs =
        durationMsRaw !== undefined && durationMsRaw !== null && String(durationMsRaw).trim() !== ''
          ? Number(durationMsRaw)
          : null;
      const expectedByteSizeRaw = parsed.body.expected_byte_size;
      const expectedByteSize =
        expectedByteSizeRaw !== undefined && String(expectedByteSizeRaw).trim() !== ''
          ? Number(expectedByteSizeRaw)
          : undefined;
      const expectedSha256 =
        typeof parsed.body.expected_sha256 === 'string' && parsed.body.expected_sha256.trim()
          ? parsed.body.expected_sha256.trim().toLowerCase()
          : undefined;

      const detectedMime = validateAndDetectFile({
        bytes,
        claimedMime: file.type || null,
        purpose,
        durationMs,
        expectedByteSize,
        expectedSha256,
        actualSha256: actualSha,
      });

      const dupObjects = await client.asServiceRole.entities.StoredObject.filter({
        org_id: session.org_id,
        sha256: actualSha,
        status: { $in: ['committed', 'available', 'confirmed'] },
      });
      const duplicateOfId = dupObjects[0] ? toDtoId(dupObjects[0]) : undefined;

      const filename = file.name || 'upload.bin';
      const fileUri = await uploadBytesToPrivateStorage(client, bytes, filename, detectedMime);

      let sanitizedFileUri: string | null = null;
      if (
        isImagePurpose(purpose) &&
        (detectedMime === 'image/jpeg' || detectedMime === 'image/png')
      ) {
        const sanitized = sanitizeImageBytesInMemory(bytes, detectedMime);
        sanitizedFileUri = await uploadBytesToPrivateStorage(
          client,
          sanitized.sanitized_bytes,
          `sanitized_${filename}`,
          detectedMime
        );
      }

      const objectId = newUuid();
      await client.asServiceRole.entities.StoredObject.create(
        omitNullish({
          vw_id: objectId,
          org_id: session.org_id,
          site_id: siteId,
          purpose,
          filename,
          mime_type: detectedMime,
          byte_size: bytes.byteLength,
          sha256: actualSha,
          file_uri: fileUri,
          sanitized_file_uri: sanitizedFileUri,
          gps_precision: isImagePurpose(purpose) ? 'stripped' : null,
          status: 'committed',
          duration_ms: durationMs !== null ? Math.trunc(durationMs) : null,
          created_by: session.user_id,
          created_at: nowIso(),
        })
      );

      const responseBody = {
        object_id: objectId,
        sha256: actualSha,
        mime_type: detectedMime,
        byte_size: bytes.byteLength,
        object_status: 'available' as const,
        ...(duplicateOfId ? { duplicate_of_object_id: duplicateOfId } : {}),
      };

      await client.asServiceRole.entities.UploadIdempotency.create({
        vw_id: newUuid(),
        org_id: session.org_id,
        user_id: session.user_id,
        idempotency_key: idempotencyKey,
        request_sha256: requestSha,
        response_status: 201,
        response_body: responseBody,
      });

      return Response.json(responseBody, { status: 201 });
    }

    if (action === 'get_signed_url') {
      const objectId = zodParse(UuidSchema, parsed.body.object_id);
      const wantSanitized =
        parsed.body.sanitized === true || parsed.body.sanitized === 'true';

      const obj = await findOneByVwId(
        client.asServiceRole.entities.StoredObject,
        objectId,
        session.org_id
      );
      if (!obj || !['committed', 'available', 'confirmed'].includes(String(obj.status))) {
        throw new VeriWasteError('VW_NOT_FOUND', 'Object not found');
      }

      const objSiteId = obj.site_id ? String(obj.site_id) : null;
      if (objSiteId && !hasSiteAccess(session.role, session.site_ids, objSiteId)) {
        throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied for object download');
      }

      const purpose = String(obj.purpose ?? '');
      if (
        (purpose === 'invoice_pdf' || purpose === 'contract_pdf' || purpose === 'credit_proof') &&
        !canViewFinancials(session.role)
      ) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot download financial object "${purpose}"`
        );
      }
      if (purpose === 'report_export' && !canExportReports(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot download report export "${purpose}"`
        );
      }

      const fileUri =
        wantSanitized && obj.sanitized_file_uri
          ? String(obj.sanitized_file_uri)
          : obj.file_uri
            ? String(obj.file_uri)
            : obj.sanitized_file_uri
              ? String(obj.sanitized_file_uri)
              : null;

      if (!fileUri) {
        throw new VeriWasteError(
          'VW_NOT_FOUND',
          `Stored object "${objectId}" has no private storage URI`
        );
      }

      const { signed_url } = await client.asServiceRole.integrations.Core.CreateFileSignedUrl({
        file_uri: fileUri,
        expires_in: SIGNED_URL_EXPIRES_IN,
      });
      const expiresAt = new Date(Date.now() + SIGNED_URL_EXPIRES_IN * 1000).toISOString();

      return Response.json({
        signed_url,
        expires_in: SIGNED_URL_EXPIRES_IN,
        expires_at: expiresAt,
        filename: String(obj.filename ?? 'file'),
        mime_type: String(obj.mime_type ?? 'application/octet-stream'),
      });
    }

    return jsonErrorResponse('VW_VALIDATION_ERROR', `Unsupported action "${action}"`, traceId);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}
