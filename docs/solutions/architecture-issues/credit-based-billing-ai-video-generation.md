---
title: "Credit-Based Billing for AI Video Generation"
category: architecture-issues
date: 2026-03-12
last_updated: 2026-07-14
tags: [credits, billing, postgres, rls, idempotency, refunds, ai-video, supabase]
module: AI Videos, Credits
symptom: "Rate limiting (10/hr) was too blunt; needed usage-based billing with credit deduction and failure refunds"
root_cause: "No credit integration existed for AI video generation — rate limiting was a placeholder"
---

# Credit-Based Billing for AI Video Generation

## Problem

AI video generation on `/dashboard/ai-videos` used a simple rate limit (10 generations/hour) with no cost tracking. Needed real usage-based billing: 720p = 1 credit/sec, 1080p = 2 credits/sec, with upfront deduction and automatic refunds on failure.

## Root Cause

The credit system (`credits` table, `credit_transactions`) existed but had no integration with AI video generation. No deduction/refund functions existed in Postgres, and the `ai_video_generations` table lacked `credit_cost`/`credits_refunded` columns.

## Solution

### 1. Postgres Functions (SECURITY DEFINER)

Created `deduct_credits()` and `refund_credits()` as `SECURITY DEFINER` functions with `SET search_path = public` (CVE-2018-1058 prevention). Both use `REVOKE EXECUTE FROM PUBLIC` + `GRANT TO service_role`.

> ⚠️ **Update (2026-06-19):** `REVOKE EXECUTE FROM PUBLIC` alone is **insufficient** on Supabase — `ALTER DEFAULT PRIVILEGES` auto-grants `anon`+`authenticated` EXECUTE on every new function, which a `FROM PUBLIC` revoke never removes. The durable rule is `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated; GRANT TO service_role`. See [`../security-issues/supabase-default-privileges-revoke-public-insufficient.md`](../security-issues/supabase-default-privileges-revoke-public-insufficient.md).
>
> 🔬 **Corrected (2026-07-25, PR #442):** this note used to add that "`CREATE OR REPLACE` silently re-applies the default grants." It does not — a replace preserves an existing function's ACL. The re-open cases are a fresh `CREATE` and a `DROP`+`CREATE` (a signature change). Keep writing the footer anyway; it is idempotent and covers both.
>
> ✅ **Resolved (2026-06-23, issue #270).** A 2026-06-19 probe had found `deduct_credit`/`refund_credit` `anon`+`authenticated`-executable on prod. Re-verified 2026-07-14: **both are `service_role`-only.** The rule above still applies to every new credit function — the regression vector is a fresh `CREATE` or a `DROP`+`CREATE`, plus any explicit `GRANT … TO authenticated` carried forward in a copied migration body.

- **Deduction**: Atomic `UPDATE ... WHERE balance >= p_amount RETURNING` — fails with RAISE EXCEPTION if insufficient.
- **Refund**: Idempotent via `p_video_gen_id` parameter — checks `credits_refunded` flag + updates balance in single transaction. Prevents double-refund on concurrent calls **for the same refund event**. The flag is one-shot per row and neither amount- nor reason-aware, so it cannot arbitrate between two *different* refunds (a partial reconcile followed by a full failure refund): the second silently no-ops instead of stacking. See [`a-one-shot-refund-guard-cannot-serve-two-mutually-exclusive-refunds`](../conventions/a-one-shot-refund-guard-cannot-serve-two-mutually-exclusive-refunds.md).

### 2. Upfront Deduction Pattern

POST `/api/ai-videos`:
1. Calculate total cost: `perVideoCost × quantity`
2. Call `deduct_credits()` RPC — returns 402 if insufficient
3. Batch `.insert([rows])` — atomic all-or-nothing in Postgres
4. If insert fails → refund entire batch
5. Submit to provider per-row — refund individually on submission failure

### 3. Refund on All Failure Paths

Shared helper `refundVideoCredits()` used across 4 call sites:
- POST route: submission failure per-row
- GET poll: provider reports failure (7 distinct failure paths)
- DELETE: user cancels in-progress generation
- Stale cleanup: auto-fail rows stuck >30 min

> ⚠️ **Update (2026-07-14):** this shared helper *silently failed on all of these call sites* from inception until PR #305. It passed the `ai_video_generations` id as `p_related_id`, which `refund_credits` inserts into `credit_transactions.related_run_id` (FK → `runs`); a video-gen id is not a run, so every refund hit the FK, rolled back, and was swallowed as `return false`. 616 charged-but-unrefunded failed rows / 6,065 credits / 108 users accrued before the fix (`p_related_id: null`) and backfill. The "refund on all failure paths" design above is correct; the helper implementing it was not. See [`../database-issues/refund-credits-related-run-id-fk-silent-video-refund-failure.md`](../database-issues/refund-credits-related-run-id-fk-silent-video-refund-failure.md).

### 4. TOCTOU Race Fix in Stale Cleanup

`cleanupStaleJobs()` was vulnerable: SELECT stale rows → UPDATE to failed → but a concurrent poll could complete a video between SELECT and UPDATE. Fix: re-fetch rows after UPDATE to verify which actually transitioned to `failed`, then refund only those.

### 5. RLS Policies

Added RLS on `credits` and `credit_transactions` tables — SELECT-only for authenticated users scoped to `publisher_id = auth.uid()`. Mutations only via service role RPC functions.

### 6. Balance Ceiling

CHECK constraint: `balance <= 100000` prevents overflow from bugs or exploits.

## Key Files

- `supabase/migrations-archive/20260312_ai_video_credits.sql` — Core migration
- `supabase/migrations-archive/20260312_ai_video_credits_review_fixes.sql` — RLS + ownership + ceiling
- `src/lib/credits/constants.ts` — Pricing tiers, default signup balance (`DEFAULT_CREDIT_BALANCE`, currently 30)
- `src/lib/credits/refund-video-credits.ts` — Shared idempotent refund helper
- `src/lib/ai/ai-video-models.ts` — `calculateVideoCreditCost()`, `SeedanceResolution` type
- `src/app/api/ai-videos/route.ts` — POST with credit deduction flow

## Prevention

- Always use `SECURITY DEFINER` + `SET search_path` for Postgres functions that bypass RLS.
- Make refund operations idempotent via a flag column (`credits_refunded`) checked atomically.
- Use batch `.insert([])` for all-or-nothing semantics instead of sequential inserts with partial rollback.
- After bulk UPDATE, re-fetch to confirm which rows actually changed (TOCTOU guard).
- Return HTTP 402 (not 400/500) for payment/credit-related insufficient funds errors.

## Related

- [`../database-issues/refund-credits-related-run-id-fk-silent-video-refund-failure.md`](../database-issues/refund-credits-related-run-id-fk-silent-video-refund-failure.md) — the shared refund helper canonicalized here silently FK-failed on all 4 call sites until PR #305 (`related_run_id → runs` FK)
- `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` — Earlier P1/P2 fixes for the video generator
- `docs/brainstorms/2026-03-12-ai-video-credits-system-brainstorm.md` — Original brainstorm
- `docs/plans/2026-03-12-001-feat-ai-video-credits-system-plan.md` — Implementation plan
