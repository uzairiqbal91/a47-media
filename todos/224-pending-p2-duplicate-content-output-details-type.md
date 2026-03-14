---
status: pending
priority: p2
issue_id: "224"
tags: [code-review, typescript, type-safety, pr-114]
dependencies: []
---

# Duplicate ContentOutputDetails Type Across 3 Files

## Problem Statement
`ContentOutputDetails` is defined in 3 locations with different shapes:
1. `src/lib/social/posting-registry.ts:19` -- has `video_status`, `carousel_copy` (typed)
2. `src/lib/social/verify-ownership.ts:3` -- has `id`, `run_id`, `audio_file`
3. `src/components/library/PublishModal.tsx:41` -- has `content: any`, `carousel_structure: any`

When the DB schema changes, only one gets updated. Type collision risk if both imported in same file.

## Proposed Solutions
Extract a single canonical type to `src/types/content-output.ts`. Each consumer uses `Pick<>` for its subset.

## Acceptance Criteria
- [ ] Single `ContentOutputDetails` type in shared location
- [ ] All 3 files import from shared type
- [ ] No `as any` casts needed for type compatibility

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 TypeScript + architecture review | |
