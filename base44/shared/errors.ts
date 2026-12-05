// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  VeriWasteError,
  createErrorPayload,
  type ApiErrorPayload,
  type ErrorCode,
} from './contracts/errors.ts';

export {
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  VeriWasteError,
  createErrorPayload,
  type ApiErrorPayload,
  type ErrorCode,
};

export function jsonErrorResponse(
  code: ErrorCode,
  message: string,
  traceId?: string,
  details?: Record<string, unknown>
): Response {
  return Response.json(createErrorPayload(code, message, traceId, details), {
    status: ERROR_HTTP_STATUS[code],
  });
}

export function handleFunctionError(err: unknown, traceId?: string): Response {
  if (err instanceof VeriWasteError) {
    return Response.json(err.toPayload(traceId), { status: err.statusCode });
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  return jsonErrorResponse('VW_VALIDATION_ERROR', message, traceId);
}

export async function parseJsonBody(
  req: Request
): Promise<Record<string, unknown>> {
  const rawText = await req.text();
  if (!rawText.trim()) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid JSON body');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Request body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}
