-- 0003_auxiliary_tables.sql
-- Auxiliary tables enforcing org_id and composite (org_id, *) foreign keys.

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin_smartwaste','client_cfo','site_ops','zwf_partner')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','invited','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, user_id)
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin_smartwaste','client_cfo','site_ops','zwf_partner')),
  csrf_token text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);

CREATE TABLE site_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  scope text NOT NULL DEFAULT 'read_write',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, user_id, site_id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

CREATE TABLE partner_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, user_id, site_id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

CREATE TABLE vendor_masters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid,
  vendor_name text NOT NULL,
  vendor_account_number text NOT NULL,
  remit_to_name text NOT NULL,
  remit_to_address text NOT NULL,
  bank_routing_last4 text,
  bank_account_fingerprint text,
  approved_recipients jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, vendor_name, vendor_account_number),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

CREATE TABLE stored_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid,
  purpose text NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size >= 0),
  page_count integer,
  sha256 text NOT NULL,
  storage_rel_path text NOT NULL,
  sanitized_rel_path text,
  gps_precision text,
  retention_until date,
  status text NOT NULL DEFAULT 'staging' CHECK (status IN ('staging','committed','orphaned','deleted')),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

CREATE TABLE evidence_correction_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  evidence_id uuid NOT NULL,
  prior_labels jsonb,
  new_labels jsonb,
  prior_quality_status text,
  new_quality_status text,
  reason text NOT NULL,
  corrected_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, evidence_id) REFERENCES bin_photo_evidence(org_id, id) ON DELETE CASCADE
);

CREATE TABLE upload_idempotency (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  request_sha256 text NOT NULL,
  response_status integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, idempotency_key)
);

CREATE TABLE invoice_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  audit_id uuid NOT NULL,
  revision_number integer NOT NULL CHECK (revision_number > 0),
  object_id uuid NOT NULL,
  object_sha256 text NOT NULL,
  prior_balance_minor bigint,
  current_charges_minor bigint,
  taxes_minor bigint,
  discounts_minor bigint,
  payments_minor bigint,
  credits_minor bigint,
  adjustments_minor bigint,
  total_due_minor bigint,
  extracted_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, audit_id, revision_number),
  FOREIGN KEY (org_id, audit_id) REFERENCES invoice_audits(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, object_id) REFERENCES stored_objects(org_id, id)
);

CREATE TABLE invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  audit_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  line_number integer NOT NULL,
  service_date date,
  stream text,
  description text NOT NULL,
  quantity numeric(14,4),
  unit text,
  billed_minor bigint NOT NULL,
  expected_minor bigint,
  delta_minor bigint,
  currency char(3) NOT NULL DEFAULT 'USD',
  rule_id text,
  rule_version text,
  applied_base_minor bigint,
  calculation_steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence_status text NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (evidence_status IN ('MATCHED','PARTIAL','AMBIGUOUS','CONTRADICTORY','MISSING_EVIDENCE','BLOCKED_OUT_OF_SCOPE','NOT_REQUIRED')),
  priority_score integer NOT NULL DEFAULT 0,
  approval_required boolean NOT NULL DEFAULT false,
  eligibility_deadline date,
  deadline_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, audit_id) REFERENCES invoice_audits(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, revision_id) REFERENCES invoice_revisions(org_id, id) ON DELETE CASCADE
);

CREATE TABLE findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  audit_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  line_id uuid,
  finding_code text NOT NULL,
  category text NOT NULL,
  severity text NOT NULL,
  possible_minor bigint NOT NULL,
  validated_minor bigint NOT NULL,
  status text NOT NULL CHECK (status IN ('possible','validated','in_review','abstained','disputed','credited','denied')),
  summary text NOT NULL,
  formula_text text NOT NULL,
  citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  evidence_status text NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (evidence_status IN ('MATCHED','PARTIAL','AMBIGUOUS','CONTRADICTORY','MISSING_EVIDENCE','BLOCKED_OUT_OF_SCOPE','NOT_REQUIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, audit_id) REFERENCES invoice_audits(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, revision_id) REFERENCES invoice_revisions(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, line_id) REFERENCES invoice_lines(org_id, id) ON DELETE CASCADE
);

CREATE TABLE service_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  bin_id text NOT NULL,
  stream text NOT NULL,
  scheduled_start timestamptz NOT NULL,
  scheduled_end timestamptz NOT NULL,
  service_date date NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

CREATE TABLE weight_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  ticket_number text NOT NULL,
  hauler_name text NOT NULL,
  material_code text NOT NULL,
  stream text NOT NULL,
  raw_weight numeric(14,4) NOT NULL,
  raw_unit text NOT NULL CHECK (raw_unit IN ('lb','kg','ton','metric_ton')),
  normalized_kg numeric(14,4) NOT NULL,
  destination_facility text,
  destination_verified boolean NOT NULL DEFAULT false,
  allocation_method text NOT NULL CHECK (allocation_method IN ('measured','prorated','estimated')),
  transfer_date date NOT NULL,
  manifest_ref text,
  object_id uuid,
  dedupe_fingerprint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, site_id, dedupe_fingerprint),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, object_id) REFERENCES stored_objects(org_id, id) ON DELETE SET NULL
);

CREATE TABLE evidence_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  audit_id uuid,
  line_id uuid,
  service_event_id uuid,
  photo_evidence_id uuid,
  weight_ticket_id uuid,
  match_status text NOT NULL CHECK (match_status IN ('MATCHED','PARTIAL','AMBIGUOUS','CONTRADICTORY','MISSING_EVIDENCE','BLOCKED_OUT_OF_SCOPE')),
  confidence numeric(4,3) NOT NULL DEFAULT 0,
  candidate_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  resolved_by uuid REFERENCES users(id),
  resolution_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, audit_id) REFERENCES invoice_audits(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, line_id) REFERENCES invoice_lines(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, service_event_id) REFERENCES service_events(org_id, id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, photo_evidence_id) REFERENCES bin_photo_evidence(org_id, id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, weight_ticket_id) REFERENCES weight_tickets(org_id, id) ON DELETE SET NULL
);

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  dispute_id uuid NOT NULL,
  approved_by uuid NOT NULL REFERENCES users(id),
  package_digest text NOT NULL,
  recipient_email text,
  expected_version integer NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  revoked_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, dispute_id) REFERENCES dispute_actions(org_id, id) ON DELETE CASCADE
);

CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  event_id uuid UNIQUE NOT NULL,
  event_type text NOT NULL,
  schema_version text NOT NULL DEFAULT '1.0.0',
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','dispatching','sent','delivery_unknown','failed','dead_letter')),
  idempotency_key text UNIQUE NOT NULL,
  lease_token uuid,
  lease_expires_at timestamptz,
  claimed_by text,
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  external_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);

CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid,
  actor_user_id uuid REFERENCES users(id),
  actor_role text NOT NULL,
  site_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  job_type text NOT NULL,
  aggregate_id uuid,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','needs_review','cancelled')),
  stage text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  lease_token uuid,
  lease_expires_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

CREATE TABLE job_checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  job_id uuid NOT NULL,
  stage text NOT NULL,
  output_digest text NOT NULL,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, job_id, stage),
  FOREIGN KEY (org_id, job_id) REFERENCES jobs(org_id, id) ON DELETE CASCADE
);

CREATE TABLE dispute_credit_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  dispute_id uuid NOT NULL,
  line_id uuid,
  proof_object_id uuid,
  proof_ref text NOT NULL,
  allocated_minor bigint NOT NULL,
  surplus_minor bigint NOT NULL DEFAULT 0,
  reconciled_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, dispute_id) REFERENCES dispute_actions(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, line_id) REFERENCES invoice_lines(org_id, id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, proof_object_id) REFERENCES stored_objects(org_id, id) ON DELETE SET NULL
);

CREATE TABLE report_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid,
  framework text NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  revision_number integer NOT NULL DEFAULT 1 CHECK (revision_number > 0),
  parent_export_id uuid,
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  totals_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  diff_from_prior jsonb,
  object_id uuid,
  package_sha256 text NOT NULL,
  reviewed_by uuid REFERENCES users(id),
  signed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, object_id) REFERENCES stored_objects(org_id, id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, parent_export_id) REFERENCES report_exports(org_id, id) ON DELETE SET NULL
);

CREATE TABLE emission_factors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  material_code text NOT NULL,
  treatment text NOT NULL,
  factor_kgco2e_per_tonne numeric(14,6) NOT NULL,
  unit text NOT NULL DEFAULT 'kgCO2e/t',
  source_name text NOT NULL,
  source_year integer NOT NULL,
  is_synthetic boolean NOT NULL DEFAULT false,
  effective_from date NOT NULL,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE TABLE framework_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  framework text NOT NULL,
  version text NOT NULL,
  rule_code text NOT NULL,
  definition jsonb NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (framework, version, rule_code)
);

CREATE TABLE tariff_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jurisdiction text NOT NULL,
  provider text NOT NULL,
  customer_class text NOT NULL,
  allowed_url text NOT NULL,
  cadence text NOT NULL,
  parser_id text NOT NULL,
  owner text NOT NULL,
  last_checked_at timestamptz,
  last_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (jurisdiction, provider, customer_class, allowed_url)
);

CREATE TABLE rscop_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  findings_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  training_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  actions_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  signed_by uuid REFERENCES users(id),
  signed_at timestamptz,
  status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

CREATE TABLE corrective_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  shift text,
  stream text NOT NULL,
  issue_type text NOT NULL,
  material_code text,
  assigned_to text,
  instruction text NOT NULL,
  due_date date,
  status text NOT NULL DEFAULT 'open',
  followup_photo_id uuid,
  rscop_plan_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, followup_photo_id) REFERENCES bin_photo_evidence(org_id, id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, rscop_plan_id) REFERENCES rscop_plans(org_id, id) ON DELETE SET NULL
);

CREATE TABLE mailbox_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  dispute_id uuid,
  outbox_id uuid,
  recipient text NOT NULL,
  subject text NOT NULL,
  body_text text NOT NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  channel_mode text NOT NULL,
  external_ref text,
  delivery_status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, dispute_id) REFERENCES dispute_actions(org_id, id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, outbox_id) REFERENCES outbox(org_id, id) ON DELETE SET NULL
);

CREATE TABLE voice_call_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  dispute_id uuid,
  call_sid text NOT NULL,
  state text NOT NULL CHECK (state IN ('ringing','joined','transferred','ended','no_answer')),
  dtmf_digit text,
  human_joined boolean NOT NULL DEFAULT false,
  recording_blocked boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, dispute_id) REFERENCES dispute_actions(org_id, id) ON DELETE SET NULL
);

CREATE TABLE cron_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name text NOT NULL,
  org_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid,
  local_date date NOT NULL,
  timezone text NOT NULL,
  status text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE NULLS NOT DISTINCT (job_name, org_id, site_id, local_date)
);

CREATE TABLE worker_heartbeats (
  worker_id text PRIMARY KEY,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  active_jobs integer NOT NULL DEFAULT 0,
  memory_mb integer NOT NULL,
  status text NOT NULL
);

CREATE TABLE factory_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_name text NOT NULL,
  version text NOT NULL,
  status text NOT NULL CHECK (status IN ('candidate','staging','canary','active','rolled_back')),
  changelog jsonb NOT NULL DEFAULT '{}'::jsonb,
  eval_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_name, version)
);

CREATE TABLE consumed_events (
  consumer_name text NOT NULL,
  event_id uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer_name, event_id)
);
