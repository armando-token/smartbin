# Contributing to SmartBin OS

Thank you for helping improve **SmartBin OS**! Every verified fix, municipal sorting refinement, accessibility enhancement, and documentation improvement helps keep recyclables and compost clean.

## Prerequisites

- **Node.js** `>= 22.14.0`
- **pnpm** `10.34.9` (via Corepack or `npx --yes pnpm@10.34.9`)
- **Deno** `2.x` (`../node_modules/.bin/deno` or global `deno`)
- **Base44 CLI** (included via workspace dependency for building and deploying to Base44)

## Local Setup & Verification

```bash
# 1. Verify shared module parity across packages/* -> base44/shared
node base44/scripts/sync-shared.mjs --check

# 2. Build shared contracts/domain and inject Base44 App ID into frontend
npx --yes pnpm@10.34.9 --filter @veriwaste/contracts --filter @veriwaste/domain build
npx --no base44 build

# 3. Run typechecks (Web TypeScript + Base44 Deno serverless functions)
npx --yes pnpm@10.34.9 --filter @veriwaste/web typecheck
deno check --no-config base44/functions/*/handler.ts base44/functions/*/entry.ts

# 4. Run full unit & handler test suites (Vitest)
npx --no vitest run --root base44
npx --yes pnpm@10.34.9 --filter @veriwaste/web test
```

If you edit files under `packages/contracts` or `packages/domain`, always sync them into `base44/shared/` before committing:

```bash
node base44/scripts/sync-shared.mjs
```

## Pull Request Process

1. Fork the repository and create a descriptive branch (`feat/...`, `fix/...`, or `docs/...`).
2. Never commit `.env`, `.env.*.local`, or `base44/.app.jsonc`.
3. Ensure deterministic municipal rules strictly abstain outside verified jurisdictions (e.g., San Francisco only for SF Environment rules).
4. Include screenshots for UI changes (both desktop and `390x844` mobile viewports) and fill out the PR checklist.

## Code of Conduct

All contributors are expected to uphold the [Code of Conduct](CODE_OF_CONDUCT.md).
