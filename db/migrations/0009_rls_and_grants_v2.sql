-- 0009_rls_and_grants_v2.sql
-- Grants, append-only enforcement, FORCE ROW LEVEL SECURITY, p_migrator_owner,
-- role/site RLS on M01-M05 tables, and account-level contract_rules policy update.

GRANT SELECT, INSERT, UPDATE, DELETE ON
  contract_reviews,
  audit_revalidations,
  field_capture_sessions,
  capture_events,
  capture_artifacts,
  field_observations,
  weight_ticket_revisions,
  rsco_measured_samples,
  deposit_bond_claims,
  provider_runs
TO veriwaste_app;

-- Append-only enforcement on capture_events and weight_ticket_revisions
REVOKE UPDATE, DELETE ON capture_events, weight_ticket_revisions FROM veriwaste_app;

-- Enable & force RLS on all new tables
ALTER TABLE contract_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_reviews FORCE ROW LEVEL SECURITY;

ALTER TABLE audit_revalidations ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_revalidations FORCE ROW LEVEL SECURITY;

ALTER TABLE field_capture_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_capture_sessions FORCE ROW LEVEL SECURITY;

ALTER TABLE capture_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE capture_events FORCE ROW LEVEL SECURITY;

ALTER TABLE capture_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE capture_artifacts FORCE ROW LEVEL SECURITY;

ALTER TABLE field_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_observations FORCE ROW LEVEL SECURITY;

ALTER TABLE weight_ticket_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE weight_ticket_revisions FORCE ROW LEVEL SECURITY;

ALTER TABLE rsco_measured_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE rsco_measured_samples FORCE ROW LEVEL SECURITY;

ALTER TABLE deposit_bond_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE deposit_bond_claims FORCE ROW LEVEL SECURITY;

ALTER TABLE provider_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_runs FORCE ROW LEVEL SECURITY;

-- Migrator / SECURITY DEFINER owner access across FORCE ROW LEVEL SECURITY
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'contract_reviews',
    'audit_revalidations',
    'field_capture_sessions',
    'capture_events',
    'capture_artifacts',
    'field_observations',
    'weight_ticket_revisions',
    'rsco_measured_samples',
    'deposit_bond_claims',
    'provider_runs'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS p_migrator_owner ON %I', t);
    EXECUTE format(
      'CREATE POLICY p_migrator_owner ON %I FOR ALL TO veriwaste_migrator USING (true) WITH CHECK (true)',
      t
    );
  END LOOP;
END
$$;

-- 1. Update contract_rules RLS policies so account-level (site_id IS NULL) rules work for
-- authorized financial/admin/worker roles within app.org_id, while site_ops/zwf_partner
-- remain strictly scoped to assigned site_id IS NOT NULL rows.
DROP POLICY IF EXISTS p_contract_rules_select ON contract_rules;
DROP POLICY IF EXISTS p_contract_rules_write ON contract_rules;

CREATE POLICY p_contract_rules_select ON contract_rules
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
    AND (
      site_id IS NULL
      OR EXISTS (
        SELECT 1 FROM sites s
        WHERE s.org_id = contract_rules.org_id
          AND s.id = contract_rules.site_id
      )
    )
  );

-- 2. Financial-only tables: contract_reviews & audit_revalidations
-- (admin_smartwaste, client_cfo, worker_system ONLY)
CREATE POLICY p_contract_reviews_financial ON contract_reviews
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

CREATE POLICY p_audit_revalidations_financial ON audit_revalidations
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

-- 3. Site-scoped FieldScan, RSCO & Zero Waste tables
CREATE POLICY p_field_capture_sessions_isolation ON field_capture_sessions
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

CREATE POLICY p_capture_events_select ON capture_events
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

CREATE POLICY p_capture_events_insert ON capture_events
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

CREATE POLICY p_capture_artifacts_isolation ON capture_artifacts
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

CREATE POLICY p_field_observations_isolation ON field_observations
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

CREATE POLICY p_weight_ticket_revisions_select ON weight_ticket_revisions
  FOR SELECT TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM weight_tickets wt
      WHERE wt.org_id = weight_ticket_revisions.org_id
        AND wt.id = weight_ticket_revisions.ticket_id
        AND (
          current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
          OR current_setting('app.system_actor', true) = 'worker_system'
          OR (
            current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
            AND wt.site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
          )
        )
    )
  );

CREATE POLICY p_weight_ticket_revisions_insert ON weight_ticket_revisions
  FOR INSERT TO veriwaste_app
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM weight_tickets wt
      WHERE wt.org_id = weight_ticket_revisions.org_id
        AND wt.id = weight_ticket_revisions.ticket_id
        AND (
          current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
          OR current_setting('app.system_actor', true) = 'worker_system'
          OR (
            current_setting('app.role', true) IN ('site_ops', 'zwf_partner')
            AND wt.site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
          )
        )
    )
  );

CREATE POLICY p_rsco_measured_samples_isolation ON rsco_measured_samples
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

CREATE POLICY p_deposit_bond_claims_isolation ON deposit_bond_claims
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

-- 4. provider_runs: org_id IS NULL readable/writable by admin_smartwaste/worker_system;
-- org-scoped rows isolated by app.org_id for admin_smartwaste, client_cfo, worker_system
CREATE POLICY p_provider_runs_select ON provider_runs
  FOR SELECT TO veriwaste_app
  USING (
    (
      org_id IS NULL
      AND (
        current_setting('app.role', true) = 'admin_smartwaste'
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
    OR (
      org_id IS NOT NULL
      AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND (
        current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
  );

CREATE POLICY p_provider_runs_write ON provider_runs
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
      org_id IS NOT NULL
      AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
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
      org_id IS NOT NULL
      AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND (
        current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
        OR current_setting('app.system_actor', true) = 'worker_system'
      )
    )
  );
