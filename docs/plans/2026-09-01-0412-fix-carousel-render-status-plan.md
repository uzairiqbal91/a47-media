---
title: Carousel Render Status - Plan
type: fix
date: 2026-09-01
topic: carousel-render-status
issue: ENG-475
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
---

# Carousel Render Status - Plan

## Goal Capsule

- **Objective.** An operator who generates a carousel can always tell, without reloading, whether its
  pictures are still being drawn, have arrived, or have failed. No card is ever silently grey.
- **Means.** Read `content_render_variants.status`, which already records the truth for every row,
  instead of inferring it from "carousel with no images" plus a wall clock. Three seams: the feed
  card, the detail panel, and the agent's honesty rule.
- **Stop conditions.**
  - Stop if reading variant status turns out not to cover the legacy `generated_image_urls` path —
    a card that regressed to no signal is worse than today's guess.
  - Stop if the honesty change makes the agent claim work is outstanding when it is complete; a
    false "still rendering" trains operators to ignore the signal.
- **Open blockers.** None.
- **Execution profile.** Reported by Ken 2026-08-31 as "sometimes the content is still rendering but
  it does not show or tell the user". Affects every carousel, every time.
- **Tail ownership.** Standard: branch, tests, tsc, Vercel preview, PR to `upstream` (A47-AI). Hold
  the PR until Ken has tested the preview. No migration — the column already exists.

---

## Problem Frame

### Every carousel has a multi-minute blank window. That is the normal case, not an edge case.

The card is written when the copy is saved; the pictures are rendered afterwards. Measured on prod
over the 14 days to 2026-09-01, across 180 carousels that rendered successfully:

| Card appears → all images ready | |
| -- | -- |
| p50 | 3.2 min |
| p75 | 4.6 min |
| p90 | 7.8 min |
| p99 | 20.7 min |
| max | 71.6 min |

20.7% wait longer than 5 minutes; 3.4% wait longer than 10.

### Three mechanisms make that wait unreadable

**1. The card guesses instead of reading.** "Still rendering?" is inferred from
`hasCarousel && !hasImages` plus a clock, while `content_render_variants.status` already records
`queued | rendering | pass | needs_review | failed` for that exact row, keyed by the
`content_output_id` the route already filters on. `ContentFeed.tsx:715` states the consequence
plainly: *"a FAILED render is indistinguishable from a slow one: it is polled for ten minutes and
then left as an unexplained grey card."*

**2. The watch window closes at 10 minutes, and admission is gated on it.**
`AWAITING_IMAGE_MAX_AGE_MS` refuses to watch any row older than 10 minutes *even on a fresh mount*,
and when the attempt budget is spent the card simply goes quiet — no "gave up, reload" message. The
sibling watcher (`useInFlightRunWatcher`) does toast in the same situation.

**3. The detail panel never re-polls.** It reads `/detail` once on open. Opening a pending carousel
shows it empty until you close and re-open — on the surface an operator goes to *because* the card
looked blank. Documented at `ContentFeed.tsx:729` and deliberately deferred there.

### And the run says "completed" while the pictures do not exist

`graphic-queued-honesty.ts` exists to stop the agent claiming a graphic is ready before it is. It
keys off run statuses `awaiting_image` and `rendering` — statuses **only infographics ever enter**
(`pipeline.ts:1051` sets `queuedForImage` in the infographic branch alone). A carousel flips straight
to `completed`, so the honesty rule never engages for the format that waits the longest.

### The separate failure this exposes, deliberately NOT fixed here

30 of 210 carousels in the same window (14.4%) have no images anywhere — no legacy URLs, no variant
rows, and **no QA record**. The `render.ok === false` path writes a QA record; the thrown path at
`orchestrator.ts:762` catches, logs to console, and writes nothing. 30 of 30 having nothing means the
render threw. The blank rate rose from 8.3% before 2026-08-30 16:00 UTC to 19.5% after.

That is a real regression and it gets its own ticket. It is out of scope here for a reason that is
also the argument for doing this work first: **reading variant status makes those failures visible**
rather than leaving them as grey cards indistinguishable from slow ones. Diagnosing the throw is
easier once the UI stops hiding it.

---

## Key Decisions

- **Read the recorded status; do not improve the guess.** (Chosen over widening
  `AWAITING_IMAGE_MAX_AGE_MS`, which only moves the cliff, and over adding a second inferred signal.)
  Reading `content_render_variants.status` retires the age window, the attempt budget and the clock
  correction together. Governs R1, R2, R5.
- **A failed render says so, with a retry.** (Chosen over showing "failed" with no affordance.) The
  render-carousel route already exists at `/api/content-feed/[id]/render-carousel`. Governs R3.
- **The detail panel polls only while a render is pending.** (Chosen over polling always, and over a
  realtime subscription — an UPDATE subscription re-ships the large `content` jsonb on every
  heartbeat, which `ContentFeed.tsx:710` documents as the reason it was not used.) Governs R4.
- **Carousels get the honesty status, infographics keep theirs.** (Chosen over teaching the honesty
  module to read variant rows: the module is deliberately status-derived, and a second source of
  truth is how the two copies drift.) Governs R6.
- **The legacy `generated_image_urls` path keeps working.** Rows predating variant rows must still
  read as complete. Governs R7.

---

## Requirements

- **R1.** The feed card derives its image state from `content_render_variants.status` for the row,
  falling back to `generated_image_urls` when no variant rows exist.
- **R2.** A carousel whose variants are `queued` or `rendering` shows a rendering state naming
  progress (slides done / expected), with no time limit on how long that state may persist.
- **R3.** A carousel whose variants are `failed` shows a failure state with the reason and a retry
  action, never a grey card.
- **R4.** The detail panel refreshes while a render is pending, so a piece opened mid-render fills in
  without the operator closing and re-opening it.
- **R5.** `AWAITING_IMAGE_MAX_AGE_MS`, its derived poll budget and the admission gate are removed —
  not raised. Nothing may depend on a wall clock to decide whether work is happening.
- **R6.** A carousel run whose pictures are outstanding is reported to the agent as outstanding, so
  the GRAPHICS HONESTY rule engages and the agent does not say the carousel is ready.
- **R7.** A row with images in `generated_image_urls` and no variant rows still reads as complete.

## Anti-Requirements

- **AR1.** Do not fix the thrown render at `orchestrator.ts:762`. Separate ticket, separate risk.
- **AR2.** Do not change render timing, the queue, or `MAX_GRAPHICS_PER_TICK`. This plan changes what
  the operator is told, not how fast the work happens.
- **AR3.** Do not touch the infographic `awaiting_image` path. It works and its honesty rule engages.

---

## Work Units

**U1 — Feed card reads the real status.** (R1, R2, R5, R7)
Extend the image-status route to return variant status alongside readiness; switch
`ContentFeed`/`ContentFeedItem` to render from it; delete the age window, poll budget and clock
correction.
*Verify:* a carousel mid-render shows a rendering state past 10 minutes; a legacy row still reads
complete; unit tests cover queued / rendering / failed / legacy.

**U2 — Failure state and retry.** (R3)
Card renders the failure with its reason and wires the existing render-carousel route.
*Verify:* a row with a `failed` variant shows failure copy and the retry re-renders it.

**U3 — Detail panel re-polls while pending.** (R4)
*Verify:* open a piece mid-render; images appear without closing the panel.

**U4 — Carousel honesty.** (R6)
Report outstanding carousel pictures through the same honesty seam infographics use.
*Verify:* the agent says the carousel is queued, not ready, while variants are unfinished.

---

## Verification

- `npm run test:run` green, including new tests for each of U1–U4.
- `npx tsc --noEmit` clean.
- Vercel preview: generate a carousel and watch one full cycle — card appears, rendering state with
  progress, images land, state clears. Then force a failure and confirm the failure state and retry.
- Confirm on the preview that a >10-minute render still shows its state, which is what today's build
  cannot do.

## Rollback

UI-layer only, no migration and no schema change. Revert the branch; the inferred behaviour returns
exactly as it is today.
