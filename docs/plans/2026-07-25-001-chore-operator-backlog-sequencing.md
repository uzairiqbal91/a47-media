---
title: Operator Backlog — Sequencing & Cycle 2 Workstream
type: chore
date: 2026-07-25
revised: 2026-07-26 (cycle 2 planning — ladder reprioritised, per-person tracks assigned)
topic: operator-backlog-sequencing
source_plan: docs/plans/2026-07-24-001-feat-operator-platform-backlog-plan.md
scope: A47 Newsroom project only
cycle: 2 (2026-07-26 → 2026-08-02)
---

# Operator Backlog — Sequencing & Cycle 2 Workstream

Scoped to the **A47 Newsroom** Linear project. A47 News and A47 Video issues are out of
scope here even where the same person owns them.

> **The ladder inverted on 2026-07-26.** The 2026-07-25 revision put the publishing and
> scheduling spine first, on the reasoning that every later group depends on real publishing
> existing. That is still true structurally — but publishing to client platforms stays
> **manual** through cycle 2, so the spine buys nothing this week. It is deprioritised, not
> cancelled. See §2 for the replacement order.

| Cycle 2 decision (2026-07-26) | Value |
|---|---|
| Scope | A47 Newsroom project only |
| Priority 1 | **Clear the bug debt** |
| Priority 2 | **Output quality** — make what we produce sellable |
| Priority 3 | **Reviewer + memory** — the autonomy half |
| Publishing spine | **Deprioritised** — client publishing is manual this cycle |
| Memory | Three levels: per-article → per-workspace → **cross-workspace shared pool** |
| Andre | Unblock ENG-171 labelling first; bugs in the gaps |
| Capacity | 2–3 concurrent worktrees (Andre) |

---

## 1. Board as of 2026-07-26 (Newsroom only)

| Person | In flight | Queued |
|---|---|---|
| **Andre** | ENG-171 *(blocked on labelling)*, ENG-135; ENG-38 / ENG-73 stale P4 | ENG-184, ENG-185 (both P2 bugs), ENG-36 |
| **Ken** | ENG-41, ENG-109, ENG-110 | ENG-158 (P2), ENG-140, ENG-91/92/93/94 |
| **Haris** | ENG-39 — In Review, PR #465 | — |
| **Uzair** | ENG-35, ENG-115 | ENG-61 (P2), ENG-62 |
| **Shi Wei** | ENG-19 — In Review, PR #439 (open since 24 Jul) | — |

Everything else from the operator backlog (ENG-136–167) remains in Backlog, untouched —
**except ENG-39**, which Haris pulled forward. That is out of order against the 2026-07-25
ladder: ENG-39 is a child of ENG-136 and learns from signals the ENG-143 reviewer produces,
but ENG-142/ENG-143 have not started. Accepted deliberately for cycle 2 (§4) — the
per-article and per-workspace levels do not need the reviewer; only the reviewer-fed signal
class does.

---

## 2. Cycle 2 priority order

**1 · Bug debt.** Two P2s from the ENG-179 graphics work were recorded as *surfaced, not
fixed* and are sitting unowned-in-practice while their author is blocked elsewhere.

**2 · Output quality.** The bet: plumbing does not win clients while the output is mediocre.
Everything that makes a produced piece better belongs here — visual consistency, image
sourcing, story selection.

**3 · Reviewer + memory.** The autonomy half. Compounding value but no effect on this
cycle's client work.

**Deprioritised · Publishing spine** (ENG-144 scheduling, ENG-145 credential custody,
content-feed dry-run retirement). Not cancelled. Re-raise the moment client publishing stops
being manual — at that point it reverts to blocking everything in P1 of the operator plan.

---

## 3. Per-person tracks

### Andre — unblock the labelling, bugs in the gaps

1. **Schedule the ENG-171 labelling round.** This is the actual critical path: ENG-171 is
   blocked on three people's judgement, and every day it slips is a day the cycle's
   priority-3 track cannot start. Freeze the corpus first (the harness cache regenerates —
   see the ENG-171 plan's Delivery Notes), brief all three labelers *before* the batch goes
   out, and get you, Shahroz and Amna committed to a slot.
2. **ENG-184** — `awaiting_image` has no timeout; a disabled graphics cron strands runs
   indefinitely and blocks the automation. P2.
3. **ENG-185** — a regulated workspace's graphic caption is not disclaimer-scanned;
   `loadPieceArtifact` hands a graphic `scanContent: {}`. P2. Contained today by #462's
   caption withholding, not closed.

Both bugs are self-contained and land in the gaps while waiting on labelers. ENG-36 stays
queued; ENG-38 / ENG-73 should be moved to Backlog — they have read "In Progress" for days
with their remaining legs sitting at P4.

### Ken — ENG-41, visual references

**ENG-41 — Visual Inspiration → Consistent Design References.** The visual counterpart to
House Lens: House Lens fixes how a client *sounds*, this fixes how they *look*. Turns a
client mood-board into a durable visual system instead of every post being ad-hoc.

Serves priority 2 directly, and it is the graphics item that compounds — every later piece
for that client inherits it. ENG-109/110 (the article-to-video epic) stay in flight but
second; ENG-158, ENG-140 and the Story Studio / Reels audits stay queued.

### Haris — the memory learning loop (three levels)

**ENG-39 lands first** (PR #465 in review), then the loop extends through three levels:

| Level | Scope | What it learns from |
|---|---|---|
| **L1** | Per-article | What changed between generation and approval on *this* piece |
| **L2** | Per-workspace | Approved vs rejected across a client's whole history, plus rejection reasons |
| **L3** | **Platform-wide store — staff-only, no workspace read path** | Abstract craft failure classes from reviewed content |

The stated goal remains: *the more content we push out, the better A47's platform-quality
tooling can become.* Phase 1 stores safe signals for future evals, prompt-kit work and reviewer
calibration; it does not change what any client workspace generates.

L1 and L2 remain the operator plan's R9/R10: workspace-scoped, visible and operator-approved.
L3 is a separate store-first data plane with a one-way write boundary — see §4.

### Uzair — output quality

1. **ENG-115** — multi-image sourcing for text content (one real image per ~200 words,
   LLM-matched inline). Already in flight; finish it. Today a 1,000-word article gets one
   hero image and discards every other usable source photo.
2. **ENG-61** — enforce country and category targets during story selection. P2, his, and
   squarely quality: it stops the feed over-covering whatever happens to be loud that day.

**ENG-35 needs closing or re-scoping.** Both connector legs shipped; it stays open on
"the publishing platform work remains", which is exactly the work now deprioritised. Leaving
it In Progress all cycle misrepresents the board.

### Shi Wei — land #439, then runtime follow-ons

PR #439 (durable WorkflowAgent runtime) has been open since 24 Jul at ~100 files. Land it,
then consolidate the tails it surfaces rather than opening a new front. No new track this
cycle.

---

## 4. Decision recorded: L3 stores craft signals without a workspace read path

**Decision (2026-08-02): the 2026-07-26 shared-pool direction is retracted.**

The operator plan's key decision reads: *"Learning is per-workspace, visible, and
operator-approved. No silent memory, no auto-drift, no cross-workspace leakage — Brand RAG's
cross-client leak is the cautionary precedent."* Brand RAG was removed outright in July 2026
after leaking across clients; `/dashboard/brand-rag` is a redirect stub today and CLAUDE.md
carries a do-not-rebuild note.

L3 now records only abstract craft metadata in the staff-only `platform_learning_signals`
store. A workspace rejection may write a stable failure class plus audit provenance, but the
platform row contains no raw content, rejection copy, House or Master Lens, brand-kit material,
Editorial Guideline, prompt, or source material.

Four consequences are fixed:

1. **Workspace generation never reads L3.** Platform signals are not injected into agent
   context, Editorial Guidelines, Master Lens, reviewer prompts, or any generation path.
2. **ENG-39 remains the workspace memory contract.** Applied rules are filtered by workspace,
   require operator approval, and cannot be influenced by another workspace's platform signal.
3. **Phase 1 is store-first.** Platform evals, prompt kits, reviewer calibration, and any other
   consumer require a follow-up ticket; none is smuggled into this capture work.
4. **Writes retain a kill path.** `PLATFORM_LEARNING_STORE_ENABLED=false` disables platform
   capture without breaking the rejection action or the workspace learning loop.

---

## 5. Dependency graph (unchanged where it still holds)

```mermaid
flowchart TB
  subgraph P1["Priority 1 · Bug debt"]
    E184[ENG-184 · awaiting_image timeout]
    E185[ENG-185 · graphic caption scan]
  end

  subgraph P2["Priority 2 · Output quality"]
    E41[ENG-41 · visual references]
    E115[ENG-115 · multi-image sourcing]
    E61[ENG-61 · story-selection targets]
    E171[ENG-171 · claim-check calibration]
  end

  subgraph P3["Priority 3 · Reviewer + memory"]
    E142[ENG-142 · offline backtest]
    E143[ENG-143 · four-lens reviewer]
    E39[ENG-39 · learning loop L1/L2]
    L3[L3 · platform signal store]
  end

  subgraph DEP["Deprioritised · publishing spine"]
    E144[ENG-144 · scheduling]
    E145[ENG-145 · credential custody]
    E163[ENG-163 · calendar]
  end

  LBL["3-way blind labelling<br/>Andre · Shahroz · Amna"] --> E171
  E142 --> E143
  E143 -.->|"signal source it was<br/>meant to learn from"| E39
  E39 --> L3
  E144 -.->|deprioritised, still blocks| E163
  E143 --> CON["ENG-148 console"]
  E144 --> CON
```

The reviewer→learning-loop edge is dashed because cycle 2 breaks it deliberately: ENG-39's
L1/L2 learn from operator edits and rejections, which exist today without the reviewer. Only
the reviewer-verdict signal class waits on ENG-143.

---

## 6. Parked

| Group | Issues | Why |
|---|---|---|
| Publishing spine | ENG-144, 145, 146, 147, 163, 35's tail | Client publishing is manual this cycle |
| Console | ENG-148, 164, 149, 151, 150, 137 | Blocked on ENG-143 + ENG-144 |
| Client links | ENG-152, 165, 153, 138 | Blocked on ENG-143 |
| Analytics | ENG-154, 155, 156, 166, 139 | Needs real published posts |
| Autopilot | ENG-167, 159, 160, 141 | Blocked on ENG-162 |
| Front ends | ENG-140, 157, 158 | Unblocked; Ken is on ENG-41 instead |
| Story Studio / Reels | ENG-91, 92, 93, 94 | Ken's queue behind ENG-41 |
| Slop epic | ENG-126–134 | Folded into ENG-143 |
| Compliance | ENG-172 | Correctly deferred — prod has zero regulated workspaces |
| Off-plan | ENG-24, 29, 36 | — |

### Housekeeping

- **ENG-38 / ENG-73** — "In Progress" with nothing moving; remaining legs (ENG-81/83) are
  Backlog P4. Move to Backlog.
- **ENG-35** — close or re-scope; its remaining work is the deprioritised spine.
- **ENG-135** — still In Progress as ENG-171's parent. It closes when ENG-171 does.

---

## 7. Linear board applied — 2026-07-26

This plan is reflected on the board. Changes made:

| Issue | Change | Why |
|---|---|---|
| ENG-38 | In Progress → **Backlog** | Read In Progress for days; remaining leg (ENG-83) is Backlog P4 |
| ENG-73 | In Progress → **Backlog** | Same — remaining legs ENG-81/83 are Backlog P4 |
| ENG-41 | P3 → **P2** | Ken's cycle 2 focus |
| ENG-115 | P3 → **P2** | Uzair's cycle 2 track, item 1 |
| ENG-39 | P3 → **P2** | Haris's primary track |
| ENG-35 | P3 → **P4** | Its remaining work is the deprioritised spine; comment asks Uzair to close or re-scope |
| **ENG-187** | **created**, P4, Haris, blocked by ENG-39 | Memory L3 — the cross-workspace reversal, kept off ENG-39 |

Already correct, left alone: ENG-171, ENG-184, ENG-185, ENG-61, ENG-19 (all P2).

**Why ENG-187 is a new ticket rather than an edit to ENG-39.** ENG-39's acceptance criteria
include *"No signal or rule from one workspace ever influences another"*, and ENG-39 is in
review as PR #465. Editing that constraint out would silently change the contract under a
live PR and leave no record that a decision was reversed. ENG-187 carries the reversal, the
Brand RAG precedent, and a contractual sign-off gate that must close **before** implementation
starts.

Comments recording the reasoning were added to ENG-39, ENG-35 and ENG-171 so the board is
readable without this document.
