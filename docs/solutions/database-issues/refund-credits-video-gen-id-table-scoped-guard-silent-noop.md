---
title: "refund_credits p_video_gen_id is scoped to ai_video_generations — passing any other table's id silently refunds nothing"
date: 2026-06-19
category: database-issues
tags:
  - credit-billing
  - refund-credits
  - idempotency
  - story-studio
  - silent-failure
  - ai-images
severity: p1
component: "supabase refund_credits function, src/app/api/story-studio/shots/[id]/keyframe/route.ts, src/lib/story-studio/generate-image.ts"
problem_type: database_issue
module: credits / story-studio
symptoms:
  - "A refund path reports 'credit refunded' to the user but the credits balance never increases"
  - "refund_credits returns -1 (the 'already refunded' sentinel) even though the charge was never refunded before"
  - "refundVideoCredits() returns false and logs nothing — the no-op looks like normal idempotent behavior"
root_cause: >
  refund_credits' idempotency guard is hard-scoped to the ai_video_generations
  table: when p_video_gen_id IS NOT NULL it does
  `UPDATE ai_video_generations SET credits_refunded=true WHERE id=p_video_gen_id AND credits_refunded=false;
  IF NOT FOUND THEN RETURN -1`. Passing an id from any OTHER table (e.g. an
  ai_image_generations row id) never matches a row, so the function RETURNs -1
  BEFORE the `UPDATE credits SET balance = balance + p_amount` — zero credit is
  returned, no transaction is recorded, and the -1 looks identical to a
  legitimate already-refunded no-op.
resolution_type: code_fix
---

## Problem

A credit refund for a **non-video** generation (a Story Studio **image/keyframe**) was wired through `refund_credits` with `p_video_gen_id` set to the **image** generation row id (`ai_image_generations.id`). The RPC's idempotency guard only ever touches `ai_video_generations`, so the id matched nothing, the function short-circuited with `-1`, and **no credit was actually refunded** — while the API response still told the user "credit refunded, please retry."

This was introduced *as a review fix* for a different bug (keyframe save-after-charge not refunding) and was only caught because a second adversarial re-review traced the RPC body. It is the exact "user loses a credit while the message claims a refund" class the fix set out to close — reintroduced one layer down.

## Symptoms

- `refund_credits(...)` returns `-1` (the already-refunded sentinel) on the *first* refund attempt for a charge that was never refunded.
- The wrapper `refundVideoCredits()` interprets `-1` as "already refunded" and returns `false` — **silently**, no error logged.
- The user's credit balance does not change; no `credit_transactions` refund row is written.
- User-facing copy claims a refund happened.

## What Didn't Work

- **Passing the generation row id "for idempotency"** — the instinct was "key the refund to the row so it can't double-refund." Correct for *video* gens; wrong for anything else. The guard is not generic; it is a single hardcoded `UPDATE ai_video_generations`.
- **Trusting `tsc` + tests** — this is a runtime/data-shape mismatch (an id from the wrong table is still a valid `uuid`), so it type-checks and passes unit tests that mock the RPC. Only reading the actual SQL function body reveals it.

## Solution

For a **video** generation refund, pass the `ai_video_generations` row id — the guard gives you atomic once-only refunds. For **any other** credit refund (images, keyframes, references, motion boards), pass `p_video_gen_id: null`, which skips the table-scoped guard and performs an unconditional refund. Guarantee once-only by ensuring the calling branch runs at most once instead.

```ts
// ❌ WRONG — result.rowId is an ai_image_generations id; guard never matches → RETURN -1 → no refund
await serviceClient.rpc('refund_credits', {
  p_publisher_id: user.id, p_amount: 1,
  p_description: 'Story Studio refund: keyframe save failed',
  p_related_id: null,
  p_video_gen_id: result.rowId,   // image-gen id → silent no-op
})

// ✅ RIGHT — image charge: refund unconditionally (this branch runs at most once per save-failure),
// mirroring generateStoryImage's own refundQuietly()
await serviceClient.rpc('refund_credits', {
  p_publisher_id: user.id, p_amount: 1,
  p_description: 'Story Studio refund: keyframe save failed',
  p_related_id: null,
  p_video_gen_id: null,
})
```

The reference implementation for image refunds already in the codebase is `refundQuietly()` in `src/lib/story-studio/generate-image.ts`, which has always used `p_video_gen_id: null`. Match it.

## Why This Works

`refund_credits` (supabase/migrations/20260312_ai_video_credits.sql) is two-phase:

```sql
-- phase 1: idempotency guard, ONLY when a video-gen id is supplied
IF p_video_gen_id IS NOT NULL THEN
  UPDATE public.ai_video_generations
     SET credits_refunded = true
   WHERE id = p_video_gen_id AND credits_refunded = false;
  IF NOT FOUND THEN RETURN -1; END IF;   -- <-- a non-video id dies here
END IF;

-- phase 2: the actual refund
UPDATE public.credits SET balance = balance + p_amount WHERE publisher_id = p_publisher_id;
```

With `p_video_gen_id = NULL`, phase 1 is skipped entirely and phase 2 always runs. The idempotency you lose must be provided by the caller (a branch that executes once), which is exactly the case for a post-success save-failure path.

`refundVideoCredits()` (`src/lib/credits/refund-video-credits.ts`) maps `-1 → return false` and treats it as "already refunded, not an error", which is why the broken call produced **no log and no signal** — the worst kind of credit bug.

## Prevention

- **`p_video_gen_id` is a video-gen FK, not a generic dedupe key.** Only ever pass an `ai_video_generations.id`. For image/keyframe/reference/board refunds, pass `null` and make the caller idempotent.
- **When refunding, verify the charge actually came back, not just that the RPC didn't throw.** `refund_credits`/`deduct_credits` return sentinels (`-1`) instead of raising — a "successful" call can still be a no-op. A test that asserts the *balance changed* (not just that the RPC was called) catches this; a mock that returns a fixed value does not.
- **Reading the SQL body is mandatory when wiring an RPC.** Type-checking can't see that a `uuid` belongs to the wrong table. This bug survived `tsc` clean + a passing unit test and was only caught by an adversarial reviewer reading the function definition.
- Related credit-billing traps in the same RPC family: [[deduct-credits-dedupe-fk-violation-masked-as-402]] (the *deduct* side: a dedupe id written to an FK'd column), and the refund-on-every-failure-branch rule from `byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md`.
