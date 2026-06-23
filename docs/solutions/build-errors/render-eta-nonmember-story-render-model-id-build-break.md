---
title: "Story Studio render-eta build break: a non-member StoryRenderModel id (wan2.7-i2v)"
date: 2026-06-23
category: build-errors
module: story-studio
problem_type: build_error
component: tooling
symptoms:
  - "tsc TS2353: object literal key 'wan2.7-i2v' is not assignable to Partial<Record<StoryRenderModel, number>>"
  - "npm run build fails -> Vercel deploy blocked"
  - "PR claimed 'tsc --noEmit clean' but tsc failed on the actual merge tree"
root_cause: wrong_api
resolution_type: code_fix
severity: high
tags:
  - story-studio
  - render-eta
  - story-render-model
  - model-routing
  - typescript
  - build-error
  - wan
  - rebase-drift
  - vercel-deploy
related_components:
  - ai_videos
---

# Story Studio render-eta build break: a non-member StoryRenderModel id (wan2.7-i2v)

## Problem

`src/lib/story-studio/render-eta.ts` keyed its per-model speed map on `'wan2.7-i2v'`,
which is **not** a member of the `StoryRenderModel` union. `tsc` rejected the object
literal, so `npm run build` (and the Vercel deploy) failed — even though the PR body
claimed "tsc --noEmit clean."

## Symptoms

- `npx tsc --noEmit` fails:
  ```
  src/lib/story-studio/render-eta.ts(12,3): error TS2353: Object literal may only
  specify known properties, and ''wan2.7-i2v'' does not exist in type
  'Partial<Record<"happyhorse-1.0-r2v" | "wan2.7-r2v" | "seedance-2-0", number>>'.
  ```
- `npm run build` fails the type-check step → no Vercel deployment.
- The PR was described as "tsc clean," so the break was not expected.

## What Didn't Work

- **Trusting the PR's "tsc --noEmit clean" claim.** It was true when written (against
  an older rebase base) but stale by the time the branch sat on top of the current
  `StoryRenderModel` definition. The error only surfaced when `tsc` was re-run against
  the actual tree being merged. A code-review verification step — not the PR
  description — caught it.

## Solution

One-character fix: use the real selectable model id.

```ts
// src/lib/story-studio/render-eta.ts
const RENDER_SECONDS_BY_MODEL: Partial<Record<StoryRenderModel, number>> = {
  'seedance-2-0': 90,
- 'wan2.7-i2v': 150,   // not a StoryRenderModel -> TS2353, build fails
+ 'wan2.7-r2v': 150,   // the selectable Wan render model
  'happyhorse-1.0-r2v': 180,
}
```

Note the numeric ETA was unaffected either way — `wan2.7-r2v` maps to 150, the same
as `DEFAULT_RENDER_SECONDS`, so the runtime estimate never changed. The defect was
purely the **type** error that broke the build.

## Why This Works

`StoryRenderModel` is the union of the **user-selectable** render models only:

```ts
// src/lib/story-studio/model-routing.ts
export const STORY_RENDER_MODELS = ['happyhorse-1.0-r2v', 'wan2.7-r2v', 'seedance-2-0'] as const
export type StoryRenderModel = (typeof STORY_RENDER_MODELS)[number]
```

`'wan2.7-i2v'` is an **internal dispatch target** inside `routeShot()` — the model id
the router swaps to when a `wan2.7-r2v` shot needs a first+last-frame seam
(`media: [first_frame, last_frame]`). It is never something the user picks, so it is
deliberately absent from `StoryRenderModel`. `Partial<Record<StoryRenderModel, …>>`
therefore rejects it as a key. The two id families look almost identical (`-i2v` vs
`-r2v`), which is exactly why the wrong one slipped into a `Record` typed on the
selectable union.

## Prevention

- **Re-run `tsc --noEmit` against the actual tree you're merging — never trust a PR's
  "tsc clean" claim.** Type-check results go stale after a rebase when the base's
  types move underneath the branch. Make `tsc` (and the build) a CI gate, not a
  description.
- **Any `Record`/`Partial<Record>` keyed on `StoryRenderModel` may only use the three
  selectable ids** (`happyhorse-1.0-r2v`, `wan2.7-r2v`, `seedance-2-0`). Internal
  router-only ids (`wan2.7-i2v`) belong inside `routeShot()`, not in user-facing maps.
  Prefer letting the compiler enforce membership — a full (non-`Partial`) `Record<StoryRenderModel, number>`
  would have flagged a *missing* key too, but the non-member key is what broke here.
- When adding a per-model lookup, copy the keys straight from `STORY_RENDER_MODELS`
  rather than typing the id by hand, so `-i2v`/`-r2v` can't be transposed.

## Related Issues

- [Cross-module hardcoded model ID checks bypass flag-based dispatch](../integration-issues/happyhorse-i2v-hardcoded-model-id-checks-flag-dispatch-drift.md) — the same *model-id drift* theme (`wan2.7-i2v` again), but a runtime dispatch bug in `ai-videos` rather than a build-time type error in `story-studio`.
- [PR197 rebase dropped rules / missing files](pr197-rebase-dropped-rules-missing-files.md) — another rebase-drift build break.
- [TypeScript multi-error Vercel deployment failure](typescript-multi-error-vercel-deployment-failure.md) — tsc errors blocking the Vercel deploy.
