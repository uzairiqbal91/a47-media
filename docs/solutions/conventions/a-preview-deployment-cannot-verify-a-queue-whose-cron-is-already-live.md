---
title: "A preview deployment cannot verify a queue whose cron is already live — one shared database means production claims the row first"
date: "2026-07-26"
category: "conventions"
module: "src/lib/content/graphics-queue.ts, src/app/api/cron/, vercel.json"
problem_type: "convention"
component: "background_job"
severity: "medium"
applies_when:
  - smoke-testing a cron-drained queue on a Vercel preview deployment
  - planning how to verify background work that is already shipped to production
  - adding a new cron to vercel.json and deciding where it can be exercised
  - reasoning about why a preview drain returned zero claimed rows
tags:
  - vercel
  - cron
  - preview-deployment
  - queue
  - compare-and-set
  - smoke-test
  - shared-database
  - verification
---

# A preview deployment cannot verify a queue whose cron is already live — one shared database means production claims the row first

## Context

Vercel preview deployments in this repo talk to the **same Supabase project as production** — there
is one database, not one per environment. That is long-standing and normally invisible: a preview
reads and writes the same rows, which is exactly what makes preview testing of request/response
behaviour realistic.

Vercel also **only runs scheduled jobs on production deployments**, never on previews. Taken
together, those two facts produce a conclusion that is easy to state afterwards and easy to miss in
advance:

> Before a queue's cron exists in production, a preview is the *only* thing that can drain it.
> After that cron ships, a preview can *never* drain it again.

ENG-179 moved graphic rendering off the chat request onto a cron-drained queue
(`/api/cron/graphics-queue`, `* * * * *` in `vercel.json`). During review the plan for smoke-testing
was: generate a graphic on the preview, then hand-trigger the preview's cron endpoint with
`CRON_SECRET`. That worked, exactly once, because the cron did not yet exist in production. The
verification plan was then reused after the merge and silently stopped being possible.

## Guidance

**Once a queue's drain cron is registered in `vercel.json` and deployed to production, verify that
queue on production after merge. Do not plan a preview-based smoke test of the drain step.**

Three consequences worth planning around:

1. **Production wins every race, by design.** The drain claims rows with a compare-and-set
   (`src/lib/content/graphics-queue.ts:259` — `.eq('status', RUN_STATUS_AWAITING_IMAGE)`), so
   whichever worker gets there first owns the row and every other worker correctly skips it.
   Production's cron ticks every 60 seconds; a human triggering a preview endpoint cannot reliably
   beat that. The preview is not broken when it returns `claimed: 0` — it is the CAS working.

2. **The preview will still run the OLD code against the SAME rows.** This is the sharp edge. A
   queued row created while testing a fix on a preview is visible to production's cron, which is
   running whatever is currently deployed. A row queued to exercise a fix can therefore be consumed
   by the unfixed build before the fix merges.

3. **Anything queued during preview testing is real production work.** It drains on production's
   schedule, spends whatever the render spends, and lands in a real workspace's feed.

**What to do instead:** merge behind whatever gate the change needs, let production deploy, then
exercise the queue there. Every part of a queue-backed feature *other* than the drain — the request
that enqueues, the row that lands, the UI states, the failure surfaces — is still fully testable on
a preview, and that is where preview testing keeps its value.

## Why This Matters

The failure is quiet and it costs money.

Measured on 2026-07-26, immediately after ENG-179 merged (PR #462, merge `e890b4ac`), while
verifying the follow-up fix in PR #464:

| Time (UTC) | Event |
|---|---|
| 14:39:32 | Operator clicks **Retry image**; run returns to `awaiting_image`, attempts reset to 0 |
| 14:39:39 | **Production's cron claims the row** — 7 seconds later, running the pre-fix build |
| ~14:39:41 | Preview drain (with the fix) returns `claimed: 0, skipped: 0` — the row was already gone |
| ~15:03 | Run fails again after burning all 3 attempts on the unfixed code |

The intended test — "run the exact image that failed through the new encoder" — never happened, and
three paid image generations were spent reproducing a known failure. Nothing alerted; the preview
drain returned HTTP 200 with a perfectly healthy-looking all-zeros body, because from its point of
view there was simply nothing to do.

Note what the zeros actually meant. `claimed: 0` **and** `skipped: 0` together say the *queue read*
found no rows at all — the row had already left `awaiting_image` before the read, so it was never
even a claim candidate. A `skipped: 1` would have meant "we saw it and lost the claim". The two
zeros are a quieter signal than a lost claim, and easier to misread as "nothing was queued".

This generalises past graphics. This repo runs **21 cron jobs** against one shared Supabase project;
every one of them has the same property. Any future queue-backed feature inherits this the moment
its cron ships.

## When to Apply

- Planning a smoke test for anything drained by `/api/cron/*`
- Writing the verification section of a plan that introduces a queue
- Interpreting a preview cron endpoint that returns success while doing nothing
- Deciding whether a fix can be validated before merge (for the drain step: it cannot)

The inverse is also worth stating: **before** the cron is registered in production, a preview drain
is not just possible but the *only* way to exercise it — which is precisely why the technique looks
reusable and is not.

## Examples

**What the preview drain returns once production owns the queue:**

```bash
# Preview deployment, correct CRON_SECRET, a row genuinely queued moments earlier
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://<preview>.vercel.app/api/cron/graphics-queue"

{"success":true,"claimed":0,"rendered":0,"requeued":0,"failed":0,"skipped":0,"unresolved":0}
```

Success, zero work, no error anywhere — and the row is already rendering on production.

**Verification plan, before and after the cron ships:**

```diff
- 1. Generate a graphic on the preview deployment
- 2. Hand-trigger the preview's cron endpoint to drain it
- 3. Confirm the image lands
+ 1. Merge; wait for the production deploy to report Ready
+ 2. Generate a graphic (or retry a failed one) in a test workspace on production
+ 3. Confirm the image lands on the next cron tick — no manual trigger needed
```

**Still worth testing on a preview** — everything up to the enqueue:

- the turn ends promptly and says "queued"
- the `content_outputs` row lands with its copy and caption and no image
- the feed shows a queued placeholder, scoped to the right conversation
- a failed row renders a retryable card and posts one chat message

Only the drain itself has moved out of reach.

## Related Issues

- [A harness that mirrors production inherits the bug it measures](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — the sibling failure: there, the instrument was wrong; here, the instrument was correct but could never acquire the work.
- [A test double that cannot fail cannot exercise failure handling](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) — same family: a verification step that looks like it ran and did not.
- [A liveness guard must read evidence that survives the transitions it is trying to detect](a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md) — same module, next PR (#462 → #467). Its drain-liveness gate is exactly the kind of change this trap governs: it can only be exercised against production, never a preview.
- PR #462 — the graphics queue (`awaiting_image` → `rendering` → `completed`, CAS-claimed).
- PR #464 — the follow-up whose verification this trap disrupted.
