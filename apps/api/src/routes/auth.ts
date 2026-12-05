import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  LoginRequestSchema,
  LoginResponseSchema,
  VeriWasteError,
  type Role,
} from '@veriwaste/contracts';
import {
  assertCsrfIfMutating,
  clearSessionCookie,
  computeSessionExpiry,
  generateCsrfToken,
  isAllowedCorsOrigin,
  issueBearerBridgeToken,
  requireAuthSession,
  setSessionCookie,
  toSessionResponseDto,
  verifyPassword,
} from '../auth.js';
import type { ApiConfig } from '../config.js';
import { withPreAuthTx, withTenantTx } from '../db.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: ApiConfig
): void {
  app.post('/api/v1/auth/login', async (request, reply) => {
    const body = LoginRequestSchema.parse(request.body);

    const loginRow = await withPreAuthTx(pool, async (client) => {
      const res = await client.query<{
        user_id: string;
        email: string;
        password_hash: string;
        display_name: string;
        org_id: string;
        org_slug: string;
        org_name: string;
        is_synthetic: boolean;
        role: Role;
        membership_status: string;
        site_ids: string[] | null;
      }>('SELECT * FROM auth_resolve_login($1)', [body.email.trim()]);
      return res.rows[0] ?? null;
    });

    if (!loginRow || !verifyPassword(body.password, loginRow.password_hash)) {
      throw new VeriWasteError('VW_UNAUTHENTICATED', 'Invalid email or password');
    }

    const csrfToken = generateCsrfToken();
    const expiresAt = computeSessionExpiry();
    const siteIds = Array.isArray(loginRow.site_ids) ? loginRow.site_ids : [];

    const sessionId = await withPreAuthTx(pool, async (client) => {
      const res = await client.query<{ session_id: string }>(
        'SELECT auth_create_session($1, $2, $3, $4, $5) AS session_id',
        [loginRow.user_id, loginRow.org_id, loginRow.role, csrfToken, expiresAt]
      );
      return res.rows[0]?.session_id ?? '';
    });

    if (!sessionId) {
      throw new VeriWasteError('VW_UNAUTHENTICATED', 'Could not create session');
    }

    const orgMeta = await withTenantTx(
      pool,
      {
        orgId: loginRow.org_id,
        userId: loginRow.user_id,
        role: loginRow.role,
        siteIds,
      },
      async (client) => {
        const res = await client.query<{ currency: string; timezone: string }>(
          'SELECT currency, timezone FROM organizations WHERE id = $1',
          [loginRow.org_id]
        );
        return res.rows[0] ?? { currency: 'USD', timezone: 'America/Los_Angeles' };
      }
    );

    setSessionCookie(reply, request, sessionId, config.sessionSecret, config);

    const matchedBridgeOrigin = isAllowedCorsOrigin(
      request.headers.origin,
      config.base44AppOrigins
    );
    const includeBridgeToken =
      Boolean(matchedBridgeOrigin) || request.headers['x-veriwaste-bridge'] === 'true';
    const bridgeToken = includeBridgeToken
      ? issueBearerBridgeToken({
          sessionId,
          orgId: loginRow.org_id,
          userId: loginRow.user_id,
          secret: config.sessionSecret,
        })
      : null;

    const responsePayload = LoginResponseSchema.parse({
      user: {
        id: loginRow.user_id,
        email: loginRow.email,
        display_name: loginRow.display_name,
      },
      org: {
        id: loginRow.org_id,
        slug: loginRow.org_slug,
        name: loginRow.org_name,
        currency: orgMeta.currency.trim(),
        timezone: orgMeta.timezone,
        is_synthetic: loginRow.is_synthetic,
      },
      role: loginRow.role,
      csrf_token: csrfToken,
      site_ids: siteIds,
      ...(bridgeToken
        ? {
            bridge_token: bridgeToken.token,
            bridge_token_expires_at: bridgeToken.expires_at,
          }
        : {}),
    });

    return reply.status(200).send(responsePayload);
  });

  app.post('/api/v1/auth/bridge-token', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    const bridgeToken = issueBearerBridgeToken({
      sessionId: session.session_id,
      orgId: session.org_id,
      userId: session.user_id,
      secret: config.sessionSecret,
    });

    return reply.status(200).send({
      bridge_token: bridgeToken.token,
      expires_at: bridgeToken.expires_at,
      session_id: session.session_id,
      org_id: session.org_id,
      user_id: session.user_id,
    });
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const session = requireAuthSession(request);
    assertCsrfIfMutating(request, session);

    await withPreAuthTx(pool, async (client) => {
      await client.query('SELECT auth_revoke_session($1)', [session.session_id]);
    });

    clearSessionCookie(reply, request, config);
    return reply.status(200).send({ ok: true });
  });

  app.get('/api/v1/auth/me', async (request, reply) => {
    const session = requireAuthSession(request);
    return reply.status(200).send(toSessionResponseDto(session));
  });
}
