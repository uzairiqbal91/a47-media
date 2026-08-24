---
status: "PRE-REGISTERED — bounds fixed and committed BEFORE the first judge call."
issue: ENG-270 (the debt ENG-268's tripwire named)
harness: scripts/eng270-claim-check-remeasure.ts
judge-under-test: checkClaims (SHIPPED_CLAIM_CHECK_CONFIG — Opus 5, judgeTrials 1, unclear=block)
---

# Does passing a body through the ENG-270 enforcement loop move the claim check's verdict?

## Why this measurement is owed

`claim-check-parity.test.ts` carries a tripwire from ENG-268 that says, in as many words, that
bumping `CONSTRAINT_ENFORCEMENT_VERSION` **is not the fix** — a change to *when* the loop ships an
edit is a new claim-check exposure and must bring its own re-measurement. ENG-270 moved
`original-kept` 4 → 1 over 30 real articles, so about a tenth more pieces now reach the claim check
having been rewritten. That is the same kind of exposure ENG-268 created, incrementally larger.

The file's own argument states the standard precisely: *"The claim check is a judge over a BODY. Its
calibration can only move if the body it judges moves."* The body now moves more often. So the
question is not whether the comparator is correct (that was ENG-270's measurement) but whether the
**judge decides differently about a body the loop has edited than about the body the writer wrote.**

## Why not the existing parity harness alone

`scripts/enforcement-parity-recheck.ts` GATE A answers "did the loop move anything the claim check
reads?" — using `judgedContentMoved`, **the very comparator ENG-270 narrowed**. Run alone it is now
partly circular: loosening the comparator both admits more edits *and* makes GATE A easier to pass.
The check that is not circular asks the **judge itself**, which is what this does.

Its committed corpus is also the wrong population: 4 identical synthetic pieces with no news-style
quotation — the shape ENG-270 was entirely about.

## Method

**Population.** Every run on the `xyz-2` workspace whose enforcement record reads `original-kept` or
`clean` — 18 of 96 — because for those, and only those, the body persisted on `content_outputs`
**is** the writer's original. All 18 are `content_class = 'factual'` with real post-U3 excerpts, so
all 18 are bodies the claim check would actually judge.

**Reconstruction.** Strip what production appends after the loop (the structural `Sources:` footnote
and inline `![](url)` blocks), then **validate against the record**: the rebuilt body must reproduce
both `violationsBefore` and the per-rule `firedBefore` breakdown the stored record already carries.
A mismatch skips the piece rather than measuring a different string.

**Pairing.** For each reconstructed original `B`, run the shipped `enforceConstraints` to get `E`.
**Only pairs where `changed === true` enter the measurement** — an unchanged body cannot move a
judge, and including it would dilute the rate with guaranteed agreements.

**Judgement.** `checkClaims({ body, sources, contentClass: 'factual' })` with production config
(nothing passed → Opus 5), on `B` and on `E`, with the **same sources**, **k = 3 trials each**.
Three because this repo has a written rule about it: an LLM judge's verdicts are not deterministic
at temperature 0, and a rate with n = 1 is refused, not printed
(`llm-judge-verdicts-are-not-deterministic-measure-rates.md`).

**Judge outages are excluded from rates, never counted as blocks.** `ClaimCheckResult.overridable`
distinguishes a completed adverse verdict from a judge failure; only completed verdicts enter a
rate.

## Pre-registered criteria

**PRIMARY (binding).** For each pair, the pass rate over 3 trials on `B` and on `E`.
- **The calibration has MOVED** if any pair goes from a unanimous pass on the original (3/3) to a
  majority refusal on the enforced body (≥2/3). One such pair is a finding, is reported, and the
  loop's newly-permitted edits must be re-examined — the fix would be in the gate, not in the judge.
- **The calibration has NOT moved** if every pair's enforced-body rate is within one trial of its
  original-body rate, in either direction.

**SECONDARY (reported, not binding).** Aggregate completed-refusal rate over all trials, `B` vs `E`,
with n stated. The reverse direction (enforced bodies passing *more* often) is reported the same way
and is not treated as a success — it would equally mean the body moved.

## What this measurement cannot do, stated in advance

At ~14 usable pairs × 3 trials per arm it can detect a **gross** move in the judge's behaviour. It
cannot resolve a small shift in the 6% false-flag rate ENG-171 established over 218 judgements, and
it is not a re-run of that calibration. Any conclusion drawn from it must say so — the honest claim
available here is "no gross move on the population whose bodies actually changed", not "the
calibration is unchanged".

The population is also one test workspace's lineage, as every prior enforcement measurement has
been.
