// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { VeriWasteError } from '../contracts/index.ts';

export const OPERATIONAL_AGENT_ROLES = [
  'Coordinator',
  'Extractor',
  'VisualAnalyst',
  'SourceAgent',
  'Drafter',
  'Guardian',
  'Dispatcher',
] as const;
export type OperationalAgentRole = (typeof OPERATIONAL_AGENT_ROLES)[number];

export const SOFTWARE_FACTORY_ROLES = [
  'FactoryCoordinator',
  'FinancialEngineer',
  'FieldEngineer',
  'IntegrationsEngineer',
  'Verifier',
  'TemplateMaintainer',
] as const;
export type SoftwareFactoryRole = (typeof SOFTWARE_FACTORY_ROLES)[number];

export interface AgentSpecializationManifest {
  readonly agent_name: OperationalAgentRole;
  readonly plane: 'operational_production';
  readonly owner: string;
  readonly human_owner_role: 'admin_smartwaste' | 'client_cfo' | 'site_ops' | 'zwf_partner';
  readonly purpose: string;
  readonly triggers: readonly string[];
  readonly input_schema: string;
  readonly output_schema: string;
  readonly allowed_references: readonly string[];
  readonly tool_allowlist: readonly string[];
  readonly forbidden_capabilities: readonly string[];
  readonly durable_state_table: string;
  readonly max_task_cost_usd: number;
  readonly daily_budget_usd: number;
  readonly max_site_daily_cost_usd: number;
  readonly max_site_concurrent_jobs: number;
  readonly max_session_steps: number;
  readonly deadline_seconds: number;
  readonly max_steps: number;
  readonly stop_policy: string;
}

export interface FactoryRoleManifest {
  readonly role_name: SoftwareFactoryRole;
  readonly plane: 'software_factory';
  readonly workspace_scope: string;
  readonly allowed_data_class: 'synthetic_and_repo_only';
  readonly can_modify_repo: boolean;
  readonly can_promote_templates: boolean;
  readonly cannot_touch_production_tenants: true;
}

const OPERATIONAL_FORBIDDEN_ALWAYS = [
  'modify_repo_code',
  'modify_published_rules',
  'modify_contracts',
  'modify_authorization_policy',
  'modify_own_budget',
] as const;

export const OPERATIONAL_AGENT_CATALOG: Record<OperationalAgentRole, AgentSpecializationManifest> = {
  Coordinator: {
    agent_name: 'Coordinator',
    plane: 'operational_production',
    owner: 'platform-runtime',
    human_owner_role: 'admin_smartwaste',
    purpose: 'Routes typed jobs through deterministic pipeline stages with lease & budget enforcement',
    triggers: ['job_queued', 'InvoiceReceived', 'EvidenceConfirmed'],
    input_schema: 'JobEnvelope',
    output_schema: 'StageCheckpoint',
    allowed_references: ['jobs', 'job_checkpoints', 'organizations'],
    tool_allowlist: [
      'jobs.claim',
      'jobs.checkpoint',
      'jobs.route',
      'traces.emit',
      'sessions.finalize',
      'sessions.detect_gaps',
    ],
    forbidden_capabilities: [...OPERATIONAL_FORBIDDEN_ALWAYS, 'send_external_message', 'calculate_money'],
    durable_state_table: 'jobs',
    max_task_cost_usd: 0.05,
    daily_budget_usd: 10.0,
    max_site_daily_cost_usd: 5.0,
    max_site_concurrent_jobs: 5,
    max_session_steps: 50,
    deadline_seconds: 120,
    max_steps: 12,
    stop_policy: 'stop_on_budget_exceeded_or_lease_lost',
  },
  Extractor: {
    agent_name: 'Extractor',
    plane: 'operational_production',
    owner: 'financial-extraction',
    human_owner_role: 'admin_smartwaste',
    purpose: 'Extracts numbered PDF/OCR segments and typed fields with citations and null-vs-zero fidelity',
    triggers: ['stage_extract_invoice'],
    input_schema: 'StoredObjectPdfRef',
    output_schema: 'ExtractedInvoicePayload',
    allowed_references: ['stored_objects', 'invoice_revisions'],
    tool_allowlist: [
      'pdf.extract_segments',
      'pdf.ocr_fallback',
      'pdf.sanitize_injection',
      'pdf.extract_contract_proposals',
      'llm.extract_json',
      'llm.bedrock_extract_json',
    ],
    forbidden_capabilities: [...OPERATIONAL_FORBIDDEN_ALWAYS, 'send_external_message', 'approve_dispute', 'compute_dispute_delta'],
    durable_state_table: 'invoice_revisions',
    max_task_cost_usd: 0.25,
    daily_budget_usd: 10.0,
    max_site_daily_cost_usd: 5.0,
    max_site_concurrent_jobs: 3,
    max_session_steps: 20,
    deadline_seconds: 90,
    max_steps: 3, // 1 initial extraction + 1 JSON repair + manual review
    stop_policy: 'initial_plus_one_repair_then_in_review',
  },
  VisualAnalyst: {
    agent_name: 'VisualAnalyst',
    plane: 'operational_production',
    owner: 'field-vision',
    human_owner_role: 'site_ops',
    purpose: 'Inspects sanitized bin photo copy for fill band, visible materials, quality & abstention',
    triggers: ['stage_analyze_bin_photo', 'analyze_capture_artifact'],
    input_schema: 'SanitizedObjectImageRef',
    output_schema: 'BinPhotoProposal',
    allowed_references: ['bin_photo_evidence', 'capture_artifacts', 'field_observations', 'sites'],
    tool_allowlist: [
      'image.read_sanitized',
      'vision.classify_bin',
      'evidence.propose_labels',
      'perception.classify_artifact',
      'perception.parse_scale',
      'perception.reconcile_voice_doc',
      'perception.dedup_ticket',
      'llm.bedrock_vision',
    ],
    forbidden_capabilities: [
      ...OPERATIONAL_FORBIDDEN_ALWAYS,
      'read_unsanitized_pii',
      'confirm_evidence',
      'auto_confirm_observation',
      'calculate_money',
    ],
    durable_state_table: 'bin_photo_evidence',
    max_task_cost_usd: 0.15,
    daily_budget_usd: 10.0,
    max_site_daily_cost_usd: 5.0,
    max_site_concurrent_jobs: 5,
    max_session_steps: 100,
    deadline_seconds: 60,
    max_steps: 2,
    stop_policy: 'abstain_on_blurry_dark_occluded_or_pressure',
  },
  SourceAgent: {
    agent_name: 'SourceAgent',
    plane: 'operational_production',
    owner: 'tariff-intelligence',
    human_owner_role: 'admin_smartwaste',
    purpose: 'Fetches allowlisted public tariff pages via bounded Apify MCP and produces candidate diffs',
    triggers: ['cron_daily_tariff_sync', 'manual_tariff_sync'],
    input_schema: 'TariffSourceConfig',
    output_schema: 'MunicipalTariffSnapshotCandidate',
    allowed_references: ['tariff_sources', 'municipal_tariff_snapshots'],
    tool_allowlist: [
      'mcp.web_fetch',
      'mcp.rag_web_browser',
      'tariffs.apify_mcp_fetch',
      'tariffs.diff_candidate',
    ],
    forbidden_capabilities: [...OPERATIONAL_FORBIDDEN_ALWAYS, 'publish_public_tariff', 'overwrite_approved_snapshot'],
    durable_state_table: 'municipal_tariff_snapshots',
    max_task_cost_usd: 0.2,
    daily_budget_usd: 5.0,
    max_site_daily_cost_usd: 2.5,
    max_site_concurrent_jobs: 2,
    max_session_steps: 10,
    deadline_seconds: 60,
    max_steps: 4,
    stop_policy: 'preserve_published_on_error_or_empty',
  },
  Drafter: {
    agent_name: 'Drafter',
    plane: 'operational_production',
    owner: 'dispute-drafting',
    human_owner_role: 'client_cfo',
    purpose: 'Drafts one-page dispute summary using strictly validated findings, typed facts & citations',
    triggers: ['dispute_draft_requested'],
    input_schema: 'ValidatedFindingsBundle',
    output_schema: 'DisputePackagePayload',
    allowed_references: ['findings', 'invoice_lines', 'contract_rules', 'evidence_links'],
    tool_allowlist: ['disputes.render_template', 'llm.draft_summary', 'disputes.compute_digest'],
    forbidden_capabilities: [...OPERATIONAL_FORBIDDEN_ALWAYS, 'invent_rate_or_amount', 'alter_recipient', 'send_external_message'],
    durable_state_table: 'dispute_actions',
    max_task_cost_usd: 0.15,
    daily_budget_usd: 10.0,
    max_site_daily_cost_usd: 5.0,
    max_site_concurrent_jobs: 3,
    max_session_steps: 15,
    deadline_seconds: 45,
    max_steps: 2,
    stop_policy: 'validator_checks_every_amount_and_id',
  },
  Guardian: {
    agent_name: 'Guardian',
    plane: 'operational_production',
    owner: 'governance-guardian',
    human_owner_role: 'client_cfo',
    purpose: 'Runs deterministic policy, VendorMaster, digest, evidence & budget gates before external effects',
    triggers: ['pre_dispute_approve', 'pre_extraction_commit', 'pre_export_sign'],
    input_schema: 'AuditOrDisputeContext',
    output_schema: 'GuardianVerdict',
    allowed_references: ['vendor_masters', 'approvals', 'dispute_actions', 'agent_trace_logs'],
    tool_allowlist: ['guardian.check_vendor_master', 'guardian.check_injection', 'guardian.check_digest', 'guardian.check_budget'],
    forbidden_capabilities: [...OPERATIONAL_FORBIDDEN_ALWAYS, 'override_policy_block_semantically', 'send_external_message'],
    durable_state_table: 'agent_trace_logs',
    max_task_cost_usd: 0.1,
    daily_budget_usd: 10.0,
    max_site_daily_cost_usd: 5.0,
    max_site_concurrent_jobs: 5,
    max_session_steps: 25,
    deadline_seconds: 30,
    max_steps: 3,
    stop_policy: 'semantic_pass_never_overrides_policy_block',
  },
  Dispatcher: {
    agent_name: 'Dispatcher',
    plane: 'operational_production',
    owner: 'outbound-dispatcher',
    human_owner_role: 'client_cfo',
    purpose: 'Sole operational agent holding channel sink credentials; revalidates active approval & digest before send',
    triggers: ['outbox_claimed'],
    input_schema: 'OutboxDispatchClaim',
    output_schema: 'DispatchOutcome',
    allowed_references: ['outbox', 'approvals', 'dispute_actions', 'vendor_masters'],
    tool_allowlist: [
      'channels.send_local_mailbox',
      'channels.send_webhook_email',
      'channels.send_in_app_notice',
      'channels.voice_sim',
      'channels.reconcile_delivery_unknown',
      'outbox.mark_status',
    ],
    forbidden_capabilities: [...OPERATIONAL_FORBIDDEN_ALWAYS, 'dispatch_without_active_approval', 'modify_package_payload'],
    durable_state_table: 'outbox',
    max_task_cost_usd: 0.05,
    daily_budget_usd: 10.0,
    max_site_daily_cost_usd: 5.0,
    max_site_concurrent_jobs: 5,
    max_session_steps: 20,
    deadline_seconds: 30,
    max_steps: 3,
    stop_policy: 'timeout_after_submit_becomes_delivery_unknown',
  },
};

export const SOFTWARE_FACTORY_CATALOG: Record<SoftwareFactoryRole, FactoryRoleManifest> = {
  FactoryCoordinator: {
    role_name: 'FactoryCoordinator',
    plane: 'software_factory',
    workspace_scope: 'repo_coordination',
    allowed_data_class: 'synthetic_and_repo_only',
    can_modify_repo: true,
    can_promote_templates: false,
    cannot_touch_production_tenants: true,
  },
  FinancialEngineer: {
    role_name: 'FinancialEngineer',
    plane: 'software_factory',
    workspace_scope: 'packages/domain,packages/rules',
    allowed_data_class: 'synthetic_and_repo_only',
    can_modify_repo: true,
    can_promote_templates: false,
    cannot_touch_production_tenants: true,
  },
  FieldEngineer: {
    role_name: 'FieldEngineer',
    plane: 'software_factory',
    workspace_scope: 'apps/web,packages/adapters/src/storage',
    allowed_data_class: 'synthetic_and_repo_only',
    can_modify_repo: true,
    can_promote_templates: false,
    cannot_touch_production_tenants: true,
  },
  IntegrationsEngineer: {
    role_name: 'IntegrationsEngineer',
    plane: 'software_factory',
    workspace_scope: 'packages/adapters,apps/worker',
    allowed_data_class: 'synthetic_and_repo_only',
    can_modify_repo: true,
    can_promote_templates: false,
    cannot_touch_production_tenants: true,
  },
  Verifier: {
    role_name: 'Verifier',
    plane: 'software_factory',
    workspace_scope: 'evals,fixtures/synthetic',
    allowed_data_class: 'synthetic_and_repo_only',
    can_modify_repo: false,
    can_promote_templates: false,
    cannot_touch_production_tenants: true,
  },
  TemplateMaintainer: {
    role_name: 'TemplateMaintainer',
    plane: 'software_factory',
    workspace_scope: 'packages/factory,config',
    allowed_data_class: 'synthetic_and_repo_only',
    can_modify_repo: true,
    can_promote_templates: true,
    cannot_touch_production_tenants: true,
  },
};

export function getOperationalAgentManifest(
  role: OperationalAgentRole
): AgentSpecializationManifest {
  return OPERATIONAL_AGENT_CATALOG[role];
}

export function assertOperationalToolAllowed(
  role: OperationalAgentRole,
  toolName: string
): void {
  const manifest = OPERATIONAL_AGENT_CATALOG[role];
  if (manifest.forbidden_capabilities.includes(toolName)) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      `Operational agent "${role}" is strictly forbidden from "${toolName}" (factory/policy separation)`
    );
  }
  if (!manifest.tool_allowlist.includes(toolName)) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      `Tool "${toolName}" is not in allowlist for agent "${role}"`
    );
  }
}

export function assertAgentBudgetWithinLimits(params: {
  readonly role: OperationalAgentRole;
  readonly taskCostUsd: number;
  readonly orgDailySpentUsd: number;
  readonly maxJobCostOverrideUsd?: number;
  readonly orgDailyBudgetOverrideUsd?: number;
}): void {
  const manifest = OPERATIONAL_AGENT_CATALOG[params.role];
  const maxTask = params.maxJobCostOverrideUsd ?? manifest.max_task_cost_usd;
  const maxDaily = params.orgDailyBudgetOverrideUsd ?? manifest.daily_budget_usd;

  if (params.taskCostUsd > maxTask) {
    throw new VeriWasteError(
      'VW_BUDGET_EXCEEDED',
      `Task cost $${params.taskCostUsd.toFixed(4)} exceeds limit $${maxTask.toFixed(4)} for ${params.role}`
    );
  }
  if (params.orgDailySpentUsd + params.taskCostUsd > maxDaily) {
    throw new VeriWasteError(
      'VW_BUDGET_EXCEEDED',
      `Org daily spend $${(params.orgDailySpentUsd + params.taskCostUsd).toFixed(4)} exceeds daily budget $${maxDaily.toFixed(4)}`
    );
  }
}

export function assertSessionAndSiteExecutionWithinLimits(params: {
  readonly role: OperationalAgentRole;
  readonly sessionStepCount: number;
  readonly siteActiveConcurrentJobs: number;
  readonly siteDailySpentUsd: number;
  readonly taskCostUsd: number;
  readonly maxSessionStepsOverride?: number;
  readonly maxSiteConcurrentJobsOverride?: number;
  readonly maxSiteDailyCostOverrideUsd?: number;
}): void {
  const manifest = OPERATIONAL_AGENT_CATALOG[params.role];
  const maxSessionSteps = params.maxSessionStepsOverride ?? manifest.max_session_steps;
  const maxSiteConcurrent =
    params.maxSiteConcurrentJobsOverride ?? manifest.max_site_concurrent_jobs;
  const maxSiteDailyCost =
    params.maxSiteDailyCostOverrideUsd ?? manifest.max_site_daily_cost_usd;

  if (params.sessionStepCount > maxSessionSteps) {
    throw new VeriWasteError(
      'VW_BUDGET_EXCEEDED',
      `Session step count ${params.sessionStepCount} exceeds max_session_steps ${maxSessionSteps} for ${params.role}`
    );
  }
  if (params.siteActiveConcurrentJobs > maxSiteConcurrent) {
    throw new VeriWasteError(
      'VW_BUDGET_EXCEEDED',
      `Site active concurrent jobs ${params.siteActiveConcurrentJobs} exceeds max_site_concurrent_jobs ${maxSiteConcurrent} for ${params.role}`
    );
  }
  if (params.siteDailySpentUsd + params.taskCostUsd > maxSiteDailyCost) {
    throw new VeriWasteError(
      'VW_BUDGET_EXCEEDED',
      `Site daily spend $${(params.siteDailySpentUsd + params.taskCostUsd).toFixed(4)} exceeds site daily budget $${maxSiteDailyCost.toFixed(4)} for ${params.role}`
    );
  }
}
