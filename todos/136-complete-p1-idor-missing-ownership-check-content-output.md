---
status: pending
priority: p1
issue_id: "136"
tags: [code-review, security, idor]
dependencies: []
---

# IDOR: Missing Ownership Check on content_output_id in YouTube Upload

## Problem Statement

The `/api/youtube/post-video` route authenticates the user but never verifies that the `content_output_id` belongs to them. The `serviceClient` (RLS bypass) queries `content_outputs` without filtering by `publisher_id`. An attacker with a valid session could trigger uploads/status updates on another user's content.

## Findings

- **Source**: Security Sentinel
- **File**: `src/app/api/youtube/post-video/route.ts`, lines 125-145
- **Evidence**: `serviceClient.from("content_outputs").select("video_url").eq("id", content_output_id).single()` — no `.eq("publisher_id", user.id)` or join through `runs`
- **Note**: This is a pre-existing vulnerability, not introduced by PR #97, but the PR's new pre-check code also lacks ownership validation.

## Proposed Solutions

### Option A: Add publisher_id filter via runs join
Query `content_outputs` through the `runs` table which has `publisher_id`.
- **Pros**: Correct ownership model
- **Cons**: Requires understanding the runs→content_outputs relationship
- **Effort**: Small
- **Risk**: Low

### Option B: Direct publisher_id check on content_outputs
If content_outputs has a direct `publisher_id` or can be traced, add `.eq()` filter.
- **Pros**: Simple
- **Cons**: May need schema check
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] POST to `/api/youtube/post-video` with another user's `content_output_id` returns 403/404
- [ ] Pre-check also validates ownership

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | Pre-existing issue amplified by new pre-check code |

## Resources
- PR #97
- Related: todo #073 (missing auth on content routes — marked complete)
