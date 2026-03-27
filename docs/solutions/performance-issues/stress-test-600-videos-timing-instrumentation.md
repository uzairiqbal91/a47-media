---
title: "600-Video Stress Test Setup (Run #2) — Realistic Hackathon Load with Timing Breakdown"
category: performance-issues
tags: [k6, stress-test, byteplus, queue-system, timing-analysis, concurrent-jobs, supabase-rate-limits]
module: "scripts/stress-test/, src/app/api/stress-test-status/, src/lib/ai/drain-pending-jobs.ts, src/app/api/ai-videos/route.ts"
symptom: "Run #1 (200 VUs × 3 iter) didn't reflect real hackathon scenario (600 individual users × 1 video each). Lacked timing breakdown between queue wait and BytePlus generation time."
root_cause: "Unrealistic load distribution (same user generating 3 videos sequentially vs 600 unique users). Missing processing_started_at timestamp. Status endpoint reported only aggregate metrics. Global concurrent limit (50) undersized for 600 users."
date: "2026-03-25"
---

# 600-Video Stress Test Setup (Run #2) — Realistic Hackathon Load with Timing Breakdown

## Problem

Stress test Run #1 used 200 VUs × 3 iterations, generating 600 videos total. However, this was unrealistic for hackathon prep because it simulated 200 concurrent users each generating 3 videos sequentially — not 600 independent users each generating 1 video simultaneously. Additionally, the monitoring endpoint lacked timing breakdown to distinguish queue wait time from BytePlus generation time, making performance analysis incomplete.

## Root Cause

1. **Unrealistic concurrency model**: 200 VUs × 3 iterations ≠ 600 real users each generating 1 video. The sequential iteration model doesn't stress-test the queue system realistically.
2. **Missing timing signals**: `ai_video_generations` table lacked a `processing_started_at` column to mark when a job transitioned from queue to active processing.
3. **Undersized limits**: `MAX_GLOBAL_CONCURRENT_JOBS=50` and Supabase token refresh rate limit (600/5min) were too low for 600 concurrent users.

## Solution

### 1. Realistic 600-User Test Scenario

**File**: `scripts/stress-test/scenarios/video-generation.js`

```javascript
byteplus600: {
  executor: 'per-vu-iterations',
  vus: 600,
  iterations: 1,
  maxDuration: '90m',
}
```

Login jitter prevents auth rate limit spikes:

```javascript
sleep(Math.floor((__VU - 1) / 5) + Math.random())  // 5 logins per second + jitter
```

### 2. Database Timing Column

```sql
ALTER TABLE ai_video_generations ADD COLUMN processing_started_at timestamptz;
```

### 3. Queue Drain Timing Capture

**File**: `src/lib/ai/drain-pending-jobs.ts`

```typescript
.update({
  status: 'processing',
  account_index: accountIndex,
  processing_started_at: new Date().toISOString()  // Mark when job started
})
```

### 4. Direct Submit Timing Capture

**File**: `src/app/api/ai-videos/route.ts`

```typescript
.update({
  status: 'processing',
  external_task_id: taskId,
  account_index: accountIndex,
  processing_started_at: new Date().toISOString()  // For direct submits too
})
```

### 5. Enhanced Status Endpoint

**File**: `src/app/api/stress-test-status/route.ts`

`computeTiming()` now returns three separate metrics:

```typescript
return {
  count: completed.length,
  total: stats(durations),         // created_at → completed_at
  queue_wait: stats(queueWaits),   // created_at → processing_started_at
  generation: stats(genTimes),     // processing_started_at → completed_at
}
```

Each returns `avg_seconds`, `min_seconds`, `max_seconds`, `p50_seconds`, `p95_seconds`.

### 6. Seed Script Rate Limit Batching

**File**: `scripts/stress-test/seed-test-users.ts`

```typescript
const SIGNUP_BATCH_SIZE = 250  // Stay under Supabase 300/5min limit
const BATCH_PAUSE_MS = 5 * 60 * 1000 + 10_000  // 5 min + 10s buffer

if (batchCreated > 0 && batchCreated % SIGNUP_BATCH_SIZE === 0) {
  writeFileSync(outputPath, JSON.stringify(allUsers, null, 2))  // Save progress
  await new Promise(r => setTimeout(r, BATCH_PAUSE_MS))
}
```

### 7. Infrastructure Changes

- `MAX_GLOBAL_CONCURRENT_JOBS=100` on Vercel
- Supabase token refresh rate limit → 1000/5min
- Supabase signup rate limit → 300/5min (already set)

## Key Learnings

1. **`processing_started_at` enables timing breakdown** — without it, you can't tell if slowness is from queuing or from BytePlus generation.
2. **Supabase signup rate limit (300/5min)** requires batch pausing when seeding 600+ users.
3. **`.in()` query breaks with 599+ IDs** (URL too long) — use `queryInChunks()` batching at 50.
4. **`listUsers()` pagination breaks with 660+ users** — read from `test-users.json` instead.
5. **`updated_at` is unreliable for completion time** — use `completed_at` explicitly.
6. **Login jitter prevents burst auth failures** with many VUs.

## Verification

```bash
# Status endpoint returns timing breakdown
curl -s "https://www.a47media.com/api/stress-test-status?token=..." | jq ".videos.timing"
# Expected: { total: {...}, queue_wait: {...}, generation: {...} }
```

Verified locally: endpoint returns valid JSON with all new fields, `processing_started_at` column exists in Supabase.

## Related Documentation

- `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md` — Core queue system design
- `docs/solutions/integration-issues/byteplus-stress-testing-webhook-concurrency-and-completion-tracking.md` — Webhook tracking, `completed_via`
- `docs/solutions/performance-issues/byteplus-stress-test-gpu-scheduling-bottleneck.md` — GPU scheduling analysis
- `docs/solutions/performance-issues/cdn-immediate-serve-test-results.md` — CDN immediate serve (reduces slot hold time)
- `docs/solutions/database-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md` — `.in()` and `listUsers()` pagination fixes
- `docs/solutions/integration-issues/byteplus-key-rotation-multi-account-scaling.md` — Multi-account key rotation
- `docs/solutions/code-review/stress-test-pr131-p1-p2-fixes.md` — P1/P2 security fixes
- `scripts/stress-test/TEST-RESULTS.md` — Run #1 results
- `scripts/stress-test/STRESS-TEST-RUN-2.md` — Run #2 spec document

## Prevention: Pre-Test Checklist

```markdown
## 72 Hours Before
- [ ] Supabase rate limits bumped (signup, token refresh)
- [ ] DB schema validated (processing_started_at, completed_at columns exist)

## 30 Minutes Before
- [ ] Clean up old test users: cleanup-safe.ts
- [ ] Seed users: seed-test-users.ts --count N
- [ ] Verify test-users.json has correct count
- [ ] Verify Vercel env vars (MAX_GLOBAL_CONCURRENT_JOBS, ARK_API_KEYS)

## During Test
- [ ] Monitor: scripts/stress-test/monitor-queue.ts
- [ ] Status URL: /api/stress-test-status?token=...
- [ ] Watch for queue_wait vs generation timing split

## After Test
- [ ] Run verify-test-results.ts
- [ ] Run cleanup-safe.ts
- [ ] Update STRESS-TEST-RUN-2.md with results
```
