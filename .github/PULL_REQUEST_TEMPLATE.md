## Summary

<!-- Describe what this PR changes and why. -->

## Related Issue / Spec

- Fixes #

## Verification Checklist

- [ ] `node base44/scripts/sync-shared.mjs --check` passes with 0 drift
- [ ] `npx --no vitest run --root base44` passes
- [ ] `npx --yes pnpm@10.34.9 --filter @veriwaste/web test` and `typecheck` pass
- [ ] Base44 functions pass `deno check`
- [ ] Mobile (`390x844`) & Desktop (`1280x800`) layout verified with zero overlap/overflow
- [ ] No secrets, `.env`, or `base44/.app.jsonc` staged

## Screenshots / Screen Recording

<!-- Attach mobile & desktop screenshots for UI changes. -->
