---
title: "A liveness guard must read evidence that survives the transitions it is trying to detect"
date: "2026-07-27"
category: "conventions"
module: "src/lib/content/graphics-queue.ts, src/app/api/cron/reap-stranded-tasks/route.ts"
problem_type: "convention"
component: "background_job"
severity: "high"
applies_when:
  - "designing a staleness or liveness sweep (reaper, watchdog, cron) that must decide whether a queue, worker, or run is stranded versus merely busy"
  - "choosing which timestamp or metadata field a health-check probe reads to infer that a process is still alive"
  - "writing a metadata-rebuild path that reconstructs a bookkeeping object from a fixed whitelist of keys on every state transition"
  - "reviewing a 'last active at' probe for whether the write that ENDS the state being measured also erases the evidence it depends on"
  - "the resource being swept is worked oldest-first, so a fixed-age window alone cannot distinguish stranded from merely-next-in-line"
symptoms:
  - "the liveness probe reads a stamp that every write ending the work drops, so it really asks 'is something happening this exact instant' rather than 'was this served recently'"
  - "the sweep that runs immediately before the liveness check already erased the stamps the check is about to read"
  - "a fast-failing attempt leaves no trace at all, reading identically to a worker that has been dead for hours"
  - "a healthy backlog under load produces the same negative signal as a genuinely dead worker, so the guard fires hardest exactly when the queue is busiest"
root_cause: "logic_error"
resolution_type: "code_fix"
related_components:
  - "database"
tags:
  - "liveness-probe"
  - "staleness-guard"
  - "graphics-queue"
  - "cron-reaper"
  - "sticky-timestamp"
  - "eng-184"
  - "metadata-whitelist"
---

# A liveness guard must read evidence that survives the transitions it is trying to detect

## Context

A guard that decides "is this row stranded?" needs two inputs: how long the row has waited, and whether the thing that should be servicing it is still alive. The second input is the hard one, and it has a failure mode that reads as correct in review: **the guard probes a field that the very transitions it is trying to detect erase.**

The worked example is ENG-184 (PR #467). The cron reaper `src/app/api/cron/reap-stranded-tasks/route.ts` gained a third sweep, for runs parked in `runs.status = 'awaiting_image'` — the graphics queue's waiting state. A disabled or misconfigured graphics cron leaves rows there forever, and those rows block automation's in-progress guard, so something outside the drain has to notice. (This gap was consciously scoped out of ENG-179 and tracked as its own ticket rather than discovered later — session history.)

**Age alone cannot decide whether such a row is stranded.** Three facts in the tree conspire:

- The drain claims at most one graphic per tick — `export const MAX_GRAPHICS_PER_TICK = 1` (`src/lib/content/graphics-queue.ts:48`).
- That cron runs every minute — `{"path": "/api/cron/graphics-queue", "schedule": "* * * * *"}` (`vercel.json:39-42`), against a reaper on `*/5 * * * *` (`vercel.json:4-6`).
- `drainGraphicsQueue` serves **oldest-first**: `.order('created_at', { ascending: true })` (`src/lib/content/graphics-queue.ts:212`). Ticks do overlap on *different* rows, because the claim CASes `awaiting_image → rendering` (`graphics-queue.ts:252-262`), but each tick still takes one row.

So a backlog deeper than the window's minute count leaves its tail past any fixed cutoff while the queue drains perfectly healthily — and because service is oldest-first, the rows that age out are precisely the ones about to be rendered. A pure age cutoff would fail work an operator is waiting for, at exactly the moment the queue is busiest.

The sweep therefore demands **positive evidence that the drain is dead** before it touches anything (`route.ts:346-378`). That gate is where the interesting defect lived.

## Guidance

**A liveness or staleness guard must read evidence that SURVIVES the transitions it is trying to detect.** Before you wire a probe to a field, ask two questions about that field:

1. **Who erases it, and when?** Not "who writes it" — who *removes* it. If any writer on the normal happy path clears the field, the probe is not measuring liveness; it is measuring "is the thing happening in this exact instant".
2. **Does the failure the probe is meant to catch ever leave a trace?** A worker that dies fast, or fails before it reaches the stamping code, registers nothing. A probe keyed to in-flight state answers NO for it and for a perfectly healthy idle worker, and cannot tell them apart.

The corrective shape is a **receipt, not a flag**:

- Record that the work **happened**, not that it is **in flight**. `last_claim_at` (a timestamp of the most recent claim) is a receipt; `rendering_started_at` (a stamp deleted when rendering ends) is a flag.
- Make **freshness** the test rather than presence. An old receipt simply stops counting, so the field never needs clearing and no writer needs to remember to clear it. Freshness here means the receipt's *age*, and this bullet is written for the moment you design the field; the other reading — is the stored value still what today's producer would emit — needs a fresh derivation to compare against, not a clock (see [a proxy predicate becomes a silent no-op when the schema grows](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)).
- **Enforce stickiness at the single point that rebuilds the object**, not at each call site. If N writers construct the state, the fix that patches N writers is one PR away from N+1.
- Decide which direction a wrong answer fails in, and make the probe's error path take the safe one. Here, "the probe query errored" counts as *alive*: `const drainLooksDead = !claimProbeError && !drainClaimedRecently` (`route.ts:370`). Reaping is irreversible, so "I could not find out" must never mean "it is dead".

## Why This Matters

The defect was on the expensive side of the asymmetry. The gate's whole purpose is to stop the sweep from failing a healthy backlog; wired to an erasable stamp, it would have **declared the backlog stranded exactly when the queue was busiest** — the failure it was added to prevent, arriving through its own safety mechanism.

The mechanism, verified in the tree: everything in `GraphicsQueueMeta` is rebuilt from a whitelist by `withQueueMeta`, not merged (`src/lib/content/graphics-queue.ts:190-197`). Every write that *ends* a render goes through it and passes no `rendering_started_at`:

- the completion write — `metadata: withQueueMeta(row.metadata, { attempts: attempt })` (`graphics-queue.ts:339`);
- the terminal failure — `withQueueMeta(row.metadata, { attempts: attempt, last_error: reason })` in `failGraphicRun` (`graphics-queue.ts:642`) and in `failQueuedGraphicRun` (`graphics-queue.ts:899`);
- the requeue — `metadataForAwaitingImage` (`graphics-queue.ts:165-179`), which calls `withQueueMeta` with `attempts`, `last_error` and a fresh `queued_at` and nothing else.

Dropping `rendering_started_at` on those paths is *correct and deliberate* — the stranded-**render** sweep measures against it, and leaving it behind would let that sweep measure a row that is no longer rendering. `graphics-queue.test.ts` pins the erasure: `expect((db.runs[0].metadata as any).graphics_queue.rendering_started_at).toBeUndefined()` (`src/lib/content/__tests__/graphics-queue.test.ts:329`). The field was doing its job. It just could not also do a second, incompatible job.

**Neither half of the trap was careless, which is why it survived review.** `rendering_started_at` was introduced during the original ENG-179 implementation to fix a *different* clock bug — the reaper was sweeping `rendering` rows by `created_at`, which would have killed a retried graphic mid-render, since a retry does not move `created_at`. That fix was mutation-tested as load-bearing at the time (session history). The whitelist rebuild, meanwhile, appears to have arrived as part of a "route both the reaper and the normal failure path through one shared terminal writer" refactor, itself a P0 review fix; no session called out that the shared writer also strips the claim stamp (session history). A correct field and a correct refactor combined into an incorrect probe. Reviewing either change in isolation would not have surfaced it.

Two extra multipliers made the original probe worse than merely narrow:

- **Fast failures never register at all.** A provider refusal, an oversized image, a missing storyboard — the render ends in seconds and the stamp is gone before any reaper tick could see it.
- **The reaper erases the evidence itself, earlier in the same tick.** The `rendering` sweep loop (`route.ts:285-305`) calls `resolveStrandedGraphicRun`, whose terminal writes route through `withQueueMeta`. It runs above the probe (`route.ts:346`) in the same invocation, and nothing between them writes `graphics_queue` — so the sweep can clear the very stamps the probe is about to look for.

Both reviewers who caught this were reading the same diff everyone else had approved; one was a cross-model adversarial pass. Neither found it by spotting a bad line — the probe line looks fine in isolation. They found it by asking who *deletes* the field. That question belongs in the checklist for any guard.

## When to Apply

Reach for this rule whenever a component decides the health of another component from persisted state:

- A reaper, sweeper, or watchdog gating on "has the worker done anything lately".
- A heartbeat or lease implemented as a field on a domain row rather than a dedicated one — especially when that row's state object is rebuilt (whitelist, `Object.assign` over a fresh literal, a serializer, a zod `.parse()` that strips unknown keys) rather than merged.
- Any queue where the servicer is rate-limited and serves oldest-first, so depth and staleness are indistinguishable from the outside.
- Any place two clocks are already stored on one object and someone proposes reusing one of them for a new question. The tell is that a field's doc comment has to describe two different consumers with different lifetimes.

It does **not** apply where the flag genuinely is the question ("is a render in flight right now, so don't start a second one") — the CAS claim at `graphics-queue.ts:252-262` is that, and it is correct.

## Examples

### Before — the probe read a stamp the drain deletes

```ts
const { data: recentClaims, error: claimProbeError } = await client
  .from('runs')
  .select('id')
  .gt('metadata->graphics_queue->>rendering_started_at', new Date(graphicQueueCutoffMs).toISOString())
  .limit(1)

const drainLooksDead = !claimProbeError && (recentClaims ?? []).length === 0
```

Reads as "did the drain claim anything inside the window". Actually asks "is a render in flight in this instant", because the completion, failure and requeue writes all erase `rendering_started_at`.

### After — a sticky receipt, carried forward at the one point that rebuilds the object

The claim stamps both clocks in the same statement (`src/lib/content/graphics-queue.ts:224-230`):

```ts
const claimMetadata = withQueueMeta(claimTarget.metadata, {
  ...meta,
  rendering_started_at: new Date().toISOString(),
  // The drain's liveness receipt, stamped by the ONE statement that proves the queue is being
  // served. Unlike the line above it, this survives the render's outcome.
  last_claim_at: new Date().toISOString(),
})
```

and `withQueueMeta` — not its five call sites — is what makes it survive (`graphics-queue.ts:190-197`):

```ts
function withQueueMeta(metadata: unknown, next: GraphicsQueueMeta): Record<string, unknown> {
  const base = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>) : {}
  const carriedClaim = next.last_claim_at ?? readGraphicsQueueMeta(metadata).last_claim_at
  return {
    ...base,
    graphics_queue: { ...next, ...(carriedClaim ? { last_claim_at: carriedClaim } : {}) },
  }
}
```

Its own doc comment states the reason for the placement: enforcement is here "because there are five of them and the next one added would silently erase the reaper's only evidence that the queue is being served."

The probe then reads the receipt and tests **freshness**, parsing numerically rather than trusting a lexicographic jsonb comparison (`route.ts:348-370`):

```ts
const { data: claimRows, error: claimProbeError } = await client
  .from('runs')
  .select('metadata')
  .gt(LAST_CLAIM_AT_PATH, probeFloor)
  .order(LAST_CLAIM_AT_PATH, { ascending: true })
  .limit(CLAIM_PROBE_CANDIDATES)

const drainClaimedRecently = (claimRows ?? []).some((r) => {
  const at = readGraphicsQueueMeta(r.metadata).last_claim_at
  const ms = at ? Date.parse(at) : NaN
  return Number.isFinite(ms) && ms <= probedAt + CLAIM_SKEW_TOLERANCE_MS && ms > graphicQueueCutoffMs
})

const drainLooksDead = !claimProbeError && !drainClaimedRecently
```

`LAST_CLAIM_AT_PATH = 'metadata->graphics_queue->>last_claim_at'` is exported from the queue module (`graphics-queue.ts:131`) so the writer, the probe and the tests share one spelling — postgrest-js appends a column string verbatim, so a typo does not error, it silently matches no row. `CLAIM_SKEW_TOLERANCE_MS` (`route.ts:123`) allows five minutes of clock skew, because the receipt is written by a different serverless instance; anything beyond that is treated as corruption, not proof of life.

### The second-order trap: a sticky field is only as sticky as the object you build on

The first version of the carry-forward still lost the receipt. The post-claim writes in `drainGraphicsQueue` were built on the metadata snapshot read at the top of the iteration — *before* the claim — so the completion write reinstated a `graphics_queue` object with no `last_claim_at`. The carry-forward worked perfectly and was handed pre-claim input.

The loop now rebinds to the claimed metadata before anything below it runs (`graphics-queue.ts:231-235`):

```ts
// Every write BELOW the claim has to build on the claimed metadata, not on the snapshot this
// iteration read before it. Building on the stale snapshot silently reverted the claim's own
// bookkeeping — the completion write reinstated a `graphics_queue` with no `last_claim_at`, which
// erased the reaper's only evidence that this queue is being served at all.
const row = { ...claimTarget, metadata: claimMetadata as typeof claimTarget.metadata }
```

That one was caught by a test rather than by reading the code. Worth internalising: "the field is preserved by the constructor" and "the field survives an end-to-end pass" are different claims, and only the second is the one you need.

### Prevention: pin it by mutation, against a named test

The repo's discipline is to break one guard and confirm a *named* test goes red. This learning has that coverage:

- Reverting the probe to the erasable stamp reddens `leaves the queue alone when the drain claimed something recently` (`src/app/api/cron/reap-stranded-tasks/route.test.ts:538`) — its fixture supplies only a `last_claim_at` receipt (`claimedAtReceipt`, `route.test.ts:98`), so a probe reading `rendering_started_at` finds nothing, concludes the drain is dead, and reaps a healthy row.
- The opposite direction — a gate that suppresses recovery forever — is pinned by `reaps when the drain last claimed something long before the window` (`route.test.ts:557`) and `ignores a future-dated claim receipt rather than trusting it forever` (`route.test.ts:574`).
- The stickiness itself is pinned across all three render outcomes by `stamps a claim receipt that SURVIVES the render outcome` (`src/lib/content/__tests__/graphics-queue.test.ts:341`) — success, fast-failure requeue, terminal failure — and across the operator path by `keeps the claim receipt across an operator retry` (`graphics-queue.test.ts:369`).

A guard with only the first kind of test is half-tested: it proves you do not reap a live queue, and says nothing about whether you can still reap a dead one. Write both, and check that each fails when you mutate the code the other direction.

## Related

- [Re-routed fallback rows are born stale](../logic-errors/fallback-reroute-born-stale-created-at-premature-recovery.md) — the sibling failure, one level up: *pick the right clock* (use a per-attempt stamp, not `created_at`). This doc is the case where the per-attempt stamp was already correct and still failed, because the transition being detected erases it. Read both: "choose the right clock" and "check what erases the clock you chose" are separate, individually load-bearing rules.
- [A preview deployment cannot verify a queue whose cron is already live](a-preview-deployment-cannot-verify-a-queue-whose-cron-is-already-live.md) — same module and PR lineage (#462 → #467). Relevant to *validating* this fix: with the cron live in production, a preview cannot exercise the drain, so verification happens post-merge against production.
- [A test double that cannot fail cannot exercise failure handling](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) — the same shape one layer down. There, a double structurally could not represent a failure; here, a field structurally could not carry the signal. Both look correct until you ask what the thing is incapable of expressing.
- [A safety gate must be cleared by evidence about the exact thing being gated](gate-evidence-must-be-about-the-exact-thing-being-gated.md) — the general family. That doc covers evidence about the *wrong subject*; this one covers evidence with the *wrong lifetime*. The family has more axes than two, and neither extra one is a sub-case: that doc's own temporal corollary (correct evidence, transformed *after* the check), and [a proxy predicate becomes a silent no-op when the schema grows](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md) — right subject, right lifetime, nothing erased, but a presence test that stopped being equivalent to "is this current" the moment its producer gained fields.
- ENG-184 · PR #467 (merged) — the origin. Predecessors on the same queue: PR #462 (ENG-179, graphics off the request), #464, #466.
