---
status: pending
priority: p1
issue_id: "189"
tags: [code-review, architecture, ai-videos, pr-105]
dependencies: []
---

# Submit-All-Then-Insert Pattern Creates Orphaned External Tasks

## Problem Statement

The POST handler submits ALL N Seedance API calls first (lines 137-148), then inserts N DB rows (lines 153-184). This creates multiple issues:

1. **Orphaned tasks**: If the function crashes between submit and insert, external tasks run on BytePlus with no DB record — burning credits invisibly.
2. **Rate limit TOCTOU race**: Concurrent requests both pass the rate limit check before either inserts rows, allowing users to exceed the 10/hr limit.
3. **Partial API failure**: If task 3 of 4 fails, tasks 1-2 are discarded with no DB rows despite running on BytePlus.
4. **Two-step insert+update is unnecessary**: Each row is inserted as `pending` then immediately updated to `processing` with `external_task_id` — this doubles DB operations (2N instead of N).

## Findings

- **File**: `src/app/api/ai-videos/route.ts`, lines 134-184
- All agents flagged this pattern as problematic (security, architecture, performance, typescript, simplicity)
- The `external_task_id` is known before insert (collected in prior loop) but stored in a separate UPDATE
- Past solution `video-generator-code-review-p1-p2-fixes.md` warns about stale job handling

## Proposed Solutions

### Option A: Insert-first, submit-second (Recommended)
Insert rows as `pending` first (reserves rate limit slots atomically), then submit to provider, updating to `processing` on success or `failed` on API error.

```typescript
const rowIds: string[] = []

// Phase 1: Insert N pending rows (reserves slots, atomic with rate limit)
for (let i = 0; i < quantity; i++) {
  const { data: row } = await serviceClient.from('ai_video_generations')
    .insert({ publisher_id: user.id, prompt: prompt.trim(), model, options: safeOptions, status: 'pending' })
    .select().single()
  if (row) rowIds.push(row.id)
}

// Phase 2: Submit to provider, update each row
for (let i = 0; i < rowIds.length; i++) {
  try {
    const taskId = await submitSeedanceJob(prompt.trim(), seedanceOpts, negativePromptStr)
    await serviceClient.from('ai_video_generations')
      .update({ status: 'processing', external_task_id: taskId })
      .eq('id', rowIds[i])
  } catch {
    await serviceClient.from('ai_video_generations')
      .update({ status: 'failed', error_message: 'Provider submission failed' })
      .eq('id', rowIds[i])
  }
}

return NextResponse.json({ ids: rowIds, status: 'processing' }, { status: 202 })
```

- **Pros**: Every external task has a DB record, rate limit race eliminated, partial failure handled gracefully
- **Effort**: Medium (restructure the loop logic)
- **Risk**: Low

## Recommended Action
Option A — restructure to insert-first pattern.

## Technical Details
- **Affected files**: `src/app/api/ai-videos/route.ts`

## Acceptance Criteria
- [ ] DB rows created BEFORE external API calls
- [ ] Each API failure marks its corresponding row as `failed`
- [ ] Rate limit counts include pending rows from concurrent requests
- [ ] No orphaned external tasks possible
- [ ] Single insert per row (no separate update for external_task_id)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | All 5 review agents flagged this independently |

## Resources
- PR #105: https://github.com/andreteow/a47-newsroom-platform-andre/pull/105
