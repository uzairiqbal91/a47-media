---
name: PR #212 — Single source of truth for PipelineFlag schema types
description: ManifestPipelineFlag in scripts/fetch-manifest.ts duplicates PipelineFlag in src/components/. They will drift. Move shared types to src/lib/templates/types.ts and import from both sites.
type: refactor
status: pending
priority: p3
issue_id: 378
tags:
  - code-review
  - pr-212
  - architecture
  - typescript
dependencies:
  - 376
---

# PR #212 — Single source of truth for PipelineFlag schema types

## Problem Statement

Two parallel definitions exist for the same runtime shape:

- `scripts/fetch-manifest.ts:28-39` — flat `ManifestPipelineFlag` with all optional fields (no discriminator)
- `src/components/video-templates/a47-internal-templates-types.ts:36` — proper discriminated union `PipelineFlag = PipelineFlagSelect | PipelineFlagSlider | PipelineFlagToggle`

The script `JSON.stringify`s the entire `pipelineFlags` array verbatim into the generated TS file — so structurally a malformed entry passes through silently. They will drift the moment a 4th flag type is added.

## Findings

- architecture-strategist P1, kieran-typescript-reviewer P3
- Boundary concern: `scripts/` shouldn't import from `src/components/` (UI-coupled location for what is fundamentally a data schema).

## Proposed Solutions

### Option A — Move to `src/lib/templates/types.ts` (recommended)
- Create `src/lib/templates/types.ts` containing `PipelineFlag*` types (data-only, no React).
- `a47-internal-templates-types.ts` re-exports `PipelineFlag` from there for back-compat.
- `scripts/fetch-manifest.ts` imports `PipelineFlag` directly from `src/lib/templates/types.ts` (relative path; `tsx` resolves it fine).
- Drop the duplicated `ManifestPipelineFlag` interface in the script.

### Option B — Tighten script-side types in place
Make `ManifestPipelineFlag` a proper discriminated union mirroring `PipelineFlag`. Still duplicate code, but at least it'll fail when types diverge.

## Recommended Action

Option A. Eliminates duplication and aligns layering (scripts ← lib, scripts ↛ components).

## Technical Details

- New file: `src/lib/templates/types.ts`
- Modified files:
  - `src/components/video-templates/a47-internal-templates-types.ts` (re-export from lib)
  - `scripts/fetch-manifest.ts` (import from lib, delete local interface)

Pairs naturally with todo #376 — once types are shared, the validator can use `flag.type === 'select'` narrowing for cleaner shape checks.

## Acceptance Criteria

- [ ] No duplicate `PipelineFlag` definitions in repo.
- [ ] `scripts/fetch-manifest.ts` imports schema types from `src/lib/templates/types.ts`.
- [ ] `npx tsc --noEmit` passes.
- [ ] Prebuild still produces identical `manifest-data.ts` output.

## Work Log

- 2026-04-28 — Filed during PR #212 review.

## Resources

- PR #212: https://github.com/andreteow/a47-newsroom-platform-andre/pull/212
