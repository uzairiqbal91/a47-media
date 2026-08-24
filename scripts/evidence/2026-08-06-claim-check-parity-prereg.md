---
title: Claim-check parity under an editing filter — pre-registration
date: 2026-08-06
status: RUN — result reversed on re-measurement; see "AMENDED after review"
blocks: ENG-245 enforcement (ENG-245 itself shipped DETECT-ONLY; this does not license editing)
---

# Does an editing filter move the claim check off its calibration?

Written **before** any model call. Fixed at this content; if anything below changes after the first
trial, the run is void and restarts.

## Why this exists

`claim-check-parity.test.ts` currently proves something stronger than a re-measurement: **the input
cannot have moved.** Under `SHIPPED_SLOP_CONFIG` every rule is detect-only, so the filter returns its
input byte-identical, and the claim check is necessarily judging the same bodies it was calibrated
on — 6% false flags, 100% detection, 218 judgements (ENG-171).

That file's header states its own expiry: *"THIS ARGUMENT EXPIRES THE MOMENT `detectOnly` IS
EMPTIED. Then bodies change, and R22 becomes a real re-measurement against the ENG-171 corpus."*

ENG-245 narrows `detectOnly` for four rules. So the argument expires and this is the measurement
that must replace it.

## What is actually at risk

The claim check judges whether the claims in a body are grounded in its sources. It can only be
disturbed if filtering changes **judged content** — a figure, a quotation, an attribution, a source
label.

The four ENG-245 rules edit sentence and paragraph SHAPE. The hazard is that shortening a 27-word
sentence drops the clause carrying "3.00%" or "according to Reuters". The enforcement spike measured
zero genuine fact losses on the constrained-span arm — but through **its own harness**, not the
shipped filter, and it said so. This measures the shipped path.

## Design — two stages, cheap one first

**Stage 1 — does anything judged move at all? (no judge calls)**

Run all 44 ENG-171 corpus bodies through `filterText` under the ENG-245 config. For each:

- Did the body change at all?
- Run `factDiff` (ENG-227) over before/after.
- Extract figures, quoted spans, and outlet attributions from both and compare as SETS.

**If no judged content moved on any of the 44, parity holds and stage 2 is unnecessary** — the
claim check cannot be disturbed by a change that did not reach what it judges. That is the same
shape of argument the current test makes, narrowed from "the body is identical" to "what the judge
reads is identical", and it costs no Opus calls.

**Stage 2 — only for bodies where judged content moved.**

Re-run the claim check on those specific bodies, before and after, and compare verdicts. Report
false-flag and detection rates against ENG-171's 6% / 100%.

## Pre-registered decision rule

- **Zero bodies with moved judged content** → parity holds. Update `claim-check-parity.test.ts` to
  assert the narrowed claim (judged content is invariant under filtering) rather than the byte
  identity it asserts today. ENG-245 unblocks.
- **Any body with moved judged content, and stage 2 shows verdicts unchanged** → parity holds
  empirically rather than structurally. Record the weaker claim honestly; ENG-245 unblocks with the
  caveat recorded in the test.
- **Any verdict flips** → ENG-245 does NOT ship as designed. The rewrite is touching evidence, and
  the fix is a protected-range rule keeping figures, quotes and attributions out of rewritable spans
  — not a threshold tweak.

## Non-vacuity gates — both must pass or the result is void

1. **The comparator must catch a planted change.** Before scoring any real body, plant a figure edit
   (`3.00%` → `3.25%`), a dropped attribution, and an altered quotation, and confirm each is
   detected. A comparator reporting "nothing moved" because it cannot see anything is
   indistinguishable from a clean result — the exact defect the projection spike shipped and caught.
2. **The filter must actually edit under the test config.** If stage 1 finds zero *bodies* changed,
   the run proves nothing about parity — it proves the rules did not fire. Assert that at least one
   body changed before reading any parity conclusion.

## Cost

Stage 1: one Haiku rewrite call per flagged sentence across 44 bodies. Stage 2: Opus, only on bodies
that moved judged content. Ceiling **$8**; abort and report rather than exceed it.

## What this cannot answer

Voice fidelity. The rewrite splits sentences, and nothing here says the result still sounds like the
client. Separate question, separate instrument.

It also measures ENG-171's 44 bodies, which are Malaysian/Pakistani finance and sport shapes. A
client whose lens produces very different prose is not represented.

---

# RESULT — stage 1, run 2026-08-06

> **SUPERSEDED — see "AMENDED after review" below.** This run's comparator was blind to sign flips
> and to the bracketed `[OUTLET]` labels this corpus attributes with, and it measured a scanner with
> three since-fixed bugs. Run 2 reports judged content moving on **4 of 40**, not 0 of 38 — on an
> instrument that still cannot separate all four from artifacts, which is itself the finding. The
> conclusion in this section is retained verbatim because how it was reached is the point; do not
> cite it.

**Parity holds. Stage 2 was not needed, and no Opus call was made.**

| | |
|---|---|
| Corpus bodies | 44 (ENG-171, frozen) |
| Bodies the filter CHANGED | **38** |
| Bodies where judged content MOVED | **0** |

Both pre-registered non-vacuity gates passed:

1. The comparator catches a planted figure edit, a dropped figure, an altered quotation and a
   dropped attribution — 8/8 self-checks.
2. 38 of 44 bodies changed, so this measured the rules firing rather than the rules being inert.

Per the pre-registered rule — *zero bodies with moved judged content → parity holds* — ENG-245 is
unblocked, and `claim-check-parity.test.ts` should be updated to assert the narrowed claim (judged
content is invariant under filtering) rather than the byte identity it asserts today.

## The first run said 5, and the 5 were my instrument

Run 1 reported judged content moved on 5 of 44. Every one was the same artifact: the figure regex
captured **sentence punctuation as part of the number**, so `2024.` at the end of a sentence became
`2024,` when that sentence was split, and the comparator called it a changed figure. It is the same
year.

The normalisation now strips TRAILING punctuation only — a leading currency symbol is part of the
figure and stays. The fix is defensible independently of the result it produced, which is the bar
for touching an instrument mid-measurement: two self-checks were added at the same time, one proving
a punctuation-only move no longer fires, and one proving a genuinely changed year still does. Had
only the first been added, the strip could have blinded the comparator entirely and this run would
report a clean zero for the wrong reason.

## AMENDED after review — RUN 2 REVERSES THE RESULT

**Parity does NOT hold. The "0 of 38" above was the instrument, not the filter.**

| | Run 1 (above) | **Run 2 (corrected)** |
|---|---|---|
| Corpus bodies | 44 | 44 |
| Bodies CHANGED | 38 | **40** |
| Bodies where judged content MOVED | **0** | **4** |
| Bodies with a visible attribution set | ~20 of 44 | **44 of 44** |
| 95% upper bound on the true move rate | not stated | **7.5%** |

Four of the forty changed bodies move content the claim check reads: two move **attributions**, two
move **figures**. The pre-registered decision rule is *zero bodies with moved judged content →
parity holds*; four is not zero, so **the rule fires the other way and stage 2 — the real Opus
re-measurement against the ENG-171 corpus — is REQUIRED before any of these rules may edit.**

Per-dimension counts are now PRINTED by the harness and copied from its output. The first version of
this amendment counted them by hand and transposed the two dominant ones, in the direction that
flattered its own narrative.

### Two intermediate numbers, and why they are not the answer

This section reported **12**, then **9**, before settling at 4. Both larger numbers were the
instrument, and recording how they collapsed matters more than the final figure:

- **The widened attribution arm was itself a false-alarm generator.** Capturing up to five words
  after the verb meant `according to the International Monetary Fund cited by …` yielded the token
  `international monetary fund cited`; splitting that sentence changed the trailing word and
  reported a moved attribution with the outlet untouched.
- **The `factDiff` ENTITY arm is triggered by the transform under test.** `entitiesIn` is a
  capitalised-token heuristic, so splitting a sentence manufactures a sentence-initial capital and
  reports it as an added entity — and splitting sentences is what `lens-sentence-too-long` does.
  Measured, on a split with no fact change at all: `…for now, and analysts expect…` →
  `…for now. Analysts expect…` yields `addedEntities: ['Analysts']`. It was the sole dimension on
  most reported rows. It is now recorded per row and **does not gate**; it still fires on 9 rows.

### The honest reading: 4 is an upper bound on a noisy instrument, not a count of real defects

Sampling the four flagged bodies three times each shows the residual is still partly noise.
`good-022` consistently GAINS a bare figure `1` — the figure regex is deliberately broad and matches
plain numerals. `good-002` differs every trial: one gained `institute`, one lost `unn` (a fragment,
plainly an artifact) and gained `opec`, one moved nothing at all.

So the defensible statement is not "four bodies move judged content". It is:

> **The cheap stage cannot answer the question.** It returns a non-zero, run-unstable result whose
> rows it cannot itself distinguish from artifacts. The pre-registered rule licenses parity only on
> a clean zero, and there is no clean zero — so the licence is not granted, and the expensive stage
> is the only thing that can grant it.

That is a sufficient basis for shipping detect-only, and an insufficient basis for shipping
enforcement. It is not a claim that the filter corrupts bodies.

### Known comparator defects the enforcement re-run must close first

Convergence review found three more, all the SAME twin-sweep miss: the attribution arm was fixed for
a widened-capture false alarm, the entity arm was de-gated for it, and the **figures** arm — widened
in the same commit, for sign flips — was never swept. All three over-report movement, which blocks
enforcement rather than licensing it, so none of them changes the conclusion above. They are listed
because the enforcement unit re-runs this harness and would otherwise read them as signal.

1. **`FIGURE_RE`'s leading `[-−]?` reads a hyphenated RANGE as a negative.** 22 of 44 bodies produce
   32 such tokens and every traceable one is a range: `2024-2026` → `-2026`, `85-95%` → `-95%`. So
   re-rendering a range (`2024–2026`, `2024 to 2026`) fires `figures`. The arm also compares SURFACE
   FORMS, so `50 per cent` → `50%` and `RM3.06 billion` → `RM3.06bn` fire — the exact renderings
   `fact-diff.ts` folds by design as "one fact, not four". And any manufactured numeral fires, which
   is almost certainly `good-022`'s consistently gained bare `1`.
2. **The attributions arm is manufacturable by a passive→active rewrite.** `Reuters reported that …`
   is not in the verb list, so `…, according to Reuters.` → `Reuters reported that …` drops the
   token with the outlet fully intact. Converting a trailing attributive clause into a leading
   subject is one of the two things a sentence-shortening rewriter does.
3. **The `(?!\()` lookahead shipped with only the negative half of its matched pair.** It stops
   markdown anchor text reading as a source label, and in doing so blinds the gate to a linked
   citation being swapped: `[KITCO](url)` → `[CNBC](url)` no longer fires. That is a false NEGATIVE,
   the direction that wrongly licenses enforcement. Latent here only because 0 of 44 bodies carry a
   bracketed markdown link — which the coverage line should report as *untested*, not as agreement.

That is the finding, and it is the reason ENG-245 shipped detect-only. The run above concluded
"stage 2 was not needed, and no Opus call was made". It reached that conclusion because the
comparator could not see the changes that were there.

The run above was measured with an instrument that had two blind spots, against a scanner that had
three bugs. Both were found in review before ENG-245 merged, and **the result above is superseded by
run 2**, recorded in `claim-check-parity-stage1-results.json`.

**The comparator was blind to:**

- **Sign flips.** `FIGURE_RE` never captured a leading `-`, so `a loss of -RM3.1bn` and `a gain of
  RM3.1bn` normalised to the same token. A loss becoming a gain is about the largest
  single-character fact change financial copy can carry.
- **Bracketed source labels.** `ATTRIBUTION_RE` matched prose forms plus six hardcoded outlet names.
  This corpus attributes with `[KITCO]`-style labels — and the shipped claim check judges with
  `considerSourceLabels: true`, so those labels are precisely what it reads. **24 of 44 bodies had
  an empty attribution set**, where `[] === []` compares equal for any rewrite whatsoever.

Non-vacuity gate 1 could not have caught either: every planted change it checked was inside the
comparator's visible set. It has been extended with a sign flip, a re-attributed label, a dropped
label and a non-allowlisted outlet — all four of which **fail against the original comparator**,
which is what makes them a control. Per-dimension coverage is now printed and persisted, so an empty
dimension can no longer read as agreement.

**The pre-registered `factDiff` leg was never implemented.** The design section above lists it as
part of stage 1; the script did not import it. Its NUMBERS arm is now wired in as a fourth dimension; its entity arm is recorded per row but does not gate (see below).
This omission is disclosed here rather than quietly corrected, because the RESULT section above
recorded one mid-run instrument change candidly and not this one.

**The scanner itself was wrong**, so run 1 measured a filter that is not the one under discussion:
paragraph offsets drifted on any blank line that was not exactly `\n\n`; the sentence splitter
dropped the leading clause of any sentence containing a decimal (`RM 2.5 billion`) and treated
`Dr.`/`Sdn.` as sentence ends; and the trailing-paragraph carve-out floored at zero, so a one- or
two-paragraph field was not scanned at all. Run 2 measures the corrected scanner.

## What this does and does not license

**It does not license the shipped configuration, because ENG-245 shipped with every pattern
detect-only.** Review established that the proposed exemption could not deliver what it claimed —
`lens-paragraph-too-long` has no repair path, and the question and exclamation rules are inert at
house defaults — so the exemption was withdrawn. `SHIPPED_SLOP_CONFIG` cannot move a body at all,
and the stronger claim in `claim-check-parity.test.ts`'s header stands unchanged.

This measurement is therefore **groundwork for the enforcement change**, not its licence. It
measures `eng245-enforcement-candidate`, a config that does not ship.

**Even had run 2 come back clean, zero moved would not have meant it cannot move.** The rewriter
runs at `temperature: 0.3`; a run is one sample. By the rule of three, zero events over *n* changed
bodies bounds the true rate at 3/*n* with 95% confidence — 7.5%, not zero, at n=40. The harness now
prints and persists that bound. The same reasoning is recorded in CLAUDE.md for the claim-check
judge itself: *never say "no article can slip"*.

**It exercised one rule of the four.** The run passes no `lensConstraints`, so it ran at house
defaults where `forbidBodyQuestions` and `forbidBodyExclamations` are both false — those two rules
returned `[]` on all 44 bodies — and the paragraph rule's flags were never routable. Before
enforcement turns on, stage 1 must be re-run against a lens that forbids questions and exclamations,
because those are the two the spike measured deleting the newsletter CTA 30 times out of 30.

It does not license the other 27 rules to edit. They classify rather than measure, they change spans
this stage never exercised, and their own corpus argument is untouched by this.

It also says nothing about voice fidelity. The rewrite splits sentences; whether the result still
sounds like the client is a separate question with a separate instrument, and it is not answered
here.

**Corpus scope:** 44 Malaysian/Pakistani finance and sport bodies. A client whose lens produces very
different prose is not represented.
