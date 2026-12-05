# VeriWaste OS + FieldScan — Synthetic Acceptance Audit Report

- **Run ID:** `latest`
- **Commit:** `c9339986553f302653ed176d70815b3e709cf9be`
- **Profile:** `local_offline` (canonical: `synthetic_local`)
- **Pinned Clock:** `2026-10-15T17:00:00.000Z`
- **Fixtures Seed / Origin:** `20261202` / `synthetic` (129 verified files, oracle_separation=true, holdout_coverage=true)
- **Summary Counts:** Total=112 | PASS=105 | FAIL=0 | BLOCKED=7 | NOT_RUN=0 (SIMULATED=105, LIVE_SYNTHETIC=7)
- **CAM-22 Benchmark (AB/BA Simulated):** manual p50=25.57ms vs assisted p50=2.9ms (reduction=88.66%, zero_weight_unit_errors=true)
- **INT-17 Concurrency Load (3->5 sessions):** delay=25ms, phase3 p95=36.78ms, phase5 p95=37.95ms, peak_rss=155.34MB, lost_confirmed_events=0
- **INT-16 Backup & Restore:** restored_tables=52, dispatch_enabled=false, enospc_left_manifest=false, interrupted_left_manifest=false

## Category Breakdown

| Category | Total | PASS | FAIL | BLOCKED | NOT_RUN |
|---|---:|---:|---:|---:|---:|
| E01_E20 | 20 | 20 | 0 | 0 | 0 |
| FIN | 20 | 20 | 0 | 0 | 0 |
| CAM | 22 | 21 | 0 | 1 | 0 |
| ZW | 15 | 15 | 0 | 0 | 0 |
| INT | 17 | 17 | 0 | 0 | 0 |
| B44 | 5 | 2 | 0 | 3 | 0 |
| WALKTHROUGH | 4 | 4 | 0 | 0 | 0 |
| CIERRE | 6 | 6 | 0 | 0 | 0 |
| CONNECTED | 3 | 0 | 0 | 3 | 0 |

## Blocked / External-Hardware Dependencies

| Test ID | Mode | Reason |
|---|---|---|
| CAM-03 | LIVE_SYNTHETIC | Physical iPhone/iPad Safari & Android Chrome hardware + Playwright/Chromium unavailable in headless Mac mini sandbox (SPEC.md §0) |
| B44-01 | LIVE_SYNTHETIC | Hosted BASE44_APP_ORIGIN not configured and physical mobile hardware absent (SPEC.md §0) |
| B44-02 | LIVE_SYNTHETIC | Hosted Base44 insecure-context/iframe mobile WebView requires live BASE44_APP_ORIGIN + mobile device (B44-02) |
| B44-05 | LIVE_SYNTHETIC | Live deployed Base44 URL + physical phone e2e session not configured in offline sandbox (SPEC.md §0) |
| CONN-BEDROCK-01 | LIVE_SYNTHETIC | BEDROCK_ENABLED!=true or AWS credentials unavailable in offline environment (SPEC.md §0) |
| CONN-APIFY-01 | LIVE_SYNTHETIC | APIFY_TOKEN absent or RUN_PROFILE!=synthetic_connected (SPEC.md §0) |
| CONN-BASE44-01 | LIVE_SYNTHETIC | BASE44_APP_ORIGIN not set in offline sandbox (SPEC.md §0) |
