-- 0004_indexes_and_constraints.sql
-- Cross-phase composite FKs, exclusion constraints, partial unique indexes, and query indexes.

ALTER TABLE bin_photo_evidence
  ADD CONSTRAINT fk_bin_photo_evidence_object
  FOREIGN KEY (org_id, object_id) REFERENCES stored_objects(org_id, id) ON DELETE RESTRICT;

ALTER TABLE bin_photo_evidence
  ADD CONSTRAINT fk_bin_photo_evidence_sanitized_object
  FOREIGN KEY (org_id, sanitized_object_id) REFERENCES stored_objects(org_id, id) ON DELETE SET NULL;

ALTER TABLE agent_trace_logs
  ADD CONSTRAINT fk_agent_trace_logs_site
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE;

-- Prevent overlapping approved contract_rules for identical (org_id, site_id, rule_type, priority)
ALTER TABLE contract_rules
  ADD CONSTRAINT excl_contract_rules_approved_overlap
  EXCLUDE USING gist (
    org_id WITH =,
    site_id WITH =,
    rule_type WITH =,
    priority WITH =,
    daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[]') WITH &&
  )
  WHERE (status = 'approved');

-- Unique invoice key per org when invoice_number is extracted
CREATE UNIQUE INDEX uq_invoice_audits_invoice_key
  ON invoice_audits (org_id, vendor_name, vendor_account_number, invoice_number)
  WHERE invoice_number IS NOT NULL;

-- Partial unique index for public tariff snapshots deduplication
CREATE UNIQUE INDEX uq_public_tariff_snapshots_source_sha_eff
  ON municipal_tariff_snapshots (source_id, raw_object_sha256, effective_from)
  WHERE org_id IS NULL;

-- Partial unique index for public emission factors deduplication
CREATE UNIQUE INDEX uq_public_emission_factors_key
  ON emission_factors (material_code, treatment, source_name, source_year, effective_from)
  WHERE org_id IS NULL;

-- Operational & lookup indexes
CREATE INDEX idx_sites_org_account
  ON sites (org_id, vendor_name, vendor_account_number);

CREATE INDEX idx_contract_rules_site_eff
  ON contract_rules (org_id, site_id, status, effective_from, effective_to);

CREATE INDEX idx_municipal_tariffs_lookup
  ON municipal_tariff_snapshots (jurisdiction, customer_class, status, effective_from, effective_to);

CREATE INDEX idx_invoice_revisions_org_sha256
  ON invoice_revisions (org_id, object_sha256);

CREATE INDEX idx_invoice_audits_site_status
  ON invoice_audits (org_id, site_id, status);

CREATE INDEX idx_invoice_lines_audit_service_date
  ON invoice_lines (org_id, audit_id, service_date);

CREATE INDEX idx_findings_audit_status
  ON findings (org_id, audit_id, status);

CREATE INDEX idx_bin_photo_evidence_site_date
  ON bin_photo_evidence (org_id, site_id, captured_local_date, bin_id);

CREATE INDEX idx_bin_photo_evidence_sha256
  ON bin_photo_evidence (org_id, site_id, image_sha256);

CREATE INDEX idx_service_events_site_date
  ON service_events (org_id, site_id, service_date);

CREATE INDEX idx_evidence_links_audit_line
  ON evidence_links (org_id, site_id, audit_id, line_id);

CREATE INDEX idx_weight_tickets_site_date
  ON weight_tickets (org_id, site_id, transfer_date);

CREATE INDEX idx_dispute_actions_audit_status
  ON dispute_actions (org_id, audit_id, status);

CREATE INDEX idx_approvals_dispute_status
  ON approvals (org_id, dispute_id, status);

CREATE INDEX idx_stored_objects_org_sha256
  ON stored_objects (org_id, sha256);

CREATE INDEX idx_agent_trace_logs_trace
  ON agent_trace_logs (org_id, trace_id, created_at);

CREATE INDEX idx_agent_trace_logs_run
  ON agent_trace_logs (org_id, run_id, decision);

CREATE INDEX idx_jobs_claim
  ON jobs (status, next_run_at)
  WHERE status IN ('queued','running');

CREATE INDEX idx_jobs_org_status
  ON jobs (org_id, status, created_at DESC);

CREATE INDEX idx_outbox_claim
  ON outbox (status, next_attempt_at)
  WHERE status IN ('pending','dispatching');

CREATE INDEX idx_mailbox_messages_org_dispute
  ON mailbox_messages (org_id, dispute_id, created_at DESC);

CREATE INDEX idx_voice_call_events_org_dispute
  ON voice_call_events (org_id, dispute_id, created_at DESC);
