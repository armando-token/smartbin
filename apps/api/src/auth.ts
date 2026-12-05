import {
  createHmac,
  pbkdf2Sync,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { VeriWasteError, type Role } from '@veriwaste/contracts';
import type { ApiConfig } from './config.js';
import { withPreAuthTx, withTenantTx } from './db.js';

export const SESSION_COOKIE_NAME = 'vw_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const BRIDGE_TOKEN_TTL_S = 15 * 60;

export interface BearerBridgeClaims {
  readonly typ: 'vw_bridge';
  readonly session_id: string;
  readonly org_id: string;
  readonly user_id: string;
  readonly exp: number;
}

export interface AuthenticatedSession {
  readonly session_id: string;
  readonly user_id: string;
  readonly email: string;
  readonly display_name: string;
  readonly org_id: string;
  readonly org_slug: string;
  readonly org_name: string;
  readonly org_currency: string;
  readonly org_timezone: string;
  readonly is_synthetic: boolean;
  readonly role: Role;
  readonly csrf_token: string;
  readonly site_ids: readonly string[];
  readonly auth_method?: 'cookie' | 'bearer_bridge';
  readonly allowed_bridge_origins?: readonly string[];
}

declare module 'fastify' {
  interface FastifyRequest {
    authSession?: AuthenticatedSession;
  }
}

/**
 * Canonical password hash format for VeriWaste OS:
 * `scrypt:<saltHex>:<derived64BytesHex>`
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;

  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, hex] = parts as [string, string, string];
    if (!salt || !hex) return false;
    try {
      const expected = Buffer.from(hex, 'hex');
      const actual = scryptSync(password, salt, expected.length);
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  if (storedHash.startsWith('pbkdf2:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 4) return false;
    const [, iterStr, salt, hex] = parts as [string, string, string, string];
    const iterations = parseInt(iterStr, 10);
    if (!Number.isFinite(iterations) || iterations <= 0 || !salt || !hex) return false;
    try {
      const expected = Buffer.from(hex, 'hex');
      const actual = pbkdf2Sync(password, salt, iterations, expected.length, 'sha256');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  return false;
}

export function signSessionId(sessionId: string, secret: string): string {
  const sig = createHmac('sha256', secret).update(sessionId).digest('base64url');
  return `${sessionId}.${sig}`;
}

export function verifySignedSessionId(cookieValue: string, secret: string): string | null {
  const dotIdx = cookieValue.indexOf('.');
  if (dotIdx <= 0) return null;
  const sessionId = cookieValue.slice(0, dotIdx);
  const sig = cookieValue.slice(dotIdx + 1);
  if (!sessionId || !sig) return null;
  const expectedSig = createHmac('sha256', secret).update(sessionId).digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
    return null;
  }
  return sessionId;
}

export function isHttpsRequest(request: FastifyRequest): boolean {
  const forwardedProto = request.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string' && forwardedProto.split(',')[0]?.trim() === 'https') {
    return true;
  }
  return request.protocol === 'https';
}

export function normalizeOriginHeader(originHeader: string | string[] | undefined): string | null {
  if (typeof originHeader !== 'string') return null;
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed === '*' || trimmed === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isAllowedCorsOrigin(
  originHeader: string | string[] | undefined,
  allowedOrigins: readonly string[]
): string | null {
  const origin = normalizeOriginHeader(originHeader);
  if (!origin) return null;
  for (const rawAllowed of allowedOrigins) {
    const allowed = normalizeOriginHeader(rawAllowed);
    if (allowed && allowed === origin) {
      return origin;
    }
  }
  return null;
}

export function isCrossOriginBase44Https(
  request: FastifyRequest,
  config?: Pick<ApiConfig, 'base44AppOrigins'>
): boolean {
  if (!config || config.base44AppOrigins.length === 0) return false;
  const matchedOrigin = isAllowedCorsOrigin(request.headers.origin, config.base44AppOrigins);
  if (!matchedOrigin) return false;
  return isHttpsRequest(request) || matchedOrigin.startsWith('https://');
}

export function setSessionCookie(
  reply: FastifyReply,
  request: FastifyRequest,
  sessionId: string,
  secret: string,
  config?: Pick<ApiConfig, 'base44AppOrigins'>
): void {
  const signed = signSessionId(sessionId, secret);
  const crossOriginHttps = isCrossOriginBase44Https(request, config);
  reply.setCookie(SESSION_COOKIE_NAME, signed, {
    path: '/',
    httpOnly: true,
    sameSite: crossOriginHttps ? 'none' : 'lax',
    secure: crossOriginHttps ? true : isHttpsRequest(request),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(
  reply: FastifyReply,
  request: FastifyRequest,
  config?: Pick<ApiConfig, 'base44AppOrigins'>
): void {
  const crossOriginHttps = isCrossOriginBase44Https(request, config);
  reply.clearCookie(SESSION_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    sameSite: crossOriginHttps ? 'none' : 'lax',
    secure: crossOriginHttps ? true : isHttpsRequest(request),
  });
}

export function issueBearerBridgeToken(params: {
  readonly sessionId: string;
  readonly orgId: string;
  readonly userId: string;
  readonly secret: string;
  readonly ttlSeconds?: number;
  readonly nowEpochSeconds?: number;
}): { readonly token: string; readonly expires_at: string } {
  const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const exp = now + (params.ttlSeconds ?? BRIDGE_TOKEN_TTL_S);
  const claims: BearerBridgeClaims = {
    typ: 'vw_bridge',
    session_id: params.sessionId,
    org_id: params.orgId,
    user_id: params.userId,
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sigB64 = createHmac('sha256', params.secret)
    .update(`vw_bridge:${payloadB64}`)
    .digest('base64url');
  return {
    token: `vwb_${payloadB64}.${sigB64}`,
    expires_at: new Date(exp * 1000).toISOString(),
  };
}

export function verifyBearerBridgeToken(
  token: string,
  secret: string,
  nowEpochSeconds?: number
): BearerBridgeClaims | null {
  if (!token.startsWith('vwb_')) return null;
  const raw = token.slice(4);
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = raw.slice(0, dotIdx);
  const sigB64 = raw.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = createHmac('sha256', secret)
    .update(`vw_bridge:${payloadB64}`)
    .digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
    return null;
  }

  let claims: BearerBridgeClaims;
  try {
    claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as BearerBridgeClaims;
  } catch {
    return null;
  }
  if (
    claims.typ !== 'vw_bridge' ||
    typeof claims.session_id !== 'string' ||
    typeof claims.org_id !== 'string' ||
    typeof claims.user_id !== 'string' ||
    typeof claims.exp !== 'number'
  ) {
    return null;
  }

  const now = nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (claims.exp < now) {
    return null;
  }
  return claims;
}

export function generateCsrfToken(): string {
  return randomBytes(24).toString('base64url');
}

export function computeSessionExpiry(): Date {
  return new Date(Date.now() + SESSION_TTL_MS);
}

export async function resolveAuthenticatedSession(
  pool: Pool,
  config: ApiConfig,
  request: FastifyRequest
): Promise<AuthenticatedSession | null> {
  let sessionId: string | null = null;
  let authMethod: 'cookie' | 'bearer_bridge' = 'cookie';
  let bearerClaims: BearerBridgeClaims | null = null;

  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    bearerClaims = verifyBearerBridgeToken(token, config.sessionSecret);
    if (!bearerClaims) return null;
    sessionId = bearerClaims.session_id;
    authMethod = 'bearer_bridge';
  } else {
    const rawCookie = request.cookies?.[SESSION_COOKIE_NAME];
    if (!rawCookie) return null;
    sessionId = verifySignedSessionId(rawCookie, config.sessionSecret);
    if (!sessionId) return null;
  }

  const sessionRow = await withPreAuthTx(pool, async (client) => {
    const res = await client.query<{
      session_id: string;
      user_id: string;
      email: string;
      display_name: string;
      org_id: string;
      org_slug: string;
      org_name: string;
      is_synthetic: boolean;
      role: Role;
      csrf_token: string;
      expires_at: Date | string;
      revoked_at: Date | string | null;
      site_ids: string[] | null;
    }>('SELECT * FROM auth_get_session($1)', [sessionId]);
    return res.rows[0] ?? null;
  });

  if (!sessionRow) return null;
  if (
    bearerClaims &&
    (sessionRow.org_id !== bearerClaims.org_id || sessionRow.user_id !== bearerClaims.user_id)
  ) {
    return null;
  }

  const siteIds = Array.isArray(sessionRow.site_ids) ? sessionRow.site_ids : [];

  const orgMeta = await withTenantTx(
    pool,
    {
      orgId: sessionRow.org_id,
      userId: sessionRow.user_id,
      role: sessionRow.role,
      siteIds,
    },
    async (client) => {
      const res = await client.query<{ currency: string; timezone: string }>(
        'SELECT currency, timezone FROM organizations WHERE id = $1',
        [sessionRow.org_id]
      );
      return res.rows[0] ?? { currency: 'USD', timezone: 'America/Los_Angeles' };
    }
  );

  return {
    session_id: sessionRow.session_id,
    user_id: sessionRow.user_id,
    email: sessionRow.email,
    display_name: sessionRow.display_name,
    org_id: sessionRow.org_id,
    org_slug: sessionRow.org_slug,
    org_name: sessionRow.org_name,
    org_currency: orgMeta.currency.trim(),
    org_timezone: orgMeta.timezone,
    is_synthetic: sessionRow.is_synthetic,
    role: sessionRow.role,
    csrf_token: sessionRow.csrf_token,
    site_ids: siteIds,
    auth_method: authMethod,
    allowed_bridge_origins: config.base44AppOrigins,
  };
}

export function requireAuthSession(request: FastifyRequest): AuthenticatedSession {
  if (!request.authSession) {
    throw new VeriWasteError('VW_UNAUTHENTICATED', 'Authentication required');
  }
  return request.authSession;
}

export function assertCsrfIfMutating(request: FastifyRequest, session: AuthenticatedSession): void {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return;
  }

  if (session.auth_method === 'bearer_bridge') {
    const allowedOrigins = session.allowed_bridge_origins ?? [];
    const originMatched = isAllowedCorsOrigin(request.headers.origin, allowedOrigins);
    const hostHeader = typeof request.headers.host === 'string' ? request.headers.host.trim() : '';
    const rawOrigin = normalizeOriginHeader(request.headers.origin);
    const sameHostOrigin =
      rawOrigin !== null &&
      hostHeader.length > 0 &&
      new URL(rawOrigin).host.toLowerCase() === hostHeader.toLowerCase();

    if (!originMatched && !sameHostOrigin) {
      throw new VeriWasteError(
        'VW_CSRF_INVALID',
        'Bearer bridge mutating request requires an allowlisted Origin header'
      );
    }

    const authHdr = request.headers.authorization;
    const hasNonSimpleHeader =
      typeof authHdr === 'string' && authHdr.toLowerCase().startsWith('bearer ');
    if (!hasNonSimpleHeader) {
      throw new VeriWasteError(
        'VW_CSRF_INVALID',
        'Bearer bridge mutating request requires non-simple Authorization Bearer header'
      );
    }

    const optionalCsrf = request.headers['x-csrf-token'];
    if (typeof optionalCsrf === 'string' && optionalCsrf.trim().length > 0) {
      const expectedBuf = Buffer.from(session.csrf_token, 'utf8');
      const actualBuf = Buffer.from(optionalCsrf.trim(), 'utf8');
      if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
        throw new VeriWasteError('VW_CSRF_INVALID', 'Invalid X-CSRF-Token header');
      }
    }
    return;
  }

  const headerToken = request.headers['x-csrf-token'];
  const tokenStr = typeof headerToken === 'string' ? headerToken.trim() : '';
  if (!tokenStr) {
    throw new VeriWasteError('VW_CSRF_INVALID', 'Missing X-CSRF-Token header');
  }
  const expectedBuf = Buffer.from(session.csrf_token, 'utf8');
  const actualBuf = Buffer.from(tokenStr, 'utf8');
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    throw new VeriWasteError('VW_CSRF_INVALID', 'Invalid X-CSRF-Token header');
  }
}

export function toSessionResponseDto(session: AuthenticatedSession) {
  return {
    user: {
      id: session.user_id,
      email: session.email,
      display_name: session.display_name,
    },
    org: {
      id: session.org_id,
      slug: session.org_slug,
      name: session.org_name,
      currency: session.org_currency,
      timezone: session.org_timezone,
      is_synthetic: session.is_synthetic,
    },
    role: session.role,
    csrf_token: session.csrf_token,
    site_ids: [...session.site_ids],
  };
}
