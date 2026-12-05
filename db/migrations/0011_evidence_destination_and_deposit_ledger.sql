-- 0011_evidence_destination_and_deposit_ledger.sql
-- M1: Verifiable destination evidence review flags on weight_tickets,
-- verified ticket linkage on deposit_bond_claims, and append-only deposit_bond_payments ledger.

-- 1. weight_tickets extension + historical backfill
ALTER TABLE weight_tickets
  ADD COLUMN IF NOT EXISTS requires_destination_evidence_review BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE weight_tickets
SET requires_destination_evidence_review = TRUE
WHERE destination_verified = TRUE
  AND destination_evidence_object_id IS NULL
  AND requires_destination_evidence_review = FALSE;

-- 2. deposit_bond_claims extension + historical backfill
ALTER TABLE deposit_bond_claims
  ADD COLUMN IF NOT EXISTS linked_ticket_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS verified_eligible_mass_kg NUMERIC(14,6) NOT NULL DEFAULT 0 CHECK (verified_eligible_mass_kg >= 0),
  ADD COLUMN IF NOT EXISTS proposed_amount_minor BIGINT CHECK (proposed_amount_minor IS NULL OR proposed_amount_minor >= 0),
  ADD COLUMN IF NOT EXISTS lacks_verified_ticket_evidence BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE deposit_bond_claims
SET lacks_verified_ticket_evidence = TRUE
WHERE readiness_status = 'ready_for_claim'
  AND jsonb_array_length(linked_ticket_ids) = 0
  AND lacks_verified_ticket_evidence = FALSE;

-- 3. Immutable deposit_bond_payments ledger table
CREATE TABLE IF NOT EXISTS deposit_bond_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  claim_id UUID NOT NULL REFERENCES deposit_bond_claims(id) ON DELETE CASCADE,
  payment_proof_object_id UUID NOT NULL,
  payment_proof_ref TEXT NOT NULL,
  idempotency_key TEXT,
  received_amount_minor BIGINT NOT NULL CHECK (received_amount_minor > 0),
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, claim_id, payment_proof_ref),
  FOREIGN KEY (org_id, claim_id) REFERENCES deposit_bond_claims(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, payment_proof_object_id) REFERENCES stored_objects(org_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS deposit_bond_payments_idempotency_uidx
  ON deposit_bond_payments (org_id, claim_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_deposit_bond_payments_org_claim
  ON deposit_bond_payments (org_id, claim_id, created_at DESC);

-- 4. RLS & append-only grants on deposit_bond_payments
ALTER TABLE deposit_bond_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE deposit_bond_payments FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_migrator_owner ON deposit_bond_payments;
CREATE POLICY p_migrator_owner ON deposit_bond_payments
  FOR ALL TO veriwaste_migrator
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS p_deposit_bond_payments_isolation ON deposit_bond_payments;
CREATE POLICY p_deposit_bond_payments_isolation ON deposit_bond_payments
  FOR ALL TO veriwaste_app
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (
      current_setting('app.role', true) IN ('admin_smartwaste', 'client_cfo')
      OR current_setting('app.system_actor', true) = 'worker_system'
      OR (
        current_setting('app.role', true) = 'zwf_partner'
        AND EXISTS (
          SELECT 1 FROM deposit_bond_claims c
          WHERE c.org_id = deposit_bond_payments.org_id
            AND c.id = deposit_bond_payments.claim_id
            AND c.site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
        )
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
        AND EXISTS (
          SELECT 1 FROM deposit_bond_claims c
          WHERE c.org_id = deposit_bond_payments.org_id
            AND c.id = deposit_bond_payments.claim_id
            AND c.site_id = ANY(string_to_array(NULLIF(current_setting('app.site_ids', true), ''), ',')::uuid[])
        )
      )
    )
  );

GRANT SELECT, INSERT ON deposit_bond_payments TO veriwaste_app;
REVOKE UPDATE, DELETE ON deposit_bond_payments FROM veriwaste_app;
