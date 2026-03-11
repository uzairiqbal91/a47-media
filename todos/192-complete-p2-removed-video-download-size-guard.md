---
status: pending
priority: p2
issue_id: "192"
tags: [code-review, performance, ai-videos, pr-105]
dependencies: []
---

# Removed Video Download Size Guard (100MB OOM Protection)

## Problem Statement

The previous code checked `Content-Length` and rejected videos over 100MB to prevent Vercel serverless OOM. This guard was removed in the PR. With new 1080p resolution and up to 12s duration, video sizes will increase. The `arrayBuffer()` call loads the entire file into memory.

## Findings

- **File**: `src/app/api/ai-videos/[id]/route.ts`, around line 118
- Flagged by: code-simplicity-reviewer (P1)
- Past solution `video-generator-code-review-p1-p2-fixes.md` explicitly documents buffer optimization

## Proposed Solutions

Restore the Content-Length check before `arrayBuffer()`:
```typescript
const contentLength = Number(videoResponse.headers.get('content-length') ?? 0)
if (contentLength > 100 * 1024 * 1024) {
  await serviceClient.from('ai_video_generations')
    .update({ status: 'failed', error_message: 'Video file too large' })
    .eq('id', row.id)
  return NextResponse.json({ ...row, status: 'failed' })
}
```

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Videos over 100MB rejected before loading into memory
- [ ] Row marked as failed with descriptive error message

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | Known Pattern from past solution |
