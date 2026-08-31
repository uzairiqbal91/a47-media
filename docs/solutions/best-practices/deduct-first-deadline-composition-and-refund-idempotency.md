---
title: "Deduct-first money path — deadline composition + refund idempotency"
date: 2026-07-19
category: best-practices
tags: [credits, deduct-credits, refund-credits, maxDuration, vercel, deadline, idempotency, seedream, infographics]
components:
  - "src/lib/content/infographic-image.ts"
related_features: ["#346 native infographics", "deduct-first crash window"]
last_refreshed: 2026-07-23
---

# Deduct-first money path — deadline composition + refund idempotency

Two money-path defects surfaced (and were fixed) during the #346 Seedream infographic
migration's merge-safety review. Both are general and recur anywhere the pattern is
"`deduct_credits` → do slow work → refund on failure."

## 1. Per-leg deadlines do NOT compose to a route-level bound

**The trap.** A generation function bounded each slow leg with its own timeout:

```ts
const composed = await withDeadline(postProcess(), 60_000, 'post')   // 60s
await withDeadline(upload(composed), 60_000, 'upload')               // 60s
// plus the render leg: withDeadline(seedream(), 210_000)            // 210s
```

Each leg is individually under its deadline, but the **sum** (210 + 60 + 60 = 330s)
exceeds the route's `maxDuration = 300`. A render that runs ~205s, post ~55s, upload
~45s reaches ~305s total — Vercel kills the function mid-upload, **no `withDeadline`
fires, nothing throws, the handler-wide catch never runs, and the refund never
executes.** The user is charged and the run is stranded at `generating`. This is the
exact deduct-first crash window the deadlines were added to close.

**The fix.** Bound the WHOLE post-deduct path so the deadlines COMPOSE to `< maxDuration`
with headroom. Collapse the sequential legs under one deadline:

```ts
const render = await withDeadline(seedream(...), 210_000, 'render')       // ≤210s
await withDeadline(downloadOverlayUpload(render), 60_000, 'post')          // ≤60s
// 210 + 60 = 270 ≤ maxDuration(300), a hard ceiling — always throws before Vercel kills.
```

**Rule:** the sum of every `withDeadline` on the critical path AFTER `deduct_credits`
must be provably `≤ maxDuration - headroom`. Adding a per-leg timer does not help if the
timers add up past the wall clock. Timing out THROWS, which is what lets the refund run —
a Vercel kill does not.

**Agent-tool corollary.** The same "provably `≤ maxDuration`" bound applies to *agent tools*, but on
that surface there is currently **nothing enforcing it**. A deduct-first paid tool is bounded only by
its own vendor timeout, which no caller derives from a remaining budget — so the bound has to be
established by construction (a vendor timeout provably shorter than a *declared* enclosing ceiling)
rather than by a guard. This used to be gated by a `PAID_TOOL_MIN_MS` registry in
`src/lib/agent/agent-loop.ts`; that file and registry were deleted by the 2026-07-23 WorkflowAgent
cutover and have no successor gate. See
[`paid-agent-tool-bounded-only-by-its-own-timeout`](../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md).

## 2. Do NOT retry a refund RPC that has no dedupe key

**The trap.** A "more robust" refund helper retried `refund_credits` on a fresh client
when the first call returned an error:

```ts
for (let attempt = 0; attempt < 2 && refundAmount > 0; attempt++) {
  const { error } = await client.rpc('refund_credits', { p_publisher_id, p_amount, p_description })
  if (!error) refundAmount = 0
}
```

`refund_credits(p_publisher_id, p_amount, …)` is **idempotent only when a dedupe key
(`p_video_gen_id`) is supplied** — and content-credit refunds have none. When the first
call COMMITS on Postgres but the HTTP response is lost to a network blip, supabase-js
returns `{ error }`, the loop retries, and the user is **credited twice** for one
deducted charge — silent, unbounded money loss.

**The fix.** A single attempt. A transient refund miss leaves the charge un-refunded,
which is **recoverable** (logged, and staff-visible once wired to `ops_alerts`) — strictly
safer than a non-idempotent retry that can double-credit. Only retry a mutation you can
prove is idempotent (a dedupe key the RPC actually honors, or a CAS).

## 3. Corollary — a paid step's "safety" fix must not silently revert paid work

Two smaller regressions in the same review:

- A `slice(-4)` cap on accumulated refine instructions dropped the earliest paid-for
  instruction on the 5th refine. Cap by a generous CHARACTER budget (newest kept), not a
  fixed count, so normal use never drops a change the user paid for.
- On a transient provenance-read error, prefer to THROW (refund + retry) over silently
  falling back to a *different* source that changes the delivered output. A refunded,
  retryable failure beats a silently-wrong paid result.

## Process note — verify HEAD before trusting it

Entering an existing git worktree by path can leave it **detached at another branch's
commit**. A commit-range code review (`git diff A~1...A`) still diffs the right objects,
but its finder agents READ the working tree — so a detached worktree makes them review
the wrong files. Always `git rev-parse --abbrev-ref HEAD` / `git switch <branch>` to
confirm the worktree is on its branch before trusting a review run; re-run any review that
read a mismatched tree.

**The rule is broader than the trigger and the blast radius stated above**, both of which
this note originally scoped too narrowly. `HEAD` can be wrong with no worktree, no
path-entry and no detach — a peer agent session sharing the checkout moves it, and elapsed
time since your last look is the only precondition. And the damage is not confined to a
bad *read*: branching from an unverified `HEAD` produces a bad *write*, a branch whose base
is another session's commit, which then rides into `main` inside your squash merge. Verify
before a branch or a commit, not only before a review, and prefer naming the base outright
(`git checkout -b <name> origin/main`) so there is no observation left to go stale. Full
case: [`git checkout -b` branches from live HEAD](../workflow-issues/git-checkout-b-branches-from-live-head-not-the-session-banner.md).
