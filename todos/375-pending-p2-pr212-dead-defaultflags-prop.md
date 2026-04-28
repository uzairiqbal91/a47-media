---
name: PR #212 — Remove dead `defaultFlags` prop from VideoCommandBuilder
description: After the schema-driven refactor, `defaultFlags` is destructured but never read. The new pipelineFlags[].default drives initial state. Carrying the dead prop adds a confusing parallel "flags" channel.
type: cleanup
status: pending
priority: p2
issue_id: 375
tags:
  - code-review
  - pr-212
  - cleanup
  - typescript
dependencies: []
---

# PR #212 — Remove dead `defaultFlags` prop

## Problem Statement

`VideoCommandBuilder.tsx:25` declares `defaultFlags?: Record<string, string>` on `VideoCommandBuilderProps`. Line 43 destructures it. No read site exists in the new file (verified via grep — only the two declaration sites match). `InternalTemplateSubSection.tsx:33` still passes it through. `manifest-data.ts` emits `defaultFlags: {}` for both active templates. The codegen `fetch-manifest.ts:132` still serialises `t.defaultFlags ?? {}`.

After the refactor, initial state and the emitted command both come from `pipelineFlags[].default` — `defaultFlags` is fully obsolete in the runtime path.

## Findings

- File: `src/components/video-templates/VideoCommandBuilder.tsx:25, 43` — declared and destructured, never used
- File: `src/components/video-templates/InternalTemplateSubSection.tsx:33` — pass-through
- File: `src/components/video-templates/a47-internal-templates-types.ts:47` — field on `DownloadableTemplate`
- File: `scripts/fetch-manifest.ts:132` — emits `defaultFlags: {}` to generated TS
- Both kieran-typescript-reviewer and code-simplicity-reviewer flagged this independently.

## Proposed Solutions

### Option A — Remove end-to-end (recommended)
Delete:
- `defaultFlags` from `VideoCommandBuilderProps` and the destructure
- The pass-through in `InternalTemplateSubSection.tsx:33`
- `defaultFlags` from `DownloadableTemplate` interface
- The codegen emit line in `fetch-manifest.ts:132`
- The `ManifestTemplate.defaultFlags` field in `fetch-manifest.ts:47`

Net ~6-line reduction. No behaviour change.

### Option B — Keep but mark deprecated
Lower-effort but leaves dead code. Worse for clarity.

## Recommended Action

Option A.

## Technical Details

- Affected files:
  - `src/components/video-templates/VideoCommandBuilder.tsx`
  - `src/components/video-templates/InternalTemplateSubSection.tsx`
  - `src/components/video-templates/a47-internal-templates-types.ts`
  - `scripts/fetch-manifest.ts`
- After removal, `manifest-data.ts` will regenerate without the `defaultFlags: {}` entries on next prebuild.

## Acceptance Criteria

- [ ] `grep -r "defaultFlags" src/ scripts/` returns no matches.
- [ ] `npx tsc --noEmit` passes.
- [ ] App builds with `npm run prebuild && npm run build` (or skip prebuild and verify manifest-data.ts regenerates clean).
- [ ] Internal templates UI continues to render and produce correct commands.

## Work Log

- 2026-04-28 — Filed during PR #212 review.

## Resources

- PR #212: https://github.com/andreteow/a47-newsroom-platform-andre/pull/212
