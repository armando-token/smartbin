# VeriWaste OS — Base44 Full Migration & Event-Day Runbook

## 1. Deployment Identity & Scope

| Property | Value |
| --- | --- |
| **Target Base44 App** | `VeriWaste OS Full` |
| **App ID** | `6b12f9a07e7914de2426f670` (bound in `base44/.app.jsonc`) |
| **Published App URL** | `https://veri-waste-os-full-2426f670.base44.app` |
| **Dashboard URL** | `https://app.base44.com/apps/6b12f9a07e7914de2426f670/editor/workspace/overview` |
| **Visibility / Auth** | `private` (`private_with_login`) |
| **Base Git Branch** | `main` @ `496f2c2` |
| **Migration Branch** | `feat/base44-full-migration` |
| **Runtime / Tooling Versions** | Node `v26.4.0`, Base44 CLI `11.17.0`, `@base44/sdk` `0.8.64` |
| **Untouched Apps (Verified Intact)** | `waste` (`6b1241e9c24ab065679e7424`), `VeriWaste CLI Rehearsal` (`6b125fcbefe1cae93d2de6f1`) |

All 45 Base44 entities (`base44/entities/*.jsonc`) enforce admin-only RLS (`{ "user_condition": { "role": "admin" } }`), and all 4 append-only audit ledgers (`capture-event.jsonc`, `deposit-bond-payment.jsonc`, `evidence-correction-log.jsonc`, `weight-ticket-revision.jsonc`) enforce `"update": false, "delete": false`. All 11 Deno backend functions (`base44/functions/vw-*/`) resolve `base44.auth.me()` and `UserAccessProfile` via `resolveVeriWasteSession` **before** accessing `base44.asServiceRole`.

---

## 2. Five-Module Parity Matrix

| Module / View | Frontend Surface | Backend Function(s) | Core Entities & Workflows | Verified Live & Contract Parity |
| --- | --- | --- | --- | --- |
| **1. Intake & Upload (`IntakeUploadView`)** | `apps/web/src/views/IntakeUploadView.tsx`, `apps/web/src/api/client.ts` | `vw-auth-health`, `vw-uploads`, `vw-contracts`, `vw-audits` | `Organization`, `Site`, `UserAccessProfile`, `StoredObject`, `ContractReview`, `ContractRule`, `InvoiceAudit`, `ProcessingJob` + `vw-processing-job-trigger` | Private `UploadPrivateFile`, SHA-256 + magic-byte checks, pure-JS JPEG/PNG EXIF/GPS stripping (`gps_precision: "stripped"`), 300s private signed URLs, purpose guards (`400`), `ContractReview` optimistic concurrency (`409`), IndexedDB offline queue reload persistence (`apps/web/test/offlineQueueReload.test.ts`), mobile `390x844` overflow fix |
| **2. FieldScan Capture (`FieldCaptureView`)** | `apps/web/src/views/FieldCaptureView.tsx`, `packages/fieldscan-ui/src/CaptureSession.tsx`, `packages/fieldscan-ui/src/adapters.ts` | `vw-field-sessions`, `vw-uploads`, `vw-evidence`, `vw-worker-dispatch` | `FieldCaptureSession`, `CaptureEvent`, `CaptureArtifact`, `FieldObservation`, `BinPhotoEvidence`, `EvidenceCorrectionLog`, `WeightTicket`, `CorrectiveAction` | `VW-CAM-01` (`260 lb` -> `117.9340162 kg`), unitless confirm blocked (`400 VW_VALIDATION_ERROR`), diverted/verified destination evidence guard (`422 VW_EVIDENCE_REQUIRED`), non-financial redaction (`financials_redacted`), `IngestCaptureEventResponseSchema`, `FieldSessionDetailResponseSchema`, `FinalizeFieldSessionResponseSchema`, `ConfirmFieldObservationResponseSchema` |
| **3. Audit Cockpit & Disputes (`AuditCockpitView`)** | `apps/web/src/views/AuditCockpitView.tsx`, `apps/web/src/api/client.ts` | `vw-audits`, `vw-disputes`, `vw-evidence`, `vw-contracts`, `vw-worker-dispatch` | `InvoiceAudit`, `InvoiceRevision`, `InvoiceLine`, `Finding`, `EvidenceLink`, `DisputeAction`, `Approval`, `OutboxMessage`, `MailboxMessage`, `DisputeCreditAllocation` + `vw-outbox-dispatch-trigger` | `VW-FIN-01` (`$700 -> $600`, `delta = $100`, p.2 citation), `VW-CIERRE-FIN-01` (`Line 1 $700 -> $600` citing p.2 §4.1, `Line 2 $45` abstained, `status: in_review`, `$40` partial credit -> `$60` remaining), prompt-injection block, dynamic `revalidate_historical` (preserving `sent`/credited audits while recalculating non-sent), Guardian sealing digest (`Approval.status: "active"`), sandbox-only `local_mailbox` (`403 VW_CHANNEL_DISABLED` on WhatsApp/live email), `RecordCreditResponseSchema` (`credited_minor`, `surplus_minor`, `remaining_minor`) |
| **4. RSCO, Zero Waste & Deposits (`RscoLedgerView`)** | `apps/web/src/views/RscoLedgerView.tsx`, `apps/web/src/api/client.ts` | `vw-rsco-deposits`, `vw-reports-tariffs` | `WeightTicket`, `WeightTicketRevision`, `RscoMeasuredSample`, `RscopPlan`, `CorrectiveAction`, `DepositBondClaim`, `DepositBondPayment`, `ReportExport`, `MunicipalTariffSnapshot`, `TariffSource`, `EmissionFactor` | `get_rsco_summary` (`computeWeeklyCy` over `Site.bins_config`, `RscoSiteSummaryResponseSchema` returning `assessment: ELIGIBLE`), `create_weight_ticket` (`contradictory` balance marking + `422 VW_EVIDENCE_REQUIRED`), `list_deposit_claims` (`403` for `site_ops`), append-only `DepositBondPayment` (`surplus_minor` isolation, `200 idempotent_replay: true`, `409 VW_IDEMPOTENCY_CONFLICT`), `VW-ZW-01` deterministic ZIP export (`SB_253_CAT5`, `TRUE_V2`, `SB_1383`, `SB_54`), synthetic official-sign block (`400 VW_VALIDATION_ERROR`) |
| **5. Agents Watching Agents & Ops (`AgentsWatchView`)** | `apps/web/src/views/AgentsWatchView.tsx`, `apps/web/src/api/client.ts` | `vw-ops-agents`, `vw-worker-dispatch`, `vw-reports-tariffs`, `vw-auth-health` | `AgentTraceLog`, `FactoryTemplateVersion`, `MailboxMessage`, `VoiceCallEvent`, `CronRun`, `ConsumedEvent`, `JobCheckpoint` + `vw-daily-cron-schedule`, `vw-recovery-sweep-schedule` | `list_traces`, `get_trace_tree`, deterministic `replay_trace` (`parity_verified: true`), factory template `staging -> canary -> active -> rollback`, `local_mailbox` inspection, `simulate_voice_call` (`recording_blocked: true`), `cron_tick` civil-date idempotency, stale-lease & `delivery_unknown` recovery |

---

## 3. Platform Findings & Key Engineering Fixes

1. **`@base44/sdk` Multipart Detection (`apps/web/src/api/client.ts`, `packages/fieldscan-ui/src/adapters.ts`)**:
   Passing a plain object containing a `File` instance to `base44.functions.invoke(...)` causes `@base44/sdk` (`0.8.64`) to automatically construct `multipart/form-data`. Handlers parse both JSON and multipart `req.formData()` cleanly.
2. **Base44 Workflow `invoke_backend_function` Parameter Container (`base44/scripts/setup-workflows.mjs`)**:
   Workflow steps drop top-level `with` properties as well as `params`, `body`, `data`, and `payload` (`received_keys: []`), forwarding arguments **only** via `with.args: { ... }`. All 4 workflows wrap parameters inside `with.args` and pass `VW_WORKFLOW_SECRET`.
3. **Deno `base44 exec` Axios `FormData` Keepalive Issue (`base44/scripts/seed-full.mjs`, `base44/scripts/verify-backend.mjs`)**:
   Calling `FormData` uploads (`vw-uploads` `upload_direct` with `File`) inside Deno `base44 exec --privileged` can hang subsequent keepalive entity/function requests in the same Deno process. Both `seed-full.mjs` and `verify-backend.mjs` run multipart `upload_direct` calls in isolated subprocesses before running JSON entity/function calls.
4. **Canonical `vw_id` vs Platform `id` Mapping & Single-`id` Conditional Updates**:
   All Base44 entities store domain UUIDs in `vw_id` while Base44 assigns an internal `id`. Every handler queries by `vw_id` and executes atomic optimistic locking / lease claiming via single-`id` `updateMany({ id: record.id, expected_version }, { $set: ... })` (never multi-record filters in `updateMany`).
5. **`UserAccessProfile` Schema & Org-Isolated Seeding (`base44/scripts/seed-full.mjs`)**:
   `UserAccessProfile` enforces `vw_user_id`, `site_ids`, `active`, and `veriwaste_role`. `seed-full.mjs` writes those exact fields (`$unset`ting legacy keys) and switches `me`'s `UserAccessProfile` org inside `try / finally` when seeding BayView's `15_bayview_compactor_clean.pdf` through `vw-uploads` so `vw-uploads` never weakens org isolation.
6. **`VW-CIERRE-FIN-01` & `Site.bins_config` Parity**:
   `23_cierre_fin01_format_d.pdf` (`Account #: REC-SOMA-001`) and `cierre_fin_01_contract_clauses.pdf` (`CIERRE-2026` p.2 §4.1 `priority: 110` + §5.3 `priority: 90`) are seeded onto `somaMainSiteId`, yielding Line 1 `$700 -> $600` (`delta: $100`, p.2 citation), Line 2 `$45` abstained, `status: in_review`, and `$40` partial credit (`$60` remaining). `vw-rsco-deposits` `get_rsco_summary` computes `computeWeeklyCy` from `Site.bins_config`.
7. **Frontend Offline Queue Reload Race & Mobile Overflow (`apps/web/src/App.tsx`, `IntakeUploadView.tsx`, `styles.css`)**:
   Moved `setOfflineQueueUserScope(org.id, user.id)` ahead of child `loadPendingCaptures` so IndexedDB offline captures remain visible and auto-sync after `page.reload()`, and fixed horizontal overflow at `390x844`.

---

## 4. Reproducible Event-Day Setup, Deploy & Verification Commands

Run all commands from `/Users/armandosilva/data/base44/waste` (ensure `base44/.app.jsonc` targets `6b12f9a07e7914de2426f670` and `npx --no base44 whoami` is authenticated):

```bash
# 1. Verify shared domain/contract/rule parity across packages/* and base44/shared/*
node base44/scripts/sync-shared.mjs --check

# 2. Type-check all 11 Base44 Deno backend functions
../node_modules/.bin/deno check --no-config base44/functions/*/entry.ts base44/functions/*/handler.ts

# 3. Run local package & frontend test suite (without PostgreSQL-dependent api/worker/evals)
npx --yes pnpm@10.34.9 --filter @veriwaste/contracts --filter @veriwaste/domain --filter @veriwaste/rules --filter @veriwaste/factory --filter @veriwaste/adapters --filter @veriwaste/fieldscan-ui --filter @veriwaste/web test
(cd base44 && ../node_modules/.bin/vitest run test/parity.test.ts test/handlers.test.ts)

# 4. Deploy entities, all 11 functions, private visibility, and built frontend (apps/web/dist)
npx --no base44 deploy --yes --build

# 5. Configure VW_WORKFLOW_SECRET and validate/activate all 4 Base44 Workflows
node base44/scripts/setup-workflows.mjs

# 6. Idempotent synthetic seed (safe to run repeatedly; Pass 2 deduplicates all audits/objects)
node base44/scripts/seed-full.mjs

# 7. Run live end-to-end backend & oracle verification against the deployed app
node base44/scripts/verify-backend.mjs

# 8. Inspect deployed workflows & recent backend logs
npx --no base44 workflows list
npx --no base44 logs --limit 30
```

---

## 5. Explicit Platform, Credential & Hardware Boundaries

- **Private Login Gate (`private_with_login`)**: Automated headless Chromium visits to `https://veri-waste-os-full-2426f670.base44.app` cleanly redirect to Base44's `/login` gate; automated login past Base44's `/login` requires the Base44 owner password/OTP or Google OAuth (not stored in the repository). Built `apps/web/dist` UI parity (all 5 modules, EN/ES toggle, IndexedDB offline reload, and mobile `390x844` layout) was verified locally via `vite preview` + Playwright route interception (`apps/web/dist` embedding `6b12f9a07e7914de2426f670`).
- **Multi-Role Live Authentication**: Separate live non-admin Base44 user accounts (`soma.cfo@veriwaste.local`, `soma.ops@veriwaste.local`, `soma.zwf@veriwaste.local`, `bayview.cfo@veriwaste.local`) do not have email OTP inboxes accessible to CLI automation. 4-role RBAC and org/site isolation were verified both locally via `base44/test/handlers.test.ts` (with schema validation in `mockBase44Client.ts`) and live via controlled `UserAccessProfile` role-switching on `silvaguizado_arman01@student.smc.edu` (always restored to `admin_smartwaste`, `org_soma`, `active: true`).
- **Physical Camera / Microphone Hardware**: Playwright headless verification exercised synthetic `File` and media fallback inputs (`getUserMedia` physical phone hardware capture requires testing directly on a mobile device after signing in at `https://veri-waste-os-full-2426f670.base44.app`).
- **Outbound Sandbox Only**: All dispute dispatch and voice simulation (`local_mailbox`, `manual_export`, `voice_sim`) stay strictly within the synthetic sandbox; real WhatsApp/email/vendor outbound sends are blocked (`403 VW_CHANNEL_DISABLED`), and `recording_blocked` is enforced (`true`).
