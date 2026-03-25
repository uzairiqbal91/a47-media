# Stress Test Run #2 — BytePlus 600 Videos (Realistic)

**Date**: 2026-03-25
**Status**: PENDING (blocked on PR #148 merge)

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
- **Supabase token refresh**: 600/5min

## Queue Behavior (Expected)

1. All 600 videos submitted ~simultaneously (staggered login over ~120s)
2. First 100 → `processing` immediately (fills all 100 slots)
3. Remaining 500 → `pending` in queue (FIFO order)
4. As each video completes → `drainPendingJobs()` picks next pending
5. Per-user limit (2) won't bottleneck since each user submits only 1 video
6. Estimated throughput: ~100 videos per "wave", ~5-6 min per wave = ~30 min total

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
- [ ] Add `processing_started_at` column: `ALTER TABLE ai_video_generations ADD COLUMN processing_started_at timestamptz;`
- [ ] Supabase auth rate limits bumped (token refresh → 1000/5min)
- [ ] `STRESS_TEST_STATUS_TOKEN` set on Vercel (already done)
- [ ] `MAX_GLOBAL_CONCURRENT_JOBS=100` set on Vercel
- [ ] `MAX_USER_CONCURRENT_JOBS=2` confirmed on Vercel
- [ ] Clean up existing 50 test users: `npx tsx scripts/stress-test/cleanup-safe.ts`
- [ ] Reset test-users.json: `echo '[]' > scripts/stress-test/test-users.json`
- [ ] Seed 600 test users: `npx tsx scripts/stress-test/seed-test-users.ts --count 600`
- [ ] Verify test-users.json has 600 entries
- [ ] Verify cleanup dry-run catches all 600: `npx tsx scripts/stress-test/cleanup-safe.ts --dry-run`
- [ ] Production deploy live on Vercel
- [ ] Status endpoint returns JSON (not 404)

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

## Results

> Fill in after test run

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

| Metric | Run #1 | Run #2 | Delta |
|--------|--------|--------|-------|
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
