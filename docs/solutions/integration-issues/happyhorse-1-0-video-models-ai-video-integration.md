---
title: "Adding HappyHorse 1.0 Video Models to Multi-Provider AI Video Pipeline"
date: 2026-04-29
category: integration-issues
severity: medium
status: resolved
tags:
  - ai-video
  - dashscope
  - happyhorse
  - multi-model
  - refactoring
  - hardcoded-checks
affected_files:
  - src/lib/ai/ai-video-models.ts
  - src/lib/ai/dashscope-video-provider.ts
  - src/components/ai-videos/VideoGeneratorForm.tsx
  - src/components/ai-videos/ModelTabSelector.tsx
  - src/app/api/ai-videos/route.ts
  - supabase/migrations/20260429_add_happyhorse_models.sql
root_cause: >
  Hardcoded model ID string comparisons scattered across form logic, API route,
  and provider client made adding new DashScope-compatible models require
  touching every call site instead of leveraging existing config flags
  (requiresImage, requiresReferences, supportsAudio).
resolution: >
  Added 4 HappyHorse 1.0 model configs (T2V, I2V, R2V active; video-edit
  hidden), extended WanModel union type, refactored buildWanInput and 6
  hardcoded checks in VideoGeneratorForm.tsx to use config-driven flags,
  updated MODEL_ORDER array, and created DB migration for CHECK constraint.
  Two hardcoded checks in route.ts identified but deferred.
lessons_learned:
  - Config-driven model flags (requiresImage, supportsAudio, etc.) should be
    the sole source of truth for mode branching — never compare model ID strings
  - DB CHECK constraints on model columns must be updated via migration whenever
    new models are added, or INSERTs silently fail with 500
  - ModelTabSelector MODEL_ORDER array is a manual bottleneck — consider
    deriving order from AI_VIDEO_MODELS config
  - When multiple providers share the same async API pattern (DashScope), the
    provider client should branch on capabilities not identity
---

# Adding HappyHorse 1.0 Video Models to Multi-Provider AI Video Pipeline

## Problem

HappyHorse 1.0 became available via DashScope's international API on April 27, 2026 — ranked #1 on AI video leaderboards. It has 4 variants (T2V, I2V, R2V, video-edit) that use the **exact same endpoint, async task pattern, and `media[]` input format** as the existing Wan 2.7 models.

Despite this compatibility, adding the models required changes in 5 files due to **hardcoded model ID string comparisons** scattered across the codebase. The config flags (`requiresImage`, `requiresReferences`, `supportsAudio`) already existed on the model config object but were bypassed by direct string checks like `model === 'wan2.7-i2v'`.

### Symptoms

1. HappyHorse models not appearing in the model dropdown (missing from `MODEL_ORDER`)
2. `POST /api/ai-videos` returning 500 when submitting a HappyHorse video — DB CHECK constraint violation with no user-facing error
3. I2V image upload zone not appearing for `happyhorse-1.0-i2v` (hardcoded to `wan2.7-i2v` only)

## Root Cause

Three categories of hardcoded checks:

| Location | Hardcoded pattern | Count |
|----------|------------------|-------|
| `VideoGeneratorForm.tsx` | `selectedModelId === 'wan2.7-i2v'` etc. | 6 checks |
| `dashscope-video-provider.ts` `buildWanInput` | `model === 'wan2.7-i2v'` etc. | 3 checks |
| `route.ts` | `model !== 'wan2.7-i2v'`, audio URL validation | 2 checks (deferred) |
| DB constraint | `ai_video_generations_model_check` missing new IDs | 1 constraint |
| `ModelTabSelector.tsx` | Manual `MODEL_ORDER` array | 1 array |

## Solution — 5 Files Changed

### 1. `ai-video-models.ts` — 4 Model Config Entries + MODEL_LABELS

Added 4 entries following the Wan 2.7 pattern. Key capability flags:

- `happyhorse-1.0-t2v`: `requiresImage: false`, `requiresReferences: false` — T2V, 720P only
- `happyhorse-1.0-i2v`: `requiresImage: true` — triggers I2V upload UI and `first_frame` media, no ratio (derived from image)
- `happyhorse-1.0-r2v`: `requiresReferences: true` — triggers multi-reference upload and `reference_image` media
- `happyhorse-1.0-video-edit`: `hidden: true` — placeholder, resolution only, no ratio/duration

No `promptExtend` option on any HappyHorse model (not supported by the API).
No `supportsAudio` flag (HappyHorse generates audio natively with no API toggle).

### 2. `dashscope-video-provider.ts` — Type Extension + `buildWanInput` Refactor

Extended the `WanModel` union type and refactored `buildWanInput` from hardcoded model IDs to config flag reads:

```typescript
// BEFORE (hardcoded):
const audioUrl = (model === 'wan2.7-t2v' || model === 'wan2.7-i2v') && ...
if (model === 'wan2.7-i2v' && typeof safeOpts.imgUrl === 'string') { ... }
if (model === 'wan2.7-r2v' && Array.isArray(safeOpts.media)) { ... }

// AFTER (config-driven):
const modelConfig = model in AI_VIDEO_MODELS ? AI_VIDEO_MODELS[model as keyof typeof AI_VIDEO_MODELS] : null
const hasAudioSupport = modelConfig && 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true
if (modelConfig && 'requiresImage' in modelConfig && modelConfig.requiresImage && ...) { ... }
if (modelConfig && 'requiresReferences' in modelConfig && modelConfig.requiresReferences && ...) { ... }
```

Added `import { AI_VIDEO_MODELS } from './ai-video-models'` — no circular dependency (verified: `ai-video-models.ts` does not import from the provider).

### 3. `VideoGeneratorForm.tsx` — 6 Hardcoded Checks Refactored

```typescript
// BEFORE:
const isI2V = selectedModelId === 'wan2.7-i2v'
const isR2V = selectedModelId === 'wan2.7-r2v'

// AFTER:
const isI2V = 'requiresImage' in modelConfig && modelConfig.requiresImage === true
const isR2V = 'requiresReferences' in modelConfig && modelConfig.requiresReferences === true
```

All downstream usage (`submit guards`, `options builder`, `UI conditionals`, `audio gating`) now references `isI2V`, `isR2V`, and `supportsAudio` — no model ID strings.

### 4. `ModelTabSelector.tsx` — MODEL_ORDER Updated

Added 3 active HappyHorse models before Wan 2.7 entries. `happyhorse-1.0-video-edit` is omitted from the array (and would be auto-filtered by `hidden: true`).

### 5. DB Migration — CHECK Constraint

`supabase/migrations/20260429_add_happyhorse_models.sql` — DROP + ADD constraint with all 11 model IDs. Purely additive, zero downtime, no table rewrite.

**Critical:** Must also run directly on Supabase SQL Editor — migrations only apply on fresh DB provisioning.

## What Required Zero Changes

These files worked automatically because they read from model config or are model-agnostic:

- `submitWanJob()` — passes `model` string directly to DashScope
- `pollWanJob()` — polls by `task_id`, model-agnostic
- `buildWanOptions()` — generic options builder
- `drain-pending-jobs.ts` — routes by `provider === 'dashscope'`
- Credit calculation — resolution-based, model-agnostic
- SSRF allowlist — DashScope CDN already allowlisted
- CSP headers — DashScope CDN already in `media-src` and `connect-src`
- Upload endpoints — model-agnostic (`upload-frame`, `upload-video`, `upload-audio`)

## Remaining Hardcoded Checks (Deferred)

Two checks in `route.ts` still use hardcoded Wan model IDs:

| Line | Current code | Fix needed |
|------|-------------|-----------|
| ~470 | `if (model !== 'wan2.7-i2v')` for ratio skip | Use `modelConfig.requiresImage` — I2V models derive ratio from image |
| ~483 | `if (model === 'wan2.7-t2v' \|\| model === 'wan2.7-i2v')` for audio URL | Use `modelConfig.supportsAudio` — flag already exists |

These don't cause failures for HappyHorse (ratio is set but harmless; audio URL not sent since form gates on `supportsAudio`), but should be fixed for consistency.

## Verification

```bash
npx tsc --noEmit              # TypeScript compiles cleanly
npx tsx -e "..."              # buildWanInput produces correct output for both HappyHorse and Wan
# DB constraint test: INSERT with happyhorse-1.0-t2v accepted after migration
# E2E: HappyHorse T2V submitted and processing via DashScope
```

## DashScope Request Body Comparison

Our wired output matches the official curl example exactly:

```json
{
  "model": "happyhorse-1.0-t2v",
  "input": { "prompt": "..." },
  "parameters": { "duration": 5, "resolution": "720P", "ratio": "16:9", "watermark": false }
}
```

Same `DASHSCOPE_API_KEY` env var — no new credentials needed.

## Prevention: New Model Checklist

When adding a new DashScope model:

- [ ] Add config entry to `AI_VIDEO_MODELS` with capability flags (`requiresImage`, `requiresReferences`, `supportsAudio`)
- [ ] Add to `MODEL_LABELS` for historical video card display
- [ ] Extend `WanModel` union type in `dashscope-video-provider.ts`
- [ ] Add to `MODEL_ORDER` in `ModelTabSelector.tsx`
- [ ] Create DB migration to update `ai_video_generations_model_check` constraint
- [ ] Run migration on Supabase SQL Editor (not just local)
- [ ] Grep for hardcoded model ID strings outside `ai-video-models.ts` — should find zero new ones
- [ ] Verify no circular imports in the provider file
- [ ] Test E2E: submit, poll, complete, display

### Anti-Pattern to Avoid

```typescript
// NEVER: hardcode model ID strings for behavioral branching
if (model === 'wan2.7-i2v' || model === 'happyhorse-1.0-i2v') { ... }

// ALWAYS: read from config flags
const config = AI_VIDEO_MODELS[model]
if (config.requiresImage) { ... }
```

### Making DB Constraint Failures Visible

The current error path returns a generic "Failed to create job" (500). Consider detecting constraint violation code `23514`:

```typescript
if (insertError?.code === '23514') {
  return NextResponse.json(
    { error: `Model "${model}" is not enabled in the database. Run the migration.` },
    { status: 422 }
  )
}
```

## Related Documentation

- Brainstorm: [docs/brainstorms/2026-04-29-happyhorse-1-0-video-models-brainstorm.md](../brainstorms/../../brainstorms/2026-04-29-happyhorse-1-0-video-models-brainstorm.md)
- Plan: [docs/plans/2026-04-29-feat-add-happyhorse-1-0-video-models-plan.md](../plans/../../plans/2026-04-29-feat-add-happyhorse-1-0-video-models-plan.md)
- Prior constraint migration: [seedance-2-0-model-constraint-and-multimodal-integration.md](seedance-2-0-model-constraint-and-multimodal-integration.md)
- Wan 2.7 hardening review: [wan27-multi-provider-hardening-14-review-issues-2026-04-06.md](wan27-multi-provider-hardening-14-review-issues-2026-04-06.md)
- DashScope SSRF/CSP: [dashscope-video-url-ssrf-csp-dual-allowlist.md](dashscope-video-url-ssrf-csp-dual-allowlist.md)
- Prompt enhancement gating: [dual-prompt-enhancement-seedance-wan-gating.md](dual-prompt-enhancement-seedance-wan-gating.md)
