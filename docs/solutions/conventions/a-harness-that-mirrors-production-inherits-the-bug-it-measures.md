---
title: "A measurement harness that mirrors production inherits the defect it was built to measure — audit the instrument, and report the delta not the absolute"
date: "2026-07-25"
category: "conventions"
module: "scripts/corpus-parity-harness.ts, src/lib/ai/research-topic.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - building a harness that replicates a production code path in order to measure it
  - quoting a measured rate as an acceptance number, a ceiling, or a baseline for follow-up work
  - reviewing a PR whose central evidence is a rate produced by a bespoke script
  - refactoring production to single-source a decision that a harness also makes
  - "a PRODUCTION code path that EMITS a number or verdict rather than asserting one — an acceptance rule, a scorer, a router's confidence — where the instrument is the shipped rule itself and the bad number lands in a durable record rather than a report"
tags:
  - measurement
  - harness
  - instrumentation
  - claim-check
  - source-verification
  - calibration
  - review
---

# A measurement harness that mirrors production inherits the defect it was built to measure — audit the instrument, and report the delta not the absolute

## Context

ENG-170 (PR #458) fixed a real defect: the writer drafted from Tavily's parse of a page while the
publish-time Claim check judged our own extract of the same URL, so correctly-sourced pieces were
refused for evidence the gate never saw. The fix made each per-source block's `Summary:` carry
`sv.excerpt` — the same string persisted to `sources[].excerpt`.

Because judge verdicts are not deterministic (see
[llm-judge-verdicts-are-not-deterministic-measure-rates](llm-judge-verdicts-are-not-deterministic-measure-rates.md)),
the PR could not assert the fix worked; it had to measure it. `scripts/corpus-parity-harness.ts` was
built for that: fix the evidence once per topic, keep a frozen replica of the pre-fix block builder
next to the live one, judge a misattribution control on every trial, and report a rate. It produced
the headline numbers — production 26/69 (38%), aligned 37/69 (54%), controls 100%.

The harness was written to be *faithful to production*. `toPersisted` carried the comment "Mirrors
`researchTopicToArticle`'s persistence projection — same filter, same slice, same fields," and it
did: `filter(citable).slice(0, 5)`. It fed the writer `verification.verified`, uncapped. That is
byte-for-byte what production did — **including production's bug**.

Review of the PR found that bug. Aligning each block's *text* left the survivor **set** cut on one
side only: `tavilySearch` requests `max_results: 8` and `verifySources` caps nothing, so on a topic
with 6+ survivors the writer drafted from excerpts living in no persisted row, and the Claim check
only ever reads `sources[]`. The false block returns through the survivor list instead of through
`raw_content`.

So the instrument contained an instance of the exact bug class it existed to detect. On every
6+-survivor topic, some harness trials blocked because the judge was shown fewer sources than the
writer had read — an artefact of the harness, indistinguishable in the output from a genuine
corpus gap.

## Guidance

**Before trusting a number, ask whether the instrument can produce that number for a reason that has
nothing to do with the variable — and specifically, whether it contains an instance of the bug class
being measured.** Fidelity to production is the goal for the code path under test and a liability for
everything around it: a harness that replicates production faithfully replicates its defects too, and
a defect in the harness's *scaffolding* is invisible because the output is a plausible number rather
than a crash.

Four practices follow:

1. **Audit the instrument for the bug class it was built to detect.** This is the cheap, high-yield
   check. The harness exists because you suspect a specific failure mode; look for that failure mode
   in the harness itself before reading its output.
2. **Consume the production helper, don't copy the production logic.** When production single-sources
   a decision, the harness must call the same function. A copied cut is correct on the day it is
   written and drifts silently thereafter — and the copy is what makes an inherited bug survive the
   production fix.
3. **Report the delta and the absolute separately, because they have different robustness.** A shared
   artefact that affects both conditions equally cancels in the *difference* and does not cancel in
   the *level*. A differential claim can survive an instrument defect; an absolute rate cannot.
4. **Re-derive, don't replay, a cached fixture after fixing the instrument.** A fixture written by the
   broken harness encodes the broken shape, so replaying it reproduces the artefact even though the
   code is fixed.

```ts
// scripts/corpus-parity-harness.ts — the shape after the fix.
// ONE cut, from production's own helper, feeding BOTH the writer and the judged evidence.
const survivors = selectCitedSurvivors(verification.verified)
if (survivors.length === 0) return null
const persisted = toPersisted(survivors)   // no longer re-filters or re-slices

// …and the cached evidence is re-cut on load, because a pre-fix cache stored the uncapped list:
evidence = cached
  .filter((e) => topics.includes(e.topic))
  .map((e) => {
    const survivors = selectCitedSurvivors(e.survivors)
    return { ...e, survivors, persisted: toPersisted(survivors) }
  })
  .filter((e) => e.survivors.length > 0)
```

## Why This Matters

The whole point of the harness was to replace an assertion with a measurement — the discipline this
repo adopted after ENG-135 produced two retracted conclusions. An instrument that silently biases its
own output defeats that, and defeats it in the most expensive way: the number *looks* like evidence,
carries into a PR description, a Linear issue, and then into the scoping of follow-up work.

That was the live risk here. ENG-170's residual — the trials that still blocked — was handed to
ENG-171 as U8's calibration problem, with 54% recorded as the measured aligned rate. Had the artefact
gone unnoticed, ENG-171 would have started from a ceiling that was partly an artefact of the harness,
and would have spent its budget calibrating a judge against blocks the judge never actually caused.

What survived, and why the distinction in guidance #3 is not pedantry: **both conditions ran through
the same broken scaffolding**, so the 38% → 54% delta is sound — that is a real effect of the one
variable that changed. The absolute 54% is understated by an unknown amount, so it is recorded as a
**floor, not a ceiling**, in
[writer-and-verifier-must-read-one-corpus](../architecture-issues/writer-and-verifier-must-read-one-corpus.md).
Being precise about which half of the result survives is what let the PR keep its headline claim
instead of discarding the whole measurement.

There is also a structural reason this class of defect is easy to miss in review: reviewers read a
harness for *methodology* — is the evidence fixed, is the control judged every trial, is n≥3 — and
those were all correct here. Nobody reads a harness for the bug it is hunting.

## When to Apply

- Any bespoke script whose output is a rate, a pass count, or a benchmark that will be quoted as
  evidence — especially when it replicates production logic to stay faithful.
- Whenever production is refactored to single-source a decision (a helper, a shared cut, one
  validation path): grep for harnesses and scripts holding a copy, and point them at the helper.
- When a measurement is handed to downstream work as a baseline or a ceiling. State explicitly which
  numbers are differential and which are absolute, and note any known instrument artefact next to the
  number rather than in a commit message.
- When a harness caches a fixture to disk: after any change to how the fixture is built, re-derive or
  re-normalize on load.

Do **not** extend this to ordinary unit tests with mocked collaborators. Those have an independent
oracle — the assertion states the expected value directly, so a bug in the test surfaces as a
failure, not as a plausible number. This convention is about instruments that *emit* a measurement
rather than assert one.

## Examples

**The instrument defect, in one line.** Production and harness, before the fix — the writer's input
and the judged evidence come from two different cuts of the same list:

```ts
// production (src/lib/ai/research-topic.ts) — and, faithfully mirrored, the harness
const synthesisInput = buildSynthesisInput(topic, verification.verified)      // up to 8 sources
const persistedSources = verification.verified
  .filter((sv) => (sv.finalUrl || sv.candidate.url) && sv.candidate.title)
  .slice(0, 5)                                                               // judged: at most 5
```

After: one cut, one array, both consumers. `selectCitedSurvivors` lives in
`src/lib/ai/research-topic.ts:558`; `MAX_CITED_SOURCES` lives in `src/lib/content/source-budget.ts:46`
and is re-exported from `research-topic.ts:523`. The harness imports the helper rather than restating
it (`scripts/corpus-parity-harness.ts:108`, `:332-334`).

**How the two claims were re-reported.**

| Claim | Robust to the artefact? | How it is now recorded |
|---|---|---|
| production 38% → aligned 54% (the delta) | Yes — both conditions carried it equally | Kept as the headline result |
| aligned publish rate is 54% | No — understated by an unknown amount | Recorded as a **floor**; ENG-171 told not to quote it as a ceiling |
| controls blocked 100% | Yes — misattribution detection is independent of set size | Unchanged |

**The check that would have caught it, phrased as a review question:** *"This harness exists because
the writer and the gate might read different evidence. Does the harness give the writer and the gate
the same evidence?"* Asking that of the instrument, not just of production, takes one minute.

## Related

- ENG-275 / commit `7adf9f00` (PR #557, 2026-08-09) — the same "writer and gate read different
  evidence" defect recurring at the `pipeline.ts` seam two weeks later. Its diff is guidance #2 in
  the wild: fixing production meant patching two *other* harnesses holding their own copy of the cut
  (`scripts/enforcement-parity-recheck.ts`, `scripts/voice-fidelity-baseline.ts`). A copied cut
  drifts even after the bug it inherited is fixed.

- [llm-judge-verdicts-are-not-deterministic-measure-rates](llm-judge-verdicts-are-not-deterministic-measure-rates.md)
  — the measurement discipline this harness implements: fixed evidence, n≥3, control every trial,
  report rates. This convention is its complement: that one makes the *sampling* trustworthy, this
  one makes the *instrument* trustworthy.
- [writer-and-verifier-must-read-one-corpus](../architecture-issues/writer-and-verifier-must-read-one-corpus.md)
  — the defect being measured, including the set-level cause and the floor-not-ceiling caveat.
- [structural-test-guards-that-match-the-import-not-the-call](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — the sibling failure mode in guards rather than instruments: a check that looks right and verifies
  nothing.
- [deriving-from-a-constant-proves-provenance-not-truth](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md)
  — same family: a mechanism that appears to establish correctness while establishing something
  weaker.
- [a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from](a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md)
  — the sibling mechanism. That instrument was not defective by inheritance; it was independently
  blind, and its own non-vacuity gate certified the blindness rather than detecting it.
- [a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold](a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md)
  — the same question ("can the instrument produce that number for a reason unrelated to the
  variable?") asked of PRODUCTION rather than of a harness. There is no script to audit: the
  instrument is the loop's own acceptance rule, and the bad number is a durable enforcement record
  rather than a printed rate. Guidance #2–#4 above do not transfer; the thesis sentence does.
- ENG-170 / PR #458 — where both the defect and the instrument artefact were found; ENG-171 inherits
  the harness and the corrected framing.
