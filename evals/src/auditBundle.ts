import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeRunProfile } from '@veriwaste/contracts';
import {
  buildSemanticManifest,
  compareSemanticManifests,
} from '../../packages/fieldscan-ui/dist/index.js';
import { runFullSyntheticAcceptance } from './acceptanceMatrix.js';
import { runConnectedSyntheticChecks } from './connectedChecks.js';
import { getGitCommitSha, renderJunitXml, scrubSecretsText } from './helpers.js';
import {
  AuditBundleManifestSchema,
  type AuditBundleManifest,
  type MatrixCaseResult,
} from './matrixTypes.js';
import { getFixturesRoot, resolveRepoPath } from './paths.js';
import { runFullEval } from './runEval.js';
import { verifySyntheticFixtures } from './verifyFixtures.js';

function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function csvEscape(v: unknown): string {
  const s = scrubSecretsText(String(v ?? ''));
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function generateSyntheticAuditBundle(): Promise<{
  bundleDir: string;
  manifest: AuditBundleManifest;
}> {
  const runId = 'latest';
  const rawBundleRoot = resolveRepoPath('synthetic-audit');
  const bundleDir = join(rawBundleRoot, runId);
  rmSync(bundleDir, { recursive: true, force: true });
  for (const sub of ['', 'baselines', 'manifests', 'artifacts', 'restore']) {
    mkdirSync(sub ? join(bundleDir, sub) : bundleDir, { recursive: true });
  }

  const commit = getGitCommitSha();
  const rawProfile = process.env.RUN_PROFILE || 'local_offline';
  const canonicalProfile = normalizeRunProfile(rawProfile).canonical_profile;

  // 1. Verify synthetic fixtures & oracle separation
  const fixturesSummary = verifySyntheticFixtures();
  const topFixtureManifest = JSON.parse(
    readFileSync(join(getFixturesRoot(), 'manifest.json'), 'utf8')
  ) as {
    seed: number;
    pinned_clock_utc: string;
    origin: 'synthetic';
  };

  // 2. Execute E01-E20 + M1 bench + Arena suite
  const evalRep = await runFullEval();
  const evalCases: MatrixCaseResult[] = evalRep.cases.map((c) => ({
    test_id: c.id,
    category: 'E01_E20',
    levels: ['I'],
    status: c.passed ? 'PASS' : 'FAIL',
    execution_mode: 'SIMULATED',
    execution_profile: rawProfile,
    provider_mode: evalRep.bench_m1.model_status === 'ok' ? 'local_ollama' : 'deterministic_offline',
    fixture: 'evals/src/evalCases.ts',
    expected: 'PASS',
    observed: { details: c.details },
    duration_ms: c.duration_ms,
    evidence_refs: ['.local/reports/eval-latest.json'],
    blocked_reason: null,
    error: c.error ? scrubSecretsText(c.error) : null,
    commit,
  }));

  // 3. Execute Full Matrix (FIN/CAM/ZW/INT/B44/Walkthroughs A-D/CAM-22/INT-16/INT-17)
  const matrixOut = await runFullSyntheticAcceptance({ writeReports: true });

  // 4. Execute Connected Checks (explicit BLOCKED if external creds/origins absent)
  const connOut = await runConnectedSyntheticChecks({ writeReport: true });

  // Deduplicate by test_id while preserving deterministic order
  const allCasesRaw = [...evalCases, ...matrixOut.cases, ...connOut.cases];
  const dedupedMap = new Map<string, MatrixCaseResult>();
  for (const item of allCasesRaw) {
    dedupedMap.set(item.test_id, item);
  }
  const allCases = Array.from(dedupedMap.values());

  // Compute ruleset SHA-256 hashes
  const rulesetDir = resolveRepoPath('config/rulesets');
  const rulesetsSha: Record<string, string> = {};
  for (const file of readdirSync(rulesetDir).sort()) {
    if (file.endsWith('.json')) {
      rulesetsSha[file] = sha256File(join(rulesetDir, file));
    }
  }

  // Write baselines
  writeFileSync(
    join(bundleDir, 'baselines/cam22-benchmark.json'),
    JSON.stringify(matrixOut.cam22, null, 2) + '\n',
    'utf8'
  );
  writeFileSync(
    join(bundleDir, 'baselines/int17-load.json'),
    JSON.stringify(matrixOut.int17, null, 2) + '\n',
    'utf8'
  );
  writeFileSync(
    join(bundleDir, 'baselines/bench-m1.json'),
    JSON.stringify(evalRep.bench_m1, null, 2) + '\n',
    'utf8'
  );
  writeFileSync(
    join(bundleDir, 'restore/int16-restore.json'),
    JSON.stringify(matrixOut.int16, null, 2) + '\n',
    'utf8'
  );

  // Write manifests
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
  const webM = buildSemanticManifest({
    surface: 'veriwaste_web',
    sessionDetail: sampleDetail,
  });
  const b44M = buildSemanticManifest({
    surface: 'base44_app',
    sessionDetail: sampleDetail,
  });
  const parity = compareSemanticManifests(webM, b44M);
  assert.equal(parity.equivalent, true);

  writeFileSync(
    join(bundleDir, 'manifests/fixtures-manifest.json'),
    JSON.stringify(fixturesSummary, null, 2) + '\n',
    'utf8'
  );
  writeFileSync(
    join(bundleDir, 'manifests/semantic-parity.json'),
    JSON.stringify({ web: webM, base44: b44M, parity }, null, 2) + '\n',
    'utf8'
  );
  writeFileSync(
    join(bundleDir, 'manifests/rulesets-sha256.json'),
    JSON.stringify(rulesetsSha, null, 2) + '\n',
    'utf8'
  );

  // Write artifact logs (scrubbed)
  writeFileSync(
    join(bundleDir, 'artifacts/fixtures-verify.log'),
    `verified_files=${fixturesSummary.verified_files_count} oracle_separation=${fixturesSummary.oracle_separation_passed} holdout_coverage=${fixturesSummary.holdout_coverage_passed}\n`,
    'utf8'
  );
  writeFileSync(
    join(bundleDir, 'artifacts/eval-summary.log'),
    scrubSecretsText(
      evalRep.cases
        .map((c) => `${c.id}\t${c.passed ? 'PASS' : 'FAIL'}\t${c.duration_ms}ms\t${c.details}`)
        .join('\n') + '\n'
    ),
    'utf8'
  );
  writeFileSync(
    join(bundleDir, 'artifacts/e2e-summary.log'),
    scrubSecretsText(
      allCases
        .map((c) => `${c.test_id}\t${c.category}\t${c.status}\t${c.execution_mode}\t${c.duration_ms}ms`)
        .join('\n') + '\n'
    ),
    'utf8'
  );

  // Write device-matrix.csv
  const deviceLines = ['test_id,device,execution_mode,status,reason'];
  for (const row of matrixOut.device_matrix_rows) {
    deviceLines.push(
      [row.test_id, row.device, row.mode, row.status, row.reason].map(csvEscape).join(',')
    );
  }
  writeFileSync(join(bundleDir, 'device-matrix.csv'), deviceLines.join('\n') + '\n', 'utf8');

  // Write defects.csv (verified resolved defects + blocked external dependencies)
  const defectRows: Array<[string, string, string, string]> = [
    ['DEF-01', 'resolved', 'CRITICAL', 'PDF monetary oracle leakage removed & verified via verifyFixtures'],
    ['DEF-02', 'resolved', 'HIGH', 'Contract rules evaluated from approved contract_rules table + PDF authority ignored'],
    ['DEF-03', 'resolved', 'HIGH', 'RSCO visual contamination leaves observed_contamination_pct=null & requires review at equality boundary'],
    ['DEF-04', 'resolved', 'MEDIUM', 'Upload grants, CSRF, and signed TTL verified under INT-15 & Base44 Bearer bridge'],
    ['DEF-05', 'resolved', 'MEDIUM', 'Backup atomic manifest prevents partial/ENOSPC/interrupted manifest emission'],
    ['DEF-06', 'resolved', 'MEDIUM', 'Restore parity verified across all M01-M04 tables with DISPATCH_ENABLED=false'],
    ['DEF-07', 'resolved', 'MEDIUM', 'DST spring/fall cron catchup verified with idempotent 23h/25h ticks'],
    ['DEF-08', 'resolved', 'HIGH', 'Weight ticket cross-account collision separated from transcoded duplicate review'],
  ];
  for (const c of allCases.filter((x) => x.status === 'BLOCKED' || x.status === 'FAIL')) {
    defectRows.push([
      c.test_id,
      c.status === 'FAIL' ? 'open_failure' : 'blocked_external_env',
      c.status === 'FAIL' ? 'CRITICAL' : 'INFO',
      c.error || c.blocked_reason || c.status,
    ]);
  }
  const defectsCsv = [
    'id,status,severity,summary',
    ...defectRows.map((r) => r.map(csvEscape).join(',')),
  ].join('\n') + '\n';
  writeFileSync(join(bundleDir, 'defects.csv'), defectsCsv, 'utf8');

  // Write junit.xml & scrubbed results.json
  const junit = renderJunitXml('veriwaste_synthetic_audit', allCases);
  writeFileSync(join(bundleDir, 'junit.xml'), scrubSecretsText(junit), 'utf8');

  const scrubbedResultsJson = scrubSecretsText(
    JSON.stringify(
      {
        schema_version: '1.0.0',
        generated_at_utc: new Date().toISOString(),
        commit_sha: commit,
        eval_e01_e20: evalRep,
        cam22: matrixOut.cam22,
        int17: matrixOut.int17,
        int16: matrixOut.int16,
        cases: allCases,
      },
      null,
      2
    ) + '\n'
  );
  writeFileSync(join(bundleDir, 'results.json'), scrubbedResultsJson, 'utf8');

  // Compute summary counts & build validated manifest
  const byCategory: Record<
    string,
    { total: number; pass: number; fail: number; blocked: number; not_run: number }
  > = {};
  for (const c of allCases) {
    const entry = byCategory[c.category] ?? {
      total: 0,
      pass: 0,
      fail: 0,
      blocked: 0,
      not_run: 0,
    };
    entry.total += 1;
    if (c.status === 'PASS') entry.pass += 1;
    else if (c.status === 'FAIL') entry.fail += 1;
    else if (c.status === 'BLOCKED') entry.blocked += 1;
    else entry.not_run += 1;
    byCategory[c.category] = entry;
  }

  const passCount = allCases.filter((c) => c.status === 'PASS').length;
  const failCount = allCases.filter((c) => c.status === 'FAIL').length;
  const blockedCount = allCases.filter((c) => c.status === 'BLOCKED').length;
  const notRunCount = allCases.filter((c) => c.status === 'NOT_RUN').length;
  const simulatedCount = allCases.filter((c) => c.execution_mode === 'SIMULATED').length;
  const liveCount = allCases.filter((c) => c.execution_mode === 'LIVE_SYNTHETIC').length;

  const artifacts = [
    'manifest.json',
    'results.json',
    'junit.xml',
    'acceptance.md',
    'device-matrix.csv',
    'defects.csv',
    'baselines/cam22-benchmark.json',
    'baselines/int17-load.json',
    'baselines/bench-m1.json',
    'manifests/fixtures-manifest.json',
    'manifests/semantic-parity.json',
    'manifests/rulesets-sha256.json',
    'artifacts/fixtures-verify.log',
    'artifacts/eval-summary.log',
    'artifacts/e2e-summary.log',
    'restore/int16-restore.json',
  ];

  // Ensure scrubbed results contain no leaked secret patterns
  assert.equal(/vw_session=(?!\[REDACTED\])/i.test(scrubbedResultsJson), false);
  assert.equal(/apify_api_/i.test(scrubbedResultsJson), false);

  const manifest: AuditBundleManifest = AuditBundleManifestSchema.parse({
    schema_version: '1.0.0',
    run_id: runId,
    generated_at_utc: new Date().toISOString(),
    commit_sha: commit,
    run_profile: rawProfile,
    canonical_run_profile: canonicalProfile,
    pinned_clock_utc: topFixtureManifest.pinned_clock_utc,
    fixtures_origin: 'synthetic',
    fixtures_seed: topFixtureManifest.seed,
    rulesets_sha256: rulesetsSha,
    summary: {
      total_unique: allCases.length,
      pass_count: passCount,
      fail_count: failCount,
      blocked_count: blockedCount,
      not_run_count: notRunCount,
      simulated_count: simulatedCount,
      live_synthetic_count: liveCount,
      by_category: byCategory,
    },
    artifacts,
    scrubbed_secrets_verified: true,
  });

  writeFileSync(join(bundleDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Write executive acceptance.md
  const mdLines: string[] = [
    '# VeriWaste OS + FieldScan — Synthetic Acceptance Audit Report',
    '',
    `- **Run ID:** \`${manifest.run_id}\``,
    `- **Commit:** \`${manifest.commit_sha}\``,
    `- **Profile:** \`${manifest.run_profile}\` (canonical: \`${manifest.canonical_run_profile}\`)`,
    `- **Pinned Clock:** \`${manifest.pinned_clock_utc}\``,
    `- **Fixtures Seed / Origin:** \`${manifest.fixtures_seed}\` / \`${manifest.fixtures_origin}\` (${fixturesSummary.verified_files_count} verified files, oracle_separation=${fixturesSummary.oracle_separation_passed}, holdout_coverage=${fixturesSummary.holdout_coverage_passed})`,
    `- **Summary Counts:** Total=${manifest.summary.total_unique} | PASS=${passCount} | FAIL=${failCount} | BLOCKED=${blockedCount} | NOT_RUN=${notRunCount} (SIMULATED=${simulatedCount}, LIVE_SYNTHETIC=${liveCount})`,
    `- **CAM-22 Benchmark (AB/BA Simulated):** manual p50=${matrixOut.cam22.manual_arm.p50_operator_ms}ms vs assisted p50=${matrixOut.cam22.assisted_arm.p50_operator_ms}ms (reduction=${matrixOut.cam22.median_time_reduction_pct}%, zero_weight_unit_errors=${matrixOut.cam22.zero_confirmed_weight_unit_errors})`,
    `- **INT-17 Concurrency Load (3->5 sessions):** delay=${matrixOut.int17.inference_delay_ms}ms, phase3 p95=${matrixOut.int17.phase_3_sessions.queue_p95_ms}ms, phase5 p95=${matrixOut.int17.phase_5_sessions.queue_p95_ms}ms, peak_rss=${matrixOut.int17.peak_rss_mb}MB, lost_confirmed_events=${matrixOut.int17.lost_confirmed_events}`,
    `- **INT-16 Backup & Restore:** restored_tables=${matrixOut.int16.restored_table_count}, dispatch_enabled=${matrixOut.int16.dispatch_enabled}, enospc_left_manifest=${matrixOut.int16.enospc_left_manifest}, interrupted_left_manifest=${matrixOut.int16.interrupted_left_manifest}`,
    '',
    '## Category Breakdown',
    '',
    '| Category | Total | PASS | FAIL | BLOCKED | NOT_RUN |',
    '|---|---:|---:|---:|---:|---:|',
    ...Object.entries(byCategory).map(
      ([cat, s]) => `| ${cat} | ${s.total} | ${s.pass} | ${s.fail} | ${s.blocked} | ${s.not_run} |`
    ),
    '',
    '## Blocked / External-Hardware Dependencies',
    '',
    '| Test ID | Mode | Reason |',
    '|---|---|---|',
    ...allCases
      .filter((c) => c.status === 'BLOCKED')
      .map((c) => `| ${c.test_id} | ${c.execution_mode} | ${c.blocked_reason ?? 'Blocked'} |`),
    '',
  ];
  writeFileSync(join(bundleDir, 'acceptance.md'), scrubSecretsText(mdLines.join('\n')), 'utf8');

  return { bundleDir, manifest };
}

const isEntrypoint =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isEntrypoint) {
  generateSyntheticAuditBundle()
    .then(({ bundleDir, manifest }) => {
      console.log(
        `[audit-synthetic] Bundle generated at ${bundleDir} (total=${manifest.summary.total_unique}, PASS=${manifest.summary.pass_count}, FAIL=${manifest.summary.fail_count}, BLOCKED=${manifest.summary.blocked_count}, NOT_RUN=${manifest.summary.not_run_count})`
      );
      if (manifest.summary.fail_count > 0) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('[audit-synthetic] FATAL:', err);
      process.exit(1);
    });
}
