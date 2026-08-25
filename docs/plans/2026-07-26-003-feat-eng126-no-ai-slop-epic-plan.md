---
title: No AI Slop — Humanize All Reader-Facing Generated Content - Plan
type: feat
date: 2026-07-26
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
status: not-built
outcome: closed-by-measurement
closed: 2026-08-03
---

# No AI Slop — Humanize All Reader-Facing Generated Content - Plan

> ## NOT BUILT — closed 2026-08-03 by its own measurement
>
> **[ENG-126](https://linear.app/a47-media/issue/ENG-126) and all eight units are Canceled.** The
> plan below is kept intact because the reasoning is worth reading, not because it is a work
> instruction. Nothing in it should be picked up without re-reading this box first.
>
> The epic was deliberately sequenced measurement-first (U7 ahead of U3). The measurement ran, and
> it came back against the plan. Five experiments, one afternoon, all reproducible from
> `scripts/slop-*.ts`:
>
> | # | script | result |
> |---|---|---|
> | 1 | `slop-pilot.ts` | 914-piece deterministic scan. **p50 = 0 flags.** Over 832 pieces of 80+ words: p90 19.1, p99 34.5, **max 58.8**. A deliberately maximum-slop piece scores **60.5**. No threshold separates them. |
> | 2 | `slop-prompt-ab.ts` | Paired A/B over the `WRITING_QUALITY_RULES` block, sliced from the live prompt so the arms cannot drift. Preference **6-4, a coin flip.** Marks near-identical. The prohibition list is not what makes the writing flat. |
> | 3 | `slop-upstream-probe.ts` | The story that produced 10 unpublishable generations has the **richest** storyboard in the set. Counted specificity does not separate clean from flat (17.1 vs 15.6/100w). Fixing the storyboard is not the lever. |
> | 4 | `slop-humanize-test.ts` | U2's mechanic, using the two published skills verbatim. **Fact-safe: 0 numbers dropped, 0 invented.** But it cuts *approved* drafts 20.7% against 6.4% for rejected ones, and pushes 4 of 8 under the format floor. It cannot tell which is which. |
> | 5 | `slop-retest.ts` | Test-retest with a planted anchor. **The anchor was caught**, so the read was genuine. Round 1 vs round 3 on byte-identical text: **6/10, kappa 0.20**, and **all four disagreements follow reading position** (drafts 1-5 scored 0/4 publishable, drafts 6-11 scored 5/6). |
>
> **The finding.** Both instruments work at the extreme and are noise in the middle. The middle is
> the entire job this epic was scoped to do. There is no ground truth, so no judge can be
> calibrated: [ENG-171](https://linear.app/a47-media/issue/ENG-171) worked because *"did this
> misattribute a claim"* is a checkable fact a second reader confirms. *"Does this read as AI"* is
> not, at the quality level our output occupies.
>
> **Two things survived, neither about slop:**
> [ENG-227](https://linear.app/a47-media/issue/ENG-227) (fact-preservation check for any
> text-transforming feature) and
> [`docs/solutions/conventions/measuring-a-subjective-quality-claim.md`](../solutions/conventions/measuring-a-subjective-quality-claim.md)
> (the blind/shuffled/anchored protocol that caught an afternoon of conclusions resting on labels
> that did not reproduce).
>
> **Noted, not filed.** `WRITING_QUALITY_RULES` forbids em dash overuse in prose using em dashes at
> 26.2/1000 words, roughly double the output it polices. Five-minute tidy-up, and no evidence it
> changes anything a reader notices.
>
> **If you are reviving this**, the bar is a *reproducible* label set, not a better detector. Run
> the retest protocol first. It costs one reading session and zero model calls, and it is what
> would have saved the eight units of work this plan describes.

Linear epic: [ENG-126](https://linear.app/a47-media/issue/ENG-126) · units ENG-127…ENG-134.

**U-IDs in this plan match the epic's unit numbers** (U1 = detector = ENG-127, U7 = baseline = ENG-133), not the build order. Renumbering by sequence would break every reference in Linear and in the ownership comments on ENG-126/143/132/134. Build order is stated in Sequencing, below.

**Refreshed 2026-08-03** against `main` at `661633cd`, 171 commits after the plan was first written. ENG-171 closed, a post-generation text transform now exists at the U3 seam, and the verification baseline moved — see Sequencing, U3 and the Verification Contract.

---

## Goal Capsule

**Objective.** Every piece of reader-facing text this platform generates reads as human-written — enforced by a real post-generation pass, not by asking a model nicely.

**Authority hierarchy.** The ENG-126 epic description is the product contract. This plan owns sequencing and technical approach. Where they conflict, the epic wins on *what*, this plan wins on *how* and *when*.

**Stop conditions.**
- Stop if wiring a seam moves ENG-171's claim-check numbers off 6% false flags / 100% detection (see KTD1). That is a regression in a shipped gate, not a tuning question for this epic.
- Stop if a rewrite is observed altering a fact, number, quote, or citation — that is a correctness failure, not a tuning problem.
- **Stop if U7's baseline shows fewer than 10% of sampled pieces carrying a hard tell** — unless the hand-read recorded in the same report finds subtle slop dominant (KTD11, KTD15). Below that line and with no override, do not build the wiring units; keep the detector, the storage and the publish visibility, and close the epic there.

**Execution profile.** Ungated end to end since ENG-171 closed (2026-08-02). Units still split into a measure-first group that changes no published character (U7, U1, U2, U8, U6) and a wiring group that does (U3, U4, U5) — the split now orders the work and scopes the claim-check re-run, it no longer holds anything back.

**Tail ownership.** Standard: branch, tests, tsc, Vercel, PR. Migrations in this repo are hand-run — U8 documents its own.

---

## Product Contract

### Summary

Build a detect → rewrite → recheck pass over reader-facing generated text, sequenced so the measurement lands before the machinery. The baseline and eval harness (U7) runs first and sets the bar; the detector (U1), humanizer (U2), storage (U8) and a detect-only publish backstop (U6) follow without changing a single published character. Wiring the humanizer into the generation seams (U3/U4/U5) follows, each carrying a claim-check regression re-run now that ENG-171 has calibrated that gate to 6% false flags and 100% detection.

### Problem Frame

Today the only defense against AI slop is prompt text — `WRITING_QUALITY_RULES` in `src/lib/ai/text-prompts.ts`, duplicated byte-identically in `src/lib/ai/audio-prompts.ts` — asking the model not to write it. Models ignore it often enough that output still carries strong tells: em-dash clusters, rule-of-three, "not X, but Y" parallelisms, faux-insight setups, banned vocabulary, promotional puffery, robotic rhythm.

Nobody has measured how often. There is no slop score on any output, no baseline, and no way to tell whether a change helped. This matters more than it sounds: the platform's three most recent quality efforts — ENG-135, ENG-170, ENG-171 — all followed build-then-measure, and all three produced a gate that shipped before anyone knew whether it worked. ENG-135 measured 0/4 after merging and reopened; ENG-171 took three weeks and a labeled corpus to establish that its detection rate had never been the 100% its own plan assumed.

A second problem sits underneath. The humanizer rewrites the body at generation time; `checkClaims` grades that same body at publish, on the three body surfaces. ENG-171 finished calibrating that judge on 2026-08-02 — to 6% false flags and 100% detection, against a frozen corpus of text the humanizer does not touch. Those numbers are now the thing at risk: a rewrite that changes hedging or specificity can move them, and because the gate fails closed, the regression looks identical to the gate working.

### Requirements

**Detection and measurement**

R1. A deterministic rule scanner flags mechanical tells — banned vocabulary (hard-fail), em-dash overuse, negative parallelism, rule-of-three, superficial -ing analyses, vague attribution, copula avoidance, formatting tells (emoji in headings, title-case headings, curly quotes, mid-sentence bold).
R2. An LLM judge scores subtler tells the rules cannot reach — faux-insight, robotic rhythm, promotional tone — returning a bounded score, failing closed on outage, never throwing into the caller. The judge is invoked only when the rule layer cannot settle the piece (KTD13).
R3. The banned-word and rule list has exactly one definition, shared between the detector and the generation prompts that already carry a copy.
R4. A measured slop baseline exists for real recent output, by format, before any rewrite machinery is wired into a generation path.
R5. The after-number is produced by applying `deslop` to each frozen sample body offline and scoring the output — the same rows, the same rules, the humanizer as the only variable.

**Rewriting**

R6. A humanizer rewrites flagged text and re-scores it, returning the best-scoring attempt after a bounded number of passes.
R7. The rewrite preserves the client's House Lens voice. Brand-declared style wins over a generic ban — a brand that deliberately uses em dashes keeps them.
R8. The rewrite never invents or alters facts, names, numbers, dates, quotes, or citations, and preserves the `Sources:` footnote.
R9. The pass never blocks and never throws. Content always ships; on model outage the original text is returned with the residual score recorded.

**Coverage and observability**

R10. Every generation seam that produces reader-facing text runs the pass: the runs pipeline (text and carousel branches), Story Studio / agent video / avatar scripts, reels and paper-explainer VO, podcast scripts.
R11. A residual slop score is persisted per output — one storage location, shaped so the ENG-143 four-lens reviewer can extend it without a second migration.
R12. A publish-time backstop scores the shipping body for anything that bypassed the generation hooks, log-only.

**Sequencing**

R13. Every unit that changes published text runs the humanized-corpus false-flag measurement (KTD1) over the 17 clean-labelled items at >=3 trials, and the humanized rate does not exceed the same-run un-humanized rate by more than 6 points. Detection is not re-measured — a rewrite voids the `broken` labels it depends on.
R14. U7, U1, U2, U8 and U6 are verifiable without changing any published character.

### Scope Boundaries

**In scope.** Reader-facing text in `a47-newsroom-platform-andre`: articles and blogs, social captions, carousel copy and caption, video scripts and storyboards, reels and paper-explainer VO, podcast scripts, newsletters, LinkedIn and tweet copy, titles and headlines.

**Out of scope — not this product's identity.** Image prompts, alt text, internal tool inputs. These are machine-facing; humanizing them is meaningless or harmful.

**Out of scope — separate epics if extended.** The A47 Engine (`a47-trigger`) and A47 News repos.

#### Deferred to Follow-Up Work

- Tuning the judge threshold per format. U7 produces the data; a first threshold is set in U1 and revisited once wiring is live.
- Surfacing residual scores in staff mission-control UI. U8 persists and exposes the record; the panel is a separate front-end task.
- Re-running the baseline as a scheduled regression. U7 delivers a script an operator runs; scheduling it is follow-up.

### Success Criteria

- The U7 baseline exists and has been compared against the pre-registered 10% stop threshold, with the outcome recorded.
- If the wiring units were built: the measured slop rate over the same frozen sample drops to the pre-registered after-target, zero deterministic hard-tells remain on pieces the humanizer completed successfully, and ENG-171's claim-check numbers still hold.
- A fact/citation regression test proves the humanizer preserves claims and the `Sources:` footnote.
- A voice regression test proves a brand that declares em dashes keeps them.

---

## Planning Contract

### Key Technical Decisions

KTD1. **The ENG-171 gate is dissolved and replaced by a humanized-corpus false-flag measurement.** (session-settled: user-directed 2026-08-03 — chosen over keeping the phase gate: ENG-171 closed 2026-08-02, so "do not disturb an in-flight calibration" is obsolete.) The first version of this decision said "re-run ENG-171's corpus harness and confirm 6% / 100% holds". **That was vacuous** — the harness's CALIBRATE mode holds the article fixed and varies only the judge's config, and PARITY varies `buildSynthesisInput`; neither routes a character through `deslop`, so the number was guaranteed to hold whether or not the regression happened. A check that always passes is worse than the gate it replaced, because it produces a recorded green.

**What replaces it.** A new harness mode transforms each frozen corpus body through `deslop` **in memory** immediately before `checkClaims` — at `runCalibrationTrial`'s existing call site — and judges the rewritten text. The corpus file is never written, so `assertCorpusRebuildAllowed` / `labellingBlockers` are not tripped and the three labelers' ground truth stays intact.

**Only the false-flag half is measurable.** It runs over the **17 clean-labelled good items** (22 good, less the 5 ENG-171 classed `disputed`), whose `clean` label survives a rewrite. **Detection cannot be re-measured on humanized text and is declared out of reach for this epic**: rewriting a planted misattribution can repair, relocate or paraphrase it, which voids the `broken` label the measurement depends on. Say so rather than reporting a detection number the corpus can no longer support.

**Measured within-run, against a band, not a remembered number.** Each trial judges the humanized body *and* its un-humanized original in the same batch, so judge drift cancels — the harness already does exactly this for its misattribution control, and this is that methodology applied to a new axis. 17 items × ≥3 trials = 51 judgements, and ENG-171's 6% is 3 of them, so a single flipped verdict moves the rate ~2 points and an exact-equality bar is inside the noise. **The pre-registered bar is: the humanized false-flag rate must not exceed the same-run un-humanized rate by more than 6 percentage points**, at `--trials>=3`.

Cost is real but small: ~102 Opus 5 judgements per run at ~$0.036, roughly $4.

KTD2. **Build order is U7 → U1 → U2/U8/U6 → U3/U4/U5.** (session-settled: user-directed — chosen over the epic's U1-first sequence: there is no measured slop rate, and build-then-measure is the failure mode ENG-135/170/171 already paid for three times.)

KTD3. **U7's baseline runs rules-only, no LLM judge — and the rule list is frozen before it runs.** A deterministic scan over stored outputs needs no model calls and is reproducible. It answers the question that gates the epic — is slop a 5% problem or a 60% problem — within a day.

Two corrections to the first draft of this decision. **The judge does not re-score the baseline sample**: the before/after pair is rules-only on both sides, or it is not a comparison. And **U7 owns the full rule derivation from the humanizer skill**, not just a starter list — the earlier split had U7 measure with one `rules.ts` and U1 rebuild it from 24 patterns, which would have produced the after-number on a different instrument than the before-number. The sample is frozen and so is the ruler.

KTD4. **The baseline samples carousel copy as well as article text.** 952 carousel rows against 673 structured-text rows; a text-only baseline would measure the minority of what ships.

KTD5. **The rule list is extracted to one shared module that the existing generation prompts import.** (Fulfils R3.) `WRITING_QUALITY_RULES` is byte-identical in `text-prompts.ts` and `audio-prompts.ts` today — in sync by luck, not by construction. The extraction touches live prompt text, which is why it is called out rather than done silently.

KTD6. **The detector and humanizer are separate modules with a one-way dependency.** `detect.ts` never imports `humanize.ts`. This keeps the detector usable as a pure measurement instrument by U7, U6, and ENG-143's slop lens without dragging rewrite machinery into a read-only path.

KTD7. **U6 ships detect-only first.** The epic allows an optional rewrite at the publish backstop. Splitting it lets the backstop land with the measure-first units as a second measurement instrument — continuous online visibility while the offline baseline is a point-in-time snapshot — without changing published text. The rewrite arm, if ever wanted, comes after the seams are wired.

KTD8. **Residual score storage is a new column on `content_outputs`, hand-run.** `confidence_score` exists but is the confidence-scorer's, a different concept — do not overload it. Shaped for ENG-143 per the boundary recorded on ENG-134.

KTD9. **The humanizer follows the shipped script-refiner precedent** (`docs/plans/2026-03-02-feat-video-script-humanization-plan.md`, completed): graceful degradation to the original on any failure, a **total** budget rather than per-item tolerance, an env kill switch, and curated examples in the prompt as the primary steering tool.

KTD10. **Fact safety is strict on meaning and tolerant of formatting.** (session-settled: user-directed — chosen over strict string equality, and over flag-don't-block: equality rejects legitimate reformatting and reduces the humanizer to a no-op, while flagging without blocking makes R8 unenforceable on a platform that publishes to clients.) Numeric values, dates, proper nouns, quoted spans and the `Sources:` block must survive; a re-rendering that preserves the value does not.

KTD11. **The stop threshold is pre-registered at 10% of hard tells, with one pre-registered override.** (session-settled: user-directed — chosen over judging the number when it arrives: a measurement with no decision rule agreed in advance gets rationalised after the fact, which is how the last three quality efforts each continued past the point where their own evidence was thin.)

The rule, both halves written before any data exists:

1. **Below a 10% hard-tell rate, the wiring units (U3/U4/U5) are not built.** The detector, storage and publish visibility still ship — they are worth having regardless, and they are what make the number re-checkable later.
2. **Unless the hand-read (KTD15) finds subtle slop dominant.** If the automated number reads low but reading the sample shows faux-insight, robotic rhythm and promotional tone throughout, the rules layer measured the wrong thing and the stop does not apply.

The override is the honest part, and it is also the loophole — so it is bounded: it fires only on the hand-read recorded in U7's report, written before the automated number is known, not on an argument assembled afterwards.

KTD12. **The publish backstop uses the rule layer only — no judge call.** (session-settled: user-directed — chosen over the full detector at publish: `assertPublishAllowed` currently makes no model calls, and adding one puts a model round-trip inside a button an operator is watching.) Same reasoning as KTD3 applied to the online path: the cheap layer catches the mechanical tells, and the subtle ones are caught at generation time where latency is not user-visible.

KTD13. **The judge is a strong model, and the rule layer decides whether it runs at all.** (session-settled: user-directed 2026-08-03 — chosen over starting at Haiku 4.5 with an escalation trigger: ENG-171 spent three weeks establishing that a cheap judge could not be instructed into adequacy, and every instruction variant that lowered false flags raised misses. Taking that evidence at face value skips a cycle we already know the outcome of.)

The cost shape is **not** ENG-171's, and the plan must not pretend otherwise. Its claim check runs **once per publish** at ~$0.036. This judge runs on **every generation**, and again on each pass of U2's rewrite loop — so a naive port multiplies a per-publish cost into a per-attempt one across 1,659 outputs. Two consequences, both binding:

- **The rule layer runs first and gates the judge.** A piece with hard tells is already flagged; a piece the rules find clean on every dimension does not need a second opinion at the start. The judge is for the inconclusive middle. U7's baseline supplies the data for where that band sits.
- **Judge calls per piece are bounded and logged from U1 onward** — before any seam is wired, because U2's rewrite loop is where the multiplier lives. U2's attempt cap is the other half of that bound.

KTD14. **The humanizer receives the workspace's applied learning rules alongside the House Lens.** (session-settled: user-directed 2026-08-03 — chosen over House-Lens-only: ENG-39 shipped 2026-07-29 and injects operator-approved rules into the writer's prompt, so a rule encoding a client's cadence would otherwise be stripped by a humanizer that runs after the writer and never saw it.) Load through `formatAppliedRulesForPrompt` (defined in `src/lib/learning/rule-actions.ts`; `src/lib/agent/workspace-context.ts` is its existing caller) so there is one renderer, not a second copy that drifts. Where a learned rule and a generic slop rule conflict, the learned rule wins — same precedence as R7's brand-declared style.

KTD15. **A hand-read of the baseline sample sits beside the automated number, and can override the stop.** (session-settled: user-directed 2026-08-03 — chosen over trusting the rules-only number alone: it counts mechanical tells, so a piece whose problem is faux-insight and robotic rhythm reads as clean, and the epic could stop on a measurement of the wrong thing.) See KTD11 for how the two interact.

### High-Level Technical Design

The four generation seams, the two measurement points, and the per-unit claim-check re-run:

```mermaid
flowchart TB
  subgraph M["Measure and build — changes nothing readers see"]
    U7[U7 · baseline + eval harness<br/>rules-only over stored outputs]
    U1[U1 · detector<br/>rule scanner, then judge<br/>only when rules are inconclusive]
    U2[U2 · humanizer<br/>rewrite + recheck loop]
    U8[U8 · residual-score storage]
    U6[U6 · publish backstop<br/>rules-only, log-only]
    U7 --> U1
    U1 --> U2
    U1 --> U6
    U1 --> U8
    U8 --> U6
  end

  subgraph W["Wire the seams — changes published text"]
    U3[U3 · runs pipeline<br/>extends the existing post-parse transform]
    U4[U4 · Story Studio / agent video / avatar]
    U5[U5 · reels VO + podcast]
  end

  U2 --> U3
  U2 --> U4
  U2 --> U5
  U8 --> U3

  U3 --> OUT[(content_outputs<br/>+ residual score)]
  U4 --> OUT
  U5 --> OUT
  OUT --> PUB[publish surfaces<br/>checkClaims grades this body<br/>6% false flags / 100% detection]
  U6 -.detect-only.-> PUB
  U3 -.re-run corpus harness.-> CHK{{"ENG-171 numbers hold?"}}
  U4 -.-> CHK
  U5 -.-> CHK
```

The split is an ordering and a scope boundary, not a gate: every unit in the measure group is verifiable without a reader seeing a different word, and each wiring unit carries its own claim-check re-run (KTD1, R13).

### Sequencing

U7 first, then U1, then U2 and U8 in either order, then U6 (which needs U8's storage to record into), then the wiring units U3 / U4 / U5. U7 and U1 are the critical path — U2, U6 and U8's score shape all consume the detector's report.

Nothing is externally blocked. ENG-171 closed on 2026-08-02 and its `blocks` relations on ENG-129/130/131 are stale; clear them on the board.

The measure-first ordering is not administrative. There is still no measured slop rate, and the 10% stop threshold (KTD11) decides whether the wiring units are built at all — so U7 has to land before anyone starts them, or the threshold is a number nobody consults.

Each wiring unit carries the claim-check re-run from KTD1. Run it per unit rather than once at the end: three seams changing generated text, measured together, give one number and no way to attribute a regression to a seam.

### Open Questions

OQ1. **How deep does the carousel rewrite go?** Every slide field individually (best quality, ~11–17 model calls per carousel across 952 rows), or caption and slide headlines only (cheaper, leaves body-text slop). **Deferred to U7's baseline**, which breaks slop rate out by format — if carousel slop is low, the question answers itself. Deferred, not blocking: U7 lands first by construction, so the per-format data arrives before U3 starts.

### Assumptions

- The 673 structured-text and 952 carousel rows are representative enough for a baseline. If U7 finds format skew (e.g. one workspace dominates), stratify the sample before setting the bar.
- The judge's per-piece cost stays inside the budget KTD13 sets. U7's rules-only baseline does not depend on this; U1 and U2 do.

---

## Implementation Units

### U1. Slop detector — rule scanner, then a judge for what rules cannot reach

**Linear:** ENG-127 · **Depends on:** U7 (shares the extracted rule list)

**Goal.** One module that scores text for slop and returns a structured report. Pure measurement — no rewriting, no side effects.

**Requirements:** R1, R2, R3, R14.

**Files:**
- `src/lib/ai/slop/rules.ts` (modify) — U7 created it with the machine-readable list; this unit adds the prompt-rendered block
- `src/lib/ai/slop/detect.ts` (create) — scanner + judge
- `src/lib/ai/text-prompts.ts` (modify) — import the shared block instead of its local copy
- `src/lib/ai/audio-prompts.ts` (modify) — same
- `src/lib/ai/slop/__tests__/detect.test.ts` (create)
- `src/lib/ai/slop/__tests__/rules.test.ts` (create)

**Approach.** Two layers behind one entry point. The rule scanner models on `runAdvisoryCheck()` + `collectScannableText()` in `src/lib/compliance/check.ts` — word-boundary regex, structured flags with spans. The judge models on `judgeGrounded()` in `src/lib/ai/grounded-judge.ts`: nonce-wrap the untrusted text with `wrapUserContent`/`sanitizeForPrompt`, bounded verdict, fail-closed, and the `isDegenerateBatch` outage canary. Temperature 0 and `maxRetries: 1`, matching `classifyArticleTopics()`.

**U7 already derived the rule list; this unit does not extend it.** Adding a rule here would change the ruler between the before and after measurement (KTD3). For reference, the derivation U7 performs is: `~/.claude/skills/humanizer/SKILL.md` (blader/humanizer v2.1.1) carries **24 numbered patterns** in five categories, each with before/after examples — it is the Wikipedia "Signs of AI writing" guide already worked into rules. The epic's checklist is a condensation of it and omits at least seven: elegant variation, false ranges, inline-header vertical lists, collaborative-communication artifacts, knowledge-cutoff disclaimers, sycophantic tone, and excessive hedging. Build `rules.ts` from the skill and treat the epic's list as a summary, not the source.

The skill's **"Personality and soul"** section is the counterweight to R7: it names "clean but soulless" as its own failure — text with every tell removed and no voice left. A detector that only counts tells will score that text as clean. Carry it as a judge dimension, not a rule.

(`petergyang/no-ai-slop` is not installed — URL only. U7 fetches it before freezing the list, or records that the list derives from the humanizer skill alone. Either way it is settled before this unit starts.)

**The live-prompt extraction belongs to this unit, not U7.** U7 creates `rules.ts` holding only the machine-readable list, which touches nothing that ships. This unit adds the prompt-rendered block to the same module and switches `text-prompts.ts` and `audio-prompts.ts` to import it — that edit changes text every generation prompt embeds, so it is deliberately separated from the measurement unit whose virtue is a zero-blast-radius day of work. The rendered block must stay byte-identical to today's `WRITING_QUALITY_RULES` string, or the refactor silently changes model behavior platform-wide.

Returns `{ hardTells: {category, span}[], judgeScore, flaggedCategories, passed }`.

**Patterns to follow:** `src/lib/compliance/check.ts` (scanner), `src/lib/ai/grounded-judge.ts` (judge shape, fail-closed posture, outage canary), `src/lib/ai/article-classifier.ts` (temp 0, `maxRetries: 1` call discipline).

**Test scenarios:**
- Seeded sloppy fixture containing each banned word → every one flagged, with correct span offsets.
- Clean human-written fixture → zero hard-tells, judge score above threshold.
- Text with three em dashes in one paragraph → em-dash-overuse flag; text with one → no flag.
- "It's not just X, it's Y" → negative-parallelism flag.
- Title-case heading and emoji-in-heading fixtures → formatting flags.
- Judge model outage (mocked throw) → returns fail-closed report, does not throw into the caller.
- Judge returns malformed JSON → parsed defensively, does not throw.
- The rendered prompt block from `rules.ts` is byte-identical to the pre-extraction `WRITING_QUALITY_RULES` string, **compared against the original captured from git at the base commit — never against a copy stored alongside the test**, which would pass whatever happened to the list. This guard is the sole evidence that U1's prompt-module refactor changed no published text, so a vacuous version of it invalidates that claim.
- Both `text-prompts.ts` and `audio-prompts.ts` resolve to the same rule object — a module-graph assertion that the duplicate is gone.

**Verification.** Detector scores a known-sloppy and a known-clean fixture correctly; both prompt files import from one source; no behavioral change to any generation prompt.

---

### U2. Humanizer rewrite pass + recheck loop

**Linear:** ENG-128 · **Depends on:** U1

**Goal.** A module that takes flagged text and returns a de-slopped version, voice-safe and fact-safe. Built but not wired — nothing calls it until U3/U4/U5.

**Requirements:** R6, R7, R8, R9, R14.

**Files:**
- `src/lib/ai/slop/humanize.ts` (create)
- `src/lib/ai/slop/__tests__/humanize.test.ts` (create)

**Approach.** `deslop(text, { lens, brandKit, format })`. Loop: detect → if flagged, rewrite via `callOpenRouter` → re-detect → repeat to a bounded attempt cap → return the best-scoring attempt. Mirror the stateless rewrite in `src/app/api/content-feed/[id]/rewrite-selection/route.ts`.

The text being rewritten is untrusted and must be nonce-wrapped with `wrapUserContent`/`sanitizeForPrompt` exactly as U1's judge wraps it. The rewriter takes the same input as the judge — an article body that, since ENG-176, can originate from an operator-pasted open-web URL — so the injection defense applies identically. Specifying it for the read path and omitting it here would be an inconsistency, not a scoping decision.

Voice safety (R7) is prompt-level: inject the client's lens and brand kit, and state that brand-declared style overrides the ban list. **Also inject the workspace's applied learning rules** (KTD14) through `formatAppliedRulesForPrompt` — ENG-39 feeds those same rules to the writer, and a humanizer that never sees them will strip the cadence they encode. One renderer, not a second copy.

Fact safety (R8) is structural, not prompt-level trust — compare the claim-bearing content before and after and reject a rewrite that changed it. **Strict on meaning, tolerant of formatting** (KTD10): numeric *values*, dates, proper nouns, quoted spans and the `Sources:` block must survive, but a re-rendering that preserves the value is allowed — "10 per cent" → "10%", "1,000" → "1000", a currency symbol moving. Compare normalized forms, not raw strings. A strict string-equality check would reject most legitimate rewrites and quietly reduce the humanizer to a no-op; a check that only flags without blocking would make R8 unenforceable. This is the line between those two failures.

Per KTD9, budget is enforced on the total, not per sentence, and every failure path returns the original text.

**This unit owns the kill switch.** A single env flag gates `deslop` itself, so every wiring seam inherits one off-switch rather than each wiring unit adding its own. When it is off, `deslop` returns the input unchanged before any model call — which is what makes the per-seam "kill switch off restores prior behavior exactly" tests in U3/U4/U5 meaningful rather than four separate flags to reason about.

Returns `{ text, attempts, residualScore, flaggedCategories }`.

**Execution note.** Write the fact-preservation test first. It is the constraint most likely to be quietly violated by a prompt change, and the one with the worst consequence.

**Patterns to follow:** `src/app/api/content-feed/[id]/rewrite-selection/route.ts`, and the graceful-degradation contract from `docs/plans/2026-03-02-feat-video-script-humanization-plan.md`.

**Test scenarios:**
- Sloppy fixture → output passes U1, or strictly improves the score.
- Fixture containing numbers, a date, a quoted span and a `Sources:` footnote → all preserved in the output.
- A rewrite that alters a number's *value* (mocked model response) → rejected; the original is returned.
- A rewrite that reformats without changing value — "10 per cent" → "10%", "1,000" → "1000" → **accepted**. This is the test that stops the guard being so strict the feature does nothing.
- A rewrite that drops a proper noun or a quoted span → rejected.
- Brand kit declaring em-dash style → em dashes survive the rewrite.
- An applied learning rule encoding a client's cadence → that cadence survives the rewrite, even where a generic slop rule would strip it (KTD14).
- Model outage → original text returned, residual score recorded, no throw.
- Attempt cap reached without passing → best-scoring attempt returned, `attempts` reports the cap.
- Text already clean → returns unchanged with zero attempts (no wasted model call).

**Verification.** Sloppy fixtures improve; claims and citations are provably preserved; no path throws.

---

### U6. Publish-time backstop — detect-only

**Linear:** ENG-132 · **Depends on:** U1, U8

**Goal.** Score the body that is actually shipping, log-only, so residual slop is visible online rather than only in a point-in-time baseline.

**Requirements:** R12, R14.

**Files:**
- `src/lib/compliance/publish-guard.ts` (modify)
- `__tests__/lib/compliance/publish-guard-slop.test.ts` (create)

**Approach.** Run U1's **rule layer only — no judge call** (KTD12) over the shipping caption/body assembled by `applyCaptionSources()` (`src/lib/content/publish-sources.ts`) inside `assertPublishAllowed`, record the score via U8, and return. `assertPublishAllowed` makes no model calls today; adding one would put a model round-trip inside a button an operator is watching. The subtle tells are caught at generation time, where latency is not user-visible.

Never block, never throw. This is the one advisory step in a fail-closed function, so it goes **last** — after every refusal check and after the return-shaping — and is wrapped so a detector fault cannot refuse a publish. Placement is load-bearing: ENG-185 moved a caption check one block earlier and changed which error the operator saw.

Per the boundary recorded on ENG-132 and ENG-143: this owns the publish-time slop signal; ENG-143's four-lens verdict reads it rather than running a second scan at the same seam.

**Patterns to follow:** the existing advisory caption pre-screen in the same function (`runAdvisoryCheck`), which is the nearest precedent for non-blocking work inside a fail-closed gate.

**Test scenarios:**
- Sloppy caption at publish → score recorded, publish proceeds.
- Detector throws (mocked) → publish still proceeds; the fault is logged.
- Non-regulated publish → scoring still runs (this is not a compliance feature and must not inherit the regulated-only gate).
- A regulated publish that would be refused for a compliance reason → refused for that reason; the slop score does not mask or alter it.
- No model call is made from this path (assert the judge is never invoked) — the guard for KTD12.

**Verification.** Every publish records a slop score; no publish outcome changes because of it.

---

### U7. Baseline + eval harness

**Linear:** ENG-133 · **Depends on:** none — **this is the first unit built**

**Goal.** Answer the question that gates the epic: how sloppy is what we ship today, by format? Produce the number before any machinery exists to change it.

**Requirements:** R4, R5, R14.

**Files:**
- `src/lib/ai/slop/rules.ts` (create) — the **complete** machine-readable rule set derived from the humanizer skill's 24 patterns (KTD3). U1 later adds the prompt-rendered block and rewires the live prompts; it does not add rules.
- `scripts/slop-baseline.ts` (create)
- `src/lib/ai/slop/__tests__/baseline.test.ts` (create)
- `docs/solutions/code-quality/slop-baseline-2026-08.md` (create — the recorded result: per-format rates, frozen sample IDs, and the blind hand-read tally)

**Approach.** A script that samples stored `content_outputs`, extracts the reader-facing text per format, scores it with the rule layer only (KTD3), and writes a report: slop rate and per-category flag counts, broken out by format.

Sampling covers both dominant cohorts (KTD4): structured text via `resolveArticleBody()` from `src/lib/content/article-body.ts`, and carousel copy — slide fields plus the caption — from `carousel_copy`. Skip the `CAROUSEL_FORMAT` / `INFOGRAPHIC_FORMAT` sentinels, which `resolveArticleBody` already refuses.

**Freeze the sample.** Write the sampled output IDs to the report. The "after" re-score must run against the same rows, or the before/after comparison measures drift in the news cycle rather than the effect of the change. This is the ENG-171 corpus-freeze lesson applied one epic earlier.

**This unit owns the after-run too (R5) — and the after-run applies `deslop`.** The first draft said the re-score mode "reads a prior report's frozen ID list and produces the comparable after number". **That could never move.** `content_outputs` rows are historical, insert-once artifacts; wiring the humanizer into U3/U4/U5 changes only future generations, so re-reading the same rows returns the same number forever. It was the ENG-135 failure this unit exists to prevent, reproduced inside the fix for it.

The re-score mode **pipes each frozen row's stored body through `deslop` and scores the output**. Same rows, same frozen rule list, humanizer as the only variable — which is what makes the pair a measurement of this epic's effect rather than of the news cycle.

**State plainly what that number is and is not.** It measures the humanizer in isolation, offline. It does **not** prove the seams call it — that is what U3/U4/U5's unit tests are for. An epic reporting only the offline delta has shown its rewriter works and not that anything reaches it.

**The hand-read is part of this unit, not a follow-up (KTD15).** Read ~20 pieces from the frozen sample by eye and record, per piece, whether its problem is mechanical (what the rules catch) or subtle (faux-insight, robotic rhythm, promotional tone, voiceless competence). Write that tally into the report **before** computing the automated number, so the override in KTD11 rests on a reading taken blind rather than an argument assembled once the number disappoints.

The humanizer skill's "clean but soulless" section is the right lens for the subtle column — text with every tell removed and no voice left scores clean on rules and is still the failure this epic exists to fix.

**Execution note.** Deliver the measurement before the module polish. The point of this unit is a number on a page this week, with a hand-read beside it.

**Test scenarios:**
- Sampler over a fixture set of structured-text rows → correct bodies extracted, sentinels skipped.
- Sampler over carousel rows → slide fields and caption both extracted.
- A row whose `content` is a bare format sentinel → excluded, not scored as prose.
- Report is deterministic for a fixed sample and fixed rules (same input → same numbers).
- Frozen sample IDs are written to the report and re-readable for the after-run.
- Re-score mode over a prior report's frozen ID list transforms each row's body through `deslop` and scores the OUTPUT — asserting the transform ran on every row, so a re-score that silently scored the stored text would fail.
- Re-score with the kill switch off → returns the baseline numbers unchanged, proving the delta comes from the humanizer and not from sampling.
- A row in the frozen list that no longer exists → reported as missing, not silently dropped from the denominator (which would flatter the after-number).
- Empty sample → reports zero rather than dividing by zero.

**Verification.** A written baseline report exists with per-format slop rates, a frozen sample ID list, and the blind hand-read tally, produced without any model call — and the re-score mode reproduces that same sample on demand.

---

### U8. Residual-score storage

**Linear:** ENG-134 · **Depends on:** U1

**Goal.** One place a slop score lives per output, shaped so the four-lens reviewer can extend it.

**Requirements:** R11, R14.

**Files:**
- `supabase/migrations/20260727_add_content_outputs_slop_report.sql` (create — hand-run)
- `src/lib/ai/slop/persist.ts` (create)
- `src/types/database.ts` (modify)
- `src/lib/ai/slop/__tests__/persist.test.ts` (create)

**Approach.** A `slop_report` jsonb column on `content_outputs` holding `{ residualScore, flaggedCategories, attempts, passed, scoredAt }`. Not an overload of `confidence_score`, which belongs to the confidence-scorer (KTD8).

Per the boundary comment on ENG-134: design the shape so ENG-143's per-lens critique writes into the same record rather than creating a parallel column — one migration, one place to query.

Migrations in this repo are hand-run and must be documented in the unit's PR description, not auto-applied.

**Test scenarios:**
- Writing a report to a row round-trips every field.
- Writing twice replaces rather than appends (last score wins; this is a current-state field, not a log).
- A row with no report reads as null, not as zero — an unscored piece is not a clean piece.
- Type definitions match the migration's column shape.

**Verification.** Migration SQL applies cleanly on a probe; a scored output carries a readable report; the column is documented for ENG-143 to extend.

---

### U3. Wire de-slop into the runs pipeline

**Linear:** ENG-129 · **Depends on:** U2, U8 · **carries the claim-check re-run (R13)**

**Goal.** The single seam that covers the bulk of reader-facing text.

**Requirements:** R6, R10, R11, R13.

**Files:**
- `src/lib/automation/pipeline.ts` (modify)
- `__tests__/lib/automation/pipeline-deslop.test.ts` (create)

**Approach.** `generateContentForRun` (`src/lib/automation/pipeline.ts:397`) has **two** `parseAIResponse` sites inside it, not one: the carousel branch (~line 588) and the text branch (~line 868). The infographic branch has no parse — it queues. The epic's "a hook right after `parseAIResponse`" therefore lands twice, and treating it as one insertion point would silently skip carousels, which are the larger cohort.

**Extend the transform block that already exists; do not introduce one.** Since PR #479 the text branch already runs a post-parse text transform in exactly the shape this unit needs:

```
parseAIResponse → stripInlineImagePlaceholders → bake the Sources footnote → insert
```

It resolves through `resolveArticleBody()`, transforms, and writes back with `replaceArticleBody()`. The humanizer slots into the same window, after the strip.

Two constraints that block carries, both learned the hard way and neither obvious from the epic:

1. **The transform runs before the `Sources:` footnote is baked in**, deliberately — its trailing-trim would otherwise clip the appended block. Keep the humanizer inside that same window. A useful consequence: at this seam the footnote **is not present yet**, so R8's "preserve the footnote" is free here. It still binds at U6, where the body is fully assembled.
2. **In-body images are added downstream** by `generateBodyImages` as `![](url)`. Do not let a rewrite eat image markdown that a later step depends on.

**Gate on `isArticleTextFormat`, not on `isTextFormat`.** `src/lib/automation/article-text-format.ts` exists because the placeholder strip damaged non-article text: `modality:"text"` is what the agent is told to use for video scripts, shot lists, sonnets and captions as well as articles, and the strip deleted the bracketed cues a script needs (`[VISUAL: drone shot of the stadium]`). The humanizer carries the identical hazard — de-slopping a shot list is wrong in the same way — so reuse the predicate rather than inventing a second gate that will drift from it. Note what it is: a keyword veto over the operator's own wording, fallible by construction, which is why the pipeline logs its verdict.

**Carousel depth is an open question, deliberately unanswered here (OQ1).** De-slopping each slide field and the caption individually is the best-quality option — the slides are separate published surfaces and a joined rewrite would blur their boundaries — but it costs roughly 11–17 `deslop` loops per carousel against 952 carousel rows. U7's baseline breaks slop rate out by format, so it answers whether that spend is warranted before it is committed. Do not settle this at implementation time by picking whichever is easier.

Record the residual score via U8 on the same write.

**Test scenarios:**
- Text-branch run classified `isArticleTextFormat` → body de-slopped before insert, residual score written.
- A `modality:"text"` request that is NOT an article (shot list, sonnet, caption) → **untouched**. The placeholder-strip precedent is the reason this test exists.
- Body containing `![](url)` in-body image markdown → markdown intact after the pass.
- Carousel-branch run → each slide headline/body and the caption de-slopped; slide structure and count unchanged.
- Infographic run → untouched (no prose to de-slop; the sentinel must survive).
- Humanizer outage during a run → original content still persisted, run still completes, residual score recorded.
- A run whose content carries a `Sources:` footnote → footnote intact after the pass.
- A regulated workspace's content carrying a `__compliance_disclaimer` block → block and disclaimer text byte-identical after the pass. The Risks section names this hazard; this is the test that keeps it named. Extend to the graphic-caption disclaimer once ENG-185 lands.
- Kill switch off → pipeline behaves exactly as before the change (byte-identical output for a fixed input).

**Verification.** Both branches pass through the humanizer; sentinels and slide structure survive; a disabled kill switch restores pre-change behavior exactly.

---

### U4. Wire de-slop into Story Studio, agent video, avatar scripts

**Linear:** ENG-130 · **Depends on:** U2, U8 · **carries the claim-check re-run (R13)**

**Goal.** Cover the video-side spoken text, which bypasses `generateContentForRun` entirely.

**Requirements:** R6, R10, R13.

**Files:**
- `src/app/api/story-studio/episodes/[id]/script/route.ts` (modify)
- `src/app/api/story-studio/episodes/[id]/storyboard/route.ts` (modify)
- `src/lib/agent/video/build-storyboard.ts` (modify)
- `src/app/api/video-generation/heygen/script/route.ts` (modify)
- `__tests__/lib/ai/slop/video-seams.test.ts` (create)

**Approach.** Each of these calls `callOpenRouter` in its own route. Apply the pass to the **viewer-facing spoken text only** — scene script, narration — never the structural JSON scaffolding (scene order, timing, shot metadata). A rewrite that touches scene ordering or duration fields breaks the renderer.

**Test scenarios:**
- Scene script → narration de-slopped; scene order, timing and shot metadata byte-identical.
- Storyboard response → only narration fields change.
- Avatar script → spoken text de-slopped.
- Malformed structural JSON from the model → pass is skipped, original behavior preserved.
- Kill switch off → each route behaves exactly as before.

**Verification.** Spoken text improves; no structural field changes; renderer still consumes the output.

---

### U5. Wire de-slop into reels / paper-explainer VO and podcast script

**Linear:** ENG-131 · **Depends on:** U2, U8 · **carries the claim-check re-run (R13)**

**Goal.** Cover spoken VO before it is synthesized to audio.

**Requirements:** R6, R10, R13.

**Files:**
- `src/lib/ai/reel/write-explainer-script.ts` (modify)
- `src/app/api/podcasts/generate/route.ts` (modify)
- `__tests__/lib/ai/slop/audio-seams.test.ts` (create)

**Approach.** Run the pass **before** TTS. A rewrite can grow the text, so length caps must be re-enforced after the rewrite, not before: re-apply `maxScriptChars(format)` from `src/lib/ai/reel/reel-models.ts` to the rewritten script. This is KTD9's total-budget rule in its sharpest form — a VO that runs long does not fail loudly, it produces a clip whose audio outlasts its visuals.

**Test scenarios:**
- Explainer script → de-slopped and still within `maxScriptChars`.
- A rewrite that grows past the cap → re-clamped, and the clamp cuts prose rather than truncating mid-word.
- Podcast script → de-slopped; speaker turns and structure preserved.
- Kill switch off → both paths behave exactly as before.

**Verification.** Spoken text improves and still fits its budget after rewriting.

---

## Verification Contract

| Gate | Command | Bar |
|---|---|---|
| Unit tests | `npx vitest run <path>` | New tests green |
| Full suite | `npx vitest run` | No NEW failures against the pinned baseline below |
| Types | `npx tsc --noEmit` | No NEW errors against the pinned baseline below |
| Static guard | `npm run lint:rpc-guard` | Same one pre-existing site as the base commit — no new ones |
| Build | Vercel preview | Green |
| Claim-check regression (wiring units only) | `npx tsx scripts/corpus-parity-harness.ts --corpus --humanize --trials=3 --judge-configs=shipped` | Humanized false-flag rate over the 17 clean items exceeds the same-run un-humanized rate by no more than 6 points. Detection not re-measured (KTD1). |

**Baseline pinned at `main` = `661633cd`, measured 2026-08-03.** `main` is red; these are the numbers to diff against, not zero:

| Gate | Baseline on `main` |
|---|---|
| vitest | **4,419 passing · 6 failing across 3 files** · 8 skipped |
| tsc | **8 errors across 3 files** — `research-topic.test.ts`, `access-token.test.ts`, `integration/agent-workflow-production.test.ts` |
| rpc-guard | **1 site** — `src/app/api/help/chat/route.ts:41` |

Re-measure the baseline at the actual base commit before starting; it has moved twice in a week.

**Do not let this epic's tests join the noise.** ENG-222 found 13 red assertions on `main` — 4 real, 8 stale, 1 a false positive in the guard itself — and concluded that a majority of stale reds trains everyone to read the whole set as noise, letting real failures ride in on that reputation. One real user-facing bug sat red for seven days looking cosmetic. A new red from this epic must be fixed or reverted in the same session, never carried.

**CI does cover a new `src/` module.** `unit.yml` and `static-guards.yml` both filter on `src/**`, and vitest's include glob is `src/**/*.{test,spec}.{ts,tsx}`, so `src/lib/ai/slop/**` tests run on every PR. Only `integration.yml` omits `src/**` — it runs the real-Postgres suite, which this epic does not extend. (An earlier draft of this plan asserted the opposite; verified false against the workflow files at `661633cd`.)

**GitHub Actions billing** separately produces 2-second empty runs that are not a signal. Verify against local vitest, tsc, and Vercel.

**Epic-level measurement gate.** The epic is not proven by tests. It is proven by three numbers: U7's baseline against the pre-registered **10% stop threshold** (KTD11); the after-run, which applies `deslop` to the same frozen bodies and must move (KTD3, R5); and the humanized-corpus false-flag band (KTD1, R13) if the seams are wired. A green suite with no movement in the first two means the epic did not do its job — and a measurement that *cannot* move is worse than none, because it reads as proof. Both of this plan's original measurements had that defect.

---

## Definition of Done

**Global**
- U7's baseline report exists in `docs/solutions/` with per-format slop rates and a frozen sample ID list.
- **The baseline number was checked against the 10% stop threshold and the outcome recorded** — either "above the line, the wiring units proceed" or "below the line, the epic closes with the detector and visibility shipped". Recording the comparison is what stops the threshold being quietly forgotten once a number exists.
- **The after-run applied `deslop` to the same frozen bodies** and the before/after pair is in the report, with the kill-switch-off control showing the baseline reproduces. An epic that wires the seams without this has not met its own success criteria, however green the tests are.
- The banned-word list has exactly one definition; both generation prompt files import it; the rendered prompt text is unchanged.
- The measure-first units (U7, U1, U2, U8, U6) landed without changing any published character (R14).
- Fact/citation preservation and voice preservation each have a passing regression test.
- Every wired seam has a kill-switch-off test proving pre-change behavior is restored exactly.
- **Every wired seam ran the humanized-corpus measurement** (R13, KTD1) and stayed inside the 6-point band against its same-run un-humanized control.
- Abandoned experimental code from approaches that did not pan out is removed, not left in the diff.

**Per unit**
- U1: detector scores fixtures correctly, fails closed on outage, never throws, and the judge is not invoked on a piece the rules already settle (KTD13).
- U2: rewrite improves fixtures, preserves claims and citations, degrades gracefully.
- U6: every publish records a score; no publish outcome changes.
- U7: a number on a page, produced with no model calls, sample AND rule list frozen, re-score mode proven to transform before scoring, blind hand-read tally recorded beside it.
- U8: migration applies on a probe; shape documented for ENG-143.
- U3/U4/U5: seam covered, structural fields untouched, kill switch restores prior behavior.

---

## Risks & Dependencies

**Regressing a freshly calibrated publish gate, invisibly.** ENG-171 just moved the claim check to 6% false flags / 100% detection using an Opus 5 judge at ~$0.036 per publish. A humanizer rewrites hedging and specificity, which is what that judge keys on. If wiring pushes false flags back up, the gate fails closed and every wrongly-refused piece looks like a correctly-refused one — there is no error, no alert, and the operator's own override (ENG-171 U7) will absorb the first few before anyone counts them. The mitigation is R13's per-unit humanized-corpus measurement. Two residual risks: someone runs it once at the end and cannot attribute movement to a seam; and detection is no longer measurable at all on humanized text, so a humanizer that quietly repairs or paraphrases a genuine misattribution would not be caught by this instrument.

**Two output-quality systems that can contradict each other.** ENG-39's learning loop shipped 2026-07-29 and injects operator-approved rules into the writer's prompt (`formatAppliedRulesForPrompt`, `src/lib/learning/rule-actions.ts`). That is a pre-generation quality system; this epic is a post-generation one. A learned rule that encodes a client's cadence and a humanizer that strips that cadence as a tell will fight, and the humanizer wins because it runs last. R7's "brand voice wins" is the stated principle but the learned rules are a *second* source of brand truth the plan never accounted for. **Decided (KTD14): learned rules feed the rewrite prompt alongside the House Lens**, through the same renderer the writer uses. The residual risk is narrower — two prompts now carry the same rules, so a change to the renderer moves both.

**The rule extraction touches live prompts.** Every generation prompt in the repo embeds `WRITING_QUALITY_RULES`. A refactor that changes that string by one character changes model behavior across the whole platform, silently. The byte-identity test in U1 is the guard; treat a failure there as a blocker, not a snapshot to update.

**A humanizer is an unbounded rewrite of text a compliance gate later grades.** Beyond the ENG-171 interaction, a regulated workspace's disclaimer text lives in the body the humanizer would rewrite. The wiring units must confirm the pass does not touch a `__compliance_disclaimer` block or the disclaimer text inside a graphic caption — ENG-185 merged 2026-07-26 and took three further review rounds, so re-read `publish-guard.ts` before assuming its shape. Flagged here rather than discovered.

**Judge cost at volume — the risk KTD13 creates.** Choosing a strong judge takes ENG-171's evidence at face value but inherits none of its cost shape. ENG-171's claim check runs **once per publish**; this judge runs on **every generation** and again per pass of U2's rewrite loop. On 214 outputs in the last 30 days that is tolerable; the shape is what to watch, because a rewrite loop averaging three attempts triples it silently. KTD13's two bounds — rules-gate the judge, cap and log the calls — are what keep this measurable rather than discovered on a bill. Log per-piece cost from **U1 onward**, not from the first wired seam: U2's loop is where the multiplier lives, and it exists before any seam is wired.

---

## Sources & Research

- Linear epic [ENG-126](https://linear.app/a47-media/issue/ENG-126) and units ENG-127…ENG-134 — the product contract.
- **`~/.claude/skills/humanizer/SKILL.md`** (blader/humanizer v2.1.1) — **installed on this machine**, 24 patterns with before/after examples plus the "clean but soulless" failure mode. The authoritative source for U1's rule list. Upstream: https://github.com/blader/humanizer/blob/main/SKILL.md
- Wikipedia, [Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) — the guide the humanizer skill is derived from. Consult for a pattern the skill summarises too tightly; not a separate implementation input.
- https://github.com/petergyang/no-ai-slop/blob/main/SKILL.md — **not installed locally.** The epic cites it as a detection source; fetch it during U7, before the rule list is frozen, or record that the list derives from the humanizer skill alone.
- `docs/plans/2026-03-02-feat-video-script-humanization-plan.md` (completed) — shipped precedent for a refiner pass; source of KTD9's degradation, budget and kill-switch decisions.
- `src/lib/ai/grounded-judge.ts` — judge shape: nonce-wrapping, bounded verdict, fail-closed, `isDegenerateBatch` canary.
- `src/lib/compliance/check.ts` — `runAdvisoryCheck` / `collectScannableText`, the rule-scanner precedent.
- `src/lib/ai/article-classifier.ts` — call discipline (temp 0, `maxRetries: 1`).
- `src/lib/automation/pipeline.ts:397` — `generateContentForRun`; parse sites at ~588 (carousel) and ~868 (text).
- Corpus sizing, measured 2026-07-26: 673 structured-text outputs, 952 carousels, 34 graphics, 214 in the last 30 days, 1,659 total.
- `WRITING_QUALITY_RULES` duplication verified byte-identical (1,249 chars) across `src/lib/ai/text-prompts.ts` and `src/lib/ai/audio-prompts.ts`.
- ENG-171 interaction verified: `checkClaims` appears only at the three publish surfaces, never at generation.
- **PR #489 / ENG-171** (merged 2026-08-02) — the claim-check calibration: 31%→6% false flags, 90%→100% detection, judge moved to Opus 5, `JUDGE_MAX_TOKENS` 200→1500, plus an operator override on adverse verdicts. Harness `scripts/corpus-parity-harness.ts`; frozen corpus `scripts/corpus/corpus.json`; human labels `scripts/corpus/labels/ground-truth.json`; `.corpus-parity/` holds run records.
- **PR #479** — added `stripInlineImagePlaceholders` to `src/lib/content/article-body.ts` and the post-parse transform block in `generateContentForRun`. The precedent U3 extends, and the source of its ordering constraint.
- **`src/lib/automation/article-text-format.ts`** — `isArticleTextRequest` / `isArticleTextFormat`. Built because a blanket text transform damaged scripts and shot lists; U3 reuses it.
- **PR #465 / ENG-39** — workspace learning loop; `src/lib/learning/*` and `formatAppliedRulesForPrompt`. The second output-quality system, see Risks.
- **ENG-222 writeup** (`docs/solutions/`) — why `main` is red and why a majority of stale reds hides the real ones. The reason this plan pins a baseline rather than asserting green.
- Re-verified 2026-08-03 at `main` `661633cd`: `WRITING_QUALITY_RULES` still byte-identical (1,249 chars) across both prompt files; `assertPublishAllowed` still makes no model calls; `agent-tools.ts` no longer calls `callOpenRouter` directly, so the four seams still cover every generation path.
