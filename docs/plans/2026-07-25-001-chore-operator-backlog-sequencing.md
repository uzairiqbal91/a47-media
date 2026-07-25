---
title: Operator Backlog — Next-Batch Sequencing
type: chore
date: 2026-07-25
topic: operator-backlog-sequencing
supersedes: none
source_plan: docs/plans/2026-07-24-001-feat-operator-platform-backlog-plan.md
horizon: next 1–2 weeks (next PR batch)
---

# Operator Backlog — Next-Batch Sequencing

Dependency-ordered execution order for the 58 open Engineering issues assigned to
Andre, plus the two in-flight PRs. Scope decisions were taken 2026-07-25:

| Decision | Value |
|---|---|
| Horizon | Next 1–2 weeks / next PR batch |
| Bug scope | Linear bugs only (not CLAUDE.md "Active Issues") |
| Bugs-first | Top-of-list, parallel tracks allowed |
| Client pull | None — order on general operator leverage |
| ENG-126 vs ENG-143 | **Fold** the slop epic into the four-lens reviewer |
| Off-plan work | Out, except items already In Progress |
| Migrations | Allowed this batch |
| Capacity | 2–3 concurrent worktrees |

---

## 0. In-flight — everything publishing sits behind these

| PR | Issue | Author | State | Note |
|---|---|---|---|---|
| **#438** | ENG-89 | Uzair | **In Review** (not merged) | Post for Me, 6 platforms, `client_workspace_id` scoping |
| #439 | — | Shi Wei | Open, 100 files | Durable WorkflowAgent runtime — commits Shi Wei's capacity |

`ENG-89` already carries `blocks → ENG-144, ENG-154` in Linear. That edge is correct
and is the spine of the whole publishing tier.

**#438 CI note:** all three checks (`rpc-trycatch-guard`, `vitest`, `vitest (real
Postgres)`) fail in 1–2s with empty steps — that is the org GitHub Actions **billing
block**, not code. Vercel passes. Validate locally (`npx tsc --noEmit` +
`npm run test:run`) before merging.

---

## 1. Post-#438 residual — audited 2026-07-25

Read of `main` + the #438 diff, against plan requirements R1/R2/R29:

| Requirement | Status after #438 lands | Residual |
|---|---|---|
| R1 — one gated publish path | **Partial** | `src/app/api/content-feed/[id]/publish/route.ts` is **untouched** by #438 and is still the 160-line deliberate dry run (`published: 'internal'`). R1 says the dry run is *replaced*. Needs a decision: rewire onto `/api/social/post`, or formally retire the button. **No Linear issue exists for this.** |
| R1 — WordPress unified | **Not done** | `api/social/wordpress/publish` (299 lines) remains a separate route from `api/social/post` (343 lines). Two publish paths, two gate call sites. |
| R2 — connection health visible/alertable | **Partial** | Expiry *detection* exists (`post-helpers.ts` `TOKEN_EXPIRY_PATTERNS` per platform, `postforme-client.ts` token-expired check) and fires on post failure. No proactive surfacing or alerting — that is ENG-146/ENG-148 territory. |
| R3 — scheduling | **Not started** | `scheduled_at` appears exactly once in the codebase — `postforme-client.ts:221`, a type field **no caller sets**. ENG-144 is fully net-new. |
| R29 — credential custody | **Partial** | #438 does the hard part well: `resolveWorkspaceActor` on every side-effecting call, `client_workspace_id` binding on connect/disconnect/list/post. Not done: encryption at rest (`platform-delete.ts` reads `token.access_token` as plaintext), scope minimisation, offboarding revoke. That is ENG-145's real content. |
| R26 — retraction per-platform delete | **Partial** | `src/lib/social/platform-delete.ts` implements **linkedin and x only**. The four aggregator platforms (facebook, instagram, youtube, tiktok) have no delete — retracting records them as still-live. Called from `compliance/publish-state.ts:152`. That is ENG-147, and it **depends on #438** for the Post for Me delete API. |

**Action:** file one new issue — *"publishing: retire the content-feed dry run onto
the real gated path (R1)"* — and add `blockedBy: ENG-89`.

---

## 2. Dependency graph

```mermaid
flowchart TB
  subgraph BUGS["Bugs — no dependencies"]
    E135[ENG-135 · U8 over-blocks]
    E122[ENG-122 · Mark Definitive 500]
    E121[ENG-121 · stale content panel]
    E124[ENG-124 · stale Help Assistant]
    E123[ENG-123 · vestigial Lenses pill]
  end

  PR438[#438 · ENG-89 social publishing]
  subgraph PUB["Publishing spine"]
    R1R[NEW · retire content-feed dry run]
    E145[ENG-145 · credential custody]
    E144[ENG-144 · scheduling]
    E146[ENG-146 · coverage gaps]
    E147[ENG-147 · retraction delete]
    E163[ENG-163 · content calendar]
  end

  subgraph REV["Reviewer — independent of #438"]
    E142[ENG-142 · offline backtest]
    E143[ENG-143 · four-lens reviewer]
    E161[ENG-161 · one-shot rewrite]
    E162[ENG-162 · router graduation]
  end

  subgraph CON["Console"]
    E148[ENG-148 · operator home]
    E150[ENG-150 · authz + audit]
    E164[ENG-164 · batch actions]
    E149[ENG-149 · notifications]
    E151[ENG-151 · queue timestamps]
  end

  subgraph LNK["Client links"]
    E152[ENG-152 · sensitivity rules]
    E153[ENG-153 · link security]
    E165[ENG-165 · review page]
  end

  subgraph ANA["Analytics"]
    E154[ENG-154 · engagement ingest]
    E155[ENG-155 · audience growth]
    E156[ENG-156 · site traffic]
    E166[ENG-166 · report pack]
  end

  subgraph AUTO["Autopilot"]
    E167[ENG-167 · coverage plans]
    E159[ENG-159 · kill switch]
    E160[ENG-160 · sponsored]
  end

  E158[ENG-158 · agent format parity]
  E157[ENG-157 · client-site ingest]

  PR438 --> R1R --> E163
  PR438 --> E145
  PR438 --> E144 --> E163
  PR438 --> E146
  PR438 --> E147
  PR438 --> E154 --> E155 --> E166
  E154 --> E156 --> E166

  E142 --> E143 --> E161 --> E162
  E144 --> E162
  E162 --> E167 --> E159 --> E160

  E143 --> E148
  E144 --> E148
  E148 --> E164 & E149 & E151
  E150 -.cross-cutting.-> E148 & E164 & E165 & E166

  E152 --> E165 --> E153
  E143 --> E152
  E153 --> E166
  E165 --> E162
```

### Hard edges (A must land before B)

| Blocker | Blocked | Why |
|---|---|---|
| #438 / ENG-89 | ENG-144, ENG-154 | Already recorded in Linear |
| #438 / ENG-89 | NEW R1-residual, ENG-145, ENG-146, ENG-147 | All operate on the connector + aggregator surface #438 introduces |
| ENG-142 | ENG-143 | Plan R30 is explicit: backtest *before* reviewer machinery is built |
| ENG-143 | ENG-161 | Rewrite loop needs a critique to rewrite from |
| ENG-161 | ENG-162 | Router graduation needs the rewrite-recovered precision class |
| ENG-144 | ENG-162 | Auto-ship means *auto-schedule* — nothing to graduate into without a scheduler |
| ENG-143 + ENG-144 | ENG-148 | Console home streams needs-review (reviewer) and scheduled-today (scheduler) |
| ENG-148 | ENG-164, ENG-149, ENG-151 | All three attach to the queue |
| ENG-152 | ENG-165 | The page only exists for pieces sensitivity rules flag |
| ENG-165 | ENG-153 | Security layer hardens a page that must exist first |
| ENG-154 | ENG-155, ENG-156, ENG-166 | Metrics schema is the substrate |
| ENG-162 | ENG-167, ENG-159, ENG-160 | Autopilot presupposes a graduated client |

### Soft edges (buildable out of order, cheaper in order)

- **ENG-150** (authz + audit) is cross-cutting. Doing it *as* each surface is built is
  far cheaper than retrofitting — treat it as a checklist item on ENG-148/164/165/166,
  not a standalone ticket.
- **ENG-158** (agent format parity) and **ENG-157** (client-site ingest) have **zero**
  dependencies on anything above. They are the best filler for a spare worktree.
- **ENG-163** (calendar) technically renders with only `content_output_posts`, but is
  mostly empty until ENG-144 puts scheduled rows in it.

---

## 3. The next batch — 3 tracks

### Track A · Bugs → unblock the publish happy path
**Owner: Andre.** Touches `src/lib/ai/*`, migrations, chat panel.

| # | Issue | P | Migration | Why here |
|---|---|---|---|---|
| A1 | **ENG-135** — U8 claim check over-blocks | P2 | No | Highest-value single fix in the list. Per the issue, *essentially every real multi-source article* trips it, making the `factual` publish path unusable. Publishing work is pointless while the gate refuses good content. |
| A2 | **ENG-122** — Master Lens "Mark Definitive" 500 | P2 | Yes (one-line `CREATE OR REPLACE`) | Blocks new-client onboarding at step 3→4. Cheapest fix on the board. Also plan R25. |
| A3 | **ENG-121** — content panel keeps old content on New Chat | P2 | No | ~~Reported bug; the rest of its epic stays parked.~~ **Superseded 2026-07-25:** scope was widened at plan time to the full ENG-117 epic and it is now in flight as three stacked PRs — see `docs/plans/2026-07-25-002-feat-workspace-chat-sessions-archive-search-plan.md`. ENG-121 ships in PR1 with ENG-118; ENG-119 and ENG-120 follow (two hand-run migrations). |

Deferred within Track A: ENG-124 (stale Help Assistant, P4) and ENG-123 (vestigial
pill, P4) — real but cosmetic/internal; batch them into a single chore PR when
convenient.

**ENG-135 sizing note:** it is not a one-liner. The issue specifies the excerpt-window
selector *plus* two mandatory companion changes — sharper chrome stripping in
`extractHtmlText()`, and a judge-budget fix so N × 2k excerpts don't silently truncate
past `MAX_JUDGE_BODY_LENGTH = 12_000` and drop later sources. Ship all three or you
trade one silent failure for another.

### Track B · Publishing spine
**Owner: Uzair** (built #426 WordPress, #433 heroes, #438 Post for Me — this is his
surface). Touches `src/lib/social/*`, `src/app/api/social/*`, content-feed publish.

| # | Issue | Blocked by | Migration | Note |
|---|---|---|---|---|
| B0 | **Land #438** | — | No (author says fields exist) | Verify locally, ignore the billing-block CI reds. Deploy tail: `POSTFORME_API_KEY`, `POSTFORME_WEBHOOK_SECRET` on Vercel + the redirect URL. |
| B1 | **NEW** — retire the content-feed dry run (R1) | #438 | Unlikely | File it. Small, and it's what makes "one gated publish path" true. |
| B2 | **ENG-145** — credential custody + destination binding | #438 | Likely | #438 already did the binding half. Residual: encryption at rest, scope minimisation, offboarding revoke. |
| B3 | **ENG-144** — scheduling | #438 | Yes | Largest unit in the batch. `scheduled_at` is a dead type field today; needs runner, fire-time gates, per-destination state, idempotent retry. |

**Split note:** if B3 lands in the same window, hand the *runner* half to Shi Wei —
PR #439's durable runtime is exactly the machinery an unattended fire-time job wants,
and Shi Wei owns the Postforme implementation per ENG-89's own notes.

### Track C · Reviewer foundation
**Owner: Andre** (second worktree) **or Shi Wei** once #439 lands. Touches new
`src/lib/reviewer/*` — no file overlap with A or B.

| # | Issue | Blocked by | Migration | Note |
|---|---|---|---|---|
| C1 | **ENG-142** — offline backtest, four lenses vs historical verdicts | — | No | Plan R30 gates the reviewer on this. Cheap, no product surface, and it tells you whether ENG-143 is even viable before you build it. |
| C2 | **ENG-143** — four-lens verdict (review-assist mode) | ENG-142 | Yes | **Absorbs ENG-127 + ENG-128** per the fold decision. Close or re-parent ENG-129–134 under it. |

---

## 4. Parallel-safety

| Pair | Safe? | Note |
|---|---|---|
| A ∥ B | **Yes** | Disjoint file sets — `src/lib/ai/*` vs `src/lib/social/*`. |
| A ∥ C | **Watch** | A1 (ENG-135) edits `verify-sources.ts`, `grounded-judge.ts`, `claim-check.ts`. C2's reviewer will want the same judge infra. **Land A1 first**, then branch C2 off it. |
| B ∥ C | **Yes** | Fully disjoint. |
| A ∥ B ∥ C | Yes, with the A1→C2 ordering above | This is the 3-worktree configuration. |

Worktree gotcha: `node_modules/node_modules` is an **absolute** symlink into the main
checkout. Copied into a worktree it dual-instances React and crashes Radix. Fix with
`ln -sfn . node_modules/node_modules` in each new worktree.

---

## 5. Suggested owners

Inferred from demonstrated ownership in git history and Linear notes — **confirm with
each person, this is a suggestion, not an assignment.**

| Person | Evidence | Natural surface |
|---|---|---|
| **Andre** (`andreteow`) | 106/120 recent commits; owns #434/#435 source verification, compliance gates, security hardening | Gates, AI correctness, security. **Track A + C.** |
| **Uzair** (`uzair-a47`) | #426 WordPress connector, #433 heroes, #437 in-body images, #438 Post for Me | Publishing, connectors, destinations. **Track B.** |
| **Shi Wei** (`S-W-Leong`) | #439 durable runtime (in flight); ENG-89 names them as the Postforme owner | Runtime, scheduling runner, agent internals. **ENG-144's runner half, ENG-158.** Capacity committed to #439 until it lands. |
| **Ken** (`kenooimh`) | #410 Seedream 5.0 Pro | AI images/media. **ENG-158's infographic leg**, or the ENG-123/124 chore PR. |

Non-engineering Linear members (Amna, Asad, Fahad, Shahmeer, Zorays, Saqib, Haris) are
BD/content-ops — the ~60 BD Pipeline issues assigned to Andre are theirs by
`owner:` label and are out of scope here.

---

## 6. Explicitly parked

| Group | Issues | Why |
|---|---|---|
| Console | ENG-148, 164, 149, 151, 150, 137 | Blocked on ENG-143 + ENG-144 |
| Client links | ENG-152, 165, 153, 138 | Blocked on ENG-143 (sensitivity rules ride the reviewer) |
| Analytics | ENG-154, 155, 156, 166, 139 | Blocked on #438 + real published posts |
| Autopilot | ENG-167, 159, 160, 141 | Blocked on ENG-162 |
| Publishing tail | ENG-146, 147, 163 | Blocked on #438; ENG-147 also needs the aggregator delete API |
| Front ends | ENG-157, 158, 140 | Unblocked but lower leverage — good spare-worktree filler |
| ~~Chat epic~~ | ~~ENG-117, 118, 119, 120~~ | **No longer parked (2026-07-25).** Planned and in flight as three stacked PRs under plan `2026-07-25-002`: PR1 = ENG-121 + ENG-118 (no migration), PR2 = ENG-119 (archive columns + guard), PR3 = ENG-120 (FTS + tenant-scoped RPC). |
| Off-plan | ENG-24, 29, 36 | Off-plan |
| Slop epic | ENG-127–134, 126 | Folded into ENG-143 |

### Stale "In Progress" — needs a status sweep

- **ENG-73** (video analysis) and **ENG-38** (agent tooling) — U1/U3 shipped (#423,
  #429); the remaining legs ENG-81/ENG-83 are Backlog P4. The parents read
  "In Progress" but nothing is moving. Move to Backlog or close.
- **ENG-41** (Visual Inspiration → design references) — marked In Progress with no
  branch or commits found. Confirm whether it is actually started.
