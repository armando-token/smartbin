// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  computePackageDigest,
  VeriWasteError,
  type Citation,
  type DeadlineStatus,
  type DisputeAction,
  type DisputePackagePayload,
  type DisputeStatus,
  type PackageInvalidatedPayload,
  type RecipientChannel,
  type TraceDecision,
} from '../contracts/index.ts';
import { addMinor, assertSafeMinor, subMinor, sumMinor } from './money.ts';

export const DISPUTE_ALLOWED_TRANSITIONS: Record<DisputeStatus, readonly DisputeStatus[]> = {
  draft: ['needs_evidence', 'ready', 'withdrawn'],
  needs_evidence: ['ready', 'draft', 'withdrawn'],
  ready: ['approved', 'needs_evidence', 'draft', 'withdrawn'],
  approved: ['queued', 'needs_evidence', 'draft', 'withdrawn'],
  queued: ['sent', 'delivery_unknown', 'needs_evidence', 'draft', 'withdrawn'],
  sent: ['acknowledged', 'delivery_unknown', 'credited_partial', 'credited_full', 'denied'],
  delivery_unknown: ['sent', 'acknowledged', 'credited_partial', 'credited_full', 'denied'],
  acknowledged: ['credited_partial', 'credited_full', 'denied'],
  credited_partial: ['credited_partial', 'credited_full', 'denied'],
  credited_full: [],
  denied: ['draft'],
  withdrawn: [],
};

export function canTransitionDisputeStatus(
  from: DisputeStatus,
  to: DisputeStatus
): boolean {
  return DISPUTE_ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertDisputeTransition(
  from: DisputeStatus,
  to: DisputeStatus
): void {
  if (!canTransitionDisputeStatus(from, to)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Invalid dispute status transition: "${from}" -> "${to}"`,
      { from, to }
    );
  }
}

export interface ClaimableCandidateLine {
  readonly line_id: string;
  readonly line_number: number;
  readonly service_date: string | null;
  readonly description: string;
  readonly billed_minor: number;
  readonly expected_minor: number | null;
  readonly delta_minor: number | null;
  readonly abstained: boolean;
  readonly finding_status?: 'possible' | 'validated' | 'in_review' | 'abstained' | 'disputed' | 'credited' | 'denied' | null;
  readonly already_credited_minor?: number;
  readonly formula: string;
  readonly citations: readonly Citation[];
  readonly evidence_ids: readonly string[];
  readonly eligibility_deadline?: string | null;
  readonly deadline_status?: DeadlineStatus;
  readonly rule_source_type?: string | null;
  readonly contract_rule_id?: string | null;
}

export interface ExcludedDisputeLine {
  readonly line_id: string;
  readonly line_number: number;
  readonly reason: string;
}

export interface ClaimableDisputeLine extends ClaimableCandidateLine {
  readonly expected_minor: number;
  readonly delta_minor: number;
  readonly claimable_minor: number;
}

export interface ClaimableAmountResult {
  readonly claimable_lines: readonly ClaimableDisputeLine[];
  readonly excluded_lines: readonly ExcludedDisputeLine[];
  readonly total_claimable_minor: number;
}

/**
 * Computes claimable dispute lines and total claimable amount,
 * strictly excluding abstained lines, non-validated/denied/credited lines,
 * and already-reconciled credits (`FIN-03`, `FIN-16`, `VW-FIN-05`).
 */
export function computeClaimableDisputeLines(
  candidates: readonly ClaimableCandidateLine[]
): ClaimableAmountResult {
  const claimableLines: ClaimableDisputeLine[] = [];
  const excludedLines: ExcludedDisputeLine[] = [];

  for (const line of candidates) {
    if (
      line.abstained ||
      line.expected_minor === null ||
      line.delta_minor === null ||
      line.finding_status === 'abstained' ||
      line.finding_status === 'in_review'
    ) {
      excludedLines.push({
        line_id: line.line_id,
        line_number: line.line_number,
        reason: 'ABSTAINED_OR_IN_REVIEW',
      });
      continue;
    }
    if (line.finding_status === 'denied' || line.finding_status === 'credited') {
      excludedLines.push({
        line_id: line.line_id,
        line_number: line.line_number,
        reason: `FINDING_${line.finding_status.toUpperCase()}`,
      });
      continue;
    }
    if (line.finding_status && line.finding_status !== 'validated') {
      excludedLines.push({
        line_id: line.line_id,
        line_number: line.line_number,
        reason: 'NOT_VALIDATED',
      });
      continue;
    }

    assertSafeMinor(line.delta_minor, `line[${line.line_number}].delta_minor`);
    const alreadyCredited = line.already_credited_minor ?? 0;
    assertSafeMinor(alreadyCredited, `line[${line.line_number}].already_credited_minor`);
    if (alreadyCredited < 0) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        'already_credited_minor cannot be negative'
      );
    }

    const claimable = subMinor(line.delta_minor, alreadyCredited);
    if (claimable <= 0) {
      excludedLines.push({
        line_id: line.line_id,
        line_number: line.line_number,
        reason: 'NO_REMAINING_CLAIMABLE_BALANCE',
      });
      continue;
    }

    claimableLines.push({
      ...line,
      expected_minor: line.expected_minor,
      delta_minor: line.delta_minor,
      claimable_minor: claimable,
    });
  }

  return {
    claimable_lines: claimableLines,
    excluded_lines: excludedLines,
    total_claimable_minor: sumMinor(claimableLines.map((l) => l.claimable_minor)),
  };
}

export interface DisputeSealingDigestInput {
  readonly account_number: string;
  readonly vendor_name: string;
  readonly site_id: string;
  readonly currency: string;
  readonly total_claimed_minor: number;
  readonly recipient_email: string | null;
  readonly recipient_channel: RecipientChannel;
  readonly credit_window_days: number;
  readonly attachment_object_ids: readonly string[];
  readonly lines: readonly {
    readonly line_id: string;
    readonly line_number: number;
    readonly service_date: string | null;
    readonly billed_minor: number;
    readonly expected_minor: number;
    readonly delta_minor: number;
    readonly formula: string;
    readonly citations: readonly Citation[];
    readonly evidence_ids: readonly string[];
    readonly rule_source_type?: string | null;
    readonly contract_rule_id?: string | null;
    readonly eligibility_deadline?: string | null;
    readonly deadline_status?: DeadlineStatus;
  }[];
}

/**
 * Computes canonical SHA-256 sealing digest over lines, monetary source,
 * evidence refs, deadline policy, amount, and recipient (`FIN-17`).
 */
export function computeDisputeSealingDigest(input: DisputeSealingDigestInput): string {
  const sortedLines = [...input.lines]
    .sort((a, b) =>
      a.line_number !== b.line_number
        ? a.line_number - b.line_number
        : a.line_id < b.line_id
          ? -1
          : a.line_id > b.line_id
            ? 1
            : 0
    )
    .map((line) => ({
      line_id: line.line_id,
      line_number: line.line_number,
      service_date: line.service_date,
      billed_minor: line.billed_minor,
      expected_minor: line.expected_minor,
      delta_minor: line.delta_minor,
      formula: line.formula,
      monetary_source: {
        rule_source_type: line.rule_source_type ?? null,
        contract_rule_id: line.contract_rule_id ?? null,
        citations: [...line.citations],
      },
      evidence_refs: [...line.evidence_ids].sort(),
      deadline_policy: {
        eligibility_deadline: line.eligibility_deadline ?? null,
        deadline_status: line.deadline_status ?? null,
      },
    }));

  return computePackageDigest({
    lines: sortedLines,
    monetary_source: sortedLines.map((l) => ({
      line_id: l.line_id,
      ...l.monetary_source,
    })),
    evidence_refs: {
      line_evidence_ids: sortedLines.map((l) => ({
        line_id: l.line_id,
        evidence_ids: l.evidence_refs,
      })),
      attachment_object_ids: [...input.attachment_object_ids].sort(),
    },
    deadline_policy: {
      credit_window_days: input.credit_window_days,
      lines: sortedLines.map((l) => ({
        line_id: l.line_id,
        ...l.deadline_policy,
      })),
    },
    amount: {
      total_claimed_minor: input.total_claimed_minor,
      currency: input.currency.toUpperCase(),
    },
    recipient: {
      account_number: input.account_number,
      vendor_name: input.vendor_name,
      site_id: input.site_id,
      recipient_email: input.recipient_email,
      recipient_channel: input.recipient_channel,
    },
  });
}

export interface BuildSealedDisputePackageInput {
  readonly account_number: string;
  readonly vendor_name: string;
  readonly site_id: string;
  readonly site_name: string;
  readonly billing_period_start: string;
  readonly billing_period_end: string;
  readonly currency?: string;
  readonly credit_window_days?: number;
  readonly recipient_email: string | null;
  readonly recipient_channel: RecipientChannel;
  readonly requested_action?: string;
  readonly attachment_object_ids?: readonly string[];
  readonly candidate_lines: readonly ClaimableCandidateLine[];
}

export interface SealedDisputePackageResult {
  readonly package_payload: DisputePackagePayload;
  readonly package_digest: string;
  readonly sealing_digest: string;
  readonly total_claimed_minor: number;
  readonly excluded_lines: readonly ExcludedDisputeLine[];
}

export function buildSealedDisputePackage(
  input: BuildSealedDisputePackageInput
): SealedDisputePackageResult {
  const claimable = computeClaimableDisputeLines(input.candidate_lines);
  if (claimable.claimable_lines.length === 0 || claimable.total_claimable_minor <= 0) {
    throw new VeriWasteError(
      'VW_EVIDENCE_REQUIRED',
      'No validated, non-abstained claimable lines available for dispute package'
    );
  }

  const currency = (input.currency ?? 'USD').toUpperCase();
  const attachments = [...(input.attachment_object_ids ?? [])];
  const payloadLines: DisputePackagePayload['lines'] = claimable.claimable_lines.map((l) => ({
    line_id: l.line_id,
    line_number: l.line_number,
    service_date: l.service_date,
    description: l.description,
    billed_minor: l.billed_minor,
    expected_minor: l.expected_minor,
    delta_minor: l.claimable_minor,
    formula: l.formula,
    citations: [...l.citations],
    evidence_ids: [...l.evidence_ids],
  }));

  const packagePayload: DisputePackagePayload = {
    account_number: input.account_number,
    vendor_name: input.vendor_name,
    site_id: input.site_id,
    site_name: input.site_name,
    billing_period_start: input.billing_period_start,
    billing_period_end: input.billing_period_end,
    currency,
    lines: payloadLines,
    total_claimed_minor: claimable.total_claimable_minor,
    requested_action:
      input.requested_action ??
      `Issue credit adjustment of $${(claimable.total_claimable_minor / 100).toFixed(2)} ${currency}`,
    recipient_email: input.recipient_email,
    attachment_object_ids: attachments,
    draft_summary: `Deterministic claim for ${payloadLines.length} validated finding(s) totaling $${(claimable.total_claimable_minor / 100).toFixed(2)} ${currency}.`,
  };

  const packageDigest = computePackageDigest(packagePayload);
  const sealingDigest = computeDisputeSealingDigest({
    account_number: input.account_number,
    vendor_name: input.vendor_name,
    site_id: input.site_id,
    currency,
    total_claimed_minor: claimable.total_claimable_minor,
    recipient_email: input.recipient_email,
    recipient_channel: input.recipient_channel,
    credit_window_days: input.credit_window_days ?? 30,
    attachment_object_ids: attachments,
    lines: claimable.claimable_lines.map((l) => ({
      line_id: l.line_id,
      line_number: l.line_number,
      service_date: l.service_date,
      billed_minor: l.billed_minor,
      expected_minor: l.expected_minor,
      delta_minor: l.claimable_minor,
      formula: l.formula,
      citations: l.citations,
      evidence_ids: l.evidence_ids,
      rule_source_type: l.rule_source_type ?? null,
      contract_rule_id: l.contract_rule_id ?? null,
      eligibility_deadline: l.eligibility_deadline ?? null,
      deadline_status: l.deadline_status,
    })),
  });

  return {
    package_payload: packagePayload,
    package_digest: packageDigest,
    sealing_digest: sealingDigest,
    total_claimed_minor: claimable.total_claimable_minor,
    excluded_lines: claimable.excluded_lines,
  };
}

export interface ValidateDisputeApprovalInput {
  readonly dispute: Pick<
    DisputeAction,
    'id' | 'status' | 'expected_version' | 'package_payload' | 'package_digest'
  >;
  readonly expected_version: number;
  readonly package_digest: string;
  readonly guardian_decision: TraceDecision;
  readonly expected_sealing_digest?: string;
  readonly sealing_input?: DisputeSealingDigestInput;
}

export function validateDisputeApproval(
  input: ValidateDisputeApprovalInput
): { readonly valid: true; readonly recomputed_digest: string; readonly sealing_digest?: string } {
  if (input.guardian_decision !== 'PASS') {
    throw new VeriWasteError(
      'VW_EVIDENCE_REQUIRED',
      `Dispute approval blocked by Guardian decision: ${input.guardian_decision}`,
      { guardian_decision: input.guardian_decision }
    );
  }
  if (input.dispute.status !== 'ready') {
    throw new VeriWasteError(
      'VW_APPROVAL_EXPIRED_OR_INVALID',
      `Dispute "${input.dispute.id}" must be in status "ready" to approve; got "${input.dispute.status}"`
    );
  }
  if (input.dispute.expected_version !== input.expected_version) {
    throw new VeriWasteError(
      'VW_VERSION_CONFLICT',
      `Version conflict on dispute "${input.dispute.id}": expected ${input.dispute.expected_version}, got ${input.expected_version}`
    );
  }
  if (
    input.dispute.package_payload.lines.length === 0 ||
    input.dispute.package_payload.total_claimed_minor <= 0 ||
    input.dispute.package_payload.lines.some(
      (l) => l.expected_minor === null || l.delta_minor <= 0
    )
  ) {
    throw new VeriWasteError(
      'VW_EVIDENCE_REQUIRED',
      `Dispute "${input.dispute.id}" has no positive claimable validated lines`
    );
  }
  const recomputed = computePackageDigest(input.dispute.package_payload);
  if (
    recomputed !== input.dispute.package_digest ||
    input.package_digest !== recomputed
  ) {
    throw new VeriWasteError(
      'VW_APPROVAL_EXPIRED_OR_INVALID',
      `Package digest mismatch on dispute "${input.dispute.id}"`,
      {
        expected_digest: recomputed,
        provided_digest: input.package_digest,
      }
    );
  }
  let sealingDigest: string | undefined;
  if (input.expected_sealing_digest !== undefined && input.sealing_input !== undefined) {
    sealingDigest = computeDisputeSealingDigest(input.sealing_input);
    if (sealingDigest !== input.expected_sealing_digest) {
      throw new VeriWasteError(
        'VW_APPROVAL_EXPIRED_OR_INVALID',
        `Sealing digest mismatch on dispute "${input.dispute.id}"`,
        {
          expected_sealing_digest: sealingDigest,
          provided_sealing_digest: input.expected_sealing_digest,
        }
      );
    }
  }
  return {
    valid: true,
    recomputed_digest: recomputed,
    ...(sealingDigest !== undefined ? { sealing_digest: sealingDigest } : {}),
  };
}

export interface CreditLineAllocationInput {
  readonly line_id: string;
  readonly amount_minor: number;
}

export interface ExistingCreditAllocationRecord {
  readonly credit_voucher_key?: string | null;
  readonly line_id?: string | null;
  readonly allocated_minor: number;
  readonly surplus_minor: number;
}

export interface ReconcileDisputeCreditInput {
  readonly dispute: Pick<
    DisputeAction,
    'id' | 'status' | 'claimed_minor' | 'credited_minor' | 'surplus_minor'
  >;
  readonly amount_minor: number;
  readonly credit_voucher_key?: string | null;
  readonly existing_voucher_keys?: readonly string[];
  readonly existing_allocations?: readonly ExistingCreditAllocationRecord[];
  readonly allocations?: readonly CreditLineAllocationInput[];
  readonly currency?: string;
  readonly dispute_currency?: string;
}

export interface ReconcileDisputeCreditResult {
  readonly idempotent_replay: boolean;
  readonly credit_voucher_key: string | null;
  readonly applied_credit_minor: number;
  readonly surplus_added_minor: number;
  readonly new_credited_minor: number;
  readonly new_surplus_minor: number;
  readonly remaining_minor: number;
  readonly new_status: 'credited_partial' | 'credited_full';
  readonly line_allocations: readonly { readonly line_id: string; readonly allocated_minor: number }[];
}

/**
 * Reconciles partial, full, or excess credit payments (`FIN-16`, `VW-FIN-05`, `E15`).
 * - Excess payment over remaining claim routes to `surplus_minor` without inflating `credited_minor`.
 * - Preserves idempotency by `credit_voucher_key` (rejecting mismatched replay amount with `VW_IDEMPOTENCY_CONFLICT`).
 */
export function reconcileDisputeCredit(
  input: ReconcileDisputeCreditInput
): ReconcileDisputeCreditResult {
  assertSafeMinor(input.amount_minor, 'amount_minor');
  if (input.amount_minor <= 0) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      'Credit reconciliation amount_minor must be positive'
    );
  }

  if (
    input.currency &&
    input.dispute_currency &&
    input.currency.toUpperCase() !== input.dispute_currency.toUpperCase()
  ) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Credit currency "${input.currency}" does not match dispute currency "${input.dispute_currency}"`
    );
  }

  if (input.allocations && input.allocations.length > 0) {
    let allocSum = 0;
    for (let i = 0; i < input.allocations.length; i += 1) {
      const a = input.allocations[i]!;
      assertSafeMinor(a.amount_minor, `allocations[${i}].amount_minor`);
      if (a.amount_minor <= 0) {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `allocations[${i}].amount_minor must be positive`
        );
      }
      allocSum = addMinor(allocSum, a.amount_minor);
    }
    if (allocSum !== input.amount_minor) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `Sum of line allocations (${allocSum}) must equal amount_minor (${input.amount_minor})`
      );
    }
  }

  const voucherKey = input.credit_voucher_key ?? null;
  if (voucherKey !== null) {
    const matchingExisting = (input.existing_allocations ?? []).filter(
      (a) => a.credit_voucher_key === voucherKey
    );
    const keySeen =
      matchingExisting.length > 0 ||
      (input.existing_voucher_keys ?? []).includes(voucherKey);

    if (keySeen) {
      if (matchingExisting.length > 0) {
        const priorTotal = sumMinor(
          matchingExisting.map((a) => addMinor(a.allocated_minor, a.surplus_minor))
        );
        if (priorTotal !== input.amount_minor) {
          throw new VeriWasteError(
            'VW_IDEMPOTENCY_CONFLICT',
            `credit_voucher_key "${voucherKey}" was already used with amount ${priorTotal}; got ${input.amount_minor}`
          );
        }
      }
      const remaining = Math.max(
        0,
        subMinor(input.dispute.claimed_minor, input.dispute.credited_minor)
      );
      return {
        idempotent_replay: true,
        credit_voucher_key: voucherKey,
        applied_credit_minor: 0,
        surplus_added_minor: 0,
        new_credited_minor: input.dispute.credited_minor,
        new_surplus_minor: input.dispute.surplus_minor,
        remaining_minor: remaining,
        new_status: remaining === 0 ? 'credited_full' : 'credited_partial',
        line_allocations: [],
      };
    }
  }

  const allowedPriorStatuses: readonly DisputeStatus[] = [
    'sent',
    'delivery_unknown',
    'acknowledged',
    'credited_partial',
  ];
  if (!allowedPriorStatuses.includes(input.dispute.status)) {
    throw new VeriWasteError(
      'VW_VALIDATION_ERROR',
      `Cannot reconcile credit while dispute is in status "${input.dispute.status}"`
    );
  }

  const remainingBefore = Math.max(
    0,
    subMinor(input.dispute.claimed_minor, input.dispute.credited_minor)
  );
  const appliedCredit = Math.min(input.amount_minor, remainingBefore);
  const surplusAdded = subMinor(input.amount_minor, appliedCredit);

  const lineAllocations: { line_id: string; allocated_minor: number }[] = [];
  if (input.allocations && input.allocations.length > 0 && appliedCredit > 0) {
    let remainingApply = appliedCredit;
    for (const alloc of input.allocations) {
      const lineApply = Math.min(alloc.amount_minor, remainingApply);
      remainingApply = subMinor(remainingApply, lineApply);
      if (lineApply > 0) {
        lineAllocations.push({ line_id: alloc.line_id, allocated_minor: lineApply });
      }
    }
  }

  const newCredited = addMinor(input.dispute.credited_minor, appliedCredit);
  const newSurplus = addMinor(input.dispute.surplus_minor, surplusAdded);
  const remainingAfter = Math.max(0, subMinor(input.dispute.claimed_minor, newCredited));
  const newStatus: 'credited_partial' | 'credited_full' =
    remainingAfter === 0 ? 'credited_full' : 'credited_partial';

  return {
    idempotent_replay: false,
    credit_voucher_key: voucherKey,
    applied_credit_minor: appliedCredit,
    surplus_added_minor: surplusAdded,
    new_credited_minor: newCredited,
    new_surplus_minor: newSurplus,
    remaining_minor: remainingAfter,
    new_status: newStatus,
    line_allocations: lineAllocations,
  };
}

export interface InvalidateDisputeOnEvidenceChangeInput {
  readonly dispute: Pick<
    DisputeAction,
    'id' | 'audit_id' | 'site_id' | 'status' | 'package_digest' | 'expected_version'
  >;
  readonly updated_package_payload: DisputePackagePayload;
  readonly reason: string;
  readonly triggered_by_event_id: string | null;
  readonly active_approval_id: string | null;
  readonly target_status?: 'needs_evidence' | 'draft';
}

export type InvalidateDisputeResult =
  | {
      readonly invalidated: false;
      readonly reason: 'ALREADY_DISPATCHED_OR_TERMINAL';
    }
  | {
      readonly invalidated: true;
      readonly new_status: 'needs_evidence' | 'draft';
      readonly new_expected_version: number;
      readonly prior_digest: string;
      readonly new_digest: string;
      readonly event_payload: PackageInvalidatedPayload;
    };

export function invalidateDisputeOnEvidenceChange(
  input: InvalidateDisputeOnEvidenceChangeInput
): InvalidateDisputeResult {
  const preDispatchStatuses: readonly DisputeStatus[] = [
    'draft',
    'needs_evidence',
    'ready',
    'approved',
    'queued',
  ];
  if (!preDispatchStatuses.includes(input.dispute.status)) {
    return {
      invalidated: false,
      reason: 'ALREADY_DISPATCHED_OR_TERMINAL',
    };
  }

  const newDigest = computePackageDigest(input.updated_package_payload);
  const newStatus = input.target_status ?? 'needs_evidence';

  return {
    invalidated: true,
    new_status: newStatus,
    new_expected_version: input.dispute.expected_version + 1,
    prior_digest: input.dispute.package_digest,
    new_digest: newDigest,
    event_payload: {
      dispute_id: input.dispute.id,
      audit_id: input.dispute.audit_id,
      site_id: input.dispute.site_id,
      reason: input.reason,
      triggered_by_event_id: input.triggered_by_event_id,
      prior_digest: input.dispute.package_digest,
      new_digest: newDigest,
      revoked_approval_id: input.active_approval_id,
    },
  };
}
