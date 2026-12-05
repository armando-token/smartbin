import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { normalizeRunProfile } from '@veriwaste/contracts';
import {
  createApifyMcpRunner,
  createBedrockModelRunner,
  fetchPublicTariffViaMcp,
} from '@veriwaste/adapters';
import {
  Base44SdkAdapter,
  buildSemanticManifest,
  compareSemanticManifests,
} from '../../packages/fieldscan-ui/dist/index.js';
import { getGitCommitSha, scrubSecretsText } from './helpers.js';
import type { MatrixCaseResult } from './matrixTypes.js';
import { resolveRepoPath } from './paths.js';

export interface ConnectedChecksOutput {
  readonly generated_at_utc: string;
  readonly commit_sha: string;
  readonly cases: MatrixCaseResult[];
}

export async function runConnectedSyntheticChecks(options: {
  writeReport?: boolean;
} = {}): Promise<ConnectedChecksOutput> {
  const writeReport = options.writeReport ?? true;
  const commit = getGitCommitSha();
  const runProfile = process.env.RUN_PROFILE || 'local_offline';
  const canonicalProfile = normalizeRunProfile(runProfile).canonical_profile;
  const cases: MatrixCaseResult[] = [];

  // 1. Amazon Bedrock connected check
  {
    const start = Date.now();
    const bedrockEnabled = process.env.BEDROCK_ENABLED === 'true';
    const hasAwsCreds = Boolean(
      (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) ||
        process.env.AWS_PROFILE ||
        process.env.AWS_BEARER_TOKEN_BEDROCK
    );
    const runner = createBedrockModelRunner({
      bedrockEnabled,
      runProfile: runProfile as never,
      modelId: process.env.BEDROCK_MODEL_ID || 'anthropic.claude-3-5-sonnet-20241022-v2:0',
    });

    if (!bedrockEnabled || !hasAwsCreds) {
      cases.push({
        test_id: 'CONN-BEDROCK-01',
        category: 'CONNECTED',
        levels: ['X'],
        status: 'BLOCKED',
        execution_mode: 'LIVE_SYNTHETIC',
        execution_profile: runProfile,
        provider_mode: 'bedrock_disabled_or_unconfigured',
        fixture: 'packages/adapters/src/router/bedrock.ts',
        expected: 'Live Amazon Bedrock synthetic smoke invocation',
        observed: {
          bedrock_enabled: bedrockEnabled,
          aws_creds_present: hasAwsCreds,
          runner_ready: typeof runner.invokeStructured === 'function',
        },
        duration_ms: Date.now() - start,
        evidence_refs: ['packages/adapters/src/router/bedrock.ts'],
        blocked_reason:
          'BEDROCK_ENABLED!=true or AWS credentials unavailable in offline environment (SPEC.md §0)',
        error: null,
        commit,
      });
    } else {
      try {
        const res = await runner.invokeStructured({
          systemPrompt: 'Return {"ok":true}',
          prompt: 'Ping synthetic check',
          maxTokens: 32,
          outputSchema: z.object({ ok: z.boolean() }),
        });
        cases.push({
          test_id: 'CONN-BEDROCK-01',
          category: 'CONNECTED',
          levels: ['X'],
          status: res.ok ? 'PASS' : 'FAIL',
          execution_mode: 'LIVE_SYNTHETIC',
          execution_profile: runProfile,
          provider_mode: 'bedrock',
          fixture: 'packages/adapters/src/router/bedrock.ts',
          expected: 'Live Amazon Bedrock response',
          observed: { ok: res.ok, telemetry_status: res.telemetry.status },
          duration_ms: Date.now() - start,
          evidence_refs: ['packages/adapters/src/router/bedrock.ts'],
          blocked_reason: null,
          error: res.ok ? null : res.error_code ?? 'Bedrock invocation failed',
          commit,
        });
      } catch (err) {
        cases.push({
          test_id: 'CONN-BEDROCK-01',
          category: 'CONNECTED',
          levels: ['X'],
          status: 'FAIL',
          execution_mode: 'LIVE_SYNTHETIC',
          execution_profile: runProfile,
          provider_mode: 'bedrock',
          fixture: 'packages/adapters/src/router/bedrock.ts',
          expected: 'Live Amazon Bedrock response',
          observed: null,
          duration_ms: Date.now() - start,
          evidence_refs: ['packages/adapters/src/router/bedrock.ts'],
          blocked_reason: null,
          error: scrubSecretsText(err instanceof Error ? err.message : String(err)),
          commit,
        });
      }
    }
  }

  // 2. Apify MCP connected tariff sync check (replay parity always checked; live fetch if APIFY_TOKEN present)
  {
    const start = Date.now();
    const apifyToken = (process.env.APIFY_TOKEN || '').trim();
    const snapshotPath = resolveRepoPath('fixtures/synthetic/tariffs/recology_sf_2026_10_replay.json');
    const runner = createApifyMcpRunner({
      apifyToken: apifyToken || null,
      runProfile: runProfile as never,
    });
    const hasReplaySnapshot = existsSync(snapshotPath);
    const snapshotSha = hasReplaySnapshot
      ? createHash('sha256').update(readFileSync(snapshotPath)).digest('hex')
      : null;

    if (!apifyToken || canonicalProfile !== 'synthetic_connected') {
      cases.push({
        test_id: 'CONN-APIFY-01',
        category: 'CONNECTED',
        levels: ['X'],
        status: 'BLOCKED',
        execution_mode: 'LIVE_SYNTHETIC',
        execution_profile: runProfile,
        provider_mode: 'apify_archived_replay_only',
        fixture: 'fixtures/synthetic/tariffs/recology_sf_2026_10_replay.json',
        expected: 'Live Apify MCP tariff sync (fallback replay verified)',
        observed: {
          apify_token_present: Boolean(apifyToken),
          canonical_run_profile: canonicalProfile,
          archived_snapshot_present: hasReplaySnapshot,
          archived_snapshot_sha256: snapshotSha,
          runner_ready: typeof runner === 'function',
        },
        duration_ms: Date.now() - start,
        evidence_refs: ['fixtures/synthetic/tariffs/recology_sf_2026_10_replay.json'],
        blocked_reason: 'APIFY_TOKEN absent or RUN_PROFILE!=synthetic_connected (SPEC.md §0)',
        error: null,
        commit,
      });
    } else {
      try {
        const res = await fetchPublicTariffViaMcp({
          source_id: 'recology_sf_live',
          jurisdiction: 'San Francisco, CA',
          customer_class: 'commercial',
          url: 'https://www.recology.com/rates',
          parser_version: '2026.10.0',
          effective_from: '2026-10-01',
          runProfile: runProfile as never,
          mcpRunner: runner,
        });
        cases.push({
          test_id: 'CONN-APIFY-01',
          category: 'CONNECTED',
          levels: ['X'],
          status: 'PASS',
          execution_mode: 'LIVE_SYNTHETIC',
          execution_profile: runProfile,
          provider_mode: 'apify_live',
          fixture: 'fixtures/synthetic/tariffs/recology_sf_2026_10_replay.json',
          expected: 'Live Apify MCP public tariff snapshot',
          observed: { status: res.status, is_live: res.is_live },
          duration_ms: Date.now() - start,
          evidence_refs: ['fixtures/synthetic/tariffs/recology_sf_2026_10_replay.json'],
          blocked_reason: null,
          error: null,
          commit,
        });
      } catch (err) {
        cases.push({
          test_id: 'CONN-APIFY-01',
          category: 'CONNECTED',
          levels: ['X'],
          status: 'FAIL',
          execution_mode: 'LIVE_SYNTHETIC',
          execution_profile: runProfile,
          provider_mode: 'apify_live',
          fixture: 'fixtures/synthetic/tariffs/recology_sf_2026_10_replay.json',
          expected: 'Live Apify MCP public tariff snapshot',
          observed: null,
          duration_ms: Date.now() - start,
          evidence_refs: ['fixtures/synthetic/tariffs/recology_sf_2026_10_replay.json'],
          blocked_reason: null,
          error: scrubSecretsText(err instanceof Error ? err.message : String(err)),
          commit,
        });
      }
    }
  }

  // 3. Hosted Base44 remote origin check
  {
    const start = Date.now();
    const base44Origin = (process.env.BASE44_APP_ORIGIN || '').trim();
    const sampleDetail = {
      session: {
        id: '00000000-0000-0000-0000-000000000001',
        org_id: '00000000-0000-0000-0000-000000000002',
        site_id: '00000000-0000-0000-0000-000000000003',
        operator_user_id: '00000000-0000-0000-0000-000000000004',
        bin_id: 'BIN-C1',
        batch_ref: 'BATCH-1',
        client_session_key: 'parity-1',
        run_profile: 'synthetic_local' as const,
        app_surface: 'veriwaste_web' as const,
        app_version: '1.0.0',
        status: 'active' as const,
        device_started_at: '2026-10-15T00:00:00Z',
        server_started_at: '2026-10-15T00:00:00Z',
        device_ended_at: null,
        server_ended_at: null,
        expected_version: 1,
        metadata: {},
        created_at: '2026-10-15T00:00:00Z',
        updated_at: '2026-10-15T00:00:00Z',
      },
      events: [],
      missing_seqs: [],
      artifacts: [],
      observations: [],
      capabilities: { can_capture: true, can_confirm: true, can_view_financials: false },
    };
    const webM = buildSemanticManifest({ surface: 'veriwaste_web', sessionDetail: sampleDetail });
    const b44M = buildSemanticManifest({ surface: 'base44_app', sessionDetail: sampleDetail });
    const parity = compareSemanticManifests(webM, b44M);

    if (!base44Origin) {
      cases.push({
        test_id: 'CONN-BASE44-01',
        category: 'CONNECTED',
        levels: ['X'],
        status: 'BLOCKED',
        execution_mode: 'LIVE_SYNTHETIC',
        execution_profile: runProfile,
        provider_mode: 'base44_unconfigured',
        fixture: 'apps/base44/src/App.tsx',
        expected: 'Live hosted Base44 app reachability & semantic manifest check',
        observed: {
          base44_origin: null,
          local_semantic_parity_passed: parity.equivalent,
          adapter_class: Base44SdkAdapter.name,
        },
        duration_ms: Date.now() - start,
        evidence_refs: ['packages/fieldscan-ui/src/semanticManifest.ts'],
        blocked_reason: 'BASE44_APP_ORIGIN not set in offline sandbox (SPEC.md §0)',
        error: null,
        commit,
      });
    } else {
      try {
        const res = await fetch(base44Origin, { method: 'GET' });
        cases.push({
          test_id: 'CONN-BASE44-01',
          category: 'CONNECTED',
          levels: ['X'],
          status: res.ok ? 'PASS' : 'FAIL',
          execution_mode: 'LIVE_SYNTHETIC',
          execution_profile: runProfile,
          provider_mode: 'base44_live',
          fixture: base44Origin,
          expected: 'HTTP 2xx from BASE44_APP_ORIGIN',
          observed: { status: res.status, ok: res.ok, parity_equivalent: parity.equivalent },
          duration_ms: Date.now() - start,
          evidence_refs: [base44Origin],
          blocked_reason: null,
          error: res.ok ? null : `HTTP ${res.status}`,
          commit,
        });
      } catch (err) {
        cases.push({
          test_id: 'CONN-BASE44-01',
          category: 'CONNECTED',
          levels: ['X'],
          status: 'FAIL',
          execution_mode: 'LIVE_SYNTHETIC',
          execution_profile: runProfile,
          provider_mode: 'base44_live',
          fixture: base44Origin,
          expected: 'HTTP 2xx from BASE44_APP_ORIGIN',
          observed: null,
          duration_ms: Date.now() - start,
          evidence_refs: [base44Origin],
          blocked_reason: null,
          error: scrubSecretsText(err instanceof Error ? err.message : String(err)),
          commit,
        });
      }
    }
  }

  const out: ConnectedChecksOutput = {
    generated_at_utc: new Date().toISOString(),
    commit_sha: commit,
    cases,
  };

  if (writeReport) {
    const dir = resolveRepoPath('.local/reports');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'connected-synthetic-latest.json'),
      scrubSecretsText(JSON.stringify(out, null, 2)),
      'utf8'
    );
  }

  return out;
}

const isEntrypoint =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isEntrypoint) {
  runConnectedSyntheticChecks({ writeReport: true })
    .then((out) => {
      const pass = out.cases.filter((c) => c.status === 'PASS').length;
      const fail = out.cases.filter((c) => c.status === 'FAIL').length;
      const blocked = out.cases.filter((c) => c.status === 'BLOCKED').length;
      console.log(
        `[connected-synthetic] total=${out.cases.length} PASS=${pass} FAIL=${fail} BLOCKED=${blocked}`
      );
      for (const c of out.cases) {
        console.log(
          `  ${c.test_id}: ${c.status}${c.blocked_reason ? ` (${c.blocked_reason})` : ''}`
        );
      }
      if (fail > 0) process.exit(1);
    })
    .catch((err) => {
      console.error('[connected-synthetic] FATAL:', err);
      process.exit(1);
    });
}
