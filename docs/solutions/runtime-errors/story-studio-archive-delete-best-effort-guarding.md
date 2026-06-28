---
title: "Best-effort archive-on-delete silently became blocking/fatal on a Vercel DELETE route"
date: "2026-06-24"
category: runtime-errors
module: "story-studio/delete-routes"
problem_type: runtime_error
component: background_job
symptoms:
  - "DELETE /api/story-studio/projects/[id] returned HTTP 500 when the pre-delete storage-path read threw a transient Supabase error — and the project row was NOT deleted, even though deleting was the user's whole intent"
  - "Large project deletes (~80+ storage objects) hit a Vercel 504 AFTER the row had already been deleted, because the archive moves ran serially past the route's maxDuration; the client saw a timeout and could retry against a now-missing row"
  - "createServiceClient() / archive failures were swallowed by an outer .catch(() => {}) with zero log output — the feature was undebuggable in production"
root_cause: async_timing
resolution_type: code_fix
severity: high
related_components:
  - service_object
  - database
tags:
  - story-studio
  - archive-storage
  - best-effort
  - supabase-storage
  - vercel-timeout
  - error-handling
  - delete-route
  - async
---

# Best-effort archive-on-delete silently became blocking/fatal on a Vercel DELETE route

## Problem

An "archive-on-delete" feature was added to Story Studio's project/shot DELETE routes (Next.js App Router on Vercel + Supabase): instead of orphaning storage objects, a delete *moves* the media (keyframes, refs, motion boards, clips, narration WAVs) under an `archive/` prefix so it stays recoverable. It was *intended* to be best-effort — a delete should never fail because cleanup hiccuped — but three implementation details quietly broke that contract. One made cleanup a fatal precondition for the delete; one let cleanup blow the serverless time budget after the row was already gone; one hid every failure.

## Symptoms

- **500 on a transient read.** `DELETE /api/story-studio/projects/[id]` returned 500 when the pre-delete path-collection read threw — and the row was never deleted. A "best-effort archive" had become a hard gate in front of the user's actual intent.
- **504 after the row was deleted.** A large project (~80+ storage objects: 20 shots × 4 paths + narration WAVs + refs) ran its archive moves serially — each a Supabase Storage REST round-trip — *after* the committed row delete, exceeding `maxDuration=30` → Vercel 504. The client saw an error/timeout and might retry against a row that no longer existed.
- **No log signal.** The outer `.catch(() => {})` swallowed everything, including a `createServiceClient()` throw on missing env. Undebuggable in prod.

## What Didn't Work

- **"Best-effort" by outer catch alone.** The archive call was wrapped in `.catch(() => {})`, but the `collectProjectStorageItems(...)` read sat *outside* that catch and *before* the row delete — so a read error propagated as an unhandled 500 before the route's primary work even started. The best-effort wrapper protected the wrong half.
- **Reading cleanup targets with the RLS/user client.** `collectProjectStorageItems` was passed the user-scoped client. RLS confines it to owned rows today (correct results), but a future RLS tightening could silently return a *truncated* list → partial archival, no error, stranded files.
- **Serial `for...await` over remote calls.** Each `move()` is a network round-trip; running 80+ of them sequentially on the critical path guaranteed a maxDuration breach on big projects.

## Solution

### (a) Guard the pre-delete read + use the service client

```ts
// before — an unguarded read in front of the delete; RLS client
const storageItems = await collectProjectStorageItems(supabase, id)
// ... row delete ... archive

// after — read can't block the delete; service client sees the full set
const serviceClient = await createServiceClient()
const storageItems = await collectProjectStorageItems(serviceClient, id).catch(() => [])
// ... row delete ... archive
```

### (b) Parallelize the moves with `Promise.allSettled`

```ts
// before — serial round-trips on the critical path
for (const { bucket, path } of items) {
  if (!path || path.startsWith(ARCHIVE_PREFIX)) continue
  await serviceClient.storage.from(bucket).move(path, `${ARCHIVE_PREFIX}${path}`)
}

// after — concurrent; never rejects; per-item failures isolated
await Promise.allSettled(
  items.map(async ({ bucket, path }) => {
    if (!path || path.startsWith(ARCHIVE_PREFIX)) return
    const { error } = await serviceClient.storage.from(bucket).move(path, `${ARCHIVE_PREFIX}${path}`)
    if (error) console.error('[story-studio] archive move failed', { bucket, path, error: error.message })
  }),
)
```

Wall-time drops from O(assets) to ~one round-trip. The project route's `maxDuration` was also raised `30 → 60` for headroom.

### (c) Log the outer catch instead of swallowing

```ts
// before
await archiveStoryStorage(serviceClient, storageItems).catch(() => {})
// after — best-effort for the caller, visible to operators
await archiveStoryStorage(serviceClient, storageItems).catch(err =>
  console.error('[story-studio] archive project storage failed', err))
```

Files: `src/lib/story-studio/archive-storage.ts`, `src/app/api/story-studio/projects/[id]/route.ts`, `src/app/api/story-studio/shots/[id]/route.ts`. (Found by a multi-agent code review — reliability, performance, and maintainability independently converged on the archive path.)

## Why This Works

The correct execution model for best-effort cleanup bolted onto a mutation route is: **read targets → mutate → clean, where every step before/after the mutation degrades gracefully.**

- The pre-flight read degrades to `[]`, so worst case nothing is archived but the delete still succeeds — cleanup can never gate the primary mutation.
- Cleanup runs *after* the committed delete, so there is nothing to roll back regardless of outcome.
- `Promise.allSettled` over idempotent moves removes serial latency and tolerates per-item failure without aborting siblings.
- The service client is immune to RLS drift, so cleanup always sees the full path set.
- Logging preserves the best-effort contract for callers while keeping the failure observable.

## Prevention

Checklist for **best-effort cleanup bolted onto a mutation route**:

1. **Guard the pre-step read** (`.catch(() => fallback)`) so it can never block the primary mutation.
2. **Order it read → mutate → clean.** Cleanup that runs *before* commit is a precondition, not cleanup.
3. **Use the service client for cleanup reads** — RLS-scoped clients silently truncate when policy tightens.
4. **Parallelize idempotent remote calls** with `Promise.allSettled` (never rejects; isolates per-item failure).
5. **Log, don't swallow.** `.catch(() => {})` makes best-effort bugs invisible; `.catch(err => console.error(...))` keeps the contract *and* observability.
6. **Mind serverless `maxDuration`.** Post-commit cleanup still runs inside the function's billing window; if it's serial I/O, it can 504 after the mutation already succeeded. Parallelize, or — better for truly fire-and-forget work — defer it off the response path with Vercel `after()` (the codebase already uses this pattern for social posting; see Related). Raising `maxDuration` is the blunt fallback.
7. **Helper-level no-ops:** skip null and already-`archive/`-prefixed paths so partial retries are idempotent, not errors.

Test shapes (added in this fix):

- `archiveStoryStorage` with mixed valid / null / already-archived paths → resolves without throwing, skips the non-actionable entries, returns the moved count.
- `archiveStoryStorage` where one move errors → the others still complete and it never throws (`Promise.allSettled` isolation).
- (Route-level, recommended) a failing `collectProjectStorageItems` → the route still 2xx's and the row is deleted (the guard does not block the mutation).

## Related Issues

- [`integration-issues/story-studio-video-url-cdn-expiry-resync.md`](../integration-issues/story-studio-video-url-cdn-expiry-resync.md) — same Story Studio storage layer; establishes the "use the service client for storage ops, don't trust a one-time denorm" rule that this doc extends to delete routes. (Moderate overlap: shared files + prevention rules; different failure mode.)
- [`integration-issues/swap-frame-api-timeout-multi-step-pipeline.md`](../integration-issues/swap-frame-api-timeout-multi-step-pipeline.md) — same root-cause class: serial I/O steps exceeding Vercel `maxDuration` → 504.
- [`architecture-decisions/fire-and-forget-hero-image-generation.md`](../architecture-decisions/fire-and-forget-hero-image-generation.md) and the `*-direct-posting-vercel-after-pattern.md` docs — the codebase's canonical non-blocking-after-response patterns; the idiomatic home for this archive if it's ever moved fully off the response path.
- [`best-practices/loud-fallback-ci-build-time-external-fetches.md`](../best-practices/loud-fallback-ci-build-time-external-fetches.md) — same anti-pattern as symptom #3 (a swallowing catch is invisible in logs).
- Cross-link candidate: [`integration-issues/signed-url-uploads-server-side-invariants-pr-review.md`](../integration-issues/signed-url-uploads-server-side-invariants-pr-review.md) flagged "no lifecycle for reference uploads"; the archive-on-delete path is now the cleanup mechanism for that gap (refresh candidate, low priority).
- Shipped on PR #280 (merge `01bc5200`, fix commit `287aff48`).
