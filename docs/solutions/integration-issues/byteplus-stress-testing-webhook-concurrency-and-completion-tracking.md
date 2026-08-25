---
title: "BytePlus Stress Test — Webhook Not Firing, Completion Tracking, and 60-Video Load Test"
category: integration-issues
tags: [byteplus, webhook, stress-testing, environment-variables, video-generation, k6, concurrency]
module: AI Video Generator
symptom: "Webhook callbacks from BytePlus not received during stress test. All videos completed via polling fallback. No way to distinguish webhook vs poll completion path."
root_cause: "NEXT_PUBLIC_SITE_URL env var missing from .env.local — callback URL never sent to BytePlus. Also: no completion path tracking column, concurrent limit set to 10 instead of BytePlus's 50."
date_solved: 2026-03-19
---

# BytePlus Stress Test — Webhook, Completion Tracking, and 60-Video Load Test

## Problem

During stress testing of the BytePlus Seedance 1.5 video generation integration (preparing for a 600-person hackathon on March 28), three issues were discovered:

1. **Webhook callbacks not firing** — All videos completed via polling fallback, not webhook
2. **No completion path visibility** — Couldn't tell if a video was completed by webhook or poll
3. **Concurrent limit mismatch** — `MAX_GLOBAL_CONCURRENT_JOBS=10` but BytePlus allows 50

## Root Cause

### 1. Missing Callback URL

`NEXT_PUBLIC_SITE_URL` was not set in `.env.local`. The POST handler at `src/app/api/ai-videos/route.ts` (~line 295) constructs the callback URL:

```typescript
const callbackUrl = `${process.env.NEXT_PUBLIC_SITE_URL}/api/webhook/byteplus-video?token=${process.env.BYTEPLUS_WEBHOOK_SECRET}`
```

Without `NEXT_PUBLIC_SITE_URL`, this produces an empty/relative URL that BytePlus silently ignores — no `callbackUrl` in the API request means no webhook delivery.

### 2. No Completion Tracking

The `ai_video_generations` table had no column to record whether completion came via webhook or polling. Both paths updated `status: 'completed'` identically, making it impossible to measure webhook reliability.

### 3. Concurrent Limit Too Low

`MAX_GLOBAL_CONCURRENT_JOBS` was set to 10 (default), but BytePlus supports 50 concurrent tasks per account. This caused unnecessary queuing during load tests.

## Solution

### 1. Set Webhook URL

Added to `.env.local`:
```
NEXT_PUBLIC_SITE_URL=https://unscarved-azalea-succeedable.ngrok-free.dev
```

### 2. Add `completed_via` Column

Migration:
```sql
ALTER TABLE ai_video_generations ADD COLUMN IF NOT EXISTS completed_via text;
```

**Webhook handler** (`src/app/api/webhook/byteplus-video/route.ts`):
```typescript
.update({
  status: 'completed',
  completed_via: 'webhook',  // NEW
  completed_at: new Date().toISOString(),
  // ...
})
```

**Poll handler** (`src/app/api/ai-videos/[id]/route.ts`):
```typescript
.update({
  status: 'completed',
  completed_via: 'poll',  // NEW
  completed_at: new Date().toISOString(),
  // ...
})
```

**Status endpoint** (`src/app/api/stress-test-status/route.ts`):
```typescript
// Count by completed_via
const byCompletedVia: Record<string, number> = {}
for (const row of allRows) {
  if (row.completed_via) {
    byCompletedVia[row.completed_via] = (byCompletedVia[row.completed_via] || 0) + 1
  }
}
```

### 3. Increase Concurrent Limit

```
MAX_GLOBAL_CONCURRENT_JOBS=50
```

### 4. k6 Environment Variables

k6 doesn't read `.env.local` — pass Supabase credentials as shell env vars:
```bash
SUPABASE_URL=https://xxx.supabase.co SUPABASE_ANON_KEY=eyJ... k6 run scripts/stress-test/scenarios/video-generation.js --env SCENARIO=byteplus60 --env VUS=60 --env BASE_URL=http://localhost:3000
```

## Results

Six test runs across March 18–19, 2026:

| Run | Videos | Success | Completion Method | Key Finding |
|-----|--------|---------|-------------------|-------------|
| 1 | 6 | 6/6 | All poll | Baseline — webhook not configured |
| 2 | 6 | 6/6 | All poll | Multi-account: even 3/3 distribution |
| 3 | 6 | 6/6 | All poll | Pre-webhook baseline |
| 4 | 2 | 2/2 | Poll | Webhook URL added, delivery started |
| 5 | 6 | 6/6 | Webhook rising | Webhook count 2→8, confirmed working |
| 6 | 60 | 60/60 | 68 webhook, 6 poll | **92% webhook rate**, queue works |

**Cumulative**: 151 submitted, 148 completed (97.8%), 3 failed. 60-video run: avg 315.7s, p50 289.6s, p95 660.5s. Queue correctly handled overflow (50 concurrent + 9 queued).

### Tier 2 Verification Tests (March 19, 2026)

| Test | Result | Key Metrics |
|------|--------|-------------|
| RLS Isolation | **PASS** | 7/7 checks, zero cross-user violations |
| Credit Atomicity | **PASS** | 5/5 accepted, no double-charge |
| Dashboard Load (50 VUs, 3 min) | **PASS** | p95 993ms, 0% errors |
| Signup Surge (20 VUs) | **PASS** | 56 accounts created, Supabase rate limits work correctly |

## Prevention

### Environment Variable Validation
- Validate `NEXT_PUBLIC_SITE_URL` at startup — log warning if webhook callback URL will be empty
- Add to deployment checklist: verify all webhook-related env vars are set before enabling webhook mode

### Completion Path Monitoring
- Monitor `completed_via` distribution — alert if webhook rate drops below 80%
- The `completed_via` column is low-risk (nullable, no constraints) and can remain permanently for observability

### Pre-Flight Checklist for Stress Tests
1. Verify `NEXT_PUBLIC_SITE_URL` is set and reachable (for webhook tests)
2. Verify `STRESS_TEST_STATUS_TOKEN` is in `.env.local`
3. Confirm `MAX_GLOBAL_CONCURRENT_JOBS` matches BytePlus account limit
4. Export `SUPABASE_URL` and `SUPABASE_ANON_KEY` as shell vars for k6
5. Start live monitor: `while true; do clear; curl -s "http://localhost:3000/api/stress-test-status?token=..." | python3 -m json.tool; sleep 5; done`
6. Start ngrok if testing webhooks locally

### Changes to Revert After Testing
All stress-test-specific changes are documented in `scripts/stress-test/CHANGES-TO-REVERT.md`.

## Related Documentation

- `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md` — Queue system design
- `docs/solutions/integration-issues/byteplus-key-rotation-multi-account-scaling.md` — Multi-account key rotation
- `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md` — Webhook/poll race conditions
- `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` — Polling fixes
- `docs/solutions/performance-issues/byteplus-stress-test-gpu-scheduling-bottleneck.md` — GPU scheduling analysis
- `docs/plans/2026-03-17-stress-test-runbook.md` — Full stress test runbook
- `docs/byteplus-readiness-report-march-2026.md` — Hackathon readiness report
