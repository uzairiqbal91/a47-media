---
status: pending
priority: p2
issue_id: "145"
tags: [code-review, security, ssrf]
dependencies: ["136"]
---

# Client-Controlled video_url Bypasses Ownership Check

## Problem Statement

The `/api/youtube/post-video` route accepts `video_url` directly from the client and passes it to `serviceClient.storage.from("videos").download()` (RLS bypass). A crafted `video_url` could reference another user's file in the `videos` bucket.

## Findings

- **Source**: Security Sentinel
- **File**: `src/app/api/youtube/post-video/route.ts`, lines 136-145
- **Evidence**: `let resolvedVideoUrl = video_url` — no validation that path belongs to `user.id`

## Proposed Solutions

### Option A: Always resolve from DB, ignore client video_url
- **Effort**: Small | **Risk**: Low

### Option B: Validate path prefix matches user.id
```typescript
const storagePath = extractSupabasePath(resolvedVideoUrl)
if (!storagePath.startsWith(`${user.id}/`)) return 403
```
- **Effort**: Small | **Risk**: Low

## Acceptance Criteria
- [ ] Cannot download another user's video via crafted video_url

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
