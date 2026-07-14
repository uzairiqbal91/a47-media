---
title: "refund_credits p_related_id → related_run_id FK violation silently no-op'd every AI-video credit refund"
date: 2026-07-14
category: database-issues
tags:
  - credit-billing
  - refund-credits
  - foreign-key
  - related-run-id
  - ai-videos
  - silent-failure
  - security-definer
severity: p1
component: "src/lib/credits/refund-video-credits.ts, supabase refund_credits function, credit_transactions table (related_run_id FK → runs)"
problem_type: database_issue
module: credits / ai-video refunds
symptoms:
  - "refundVideoCredits() returned false for every AI-video refund, logging only a console.error"
  - "credit_transactions_related_run_id_fkey foreign-key violation raised inside the refund_credits SECURITY DEFINER RPC"
  - "The RPC's atomic transaction rolled back — reverting the credits_refunded flag and the balance increment"
  - "616 charged-but-unrefunded failed generations accrued in prod (546 BytePlus + 70 DashScope) — 6,065 credits across 108 users"
  - "Only 12 AI-video refunds had ever succeeded since the feature shipped"
root_cause: >
  refundVideoCredits passed the ai_video_generations row id as p_related_id to the
  refund_credits RPC. p_related_id is inserted into credit_transactions.related_run_id,
  which carries a FOREIGN KEY → runs(id). A video-gen id is not a run id, so the INSERT
  violated credit_transactions_related_run_id_fkey; the SECURITY DEFINER function's atomic
  transaction rolled back (credits_refunded flag + balance increment) and returned an error
  the caller swallowed (return false + console.error).
resolution_type: code_fix
related_components:
  - src/lib/credits/refund-video-credits.ts
  - ai_video_generations table
  - runs table
---

# refund_credits related_run_id FK violation made every AI-video credit refund a silent no-op

## Problem

Every AI-video credit refund silently failed. `refundVideoCredits()` in `src/lib/credits/refund-video-credits.ts` calls the shared `refund_credits` Postgres RPC, and it passed the **`ai_video_generations` row id as BOTH `p_related_id` and `p_video_gen_id`**:

```ts
// ❌ BEFORE — jobId is an ai_video_generations id
await serviceClient.rpc('refund_credits', {
  p_publisher_id: publisherId,
  p_amount: creditCost,
  p_description: `AI Video refund — ${reason} — ${creditCost} credits`,
  p_related_id: jobId,       // written into credit_transactions.related_run_id (FK → runs)
  p_video_gen_id: jobId,     // idempotency guard — this one is correct
})
```

`refund_credits` (a `SECURITY DEFINER` function) runs three steps in one atomic transaction: (1) when `p_video_gen_id` is given, `UPDATE ai_video_generations SET credits_refunded=true WHERE id=p_video_gen_id AND credits_refunded=false AND publisher_id=p_publisher_id` (returns the `-1` sentinel if `NOT FOUND` — the idempotency guard); (2) `UPDATE credits SET balance = balance + p_amount`; (3) `INSERT INTO credit_transactions (…, related_run_id, …) VALUES (…, p_related_id, …)`.

`credit_transactions.related_run_id` carries a foreign key to the **`runs`** table — the editorial content pipeline. An AI-video generation id is never a run id, so step (3) violated `credit_transactions_related_run_id_fkey`. Because the whole function is one transaction, the FK error rolled back steps (1) and (2) as well: no partial state, but also **no refund**, and `credits_refunded` stayed `false`.

The failure was invisible because `refundVideoCredits` treats the refund as best-effort — it catches the returned `{ error }`, logs to `console.error`, and returns `false`. The entire AI-videos refund path silently no-op'd: the failure refunds in the byteplus/dashscope/google dispatch branches, the byteplus webhook (`src/app/api/webhook/byteplus-video/route.ts:88`) and poll crons (`src/app/api/cron/poll-byteplus/route.ts:64`, `src/app/api/cron/poll-dashscope/route.ts:133`), the user-cancel refund (`src/app/api/ai-videos/[id]/route.ts:214`), the reconcile-failure path (`src/lib/ai/reconcile-generation-failure.ts:55`), and the Gemini reconcile-refund (`src/app/api/ai-videos/route.ts:717`). The same helper backs Story Studio and reels refunds too — 17 call sites in all route through it.

## Symptoms

- **Direct RPC error** (only visible when `refund_credits` is called interactively — e.g. the Supabase SQL editor — where the error is NOT swallowed):

  ```
  ERROR: insert or update on table "credit_transactions" violates foreign key
  constraint "credit_transactions_related_run_id_fkey"
  Key (related_run_id)=(<video-gen-uuid>) is not present in table "runs".
  ```

- **In production**: 616 failed-and-charged video generations (546 byteplus + 70 dashscope, `credit_cost` 4–90) sat with `credits_refunded=false`, across 108 users, totaling **6,065 credits never returned**. Only 12 AI-video refunds had ever succeeded in the product's history.
- Completed **Gemini** rows showed a reduced `credit_cost` while the user was never actually refunded the difference — a DB-vs-wallet mismatch, because the swallowed refund also under-recorded the charge.

## What Didn't Work

- **Normal operation never surfaced it.** `refundVideoCredits` swallows the error (returns `false`, logs to console), so the FK failure was silent for months. A best-effort refund that fails looks identical to one that succeeds — both just move on.
- **It was found by accident, interactively.** The bug came to light while manually running `refund_credits` in the Supabase SQL editor to fix 2 stuck Gemini rows. Run interactively (not through the swallowing wrapper), the RPC threw the FK violation directly. Passing `p_related_id => NULL` then succeeded — it wrote the `credit_transactions` row, flipped `credits_refunded`, and incremented the balance.
- **A false "it's a total RPC failure" read was ruled out** because an earlier Story Studio image refund had succeeded — its path passes a null/valid `related_id`. That partial success is exactly why the video-refund failures stayed masked: some refunds worked, so the RPC never looked broken.

## Solution

One-line fix (`src/lib/credits/refund-video-credits.ts`, shipped in PR #305): pass `p_related_id: null` instead of `jobId`. AI videos aren't part of the `runs` pipeline, so there is no run to link; the refund is tied to the video row via `p_video_gen_id` (idempotency) and described in the transaction text.

```ts
// ✅ AFTER
await serviceClient.rpc('refund_credits', {
  p_publisher_id: publisherId,
  p_amount: creditCost,
  p_description: `AI Video refund — ${reason} — ${creditCost} credits`,
  // `refund_credits` writes p_related_id into credit_transactions.related_run_id, which FKs
  // to `runs`. An AI-video generation is NOT a run, so passing the gen id here violated the
  // FK and made EVERY video refund silently fail (the { error } below was swallowed). Videos
  // aren't part of the runs pipeline — leave the run link null; idempotency uses p_video_gen_id.
  p_related_id: null,
  p_video_gen_id: jobId,
})
```

Because every provider path routes through this one helper, the single change repairs failure refunds, user-cancel refunds, and reconcile-refunds for **all three providers (byteplus, dashscope, google) at once**. With the refund path healthy again, `gemini-omni-flash` was un-hidden in the same PR — its failure and short-edit refunds now actually apply.

**Backfill (data, applied to prod separately — not a code change):** all 616 charged-but-unrefunded failed rows were refunded via the now-correct idempotent RPC, returning 6,065 credits:

```sql
SELECT refund_credits(g.publisher_id, g.credit_cost, '…', NULL, g.id)
FROM ai_video_generations g
WHERE status='failed' AND credits_refunded=false AND credit_cost>0;
-- verified afterward: remaining_unrefunded = 0
```

## Why This Works

`related_run_id` is specifically a foreign key to `runs` (the editorial content pipeline). AI-video generations live in a separate table and domain and are never runs, so a video-gen id can never satisfy that FK — the insert was structurally doomed. The correct value for a non-run refund is `NULL`; the column is nullable precisely for refunds that have no run to point at. The video linkage is carried entirely by `p_video_gen_id`, which the function uses to flip `credits_refunded` for once-only idempotency — that job never belonged to `p_related_id`.

## Prevention

- **The trap was already documented before this bug shipped — twice.** `CLAUDE.md`'s AI Avatars section warns: *"use `refundAvatarCredits` (NOT `refund_credits` — that RPC hardcodes `ai_video_generations` and FKs `related_run_id` to `runs`)"* — and `refundAvatarCredits` exists solely to avoid this RPC for exactly this reason. A sibling solution doc covers a *different* `refund_credits` foot-gun on the same function (`refund-credits-video-gen-id-table-scoped-guard-silent-noop.md`, the `p_video_gen_id` table-scoped guard), and `deduct-credits-dedupe-fk-violation-masked-as-402.md` is the **same FK on the deduct side**. Yet `refundVideoCredits` still passed the gen id as `p_related_id`. **Lesson: when a shared `SECURITY DEFINER` RPC parameter FKs to a SPECIFIC table, callers from any other domain MUST pass `null` (or a valid id from that table) — never their own domain's id.** A `uuid` from the wrong table type-checks fine; only reading the SQL body reveals the constraint.
- **The amplifier is the SWALLOWED error.** A best-effort refund that catches `{ error }` and returns `false` (log-only) can fail silently forever — there is no user-facing signal and no alert. Add monitoring/alerting on refund failures, or a periodic reconciliation. Concrete guard query (should stay ~0):

  ```sql
  SELECT count(*) FROM ai_video_generations
  WHERE status='failed' AND credits_refunded=false AND credit_cost>0;
  ```

- **Unit tests that MOCK the RPC hide this entire class of bug** — the mock accepts any args, so a wrong-table id sails through. What catches it: an integration test that exercises the real `refund_credits` against a real FK, OR a test asserting `refundVideoCredits` passes `p_related_id: null` (and, ideally, that the wallet balance actually changed — not merely that the RPC was called). The `refund_credits` family returns sentinels (`-1`) instead of raising, so "the RPC didn't throw" is never proof the refund landed.

## Related Issues

- [`deduct-credits-dedupe-fk-violation-masked-as-402.md`](./deduct-credits-dedupe-fk-violation-masked-as-402.md) — **the deduct-side twin of the exact same FK.** `deduct_credits` wrote a generation UUID into `credit_transactions.related_run_id` via `p_dedupe_id`, hitting the identical `related_run_id → runs(id)` violation inside a SECURITY DEFINER function — masked there as a 402 + infinite client retry, here as a swallowed `false` → 616 unrefunded rows. The deduct/refund symmetry is the whole story: never put a gen id in `related_run_id`.
- [`refund-credits-video-gen-id-table-scoped-guard-silent-noop.md`](./refund-credits-video-gen-id-table-scoped-guard-silent-noop.md) — sibling `refund_credits` foot-gun on the *other* parameter. Passing a wrong-table id as `p_video_gen_id` hits the table-scoped idempotency guard → `RETURN -1` with no error (a sentinel no-op). Different parameter, different mechanism, same `-1 → false` swallow in the same wrapper.
- [`../architecture-issues/credit-based-billing-ai-video-generation.md`](../architecture-issues/credit-based-billing-ai-video-generation.md) — the architecture doc that canonicalizes `refund-video-credits.ts` as the shared refund helper across its call sites; this bug silently broke the refund on all of them until PR #305.
- [`../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md`](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — the *other* way video refunds leaked (PR #109): `refundVideoCredits()` was never called on the webhook failure path. Together they bracket the two leak modes — never-called vs called-but-FK-silently-failed.
- [`../architecture-decisions/atomic-credit-system-with-postgres-functions.md`](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — origin/context for *why* the FK exists: the content-generation credit system legitimately writes a real run id into `credit_transactions.related_run_id`. That column is a genuine `runs` FK, not a free-form correlation column.
