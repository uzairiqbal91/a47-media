---
title: "Adding a video model to the AI Videos pipeline — the registry-first checklist (HappyHorse 1.0 origin)"
date: 2026-04-29
last_updated: 2026-09-18
category: integration-issues
module: AI Videos model registry (`AI_VIDEO_MODELS`) and the submit route
problem_type: integration_issue
component: service_object
severity: medium
symptoms:
  - "POST /api/ai-videos returns 500 on the new model — the ai_video_generations_model_check CHECK constraint has no entry for its id"
  - "npx tsc --noEmit fails with a missing property on VIDEO_MODEL_PRESENTATION, naming the new model id"
  - "Three unit assertions go red at once — the registry-coverage table, the family-label list, and the Seedance version list"
  - "The model is registered and type-checks but never appears in the picker"
  - "A token-metered Seedance variant is charged the flat resolution-only rate because no per-model USD row exists"
root_cause: missing_workflow_step
resolution_type: code_fix
related_components:
  - "src/lib/ai/ai-video-models.ts"
  - "src/lib/ai/dashscope-video-provider.ts"
  - "src/lib/ai/ai-video-providers.ts"
  - "src/app/api/ai-videos/route.ts"
  - "src/components/ai-videos/VideoGeneratorForm.tsx"
  - "src/components/ai-videos/ModelTabSelector.tsx"
  - "supabase/migrations/20260826_add_wan3_video_models.sql"
  - database
lessons_learned:
  - Config-driven capability flags are the sole source of truth for MODE branching — never
    compare model ID strings to decide what a model can do
  - A DB CHECK constraint on the model column must be re-stated by migration for every new
    model, or INSERTs fail with a 500 that names nothing
  - An exhaustive `Record<ModelId, …>` turns a registration step into a compile error; every
    hand-maintained parallel list that could be one instead rots silently
  - Adding a model changes rendered UI, so it breaks tests that pin picker labels — that is the
    guard working, and the fix is to re-state the list, not to derive it
tags:
  - ai-video
  - model-registry
  - dashscope
  - happyhorse
  - check-constraint
  - config-driven-flags
  - credits
  - model-picker
---

# Adding a video model to the AI Videos pipeline — the registry-first checklist (HappyHorse 1.0 origin)

> **This doc is retrieved for the checklist. It is under [Prevention](#prevention).** It covers the publisher-facing **AI Videos** pipeline (`/dashboard`, `src/lib/ai/ai-video-models.ts`) only. The staff **Studio** generator added in PR #994 (`src/lib/studio/`) is a disjoint registry that imports nothing from here; adding a model there is a different job — see [`higgsfield-empty-post-queues-paid-job-estimate-probe.md`](higgsfield-empty-post-queues-paid-job-estimate-probe.md). (Line citations below re-checked against the tree on 2026-09-18.)
>
> **Three steps that earlier versions of this checklist listed no longer exist. If you are working from memory, stop and re-read:**
>
> | Old step | Status today |
> |---|---|
> | Add the id to `MODEL_ORDER` in `ModelTabSelector.tsx` | **Deleted.** `ModelTabSelector.tsx:25` is `const PROVIDER_GROUPS = getVisibleProviderGroups()` (`ai-video-models.ts:1274`), the provider-grouped picker that replaced the family/version/mode grid. The only `MODEL_ORDER` left in the tree is an unrelated *image* one at `src/components/ai-images/ImageModelSelector.tsx:12`. |
> | Add the id to `MODEL_LABELS` | **Inverted.** `ai-video-models.ts:1361-1362` spreads every registry label in automatically. A *new* model needs no entry; a **retired** one does (`:1363` scopes the hand-written half to "Legacy model IDs that may appear in historical rows but no longer exist in `AI_VIDEO_MODELS`"). |
> | Extend the `WanModel` union in `dashscope-video-provider.ts` | **Deleted.** `:35-37` is a mapped type over `AI_VIDEO_MODELS`, filtered to `provider extends 'dashscope'`, with the comment at `:34` — "Derived from AI_VIDEO_MODELS keys to prevent drift" (the line above it still says "Wan 2.7 + HappyHorse 1.0"; the type covers Wan 3.0 too). |
>
> One step replaced all three: **`VIDEO_MODEL_PRESENTATION`** (`ai-video-models.ts:1054`). It arrived with the family/version/mode picker restructure in PR #543 (ENG-224).

## Problem

HappyHorse 1.0 landed on DashScope's international API on 2026-04-27 with four variants (T2V, I2V, R2V, video-edit) using the **exact same endpoint, async task pattern and `media[]` input format** as Wan 2.7. Despite that compatibility, adding them took changes in five files, because the config flags that already existed on each registry entry (`requiresImage`, `requiresReferences`, `supportsAudio`) were bypassed by direct string checks like `model === 'wan2.7-i2v'` in the form, the API route and the provider client.

That refactor is done. What remains — and what this doc is now for — is the durable shape of the job: **the registry entry is the single source of truth, and everything else either derives from it or must be re-stated by hand.** Getting a model live means finding every "must be re-stated by hand" site, because only some of them are compile-enforced.

All four original HappyHorse 1.0 variants are still traceable in the tree, and the two ways they were retired are the two shapes retirement takes: T2V, I2V and R2V remain registered but carry `hidden: true` (`ai-video-models.ts:281, :324, :352`) since HappyHorse 1.1 superseded them, while `happyhorse-1.0-video-edit` was dropped from the registry entirely and remains only in the DB allowlist (`20260826_add_wan3_video_models.sql:48-62`). The registry holds 22 model ids (Wan 3.0 T2V/I2V/R2V arrived in ENG-633); the DB CHECK allows 24. The extras are that retired video-edit id and the legacy `wan-2-6-t2v`. **The DB list is deliberately a superset — it must keep accepting ids that only exist in historical rows.**

## Symptoms

Each is a distinct missed step, and they surface at different times.

- **500 from `POST /api/ai-videos`, no user-facing detail.** The `ai_video_generations_model_check` CHECK constraint rejects the INSERT (Postgres `23514`). This is still exactly what the original 2026-04-29 writeup described, and it is still the failure mode that costs the most time, because nothing in the error names the constraint.
- **`npx tsc --noEmit` fails on `VIDEO_MODEL_PRESENTATION`.** This one is *good news* — it is the compile-enforced gate firing before anything ships.
- **Three unit assertions go red at once.** `src/lib/ai/__tests__/ai-video-models.test.ts:441-443` ("covers every model in the registry — a new model must be added to this table deliberately"), the family-label list at `:43`, and `src/lib/ai/__tests__/ai-video-auto-plan.test.ts:93-94` ("makes an explicit decision for every visible model" — `AUTO_VIDEO_CAPABILITIES` in `ai-video-auto-plan.ts` must name every visible model). The picker pin is now an option *count* at the colocated `src/components/ai-videos/ModelTabSelector.test.tsx:30`; the old Seedance version-list assertion no longer exists.
- **Registered, type-checks, invisible.** `getVisibleModelGroups()` skips any entry flagged `hidden` (`ai-video-models.ts:1102`), `getVisibleProviderGroups()` (`:1274`) builds on it, and `resolveVideoModelId()` skips them too (`:1127-1141`), so a hidden model is unreachable from the picker even though it is a valid id everywhere else.
- **Wrong credit charge on a token-metered Seedance variant.** `calculateVideoCreditCost` falls back to the flat resolution-only rate when the model has no per-model USD row (`:1498`) — `SEEDANCE_WITH_VIDEO_PROVIDER_USD_PER_COMBINED_SECOND` (`:1464-1468`) for Seedance 2.x, `WAN3_PROVIDER_USD_PER_COMBINED_SECOND` (`:1470-1473`) for `wan3.0-r2v`.

## What Didn't Work

- **Following this doc's own pre-#543 checklist.** Two of its steps target symbols that no longer exist (`MODEL_ORDER`, the `WanModel` union) and a third is inverted (`MODEL_LABELS`). A maintainer who followed it from memory would spend the time on three no-ops and still miss `VIDEO_MODEL_PRESENTATION`.
- **`npx tsc --noEmit` as the completeness check.** It catches exactly two of the steps below — the presentation entry and, for a new *provider*, `PROVIDER_LABELS` (`:1222`). It cannot see the DB constraint, the credit rows, or any test assertion.
- **A path-scoped test run over the files you touched.** The assertion most likely to break lives in `__tests__/components/ai-videos/ModelTabSelector.test.tsx`, which a registry-only diff never names — and this repo carries a *second* file with that same basename colocated at `src/components/ai-videos/`, so a path-scoped selection can run the wrong one and report green. See [`focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md`](../test-failures/focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md) for the full mechanism; do not re-derive it.
- **Trusting "credit calculation is resolution-based, model-agnostic".** That was true in April 2026 and is now only half true. The comment at `:1485` still says model-agnostic and the first branch still is (1 cr/s at 720p, 2 cr/s at 1080p), but `:1493-1497` diverts `wan3.0-r2v` and every Seedance 2.x model with an input video into per-model USD rates, `calculateSeedanceCreditsFromCompletionTokens` (`:1509-1521`) prices completion tokens off a per-model ternary at `:1515-1519`, and Seedance 2.5 has a pricing module of its own (`src/lib/ai/seedance-2-5-pricing.ts`, read by the form).

## Solution

The registry entry is written once; everything downstream falls into one of three buckets.

**Bucket 1 — derives automatically. Do nothing.**

| Derived thing | Where |
|---|---|
| `ModelId` / `Provider` unions | `ai-video-models.ts:1035-1036` |
| DashScope `WanModel` union | `dashscope-video-provider.ts:35-37` (mapped type, filtered on `provider extends 'dashscope'`) |
| Video-card display label | `MODEL_LABELS` `:1361-1362` |
| Picker rows | `getVisibleModelGroups()` `:1098` (consumed by the auto router, `ai-video-auto-plan.ts`) and `getVisibleProviderGroups()` `:1274`, consumed at `ModelTabSelector.tsx:25` |
| Duration clamps, resolution choices/default, audio default | `:1412-1452` — the accessors the submit route uses instead of `if (provider === …)` chains |
| Media-shape validation (image vs references) | `validateVideoModelMediaShape` `:1159`, called at `route.ts:302` |
| Form UI zones and submit guards | `VideoGeneratorForm.tsx:230-240` reads the flags; no new branch needed |

**Bucket 2 — compile-enforced. TypeScript will not let you forget.**

- **`VIDEO_MODEL_PRESENTATION`** (`:1054`) — `Record<ModelId, VideoModelPresentation>`, exhaustive by type. Its own comment at `:1048-1053`: *"Keeping this exhaustive makes a newly registered model fail type-check until its picker placement and mode are intentional."* Pick `family`, `familyLabel`, `version`, `mode`, `modeLabel`. Reusing an existing `family` + `version` adds a mode button to that variant; a new `version` adds a version button.
- **`PROVIDER_LABELS`** (`:1222`) — only if the model brings a new provider. `Record<Provider, string>`, so an unnamed provider is a compile error rather than a blank badge.

**Bucket 3 — silent until runtime or CI. This is the real checklist.** Everything in [Prevention](#prevention).

The DB migration is the highest-cost miss and has not changed since 2026-04-29. The current constraint is re-added by `supabase/migrations/20260826_add_wan3_video_models.sql:45-63`: `DROP CONSTRAINT IF EXISTS` → `ADD CONSTRAINT … NOT VALID` over the full 24-id list (`:48-62`) → `VALIDATE CONSTRAINT`. Five migrations have re-stated this constraint so far; always start from the newest. Note the shape: each migration **re-states the whole list**, it does not append. Copy the previous list forward and add to it.

## Why This Works

**An exhaustive `Record<ModelId, …>` converts a checklist item into a build failure.** The three deleted steps were parallel lists keyed on the same ids as the registry, maintained by discipline. Every one of them drifted at least once. `VIDEO_MODEL_PRESENTATION` is the same idea as the old `MODEL_ORDER` — "where does this model sit in the picker" — but expressed as a total function from `ModelId`, so the compiler asks the question. `PROVIDER_LABELS` does the same for providers. Any future per-model list should be built this way or derived; a bare array keyed on ids is the pattern that failed here.

**Deriving is right for labels and wrong for tests.** `MODEL_LABELS` derives because the registry is genuinely authoritative about a model's own display name — there is nothing to independently check. The picker assertions are the opposite case: `ModelTabSelector.tsx:25` reads the *same* `getVisibleProviderGroups()` the test would derive from, so a derived expectation compares the registry against itself and passes for any content — including a paid variant silently dropping out of the picker when someone flips `hidden`. That is why `src/components/ai-videos/ModelTabSelector.test.tsx:30` hand-states the option count and why the registry-coverage table at `ai-video-models.test.ts:416-439` is hand-written. Both are *supposed* to go red when you add a model; re-state them, do not derive them.

**The DB constraint cannot derive from the registry, and must not.** It lives in Postgres, and it deliberately allows ids the registry has dropped (`wan-2-6-t2v`, `happyhorse-1.0-video-edit`) so historical rows still read back. A generated list would delete those and break old rows. The cost of that independence is that the constraint is the one step nothing in the TypeScript build can catch.

**Capability flags branch on what a model *can do*; ids identify *which* model it is.** The refactor removed the first kind of ID comparison and kept the second. `route.ts:951` gates the DashScope ratio on `!modelConfig.requiresImage` (I2V derives ratio from the image) and `:967` gates the audio URL on `supportsAudio` — both hardcoded model ids in April 2026, both flag-driven now. But `isSeedance2()` (`:1535-1540`) and `VideoGeneratorForm.tsx:228` still compare ids exactly, because "is this the Seedance 2.x pricing family" is a question about identity and commercial contract, not capability, and there is no flag that could answer it. The same licence covers the `happyhorse-1.1-r2v` checks at `route.ts:609` and `:620` (its own rate limit and storage verification) and `wan3.0-r2v` in the credit maths. Keep that line: a *behavioural* branch reads a flag; an *identity* branch may name ids, and belongs in the registry module next to the ids it names.

## Prevention

### Checklist — adding a video model

Ordered by cost of missing it. The right-hand column is what catches you.

- [ ] **1. Add the entry to `AI_VIDEO_MODELS`** (`ai-video-models.ts:13-1033`) — `label`, `provider`, `modelId` (the wire value; it is *not* the registry key for Kling, see `:790-792`), `description` (the picker renders it, stripped of the family prefix, `ModelTabSelector.tsx:171-173`), `maxPromptChars`, `maxNegativePromptChars`, `requiresImage`, `requiresReferences`, and `options`. — *caught by: nothing; this is the source*
- [ ] **2. Set the capability flags the routes read.** `supportsAudio` (`route.ts:350`, `:967`); `supportsFirstLastFrame` (`:555`); `supportsReferenceImages` + `maxReferenceImages` (`:559`, `:563`); `motionControl` (`:502`); `supportsMultimodalRefs`; `hidden: true` to register without exposing; `readiness: 'pricing-pending'` to register a model the submit route must refuse until pricing is agreed (`isModelReadyForSubmission`, `:1529-1532` — **no entry currently sets this flag**, so it is available rather than in use). — *caught by: nothing — a missing flag reads as "not supported"*
- [ ] **3. Add the `VIDEO_MODEL_PRESENTATION` row** (`:1054`). — *caught by: `npx tsc --noEmit`*
- [ ] **4. New provider only — add it to `PROVIDER_LABELS`** (`:1222`), plus the SSRF allowlist (`ai-video-providers.ts:16-42`) and **both** `media-src` and `connect-src` in `next.config.js` (missing any one fails silently; see [`dashscope-video-url-ssrf-csp-dual-allowlist.md`](dashscope-video-url-ssrf-csp-dual-allowlist.md)). — *caught by: tsc for the label only*
- [ ] **5. Write the DB migration re-stating `ai_video_generations_model_check` in full.** Pattern: `20260826_add_wan3_video_models.sql:45-63`. Keep every legacy id already in the list. — *caught by: a 500 in production*
- [ ] **6. Apply the migration to the live database, not only the repo.** Treat committing the file as insufficient. **This is standing practice rather than a repo-verified fact** — nothing in the tree proves how production DDL is applied, and the migration files hedge the same way (the 20260811 Seedance 2.5 migration reads *"STOP before this statement if the preflight definition contains a value absent below. Preserve any live-only value before applying; production SQL may have been applied manually."*). Probe the live constraint first (the read-only verification query at the tail of `20260826_add_wan3_video_models.sql`), then apply. — *caught by: a 500 in production*
- [ ] **7. Add credit pricing if the model is token-metered or has its own provider rate.** For a Seedance 2.x variant: a row in `SEEDANCE_WITH_VIDEO_PROVIDER_USD_PER_COMBINED_SECOND` (`:1464-1468`), a rate arm in `calculateSeedanceCreditsFromCompletionTokens` (`:1515-1519` — note the final `else` is a fall-through, so a new variant silently inherits the last rate), and membership in `isSeedance2()` (`:1535-1540`). Wan 3.0 R2V has its own table (`WAN3_PROVIDER_USD_PER_COMBINED_SECOND`, `:1470-1473`) and Seedance 2.5 its own module (`seedance-2-5-pricing.ts`); a new model with a per-second provider rate needs a branch of the same shape in `calculateVideoCreditCost` (`:1493-1497`). Flat resolution-only models need none of this. — *caught by: nothing; the charge is just wrong*
- [ ] **8. Update the four hand-stated test assertions.** `ai-video-models.test.ts:416-439` (the bounds table — the coverage assertion at `:441-443` fails until the row exists), `:43` (family labels, currently `['Seedance', 'Gemini', 'HappyHorse', 'Wan', 'Kling']`), `src/lib/ai/__tests__/ai-video-auto-plan.test.ts:93-94` (every *visible* model needs a row in `AUTO_VIDEO_CAPABILITIES`), and the picker option count at `src/components/ai-videos/ModelTabSelector.test.tsx:30`. Re-state them; do not rewrite them to derive from the registry. — *caught by: a full `npx vitest run`*
- [ ] **9. Run the WHOLE suite, not a path-scoped selection** — `npx vitest run` with no path argument. See [`focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md`](../test-failures/focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md).
- [ ] **10. Grep for the new model id outside `ai-video-models.ts`.** Expected hits: the presentation map, `ai-video-auto-plan.ts`, the migration and the tests. Any *other* hit needs a reason: an identity branch (pricing family, a provider-specific rate limit like the `happyhorse-1.1-r2v` checks in `route.ts`) is allowed and should sit next to the ids it names; a capability branch wearing an id is the anti-pattern below.
- [ ] **11. Test end to end: submit → poll → complete → display**, and confirm the credit charge on the row matches the quote the form showed.

### Anti-pattern — never branch on a model ID for behaviour

```typescript
// NEVER: hardcode model ID strings for behavioural branching
if (model === 'wan2.7-i2v' || model === 'happyhorse-1.1-i2v') { … }

// ALWAYS: read the capability off the registry entry
const config = AI_VIDEO_MODELS[model]
if (config.requiresImage) { … }
```

The tree is clean of `wan2.7-*` string comparisons in `route.ts` and `VideoGeneratorForm.tsx`. The surviving id comparisons — `isSeedance2()`, `VideoGeneratorForm.tsx:228`, the `happyhorse-1.1-r2v` rate-limit and storage checks in `route.ts:609` and `:620`, and `wan3.0-r2v` in the credit maths — are identity questions about a pricing family or a provider contract, and they live next to the ids they name. Do not use them as licence to add a capability branch.

### Make DB constraint failures name themselves

Still unimplemented, still worth doing. The insert path returns a generic 500; detecting Postgres `23514` would turn the single most expensive miss on this list into a self-describing error:

```typescript
if (insertError?.code === '23514') {
  return NextResponse.json(
    { error: `Model "${model}" is not enabled in the database. Run the migration.` },
    { status: 422 }
  )
}
```

## Related Issues

- `docs/AI-VIDEOS.md` used to delegate "how to add a video model" here; that file is no longer in the tree (untracked since late August 2026; it survives only in an untracked local snapshot) and this checklist is the only home of the rule.
- [`higgsfield-empty-post-queues-paid-job-estimate-probe.md`](higgsfield-empty-post-queues-paid-job-estimate-probe.md) — the Studio counterpart: how a model is added to the *other* registry, and how its options are confirmed without spending.
- [`focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md`](../test-failures/focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md) — the test-side companion: which assertions a new variant invalidates, why a focused run misses them, and why the expectation is hand-stated. Read it with this doc, not instead of it.
- [`seedance-2-0-model-constraint-and-multimodal-integration.md`](seedance-2-0-model-constraint-and-multimodal-integration.md) — the prior model-constraint migration.
- [`wan27-multi-provider-hardening-14-review-issues-2026-04-06.md`](wan27-multi-provider-hardening-14-review-issues-2026-04-06.md) — the DashScope hardening pass this integration built on.
- [`dashscope-video-url-ssrf-csp-dual-allowlist.md`](dashscope-video-url-ssrf-csp-dual-allowlist.md) — the SSRF + CSP pair a new provider must widen.
- [`dual-prompt-enhancement-seedance-wan-gating.md`](dual-prompt-enhancement-seedance-wan-gating.md) — prompt-enhancement gating across providers.
- The origin brainstorm and plan (2026-04-29) were removed from the tree with the docs purge; git history holds them.
- The original HappyHorse 1.0 migration now lives at `supabase/migrations-archive/20260429_add_happyhorse_models.sql` — historical reference only; its 11-id list has been superseded four times over.
