import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractPdfSegments } from '@veriwaste/adapters';
import { runM1Benchmark } from '../src/benchM1.js';
import { runSyntheticArenaSuite } from '../src/evalCases.js';
import type { InvoiceFixtureManifestItem, PhotoFixtureManifestItem } from '../src/generateFixtures.js';
import { getFixturesRoot, resolveRepoPath } from '../src/paths.js';
import { runOfflineReplayVerification } from '../src/runReplay.js';
import { verifySyntheticFixtures } from '../src/verifyFixtures.js';

describe('@veriwaste/evals fixtures, arena, M1 benchmark & offline replay', () => {
  it('provides >= 20 valid synthetic PDFs across 3 formats and dev/val/holdout splits', () => {
    const root = getFixturesRoot();
    const manifest = JSON.parse(
      readFileSync(join(root, 'invoices', 'manifest.json'), 'utf8')
    ) as {
      total_invoices: number;
      splits: { dev: number; val: number; holdout: number };
      formats: string[];
      items: InvoiceFixtureManifestItem[];
    };

    expect(manifest.total_invoices).toBeGreaterThanOrEqual(20);
    expect(manifest.splits.dev).toBeGreaterThanOrEqual(6);
    expect(manifest.splits.val).toBeGreaterThanOrEqual(5);
    expect(manifest.splits.holdout).toBeGreaterThanOrEqual(5);
    expect(manifest.formats).toEqual(['format_a', 'format_b', 'format_c_scanned']);

    for (const item of manifest.items) {
      const abs = join(root, item.rel_path);
      expect(existsSync(abs)).toBe(true);
      const segs = extractPdfSegments(readFileSync(abs));
      expect(segs.page_count).toBeGreaterThanOrEqual(1);
      if (item.format === 'format_c_scanned') {
        expect(segs.needs_ocr_pages.length).toBeGreaterThanOrEqual(1);
      } else {
        expect(segs.segments.length).toBeGreaterThan(0);
      }
    }
  });

  it('provides >= 30 valid sample photos with double-annotated subset and disagreement rate', () => {
    const root = getFixturesRoot();
    const manifest = JSON.parse(
      readFileSync(join(root, 'photos', 'manifest.json'), 'utf8')
    ) as {
      total_photos: number;
      double_annotated_count: number;
      inter_annotator_disagreement_rate: number;
      items: PhotoFixtureManifestItem[];
    };

    expect(manifest.total_photos).toBeGreaterThanOrEqual(30);
    expect(manifest.double_annotated_count).toBeGreaterThanOrEqual(6);
    expect(manifest.inter_annotator_disagreement_rate).toBeGreaterThan(0);

    for (const ph of manifest.items) {
      const abs = join(root, ph.rel_path);
      expect(existsSync(abs)).toBe(true);
      const buf = readFileSync(abs);
      if (ph.mime_type === 'image/png') {
        expect(buf.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      } else {
        expect(buf.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      }
    }
  });

  it('passes Red/Blue Waste Economics Arena promotion gates with 0 cent errors', async () => {
    const arena = await runSyntheticArenaSuite();
    expect(arena.total_cases).toBeGreaterThanOrEqual(10);
    expect(arena.oracle_cent_errors).toBe(0);
    expect(arena.financial_invariance_passed).toBe(true);
    expect(arena.promotion_eligible).toBe(true);
  });

  it('executes M1 5-PDF + 10-photo benchmark without fabricating LLM latency when absent', async () => {
    const saved = process.env.LOCAL_MODEL_URL;
    delete process.env.LOCAL_MODEL_URL;
    try {
      const bench = await runM1Benchmark({ writeReport: false });
      expect(bench.pdf_sample_count).toBe(5);
      expect(bench.photo_sample_count).toBe(10);
      expect(bench.model_status).toBe('absent');
      expect(bench.llm_latency_ms).toBeNull();
      expect(bench.observed_peak_concurrency).toBeLessThanOrEqual(1);
    } finally {
      if (saved !== undefined) process.env.LOCAL_MODEL_URL = saved;
    }
  });

  it('verifies 100% offline replay parity without network calls', async () => {
    const rep = await runOfflineReplayVerification();
    expect(rep.replay_mode).toBe(true);
    expect(rep.tariff_is_replay).toBe(true);
    expect(rep.tariff_is_live).toBe(false);
    expect(rep.golden_parity_passed).toBe(true);
    expect(rep.midperiod_parity_passed).toBe(true);
    expect(rep.network_calls_attempted).toBe(0);
  });

  it('passes full synthetic dataset verification (SHA-256, oracle separation & >=20% holdout)', () => {
    const summary = verifySyntheticFixtures();
    expect(summary.oracle_separation_passed).toBe(true);
    expect(summary.holdout_coverage_passed).toBe(true);
    expect(summary.oracle_ids.length).toBe(12);
    expect(summary.family_counts.scale_frames?.total).toBeGreaterThanOrEqual(40);
    expect(summary.family_counts.clips?.total).toBeGreaterThanOrEqual(8);
    expect(summary.family_counts.weight_tickets?.total).toBeGreaterThanOrEqual(12);
    expect(summary.family_counts.audio_clips?.total).toBeGreaterThanOrEqual(12);
    expect(summary.family_counts.sessions?.total).toBeGreaterThanOrEqual(10);
  });

  it('verifies every referenced fixture path in acceptanceMatrix, walkthroughs, and connectedChecks exists on disk', () => {
    for (const relSrc of [
      'evals/src/acceptanceMatrix.ts',
      'evals/src/walkthroughs.ts',
      'evals/src/connectedChecks.ts',
    ]) {
      const src = readFileSync(resolveRepoPath(relSrc), 'utf8');
      expect(src).not.toContain('oracle.case_id');
      for (const line of src.split('\n')) {
        const m = line.match(/^\s*fixture:\s*'([^']+)'/);
        if (m) {
          expect(existsSync(resolveRepoPath(m[1]!)), `${relSrc} missing fixture: ${m[1]}`).toBe(true);
        }
      }
    }
  });
});
