import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { createErrorPayload, VeriWasteError } from '@veriwaste/contracts';

declare module 'fastify' {
  interface FastifyRequest {
    traceId: string;
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function registerTraceAndErrorHandlers(app: FastifyInstance): void {
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const incoming = request.headers['x-trace-id'];
    const candidate = typeof incoming === 'string' && UUID_REGEX.test(incoming.trim())
      ? incoming.trim()
      : randomUUID();
    request.traceId = candidate;
    reply.header('X-Trace-Id', candidate);
  });

  app.addHook('onSend', async (request: FastifyRequest, reply: FastifyReply, payload) => {
    if (request.traceId && !reply.hasHeader('X-Trace-Id')) {
      reply.header('X-Trace-Id', request.traceId);
    }
    return payload;
  });

  app.setErrorHandler((err: unknown, request: FastifyRequest, reply: FastifyReply) => {
    const traceId = request.traceId || randomUUID();
    reply.header('X-Trace-Id', traceId);

    if (err instanceof VeriWasteError) {
      return reply.status(err.statusCode).send(err.toPayload(traceId));
    }

    if (err instanceof ZodError) {
      return reply.status(400).send(
        createErrorPayload('VW_VALIDATION_ERROR', 'Validation failed', traceId, {
          issues: err.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        })
      );
    }

    const fastifyErr = err as {
      code?: string;
      statusCode?: number;
      message?: string;
    };

    if (
      fastifyErr?.code === 'FST_REQ_FILE_TOO_LARGE' ||
      fastifyErr?.code === 'FST_PARTS_LIMIT' ||
      fastifyErr?.statusCode === 413
    ) {
      return reply
        .status(413)
        .send(
          createErrorPayload(
            'VW_PAYLOAD_TOO_LARGE',
            fastifyErr.message || 'Uploaded file exceeds size limit',
            traceId
          )
        );
    }

    if (fastifyErr?.statusCode === 415) {
      return reply
        .status(415)
        .send(
          createErrorPayload(
            'VW_UNSUPPORTED_MEDIA_TYPE',
            fastifyErr.message || 'Unsupported media type',
            traceId
          )
        );
    }

    // Postgres exclusion or unique constraint violations
    if (fastifyErr?.code === '23505') {
      return reply
        .status(409)
        .send(
          createErrorPayload(
            'VW_IDEMPOTENCY_CONFLICT',
            'Duplicate or conflicting resource state',
            traceId
          )
        );
    }
    if (fastifyErr?.code === '23503') {
      return reply
        .status(400)
        .send(
          createErrorPayload(
            'VW_VALIDATION_ERROR',
            'Referenced resource does not exist or is outside organization scope',
            traceId
          )
        );
    }
    if (fastifyErr?.code === '23P01') {
      return reply
        .status(409)
        .send(
          createErrorPayload(
            'VW_VERSION_CONFLICT',
            'Overlapping effective-date rule constraint violation',
            traceId
          )
        );
    }
    if (fastifyErr?.code === '42501') {
      return reply
        .status(403)
        .send(
          createErrorPayload(
            'VW_FORBIDDEN',
            'Permission denied by database row-level security policy',
            traceId
          )
        );
    }

    const status = typeof fastifyErr?.statusCode === 'number' && fastifyErr.statusCode >= 400
      ? fastifyErr.statusCode
      : 500;
    const code = status === 400 ? 'VW_VALIDATION_ERROR' : 'VW_VALIDATION_ERROR';
    if (status >= 500) {
      request.log.error({ err, traceId }, 'Unhandled API error');
      return reply.status(500).send({
        error: {
          code: 'VW_INTERNAL_ERROR',
          message: 'Internal server error',
          trace_id: traceId,
        },
      });
    }

    return reply
      .status(status)
      .send(createErrorPayload(code, fastifyErr?.message || 'Request failed', traceId));
  });
}
