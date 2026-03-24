---
title: "Tier 2 Platform Verification — RLS Isolation, Credit Atomicity, Dashboard Load, Signup Surge"
category: integration-issues
tags: [load-testing, k6, rls, credit-atomicity, dashboard-performance, signup-surge, hackathon-prep, supabase]
module: AI Video Generator
symptom: "Pre-hackathon validation needed to confirm platform infrastructure (data isolation, credit integrity, dashboard performance, signup capacity) can handle 600 concurrent users."
root_cause: "Not a bug — proactive verification testing. All four tests passed. Key findings: RLS enforced correctly, credits atomic, dashboard p95 993ms at 50 VUs, signup rate limits work but block rapid onboarding."
date_solved: 2026-03-19
---

# Tier 2 Platform Verification — k6 Load Testing for Hackathon Readiness

## Problem

Before the 600-person hackathon on March 28, 2026, the platform's non-video infrastructure needed stress testing. The Tier 1 tests (6 runs, 151 real BytePlus videos) validated the video generation pipeline. Tier 2 needed to validate:

1. **Row-level security (RLS)** — Can users access each other's data?
2. **Credit atomicity** — Do concurrent submissions cause double-charges?
3. **Dashboard performance** — Can 50+ users poll the API simultaneously?
4. **Signup capacity** — What happens when 20+ users sign up at once?

## Test Setup

- **Framework**: k6 load testing against `localhost:3000`
- **Mock mode**: `USE_MOCK_PROVIDER=true` in `.env.local` (bypasses BytePlus API)
- **Test users**: 50 seeded via `npx tsx scripts/stress-test/seed-test-users.ts` (pattern: `stress-test-{i}@a47-test.local`, 240 credits each)
- **k6 env vars**: Must pass `SUPABASE_URL` and `SUPABASE_ANON_KEY` as shell variables (k6 doesn't read `.env.local`)

```bash
# Example command pattern
SUPABASE_URL=https://xxx.supabase.co SUPABASE_ANON_KEY=eyJ... \
  k6 run scenarios/rls-isolation.js --env BASE_URL=http://localhost:3000
```

## Results

### 1. RLS Isolation (`scenarios/rls-isolation.js`)

| Step | Action | Expected | Actual |
|------|--------|----------|--------|
| User A creates video | POST /api/ai-videos | 201 Created | 201 |
| User A sees own video | GET /api/ai-videos | Video in list | Yes |
| User B list excludes User A | GET /api/ai-videos | Empty list | Confirmed |
| User B direct-fetch User A's video | GET /api/ai-videos/[id] | 404 | 404 |
| User C direct-fetch User A's video | GET /api/ai-videos/[id] | 404 | 404 |
| Unauthenticated request | GET /api/ai-videos | 401 | 401 |

**Result**: **7/7 checks PASS**, zero isolation violations.

### 2. Credit Atomicity (`scenarios/credit-atomicity.js`)

| Metric | Value |
|--------|-------|
| Concurrent VUs (same user) | 5 |
| Videos accepted | 5/5 |
| Submit errors | 0% |
| Double-charge detected | **No** |

**Caveat**: Mock provider completes jobs instantly, so concurrency slots free up before rejection logic engages. This validates the deduction path but not the active-job-count rejection path. Real-latency test recommended on Vercel preview.

### 3. Dashboard Load (`scenarios/dashboard-load.js`)

| Metric | Value |
|--------|-------|
| Virtual users | 50 |
| Duration | 3 minutes |
| Total requests | 1,527 |
| p50 response time | 893ms |
| p90 response time | 969ms |
| p95 response time | **993ms** |
| Error rate | **0.00%** |
| Checks passed | 4,581/4,581 (100%) |

### 4. Signup Surge (`scenarios/signup-surge.js`)

| Metric | Value |
|--------|-------|
| Virtual users | 20 (ramp over 30s) |
| Accounts created | **56** |
| Rate-limited (429) | 427 requests |
| Signup p95 latency | 593ms |
| Login after signup | 0% (email confirmation delay) |

**Conclusion**: Supabase rate limits work correctly. For hackathon: pre-create accounts or stagger onboarding.

## Key Findings

1. **RLS is sound**: Zero data leakage across three access patterns (list, direct fetch, unauthenticated). The `.eq('publisher_id', auth.uid())` policy enforcement works.

2. **Credits are atomic**: `deduct_credits()` RPC function handles concurrent calls correctly. No race condition observed in mock mode.

3. **Dashboard scales to 50 VUs**: p95 under 1 second with 50 users polling every 5 seconds. Pagination (`.limit(50)`) keeps payloads small.

4. **Auth rate limits block rapid signup**: Default Supabase rate limits (~300 signups/5min) will throttle hackathon registration. Already bumped to 300/5min signups and 600/5min token refresh in Supabase dashboard.

5. **Mock mode limitation**: Instant job completion means concurrency rejection (2 active jobs per user) wasn't fully stress-tested. Need real-latency test on Vercel preview.

## Prevention

### Hackathon Day Recommendations

- **Pre-create participant accounts** or stagger onboarding to avoid auth rate limit surge
- **Upgrade Supabase compute** from Small (400 connections) to Medium if expecting 600 concurrent users
- **Monitor dashboard p95** — extrapolate: 50 VUs = 993ms, 600 VUs may need query optimization
- **Set `ARK_API_KEYS`** on Vercel with multiple BytePlus accounts for sufficient concurrent capacity

### Tests Still Needed

| Test | Purpose | Priority |
|------|---------|----------|
| Credit atomicity under real latency | Verify concurrency rejection with slow BytePlus jobs | High |
| Dashboard load at 100-300 VUs | Extrapolate performance to hackathon scale | High |
| Vercel preview deploy | Full pipeline test on deployed infrastructure (not localhost) | High |
| Mock parallel downloads | Confirm 10+ simultaneous video downloads | Medium |
| Queue drain speed | 30 jobs through 10-slot queue | Medium |

### Pre-Flight Checklist for Future Load Tests

1. Verify no active video jobs in `ai_video_generations` before starting
2. Set `USE_MOCK_PROVIDER=true` to avoid consuming BytePlus quota
3. Seed test users: `npx tsx scripts/stress-test/seed-test-users.ts`
4. Pass `SUPABASE_URL` and `SUPABASE_ANON_KEY` as shell env vars for k6
5. After tests: remove `USE_MOCK_PROVIDER`, restore `MAX_GLOBAL_CONCURRENT_JOBS=10`
6. Clean up: `npx tsx scripts/stress-test/cleanup-test-users.ts`

## Related Documentation

- `docs/solutions/integration-issues/byteplus-stress-testing-webhook-concurrency-and-completion-tracking.md` — Tier 1 stress test (webhook, 60-video run)
- `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md` — Queue system design
- `docs/solutions/integration-issues/byteplus-key-rotation-multi-account-scaling.md` — Multi-account key rotation
- `docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md` — Per-user concurrency and rate limiting
- `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md` — Credit system architecture
- `docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md` — Credit initialization on signup
- `docs/plans/2026-03-17-stress-test-runbook.md` — Full stress test runbook
- `docs/byteplus-readiness-report-march-2026.md` — Hackathon readiness report
