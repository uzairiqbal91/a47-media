---
title: Per-user concurrency and rate limiting for AI video generation
category: security-issues
date: 2026-03-14
status: verified
severity: high
tags: [concurrency, rate-limiting, byteplus, api-limits, user-isolation, hackathon-prep, 429-handling]
affected_modules: [src/app/api/ai-videos/route.ts, src/components/ai-videos/AiVideoStudio.tsx]
symptoms: [single user can submit unlimited concurrent videos, blocks all other users from accessing BytePlus slots, generic error message for rate limit violations, no per-user concurrency enforcement]
root_cause: No per-user concurrency or hourly rate limit checks on POST /api/ai-videos before credit deduction
---

# Per-User Concurrency and Rate Limiting for AI Video Generation

## Problem Symptom

At a 600-person hackathon sharing one BytePlus API key, one aggressive user could submit 50+ AI video generation requests in rapid succession, consuming all available BytePlus concurrent task slots and blocking every other user. When rate-limited, the UI displayed a generic "Failed to start generation" toast with no explanation of why or what the user should do.

Two distinct problems:

1. **Server**: No per-user guards existed between authentication and credit deduction. The API accepted unlimited concurrent submissions and unlimited hourly volume from any authenticated user.
2. **Client**: The `handleSubmit` in `AiVideoStudio.tsx` had a 402 handler (insufficient credits) but fell through to a generic `!res.ok` catch-all for 429 responses.

## Investigation Steps

1. Reviewed `POST /api/ai-videos/route.ts` flow: auth → validation → stale cleanup → credit deduction → insert → submit. No per-user throttling at any point.
2. Checked existing rate limit in `src/app/api/generate-image/route.ts` (lines 15-53) — uses in-memory `Map<userId, {count, resetAt}>` which resets on every Vercel cold start and isn't shared across isolates. Unreliable for expensive video operations.
3. Found existing composite index `idx_ai_video_gens_rate_limit` on `(publisher_id, status, created_at DESC)` — DB-backed count queries would be efficient with zero schema changes.
4. Reviewed content route concurrency pattern in `src/app/api/runs/[id]/content/route.ts:216-227` as precedent for DB-backed concurrency checks.
5. Confirmed client-side `handleSubmit` had no 429-specific handler between the 402 handler and generic `!res.ok` fallback.

## Root Cause Analysis

**No per-user concurrency or rate limit checks existed on POST /api/ai-videos.** The only financial constraint was the atomic `deduct_credits` RPC (402 response), which prevents overspending but does not prevent one well-funded user from monopolizing shared BytePlus infrastructure. Credits are per-user; concurrent task slots are shared across all 600 users.

## Working Solution

### Step 1: Per-user concurrency limit (server)

Inserted after `cleanupStaleJobs()` and quantity extraction, before credit deduction in `src/app/api/ai-videos/route.ts`:

```typescript
// Per-user concurrency limit — reject if active + requested would exceed max
// Configurable via env var, default 2. Fail-open if count query errors (null).
const maxConcurrent = Number(process.env.MAX_USER_CONCURRENT_JOBS ?? 2)
const { count: activeCount } = await serviceClient
  .from('ai_video_generations')
  .select('*', { count: 'exact', head: true })
  .eq('publisher_id', user.id)
  .in('status', ['pending', 'processing', 'downloading'])

if (activeCount !== null && activeCount + quantity > maxConcurrent) {
  return NextResponse.json(
    {
      error: activeCount >= maxConcurrent
        ? `You already have ${activeCount} video${activeCount !== 1 ? 's' : ''} generating. Please wait for one to finish.`
        : `You have ${activeCount} active and requested ${quantity}. Maximum ${maxConcurrent} concurrent videos allowed.`,
    },
    { status: 429 }
  )
}
```

Uses `head: true` with `count: 'exact'` for efficient counting without fetching rows. Includes `quantity` in the comparison (`activeCount + quantity > maxConcurrent`) so batch of 4 is correctly rejected even when activeCount is 0 (0+4 > 2).

### Step 2: Per-user hourly rate limit (server)

Inserted immediately after the concurrency check, still before credit deduction:

```typescript
// Per-user hourly rate limit — reject if recent + requested would exceed max
// Counts video rows (not API calls), so quantity=4 counts as 4.
const maxHourly = Number(process.env.MAX_USER_HOURLY_VIDEOS ?? 50)
const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
const { count: recentCount } = await serviceClient
  .from('ai_video_generations')
  .select('*', { count: 'exact', head: true })
  .eq('publisher_id', user.id)
  .gte('created_at', oneHourAgo)

if (recentCount !== null && recentCount + quantity > maxHourly) {
  return NextResponse.json(
    { error: `You've hit the hourly limit (${maxHourly} videos). Please wait before generating more.` },
    { status: 429 }
  )
}
```

Counts all video rows created in the last hour regardless of status (completed, failed, cancelled all count). Prevents circumventing the limit by cancelling jobs.

### Step 3: 429-specific toast handler (client)

Inserted in `src/components/ai-videos/AiVideoStudio.tsx` between the 402 handler and the generic `!res.ok` fallback:

```typescript
if (res.status === 429) {
  const { error } = await res.json().catch(() => ({ error: 'Too many requests' }))
  toast.error(error ?? 'Too many requests', {
    description: 'Check your active videos in the panel on the right.',
  })
  return
}
```

Defensive `.catch()` fallback if response body cannot be parsed. Toast title shows the server's specific error message. Description directs user to the right panel where active jobs are visible. Form stays populated after 429 (user can retry without re-entering prompt).

## Key Design Decisions

**DB-backed, not in-memory**: The image generation route uses an in-memory `Map` for rate limiting — resets on Vercel cold start, not shared across isolates. For AI videos (expensive, shared BytePlus quota), the limit must survive cold starts. The existing composite index covers both queries efficiently. Zero schema changes.

**Fail-open on query error**: If count query returns `null` (DB error), the check is skipped. Matches existing content route pattern. Worst case is temporary over-concurrency, not financial loss (credits still gated by atomic RPC).

**Batch quantity interaction**: Both checks use `count + quantity > limit` rather than `count >= limit`. Examples with maxConcurrent=2: 0 active + quantity=4 → rejected (0+4>2); 1 active + quantity=1 → allowed (1+1=2, not >2). Error message is context-aware.

**Check ordering**: stale cleanup → quantity extraction → concurrency check → rate limit → credit deduction. Stale rows don't inflate counts, rejected users are never charged.

**TOCTOU race accepted**: Two concurrent POSTs could both pass. Advisory-level enforcement, acceptable for hackathon scale. A stored procedure that wraps the whole check-and-claim in ONE `.rpc()` call would fix it, but is YAGNI. (Naive `pg_advisory_lock` + later `pg_advisory_unlock` via two separate `.rpc()` calls would NOT fix it — Supabase JS goes through PostgREST/PgBouncer with no session affinity between calls, so the unlock lands on a different backend and the lock leaks. See [`docs/solutions/integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md`](../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md). If you do reach for a lock, use the row-lease pattern documented there.)

**Configurable via env vars**: `MAX_USER_CONCURRENT_JOBS` (default 2) and `MAX_USER_HOURLY_VIDEOS` (default 50). Change in Vercel dashboard → redeploy → takes effect on next cold start. No code change needed.

## Prevention Strategies

### Checklist for Adding Rate Limits to New API Routes

- [ ] Identify capacity constraints (provider limits, VPS slots, cost per operation)
- [ ] Set user-facing limits (concurrency, hourly rate)
- [ ] Choose strategy: in-memory (unreliable on serverless) vs DB-backed (reliable)
- [ ] Enforce limits BEFORE side effects (credit deduction, external API calls)
- [ ] Return 429 with descriptive message (not generic error)
- [ ] Handle 429 specifically in the client UI
- [ ] Make limits configurable via env vars
- [ ] Ensure DB indices exist for limit queries
- [ ] Document fail-open vs fail-closed behavior

### Known Limitations

- **TOCTOU race**: Two concurrent POSTs can both pass. Advisory-level only. If a real fix is needed, use a single-RPC stored procedure that atomically checks and claims, OR the row-lease pattern (see [`integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md`](../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md)). Do NOT reach for `pg_advisory_lock` over Supabase JS — it leaks under PostgREST pool routing.
- **Fail-open**: DB error → request proceeds. Acceptable because credits are still gated atomically.
- **Sliding window**: Rate limit uses "last 60 minutes from now", not fixed hourly buckets. A burst at minute 0 blocks until minute 60.

## Test Scenarios

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Submit 3rd video with 2 active | 429 with concurrency message |
| 2 | Submit quantity=4 with 0 active | 429 (0+4 > 2) |
| 3 | Submit quantity=1 with 1 active | 201 (1+1 = 2, allowed) |
| 4 | Complete 1 of 2 active, submit new | 201 (slot freed) |
| 5 | Submit 51st video in 1 hour | 429 with hourly message |
| 6 | Different user submits while user A is at limit | 201 (isolated) |
| 7 | DB timeout on count query | Request proceeds (fail-open) |
| 8 | Stale job (>30 min) present | Cleaned up first, doesn't inflate count |

## Configuration Guide

```bash
# Per-user concurrency limit (default 2)
MAX_USER_CONCURRENT_JOBS=2

# Per-user hourly rate limit (default 50)
MAX_USER_HOURLY_VIDEOS=50
```

- **Increase concurrent to 5**: Set `MAX_USER_CONCURRENT_JOBS=5` in Vercel dashboard, redeploy
- **Disable rate limit**: Set `MAX_USER_HOURLY_VIDEOS=99999` (no code-level disable flag)
- **No env var set**: Code defaults to 2 concurrent / 50 hourly — safe out of the box

## References

### Direct Prerequisites
- `docs/solutions/logic-errors/worker-reporterror-missing-status-update-blocks-concurrency.md` — Stale rows blocking concurrency slots
- `docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md` — Atomic credit deduction (402 response)
- `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` — Stale cleanup, pagination, poll debounce patterns

### Design Documents
- `docs/brainstorms/2026-03-14-graceful-429-handling-brainstorm.md` — Feature brainstorm with key decisions
- `docs/plans/2026-03-14-feat-graceful-429-concurrency-rate-limit-plan.md` — Implementation plan with check order and batch interaction matrix

### Related Patterns
- `docs/solutions/integration-issues/byteplus-omnihuman-429-concurrency-limit-timeout.md` — BytePlus 429 from orphaned tasks
- `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md` — CAS concurrency control on status transitions
- `docs/hackathon.md` (line 415) — Concurrency limit rationale with math

### Existing Patterns Referenced
- `src/app/api/runs/[id]/content/route.ts:216-227` — DB-backed concurrency check (3 concurrent content outputs)
- `src/app/api/generate-image/route.ts:15-53` — In-memory rate limit (NOT the pattern to follow)
