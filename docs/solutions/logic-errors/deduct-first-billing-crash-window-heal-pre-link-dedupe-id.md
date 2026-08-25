---
title: "Deduct-first billing: pre-link the dedupe id before charging so the crash window stays traceable; never treat a failed read as a missing row in a destructive heal"
date: 2026-07-18
category: logic-errors
module: credits / agent-video
problem_type: logic_error
component: background_job
severity: critical
symptoms:
  - "A process crash between the deduct_credits charge committing and the ai_video_generations row insert leaves a landed charge with no DB trace — the minted genId existed only in process memory"
  - "The existing orphan-heal (drain-queued-shots pass 4) reset the stuck shot to 'failed' under a comment promising 'retry without losing credits' — the retry double-paid because the charge had already landed"
  - "refundVideoCredits() silently no-ops for this crash window because refund_credits keys its idempotency guard on p_video_gen_id, and no gen row exists yet to key on"
  - "A destructive heal that reads Supabase's `{ data: null, error }` as 'row missing' (discarding a transient read error) would refund and requeue a LIVE, still-rendering scene or shot"
root_cause: async_timing
resolution_type: code_fix
related_components:
  - "src/lib/story-studio/submit-shot-render.ts"
  - "src/lib/story-studio/drain-queued-shots.ts"
  - "src/lib/agent/video/render-scenes.ts"
  - "src/lib/agent/video/submit-single-scene.ts"
  - "src/lib/ai/__tests__/_charge-order.ts"
tags:
  - credits
  - deduct-first
  - crash-window
  - idempotency
  - cas
  - refund
  - race-condition
  - video-billing
---

# Deduct-first billing: pre-link the dedupe id before charging so the crash window stays traceable; never treat a failed read as a missing row in a destructive heal

## Problem

Issue #383 (the "free-render window"): all three video-render call sites — `src/lib/agent/video/submit-single-scene.ts`, `src/lib/story-studio/submit-shot-render.ts`, and `src/lib/agent/video/render-scenes.ts`'s `submitScene` — inserted the `ai_video_generations {status:'pending'}` row *before* calling `deduct_credits`. The shared `drainPendingJobs` cron CAS-claims *any* `pending` row and submits it straight to the paid provider with no charged-state check, so a crash or unlucky drain timing inside that window meant an uncharged provider render — the house pays, the user doesn't. (Provenance: #383 was a deliberately-deferred finding from the PR #379 review — filed as its own issue rather than scope-creeping that PR (session history).)

PR #385 (merged 2026-07-18) flipped all three sites to deduct-first: pre-generate `genId = crypto.randomUUID()` → `deduct_credits(p_dedupe_id=genId)` → insert the row with `id=genId, status:'pending'` → `refundVideoCredits(genId)` on a subsequent insert failure. Verified against prod this session: `deduct_credits` dedupes on the FK-free `credit_transactions.dedupe_id` column (a replay `RETURN`s -1, a no-op) and raises `'Insufficient credits'` before writing anything, so a `{ error }` from it truly means no charge landed; `refund_credits` keys its own idempotency on `p_video_gen_id` and no-ops (`RETURN -1`) when that gen row doesn't exist, so it can never over-credit.

That fix, however, reopened a *different* crash window, and the multi-agent review of the same PR caught it before merge — that discovery, and its fix, is the durable learning here.

## Symptoms

- The multi-agent review of PR #385 rated this **P0** (reliability reviewer, corroborated by project-standards + adversarial review) before any user-facing incident occurred — the flaw was caught in review, not production.
- Concretely, at the Story Studio shot site as first drafted: the minted `genId` existed *only in process memory* when `deduct_credits` committed, because the shot's `video_generation_id` link was written *after* the `ai_video_generations` insert. A process kill between the charge committing and the insert left a landed charge with **no DB trace** — no gen row, and no link on the shot pointing at the dedupe id that would let anything find it.
- The pre-existing orphan-heal in `drain-queued-shots.ts` (what is now pass 4, the no-link `rendering` sweep) then reset the stuck shot to `'failed'` under a comment promising "retry without losing credits." Because the charge left no trace, that retry re-deducted — a silent double-charge.
- A naive "just call refund on any failure" instinct doesn't save you here either: `refundVideoCredits`/`refund_credits` key idempotency on `p_video_gen_id` (the gen row's id) — with no gen row to key on, the call silently no-ops. The PR had initially accepted this as an "overcharge residual" rather than recognizing the double-charge path through the existing orphan-heal.

## What Didn't Work

- **Deduct-first alone, without pre-linking the dedupe id anywhere durable.** Charging before the row exists closes the #383 free-render window, but if the *only* copy of the dedupe id (`genId`) lives in local variables between the charge and the insert, a crash in that gap makes the charge itself untraceable. You've traded "provider renders for free" for "money vanishes with no recovery path."
- **The plan's own claim that refund-after-charge-without-a-row "just works" was wrong — and live verification caught it.** The #383 fix plan initially asserted `refundVideoCredits` "reverses a charge even when the gen row was never inserted." Probing the actual RPC body showed `refund_credits` does `UPDATE ai_video_generations SET credits_refunded=true WHERE id=p_video_gen_id AND credits_refunded=false` — a missing row → `NOT FOUND` → `RETURN -1`, a no-op. The planner flagged this as a real gap (its R2 risk) instead of papering over it, which is exactly the crash-before-insert window the review-fix later closed. (session history)
- **Treating post-hoc `refund_credits`/`refundVideoCredits` calls as sufficient compensation.** Both are keyed to `p_video_gen_id`; if no gen row was ever created, they no-op. Calling them without first proving a row (or a transaction) exists gives false confidence — the code *looks* like it compensates, but does nothing.
- **Reusing an existing "no gen row → nothing was charged" heal for the new deduct-first window.** `drain-queued-shots.ts` pass 4 already reset link-less `rendering` shots to `'failed'` with a comment claiming no credits were taken. That comment was true under the old insert-first ordering (no charge could have landed without a row existing yet) but became false the moment deduct-first shipped — the same code path now silently invited a double-charge.
- **Treating a failed database read the same as a confirmed-missing row in a destructive heal.** Two sites did this (detailed below) and both would have refunded + reset *live, in-flight* renders on a transient read blip — a correctness bug orthogonal to, but discovered alongside, the crash-window fix.
- **A charge-order test harness that only checked global ordering.** `src/lib/ai/__tests__/_charge-order.ts` originally compared the first `deduct` event to the first `pending-insert` event across the whole log. A trace like `[deduct A, insert A, insert B, deduct B]` would pass that check even though scene B's row was drain-visible before its own charge — the exact free-render window the harness exists to catch, for a second scene in a multi-scene render.

## Solution

The review-fix commit on PR #385 closed the new window with two changes, plus a harness fix:

**(a) Pre-link the dedupe id onto a durable parent row *before* charging, not after inserting.**

At the Story Studio shot site (`src/lib/story-studio/submit-shot-render.ts:213-228`):

```ts
const genId = crypto.randomUUID()
generationRowId = genId
creditCost = route.creditCost

// PRE-LINK the shot to the minted id BEFORE the charge (mirrors render-scenes' KTD2 claim).
// If the process dies after the charge but before the insert, the shot then carries the dedupe
// id, so the drain's crash-heal can find the landed charge in credit_transactions
// (dedupe_id = genId) and refund it precisely. A failed link write aborts BEFORE any money moves.
const { error: linkError } = await serviceClient
  .from('story_shots')
  .update({ video_generation_id: genId })
  .eq('id', shotId)
if (linkError) {
  await serviceClient.from('story_shots').update({ video_status: 'none', video_generation_id: null }).eq('id', shotId)
  return { status: 500, body: { error: 'Could not claim the shot — no credits taken, retry' } }
}

const { error: deductError } = await serviceClient.rpc('deduct_credits', {
  p_publisher_id: userId,
  p_amount: route.creditCost,
  p_description: `Story Studio shot render (${shot.duration_sec}s)`,
  p_related_id: null,
  p_dedupe_id: genId,
})
```

If the link write itself fails, the function returns before any money moves — no charge, no orphaned state. Only once the link is durably persisted does the charge fire. The agent-video multi-scene site (`src/lib/agent/video/render-scenes.ts:379-397`, dubbed "KTD2" in the codebase) follows the same shape and additionally treats the link write's *own* persistence failure as unsafe-to-charge:

```ts
// Pre-link BEFORE the charge (KTD2 double-charge guard). If the link write did NOT persist,
// charging would be unsafe: a crash-resume would find an id-less 'submitted' section, reclaim it
// via needsSubmit() and charge a second time. Abort with the scene left reclaimable instead.
const linked = await params.onGenerationLinked(genId)
if (!linked) {
  return {
    status: 'failed',
    patch: { render_status: 'queued', generation_id: null, linked_at: null, error: 'scene claim could not be persisted — will retry' },
  }
}
```

`onGenerationLinked` (`render-scenes.ts:244-256`) writes `sections[i].generation_id` and `linked_at` to the `runs.storyboard` jsonb *before* the deduct call, and reports back whether that write actually persisted — a silently-swallowed write error there would let a later crash-resume reclaim the scene via `needsSubmit()` (which only skips scenes carrying a `generation_id`) and double-charge it.

(Scope note: only these two sites got the pre-link — they have a durable parent row to link onto. The third deduct-first site, `submit-single-scene.ts`, is a single synchronous request path with no parent row and no reclaim loop; its charge-then-crash window remains the accepted overcharge residual, mitigated only by catching a transport-level deduct throw and returning a do-not-retry error rather than a retry-inviting one.)

**(b) The transaction-lookup heal: claim first, then look the charge up by its dedupe id, then refund the exact landed amount.**

`drain-queued-shots.ts` pass 1 (`src/lib/story-studio/drain-queued-shots.ts:84-127`) now treats a shot linked to a gen row that doesn't exist, past the 5-minute `ORPHAN_AGE_MS` orphan-age gate, as the crash window rather than "nothing was charged":

```ts
if (readFailed || Date.parse(shot.updated_at) > Date.now() - ORPHAN_AGE_MS) continue
const { data: txn, error: txnReadError } = await serviceClient
  .from('credit_transactions')
  .select('amount')
  .eq('dedupe_id', shot.video_generation_id)
  .eq('type', 'deduction')
  .maybeSingle()
if (txnReadError) continue // charge state unknown — retry next pass
const { data: claimedHeal } = await serviceClient
  .from('story_shots')
  .update({
    video_status: 'failed',
    video_generation_id: null,
    error_message: 'Render was interrupted before it started — retry the shot',
  })
  .eq('id', shot.id)
  .eq('video_status', shot.video_status)
  .eq('video_generation_id', shot.video_generation_id) // CAS: lose to a concurrent submit/heal
  .select('id')
  .maybeSingle()
if (!claimedHeal) continue
if (txn) {
  const { error: refundErr } = await serviceClient.rpc('refund_credits', {
    p_publisher_id: shot.publisher_id,
    p_amount: Math.abs(txn.amount),
    p_description: 'Story Studio refund: render interrupted before job creation',
    p_related_id: null,
    p_video_gen_id: null,
  })
  if (refundErr) console.error('[story-studio] crash-heal refund error:', refundErr)
}
healed++
```

The ordering is deliberate, and it's what makes this a genuine once-only heal rather than a second race: the **CAS-claim of the reset happens first** (the `.eq('video_generation_id', shot.video_generation_id)` predicate is the compare-and-swap — it nulls the link, and a nulled link can never match this branch's filter again, so the same shot can't be healed twice), and only *then* does it look up and refund the transaction. A crash between the claim and the refund call errs toward the already-accepted #383 overcharge residual — the claim lands (the shot is marked failed, unlinked) but the refund never fires, which is safe (money stays with the house, never doubly returned) rather than unsafe (never an over-refund). The refund call itself passes `p_video_gen_id: null` since there is no gen row to key idempotency on — the once-only guarantee here comes entirely from the CAS claim, not from any RPC-side idempotency.

`render-scenes.ts`'s equivalent reconcile heal (`render-scenes.ts:615-638`) applies the same shape, gated the same way (grace window via `linked_at`, never healing a scene already `render_status:'completed'`), calling `refundVideoCredits(serviceClient, s.generation_id, publisherId, nominalCost, ...)` before resetting the scene to `queued` so it re-renders.

A side benefit: the pre-link ordering makes pass-4's old "nothing was charged" comment *true again* — a `NULL` link now genuinely means death before the pre-link, i.e. before any money moved; a *non-null* link is the signal that a charge may exist, and only that path does the transaction lookup.

**(c) The failed-read ≠ missing-row rule for destructive heals.**

Two call sites in this same review pass had conflated "the read failed" with "the row is missing," and both heals are destructive (refund + reset a shot/scene that could be live):

`render-scenes.ts`'s reconcile heal (`render-scenes.ts:603-614`):

```ts
const { data: gen, error: genReadError } = await serviceClient
  .from('ai_video_generations')
  .select('status, video_url, storage_path')
  .eq('id', s.generation_id)
  .maybeSingle()
if (genReadError) {
  // A FAILED read is NOT a missing row — every normal in-flight/completed scene has a stale
  // linked_at, so treating a transient read blip as "row missing" would refund + requeue a
  // LIVE render. Leave the scene untouched; the next pass re-reads.
  allSettled = false
  continue
}
if (!gen) {
  // ... only now is `data: null, error: null` treated as "the row genuinely doesn't exist"
```

Before the fix, `const { data: gen } = await ...maybeSingle()` discarded the error entirely; since every normal in-flight scene has a `linked_at` older than the grace window by the time the reconcile loop revisits it, a *single transient read blip* would have been indistinguishable from "row missing" and triggered a refund + requeue of a live, currently-rendering clip.

`drain-queued-shots.ts`'s `fetchGensByIds` chunk helper (`drain-queued-shots.ts:27-52`) had the same shape at the batch level — it silently returned `[]` on a failed `.in('id', …)` chunk read, which would make the new crash-heal see *every shot in that chunk* as rowless and mass-refund+reset live renders. The fix threads a `readFailed` flag back out:

```ts
async function fetchGensByIds(...): Promise<{ rows: any[]; readFailed: boolean }> {
  const rows: any[] = []
  let readFailed = false
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const { data, error } = await serviceClient
      .from('ai_video_generations')
      .select(columns)
      .in('id', ids.slice(i, i + IN_CHUNK))
    if (error) {
      readFailed = true
      continue
    }
    if (data?.length) rows.push(...data)
  }
  return { rows, readFailed }
}
```

and pass 1's crash-heal checks `readFailed` before treating a not-found id as genuinely missing.

**(d) The charge-order harness gap, briefly.** `src/lib/ai/__tests__/_charge-order.ts` is the shared test invariant every render site's test suite exercises to prove "no `pending` row exists before its own charge." Its original `assertChargeFirst` compared only the first `deduct` event to the first `pending-insert` event log-wide, so a multi-scene trace `[deduct A, insert A, insert B, deduct B]` — where scene B's row is drain-visible before scene B's own charge — passed the check even though the free-render window was open for scene B. The fix (`_charge-order.ts:51-65`) makes every entry carry its own `id` and pairs each `pending-insert` against an *earlier* `deduct` with the *same* id:

```ts
assertChargeFirst: () => {
  entries.forEach((entry, idx) => {
    if (entry.type !== 'pending-insert') return
    const before = entries.slice(0, idx)
    const paired = entry.id
      ? before.some((e) => e.type === 'deduct' && e.id === entry.id)
      : before.some((e) => e.type === 'deduct')
    expect(paired, `... free-render window reopened ...`).toBe(true)
  })
}
```

with a self-test proving the old global-only check would have false-passed the `[deduct A, insert A, insert B, deduct B]` trace.

## Why This Works

The core insight is that "deduct-first" only closes the outer window (uncharged-row-visible-to-drain) if it also solves a smaller, second-order problem: **the charge's own existence must be discoverable from the database, independent of any in-memory variable, the instant it commits.** A `genId` sitting in a local variable is not durable — a process crash erases it along with any hope of finding the transaction it paid for. Pre-linking the id onto the *parent* row (the shot, or the storyboard section) before the deduct call turns that local variable into a database fact, so any later healer can rediscover it by following the link.

Once the id is discoverable, the compensation logic can be exact rather than approximate: instead of guessing an amount to refund, the heal looks up `credit_transactions.dedupe_id = genId AND type = 'deduction'` and refunds precisely `Math.abs(txn.amount)` — the actual landed charge, not a nominal duration-based estimate (`render-scenes.ts`'s heal keeps a nominal-cost fallback only because its refund RPC would no-op anyway if the row it might have keyed on doesn't exist; the value is unused in the normal case).

The claim-then-refund ordering is what makes the heal itself safe to run concurrently and safe to crash mid-heal: the CAS claim (an `UPDATE ... WHERE video_generation_id = <the id we read>`) is a compare-and-swap that can only ever succeed once for a given id, because succeeding *nulls* the very column the predicate matches on. That makes the claim the sole source of "exactly once," and lets the refund step that follows be best-effort — if it fails or the process dies before it runs, the worst outcome is the already-accepted overcharge residual (money stays with the house), never a double-refund or a second charge. This is the same asymmetry the codebase already leans on elsewhere (`refundVideoCredits`/`refund_credits` erring toward no-op over over-crediting) — the fix extends it one level up, to the claim that decides *whether* to call refund at all.

The failed-read rule follows from a simple but easy-to-miss fact about `supabase-js`: a failed `.select()`/`.maybeSingle()` resolves to `{ data: null, error: <set> }` — syntactically identical to "the row search succeeded and found nothing" except for the `error` field. Any destructive branch that keys off "data is null" without first checking "was there an error" cannot distinguish a genuinely-missing row from a database hiccup, and for a heal whose *default* case (every live in-flight render) already looks exactly like the "missing" case from a distance, an unfiltered read failure is directly exploitable by garden-variety network flakiness, not just an edge case.

## Prevention

- **Any "deduct-first" (or generally: charge-before-durable-effect) pattern needs the charge's dedupe key durably linked to a parent row *before* the charge fires, not after.** If the only copy of the id that would let you find the transaction later lives in a local variable, a crash between the charge and the row insert makes the charge unrecoverable. Pre-link, then charge, then insert — in that order, and treat a failed pre-link write as "abort before any money moves," never as "charge anyway and hope."
- **A stale "nothing was charged" comment/assumption on an existing heal is a landmine when the ordering of the code it heals changes.** When you flip an insert-then-charge site to charge-then-insert, audit every existing recovery path that assumed the old ordering — a heal that was correct under "no row implies no charge" silently becomes a double-charge vector under the new ordering unless it's updated in lockstep.
- **Never key a compensation/refund call on an unverified guess.** Look the actual transaction up (by its dedupe id, or whatever durable trace exists) and refund the exact landed amount; this also naturally makes the refund a no-op when no transaction exists, which is the correct behavior for "death before the charge."
- **In any destructive heal (refund, reset, requeue, delete) that decides "act" based on a row appearing absent: always check `error` before treating `data: null` as "confirmed absent."** In supabase-js (and equivalent PostgREST/query-builder clients) a failed read and a successful-but-empty read are structurally identical except for the error field. This applies at both single-row (`.maybeSingle()`) and batched (`.in('id', …)`) granularity — a batch helper that swallows a chunk's error and returns `[]` propagates the same false-absence signal to every id in that chunk.
- **A CAS claim, not an RPC's own idempotency key, is what should carry the "exactly once" guarantee for a heal that has no row to key idempotency on.** When the compensating refund call can't be keyed to a row (because the row is precisely what's missing), don't rely on the RPC to dedupe it — structure the heal so the claim step itself can only ever succeed once (by nulling/mutating the exact column the claim's own predicate matches), and let the refund that follows be best-effort.
- **A shared correctness-invariant test harness must be as precise as the invariant it's asserting.** A charge-order harness that checks only "some earlier deduct happened somewhere in the log" rather than "THIS insert's own charge happened earlier" will false-pass exactly the multi-item (multi-scene) case where the bug is most likely to hide — add a self-test that proves the harness itself would catch the known-bad trace shape, not just that it accepts the known-good one.
- **This exact lesson recurred in a second subsystem within days.** The durable-agent-runtime plan initially trusted Trigger.dev's `idempotencyKey` for exactly-once paid tool calls; adversarial review broke that claim (it caches success only — the provider-charges-then-task-dies race is the one case it doesn't cover), and the corrected design is the same shape used here: a DB CAS claim taken *before* the provider call, keyed on a stable id, never trusting vendor-side idempotency. See CLAUDE.md's "Durable Agent Runtime" section. (session history)

## Related Issues

- Issue #383 (the originating free-render window) — fixed by PR #385; siblings #380/#381/#382 were filed from the same PR #379 review pass and closed via PR #386.
- [pr216-credit-billing-anti-pattern-rejected.md](../code-review/pr216-credit-billing-anti-pattern-rejected.md) — the rejected insert-first redesign whose prevention invariant ("if the row can exist before deduction commits, refunds must gate on a was-deducted signal") is the conceptual ancestor of this doc's pre-link/heal-via-dedupe-id design, for the mirror-image ordering.
- [refund-credits-video-gen-id-table-scoped-guard-silent-noop.md](../database-issues/refund-credits-video-gen-id-table-scoped-guard-silent-noop.md) — documents the `p_video_gen_id: null` unconditional-refund mechanic this heal applies; the caller owns once-only semantics (here: the CAS claim).
- [deduct-credits-dedupe-fk-violation-masked-as-402.md](../database-issues/deduct-credits-dedupe-fk-violation-masked-as-402.md) — the incident that introduced the dedicated FK-free `credit_transactions.dedupe_id` column this heal's lookup now rides on. Its "stop passing p_dedupe_id" step 1 described the pre-migration state; the dedicated-column follow-up (its step 4) is now the load-bearing design, and `p_dedupe_id` is passed again at all three render sites.
- [refund-credits-related-run-id-fk-silent-video-refund-failure.md](../database-issues/refund-credits-related-run-id-fk-silent-video-refund-failure.md) — the 2026-07-14 discovery that `refund_credits`'s `p_related_id` FKs `runs` (not `ai_video_generations`), which had silently broken every video refund in product history (616 rows / 6,065 credits backfilled). Background for why every refund call here passes `p_related_id: null`. (session history)
- [webhook-poll-race-cas-idempotency-downloading-status.md](../logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md) — establishes the claim-before-acting CAS discipline this heal reuses structurally.
- [credit-based-billing-ai-video-generation.md](../architecture-issues/credit-based-billing-ai-video-generation.md) — the umbrella deduct/refund-on-failure architecture this learning is a delta on.
