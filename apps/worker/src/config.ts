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

export interface WorkerConfig {
  readonly workerId: string;
  readonly databaseUrl: string;
  readonly objectRoot: string;
  readonly mailboxLogPath: string;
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
  readonly maxJobCostUsd: number;
  readonly orgDailyBudgetUsd: number;
  readonly inferenceConcurrency: number;
  readonly leaseSeconds: number;
  readonly pollIntervalMs: number;
  readonly heartbeatIntervalMs: number;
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

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const databaseUrl =
    env.DATABASE_URL ||
    'postgres://veriwaste_app:veriwaste_app_dev@127.0.0.1:55432/veriwaste';

  const parsedDb = new URL(databaseUrl);
  if (decodeURIComponent(parsedDb.username) === 'veriwaste_migrator') {
    throw new Error(
      'SECURITY VIOLATION: apps/worker must connect as veriwaste_app, never veriwaste_migrator'
    );
  }

  const objectRoot = resolvePathFromRepo(env.OBJECT_ROOT || '.local/objects');
  const mailboxLogPath = env.MAILBOX_LOG_PATH
    ? resolvePathFromRepo(env.MAILBOX_LOG_PATH)
    : join(objectRoot, 'mailbox.ndjson');

  const normalizedProfile = normalizeRunProfile(env.RUN_PROFILE, env.REPLAY_MODE === 'true');
  const rawRunProfile = (env.RUN_PROFILE?.trim() || 'local_offline') as UnifiedRunProfile;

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
    workerId: env.WORKER_ID || `worker-${process.pid}`,
    databaseUrl,
    objectRoot,
    mailboxLogPath,
    runProfile: normalizedProfile.legacy_profile,
    canonicalRunProfile: normalizedProfile.canonical_profile,
    rawRunProfile,
    replayMode: normalizedProfile.is_replay,
    dispatchEnabled: env.DISPATCH_ENABLED !== 'false',
    channelMode: (env.CHANNEL_MODE as ChannelMode) || 'local_mailbox',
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
    maxJobCostUsd: Number(env.MAX_JOB_COST_USD || 0.5),
    orgDailyBudgetUsd: Number(env.ORG_DAILY_BUDGET_USD || 10.0),
    inferenceConcurrency: Number(env.INFERENCE_CONCURRENCY || 1),
    leaseSeconds: Number(env.WORKER_LEASE_SECONDS || 30),
    pollIntervalMs: Number(env.WORKER_POLL_MS || 500),
    heartbeatIntervalMs: Number(env.WORKER_HEARTBEAT_MS || 10_000),
    tz: env.TZ || 'America/Los_Angeles',
  };
}
