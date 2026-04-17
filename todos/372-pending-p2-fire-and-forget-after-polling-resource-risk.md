---
name: /api/social/post after() polling holds a fluid function slot for up to 120s per post
description: Each post ties up a server function for 100s of polling even though the webhook is the intended completion signal; at scale this hurts throughput
type: performance
status: pending
priority: p2
issue_id: 372
tags: [code-review, pr-196, performance, social-posting]
dependencies: []
---

# `/api/social/post` after() polling holds a fluid function slot for up to 120s per post

## Problem Statement

`src/app/api/social/post/route.ts:130-222` uses Next.js `after()` to poll Post for Me in the background. The poll runs `MAX_POLLS=20` iterations at `POLL_INTERVAL=5s` = 100s, plus a `maxDuration=120`. Webhooks are already the primary completion path (a separate handler at `/api/social/webhook` updates the same row). When webhooks are delivered promptly, the poll is pure duplicate work; when they arrive late, the poll serves a useful role for text posts.

The issue is cost and headroom:
- Each post holds a function instance for ~100s even though the LLM/work is done. On Vercel fluid compute this is cheap per-instance, but it still ties up concurrency. A burst of 50 posts = 50 long-running instances for ~100s each.
- The poll also calls `getPost(post.id)` every 5s; that's 20 paid Post for Me API calls per post. Over time these dominate cost.
- `handlePostUpdate` in the webhook and the poll both write to the same row without coordination — both paths call `markPostCompleted`, which could lead to duplicate notifications if both fire.

The frontend also polls (`src/components/library/PublishModal.tsx` + `UnifiedPostModal.tsx`), so three loops are racing: server poll, client poll, webhook push.

## Findings

- `src/app/api/social/post/route.ts:163-200` — 20×5s polling loop.
- `src/app/api/social/webhook/route.ts:57-70` — handles the same events the poll is looking for.
- `src/components/library/UnifiedPostModal.tsx:109-145` — client polls every 5s until `completed` or `failed`.
- `src/components/library/PublishModal.tsx:152-170` — auto-polls while any row is `uploading`.

## Proposed Solutions

**Option 1 — Drop the server-side poll; rely on webhook + cleanup cron (recommended).**
`after()` does just enough: submit to Post for Me, stamp `external_id`, return. Webhook handles status. For the rare webhook-miss case, add a periodic `cleanupStalePosts` sweep (already exists at `src/lib/social/cleanup-stale-posts.ts`) that runs every N minutes and fetches status for stuck rows. Pros: minimum CPU, minimum Post for Me calls. Cons: time-to-complete slightly slower when webhooks lag.
Effort: S. Risk: low.

**Option 2 — Exponential backoff poll with earlier exit.**
Start at 1s, back off to 10s, cap at 60s total. Exit on first DB status change driven by webhook.
Effort: S. Risk: low.

**Option 3 — Deduplicate notifications.**
Whichever path runs first should win; mark a `notified_at` to prevent both from firing user notifications.
Effort: S. Risk: low.

## Recommended Action

Option 1 + Option 3.

## Technical Details

- **Affected files**:
  - `src/app/api/social/post/route.ts`
  - `src/app/api/social/webhook/route.ts`
  - `src/lib/social/cleanup-stale-posts.ts`
- **Cost**: ~20 Post for Me `GET` calls per post eliminated.

## Acceptance Criteria

- [ ] No server-side poll loop, or loop exits at first status change.
- [ ] User receives exactly one "posted" / "failed" notification per post.
- [ ] Cleanup cron confirmed running on an interval (document the schedule).

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
