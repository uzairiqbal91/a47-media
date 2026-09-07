---
title: "Hardcoded MAX_PER_ACCOUNT Silently Caps BytePlus Concurrency"
category: logic-errors
tags: [byteplus, concurrency, env-var, queue, multi-account, silent-failure]
module: AI Video Generation
symptom: "Only 50 videos processing despite MAX_GLOBAL_CONCURRENT_JOBS=100"
root_cause: "Hardcoded MAX_PER_ACCOUNT=50 shadowed env-var-driven global limit"
date: 2026-03-25
status: resolved
severity: high
pr: "#150"
---

# Hardcoded MAX_PER_ACCOUNT Silently Caps BytePlus Concurrency

## Problem

During stress test Run #2 with 600 VUs and `MAX_GLOBAL_CONCURRENT_JOBS=100` on Vercel, only 50 videos entered `processing` status. Remaining jobs stayed `pending` indefinitely despite available global capacity.

**Observable symptoms:**
- `account_distribution` showed exactly 50 jobs on account 0
- Pending jobs never drained despite available global slots
- No errors logged — completely silent failure

## Investigation

1. Checked `MAX_GLOBAL_CONCURRENT_JOBS` on Vercel — confirmed set to 100
2. Checked `drain-pending-jobs.ts` — uses `getMaxGlobalConcurrent()` correctly
3. Traced `pickLeastLoadedAccount()` in `byteplus-accounts.ts` — found hardcoded `MAX_PER_ACCOUNT = 50`
4. Discovered two failure paths:
   - **Submit fast path** (`ai-videos/route.ts:364`): Enters when under global limit, calls `pickLeastLoadedAccount()` which returns `null` at 50 → job left as `pending` with no error
   - **Drain path** (`drain-pending-jobs.ts`): Same `pickLeastLoadedAccount()` call → also returns `null` at 50 → stops draining

## Root Cause

`byteplus-accounts.ts` had:

```typescript
const MAX_PER_ACCOUNT = 50  // Hardcoded, never reads env var

export function pickLeastLoadedAccount(
  counts: Map<number, number>,
  maxPerAccount: number = MAX_PER_ACCOUNT  // Always 50
): number | null {
  for (const [index, count] of counts.entries()) {
    if (count >= maxPerAccount) continue  // Skips account at 50
    // ...
  }
  if (candidates.length === 0) return null  // All accounts "full" at 50
}
```

With 1 API key and `MAX_GLOBAL_CONCURRENT_JOBS=100`, the per-account limit should have been 100, but was hardcoded to 50.

## Solution

Made per-account limit derived from the global limit:

```typescript
const DEFAULT_MAX_PER_ACCOUNT = 100  // Fallback only when no env var set

export function getMaxGlobalConcurrent(): number {
  const defaultMax = keys.length * DEFAULT_MAX_PER_ACCOUNT
  const raw = process.env.MAX_GLOBAL_CONCURRENT_JOBS
  if (!raw) return defaultMax
  const parsed = parseInt(raw, 10)
  return (Number.isNaN(parsed) || parsed < 0) ? defaultMax : parsed
}

function getMaxPerAccount(): number {
  const numAccounts = keys.length || 1
  return Math.ceil(getMaxGlobalConcurrent() / numAccounts)
}

export function pickLeastLoadedAccount(
  counts: Map<number, number>,
  maxPerAccount: number = getMaxPerAccount()  // Now derived
): number | null { ... }
```

**Single env var controls everything:**
- `MAX_GLOBAL_CONCURRENT_JOBS=100` with 1 key → per-account = 100
- `MAX_GLOBAL_CONCURRENT_JOBS=200` with 2 keys → per-account = 100
- Change on Vercel, no code changes needed

## Additional Fixes (Same PR)

1. **Reupload batching**: Changed from 1 video/cycle to 3 (`REUPLOAD_BATCH_SIZE` env var) — 600 videos reupload in ~3.3h vs ~10h
2. **k6 auth retry**: Retry on status 0 (timeout), 10 retries, 3-12s backoff
3. **k6 ramping-vus**: Changed from `per-vu-iterations` (600 VUs instant) to `ramping-vus` (0→600 over 60s) to prevent Supabase auth storm
4. **k6 URL fix**: `new URL()` broken in k6 runtime, replaced with regex hostname extraction

## Prevention Strategies

- **Derive dependent limits from a single source**: Per-account limits should always be computed from the global limit, never hardcoded independently
- **Log limits at startup**: `byteplus-accounts.ts` already logs account count — also log the effective per-account limit so mismatches are visible in logs
- **Test env var propagation**: Integration tests should verify that changing `MAX_GLOBAL_CONCURRENT_JOBS` actually changes the number of jobs that can process concurrently
- **Avoid bare numeric constants for limits**: Use functions like `getMaxPerAccount()` that compute from env vars, not `const MAX = 50`

## Verification

After deploying PR #150:
- Set `MAX_GLOBAL_CONCURRENT_JOBS=100` on Vercel
- Run stress test with 600 VUs
- Confirm `account_distribution` shows up to 100 processing (not capped at 50)
- Confirm pending jobs drain past 50

## Related Documentation

- [Multi-account key rotation](../integration-issues/byteplus-key-rotation-multi-account-scaling.md)
- [Queue system](../integration-issues/byteplus-queue-buffer-concurrent-limit-management.md)
- [Per-user rate limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md)
- [CDN immediate serve](../performance-issues/ai-video-immediate-cdn-serve-background-reupload.md)
- [BytePlus stress tests: acceptance queue and the attempt clock](../performance-issues/byteplus-stress-test-gpu-scheduling-bottleneck.md)

## Key Files

- `src/lib/ai/byteplus-accounts.ts` — Fixed: per-account limit now derived
- `src/lib/ai/drain-pending-jobs.ts` — Uses `pickLeastLoadedAccount()` (affected)
- `src/app/api/ai-videos/route.ts` — Fast path submit uses `pickLeastLoadedAccount()` (affected)
- `src/app/api/cron/ai-video-reupload/route.ts` — Batch size increased to 3
