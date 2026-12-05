import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeRunProfile,
  type CanonicalRunProfile,
  type LegacyRunProfile,
  type RunProfile as UnifiedRunProfile,
} from '@veriwaste/contracts';

export type RunProfile = LegacyRunProfile;
export type { CanonicalRunProfile, LegacyRunProfile, UnifiedRunProfile };
export type ChannelMode = 'local_mailbox' | 'live_restricted';

export interface ApiConfig {
  readonly port: number;
  readonly host: string;
  readonly databaseUrl: string;
  readonly objectRoot: string;
  readonly runProfile: LegacyRunProfile;
  readonly canonicalRunProfile: CanonicalRunProfile;
  readonly rawRunProfile: UnifiedRunProfile;
  readonly replayMode: boolean;
  readonly dispatchEnabled: boolean;
  readonly channelMode: ChannelMode;
  readonly localModelUrl: string | null;
  readonly allowedPublicHosts: readonly string[];
  readonly allowedSourceHosts: readonly string[];
  readonly allowedRecipientDomains: readonly string[];
  readonly base44AppOrigins: readonly string[];
  readonly bedrockEnabled: boolean;
  readonly awsRegion: string;
  readonly bedrockModelId: string | null;
  readonly apifyToken: string | null;
  readonly cronCatchupDays: number;
  readonly maxFieldMediaDurationMs: number;
  readonly clockSkewWarningMs: number;
  readonly inferenceDelayMs: number;
  readonly maxUploadBytes: number;
  readonly maxJobCostUsd: number;
  readonly orgDailyBudgetUsd: number;
  readonly sessionSecret: string;
  readonly downloadTokenSecret: string;
  readonly tz: string;
}

function findRepoRoot(): string {
  const start = dirname(fileURLToPath(import.meta.url));
  let cur = resolve(start);
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(join(cur, 'pnpm-workspace.yaml'))) {
      return cur;
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return process.cwd();
}

export function resolvePathFromRepo(p: string): string {
  if (p.startsWith('/')) return p;
  return resolve(findRepoRoot(), p);
}

function parseCsvList(raw: string | undefined): string[] {
  return (raw || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const databaseUrl =
    env.DATABASE_URL ||
    'postgres://veriwaste_app:veriwaste_app_dev@127.0.0.1:55432/veriwaste';

  // Enforce runtime safety: apps/api MUST NEVER connect as veriwaste_migrator
  const parsedDb = new URL(databaseUrl);
  if (decodeURIComponent(parsedDb.username) === 'veriwaste_migrator') {
    throw new Error('SECURITY VIOLATION: apps/api must connect as veriwaste_app, never veriwaste_migrator');
  }

  const rawObjectRoot = env.OBJECT_ROOT || '.local/objects';
  const objectRoot = resolvePathFromRepo(rawObjectRoot);

  const normalizedProfile = normalizeRunProfile(env.RUN_PROFILE, env.REPLAY_MODE === 'true');
  const rawRunProfile = (env.RUN_PROFILE?.trim() || 'local_offline') as UnifiedRunProfile;
  const channelMode = (env.CHANNEL_MODE as ChannelMode) || 'local_mailbox';

  const defaultHosts = 'www.recology.com,www.sfenvironment.org';
  const allowedPublicHosts = parseCsvList(env.ALLOWED_PUBLIC_HOSTS || defaultHosts);
  const allowedSourceHosts = parseCsvList(
    env.ALLOWED_SOURCE_HOSTS || env.ALLOWED_PUBLIC_HOSTS || defaultHosts
  );
  const allowedRecipientDomains = parseCsvList(
    env.ALLOWED_RECIPIENT_DOMAINS || 'recology.example,smartwaste.example,veriwaste.local'
  );
  const base44AppOrigins = parseCsvList(env.BASE44_APP_ORIGIN);

  return {
    port: Number(env.API_PORT || 3001),
    host: env.API_HOST || '127.0.0.1',
    databaseUrl,
    objectRoot,
    runProfile: normalizedProfile.legacy_profile,
    canonicalRunProfile: normalizedProfile.canonical_profile,
    rawRunProfile,
    replayMode: normalizedProfile.is_replay,
    dispatchEnabled: env.DISPATCH_ENABLED !== 'false',
    channelMode,
    localModelUrl: env.LOCAL_MODEL_URL?.trim() ? env.LOCAL_MODEL_URL.trim() : null,
    allowedPublicHosts,
    allowedSourceHosts,
    allowedRecipientDomains,
    base44AppOrigins,
    bedrockEnabled:
      env.BEDROCK_ENABLED === 'true' &&
      !normalizedProfile.is_replay &&
      normalizedProfile.canonical_profile !== 'synthetic_local',
    awsRegion: env.AWS_REGION?.trim() || 'us-west-2',
    bedrockModelId: env.BEDROCK_MODEL_ID?.trim() ? env.BEDROCK_MODEL_ID.trim() : null,
    apifyToken: env.APIFY_TOKEN?.trim() ? env.APIFY_TOKEN.trim() : null,
    cronCatchupDays: Number(env.CRON_CATCHUP_DAYS || 3),
    maxFieldMediaDurationMs: Number(env.MAX_FIELD_MEDIA_DURATION_MS || 180_000),
    clockSkewWarningMs: Number(env.CLOCK_SKEW_WARNING_MS || 120_000),
    inferenceDelayMs: Number(env.INFERENCE_DELAY_MS || 0),
    maxUploadBytes: Number(env.MAX_UPLOAD_BYTES || 25 * 1024 * 1024),
    maxJobCostUsd: Number(env.MAX_JOB_COST_USD || 0.5),
    orgDailyBudgetUsd: Number(env.ORG_DAILY_BUDGET_USD || 10.0),
    sessionSecret: env.SESSION_SECRET || 'veriwaste-local-dev-session-secret-v1',
    downloadTokenSecret: env.DOWNLOAD_TOKEN_SECRET || 'veriwaste-local-dev-download-secret-v1',
    tz: env.TZ || 'America/Los_Angeles',
  };
}
