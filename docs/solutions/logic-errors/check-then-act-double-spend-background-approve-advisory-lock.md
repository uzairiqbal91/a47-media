---
title: "A check-then-act gate on a background spend path lets a double-click charge twice — serialize the spend with an advisory lock, and treat contention as a no-op"
date: 2026-07-13
module: reels
problem_type: logic_error
component: background_job
severity: high
symptoms:
  - "Double-clicking Approve on a paper-explainer contact sheet submits two full Seedance clip batches (double credit charge)"
  - "The second broll_generation_ids write overwrites the first, so the first batch's clips are orphaned — paid for, never referenced, never refunded"
  - "The route's `if (status !== 'awaiting_review') 409` check and the background re-read both pass because neither writes the status before the spend"
root_cause: async_timing
resolution_type: code_fix
related_components:
  - "src/lib/reel/process-paper-explainer.ts"
  - "src/app/api/reels/[id]/approve-stills/route.ts"
  - "src/lib/api/advisory-lock.ts"
tags:
  - concurrency
  - double-spend
  - check-then-act
  - advisory-lock
  - after
  - idempotency
  - credits
---

# A check-then-act gate doesn't stop a concurrent double-spend on a background path

## Problem
Approving the paper-explainer contact sheet spends real credits on Seedance hero clips. The approve route did a **read-then-check** on status and then scheduled the spend in a Next.js `after()` background task; the background function re-read the status but only flipped it to `generating_assets` **after** it had already spent. Two concurrent approvals (a double-click) therefore both saw `awaiting_review`, both passed, and both spent — a double charge, with the second write orphaning the first batch's clips.

## Symptoms
- Double-click on Approve → two Seedance clip batches submitted → credits charged twice.
- The second `broll_generation_ids` write clobbers the first, so the first batch is orphaned (charged, rendered, referenced by no reel, never refunded).
- Nothing in the code path is atomic: `POST /api/reels/[id]/approve-stills` checks `if (reel.status !== 'awaiting_review') 409` (`src/app/api/reels/[id]/approve-stills/route.ts:27`), then `after(() => approvePaperExplainerStills(...))` (line 31); the background body re-reads status but writes `generating_assets` only at the end, after `generatePaperClips` spends.

## What Didn't Work
- **The status re-read inside the background task.** `if (reel.status !== 'awaiting_review') return` reads like an idempotency guard, but it is a read, not a claim — two tasks read `awaiting_review` before either writes, so both proceed. A check-then-act sequence is not atomic no matter how many times you re-read.
- **The in-memory `inFlight` Set** used on the sibling submit path is per-lambda (per serverless instance), so it can't serialize two requests that land on different instances — inadequate for a money path.

## Solution
Serialize the spend with the repo's row-lease advisory lock, keyed on the reel id, and treat **lock contention as a no-op — not a failure** (`src/lib/reel/process-paper-explainer.ts:134`):

```ts
export async function approvePaperExplainerStills(reelId, userId, serviceClient) {
  await withAdvisoryLock(serviceClient, hashLockKey(`reel-approve:${reelId}`), async () => {
    try {
      const { data: reel } = await serviceClient.from('ugc_reels').select('reel_spec, status, publisher_id').eq('id', reelId).maybeSingle()
      if (!reel || reel.publisher_id !== userId) throw new Error('Reel not found')
      if (reel.status !== 'awaiting_review') return   // second, serialized call sees generating_assets -> no-op
      // ...generatePaperClips (the spend)...  then write broll_generation_ids + status='generating_assets'
    } catch (err) { await markFailed(serviceClient, reelId, err) }  // markFailed ONLY inside the lock
  })
  // withAdvisoryLock returns {acquired:false} on contention -> nothing runs, NOT a failure
}
```

`withAdvisoryLock` (`src/lib/api/advisory-lock.ts`) returns `{acquired:false}` on contention rather than throwing, so a losing caller does nothing. The first caller runs, spends, and writes `generating_assets`; the second — serialized behind it — re-reads `generating_assets` and returns without spending.

## Why This Works
- Only one caller can hold the lease for `reel-approve:<id>` at a time, so the spend runs at most once per approval.
- The lock composes with the existing status re-read: the lock serializes; the re-read makes the second, now-serialized call a no-op.
- Keeping `markFailed` **inside** the lock body (not in the contention path) means a lock-contention no-op can never mark a good reel `failed` — the failure-marker only fires for a real error inside the run that actually spent.

## Prevention
- **Any concurrent-safe money/spend path needs an atomic claim, not a re-read.** Either CAS the state transition (`UPDATE ... WHERE id=? AND status='awaiting_review' RETURNING id`, proceed only if a row was claimed) or wrap the spend in `withAdvisoryLock(client, hashLockKey(scope), work)`.
- **Prefer the DB-backed lease over an in-memory guard for money paths.** Module-level `Set`/`Map` guards are per serverless instance and don't serialize across instances; the row-lease on `api_lease_locks` is PostgREST/PgBouncer-safe (see [`../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md`](../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md)).
- **Treat lock contention as success-of-someone-else, never as a failure.** A `{acquired:false}` return (or a 409) means another call is handling it — do not run the error/failure path, or a double-click will flip a good row to `failed`.
- **Watch the status-write ordering.** If the state that gates re-entry is written only *after* the spend, the window between check and write is exactly the double-spend window — the lock closes it; a status flip written *before* the spend would instead risk a premature-terminal read (a different bug), so serialize rather than reorder.
