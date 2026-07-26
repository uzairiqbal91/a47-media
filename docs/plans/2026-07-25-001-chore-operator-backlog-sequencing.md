---
title: Operator Backlog — Next-Batch Sequencing
type: chore
date: 2026-07-25
revised: 2026-07-25 (evening — after the 17-PR day)
topic: operator-backlog-sequencing
source_plan: docs/plans/2026-07-24-001-feat-operator-platform-backlog-plan.md
horizon: next 1–2 weeks (next PR batch)
---

# Operator Backlog — Next-Batch Sequencing

Dependency-ordered execution order for the open Engineering issues, revised against
merged `main` and Linear as of 2026-07-25 evening.

| Decision (2026-07-25) | Value |
|---|---|
| Horizon | Next 1–2 weeks / next PR batch |
| Bug scope | Linear bugs only |
| Bugs-first | Top-of-list, parallel tracks allowed |
| Client pull | None — order on general operator leverage |
| ENG-126 vs ENG-143 | **Fold** the slop epic into the four-lens reviewer |
| Off-plan work | Out, except items already In Progress |
| Migrations | Allowed this batch |
| Capacity | 2–3 concurrent worktrees |

---

## 0. What changed since the first revision

**Merged 2026-07-25 (17 PRs):**

| PR | Issue | What |
|---|---|---|
| #438 | ENG-89 | Social publishing, 6 platforms, `client_workspace_id` scoping — **the spine landed** |
| #440 | ENG-123 | Header pill removed |
| #441 | ENG-135 | Claim-check evidence — code shipped, **outcome did not** (see §2) |
| #442 | ENG-122 | Master Lens "Mark Definitive" 500 |
| #443 | ENG-124 | Help Assistant knowledge |
| #444/#445/#446 | ENG-118/119/120 | Whole workspace-chat epic (ENG-117 closed) |
| #450–#453 | — | Chat follow-ons; `story_studio` FK guard fix |
| #447–#455 | — | Docs, CI tuning |

Track A (bugs) is **cleared** except ENG-135, which Andre reopened for the right
reason. Track B's blocker (#438) is **gone** — the whole publishing tier is unblocked.

**Still open:**

| PR | Issue | Author | Note |
|---|---|---|---|
| #439 | ENG-19 | Shi Wei | Durable WorkflowAgent runtime, 100 files, `mergeable: UNKNOWN`. Commits Shi Wei's capacity until it lands. |

**CI:** ENG-174 records that A47-AI's GitHub Actions spend limit is reached and every
job has failed since 2026-07-22. This is **accepted permanently** — red Actions checks
are expected and are not a signal. Gates are local `vitest` + `tsc` + Vercel only.

---

## 1. Post-#438 residual — re-audited

| Requirement | Status | Residual |
|---|---|---|
| R1 — one gated publish path | **Mostly** | The workspace `PublishDialog` now fires the real `/api/social/post`. Content-feed "Mark as Published" is still a deliberate INTERNAL dry run, and `social/wordpress/publish` remains a separate route. Two paths, not one. **No Linear issue filed for the dry-run retirement.** |
| R2 — connection health | **Partial** | Expiry *detection* fires on post failure. No proactive surfacing — ENG-146/ENG-148. |
| R3 — scheduling | **Not started** | `scheduled_at` still a dead type field. **ENG-144, now unblocked.** |
| R29 — credential custody | **Partial** | #438 did the binding half (`resolveWorkspaceActor` + `client_workspace_id` on every side-effecting call). Encryption at rest, scope minimisation, offboarding revoke remain — **ENG-145, now unblocked.** |
| R26 — retraction delete | **Partial** | `platform-delete.ts` still linkedin + x only. **ENG-147, now unblocked.** |
| Compliance on the live-site route | **Gap, triaged** | `social/wordpress/publish` calls `blockedByApprovalGate` and `checkClaims` but **never** `assertPublishAllowed` — the one route that writes the client's own site has no compliance chokepoint. **ENG-172**, correctly P4: `compliance_workspace_config` is empty in prod (zero regulated workspaces) and the sole connection is draft-only. **The mitigation is operator-flippable** — `postStatus` can be switched to `publish` in the Connectors tab. Re-raise the moment a regulated client or a non-draft connection appears. |

---

## 2. The headline: the factual publish path is at ~37%

This reorders the whole ladder, and it is the single most important fact on the board.

PR #441 merged and ENG-135's code is correct. The **outcome** did not ship. Measured on
live sources with the real Sonnet judge, repeated to control for judge non-determinism:

| Writer reads | Evidence the gate judges | Pass rate |
|---|---|---|
| Tavily `raw_content` — **production today** | post-fix 4k | **0/4** |
| our verified excerpt (ENG-170) | pre-fix head-500 | **0/4** |
| our verified excerpt (ENG-170) | post-fix 4k (ENG-135) | **3/8 ≈ 37%** |
| any of the above, misattributed | either | **blocked 8/8** |

Two separate causes remain:

- **ENG-170** — corpus divergence. The writer drafts from Tavily `raw_content`; U8 judges
  our cheerio extract. A perfect window over the wrong corpus still false-blocks. Also:
  the window is scored against the *research topic* while U8 judges the *body's claims*,
  so a body zooming into a sub-angle gets a window that omits it.
- **ENG-171** — U8 calibration. Even reading its own evidence, U8 blocks ~50% of pieces.
  Needs a labeled corpus (grounded-but-analytical → pass; genuinely misattributed → block).

**Why this outranks scheduling.** At the plan's target of 6–10 clients × 5–10 pieces/day,
a 37% pass rate means an operator hand-triages ~60 wrongly-blocked pieces a day. That is
the exact inverse of the backlog's objective. And ENG-144 would convert today's visible,
synchronous blocks into *overnight unattended exceptions* — automating a broken gate makes
it harder to see, not better. AE7 detection is intact at 8/8, so this is purely a
false-positive problem; nothing unsafe ships either way.

**Measurement rule, learned the expensive way:** judge verdicts are **not** deterministic
at temperature 0. Never conclude from one trial — repeat ≥3–4× on a fixed evidence set
with the control judged every trial. This cost two public corrections already.

---

## 3. The next batch — revised

### Track A · Close the factual path
**Owner: Andre.** The gate is his surface (#434/#435/#441).

| # | Issue | P | Note |
|---|---|---|---|
| A1 | **ENG-170** — writer/verifier corpus alignment | P3 → treat as P2 | Smaller and more concrete of the two. Take the writer off Tavily `raw_content` onto the verified excerpt, and score the window against the body's claims rather than the research topic. |
| A2 | **ENG-171** — calibrate U8 against a labeled corpus | P3 → treat as P2 | The residual after A1. Build the corpus + harness first; the ~37% / 8-of-8 baseline is the control. |
| A3 | **ENG-135** — re-measure and close | P2 | Its AC1 was re-scoped onto A1+A2. Close it against the shared measure: *N correctly-sourced articles publish at ≥X%, misattributed controls block 100%.* **Pick X before starting** — it is the batch's definition of done. |

**Efficiency worth taking:** A2's labeled-corpus + judge-measurement harness is the *same
machinery* ENG-142 (reviewer offline backtest) needs. Build it once, with two consumers.
That collapses Track C's first unit into Track A and is the strongest argument for doing
A2 properly rather than quickly.

### Track B · Publishing spine — fully unblocked
**Owner: Uzair.** Every item below is currently assigned to Andre in Linear and should
be reassigned.

| # | Issue | P | Migration | Note |
|---|---|---|---|---|
| B1 | **ENG-145** — credential custody + binding | P2 | Likely | Residual after #438: encryption at rest, scope minimisation, offboarding revoke. |
| B2 | **ENG-144** — scheduling | P2 | Yes | Largest unit in the batch. Platform-side runner re-running the full gate chain at fire time. **Do not start before Track A has a number** — see §2. |
| B3 | **NEW** — retire the content-feed dry run (R1) | — | Unlikely | Still unfiled. Small; makes "one gated publish path" true. |
| B4 | **ENG-147** — retraction per-platform delete | P3 | Maybe | Four aggregator platforms have no delete; retracted pieces record as still-live. |

**Split note:** hand ENG-144's *runner* half to Shi Wei once #439 lands — the durable
runtime is exactly the machinery an unattended fire-time job wants, and ENG-89's own notes
name Shi Wei as the Post for Me owner.

### Track C · Reviewer
**Owner: Andre (2nd worktree) or Shi Wei after #439.**

| # | Issue | P | Note |
|---|---|---|---|
| C1 | **ENG-142** — offline backtest | P2 | **Merge its harness with A2.** Same corpus infrastructure, same non-determinism discipline. |
| C2 | **ENG-143** — four-lens verdict (review-assist) | P2 | Absorbs ENG-127 + ENG-128. Re-parent or close ENG-129–134. |

---

## 4. Parallel-safety

| Pair | Safe? | Note |
|---|---|---|
| A ∥ B | **Yes** | `src/lib/ai/*` vs `src/lib/social/*`. |
| A ∥ C | **No longer just "watch"** | A2 and C1 now share a harness by design — run them as one track, not two. |
| B ∥ C | **Yes** | Disjoint. |

Realistic configuration: **A (Andre) ∥ B (Uzair)**, with C folded into A's second half.

Worktree gotcha: `node_modules/node_modules` is an **absolute** symlink into the main
checkout. Copied into a worktree it dual-instances React and crashes Radix. Fix with
`ln -sfn . node_modules/node_modules` per worktree.

---

## 5. Owners — revised

| Person | Availability | Surface |
|---|---|---|
| **Andre** (`andreteow`) | Lead, highest throughput | Gates, AI correctness, security. **Track A (+C).** |
| **Uzair** (`uzair-a47`) | Free — #438 landed | Publishing, connectors, destinations. **Track B.** |
| **Shi Wei** (`S-W-Leong`) | **Committed to #439 / ENG-19** | Runtime, scheduling runner. Available for ENG-144's runner half after #439. |
| **Ken** (`kenooimh`) | **Unavailable** — owns the ENG-107 epic (website-native article-to-video, FIN VID1) with ENG-110 In Progress | Do not plan Ken into this backlog. |

Non-engineering Linear members (Amna, Asad, Fahad, Shahmeer, Zorays, Saqib, Haris) are
BD/content-ops; the BD Pipeline issues are theirs by `owner:` label.

---

## 6. Parked

| Group | Issues | Blocked on |
|---|---|---|
| Console | ENG-148, 164, 149, 151, 150, 137 | ENG-143 + ENG-144 |
| Client links | ENG-152, 165, 153, 138 | ENG-143 |
| Analytics | ENG-154, 155, 156, 166, 139 | Real published posts |
| Autopilot | ENG-167, 159, 160, 141 | ENG-162 |
| Publishing tail | ENG-146, 163 | ENG-144 |
| Compliance | ENG-172 | Nothing — correctly deferred while prod has zero regulated workspaces |
| Front ends | ENG-157, 158, 140 | Nothing — spare-worktree filler |
| Slop epic | ENG-126–134 | Folded into ENG-143 |
| Lens hygiene | ENG-173 | Nothing — P3 bug, 5 prod rows render an unapproved Draft as Definitive |
| Off-plan | ENG-24, 29, 36 | — |

### Housekeeping

- **ENG-175** (P4) — one approved output permanently unpublishable because
  `CONTENT_CLASS_MIGRATION_TS` was stamped at merge, not deploy-ready. One row;
  regenerate it and close.
- **ENG-73 / ENG-38** — still "In Progress" with nothing moving; remaining legs
  (ENG-81/83) are Backlog P4. Move to Backlog or close.
- **ENG-41** — "In Progress" with no branch or commits. Confirm whether it is started.
- **ENG-168 / ENG-169** — already resolved as duplicates of ENG-170 / ENG-171.
