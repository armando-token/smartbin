# Security Policy

## Reporting a Vulnerability

If you discover a security, privacy, RBAC, or data-isolation vulnerability in **SmartBin OS**, please **do not open a public issue** with exploit details.

Instead, report it privately to the maintainers:

- Open a private security advisory via GitHub Security Advisories (`Security` → `Advisories` → `New draft security advisory` on [armando-token/smartbin](https://github.com/armando-token/smartbin/security)), or contact `@armando-token` directly.

Please include:
- A clear description of the issue and affected files or Base44 function (`vw-*`)
- Reproduction steps or proof-of-concept request payload
- Potential impact on tenant/site isolation or privilege boundaries

## Security Architecture Highlights

- **Strict Multi-Tenant & Site RBAC:** All serverless functions (`vw-auth-health`, `vw-uploads`, `vw-evidence`, `vw-rsco-deposits`, `vw-ops-agents`, `vw-gamification`) validate the authenticated user profile and scope every entity query by `org_id` and authorized `site_ids`.
- **Append-Only Incentive Ledger:** `GamificationEventLedger` enforces Base44 RLS (`update: false`, `delete: false`), server-side `idempotency_key` deduplication, daily caps, and cooldowns to prevent client-side coin/XP tampering.
- **No Client-Side Secrets:** AI Gateway calls (`gpt_live_1`, `gpt_6_luna`, vision, neural TTS) execute strictly through Base44 serverless functions (`base44.asServiceRole`), never exposing model credentials to the browser bundle.
