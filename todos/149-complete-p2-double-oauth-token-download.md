---
status: complete
priority: p2
issue_id: "149"
tags: [code-review, performance, pr-98]
dependencies: []
---

# Double OAuth Token Download Per YouTube Upload

## Problem Statement

`getAuthenticatedYoutubeClient()` is called twice per upload request: once at line 214 for the pre-check, and again at line 73 inside `uploadToYoutube()` (which runs in `after()`). Each call downloads `token.json` from Supabase Storage, creating redundant network round-trips.

## Findings

**Source**: Performance oracle (PR #98 review)

**File**: `src/app/api/youtube/post-video/route.ts`
- Line 214: Pre-check call to `getAuthenticatedYoutubeClient()`
- Line 73: Upload call to `getAuthenticatedYoutubeClient()` inside `uploadToYoutube()`

Each call: Supabase Storage download (~50-200ms) + JSON parse + OAuth client creation + token-refresh listener registration.

## Proposed Solutions

### Option A: Pass oauth2Client from pre-check into uploadToYoutube (Recommended)
- **Pros**: Eliminates redundant download, simple closure capture
- **Cons**: Minor TOCTOU concern (token could expire between pre-check and upload start, but `on("tokens")` handles refresh)
- **Effort**: Small (15 min)
- **Risk**: Low

### Option B: Cache token in request-scoped variable
- **Pros**: More explicit
- **Cons**: More code
- **Effort**: Small (20 min)
- **Risk**: Low

## Acceptance Criteria

- [ ] Only one Supabase Storage download of token.json per upload request
- [ ] Token refresh still works correctly during upload

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created during PR #98 review | |
