import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import type { Pool } from 'pg';
import { LocalObjectStore } from '@veriwaste/adapters';
import { VeriWasteError } from '@veriwaste/contracts';
import {
  isAllowedCorsOrigin,
  normalizeOriginHeader,
  resolveAuthenticatedSession,
} from './auth.js';
import { loadApiConfig, type ApiConfig } from './config.js';
import { createAppPool } from './db.js';
import { registerTraceAndErrorHandlers } from './errors.js';
import { registerAuditRoutes } from './routes/audits.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerChannelRoutes } from './routes/channels.js';
import { registerContractRoutes } from './routes/contracts.js';
import { registerDepositRoutes } from './routes/deposits.js';
import { registerDisputeRoutes } from './routes/disputes.js';
import { registerEvidenceRoutes } from './routes/evidence.js';
import { registerFactoryRoutes } from './routes/factory.js';
import { registerFieldSessionRoutes } from './routes/fieldSessions.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerRscoRoutes } from './routes/rsco.js';
import { registerSiteRoutes } from './routes/sites.js';
import { registerTariffRoutes } from './routes/tariffs.js';
import { registerTraceRoutes } from './routes/traces.js';
import { registerUploadRoutes } from './routes/uploads.js';

export interface BuiltApiApp {
  readonly app: FastifyInstance;
  readonly pool: Pool;
  readonly config: ApiConfig;
  readonly objectStore: LocalObjectStore;
}

const RAW_BINARY_UPLOAD_CONTENT_TYPES = [
  'application/octet-stream',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'video/mp4',
  'video/webm',
  'audio/webm',
  'audio/mp4',
  'audio/wav',
  'audio/ogg',
] as const;

export async function buildApiApp(
  overrides?: Partial<ApiConfig>
): Promise<BuiltApiApp> {
  const baseConfig = loadApiConfig();
  const config: ApiConfig = { ...baseConfig, ...overrides };
  const pool = createAppPool(config.databaseUrl);
  const objectStore = new LocalObjectStore(config.objectRoot);

  const app = Fastify({
    logger:
      process.env.NODE_ENV === 'test'
        ? false
        : {
            level: 'info',
            redact: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.headers["x-csrf-token"]',
              'res.headers["set-cookie"]',
            ],
          },
    trustProxy: true,
    routerOptions: { maxParamLength: 2048 },
    bodyLimit: config.maxUploadBytes + 1024 * 1024,
  });

  // Allow raw binary payloads for staged upload endpoints without failing Fastify content-type check
  app.addContentTypeParser(
    [...RAW_BINARY_UPLOAD_CONTENT_TYPES],
    { parseAs: 'buffer' },
    (_request, body, done) => {
      done(null, body);
    }
  );

  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, {
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
      fields: 10,
    },
  });

  registerTraceAndErrorHandlers(app);

  // Strict BASE44_APP_ORIGIN CORS allowlisting (never emits Access-Control-Allow-Origin: *)
  app.addHook('onRequest', async (request, reply) => {
    const rawOriginHeader = request.headers.origin;
    if (rawOriginHeader === undefined) {
      return;
    }

    reply.header('Vary', 'Origin');
    const matchedOrigin = isAllowedCorsOrigin(rawOriginHeader, config.base44AppOrigins);
    if (matchedOrigin) {
      reply.header('Access-Control-Allow-Origin', matchedOrigin);
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header(
        'Access-Control-Allow-Methods',
        'GET, POST, PATCH, PUT, DELETE, OPTIONS'
      );
      reply.header(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-CSRF-Token, Idempotency-Key, X-Trace-Id, X-VeriWaste-Client, X-VeriWaste-Bridge'
      );
      reply.header('Access-Control-Max-Age', '600');
    }

    if (request.method.toUpperCase() === 'OPTIONS') {
      if (!matchedOrigin) {
        const normalized = normalizeOriginHeader(rawOriginHeader);
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `CORS origin "${normalized ?? String(rawOriginHeader)}" is not allowlisted`
        );
      }
      return reply.status(204).send();
    }
  });

  // Resolve session cookie or Bearer bridge token on every /api/v1/* request (except login & health)
  app.addHook('preHandler', async (request) => {
    if (request.method.toUpperCase() === 'OPTIONS') {
      return;
    }
    const urlPath = request.url.split('?')[0] || '';
    if (
      urlPath.startsWith('/health/') ||
      urlPath === '/api/v1/auth/login'
    ) {
      return;
    }
    const session = await resolveAuthenticatedSession(pool, config, request);
    if (session) {
      request.authSession = session;
    }
  });

  registerHealthRoutes(app, pool, config);
  registerAuthRoutes(app, pool, config);
  registerSiteRoutes(app, pool);
  registerUploadRoutes(app, pool, config, objectStore);
  registerContractRoutes(app, pool, config, objectStore);
  registerAuditRoutes(app, pool);
  registerEvidenceRoutes(app, pool);
  registerFieldSessionRoutes(app, pool, config);
  registerTariffRoutes(app, pool, config);
  registerDisputeRoutes(app, pool, config);
  registerReportRoutes(app, pool, config, objectStore);
  registerRscoRoutes(app, pool);
  registerDepositRoutes(app, pool);
  registerTraceRoutes(app, pool);
  registerChannelRoutes(app, pool);
  registerFactoryRoutes(app, pool);

  app.addHook('onClose', async () => {
    await pool.end();
  });

  return { app, pool, config, objectStore };
}

export { hashPassword, verifyPassword } from './auth.js';
export { loadApiConfig } from './config.js';
export { createAppPool, withTenantTx, withPreAuthTx } from './db.js';
export { scrubTraceMetadata } from './scrub.js';
