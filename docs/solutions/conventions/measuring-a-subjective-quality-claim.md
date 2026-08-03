---
module: process
tags: [measurement, evaluation, human-labels, blind-protocol, eng-126]
problem_type: convention
date: 2026-08-03
---

# Before building for a quality problem, prove the problem reproduces

A feature premised on "our output is bad" needs a label set before it needs a detector. If the
labels do not reproduce on identical text, no detector can be built and no judge can be calibrated,
because there is nothing to calibrate against.

ENG-126 planned eight units around "our generated text reads as AI slop." The premise was never
measured. It was sequenced measurement-first on purpose, the measurement ran, and the epic closed
without a line of production code. The protocol below is what made that possible in an afternoon
instead of after a merge.

## The protocol

**1. Score mechanically first, if you can.** A deterministic scan costs nothing and bounds the
problem. ENG-126's scan over 914 pieces returned p50 = 0 flags, which reframed the question before
any human read anything.

**2. Hand-read a sample blind, and seal the key before you look.** Write the key to a separate file
and do not open it until the marks are in. Pre-register the stop condition in the same commit as the
harness. Both exist because the person reading is the person who wants an answer.

**3. Pair, don't sample twice.** To test whether an input changes the output, generate the *same*
work item under both conditions and shuffle the order per pair. Ten pairs beats twenty unpaired
pieces, and it survives sampling defects that would sink an unpaired comparison.

**4. Dedupe on the story, not the row.** ENG-126's A/B drew the ten most recent runs and got
**six distinct stories**, because a client had re-run one story five times. Half the sample was one
story. The inflated headline (70% unpublishable, really 50%) was not caught until afterwards.

**5. Plant an anchor, and make it the same shape as everything else.** Controls drawn only from
already-good items cannot distinguish a careful agreeing read from a rubber stamp — they look
identical on paper. Plant one item that is unmistakably bad, verify it *is* (ENG-126's scored 60.5
against its source's 21.7), and hold it to the same length as the field. The first attempt came back
at 696 words against a 282-401 field and would have been caught by size rather than by writing,
which tests nothing. Make both checks throw, not warn.

**6. Re-read the same text later, shuffled, with no framing.** This is the step everyone skips and
it is the one that decides whether any of the rest means anything.

## What ENG-126 found at step 6

Five byte-identical drafts marked S or M in one session came back F an hour later. A third reading,
with an anchor to prove it was a genuine pass, gave:

- **6/10 agreement with round 1, kappa 0.20**
- **All four disagreements explained by position.** The order was randomly shuffled, so position
  should predict nothing. Drafts 1-5 scored 0/4 publishable; drafts 6-11 scored 5/6. Every early
  flip got harsher, every late flip got softer.
- A separate session returned uniformly F on 16/16 arms.

Two independent instances of session-level severity drift. The reader is reliable at the extreme
(the anchor was caught, every time) and noise in the middle. The scanner has the same shape: it
cannot separate the worst real piece (58.8) from one written to be terrible (60.5).

## The rule this yields

**A subjective quality gate is buildable only where a second reading of the same text agrees with
the first.** Check that before scoping the work, not after.

[ENG-171](https://linear.app/a47-media/issue/ENG-171) is the contrast that makes the boundary clear.
Its claim-check judge was calibratable over 218 judgements because *"did this article misattribute a
claim to that outlet"* is a checkable fact — a second reader lands in the same place. *"Does this
read as AI"* is not, at the margin our output occupies. The difference is not effort or model
quality. It is whether the label has a referent outside the reader's session.

## Cost

Five experiments, one afternoon, roughly 40 model calls, four reading sessions. Against eight
implementation units carrying a migration, a per-generation model call on every piece of published
text, and a score surfaced to operators that we now know is uncorrelated with quality.

Three of the five designs had a defect found only after results were shown: the pilot scored
production notes as prose, the A/B counted one story five times, and the rewrite test leaked a JSON
envelope into a draft. Each was caught, and each shifted a number. Build the checks in front —
provenance assertions, byte-identity assertions, guards that throw. The retest was the first design
with checks in front and the first that held.

## Reproducing

`scripts/slop-*.ts` on branch `worktree-eng-126-plan-refresh`. Read-only against production, no
writes. `slop-pilot.ts` makes no model calls at all.

- `slop-pilot.ts` — deterministic scan, prompt-path attribution
- `slop-prompt-ab.ts` — paired A/B, prompt block sliced from the live string
- `slop-ab-crosstab.ts` — does the scanner agree with the human?
- `slop-upstream-probe.ts` — is the defect inherited from the input?
- `slop-humanize-test.ts` — a published editing skill applied to real output, with fact-diff
- `slop-retest.ts` — the blind/shuffled/anchored retest
