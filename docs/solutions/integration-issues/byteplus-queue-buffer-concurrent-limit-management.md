---
title: "BytePlus Video Generation Queue System — Handling Provider Concurrency Limits at Scale"
type: integration-issues
date: 2026-03-16
status: solved
severity: high
components:
  - src/lib/ai/drain-pending-jobs.ts
  - src/app/api/cron/ai-video-queue/route.ts
  - src/app/api/ai-videos/route.ts
  - src/app/api/webhook/byteplus-video/route.ts
  - src/app/api/ai-videos/[id]/route.ts
  - src/lib/ai/ai-video-models.ts
  - src/components/ai-videos/VideoRow.tsx
  - vercel.json
tags:
  - byteplus-api
  - concurrency-limits
  - rate-limiting
  - queue-management
  - provider-integration
  - hackathon-scale
  - postgres-queue
  - cas-guard
---

# BytePlus Video Generation Queue System

## Problem

BytePlus rejects requests with a 429 error when their concurrent video generation task limit is hit. They do not queue — every request over the limit fails immediately. At the March 28 hackathon (600 users), peak demand far exceeds the limit (currently 10, requesting 100-200). Without a queue, users see errors and must retry manually.

## Root Cause

BytePlus's API has a hard concurrent task limit. The original POST handler in `src/app/api/ai-videos/route.ts` submitted every video request immediately to BytePlus. When the limit was hit, BytePlus returned 429 and the submission failed with no recovery path — the user's job was lost and credits were refunded, requiring a full manual retry.

## Solution

A server-side queue was built on top of the existing `ai_video_generations` Postgres table. No new infrastructure (Redis, SQS, etc.) was introduced. Rows with `status='pending'` and no `external_task_id` constitute the queue. A drain function submits jobs into available BytePlus slots whenever a slot opens.

### Core drain function (`src/lib/ai/drain-pending-jobs.ts` — NEW)

- Counts global active jobs by querying for rows with `status IN ('processing', 'downloading')`
- Calculates available slots: `MAX_GLOBAL_CONCURRENT_JOBS - activeCount`
- Fetches the oldest pending rows with `status='pending' AND external_task_id IS NULL`, ordered by `created_at ASC` (FIFO)
- For each candidate: applies a compare-and-swap (CAS) guard — `UPDATE SET status='processing' WHERE status='pending'` — to prevent double-submission from concurrent drain calls
- Submits to BytePlus via `submitSeedanceJob()`
- On 429 from BytePlus: reverts the row to `pending` and stops draining (BytePlus is at capacity)
- On any other error: marks the row `failed` and refunds credits
- Returns `{ submitted, failed, skipped }`

### POST handler modification (`src/app/api/ai-videos/route.ts`)

- Added a global concurrent check after existing per-user checks, before credit deduction
- If at capacity (`globalActiveCount >= maxGlobalConcurrent`), rows stay `pending` with no `external_task_id` — they enter the queue
- If under capacity, rows are submitted to BytePlus immediately (existing fast path, unchanged)
- Both paths return HTTP 202 — client already handles `pending` status, no UI changes needed for core flow

### Completion-triggered drain (webhook + polling routes)

- `src/app/api/webhook/byteplus-video/route.ts`: `await drainPendingJobs()` after terminal states (succeeded, failed, expired)
- `src/app/api/ai-videos/[id]/route.ts`: `await drainPendingJobs()` after poll detects completion or failure
- When a slot opens, the next pending job is promoted and submitted without waiting for the cron

### Cron safety net (`src/app/api/cron/ai-video-queue/route.ts` — NEW)

- Runs every 60 seconds via Vercel cron (`vercel.json`)
- Catches any jobs missed by completion-triggered drains (e.g. webhook not delivered, server restarted)
- Authenticated with `Bearer ${CRON_SECRET}`, same pattern as existing automation cron

### Queue position indicator

- Polling GET returns `queue_position` when row is `pending` with no `external_task_id`
- Position = COUNT of pending rows with `created_at <= this row's created_at` (1-indexed FIFO rank)
- UI shows "Position N in queue" in `VideoRow.tsx` InProgressRow component

### Environment variable

- `MAX_GLOBAL_CONCURRENT_JOBS` (default 10) controls the global limit
- No new database tables or columns needed

## Key Design Decisions

**Postgres as the queue**: The existing `ai_video_generations` table already held every job. Rows with `status='pending'` and no `external_task_id` serve as the queue. Zero new dependencies.

**CAS guard prevents double-submission**: Concurrent drain calls (e.g. two webhooks arriving simultaneously) are safe because `UPDATE ... WHERE status='pending'` is atomic in Postgres — only one caller succeeds.

**429 handling stops the drain**: If BytePlus returns 429 during a drain cycle, the row reverts to `pending` and draining stops. No point trying more. The next drain cycle picks up.

**3-layer protection ensures no job is lost**:
1. Completion-triggered drain fires immediately when a slot opens
2. 60-second cron drain catches anything missed
3. Existing stale job cleanup (>30 min auto-fail with credit refund) handles orphaned jobs

**FIFO fairness**: `ORDER BY created_at ASC` ensures first-in-first-out processing.

## Real-World Validation — 600 Video Stress Test (Mar 19, 2026)

The queue system was validated at full hackathon scale:

- **546 videos submitted**, 533 completed, **0 failures**
- Peak concurrent: **49/50** slots used simultaneously
- Queue correctly buffered overflow as `pending`, drained FIFO as slots opened
- Ramp time: ~2 minutes from 2 → 50 concurrent
- Three drain triggers all working: completion-triggered (primary), cron (60s safety net), stale cleanup
- CAS guard prevented all double-submissions under 200 concurrent VUs
- 83.7% completed via webhook, 16.3% via poll safety net
- 13 stale jobs (BytePlus no response) — auto-cleanup will handle

Full results: `scripts/stress-test/TEST-RESULTS.md`

## Verification

Tested end-to-end with `MAX_GLOBAL_CONCURRENT_JOBS=1`:

1. First video ("mario racing") submitted — took the 1 slot, `processing` with `external_task_id` set
2. Second video ("formula 1 racing") submitted — limit hit, stayed `pending`, UI showed "Position 1 in queue"
3. First video completed (webhook) — `drainPendingJobs()` called, second video auto-promoted to `processing`
4. DB confirmed clean transitions, no double-submission, credits handled correctly

## Hackathon Load Analysis

With 600 users (max 2 concurrent per user) and 100 concurrent BytePlus slots:
- Max 1,200 jobs could queue simultaneously
- At ~60s per generation: ~100 completions/min = ~12 min worst case wait
- At 200 concurrent slots: ~6 min worst case
- Per-user limit of 2 ensures fair distribution across all users

## Prevention Strategies

### For Future External API Integrations
- Always check if the provider queues or rejects at capacity
- Implement server-side buffering for any rate-limited external API
- Use CAS guards for concurrent access to shared state
- Add monitoring for queue depth and drain latency

### Monitoring Recommendations
- Track queue depth by status (`pending`, `processing`, `downloading`)
- Alert if global concurrent > 90% of limit for 5+ minutes
- Alert on repeated 429 responses (>5 in 10 minutes)
- Monitor drain cycle duration and CAS collision rate
- Watch for stale jobs in `processing` beyond 20 minutes

### Scaling Considerations
- **Limit increase**: Just update `MAX_GLOBAL_CONCURRENT_JOBS` env var — no code changes
- **10x traffic**: Add index `ON ai_video_generations(status, created_at) WHERE status IN ('pending', 'processing')` for drain query performance
- **Backpressure**: If queue exceeds 100 pending, consider returning 503 with `Retry-After`

## Edge Cases Handled

| Case | Behavior |
|------|----------|
| TOCTOU race (two POSTs both see slots available) | Momentary over-limit; BytePlus 429s one; row stays `pending`, next drain picks up |
| Concurrent drain calls | CAS guard prevents double-submission of same row |
| Stale pending rows (>30 min) | Existing `cleanupStaleJobs()` auto-fails + refunds |
| 429 during drain | Revert to `pending`, stop draining, next cycle retries |
| No pending rows | Fast return after COUNT query (~1ms) |
| Webhook + poll race | CAS `processing→downloading` ensures only one handler claims |

## Related Documentation

- [Per-user concurrency & rate limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md)
- [BytePlus Seedance polling & SSRF fix](./byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md)
- [BytePlus webhook race condition & CAS idempotency](./byteplus-webhook-polling-race-condition-cas-idempotency.md)
- [BytePlus OmniHuman 429 timeout mismatch](./byteplus-omnihuman-429-client-timeout-mismatch.md)
- [Credit-based billing system](../architecture-issues/credit-based-billing-ai-video-generation.md)
- [P1/P2 security fixes (stale cleanup, RLS, maxDuration)](../security-issues/video-generator-code-review-p1-p2-fixes.md)
- [Queue system brainstorm](../../brainstorms/2026-03-16-ai-video-queue-system-brainstorm.md)
- [Hackathon load scaling brainstorm](../../brainstorms/2026-03-11-hackathon-load-scaling-brainstorm.md)
- [Global concurrency cap brainstorm](../../brainstorms/2026-03-12-global-concurrency-cap-brainstorm.md)
