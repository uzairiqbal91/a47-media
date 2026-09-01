---
title: Onboarding Ends With The First Article - Plan
type: feat
date: 2026-09-01
topic: eng477-onboarding-first-article
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
linear: ENG-477 (High, Backlog) · folds ENG-481 into PR 2
---

# Onboarding Ends With The First Article — Plan

## Goal Capsule

- **Objective.** A new client's onboarding is run on a screen-share with that client watching, and it
  ends on one real article written in their voice, from their own beat, with its sources shown. The
  draft is the proof the voice landed. Everything before it is arranged so the client is watching
  something worth watching and the operator is typing as little as possible.
- **Means.** Five guided chapters with a persistent progress rail, replacing today's
  intake-form → status-board → receipt shape; the 5–10 minute AI build turned from a row of
  spinners into a live reading room that streams *already-stored* findings; the dead
  "Write my first piece" link finished into a real attended agent turn; and one register change —
  this surface moves from the dense product type scale to the editorial one, because it is the only
  product screen with an outside audience.
- **Product authority.** ENG-477's Linear description and its plan comment own the behaviour
  contract. `docs/plans/2026-08-26-1314-feat-onboarding-brandbook-redesign-plan.md` (ENG-421) owns
  the machinery underneath — this plan changes how it is presented, and changes exactly one thing
  about how it works (the topic suggestion, KTD3). Where the two conflict on presentation, this
  document wins; where they conflict on the board's state model, ENG-421 wins.
- **Stop conditions.**
  - Stop if any finding rendered in the live reading room is not already a stored fact. Invented
    progress theatre is worse than a spinner: it is a lie told to a client, on a sales call.
  - Stop if the first-article path requires widening the O6 gate. It was considered and rejected in
    planning; a second attempt is a signal the sequencing is wrong, not that the gate is.
  - Stop if the typing/time baseline (U0) cannot be measured on a real population. Two of the
    ticket's acceptance criteria are unfalsifiable without it, and shipping first destroys the
    measurement permanently.
- **Open blockers.** None. All three open questions were answered by Andre on 2026-09-01; two of the
  answers changed the plan and are recorded as KD13 and KD14.
- **The number.** Workspace created → draft on screen, **45 minutes**, excluding the live interview
  and assuming the transcript is already in hand. Andre, 2026-09-01 (raised from an initial 30 the
  same day). See "The 45-minute arithmetic".
- **Execution profile.** No client waiting. Two PRs: onboarding first, Brand Setup second.
  Andre reviews PR 1 on a live Vercel preview before PR 2 starts.
- **Tail ownership.** Standard: worktree branch, tests, `tsc`, `npm run build`, Vercel preview link,
  PR. No migration expected — every state this plan renders is already derived from existing tables.

---

## Product Contract

### Summary

Turn onboarding from three screens an operator tolerates into five chapters a client can be walked
through, ending on their first article. The underlying pipeline, its seven build steps, its eight
honest states, its editors and its single go-live click are all unchanged. What changes is the
shape of the journey, the register it is drawn in, and the fact that it now has an ending.

### Problem Frame

Onboarding is staff-only, at `/mission-control/onboard/[workspaceId]`, gated on
`publishers.is_staff`. It is three surfaces: a ~2-minute intake form, a build board with one row per
step, and a receipt whose "Looks right — apply" click is the only thing in the system that stamps
`onboarded_at`.

It captures a great deal and proves nothing. There is no moment where anyone looks at the screen and
says *"yes, that sounds like them."* The first article gets written later, somewhere else, and if
the voice is wrong we find out days after the client has already seen output.

Three specific facts make this worse than it sounds:

1. **The exit was drawn and never built.** `OnboardingReceipt.tsx:195` renders a
   **"Write my first piece"** button linking to `/w/{workspaceId}?prompt=first-piece`. Grepped in
   this worktree on 2026-09-01: `first-piece` appears **exactly once in `src/`** — at the link that
   emits it. Nothing reads it. The workspace page takes no `searchParams`. Clicking it drops you in
   an empty chat with a dangling query string.
2. **The 5–10 minutes in the middle are dead air on a sales call.** The build board is honest and
   well-built — eight states, no stuck spinners, resume-safe — and it is seven grey rows with a
   status chip. The single most impressive thing this product does (reading a masthead and deriving
   its voice) happens behind those chips, invisibly.
3. **The whole surface is drawn in the dense product register** — `text-sm`, `text-xs`,
   `font-display text-lg` — designed for an operator at their own desk. It is now shown to
   customers. `DESIGN.md` already defines an editorial register built for exactly this
   (Fraunces at 500, eyebrow kickers, 60–75 character measures, generous rules); onboarding does
   not use it.

### Key Decisions

- **KD1 — The audience is staff *and* client, on a screen-share.** Confirmed by Andre 2026-09-01.
  This is the decision every other one follows from. It does not make onboarding self-serve; a
  staff member still drives, and `is_staff` gating is unchanged.
- **KD2 — Restructure, don't rebuild.** The three surfaces become five chapters. The derived board
  state, the eight states, the retry/skip affordances, the receipt's promotion semantics and every
  mounted editor are kept as-is. This page already replaced an earlier one once (ENG-421 U10 deleted
  `OnboardingFlow` and `PipelineStepper`); a from-scratch third attempt would throw away the
  honesty work that replacement bought.
- **KD3 — The interview stays a phone call.** ~35 printed questions, the call, a pasted transcript,
  AI extraction into six sections, operator confirms. Replacing the call is a product decision, not
  a redesign. Gaps extraction missed are filled with clickable questions (R9), which is ENG-485's
  scope reused here, not rebuilt.
- **KD4 — The wait is the show — but it is a ~2½ minute wait, and it saves no time.** Findings stream
  in as they are established, and it is the most persuasive thing on the call. **Constrained by KD5.**
  **Corrected by U0 Finding 5:** the build was measured at 1.9–2.8 minutes, not 5–10, so this is a
  persuasion feature and nothing else. Every claim that it buys time is withdrawn. It survives on
  the KD1 argument — a client is watching — and if that argument does not hold, neither does the
  feature. It is also, on the measurements, the **cheapest** place to spend design effort and the
  least valuable place to spend it against the clock: see KD15.
- **KD5 — Every finding shown is a fact already stored.** A finding may only be rendered if it can
  be read back from a table that already owns it (`brand_kit_ingest_runs`, `lens_versions`,
  `client_interviews`, `onboarding_chain_runs`). No new metric is computed for the purpose of
  looking busy, and no finding is phrased more confidently than its source supports. If a step has
  nothing true to say yet, it says nothing — it does not fill the space.
- **KD6 — The first article is free.** It never touches the client's credit balance. It is proof of
  the sale, not billable work, and a zero balance must never break the last screen of onboarding.
  (See KTD6 — for text this is likely already true and needs confirming, not building.)
- **KD7 — The draft appears immediately *after* the apply click, never before.** Settled in the
  ENG-477 plan comment and unchanged here. `resolveWorkspaceActor`'s O6 gate forbids driving a
  workspace that has not gone live — *no agent turn, no generation, no publish, no automation* —
  and it fails closed on purpose. Apply is the click that takes them live. Widening the gate
  (option B) and a "provisional live" state (option C) were both rejected.
- **KD8 — "This doesn't sound like them" opens the voice settings.** Andre's choice over a
  reasons-picker. The exit routes to the specific voice inputs in the Brand Book, edits them, and
  regenerates — without a page that looks like leaving onboarding.
- **KD9 — The topic is chosen from 2–3 AI suggestions, not typed and not auto-picked, and the
  suggestions must be *sourceable* as well as on-beat.** Suggestions come from `topics_covered`, one
  of the six interview sections already captured and confirmed. Each carries a one-line reason.
  Typing a topic is allowed as an escape but is not the path.
  **"Relevant to the client" has two halves** (Andre, 2026-09-01), and only offering the first is how
  this fails on a call: a topic can be squarely on their beat and still have no live story behind it.
  A suggestion is therefore only offered once a research lookup has confirmed something citable
  exists for it. A beat that returns nothing is not shown — it is not "a topic we tried", it is a
  topic that was never a candidate. This moves the ENG-176 no-sources failure off the sales call and
  into a step nobody watches.
- **KD13 — Chapters two and three run CONCURRENTLY, not in sequence.** Verified in
  `onboarding-board.ts:357` — `transcriptRow` depends on the stored interview row and **nothing
  else**. Its own description already says *"Nothing else waits on you."* It has no dependency on
  the website read, the Instagram read, `sample_lens` or `interview_questions`. A strictly linear
  five-chapter wizard would gate the transcript behind a ten-minute build the data does not require.
  So the rail permits two active chapters: the moment the brief is submitted, the transcript is
  pasteable, and the build's progress continues in a persistent strip beside it. Sequence is a
  property of the data, never of the frame drawn around it.
  **What this is worth — corrected by U0 Finding 3: about 2 minutes, not 10.** The claim of ~10 came
  from budgeting the chain at its 10-minute *timeout*; measured, it runs in 1.9–2.8 minutes, so
  overlapping it saves roughly that. The decision stands unchanged — it is free, the data permits it,
  and imposing a dependency that does not exist is not a neutral choice — but it is **no longer
  presented as the reason the target is reachable**. It was described that way twice; both times were
  wrong.
- **KD14 — The target is 45 minutes.** Andre, 2026-09-01: workspace created → draft on screen,
  excluding the live interview, transcript in hand. Raised from an initial 30 the same day.
  **Corrected by U0 Finding 3.** An earlier draft of this decision said a third of the budget was
  machine time, reading `BOARD_WORKING_TIMEOUT_MS` (10 min) as a duration. Measured, the chain runs
  in **1.9–2.8 minutes**; with the write, machine time is ~8 of 45. **Essentially all of this budget
  is human**, and the largest single block is reading and approving the brand summary — 26 minutes on
  the clean run against the 8 this plan had assumed (Finding 4). That segment, not the wait, is what
  the redesign has to earn its minutes from.
- **KD15 — The primary success metric is go-live → first article, not wall-clock.** Added
  2026-09-01 from U0 Findings 4 and 6. Today's clean run already lands at 40.6 minutes, inside
  KD14's 45, so wall-clock is a **guardrail against regression** rather than the goal. The number
  that is actually broken is the one the ticket was written about: both real clients waited **~2.9
  days** between going live and seeing a first article. Target: **the same session, under five
  minutes.** This also re-ranks the design work — the verdict chapter (26 measured minutes) and the
  proof chapter (the 2.9 days) are where the value is; the wait (2½ minutes) is a call-quality
  feature, not a clock feature.
- **KD10 — Desktop only.** Unchanged. `DesktopHandoffNote` stays; the small-screen note stays. This
  is a job done sitting at a desk on a call.
- **KD11 — Onboarding moves to the editorial register; the rest of the product does not.**
  Fraunces at 500–600, eyebrow kickers, wider measures, more air. This is the one product surface
  with an outside audience, and `DESIGN.md` §4.3 already defines the ramp. No new tokens.
- **KD12 — Brand Setup (ENG-481) is a *read-and-confirm document*, and ships in PR 2.** Andre's
  answer, and it matches what is actually on that page: `MasterLensCards`, `ClientConfirmationCard`,
  `LensReviewCard`, `WriterConstraintsCard`, guideline approval, `LearningRulesSection`,
  `VideoConfigSection`, `WatermarkSection` — generated artifacts, sign-offs and numeric limits.
  There is almost no free text to fill in. Editing is tucked behind each section rather than mounted
  inline down one long page.

### Requirements

**The flow**

- **R1** Onboarding presents as five named chapters with a persistent progress rail showing which
  chapter you are in and which are done. The rail is present on every chapter including the last.
- **R2** A returning operator lands on the chapter the state says they are in. Nothing re-fires on
  mount; the page reports work, it does not start it. (ENG-421 AE2, unchanged.)
- **R3** The intake's content is unchanged in substance — languages, main language, website,
  Instagram, regulated + jurisdiction, three writing samples — but is split across the first chapter
  as short grouped steps rather than one scrolling form, and every choice that can be a chip is a
  chip.
- **R4** The build chapter renders the seven existing rows and their eight existing states. No state
  is removed, renamed, or collapsed. `unknown` still reads "we could not check", `needs_input` still
  carries no retry, `working` still flips to a retryable failure past `BOARD_WORKING_TIMEOUT_MS`.
- **R5** Alongside the rows, the build chapter streams findings as they are established, newest
  last, each attributed to the step that produced it. Findings obey KD5.
- **R6** A step that produces no findable fact shows its state and no finding. The absence is not
  filled.
- **R7** The verdict chapter is today's receipt, restyled, with the same summary, the same per-part
  outstanding list, and the same single "Looks right — apply" button that stamps `onboarded_at`.
- **R8** The proof chapter appears after apply. It shows 2–3 suggested topics with a reason each,
  the operator picks one, and the article is researched and written through the normal writing path.
- **R9** Where transcript extraction filled five of six sections, the missing section is asked as
  clickable questions using the existing `ClarifyingQuestions` component, never as a blank box.
- **R23** Nothing in the frame waits on work the data does not require it to wait on. Specifically:
  the transcript is pasteable from the moment the brief is submitted, and the rail shows chapters
  two and three as concurrently active (KD13). A test asserts the transcript step is reachable while
  every build row is still `queued`.
- **R24** Topic suggestion is prefetched when the interview is confirmed, not on arrival at the
  proof chapter, so its research lookup happens behind the verdict screen rather than in front of
  the client (KD9, KD14).

**The article**

- **R10** The draft is generated through the **attended** chat path, not `runWorkspaceAgentTurn`.
- **R11** The draft is shown with its cited sources visible on the same screen, not behind a click.
- **R12** Two exits from the draft: *this sounds right* (→ the workspace, done) and *this doesn't
  sound like them* (→ the voice inputs, edit, regenerate, return).
- **R13** The first article charges the client nothing (KD6).
- **R14** A failed draft never blocks go-live. Apply has already happened. A generation failure
  renders as a retry on a live workspace with a plain explanation, never as a stuck onboarding.
- **R15** If the chosen topic yields no verifiable sources, the screen says so and offers another
  topic. **No search fallback is added** (ENG-176).
- **R16** Any path that saves a lens version carries **all fifteen** writer-constraint columns
  (ENG-404 / KD19).

**The register**

- **R17** Every colour, type size and radius comes from `DESIGN.md`'s existing tokens. No new
  palette, no raw hex, no arbitrary `text-[Npx]` outside the editorial ramp §4.3 permits.
- **R18** Every state carries a text label, never colour alone (ENG-421 R30, unchanged).
- **R19** Motion respects `prefers-reduced-motion` (`DESIGN.md` §8.3). The findings stream, with
  motion reduced, still updates — it simply does not animate in.
- **R20** No editor is re-implemented. Onboarding and the Brand Book keep sharing the same editor
  components, as they do today (ENG-421 R22).

**The measurement**

- **R21** Typing-to-draft and time-to-draft baselines are recorded **before** any of this ships.
- **R22** A target time-to-draft is agreed and written down, not implied.

### Actors

| Actor | What they do here |
|---|---|
| **A47 staff (`is_staff`)** | Drives every chapter. The only actor who can reach this route. |
| **The client** | Watches over a screen-share. Never authenticates, never clicks. Their reaction to the draft is the acceptance test the product actually cares about. |
| **The chain** | The seven-row build, unchanged. Writes to its own tables; this page only reads. |
| **The agent (attended)** | Researches and writes the first article, as a normal attended turn on a now-live workspace. |

### Key Flows

**F1 — The happy path, one call, start to finish**

1. Staff opens `/mission-control/onboard/{id}` on the call. Chapter 1: **The brief.**
   Chips for languages, a website, a handle, a regulated toggle, three pasted samples.
2. Submit. Chapter 2: **The read.** The seven steps stand up on the left; findings begin landing on
   the right. Staff talks the client through what the machine just noticed about their writing.
3. The chain parks at the transcript row (`waiting_on_you`). Chapter 3: **The interview.** The
   questions are on screen to take to the call; afterwards the transcript is pasted, extracted, and
   the six sections are confirmed. Any missing section is asked as clickable questions.
4. Chapter 4: **The verdict.** Everything we know about them, in one readable page.
   "Looks right — apply." The workspace goes live.
5. Chapter 5: **The proof.** Three suggested first stories with a reason each. Pick one. It is
   researched, then written. The draft appears with its sources. The client reads it.

**F2 — It doesn't sound like them**

From chapter 5, "this doesn't sound like them" opens the voice inputs in place, staff edits what is
wrong, saves (carrying all fifteen constraint columns), and regenerates. The writer reads the
current *saved* guideline, not the last approved one, so the edit takes effect on the next
regeneration with no approval dance (ENG-404).

**F3 — The draft fails**

Research finds nothing verifiable, or the turn errors. The workspace is already live. Chapter 5
says plainly what happened, offers the other suggested topics, and offers "skip this for now —
go to the workspace". Onboarding is not stuck; the workspace is open.

**F4 — Come back tomorrow**

Staff closes the tab mid-build. Returning lands on the chapter the derived state says they are in,
with every row exactly as it was, and nothing re-fired.

### Acceptance Examples

- **AE1** A workspace with no `sample_inputs` opens on chapter 1, rail showing 1 of 5.
- **AE2** During the build, the website row completes and a finding appears naming a real count read
  back from `brand_kit_ingest_runs` — not a number computed for display.
- **AE3** The Instagram row finishes `partial`. It renders as done (ENG-421's fix, preserved) and
  contributes whatever findings it actually has, possibly none.
- **AE4** A website the host refuses to serve renders `failed` with `skippable` intact, and the
  operator can build without it. The findings column simply has fewer findings.
- **AE5** Transcript extraction fills five of six sections. The transcript row parks `needs_input`,
  names the missing section in client-readable language, has **no** retry button, and offers
  clickable questions for that one section.
- **AE6** "Looks right — apply" is clicked. `onboarded_at` is stamped by `markMasterDefinitive`, and
  the next thing on screen is chapter 5 with topic suggestions — not a redirect to `/w/{id}`.
- **AE7** The draft renders. The sources panel lists the cited survivors, and the count matches
  `news.sources` exactly — one `selectCitedSurvivors` run feeding both (ENG-170).
- **AE8** The client's credit balance is unchanged after the first article (KD6).
- **AE9** A generation failure on chapter 5 leaves the workspace live and reachable, with a retry.
- **AE10** With `prefers-reduced-motion: reduce`, the findings still arrive; they do not slide.
- **AE11** On a 900px-wide window the desktop handoff note behaves exactly as it does today.

### Success Criteria

| Criterion | Measure | Bar | Today (measured) |
|---|---|---|---|
| **The proof arrives in the session** | Go-live → first article existing | **< 5 min, same session** | **2.9 days** (n=2) |
| The proof exists | Onboarding ends on a real draft in the client's voice | Yes/no, walked on the preview | Never happens |
| The verdict step gets faster | Chain finished → apply clicked | **≤ 14 min** | **26 min** (clean run) |
| No wall-clock regression | Workspace created → draft on screen, excluding the live interview | ≤ 45 min (KD14) | 40.6 min (clean run) |
| Less typing | Characters **keyed** by staff from workspace creation to draft | Below the U9 stopwatch run | Not logged — U9 measures both sides |
| The loop closes | "Doesn't sound like them" → edit → regenerate, without leaving | Walked end to end |
| Nothing regressed | ENG-421's eight states and the go-live single-writer invariant | Existing tests green |

### Scope Boundaries

**In scope (PR 1):** the five-chapter restructure, the editorial register on this route, the live
findings stream, the topic suggestion, the first-article screen, the regenerate loop, the dead
`?prompt=first-piece` link, the measurement harness.

**In scope (PR 2):** the Brand Book redesigned as a read-and-confirm document (ENG-481).

**Out of scope:** self-serve onboarding; replacing the interview call; a new "skill"/saved-recipe
primitive; mobile or tablet layouts; any change to the seven build steps, the eight states, the O6
gate, `markMasterDefinitive`'s single-writer rule, or the source-fidelity stack.

### Dependencies and Assumptions

- ENG-478 shipped (#764, `76d9caae`): `ClarifyingQuestions` exists and its docblock explicitly
  anticipates reuse "on the onboarding and automation forms". R9 is a wiring job, not a build.
- `DESIGN.md` §3.1, §4.1–4.5 are current and authoritative. Fraunces + Inter are already loaded.
- `PrintableBrandBook.tsx` exists, so PR 2's document framing has a precedent to match.
- Assumed: text article generation charges no credits. **Verify in U0** — the three `deduct_credits`
  call sites in `agent-tools.ts` are `read_image_url`, `read_attachment` and `watch_video`, all
  vision tools. If a hero image is generated alongside the article, that is the real credit
  exposure and KD6 applies to it.

### U0 RESULTS — measured on prod, 2026-09-01, before any code

**The gate did its job.** Two of this plan's load-bearing numbers were wrong, and both were wrong in
the same way: I had read a **timeout constant as a duration**.

**Finding 1 — two workspaces HAVE been through this flow, not zero.** `onboarding_chain_runs` holds
8 rows across 2 workspaces, both 2026-08-28: **Shahroz Personal Branding** (`4716eaf7…`) and
**Asad vs. The Algorithm** (`1b760078…`). OQ1's answer was "none"; the table says two. So there is a
real n=2 baseline and no dry run is needed for the time half. (Prod also holds 25 onboarded
workspaces overall, but the other 23 predate ENG-421 and used the flow it replaced.)

**Finding 2 — the machine is fast. The 10-minute figure was never a duration.**

| Workspace | sample_lens | interview_questions | qa_lens | master_lens | **machine total** |
|---|---|---|---|---|---|
| Asad vs. The Algorithm | 40s | 14s | 23s | 34s | **1.9 min** |
| Shahroz Personal Branding | 65s | 24s | 23s | 57s | **2.8 min** |

`BOARD_WORKING_TIMEOUT_MS` = 10 minutes is the point at which a row is declared **dead**. I budgeted
it as how long the work takes. It is roughly **four times** the observed figure.

**Finding 3 — therefore KD13 is worth ~2 minutes, not ~10, and KD14's "a third is machine time" is
wrong.** Real machine time is ~3 min of chain plus ~5 min of writing — about 8 of 45, not 15.
Overlapping the transcript with a 2-minute chain saves 2 minutes. Concurrency stays (it is free, the
data permits it, and imposing a false dependency is not a neutral choice) but it is **not** the
load-bearing thing this plan called it, twice.

**Finding 4 — the real time sink is AFTER the chain and BEFORE apply, and I under-budgeted it by 3×.**

| Workspace | chain finished | applied | **gap** |
|---|---|---|---|
| Asad vs. The Algorithm | 15:14:06 | 15:40:19 | **26 min** |
| Shahroz Personal Branding | 08:34:40 | 10:35:16 | **120 min** |

That gap is reading the lens, the rulebook and the constraints, and deciding. I budgeted **8
minutes** for it. The clean run took 26. **This is the segment the redesign should attack**, and the
plan as written aimed most of its design effort at the wait instead.

**Finding 5 — the wait was never the problem.** "Make it the show" (KD4) is worth doing because a
client is watching, and it is worth **zero minutes**. Every claim in this plan that it saves time is
withdrawn. It is a persuasion feature, not a speed feature, and it should be argued for on that
basis or not at all.

**Finding 6 — neither client got a first article at go-live. Both waited ~2.9 days.**

| Workspace | went live | first article | gap |
|---|---|---|---|
| Asad vs. The Algorithm | 2026-08-28 15:40 | 2026-08-31 14:13 | **2.9 days** |
| Shahroz Personal Branding | 2026-08-28 10:35 | 2026-08-31 05:24 | **2.8 days** |

This is the ticket's premise — *"we find out the voice is wrong days later"* — measured, on real
clients, for the first time. **It is also the best success metric this plan has**, and it is not the
one the plan was using.

**Finding 7 — KTD6 confirmed, no code needed.** `src/lib/content/graphics-queue.ts:660`:
*"Measured 2026-07-26: the pipeline formats (text, carousel, audio, image) are NOT charged
anywhere."* Every `deduct_credits` call site is video, avatar, voice, image, or an agent
read/watch tool. A text article is **already** free, and `graphics-queue.test.ts` pins it. KD6 needs
one thing only: the composed first-article instruction must not request an image, with a test.

**Finding 8 — the typing half still needs a stopwatch.** Intake payloads were 782 chars / 3 samples
(Asad) and 7,277 / 9 (Shahroz) — but samples are **pasted**, so they are not typing. Keyed input is
a handful of short fields, which confirms the plan's claim that the intake is not where typing
hurts. Keystrokes are not logged, so the typing comparison still needs a timed run-through.

### The 45-minute arithmetic — rebuilt on the measurements

| Segment | Who is working | Budget | Basis |
|---|---|---|---|
| Chapter 1 — the brief | Human | 4 min | Mostly pasting and talking, not typing (Finding 8) |
| Chapters 2 + 3 — chain ‖ transcript | Machine ‖ human | 10 min | The **human** leg sets this: the chain is 2–3 min (Finding 2). Asad's transcript gap was 5.4 min; six sections confirmed aloud is more |
| Chapter 4 — verdict and topic pick | Human | 14 min | **Measured at 26 min today** (Finding 4). Halving it is the redesign's main job; 14 is a target, not an observation |
| Chapter 5 — research and write | Machine | 5 min | An attended turn with one research pass |
| Slack | — | 12 min | |
| **Total** | | **45 min** | |

**Today's clean run was 40.6 minutes end to end** (Asad; Shahroz's 167 almost certainly contains
idle time no query can distinguish from work). So the 45-minute wall-clock target **is already met
by the better of the two runs, before any change** — which makes it a guardrail against regression,
not the goal. The goal is Finding 6: **2.9 days → the same session.** That criterion is currently
missed by three orders of magnitude, and it is the one worth building for.

⚠ Two caveats that must survive into the PR. **n=2**, both run by the people who built the flow, on
one day. And **wall-clock cannot separate working from away-from-desk** — which is why U9 still ends
in a stopwatched run rather than a query.

### Answered during planning (2026-09-01)

- **OQ1 — How many workspaces have been onboarded through this flow? → Answered "none"; the data
  says TWO.** `onboarding_chain_runs` holds 8 rows across Shahroz Personal Branding and Asad vs. The
  Algorithm, both 2026-08-28 (U0 Finding 1). This is the better answer: the time half of the baseline
  came out of the database instead of a dry run, and it immediately falsified two of this plan's
  numbers. The **typing** half still needs a stopwatch, because keystrokes are not logged (Finding 8).
  Everything measured is n=2, run by the flow's own authors on a single day, and must be quoted that
  way.
- **OQ2 — The target. → 45 minutes**, excluding the live interview, transcript in hand. Answered as
  30 and raised to 45 the same day, before any code was written. Recorded as KD14 and budgeted above.
- **OQ3 — Topic suggestions before the apply click? → Yes**, and they must be relevant to the client.
  Recorded as KD9 (both halves of relevance) and KTD3. The picker moves onto the verdict chapter,
  which removes a screen and lets the research run behind the verdict rather than in front of the
  client.

---

## Design Direction

### The register shift — the single biggest visual decision

`DESIGN.md` defines two registers. The product register is dense: `text-sm` bodies, `text-xs`
captions, `font-display text-lg` headings, tight cards. The editorial register is a magazine:
Fraunces at 500, eyebrow kickers in rust at `tracking-[0.2em]`, 60–75 character measures, hairline
rules, generous vertical rhythm.

Onboarding is currently drawn in the product register. **It should be drawn in the editorial one**,
because it is the only screen in this product that a customer sits and looks at. Nothing new is
invented: `text-editorial-ink`, `bg-editorial-bg`, `bg-editorial-callout`, `border-editorial-rule`,
`text-editorial-rust` and the §4.3 type ramp all already exist and already ship on `a47media.com`.

This also solves the brand problem for free. The product that sells "your masthead's voice" should
not introduce itself in a settings dialog.

### References

Researched on Mobbin, 2026-09-01. Each is cited for one specific thing, not as a wholesale model.

**The chaptered flow**
- [Tana — completing onboarding setup](https://mobbin.com/flows/307961aa-5930-474b-bfa5-0d27ddc2992a) —
  one question per card, radios not dropdowns, nothing else on screen. The discipline to copy in
  chapter 1.
- [Bonsai — completing account setup](https://mobbin.com/flows/db81ea0e-e7cd-433f-a7d8-dc19711dd347) —
  a split canvas: the question on the left, a standing panel on the right. Our right-hand panel
  carries the client's own material instead of a testimonial.
- [Relevance AI — onboarding](https://mobbin.com/flows/bfb9164c-61d4-4606-a18f-b79fd68c8559) — the
  segmented progress rail as a row of short dashes rather than numbered circles. Quieter, and it
  scales to five without looking like a form wizard.
- [Relevance AI — department chips](https://mobbin.com/screens/9d088df5-e755-4e4e-a7dc-7e80cadef19c) —
  exactly the chip grid chapter 1's languages and beats should use.

**The wait, made watchable**
- [Klaviyo — flow being created](https://mobbin.com/screens/2c5821d6-134b-4b97-a81f-46a3d6f56a4d) and
  [Wix — preparing your dashboard](https://mobbin.com/screens/b3a23810-c64b-417c-acda-d8a8c696480d) —
  the minimum: a checklist that ticks. Our board already does more than this. Use as the floor.
- [Emergent — deployment in progress](https://mobbin.com/screens/dff53201-0975-445f-b0e1-75aa0353d9ba) —
  steps on the right, live detail on the left, per-step elapsed time. The closest existing thing to
  the two-column build chapter.
- [ChatGPT — research activity panel](https://mobbin.com/screens/b045e2cd-4f54-424a-97f6-4c5954f0c1e1) —
  **the reference for the findings stream.** Short first-person lines, each naming what was read,
  arriving one at a time, with the source domain shown. This is the pattern that makes a five-minute
  wait feel like watching someone work rather than watching a bar fill.
- [Mistral Le Chat — researching](https://mobbin.com/screens/181ce284-3dcd-4d44-bb1f-368d2e5db997) —
  source count and an honest time estimate in the header of the working block.
- [Google Gemini — thinking steps](https://mobbin.com/screens/19fa8a36-4f95-4ea2-ad23-533e31965ddb) —
  the restrained version: a collapsible panel, two lines, no theatre. Our fallback if the findings
  stream is thinner than hoped for a given client.

**The verdict, and confirming what a machine extracted**
- [SchoolAI — does everything look correct?](https://mobbin.com/screens/1d1f379e-a6c5-4677-b9b1-87ed49ee6131) —
  one question, one card, one Edit, one arrow. The tone chapter 4 should hit.
- [Zillow — lease sections with per-section Edit](https://mobbin.com/screens/7f0572d9-2854-4acc-9155-5c3518b5240a)
  and [Deel — request changes summary](https://mobbin.com/screens/70753431-9dc3-4c98-873f-a3273127ff34) —
  read-and-confirm with editing tucked behind each section. **This is the model for PR 2's Brand
  Book**, and for chapter 4's summary.
- [Juicebox — edit profile summaries then confirm](https://mobbin.com/screens/5ca2086d-2bc7-4397-ac5b-4b5a0ed04d0d) —
  AI-extracted prose shown in editable blocks before a single confirming action. The transcript
  six-section confirm step.

**The article, with its sources**
- [ChatGPT — answer with a sources rail](https://mobbin.com/screens/73833b79-1dd5-4354-8fc4-a2e99c33a75e) —
  body left, sources right, inline citation chips. The chapter 5 layout.
- [WRITER — draft with a Sources panel and a "Nailed it / Missed the mark" verdict](https://mobbin.com/screens/4a222df9-9ae9-40a0-972f-b0be9bfaa12f) —
  **the closest existing thing to what chapter 5 is for.** Note the two-button judgement under the
  output; ours is "this sounds right" / "this doesn't sound like them".
- [Microsoft Copilot — draft with a numbered References block](https://mobbin.com/screens/0a0455d9-0838-49f6-a5b5-422bbb873acd) —
  references as part of the document rather than chrome around it.
- [Substack — the editor](https://mobbin.com/screens/2ee6d21d-0cac-4c37-9003-a06e15106fcb) — the
  typographic target for the draft itself: serif, one column, real measure, no toolbar shouting.

**Brand Setup as a document (PR 2)**
- [Arcade — brand kit guidelines](https://mobbin.com/screens/defebf0c-1519-4351-9fd8-056d0f24c3eb) —
  a left rail of named sections, "our X is / our X is not" pairs, a Regenerate per section. The
  structural model for the four chapters.
- [Bloom — identity and design language](https://mobbin.com/screens/a2dc93ff-92a0-4930-a3c2-25d7bc28474e) —
  identity, tone chips, colour, type, in one readable card stack.
- [Mailchimp — brand kit](https://mobbin.com/screens/7b7b620b-5f21-4cbf-bbc3-9b963e71f7a3) — type
  specimens shown *set*, not listed as names.
- [Notion — document with an AI review rail](https://mobbin.com/screens/7e25606f-869e-4867-8400-cfac83d7e1b1) —
  a document that can be commented on without stopping being a document.

### Screen by screen

**The rail** — present on all five, top of page, under a rust hairline.

```
──────────────────────────────────────────────────────────────
  A47   ·   Onboarding — The National
  ▬▬▬▬  ▬▬▬▬  ────  ────  ────
  Brief  Read  Interview  Verdict  Proof
──────────────────────────────────────────────────────────────
```

Filled dashes are rust; pending are `border-editorial-rule`. Chapter names in Inter 600, 12px,
`tracking-[0.2em]`, uppercase — the kicker treatment from §4.4. No numbered circles, no percentages.

**Two dashes may be lit at once** (KD13). Read and Interview are concurrent: the machine works while
the operator pastes and confirms. A half-filled dash means "in progress", and two of them side by
side is the normal, correct state for most of the session — not an error, and not a thing to hide.
This is also why the rail uses dashes rather than a single advancing bar: a bar can only be in one
place, and this flow genuinely is in two.

**Chapter 1 — The brief.** Split canvas. Left: one grouped question at a time, Fraunces H2 heading,
Inter body, chips wherever a chip will do. Right: a standing panel that fills in as answers land —
the client's name, their languages, their site — so the client watches their own identity assemble
rather than looking at a form.

```
┌────────────────────────────────┬──────────────────────────┐
│  THE BRIEF                     │                          │
│                                │   The National           │
│  What do they publish in?      │   Abu Dhabi              │
│                                │   ──────────────────     │
│  [English] [Arabic] [Both]     │   English, Arabic        │
│  [Malay]   [+ more]            │   thenational.ae         │
│                                │   @thenationalnews       │
│  Main language for content     │                          │
│  ( English  ▾ )                │   3 writing samples      │
│                                │                          │
│                    Continue →  │                          │
└────────────────────────────────┴──────────────────────────┘
```

**Chapter 2 — The read.** Two columns. Left: the seven rows, unchanged in state and affordance, but
drawn as a quiet vertical rail rather than seven bordered cards. Right: the findings stream.

```
┌──────────────────────────┬────────────────────────────────────┐
│  THE READ                │  WHAT WE'RE LEARNING               │
│                          │                                    │
│  ● Their website     ✓   │  Read 42 articles from             │
│  ● Their Instagram   ✓   │  thenational.ae                    │
│  ◐ Sample voice   ⋯      │                                    │
│  ○ Interview questions   │  Their sentences average 18 words  │
│  ○ Transcript            │                                    │
│  ○ Master lens           │  They never open with a question   │
│  ○ Rulebook              │                                    │
│                          │  Three recurring beats: UAE        │
│  About 6 minutes left    │  banking · fintech regulation ·    │
│                          │  sovereign funds                   │
└──────────────────────────┴────────────────────────────────────┘
```

Findings arrive one at a time, newest at the bottom, each fading in over 200ms
(`DESIGN.md` §8.1) and each carrying the step that produced it. **Every line above is the shape of a
fact already stored** — U3 defines exactly which reads produce which line, and a step with nothing
true to say contributes nothing (R6).

**Chapter 3 — The interview.** The ~35 questions as a printable, readable document — Fraunces
section headings, numbered questions, ample margin — because it is taken *to* a call and read aloud.
Then the transcript paste, then the six extracted sections as editable blocks with one confirming
action (the Juicebox pattern). A missing section becomes clickable questions via `ClarifyingQuestions`.

**Chapter 4 — The verdict.** Today's receipt, in the editorial register: an H1 in Fraunces
(*"Here is what we know about The National."*), the summary as a definition list on hairline rules,
the outstanding parts as a short honest list, and one rust button. Nothing else on the screen.

```
   THE VERDICT

   Here is what we know
   about The National.

   ────────────────────────────────────────────
   VOICE          Measured, institutional, dry
   LANGUAGES      English, Arabic
   WRITES         900–1,200 words
   NEVER          Exclamation marks, first person
   REGULATED BY   AE-CMA
   ────────────────────────────────────────────

   Read it over. One click records that you have,
   and opens the workspace.

   [ Looks right — apply ]
```

**Chapter 5 — The proof.** First the topic choice, then the draft.

```
   THE PROOF                                    The National is live.

   Which story should we write first?

   ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
   │ UAE banking      │ │ Fintech licensing│ │ Sovereign fund   │
   │ consolidation    │ │ under the new    │ │ allocations      │
   │                  │ │ CMA rules        │ │                  │
   │ They named this  │ │ Named in the     │ │ Named in the     │
   │ as a core beat.  │ │ interview as     │ │ interview, and   │
   │                  │ │ their strongest  │ │ their most-read  │
   │                  │ │ subject.         │ │ subject.         │
   └──────────────────┘ └──────────────────┘ └──────────────────┘

                                          or type a topic →
```

Then, once written — the Substack/ChatGPT hybrid: the draft set in Fraunces on a real measure, the
sources beside it, the two exits beneath it.

```
┌───────────────────────────────────────┬──────────────────────┐
│                                       │  SOURCES             │
│  Fintech licensing under the          │                      │
│  new CMA rules                        │  1 · reuters.com     │
│                                       │  2 · thenational.ae  │
│  The Capital Market Authority's       │  3 · cma.gov.ae      │
│  revised licensing framework, in      │                      │
│  force since March, has narrowed…     │  Verified 2026-09-01 │
│                                       │                      │
│  [ body, one column, 68ch measure ]   │                      │
│                                       │                      │
├───────────────────────────────────────┴──────────────────────┤
│  Does this sound like them?                                  │
│  [ Yes — this sounds right ]   [ No — fix the voice ]        │
└──────────────────────────────────────────────────────────────┘
```

### Motion

Three moments only, all from `DESIGN.md` §8.1, all suppressed under `prefers-reduced-motion`.

1. **Chapter transitions** — 240ms cross-fade with a 12px rise. Never a slide; the rail must feel
   stationary while the content beneath it changes.
2. **A finding arriving** — 200ms fade + 8px rise, staggered 60ms if two land together. This is the
   only motion the client is meant to notice.
3. **A step completing** — the row's mark crosses to done in 160ms. No confetti, no pulse, no
   celebratory anything. The register is a broadsheet, not a game.

### Copy rules

`DESIGN.md` §4.5 already governs: sentence case everywhere, two-beat declarative headlines, periods
over commas, real punctuation, no emoji, no exclamation marks. Three additions for this surface:

- **Never say "AI" to describe the work.** Say what was done: *"Read 42 articles."* not
  *"AI analysed their content."* The client is buying a newsroom, not a model.
- **Findings are past tense and specific.** *"Their sentences average 18 words."* A finding that
  cannot be that specific is not a finding (R6).
- **The failure copy is plain and never apologetic twice.** One sentence on what happened, one on
  what to do. `INTAKE_COPY` and `onboarding-copy.ts` are where this lives; extend them, don't
  inline strings.

---

## Planning Contract

### Key Technical Decisions

- **KTD1 — One route, five chapters, derived.** `/mission-control/onboard/[workspaceId]` stays the
  only route. The chapter is **derived** from existing state exactly as the board's rows are — no
  `current_step` column, no wizard state machine, no new table. A stored step is a second copy of
  the truth, free to disagree with it (ENG-421's own reasoning, applied one level up).
  Chapter = `sample_inputs` absent → 1 · board incomplete → 2 · transcript row `waiting_on_you`
  or `needs_input` → 3 · board complete and not live → 4 · live → 5.
- **KTD2 — The findings stream is a read, not a writer.** A new
  `src/lib/clients/onboarding-findings.ts` maps completed board rows to findings by **reading back**
  the rows those steps already wrote. It writes nothing, computes no new metric, and returns an
  empty list for any step whose output does not contain a statable fact. It is a pure function of
  data the board already loads, so it costs no extra round trip and cannot drift from the board.
- **KTD3 — Topic suggestion is a stateless endpoint, not an agent turn.** Modelled exactly on
  `extract-from-transcript` → `lib/clients/transcript-extractor.ts`: auth-gated, `callOpenRouter` +
  `parseAIResponse` + `wrapUserContent`, returns JSON, **writes nothing**, does not go through
  `resolveWorkspaceActor`'s driving path. That precedent already runs pre-live during onboarding.
  **Approved by Andre 2026-09-01 to run BEFORE the apply click** (OQ3), which moves the picker onto
  the verdict chapter and removes a screen. **Unlike that route it must NOT 500 on a shape failure**
  — it falls through to "type a topic" silently. A strict parser on a path a client is watching is a
  way to end a sales call badly.
  **Two stages, and the second is what makes a suggestion relevant** (KD9): propose candidate angles
  from `topics_covered`, then run each through the existing `research_topic` path and keep only the
  ones that came back with something citable. The kept ones carry their headline and source count
  into the card, so the operator is choosing between three stories that are *known to be writable*
  rather than three phrases that might be. Reuses the existing research path — no parallel searcher
  (CLAUDE.md: routing reuses the EXISTING generators). If **every** candidate returns empty, the
  screen says the beat is quiet today and offers the type-a-topic box — **it does not widen the
  search** (ENG-176), and it does not invent an angle to have something to show.
- **KTD4 — The first article runs the attended chat path.** Not `runWorkspaceAgentTurn`, on three
  counts, all verified in its own source: it sets `requireOnboarded: true`; it passes
  `forbiddenTools: HEADLESS_FORBIDDEN_TOOLS`, which strips `reframe_as_opinion` — the exact tool for
  a topic with no verifiable sources; and it prepends `HEADLESS_DIRECTIVE`, which says *"Do not ask
  clarifying questions"*. All correct for a 3am cron, all wrong for a screen with a person in front
  of it. `HEADLESS_DIRECTIVE`'s docblock records a nine-hour production outage caused by exactly
  this mismatch.
- **KTD5 — The `?prompt=first-piece` param gets a named constant and a proven consumer.**
  Following `open-piece-param.ts`'s precedent: one module owns the spelling, the emitter and the
  reader both import it, and a test asserts a click reaches a started turn. The current bug is that
  nobody grepped the consumer. The test is the fix for the *class*, not just the instance.
- **KTD6 — Free means "verify, then guard".** Text generation appears to charge nothing: the only
  `deduct_credits` sites in `agent-tools.ts` are `read_image_url`, `read_attachment`, `watch_video`.
  U0 confirms this on the real write path. If any leg does charge, the first article is marked and
  refunded through the **generation-type-specific** refund RPC — each hardcodes a different table in
  its idempotency guard, so the wrong one silently no-ops.
- **KTD7 — Regenerate goes through the existing lens save.** No parallel saver. `save_master_lens_version`
  carries all fifteen writer-constraint columns inside its own body, which is why a mocked saver
  cannot see the carry and why `lens-review-attestation-carry.test.ts` is an integration test. Any
  new regenerate path inherits that, and is tested the same way.
- **KTD8 — PR 2 reuses the Brand Book's own components.** ENG-481 is a re-layout of `BrandBook.tsx`
  into a document with per-section editing, not a rebuild. The four chapters stay; `PrintableBrandBook`
  gets closer to being the same thing rather than a separate render.

### High-Level Technical Design

```
/mission-control/onboard/[workspaceId]/page.tsx   (server, unchanged data loads)
        │
        ├── deriveChapter(state)              NEW  src/lib/clients/onboarding-chapter.ts
        │
        └── <OnboardingJourney rail={…}>      NEW  shell + rail + transitions
              ├── Ch1 <OnboardingIntake>       reshaped, same fields, same submit
              ├── Ch2 <OnboardingBuild>        = OnboardingBoard (rows/state untouched)
              │        └── <FindingsStream>    NEW, fed by onboarding-findings.ts
              ├── Ch3 <InterviewQuestionsCard> + <OnboardingTranscriptStep>
              │        └── <ClarifyingQuestions>  existing, wired for the missing section
              ├── Ch4 <OnboardingReceipt>      restyled, apply semantics untouched
              │        └── <TopicChoice>       NEW here, pre-apply ← /api/clients/[id]/first-topics
              └── Ch5 <FirstArticle>           NEW
                       ├── attended turn       ← existing chat path (KTD4)
                       ├── <DraftWithSources>
                       └── exits → workspace | voice inputs → regenerate
```

Chapters 2 and 3 are siblings under the shell, not a sequence — `deriveChapter` returns a **set** of
active chapters, not a single index (KD13). The topic picker sits on chapter 4 rather than 5, so its
research runs behind the verdict (R24) and the article starts the instant apply lands.

Nothing in `onboarding-board.ts`, `onboarding-chain-runs.ts`, the receipt route, or
`markMasterDefinitive` changes behaviour. Two new lib modules, one new endpoint, one new chapter.

### Assumptions

- The existing 8-second board poll is adequate for the findings stream; findings are derived from
  the same payload, so no second poll is added.
- Three suggested topics is the right number. If `topics_covered` yields fewer, show fewer — never
  pad to three.
- Chapter 5 lives on the onboarding route, not `/w/{id}`. The receipt's button becomes an in-place
  advance; the *separate* `?prompt=first-piece` entry into the workspace still gets built (KTD5),
  because it is also the retry path from F3.

### Sequencing

U0 is a hard gate — it destroys its own evidence if it runs late. U1–U2 are the skeleton. U3–U5 are
the three chapters that carry the design. U6–U8 are the article. U9 is the tail. PR 2 (ENG-481)
starts only after Andre has walked PR 1's preview.

---

## Implementation Units

### U0. Baseline — ✅ DONE 2026-09-01 (took ~1 hour, not 1 day)

**Results are in "U0 RESULTS" above.** It came in far under estimate because Finding 1 removed the
need for a dry run: two real runs were already in `onboarding_chain_runs`. Two of this plan's
load-bearing numbers were falsified before a line of code was written, which is the entire argument
for putting this unit first.

Still outstanding from U0, and moved into **U9**: the **typing** comparison, which needs a
stopwatched run-through because keystrokes are not logged (Finding 8).

The original unit definition is kept below for the record.

<details>
<summary>Original U0 definition (superseded)</summary>

**Zero clients have been through this flow** (OQ1). So there is no population to average, and U0 is
not a query — it is a **timed dry run of the flow as it stands today**, using one real client's
materials, on staging. It is doing two jobs at once, and the second is the more valuable:

1. **Produce the "before" numbers.** Stopwatch from workspace creation to a first article existing;
   keystroke count for everything the operator types. Count keyed input **only** — the writing
   samples and the transcript are *pasted*, and counting a paste as typing would manufacture an
   improvement the redesign did not earn. Report both as **n=1**, in those words. A single run is
   enough to justify a redesign and is not enough to be called a baseline, and the difference has to
   survive into the PR description.
2. **Be the first real end-to-end test of ENG-421's flow.** It has shipped and never been run on a
   client. Expect it to find defects; log each one rather than fixing it inline, and decide per
   defect whether it blocks U1 or is separate work. A defect found here is cheaper than the same
   defect found on a live sales call.
3. **Confirm KD13 against the running system**, not just the source: paste a transcript while every
   build row is still `queued` and confirm it is accepted. Worth ~10 minutes of the budget (KD13).
4. **Verify KTD6**: walk the write path and confirm no `deduct_credits` fires for a text article.

*Done when:* two n=1 numbers are written into this plan, the defect log exists, KD13 is confirmed
against a running system, and the credit question is answered with a file and a line.

</details>

### U1. The journey shell and the derived chapter (~1 day)

`onboarding-chapter.ts` deriving the **set** of active chapters from existing state — not an index
(KD13); `OnboardingJourney` rendering the rail and the chapter transitions; the five existing
surfaces mounted inside it unchanged. Pure re-housing — at the end of U1 the page does exactly what
it does today, in a new frame.

*Done when:* every existing onboarding test still passes; a resume mid-build lands correctly; and a
test asserts the transcript step is reachable while every build row is still `queued` (R23). That
last assertion protects roughly ten minutes of the budget — write it first.

### U2. The editorial register (~1 day)

Apply `DESIGN.md` §4.3's ramp and the editorial tokens across the five chapters: Fraunces headings
at 500, eyebrow kickers, hairline rules, real measures, `bg-editorial-bg` / `bg-editorial-callout`
alternation. Extend `onboarding-copy.ts` and `INTAKE_COPY` rather than inlining strings.

*Done when:* no raw hex, no `text-[Npx]` outside §4.3, and the page reads as the same product as
`a47media.com`.

### U3. The findings stream (~2 days)

`onboarding-findings.ts`: for each completed row, read back what that step actually stored and emit
zero or more findings, each with its source step and a phrasing no more confident than its data.
`FindingsStream` renders them in the build chapter with the arrival motion.

**This unit is where KD5 is enforced or lost.** Each finding needs a named read: the table, the
column, the value. A finding whose value has to be computed for display is not shipped.

⚠ **Re-ranked down by U0.** The wait it decorates is 1.9–2.8 minutes, not 5–10 (Finding 2), so this
unit buys **zero minutes** and is justified only by KD1 — a client is watching. It is two days of
work on the shortest segment in the flow. If anything in this plan gets cut for time, cut this
first, not the verdict chapter. The findings themselves stream in ~150 seconds, so the arrival
choreography must suit that pace rather than the five minutes originally imagined.

*Done when:* a test asserts that a board with every row `queued` produces zero findings, and that a
row completing with a null payload produces zero findings rather than a placeholder.

### U4. Chapter 1 reshaped, and chapter 3's gap questions (~1.5 days)

Intake split into grouped steps with chips and the standing right-hand panel; same fields, same
payload, same submit. `ClarifyingQuestions` wired for a `needs_input` transcript row, using
`listInterviewSections()` to name the missing section in client-readable language. Generation
failure falls through to the plain form silently.

*Done when:* the intake submits an identical payload to today's, and AE5 passes end to end.

### U5. Chapter 4, the topic picker, and the apply → chapter 5 advance (~2 days)

**Re-scoped up after U0.** This is now the highest-value unit in the plan: chapter 4 is the measured
26-minute segment (Finding 4), against 8 minutes assumed and 14 targeted. It is not a restyle —
the job is to make a brand summary a person can read, agree with and act on in half the time,
which means deciding what an operator actually has to read before saying yes and what can sit behind
a disclosure. The receipt's apply semantics are untouched: same route, same `markMasterDefinitive`,
same single writer. On success the journey advances **in place** to chapter 5.

*Done when:* AE6 passes; the go-live single-writer test is untouched and green; and the U9 run
records the chain-finished → apply gap so the 26 → 14 claim is checked rather than asserted.

### U6. Topic suggestion, sourced (~1.5 days)

`/api/clients/[workspaceId]/first-topics`, modelled on `extract-from-transcript`, reading
`topics_covered`, `wrapUserContent`-guarded, writing nothing. Two stages (KTD3): propose candidate
angles, then run each through the **existing** `research_topic` path and keep only those that came
back citable. Returns 2–3 survivors, each with its reason, its headline and its source count.
**Falls through silently on a shape failure.** Never logs the answers — the transcript path's PII
no-log rule is inherited. Mounted on chapter 4 and prefetched on interview confirm (R24).

*Done when:* an empty `topics_covered` yields the type-a-topic path rather than an error; a beat
that sources nothing is **absent** from the results rather than present-and-broken; and all
candidates failing yields "the beat is quiet today" with no widened search (ENG-176).

### U7. The first article (~2 days)

`FirstArticle`: topic choice → attended turn → draft with sources. The `?prompt=first-piece` param
gets its named-constant module, a real consumer, and a test that a click reaches a started turn
(KTD5). Sources come from the single `selectCitedSurvivors` run that also feeds `news.sources` —
never a second filter or a second cap (ENG-170).

Three failure paths, all landing on a live workspace: no verifiable sources → say so, offer another
topic, **no search fallback** (R15); turn error → retry; zero credits → a clear message.

⚠ A throw inside a tool never reaches the turn — `executeTool` swallows every throw into a tool
*result*. Test against the runtime's behaviour, not a mock's.

*Done when:* AE7, AE9 and F3 all pass, and grepping the new param finds both an emitter and a reader.

### U8. The regenerate loop (~2 days)

"No — fix the voice" opens the voice inputs in place, saves through the existing lens save (all
fifteen columns, KTD7), and regenerates without a page that reads as leaving onboarding. Tested as
an **integration** test, because a mocked saver cannot see the carry-forward.

*Done when:* F2 is walked end to end and the fifteen-column carry is asserted against a real save.

### U9. Tail (~1 day)

Run the new flow end to end with a stopwatch and a keystroke count — the piece U0 could not get from
the database (Finding 8) — and re-run U0's queries against the new workspace so the four success
criteria are checked against the same measures that produced today's figures. **Check the budget
segment by segment**, so a miss says *which* segment overran rather than "it was slow". The two that
matter: **go-live → first article** (2.9 days → same session, KD15) and **chain-finished → apply**
(26 → 14 min). Quote every comparison as n=2-vs-n=1 and say so. `npm run test:run`, `tsc --noEmit`, `npm run build`
(`.env.local` is already copied into this worktree — a build without it dies during page-data
collection and looks like a code failure in a file you never touched). Vercel preview with a demo
workspace, link to Andre, PR.

**PR 1 total ≈ 13 days** (U0 grew to a full day because it is now also the flow's first real
end-to-end test; U6 grew half a day for the sourceability stage).

### PR 2 — ENG-481, Brand Setup as a document (~4–5 days, after review)

Re-layout `BrandBook.tsx` as a read-and-confirm document: left rail of the four chapters, each
section stating what it is in prose with its editor behind a per-section Edit (the Zillow/Deel
pattern), type specimens set rather than named (Mailchimp), and `PrintableBrandBook` converging on
the same render. Same components, same save paths, no new editors (R20).

---

## Traps

Carried from the ticket, the ENG-421 build, and the memory of what has bitten this area before.

1. **The O6 gate.** No generation before go-live. The draft is after apply. Do not widen it, and do
   not add a "provisional live" state — that is the same thing plus a state to get wrong.
2. **Not `runWorkspaceAgentTurn`.** It strips the one tool a sourceless topic needs and forbids
   asking. Nine-hour outage on record. Attended path only.
3. **Fifteen columns, not one.** Any lens save carries all fifteen writer-constraint columns, or the
   client silently reverts to `HOUSE_DEFAULT_CONSTRAINTS` — the resolver keys on the attestation, so
   a dropped `writer_constraints_confirmed_at` reads as "confirmed nothing".
4. **No search fallback.** A topic that cannot be sourced says so. A silent fallback makes the run
   look successful while citing a query nobody asked for.
5. **A failed draft is not a stuck onboarding.** Apply already happened; the workspace is live.
6. **Grep the consumer of every query param.** This whole ticket exists because nobody did.
7. **The findings must be true.** KD5 is the one line in this plan that, if broken, makes the product
   worse than before we started.
8. **A throw inside a tool never reaches the turn.** `executeTool` swallows it into a result.
9. **Every state keeps a text label.** Colour alone is not a state (R18).
10. **Desktop-only stays desktop-only.** The handoff note is not a bug to fix here.
11. **A wizard can serialise work the machinery runs in parallel.** The frame is not the sequence.
    `transcriptRow` waits on the interview row and nothing else — draw five chapters strictly in a
    line and you have invented a ten-minute dependency that does not exist, and made the redesign
    slower than the thing it replaces (KD13). Any future chapter added to this flow gets the same
    question asked of it before it is given a position.
12. **A suggestion the research cannot source is not a suggestion.** Offering an on-beat topic with
    no live story behind it just relocates the ENG-176 failure to the worst possible moment — in
    front of the client, at the end (KD9).
13. **n=2 is n=2.** The before-figures come from two runs, done by the flow's own authors on one
    day, one of which almost certainly contains idle time. Say so wherever they are quoted.
14. **A timeout is not a duration.** `BOARD_WORKING_TIMEOUT_MS` = 10 minutes says when a row is
    declared dead, not how long it takes. This plan budgeted it as a duration and was wrong by ~4×,
    which mis-ranked two units and produced two confident claims that had to be withdrawn (U0
    Findings 2, 3, 5). Any constant used as a performance estimate needs a measurement behind it
    before it is allowed to shape a design.
15. **The loudest problem is not always the expensive one.** The wait *looked* like the problem —
    it is 2½ minutes. The reading-and-approving step looked like a formality — it is 26. Design
    effort follows the measurements, not the intuition about where the friction is.
