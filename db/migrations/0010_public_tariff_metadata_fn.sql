-- 0010_public_tariff_metadata_fn.sql
-- Narrow SECURITY DEFINER helper allowing authorized admin_smartwaste / worker_system
-- callers to attach diff_from_prior, raw_response_ref, and actor_run_id metadata
-- on public (org_id IS NULL) municipal_tariff_snapshots under FORCE ROW LEVEL SECURITY.

CREATE OR REPLACE FUNCTION set_public_tariff_snapshot_metadata(
  p_id uuid,
  p_diff_from_prior jsonb,
  p_raw_response_ref text,
  p_actor_run_id text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (
    COALESCE(current_setting('app.role', true), '') = 'admin_smartwaste'
    OR COALESCE(current_setting('app.system_actor', true), '') = 'worker_system'
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unauthorized public tariff snapshot metadata write'
      USING ERRCODE = '42501';
  END IF;

  UPDATE municipal_tariff_snapshots
  SET diff_from_prior = p_diff_from_prior,
      raw_response_ref = p_raw_response_ref,
      actor_run_id = p_actor_run_id
  WHERE id = p_id
    AND org_id IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION
  set_public_tariff_snapshot_metadata(uuid, jsonb, text, text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  set_public_tariff_snapshot_metadata(uuid, jsonb, text, text)
TO veriwaste_app;
