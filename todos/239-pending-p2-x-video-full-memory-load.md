---
status: pending
priority: p2
issue_id: "239"
tags: [code-review, performance, social-posting, pr-116]
dependencies: []
---

# X video upload loads entire file into memory

## Problem Statement

`src/app/api/x/post-video/route.ts` (line 297) does `Buffer.from(await videoData.arrayBuffer())`, loading the entire video (8-100MB) into a single Buffer before chunked upload. Peak memory is ~2x file size (Blob + Buffer copy). On Vercel's 1024MB limit, a 100MB video risks OOM.

## Proposed Solutions

### Option A: Use Blob.slice() for chunks (Recommended)
```typescript
const videoBlob = videoData as Blob
const file_size = videoBlob.size
// In chunk loop:
const chunk = videoBlob.slice(start, end)
const chunkBuffer = Buffer.from(await chunk.arrayBuffer())
```
- **Effort**: Small (30 min)
- Reduces peak memory from O(fileSize) to O(chunkSize) = 1MB

## Acceptance Criteria
- [ ] Video not loaded entirely into memory
- [ ] Chunked upload still works correctly

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |
