---
status: complete
priority: p1
issue_id: "221"
tags: [code-review, ai-videos, webhook, performance, security]
dependencies: []
---

# Webhook Missing 100MB Video Size Guard

## Problem Statement

The webhook at `src/app/api/webhook/byteplus-video/route.ts` line 125 calls `videoResponse.arrayBuffer()` without checking `Content-Length` first. The polling route at `src/app/api/ai-videos/[id]/route.ts` has a 100MB size guard (lines 124-132) that the webhook lacks. At 600 concurrent users, an oversized video response could OOM the Vercel serverless function.

**Why it matters**: Without a size guard, a single oversized response crashes the function and blocks all other webhook processing.

## Findings

- **Source**: 4 review agents (security, performance, architecture, simplicity)
- **Location**: `src/app/api/webhook/byteplus-video/route.ts` line 125
- **Learnings-researcher**: `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` documents this as a known pattern -- "Buffer memory" section

## Proposed Solutions

### Option A: Port size guard from poll route (Recommended)
Add before `arrayBuffer()`:
```typescript
const contentLength = Number(videoResponse.headers.get('content-length') ?? 0)
if (contentLength > 100 * 1024 * 1024) {
  await serviceClient.from('ai_video_generations')
    .update({ status: 'failed', error_message: 'Video too large' })
    .eq('id', row.id)
  return NextResponse.json({ received: true })
}
```

- **Pros**: One-line fix, mirrors existing pattern
- **Cons**: `Content-Length` header may be missing (but most CDNs include it)
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria

- [ ] Videos over 100MB are rejected before buffering into memory
- [ ] Row is marked as `failed` with descriptive error message
- [ ] Credit refund is called (ties into todo #219)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #109 code review | Existing pattern in [id]/route.ts |

## Resources

- PR #109: https://github.com/kenooimh/a47-newsroom-platform-andre/pull/109
- Fix reference: `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`
