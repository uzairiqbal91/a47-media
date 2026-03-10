---
status: pending
priority: p2
issue_id: "138"
tags: [code-review, architecture, duplication]
dependencies: []
---

# YouTube Pre-Check Duplicates OAuth Setup from uploadToYoutube

## Problem Statement

The new pre-check block downloads `token.json`, creates an OAuth client, and calls `channels.list` — all of which is repeated identically inside `uploadToYoutube()`. This means two token downloads per upload request and a TOCTOU race (pre-check succeeds but token could expire before `after()` runs).

## Findings

- **Source**: TypeScript Reviewer, Code Simplicity Reviewer
- **File**: `src/app/api/youtube/post-video/route.ts`, lines 49-90 (pre-check) vs lines 34-45 (uploadToYoutube)
- **Evidence**: Both download `${userId}/youtube/token.json`, call `createOAuthClient()`, call `oauth2Client.setCredentials(tokens)`

## Proposed Solutions

### Option A: Extract shared helper `getAuthenticatedYoutubeClient(userId)`
Both the pre-check and upload use the same helper. Pre-check adds channel validation on top.
- **Effort**: Small | **Risk**: Low

### Option B: Move channel check into uploadToYoutube as first step
Eliminate the pre-check entirely. Write "no channel" error to `youtube_upload_error` column.
- **Pros**: Single token download, no TOCTOU race
- **Cons**: Error only visible after polling (not instant response)
- **Effort**: Small | **Risk**: Low

## Acceptance Criteria
- [ ] Token download happens once per upload request, not twice
- [ ] Channel check still happens before upload attempt

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
