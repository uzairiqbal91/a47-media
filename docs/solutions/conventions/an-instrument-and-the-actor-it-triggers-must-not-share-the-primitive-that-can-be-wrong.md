---
title: "A measurement and the actor it triggers must not share the primitive that can be wrong — they agree perfectly with each other and both disagree with reality"
date: 2026-08-21
category: conventions
module: "src/lib/content/slop/sentences.ts, src/lib/content/slop/lens-constraints-rules.ts, src/lib/content/slop/enforce-constraints.ts, src/lib/content/writing-rule-count.ts"
problem_type: convention
component: service_object
root_cause: logic_error
resolution_type: documentation_update
severity: high
applies_when:
  - "one helper — a splitter, tokeniser, normaliser, parser — feeds both a metric that only records and an actor that edits; the metric can never contradict the actor, so their agreement is not evidence"
  - "adding a new counter or report on top of an existing enforcement path by reusing its measurement seam, so the new number silently inherits every boundary defect the old one already had"
  - "a per-unit rule (words per sentence, characters per line, items per block) is counted against prose a client guideline decorates — citation markers, footnote symbols, inline annotations land exactly where the boundary character is looked for"
  - "a splitter's boundary test requires a terminator immediately followed by whitespace, so any client-specific glyph sitting between the two merges units instead of separating them"
  - "the first production record from a new metric is about to be read as a defect rate — re-count the same stored text under a corrected primitive before filing anything on the number"
symptoms:
  - "the same real paragraph measures 1 sentence of 34 words with citation markers present, and 3 sentences of 17 / 9 / 8 words with the markers stripped"
  - "against the client's confirmed 20-word cap, three compliant sentences are recorded as one violation, and the record names the writer"
  - "the ENG-371 writing-rule counter's first production record was 2 breaches; re-counting the same stored body with markers treated as sentence ends left 0"
  - "on one real article the live enforceConstraints loop counted 9 sentence violations, ran 3 model passes rewriting the prose, and shipped an edited body — an unknown share of the 9 never existed"
  - "the passive counter and the live rewriting loop agree exactly, because measureLensViolations hands both of them the same splitSentences output"
tags:
  - measurement-instrument
  - constraint-enforcement
  - enforcement-loop
  - false-positive-gate
  - editorial-guideline
  - citations
  - sentence-splitter
  - eng-377
related_components:
  - "src/lib/content/slop/sentences.ts — splitSentences; the boundary needed a terminator immediately followed by whitespace, so a superscript marker between the two cancelled the split. FIXED in ENG-377 (2026-08-22); the marker run is now consumed as a closing delimiter. The hazard this doc describes is the SHARED PRIMITIVE, which is unchanged."
  - "src/lib/content/slop/lens-constraints-rules.ts:321 — measureLensViolations, the single seam both consumers read; the shared dependency lives here, not in either consumer"
  - "src/lib/content/writing-rule-count.ts:32 — countWritingRuleViolations, the ENG-371 counter that measures, records, and blocks nothing"
  - "src/lib/content/slop/enforce-constraints.ts:825 — scanPartitioned, the scan the LIVE rewriting loop actually calls, on every workspace"
  - "src/lib/content/slop/enforce-constraints.ts:794 — scanEnforceableViolations, the OFFLINE re-scan; reached only from replay and parity scripts, never from production, and bottoming out in the same primitive"
  - "src/lib/content/slop/lens-constraints-rules.ts:422 — the third consumer, reached from the detect-only anti-slop filter; non-mutating, and easy to miss when counting the blast radius"
  - "scripts/eng371-writing-rule-breach-report.ts — the read-only breach report, which inherits the same counts"
  - "Linear ENG-377 — shipped 2026-08-22 with a counted production before/after; docs/analysis/2026-08-22-eng377-splitter-before-after.md"
  - "Linear ENG-386 — the bracket-citation ([7], [^7]) variant, deliberately deferred: consuming `[` collides with markdown links"
---

# A measurement and the actor it triggers must not share the primitive that can be wrong

## Context

On 2026-08-21 the ENG-371 writing-rule counter shipped (PR #632). It is an advisory instrument: it
counts the two confirmed cap rules on the shipping body and records what it finds, and it explicitly
repairs nothing — `src/lib/content/writing-rule-count.ts:10` says so in the header ("⚠ MEASUREMENT
ONLY. Nothing here repairs, rejects or blocks"). It is wired at the pipeline seam,
`src/lib/automation/pipeline.ts:2183`.

Its first production record carried exactly two sentence breaches on a Daman Markets article, both
34 words against Daman's confirmed 20-word cap. Both were false. Re-counting the same stored body
with citation markers treated as sentence ends leaves **0 breaches**. Two for two, on day one.

The cause is one predicate. `splitSentences` (`src/lib/content/slop/sentences.ts:31`) ends a sentence
only when the terminator run — plus any closing quote or bracket — is immediately followed by
whitespace:

```ts
// src/lib/content/slop/sentences.ts:69-77
if (ch === '.' || ch === '!' || ch === '?') {
  let j = i
  while (j < text.length && '.!?'.includes(text[j]!)) j++      // the terminator run
  while (j < text.length && '"\'”’)]'.includes(text[j]!)) j++  // closing quotes / brackets
  const after = text.slice(j)
  const endsHere = j >= text.length || /^\s/.test(after)       // ← the whole rule
```

A superscript citation marker is neither a terminator nor a closing quote, so `after` begins with
`⁽`, `endsHere` is false, and the boundary is skipped.

That matters here because Daman Markets' editorial guideline **requires** a superscript marker after
every factual claim — stored in `editorial_guideline_versions` §15 `things_we_always_do`, marker
`confirmed by AM`, workspace `c662e7ca-c1d5-466a-b71a-d4bf0dcb1aab`. Their prose therefore reads:

> …in August 2026.⁽⁷⁾ The platform's busiest day generated $26.3 million in volume.⁽⁸⁾ Novig sued
> five states…

Measured today on that exact string:

| Input | Sentences found | Words per sentence | Verdict against Daman's 20-word cap |
|---|---|---|---|
| As published, with `⁽⁷⁾` `⁽⁸⁾` markers | **1** | **34** | 1 violation (34 > 20) |
| Identical text, markers removed | **3** | 17 / 9 / 8 | clean |

Three compliant sentences read as one violation. The house style the client confirmed is the thing
that defeats the measurement of the house style.

A second variant matters as much: `to detect."⁽¹²⁾ ` — the marker sitting *after* a closing quote.
The `"'”’)]` loop above already walked past the quote, so the marker still blocks the boundary. The
real rule is therefore **"a marker anywhere between the terminator and the whitespace"**, not "a
marker directly after the stop". Both variants had to be normalised before the article counted clean.

### The part that makes this a convention and not a bug report

The splitter has **two** consumers, and both reach it through the same function,
`measureLensViolations` (`src/lib/content/slop/lens-constraints-rules.ts:321`, which segments via
`sentencesOf` → `splitSentences` at `:220-225` and emits `sentence_length` at `:343-352`):

1. **The ENG-371 counter** — `src/lib/content/writing-rule-count.ts:32`. Measures and records.
   Refuses nothing.
2. **`enforceConstraints`** — through `scanPartitioned`, `enforce-constraints.ts:825`, called at
   `:1065`. **Rewrites client prose**, live on every workspace since 2026-08-08.
3. **The detect-only anti-slop filter** — `filter.ts:177` builds its lens rules via
   `makeLensConstraintRules`, which scans at `lens-constraints-rules.ts:422`. Non-mutating, and the
   consumer this doc's own first draft missed — which is the hazard demonstrating itself. Counting
   the consumers of a shared primitive is harder than it looks, and undercounting them is exactly
   how a "just fix the splitter" estimate goes wrong.

There is a fourth entry point that is **not** production, and it is the most uncomfortable one.
`scanEnforceableViolations` (`enforce-constraints.ts:794`) is exported but reached only from
`scripts/eng270-replay-rejections.ts`, `scripts/eng270-claim-check-remeasure.ts` and
`scripts/enforcement-parity-recheck.ts` — the scripts that **audit** the loop. The audit path and the
production path are different functions that bottom out in the same primitive, so the tooling built
to check the loop inherits the loop's blind spot: re-running the audit reproduces the same phantom
counts and reports agreement.

On real Daman article `content_outputs.3d560f06-1675-42a9-9920-565b5df1e9ec` (run
`0700000a-4d16-4822-bcee-cba062ae26ec`), `runs.metadata.constraint_enforcement` records 9 sentence
violations counted before the loop, **3 model passes** rewriting the prose, `outcome: improved`, and
an edited body shipped to the client. An unknown share of those 9 never existed.

Be exact about the chronology, because the tempting sentence here is false. The counter shipped
2026-08-21; the rewriter has been live since 2026-08-08. There was no two-week window in which the
two agreed — for thirteen days the rewriter ran with **no second witness at all**, and the counter's
first observation was also the first moment agreement was possible. The truth is worse than the
tempting version: from the instant a second consumer existed it corroborated the first, and it had
to, because they are the same walk over the same spans. That agreement carried no information on day
one and would have carried none on day four hundred.

**The splitter bug is now fixed** — **Linear ENG-377**, shipped 2026-08-22, behind the counted
production before/after this document's guidance #5 asked for
([`docs/analysis/2026-08-22-eng377-splitter-before-after.md`](../../analysis/2026-08-22-eng377-splitter-before-after.md)).

**Read the rest as a standing hazard anyway, not as a resolved incident.** The learning here was
never "superscript markers break the splitter". It is that one boundary definition feeds both the
instrument and the actor it triggers, so the two can never check each other — and that topology is
exactly as it was on 2026-08-21. The fix removed one wrong boundary; it did not add a witness. What
follows is how to handle the next one.

## Guidance

**1. N consumers of one instrument are not N witnesses.** Shared-instrument agreement is not
corroboration — it is a tautology wearing corroboration's clothes. The counter and the rewriter
matched exactly and were both wrong. There was in fact already a third consumer and an audit path
on the same primitive, and neither raised a doubt — because extra consumers of one instrument raise
confidence without adding a single bit of evidence. Before you treat "our two systems agree" as a
check, trace both back to the tokenizer, parser, normaliser, or fetcher they share; if the path
converges, you have one witness.

**2. Validate the check against the artifact, not against the other code that reads it.** The only
thing that surfaced this was re-measuring the same stored body under a *different* tokenisation and
comparing the two counts. That is the general move: take rows the instrument has already scored,
re-score them with the assumption in question changed, and diff. Unit tests written by the same hand
as the splitter encode the same blind spot; production rows do not.

**3. A house style is an adversarial input to your own tokenizer.** The marker was not noise, not a
paste artifact, not a model tic. It was mandated by the client's own confirmed guideline — the
system required the exact characters that defeated its measurement. Whenever a client contract,
brand rule, or format spec mandates characters inside prose (superscripts, footnote markers,
non-breaking spaces, RTL marks, inline HTML, emoji), assume every regex you own was written against
prose that lacks them, and go look. Note the irony worth keeping: `enforce-constraints.ts:31` already
names "citation/superscript markers" as furniture the fidelity gate must preserve. One half of the
file knows these characters exist; the half that counts sentences does not.

**4. An advisory instrument makes a silent actor visible — that is worth shipping on its own.** The
rewriter had been editing real client prose on this miscount since 2026-08-08 with nothing to say
so: it repairs and moves on, and a repaired piece looks like a good piece. The counter's only power
is to *record*, and that is precisely what exposed the error within one production run. Adding a
recording surface beside a mutating one has diagnostic value independent of whatever the recorded
flag is for. If you have a loop that silently corrects, the cheapest instrumentation is a second
pass that writes down what it would have corrected and does nothing.

**5. Do not hot-fix a shared instrument.** Changing sentence boundaries changes what the live
rewriter does to every client's prose — how many violations it sees, how many model passes it spends,
which spans it quotes, and whether `outcome` lands on `improved` or `original-kept`. A splitter fix
is a behaviour change to a live editing loop, so it needs its own before/after measurement over real
stored bodies: counts per rule, per workspace, before and after, plus the enforcement outcomes the
new counts would have produced. This repo has already paid for that treatment once — ENG-270, where
23 of 26 apparent rejections turned out to be the loop's own sentence split. Use the same shape here.

**A note on the consolidation that got you here.** `lens-constraints-rules.ts:55-63` argues, correctly,
for one canonical splitter: an earlier revision hand-rolled a second one and the two disagreed
invisibly. Consolidating was the right call, and it does not follow that the fix is a second splitter.
What consolidation does is trade a *disagreement* failure for a *shared blind spot* failure, and the
second kind is quieter. The mitigation for a shared blind spot is not redundancy — it is a corpus
test against real client prose, including the prose of the clients whose style is unusual.

## Why This Matters

The blast radius is not the advisory flag; it is the live rewriter behind it. `enforceConstraints`
spends model passes and replaces client bodies. Every phantom violation is a real edit to prose a
client is paying for, made to satisfy a rule that was never broken, and none of it is visible in the
output — a rewritten piece and a correctly-written piece look identical to a reader.

The error is not even one-directional. `measureLensViolations` counts sentences per paragraph as well
as words per sentence (`lens-constraints-rules.ts:333-342`). Collapsing three sentences into one
therefore *over*-counts `sentence_length` and *under*-counts `paragraph_length` on the same
paragraph. (That second direction follows from the code and has not been measured yet — do not quote
it as a finding.)

Keep the scale honest, because it argues for care rather than alarm. Across all 1,755 current
production outputs, a naive marker-after-stop normalisation removes only **1 of 62** recorded
sentence breaches, and only 39 current outputs carry markers at all. The damage is concentrated on
the one client whose house style mandates markers — who is also the only production workspace with
both writing rules confirmed. That is the shape to expect from this class of bug: near-invisible in
aggregate, near-total for the one client it hits, and the client it hits is the one who was most
specific about what they wanted.

## When to Apply

- **Before shipping a second consumer of an existing measurement helper.** Ask what would falsify the
  helper, and note that the new consumer cannot be the answer.
- **When a counter and an actor share a helper** — a metric and the loop that acts on the metric, a
  linter and its autofixer, a detector and its remediator. Their agreement is structural, so plan a
  third source of truth that is the artifact itself.
- **When a client's confirmed style mandates characters inside prose.** Run the instrument over that
  client's real published output before believing any number it produces about them.
- **Before "just fixing" a tokenizer, parser, or normaliser that sits under a live mutating loop.**
  The fix is a behaviour change; measure it like one.
- **Not this**: this is not an argument for duplicating instruments, and not an argument against
  advisory-only flags. The advisory flag is the hero of this story.

## Examples

**The predicate that fails, reduced to its essentials** (`src/lib/content/slop/sentences.ts:69-77`):

```ts
while (j < text.length && '.!?'.includes(text[j]!)) j++       // terminators
while (j < text.length && '"\'”’)]'.includes(text[j]!)) j++   // closing quotes/brackets
const endsHere = j >= text.length || /^\s/.test(text.slice(j))
// '⁽' is in neither set, so `endsHere` is false and the sentence never ends.
```

**The two variants that both had to be normalised:**

```
…in August 2026.⁽⁷⁾ The platform's…      marker directly after the stop
…hard to detect."⁽¹²⁾ The rule…          marker after the CLOSING QUOTE
```

**Reproduce the mechanism in under a minute** — this is the artifact-level check that guidance #2
asks for, in its smallest form:

```ts
import { splitSentences } from '@/lib/content/slop/sentences'
const strip = (s: string) => s.replace(/[⁽⁰-⁹¹²³⁾]+/g, '')
splitSentences(body).length          // marker-bearing Daman prose: collapses
splitSentences(strip(body)).length   // same prose, markers removed: splits
```

Run against marker-bearing prose today, the first line reports one span where the second reports
three (and, for the closing-quote variant, one where the second reports two).

Keep the two counts on that article apart, because they are measurements of different strings and a
reader who merges them cannot reproduce either:

| Count | String measured | As counted | After normalising markers |
|---|---|---|---|
| The loop's pre-repair count | the writer's ORIGINAL body, in `runs.metadata.constraint_enforcement.originalText` | 9 | not measured |
| The counter's stored record | the SHIPPING body, after the loop's three passes | 2 | **0** |

The 2 → 0 result is measured. The 9 is the loop's own count on text it then rewrote; how many of
those nine were phantom has not been established, and the ticket asks for exactly that number.

**The topology to look for, stated once so it is recognisable elsewhere:**

```
splitSentences  (src/lib/content/slop/sentences.ts:31)
      ├── measureLensViolations  (src/lib/content/slop/lens-constraints-rules.ts:321)
      │       ├── countWritingRuleViolations  → records            (writing-rule-count.ts:32)
      │       ├── scanPartitioned             → REWRITES prose     (enforce-constraints.ts:825 ← :1065)
      │       ├── makeLensConstraintRules     → records            (lens-constraints-rules.ts:422 ← filter.ts:177)
      │       └── scanEnforceableViolations   → AUDIT scripts only (enforce-constraints.ts:794)
      ├── filter.ts        (two call sites, one on post-deterministic text)
      ├── em-dash.ts
      └── rules.ts         (three call sites)
```

Four arrows out of one box is not four witnesses. It is one witness, quoted four times — and one
of the quotations is the audit.

The three extra branches are **not** part of this learning's claim — none was assessed for marker
sensitivity, and none is asserted here to be wrong. They are named because they change what "just fix
the splitter" costs: a boundary change is felt by every branch, so the before/after measurement
guidance #5 asks for has to cover all of them, not only the two that motivated the ticket.

**Status:** the marker boundary was fixed in **ENG-377** (2026-08-22) and it did ship with the
before/after measurement guidance #5 asks for — the counted result is
[`docs/analysis/2026-08-22-eng377-splitter-before-after.md`](../../analysis/2026-08-22-eng377-splitter-before-after.md).
Across 1,756 current production outputs it removed 43 phantom sentence flags and newly surfaced
**5** genuine enforcement targets, all on one workspace. **The shared-primitive hazard is unchanged
and live:** the six consumers still read one boundary definition, and the fix's own validation had a
witness population of exactly one stored counter row, which is why it also shipped a fixture probe
table run against both the old and the new logic. Treat the next boundary change the same way.


## Related Learnings

Each of these was read and its relationship checked, not inferred from its title.

- [`a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — **the closest match on root cause, and the generalisation this is a live instance of.** There a bespoke harness copied production and inherited the defect it existed to detect; here production code shares a primitive with the actor it governs. Its first practice — audit the instrument before believing its output — is the same practice, one level in.
- [`an-instruction-must-state-the-same-number-its-check-counts-against.md`](an-instruction-must-state-the-same-number-its-check-counts-against.md) — **the closest sibling, and a complement rather than a duplicate.** Same seam, same week, same symptom vocabulary: a manufactured violation recorded against a writer who obeyed the rule. It is about **two derivations of one number** disagreeing, and its fix is to single-source the number. This one is about **one derivation of the countable unit** being wrong for both consumers, where single-sourcing is what created the exposure. Read together: agreeing on the number is necessary and not sufficient, because both sides can still count the wrong things.
- [`a-gate-that-refuses-the-repair-it-licenses.md`](../logic-errors/a-gate-that-refuses-the-repair-it-licenses.md) and [`narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md`](../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md) — the ENG-270 pair, and the precedent that this subsystem's own counts have been measured wrong before: 23 of 26 comparator rejections were the loop refusing its own sentence split. Those are about the comparator; this is about the splitter underneath it. They also supply the reason this is dangerous rather than merely noisy — the loop repairs, so a phantom count becomes a real edit.
- [`an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md) — the pattern the ENG-371 counter copies verb for verb, and the reason the blast radius is asymmetric: the recording consumer refuses nothing, so its errors cost attention; the rewriting consumer costs prose.
- [`writer-and-verifier-must-read-one-corpus.md`](../architecture-issues/writer-and-verifier-must-read-one-corpus.md) — **the mirror image, and the best contrast pair.** ENG-170: the writer and the gate read two *different* renderings and the gate refused correct work. That argues for sharing a source; this argues that sharing one is not a check. Both are true, and the resolution is that a shared source needs external validation precisely because it removed the disagreement that used to serve as one.
- [`a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md`](a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md) — the prevention rule this borrows: a check drawn from the same assumptions as the thing it checks cannot find the assumption.
- [`a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md`](a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md) — same family (a headline number that is an artifact of its instrument), different mechanism. Link, do not lean on.

## Docs and comments this falsifies

All three were carried into **ENG-377** and CORRECTED there on 2026-08-22, in the same change as the fix:

1. **`src/lib/content/slop/sentences.ts`** — the module's own risk assessment: *"a mis-split sentence produces a flag that a guard refuses, not an edit that lands in the wrong place."* True when written (ENG-126); untrue since 2026-08-08, when `enforceConstraints` began landing edits. ✅ Header rewritten: it now says a boundary change here is a production change to a live rewriter, and names the measurement a future one has to run.
2. **`a-registered-rule-is-not-a-rule-that-can-act.md`** — carried *"a rule that COUNTS words in a sentence has no corpus and so no false-positive rate to inherit."* ✅ Corrected in place, and deliberately NOT withdrawn by the fix: the class of argument stays false with a correct splitter. Same correction applied to the identical claim in `src/lib/content/slop/config.ts`.
3. **`docs/analysis/2026-08-07-enforcement-parity-recheck.md`** — its gate numbers come from a script that imports `measureLensViolations` and `splitSentences` directly, so every violation count in it was produced by the pre-fix instrument. ✅ Annotated at the top of the file; the numbers are left as written, because they are a record of what that run measured.
