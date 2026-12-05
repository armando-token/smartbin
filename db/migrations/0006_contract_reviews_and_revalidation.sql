-- 0006_contract_reviews_and_revalidation.sql
-- M01: Contract reviews, account/site precedence rules, historical audit revalidations,
-- site civil timezone, invoice line provenance, and credit voucher idempotency.

CREATE TABLE IF NOT EXISTS contract_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id uuid,
  object_id uuid NOT NULL,
  vendor_name text NOT NULL,
  vendor_account_number text NOT NULL,
  contract_code text NOT NULL,
  currency char(3) NOT NULL DEFAULT 'USD',
  precedence_tier integer NOT NULL DEFAULT 10 CHECK (precedence_tier IN (10,20,30)),
  effective_from date NOT NULL,
  effective_to date,
  status text NOT NULL CHECK (status IN ('draft','in_review','published','superseded','rejected')),
  proposed_clauses jsonb NOT NULL DEFAULT '[]'::jsonb,
  reviewer_notes text,
  expected_version integer NOT NULL DEFAULT 1 CHECK (expected_version > 0),
  created_by uuid NOT NULL REFERENCES users(id),
  published_by uuid REFERENCES users(id),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, site_id) REFERENCES sites(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, object_id) REFERENCES stored_objects(org_id, id) ON DELETE RESTRICT,
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (
    (precedence_tier = 10 AND site_id IS NOT NULL)
    OR (precedence_tier = 20 AND site_id IS NULL)
    OR precedence_tier = 30
  )
);

-- Allow account-level contract_rules (site_id IS NULL, precedence_tier = 20)
ALTER TABLE contract_rules
  ALTER COLUMN site_id DROP NOT NULL;

ALTER TABLE contract_rules
  ADD COLUMN IF NOT EXISTS precedence_tier integer NOT NULL DEFAULT 10 CHECK (precedence_tier IN (10,20,30)),
  ADD COLUMN IF NOT EXISTS contract_review_id uuid,
  ADD COLUMN IF NOT EXISTS source_object_id uuid,
  ADD COLUMN IF NOT EXISTS vendor_account_number text,
  ADD COLUMN IF NOT EXISTS retired_at timestamptz,
  ADD COLUMN IF NOT EXISTS retired_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS publication_event_id uuid,
  ADD COLUMN IF NOT EXISTS publication_digest text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_contract_rules_review'
  ) THEN
    ALTER TABLE contract_rules
      ADD CONSTRAINT fk_contract_rules_review
      FOREIGN KEY (org_id, contract_review_id) REFERENCES contract_reviews(org_id, id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_contract_rules_source_object'
  ) THEN
    ALTER TABLE contract_rules
      ADD CONSTRAINT fk_contract_rules_source_object
      FOREIGN KEY (org_id, source_object_id) REFERENCES stored_objects(org_id, id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_contract_rules_precedence_scope'
  ) THEN
    ALTER TABLE contract_rules
      ADD CONSTRAINT chk_contract_rules_precedence_scope
      CHECK ((precedence_tier = 10 AND site_id IS NOT NULL) OR (precedence_tier = 20 AND site_id IS NULL));
  END IF;
END
$$;

-- Replace single exclusion constraint with site-scoped and account-scoped partial exclusion constraints
ALTER TABLE contract_rules
  DROP CONSTRAINT IF EXISTS excl_contract_rules_approved_overlap;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'excl_contract_rules_site_approved_overlap'
  ) THEN
    ALTER TABLE contract_rules
      ADD CONSTRAINT excl_contract_rules_site_approved_overlap
      EXCLUDE USING gist (
        org_id WITH =,
        site_id WITH =,
        rule_type WITH =,
        priority WITH =,
        daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[]') WITH &&
      )
      WHERE (status = 'approved' AND site_id IS NOT NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'excl_contract_rules_account_approved_overlap'
  ) THEN
    ALTER TABLE contract_rules
      ADD CONSTRAINT excl_contract_rules_account_approved_overlap
      EXCLUDE USING gist (
        org_id WITH =,
        COALESCE(vendor_account_number, '') WITH =,
        rule_type WITH =,
        priority WITH =,
        daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[]') WITH &&
      )
      WHERE (status = 'approved' AND site_id IS NULL);
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS audit_revalidations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  audit_id uuid NOT NULL,
  prior_revision_id uuid NOT NULL,
  new_revision_id uuid,
  revalidation_status text NOT NULL CHECK (
    revalidation_status IN (
      'pending_revalidation',
      'revalidated_unchanged',
      'revalidated_updated',
      'preserved_sent_immutable_lacks_source'
    )
  ),
  lacks_source_provenance boolean NOT NULL DEFAULT true,
  reason_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  preserved_dispute_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, audit_id) REFERENCES invoice_audits(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, prior_revision_id) REFERENCES invoice_revisions(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, new_revision_id) REFERENCES invoice_revisions(org_id, id) ON DELETE SET NULL
);

ALTER TABLE sites
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'America/Los_Angeles';

ALTER TABLE invoice_audits
  ADD COLUMN IF NOT EXISTS revalidation_status text NOT NULL DEFAULT 'current'
  CHECK (revalidation_status IN ('current','pending_revalidation','revalidated','lacks_source_provenance'));

ALTER TABLE invoice_lines
  ADD COLUMN IF NOT EXISTS is_proxy_rate boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS abstained boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS abstention_reason text,
  ADD COLUMN IF NOT EXISTS notification_date date,
  ADD COLUMN IF NOT EXISTS rule_source_type text,
  ADD COLUMN IF NOT EXISTS contract_rule_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoice_lines_contract_rule'
  ) THEN
    ALTER TABLE invoice_lines
      ADD CONSTRAINT fk_invoice_lines_contract_rule
      FOREIGN KEY (org_id, contract_rule_id) REFERENCES contract_rules(org_id, id) ON DELETE SET NULL;
  END IF;
END
$$;

ALTER TABLE dispute_credit_allocations
  ADD COLUMN IF NOT EXISTS credit_voucher_key text,
  ADD COLUMN IF NOT EXISTS currency char(3) NOT NULL DEFAULT 'USD';

CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_voucher_key
  ON dispute_credit_allocations (org_id, dispute_id, credit_voucher_key)
  WHERE credit_voucher_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_contract_reviews_org_status
  ON contract_reviews (org_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_contract_rules_account_eff
  ON contract_rules (org_id, vendor_account_number, status, effective_from, effective_to)
  WHERE site_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_audit_revalidations_org_audit
  ON audit_revalidations (org_id, audit_id, created_at DESC);
