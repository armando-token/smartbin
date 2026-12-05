# VeriWaste OS & FieldScan — Reduced Flow Contract

This document is the canonical API, RBAC, error, provenance, and oracle contract for the reduced end-to-end VeriWaste OS & FieldScan workflow. All endpoints, DTO fields, status codes, roles, and invariants match `apps/api/src/routes/*`, `packages/contracts/src/*`, and `db/migrations/0001`–`0011`.

---

## 1. Roles & Authorization Matrix (`packages/contracts/src/roles.ts`)

| Capability | `admin_smartwaste` | `client_cfo` | `site_ops` | `zwf_partner` |
|---|---|---|---|---|
| `viewFinancials` (contracts, audits, findings) | Yes | Yes | No (redacted) | No (redacted) |
| `createDispute` / `approveDispute` / `reconcileCredits` | Yes | Yes | No | No |
| `captureEvidence` / `confirmEvidence` / `editRsco` | Yes | No | Yes | Yes |
| `createDeposit` / `reconcileDepositPayment` | Yes | Yes | **No (403 + RLS)** | Yes (assigned sites) |
| `exportReports` | Yes | Yes | No | Yes |
| `manageTariffs` / `publishPublicTariffs` / `replayTraces` / `manageFactory` | Yes | No | No | No |
| `viewTraces` | Yes | Yes | No | No |
| `siteScoped` (restricted to `site_grants` / `partner_grants`) | No (all org sites) | No (all org sites) | **Yes** | **Yes** |

Every request executes inside a PostgreSQL transaction (`withTenantTx`) setting `app.org_id`, `app.user_id`, `app.role`, and `app.site_ids` under `veriwaste_app` (`NOBYPASSRLS` + `FORCE ROW LEVEL SECURITY`).

---

## 2. Error Taxonomy (`packages/contracts/src/errors.ts`)

All API errors return `{ "error": { "code": "VW_*", "message": "...", "trace_id"?: "...", "details"?: { ... } } }`:

| Error Code | HTTP Status | Meaning |
|---|---|---|
| `VW_VALIDATION_ERROR` | `400` | Schema/input validation failure (e.g., invalid UUID, bad date range, missing unit on confirm, wrong object purpose) |
| `VW_UPLOAD_INTEGRITY_ERROR` | `400` | Uploaded file byte size, SHA-256, or magic-byte MIME mismatch |
| `VW_UNAUTHENTICATED` | `401` | Missing, expired, or invalid `vw_session` cookie or Bearer bridge token |
| `VW_FORBIDDEN` | `403` | Role lacks capability, cross-site/cross-org access denied, disallowed CORS origin, or channel disabled (`VW_CHANNEL_DISABLED`) |
| `VW_CSRF_INVALID` | `403` | Missing/invalid `X-CSRF-Token` (cookie auth) or missing allowlisted `Origin` / `Authorization: Bearer` (bridge auth) |
| `VW_NOT_FOUND` | `404` | Entity or `stored_objects` row does not exist or is invisible under tenant RLS |
| `VW_IDEMPOTENCY_CONFLICT` | `409` | Reused `idempotency_key` / `client_session_key` / `payment_proof_ref` / `credit_voucher_key` with conflicting payload or amount |
| `VW_VERSION_CONFLICT` | `409` | Optimistic lock mismatch (`expected_version`) |
| `VW_APPROVAL_EXPIRED_OR_INVALID` | `409` | Dispute approval digest or transition invalid |
| `VW_LEASE_EXPIRED` | `409` | Worker job or outbox lease expired |
| `VW_UPLOAD_TOKEN_EXPIRED` | `410` | Staged upload grant token expired |
| `VW_PAYLOAD_TOO_LARGE` | `413` | File exceeds `maxUploadBytes` for its `purpose` |
| `VW_UNSUPPORTED_MEDIA_TYPE` | `415` | Disallowed MIME type or extension |
| `VW_EVIDENCE_REQUIRED` | `422` | Missing mandatory evidence (e.g., `destination_evidence_object_id` on verified ticket/confirmation, or unvalidated finding on dispute) |
| `VW_PROMPT_INJECTION_BLOCKED` | `422` | Untrusted document text attempted prompt injection |
| `VW_BUDGET_EXCEEDED` | `429` | Per-job (`MAX_JOB_COST_USD`) or org daily (`ORG_DAILY_BUDGET_USD`) inference budget exceeded |

---

## 3. Reduced Flow Endpoints

### 3.1 Authentication (`apps/api/src/routes/auth.ts`)
- **`POST /api/v1/auth/login`**
  - Request: `{ "email": string, "password": string }`
  - Optional bridge trigger: header `x-veriwaste-bridge: true` or allowlisted `Origin` in `BASE44_APP_ORIGIN`.
  - Response `200`: `{ user, org, role, csrf_token, site_ids, bridge_token?, bridge_token_expires_at? }` + `Set-Cookie: vw_session=...`.
- **`POST /api/v1/auth/bridge-token`** (requires active session + CSRF): issues fresh 15-minute `bridge_token`.
- **`POST /api/v1/auth/logout`** (requires active session + CSRF): revokes session in DB and clears `vw_session`.
- **`GET /api/v1/auth/me`**: returns current session DTO (`200`) or `401 VW_UNAUTHENTICATED`.

### 3.2 Uploads & Contract Reviews (`apps/api/src/routes/uploads.ts`, `contracts.ts`)
- **`POST /api/v1/uploads`** (multipart form: `site_id`, `purpose`, `file`; optional `Idempotency-Key` header)
  - Allowed `purpose`: `invoice_pdf`, `contract_pdf`, `bin_photo`, `weight_ticket`, `credit_proof`, `field_audio`, `field_clip`, `scale_photo`, `field_frame`.
  - RBAC: `invoice_pdf` / `contract_pdf` / `credit_proof` require `canViewFinancials`; `weight_ticket` allows `site_ops`/`zwf_partner`/financial roles; field media requires `canCaptureEvidence`.
  - Response `201`: `{ object_id, sha256, mime_type, byte_size, object_status, duplicate_of_object_id? }`.
- **Staged Uploads (used by FieldScan offline queue):** `POST /api/v1/uploads/grants` -> `201 { object_id, upload_token, upload_url, expires_at, ... }` followed by `PUT|POST /api/v1/uploads/staged/:token`.
- **`GET /api/v1/objects/:id/download`**: authorized object download stream.
- **`POST /api/v1/contracts/reviews`** (`canViewFinancials`)
  - Request: `{ object_id, site_id?, vendor_name, vendor_account_number, contract_code, currency?, precedence_tier (10|20), effective_from, effective_to?, proposed_clauses?, reviewer_notes? }`.
  - Rejects non-`contract_pdf` objects with `400 VW_VALIDATION_ERROR` (`INVALID_OBJECT_PURPOSE_FOR_CONTRACT_REVIEW`).
  - Automatically extracts multi-page `ProposedContractClause` proposals (preserving `page_number` citations) when `proposed_clauses` is omitted.
- **`GET /api/v1/contracts/reviews`**, **`GET /api/v1/contracts/reviews/:id`**, **`PATCH /api/v1/contracts/reviews/:id`** (`expected_version`, `proposed_clauses`, `reviewer_notes`), **`POST /api/v1/contracts/reviews/:id/publish`** (`expected_version` -> `200 { review, published_rule_ids, publication_event_id, publication_digest, invalidated_dispute_ids }`), **`GET /api/v1/contracts/rules`**, **`POST /api/v1/contracts/rules/:id/retire`**.

### 3.3 Audits, Disputes & Credits (`apps/api/src/routes/audits.ts`, `disputes.ts`)
- **`POST /api/v1/audits`** (`canViewFinancials`)
  - Request: `{ site_id, object_id, contract_revision? }`. Requires `stored_objects.purpose = 'invoice_pdf'` (`400 VW_VALIDATION_ERROR` if `contract_pdf` or other purpose).
  - Deduplicates identical `(org_id, site_id, object_sha256)` (`200 { audit_id, revision_number, deduplicated: true }`); otherwise enqueues worker audit job pinning active `contract_rule_ids` and `tariff_snapshot_ids` (`202 { audit_id, revision_number, job_id, trace_id, deduplicated: false }`).
- **`GET /api/v1/audits`** (`canViewFinancials`) & **`GET /api/v1/audits/:id`**:
  - Returns full `AuditDetailResponse` (`audit`, `buckets`, `revisions`, `lines`, `findings`, `evidence_links`, `disputes`, `allowed_actions`) for `admin_smartwaste`/`client_cfo`.
  - Returns redacted `AuditOperationalView` (`{ audit_id, site_id, status, billing_period_start, billing_period_end, evidence_links, financials_redacted: true }`) for `site_ops`/`zwf_partner`.
- **`POST /api/v1/audits/revalidate-historical`** (`canViewFinancials`): re-evaluates historical audits against newly published rules while preserving already-sent/credited disputes.
- **`POST /api/v1/disputes`** (`canCreateDispute`): requires `finding.status === 'validated'` and `validated_minor > 0` (`422 VW_EVIDENCE_REQUIRED` otherwise); computes deterministic `package_digest`.
- **`POST /api/v1/disputes/:id/approve`** (`canApproveDisputes`): verifies `expected_version` + `package_digest` + outbound recipient policy (`local_mailbox` / `manual_export`), transitions to `approved`/`queued`, and enqueues an idempotent `outbox` row.
- **`POST /api/v1/disputes/:id/credits`** (`canReconcileCredits`): `{ proof_object_id?, proof_ref, credit_voucher_key?, amount_minor, allocations: [{ line_id, amount_minor }] }` -> `200 { dispute, credited_minor, surplus_minor, remaining_minor }`. Enforces `credit_voucher_key` idempotency (`409 VW_IDEMPOTENCY_CONFLICT` on mismatch) and isolates overpayments in `surplus_minor`.
- **`POST /api/v1/disputes/:id/deny`** (`canApproveDisputes`).

### 3.4 FieldScan Sessions & Evidence (`apps/api/src/routes/fieldSessions.ts`, `evidence.ts`)
- **`POST /api/v1/field-sessions`** (`canCaptureEvidence`):
  - Request: `{ site_id, bin_id?, batch_ref?, client_session_key, device_started_at, app_surface?, app_version?, qr_payload?, metadata? }`.
  - Idempotent on `(org_id, operator_user_id, client_session_key)` (`201` on create, `200` on replay, `409 VW_IDEMPOTENCY_CONFLICT` if bound to a different `site_id`).
- **`POST /api/v1/field-sessions/:id/events`** (`canCaptureEvidence`):
  - Request: `{ seq, idempotency_key, device_timestamp_utc, monotonic_offset_ms, source_mode, event_type, payload_sha256?, payload?, artifact? }`.
  - Deduplicates on `(session_id, idempotency_key)` (`deduplicated: true`), tracks missing `seq` gaps, and enqueues worker perception jobs (`queued_job_id`) when `artifact` or transcript is attached.
- **`GET /api/v1/field-sessions/:id`**: returns `{ session, events, missing_seqs, artifacts, observations, capabilities }`.
- **`POST /api/v1/field-sessions/:id/finalize`**: marks session `finalized` and returns `{ session, missing_seqs, pending_observation_count }`.
- **`POST /api/v1/field-observations/:id/confirm`** (`canConfirmEvidence`):
  - Request: `{ expected_version, action ('confirm'|'correct'|'abstain'|'cannot_determine'), confirmed_value?, confirmed_unit?, weight_kind?, confirmed_payload?, correction_reason?, publish_domain_record? }`.
  - Rejects `action='confirm'` on weight observations lacking a unit (`400 VW_VALIDATION_ERROR`).
  - **Destination evidence guard:** When publishing a `weight_tickets` row from `confirmed_payload`, `destination_verified=true` without `destination_evidence_object_id` throws `422 VW_EVIDENCE_REQUIRED`; providing `verified_destination` without valid `destination_evidence_object_id` records `declared_destination` with `destination_verified = false` and `ticket_status = 'pending_destination'`.
- **Legacy compatibility endpoints:** `POST /api/v1/evidence`, `POST /api/v1/evidence/:id/confirm`, `POST /api/v1/evidence/links/:id/resolve`.

### 3.5 Weight Tickets, RSCO & Deposit Claims (`apps/api/src/routes/rsco.ts`, `deposits.ts`)
- **`GET /api/v1/rsco/:siteId`**: returns `{ assessment, corrective_actions, rscop_plans, weight_tickets, evidence, reports, measured_samples }`. Never invents `15%` or `0%` from photo labels (`null` contamination % without measured samples).
- **`POST /api/v1/rsco/:siteId/samples`**, **`POST /api/v1/corrective-actions`**, **`POST /api/v1/corrective-actions/:id/close`**, **`POST /api/v1/rscop-plans`**.
- **`POST /api/v1/weight-tickets`** (`canEditRsco`):
  - Enforces scale balance check (`gross - tare = net`) -> sets `ticket_status = 'contradictory'` on mismatch.
  - Creating with `destination_verified = true`, `verified_destination`, or `ticket_status = 'verified'` **requires** a valid org/site-scoped `destination_evidence_object_id` in `stored_objects` (`422 VW_EVIDENCE_REQUIRED` if missing; `404 VW_NOT_FOUND` if missing/unavailable; `403 VW_FORBIDDEN` if `stored_objects.site_id` belongs to another site).
- **`POST /api/v1/weight-tickets/:id/verify-destination`** (`canEditRsco`):
  - Request: `{ verified_destination, verified_treatment?, destination_evidence_object_id, destination_verified_ref?, reason? }`.
  - Validates `destination_evidence_object_id` (`422 VW_EVIDENCE_REQUIRED` if null/absent on both request and ticket; `404`/`403` on missing/cross-site object), clears `requires_destination_evidence_review`, sets `destination_verified = true`, `ticket_status = 'verified'`, and appends a `weight_ticket_revisions` row.
- **`POST /api/v1/deposits`** (`admin_smartwaste`, `client_cfo`, `zwf_partner`; `403 VW_FORBIDDEN` for `site_ops`):
  - Request: `{ site_id, claim_code, period_start, period_end, eligible_mass_kg?, potential_amount_minor, ticket_ids? }`.
  - Computes readiness server-side via `evaluateDepositClaimReadiness()` from eligible verified tickets (`destination_verified = true`, non-null `destination_evidence_object_id`, `!requires_destination_evidence_review`, matching `site_id` and `[period_start, period_end]`): sets `readiness_status = 'ready_for_claim'` only when `verified_eligible_mass_kg > 0 && potential_amount_minor > 0`, otherwise `'missing_receipt'`.
- **`GET /api/v1/deposits`** (same roles): lists claims with `linked_ticket_ids`, `verified_eligible_mass_kg`, `proposed_amount_minor`, `lacks_verified_ticket_evidence`, and immutable `payments[]`.
- **`POST /api/v1/deposits/:id/reconcile-payment`** (`admin_smartwaste`, `client_cfo`, `zwf_partner`; optional `Idempotency-Key` header):
  - Request: `{ received_amount_minor (> 0), payment_proof_object_id, payment_proof_ref }`.
  - Validates `payment_proof_object_id` in `stored_objects` (`404`/`403` on missing/cross-site) and locks claim row (`FOR UPDATE`).
  - Inserts into append-only `deposit_bond_payments` (`UNIQUE (org_id, claim_id, payment_proof_ref)` + unique `(org_id, claim_id, idempotency_key)`).
  - Exact replay (same proof ref, amount, and object) -> `200` with `idempotent_replay: true` and unchanged totals.
  - Conflicting replay (same proof ref or `Idempotency-Key` with different amount/proof) -> `409 VW_IDEMPOTENCY_CONFLICT`.
  - Accumulates `received_amount_minor`, computes `surplus_minor = max(0, received - potential)`, and transitions `readiness_status` (`partially_recovered` -> `recovered`).

### 3.6 Reports & Traceability (`apps/api/src/routes/reports.ts`, `traces.ts`)
- **`POST /api/v1/reports`** (`canExportReports`): `{ site_id?, framework ('SB_1383'|'SB_253_CAT5'|'TRUE_V2'|'SB_54'), period_start, period_end, sign_export }` -> `201 { report, mass_diversion, sb253_cat5 }`. Blocks `sign_export: true` when synthetic data or factors are present (`400 VW_VALIDATION_ERROR`).
- **`GET /api/v1/reports/:id/export`**: downloads ZIP bundle with manifest, SHA-256 hashes, and revision diff.
- **`GET /api/v1/traces`**, **`GET /api/v1/traces/:id`** (`canViewTraces`): returns scrubbed span tree and cost totals.
- **`POST /api/v1/traces/:id/replay`** (`canReplayTraces`): replays audit deterministically and reports `parity_verified`.

---

## 4. Core Invariants

1. **Integer Cents Only:** Money is stored and computed in integer `minor` cents (`BIGINT`). Rate multiplication uses exact rational arithmetic with `round_half_up`.
2. **Exact Rational Mass:** `lb -> kg` uses exact `45359237 / 100000000` (`0.45359237`) and `roundRationalToFixed(..., 7)` / `6`; `260 lb === 117.9340162 kg`.
3. **Abstention Over Fabrication:** Missing contract/tariff rates, sourceless invoice lines, unmeasured RSCO contamination %, missing weight units, and unverified destination receipts always abstain (`null` / `needs_review` / `pending_destination` / `missing_receipt`). PDF-stated `expected`/`base`/`fixed`/`diversion` strings are stored strictly as non-authoritative notes (`declared_*_note`), never used as expected-cost authority.
4. **Tenant Isolation (RLS):** `veriwaste_app` is constrained by `FORCE ROW LEVEL SECURITY` on all tenant tables and append-only `deposit_bond_payments` (`GRANT SELECT, INSERT` only).
5. **Outbox Idempotency & Fencing:** Approved dispute dispatch writes a unique `outbox` row, acquires a lease token, and fences uncertain network outcomes as `DeliveryUnknown` rather than double-sending.

---

## 5. Reference Golden Oracles (`fixtures/synthetic/oracles/`)

| Oracle ID | Scenario & Inputs | Exact Expected Output |
|---|---|---|
| **`VW-FIN-01`** | Base `$1,000.00` (`100000`), fixed fee `$100.00` (`10000`, excluded from discount base), diversion `75%` -> discount `(0.75 - 0.25) = 0.50` -> `$500.00` (`50000`); billed `$700.00` (`70000`); partial credit `$40.00` (`4000`) | `expected_minor = 60000` (`$600.00`), `delta_minor = 10000` (`$100.00`), `credited_minor = 4000` (`$40.00`), `remaining_minor = 6000` (`$60.00`) |
| **`VW-CIERRE-FIN-01`** | `format_d` invoice (`$700.00` Line 1 + `$45.00` sourceless Line 2 = `$745.00` / `74500`) evaluated against separate 2-page contract PDF citing page `2` §4.1; partial credit `$40.00` (`4000`) | `cited_contract_page = 2`, `line1_expected_minor = 60000` (`$600.00`), `line1_delta_minor = 10000` (`$100.00`), `line2_expected_minor = null` (`abstained = true`), `audit_status = "in_review"`, `partial_credit_minor = 4000`, `remaining_minor = 6000` |
| **`VW-CAM-01`** | Scale frame `gross = 380 lb`, `tare = 120 lb`, `net = 260 lb`; plus truncated-unit variant | `net_lb = 260`, `normalized_kg_exact = "117.9340162"` (`260 * 0.45359237`), missing unit -> `status = "needs_review"` |
| **`VW-ZW-01`** | `900 kg` verified recycling + `100 kg` verified trash + `500 kg` pending compost + `1` duplicate `900 kg` ticket | `valid_kg = 1500`, `verified_destination_kg = 1000`, `pending_destination_kg = 500`, `duplicate_kg = 900`, `coverage_pct = 66.6667` (`66.666…%`), `verified_destination_diversion_pct = 90`, `certified_diversion_pct = null` |
