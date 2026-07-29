---
title: "Re-routed fallback rows are born stale: time-based recovery must age from processing_started_at, not created_at"
date: 2026-07-20
category: docs/solutions/logic-errors
module: ai-video
problem_type: logic_error
component: background_job
symptoms:
  - "A cron recovery/stale-cleanup leg fails + refunds a video row while it is still actively rendering"
  - "A moderation-fallback deliverable never appears — the row is refunded seconds after it re-routes"
  - "A successful, already-paid Gemini render is discarded (CAS miss on the completion write)"
root_cause: async_timing
resolution_type: code_fix
severity: high
related_components:
  - drain-pending-jobs
  - poll-dashscope
  - moderation-fallback
tags: [ai-video, moderation-fallback, stale-cleanup, created-at, processing-started-at, refund, cron, idempotency]
---

# Re-routed fallback rows are born stale: age recovery from processing_started_at, not created_at

## Problem
When a video generation row is **re-routed** to a new provider mid-life (the Seedance real-person
moderation fallback: Seedance 2.0 → HappyHorse → Gemini Omni), it keeps its **original `created_at`**.
Any time-based stale-cleanup or recovery leg that measures a row's age from `created_at` therefore sees
a freshly re-routed row as already-expired ("born stale") and fails + refunds it — discarding a live or
already-paid render.

## Symptoms
- A stage-2 (Gemini `google`) fallback row is failed + refunded almost immediately after it re-routes, so
  the deliverable never renders — reliably, not racily, because the row's `created_at` (from its earlier
  Seedance attempt) is essentially always older than the recovery cutoff.
- Under cron overlap, an **actively-rendering** row is killed + refunded mid-flight; the render then
  completes but its `processing → completed` write is a CAS miss, so a successful, already-paid clip is
  silently discarded (no double-charge — the user is refunded — but the video is lost and we ate the spend).

## What Didn't Work
- **Gating recovery on `created_at` alone** (`.lt('created_at', cutoff)`). This is the original, correct
  shape for a *directly-created* row (created_at ≈ pipeline entry), but it breaks the instant a row can be
  re-routed: the re-route does not reset `created_at`, so the age signal is measured from the wrong clock.
- **Mirroring the sibling `.or(processing_started_at.lt.X, and(processing_started_at.is.null, created_at.lt.X))`
  pattern verbatim.** It protects an actively-rendering row (fresh `processing_started_at`) but NOT a
  re-routed row still `pending` for its submit leg: that row has `processing_started_at = NULL` and an old
  `created_at`, so the `created_at` fallback arm still fires. Excluding rows owned by another leg is the
  missing half.

## Solution
Age the **current attempt** from `processing_started_at` (stamped when a leg claims the row), and exclude
rows still owned by their submit leg from the `created_at` fallback. In `recoverStuckGoogleJobs`
(`src/lib/ai/drain-pending-jobs.ts`):

```ts
// before — born-stale: a re-routed row is immediately older than the created_at cutoff
.eq('provider', 'google')
.in('status', ['pending', 'processing', 'downloading'])
.lt('created_at', cutoff)

// after — age the current attempt from processing_started_at; the created_at fallback covers
// only stage-0/1 directly-picked rows (no clock yet), never stage-2 rows owned by the submit leg
.eq('provider', 'google')
.in('status', ['pending', 'processing', 'downloading'])
.or(
  `processing_started_at.lt.${cutoff},and(processing_started_at.is.null,fallback_stage.lt.2,created_at.lt.${cutoff})`,
)
```

Two facts make this correct:
- `attemptModerationFallback` (`src/lib/ai/moderation-fallback.ts`) sets `processing_started_at: null` on
  re-route, so a re-routed row has no clock while `pending`.
- `submitGoogleFallbackJobs` (`src/lib/ai/submit-google-fallback.ts`) CAS-claims `pending → processing` and
  stamps a fresh `processing_started_at`, and it *always* terminalizes each stage-2 row on its turn (render
  → `completed`, or chain-exhausted → fail + refund). So excluding stage-2 `pending` rows from recovery
  cannot strand them.

The `.or(...)` form is the same one already proven in prod in `src/app/api/cron/poll-dashscope/route.ts`
(the DashScope stale-cleanup leg), which fixed the identical hazard for HappyHorse re-routes.

## Why This Works
`created_at` answers "when was this row born", but a re-routed row's *current provider attempt* began at
the re-route, not at birth. `processing_started_at` is the per-attempt clock, so measuring age from it (with
`created_at` as a fallback only for rows that never got a clock) makes "how long has THIS attempt run"
the signal — which is what a stale-cleanup actually wants. The `fallback_stage < 2` guard on the
`created_at` arm encodes ownership: a stage-2 `pending` row belongs to `submitGoogleFallbackJobs`, so
recovery must not race it.

## Prevention
- **When a row can be re-routed/retried in place, never measure attempt age from `created_at`.** Add or
  reuse a per-attempt timestamp (`processing_started_at`) and clear it on re-route; every stale-cleanup,
  timeout, and recovery leg for that table must age from it, with `created_at` only as a fallback for rows
  that never started an attempt.
- **When adding a new leg that re-routes rows, audit every existing timeout/recovery query on that table.**
  This bug was introduced by adding the google fallback leg while one of three age-checks
  (`recoverStuckGoogleJobs`) still used `created_at`; the sibling checks in `poll-dashscope` and the drain
  claim were already fixed. A `grep` for `created_at` age comparisons on the affected table catches the miss.
- **A row owned by one leg's throughput budget (e.g. 1/run) must be excluded from a sibling leg's recovery**,
  or the two race — one renders while the other refunds. Gate on the ownership column (`fallback_stage`).
- **Regression test the query contract, not just the happy path.** Because the filter is a PostgREST `.or()`
  string, a unit test that captures the `.or()` argument and asserts it contains `processing_started_at.lt`,
  `processing_started_at.is.null`, and `fallback_stage.lt.2` (and is *not* a bare `created_at.lt.`) pins the
  fix cheaply (see `src/lib/ai/__tests__/recover-stuck-google.test.ts`).

## Related Issues
- Shipped in PR #397 (`feat/ai-video: auto-fallback on Seedance real-person moderation`).
- Sibling prod-proven pattern: `src/app/api/cron/poll-dashscope/route.ts` stale-cleanup `.or(...)`.
- [webhook-poll-race-cas-idempotency-downloading-status](webhook-poll-race-cas-idempotency-downloading-status.md) — the CAS `processing → downloading` claim that keeps recovery and completion from double-processing a row.
- [deduct-first-billing-crash-window-heal-pre-link-dedupe-id](deduct-first-billing-crash-window-heal-pre-link-dedupe-id.md) — the deduct/refund idempotency that makes a premature refund non-double-spending (but still loses the deliverable).
- [A liveness guard must read evidence that survives the transitions it is trying to detect](../conventions/a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md) — the sibling failure one level up. The Prevention above gets you the right clock (a per-attempt timestamp); that doc is the case where the right clock still failed, because a legitimate write on the same transition *erased* it. "Choose the right clock" and "check what erases the clock you chose" are separate, individually load-bearing rules.
