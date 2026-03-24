---
title: AI Video Generation Queue System
date: 2026-03-16
type: brainstorm
status: decided
tags: [queue, concurrency, byteplus, hackathon-prep, rate-limiting, serverless]
modules: [ai-video-generation, api-routes]
---

# AI Video Generation Queue System

## What We're Building

A server-side queue that gates video submissions to BytePlus based on their global concurrent task limit. Instead of submitting all jobs immediately (and getting 429s when the limit is hit), we buffer pending jobs in the database and drip-feed them to BytePlus as slots open up.

## Why We Need This

BytePlus **rejects** (429) when the concurrent task limit is exceeded — they do NOT queue. At the March 28 hackathon (600 users), peak demand will far exceed whatever concurrent limit BytePlus gives us (currently 10, requesting 100-200). Without a queue, users hitting the limit see errors. With a queue, they see "Pending" and their job runs when a slot opens.

## Why This Approach

### Postgres Queue (chosen) over external services

We already have `ai_video_generations` with `status='pending'` rows. The table IS the queue. No new infrastructure, no new dependencies, no new costs. The cron pattern already exists (`vercel.json` has a cron for automation). `submitSeedanceJob()` is cleanly factored out. We're 90% there.

**Rejected alternatives:**
- **Upstash QStash**: New dependency, learning curve, $10/mo — overkill for what's essentially a DB query + API call
- **BullMQ + Redis**: Heavy, needs Redis server, complex for a hackathon feature
- **Inngest/Trigger.dev**: New platform, vendor lock-in, learning curve before March 28

## Key Decisions

### 1. Instant 202 + Reuse 'Pending' Status
POST returns 202 immediately. Rows stay as `pending` in the DB. The UI already shows "Pending" — no frontend changes needed. Users don't know (or care) whether their job is waiting for BytePlus or waiting in our queue.

### 2. Fast Path + Queue Fallback
POST checks the global concurrent count. If under the limit, submit immediately (zero added latency for most users). Only queue when slots are full. This means during low-traffic periods (most of the hackathon), the experience is identical to today.

### 3. Completion-Triggered Drain + Cron Safety Net
When a video completes or fails (via webhook or poll), call `drainPendingJobs()` to immediately check for queued jobs and submit them. This gives near-instant drain with no polling delay. A Vercel cron (every 60s) acts as a safety net in case a webhook/drain call gets lost.

### 4. FIFO Ordering
Oldest pending row gets submitted first. Simple, fair, predictable. No priority system — at a hackathon, fairness matters more than priority.

### 5. Global Concurrent Limit via Env Var
`MAX_GLOBAL_CONCURRENT_JOBS` — set to match BytePlus's limit exactly. Change in Vercel dashboard, no code change. Default to 10 (current limit). After BytePlus meeting, update to whatever they give us.

### 6. Leave Pending on 429 (No Immediate Retry)
If `submitSeedanceJob` gets a 429 despite our count check (TOCTOU race), leave the row as `pending`. The next drain cycle picks it up. Simple, self-healing. The existing 3x retry with backoff in `submitSeedanceJob` still runs — but if the retry budget is exhausted on 429, the row stays pending instead of being marked failed.

## What Changes (Minimal)

### POST Route (`src/app/api/ai-videos/route.ts`)
- Add global concurrent count check after per-user checks
- If under limit: submit immediately (existing fast path, no change)
- If at/over limit: skip Phase 3 (submission), leave rows as `pending`, return 202

### New: `drainPendingJobs()` Function
- Query: `SELECT * FROM ai_video_generations WHERE status = 'pending' ORDER BY created_at ASC LIMIT N`
- N = `MAX_GLOBAL_CONCURRENT_JOBS - current_processing_count`
- For each: call `submitSeedanceJob()`, update to `processing`
- On 429: leave as `pending` (next drain will retry)
- On other error: mark `failed`, refund credits

### Webhook + Poll Routes
- After any terminal status update (`completed`, `failed`, `cancelled`), call `drainPendingJobs()`
- This is 1-2 lines added to each handler

### New: Cron Route (`src/app/api/cron/ai-video-queue/route.ts`)
- Runs every 60s via Vercel cron
- Auth: `Bearer ${CRON_SECRET}` (same pattern as automation cron)
- Calls `drainPendingJobs()`
- Safety net only — completion-triggered drain handles 95%+ of cases

### `vercel.json`
- Add: `{ "path": "/api/cron/ai-video-queue", "schedule": "* * * * *" }`

### New Env Var
- `MAX_GLOBAL_CONCURRENT_JOBS` (default 10)

## What Does NOT Change

- Client-side polling (already handles `pending` status)
- Webhook handler logic (just add drain call at end)
- Credit billing (upfront deduct stays the same)
- Per-user concurrency limit (still checked at POST time)
- Per-user hourly rate limit (still checked at POST time)
- `ai_video_generations` table schema (no new columns)
- Stale job cleanup (already handles stuck `pending` rows after 30 min)

## Edge Cases

### TOCTOU Race on Global Count
Two concurrent POST requests both check global count = 99 (limit 100), both submit. Result: 101 concurrent. BytePlus gets one 429. Acceptable — the extra job stays pending and drains on next cycle. No data loss, no user-facing error.

### Cron Overlaps
Two cron invocations run simultaneously. Both query pending rows and try to submit. The `submitSeedanceJob` call is idempotent per row (each row gets its own task ID). Worst case: momentary over-submission, same as TOCTOU. Could add a CAS guard (`UPDATE ... SET status='processing' WHERE status='pending'`) to prevent double-submission of the same row.

### Stale Pending Rows
Existing `cleanupStaleJobs()` already auto-fails rows stuck in `pending` for >30 min and refunds credits. This covers the case where the queue is so backed up that jobs time out before they even get submitted.

### Webhook Drain During Heavy Load
If 100 videos complete in quick succession (e.g., after a burst), each triggers `drainPendingJobs()`. This is fine — each drain call checks the current count and submits only what fits. No thundering herd because the global count check gates it.

## Resolved Questions

- **Queue or reject?** BytePlus rejects (429). Confirmed — this is why we need the queue.
- **Shared org?** Ken and Andre on same BytePlus org. Bucket is shared, concurrent limit is shared.
- **RPM concern?** 600 RPM is not a bottleneck (realistic peak ~50-100 submissions/min).

## Effort Estimate

~2-3 hours implementation + testing. Most of the code paths already exist.
