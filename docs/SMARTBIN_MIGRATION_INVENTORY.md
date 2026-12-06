# SmartBin Migration Inventory & Provenance (Challenge 2 · P0)

- **Destination Project:** SmartBin (`/Users/armandosilva/data/base44/smartbin`)
- **Destination Base44 App ID:** `6b1481aa4d8b5efc5e182162` (bound in `base44/.app.jsonc`, git-ignored)
- **Read-Only Origin Repository:** `armando-token/waste`
  - **Origin `main` SHA:** `adf34f7b8397ec290502d580d99306314c346f7c`
  - **Origin PR #11 Reference (`feat/global-ux-ui-optimization`):** `ed02dbb59b4d6ec190ac1bc5e9dcb29212b9da04` (visual/UX layout reference)
  - **Origin Base44 App ID (untouched):** `6b12f9a07e7914de2426f670` (`https://data.controlnautas.com`)

---

## 1. Selective Migration Map (Origin @ SHA → SmartBin Destination)

| Origin Path @ SHA | SmartBin Destination | Dependencies | Adaptation | Verification |
| --- | --- | --- | --- | --- |
| `apps/web/src/views/CaptureHubView.tsx` + `apps/web/src/views/IntakeUploadView.tsx` (`quick_photo` & `queue` sections) @ `ed02dbb` / `adf34f7` | `apps/web/src/views/SmartBinCaptureView.tsx` | `@veriwaste/contracts`, `apiClient`, `offlineQueue`, `sortGuidance`, `translations` | Extracted only the Quick Photo capture & Offline Queue flow; excluded invoice/contract upload & audit triggers; mounted compact `Which bin?` guidance card above capture; removed default label prefill (`runSimulatedOrLocalProposal`) so photo capture never attributes labels to automatic vision | `smartBinViews.test.tsx`, Playwright E2E (390×844 & 1280×800) |
| `apps/web/src/views/RscoLedgerView.tsx` (Evidence + Corrective Action review) @ `ed02dbb` / `adf34f7` | `apps/web/src/views/SupervisorEvidenceView.tsx` | `@veriwaste/contracts`, `apiClient`, `DocumentLightbox`, `translations` | Extracted site evidence history, signed photo lightbox, and `CorrectiveAction` closure with `followup_photo_id`; excluded weight tickets, RSCO deposits, and ESG financial exports | `smartBinViews.test.tsx`, Playwright E2E |
| `packages/contracts/src/*` (`SiteSchema`, `BinPhotoEvidence`, `CorrectiveAction`, `roles.ts`) @ `adf34f7` | `packages/contracts/src/*` & `base44/shared/contracts/*` | `zod`, `@veriwaste/contracts` | Reused canonical `SiteSchema` (`city`, `state`, `postal_code`, `bins_config`), `canCaptureEvidence`, `canConfirmEvidence`, `canEditRsco`, `expected_version` | `sync-shared.mjs --check`, `typecheck` |
| `apps/web/src/i18n/translations.ts` @ `ed02dbb` | `apps/web/src/i18n/translations.ts` | `@veriwaste/contracts` | Kept `Locale`, `MATERIAL_CATALOG`, `getMaterialLabel`; added SmartBin brand & bilingual `en`/`es` sorting guidance copy while defaulting UI to `en` | `sortGuidance.test.ts`, `smartBinViews.test.tsx` |
| `apps/web/src/utils/offlineQueue.ts` @ `adf34f7` | `apps/web/src/utils/offlineQueue.ts` | `@veriwaste/fieldscan-ui` (`BrowserIDBAdapter`, `ChunkedOfflineQueue`) | Isolated IndexedDB namespace to `smartbin_capture_idb_v1` scoped by `org_id` + `user_id`; local guidance never enters offline queue | `offlineQueueReload.test.ts` |
| `apps/web/src/api/client.ts` & `apps/web/src/components/{TopBar,BottomActionBar,LoginView,DocumentLightbox,VisualStateBadge,IndicatorsStrip,AiStatusStrip,SlideOverDrawer}.tsx` @ `ed02dbb` | Same paths in `apps/web/src/` | `@base44/sdk`, `lucide-react` | Simplified shell to 2 primary tabs (`Sort & Capture` + `Supervisor Review`); kept `Demo · Worker \| Supervisor` visual switcher without altering RBAC permissions | `base44ClientRouting.test.ts`, Playwright E2E |
| `base44/functions/vw-{auth-health,uploads,evidence,rsco-deposits}/` @ `adf34f7` | Same 4 functions in `base44/functions/` | `base44/shared/*`, Base44 SDK `0.8.64` | Pruned 7 financial/agent/cron functions and 41 non-SmartBin entities; adapted `health_ready` & `get_rsco_summary` to query only SmartBin's 8 entities; added strict server-side `followup_photo_id` same-site, confirmed, `ok`-quality, and non-source-reuse checks | `smartbinHandlers.test.ts`, `verify-smartbin-backend.mjs` |
| `base44/scripts/sync-shared.mjs` @ `adf34f7` | `base44/scripts/sync-shared.mjs` | Node.js | Updated SmartBin default synthetic org/site UUIDs (`10000000-...-0101` / `...0201`); writes only inside SmartBin workspace | `sync-shared.mjs --check` |

---

## 2. New SmartBin Work Built During Event (Challenge 2)

1. **Deterministic Municipal Guidance (`apps/web/src/utils/sortGuidance.ts`)**:
   - Versioned local ruleset (`sf-2026-12-05-v1`) verified directly against SF Environment SF Recycles item pages:
     - `empty_glass_bottle` → `recycling` (`https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty`)
     - `greasy_pizza_box` → `compost` (`https://www.sfenvironment.org/sfrecycles/item/greasy-pizza-boxes`)
   - Pure `resolveSortingGuidance` & `normalizeJurisdiction` requiring exact `San Francisco` + `CA`/`California` match, abstaining on unknown/other cities or ambiguous items, and keeping `intendedStream` strictly `null` until human confirmation.
2. **Compact Pre-Disposal `Which bin?` Experience (`apps/web/src/views/SmartBinCaptureView.tsx`)**:
   - Instant client-side decision card above optional photo capture with `aria-live="polite"`, EN/ES parity, site bin matching (`bins_config`), and non-mutating guidance separation.
3. **Hardened SmartBin Backend & SF Pilot Seed (`base44/scripts/seed-smartbin.mjs`, `base44/scripts/verify-smartbin-backend.mjs`)**:
   - Isolated 8-entity, 4-function Base44 backend, synthetic SF sites (`Bayfront Cafe · SF`, `SoMa Test Kitchen · SF`, `Oakland Depot · Non-SF`), and strict follow-up photo verification in `close_corrective_action`.
