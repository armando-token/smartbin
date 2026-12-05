# Base44 Integration & Deployment Guide

This document defines the exact Base44 integration path for VeriWaste FieldScan, what is built from GitHub versus published in Base44, public vs. runtime authentication configuration, HTTPS/CORS rules, semantic parity checks, diagnostics, and rollback.

---

## 1. Chosen Integration Route

VeriWaste uses the **Compiled Vite Frontend (`apps/base44` -> `apps/base44/dist`) paired with the VeriWaste Backend API** (`apps/api`).

### Why Alternative Base44 Repo Routes Are Not Used
- **Base Code connected to GitHub (repo root):** Base44 Base Code expects a standalone frontend project at the repository root. In this monorepo, the Base44 operator surface lives under `apps/base44/` and imports workspace libraries (`@veriwaste/contracts`, `@veriwaste/fieldscan-ui`).
- **Base44 CLI Editor Sync (`base44/config.jsonc`):** The repository intentionally does not include `base44/config.jsonc` at root; the authoritative UI components (`CaptureSession`, `FieldSessionController`, `ChunkedOfflineQueue`, `Base44SdkAdapter`) live in `packages/fieldscan-ui` and are compiled cleanly into `apps/base44/dist/`.

---

## 2. Entry App, Build Command & Output Artifacts

| Item | Value | Source |
|---|---|---|
| Workspace Package | `@veriwaste/base44` | `apps/base44/package.json` |
| Entry Component | `apps/base44/src/App.tsx` (`Base44App`) | `apps/base44/base44.manifest.json` |
| Manifest | `apps/base44/base44.manifest.json` | `surface: "base44_app"`, `permissions: ["camera", "microphone"]` |
| Build Command | `VITE_VERIWASTE_API_ORIGIN=https://<api-origin> pnpm --filter @veriwaste/base44 build` | Runs `tsc --noEmit && vite build` |
| Local Verification Build | `VITE_VERIWASTE_API_ORIGIN=https://127.0.0.1:8443 pnpm --filter @veriwaste/base44 build` | Targets local HTTPS proxy |
| Output Directory | `apps/base44/dist` (`outDir: 'dist'`, `sourcemap: true`) | `apps/base44/vite.config.ts` |

`apps/base44/src/config.ts` (`resolveBase44Config`) strictly requires a valid `http:` or `https:` URL in `VITE_VERIWASTE_API_ORIGIN` and throws immediately if unset—preventing any accidental hardcoded `localhost` or `127.0.0.1` fallback in published builds.

---

## 3. Public vs. Server-Side Configuration & Runtime Authentication

### Public Build-Time Configuration (Safe in `dist/`)
- **Only `VITE_VERIWASTE_API_ORIGIN`** is read at build time (declared in `apps/base44/base44.manifest.json` `required_env`).
- **`VITE_VERIWASTE_AUTH_BRIDGE_TOKEN` has been removed** from `apps/base44/src/config.ts`, `apps/base44/src/App.tsx`, `apps/base44/base44.manifest.json`, and compiled `apps/base44/dist/` assets. Never pass `VITE_VERIWASTE_AUTH_BRIDGE_TOKEN` at build time.

### Server-Side Secrets (Stay on VeriWaste Host Only)
- `DATABASE_URL`, `MIGRATOR_DATABASE_URL`, `SESSION_SECRET`, `DOWNLOAD_TOKEN_SECRET`, `BEDROCK_*`, `APIFY_TOKEN` live strictly on the VeriWaste API/Worker backend and are never exposed to Vite or Base44.

### Runtime Authentication Flow (`apps/base44/src/App.tsx` + `apps/api/src/routes/auth.ts`)
1. **In-App Login Form:** The operator signs in via `POST ${apiOrigin}/api/v1/auth/login` using `fetch(..., { credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-veriwaste-bridge': 'true' } })`.
2. **Short-Lived Runtime Bridge Token + Cookie:** When `x-veriwaste-bridge: true` is present (or the request `Origin` matches `BASE44_APP_ORIGIN`), `POST /api/v1/auth/login` sets the `vw_session` cookie and returns a short-lived HMAC-signed `bridge_token` (`vwb_<payload>.<sig>`, 15-minute TTL, bound to `session_id`, `org_id`, `user_id`) plus `csrf_token`.
3. **Strict In-Memory State:** `Base44App` holds `bridge_token` and `csrf_token` exclusively in React memory (`useState`/`useRef`)—**never** in `localStorage` or `sessionStorage`.
4. **Optional Collapsed Runtime Bridge Token Input:** For pilot/dev testing with a pre-issued token from `POST /api/v1/auth/bridge-token`, a collapsed `<details data-testid="b44-runtime-bridge-details">` allows pasting a token into React memory at runtime and immediately validates it against `/api/v1/auth/me` and `/api/v1/sites`.
5. **401 Expiry & Logout Hygiene:**
   - Any `401` (`VW_UNAUTHENTICATED`) clears in-memory tokens/session state and prompts the operator to sign in again.
   - `Sign Out` calls `POST ${apiOrigin}/api/v1/auth/logout` (revoking the DB session) and `controller.logout()` (which invokes `ChunkedOfflineQueue.clearPendingForAuthEvent('logout')` to wipe local offline queue entries).
   - `403` (`VW_FORBIDDEN` / revoked grant) halts `ChunkedOfflineQueue` sync (`auth_revoked_blocked = true`).

---

## 4. HTTPS, CORS & CSRF Requirements

Configured in `apps/api/src/app.ts`, `apps/api/src/auth.ts`, and `apps/api/src/config.ts`:

| Setting / Rule | Behavior |
|---|---|
| `APP_ORIGIN` | Backend single-origin HTTPS URL (default `https://127.0.0.1:8443` via `ops/local/proxy.mjs`) |
| `BASE44_APP_ORIGIN` | Comma-separated allowlist of exact Base44 HTTPS origins (e.g., `https://app.base44.com,https://<your-app>.base44.app`). Never emits `Access-Control-Allow-Origin: *`. |
| CORS Response Headers | `Vary: Origin`, `Access-Control-Allow-Origin: <matchedOrigin>`, `Access-Control-Allow-Credentials: true`, `Access-Control-Allow-Methods: GET, POST, PATCH, PUT, DELETE, OPTIONS`, `Access-Control-Allow-Headers: Content-Type, Authorization, X-CSRF-Token, Idempotency-Key, X-Trace-Id, X-VeriWaste-Client, X-VeriWaste-Bridge`. Disallowed `OPTIONS` preflight throws `403 VW_FORBIDDEN`. |
| Cookie Attributes | Cross-origin HTTPS Base44 requests receive `HttpOnly; Secure; SameSite=None`. Same-origin local requests receive `HttpOnly; SameSite=Lax` (`Secure` when HTTPS). |
| Mutating CSRF Defense | Cookie-authenticated mutations require matching `X-CSRF-Token`. Bearer-bridge mutations (`Authorization: Bearer vwb_...`) require an allowlisted `Origin` (or same-host `Origin`) plus the non-simple `Authorization` header (and validate `X-CSRF-Token` if sent). |
| Mobile Camera/Mic Permissions | Hosted Base44 apps MUST be opened over HTTPS as a top-level page (iframe contexts can restrict `getUserMedia`). When camera/mic permissions are denied or unavailable, `CaptureSession` keeps manual measurement and file upload operational with explicit status notice. |

---

## 5. Diagnostics & Semantic Parity Verification (`B44-01`..`B44-05`)

### Local Pre-Publish Verification
1. **Build & Secret-Leak Gate:**
   ```bash
   VITE_VERIWASTE_API_ORIGIN=https://127.0.0.1:8443 pnpm --filter @veriwaste/base44 typecheck
   VITE_VERIWASTE_API_ORIGIN=https://127.0.0.1:8443 pnpm --filter @veriwaste/base44 build
   pnpm --filter @veriwaste/base44 test
   ! grep -rn "VITE_VERIWASTE_AUTH_BRIDGE_TOKEN" apps/base44/dist/
   ```
2. **Semantic Parity (`buildSemanticManifest` / `compareSemanticManifests` in `packages/fieldscan-ui`):**
   - Normalizes volatile `session.id` and timestamps between `veriwaste_web` (`VeriWasteLocalAdapter`) and `base44_app` (`Base44SdkAdapter`) and asserts identical `site_id`, `bin_id`, `run_profile`, `status`, sorted observation fields (`observation_type`, `field_name`, `raw_value`, `raw_unit`, `normalized_value`, `normalized_unit`, `status`, `published_entity_type`), and capabilities (`B44-03`).
3. **CORS / Isolation Verification (`B44-04`):**
   - Verifies disallowed origins receive `403 VW_FORBIDDEN`, cross-org/revoked-grant requests fail with `403` and halt offline queue sync, and zero `127.0.0.1`/`localhost` URLs are hardcoded in `Base44SdkAdapter`.

### Acceptance Matrix Classification (`evals/src/acceptanceMatrix.ts`)

| Case ID | Scope | Local Headless Status | Requirement for `PASS` in Live Hosting |
|---|---|---|---|
| `B44-03` | Local vs. Base44 semantic manifest parity | **PASS** (`SIMULATED`) | Equivalent manifests verified via `VeriWasteLocalAdapter` & `Base44SdkAdapter` |
| `B44-04` | Strict `VITE_VERIWASTE_API_ORIGIN`, CORS allowlist, cross-org `403`, zero leaked build token | **PASS** (`SIMULATED`) | Verified by unit + API integration suites |
| `B44-01` | Top-level HTTPS Base44 login, camera capture & session completion on physical phone | **BLOCKED** (hardware/live URL) | Published `BASE44_APP_ORIGIN` + physical iOS/Android device |
| `B44-02` | Permission denial, lock/background & Wi-Fi/cellular recovery on mobile WebView | **BLOCKED** (hardware/live URL) | Published `BASE44_APP_ORIGIN` + physical mobile device |
| `B44-05` | Full session -> field correction -> export -> reload/reopen across two accounts | **BLOCKED** (live URL) | Published `BASE44_APP_ORIGIN` + `CONN-BASE44-01` reachability |

---

## 6. Rollback Procedure

If a published Base44 build exhibits auth, CORS, media, or semantic parity issues:
1. **Disable Cross-Origin Access Immediately:** Clear or revert `BASE44_APP_ORIGIN` in the VeriWaste backend `.env` and restart `apps/api` (`make down && make up`). All cross-origin requests from the Base44 host immediately fail preflight/origin validation (`403 VW_FORBIDDEN`).
2. **Revoke Active Bridge & Browser Sessions:** Rotate `SESSION_SECRET` on the backend (invalidating all signed `vw_session` cookies and `vwb_*` bridge tokens immediately) or revoke rows in `user_sessions` via `auth_revoke_session`.
3. **Restore Prior Frontend Artifact:** Redeploy the previous known-good Git SHA's `apps/base44/dist/` bundle (recording SHA + build manifest in `synthetic-audit/`).
4. **Operator Continuity:** Field operators fall back seamlessly to the local single-origin `apps/web` portal (`https://127.0.0.1:8443` / LAN IP via `ops/local/proxy.mjs`), which shares the identical `CaptureSession` component, `ChunkedOfflineQueue`, and API endpoints.
