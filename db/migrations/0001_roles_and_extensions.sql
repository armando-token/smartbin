-- 0001_roles_and_extensions.sql
-- VeriWaste OS (PostgreSQL 18): Extensions, roles verification & migration tracking.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
DECLARE
  can_create_role boolean;
BEGIN
  SELECT rolcreaterole OR rolsuper INTO can_create_role
  FROM pg_roles
  WHERE rolname = current_user;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'veriwaste_migrator') THEN
    IF can_create_role THEN
      CREATE ROLE veriwaste_migrator LOGIN PASSWORD 'veriwaste_migrator_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
    ELSE
      RAISE EXCEPTION 'Role veriwaste_migrator does not exist and current_user (%) lacks CREATEROLE', current_user;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'veriwaste_app') THEN
    IF can_create_role THEN
      CREATE ROLE veriwaste_app LOGIN PASSWORD 'veriwaste_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
    ELSE
      RAISE EXCEPTION 'Role veriwaste_app does not exist and current_user (%) lacks CREATEROLE', current_user;
    END IF;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  sha256 text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
