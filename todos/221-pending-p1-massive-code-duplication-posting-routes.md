---
status: pending
priority: p1
issue_id: "221"
tags: [code-review, architecture, duplication, pr-114]
dependencies: []
---

# Massive Code Duplication Across 6 Social Posting API Routes

## Problem Statement
All 6 new API routes (~1500 lines total) follow an identical structural pattern with copy-pasted logic. This means bug fixes must be applied to 7+ files independently. Given this codebase's history of merge regressions (PR #87), this duplication is high-risk.

## Findings
Duplicated across all routes:
- `getErrorMessage()` -- identical in 7+ files
- Auth + ownership check scaffolding in POST() handler
- Upsert `content_output_posts` with `status: 'uploading'`
- Token download from storage (`${userId}/${platform}/token.json`) + JSON parse
- Success: update to `completed` + insert notification
- Failure: update to `failed` + insert notification + OAuth expiry detection
- `getAccessToken()` duplicated in both Facebook routes
- `guessImageMime()` + `uploadImageToLinkedIn()` duplicated in both LinkedIn routes

## Proposed Solutions

### Option A: Extract Shared `post-helpers.ts` (Recommended)
Create `src/lib/social/post-helpers.ts` with:
- `getErrorMessage()`
- `downloadPlatformToken(serviceClient, userId, platform)`
- `markPostUploading(serviceClient, params)`
- `markPostCompleted(serviceClient, params)`
- `markPostFailed(serviceClient, params)` (includes OAuth expiry check + notification)
Each route shrinks to ~60-80 lines (platform-specific API logic only).

Extract platform-specific shared code:
- `src/lib/social/facebook-utils.ts` for `getAccessToken()`
- `src/lib/social/linkedin-utils.ts` for `uploadImageToLinkedIn()`, `guessImageMime()`

- **Pros**: ~600 LOC saved, fix-once semantics, consistent error handling
- **Cons**: Medium refactor effort
- **Effort**: Medium
- **Risk**: Low

## Acceptance Criteria
- [ ] Shared post-helpers.ts created with common functions
- [ ] Each route uses shared helpers instead of copy-pasted logic
- [ ] Facebook-specific utils extracted
- [ ] LinkedIn-specific utils extracted
- [ ] No behavioral changes to posting flow

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 architecture + simplicity review | |
