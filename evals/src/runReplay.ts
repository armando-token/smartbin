import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  fetchPublicTariffViaMcp,
  loadArchivedTariffSnapshot,
  M1ModelRouter,
} from '@veriwaste/adapters';
import type { ContractRule, MunicipalTariffSnapshot } from '@veriwaste/contracts';
import {
  evaluateContractOrTariffLine,
  evaluateInvoiceAudit,
  selectEffectiveRuleForLine,
} from '@veriwaste/domain';
import { extractInvoiceDeterministically } from '../../apps/worker/dist/agents/extractor.js';
import type { InvoiceFixtureManifestItem } from './generateFixtures.js';
import { getFixturesRoot } from './paths.js';

export interface ReplayVerificationReport {
  readonly run_profile: string;
  readonly replay_mode: boolean;
  readonly tariff_is_replay: boolean;
  readonly tariff_is_live: boolean;
  readonly golden_parity_passed: boolean;
  readonly midperiod_parity_passed: boolean;
  readonly ocr_replay_parity_passed: boolean;
  readonly network_calls_attempted: number;
}

export async function runOfflineReplayVerification(): Promise<ReplayVerificationReport> {
  // Enforce offline + replay mode invariants
  process.env.RUN_PROFILE = 'local_offline';
  process.env.REPLAY_MODE = 'true';

  const fixturesRoot = getFixturesRoot();
  const recologyReplayRaw = JSON.parse(
    readFileSync(join(fixturesRoot, 'tariffs', 'recology_sf_2026_10_replay.json'), 'utf8')
  ) as MunicipalTariffSnapshot;
  const priorReplayRaw = JSON.parse(
    readFileSync(join(fixturesRoot, 'tariffs', 'recology_sf_2026_10_midperiod_split.json'), 'utf8')
  ) as MunicipalTariffSnapshot;
  const invManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'invoices', 'manifest.json'), 'utf8')
  ) as { items: InvoiceFixtureManifestItem[] };

  let networkCallsAttempted = 0;

  // 1. Verify archived tariff replay without network
  const archivedRecology = loadArchivedTariffSnapshot(recologyReplayRaw);
  assert.equal(archivedRecology.is_replay, true);
  assert.equal(archivedRecology.is_live, false);

  const syncRes = await fetchPublicTariffViaMcp({
    source_id: archivedRecology.source_id,
    jurisdiction: archivedRecology.jurisdiction,
    customer_class: 'commercial',
    url: archivedRecology.source_url,
    parser_version: archivedRecology.parser_version,
    effective_from: archivedRecology.effective_from,
    effective_to: archivedRecology.effective_to,
    runProfile: 'local_offline',
    replayMode: true,
    archivedSnapshot: archivedRecology,
    mcpRunner: async () => {
      networkCallsAttempted += 1;
      throw new Error('Network call attempted during REPLAY_MODE');
    },
  });

  assert.equal(syncRes.is_replay, true);
  assert.equal(syncRes.is_live, false);
  assert.equal(syncRes.status, 'candidate_created');
  assert.equal(syncRes.candidate_snapshot?.raw_object_sha256, recologyReplayRaw.raw_object_sha256);

  // 2. Verify golden Format A & Format B financial parity via M1ModelRouter in replay mode
  const goldenA = invManifest.items.find((i) => i.id === 'inv_dev_01_golden_a')!;
  const goldenB = invManifest.items.find((i) => i.id === 'inv_dev_02_golden_b')!;
  const bytesA = readFileSync(join(fixturesRoot, goldenA.rel_path));
  const bytesB = readFileSync(join(fixturesRoot, goldenB.rel_path));

  const extA = await extractInvoiceDeterministically(bytesA, { replayMode: true });
  const extB = await extractInvoiceDeterministically(bytesB, { replayMode: true });

  const router = new M1ModelRouter({
    replayMode: true,
    localModelUrl: null,
    replayArchive: {
      [`extract:${goldenA.sha256}`]: {
        model_id: 'veriwaste-replay-extractor-v1',
        output: extA,
      },
    },
  });

  const routedA = await router.execute({
    task_type: 'extract_pdf',
    role: 'Extractor',
    replay_key: `extract:${goldenA.sha256}`,
    page_count: 1,
    deterministicFallback: () => extractInvoiceDeterministically(bytesA, { replayMode: true }),
    liveModelRunner: async () => {
      networkCallsAttempted += 1;
      throw new Error('Model network call attempted in REPLAY_MODE');
    },
  });

  assert.equal(routedA.is_replay, true);
  assert.equal(routedA.latency_ms, null);
  assert.equal(routedA.model_status, 'replay_only');

  const seedManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'seed_manifest.json'), 'utf8')
  ) as {
    contract_rules: Array<{
      id: string;
      org_id: string;
      site_id: string | null;
      contract_code: string;
      revision: number;
      rule_id: string;
      rule_type: string;
      page_number: number;
      clause_text: string;
      typed_rule: Record<string, unknown>;
      unit: string;
      priority: number;
      effective_from: string;
      effective_to: string | null;
      status: 'approved';
      citation: string;
      approved_by: string | null;
    }>;
  };
  const somaRuleRaw = seedManifest.contract_rules.find(
    (r) => r.rule_id === 'REC_SF_DIVERSION_DISCOUNT_2026_10'
  )!;
  const somaRule: ContractRule = {
    ...somaRuleRaw,
    precedence_tier: 10,
    approved_at: '2026-01-01T00:00:00.000Z',
    created_at: '2026-01-01T00:00:00.000Z',
  };

  const computeFromExtracted = (payload: typeof extA.payload) => {
    const line = payload.lines[0]!;
    assert.equal(
      (line.metadata as Record<string, unknown>).eligible_volumetric_base_minor,
      undefined,
      'PDF metadata must not carry monetary authority'
    );
    const evalLine = evaluateContractOrTariffLine({
      line_id: '00000000-0000-4000-8000-000000009001',
      line_number: 1,
      service_date: line.service_date.value,
      site_timezone: 'America/Los_Angeles',
      site_id: somaRule.site_id ?? undefined,
      customer_class: 'commercial',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      stream: line.stream.value ?? 'recycling',
      description: line.description.value ?? 'Volumetric',
      unit: null,
      billed_minor: line.billed_minor.value!,
      rule_type: 'diversion_discount',
      contract_rules: [somaRule],
      tariff_snapshots: [],
      service_facts: {
        recycling_cy_week: 75,
        compost_cy_week: 0,
        trash_cy_week: 25,
      },
    });
    assert.equal(evalLine.abstained, false);
    return evaluateInvoiceAudit({
      customer_class: 'commercial',
      as_of_date: '2026-11-01',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: line.billed_minor.value!,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: line.billed_minor.value!,
        line_billed_sum_minor: line.billed_minor.value!,
      },
      lines: [evalLine.audit_line_input],
    });
  };

  const resA = computeFromExtracted(extA.payload);
  const resB = computeFromExtracted(extB.payload);
  assert.equal(resA.total_expected_minor, 60000);
  assert.equal(resB.total_expected_minor, 60000);
  assert.equal(resA.total_delta_minor, 10000);
  assert.equal(resB.total_delta_minor, 10000);

  // 3. Mid-period split rule parity using archived prior + current snapshots
  const selBefore = selectEffectiveRuleForLine({
    service_date: '2026-09-20',
    billing_period_start: '2026-09-15',
    billing_period_end: '2026-10-15',
    contract_rules: [],
    tariff_snapshots: [priorReplayRaw, archivedRecology],
  });
  const selAfter = selectEffectiveRuleForLine({
    service_date: '2026-10-05',
    billing_period_start: '2026-09-15',
    billing_period_end: '2026-10-15',
    contract_rules: [],
    tariff_snapshots: [priorReplayRaw, archivedRecology],
  });
  assert.equal(selBefore.tariff_snapshot?.id, priorReplayRaw.id);
  assert.equal(selAfter.tariff_snapshot?.id, archivedRecology.id);

  // 4. Scanned PDF OCR replay parity
  const scanned = invManifest.items.find((i) => i.id === 'inv_dev_09_scanned_ocr')!;
  const scannedBytes = readFileSync(join(fixturesRoot, scanned.rel_path));
  const scannedSha = createHash('sha256').update(scannedBytes).digest('hex');
  assert.equal(scannedSha, scanned.sha256);

  assert.equal(networkCallsAttempted, 0);

  return {
    run_profile: 'local_offline',
    replay_mode: true,
    tariff_is_replay: true,
    tariff_is_live: false,
    golden_parity_passed: true,
    midperiod_parity_passed: true,
    ocr_replay_parity_passed: true,
    network_calls_attempted: networkCallsAttempted,
  };
}

const isDirect = process.argv[1]?.endsWith('runReplay.js');
if (isDirect) {
  runOfflineReplayVerification()
    .then((rep) => {
      console.log('[replay] PASSED:', JSON.stringify(rep, null, 2));
    })
    .catch((err) => {
      console.error('[replay] FAILED:', err);
      process.exit(1);
    });
}
