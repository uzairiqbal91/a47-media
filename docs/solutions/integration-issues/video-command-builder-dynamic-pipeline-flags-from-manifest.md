---
title: "Dynamic pipeline flags rendering from manifest schema in VideoCommandBuilder"
date: 2026-04-28
category: integration-issues
tags:
  - manifest-sync
  - video-pipeline
  - dynamic-ui
  - schema-driven
  - refactor
severity: medium
components:
  - src/components/video-templates/a47-internal-templates-types.ts
  - src/components/video-templates/VideoCommandBuilder.tsx
  - src/components/video-templates/InternalTemplateSubSection.tsx
  - scripts/fetch-manifest.ts
  - src/lib/templates/manifest-data.ts
  - src/components/ui/slider.tsx
related_features:
  - template-manifest-sync
  - video-worker
  - a47-internal-templates
---

# Dynamic Pipeline Flags Rendering from Manifest Schema

## Problem

`VideoCommandBuilder.tsx` had three hardcoded constant arrays (`BROLL_OPTIONS`, `MODE_OPTIONS`, `LIPSYNC_OPTIONS`) and three individual `useState` hooks (`brollMode`, `processingMode`, `lipsyncResolution`). Adding any new pipeline flag required changes in **three places across two repos**:

1. `SKILL.md` (plugin repo) — teach the pipeline to handle the new flag
2. `manifest.json` (plugin repo) — add a `supportsX: true` boolean
3. `VideoCommandBuilder.tsx` (website repo) — add hardcoded constant, state, UI section, and command assembly logic

Three flags already in `SKILL.md` (`--speed`, `--no-review`, `--no-premiere`) were not exposed in the website UI because nobody had done the manual wiring.

Additionally, the "resume" command path assembled its command string independently and was **missing all pipeline flags** — resumed jobs silently dropped user-selected options like `--broll` and `--mode`.

## Root Cause

The architecture coupled flag definitions to the UI component. Each flag was a bespoke piece of state with its own rendering logic. The manifest schema used per-flag booleans (`supportsBroll`, `supportsMode`, etc.) instead of a declarative array, making it impossible to add flags without code changes on both the manifest and frontend sides.

## Solution

### 1. PipelineFlag Discriminated Union Type

Created a `PipelineFlag` union type in `a47-internal-templates-types.ts` with three variants and optional `showWhen` conditional visibility:

- `PipelineFlagSelect` — pill button group (choices array, string default)
- `PipelineFlagSlider` — Radix Slider (min/max/step, number default)
- `PipelineFlagToggle` — Switch component (boolean default)

Each variant has `key`, `flag` (CLI flag string), `label`, `default`, and optional `showWhen: { key, equals }`.

### 2. Manifest Schema Update

`fetch-manifest.ts` now passes through a `pipelineFlags` array from `manifest.json` with validation:

- **showWhen reference validation**: Referenced keys must exist in the same `pipelineFlags` array
- **Trailing flag collision detection**: Flag keys must not collide with `commandTrailingFlags`

Old `supportsBroll`/`supportsMode`/`supportsLipsyncResolution` booleans removed from the options interface. `defaultFlags` field kept for backward compat but emptied — defaults now live inside each `pipelineFlags` entry.

### 3. VideoCommandBuilder Refactor

**Before:** Three `useState` hooks, three constant arrays, three bespoke UI sections, manual merge logic.

**After:**

- Single `flagState` record (`Record<string, string | number | boolean>`) initialized from pipelineFlags defaults
- Single `handleFlagChange` callback
- `renderFlag()` function switches on `flag.type`: select → pills, slider → Radix Slider, toggle → Switch
- Unknown types silently skipped with dev console warning

### 4. Shared Command Assembly Helpers

Extracted three helpers used by **both** main command and resume command:

- `buildUrlParts()` — URL escaping and formatting
- `buildPresenterVoiceParts()` — presenter/voice flag assembly
- `buildPipelineFlagParts()` — iterates pipelineFlags, respects showWhen, emits flag-only for toggles, flag+value for select/slider

This fixed the resume command bug — it now inherits all pipeline flags instead of only emitting `--from-script`.

### 5. shadcn Slider Component

Added `src/components/ui/slider.tsx` (Radix `@radix-ui/react-slider`) for `--speed` flag (0.5–2.0, step 0.1). Displays current value as `1.0x` beside the label.

## Key Design Decisions

1. **Presenter/Voice/FromScript stay special-cased.** They have complex interdependent UI that cannot be meaningfully represented as a generic flag schema (image grids, audio previews, ElevenLabs ID resolution, separate resume command generation).

2. **Emit format differs by type.** Toggle flags emit flag-only (`--no-review`), select/slider emit flag + value (`--speed 1.0`). All values emitted explicitly (even defaults) so commands are self-documenting.

3. **Unknown flag types silently skipped.** Forward compatibility — future manifest types (e.g. `color-picker`) degrade gracefully in older frontend builds.

4. **`showWhen` is deliberately simple.** Single key + single value match only. Complex predicates (AND/OR) rejected as YAGNI.

5. **Validation at fetch time, not render time.** `fetch-manifest.ts` validates structure when the manifest is loaded. Invalid flags are warned, not crashed.

## Prevention Strategies

### Adding a New Pipeline Flag (Zero Website Code)

1. Edit `manifest.json` in plugin repo — add entry to template's `pipelineFlags` array
2. Update `SKILL.md` — teach pipeline to handle the new flag
3. Push to master → Vercel redeploy → prebuild fetches manifest → option appears

**Rule:** If you find yourself opening `VideoCommandBuilder.tsx` to add a pipeline flag, you are doing it wrong. Add it to the manifest instead.

### What to Test When Touching VideoCommandBuilder

- [ ] Empty `pipelineFlags` array: no options section rendered
- [ ] Missing `pipelineFlags` property: same as empty (backward compat)
- [ ] Toggle flag: renders, toggles, emits flag-only in command
- [ ] Select flag: renders pills, default selected, emits flag+value
- [ ] Slider flag: renders slider, shows value label, emits flag+value
- [ ] `showWhen` gating: hidden when condition unmet, shown when met
- [ ] Resume command: includes all pipeline flags + `--from-script`
- [ ] Presenter/Voice selectors: unaffected by pipelineFlags changes
- [ ] Unknown type: skipped with console warning, no crash

## Common Pitfalls

1. **Adding if-statements for specific flag keys in the renderer.** This reintroduces the coupling the refactor eliminated. Extend the `PipelineFlag` union with a new `type` instead.

2. **Forgetting the worker side.** Adding a flag to manifest makes it appear in the UI, but the worker must also handle it. Flag keys are a contract between website and worker.

3. **Renaming a flag key.** Flag keys are like API field names — never rename, only deprecate. Update the worker first, then the manifest.

4. **`showWhen` circular dependencies.** Flag A depends on Flag B which depends on Flag A — both stay hidden forever. Keep `showWhen` chains depth-1.

5. **Making `pipelineFlags` required in the type.** Keep it as `pipelineFlags?: PipelineFlag[]` indefinitely. `?? []` handles missing/old manifests.

## Rebase Conflict Resolution (PR #210 → #212)

PR #210 (merged to upstream/main while this feature was in progress) added `--no-review` and `--no-premiere` as hardcoded toggles — touching the same 6 files. Rebase produced conflicts in all template files.

**Resolution strategy:** Take our dynamic version for all template files. PR #210's hardcoded additions are superseded by our `pipelineFlags` schema which already includes `no-review` and `no-premiere` as toggle entries. The only non-template improvement from #210 worth keeping was `validUrls` wrapped in `useMemo` — our version already uses `useMemo` via the helper pattern.

**Lesson:** When two PRs touch the same component with different architectural approaches (hardcoded vs dynamic), the one that ships second must rebase and resolve. The dynamic approach supersedes hardcoded additions by design — no merge of both is needed.

## Related Documentation

- [Template manifest sync consolidation](template-manifest-sync-consolidation-prebuild-pipeline.md) — original manifest-driven architecture
- [Video command builder pill selectors](video-command-builder-pipeline-option-pill-selectors.md) — previous hardcoded option implementation (now replaced)
- [Manifest template preview video](manifest-template-preview-video-multi-system-integration.md) — preview assets in manifest
- [Presenter voice registry](presenter-voice-registry-command-builder-skill-integration.md) — special-cased presenter/voice UI
- Brainstorm: `docs/brainstorms/2026-04-28-dynamic-pipeline-flags-schema-brainstorm.md`
- Plan: `docs/plans/2026-04-28-feat-dynamic-pipeline-flags-schema-plan.md`
