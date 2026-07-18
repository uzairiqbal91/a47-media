---
title: deduct_credits dedupe id violated related_run_id FK — every charge masked as 402 + infinite client retry
date: 2026-06-12
last_updated: 2026-07-18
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

1. **Stop passing `p_dedupe_id`** (code-only, immediate — **interim, superseded
   2026-07-18**, see the Update at the bottom: with the dedicated `dedupe_id`
   column live, `p_dedupe_id` is passed again everywhere and is now load-bearing):
   charge-once semantics were already guaranteed by the CAS claim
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
// render route — as of the 2026-06-12 interim fix (superseded — see Update 2026-07-18)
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
- The same incident class — billing-adjacent errors swallowed or mislabeled —
  recurs across the whole credit-RPC family (see the refund-side twins under
  Related). Loud, specific errors around money paths are non-negotiable.

## Update (2026-06-19): the two-same-date-migration determinism trap

PR #259 review surfaced a second-order version of this bug. **Two migrations on
the same date both `DROP FUNCTION` + `CREATE` the same `deduct_credits`
signature**: `20260612_credit_dedupe_column.sql` (the correct body, keyed on a
dedicated `dedupe_id` column) and `20260612_story_source_and_credit_dedupe.sql`
(the buggy body above, keyed on `related_run_id`). Supabase applies migrations
in **lexical order**, and `credit_dedupe_column` < `story_source…`, so on a
fresh apply the **fix runs first and the buggy body overwrites it** — the
FK-violating definition wins and stays live. (Confirmed in prod: the project had
the buggy `related_run_id`-keyed body live and was missing `dedupe_id` entirely,
because the additive migrations were hand-run during E2E but the canonical fix
never was.)

**Fixes:**
- **Make a redefinition migration order-independent.** The canonical migration
  must drop *every* prior signature before `CREATE`, so it lands correctly no
  matter what ran before and never leaves an ambiguous overload:
  ```sql
  DROP FUNCTION IF EXISTS public.deduct_credits(uuid, integer, text, uuid);          -- old 4-arg
  DROP FUNCTION IF EXISTS public.deduct_credits(uuid, integer, text, uuid, uuid);    -- any 5-arg
  CREATE FUNCTION public.deduct_credits(... canonical body ...);
  ```
  And strip the function redefinition out of the *other* same-date migration so
  exactly one file owns it.
- **For a LIVE prod function, prefer `CREATE OR REPLACE` over `DROP`+`CREATE`.**
  When prod already has the target signature, `CREATE OR REPLACE FUNCTION` swaps
  the body **atomically with no window where the shared function is missing** —
  important because `deduct_credits` is also on the AI Videos billing path. A
  `DROP`+`CREATE` opens a brief gap where a concurrent billing call errors.

**Prevention:** two migrations must never `DROP`+`CREATE` the same DB object —
lexical/date order is not a contract you should rely on. One file owns each
object; make it drop all prior signatures; never assume apply order.

## Update (2026-07-18): the dedicated-column path is now live and load-bearing — `p_dedupe_id` is passed again

The "stop passing `p_dedupe_id`" step above was the interim fix for the
FK-violating *old* function body. The step-4 migration
(`20260612_credit_dedupe_column.sql`) is now the live design, re-verified against
prod via `pg_get_functiondef` on 2026-07-18: `deduct_credits` checks and writes
the dedicated, FK-free `credit_transactions.dedupe_id` column (a replay with the
same id `RETURN`s -1, a no-op) and never touches `related_run_id` for dedupe.

On the strength of that, PR #385 (deduct-first, issue #383) reintroduced
`p_dedupe_id` at all three video-render sites — the pre-generated gen-row id is
now the dedupe key, the row's identity, AND the durable trace that lets a
crash-window heal find a landed charge whose gen row was never inserted. Do NOT
read step 1 above as current guidance: removing `p_dedupe_id` today would break
the charge-once replay guard and the crash-heal's transaction lookup. See
[[deduct-first-billing-crash-window-heal-pre-link-dedupe-id]] for the full
deduct-first pattern.

## Related

- **The refund-side twin of this *exact* FK:**
  [[refund-credits-related-run-id-fk-silent-video-refund-failure]] — `refund_credits`
  wrote a video-gen id into the same `credit_transactions.related_run_id → runs`
  column (via `p_related_id`), so every AI-video refund hit the identical FK
  violation. Here it masked as a 402 + retry loop; there it was swallowed as
  `return false` → 616 unrefunded rows / 6,065 credits / 108 users (PR #305). Same
  column, same FK, deduct vs refund — the definitive "never put a gen id in
  `related_run_id`" pair.
- The *refund* side of this same RPC family has its own silent-no-op trap:
  [[refund-credits-video-gen-id-table-scoped-guard-silent-noop]] (passing a
  non-`ai_video_generations` id as `p_video_gen_id` → `RETURN -1`, refunds
  nothing).
- Sibling E2E findings fixed in the same session (commit `9584da18`):
  Step 1 had no continue CTA (Step 2 unreachable); storyboard route refused
  partial-failure retries (now fills only scenes without shots) and rejected
  small LLM overshoots instead of clamping (a 3s shot for a UGC hook beat
  failed zod's 4s floor silently — validation failures now log).
- Story Studio M1 plan: `docs/plans/2026-06-12-feat-story-studio-m1-core-wizard-plan.md`
