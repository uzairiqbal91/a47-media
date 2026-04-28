---
name: PR #212 — Promote pipelineFlags validator from warn to throw
description: validatePipelineFlags() in fetch-manifest.ts only console.warns. A malformed manifest entry (missing choices, default out of range, unsafe key) silently ships to production and breaks the UI with no signal.
type: hardening
status: pending
priority: p2
issue_id: 376
tags:
  - code-review
  - pr-212
  - architecture
  - security
  - validation
dependencies: []
---

# PR #212 — Promote pipelineFlags validator from warn to throw

## Problem Statement

`scripts/fetch-manifest.ts:88-110` (`validatePipelineFlags`) only emits `console.warn` for `showWhen` reference errors and trailing-flag collisions. The build never fails. A typo in the plugin repo's `manifest.json` produces a broken UI in production with the only signal being a warning in Vercel build logs.

The function does not check at all for:
- `type: 'select'` requires non-empty `choices`
- `default` value present in `choices` for select / within `[min,max]` for slider / boolean for toggle
- `flag` strings start with `--`
- `key` matches a safe identifier pattern (rejects `__proto__`, dots, brackets — defence-in-depth even though current renderer paths are pollution-safe)
- All of `min`/`max`/`step` present when `type === 'slider'`

The existing `validate()` function (line 72) above DOES throw, so promoting `validatePipelineFlags` to errors is consistent with the established posture in the same file.

The fallback path on line 196-201 preserves the previously-committed `manifest-data.ts` if the build fails — so promoting to errors is safe: bad manifest → build fails fast → previous snapshot still in repo.

## Findings

- File: `scripts/fetch-manifest.ts:72-110` — validator structure
- Surfaced by: architecture-strategist (P1), security-sentinel (P3 latent), kieran-typescript-reviewer (P3 follow-up)
- Manifest is in a separate repo (`S-W-Leong/a47-10x-team-plugins`) edited by the plugin team — typos are realistic, not theoretical.

## Proposed Solutions

### Option A — Throw on schema violations
Add the checks listed above; throw on any failure. The outer try/catch (line 167-202) catches and falls back to the committed snapshot, so production stays green while dev gets a hard signal.

### Option B — Throw only on critical violations, warn on soft ones
- Throw: missing `choices` for select, default mismatch, missing `--` prefix, unsafe `key`
- Warn: showWhen broken refs, trailing-flag collisions
- Pragmatic middle ground.

## Recommended Action

Option B. Hard errors for shape violations, warnings for cross-flag relationships that are caught at runtime by the renderer anyway.

## Technical Details

- Affected files: `scripts/fetch-manifest.ts`
- No runtime code change.
- Recommend pairing with todo #377 (single-source-of-truth schema types) to eliminate the duplicate `ManifestPipelineFlag` shape.

## Acceptance Criteria

- [ ] A manifest with `{ type: 'select', choices: [] }` causes `npm run prebuild` to exit non-zero.
- [ ] A manifest with `{ type: 'slider', default: 999 }` outside `[min,max]` fails the build.
- [ ] A manifest with `flag: 'broll'` (no `--` prefix) fails the build.
- [ ] A valid manifest still builds and emits identical `manifest-data.ts`.

## Work Log

- 2026-04-28 — Filed during PR #212 review.

## Resources

- PR #212: https://github.com/andreteow/a47-newsroom-platform-andre/pull/212
- Companion plugin PR: https://github.com/S-W-Leong/a47-10x-team-plugins/pull/13
