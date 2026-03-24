---
title: "feat: Add per-user concurrency limit, rate limit, and graceful 429 UI"
type: feat
status: active
date: 2026-03-14
---

# feat: Add Per-User Concurrency Limit, Rate Limit, and Graceful 429 UI

## Overview

Add two server-side guards to `POST /api/ai-videos` — a per-user concurrency limit (max 2 active jobs) and a per-user rate limit (50 videos/hr) — plus a 429-specific toast handler in `AiVideoStudio.tsx`. Both limits run before credit deduction so rejected users are never charged.

## Problem Statement

Without limits, one aggressive user at the 600-person hackathon can submit 50 videos and hold all of BytePlus's concurrent task slots, blocking everyone else. The hourly rate limit prevents scripted spam. Currently, neither limit exists and the UI shows a generic "Failed to start generation" for any non-402 error.

## Proposed Solution

### Server: Two checks in POST /api/ai-videos/route.ts

Insert between `cleanupStaleJobs()` (line 142) and quantity extraction (line 145):

**Check 1 — Concurrency limit:**
```typescript
// src/app/api/ai-videos/route.ts (after cleanupStaleJobs, before quantity extraction)

const maxConcurrent = Number(process.env.MAX_USER_CONCURRENT_JOBS ?? 2)

const { count: activeCount } = await serviceClient
  .from('ai_video_generations')
  .select('*', { count: 'exact', head: true })
  .eq('publisher_id', user.id)
  .in('status', ['pending', 'processing', 'downloading'])

// Fail-open: if count query errors (null), allow through
if (activeCount !== null && activeCount >= maxConcurrent) {
  return NextResponse.json(
    { error: `You already have ${activeCount} videos generating. Please wait for one to finish.` },
    { status: 429 }
  )
}
```

**Note on batch quantity**: The concurrency check uses `activeCount >= maxConcurrent` (not `activeCount + quantity`). This is because quantity is extracted AFTER this check (line 145). To include batch quantity in the check, we'd need to reorder. However, the simpler approach is: check current active first, then after quantity is extracted, check `activeCount + quantity > maxConcurrent`:

```typescript
// After quantity extraction (line 145)
if (activeCount !== null && activeCount + quantity > maxConcurrent) {
  return NextResponse.json(
    {
      error: activeCount >= maxConcurrent
        ? `You already have ${activeCount} videos generating. Please wait for one to finish.`
        : `You have ${activeCount} active and requested ${quantity}. Maximum ${maxConcurrent} concurrent videos allowed.`,
    },
    { status: 429 }
  )
}
```

**Check 2 — Rate limit:**
```typescript
const maxHourly = Number(process.env.MAX_USER_HOURLY_VIDEOS ?? 50)

const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
const { count: recentCount } = await serviceClient
  .from('ai_video_generations')
  .select('*', { count: 'exact', head: true })
  .eq('publisher_id', user.id)
  .gte('created_at', oneHourAgo)

if (recentCount !== null && recentCount >= maxHourly) {
  return NextResponse.json(
    { error: `You've hit the hourly limit (${maxHourly} videos). Please wait before generating more.` },
    { status: 429 }
  )
}
```

### Client: 429 toast handler in AiVideoStudio.tsx

Insert between the 402 handler (line 134) and the generic `!res.ok` handler (line 136):

```typescript
if (res.status === 429) {
  const { error } = await res.json().catch(() => ({ error: 'Too many requests' }))
  toast.error(error ?? 'Too many requests', {
    description: 'Check your active videos in the panel on the right.',
  })
  return
}
```

## Technical Considerations

### Check Order

```
1. Auth
2. Input validation
3. cleanupStaleJobs()          ← existing (cleans stale rows, frees concurrency slots)
4. Concurrency count query     ← NEW
5. Quantity extraction          ← existing (clamped 1-4)
6. Concurrency + quantity check ← NEW (activeCount + quantity > limit)
7. Rate limit count query       ← NEW
8. Rate limit + quantity check  ← NEW (recentCount + quantity > limit)
9. Credit deduction             ← existing (never reached if 429)
10. Batch insert                ← existing
11. Provider submission         ← existing
```

### Why DB-backed, not in-memory

The `generate-image` route uses in-memory rate limiting (`Map<userId, {count, resetAt}>`). This resets on every Vercel cold start and isn't shared across isolates. For AI videos (expensive, shared BytePlus quota), the rate limit must be reliable. The existing composite index `idx_ai_video_gens_rate_limit` on `(publisher_id, status, created_at DESC)` already covers both queries efficiently.

### TOCTOU Race Condition (Accepted)

Two concurrent POSTs from the same user could both read `activeCount=1`, both pass, and both insert — resulting in 3 active. This is the same advisory-level enforcement as the content route. Acceptable for hackathon scale. A Postgres advisory lock or stored procedure would fix it but is YAGNI for now.

### Fail-Open on Query Error

If the count query returns `null` (DB error), the check is skipped and the request proceeds. This matches the content route pattern (line 222). Credits are still gated by the atomic `deduct_credits` RPC, so the worst case is temporary over-concurrency, not financial loss.

### Batch Quantity Interaction

- User has 0 active, submits quantity=2 → 0+2=2, ALLOWED
- User has 0 active, submits quantity=4 → 0+4=4 > 2, REJECTED (429)
- User has 1 active, submits quantity=1 → 1+1=2, ALLOWED
- User has 1 active, submits quantity=2 → 1+2=3 > 2, REJECTED (429)
- User has 2 active, submits quantity=1 → 2+1=3 > 2, REJECTED (429)

Rate limit works the same way: `recentCount + quantity > maxHourly`.

### Orphaned Frame Uploads

If a user uploads frames then gets 429, the frames remain in storage. This is a known minor leak (max 8MB per attempt). Acceptable for hackathon. Can add a cleanup cron post-hackathon.

## Files Changed

| File | Change |
|------|--------|
| `src/app/api/ai-videos/route.ts` | Add concurrency + rate limit checks before credit deduction |
| `src/components/ai-videos/AiVideoStudio.tsx` | Add 429-specific toast handler |

**No new files. No new DB tables or migrations. No new dependencies.**

## Acceptance Criteria

- [ ] User with 2 active jobs (any combo of pending/processing/downloading) gets 429 on submit
- [ ] User with 0 active, submitting quantity=4, gets 429 (0+4 > 2)
- [ ] User with 1 active, submitting quantity=1, succeeds (1+1 = 2)
- [ ] User with 50+ videos created in last hour gets 429 on submit
- [ ] Rate limit counts video rows, not API calls (quantity=4 counts as 4)
- [ ] Both checks run BEFORE credit deduction (no unnecessary refund path)
- [ ] Stale jobs cleaned up before concurrency check (stale rows don't inflate count)
- [ ] 429 toast shows the specific error message from the API (not generic "Failed")
- [ ] 429 toast description says "Check your active videos in the panel on the right."
- [ ] Form stays populated after 429 (user can retry without re-entering prompt)
- [ ] Count query error (null) → fail-open, request proceeds
- [ ] `MAX_USER_CONCURRENT_JOBS` env var (default 2) changes limit without code change
- [ ] `MAX_USER_HOURLY_VIDEOS` env var (default 50) changes limit without code change
- [ ] `npm run build` passes

## References

- **Brainstorm**: `docs/brainstorms/2026-03-14-graceful-429-handling-brainstorm.md`
- **Hackathon doc**: `docs/hackathon.md` (concurrency limit rationale at line 415)
- **Existing concurrency pattern**: `src/app/api/runs/[id]/content/route.ts:216-227`
- **Existing rate limit pattern**: `src/app/api/generate-image/route.ts:15-53` (in-memory — NOT the pattern to follow)
- **Credit deduction pattern**: `src/app/api/ai-videos/route.ts:157-175`
- **402 toast pattern**: `src/components/ai-videos/AiVideoStudio.tsx:128-134`
- **DB index**: `idx_ai_video_gens_rate_limit` on `(publisher_id, status, created_at DESC)` — already exists
- **Past solution**: `docs/solutions/logic-errors/worker-reporterror-missing-status-update-blocks-concurrency.md` — stale rows blocking concurrency slots
