// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  ROLES,
  ROLE_CAPABILITIES,
  canApproveDisputes,
  canCaptureEvidence,
  canConfirmEvidence,
  canCreateDispute,
  canEditRsco,
  canExportReports,
  canManageFactory,
  canManageTariffs,
  canPublishPublicTariffs,
  canReconcileCredits,
  canReplayTraces,
  canViewFinancials,
  canViewTraces,
  getRoleCapabilities,
  hasSiteAccess,
  isSiteScopedRole,
  type Role,
  type RoleCapabilities,
} from './contracts/roles.ts';

export const VERIWASTE_ROLES = ROLES;
export type VeriWasteRole = Role;
export {
  ROLE_CAPABILITIES,
  canApproveDisputes,
  canCaptureEvidence,
  canConfirmEvidence,
  canCreateDispute,
  canEditRsco,
  canExportReports,
  canManageFactory,
  canManageTariffs,
  canPublishPublicTariffs,
  canReconcileCredits,
  canReplayTraces,
  canViewFinancials,
  canViewTraces,
  getRoleCapabilities,
  hasSiteAccess,
  isSiteScopedRole,
  type RoleCapabilities,
};

export function canCreateDeposit(role: VeriWasteRole): boolean {
  // SPEC §3.5: admin_smartwaste, client_cfo, zwf_partner -> Yes; site_ops -> No (403)
  return role !== 'site_ops';
}

export function canReconcileDepositPayment(role: VeriWasteRole): boolean {
  return role !== 'site_ops';
}

export function isVeriWasteRole(value: unknown): value is VeriWasteRole {
  return typeof value === 'string' && (VERIWASTE_ROLES as readonly string[]).includes(value);
}

export interface AccessProfileInput {
  readonly id?: string;
  readonly vw_id?: string | null;
  readonly vw_user_id?: string | null;
  readonly email?: string | null;
  readonly display_name?: string | null;
  readonly veriwaste_role?: string | null;
  readonly org_id?: string | null;
  readonly org_slug?: string | null;
  readonly org_name?: string | null;
  readonly site_ids?: readonly string[] | null;
  readonly active?: boolean | null;
}

export interface Base44AuthUser {
  readonly id: string;
  readonly email: string;
  readonly full_name?: string | null;
  readonly role?: string | null;
}

export interface VeriWasteSessionDto {
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly display_name: string;
  };
  readonly org: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly currency: string;
    readonly timezone: string;
    readonly is_synthetic: boolean;
  };
  readonly role: VeriWasteRole;
  readonly csrf_token: string;
  readonly site_ids: string[];
}

export interface ResolvedVeriWasteSession {
  readonly authorized: boolean;
  readonly authorized_financials: boolean;
  readonly revoked: boolean;
  readonly denial_reason: string | null;
  readonly capabilities: RoleCapabilities;
  readonly session: VeriWasteSessionDto | null;
}

export const DEFAULT_ORG_ID = '10000000-0000-4000-8000-000000000101';
export const DEFAULT_SITE_ID = '10000000-0000-4000-8000-000000000201';
export const PUBLIC_GUEST_USER_UUID = '10000000-0000-4000-8000-000000000399';
export const PUBLIC_GUEST_EMAIL = 'guest@smartbin.public';
const DEFAULT_ADMIN_USER_UUID = '00000000-0000-4000-8000-000000000001';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function deriveDeterministicUuid(seed: string): string {
  const words = [0x811c9dc5, 0x9e3779b1, 0x85ebca6b, 0xc2b2ae35];
  for (let i = 0; i < seed.length; i += 1) {
    const code = seed.charCodeAt(i);
    words[i % 4] = Math.imul((words[i % 4] ?? 0) ^ code, 0x01000193) >>> 0;
  }
  const hex = words.map((w) => (w >>> 0).toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function resolveStableUserUuid(user: Base44AuthUser, profile: AccessProfileInput | null): string {
  if (profile?.vw_user_id && UUID_REGEX.test(profile.vw_user_id)) {
    return profile.vw_user_id;
  }
  if (UUID_REGEX.test(user.id)) {
    return user.id;
  }
  if (user.role === 'admin') {
    return DEFAULT_ADMIN_USER_UUID;
  }
  return deriveDeterministicUuid(`${user.id}:${user.email.trim().toLowerCase()}`);
}

/**
 * Resolves a Base44 user or public visitor to a VeriWaste session and RBAC role:
 *  - Inactive profile (active === false) => 403 VW_FORBIDDEN (revoked)
 *  - Active UserAccessProfile => uses profile.veriwaste_role, profile.org_id, profile.site_ids
 *  - Missing profile & user.role === 'admin' => admin_smartwaste for org_smartbin_sf
 *  - Missing profile & public visitor / self-signed-in user => zwf_partner scoped to synthetic pilot org
 */
export function resolveVeriWasteSession(
  user: Base44AuthUser,
  profile: AccessProfileInput | null
): ResolvedVeriWasteSession {
  if (profile && profile.active === false) {
    return {
      authorized: false,
      authorized_financials: false,
      revoked: true,
      denial_reason: 'Access profile has been revoked and cannot access VeriWaste.',
      capabilities: ROLE_CAPABILITIES.site_ops,
      session: null,
    };
  }

  let role: VeriWasteRole;
  if (profile) {
    if (!isVeriWasteRole(profile.veriwaste_role)) {
      return {
        authorized: false,
        authorized_financials: false,
        revoked: false,
        denial_reason: 'Invalid VeriWaste role on access profile.',
        capabilities: ROLE_CAPABILITIES.site_ops,
        session: null,
      };
    }
    role = profile.veriwaste_role;
  } else if (user.role === 'admin') {
    role = 'admin_smartwaste';
  } else {
    role = 'zwf_partner';
  }

  const capabilities = getRoleCapabilities(role);
  const orgId = profile?.org_id ?? DEFAULT_ORG_ID;
  const siteIds =
    profile?.site_ids && profile.site_ids.length > 0
      ? [...profile.site_ids]
      : role === 'admin_smartwaste' || role === 'client_cfo'
        ? [DEFAULT_SITE_ID]
        : [];

  return {
    authorized: true,
    authorized_financials: capabilities.viewFinancials,
    revoked: false,
    denial_reason: null,
    capabilities,
    session: {
      user: {
        id: resolveStableUserUuid(user, profile),
        email: user.email.trim().toLowerCase(),
        display_name: profile?.display_name ?? user.full_name ?? user.email,
      },
      org: {
        id: orgId,
        slug: profile?.org_slug ?? 'org_smartbin_sf',
        name: profile?.org_name ?? 'SmartBin SF Pilot',
        currency: 'USD',
        timezone: 'America/Los_Angeles',
        is_synthetic: true,
      },
      role,
      csrf_token: 'base44-native-session',
      site_ids: siteIds,
    },
  };
}
