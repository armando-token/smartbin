# VeriWaste OS & FieldScan (Mac mini Local Edition)

VeriWaste OS & FieldScan is a local-first waste invoice auditing, field evidence capture, RSCO/Zero Waste mass ledger, and supervised agent verification platform designed to run reproducibly on an Apple Silicon Mac mini (`Darwin arm64`) with PostgreSQL 18, Fastify API, background worker, and single-origin HTTPS proxy.

## Purpose & Architecture

- **Deterministic Financial & Mass Provenance:** All monetary math uses integer minor cents (`minor`), exact-rational rate arithmetic (`round_half_up`), and explicit **abstention** (`null`) when a rate, contract clause, or measured sample is missing or unverified. Mass conversions use exact rational arithmetic (`1 lb = 0.45359237 kg`, `1 short ton = 907.18474 kg`, `1 metric tonne = 1000 kg`).
- **Four Core Operational Domains (+ Agent Supervision):**
  1. **Intake & Upload (`IntakeUploadView`):** Staged/multipart uploads (`invoice_pdf`, `contract_pdf`, `weight_ticket`, `credit_proof`, field media), contract clause review & publication (`/api/v1/contracts/reviews`), and offline queue recovery.
  2. **FieldScan Capture (`FieldCaptureView` & `@veriwaste/fieldscan-ui`):** Real-time camera `<video>` + 2–4 FPS frame quality sampling, `MediaRecorder` push-to-talk audio, QR site locking, chunked IndexedDB offline queue (`ChunkedOfflineQueue`), and human confirmation/correction of proposed observations.
  3. **Invoice Audit & Dispute Cockpit (`AuditCockpitView`):** Automated extraction + deterministic rule evaluation, side-by-side citations, role-scoped financial views (`site_ops` / `zwf_partner` see redacted operational projections), dispute package sealing (`package_digest`), outbox dispatch fencing (`DeliveryUnknown`), and idempotent partial/full credit reconciliation.
  4. **RSCO, Zero Waste & Deposit Claims (`RscoLedgerView`):** Measured contamination samples (zero pixel-guessing), weight tickets with mandatory `destination_evidence_object_id` verification, deposit/bond claim readiness gating + append-only `deposit_bond_payments` ledger, and reproducible ESG/Zero Waste exports (`SB_1383`, `SB_253_CAT5`, `TRUE_V2`, `SB_54`).
  5. **Agents Watch (`AgentsWatchView`):** Scrubbed execution trace trees (`/api/v1/traces`), budget guardrails, deterministic replay (`/api/v1/traces/:id/replay`), and factory template promotion/rollback (`/api/v1/factory/templates`).
- **Eight Core Domain Root Entities (`db/migrations/0002_domain_roots.sql`):**
  `organizations`, `sites`, `contract_rules`, `municipal_tariff_snapshots`, `invoice_audits`, `bin_photo_evidence`, `dispute_actions`, and `agent_trace_logs` (extended in `0003`–`0011` with `contract_reviews`, `field_capture_sessions`, `capture_events`, `capture_artifacts`, `field_observations`, `weight_tickets`, `deposit_bond_claims`, `deposit_bond_payments`, `report_exports`, `outbox`, and `worker_heartbeats`).
- **Tenant Isolation:** PostgreSQL 18 Row-Level Security (`FORCE ROW LEVEL SECURITY`) with `veriwaste_app` (`NOBYPASSRLS`) for runtime API/worker queries and `veriwaste_migrator` strictly reserved for DDL migrations and test setup.

---

## Workspace Layout

```text
.
├── apps/
│   ├── api/                 # Fastify v5 REST API, auth/CSRF, RLS tx wrappers, upload/audit/RSCO/deposit routes
│   ├── base44/              # Compiled Vite FieldScan operator surface (@veriwaste/base44 -> apps/base44/dist)
│   ├── web/                 # Main VeriWaste OS cockpit SPA (served behind ops/local/proxy.mjs)
│   └── worker/              # Lease-fenced job worker, PDF/OCR/vision extractors, outbox dispatcher, cron catch-up
├── packages/
│   ├── adapters/            # LocalObjectStore, image sanitizer, PDF/OCR adapters, Bedrock/Apify connectors
│   ├── contracts/           # Zod DTOs, RBAC capabilities, VW_* error taxonomy, canonical profile normalization
│   ├── domain/              # Pure deterministic financial, contract review, dispute, RSCO & ESG/deposit math
│   ├── factory/             # Template regression & migration invariance verification
│   ├── fieldscan-ui/        # Shared CaptureSession UI, FieldSessionController, ChunkedOfflineQueue, Base44SdkAdapter
│   └── rules/               # Seeded SF Recology tariff rulesets & ESG emission factor bundles
├── db/migrations/           # Sequential PostgreSQL 18 migrations (0001 through 0011)
├── config/                  # Local model manifests & tariff rule bundles
├── ops/local/               # Mac mini ops scripts (env.sh, pg.sh, tls.sh, proxy.mjs, backup.sh, restore-check.sh)
├── evals/                   # Seeders, smoke checks, E01–E20, CIERRE-* closure suite, acceptance matrix & audit bundle
├── fixtures/synthetic/      # Deterministic synthetic PDFs (incl. format_d + multi-page contract clauses), media & oracles
└── docs/                    # Base44 integration & reduced flow contract docs
```

---

## Prerequisites

Target local host: **Apple Silicon Mac mini (`Darwin arm64`)** (validated on 8 GB RAM).

| Requirement | Version / Details | Checked By |
|---|---|---|
| OS / Arch | `Darwin arm64` (macOS Apple Silicon) | `make doctor` |
| Node.js | `>= 22.14.0` (tested with `v22.14.0`) | `make doctor` |
| pnpm | `10.34.9` (`packageManager` in `package.json`) | `make doctor` |
| PostgreSQL | PostgreSQL 18 (`initdb`, `pg_ctl`, `psql`, `pg_dump`, `pg_restore`, `pg_isready`) | `make doctor` |
| System tools | `openssl`, `/usr/bin/sips`, `python3`, `shasum`, `tar`, `curl` | `make doctor` |
| Optional tools | `ollama` (or `LOCAL_MODEL_URL`), `tesseract`, `pdftoppm` | Non-blocking; deterministic fallbacks active |

---

## Clean Clone Quickstart (Mac mini)

```bash
# 1. Install exact workspace dependencies
pnpm install --frozen-lockfile

# 2. Optional: copy .env.example to .env to customize ports, profiles, or connected keys
cp .env.example .env

# 3. Verify host runtimes and directories
make doctor

# 4. Initialize repo-local PostgreSQL 18 cluster, TLS CA/server certs, and build all packages
make bootstrap

# 5. Apply migrations 0001..0011 as veriwaste_migrator
make migrate

# 6. Seed deterministic synthetic organizations, sites, users, rules & fixtures
make seed-demo

# 7. Build all TypeScript packages, API, worker, web SPA, and evals
make build

# 8. Start PostgreSQL, API (:3001), worker, and single-origin HTTPS proxy (https://127.0.0.1:8443)
make up

# 9. Verify process status and end-to-end smoke check
make status
make smoke
```

Once `make up` reports `API=200, HTTPS proxy (https://127.0.0.1:8443)=200`:
- Open `https://127.0.0.1:8443` in your browser (accept or trust `.local/certs/ca.crt` — see `ops/local/README.md` for macOS & iPadOS Safari trust steps).
- Synthetic demo credentials (password `VeriWasteDemo2026!`, defined in `fixtures/synthetic/seed_manifest.json`):
  - SoMa Food Court (`org_soma`): `soma.admin@veriwaste.local` (`admin_smartwaste`), `soma.cfo@veriwaste.local` (`client_cfo`), `soma.ops@veriwaste.local` (`site_ops`), `soma.zwf@veriwaste.local` (`zwf_partner`)
  - BayView Tech Campus (`org_bayview`): `bayview.cfo@veriwaste.local` (`client_cfo`), `bayview.ops@veriwaste.local` (`site_ops`)

Stop the local stack cleanly at any time with:

```bash
make down
```

---

## Local Demos & Verification Commands

> **Operational Note:** `make test`, `make eval`, `make test-e2e-synthetic`, and `make audit-synthetic` run worker handlers in-process against PostgreSQL (`./ops/local/pg.sh start` / `make migrate`). Stop any background `make up` daemons (`make down && ./ops/local/pg.sh start`) before running `make test` so the background worker daemon does not compete for in-process test jobs.

| Command | Purpose |
|---|---|
| `make test` | Runs all package, API, worker, web, Base44, and FieldScan Vitest suites (`pnpm -r --if-present test`; requires PostgreSQL on `127.0.0.1:55432` for API/worker DB suites) |
| `make test-field` | Runs FieldScan UI, web views, Base44, and adapters unit/component suites |
| `make eval` | Runs full workspace test suites plus `E01–E20` evaluation suite, Synthetic Arena gate, and M1 benchmark (writes `.local/reports/eval-latest.{json,md}`) |
| `make test-e2e-synthetic` | Runs the full synthetic acceptance matrix (`FIN-01..20`, `CAM-01..22`, `ZW-01..15`, `INT-01..17`, `B44-01..05`, `WALKTHROUGH-A..D`, `CIERRE-*`) |
| `make replay` | Executes deterministic offline replay verification (`RUN_PROFILE=local_offline REPLAY_MODE=true`) |
| `make fixtures-verify` | Regenerates deterministic synthetic fixtures and verifies SHA-256 hashes, magic MIME types, multi-page contracts, and zero leaked oracle authority |
| `make backup` | Creates a compressed PostgreSQL dump (`pg_dump`) + `.local/objects` archive under `.local/objects/backups/` |
| `make restore-check` | Restores latest backup into an isolated verification DB, verifies row-count/digest parity across all tables (including `deposit_bond_payments`) and unscoped `veriwaste_app` RLS denial |
| `make audit-synthetic` | Generates a timestamped, signed-manifest audit package under `synthetic-audit/<run-id>/` (`manifest.json`, `results.json`, `junit.xml`, `device-matrix.csv`, `defects.csv`, `acceptance.md`, `restore/`) |
| `make test-connected-synthetic` | Executes `CONN-*` connected connector checks (reports `BLOCKED` when external Bedrock/Apify/Base44 credentials or URLs are unset) |

For Base44 candidate build verification:

```bash
VITE_VERIWASTE_API_ORIGIN=https://127.0.0.1:8443 pnpm --filter @veriwaste/base44 build
```

---

## Runtime Profiles

Configured via `RUN_PROFILE` (and `REPLAY_MODE`) in `.env` / environment, normalized by `normalizeRunProfile()` in `packages/contracts/src/domain.ts`:

| Canonical Profile | Legacy Alias | Behavior |
|---|---|---|
| `synthetic_local` | `local_offline` *(default)* | Fully offline deterministic execution on synthetic data; external Bedrock/Apify calls disabled |
| `synthetic_connected` | `local_connected` | Synthetic data with allowlisted external connectors enabled when credentials are provided |
| `synthetic_replay` | `REPLAY_MODE=true` | Deterministic recorded-payload replay; never invokes live external models |
| `demo` | `pilot` | Local operator demonstration profile (`CHANNEL_MODE=local_mailbox` by default) |

---

## Explicit Scope Exclusions

- **No live WhatsApp outbound integration.**
- **No live outbound voice/phone calls.** Existing channel endpoints (`/api/v1/mailbox` and `/api/v1/voice/simulate`) are strictly local sandbox simulators.
- **No Wix website replacement.**
- **No build-time auth secrets:** `VITE_VERIWASTE_AUTH_BRIDGE_TOKEN` is excluded from frontend builds (`apps/base44/dist/`).

---

## Reference Documentation

- **Base44 Integration, Auth, CORS & Parity:** [`docs/BASE44.md`](docs/BASE44.md)
- **Reduced Flow API & Domain Contract:** [`docs/REDUCED_FLOW_CONTRACT.md`](docs/REDUCED_FLOW_CONTRACT.md)
- **Candidate CI Workflow:** [`.github/workflows/candidate-ci.yml`](.github/workflows/candidate-ci.yml)
- **Local Mac mini Ops Notes:** [`ops/local/README.md`](ops/local/README.md)
