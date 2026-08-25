---
title: "A registered rule is not a rule that can act — check each one against the config production will use"
module: "src/lib/content/slop, src/lib/lens/writer-constraints.ts"
date: "2026-08-07"
problem_type: convention
component: service_object
severity: high
applies_when:
  - "exempting rules, flags, or feature entries from a global off-switch (detect-only, dry-run, shadow mode) so they take effect for the first time"
  - "a rule's behaviour depends on thresholds or flags supplied by a caller, and you are about to assert the rule is active"
  - "you wrote a local constant with the same shape as one the module already exports, and tested against yours"
  - "a downstream stage selects which flags to act on, so emitting a flag is not the same as the flag being actionable"
tags:
  - detect-only
  - enforcement
  - anti-slop
  - duplicate-constant
  - eng-245
  - silently-does-nothing
related_components:
  - "src/lib/content/slop/filter.ts — selectSentencesToRewrite decides which flags reach the rewriter"
  - "src/lib/content/slop/config.ts — SHIPPED_SLOP_CONFIG.detectOnly is the global off-switch"
---

# A registered rule is not a rule that can act

## Context

ENG-245 added four lens-derived constraint rules to the anti-slop catalogue — sentence length,
paragraph length, body questions, body exclamations — and proposed exempting them from
`SHIPPED_SLOP_CONFIG.detectOnly`, the switch that keeps every rule observing and editing nothing.

The argument for the exemption was sound and survives in `config.ts`: the 27 existing patterns are
detect-only because they were scored against a contaminated human corpus, and that argument is about
**learned classification**. A rule that *counts* words in a sentence has no corpus and so no
false-positive rate to inherit.

**⚠ That licensing argument was falsified on 2026-08-21.** A counting rule has no *learned*
corpus, but it inherits the false-positive rate of the primitive it counts over. `splitSentences`
(`src/lib/content/slop/sentences.ts`) used to end a sentence only where the terminator was
immediately followed by whitespace, so a client whose confirmed house style puts a citation marker
after the full stop had three compliant sentences measured as one long violation — and the live
rewriter edited their prose on it. See
[an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md](an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md).

**That splitter bug is FIXED (Linear ENG-377, shipped 2026-08-22)** — the boundary now consumes a
superscript marker run, and the change shipped behind a counted production before/after
([`docs/analysis/2026-08-22-eng377-splitter-before-after.md`](../../analysis/2026-08-22-eng377-splitter-before-after.md)).
**The falsification is not withdrawn by the fix.** What was falsified is the class of argument —
"it counts, therefore it has no false-positive rate" — and that stays false with a correct splitter,
because the next wrong boundary buys the same wrong edits. The rest of this document — the three
inertness mechanisms and the enumeration check — stands unchanged. The code carrying the same claim
(`src/lib/content/slop/config.ts`, the `detectOnly` block) was corrected in the same change.

What did not survive was the claim that flipping the switch would *do* anything. Review found that of
the four rules the exemption would have enabled, **exactly one could act**. The PR would have shipped
the precise failure the exemption was written to prevent — the unit looking done while doing nothing —
plus the cost of paid model rewrites on the one rule that did route.

## Guidance

**Before exempting anything from a global off-switch, verify each item can act under the configuration
production will actually use — not the configuration your test supplies.**

**And ask the converse before shipping any UI that writes configuration.** This document guards the
direction where a rule looks live and does nothing. The opposite direction is worse: on 2026-08-17 a
pre-fill made it one click to populate a field group whose *presence* — not its value — armed a
checker that had never run for any client, and whose repair throws away the article. The same tree
that leaves rules inert by data also makes a single operator confirmation sufficient to arm them.
So for a pre-fill, default, or nudge, verify what pressing the button **enables**, not just what it
stores. See
[`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md).

Three independent reasons a registered rule can be inert, all present here at once:

**1. A downstream selector drops its output.** `lens-paragraph-too-long` emits a whole-paragraph span.
The rewriter only ever receives flags it can locate inside a single sentence:

```ts
// src/lib/content/slop/filter.ts:114
function sentenceFor(spans: readonly SentenceSpan[], flag: SlopFlag): SentenceSpan | undefined {
  return spans.find((s) => flag.start >= s.start && flag.end <= s.end)
}
```

A paragraph span is never contained by one sentence, so `selectSentencesToRewrite`
(`filter.ts:125`) skipped it on every input. Emitting a flag is not the same as the flag being
actionable.

**2. Its behaviour is off at the defaults it is registered with.** Two of the four are gated on flags
that default false:

```ts
// src/lib/lens/writer-constraints.ts:736 (HOUSE_DEFAULT_CONSTRAINTS, :733)
forbidBodyQuestions: false,
forbidBodyExclamations: false,
```

Both rules return `[]` unconditionally at those defaults.

**3. Nothing supplies the values that would switch them on.** The rules read per-client thresholds
from a `lensConstraints` field threaded through `filterText`. At ENG-245, grepping the tree for that
field returned `config.ts`, `filter.ts`, `lens-constraints-rules.ts` and its test — and no production
caller; `pipeline.ts` did not pass it. (CLOSED by ENG-250: `src/lib/automation/pipeline.ts:1604` now
passes `lensConstraints: writerConstraints.constraints` on the text arm, from the one per-artifact
`resolveWriterConstraints` resolution, and `pipeline-slop-filter.test.ts:211` pins the forward. The
grep is still the check; it just returns a caller now.)

### The root cause of the missed check

The author wrote a local `HOUSE_CONSTRAINTS` constant for the new module while an equivalent
`HOUSE_DEFAULT_CONSTRAINTS` was already exported from `writer-constraints.ts`. The local copy set both
prohibition flags `true`; the real one sets them `false`. Every test passed, because the tests
supplied the local shape.

**A duplicated constant does not merely risk drift — it silently changes what your tests are testing.**
The reuse rule is usually argued on maintenance grounds; here the cost was a wrong conclusion about
whether shipped code would run.

## Why This Matters

The failure is invisible in exactly the way this repo keeps paying for. Nothing 500s, no test fails,
the feature appears in the catalogue, and the config diff reads as a deliberate enablement. The only
observable is that output never changes — which is indistinguishable from "the rules found nothing to
fix."

The Problem Frame for this plan records the same shape from the other direction: the guideline set
sentence case, the detector found five title-case headings *with exact offsets*, and all five shipped.
Three mechanisms knew the rule and none acted. An exemption that enables three inert rules would have
made that four.

## When to Apply

Run this check whenever you are switching something on for the first time:

- **Enumerate each item the switch enables and name what makes it act.** Not "these rules are now
  enabled" — for each one, the input that produces output and the consumer that acts on it.
- **Trace one real input end to end per item.** From detection through every selector between the rule
  and the effect. A flag that no downstream stage accepts is not enabled.
- **Check the defaults the item is registered with, not the ones your test passes.** If they differ,
  your test is describing a configuration that does not exist.
- **Grep for a production caller of any value the behaviour depends on.** A threaded parameter with no
  caller means the feature runs on defaults forever.
- **Prefer the module's exported constant over a local one of the same shape**, and if you must write
  a local one, diff it against the export before trusting a test that uses it.

The honest outcome when items fail this check is to ship them observing-only with a written list of
what enabling them must close first — which is what ENG-245 did. `lens-constraints-rules.ts` carries
that list.

## Examples

**What was proposed:**

```ts
detectOnly: PATTERN_IDS.filter(
  (id) => !(LENS_CONSTRAINT_PATTERN_IDS as readonly PatternId[]).includes(id),
)
```

Four rules enabled; one functional.

**What shipped** (`src/lib/content/slop/config.ts:94` — unchanged after ENG-250 turned enforcement on):

```ts
detectOnly: PATTERN_IDS,
```

Every pattern observing *in the filter*, with the reasoning and the known-gaps list recorded in the
comment above it so the next attempt starts from what has to be closed rather than from the argument
that was already won. The next attempt did exactly that, and the comment now records the further
reason this literal never moved: emptying `detectOnly` for the four would ADD the broken span-rewriter
path on top of the annotation loop, so keeping them here is what keeps that path closed (KD15).
