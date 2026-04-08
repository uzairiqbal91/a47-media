---
status: complete
priority: p2
issue_id: "363"
tags: [code-review, quality, pr-177]
dependencies: []
---

# Pagination offset uses videos.length including optimistic inserts

## Problem Statement
`AiVideoStudio.tsx` calls `fetch(/api/ai-videos?offset=${videos.length})` but `videos` includes optimistic rows from new submissions that don't exist in the DB yet. This could cause the offset to skip real videos when loading more.

The existing deduplication via `existingIds` Set partially mitigates this — duplicates are filtered, but videos could still be skipped.

## Proposed Solutions
### Option A: Track server-loaded count separately (Recommended)
Maintain a `serverVideoCount` state separate from `videos.length`. Increment only on successful API responses, not on optimistic inserts.
- **Effort**: Small (15 min)

### Option B: Accept and document
The edge case only occurs when a user submits a video AND loads more in quick succession. Dedup handles most cases.
- **Effort**: None

## Acceptance Criteria
- [ ] "Load more" offset based on server-confirmed video count, not optimistic state
