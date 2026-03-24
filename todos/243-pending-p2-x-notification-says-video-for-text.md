---
status: pending
priority: p2
issue_id: "243"
tags: [code-review, ux, social-posting, pr-116]
dependencies: []
---

# X notification says "video" even for text/image posts

## Problem Statement

`src/app/api/x/post-video/route.ts` lines 443-446 and 454 hardcode "Your video has been posted to X" and "Video failed to post to X" even for text thread and image tweet posts.

## Proposed Solution

Vary message based on `videoUrl`:
```typescript
const contentType = videoUrl ? "video" : imageMediaIds.length > 0 ? "image" : "post"
message: `Your ${contentType} has been posted to X.`
```

- **Effort**: Small (5 min)

## Acceptance Criteria
- [ ] Success/failure notifications reflect actual content type

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |
