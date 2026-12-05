import { z } from 'zod';

export const MatrixStatusSchema = z.enum(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN']);
export type MatrixStatus = z.infer<typeof MatrixStatusSchema>;

export const ExecutionModeSchema = z.enum(['SIMULATED', 'LIVE_SYNTHETIC']);
export type ExecutionMode = z.infer<typeof ExecutionModeSchema>;

export const MatrixCaseResultSchema = z.object({
  test_id: z.string().min(1),
  category: z.enum(['E01_E20', 'FIN', 'CAM', 'ZW', 'INT', 'B44', 'WALKTHROUGH', 'CONNECTED', 'CIERRE']),
  levels: z.array(z.enum(['U', 'I', 'B', 'D', 'X', 'M'])).min(1),
  status: MatrixStatusSchema,
  execution_mode: ExecutionModeSchema,
  execution_profile: z.string().min(1),
  provider_mode: z.string().min(1),
  fixture: z.string().min(1),
  expected: z.unknown(),
  observed: z.unknown(),
  duration_ms: z.number().nonnegative(),
  evidence_refs: z.array(z.string()),
  blocked_reason: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  commit: z.string().min(1),
});
export type MatrixCaseResult = z.infer<typeof MatrixCaseResultSchema>;

export interface Cam22BenchmarkReport {
  readonly schema_version: '1.0.0';
  readonly generated_at_utc: string;
  readonly execution_mode: ExecutionMode;
  readonly sample_size_per_arm: number;
  readonly order_design: 'AB_BA_alternating';
  readonly manual_arm: {
    readonly p50_operator_ms: number;
    readonly p95_operator_ms: number;
    readonly median_seconds_to_first_observation: number;
    readonly median_interactions: number;
    readonly capture_retries: number;
    readonly abstention_rate: number;
    readonly confirmed_weight_unit_error_rate: number;
    readonly link_errors: number;
  };
  readonly assisted_arm: {
    readonly p50_operator_ms: number;
    readonly p95_operator_ms: number;
    readonly median_seconds_to_first_observation: number;
    readonly median_interactions: number;
    readonly capture_retries: number;
    readonly abstention_rate: number;
    readonly confirmed_weight_unit_error_rate: number;
    readonly link_errors: number;
  };
  readonly median_time_reduction_pct: number;
  readonly zero_confirmed_weight_unit_errors: boolean;
  readonly device_rows_status: ReadonlyArray<{
    readonly device: string;
    readonly status: MatrixStatus;
    readonly execution_mode: ExecutionMode;
    readonly reason: string | null;
  }>;
}

export interface Int17LoadReport {
  readonly schema_version: '1.0.0';
  readonly generated_at_utc: string;
  readonly inference_delay_ms: number;
  readonly phase_3_sessions: {
    readonly concurrent_sessions: 3;
    readonly events_submitted: number;
    readonly events_accepted: number;
    readonly queue_p50_ms: number;
    readonly queue_p95_ms: number;
    readonly retries: number;
  };
  readonly phase_5_sessions: {
    readonly concurrent_sessions: 5;
    readonly events_submitted: number;
    readonly events_accepted: number;
    readonly queue_p50_ms: number;
    readonly queue_p95_ms: number;
    readonly retries: number;
  };
  readonly peak_rss_mb: number;
  readonly cpu_user_ms: number;
  readonly cpu_system_ms: number;
  readonly throughput_events_per_sec: number;
  readonly backlog_drain_ms: number;
  readonly lost_confirmed_events: number;
  readonly passed: boolean;
}

export interface Int16RestoreReport {
  readonly schema_version: '1.0.0';
  readonly generated_at_utc: string;
  readonly dispatch_enabled: false;
  readonly backup_id: string;
  readonly restored_table_count: number;
  readonly required_m01_m04_tables_verified: readonly string[];
  readonly row_count_parity_passed: boolean;
  readonly digest_parity_passed: boolean;
  readonly rls_isolation_passed: boolean;
  readonly outbox_dispatching_count: number;
  readonly enospc_failed_cleanly: boolean;
  readonly enospc_left_manifest: boolean;
  readonly interrupted_left_manifest: boolean;
  readonly passed: boolean;
}

export const AuditBundleManifestSchema = z.object({
  schema_version: z.literal('1.0.0'),
  run_id: z.string().min(1),
  generated_at_utc: z.string().min(1),
  commit_sha: z.string().min(1),
  run_profile: z.string().min(1),
  canonical_run_profile: z.string().min(1),
  pinned_clock_utc: z.string().min(1),
  fixtures_origin: z.literal('synthetic'),
  fixtures_seed: z.number().int().positive(),
  rulesets_sha256: z.record(z.string()),
  summary: z.object({
    total_unique: z.number().int().nonnegative(),
    pass_count: z.number().int().nonnegative(),
    fail_count: z.number().int().nonnegative(),
    blocked_count: z.number().int().nonnegative(),
    not_run_count: z.number().int().nonnegative(),
    simulated_count: z.number().int().nonnegative(),
    live_synthetic_count: z.number().int().nonnegative(),
    by_category: z.record(
      z.object({
        total: z.number().int().nonnegative(),
        pass: z.number().int().nonnegative(),
        fail: z.number().int().nonnegative(),
        blocked: z.number().int().nonnegative(),
        not_run: z.number().int().nonnegative(),
      })
    ),
  }),
  artifacts: z.array(z.string()),
  scrubbed_secrets_verified: z.literal(true),
});
export type AuditBundleManifest = z.infer<typeof AuditBundleManifestSchema>;
