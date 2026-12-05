import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectMagicMimeType, extractPdfSegments } from '@veriwaste/adapters';
import type {
  AudioFixtureItem,
  ClipFixtureItem,
  InvoiceFixtureManifestItem,
  PhotoFixtureManifestItem,
  ScaleFrameFixtureItem,
} from './generateFixtures.js';
import { getFixturesRoot } from './paths.js';

function sha256Hex(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

const FORBIDDEN_MONETARY_AUTHORITY_PATTERNS = [
  /\bexpected\s*=\s*\$?\d/i,
  /\bexpected_minor\s*=/i,
  /\beligible_volumetric_base_minor\s*=/i,
  /\bbase\s*=\s*\$?\d/i,
  /\bfixed\s*=\s*\$?\d/i,
  /\bdiversion\s*=\s*\d/i,
  /\bis_proxy_rate\s*=/i,
];

export interface FixturesVerificationSummary {
  readonly schema_version: '1.0.0';
  readonly origin: string;
  readonly generator_version: string;
  readonly seed: number;
  readonly pinned_clock_utc: string;
  readonly verified_files_count: number;
  readonly oracle_separation_passed: boolean;
  readonly holdout_coverage_passed: boolean;
  readonly family_counts: Record<string, { total: number; holdout: number; holdout_pct: number }>;
  readonly oracle_ids: readonly string[];
  readonly closure_oracle_ids: readonly string[];
}

export function verifySyntheticFixtures(): FixturesVerificationSummary {
  const root = getFixturesRoot();
  const topManifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as {
    origin: string;
    generator_version: string;
    seed: number;
    pinned_clock_utc: string;
  };

  assert.equal(topManifest.origin, 'synthetic', 'Dataset origin must be synthetic');
  assert.ok(topManifest.seed > 0, 'Dataset seed must be positive');
  assert.ok(topManifest.pinned_clock_utc, 'Dataset pinned_clock_utc required');

  const seedManifest = JSON.parse(readFileSync(join(root, 'seed_manifest.json'), 'utf8')) as {
    origin: string;
    organizations: unknown[];
    sites: unknown[];
    users: unknown[];
    contract_rules: unknown[];
  };
  assert.equal(seedManifest.origin, 'synthetic');
  assert.equal(seedManifest.organizations.length, 2, 'Expected 2 synthetic organizations');
  assert.equal(seedManifest.sites.length, 3, 'Expected 3 synthetic sites (2 + 1)');
  assert.ok(seedManifest.users.length >= 6, 'Expected separated roles across orgs');
  assert.ok(seedManifest.contract_rules.length >= 3, 'Expected seeded contract_rules');

  const contractsManifest = JSON.parse(
    readFileSync(join(root, 'contracts', 'contracts_and_tariffs.json'), 'utf8')
  ) as { total_rules: number; splits: { holdout: number }; items: Array<{ split: string }> };
  assert.ok(contractsManifest.total_rules >= 8, 'Expected >= 8 rates & contracts');

  const invManifest = JSON.parse(
    readFileSync(join(root, 'invoices', 'manifest.json'), 'utf8')
  ) as {
    origin: string;
    total_invoices: number;
    splits: { dev: number; val: number; holdout: number };
    formats: string[];
    items: InvoiceFixtureManifestItem[];
  };
  assert.equal(invManifest.origin, 'synthetic');
  assert.ok(invManifest.total_invoices >= 20, 'Expected >= 20 invoice PDFs');
  assert.ok(
    invManifest.items.some((i) => i.format === 'format_d'),
    'Expected at least one format_d invoice PDF fixture'
  );

  const clausesManifest = JSON.parse(
    readFileSync(join(root, 'contracts', 'clauses_manifest.json'), 'utf8')
  ) as {
    origin: string;
    items: Array<{
      id: string;
      rel_path: string;
      sha256: string;
      byte_size: number;
      page_count: number;
      cited_pricing_page: number;
    }>;
  };
  assert.equal(clausesManifest.origin, 'synthetic');
  assert.ok(clausesManifest.items.length >= 1, 'Expected at least 1 multi-page contract clause PDF');

  const photoManifest = JSON.parse(
    readFileSync(join(root, 'photos', 'manifest.json'), 'utf8')
  ) as {
    origin: string;
    total_photos: number;
    total_sequences: number;
    splits: { dev: number; val: number; holdout: number };
    items: PhotoFixtureManifestItem[];
  };
  assert.equal(photoManifest.origin, 'synthetic');
  assert.ok(photoManifest.total_photos >= 24, 'Expected >= 24 container images');
  assert.ok(photoManifest.total_sequences >= 4, 'Expected >= 4 container sequences');

  const scaleManifest = JSON.parse(
    readFileSync(join(root, 'media', 'scale_frames', 'manifest.json'), 'utf8')
  ) as {
    origin: string;
    total_frames: number;
    splits: { dev: number; val: number; holdout: number };
    items: ScaleFrameFixtureItem[];
  };
  assert.equal(scaleManifest.origin, 'synthetic');
  assert.ok(scaleManifest.total_frames >= 40, 'Expected >= 40 scale display frames');

  const clipManifest = JSON.parse(
    readFileSync(join(root, 'media', 'clips', 'manifest.json'), 'utf8')
  ) as {
    origin: string;
    total_clips: number;
    splits: { dev: number; val: number; holdout: number };
    items: ClipFixtureItem[];
  };
  assert.equal(clipManifest.origin, 'synthetic');
  assert.ok(clipManifest.total_clips >= 8, 'Expected >= 8 synthetic clips');

  const ticketFile = JSON.parse(
    readFileSync(join(root, 'tickets', 'weight_tickets.json'), 'utf8')
  ) as {
    origin: string;
    total_tickets: number;
    splits: { dev: number; val: number; holdout: number };
    tickets: Array<{ id: string; split: string }>;
  };
  assert.equal(ticketFile.origin, 'synthetic');
  assert.ok(ticketFile.total_tickets >= 12, 'Expected >= 12 weight tickets');

  const audioManifest = JSON.parse(
    readFileSync(join(root, 'audio', 'manifest.json'), 'utf8')
  ) as {
    origin: string;
    total_audio: number;
    splits: { dev: number; val: number; holdout: number };
    items: AudioFixtureItem[];
  };
  assert.equal(audioManifest.origin, 'synthetic');
  assert.ok(audioManifest.total_audio >= 12, 'Expected >= 12 audio clips/transcripts');

  const sessionsFile = JSON.parse(
    readFileSync(join(root, 'sessions', 'sessions.json'), 'utf8')
  ) as {
    origin: string;
    total_sessions: number;
    splits: { dev: number; val: number; holdout: number };
  };
  assert.equal(sessionsFile.origin, 'synthetic');
  assert.ok(sessionsFile.total_sessions >= 10, 'Expected >= 10 full sessions');

  let verifiedFiles = 0;

  // 1. Verify all invoice PDFs: SHA-256, byte size, valid PDF, ZERO monetary oracle authority
  for (const inv of invManifest.items) {
    const abs = join(root, inv.rel_path);
    assert.ok(existsSync(abs), `Missing invoice PDF: ${inv.rel_path}`);
    const bytes = readFileSync(abs);
    assert.equal(bytes.length, inv.byte_size, `Byte size mismatch: ${inv.rel_path}`);
    assert.equal(sha256Hex(bytes), inv.sha256, `SHA-256 mismatch: ${inv.rel_path}`);
    assert.equal(detectMagicMimeType(bytes, 'application/pdf'), 'application/pdf');
    const segs = extractPdfSegments(bytes);
    assert.ok(segs.page_count >= 1, `Invalid PDF page count: ${inv.rel_path}`);
    const fullText = [
      ...segs.segments.map((s) => s.raw_text),
      ...(inv.ocr_replay_lines ?? []),
    ].join('\n');
    for (const pat of FORBIDDEN_MONETARY_AUTHORITY_PATTERNS) {
      assert.equal(
        pat.test(fullText),
        false,
        `Oracle separation violation: ${inv.rel_path} matched forbidden monetary authority pattern ${pat}`
      );
    }
    verifiedFiles += 1;
  }

  // 1b. Verify multi-page contract clause PDFs: SHA-256, byte size, >= 2 pages, zero leaked oracle patterns
  for (const cc of clausesManifest.items) {
    const abs = join(root, cc.rel_path);
    assert.ok(existsSync(abs), `Missing contract clause PDF: ${cc.rel_path}`);
    const bytes = readFileSync(abs);
    assert.equal(bytes.length, cc.byte_size, `Byte size mismatch: ${cc.rel_path}`);
    assert.equal(sha256Hex(bytes), cc.sha256, `SHA-256 mismatch: ${cc.rel_path}`);
    assert.equal(detectMagicMimeType(bytes, 'application/pdf'), 'application/pdf');
    const segs = extractPdfSegments(bytes);
    assert.ok(segs.page_count >= 2, `Expected multi-page contract PDF (>= 2 pages): ${cc.rel_path}`);
    assert.ok(
      segs.segments.some((s) => s.page_number === cc.cited_pricing_page),
      `Missing segments on cited page ${cc.cited_pricing_page} in ${cc.rel_path}`
    );
    const fullText = segs.segments.map((s) => s.raw_text).join('\n');
    for (const pat of FORBIDDEN_MONETARY_AUTHORITY_PATTERNS) {
      assert.equal(
        pat.test(fullText),
        false,
        `Oracle separation violation in ${cc.rel_path}: matched ${pat}`
      );
    }
    verifiedFiles += 1;
  }

  // Also check arena_cases.json raw_document_text for zero monetary authority
  const arenaFile = JSON.parse(readFileSync(join(root, 'arena', 'arena_cases.json'), 'utf8')) as {
    cases: Array<{ case_id: string; raw_document_text: string }>;
  };
  for (const ac of arenaFile.cases) {
    for (const pat of FORBIDDEN_MONETARY_AUTHORITY_PATTERNS) {
      assert.equal(
        pat.test(ac.raw_document_text),
        false,
        `Oracle separation violation in ${ac.case_id}: matched ${pat}`
      );
    }
  }

  // 2. Verify all container photos
  for (const ph of photoManifest.items) {
    const abs = join(root, ph.rel_path);
    assert.ok(existsSync(abs), `Missing photo: ${ph.rel_path}`);
    const bytes = readFileSync(abs);
    assert.equal(bytes.length, ph.byte_size);
    assert.equal(sha256Hex(bytes), ph.sha256);
    assert.equal(detectMagicMimeType(bytes, ph.mime_type), ph.mime_type);
    verifiedFiles += 1;
  }

  // 3. Verify all scale display frames
  for (const sf of scaleManifest.items) {
    const abs = join(root, sf.rel_path);
    assert.ok(existsSync(abs), `Missing scale frame: ${sf.rel_path}`);
    const bytes = readFileSync(abs);
    assert.equal(bytes.length, sf.byte_size);
    assert.equal(sha256Hex(bytes), sf.sha256);
    assert.equal(detectMagicMimeType(bytes, sf.mime_type), sf.mime_type);
    verifiedFiles += 1;
  }

  // 4. Verify all synthetic clips
  for (const cl of clipManifest.items) {
    const abs = join(root, cl.rel_path);
    assert.ok(existsSync(abs), `Missing clip: ${cl.rel_path}`);
    const bytes = readFileSync(abs);
    assert.equal(bytes.length, cl.byte_size);
    assert.equal(sha256Hex(bytes), cl.sha256);
    assert.equal(detectMagicMimeType(bytes, cl.mime_type), cl.mime_type);
    verifiedFiles += 1;
  }

  // 5. Verify all audio clips
  for (const au of audioManifest.items) {
    if (!au.has_audio_track) {
      assert.equal(au.byte_size, 0);
      assert.equal(au.rel_path, null);
      continue;
    }
    assert.ok(au.rel_path && au.mime_type && au.sha256);
    const abs = join(root, au.rel_path);
    assert.ok(existsSync(abs), `Missing audio: ${au.rel_path}`);
    const bytes = readFileSync(abs);
    assert.equal(bytes.length, au.byte_size);
    assert.equal(sha256Hex(bytes), au.sha256);
    assert.equal(detectMagicMimeType(bytes, au.mime_type), au.mime_type);
    verifiedFiles += 1;
  }

  // 6. Verify >= 20% holdout split per family
  const families: Record<string, { total: number; holdout: number }> = {
    contracts_and_tariffs: {
      total: contractsManifest.total_rules,
      holdout: contractsManifest.splits.holdout,
    },
    invoices: { total: invManifest.total_invoices, holdout: invManifest.splits.holdout },
    container_photos: { total: photoManifest.total_photos, holdout: photoManifest.splits.holdout },
    scale_frames: { total: scaleManifest.total_frames, holdout: scaleManifest.splits.holdout },
    clips: { total: clipManifest.total_clips, holdout: clipManifest.splits.holdout },
    weight_tickets: { total: ticketFile.total_tickets, holdout: ticketFile.splits.holdout },
    audio_clips: { total: audioManifest.total_audio, holdout: audioManifest.splits.holdout },
    sessions: { total: sessionsFile.total_sessions, holdout: sessionsFile.splits.holdout },
  };

  const familyCounts: Record<string, { total: number; holdout: number; holdout_pct: number }> = {};
  for (const [fam, counts] of Object.entries(families)) {
    const pct = Number(((counts.holdout / Math.max(1, counts.total)) * 100).toFixed(2));
    assert.ok(
      pct >= 20,
      `Family "${fam}" holdout coverage ${pct}% (${counts.holdout}/${counts.total}) is below 20%`
    );
    familyCounts[fam] = { ...counts, holdout_pct: pct };
  }

  // 7. Verify all 12 independent §12.2 oracles exist and are valid
  const requiredOracles = [
    'VW-FIN-01',
    'VW-FIN-02',
    'VW-FIN-03',
    'VW-FIN-04',
    'VW-FIN-05',
    'VW-CAM-01',
    'VW-CAM-02',
    'VW-ZW-01',
    'VW-ZW-02',
    'VW-RSC-01',
    'VW-RSC-02',
    'VW-NET-01',
  ];
  const closureOracles = ['VW-CIERRE-FIN-01'];
  for (const oid of [...requiredOracles, ...closureOracles]) {
    const orcPath = join(root, 'oracles', `${oid}.json`);
    assert.ok(existsSync(orcPath), `Missing independent oracle: ${orcPath}`);
    const orc = JSON.parse(readFileSync(orcPath, 'utf8')) as {
      oracle_id: string;
      origin: string;
      derivation: string;
      expected: Record<string, unknown>;
    };
    assert.equal(orc.oracle_id, oid);
    assert.equal(orc.origin, 'synthetic');
    assert.ok(orc.derivation.length > 0);
    assert.ok(orc.expected && typeof orc.expected === 'object');
    verifiedFiles += 1;
  }

  return {
    schema_version: '1.0.0',
    origin: topManifest.origin,
    generator_version: topManifest.generator_version,
    seed: topManifest.seed,
    pinned_clock_utc: topManifest.pinned_clock_utc,
    verified_files_count: verifiedFiles,
    oracle_separation_passed: true,
    holdout_coverage_passed: true,
    family_counts: familyCounts,
    oracle_ids: requiredOracles,
    closure_oracle_ids: closureOracles,
  };
}

const isDirect = process.argv[1]?.endsWith('verifyFixtures.js');
if (isDirect) {
  const summary = verifySyntheticFixtures();
  console.log('[fixtures-verify] PASSED:', JSON.stringify(summary, null, 2));
}
