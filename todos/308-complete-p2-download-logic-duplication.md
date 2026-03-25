---
status: pending
priority: p2
issue_id: "308"
tags: [code-review, architecture, duplication, pr-122]
dependencies: []
---

# Download-as-blob logic duplicated across 3 locations

## Problem Statement

The fetch-as-blob download pattern is implemented identically in 3 places:
1. `src/components/ai-videos/utils.ts` — `downloadFile()` utility (correct, shared)
2. `src/components/ai-images/ImageCard.tsx` — inline anonymous function (duplicated)
3. `src/components/ai-images/ImageLightbox.tsx` — `handleDownload` function (duplicated)

The video components import from `utils.ts`, but both image components duplicate the logic inline. Bug fixes or behavior changes must be applied in 3 places.

## Findings

- **Architecture Strategist**: P1 finding — concrete risk of drift.
- **Simplicity Reviewer**: ~13 LOC duplicated per copy.
- **Performance Oracle**: Fetch-as-blob loads entire files into browser memory; video files can be 8-100MB. A same-origin optimization should be added to the shared utility.

## Proposed Solutions

Move `downloadFile()` to a shared location (e.g., `src/lib/utils/download.ts`) and import from all three consumers. Optionally add same-origin check to skip blob for same-origin URLs.

- **Effort**: Small
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/components/ai-videos/utils.ts` (move to shared)
- `src/components/ai-images/ImageCard.tsx` (replace inline with import)
- `src/components/ai-images/ImageLightbox.tsx` (replace inline with import)

## Acceptance Criteria
- [ ] Single `downloadFile()` utility imported by all consumers
- [ ] No inline fetch-as-blob duplication

## Work Log
- 2026-03-18: Created from PR #122 code review
