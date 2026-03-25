# Stress Test Run #2 — BytePlus 600 Videos (Realistic)

**Date**: 2026-03-25
**Status**: READY (smoke test passed, preparing full run)

---

## Test Objective

Simulate **600 real users** each generating **1 video simultaneously** to validate the platform's readiness for a hackathon event. This is a more realistic simulation than Run #1 (which used 200 users × 3 videos each).

## Configuration

| Parameter | Run #1 (Mar 19) | Run #2 (This Test) |
|-----------|-----------------|---------------------|
| Total videos | 600 | 600 |
| Test users | 200 | 600 |
| Videos per user | 3 | **1** |
| k6 VUs | 200 | **600** |
| k6 iterations | 3 | **1** |
| BytePlus API keys | 1 | 1 |
| Key concurrency limit | 50 | **100** |
| `MAX_GLOBAL_CONCURRENT_JOBS` | 50 | **100** |
| `MAX_USER_CONCURRENT_JOBS` | 2 | 2 |
| Video duration | 10s | 10s |
| Resolution | 720p | 720p |
| Model | Seedance 1.5 | Seedance 1.5 |
| CDN immediate serve | No | **Yes** (new feature) |
| Background reupload | No | **Yes** (cron-based) |
| `processing_started_at` column | No | **Yes** (enables queue vs gen split) |
| Monitor timing breakdown | No | **Yes** (queue/gen/total P50/P95) |

## Infrastructure

- **Vercel**: Production deploy (after PR #148 merge)
- **Supabase**: Production instance (`cfsktcwxalknmohpuocg`)
- **BytePlus**: 1 API key, 100 concurrent capacity
- **Supabase auth rate limit**: 300 signups/5min (bumped for hackathon prep)
- **Supabase token refresh**: 1000/5min

## Queue Behavior (Expected)

### Generation Queue (critical path — user-facing)
1. All 600 videos submitted ~simultaneously (staggered login over ~120s)
2. First 100 → `processing` immediately (fills all 100 slots)
3. Remaining 500 → `pending` in queue (FIFO order)
4. As each video completes → `drainPendingJobs()` picks next pending
5. Per-user limit (2) won't bottleneck since each user submits only 1 video
6. Estimated throughput: ~100 videos per "wave", ~1-2 min per wave = ~30 min total

### Reupload Queue (background — not user-facing)
1. On completion, user sees video immediately via BytePlus CDN URL (24h TTL)
2. Reupload cron runs every 60s, processes 3 videos per cycle (FIFO by `completed_at`)
3. Each reupload: download from CDN (~5-10s) + upload to Supabase (~10-20s) = ~20-30s
4. 600 videos at 3/min ≈ 3.3 hours to fully reupload
5. CDN URLs expire after 24h — 12h safety cutoff stops retries (well within margin)
6. Memory-safe: sequential processing, one ~8MB buffer at a time (~60MB peak)

## Monitoring

### Live Dashboard (local)
```bash
npx tsx scripts/stress-test/monitor-queue.ts
```
Shows: status bars, queue depth, slot utilization, per-video completion events, P50/P95 timing breakdown (queue wait vs BytePlus generation), reupload status, completed_via distribution.

### Shareable Status URL
```
https://www.a47media.com/api/stress-test-status?token=byteplus-stress-2026
```
Shows: video/image stats, timing P50/P95, account distribution, webhook vs poll split.

## Supabase Rate Limits Required

| Endpoint | Default | Needed | Why |
|----------|---------|--------|-----|
| Sign-ups | 30/hr | 300/5min | Seeding 600 users (script batches at 250 with 5min pause) |
| Token refresh / login | 360/hr | **1000/5min** | 600 VUs login within ~2 min (5/sec stagger + jitter) |
| Verify (GoTrue) | 360/hr | Default OK | Not a bottleneck |

Set in: **Supabase Dashboard → Authentication → Rate Limits**

## Pre-Test Checklist

- [x] PR #148 merged by Andre
- [x] PR #149 merged by Andre (timing instrumentation + reupload tracking)
- [x] Add `processing_started_at` column via Supabase SQL editor
- [x] Supabase auth rate limits bumped (token refresh → 1000/5min)
- [x] `STRESS_TEST_STATUS_TOKEN` set on Vercel
- [x] `MAX_GLOBAL_CONCURRENT_JOBS=100` set on Vercel
- [x] `MAX_USER_CONCURRENT_JOBS=2` confirmed on Vercel
- [x] Seed 600 test users (3 batches, 5min pauses)
- [x] Verify test-users.json has 600 entries
- [x] Production deploy live on Vercel
- [x] Status endpoint returns JSON with timing breakdown
- [x] Smoke test passed (10 videos, 10/10 completed, 0 failed)
- [ ] **MUST PUSH + DEPLOY before next run:**
  - [ ] `byteplus-accounts.ts`: `MAX_PER_ACCOUNT=100` (per-account cap blocks at 50 even with env var set to 100)
  - [ ] `ai-video-reupload/route.ts`: batch of 3 per cron cycle
  - [ ] `safety.js`: regex hostname fix (local-only, k6 runs on local machine)
  - [ ] `auth.js`: retry on timeout status 0 (local-only)
  - [ ] `video-generation.js`: login stagger slowed to 3/sec (local-only)

## Run Commands

```bash
# Terminal 1: Start monitor
NEXT_PUBLIC_SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." \
  npx tsx scripts/stress-test/monitor-queue.ts

# Terminal 2: Run stress test
k6 run scripts/stress-test/scenarios/video-generation.js \
  --env BASE_URL="https://www.a47media.com" \
  --env SUPABASE_URL="$NEXT_PUBLIC_SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  --env SCENARIO=byteplus600
```

## Emergency Stop

```bash
# Stop k6 (Ctrl+C)
# Then cancel all pending/processing videos:
# SQL via Supabase dashboard:
UPDATE ai_video_generations
SET status = 'cancelled', updated_at = now()
WHERE status IN ('pending', 'processing')
AND publisher_id IN (
  SELECT id FROM auth.users
  WHERE email LIKE 'stress-test-%@a47-test.local'
);
```

---

## Smoke Test Results (10 videos, Mar 25 06:09 UTC)

| Metric | Result |
|--------|--------|
| Videos | 10/10 completed, 0 failed |
| Queue wait | avg 1.1s, p95 1.3s |
| BytePlus generation | avg 85.1s, p95 124.5s |
| Total end-to-end | avg 86.2s, p95 125.7s |
| Completed via | 100% webhook |
| Reupload (CDN → Supabase) | avg 113s (~2 min), 4/10 done at check time |

All timing fields (`processing_started_at`, `queue_wait`, `generation`) validated working.

---

## Aborted Run #2a (138/600 videos, Mar 25 07:12-07:22 UTC)

**Status**: ABORTED — only 138/600 submitted due to auth timeouts

### Summary

| Metric | Result |
|--------|--------|
| Target videos | 600 |
| Submitted | 138 |
| Completed | 137 |
| Still processing | 1 (slow BytePlus generation) |
| Failed | 0 |
| Wall time | ~9 min (for 138 videos) |
| Submit success rate | 23% (138/600) |

### Timing

| Metric | Avg | P50 | P95 |
|--------|-----|-----|-----|
| Total (submit → complete) | 142.7s | 138.2s | 233.2s |
| Queue wait (pending → processing) | 53.9s | 56.3s | 122.4s |
| BytePlus generation (processing → complete) | 88.7s | 77.5s | 152.2s |

### Completion Method

| Method | Count | % |
|--------|-------|---|
| Webhook | 137 | 100% |
| Poll | 0 | 0% |

### Reupload Status (at check time)

| Status | Count |
|--------|-------|
| completed | 8 |
| pending | 129 |

### Queue Performance

| Metric | Value |
|--------|-------|
| Peak concurrent (processing) | 50 (should be 100) |
| Peak queue depth (pending) | 83 |
| Slot utilization % | 50% (50/100 — env var issue) |

### Issues Found

1. **Supabase auth login timeouts**: ~462 VUs got `dial: i/o timeout` (status 0) during login. Auth helper only retried on 429, not timeouts. **Fixed**: auth.js now retries on status 0 with 3-12s backoff.
2. **Concurrent limit stuck at 50**: `MAX_GLOBAL_CONCURRENT_JOBS` env var on Vercel not taking effect. Code defaulted to `1 key × 50 = 50`. **Fixed**: `MAX_PER_ACCOUNT` changed to 100 as fallback. Env var still overrides.
3. **1 video stuck in processing**: Likely slow BytePlus GPU scheduling. Will be caught by cron poll or stale cleanup.

### Cleanup Required Before Rerun

```sql
-- Cancel the 1 stuck processing video + any leftovers
UPDATE ai_video_generations
SET status = 'cancelled', updated_at = now()
WHERE status IN ('pending', 'processing')
AND publisher_id IN (
  SELECT id FROM auth.users
  WHERE email LIKE 'stress-test-%@a47-test.local'
);
```

---

## Full Run Results (600 videos) — Run #2b

> Fill in after successful rerun

### Summary

| Metric | Result |
|--------|--------|
| Target videos | 600 |
| Submitted | |
| Completed | |
| Failed | |
| Cancelled | |
| Wall time | |
| Submit success rate | |

### Timing

| Metric | Avg | P50 | P95 |
|--------|-----|-----|-----|
| Total (submit → complete) | | | |
| Queue wait (pending → processing) | | | |
| BytePlus generation (processing → complete) | | | |

### Completion Method

| Method | Count | % |
|--------|-------|---|
| Webhook | | |
| Poll | | |

### Reupload Status (CDN → Supabase)

| Status | Count |
|--------|-------|
| completed | |
| pending | |
| uploading | |
| failed | |

### Queue Performance

| Metric | Value |
|--------|-------|
| Peak concurrent (processing + downloading) | |
| Peak queue depth (pending) | |
| Slot utilization % | |

### Comparison vs Run #1 (Mar 19)

| Metric | Run #1 | Run #2b | Delta |
|--------|--------|---------|-------|
| Submitted | 546/600 | | |
| Success rate | 97.6% | | |
| Avg completion | 349.6s | | |
| P95 completion | 558.9s | | |
| Wall time | 27 min | | |
| Webhook % | 83.7% | | |
| Max concurrent | 49/50 | | |

### Issues & Observations

> Document any issues, Supabase rate limiting, failures, or unexpected behavior here.

1.
2.
3.

### Post-Test Actions

- [ ] Run `verify-test-results.ts --tier 3`
- [ ] Run `cleanup-safe.ts --dry-run` (verify scope)
- [ ] Run `cleanup-safe.ts` (actual cleanup)
- [ ] Remove `STRESS_TEST_STATUS_TOKEN` from Vercel
- [ ] Delete `test-users.json`
- [ ] Update this document with final results
