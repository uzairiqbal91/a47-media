---
title: "A one-shot per-row refund guard makes a partial refund and a full refund mutually exclusive"
date: 2026-08-02
category: conventions
module: credits
problem_type: convention
component: payments
severity: high
related_components:
  - background_job
  - service_object
applies_when:
  - "adding a second refund path (reconcile, delta-refund, partial-refund) to a row that already has a one-shot refund guard"
  - "billing 'cap upfront, refund the delta after the real outcome is known' (Gemini Omni, Kling Motion Control)"
  - "a cron/webhook pair can both reach a completion row and one of them calls a reconcile/refund helper without checking the completion result"
  - "reviewing any code that reads credit_cost after a partial refund may already have lowered it"
tags:
  - credits
  - refunds
  - idempotency
  - one-shot-guard
  - silent-money-loss
  - kling-motion-control
  - gemini-omni
  - eng-205
---

# A one-shot refund guard silently forfeits the rest of a partial refund

## Context

A user submits a Kling Motion Control video job. The route charges 30 credits upfront — the
worst case for the requested orientation — because Kling bills by *output* duration and the
real output length isn't knowable until the model has run. The generation "completes", but
the completion turns out not to be usable (`handleVideoCompletion` reports `success: false`).
The user is charged 30 credits, gets no working video, and the ledger shows a refund of only
part of that 30. Nothing in the logs, alerts, or the credits table says a refund was skipped;
the wallet is simply short, permanently, with no trace of why.

Found and fixed during multi-agent review of PR #483 (ENG-205, Kling as a fourth video
provider), in that PR's review-hardening commit `168888aa`. The defect never shipped
un-hidden — all four Kling models ship `hidden: true` pending
[the live-validation runbook](../../runbooks/kling-live-validation.md) — so no production
user was actually shorted. But the path was live on `main` until the fix, and the shape is
reachable by any future cap-then-reconcile billing added to this codebase.

> **Provenance note.** This doc was written from a branch predating the PR #483 merge, so
> `src/lib/ai/kling-reconcile.ts`, `src/app/api/cron/poll-kling/route.ts`, the runbook linked
> above, and commit `168888aa` all resolve on `main` but not on every older checkout. The
> guard itself (`refund_credits()`) and `src/lib/credits/refund-video-credits.ts` predate
> Kling and resolve everywhere — the invariant does not depend on the Kling files.

## Guidance

**A one-shot, row-keyed refund guard makes a partial refund and a full refund mutually
exclusive.** Spending the partial one on an unconfirmed outcome silently forfeits the
remainder of the user's money.

The guard lives in `refund_credits()`,
`supabase/migrations-archive/20260312_ai_video_credits_review_fixes.sql:41-46`:

```sql
IF p_video_gen_id IS NOT NULL THEN
  UPDATE public.ai_video_generations
  SET credits_refunded = true
  WHERE id = p_video_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
  IF NOT FOUND THEN RETURN -1; END IF;
END IF;
```

Note exactly what it CASes on: `id` (the row) and `credits_refunded` (a boolean). It has no
idea how much was refunded, why, or by which caller. The first call that flips
`credits_refunded` from `false` to `true` wins, full stop — every subsequent call for that
row, regardless of amount or reason, gets `-1` back forever.

The TypeScript wrapper treats `-1` as a normal, silent no-op —
`src/lib/credits/refund-video-credits.ts:48-51`:

```ts
if (newBalance === -1) {
  // Already refunded — idempotent, not an error (and never an alert)
  return false
}
```

That comment is correct for the guard's original purpose: suppressing a genuine double-refund
(webhook and poll cron racing to refund the same failure) *should* be silent, because the
first refund already made the user whole. The bug is that a *different, smaller* refund now
hits the same guard and gets the identical silent treatment — except this time the user is
**not** made whole, and nothing distinguishes the two cases from the caller's side.

`refund_credits()` was written to make refunds **idempotent**, not to **arbitrate between two
different refunds**. Add a second, partial refund path to a row that already carries this
guard and the two contend for one flag; whichever fires first silently consumes it.

### The concrete arithmetic

```
1. Route charges 30 credits upfront (orientation cap). credit_cost = 30.
2. Provider reports completion. poll-kling claims the row (CAS processing -> downloading)
   and calls handleVideoCompletion — but discards the result (the pre-fix bug).
3. reconcileKlingCompletion runs unconditionally: observed output was short, so it refunds
   22 via refund_credits(..., p_video_gen_id=row.id). The guard CASes credits_refunded
   false -> true and succeeds. credit_cost is written down to 8.
4. But handleVideoCompletion had actually FAILED — the "completion" wasn't real. The row
   should be marked failed and refunded IN FULL.
5. The failure path (or a later stale sweep) reads credit_cost — now 8, not 30 — and calls
   refund_credits() again for 8.
6. The guard sees credits_refunded already true, returns -1.
7. refundVideoCredits() treats -1 as benign: returns false, logs nothing, alerts nothing.
8. Net: user paid 30, got back 22, is out 8 credits with zero trace of why.
```

The shortfall is always `credit_cost` as it stood when the partial refund fired.

### Why the happy path is fine

`reconcileKlingCompletion` is documented to run only after the row is completed (post-CAS,
single winner), so its refund "can never race a failure refund". At the correct call sites —
`src/app/api/cron/poll-dashscope/route.ts` (gates on `completionResult.success`) and,
post-fix, both `poll-kling` and `webhook/kling-video` — the reconcile only runs when the
completion genuinely succeeded. The row is then truly `completed`, no later refund is ever
expected, and the guard does exactly its job: stopping a webhook/poll race from
double-refunding the *same* amount.

The guard isn't broken. It is being asked a question — "has this row's refund already
happened?" — that has one true/false answer, by two callers who mean two different amounts.

## Why This Matters

- **The failure is invisible by construction.** The wrapper's own comment says the `-1`
  sentinel is "not an error (and never an alert)". Correct for the designed case — and it
  means a colliding partial refund produces identical silence. No log line, no alert, no
  metric distinguishes "double-refund correctly suppressed" from "user was shorted 8 credits".
- **It compounds with any future partial-refund feature.** Cap-then-reconcile billing already
  exists twice here: `reconcileGeminiCredit` (`src/lib/ai/gemini-video-provider.ts:75`) and
  `reconcileKlingCompletion` (`src/lib/ai/kling-reconcile.ts`). Both are safe *today* only
  because both are gated on a verified success. The next person to add a third inherits these
  per-row semantics whether they know it or not.
- **It is a money bug, not a UX bug.** Nothing surfaces a "partial refund, remainder
  forfeited" state to the user or to staff.

## When to Apply

Any time you touch a row that already has a one-shot refund guard **and** you are adding a
second thing that also refunds against that row:

- Adding "cap upfront, reconcile to actual" billing for a new provider or model tier.
- Adding any path that reads `credit_cost` after another path may have mutated it — a partial
  refund lowers `credit_cost` as a side effect, so a stale read of the pre-refund value is a
  related hazard worth checking at the same time.
- Reviewing a cron/webhook pair where one leg calls a reconcile/refund helper: verify it gates
  on the same verified-success signal the other leg uses, **not** on the row's status alone.
  A CAS on `status` proves you won the *claim*; it says nothing about whether the underlying
  operation succeeded. Status and completion result are two different facts, and only the
  second licenses spending the one-shot refund.

## Examples

**The defect** (`src/app/api/cron/poll-kling/route.ts`, pre-`168888aa`):

```ts
await handleVideoCompletion(client, row, state.videoUrl, 'poll')
// Post-CAS — this leg won the claim.
await reconcileKlingCompletion(client, row, row.model as string, resolutionFromOptions(row.options), state.durationSec)
completed++
```

The completion result is discarded — and is then followed by an unconditional reconcile.

Be precise about which half is the defect. Discarding the result is common: of the six
`handleVideoCompletion` call sites, `poll-byteplus` discards it too, and that is **inert**
there because no reconcile follows it — the only cost is a row that can strand rather than
retry. What made `poll-kling` a *money* bug is the pairing: **discard the result, then spend
the one-shot refund anyway.** Its own webhook sibling already gated on `result.success`, and
`poll-dashscope` already gated on `completionResult.success`, so the correct pattern existed
in the same codebase — the reconcile-bearing leg was the one that didn't follow it.

**The fix** (`168888aa`, merged via PR #483):

```ts
const completion = await handleVideoCompletion(client, row, state.videoUrl, 'poll')
if (completion.success) {
  // The success gate is load-bearing for MONEY, not just for row status: `refund_credits`
  // is ONE-SHOT per row. Reconciling a row whose completion failed would spend that single
  // refund on the duration delta, and the later failure refund of the remaining
  // `credit_cost` would silently no-op — the user eats the difference.
  await reconcileKlingCompletion(client, row, row.model as string, resolutionFromOptions(row.options), state.durationSec)
  completed++
} else if (completion.retryable) {
  await client
    .from('ai_video_generations')
    .update({ status: 'processing' })
    .eq('id', row.id).eq('status', 'downloading')
  pending++
} else {
  console.error('[poll-kling] Completion failed (non-retryable):', row.id)
  failed++
}
```

**Prevention.** Never spend the one-shot refund on an unconfirmed outcome:

1. Gate any reconcile/partial-refund call on a verified success value returned by the
   operation itself, never on the row's `status` column alone.
2. Treat "row status advanced" as insufficient evidence. The status write and the completion
   result are different facts that usually agree; code the "usually" out.
3. **This was not durably fixed at the root.** The fix is discipline at every call site, not a
   structural change. A durable fix — making `refund_credits()` idempotency amount-aware or
   per-reason rather than strictly per-row (keying on `(video_gen_id, reason)`, or tracking a
   running refunded total instead of a boolean) — was explicitly **not** done. The guard is
   still one boolean per row, and it will collide again the next time two independent refund
   paths target the same row.

**How to detect it in the wild.** Query `ai_video_generations` for rows where
`status = 'failed'` AND `credits_refunded = true`, then cross-check the matching
`credit_transactions` entries: if the refunded total is less than the row's original charge, a
partial refund landed on a row that later failed outright, and the owner was shorted the
difference with no other signal in the system.

## Related

Same RPC, same silent-swallow family — each documents a *different* way the one-shot
`p_video_gen_id` guard misfires:

- [`refund-credits-video-gen-id-table-scoped-guard-silent-noop`](../database-issues/refund-credits-video-gen-id-table-scoped-guard-silent-noop.md) — the `-1` sentinel treated as benign, triggered by a wrong-table id. Closest sibling.
- [`refund-credits-related-run-id-fk-silent-video-refund-failure`](../database-issues/refund-credits-related-run-id-fk-silent-video-refund-failure.md) — the same swallow via the `p_related_id` FK.
- [`deduct-first-billing-crash-window-heal-pre-link-dedupe-id`](../logic-errors/deduct-first-billing-crash-window-heal-pre-link-dedupe-id.md) — the guard's blind spot when there is no gen row yet to key on.

The mechanism and the pattern this learning qualifies:

- [`credit-based-billing-ai-video-generation`](../architecture-issues/credit-based-billing-ai-video-generation.md) — documents `refund_credits()`; its "prevents double-refund" line states the benefit without this one-shot corollary.
- [`gemini-edit-credit-bypass-client-duration`](../security-issues/gemini-edit-credit-bypass-client-duration.md) — the original cap-then-refund pattern Kling reused. Its "a single partial refund on success is safe" holds only when exactly one refund event is ever expected for the row.
- [`deduct-first-deadline-composition-and-refund-idempotency`](../best-practices/deduct-first-deadline-composition-and-refund-idempotency.md) — the complementary edge: *omitting* the dedupe key lets a retry double-credit. Supplying it is what makes the slot single-use, which is this doc.
