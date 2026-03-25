---
title: "feat: 600-Video Stress Test Rerun with Enhanced Live Monitoring"
type: feat
status: active
date: 2026-03-25
brainstorm: docs/brainstorms/2026-03-25-stress-test-rerun-setup-brainstorm.md
---

# 600-Video Stress Test Rerun with Enhanced Live Monitoring

## Overview

Re-run the BytePlus 600-video stress test against production with enhanced monitoring that shows **per-video completion events** and **timing breakdown** (queue wait vs BytePlus generation vs reupload). One small code push required (env-gated status endpoint), then all further control via Vercel env vars — no additional deploys needed.

## Motivation

- BytePlus increased Andre's concurrency from 50 → 100 (potentially 200) and wants a retest
- Previous test (Run #1, Mar 19): 200 VUs × 3 iter, 50 slots, 546 submitted, 533 completed, ~32min wall time
- This test (Run #2): 600 VUs × 1 iter (realistic — 600 unique users), 100 concurrent slots
- New capabilities since Run #1: immediate CDN serve (0s completion overhead), 100 concurrent slots
- Previous monitoring only showed aggregate averages — no per-video timing or queue/generation breakdown

## Implementation Plan

### Phase 0: Enable Env-Gated Status Endpoint (One-Time Code Push)

#### Task 0.1: Remove production guard from stress-test-status endpoint
- [x] Replace `VERCEL_ENV === 'production'` guard with env-var-only gating
- [x] The existing `STRESS_TEST_STATUS_TOKEN` check already acts as the gate — no token = 404

**File**: `src/app/api/stress-test-status/route.ts` (already done)

**Before**:
```typescript
if (process.env.VERCEL_ENV === 'production') {
  return NextResponse.json({ error: 'Not found' }, { status: 404 })
}
```

**After**: Removed. The token check on the next line handles gating:
```typescript
const expectedToken = process.env.STRESS_TEST_STATUS_TOKEN
if (!expectedToken) {
  return NextResponse.json({ error: 'Stress test monitoring not enabled' }, { status: 404 })
}
```

#### Task 0.2: Push and deploy
- [ ] Push change to branch, get Andre to merge (or direct push if authorized)
- [ ] Verify endpoint returns 404 on production (token not yet set)

#### Task 0.3: Enable for stress test
- [ ] Set `STRESS_TEST_STATUS_TOKEN=byteplus-stress-2026` on Vercel production env vars
- [ ] Verify: `curl https://www.a47media.com/api/stress-test-status?token=byteplus-stress-2026` returns JSON
- [ ] Share URL with BytePlus team for live monitoring

**BytePlus monitoring URL**: `https://www.a47media.com/api/stress-test-status?token=byteplus-stress-2026`

#### Task 0.4: Disable after test
- [ ] Remove `STRESS_TEST_STATUS_TOKEN` from Vercel env vars
- [ ] Verify endpoint returns 404 again

### Phase 1: Fix Known Bugs (Local Scripts Only)

#### Task 1.1: Fix `monitor-queue.ts` pagination
- [x] Replace single-page `listUsers({ perPage: 100 })` with paginated loop (same pattern as `cleanup-safe.ts:getAllAuthUsers()`)
- [x] Add `queryInChunks()` helper for `.in()` queries with 599+ user IDs (batch at 50)

**File**: `scripts/stress-test/monitor-queue.ts`

**Pattern to follow** (from [cleanup-safe.ts:33-45](scripts/stress-test/cleanup-safe.ts#L33-L45)):
```typescript
async function getAllTestUserIds(): Promise<string[]> {
  const all: string[] = []
  let page = 1
  while (true) {
    const { data } = await supabase.auth.admin.listUsers({ page, perPage: 100 })
    const users = data?.users || []
    if (users.length === 0) break
    const testUsers = users.filter(u => u.email?.match(/^stress-test-\d+@a47-test\.local$/))
    all.push(...testUsers.map(u => u.id))
    if (users.length < 100) break
    page++
  }
  return all
}
```

#### Task 1.2: Fix `verify-test-results.ts` pagination
- [x] Same fix — replace `listUsers({ perPage: 1000 })` with paginated loop
- [x] Add `queryInChunks()` for `.in()` queries

**File**: `scripts/stress-test/verify-test-results.ts`

#### Task 1.3: Fix `monitor-queue.ts` `.in()` query for large ID sets
- [x] The current `.in('publisher_id', testUserIds)` at line 61 will fail with 599 IDs (URL too long)
- [x] Add `queryInChunks()` helper — batch `.in()` at 50 IDs per query, merge results

**Pattern** (from [cleanup-safe.ts:48-56](scripts/stress-test/cleanup-safe.ts#L48-L56)):
```typescript
async function queryInChunks(testUserIds: string[]) {
  const allRows: any[] = []
  for (let i = 0; i < testUserIds.length; i += 50) {
    const chunk = testUserIds.slice(i, i + 50)
    const { data } = await supabase
      .from('ai_video_generations')
      .select('id, status, account_index, created_at, updated_at, completed_at, completed_via, reupload_status, reupload_completed_at')
      .in('publisher_id', chunk)
      .order('created_at', { ascending: true })
    allRows.push(...(data || []))
  }
  return allRows
}
```

### Phase 2: Enhance `monitor-queue.ts` with Live Per-Video Timing

#### Task 2.1: Track status transitions in memory
- [ ] Maintain a `Map<string, { createdAt, processingAt, completedAt }>` across poll cycles
- [ ] On each poll, detect new completions by comparing current `completed` set vs previous
- [ ] For each newly completed video, calculate:
  - **Queue wait**: `processingAt - createdAt` (time in pending)
  - **BytePlus generation**: `completedAt - processingAt` (time in processing)
  - **Total**: `completedAt - createdAt`

**How it works without schema changes**:
- `created_at` = when job was created (always stored)
- When monitor sees a row transition from `pending` → `processing`, record that poll timestamp as `processingAt`
- When monitor sees `processing` → `completed`, use `completed_at` from DB
- This gives ~5s precision (poll interval) which is sufficient for a stress test

#### Task 2.2: Add per-video completion event log
- [ ] Below the dashboard box, print a scrolling log of completions:
  ```
  ✓ Video abc123 completed in 142s (queue: 45s, generation: 97s) via webhook
  ✓ Video def456 completed in 89s (queue: 0s, generation: 89s) via poll
  ```
- [ ] Keep last 10 events visible (scrolling buffer)
- [ ] Include `completed_via` (webhook/poll) from DB

#### Task 2.3: Add rolling P50/P95 stats
- [ ] Track all completion times in an array
- [ ] Display rolling P50/P95 in the dashboard box alongside the existing average
- [ ] Add separate P50/P95 for queue wait and generation time

#### Task 2.4: Add reupload status tracking
- [ ] Show `reupload_status` distribution: pending/uploading/completed/failed
- [ ] This is new since Mar 19 test (immediate CDN serve feature)

#### Task 2.5: Add slot utilization percentage
- [ ] Show `In-flight: 95/100 (95%)` instead of just count
- [ ] Read `MAX_GLOBAL_CONCURRENT_JOBS` from env or hardcode 100

### Phase 3: Re-Seed Test Users (600 Users)

#### Task 3.0: Bump Supabase auth rate limits
- [ ] In Supabase Dashboard → Authentication → Rate Limits:
  - Sign-ups: 300/5min (already bumped — sufficient, seed script batches at 250)
  - Token refresh: **1000/5min** (600 VUs login within ~2 min, need headroom)
- [ ] Alternatively, via Project Settings → Auth

#### Task 3.1: Pre-flight check
- [ ] Run `cleanup-safe.ts` to remove existing 50 test users from Run #1
- [ ] Reset test-users.json: `echo '[]' > scripts/stress-test/test-users.json`

#### Task 3.2: Seed 600 test users
- [ ] `npx tsx scripts/stress-test/seed-test-users.ts --count 600`
- [ ] Script auto-pauses 5 min between batches of 250 (Supabase signup rate limit)
- [ ] Verify output: 600 users created, each with 30 credits
- [ ] Verify `test-users.json` has 600 entries
- [ ] Spot-check: log in as `stress-test-0@a47-test.local` / `StressTest2026!` on production

**Note**: 600 users × 30 credits = 18,000 credits total. Each user submits 1 video = 1 credit. 30 credits gives plenty of buffer for retries.

#### Task 3.3: Verify Vercel env vars
- [ ] `MAX_GLOBAL_CONCURRENT_JOBS=100`
- [ ] `ARK_API_KEYS` set with Andre's key (1 key, 100 concurrent)
- [ ] `BYTEPLUS_WEBHOOK_SECRET` set
- [ ] `USE_MOCK_PROVIDER` is **NOT** set (must use real BytePlus)
- [ ] `VIDEO_STORAGE_PROVIDER=supabase`
- [ ] `STRESS_TEST_STATUS_TOKEN=byteplus-stress-2026` (for BytePlus live monitoring)

### Phase 4: Run the Stress Test

#### Terminal Setup (3 terminals)

**Terminal 1 — k6 test runner**:
```bash
cd /Users/kenooimh/Documents/AI\ tests/A47\ b2b\ site/a47-newsroom-platform-andre

export BASE_URL="https://www.a47media.com"
export SUPABASE_URL=$(grep '^NEXT_PUBLIC_SUPABASE_URL=' .env.local | cut -d= -f2)
export SUPABASE_ANON_KEY=$(grep '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' .env.local | cut -d= -f2)

k6 run scripts/stress-test/scenarios/video-generation.js \
  --env BASE_URL="$BASE_URL" \
  --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" \
  --env SCENARIO=byteplus600
```

**Terminal 2 — enhanced live monitor**:
```bash
cd /Users/kenooimh/Documents/AI\ tests/A47\ b2b\ site/a47-newsroom-platform-andre
npx tsx scripts/stress-test/monitor-queue.ts
```

**Terminal 3 — Vercel logs** (optional):
```bash
vercel logs www.a47media.com --follow
```

#### During Test — What to Watch
- Monitor slot utilization (should reach 99-100/100)
- Watch for 429 errors in k6 output (would mean BytePlus limit too low)
- Watch per-video timing — BytePlus generation should be 60-90s per video
- Queue depth — should grow fast then drain as slots free
- Webhook vs poll ratio — target >80% webhook

### Phase 5: Post-Test Analysis

#### Task 5.1: Run verification scripts
```bash
# Credit accuracy
SUPABASE_URL="$SUPABASE_URL" SUPABASE_SERVICE_ROLE_KEY="$SUPABASE_SERVICE_ROLE_KEY" \
  node scripts/stress-test/verify-credits.js

# Full tiered report
npx tsx scripts/stress-test/verify-test-results.ts --tier 3
```

#### Task 5.2: SQL timing analysis
```sql
-- Overall status + timing
SELECT status, count(*),
  avg(EXTRACT(EPOCH FROM completed_at - created_at)) as avg_total_sec,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM completed_at - created_at)) as p50,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM completed_at - created_at)) as p95
FROM ai_video_generations
WHERE created_at > now() - interval '2 hours'
  AND publisher_id IN (SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local')
GROUP BY status;

-- Webhook vs poll split
SELECT completed_via, count(*)
FROM ai_video_generations
WHERE created_at > now() - interval '2 hours'
  AND publisher_id IN (SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local')
GROUP BY completed_via;

-- Reupload performance (NEW)
SELECT reupload_status, count(*),
  avg(EXTRACT(EPOCH FROM reupload_completed_at - completed_at)) as avg_reupload_sec
FROM ai_video_generations
WHERE created_at > now() - interval '2 hours'
  AND publisher_id IN (SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local')
GROUP BY reupload_status;

-- Account distribution
SELECT account_index, count(*), status
FROM ai_video_generations
WHERE created_at > now() - interval '2 hours'
  AND publisher_id IN (SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local')
GROUP BY account_index, status
ORDER BY account_index;
```

#### Task 5.3: Compare with Mar 19 results

| Metric | Mar 19 (50 slots) | Mar 25 (100 slots) | Change |
|--------|-------------------|---------------------|--------|
| Wall time | ~32 min | ? | ? |
| Videos submitted | 546 | ? | ? |
| Videos completed | 533 | ? | ? |
| Avg total time | 349.6s | ? | ? |
| P50 | 409.9s | ? | ? |
| P95 | 558.9s | ? | ? |
| Webhook % | 83.7% | ? | ? |
| Completion overhead | +20-60s | 0s (CDN serve) | -20-60s |
| Queue peak | 49/50 | ?/100 | ? |

### Phase 6: Cleanup

#### Task 6.1: Wait for reupload cron to finish
```sql
-- Check if any reuploads still pending
SELECT count(*) FROM ai_video_generations
WHERE reupload_status IN ('pending', 'uploading')
  AND publisher_id IN (SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local');
```
Wait until this returns 0 (cron runs every 60s, each reupload takes ~20-60s).

#### Task 6.2: Run cleanup
```bash
npx tsx scripts/stress-test/cleanup-safe.ts --dry-run  # preview
npx tsx scripts/stress-test/cleanup-safe.ts             # execute
```

#### Task 6.3: Verify cleanup
```sql
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local';
SELECT count(*) FROM ai_video_generations WHERE publisher_id IN (
  SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local'
);
-- Both should return 0
```

## Emergency Stop Procedure

If the test must be aborted mid-run:

```sql
-- 1. Cancel all pending test jobs (prevents new BytePlus submissions)
UPDATE ai_video_generations
SET status = 'cancelled'
WHERE status = 'pending'
  AND publisher_id IN (SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local');

-- 2. Already-processing jobs will complete on BytePlus side (can't cancel those)
-- They'll complete via webhook/poll and slots will free naturally
```

Then Ctrl+C k6, run cleanup when all processing jobs finish.

## Risk Assessment

### HIGH Risk

| Risk | Mitigation |
|------|------------|
| **Token in URL query param** — `?token=byteplus-stress-2026` appears in Vercel logs, browser history, proxy logs | Instruct BytePlus to use `Authorization: Bearer` header instead. Rotate token after test. Acceptable risk for a short test window. |
| **test-users.json has plaintext passwords** — `StressTest2026!` for all 600 accounts | File is `.gitignore`d. NOT bundled in Vercel deploy (status endpoint falls back to `listUsers` API). Delete local file after test. |

### MEDIUM Risk

| Risk | Mitigation |
|------|------------|
| **Shared queue with real users** — 600 test jobs consume all slots, real users wait in queue | Schedule test during low-traffic window (late night). Test lasts ~15-25 min with 100 slots. Communicate with Andre beforehand. |
| **Production safety blocklist missing `a47media.com`** — k6 `enforceNonProduction()` doesn't block the actual production domain | **Fix before test**: Add `a47media.com` and `www.a47media.com` to `BLOCKED_DOMAINS` in `helpers/safety.js`. BUT NOTE: for this test we intentionally run against production, so the block must be bypassed anyway. |
| **600 videos cost ~$420 on production BytePlus account** — shared API keys with real traffic | Expected and budgeted. BytePlus is aware (they requested the test). Single account, no key rotation. |
| **cleanup-test-users.ts has pagination bug** — will fail with 300+ users | Use `cleanup-safe.ts` (already fixed) — NOT `cleanup-test-users.ts`. Plan already specifies this. |

### LOW Risk

| Risk | Mitigation |
|------|------------|
| **`since` param raw string injection** — malformed dates produce empty results silently | PostgREST rejects invalid dates. No SQL injection possible via Supabase client. Acceptable. |
| **Error messages leak internal details** — 500 errors show raw error text to BytePlus | Token-protected endpoint, short test window. Fix post-test if keeping the endpoint. |
| **Stale job cleanup fires during test** — jobs in `processing` >30min get marked `failed` | Previous test was ~32min at 50 slots. At 100 slots, expected ~15-20min — safely under 30min threshold. Monitor during test. |
| **Reupload cron overload** — 600 videos queueing for background reupload simultaneously | Cron processes 1 video per invocation (60s interval). 600 videos = ~10 hours to fully reupload. Not blocking — users see CDN URL instantly. Run cleanup after reuploads complete or accept orphaned storage. |

### Post-Test Security Checklist

- [ ] Remove `STRESS_TEST_STATUS_TOKEN` from Vercel env vars
- [ ] Delete local `test-users.json`
- [ ] Run `cleanup-safe.ts` (NOT `cleanup-test-users.ts`)
- [ ] Verify zero test artifacts in Supabase
- [ ] Consider rotating the shared token value for future tests

## Acceptance Criteria

- [x] Status endpoint env-gated (no more production guard hardcode)
- [ ] Status endpoint deployed and accessible with token on production
- [ ] `monitor-queue.ts` pagination fixed (handles 599+ users)
- [ ] `verify-test-results.ts` pagination fixed
- [ ] `.in()` queries batched at 50 IDs
- [ ] Monitor shows per-video completion events with timing breakdown
- [ ] Monitor shows rolling P50/P95 for total, queue wait, and generation time
- [ ] Monitor shows reupload status distribution
- [ ] 600 test users seeded with credits (1 video per user)
- [ ] k6 `byteplus600` runs successfully against production
- [ ] Post-test comparison table filled in (vs Mar 19)
- [ ] All test data cleaned up after test

## Files to Modify

| File | Change |
|------|--------|
| `src/app/api/stress-test-status/route.ts` | Remove production guard, env-var gating only (already done) |
| `scripts/stress-test/monitor-queue.ts` | Pagination fix, queryInChunks, per-video timing, rolling P50/P95, reupload tracking |
| `scripts/stress-test/verify-test-results.ts` | Pagination fix for listUsers |
| `scripts/stress-test/TEST-RESULTS.md` | Add Mar 25 test results |

## References

- Brainstorm: [2026-03-25-stress-test-rerun-setup-brainstorm.md](../brainstorms/2026-03-25-stress-test-rerun-setup-brainstorm.md)
- Previous results: [TEST-RESULTS.md](../../scripts/stress-test/TEST-RESULTS.md)
- CDN serve test data: [cdn-immediate-serve-test-results.md](../solutions/performance-issues/cdn-immediate-serve-test-results.md)
- Pagination bug doc: [supabase-listusers-pagination-and-in-query-url-length-limit.md](../solutions/integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md)
- Queue system doc: [byteplus-queue-buffer-concurrent-limit-management.md](../solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md)
- Stress test README: [scripts/stress-test/README.md](../../scripts/stress-test/README.md)
- Previous stress test runbook: [2026-03-17-stress-test-runbook.md](2026-03-17-stress-test-runbook.md)
