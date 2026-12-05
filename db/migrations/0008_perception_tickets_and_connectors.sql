-- 0008_perception_tickets_and_connectors.sql
-- M03/M04/M05: Weight tickets destination & gross/tare/net extensions, append-only ticket revisions,
-- RSCO measured samples, corrective action closure, deposit/bond claims, provider runs,
-- upload staging lifecycle extensions, and evidence/tariff provenance columns.

-- Extend stored_objects for staged upload grants & duration bounds while preserving legacy 'committed'/'orphaned'
ALTER TABLE stored_objects
  DROP CONSTRAINT IF EXISTS stored_objects_status_check;

ALTER TABLE stored_objects
  ADD CONSTRAINT stored_objects_status_check
  CHECK (status IN ('staging','committed','available','confirmed','orphaned','deleted'));

ALTER TABLE stored_objects
  ADD COLUMN IF NOT EXISTS expected_byte_size bigint CHECK (expected_byte_size IS NULL OR expected_byte_size >= 0),
  ADD COLUMN IF NOT EXISTS expected_sha256 text,
  ADD COLUMN IF NOT EXISTS duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0);

-- Extend weight_tickets raw_unit and destination/balance/provenance fields
ALTER TABLE weight_tickets
  DROP CONSTRAINT IF EXISTS weight_tickets_raw_unit_check;

ALTER TABLE weight_tickets
  ADD CONSTRAINT weight_tickets_raw_unit_check
  CHECK (raw_unit IN ('lb','kg','ton','short_ton','metric_ton'));

ALTER TABLE weight_tickets
  ADD COLUMN IF NOT EXISTS declared_destination text,
  ADD COLUMN IF NOT EXISTS verified_destination text,
  ADD COLUMN IF NOT EXISTS verified_treatment text,
  ADD COLUMN IF NOT EXISTS destination_evidence_object_id uuid,
  ADD COLUMN IF NOT EXISTS destination_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS destination_verified_ref text,
  ADD COLUMN IF NOT EXISTS gross_weight numeric(14,4),
  ADD COLUMN IF NOT EXISTS tare_weight numeric(14,4),
  ADD COLUMN IF NOT EXISTS net_weight numeric(14,4),
  ADD COLUMN IF NOT EXISTS scale_resolution numeric(10,4),
  ADD COLUMN IF NOT EXISTS normalized_kg_exact text,
  ADD COLUMN IF NOT EXISTS ticket_status text NOT NULL DEFAULT 'draft'
    CHECK (ticket_status IN ('draft','pending_destination','verified','contradictory','superseded')),
  ADD COLUMN IF NOT EXISTS hauler_account_number text,
  ADD COLUMN IF NOT EXISTS batch_id text,
  ADD COLUMN IF NOT EXISTS source_session_id uuid,
  ADD COLUMN IF NOT EXISTS source_observation_id uuid,
  ADD COLUMN IF NOT EXISTS revision_number integer NOT NULL DEFAULT 1 CHECK (revision_number > 0);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_weight_tickets_dest_evidence_object'
  ) THEN
    ALTER TABLE weight_tickets
      ADD CONSTRAINT fk_weight_tickets_dest_evidence_object
      FOREIGN KEY (org_id, destination_evidence_object_id) REFERENCES stored_objects(org_id, id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_weight_tickets_source_session'
  ) THEN
    ALTER TABLE weight_tickets
      ADD CONSTRAINT fk_weight_tickets_source_session
      FOREIGN KEY (org_id, source_session_id) REFERENCES field_capture_sessions(org_id, id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_weight_tickets_source_observation'
  ) THEN
    ALTER TABLE weight_tickets
      ADD CONSTRAINT fk_weight_tickets_source_observation
      FOREIGN KEY (org_id, source_observation_id) REFERENCES field_observations(org_id, id) ON DELETE SET NULL;
  END IF;
END
$$;

-- Append-only weight ticket revision log
CREATE TABLE IF NOT EXISTS weight_ticket_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ticket_id uuid NOT NULL,
  revision_number integer NOT NULL CHECK (revision_number > 0),
  prior_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  new_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL,
  changed_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, ticket_id, revision_number),
  FOREIGN KEY (org_id, ticket_id) REFERENCES weight_tickets(org_id, id) ON DELETE CASCADE
);

-- RSCO measured volumetric/mass samples (never invented from photo pixel area)
CREATE TABLE IF NOT EXISTS rsco_measured_samples (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  stream text NOT NULL CHECK (stream IN ('compost','recycling','trash')),
  period_start date NOT NULL,
  period_end date NOT NULL,
  sample_method text NOT NULL,
  sample_unit text NOT NULL,
  measured_numerator numeric(14,4) NOT NULL CHECK (measured_numerator >= 0),
  measured_denominator numeric(14,4) NOT NULL CHECK (measured_denominator > 0),
  observed_contamination_pct numeric(6,3) NOT NULL CHECK (observed_contamination_pct >= 0 AND observed_contamination_pct <= 100),
  audit_level text NOT NULL DEFAULT 'self_assessment' CHECK (audit_level IN ('observation','self_assessment','official_audit')),
  artifact_id uuid,
  recorded_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  CHECK (period_end >= period_start),
  CHECK (measured_numerator <= measured_denominator),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, artifact_id) REFERENCES capture_artifacts(org_id, id) ON DELETE SET NULL
);

-- Extend corrective_actions with source links and closure verification
ALTER TABLE corrective_actions
  ADD COLUMN IF NOT EXISTS source_evidence_id uuid,
  ADD COLUMN IF NOT EXISTS source_observation_id uuid,
  ADD COLUMN IF NOT EXISTS closed_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS closure_notes text,
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_corrective_actions_source_evidence'
  ) THEN
    ALTER TABLE corrective_actions
      ADD CONSTRAINT fk_corrective_actions_source_evidence
      FOREIGN KEY (org_id, source_evidence_id) REFERENCES bin_photo_evidence(org_id, id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_corrective_actions_source_observation'
  ) THEN
    ALTER TABLE corrective_actions
      ADD CONSTRAINT fk_corrective_actions_source_observation
      FOREIGN KEY (org_id, source_observation_id) REFERENCES field_observations(org_id, id) ON DELETE SET NULL;
  END IF;
END
$$;

-- Deposit / bond claims tracking readiness separately from verified payment receipt
CREATE TABLE IF NOT EXISTS deposit_bond_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  claim_code text NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  eligible_mass_kg numeric(14,4) NOT NULL DEFAULT 0 CHECK (eligible_mass_kg >= 0),
  potential_amount_minor bigint NOT NULL DEFAULT 0 CHECK (potential_amount_minor >= 0),
  readiness_status text NOT NULL DEFAULT 'missing_receipt'
    CHECK (readiness_status IN ('missing_receipt','ready_for_claim','submitted','partially_recovered','recovered','denied')),
  received_amount_minor bigint NOT NULL DEFAULT 0 CHECK (received_amount_minor >= 0),
  payment_proof_object_id uuid,
  payment_proof_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, site_id, claim_code),
  CHECK (period_end >= period_start),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, payment_proof_object_id) REFERENCES stored_objects(org_id, id) ON DELETE SET NULL
);

-- Provider runs telemetry & replay archive metadata (Bedrock, Apify, OCR, outbound)
CREATE TABLE IF NOT EXISTS provider_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  run_profile text NOT NULL,
  provider_type text NOT NULL CHECK (provider_type IN ('bedrock','apify','ocr','email','whatsapp','voice')),
  model_or_actor_id text NOT NULL,
  replay_key text,
  is_replay boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('ok','error','blocked_budget','blocked_policy','replay_hit')),
  latency_ms integer NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  tokens_in integer,
  tokens_out integer,
  cost_usd numeric(12,6),
  rejected_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_digest text NOT NULL,
  response_digest text,
  replay_payload_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE municipal_tariff_snapshots
  ADD COLUMN IF NOT EXISTS diff_from_prior jsonb,
  ADD COLUMN IF NOT EXISTS raw_response_ref text,
  ADD COLUMN IF NOT EXISTS actor_run_id text;

ALTER TABLE evidence_links
  ADD COLUMN IF NOT EXISTS session_id uuid,
  ADD COLUMN IF NOT EXISTS observation_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_evidence_links_session'
  ) THEN
    ALTER TABLE evidence_links
      ADD CONSTRAINT fk_evidence_links_session
      FOREIGN KEY (org_id, session_id) REFERENCES field_capture_sessions(org_id, id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_evidence_links_observation'
  ) THEN
    ALTER TABLE evidence_links
      ADD CONSTRAINT fk_evidence_links_observation
      FOREIGN KEY (org_id, observation_id) REFERENCES field_observations(org_id, id) ON DELETE SET NULL;
  END IF;
END
$$;

ALTER TABLE bin_photo_evidence
  ADD COLUMN IF NOT EXISTS session_id uuid,
  ADD COLUMN IF NOT EXISTS source_mode text NOT NULL DEFAULT 'legacy_api';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_bin_photo_evidence_session'
  ) THEN
    ALTER TABLE bin_photo_evidence
      ADD CONSTRAINT fk_bin_photo_evidence_session
      FOREIGN KEY (org_id, session_id) REFERENCES field_capture_sessions(org_id, id) ON DELETE SET NULL;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_weight_ticket_revisions_ticket
  ON weight_ticket_revisions (org_id, ticket_id, revision_number);

CREATE INDEX IF NOT EXISTS idx_rsco_measured_samples_site_period
  ON rsco_measured_samples (org_id, site_id, stream, period_start, period_end);

CREATE INDEX IF NOT EXISTS idx_deposit_bond_claims_site_status
  ON deposit_bond_claims (org_id, site_id, readiness_status);

CREATE INDEX IF NOT EXISTS idx_provider_runs_org_provider
  ON provider_runs (org_id, provider_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_provider_runs_replay_key
  ON provider_runs (provider_type, replay_key)
  WHERE replay_key IS NOT NULL;
