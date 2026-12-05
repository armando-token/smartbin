import type {
  AgentTraceLog,
  AuditRevalidationDto,
  BinPhotoEvidence,
  CaptureArtifact,
  CaptureEvent,
  ContractReviewDto,
  ContractRule,
  CorrectiveActionDto,
  DepositBondClaimDto,
  DepositBondPaymentDto,
  DisputeAction,
  EvidenceLink,
  FactoryTemplateVersionDto,
  FieldCaptureSession,
  FieldObservation,
  Finding,
  InvoiceAudit,
  InvoiceLine,
  InvoiceRevision,
  MunicipalTariffSnapshot,
  ReportExportDto,
  RscoMeasuredSampleDto,
  RscopPlanDto,
  Site,
  WeightTicket,
} from '@veriwaste/contracts';
import {
  toCivilDateString,
  toIsoString,
  toNullableCivilDateString,
  toNullableIsoString,
  toNullableNumber,
  toNumber,
} from './db.js';

export function mapSiteRow(row: Record<string, unknown>): Site {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    vendor_account_number: String(row.vendor_account_number),
    vendor_name: String(row.vendor_name),
    name: String(row.name),
    address_line1: String(row.address_line1),
    city: String(row.city),
    state: String(row.state),
    postal_code: String(row.postal_code),
    customer_class: row.customer_class as Site['customer_class'],
    has_compactor: row.has_compactor === null ? null : Boolean(row.has_compactor),
    bins_config: Array.isArray(row.bins_config) ? row.bins_config : [],
    service_config:
      row.service_config && typeof row.service_config === 'object'
        ? (row.service_config as Site['service_config'])
        : {
            weekend_service: false,
            excess_cardboard_basis: null,
            service_days: [],
            evergreen_notice_days: null,
            renewal_effective_date: null,
            credit_window_days: 30,
            proration_weight: 1,
          },
    effective_from: toCivilDateString(row.effective_from),
    effective_to: toNullableCivilDateString(row.effective_to),
    ...(row.timezone ? { timezone: String(row.timezone) } : {}),
    created_at: toIsoString(row.created_at),
  };
}

export function mapAuditRow(row: Record<string, unknown>): InvoiceAudit {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    vendor_name: row.vendor_name === null ? null : String(row.vendor_name),
    vendor_account_number:
      row.vendor_account_number === null ? null : String(row.vendor_account_number),
    invoice_number: row.invoice_number === null ? null : String(row.invoice_number),
    latest_revision: toNumber(row.latest_revision, 1),
    billing_period_start: toNullableCivilDateString(row.billing_period_start),
    billing_period_end: toNullableCivilDateString(row.billing_period_end),
    invoice_issue_date: toNullableCivilDateString(row.invoice_issue_date),
    total_billed_minor: toNullableNumber(row.total_billed_minor),
    total_expected_minor: toNullableNumber(row.total_expected_minor),
    total_delta_minor: toNullableNumber(row.total_delta_minor),
    status: row.status as InvoiceAudit['status'],
    ...(row.revalidation_status
      ? {
          revalidation_status:
            row.revalidation_status as InvoiceAudit['revalidation_status'],
        }
      : {}),
    active_run_id: String(row.active_run_id),
    calculation_manifest:
      row.calculation_manifest && typeof row.calculation_manifest === 'object'
        ? (row.calculation_manifest as InvoiceAudit['calculation_manifest'])
        : {},
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}

export function mapRevisionRow(row: Record<string, unknown>): InvoiceRevision {
  const extractedRaw =
    row.extracted_payload &&
    typeof row.extracted_payload === 'object' &&
    Object.keys(row.extracted_payload as Record<string, unknown>).length > 0
      ? (row.extracted_payload as InvoiceRevision['extracted_payload'])
      : null;

  const manifestRaw =
    row.manifest &&
    typeof row.manifest === 'object' &&
    Object.keys(row.manifest as Record<string, unknown>).length > 0
      ? (row.manifest as InvoiceRevision['manifest'])
      : null;

  return {
    id: String(row.id),
    org_id: String(row.org_id),
    audit_id: String(row.audit_id),
    revision_number: toNumber(row.revision_number, 1),
    object_id: String(row.object_id),
    object_sha256: String(row.object_sha256),
    prior_balance_minor: toNullableNumber(row.prior_balance_minor),
    current_charges_minor: toNullableNumber(row.current_charges_minor),
    taxes_minor: toNullableNumber(row.taxes_minor),
    discounts_minor: toNullableNumber(row.discounts_minor),
    payments_minor: toNullableNumber(row.payments_minor),
    credits_minor: toNullableNumber(row.credits_minor),
    adjustments_minor: toNullableNumber(row.adjustments_minor),
    total_due_minor: toNullableNumber(row.total_due_minor),
    extracted_payload: extractedRaw,
    manifest: manifestRaw,
    created_at: toIsoString(row.created_at),
  };
}

export function mapInvoiceLineRow(row: Record<string, unknown>): InvoiceLine {
  const steps = Array.isArray(row.calculation_steps) ? row.calculation_steps : [];
  const metaStep = steps.find(
    (s) => s && typeof s === 'object' && (s as Record<string, unknown>).label === '__line_meta__'
  ) as Record<string, unknown> | undefined;
  const metaInputs = (metaStep?.inputs as Record<string, unknown> | undefined) ?? {};

  return {
    id: String(row.id),
    org_id: String(row.org_id),
    audit_id: String(row.audit_id),
    revision_id: String(row.revision_id),
    line_number: toNumber(row.line_number, 1),
    service_date: toNullableCivilDateString(row.service_date),
    stream: (row.stream || 'unknown') as InvoiceLine['stream'],
    description: String(row.description),
    quantity: toNullableNumber(row.quantity),
    unit: row.unit === null ? null : String(row.unit),
    billed_minor: toNumber(row.billed_minor, 0),
    expected_minor: toNullableNumber(row.expected_minor),
    delta_minor: toNullableNumber(row.delta_minor),
    currency: String(row.currency || 'USD').trim(),
    rule_id: row.rule_id === null ? null : String(row.rule_id),
    rule_version: row.rule_version === null ? null : String(row.rule_version),
    applied_base_minor: toNullableNumber(row.applied_base_minor),
    calculation_steps: steps.filter(
      (s) => !(s && typeof s === 'object' && (s as Record<string, unknown>).label === '__line_meta__')
    ) as InvoiceLine['calculation_steps'],
    citations: Array.isArray(row.citations) ? (row.citations as InvoiceLine['citations']) : [],
    evidence_status: (row.evidence_status || 'NOT_REQUIRED') as InvoiceLine['evidence_status'],
    priority_score: toNumber(row.priority_score, 0),
    approval_required: Boolean(row.approval_required),
    eligibility_deadline: toNullableCivilDateString(row.eligibility_deadline),
    deadline_status: (row.deadline_status || 'uncertain_deadline') as InvoiceLine['deadline_status'],
    is_proxy_rate: Boolean(row.is_proxy_rate ?? metaInputs.is_proxy_rate),
    abstained: Boolean(row.abstained ?? metaInputs.abstained),
    abstention_reason:
      typeof row.abstention_reason === 'string'
        ? row.abstention_reason
        : typeof metaInputs.abstention_reason === 'string'
          ? metaInputs.abstention_reason
          : null,
    notification_date: toNullableCivilDateString(row.notification_date),
    rule_source_type:
      row.rule_source_type === null || row.rule_source_type === undefined
        ? null
        : String(row.rule_source_type),
    contract_rule_id:
      row.contract_rule_id === null || row.contract_rule_id === undefined
        ? null
        : String(row.contract_rule_id),
  };
}

export function mapFindingRow(row: Record<string, unknown>): Finding {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    audit_id: String(row.audit_id),
    revision_id: String(row.revision_id),
    line_id: row.line_id === null ? null : String(row.line_id),
    finding_code: String(row.finding_code),
    category: String(row.category),
    severity: (row.severity || 'medium') as Finding['severity'],
    possible_minor: toNumber(row.possible_minor, 0),
    validated_minor: toNumber(row.validated_minor, 0),
    status: row.status as Finding['status'],
    summary: String(row.summary),
    formula_text: String(row.formula_text),
    citations: Array.isArray(row.citations) ? (row.citations as Finding['citations']) : [],
    evidence_status: (row.evidence_status || 'NOT_REQUIRED') as Finding['evidence_status'],
    is_proxy_rate: String(row.finding_code).includes('PROXY'),
  };
}

export function mapEvidenceLinkRow(row: Record<string, unknown>): EvidenceLink {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    audit_id: String(row.audit_id),
    line_id: String(row.line_id),
    service_event_id: row.service_event_id === null ? null : String(row.service_event_id),
    photo_evidence_id: row.photo_evidence_id === null ? null : String(row.photo_evidence_id),
    weight_ticket_id: row.weight_ticket_id === null ? null : String(row.weight_ticket_id),
    match_status: row.match_status as EvidenceLink['match_status'],
    confidence: toNumber(row.confidence, 0),
    candidate_ids: Array.isArray(row.candidate_ids)
      ? row.candidate_ids.map(String)
      : [],
    resolved_by: row.resolved_by === null ? null : String(row.resolved_by),
    resolution_reason: row.resolution_reason === null ? null : String(row.resolution_reason),
    session_id:
      row.session_id === null || row.session_id === undefined ? null : String(row.session_id),
    observation_id:
      row.observation_id === null || row.observation_id === undefined
        ? null
        : String(row.observation_id),
    created_at: toIsoString(row.created_at),
  };
}

export function mapBinPhotoEvidenceRow(row: Record<string, unknown>): BinPhotoEvidence {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    bin_id: String(row.bin_id),
    stream: row.stream as BinPhotoEvidence['stream'],
    captured_at_utc: toIsoString(row.captured_at_utc),
    captured_local_date: toCivilDateString(row.captured_local_date),
    phase: row.phase as BinPhotoEvidence['phase'],
    object_id: String(row.object_id),
    sanitized_object_id:
      row.sanitized_object_id === null ? null : String(row.sanitized_object_id),
    image_sha256: String(row.image_sha256),
    quality_status: row.quality_status as BinPhotoEvidence['quality_status'],
    fill_band: (row.fill_band ?? null) as BinPhotoEvidence['fill_band'],
    proposed_labels: Array.isArray(row.proposed_labels)
      ? (row.proposed_labels as BinPhotoEvidence['proposed_labels'])
      : [],
    confirmed_labels: Array.isArray(row.confirmed_labels)
      ? (row.confirmed_labels as BinPhotoEvidence['confirmed_labels'])
      : null,
    confirmation_status:
      row.confirmation_status as BinPhotoEvidence['confirmation_status'],
    abstention_reason:
      row.abstention_reason === null ? null : String(row.abstention_reason),
    expected_version: toNumber(row.expected_version, 1),
    confirmed_by: row.confirmed_by === null ? null : String(row.confirmed_by),
    confirmed_at: toNullableIsoString(row.confirmed_at),
    session_id:
      row.session_id === null || row.session_id === undefined ? null : String(row.session_id),
    ...(row.source_mode ? { source_mode: String(row.source_mode) } : {}),
    created_at: toIsoString(row.created_at),
  };
}

export function mapDisputeRow(row: Record<string, unknown>): DisputeAction {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    audit_id: String(row.audit_id),
    revision_number: toNumber(row.revision_number, 1),
    status: row.status as DisputeAction['status'],
    finding_ids: Array.isArray(row.finding_ids) ? row.finding_ids.map(String) : [],
    package_payload: row.package_payload as DisputeAction['package_payload'],
    package_digest: String(row.package_digest),
    recipient_email: row.recipient_email === null ? null : String(row.recipient_email),
    recipient_channel: row.recipient_channel as DisputeAction['recipient_channel'],
    expected_version: toNumber(row.expected_version, 1),
    approved_by: row.approved_by === null ? null : String(row.approved_by),
    approved_at: toNullableIsoString(row.approved_at),
    sent_at: toNullableIsoString(row.sent_at),
    external_ref: row.external_ref === null ? null : String(row.external_ref),
    claimed_minor: toNumber(row.claimed_minor, 0),
    credited_minor: toNumber(row.credited_minor, 0),
    surplus_minor: toNumber(row.surplus_minor, 0),
    denial_reason: row.denial_reason === null ? null : String(row.denial_reason),
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}

export function mapTariffSnapshotRow(row: Record<string, unknown>): MunicipalTariffSnapshot {
  return {
    id: String(row.id),
    org_id: row.org_id === null ? null : String(row.org_id),
    source_id: String(row.source_id),
    jurisdiction: String(row.jurisdiction),
    source_url: String(row.source_url),
    customer_class: row.customer_class as MunicipalTariffSnapshot['customer_class'],
    fetched_at: toIsoString(row.fetched_at),
    effective_from: toCivilDateString(row.effective_from),
    effective_to: toNullableCivilDateString(row.effective_to),
    raw_object_sha256: String(row.raw_object_sha256),
    parser_version: String(row.parser_version),
    parsed_rules:
      row.parsed_rules && typeof row.parsed_rules === 'object'
        ? (row.parsed_rules as Record<string, unknown>)
        : {},
    raw_content_ref: String(row.raw_content_ref),
    is_live: Boolean(row.is_live),
    is_replay: Boolean(row.is_replay),
    status: row.status as MunicipalTariffSnapshot['status'],
    reviewed_by: row.reviewed_by === null ? null : String(row.reviewed_by),
    reviewed_at: toNullableIsoString(row.reviewed_at),
    created_at: toIsoString(row.created_at),
  };
}

export function mapWeightTicketRow(row: Record<string, unknown>): WeightTicket {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    ticket_number: String(row.ticket_number),
    hauler_name: String(row.hauler_name),
    material_code: String(row.material_code),
    stream: row.stream as WeightTicket['stream'],
    raw_weight: toNumber(row.raw_weight, 0),
    raw_unit: row.raw_unit as WeightTicket['raw_unit'],
    normalized_kg: toNumber(row.normalized_kg, 0),
    normalized_kg_exact:
      row.normalized_kg_exact === null || row.normalized_kg_exact === undefined
        ? null
        : String(row.normalized_kg_exact),
    destination_facility: String(row.destination_facility ?? ''),
    destination_verified: Boolean(row.destination_verified),
    declared_destination:
      row.declared_destination === null || row.declared_destination === undefined
        ? null
        : String(row.declared_destination),
    verified_destination:
      row.verified_destination === null || row.verified_destination === undefined
        ? null
        : String(row.verified_destination),
    verified_treatment:
      row.verified_treatment === null || row.verified_treatment === undefined
        ? null
        : String(row.verified_treatment),
    destination_evidence_object_id:
      row.destination_evidence_object_id === null ||
      row.destination_evidence_object_id === undefined
        ? null
        : String(row.destination_evidence_object_id),
    destination_verified_at: toNullableIsoString(row.destination_verified_at),
    destination_verified_ref:
      row.destination_verified_ref === null || row.destination_verified_ref === undefined
        ? null
        : String(row.destination_verified_ref),
    requires_destination_evidence_review: Boolean(row.requires_destination_evidence_review),
    gross_weight: toNullableNumber(row.gross_weight),
    tare_weight: toNullableNumber(row.tare_weight),
    net_weight: toNullableNumber(row.net_weight),
    scale_resolution: toNullableNumber(row.scale_resolution),
    ...(row.ticket_status
      ? { ticket_status: row.ticket_status as WeightTicket['ticket_status'] }
      : {}),
    hauler_account_number:
      row.hauler_account_number === null || row.hauler_account_number === undefined
        ? null
        : String(row.hauler_account_number),
    batch_id: row.batch_id === null || row.batch_id === undefined ? null : String(row.batch_id),
    source_session_id:
      row.source_session_id === null || row.source_session_id === undefined
        ? null
        : String(row.source_session_id),
    source_observation_id:
      row.source_observation_id === null || row.source_observation_id === undefined
        ? null
        : String(row.source_observation_id),
    ...(row.revision_number !== undefined && row.revision_number !== null
      ? { revision_number: toNumber(row.revision_number, 1) }
      : {}),
    allocation_method: row.allocation_method as WeightTicket['allocation_method'],
    transfer_date: toCivilDateString(row.transfer_date),
    manifest_ref: row.manifest_ref === null ? null : String(row.manifest_ref),
    object_id: row.object_id === null ? null : String(row.object_id),
    dedupe_fingerprint: String(row.dedupe_fingerprint),
    created_at: toIsoString(row.created_at),
  };
}

export function mapCorrectiveActionRow(row: Record<string, unknown>): CorrectiveActionDto {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    shift: String(row.shift ?? ''),
    stream: row.stream as CorrectiveActionDto['stream'],
    issue_type: String(row.issue_type),
    material_code: String(row.material_code ?? ''),
    assigned_to: String(row.assigned_to ?? ''),
    instruction: String(row.instruction),
    due_date: toCivilDateString(row.due_date),
    status: (row.status || 'open') as CorrectiveActionDto['status'],
    followup_photo_id:
      row.followup_photo_id === null ? null : String(row.followup_photo_id),
    rscop_plan_id: row.rscop_plan_id === null ? null : String(row.rscop_plan_id),
    source_evidence_id:
      row.source_evidence_id === null || row.source_evidence_id === undefined
        ? null
        : String(row.source_evidence_id),
    source_observation_id:
      row.source_observation_id === null || row.source_observation_id === undefined
        ? null
        : String(row.source_observation_id),
    closed_by: row.closed_by === null || row.closed_by === undefined ? null : String(row.closed_by),
    closed_at: toNullableIsoString(row.closed_at),
    closure_notes:
      row.closure_notes === null || row.closure_notes === undefined
        ? null
        : String(row.closure_notes),
    verified_by:
      row.verified_by === null || row.verified_by === undefined ? null : String(row.verified_by),
    verified_at: toNullableIsoString(row.verified_at),
    created_at: toIsoString(row.created_at),
  };
}

export function mapRscopPlanRow(row: Record<string, unknown>): RscopPlanDto {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    period_start: toCivilDateString(row.period_start),
    period_end: toCivilDateString(row.period_end),
    findings_summary:
      row.findings_summary && typeof row.findings_summary === 'object'
        ? (row.findings_summary as Record<string, unknown>)
        : {},
    training_log: Array.isArray(row.training_log)
      ? (row.training_log as Record<string, unknown>[])
      : [],
    actions_summary:
      row.actions_summary && typeof row.actions_summary === 'object'
        ? (row.actions_summary as Record<string, unknown>)
        : {},
    signed_by: row.signed_by === null ? null : String(row.signed_by),
    signed_at: toNullableIsoString(row.signed_at),
    status: (row.status || 'draft') as RscopPlanDto['status'],
  };
}

export function mapReportExportRow(row: Record<string, unknown>): ReportExportDto {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: row.site_id === null ? null : String(row.site_id),
    framework: row.framework as ReportExportDto['framework'],
    period_start: toCivilDateString(row.period_start),
    period_end: toCivilDateString(row.period_end),
    revision_number: toNumber(row.revision_number, 1),
    parent_export_id:
      row.parent_export_id === null ? null : String(row.parent_export_id),
    package_sha256: String(row.package_sha256),
    totals_snapshot:
      row.totals_snapshot && typeof row.totals_snapshot === 'object'
        ? (row.totals_snapshot as Record<string, unknown>)
        : {},
    diff_from_prior:
      row.diff_from_prior && typeof row.diff_from_prior === 'object'
        ? (row.diff_from_prior as ReportExportDto['diff_from_prior'])
        : null,
    reviewed_by: row.reviewed_by === null ? null : String(row.reviewed_by),
    signed_at: toNullableIsoString(row.signed_at),
    created_at: toIsoString(row.created_at),
  };
}

export function mapTraceLogRow(row: Record<string, unknown>): AgentTraceLog {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: row.site_id === null ? null : String(row.site_id),
    trace_id: String(row.trace_id),
    span_id: String(row.span_id),
    parent_span_id: row.parent_span_id === null ? null : String(row.parent_span_id),
    job_id: row.job_id === null ? null : String(row.job_id),
    run_id: row.run_id === null ? null : String(row.run_id),
    actor_role: String(row.actor_role),
    agent_name: String(row.agent_name),
    tool_name: row.tool_name === null ? null : String(row.tool_name),
    prompt_version: row.prompt_version === null ? null : String(row.prompt_version),
    model_id: row.model_id === null ? null : String(row.model_id),
    model_version: row.model_version === null ? null : String(row.model_version),
    latency_ms: toNumber(row.latency_ms, 0),
    tokens_in: toNullableNumber(row.tokens_in),
    tokens_cached: toNullableNumber(row.tokens_cached),
    tokens_out: toNullableNumber(row.tokens_out),
    cost_usd: toNullableNumber(row.cost_usd),
    cost_is_estimated: Boolean(row.cost_is_estimated),
    decision: row.decision as AgentTraceLog['decision'],
    reason_code: row.reason_code === null ? null : String(row.reason_code),
    metadata_scrubbed:
      row.metadata_scrubbed && typeof row.metadata_scrubbed === 'object'
        ? (row.metadata_scrubbed as Record<string, unknown>)
        : {},
    is_replay: Boolean(row.is_replay),
    created_at: toIsoString(row.created_at),
  };
}

export function mapFactoryTemplateRow(row: Record<string, unknown>): FactoryTemplateVersionDto {
  const evalMetrics =
    row.eval_metrics && typeof row.eval_metrics === 'object'
      ? (row.eval_metrics as Record<string, unknown>)
      : {};
  return {
    id: String(row.id),
    template_name: String(row.template_name),
    version: String(row.version),
    status: row.status as FactoryTemplateVersionDto['status'],
    changelog: Array.isArray(row.changelog) ? row.changelog.map(String) : [],
    eval_metrics: {
      precision: toNumber(evalMetrics.precision, 0),
      recall: toNumber(evalMetrics.recall, 0),
      automation_coverage: toNumber(evalMetrics.automation_coverage, 0),
      false_block_rate: toNumber(evalMetrics.false_block_rate, 0),
      avg_cost_usd: toNumber(evalMetrics.avg_cost_usd, 0),
    },
    created_at: toIsoString(row.created_at),
  };
}

export function mapContractReviewRow(row: Record<string, unknown>): ContractReviewDto {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: row.site_id === null ? null : String(row.site_id),
    object_id: String(row.object_id),
    vendor_name: String(row.vendor_name),
    vendor_account_number: String(row.vendor_account_number),
    contract_code: String(row.contract_code),
    currency: String(row.currency || 'USD').trim(),
    precedence_tier: toNumber(row.precedence_tier, 10),
    effective_from: toCivilDateString(row.effective_from),
    effective_to: toNullableCivilDateString(row.effective_to),
    status: row.status as ContractReviewDto['status'],
    proposed_clauses: Array.isArray(row.proposed_clauses)
      ? (row.proposed_clauses as ContractReviewDto['proposed_clauses'])
      : [],
    reviewer_notes: row.reviewer_notes === null ? null : String(row.reviewer_notes),
    expected_version: toNumber(row.expected_version, 1),
    created_by: String(row.created_by),
    published_by: row.published_by === null ? null : String(row.published_by),
    published_at: toNullableIsoString(row.published_at),
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}

export function mapContractRuleRow(row: Record<string, unknown>): ContractRule {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: row.site_id === null ? null : String(row.site_id),
    contract_code: String(row.contract_code),
    revision: toNumber(row.revision, 1),
    rule_id: String(row.rule_id),
    rule_type: String(row.rule_type),
    page_number: toNumber(row.page_number, 1),
    clause_text: String(row.clause_text),
    typed_rule:
      row.typed_rule && typeof row.typed_rule === 'object'
        ? (row.typed_rule as Record<string, unknown>)
        : {},
    unit: String(row.unit),
    priority: toNumber(row.priority, 100),
    ...(row.precedence_tier !== undefined && row.precedence_tier !== null
      ? { precedence_tier: toNumber(row.precedence_tier, 10) }
      : {}),
    contract_review_id:
      row.contract_review_id === null || row.contract_review_id === undefined
        ? null
        : String(row.contract_review_id),
    source_object_id:
      row.source_object_id === null || row.source_object_id === undefined
        ? null
        : String(row.source_object_id),
    vendor_account_number:
      row.vendor_account_number === null || row.vendor_account_number === undefined
        ? null
        : String(row.vendor_account_number),
    effective_from: toCivilDateString(row.effective_from),
    effective_to: toNullableCivilDateString(row.effective_to),
    status: row.status as ContractRule['status'],
    citation: String(row.citation),
    approved_by: row.approved_by === null ? null : String(row.approved_by),
    approved_at: toNullableIsoString(row.approved_at),
    retired_at: toNullableIsoString(row.retired_at),
    retired_by:
      row.retired_by === null || row.retired_by === undefined ? null : String(row.retired_by),
    publication_event_id:
      row.publication_event_id === null || row.publication_event_id === undefined
        ? null
        : String(row.publication_event_id),
    publication_digest:
      row.publication_digest === null || row.publication_digest === undefined
        ? null
        : String(row.publication_digest),
    created_at: toIsoString(row.created_at),
  };
}

export function mapAuditRevalidationRow(row: Record<string, unknown>): AuditRevalidationDto {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    audit_id: String(row.audit_id),
    prior_revision_id: String(row.prior_revision_id),
    new_revision_id: row.new_revision_id === null ? null : String(row.new_revision_id),
    revalidation_status: row.revalidation_status as AuditRevalidationDto['revalidation_status'],
    lacks_source_provenance: Boolean(row.lacks_source_provenance),
    reason_codes: Array.isArray(row.reason_codes) ? row.reason_codes.map(String) : [],
    preserved_dispute_ids: Array.isArray(row.preserved_dispute_ids)
      ? row.preserved_dispute_ids.map(String)
      : [],
    created_at: toIsoString(row.created_at),
    completed_at: toNullableIsoString(row.completed_at),
  };
}

export function mapFieldSessionRow(row: Record<string, unknown>): FieldCaptureSession {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    operator_user_id: String(row.operator_user_id),
    bin_id: row.bin_id === null ? null : String(row.bin_id),
    batch_ref: row.batch_ref === null ? null : String(row.batch_ref),
    client_session_key: String(row.client_session_key),
    run_profile: row.run_profile as FieldCaptureSession['run_profile'],
    app_surface: String(row.app_surface || 'veriwaste_web'),
    app_version: String(row.app_version || '1.0.0'),
    status: row.status as FieldCaptureSession['status'],
    device_started_at: toIsoString(row.device_started_at),
    server_started_at: toIsoString(row.server_started_at),
    device_ended_at: toNullableIsoString(row.device_ended_at),
    server_ended_at: toNullableIsoString(row.server_ended_at),
    expected_version: toNumber(row.expected_version, 1),
    metadata:
      row.metadata && typeof row.metadata === 'object'
        ? (row.metadata as Record<string, unknown>)
        : {},
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}

export function mapCaptureEventRow(row: Record<string, unknown>): CaptureEvent {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    session_id: String(row.session_id),
    seq: toNumber(row.seq, 1),
    idempotency_key: String(row.idempotency_key),
    device_timestamp_utc: toIsoString(row.device_timestamp_utc),
    server_received_at: toIsoString(row.server_received_at),
    monotonic_offset_ms: toNumber(row.monotonic_offset_ms, 0),
    clock_skew_ms: toNullableNumber(row.clock_skew_ms),
    clock_skew_warning: Boolean(row.clock_skew_warning),
    source_mode: row.source_mode as CaptureEvent['source_mode'],
    event_type: row.event_type as CaptureEvent['event_type'],
    payload_sha256: row.payload_sha256 === null ? null : String(row.payload_sha256),
    state: row.state as CaptureEvent['state'],
    payload:
      row.payload && typeof row.payload === 'object'
        ? (row.payload as Record<string, unknown>)
        : {},
    created_at: toIsoString(row.created_at),
  };
}

export function mapCaptureArtifactRow(row: Record<string, unknown>): CaptureArtifact {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    session_id: String(row.session_id),
    event_id: row.event_id === null ? null : String(row.event_id),
    stored_object_id: String(row.stored_object_id),
    derived_object_id: row.derived_object_id === null ? null : String(row.derived_object_id),
    artifact_kind: row.artifact_kind as CaptureArtifact['artifact_kind'],
    source_origin: row.source_origin as CaptureArtifact['source_origin'],
    sha256: String(row.sha256),
    mime_type: String(row.mime_type),
    byte_size: toNumber(row.byte_size, 0),
    duration_ms: toNullableNumber(row.duration_ms),
    clip_offset_ms: toNullableNumber(row.clip_offset_ms),
    quality_metrics:
      row.quality_metrics && typeof row.quality_metrics === 'object'
        ? (row.quality_metrics as CaptureArtifact['quality_metrics'])
        : {},
    status: row.status as CaptureArtifact['status'],
    created_at: toIsoString(row.created_at),
  };
}

export function mapFieldObservationRow(row: Record<string, unknown>): FieldObservation {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    session_id: row.session_id === null ? null : String(row.session_id),
    artifact_id: row.artifact_id === null ? null : String(row.artifact_id),
    observation_type: row.observation_type as FieldObservation['observation_type'],
    field_name: String(row.field_name),
    raw_value: row.raw_value === null ? null : String(row.raw_value),
    raw_unit: row.raw_unit === null ? null : String(row.raw_unit),
    normalized_value: row.normalized_value === null ? null : String(row.normalized_value),
    normalized_unit: row.normalized_unit === null ? null : String(row.normalized_unit),
    weight_kind: (row.weight_kind ?? null) as FieldObservation['weight_kind'],
    exact_source_ref:
      row.exact_source_ref && typeof row.exact_source_ref === 'object'
        ? (row.exact_source_ref as Record<string, unknown>)
        : {},
    proposed_payload:
      row.proposed_payload && typeof row.proposed_payload === 'object'
        ? (row.proposed_payload as Record<string, unknown>)
        : {},
    confirmed_payload:
      row.confirmed_payload && typeof row.confirmed_payload === 'object'
        ? (row.confirmed_payload as Record<string, unknown>)
        : null,
    status: row.status as FieldObservation['status'],
    contradiction_details:
      row.contradiction_details && typeof row.contradiction_details === 'object'
        ? (row.contradiction_details as Record<string, unknown>)
        : null,
    prior_value:
      row.prior_value && typeof row.prior_value === 'object'
        ? (row.prior_value as Record<string, unknown>)
        : null,
    correction_reason: row.correction_reason === null ? null : String(row.correction_reason),
    expected_version: toNumber(row.expected_version, 1),
    proposed_by_source: row.proposed_by_source as FieldObservation['proposed_by_source'],
    confirmed_by: row.confirmed_by === null ? null : String(row.confirmed_by),
    confirmed_at: toNullableIsoString(row.confirmed_at),
    published_entity_type:
      row.published_entity_type === null ? null : String(row.published_entity_type),
    published_entity_id:
      row.published_entity_id === null ? null : String(row.published_entity_id),
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}

export function mapRscoMeasuredSampleRow(row: Record<string, unknown>): RscoMeasuredSampleDto {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    stream: row.stream as RscoMeasuredSampleDto['stream'],
    period_start: toCivilDateString(row.period_start),
    period_end: toCivilDateString(row.period_end),
    sample_method: String(row.sample_method),
    sample_unit: String(row.sample_unit),
    measured_numerator: toNumber(row.measured_numerator, 0),
    measured_denominator: toNumber(row.measured_denominator, 1),
    observed_contamination_pct: toNumber(row.observed_contamination_pct, 0),
    audit_level: row.audit_level as RscoMeasuredSampleDto['audit_level'],
    artifact_id: row.artifact_id === null ? null : String(row.artifact_id),
    recorded_by: row.recorded_by === null ? null : String(row.recorded_by),
    created_at: toIsoString(row.created_at),
  };
}

export function mapDepositBondPaymentRow(row: Record<string, unknown>): DepositBondPaymentDto {
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    claim_id: String(row.claim_id),
    payment_proof_object_id: String(row.payment_proof_object_id),
    payment_proof_ref: String(row.payment_proof_ref),
    idempotency_key:
      row.idempotency_key === null || row.idempotency_key === undefined
        ? null
        : String(row.idempotency_key),
    received_amount_minor: toNumber(row.received_amount_minor, 0),
    created_by:
      row.created_by === null || row.created_by === undefined ? null : String(row.created_by),
    created_at: toIsoString(row.created_at),
  };
}

export function mapDepositBondClaimRow(
  row: Record<string, unknown>,
  payments?: DepositBondPaymentDto[]
): DepositBondClaimDto {
  const potentialMinor = toNumber(row.potential_amount_minor, 0);
  const receivedMinor = toNumber(row.received_amount_minor, 0);
  return {
    id: String(row.id),
    org_id: String(row.org_id),
    site_id: String(row.site_id),
    claim_code: String(row.claim_code),
    period_start: toCivilDateString(row.period_start),
    period_end: toCivilDateString(row.period_end),
    eligible_mass_kg: toNumber(row.eligible_mass_kg, 0),
    potential_amount_minor: potentialMinor,
    readiness_status: row.readiness_status as DepositBondClaimDto['readiness_status'],
    received_amount_minor: receivedMinor,
    payment_proof_object_id:
      row.payment_proof_object_id === null ? null : String(row.payment_proof_object_id),
    payment_proof_ref: row.payment_proof_ref === null ? null : String(row.payment_proof_ref),
    linked_ticket_ids: Array.isArray(row.linked_ticket_ids)
      ? row.linked_ticket_ids.map(String)
      : [],
    verified_eligible_mass_kg: toNumber(row.verified_eligible_mass_kg, 0),
    proposed_amount_minor: toNullableNumber(row.proposed_amount_minor),
    lacks_verified_ticket_evidence: Boolean(row.lacks_verified_ticket_evidence),
    surplus_minor: Math.max(0, receivedMinor - potentialMinor),
    ...(payments !== undefined ? { payments } : {}),
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}
