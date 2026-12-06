#!/usr/bin/env node
/**
 * base44/scripts/sync-shared.mjs
 *
 * Deterministically syncs pure-TS domain, contracts, rules, factory, and Deno-safe
 * adapters + static rulesets into `base44/shared/` with explicit `.ts` extensions
 * and `npm:zod@3.24.2` specifiers for Base44's Deno serverless bundler.
 *
 * Usage:
 *   node base44/scripts/sync-shared.mjs          # Generate / update base44/shared/*
 *   node base44/scripts/sync-shared.mjs --check  # Verify zero drift (exits 1 on mismatch)
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..');
const SHARED_DIR = resolve(REPO_ROOT, 'base44', 'shared');

const HEADER_COMMENT = '// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.\n\n';
const ZOD_SPECIFIER = 'npm:zod@3.24.2';

function readRepoFile(relPath) {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

/**
 * Rewrites TypeScript ESM `.js` relative imports and `@veriwaste/*` workspace
 * imports to explicit `.ts` relative paths suitable for Deno / Base44 bundler.
 */
function rewriteImports(source, targetRelToShared, options = {}) {
  const depth = targetRelToShared.split('/').length - 1;
  const toSharedRoot = depth === 0 ? '.' : Array(depth).fill('..').join('/');

  let out = source;

  // Rewrite `from 'zod'` -> `from 'npm:zod@3.24.2'`
  out = out.replace(/from\s+['"]zod['"]/g, `from '${ZOD_SPECIFIER}'`);

  // Rewrite `@veriwaste/<pkg>` workspace imports
  out = out.replace(/from\s+['"]@veriwaste\/contracts['"]/g, `from '${toSharedRoot}/contracts/index.ts'`);
  out = out.replace(/from\s+['"]@veriwaste\/domain['"]/g, `from '${toSharedRoot}/domain/index.ts'`);
  out = out.replace(/from\s+['"]@veriwaste\/rules['"]/g, `from '${toSharedRoot}/rules/index.ts'`);
  out = out.replace(/from\s+['"]@veriwaste\/factory['"]/g, `from '${toSharedRoot}/factory/index.ts'`);

  // Rewrite relative `.js` -> `.ts` in import/export statements
  out = out.replace(/(from\s+['"])(\.\.?\/[^'"]+)\.js(['"])/g, '$1$2.ts$3');

  if (options.prependImports && options.prependImports.length > 0) {
    out = `${options.prependImports.join('\n')}\n${out}`;
  }

  return HEADER_COMMENT + out.trimEnd() + '\n';
}

function extractBetweenMarkers(source, startRegex, endRegex, label) {
  const startMatch = startRegex.exec(source);
  if (!startMatch) {
    throw new Error(`sync-shared: could not find start marker for ${label}`);
  }
  const rest = source.slice(startMatch.index);
  if (!endRegex) {
    return rest;
  }
  const endMatch = endRegex.exec(rest);
  if (!endMatch) {
    throw new Error(`sync-shared: could not find end marker for ${label}`);
  }
  return rest.slice(0, endMatch.index);
}

function buildGeneratedFiles() {
  /** @type {Map<string, string>} */
  const files = new Map();

  // 1. packages/contracts/src/*.ts
  const contractsSrcDir = resolve(REPO_ROOT, 'packages/contracts/src');
  for (const name of readdirSync(contractsSrcDir).sort()) {
    if (!name.endsWith('.ts')) continue;
    const raw = readFileSync(join(contractsSrcDir, name), 'utf8');
    files.set(`contracts/${name}`, rewriteImports(raw, `contracts/${name}`));
  }

  // 2. packages/domain/src/*.ts
  const domainSrcDir = resolve(REPO_ROOT, 'packages/domain/src');
  for (const name of readdirSync(domainSrcDir).sort()) {
    if (!name.endsWith('.ts')) continue;
    const raw = readFileSync(join(domainSrcDir, name), 'utf8');
    files.set(`domain/${name}`, rewriteImports(raw, `domain/${name}`));
  }

  // 3. config/rulesets/*.json -> base44/shared/rules/rulesets/*.ts + static loader.ts
  const rulesetNames = [
    'recology_sf_2026_10',
    'rsco_sf_v1',
    'esg_factors_v1',
    'contract_templates',
  ];
  for (const rsName of rulesetNames) {
    const jsonText = readRepoFile(`config/rulesets/${rsName}.json`).trim();
    const parsed = JSON.parse(jsonText);
    files.set(
      `rules/rulesets/${rsName}.ts`,
      `${HEADER_COMMENT}const rulesetData = ${JSON.stringify(parsed, null, 2)} as const;\n\nexport default rulesetData;\n`
    );
  }

  for (const name of ['schemas.ts', 'conflicts.ts', 'index.ts']) {
    const raw = readRepoFile(`packages/rules/src/${name}`);
    files.set(`rules/${name}`, rewriteImports(raw, `rules/${name}`));
  }

  files.set(
    'rules/loader.ts',
    `${HEADER_COMMENT}import { VeriWasteError } from '../contracts/index.ts';
import {
  ContractTemplatesBundleSchema,
  EsgFactorsV1BundleSchema,
  RecologySf202610RulesetSchema,
  RscoSfV1RulesetSchema,
  type ContractTemplatesBundle,
  type EsgFactorsV1Bundle,
  type RecologySf202610Ruleset,
  type RscoSfV1Ruleset,
  type RulesetBundle,
} from './schemas.ts';
import recologySf202610Data from './rulesets/recology_sf_2026_10.ts';
import rscoSfV1Data from './rulesets/rsco_sf_v1.ts';
import esgFactorsV1Data from './rulesets/esg_factors_v1.ts';
import contractTemplatesData from './rulesets/contract_templates.ts';

export function getRecologySf202610Ruleset(_configRoot?: string): RecologySf202610Ruleset {
  const parsed = RecologySf202610RulesetSchema.safeParse(recologySf202610Data);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid recology_sf_2026_10.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getRscoSfV1Ruleset(_configRoot?: string): RscoSfV1Ruleset {
  const parsed = RscoSfV1RulesetSchema.safeParse(rscoSfV1Data);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid rsco_sf_v1.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getEsgFactorsV1(_configRoot?: string): EsgFactorsV1Bundle {
  const parsed = EsgFactorsV1BundleSchema.safeParse(esgFactorsV1Data);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid esg_factors_v1.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function getContractTemplates(_configRoot?: string): ContractTemplatesBundle {
  const parsed = ContractTemplatesBundleSchema.safeParse(contractTemplatesData);
  if (!parsed.success) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', 'Invalid contract_templates.json schema', {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

export function loadRulesetBundle(configRoot?: string): RulesetBundle {
  return {
    recology_sf_2026_10: getRecologySf202610Ruleset(configRoot),
    rsco_sf_v1: getRscoSfV1Ruleset(configRoot),
    esg_factors_v1: getEsgFactorsV1(configRoot),
    contract_templates: getContractTemplates(configRoot),
  };
}
`
  );

  // 4. packages/factory/src/*.ts
  const factorySrcDir = resolve(REPO_ROOT, 'packages/factory/src');
  for (const name of readdirSync(factorySrcDir).sort()) {
    if (!name.endsWith('.ts')) continue;
    const raw = readFileSync(join(factorySrcDir, name), 'utf8');
    files.set(`factory/${name}`, rewriteImports(raw, `factory/${name}`));
  }

  // 5. Deno-safe packages/adapters modules
  // 5a. PDF parser, sanitizer, contractProposals, Deno-safe ocr
  files.set(
    'adapters/pdf/parser.ts',
    rewriteImports(readRepoFile('packages/adapters/src/pdf/parser.ts'), 'adapters/pdf/parser.ts', {
      prependImports: ["import { Buffer } from 'node:buffer';"],
    })
  );
  files.set(
    'adapters/pdf/sanitizer.ts',
    rewriteImports(readRepoFile('packages/adapters/src/pdf/sanitizer.ts'), 'adapters/pdf/sanitizer.ts')
  );
  files.set(
    'adapters/pdf/contractProposals.ts',
    rewriteImports(
      readRepoFile('packages/adapters/src/pdf/contractProposals.ts'),
      'adapters/pdf/contractProposals.ts'
    )
  );

  // Extract interfaces + extractWithOcrFallback from pdf/ocr.ts without node:fs/child_process
  const rawOcr = readRepoFile('packages/adapters/src/pdf/ocr.ts');
  const ocrInterfaces = extractBetweenMarkers(
    rawOcr,
    /export interface OcrPageHookInput/,
    /function defaultCheckBinaryAvailable/,
    'pdf/ocr.ts interfaces'
  );
  const ocrFallbackFn = extractBetweenMarkers(
    rawOcr,
    /\/\*\*\s*\n\s*\* Runs native PDF extraction/,
    null,
    'pdf/ocr.ts extractWithOcrFallback'
  );
  const ocrDenoSource = `import {
  normalizeRunProfile,
  type BoundingBox,
  type RunProfile,
} from '@veriwaste/contracts';
import {
  extractPdfSegments,
  type PdfExtractionResult,
  type PdfNumberedSegment,
} from './parser.js';

${ocrInterfaces.trim()}

export function createOcrHookFromConfig(config: OcrHookConfig = {}): OcrPageHook {
  const profile = normalizeRunProfile(config.runProfile, Boolean(config.replayMode));
  return async (input: OcrPageHookInput): Promise<OcrPageHookOutput> => {
    if (profile.is_replay) {
      return config.replayOcrByPage?.[input.page_number] ?? { segments: [] };
    }
    return { segments: [] };
  };
}

${ocrFallbackFn.trim()}
`;
  files.set('adapters/pdf/ocr.ts', rewriteImports(ocrDenoSource, 'adapters/pdf/ocr.ts'));
  files.set(
    'adapters/pdf/index.ts',
    `${HEADER_COMMENT}export * from './parser.ts';\nexport * from './ocr.ts';\nexport * from './sanitizer.ts';\nexport * from './contractProposals.ts';\n`
  );

  // 5b. Perception (pure TS)
  for (const name of ['scale.ts', 'classifier.ts', 'dedup.ts', 'reconcile.ts', 'index.ts']) {
    const raw = readRepoFile(`packages/adapters/src/perception/${name}`);
    files.set(`adapters/perception/${name}`, rewriteImports(raw, `adapters/perception/${name}`));
  }

  // 5c. Export ZIP (pure JS + node:zlib + node:crypto + node:buffer)
  files.set(
    'adapters/export/zip.ts',
    rewriteImports(readRepoFile('packages/adapters/src/export/zip.ts'), 'adapters/export/zip.ts', {
      prependImports: ["import { Buffer } from 'node:buffer';"],
    })
  );
  files.set(
    'adapters/export/index.ts',
    rewriteImports(readRepoFile('packages/adapters/src/export/index.ts'), 'adapters/export/index.ts')
  );

  // 5d. Storage: pure-JS EXIF/GPS metadata stripper from imageSanitizer.ts + upload/MIME validators from objectStore.ts
  const rawImgSanitizer = readRepoFile('packages/adapters/src/storage/imageSanitizer.ts');
  const imgStripFns = extractBetweenMarkers(
    rawImgSanitizer,
    /\/\*\*\s*\n\s*\* Strips JPEG APP1/,
    /export async function sanitizeImageDerivative/,
    'imageSanitizer.ts strip functions'
  );
  const imgSanitizerDeno = `import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

export interface InMemorySanitizedImage {
  readonly sanitized_bytes: Uint8Array;
  readonly sha256: string;
  readonly byte_size: number;
  readonly exif_stripped: boolean;
  readonly gps_stripped: boolean;
  readonly tool_used: 'pure_js_metadata_strip';
}

${imgStripFns.trim()}

export function sanitizeImageBytesInMemory(
  sourceBytes: Uint8Array,
  mimeType: 'image/jpeg' | 'image/png'
): InMemorySanitizedImage {
  const sanitizedBuf =
    mimeType === 'image/jpeg'
      ? stripJpegMetadataSegments(sourceBytes)
      : stripPngMetadataChunks(sourceBytes);
  const sha256 = createHash('sha256').update(sanitizedBuf).digest('hex');
  return {
    sanitized_bytes: new Uint8Array(sanitizedBuf),
    sha256,
    byte_size: sanitizedBuf.length,
    exif_stripped: true,
    gps_stripped: true,
    tool_used: 'pure_js_metadata_strip',
  };
}
`;
  files.set(
    'adapters/storage/imageSanitizer.ts',
    rewriteImports(imgSanitizerDeno, 'adapters/storage/imageSanitizer.ts')
  );

  const rawObjectStore = readRepoFile('packages/adapters/src/storage/objectStore.ts');
  const mediaHeaderAndDetect = extractBetweenMarkers(
    rawObjectStore,
    /export type SupportedMimeType =/,
    /export interface IngestStreamParams/,
    'objectStore.ts mime & duration validators'
  );
  const verifyUploadIntegrityBlock = extractBetweenMarkers(
    rawObjectStore,
    /export function verifyUploadIntegrity\(/,
    /export interface DownloadTokenClaims/,
    'objectStore.ts verifyUploadIntegrity'
  );
  const normalizeAndMimeCompat = extractBetweenMarkers(
    rawObjectStore,
    /const DEFAULT_MAX_UPLOAD_BYTES =/,
    /export class LocalObjectStore/,
    'objectStore.ts normalizeOrgId & isMimeCompatible'
  );
  const mediaValidationDeno = `import { Buffer } from 'node:buffer';
import { VeriWasteError, type UploadPurpose } from '@veriwaste/contracts';

const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB

${mediaHeaderAndDetect.trim()}

${verifyUploadIntegrityBlock.trim()}

${normalizeAndMimeCompat
  .replace(/const DEFAULT_MAX_UPLOAD_BYTES = 25 \* 1024 \* 1024;[^\n]*\n?/, '')
  .replace('function isMimeCompatible(', 'export function isMimeCompatible(')
  .replace('const MIME_TO_EXTENSION:', 'export const MIME_TO_EXTENSION:')
  .trim()}
`;
  files.set(
    'adapters/storage/mediaValidation.ts',
    rewriteImports(mediaValidationDeno, 'adapters/storage/mediaValidation.ts')
  );
  files.set(
    'adapters/storage/index.ts',
    `${HEADER_COMMENT}export * from './imageSanitizer.ts';\nexport * from './mediaValidation.ts';\n`
  );

  // 5e. Channels (voice + pure-TS policy & delivery reconciliation)
  files.set(
    'adapters/channels/voice.ts',
    rewriteImports(readRepoFile('packages/adapters/src/channels/voice.ts'), 'adapters/channels/voice.ts')
  );

  const rawMailbox = readRepoFile('packages/adapters/src/channels/mailbox.ts');
  const channelPolicyBlock = extractBetweenMarkers(
    rawMailbox,
    /export type ChannelMode =/,
    /export interface LocalMailboxSendParams/,
    'mailbox.ts evaluateChannelPolicy'
  );
  const rawOutbound = readRepoFile('packages/adapters/src/channels/outbound.ts');
  const domainAllowedFn = extractBetweenMarkers(
    rawOutbound,
    /function assertRecipientDomainAllowed\(/,
    /export function createOutboundChannelAdapter/,
    'outbound.ts assertRecipientDomainAllowed'
  );
  const channelPolicyDeno = `import {
  normalizeRunProfile,
  VeriWasteError,
  type OutboundPolicy,
  type RunProfile,
  type RecipientChannel,
} from '@veriwaste/contracts';

${channelPolicyBlock.trim()}

${domainAllowedFn.replace('function assertRecipientDomainAllowed(', 'export function assertRecipientDomainAllowed(').trim()}
`;
  files.set(
    'adapters/channels/policy.ts',
    rewriteImports(channelPolicyDeno, 'adapters/channels/policy.ts')
  );
  files.set(
    'adapters/channels/index.ts',
    `${HEADER_COMMENT}export * from './voice.ts';\nexport * from './policy.ts';\n`
  );

  // 5f. Tariffs (Apify MCP URL allowlist & diffing)
  files.set(
    'adapters/tariffs/apifyMcp.ts',
    rewriteImports(readRepoFile('packages/adapters/src/tariffs/apifyMcp.ts'), 'adapters/tariffs/apifyMcp.ts', {
      prependImports: ["import { Buffer } from 'node:buffer';", "import process from 'node:process';"],
    })
  );
  files.set(
    'adapters/tariffs/index.ts',
    rewriteImports(readRepoFile('packages/adapters/src/tariffs/index.ts'), 'adapters/tariffs/index.ts')
  );

  files.set(
    'adapters/index.ts',
    `${HEADER_COMMENT}export * from './pdf/index.ts';\nexport * from './perception/index.ts';\nexport * from './export/index.ts';\nexport * from './storage/index.ts';\nexport * from './channels/index.ts';\nexport * from './tariffs/index.ts';\n`
  );

  // 6. Native Base44 RBAC helper (fail-closed SPEC §3.5)
  files.set(
    'rbac.ts',
    `${HEADER_COMMENT}import {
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
  return \`\${hex.slice(0, 8)}-\${hex.slice(8, 12)}-4\${hex.slice(13, 16)}-8\${hex.slice(17, 20)}-\${hex.slice(20, 32)}\`;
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
  return deriveDeterministicUuid(\`\${user.id}:\${user.email.trim().toLowerCase()}\`);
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
`
  );

  // 7. Error & HTTP response helpers
  files.set(
    'errors.ts',
    `${HEADER_COMMENT}import {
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
`
  );

  // 8. DTO & deterministic Base44 record helpers
  files.set(
    'dto.ts',
    `${HEADER_COMMENT}export interface Base44RecordLike {
  readonly id?: string;
  readonly vw_id?: string;
  readonly created_date?: string;
  readonly updated_date?: string;
  readonly created_by?: string;
  readonly created_by_id?: string;
  readonly is_sample?: boolean;
}

export function toDtoId(record: Base44RecordLike): string {
  return record.vw_id ?? record.id ?? '';
}

export function stripBase44Meta<T extends Base44RecordLike>(
  record: T
): Omit<T, 'created_date' | 'updated_date' | 'created_by' | 'created_by_id' | 'is_sample'> {
  const {
    created_date: _cd,
    updated_date: _ud,
    created_by: _cb,
    created_by_id: _cbi,
    is_sample: _is,
    ...rest
  } = record;
  return rest;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayLocalDate(timezone = 'America/Los_Angeles', date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return \`\${year}-\${month}-\${day}\`;
}

export async function sha256HexAsync(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
`
  );

  return files;
}

function listFilesRecursive(dir, base = dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, base));
    } else if (entry.isFile()) {
      results.push(relative(base, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const expectedFiles = buildGeneratedFiles();

  if (checkOnly) {
    const existingFiles = new Set(listFilesRecursive(SHARED_DIR));
    const diffs = [];

    for (const [relPath, expectedContent] of expectedFiles.entries()) {
      const fullPath = join(SHARED_DIR, relPath);
      if (!existsSync(fullPath)) {
        diffs.push(`MISSING: base44/shared/${relPath}`);
        continue;
      }
      const actualContent = readFileSync(fullPath, 'utf8');
      if (actualContent !== expectedContent) {
        diffs.push(`DRIFT: base44/shared/${relPath}`);
      }
      existingFiles.delete(relPath);
    }

    for (const extra of existingFiles) {
      diffs.push(`EXTRA: base44/shared/${extra}`);
    }

    if (diffs.length > 0) {
      console.error(`base44/shared drift detected (${diffs.length} issues):`);
      for (const d of diffs) console.error(`  - ${d}`);
      process.exit(1);
    }
    console.log(`OK: ${expectedFiles.size} base44/shared files verified in sync with zero drift.`);
    return;
  }

  // Clean and write all files
  rmSync(SHARED_DIR, { recursive: true, force: true });
  mkdirSync(SHARED_DIR, { recursive: true });

  for (const [relPath, content] of expectedFiles.entries()) {
    const fullPath = join(SHARED_DIR, relPath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, 'utf8');
  }

  console.log(`Synced ${expectedFiles.size} files into base44/shared/.`);
}

main();
