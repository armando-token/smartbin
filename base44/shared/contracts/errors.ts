// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';

export const ERROR_CODES = [
  'VW_UNAUTHENTICATED',
  'VW_FORBIDDEN',
  'VW_CSRF_INVALID',
  'VW_PAYLOAD_TOO_LARGE',
  'VW_UNSUPPORTED_MEDIA_TYPE',
  'VW_IDEMPOTENCY_CONFLICT',
  'VW_VERSION_CONFLICT',
  'VW_NOT_FOUND',
  'VW_VALIDATION_ERROR',
  'VW_EVIDENCE_REQUIRED',
  'VW_APPROVAL_EXPIRED_OR_INVALID',
  'VW_BUDGET_EXCEEDED',
  'VW_PROMPT_INJECTION_BLOCKED',
  'VW_LEASE_EXPIRED',
  'VW_CHANNEL_DISABLED',
  'VW_UPLOAD_TOKEN_EXPIRED',
  'VW_UPLOAD_INTEGRITY_ERROR',
  'VW_INSUFFICIENT_COINS',
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VW_UNAUTHENTICATED: 401,
  VW_FORBIDDEN: 403,
  VW_CSRF_INVALID: 403,
  VW_PAYLOAD_TOO_LARGE: 413,
  VW_UNSUPPORTED_MEDIA_TYPE: 415,
  VW_IDEMPOTENCY_CONFLICT: 409,
  VW_VERSION_CONFLICT: 409,
  VW_NOT_FOUND: 404,
  VW_VALIDATION_ERROR: 400,
  VW_EVIDENCE_REQUIRED: 422,
  VW_APPROVAL_EXPIRED_OR_INVALID: 409,
  VW_BUDGET_EXCEEDED: 429,
  VW_PROMPT_INJECTION_BLOCKED: 422,
  VW_LEASE_EXPIRED: 409,
  VW_CHANNEL_DISABLED: 403,
  VW_UPLOAD_TOKEN_EXPIRED: 410,
  VW_UPLOAD_INTEGRITY_ERROR: 400,
  VW_INSUFFICIENT_COINS: 400,
};

export const ApiErrorPayloadSchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    trace_id: z.string().optional(),
    details: z.record(z.unknown()).optional(),
  }),
});

export type ApiErrorPayload = z.infer<typeof ApiErrorPayloadSchema>;

export class VeriWasteError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'VeriWasteError';
    this.code = code;
    this.statusCode = ERROR_HTTP_STATUS[code];
    this.details = details;
  }

  public toPayload(traceId?: string): ApiErrorPayload {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(traceId !== undefined ? { trace_id: traceId } : {}),
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

export function createErrorPayload(
  code: ErrorCode,
  message: string,
  traceId?: string,
  details?: Record<string, unknown>
): ApiErrorPayload {
  return {
    error: {
      code,
      message,
      ...(traceId !== undefined ? { trace_id: traceId } : {}),
      ...(details !== undefined ? { details } : {}),
    },
  };
}
