---
status: complete
priority: p2
issue_id: "086"
tags: [code-review, quality, cleanup, video-worker]
dependencies: []
---

# Dead Code: Old B-Roll Functions After Clip Acquirer Migration

## Problem Statement
After migrating to the clip-acquirer system, several old B-roll generation functions remain in `scene-processor.ts` and related files. These are no longer called but add cognitive overhead and ~50 LOC of dead weight.

## Findings
- **Sources**: Architecture Strategist, Code Simplicity Reviewer
- `collectBrollPaths()` — was the old image-gathering helper, no longer called
- `generateBrollAI()` references (if still present) — replaced by `acquireSceneClips()`
- `BrollImage` type — if only used by old path, now dead
- Old T2I-only Ken Burns concat logic replaced by acquirer's internal fallback

## Proposed Solutions

### Option A: Remove all dead code (Recommended)
Search for unreferenced functions/types in scene-processor.ts and remove them.
- **Effort**: Small
- **Risk**: Low — verify no callers before removing

## Acceptance Criteria
- [ ] No unreferenced B-roll functions remain in scene-processor.ts
- [ ] No unused type imports
- [ ] Build still passes after removal

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
