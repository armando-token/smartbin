// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { z } from 'npm:zod@3.24.2';

export const ROLES = [
  'admin_smartwaste',
  'client_cfo',
  'site_ops',
  'zwf_partner',
] as const;

export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

export interface RoleCapabilities {
  readonly viewFinancials: boolean;
  readonly createDispute: boolean;
  readonly approveDispute: boolean;
  readonly reconcileCredits: boolean;
  readonly captureEvidence: boolean;
  readonly confirmEvidence: boolean;
  readonly editRsco: boolean;
  readonly exportReports: boolean;
  readonly manageTariffs: boolean;
  readonly publishPublicTariffs: boolean;
  readonly viewTraces: boolean;
  readonly replayTraces: boolean;
  readonly manageFactory: boolean;
  readonly siteScoped: boolean;
}

export const ROLE_CAPABILITIES: Record<Role, RoleCapabilities> = {
  admin_smartwaste: {
    viewFinancials: true,
    createDispute: true,
    approveDispute: true,
    reconcileCredits: true,
    captureEvidence: true,
    confirmEvidence: true,
    editRsco: true,
    exportReports: true,
    manageTariffs: true,
    publishPublicTariffs: true,
    viewTraces: true,
    replayTraces: true,
    manageFactory: true,
    siteScoped: false,
  },
  client_cfo: {
    viewFinancials: true,
    createDispute: true,
    approveDispute: true,
    reconcileCredits: true,
    captureEvidence: false,
    confirmEvidence: false,
    editRsco: false,
    exportReports: true,
    manageTariffs: false,
    publishPublicTariffs: false,
    viewTraces: true,
    replayTraces: false,
    manageFactory: false,
    siteScoped: false,
  },
  site_ops: {
    viewFinancials: false,
    createDispute: false,
    approveDispute: false,
    reconcileCredits: false,
    captureEvidence: true,
    confirmEvidence: true,
    editRsco: true,
    exportReports: false,
    manageTariffs: false,
    publishPublicTariffs: false,
    viewTraces: false,
    replayTraces: false,
    manageFactory: false,
    siteScoped: true,
  },
  zwf_partner: {
    viewFinancials: false,
    createDispute: false,
    approveDispute: false,
    reconcileCredits: false,
    captureEvidence: true,
    confirmEvidence: true,
    editRsco: true,
    exportReports: true,
    manageTariffs: false,
    publishPublicTariffs: false,
    viewTraces: false,
    replayTraces: false,
    manageFactory: false,
    siteScoped: true,
  },
};

export function getRoleCapabilities(role: Role): RoleCapabilities {
  return ROLE_CAPABILITIES[role];
}

export function isSiteScopedRole(role: Role): boolean {
  return ROLE_CAPABILITIES[role].siteScoped;
}

export function canViewFinancials(role: Role): boolean {
  return ROLE_CAPABILITIES[role].viewFinancials;
}

export function canCreateDispute(role: Role): boolean {
  return ROLE_CAPABILITIES[role].createDispute;
}

export function canApproveDisputes(role: Role): boolean {
  return ROLE_CAPABILITIES[role].approveDispute;
}

export function canReconcileCredits(role: Role): boolean {
  return ROLE_CAPABILITIES[role].reconcileCredits;
}

export function canCaptureEvidence(role: Role): boolean {
  return ROLE_CAPABILITIES[role].captureEvidence;
}

export function canConfirmEvidence(role: Role): boolean {
  return ROLE_CAPABILITIES[role].confirmEvidence;
}

export function canEditRsco(role: Role): boolean {
  return ROLE_CAPABILITIES[role].editRsco;
}

export function canExportReports(role: Role): boolean {
  return ROLE_CAPABILITIES[role].exportReports;
}

export function canManageTariffs(role: Role): boolean {
  return ROLE_CAPABILITIES[role].manageTariffs;
}

export function canPublishPublicTariffs(role: Role): boolean {
  return ROLE_CAPABILITIES[role].publishPublicTariffs;
}

export function canViewTraces(role: Role): boolean {
  return ROLE_CAPABILITIES[role].viewTraces;
}

export function canReplayTraces(role: Role): boolean {
  return ROLE_CAPABILITIES[role].replayTraces;
}

export function canManageFactory(role: Role): boolean {
  return ROLE_CAPABILITIES[role].manageFactory;
}

export function hasSiteAccess(
  role: Role,
  authorizedSiteIds: readonly string[],
  targetSiteId: string
): boolean {
  if (!isSiteScopedRole(role)) {
    return true;
  }
  return authorizedSiteIds.includes(targetSiteId);
}
