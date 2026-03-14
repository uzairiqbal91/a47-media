---
status: complete
priority: p2
issue_id: "230"
tags: [code-review, ai-videos, bug, pr-111]
dependencies: []
---

# DELETE Handler Does Not Soft-Cancel `downloading` Status

## Problem Statement

`src/app/api/ai-videos/[id]/route.ts` line 225 soft-cancels rows in `['pending', 'processing']` but not `'downloading'`. If a user cancels a video currently being downloaded by the webhook/poll handler, the DELETE falls through to a hard delete, potentially creating an orphaned storage file (handler finishes upload after row is deleted).

## Findings

```typescript
// Line 225 — missing 'downloading'
if (['pending', 'processing'].includes(row.status)) {
  await serviceClient
    .from('ai_video_generations')
    .update({ status: 'cancelled' })
    .eq('id', row.id)
```

The completion handler (webhook or poll) would then try to update a deleted row — the update silently matches 0 rows, but the uploaded file remains in storage with no DB reference.

## Proposed Solutions

### Option A: Add `downloading` to soft-cancel check

```typescript
if (['pending', 'processing', 'downloading'].includes(row.status)) {
```

The completion handler's CAS guard will fail (row is now `cancelled`, not `downloading`), so it will bail cleanly.

- **Effort**: Small (1 line)
- **Risk**: Low

## Acceptance Criteria

- [ ] DELETE soft-cancels `downloading` rows instead of hard-deleting them
- [ ] No orphaned storage files from cancel-during-download race

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-13 | Created from PR #111 code review | New intermediate status needs to be added to all status-dependent branches |
