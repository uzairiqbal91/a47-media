---
status: complete
priority: p2
issue_id: "229"
tags: [code-review, ai-videos, security, performance, pr-111]
dependencies: []
---

# Size Guard Bypassable When Content-Length Header Missing

## Problem Statement

Both `src/app/api/webhook/byteplus-video/route.ts` (line 146) and `src/app/api/ai-videos/[id]/route.ts` (line 129) check `Content-Length` header before calling `arrayBuffer()`. If the CDN uses chunked transfer encoding (no Content-Length), the value defaults to 0 and the guard passes, allowing arbitrarily large files to be loaded into serverless memory.

## Findings

```typescript
const contentLength = Number(videoResponse.headers.get('content-length') ?? 0)
if (contentLength > 100 * 1024 * 1024) { ... }
// If header missing: contentLength = 0, guard passes, then arrayBuffer() loads full file
```

Low probability (BytePlus CDN typically sends Content-Length), but consequence is OOM crash with no credit refund.

## Proposed Solutions

### Option A: Post-download byteLength check (pragmatic)

After `arrayBuffer()`, check `videoBuffer.byteLength` before uploading:
```typescript
const videoBuffer = await videoResponse.arrayBuffer()
if (videoBuffer.byteLength > 100 * 1024 * 1024) {
  // fail + refund
}
```
Does not prevent OOM but prevents uploading oversized files. Combined with pre-download Content-Length check, covers both cases.

- **Effort**: Small
- **Risk**: Low

### Option B: Streaming download with byte counter (thorough)

Read response body in chunks, abort if cumulative bytes exceed limit.

- **Effort**: Medium
- **Risk**: Low but adds complexity

## Acceptance Criteria

- [ ] Videos without Content-Length header are still size-checked before upload
- [ ] Applied to both webhook and poll routes

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-13 | Created from PR #111 code review | Content-Length can be absent with chunked transfer encoding |
