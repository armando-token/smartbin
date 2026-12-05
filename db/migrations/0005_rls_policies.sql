-- 0005_rls_policies.sql
-- Grants for veriwaste_app, strict RLS + FORCE RLS matrix, and SECURITY DEFINER helpers.

-- Schema & DML grants to non-owner veriwaste_app
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO veriwaste_app;
GRANT USAGE ON SCHEMA public TO veriwaste_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  organizations,
  sites,
  contract_rules,
  municipal_tariff_snapshots,
  invoice_audits,
  bin_photo_evidence,
  dispute_actions,
  agent_trace_logs,
  users,
  memberships,
  sessions,
  site_grants,
  partner_grants,
  vendor_masters,
  stored_objects,
  evidence_correction_logs,
  upload_idempotency,
  invoice_revisions,
  invoice_lines,
  findings,
  service_events,
  evidence_links,
  weight_tickets,
  approvals,
  outbox,
  jobs,
  job_checkpoints,
  dispute_credit_allocations,
  report_exports,
  emission_factors,
  corrective_actions,
  rscop_plans,
  mailbox_messages,
  voice_call_events,
  cron_runs,
  worker_heartbeats,
  consumed_events
TO veriwaste_app;

-- Reference / factory read access for veriwaste_app (writes reserved for migrator / admin workflows)
GRANT SELECT, INSERT, UPDATE ON framework_rules, tariff_sources, factory_template_versions TO veriwaste_app;

-- Append-only enforcement on evidence_correction_logs
REVOKE UPDATE, DELETE ON evidence_correction_logs FROM veriwaste_app;

-- Enable & force RLS on every tenant-owned & mixed-scope table
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;

ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites FORCE ROW LEVEL SECURITY;

ALTER TABLE contract_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_rules FORCE ROW LEVEL SECURITY;

ALTER TABLE municipal_tariff_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE municipal_tariff_snapshots FORCE ROW LEVEL SECURITY;

ALTER TABLE invoice_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_audits FORCE ROW LEVEL SECURITY;

ALTER TABLE bin_photo_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE bin_photo_evidence FORCE ROW LEVEL SECURITY;

ALTER TABLE dispute_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE dispute_actions FORCE ROW LEVEL SECURITY;

ALTER TABLE agent_trace_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_trace_logs FORCE ROW LEVEL SECURITY;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;

ALTER TABLE site_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_grants FORCE ROW LEVEL SECURITY;

ALTER TABLE partner_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_grants FORCE ROW LEVEL SECURITY;

ALTER TABLE vendor_masters ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_masters FORCE ROW LEVEL SECURITY;

ALTER TABLE stored_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE stored_objects FORCE ROW LEVEL SECURITY;

ALTER TABLE evidence_correction_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_correction_logs FORCE ROW LEVEL SECURITY;

ALTER TABLE upload_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE upload_idempotency FORCE ROW LEVEL SECURITY;

ALTER TABLE invoice_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_revisions FORCE ROW LEVEL SECURITY;

ALTER TABLE invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_lines FORCE ROW LEVEL SECURITY;

ALTER TABLE findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE findings FORCE ROW LEVEL SECURITY;

ALTER TABLE service_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_events FORCE ROW LEVEL SECURITY;

ALTER TABLE evidence_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_links FORCE ROW LEVEL SECURITY;

ALTER TABLE weight_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE weight_tickets FORCE ROW LEVEL SECURITY;

ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE approvals FORCE ROW LEVEL SECURITY;

ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox FORCE ROW LEVEL SECURITY;

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs FORCE ROW LEVEL SECURITY;

ALTER TABLE job_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_checkpoints FORCE ROW LEVEL SECURITY;

ALTER TABLE dispute_credit_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE dispute_credit_allocations FORCE ROW LEVEL SECURITY;

ALTER TABLE report_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_exports FORCE ROW LEVEL SECURITY;

ALTER TABLE emission_factors ENABLE ROW LEVEL SECURITY;
ALTER TABLE emission_factors FORCE ROW LEVEL SECURITY;

ALTER TABLE corrective_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE corrective_actions FORCE ROW LEVEL SECURITY;

ALTER TABLE rscop_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE rscop_plans FORCE ROW LEVEL SECURITY;

ALTER TABLE mailbox_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE mailbox_messages FORCE ROW LEVEL SECURITY;

ALTER TABLE voice_call_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_call_events FORCE ROW LEVEL SECURITY;

ALTER TABLE cron_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE cron_runs FORCE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Migrator / SECURITY DEFINER owner access across FORCE ROW LEVEL SECURITY
-- (veriwaste_app remains strictly subject to every tenant/role policy below)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'organizations', 'sites', 'contract_rules', 'municipal_tariff_snapshots',
    'invoice_audits', 'bin_photo_evidence', 'dispute_actions', 'agent_trace_logs',
    'users', 'memberships', 'sessions', 'site_grants', 'partner_grants',
    'vendor_masters', 'stored_objects', 'evidence_correction_logs', 'upload_idempotency',
    'invoice_revisions', 'invoice_lines', 'findings', 'service_events',
    'evidence_links', 'weight_tickets', 'approvals', 'outbox', 'jobs',
    'job_checkpoints', 'dispute_credit_allocations', 'report_exports',
    'emission_factors', 'corrective_actions', 'rscop_plans',
    'mailbox_messages', 'voice_call_events', 'cron_runs'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY p_migrator_owner ON %I FOR ALL TO veriwaste_migrator USING (true) WITH CHECK (true)',
      t
    );
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Policy Matrix
-- ---------------------------------------------------------------------------

-- 1. organizations
CREATE POLICY p_organizations_select ON organizations
  FOR SELECT TO veriwaste_app
  USING (
    id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo', 'site_ops', 'zwf_partner')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_organizations_write ON organizations
  FOR ALL TO veriwaste_app
  USING (
    id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) = 'admin_smartwaste'
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) = 'admin_smartwaste'
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

-- 2. sites (site_ops & zwf_partner restricted by id = ANY(app.site_ids))
CREATE POLICY p_sites_select ON sites
  FOR SELECT TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_sites_write ON sites
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

-- 3. users, memberships, sessions, site_grants, partner_grants
CREATE POLICY p_users_select ON users
  FOR SELECT TO veriwaste_app
  USING (
    id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR current_setting('app.system_actor', true) = 'worker_system'
    OR (
      current_setting('app.role', true) = 'admin_smartwaste'
      AND EXISTS (
        SELECT 1 FROM memberships m
        WHERE m.user_id = users.id
          AND m.org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      )
    )
  );

CREATE POLICY p_memberships_select ON memberships
  FOR SELECT TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    )
  );

CREATE POLICY p_memberships_write ON memberships
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) = 'admin_smartwaste'
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) = 'admin_smartwaste'
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_sessions_isolation ON sessions
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_site_grants_isolation ON site_grants
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_partner_grants_isolation ON partner_grants
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

-- 4. contract_rules & vendor_masters
CREATE POLICY p_contract_rules_select ON contract_rules
  FOR SELECT TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_contract_rules_write ON contract_rules
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_vendor_masters_select ON vendor_masters
  FOR SELECT TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_vendor_masters_write ON vendor_masters
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

-- 5. Site-scoped operational, evidence, object, ledger & trace tables
CREATE POLICY p_bin_photo_evidence_isolation ON bin_photo_evidence
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_evidence_correction_logs_select ON evidence_correction_logs
  FOR SELECT TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) = 'zwf_partner'
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
      OR (
        current_setting('app.role', true) = 'site_ops'
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
        AND corrected_by = NULLIF(current_setting('app.user_id', true), '')::uuid
      )
    )
  );

CREATE POLICY p_evidence_correction_logs_insert ON evidence_correction_logs
  FOR INSERT TO veriwaste_app
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_service_events_isolation ON service_events
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_evidence_links_isolation ON evidence_links
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_weight_tickets_isolation ON weight_tickets
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_corrective_actions_isolation ON corrective_actions
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_rscop_plans_isolation ON rscop_plans
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_stored_objects_isolation ON stored_objects
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_report_exports_isolation ON report_exports
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) = 'zwf_partner'
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_agent_trace_logs_isolation ON agent_trace_logs
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

-- 6. Financial & Dispute Role Isolation (admin_smartwaste, client_cfo, or worker_system ONLY)
CREATE POLICY p_invoice_audits_financial ON invoice_audits
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_invoice_revisions_financial ON invoice_revisions
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_invoice_lines_financial ON invoice_lines
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_findings_financial ON findings
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_dispute_actions_financial ON dispute_actions
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_approvals_financial ON approvals
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_dispute_credit_allocations_financial ON dispute_credit_allocations
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_mailbox_messages_financial ON mailbox_messages
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_voice_call_events_financial ON voice_call_events
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

-- 7. Upload idempotency, jobs, checkpoints, outbox, cron_runs
CREATE POLICY p_upload_idempotency_isolation ON upload_idempotency
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    )
  );

CREATE POLICY p_jobs_isolation ON jobs
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
        AND site_id IS NOT NULL
        AND site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
      )
    )
  );

CREATE POLICY p_job_checkpoints_isolation ON job_checkpoints
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_outbox_isolation ON outbox
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_cron_runs_isolation ON cron_runs
  FOR ALL TO veriwaste_app
  USING (
    (
      org_id IS NULL
      AND (
        current_setting('app.role', true) = 'admin_smartwaste'
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
    OR (
      org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND (
        current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
  )
  WITH CHECK (
    (
      org_id IS NULL
      AND (
        current_setting('app.role', true) = 'admin_smartwaste'
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
    OR (
      org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND (
        current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
  );

-- 8. municipal_tariff_snapshots & emission_factors
-- Public rows (org_id IS NULL) are readable by authenticated roles / worker_system,
-- writable ONLY via SECURITY DEFINER helpers below.
-- Org rows (org_id IS NOT NULL) are strictly org-isolated.
CREATE POLICY p_municipal_tariffs_select ON municipal_tariff_snapshots
  FOR SELECT TO veriwaste_app
  USING (
    (
      org_id IS NULL
      AND (
        current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo', 'site_ops', 'zwf_partner')
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
    OR (
      org_id IS NOT NULL
      AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND (
        current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo', 'site_ops', 'zwf_partner')
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
  );

CREATE POLICY p_municipal_tariffs_org_write ON municipal_tariff_snapshots
  FOR ALL TO veriwaste_app
  USING (
    org_id IS NOT NULL
    AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id IS NOT NULL
    AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

CREATE POLICY p_emission_factors_select ON emission_factors
  FOR SELECT TO veriwaste_app
  USING (
    (
      org_id IS NULL
      AND (
        current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo', 'site_ops', 'zwf_partner')
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
    OR (
      org_id IS NOT NULL
      AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND (
        current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo', 'site_ops', 'zwf_partner')
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
  );

CREATE POLICY p_emission_factors_org_write ON emission_factors
  FOR ALL TO veriwaste_app
  USING (
    org_id IS NOT NULL
    AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  )
  WITH CHECK (
    org_id IS NOT NULL
    AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
    )
  );

-- ---------------------------------------------------------------------------
-- Narrow SECURITY DEFINER Helper Functions (owned by veriwaste_migrator)
-- ---------------------------------------------------------------------------

-- 1. Pre-auth & session lifecycle
CREATE OR REPLACE FUNCTION auth_resolve_login(p_email text)
RETURNS TABLE (
  user_id uuid,
  email text,
  password_hash text,
  display_name text,
  org_id uuid,
  org_slug text,
  org_name text,
  is_synthetic boolean,
  role text,
  membership_status text,
  site_ids uuid[]
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    u.id AS user_id,
    u.email,
    u.password_hash,
    u.display_name,
    m.org_id,
    o.slug AS org_slug,
    o.name AS org_name,
    o.is_synthetic,
    m.role,
    m.status AS membership_status,
    CASE
      WHEN m.role IN ('admin_smartwaste', 'client_cfo') THEN
        COALESCE(
          (SELECT array_agg(s.id ORDER BY s.name) FROM sites s WHERE s.org_id = m.org_id),
          '{}'::uuid[]
        )
      WHEN m.role = 'zwf_partner' THEN
        COALESCE(
          (SELECT array_agg(DISTINCT pg.site_id) FROM partner_grants pg WHERE pg.org_id = m.org_id AND pg.user_id = u.id),
          '{}'::uuid[]
        )
      ELSE
        COALESCE(
          (SELECT array_agg(DISTINCT sg.site_id) FROM site_grants sg WHERE sg.org_id = m.org_id AND sg.user_id = u.id),
          '{}'::uuid[]
        )
    END AS site_ids
  FROM users u
  JOIN memberships m ON m.user_id = u.id
  JOIN organizations o ON o.id = m.org_id
  WHERE lower(u.email) = lower(p_email)
    AND m.status = 'active';
$$;

CREATE OR REPLACE FUNCTION auth_get_session(p_session_id uuid)
RETURNS TABLE (
  session_id uuid,
  user_id uuid,
  email text,
  display_name text,
  org_id uuid,
  org_slug text,
  org_name text,
  is_synthetic boolean,
  role text,
  csrf_token text,
  expires_at timestamptz,
  revoked_at timestamptz,
  site_ids uuid[]
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    s.id AS session_id,
    s.user_id,
    u.email,
    u.display_name,
    s.org_id,
    o.slug AS org_slug,
    o.name AS org_name,
    o.is_synthetic,
    s.role,
    s.csrf_token,
    s.expires_at,
    s.revoked_at,
    CASE
      WHEN s.role IN ('admin_smartwaste', 'client_cfo') THEN
        COALESCE(
          (SELECT array_agg(st.id ORDER BY st.name) FROM sites st WHERE st.org_id = s.org_id),
          '{}'::uuid[]
        )
      WHEN s.role = 'zwf_partner' THEN
        COALESCE(
          (SELECT array_agg(DISTINCT pg.site_id) FROM partner_grants pg WHERE pg.org_id = s.org_id AND pg.user_id = s.user_id),
          '{}'::uuid[]
        )
      ELSE
        COALESCE(
          (SELECT array_agg(DISTINCT sg.site_id) FROM site_grants sg WHERE sg.org_id = s.org_id AND sg.user_id = s.user_id),
          '{}'::uuid[]
        )
    END AS site_ids
  FROM sessions s
  JOIN users u ON u.id = s.user_id
  JOIN organizations o ON o.id = s.org_id
  JOIN memberships m ON m.user_id = s.user_id AND m.org_id = s.org_id AND m.role = s.role
  WHERE s.id = p_session_id
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND m.status = 'active';
$$;

CREATE OR REPLACE FUNCTION auth_create_session(
  p_user_id uuid,
  p_org_id uuid,
  p_role text,
  p_csrf_token text,
  p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM memberships
    WHERE user_id = p_user_id AND org_id = p_org_id AND role = p_role AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Active membership not found for user % org % role %', p_user_id, p_org_id, p_role
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO sessions (user_id, org_id, role, csrf_token, expires_at)
  VALUES (p_user_id, p_org_id, p_role, p_csrf_token, p_expires_at)
  RETURNING id INTO v_session_id;

  RETURN v_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION auth_revoke_session(p_session_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE sessions
  SET revoked_at = now()
  WHERE id = p_session_id
    AND revoked_at IS NULL;
  RETURN FOUND;
END;
$$;

-- 2. Cross-tenant job claim via FOR UPDATE SKIP LOCKED
CREATE OR REPLACE FUNCTION claim_next_job(
  p_worker_id text,
  p_lease_seconds integer DEFAULT 30
)
RETURNS TABLE (
  id uuid,
  org_id uuid,
  site_id uuid,
  actor_user_id uuid,
  actor_role text,
  site_ids uuid[],
  job_type text,
  aggregate_id uuid,
  stage text,
  payload jsonb,
  lease_token uuid,
  lease_expires_at timestamptz,
  attempt_count integer,
  max_attempts integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_job_id uuid;
  v_lease_token uuid := gen_random_uuid();
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds < 5 THEN
    RAISE EXCEPTION 'p_lease_seconds must be >= 5';
  END IF;

  SELECT j.id INTO v_job_id
  FROM jobs j
  WHERE (j.status = 'queued' AND j.next_run_at <= now())
     OR (j.status = 'running' AND j.lease_expires_at IS NOT NULL AND j.lease_expires_at <= now() AND j.attempt_count < j.max_attempts)
  ORDER BY (CASE WHEN j.status = 'queued' THEN 0 ELSE 1 END), j.next_run_at ASC, j.created_at ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF v_job_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE jobs j
  SET status = 'running',
      lease_token = v_lease_token,
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      attempt_count = j.attempt_count + 1,
      updated_at = now(),
      payload = j.payload || jsonb_build_object('_claimed_by', p_worker_id)
  WHERE j.id = v_job_id
  RETURNING
    j.id,
    j.org_id,
    j.site_id,
    j.actor_user_id,
    j.actor_role,
    j.site_ids,
    j.job_type,
    j.aggregate_id,
    j.stage,
    j.payload,
    j.lease_token,
    j.lease_expires_at,
    j.attempt_count,
    j.max_attempts;
END;
$$;

-- 3. Cross-tenant outbox claim via FOR UPDATE SKIP LOCKED
CREATE OR REPLACE FUNCTION claim_next_outbox(
  p_worker_id text,
  p_lease_seconds integer DEFAULT 30
)
RETURNS TABLE (
  id uuid,
  org_id uuid,
  aggregate_type text,
  aggregate_id uuid,
  event_id uuid,
  event_type text,
  schema_version text,
  payload jsonb,
  idempotency_key text,
  lease_token uuid,
  lease_expires_at timestamptz,
  attempt_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_outbox_id uuid;
  v_lease_token uuid := gen_random_uuid();
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds < 5 THEN
    RAISE EXCEPTION 'p_lease_seconds must be >= 5';
  END IF;

  SELECT o.id INTO v_outbox_id
  FROM outbox o
  WHERE (o.status = 'pending' AND o.next_attempt_at <= now())
     OR (o.status = 'dispatching' AND o.lease_expires_at IS NOT NULL AND o.lease_expires_at <= now())
  ORDER BY o.next_attempt_at ASC, o.created_at ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF v_outbox_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE outbox o
  SET status = 'dispatching',
      lease_token = v_lease_token,
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      claimed_by = p_worker_id,
      attempt_count = o.attempt_count + 1,
      updated_at = now()
  WHERE o.id = v_outbox_id
  RETURNING
    o.id,
    o.org_id,
    o.aggregate_type,
    o.aggregate_id,
    o.event_id,
    o.event_type,
    o.schema_version,
    o.payload,
    o.idempotency_key,
    o.lease_token,
    o.lease_expires_at,
    o.attempt_count;
END;
$$;

-- 4. Privileged public reference publishing (org_id IS NULL)
CREATE OR REPLACE FUNCTION upsert_public_tariff_snapshot(
  p_source_id uuid,
  p_jurisdiction text,
  p_source_url text,
  p_customer_class text,
  p_fetched_at timestamptz,
  p_effective_from date,
  p_effective_to date,
  p_raw_object_sha256 text,
  p_parser_version text,
  p_parsed_rules jsonb,
  p_raw_content_ref text,
  p_is_live boolean,
  p_is_replay boolean,
  p_status text DEFAULT 'candidate'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF (
    COALESCE(current_setting('app.role', true), '') = 'admin_smartwaste'
    OR COALESCE(current_setting('app.system_actor', true), '') = 'worker_system'
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unauthorized public tariff snapshot write'
      USING ERRCODE = '42501';
  END IF;

  IF p_status NOT IN ('candidate', 'rejected') THEN
    RAISE EXCEPTION 'upsert_public_tariff_snapshot only permits candidate or rejected status; use publish_public_tariff_snapshot to approve';
  END IF;

  INSERT INTO municipal_tariff_snapshots (
    org_id, source_id, jurisdiction, source_url, customer_class,
    fetched_at, effective_from, effective_to, raw_object_sha256,
    parser_version, parsed_rules, raw_content_ref, is_live, is_replay, status
  )
  VALUES (
    NULL, p_source_id, p_jurisdiction, p_source_url, p_customer_class,
    p_fetched_at, p_effective_from, p_effective_to, p_raw_object_sha256,
    p_parser_version, p_parsed_rules, p_raw_content_ref, p_is_live, p_is_replay, p_status
  )
  ON CONFLICT (source_id, raw_object_sha256, effective_from) WHERE org_id IS NULL
  DO UPDATE SET
    fetched_at = EXCLUDED.fetched_at,
    parser_version = EXCLUDED.parser_version,
    parsed_rules = EXCLUDED.parsed_rules,
    raw_content_ref = EXCLUDED.raw_content_ref,
    is_live = EXCLUDED.is_live,
    is_replay = EXCLUDED.is_replay
  WHERE municipal_tariff_snapshots.status <> 'approved'
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id
    FROM municipal_tariff_snapshots
    WHERE org_id IS NULL
      AND source_id = p_source_id
      AND raw_object_sha256 = p_raw_object_sha256
      AND effective_from = p_effective_from
    LIMIT 1;
  END IF;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION publish_public_tariff_snapshot(
  p_snapshot_id uuid,
  p_reviewer_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_snap municipal_tariff_snapshots%ROWTYPE;
BEGIN
  IF (
    COALESCE(current_setting('app.role', true), '') = 'admin_smartwaste'
    OR COALESCE(current_setting('app.system_actor', true), '') = 'worker_system'
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unauthorized public tariff snapshot publish'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_snap
  FROM municipal_tariff_snapshots
  WHERE id = p_snapshot_id AND org_id IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Supersede exact same effective_from approved public snapshot for same jurisdiction + customer_class
  UPDATE municipal_tariff_snapshots
  SET status = 'superseded'
  WHERE org_id IS NULL
    AND id <> p_snapshot_id
    AND jurisdiction = v_snap.jurisdiction
    AND customer_class = v_snap.customer_class
    AND effective_from = v_snap.effective_from
    AND status = 'approved';

  UPDATE municipal_tariff_snapshots
  SET status = 'approved',
      reviewed_by = p_reviewer_id,
      reviewed_at = now()
  WHERE id = p_snapshot_id;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION upsert_public_emission_factor(
  p_material_code text,
  p_treatment text,
  p_factor_kgco2e_per_tonne numeric,
  p_unit text,
  p_source_name text,
  p_source_year integer,
  p_is_synthetic boolean,
  p_effective_from date,
  p_effective_to date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF (
    COALESCE(current_setting('app.role', true), '') = 'admin_smartwaste'
    OR COALESCE(current_setting('app.system_actor', true), '') = 'worker_system'
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unauthorized public emission factor write'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO emission_factors (
    org_id, material_code, treatment, factor_kgco2e_per_tonne,
    unit, source_name, source_year, is_synthetic, effective_from, effective_to
  )
  VALUES (
    NULL, p_material_code, p_treatment, p_factor_kgco2e_per_tonne,
    p_unit, p_source_name, p_source_year, p_is_synthetic, p_effective_from, p_effective_to
  )
  ON CONFLICT (material_code, treatment, source_name, source_year, effective_from) WHERE org_id IS NULL
  DO UPDATE SET
    factor_kgco2e_per_tonne = EXCLUDED.factor_kgco2e_per_tonne,
    unit = EXCLUDED.unit,
    is_synthetic = EXCLUDED.is_synthetic,
    effective_to = EXCLUDED.effective_to
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- Restrict function execution explicitly
REVOKE ALL ON FUNCTION
  auth_resolve_login(text),
  auth_get_session(uuid),
  auth_create_session(uuid, uuid, text, text, timestamptz),
  auth_revoke_session(uuid),
  claim_next_job(text, integer),
  claim_next_outbox(text, integer),
  upsert_public_tariff_snapshot(uuid, text, text, text, timestamptz, date, date, text, text, jsonb, text, boolean, boolean, text),
  publish_public_tariff_snapshot(uuid, uuid),
  upsert_public_emission_factor(text, text, numeric, text, text, integer, boolean, date, date)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  auth_resolve_login(text),
  auth_get_session(uuid),
  auth_create_session(uuid, uuid, text, text, timestamptz),
  auth_revoke_session(uuid),
  claim_next_job(text, integer),
  claim_next_outbox(text, integer),
  upsert_public_tariff_snapshot(uuid, text, text, text, timestamptz, date, date, text, text, jsonb, text, boolean, boolean, text),
  publish_public_tariff_snapshot(uuid, uuid),
  upsert_public_emission_factor(text, text, numeric, text, text, integer, boolean, date, date)
TO veriwaste_app;
