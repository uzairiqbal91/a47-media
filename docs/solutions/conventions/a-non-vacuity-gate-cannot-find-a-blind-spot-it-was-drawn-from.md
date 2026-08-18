---
title: "A non-vacuity gate cannot find a blind spot it was drawn from — pair every sensitivity check with a specificity check"
date: "2026-08-07"
category: "conventions"
module: "scripts/claim-check-parity-stage1.ts, src/lib/content/fact-diff.ts, src/lib/content/slop"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - "a bespoke comparator's output is the licensing evidence for a merge decision (e.g. 'N bodies changed, judged content moved on 0, so stage 2 is unnecessary')"
  - "writing the non-vacuity or selftest gate for a measurement instrument, where the planted changes are authored by whoever wrote the matchers"
  - "normalising figures, quotations, entities, or source labels into tokens before comparing two versions of a text"
  - "widening a matcher after it missed something - prove the opposite direction (that it stays quiet) in the same commit"
  - "gating a report on a heuristic arm (capitalised-token entities, sentence counts) when the change under measurement rewrites sentence structure"
symptoms:
  - "a figure regex with no leading minus sign normalises a negative and a positive to the same token, so a loss rewritten as a gain compares equal"
  - "24 of 44 bodies produce an EMPTY attribution set because the corpus attributes with bracketed labels the matcher never modelled, and an empty set equals an empty set for any rewrite"
  - "a pre-registered comparison leg is named in the protocol, never implemented, and the report still reads as complete"
  - "a widened matcher captures words after the outlet name, so a sentence split reports a moved attribution while the outlet is intact - a false alarm"
  - "the reported count moves 0 -> 12 -> 9 -> 4 across runs of the same frozen corpus, and the moved SET is unstable run-to-run"
tags:
  - "measurement-instrument"
  - "sensitivity-vs-specificity"
  - "vacuous-guard"
  - "non-vacuity-probe"
  - "false-alarm"
  - "claim-check-parity"
  - "eng-245"
  - "fact-diff"
related_components:
  - "testing_framework"
  - "src/lib/content/claim-check.ts"
  - "src/lib/content/slop/lens-constraints-rules.ts"
---

# A non-vacuity gate cannot find a blind spot it was drawn from

## Context

PR #532 (ENG-245, squashed to `5f3e16dd`) added four lens-derived constraint rules to the slop
filter and proposed exempting them from `detectOnly` so they could **edit** copy on its way to
publish. The question gating that exemption is narrow and answerable: does an editing filter move
anything the ENG-171 claim check judges? The judge reads figures, quotations, attributions and
source labels; a change that never reaches those cannot disturb its calibration, and establishing
that costs no Opus calls.

So the work was pre-registered before any model call
(`docs/analysis/2026-08-06-claim-check-parity-prereg.md`), with a decision rule fixed in advance:
**zero bodies with moved judged content → parity holds and stage 2 is unnecessary**; any moved body
→ the expensive Opus re-measurement is required first.

The pre-registration also carried its own non-vacuity gate, and stated the reasoning in as many
words:

> **The comparator must catch a planted change.** [...] A comparator reporting "nothing moved"
> because it cannot see anything is indistinguishable from a clean result.

**The discipline was followed, and it was not enough.** This is the part worth dwelling on. The
run-1 author pre-registered before spending anything, built gate 1 and ran it first, then — when
stage 1 came back reporting five bodies with moved figures — refused to accept the finding,
inspected all five, and found the comparator was capturing sentence punctuation as part of the
number (`2024.` → `2024,` where a sentence had been split; same year, different token). The
normalisation was fixed on principle, **gate 1 was re-proven after the fix**, and stage 1 was
re-run. (session history)

Gate 1 passed 8/8. Stage 1 reported 38 of 44 bodies changed, 0 with judged content moved, and
concluded:

> **Parity holds. Stage 2 was not needed, and no Opus call was made.**

Every change that gate planted was inside the comparator's own visible set. Passing proved only
that the extractor sees what it was written to see — because the gate's author and the extractor's
author were the same person reasoning from the same list. Review found two blind spots and one
missing leg, and the corrected run reverses the result: the current results blob records
`"changed": 40, "moved": 4` (`docs/analysis/claim-check-parity-stage1-results.json`).

## Guidance

### 1. Build the gate from matched pairs, one per dimension

For each dimension the instrument decides on, assert **both** directions: a planted change it must
SEE, and a benign transform it must stay QUIET on. A gate made only of sensitivity checks can be
widened until it fires on everything. A gate made only of specificity checks can be narrowed until
it fires on nothing. Either half alone is satisfiable by a broken instrument.

The corrected `selftest()` in `scripts/claim-check-parity-stage1.ts` is 22 checks and names the
split in the file:

```ts
// SPECIFICITY checks. Every check above this line plants a change and asserts the comparator
// SEES it; a gate built only from those can be widened until it fires on everything. These
// assert it stays QUIET on rewrites that move no judged content — and each one caught a real
// false alarm in the corpus.
```

The pairing is explicit in places: one check asserts a punctuation-only move does **not** fire, and
its partner asserts a genuinely changed year **still does** — so the trailing-punctuation strip
could not have blinded the comparator without one of the two turning red. That pair is the exact
shape run 1 got right; the pairs it was missing are the ones below.

Read that comment carefully, though, because it overstates its own boundary: **five** specificity
checks already sit *above* the line it draws (`:84`, `:93`, `:118`, `:143`, `:151`), six if you
count `identical text moves nothing` at `:64`. Grouping by intent is a comment, not a structure — a
reader infers a clean split the file does not have. If the split is worth naming, make it
countable, or the section header becomes one more thing that reads cleaner than it is.

### 2. Derive the plant list from what the DOWNSTREAM CONSUMER reads, not from what the extractor extracts

This is the rule that would have caught it. The blind spots were not exotic: the shipped claim
check judges with `considerSourceLabels: true`, so bracketed `[OUTLET]` labels were always in
scope. The comparator simply never looked for them, and neither did the gate.

Four checks are the control precisely because **they fail against the original comparator**: a
currency sign flip, a percentage sign flip, a re-attributed `[KITCO]` → `[CNBC]` label, and a
dropped label. A fifth covers an outlet no hardcoded allowlist contains.

### 3. Report per-dimension coverage, because an empty set compares equal to an empty set

Under the original comparator, 24 of 44 bodies produced an **empty** attribution set, where
`[] === []` compares equal for any rewrite whatsoever. Those bodies were counted as agreement. The
harness now computes and prints coverage:

```ts
const coverage = {
  figures: corpus.filter((p) => judgedContent(p.body).figures.length > 0).length,
  quotations: corpus.filter((p) => judgedContent(p.body).quotations.length > 0).length,
  attributions: corpus.filter((p) => judgedContent(p.body).attributions.length > 0).length,
}
```

Current run: `"coverage": {"figures": 44, "quotations": 38, "attributions": 44}`. An untested
dimension now reads as untested rather than as clean.

### 4. Never gate on a signal the transform under test manufactures

`factDiff`'s entity arm is a capitalised-token heuristic. Splitting a sentence creates a
sentence-initial capital, and splitting sentences is the signature operation of
`lens-sentence-too-long` — so gating on it made the transform trigger its own alarm. It is now
computed and persisted as a non-gating signal only, which matches what `src/lib/content/fact-diff.ts`
says the entity fields are for: *"Reported, never enforced."*

### 5. When you widen one arm of a sibling group, sweep all of them

The attribution, entity and figures arms were widened in one commit. Attribution was later fixed
for a false alarm and entity was de-gated for the same class of defect; the **figures** arm was
never swept and carries three residual over-reports, listed in the pre-registration. Grouping the
residual gaps by DIRECTION is what makes them deferrable: all three over-report movement, which
blocks enforcement rather than licensing it. `src/lib/content/slop/lens-constraints-rules.ts` uses
the same discipline for the scanner itself — ten known gaps grouped as four false negatives, one
false positive, one not routable, three unproven, one coverage gap.

### 6. Report the rule of three, never a bare zero

The harness computes and persists `upperBound95 = 3 / changed` (currently `0.075`) and prints it as
*"NOT zero"*. The rewriter runs at `temperature: 0.3`; a run is one sample.

## Why This Matters

**It inverted a merge decision on a fact-integrity gate.** The pre-registered rule is mechanical:
zero moved → parity holds and ENG-245 unblocks. Run 1's zero granted that licence. The corrected
run reports 4, so the same rule fires the other way, and ENG-245 shipped with every pattern
detect-only — `src/lib/content/slop/config.ts` is `detectOnly: PATTERN_IDS`, pinned by two tests in
an independent-literal tripwire in two separate files — `src/lib/content/slop/claim-check-parity.test.ts:301`
and `src/lib/content/slop/human-corpus.test.ts:182` —
`expect(SHIPPED_SLOP_CONFIG.detectOnly.length).toBe(31)`.

**A one-sided gate is worse than no gate.** An ungated comparator reporting "0 moved" is visibly
uncorroborated, and a reviewer treats it as such. A gate that passes 8/8 converts the same number
into a licence: it did not detect the blindness, it certified it. This repo already records the
same shape one level up — `src/lib/content/slop/config.ts` notes that a docstring naming a
`config.test.ts` which never existed is *"a worse failure than an admitted gap — it reads as a
guard someone checked."*

**Fixing a blind instrument produces the mirror defect, and the specificity half is what catches
it.** The reported number across four runs of the same frozen corpus was **0 → 12 → 9 → 4**. The
two intermediate figures were both the instrument, not the filter, and both were false alarms
introduced by the fix for a false negative.

**One residual defect is still in the dangerous direction.** The `(?!\()` lookahead stops markdown
anchor text reading as a source label — and in doing so blinds the comparator to a linked citation
being swapped. Verified at the current tree:

```
judgedContentMoved('Gold rose [KITCO](https://k.com/a).', 'Gold rose [CNBC](https://k.com/a).')  =>  []
```

That is a false NEGATIVE, the direction that wrongly licenses enforcement. It is latent only
because 0 of 44 corpus bodies carry a bracketed markdown link — which is exactly what the coverage
line exists to surface as *untested*.

ENG-250 did not repair the comparator; it added an independent check one level up —
`furniture-parity.ts` compares the LINK SET as anchor→target pairs, so an enforcement pass that
swaps `[KITCO]` for `[CNBC]` is refused as a changed link even though the attribution arm cannot
see it (`judged-content.ts:148-149`). Note precisely what that buys and what it does not: the
enforcement gate is covered; **this measurement instrument is still blind** (re-verified
2026-08-08), so any future run of the stage-1 comparator carries the same false negative.

**The honest reading is weaker than "4".** The four flagged bodies are run-unstable, and the
instrument cannot itself separate them from artifacts. The defensible statement is *"the cheap
stage cannot answer the question"*, not *"four bodies move judged content"*. That is enough to ship
detect-only and not enough to ship enforcement.

## When to Apply

- A comparator, extractor, diff or scanner produces a number that licenses a merge, an enforcement
  flip, or a "stage 2 not needed" conclusion.
- A measurement is pre-registered with a decision rule keyed on **zero** — a zero is exactly what a
  blind instrument returns.
- You are about to write a non-vacuity gate by planting changes. Ask, for each plant, *would this
  have failed against the version of the instrument before I wrote it?* If not, it is a restatement,
  not a control. Then ask the harder question: *where did this plant list come from?* If it came
  from the same head that wrote the matchers, it samples the instrument's pass region.
- You are widening one arm of several sibling extraction arms in a single commit.
- The instrument's heuristic and the transform under test share a mechanism (capitalisation,
  punctuation, sentence boundaries, whitespace).
- Any dimension of a set comparison can legitimately be empty.

## Examples

All outputs below were produced against the tree at 2026-08-07. Rows marked **SWEPT** were re-run
at 2026-08-08, after ENG-250 moved the extractors into
`src/lib/content/slop/judged-content.ts` and hardened two arms; both the old and the current output
are kept, because the point of the section is what the instrument could not see, not its current
state. The OLD and LOOSE token rows reconstruct superseded arms that no longer exist.

### The blind spot: no leading minus in the figure regex

Before, `FIGURE_RE` began at the currency symbol, so `a loss of -RM3.1bn` and `a gain of RM3.1bn`
normalised to the same token and compared equal. After:

```ts
const FIGURE_RE =
  /[-−]?(?:[$£€]|RM|US\$)?\s?\d[\d,.]*\s?(?:%|percent|bn|billion|m\b|million|k\b|thousand)?/gi
```

Both ASCII hyphen and U+2212.

**This exact miss had already been found and fixed once, in another module.**
`a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md` records the same
sign-flip blind spot in `fact-diff.ts` under ENG-227. The ENG-245 comparator reproduced it
independently two days later — which is the evidence that a normalisation defect found in one
comparator must be swept for in every other comparator over the same corpus, not just fixed where
it was found.

### The mirror defect: widening the attribution arm manufactured false alarms

A permissive `[A-Za-z]\w*` token captured the words *after* the name. Measured:

```
OLD token, on 'Riyadh needs $81 a barrel, according to the International Monetary Fund cited by …'
  =>  ["international monetary fund cited by"]
```

Split that sentence and the trailing word changes — a moved attribution reported with the outlet
fully intact. Tightening to uppercase-containing tokens was still not enough: a token class that
absorbed a **trailing** period let `Fund.` swallow its own full stop and continue across the
sentence boundary.

```
LOOSE token (trailing period allowed)  =>  ["international monetary fund. the"]
SHIPPED token                          =>  ["international monetary fund"]
```

The shipped rule allows a period **inside** a token only when a letter follows, so `U.S.` and
`J.P.` survive.

### The transform triggering its own alarm

`entitiesIn` in `src/lib/content/fact-diff.ts` matches capitalised tokens position-independently:

```ts
for (const match of prose.match(/\b[A-Z][A-Za-z0-9]{2,}\b/g) ?? []) {
```

Measured on a split with no fact change at all:

```
'…rates would stay at 3.00% for now, and analysts expect no change…'
'…rates would stay at 3.00% for now. Analysts expect no change…'
  factDiff(...).addedEntities  =>  ["Analysts"]
  judgedContentMoved(...)      =>  []     // correct, at the current tree — the entity arm no longer gates
```

It was the sole dimension on most reported rows when it gated. It still fires on 9 of 44 rows in
the persisted results, as a triage signal.

### The unswept twin: the figures arm

The same widening that fixed sign flips introduced three over-reports, none of which were swept.
Measured:

```
judgedContent('The plan runs 2024-2026 across the states.').figures  =>  ["-2026","2024"]
judgedContent('Utilisation held at 85-95% all year.').figures        =>  ["-95%","85"]
judgedContentMoved('The plan runs 2024-2026.', 'The plan runs 2024–2026.')  =>  ['figures']
```

A hyphenated **range** read as a negative. **SWEPT** at 2026-08-08 — re-run against the tree, all
three now read clean:

```
judgedContent('The plan runs 2024-2026 across the states.').figures  =>  ["2024","2026"]
judgedContent('Utilisation held at 85-95% all year.').figures        =>  ["85","95%"]
judgedContentMoved('The plan runs 2024-2026.', 'The plan runs 2024–2026.')  =>  []
```

The surface-form over-report is the one that survives. The arm also compares surface forms that
`src/lib/content/fact-diff.ts` folds by design as "one fact, not four":

```
judgedContentMoved('Output rose 50 per cent.', 'Output rose 50%.')  =>  ['figures']
factDiff('Output rose 50 per cent.', 'Output rose 50%.').inventedNumbers  =>  []
```

### The manufacturable attribution

`Reuters reported that …` is not in the verb list, so a passive→active rewrite drops the token with
the outlet fully intact:

```
judgedContent('Gold held near the highs, according to Reuters.').attributions  =>  ["reuters"]
judgedContent('Reuters reported that gold held near the highs.').attributions  =>  []
```

**SWEPT** at 2026-08-08: `PRE_VERB_ATTRIBUTION_RE` (`judged-content.ts:205`) reads the speaker
before the verb, and the second line now returns `["reuters"]`. The residual bound is an active
verb outside that finite list, and it errs toward over-reporting — the fail-safe direction for
both consumers.

Converting a trailing attributive clause into a leading subject is one of the two things a
sentence-shortening rewriter does — so this defect is not hypothetical for this transform.

## The same disease in three earlier instruments (session history)

This is the fourth measurement instrument in this repo to report a false or unearned zero, and the
prior three are worth reading together — each failed a different way, and none of the earlier
controls would have caught this one.

- **`scripts/spike-projection-delivery.ts`** reported **zero violations in all three arms**, which
  read as a clean compliant result. The scorer was blind: the writer returns `content` as
  `{title, body}` and `extractProse` only handled strings, so it stringified the JSON and scored a
  blob whose only line breaks were escaped. The lesson recorded in-session was *"a zero from a
  scorer that can't see the text is indistinguishable from a compliant model"*, and the control
  built was `assertLooksLikeProse` — **refuse to score, don't score zero**, on every trial rather
  than a sample.
- **`scripts/corpus-parity-harness.ts`** (ENG-171) misreported its own measurement through a
  fail-closed judge gate that collapsed three different failures into one indistinguishable
  symptom. A `JUDGE_MAX_TOKENS` of 200 — a limit belonging to the judge module the harness called,
  not to the harness itself — truncated every reasoning model to empty content, so 386 of 411
  trials read as judge outages; a too-short timeout added phantom failures; and one run of
  "timeouts" was an HTTP 402 for an out-of-credit account. The harness reported a lever as unusable
  when it had never actually been measured. Its correction also disproved the plan it served:
  detection had never been at 100%.
- **`src/lib/content/slop/claim-check-parity.test.ts`** was mutation-proved to have **no test
  behind the entire safety case** — two mutations pointing the seam at `FULL_AGGRESSION_CONFIG`
  left all 363 tests green, because every parity test passed `config:` in by hand and
  `record.configName` was asserted nowhere.

The through-line: each instrument's control was built against the failure the *previous* one had.
None generalises to "the plant list itself was sampled from the pass region", which is why that
belongs in the census as its own mechanism.

## Related

- [`a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md`](a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md)
  — §2 of that doc is this doc's §2 in the database domain: `information_schema` answers a question
  about Postgres while the app talks to PostgREST, exactly as the extractor's own visible set
  answers a question about the extractor while the judge reads something wider.
- [`a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md)
  — the mechanism this census does not cover: an instrument that is entirely sound, whose
  *surrounding inference* was drawn from the fixture rather than from a writer.

- `docs/analysis/2026-08-06-claim-check-parity-prereg.md` — the pre-registration, run 1's
  superseded conclusion retained verbatim, the amendment, and the residual defect list.
- `docs/analysis/claim-check-parity-stage1-results.json` — `configName:
  eng245-enforcement-candidate` (a config that does not ship), `changed: 40`, `moved: 4`,
  `upperBound95: 0.075`.
- `scripts/claim-check-parity-stage1.ts` — the comparator, its 22-check `selftest()`, the coverage
  line, and gate 2, which fails the run if no body changed.
- `src/lib/content/slop/lens-constraints-rules.ts` — the ten KNOWN GAPS, grouped by direction and
  annotated in place as they close (`:90-130`). Enforcement ultimately shipped WITHOUT narrowing
  `detectOnly`: `SEAM_EDITABLE_PATTERN_IDS` licenses the four rules at the `pipeline-text` seam
  only, so the `detectOnly.length === 31` pin above still holds and the semantics were never
  overloaded (KD15).
- `docs/solutions/conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md` —
  the closest sibling, and the other way an instrument's number lies: that harness was defective by
  *inheritance* (it faithfully mirrored production's own bug); this one was independently blind.
- `docs/solutions/conventions/a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md`
  — the third mechanism in the family, and the one that escapes into production: not a blind
  instrument but an acceptance rule whose comparison WINDOW the measured subject can move.
- `docs/solutions/conventions/a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md`
  — four mechanisms found inside a measurement harness's self-test gate *after* it was declared
  proven. Its thesis is this doc's thesis one level up.
- `docs/solutions/conventions/a-guard-documenting-only-false-positives-leaves-false-negatives-unlooked-for.md`
  — where the sign-flip miss was already fixed once, in `fact-diff.ts`.
- `docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md` — the
  inverse rule: a gate must be cleared only by evidence about the thing gated. Section 4 above is
  its mirror — a gate must never *trigger* on a signal its own subject manufactures.
- `docs/solutions/best-practices/structural-test-guards-that-match-the-import-not-the-call.md` — the
  repo's vacuity census. This learning is a new mechanism for it.
- `docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md` — the same
  failure at the assertion level: a check that cannot fail.
- `docs/solutions/best-practices/a-labeled-corpus-must-be-frozen-before-anyone-labels-it.md` — the
  corpus half of the same instrument stack, whose bracketed `[OUTLET]` convention is exactly what
  this comparator could not parse.
- `docs/solutions/conventions/llm-judge-verdicts-are-not-deterministic-measure-rates.md` — why
  "run-unstable" is a finding, not a dodge.
