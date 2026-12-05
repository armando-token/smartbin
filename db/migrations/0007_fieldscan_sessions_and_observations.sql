-- 0007_fieldscan_sessions_and_observations.sql
-- M02: FieldScan capture sessions, append-only ordered capture events, capture artifacts,
-- and human-confirmable field observations.

CREATE TABLE IF NOT EXISTS field_capture_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  operator_user_id uuid NOT NULL REFERENCES users(id),
  bin_id text,
  batch_ref text,
  client_session_key text NOT NULL,
  run_profile text NOT NULL,
  app_surface text NOT NULL DEFAULT 'veriwaste_web',
  app_version text NOT NULL DEFAULT '1.0.0',
  status text NOT NULL CHECK (status IN ('active','paused','interrupted','finalized','abandoned')),
  device_started_at timestamptz NOT NULL,
  server_started_at timestamptz NOT NULL DEFAULT now(),
  device_ended_at timestamptz,
  server_ended_at timestamptz,
  expected_version integer NOT NULL DEFAULT 1 CHECK (expected_version > 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, operator_user_id, client_session_key),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

-- Append-only capture event log
CREATE TABLE IF NOT EXISTS capture_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  session_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq > 0),
  idempotency_key text NOT NULL,
  device_timestamp_utc timestamptz NOT NULL,
  server_received_at timestamptz NOT NULL DEFAULT now(),
  monotonic_offset_ms bigint NOT NULL CHECK (monotonic_offset_ms >= 0),
  clock_skew_ms bigint,
  clock_skew_warning boolean NOT NULL DEFAULT false,
  source_mode text NOT NULL CHECK (
    source_mode IN (
      'camera_auto',
      'camera_manual',
      'file_upload',
      'audio_ptt',
      'manual_entry',
      'clip_segment',
      'system_interruption'
    )
  ),
  event_type text NOT NULL CHECK (
    event_type IN (
      'session_started',
      'site_locked',
      'frame_captured',
      'clip_recorded',
      'audio_recorded',
      'doc_captured',
      'manual_recorded',
      'interrupted',
      'resumed',
      'finalized',
      'gap_detected'
    )
  ),
  payload_sha256 text,
  state text NOT NULL DEFAULT 'accepted' CHECK (state IN ('accepted','gap_pending','processed','rejected')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, session_id, idempotency_key),
  UNIQUE (org_id, session_id, seq),
  FOREIGN KEY (org_id, session_id) REFERENCES field_capture_sessions(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS capture_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  session_id uuid NOT NULL,
  event_id uuid,
  stored_object_id uuid NOT NULL,
  derived_object_id uuid,
  artifact_kind text NOT NULL CHECK (
    artifact_kind IN ('scale_display','weight_ticket','invoice','container','audio','clip','other')
  ),
  source_origin text NOT NULL CHECK (
    source_origin IN ('camera','file','audio_mic','clip_frame','manual')
  ),
  sha256 text NOT NULL,
  mime_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size >= 0),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  clip_offset_ms integer CHECK (clip_offset_ms IS NULL OR clip_offset_ms >= 0),
  quality_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('staging','available','confirmed','deleted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, session_id) REFERENCES field_capture_sessions(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, event_id) REFERENCES capture_events(org_id, id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, stored_object_id) REFERENCES stored_objects(org_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org_id, derived_object_id) REFERENCES stored_objects(org_id, id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS field_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid NOT NULL,
  session_id uuid,
  artifact_id uuid,
  observation_type text NOT NULL CHECK (
    observation_type IN (
      'scale_weight',
      'weight_ticket',
      'container_contamination',
      'service_confirmation',
      'voice_note',
      'manual_measurement'
    )
  ),
  field_name text NOT NULL,
  raw_value text,
  raw_unit text,
  normalized_value text,
  normalized_unit text,
  weight_kind text CHECK (weight_kind IN ('gross','tare','net') OR weight_kind IS NULL),
  exact_source_ref jsonb NOT NULL DEFAULT '{}'::jsonb,
  proposed_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  confirmed_payload jsonb,
  status text NOT NULL CHECK (
    status IN ('proposed','confirmed','corrected','needs_review','contradictory','abstained')
  ),
  contradiction_details jsonb,
  prior_value jsonb,
  correction_reason text,
  expected_version integer NOT NULL DEFAULT 1 CHECK (expected_version > 0),
  proposed_by_source text NOT NULL CHECK (
    proposed_by_source IN ('deterministic_ocr','bedrock_vision','audio_asr','operator_manual','legacy_api')
  ),
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  published_entity_type text,
  published_entity_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, session_id) REFERENCES field_capture_sessions(org_id, id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, artifact_id) REFERENCES capture_artifacts(org_id, id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_field_capture_sessions_site_status
  ON field_capture_sessions (org_id, site_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_capture_events_session_seq
  ON capture_events (org_id, session_id, seq);

CREATE INDEX IF NOT EXISTS idx_capture_artifacts_session_kind
  ON capture_artifacts (org_id, session_id, artifact_kind);

CREATE INDEX IF NOT EXISTS idx_field_observations_session_status
  ON field_observations (org_id, session_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_field_observations_site_status
  ON field_observations (org_id, site_id, status, created_at DESC);
