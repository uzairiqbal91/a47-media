---
title: deduct_credits dedupe id violated related_run_id FK — every charge masked as 402 + infinite client retry
date: 2026-06-12
category: database-issues
tags:
  - credit-billing
  - deduct-credits
  - foreign-key
  - story-studio
  - error-masking
  - retry-loop
severity: p1
component: src/app/api/story-studio/shots/[id]/render/route.ts, supabase deduct_credits function, credit_transactions table
symptoms:
  - "POST /api/story-studio/shots/[id]/render returns 402 Payment Required despite a 9,000+ credit balance"
  - Client poll loop retries the same shot every 15s forever, each attempt taking ~12s server-side
  - Cancelled ai_video_generations rows accumulate (one per attempt); zero credit transactions recorded
root_cause: >
  A new optional p_dedupe_id parameter on deduct_credits wrote its value into
  credit_transactions.related_run_id for idempotency lookup — but that column
  has FOREIGN KEY → runs(id). Generation-row UUIDs are not run ids, so every
  insert raised an FK violation inside the SECURITY DEFINER function. The
  calling route mapped ANY deduct error to 402 "Insufficient credits", and on
  402 it reverted the shot to 'queued' — which the client loop treats as
  "submit again next tick".
---

# deduct_credits dedupe FK violation masked as 402 + retry loop

## Symptom

During Story Studio M1 E2E testing, clicking "Render" produced an endless
stream of `402 (Payment Required)` in the browser console — on an account
with 9,173 credits. The dev log showed the render endpoint being called every
~15 s, each taking ~12 s (advisory lock + bucket bridge + row insert ran fully
before failing). No `[story-studio]` error logs appeared because the deduct
failure branch didn't log.

## Investigation

1. Credit audit via SQL: 10 prior image charges all correct, zero video
   charges, zero refunds owed → money path itself was healthy; the 402 was
   not about balance.
2. 9 `cancelled` `ai_video_generations` rows with `source='story-studio'` —
   one per retry — proved the route reached the charge step and compensated
   correctly each time.
3. `SELECT pg_get_constraintdef` on `credit_transactions` revealed the
   culprit: `FOREIGN KEY (related_run_id) REFERENCES runs(id) ON DELETE SET NULL`.
   The new dedupe path did `INSERT ... related_run_id = COALESCE(p_dedupe_id,
   p_related_id)` with a generation-row UUID → FK violation → exception →
   `deductError` → blanket 402.

## Root cause (three stacked mistakes)

1. **Schema assumption**: `related_run_id` was treated as a free-form
   correlation column; it is FK'd to `runs`. The Phase-0 audit checked the
   function and transaction *types* but not the FK constraints of the table
   the function inserts into.
2. **Error masking**: `if (deductError) → 402` assumed the only failure mode
   is insufficient balance. SECURITY DEFINER functions can fail for many
   reasons; collapsing them all into "Payment Required" hid the truth and
   pointed the user at their wallet.
3. **Non-terminal retry state**: the 402 handler reverted the shot to
   `queued`, the exact state the client loop auto-submits — converting a
   permanent error into an infinite, expensive retry.

## Fix

1. **Stop passing `p_dedupe_id`** (code-only, immediate): charge-once
   semantics were already guaranteed by the CAS claim
   (`video_status queued→rendering ... .select()`) plus the per-user advisory
   lock; the dedupe was belt-and-braces.
2. **Honest error handling**: log the real `deductError`, return 402 only
   when the message contains `Insufficient credits`, otherwise 500 with a
   "no credits taken" message.
3. **Terminal failures dequeue**: charge failure now sets the shot to
   `video_status='none'` (server) and the client marks it `none` + surfaces
   the error on 402/500 — the loop never auto-retries a terminal failure.
4. **Proper dedupe (optional migration `20260612_credit_dedupe_column.sql`)**:
   adds a dedicated nullable `credit_transactions.dedupe_id UUID` + partial
   index, and repoints the function's idempotency check/insert at it instead
   of `related_run_id`.

```ts
// render route — after (key parts)
const { error: deductError } = await serviceClient.rpc('deduct_credits', {
  p_publisher_id: user.id,
  p_amount: route.creditCost,
  p_description: `Story Studio shot render (${shot.duration_sec}s)`,
  p_related_id: null, // NOT p_dedupe_id — related_run_id is FK'd to runs(id)
})
if (deductError) {
  const insufficient = deductError.message?.includes('Insufficient credits')
  console.error('[story-studio] deduct_credits failed:', deductError)
  // terminal: back to 'none', never 'queued' (queued = client auto-retries)
  await serviceClient.from('story_shots').update({ video_status: 'none' }).eq('id', id)
  return insufficient ? status402 : status500
}
```

## Verification

After the fix: single render click → one charge of duration×1 credits → job
submitted to DashScope; forced-failure path refunds and stops retrying.

## Prevention

- **Audit FK constraints on every table a SECURITY DEFINER function writes
  to** before adding parameters that flow into its inserts —
  `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid =
  'table'::regclass AND contype='f'`. Column names lie (`related_run_id`
  sounded generic; it wasn't).
- **Never map a multi-cause error to a single user-facing cause.** Match the
  specific exception string (`Insufficient credits`) for 402; everything else
  is a 5xx with logging.
- **Design retry states explicitly**: any state a client loop auto-submits
  (here `queued`) must be reachable only from recoverable failures. Terminal
  failures go to a state requiring human action (`none`/`failed`).
- The same incident class as
  [seedance-2-0-fast-model-not-open-and-credit-refund-silent-failure.md](../integration-issues/seedance-2-0-fast-model-not-open-and-credit-refund-silent-failure.md)
  — billing-adjacent errors being swallowed or mislabeled. Loud, specific
  errors around money paths are non-negotiable.

## Related

- Sibling E2E findings fixed in the same session (commit `9584da18`):
  Step 1 had no continue CTA (Step 2 unreachable); storyboard route refused
  partial-failure retries (now fills only scenes without shots) and rejected
  small LLM overshoots instead of clamping (a 3s shot for a UGC hook beat
  failed zod's 4s floor silently — validation failures now log).
- Story Studio M1 plan: `docs/plans/2026-06-12-feat-story-studio-m1-core-wizard-plan.md`
