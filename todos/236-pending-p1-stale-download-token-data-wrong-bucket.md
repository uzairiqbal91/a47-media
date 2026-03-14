---
status: pending
priority: p1
issue_id: "236"
tags: [code-review, security, social-posting, pr-116]
dependencies: []
---

# Stale `downloadTokenData()` references old `videos` bucket

## Problem Statement

`src/lib/social/post-helpers.ts` exports a `downloadTokenData()` function (lines 33-44) that hardcodes `.from("videos")`. PR #116 migrated all OAuth tokens to the `oauth_tokens` bucket, but this function was not updated. Any future caller will silently read from the wrong bucket, causing token-not-found errors or, worse, reading an unrelated file as a token.

## Findings

- **All 5 review agents** flagged this as high/critical
- The function is currently dead code (no imports found)
- But it is exported and its name implies it is the canonical way to download tokens
- Known Pattern: `docs/solutions/code-review/social-posting-pr114-code-review-fixes.md` documents this function was created in PR #114 as a shared utility

## Proposed Solutions

### Option A: Delete the function (Recommended)
- **Pros**: Eliminates dead code and latent bug; all routes already inline token downloads
- **Cons**: If someone later wants a shared helper, they'll need to create one
- **Effort**: Small (5 min)
- **Risk**: None -- no callers exist

### Option B: Fix bucket reference and refactor routes to use it
- **Pros**: DRY -- reduces inline token download duplication across 27 routes
- **Cons**: Larger scope change for this PR
- **Effort**: Medium (1-2 hours)
- **Risk**: Low

## Recommended Action
Option A -- delete the function. It is dead code with a latent bug.

## Technical Details
- **Affected file**: `src/lib/social/post-helpers.ts` lines 33-44
- **Bug**: Line 39 reads `.from("videos")` instead of `.from(OAUTH_TOKENS_BUCKET)`

## Acceptance Criteria
- [ ] `downloadTokenData` is deleted from `post-helpers.ts` OR updated to use `OAUTH_TOKENS_BUCKET`
- [ ] No remaining references to `from("videos")` for token storage in any social route

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | All 5 agents flagged this independently |

## Resources
- PR #116: LinkedIn + Twitter posting fixes
- `docs/solutions/code-review/social-posting-pr114-code-review-fixes.md`
