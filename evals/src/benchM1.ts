import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  extractPdfSegments,
  inspectMacMemoryPressure,
  M1ModelRouter,
  sanitizeImageDerivative,
} from '@veriwaste/adapters';
import { extractInvoiceDeterministically } from '../../apps/worker/dist/agents/extractor.js';
import type { InvoiceFixtureManifestItem, PhotoFixtureManifestItem } from './generateFixtures.js';
import { getFixturesRoot, getReportsDir } from './paths.js';

export interface M1BenchmarkReport {
  readonly schema_version: '1.0.0';
  readonly generated_at_utc: string;
  readonly model_status: 'ok' | 'absent' | 'offline' | 'replay_only';
  readonly llm_latency_ms: number | null;
  readonly inference_concurrency_limit: number;
  readonly observed_peak_concurrency: number;
  readonly pdf_sample_count: number;
  readonly photo_sample_count: number;
  readonly cold_elapsed_ms: number;
  readonly warm_elapsed_ms: number;
  readonly pages_per_min_warm: number;
  readonly photos_per_min_warm: number;
  readonly rss_mb: number;
  readonly heap_used_mb: number;
  readonly memory_pressure: Awaited<ReturnType<typeof inspectMacMemoryPressure>>;
}

export async function runM1Benchmark(options?: {
  readonly writeReport?: boolean;
}): Promise<M1BenchmarkReport> {
  const fixturesRoot = getFixturesRoot();
  const invManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'invoices', 'manifest.json'), 'utf8')
  ) as { items: InvoiceFixtureManifestItem[] };
  const photoManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'photos', 'manifest.json'), 'utf8')
  ) as { items: PhotoFixtureManifestItem[] };

  const pdfSample = invManifest.items.slice(0, 5).map((item) => ({
    id: item.id,
    bytes: readFileSync(join(fixturesRoot, item.rel_path)),
  }));
  const photoSample = photoManifest.items.slice(0, 10).map((item) => ({
    id: item.id,
    mime_type: item.mime_type,
    bytes: readFileSync(join(fixturesRoot, item.rel_path)),
  }));

  const localModelUrl = process.env.LOCAL_MODEL_URL?.trim() || null;
  const router = new M1ModelRouter({
    localModelUrl,
    replayMode: false,
    inferenceConcurrency: 1,
  });

  const tmpObjRoot = mkdtempSync(join(tmpdir(), 'vw-bench-m1-'));

  try {
    const runPass = async (passTag: string) => {
      const start = performance.now();
      let totalPages = 0;

      for (const pdf of pdfSample) {
        const segRes = extractPdfSegments(pdf.bytes);
        totalPages += segRes.page_count;
        await router.execute({
          task_type: 'extract_pdf',
          role: 'Extractor',
          page_count: 1,
          deterministicFallback: () => extractInvoiceDeterministically(pdf.bytes),
        });
      }

      for (const ph of photoSample) {
        await sanitizeImageDerivative({
          objectRoot: tmpObjRoot,
          orgId: `bench_${passTag}`,
          objectId: ph.id,
          sourceBytes: ph.bytes,
          mimeType: ph.mime_type,
          useSips: true,
        });
        await router.execute({
          task_type: 'vision_bin',
          role: 'VisualAnalyst',
          image_count: 1,
          deterministicFallback: async () => ({ status: 'deterministic_metadata_only' }),
        });
      }

      const elapsedMs = performance.now() - start;
      return { elapsedMs, totalPages };
    };

    const cold = await runPass('cold');
    const warm = await runPass('warm');
    const memSnap = await inspectMacMemoryPressure();
    const memUsage = process.memoryUsage();

    const modelStatus = router.getModelStatus();
    const report: M1BenchmarkReport = {
      schema_version: '1.0.0',
      generated_at_utc: new Date().toISOString(),
      model_status: modelStatus,
      // Explicitly never fabricate LLM latency when model is absent
      llm_latency_ms: modelStatus === 'absent' ? null : null,
      inference_concurrency_limit: 1,
      observed_peak_concurrency: router.getPeakConcurrencyObserved(),
      pdf_sample_count: pdfSample.length,
      photo_sample_count: photoSample.length,
      cold_elapsed_ms: Number(cold.elapsedMs.toFixed(2)),
      warm_elapsed_ms: Number(warm.elapsedMs.toFixed(2)),
      pages_per_min_warm: Number(
        ((warm.totalPages / Math.max(1, warm.elapsedMs)) * 60_000).toFixed(2)
      ),
      photos_per_min_warm: Number(
        ((photoSample.length / Math.max(1, warm.elapsedMs)) * 60_000).toFixed(2)
      ),
      rss_mb: Number((memUsage.rss / (1024 * 1024)).toFixed(2)),
      heap_used_mb: Number((memUsage.heapUsed / (1024 * 1024)).toFixed(2)),
      memory_pressure: memSnap,
    };

    if (options?.writeReport !== false) {
      const reportsDir = getReportsDir();
      mkdirSync(reportsDir, { recursive: true });
      writeFileSync(
        join(reportsDir, 'bench-m1-latest.json'),
        JSON.stringify(report, null, 2) + '\n'
      );
    }

    return report;
  } finally {
    rmSync(tmpObjRoot, { recursive: true, force: true });
  }
}

const isDirect = process.argv[1]?.endsWith('benchM1.js');
if (isDirect) {
  runM1Benchmark()
    .then((rep) => {
      console.log('[bench-m1]', JSON.stringify(rep, null, 2));
    })
    .catch((err) => {
      console.error('[bench-m1] FAILED:', err);
      process.exit(1);
    });
}
