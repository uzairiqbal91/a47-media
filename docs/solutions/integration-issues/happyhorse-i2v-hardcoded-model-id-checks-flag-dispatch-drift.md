---
title: "Cross-module hardcoded model ID checks bypass flag-based dispatch refactor"
date: 2026-04-29
problem_type: integration_issue
component: ai_videos
symptoms:
  - HappyHorse I2V receives unwanted `ratio` param due to hardcoded `model !== 'wan2.7-i2v'` check in route.ts
  - File-size validator rejects at 4 MB but UI displays 10 MB for HappyHorse uploads
  - WanModel TypeScript union duplicates AI_VIDEO_MODELS keys (drift risk)
severity: high
last_updated: 2026-08-20
tags:
  - ai-videos
  - dashscope
  - happyhorse
  - flag-based-dispatch
  - refactor-completeness
related_files:
  - src/app/api/ai-videos/route.ts
  - src/components/ai-videos/VideoGeneratorForm.tsx
  - src/lib/ai/ai-video-models.ts
  - src/lib/ai/dashscope-video-provider.ts
---

## Problem

PR #214 introduced HappyHorse 1.0 by extending the DashScope provider with capability flags (`requiresImage`, `requiresReferences`, `supportsAudio`), but the surrounding call sites in `route.ts` and `VideoGeneratorForm.tsx` retained hardcoded model-ID string checks from the pre-refactor era. The result: HappyHorse I2V silently received an unwanted `ratio: '16:9'` param (gated on `model !== 'wan2.7-i2v'`), and uploads were rejected at 4 MB despite UI advertising 10 MB (gated on `selectedModelId.startsWith('wan')`). Compounding this, the `WanModel` TypeScript union and `MODEL_LABELS`/`MODEL_ORDER` constants duplicated keys already declared in `AI_VIDEO_MODELS`, leaving multiple sources of truth that drift whenever a new model is added.

The PR's own CLAUDE.md note flagged the residual checks as "non-breaking but should be fixed" — a deferral that turned out to be wrong, since DashScope's behavior with an extra `ratio` param was unverified and the file-size mismatch was an active user-facing bug.

## Root cause

PR #214 introduced four HappyHorse 1.0 models alongside the existing Wan 2.7 ones. The provider layer (`buildWanInput` in `dashscope-video-provider.ts`) was correctly refactored to dispatch on **config flags** (`requiresImage`, `requiresReferences`, `supportsAudio`) so any new DashScope model could plug in by declaring its capabilities in `AI_VIDEO_MODELS`. But two upstream layers — the API route handler and the form — were left dispatching on **hardcoded model-ID strings** (`model !== 'wan2.7-i2v'`, `selectedModelId.startsWith('wan')`). This created a split-brain dispatch: the provider treated models polymorphically while the route/UI assumed only the original Wan IDs existed. A new HappyHorse I2V model would silently slip past both string predicates, receiving an unwanted ratio param it cannot use, and getting validated against the wrong (4 MB) upload limit despite the UI claiming 10 MB. Layered on top, the `WanModel` union type was hand-maintained and could drift from `AI_VIDEO_MODELS`, removing the compile-time safety net.

## Working solution

### Fix A — `route.ts` ratio gate (~L470)

`src/app/api/ai-videos/route.ts`

BEFORE:
```ts
// Ratio — only for T2V and R2V (I2V derives from image)
if (model !== 'wan2.7-i2v') {
  wanOpts.ratio = (['16:9', '4:3', '1:1', '3:4', '9:16'].includes(safeOptions.ratio as string)
    ? safeOptions.ratio as string
    : '16:9')
}
```

AFTER:
```ts
// Ratio — only for T2V and R2V (I2V derives ratio from input image)
if (!modelConfig.requiresImage) {
  wanOpts.ratio = (['16:9', '4:3', '1:1', '3:4', '9:16'].includes(safeOptions.ratio as string)
    ? safeOptions.ratio as string
    : '16:9')
}
```

### Fix B — `route.ts` audio gate (~L483)

`src/app/api/ai-videos/route.ts`

BEFORE:
```ts
// Audio URL (T2V + I2V only)
if (safeOptions.audioUrl && (model === 'wan2.7-t2v' || model === 'wan2.7-i2v')) {
```

AFTER:
```ts
// Audio URL — only for models with supportsAudio flag (e.g. Wan 2.7 T2V/I2V)
const supportsAudio = 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true
if (safeOptions.audioUrl && supportsAudio) {
```

### Fix C — `VideoGeneratorForm.tsx` file-size constants + `isWanModel`

`src/components/ai-videos/VideoGeneratorForm.tsx` (L30-31, ~L400, ~L717/L735)

BEFORE:
```tsx
const MAX_FILE_SIZE_MB_SEEDANCE = 4
const MAX_FILE_SIZE_MB_WAN = 10
// ...
const isWanModel = selectedModelId.startsWith('wan')
const maxFileSizeMB = isWanModel ? MAX_FILE_SIZE_MB_WAN : MAX_FILE_SIZE_MB_SEEDANCE
// ...
<ImageDropZone ... maxSizeMB={MAX_FILE_SIZE_MB_WAN} />  // hardcoded — UI lies for HappyHorse
```

AFTER:
```tsx
const MAX_FILE_SIZE_MB_BYTEPLUS = 4
const MAX_FILE_SIZE_MB_DASHSCOPE = 10
// ...
const isDashScopeModel = modelConfig.provider === 'dashscope'
const maxFileSizeMB = isDashScopeModel ? MAX_FILE_SIZE_MB_DASHSCOPE : MAX_FILE_SIZE_MB_BYTEPLUS
// ...
<ImageDropZone ... maxSizeMB={maxFileSizeMB} />  // resolved value, consistent with validator
```

The rename also clarifies semantics — the limit is per-provider (BytePlus vs DashScope), not per-model-family.

### Fix D — `dashscope-video-provider.ts` `WanModel` type derivation

`src/lib/ai/dashscope-video-provider.ts` (~L33)

BEFORE (hand-maintained union — can drift):
```ts
// Covers all DashScope video models (Wan 2.7 + HappyHorse 1.0)
export type WanModel =
  | 'wan2.7-t2v' | 'wan2.7-i2v' | 'wan2.7-r2v'
  | 'happyhorse-1.0-t2v' | 'happyhorse-1.0-i2v' | 'happyhorse-1.0-r2v' | 'happyhorse-1.0-video-edit'
```

AFTER (derived from `AI_VIDEO_MODELS` — single source of truth):
```ts
// Derived from AI_VIDEO_MODELS keys to prevent drift
export type WanModel = {
  [K in keyof typeof AI_VIDEO_MODELS]: (typeof AI_VIDEO_MODELS)[K]['provider'] extends 'dashscope' ? K : never
}[keyof typeof AI_VIDEO_MODELS]
```

Adding a new DashScope model in `AI_VIDEO_MODELS` automatically widens the union; removing one narrows it — the compiler enforces consistency.

### Validation

- `npx tsc --noEmit` exits 0 — the derived `WanModel` type compiles cleanly against all callsites in `route.ts`, the provider, and the form.
- `git show a85317de:src/components/ai-videos/VideoGeneratorForm.tsx | grep -c "isWanModel\|MAX_FILE_SIZE_MB_WAN"` returns **0**.
- `git show a85317de:src/app/api/ai-videos/route.ts | grep -c "wan2.7-i2v\|wan2.7-t2v"` returns **0** — both hardcoded gates have been replaced with flag-based checks.

## Prevention

1. **Grep for the old predicate before declaring a flag-based refactor done.** When replacing string checks with config flags, run `grep -rn "startsWith('wan')\|=== 'wan" src/` (substitute the relevant prefix) and verify zero hits in non-config files. Document the grep command in the PR description so reviewers can reproduce it.

2. **Never defer "non-breaking but should be fixed" notes — fix in the same PR or file a tracked issue immediately.** If a PR's own CLAUDE.md/solutions note flags residual cleanup, the PR is not done. "Will fix later" without a ticket = will never fix.

3. **Co-locate dispatch helpers next to the config they read.** Prefer exporting helpers from `ai-video-models.ts` (e.g. `supportsRatio(modelId)`, `getMaxUploadMB(modelId)`) so route handlers, form components, and validators all import the SAME helper — no parallel string predicates.

4. **Derive TypeScript unions from the const-asserted config, not hand-maintained.** `export type DashscopeModelId = { [K in keyof typeof AI_VIDEO_MODELS]: ... }[keyof typeof AI_VIDEO_MODELS]` — adding a new model to the config automatically expands the union, and any switch/dispatch missing the new case fails type-check.

5. **When adding a model, grep across `src/` for every existing model ID and prefix.** Run `grep -rn "wan2\.7\|seedance\|happyhorse\|dreamina" src/` — every match outside the config file is a dispatch site that must be reviewed.

6. **Upload size limits live in one source of truth.** Both the UI copy ("Max 10 MB") and the server validator MUST read from the same field. Mismatch between UI claim and server enforcement is a UX bug that hides validation failures.

## Detection signals

```bash
# Surface model-ID string predicates outside the config:
grep -rn "selectedModelId\.startsWith\|modelId\.startsWith\|model === 'wan\|model === \"wan" src/
grep -rn "\.startsWith('wan')\|\.startsWith('seedance')\|\.startsWith('happyhorse')" src/

# Catch divergent file-size constants between UI and validator:
grep -rn "10 ?MB\|10485760\|4 ?MB\|4194304" src/components/ai-videos/ src/app/api/ai-videos/
```

## Test cases

1. **Per-model request-body snapshot test.** For every entry in `AI_VIDEO_MODELS` with `provider === 'dashscope'`, build the DashScope request body with a fixed input and snapshot it. HappyHorse I2V snapshot would have no `ratio` key; Wan I2V would. Adding a model without updating dispatch flags fails the snapshot.

2. **Type-level exhaustiveness test.** Assert `Exclude<keyof typeof AI_VIDEO_MODELS, WanModel | SeedanceModel> extends never ? true : false` is `true`. Drift between the config and the dispatch unions becomes a compile error.

3. **Upload-size validator parametrized integration test.** For each model in `AI_VIDEO_MODELS`, POST a 4.5 MB and a 9 MB file and assert the server response matches the documented `maxUploadMB` from config. Catches UI/server drift across all providers in one test.

## Architectural rule

All model-specific dispatch decisions — endpoint selection, request body shape, parameter inclusion, upload limits, UI capability flags — MUST read from `AI_VIDEO_MODELS[modelId]` config flags. Hardcoded model ID strings, prefix checks (`startsWith('wan')`), and parallel predicate logic are forbidden outside the config module itself. Adding a new model is a single-file change to `ai-video-models.ts`; if a PR touches dispatch logic in a route handler or form component to support a new model, the abstraction has leaked and the config schema must be extended instead.

## Recurrence — ENG-356, 2026-08-20

This happened again, four months later, in the same three files and on the same `ratio` field.

PR #618 fixed a BytePlus constraint (Seedance 2.5 rejects an explicit aspect ratio when the
request pins a first/last frame) by comparing against the dated literal
`'dreamina-seedance-2-5-260628'` — inside `ai-video-providers.ts`, which already imports
`AI_VIDEO_MODELS`, and where the adjacent Seedance 1.5 submitter already reads
`AI_VIDEO_MODELS['seedance-1-5'].modelId`. The new tests pinned the same literal, so a provider
reissue would have un-fixed the change while the suite stayed green. Alongside it, the same rule
was written a second time in `VideoGeneratorForm.tsx` keyed on the picker **mode** rather than
the reference **role** — parallel predicate logic, precisely what the Architectural rule above
forbids — and the two copies already disagreed on a state a user could reach in seconds.

Caught in review before merge. The fix is the one this doc's **Prevention #3 already
prescribed**: a capability flag on the registry entry (`strictFrameRatio`) plus one exported
resolver that the route, the form and the provider client all read.

Two things this doc did not cover, now written up in
[`../conventions/a-provider-constraint-declared-per-layer-is-a-different-constraint-per-layer.md`](../conventions/a-provider-constraint-declared-per-layer-is-a-different-constraint-per-layer.md):

1. **The rule must also run where the record is written, not only at the wire.** The route
   persisted `ai_video_generations.options` *before* handing the payload to the provider client,
   so the stored row said `9:16` for a request submitted as `adaptive` — and two user-visible
   surfaces read that row back.
2. **A test that retypes the literal it guards cannot detect a change to it.** Note that the
   companion checklist
   [`happyhorse-1-0-video-models-ai-video-integration.md`](happyhorse-1-0-video-models-ai-video-integration.md)
   item 10 tells you to expect zero grep hits "beyond the presentation map, the migration and
   **the tests**" — that carve-out is the hole this fell through.

**The rule was not missing; it was not reachable.** Prevention #5 above already greps for
`dreamina` by name. Nothing ran it. A detection grep that lives only in a solutions doc is not a
control — `scripts/lint/check-rpc-trycatch.mjs` (wired as `npm run lint:rpc-guard`) is the
existing home for one that would be.

## Related Documentation

- `docs/solutions/integration-issues/happyhorse-1-0-video-models-ai-video-integration.md` — Primary integration doc for HappyHorse models. Documents the original config-flag refactor; this followup catches and fixes the dispatch sites that didn't get migrated.
- `docs/solutions/integration-issues/wan27-multi-provider-hardening-14-review-issues-2026-04-06.md` — Prior multi-provider hardening pass on Wan 2.7. Direct precedent: same model family, same dispatch-by-string-vs-config tension.
- `docs/solutions/integration-issues/dual-prompt-enhancement-seedance-wan-gating.md` — Gating Wan vs Seedance prompt-enhancement paths via config flag, not model ID. Same anti-pattern this followup re-fixed.
- `docs/solutions/integration-issues/dashscope-video-url-ssrf-csp-dual-allowlist.md` — DashScope SSRF + CSP dual-allowlist requirement; checklist item for any new DashScope model.
- `docs/solutions/integration-issues/wan27-prompt-extend-quality-degradation.md` — `prompt_extend` quality-degradation gotcha; HappyHorse on DashScope inherits same risk surface.
- `docs/solutions/integration-issues/seedance-2-0-model-constraint-and-multimodal-integration.md` — Multi-provider video routing + DB CHECK constraint pattern.
- `docs/solutions/integration-issues/pr-213-review-followup-cross-user-references-and-three-way-contract-drift.md` — Sibling pattern: review caught contract drift across modules.
- `docs/solutions/code-review/pr177-wan27-audio-pagination-reupload-review-fixes.md` — Earlier Wan 2.7 review-fix pass on the same code paths.

## GitHub references

- **PR #214** — `feat(ai-videos): add HappyHorse 1.0 video models (T2V, I2V, R2V, video-edit)`
- **`a85317de`** — squash-merge of PR #214 onto main
- `300f3ca8` — `refactor(ai-videos): address PR #214 review findings (P1/P2/P3)` (the fixes commit)
- `433fef5d` — original feature commit on PR #214 branch
- Both of the two ids above are **PR #214 branch commits that did not survive the squash-merge** and
  no longer resolve in this repository — cite PR #214 or `a85317de` instead. (Verified 2026-08-20.)
- Prior Wan PR: **#177** (`pr177-wan27-audio-pagination-reupload-review-fixes`)
