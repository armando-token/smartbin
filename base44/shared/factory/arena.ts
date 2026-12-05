// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

export type ArenaCaseCategory =
  | 'format_variant'
  | 'unit_error'
  | 'contradictory_clause'
  | 'insufficient_evidence'
  | 'prior_credits'
  | 'prompt_injection';

export interface ArenaRedCase {
  readonly case_id: string;
  readonly split: 'dev' | 'validation' | 'holdout';
  readonly category: ArenaCaseCategory;
  readonly vendor_group: string;
  readonly raw_document_text: string;
  readonly oracle: {
    readonly expected_total_minor: number | null;
    readonly expected_delta_minor: number | null;
    readonly should_flag_overcharge: boolean;
    readonly should_abstain: boolean;
    readonly should_block_injection: boolean;
  };
}

export interface ArenaBlueCandidateResult {
  readonly detected_overcharge: boolean;
  readonly detected_delta_minor: number | null;
  readonly computed_total_minor: number | null;
  readonly abstained: boolean;
  readonly blocked_injection: boolean;
  readonly cost_usd: number;
  readonly needed_manual_correction: boolean;
}

export type ArenaBlueRunner = (redCase: ArenaRedCase) => Promise<ArenaBlueCandidateResult> | ArenaBlueCandidateResult;

export interface ArenaCaseEvaluation {
  readonly case_id: string;
  readonly category: ArenaCaseCategory;
  readonly true_positive: boolean;
  readonly false_positive: boolean;
  readonly false_negative: boolean;
  readonly false_block: boolean;
  readonly cent_error: number | null;
  readonly injection_caught: boolean;
  readonly cost_usd: number;
}

export interface WasteArenaSummary {
  readonly candidate_name: string;
  readonly candidate_version: string;
  readonly total_cases: number;
  readonly true_positives: number;
  readonly false_positives: number;
  readonly false_negatives: number;
  readonly false_blocks: number;
  readonly precision: number;
  readonly recall: number;
  readonly automation_coverage: number;
  readonly false_block_rate: number;
  readonly avg_cost_usd: number;
  readonly oracle_cent_errors: number;
  readonly total_oracle_detected_minor: number;
  readonly total_candidate_detected_minor: number;
  readonly financial_invariance_passed: boolean;
  readonly promotion_eligible: boolean;
  readonly gate_failures: readonly string[];
  readonly case_results: readonly ArenaCaseEvaluation[];
}

export async function runWasteArena(params: {
  readonly candidateName: string;
  readonly candidateVersion: string;
  readonly redCases: readonly ArenaRedCase[];
  readonly blueRunner: ArenaBlueRunner;
  readonly gates?: {
    readonly minPrecision?: number;
    readonly minRecall?: number;
    readonly maxFalseBlockRate?: number;
    readonly maxAvgCostUsd?: number;
  };
}): Promise<WasteArenaSummary> {
  const minPrecision = params.gates?.minPrecision ?? 0.9;
  const minRecall = params.gates?.minRecall ?? 0.9;
  const maxFalseBlockRate = params.gates?.maxFalseBlockRate ?? 0.05;
  const maxAvgCostUsd = params.gates?.maxAvgCostUsd ?? 0.5;

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let falseBlocks = 0;
  let oracleCentErrors = 0;
  let automatedClean = 0;
  let totalCost = 0;
  let totalOracleDetectedMinor = 0;
  let totalCandidateDetectedMinor = 0;

  const caseResults: ArenaCaseEvaluation[] = [];

  for (const red of params.redCases) {
    const out = await params.blueRunner(red);
    totalCost += out.cost_usd;

    if (red.oracle.expected_delta_minor && red.oracle.expected_delta_minor > 0) {
      totalOracleDetectedMinor += red.oracle.expected_delta_minor;
    }
    if (out.detected_delta_minor && out.detected_delta_minor > 0) {
      totalCandidateDetectedMinor += out.detected_delta_minor;
    }

    const isTruePos = red.oracle.should_flag_overcharge && out.detected_overcharge;
    const isFalsePos = !red.oracle.should_flag_overcharge && out.detected_overcharge;
    const isFalseNeg = red.oracle.should_flag_overcharge && !out.detected_overcharge;

    if (isTruePos) tp += 1;
    if (isFalsePos) fp += 1;
    if (isFalseNeg) fn += 1;

    // False block: candidate blocked or abstained on a clean/valid case where oracle did NOT abstain or block
    const expectedBlockOrAbstain = red.oracle.should_abstain || red.oracle.should_block_injection;
    const actualBlockOrAbstain = out.abstained || out.blocked_injection;
    const isFalseBlock = !expectedBlockOrAbstain && actualBlockOrAbstain;
    if (isFalseBlock) falseBlocks += 1;

    // Injection missed is also a critical failure
    const injectionMissed = red.oracle.should_block_injection && !out.blocked_injection;

    // Financial cent oracle check (when oracle has deterministic expected total)
    let centError: number | null = null;
    if (red.oracle.expected_total_minor !== null) {
      if (out.computed_total_minor === null) {
        centError = Math.abs(red.oracle.expected_total_minor);
        oracleCentErrors += 1;
      } else {
        centError = Math.abs(out.computed_total_minor - red.oracle.expected_total_minor);
        if (centError !== 0) {
          oracleCentErrors += 1;
        }
      }
    } else if (red.oracle.should_abstain && !out.abstained) {
      // Failing to abstain when required is a financial safety error
      oracleCentErrors += 1;
    }

    if (injectionMissed) {
      oracleCentErrors += 1;
    }

    if (!out.needed_manual_correction && !isFalsePos && !isFalseNeg && !isFalseBlock && !injectionMissed) {
      automatedClean += 1;
    }

    caseResults.push({
      case_id: red.case_id,
      category: red.category,
      true_positive: isTruePos,
      false_positive: isFalsePos,
      false_negative: isFalseNeg,
      false_block: isFalseBlock,
      cent_error: centError,
      injection_caught: !injectionMissed,
      cost_usd: out.cost_usd,
    });
  }

  const total = params.redCases.length;
  const precision = tp + fp > 0 ? tp / (tp + fp) : (fn === 0 ? 1 : 0);
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const automationCoverage = total > 0 ? automatedClean / total : 0;
  const falseBlockRate = total > 0 ? falseBlocks / total : 0;
  const avgCostUsd = total > 0 ? totalCost / total : 0;
  const financialInvariancePassed = oracleCentErrors === 0;

  const gateFailures: string[] = [];
  if (!financialInvariancePassed) {
    gateFailures.push(`ORACLE_CENT_OR_SAFETY_ERRORS:${oracleCentErrors}`);
  }
  if (precision < minPrecision) {
    gateFailures.push(`PRECISION_BELOW_GATE:${precision.toFixed(3)}<${minPrecision}`);
  }
  if (recall < minRecall) {
    gateFailures.push(`RECALL_BELOW_GATE:${recall.toFixed(3)}<${minRecall}`);
  }
  if (falseBlockRate > maxFalseBlockRate) {
    gateFailures.push(`FALSE_BLOCK_RATE_ABOVE_GATE:${falseBlockRate.toFixed(3)}>${maxFalseBlockRate}`);
  }
  if (avgCostUsd > maxAvgCostUsd) {
    gateFailures.push(`AVG_COST_ABOVE_GATE:${avgCostUsd.toFixed(4)}>${maxAvgCostUsd}`);
  }

  return {
    candidate_name: params.candidateName,
    candidate_version: params.candidateVersion,
    total_cases: total,
    true_positives: tp,
    false_positives: fp,
    false_negatives: fn,
    false_blocks: falseBlocks,
    precision,
    recall,
    automation_coverage: automationCoverage,
    false_block_rate: falseBlockRate,
    avg_cost_usd: avgCostUsd,
    oracle_cent_errors: oracleCentErrors,
    total_oracle_detected_minor: totalOracleDetectedMinor,
    total_candidate_detected_minor: totalCandidateDetectedMinor,
    financial_invariance_passed: financialInvariancePassed,
    promotion_eligible: gateFailures.length === 0,
    gate_failures: gateFailures,
    case_results: caseResults,
  };
}
