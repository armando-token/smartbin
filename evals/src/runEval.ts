import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runM1Benchmark, type M1BenchmarkReport } from './benchM1.js';
import {
  runAllE01ToE20,
  runSyntheticArenaSuite,
  type EvalCaseOutcome,
} from './evalCases.js';
import { getFixturesRoot, getReportsDir } from './paths.js';

export interface FullEvalReport {
  readonly schema_version: '1.0.0';
  readonly generated_at_utc: string;
  readonly total_cases: number;
  readonly passed_cases: number;
  readonly failed_cases: number;
  readonly pass_rate: number;
  readonly all_passed: boolean;
  readonly cases: readonly EvalCaseOutcome[];
  readonly arena_summary: Awaited<ReturnType<typeof runSyntheticArenaSuite>>;
  readonly bench_m1: M1BenchmarkReport;
  readonly dataset_summary: {
    readonly invoices_total: number;
    readonly photos_total: number;
    readonly photos_double_annotated: number;
    readonly photos_inter_annotator_disagreement_rate: number;
  };
}

function renderMarkdownReport(rep: FullEvalReport): string {
  const lines: string[] = [
    '# VeriWaste OS — Acceptance Evaluation Report (E01–E20)',
    '',
    `- **Generated At (UTC):** ${rep.generated_at_utc}`,
    `- **Overall Status:** ${rep.all_passed ? 'PASSED (20/20)' : `FAILED (${rep.passed_cases}/${rep.total_cases})`}`,
    `- **Arena Promotion Gate:** ${rep.arena_summary.promotion_eligible ? 'ELIGIBLE' : 'FAILED'} (precision=${rep.arena_summary.precision.toFixed(3)}, recall=${rep.arena_summary.recall.toFixed(3)}, cent_errors=${rep.arena_summary.oracle_cent_errors})`,
    `- **M1 Bench:** model_status=\`${rep.bench_m1.model_status}\`, llm_latency_ms=\`${rep.bench_m1.llm_latency_ms}\`, cold=${rep.bench_m1.cold_elapsed_ms}ms, warm=${rep.bench_m1.warm_elapsed_ms}ms, pages/min=${rep.bench_m1.pages_per_min_warm}, rss=${rep.bench_m1.rss_mb}MB, pressure=\`${rep.bench_m1.memory_pressure.pressure_level}\``,
    `- **Dataset:** ${rep.dataset_summary.invoices_total} synthetic PDFs, ${rep.dataset_summary.photos_total} sample photos (${rep.dataset_summary.photos_double_annotated} double-annotated, disagreement=${(rep.dataset_summary.photos_inter_annotator_disagreement_rate * 100).toFixed(1)}%)`,
    '',
    '| ID | Case | Status | Duration (ms) | Details |',
    '|---|---|---|---|---|',
  ];

  for (const c of rep.cases) {
    lines.push(
      `| ${c.id} | ${c.title} | ${c.passed ? 'PASS' : 'FAIL'} | ${c.duration_ms} | ${c.passed ? c.details : (c.error ?? c.details).split('\n')[0]} |`
    );
  }

  lines.push('');
  return lines.join('\n');
}

export async function runFullEval(): Promise<FullEvalReport> {
  const fixturesRoot = getFixturesRoot();
  const invMeta = JSON.parse(readFileSync(join(fixturesRoot, 'invoices', 'manifest.json'), 'utf8')) as {
    total_invoices: number;
  };
  const photoMeta = JSON.parse(readFileSync(join(fixturesRoot, 'photos', 'manifest.json'), 'utf8')) as {
    total_photos: number;
    double_annotated_count: number;
    inter_annotator_disagreement_rate: number;
  };

  const cases = await runAllE01ToE20();
  const arena = await runSyntheticArenaSuite();
  const bench = await runM1Benchmark({ writeReport: true });

  const passedCount = cases.filter((c) => c.passed).length;
  const failedCount = cases.length - passedCount;
  const allPassed = failedCount === 0 && arena.promotion_eligible;

  const report: FullEvalReport = {
    schema_version: '1.0.0',
    generated_at_utc: new Date().toISOString(),
    total_cases: cases.length,
    passed_cases: passedCount,
    failed_cases: failedCount,
    pass_rate: cases.length > 0 ? Number((passedCount / cases.length).toFixed(4)) : 0,
    all_passed: allPassed,
    cases,
    arena_summary: arena,
    bench_m1: bench,
    dataset_summary: {
      invoices_total: invMeta.total_invoices,
      photos_total: photoMeta.total_photos,
      photos_double_annotated: photoMeta.double_annotated_count,
      photos_inter_annotator_disagreement_rate: photoMeta.inter_annotator_disagreement_rate,
    },
  };

  const reportsDir = getReportsDir();
  mkdirSync(reportsDir, { recursive: true });
  writeFileSync(join(reportsDir, 'eval-latest.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(reportsDir, 'eval-latest.md'), renderMarkdownReport(report));

  return report;
}

const isDirect = process.argv[1]?.endsWith('runEval.js');
if (isDirect) {
  runFullEval()
    .then((rep) => {
      for (const c of rep.cases) {
        console.log(`[eval] ${c.id} [${c.passed ? 'PASS' : 'FAIL'}] (${c.duration_ms}ms): ${c.details}`);
        if (!c.passed && c.error) console.error(c.error);
      }
      console.log(
        `[eval] Summary: ${rep.passed_cases}/${rep.total_cases} passed, Arena=${rep.arena_summary.promotion_eligible ? 'ELIGIBLE' : 'FAIL'}, M1 model_status=${rep.bench_m1.model_status}`
      );
      if (!rep.all_passed) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('[eval] FATAL:', err);
      process.exit(1);
    });
}
