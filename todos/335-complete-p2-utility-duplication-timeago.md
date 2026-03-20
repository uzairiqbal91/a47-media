---
status: pending
priority: p2
issue_id: "335"
tags: [code-review, quality]
dependencies: []
---

# Duplicated `timeAgo` and `formatElapsed` Utilities

## Problem Statement

`timeAgo()` and `formatElapsed()` are copy-pasted identically in `VideoCard.tsx` (lines 8-25) and `VideoLightbox.tsx` (lines 22-39). A shared `utils.ts` already exists at `src/components/ai-videos/utils.ts`.

## Proposed Solutions

Move both functions to `src/components/ai-videos/utils.ts` and import from both files. ~20 LOC reduction.

## Technical Details

- **Files**: `src/components/ai-videos/VideoCard.tsx:8-25`, `src/components/ai-videos/VideoLightbox.tsx:22-39`, `src/components/ai-videos/utils.ts`

## Acceptance Criteria

- [ ] Functions defined once in utils.ts
- [ ] Both files import from utils.ts

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | |
