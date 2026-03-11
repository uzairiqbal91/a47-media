---
status: complete
priority: p1
issue_id: "155"
tags: [code-review, performance, security, api]
dependencies: []
---

# Video Buffer OOM Risk — No Size Guard Before arrayBuffer()

## Problem Statement
In `src/app/api/ai-videos/[id]/route.ts` line 111, `arrayBuffer()` loads the entire video file into the Node.js process heap before uploading to Supabase. The comment says "8-22 MB for 5s 720p" but Seedance supports 10s and Wan supports up to 15s at 1920x1080, producing 50-100MB files. On Vercel serverless (256MB Hobby, 1GB Pro), this risks OOM crashes.

## Findings
- **Source**: Performance Oracle, Architecture Strategist, Learnings Researcher
- **Evidence**: `const videoBuffer = await videoResponse.arrayBuffer()` with no size check
- **Known Pattern**: docs/solutions/code-review/pr96-multi-category-security-and-quality-review.md recommends streaming downloads with size caps

## Proposed Solutions

### Option A: Add Content-Length guard (Recommended — quick fix)
Check `Content-Length` header before buffering. Reject videos over 100MB.
```typescript
const contentLength = parseInt(videoResponse.headers.get('content-length') ?? '0', 10)
const MAX_VIDEO_BYTES = 100 * 1024 * 1024
if (contentLength > MAX_VIDEO_BYTES) {
  // Mark as failed
}
```
- **Pros**: 5-minute fix, prevents OOM
- **Cons**: Does not reduce memory for legitimate large files
- **Effort**: Small
- **Risk**: Low

### Option B: Stream upload via Supabase REST API
Pipe the fetch response body directly to Supabase storage without buffering.
- **Pros**: Zero memory overhead regardless of file size
- **Cons**: More complex, requires using Supabase REST API directly
- **Effort**: Medium
- **Risk**: Low

## Technical Details
- **Affected files**: `src/app/api/ai-videos/[id]/route.ts`

## Acceptance Criteria
- [ ] Videos over 100MB are rejected gracefully (not OOM crash)
- [ ] Error message stored in DB when size limit exceeded

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #100 code review | - |

## Resources
- PR #100: feat: AI Video Generator page
