---
title: "PR #216 credit billing rewrite rejected — supabase-js try/catch trap + refund idempotency hole"
date: 2026-04-30
last_updated: 2026-06-24
pr: 216
category: code-review
tags:
  - credits
  - supabase-rpc
  - race-conditions
  - silent-failure
  - idempotency
  - architecture-anti-pattern
  - review-rejection
  - ai-videos
  - ai-avatars
  - recurrence
problem_type: code-review
components:
  - src/app/api/ai-videos/route.ts
  - src/app/api/ai-avatars/route.ts
  - src/app/api/ai-avatars/generate-portrait/route.ts
  - src/lib/ai/drain-pending-jobs.ts
  - src/lib/credits/refund-video-credits.ts
  - supabase/migrations/20260312_ai_video_credits.sql
  - supabase/migrations/20260312_ai_video_credits_review_fixes.sql
severity_fixed: p1
status: rejected
related:
  - docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md
  - docs/solutions/code-review/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md
---

# PR #216 — credit billing anti-pattern rejected

PR #216 (`feat/seedance-credit-billing`) proposed replacing the upfront atomic `deduct_credits` RPC with a non-atomic SELECT-balance pre-flight + post-submission deduct, with the stated goal of "Failed submissions no longer charge the user." Multi-agent review surfaced two independent P1 free-credit / credit-minting bugs. The PR was closed unmerged; only the unrelated `hidden: true` flag for Seedance 2.0 Fast was carved out and shipped as #217.

This writeup captures the compounding lessons so the next contributor who touches credit billing doesn't re-discover them.

## Headline lesson (the compound one)

**`supabase-js` `.rpc()` does NOT throw on Postgres errors.** It resolves with `{ data, error }`. Wrapping it in `try/catch` is a silent-failure trap.

```ts
// ❌ WRONG — the catch never fires for PG exceptions
try {
  await serviceClient.rpc('deduct_credits', { ... })
} catch (err) {
  console.error('failed:', err)  // dead code for RAISE EXCEPTION
}

// ✅ CORRECT — destructure error and check
const { error } = await serviceClient.rpc('deduct_credits', { ... })
if (error) {
  // handle insufficient credits, etc.
}
```

When `deduct_credits` raises `'Insufficient credits'`, the call resolves successfully with `error` populated. The catch is skipped. Whatever code follows the try/catch runs as if the deduction succeeded. For credit operations that means **free output at provider-$ cost on every silent-fail, not just rare races.**

Working callers in the codebase use the destructure pattern:
- `src/app/api/ai-images/route.ts:151`
- `src/app/api/runs/[id]/content/route.ts:241`

Audit any code that wraps a Supabase `.rpc()` in `try/catch` — it's almost certainly a bug.

## Recurrence — 2026-06-23 (PR #263 → #272, AI Avatar Studio)

**The antipattern came back ~2 months after this doc, in net-new code — and the live `ai-videos` deduct still had it.** During the code review of the AI Avatar Studio PR, three independent reviewers (correctness, security, adversarial) plus library-level verification (`node_modules/@supabase/postgrest-js` resolves `RAISE EXCEPTION` as `{ error }`, never throws without `.throwOnError()`) confirmed the same P0 free-render trap in **two new routes**:

- `src/app/api/ai-avatars/route.ts` — `try { await serviceClient.rpc('deduct_credits', …) } catch`. With `AVATAR_MIN_CREDIT_FLOOR=2` and cost `ceil(sec)×2`, a user with balance ≥ 2 but < the render cost passed the advisory pre-flight, the atomic deduct raised `Insufficient credits`, the catch never fired, `credits_charged` was stamped, and the HeyGen render proceeded **free** (provider charged, user not billed). Deterministic, not just a race.
- `src/app/api/ai-avatars/generate-portrait/route.ts` — same shape on the GPT Image 2 portrait deduct.

**Most important finding: `src/app/api/ai-videos/route.ts:399` — this doc's own subject file — still had the live `try/catch` deduct in production.** PR #216 (the rejected rewrite) was closed, but the pre-existing `ai-videos` deduct was never converted to the destructure pattern, so the latent free-render path shipped the whole time. Fixed in #272 as a separate commit (`3436b8d5`); the avatar routes fixed in `aeead921`.

**Compounding lesson (reinforced):** prose documentation alone did NOT prevent recurrence. The grep heuristic already in the Prevention section below should be wired into CI / the review checklist as an enforced gate, not left as a manual suggestion — a net-new feature re-introduced the exact bug this doc warned about, and the originally-flagged file was never actually remediated.

## The second P1 — refund idempotency must gate on "was deducted", not "was refunded"

The existing refund infrastructure (`supabase/migrations/20260312_ai_video_credits_review_fixes.sql:41-46`) keys idempotency on `ai_video_generations.credits_refunded`:

```sql
UPDATE public.ai_video_generations
SET credits_refunded = true
WHERE id = p_video_gen_id AND credits_refunded = false;
IF NOT FOUND THEN RETURN -1; END IF;
```

That guard prevents *double* refunds. It does **not** prevent refunding a row that was never deducted. Combined with the silent-rpc trap above, PR #216's flow allowed:

1. Row inserted with `credit_cost = N, credits_refunded = false`.
2. Provider job submitted (real $ spent).
3. `deduct_credits` RPC fails (race or transient error) — silently swallowed → balance unchanged.
4. Row sits in `processing` state.
5. Provider job later fails → existing webhook / poll-cron / cancellation paths call `refundVideoCredits()` → `refund_credits` RPC.
6. Idempotency guard sees `credits_refunded = false`, succeeds, **balance increases by N**.

Net effect: user mints credits by triggering deduction failures (concurrent submissions, transient errors) followed by provider failures. The longer the race window, the easier the exploit.

**Invariant for any future redesign:** if the row can exist before deduction commits, refunds must gate on a "was deducted" signal (e.g., a `deducted_at TIMESTAMP NULL` column) — not just on "was refunded."

## The third P1 — re-introducing a documented forbidden anti-pattern

`docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md` (Feb 2026) explicitly lists the patterns PR #216 used as forbidden:

| Pitfall | Why it fails |
|---------|--------------|
| SELECT balance, then UPDATE if sufficient | Race condition under concurrent load |
| Deduct after AI call | Timeout = free usage |

The original `deduct_credits` RPC exists *because* this pattern is unsafe. CLAUDE.md AI Videos section also stated the contract: *"Credit billing: Upfront `deduct_credits` RPC → refund on failure."* PR #216 contradicted both.

The doc earned its keep. Without it, this review would have taken twice as long. Future credit-billing rewrites: read that doc first.

## The fourth issue — audit-trail bug for batch jobs (P1, separate from the racy ones)

`src/app/api/ai-videos/route.ts` built the `description` string once with `totalCost`, then passed it to per-job `deduct_credits` calls that each spent `perVideoCost`. For `quantity=2, perVideoCost=20`:

- Two `credit_transactions` rows, each `amount=20`.
- Each row's description: `"Seedance 2.0 video — 2× 5s @ 720p — 40 credits"`.

Misleading on both axes (the row was 20, not 40; not "2×"). Build descriptions per row, not per request.

## Why the stated motivation wasn't load-bearing

The PR's stated benefit — "failed submissions no longer charge the user" — was already solved by the prior design. The existing flow:

1. Atomic `deduct_credits` upfront (succeeds or 402s).
2. Submit to provider in `Promise.allSettled`.
3. On submission failure, `refundVideoCredits()` reverses the charge atomically (via `refund_credits` RPC, idempotent on `credits_refunded`).

The user-visible effect is identical to "charge on success." The only delta is the audit log entry pair. Trading a known-correct atomic pattern for a non-atomic one to remove a transaction-log entry is a bad trade.

## What we shipped instead

PR #217 carved out the only safe change from #216: `hidden: true` on `seedance-2-0-fast` in `AI_VIDEO_MODELS` (model not yet activated on our BytePlus account). One-line, no logic change, merged cleanly.

## Prevention

### Code review checklist additions

Whenever a PR touches credit billing or any Supabase RPC:

- [ ] Are RPC calls using `const { error } = await ...rpc(...)` instead of `try/catch`?
- [ ] Is deduction atomic via Postgres function, not SELECT-then-UPDATE in app layer?
- [ ] Does deduction happen *before* the expensive / external call, with refund-on-failure?
- [ ] If deduction can be skipped/deferred, does refund logic gate on a "was deducted" signal — not just on "was refunded"?
- [ ] Is the `credit_transactions.description` built per-row, not per-request, so amount and description match?
- [ ] Does CLAUDE.md and `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md` still match the implementation? If the PR diverges, the doc must be updated in the same PR with rationale.

### Lint/grep heuristics worth adding

```bash
# Any try/catch wrapping a supabase rpc call is suspicious
grep -rn -B1 -A5 "try {" src/ | grep -B3 -A2 "\.rpc(" | grep -B4 -A1 "catch"

# Any new credit operation should use the existing RPCs
grep -rn "from('credits').*update\|from('credits').*select.*balance" src/
```

### Architectural defenses if charge-after-submission ever returns

If a future redesign genuinely needs charge-after-submission semantics, the minimum bar is:

1. **Use destructured error checks**, not try/catch, on every RPC call.
2. **Add a `deducted_at TIMESTAMP NULL` column** on `ai_video_generations`.
3. **Gate `refund_credits` on `deducted_at IS NOT NULL`** — refuse refunds for rows that were never charged.
4. **Build descriptions per row.**
5. **Update CLAUDE.md AI Videos credit-billing line + write a new architecture-decision doc** explaining why the prior pattern was reversed. Do not let the docs lie about what the code does.

## Cross-references

- **Architectural canon**: [atomic-credit-system-with-postgres-functions.md](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — the source of truth this PR violated.
- **Prior credit-refund hardening**: [byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md](./byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — context for the existing `credits_refunded` idempotency design.
- **PR #216 review comment**: https://github.com/andreteow/a47-newsroom-platform-andre/pull/216#issuecomment-4347858281 — full P1/P2/P3 breakdown.
- **PR #217 (carve-out)**: https://github.com/andreteow/a47-newsroom-platform-andre/pull/217 — the one safe one-line change from #216.
- **Recurrence + remediation (2026-06-23)**: PR #272 (AI Avatar Studio, supersedes #263) — fixed the same trap in the two avatar routes and finally remediated the live `ai-videos/route.ts` deduct. Commits `aeead921` (avatars) and `3436b8d5` (ai-videos).
