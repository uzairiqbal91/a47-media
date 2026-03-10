---
status: pending
priority: p2
issue_id: "141"
tags: [code-review, security, validation]
dependencies: []
---

# No Server-Side Validation on privacy, tags, description, or title Length

## Problem Statement

The `/api/youtube/post-video` route accepts `privacy`, `tags`, `description`, and `title` without validation. `privacy` should be allowlisted to `["private", "unlisted", "public"]`. `title` has no length cap (YouTube limit is 100 chars). A multi-megabyte title would be stored in both YouTube and the notifications table.

## Findings

- **Source**: Security Sentinel
- **File**: `src/app/api/youtube/post-video/route.ts`

## Proposed Solutions

### Option A: Add allowlist + length checks
```typescript
const VALID_PRIVACY = ["private", "unlisted", "public"]
if (privacy && !VALID_PRIVACY.includes(privacy)) return error
if (title.length > 100) return error
if (description && description.length > 5000) return error
```
- **Effort**: Small | **Risk**: Low

## Acceptance Criteria
- [ ] Invalid privacy values rejected with 400
- [ ] Title over 100 chars rejected
- [ ] Description over 5000 chars rejected

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
