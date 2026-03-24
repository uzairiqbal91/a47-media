---
status: pending
priority: p2
issue_id: 251
tags: [code-review, performance, security, x-twitter]
dependencies: []
---

# No File Size Guard Before X Video Download

## Problem Statement

The X post-video route downloads the entire video blob into memory before chunked upload. There is no size check before download — an oversized video (100MB+) could exhaust the Vercel function's memory budget.

## Findings

- **Performance reviewer**: P1 — memory exhaustion risk from single oversized video
- File: `src/app/api/x/post-video/route.ts`

## Proposed Solutions

### Option A: Add file size validation (recommended)
Check video size before download. Reject videos over 150MB (X's practical limit).
```typescript
if (file_size > 150 * 1024 * 1024) {
  throw new Error("Video exceeds maximum upload size for X (150MB)")
}
```
- **Effort**: Trivial
- **Risk**: None

### Option B: Also use Uint8Array instead of Buffer for chunks
Eliminates one memory copy per chunk iteration.
- **Effort**: Small
- **Risk**: None

## Acceptance Criteria

- [ ] Videos exceeding size limit are rejected before download
- [ ] Error message is user-friendly

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #117 code review | Serverless functions have memory limits; gate large downloads |
