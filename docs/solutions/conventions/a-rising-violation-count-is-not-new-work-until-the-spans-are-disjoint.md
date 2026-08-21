---
title: "A rising violation count is not new work until the spans are disjoint"
date: "2026-08-22"
category: "conventions"
module: "scripts/eng377-splitter-before-after.ts, docs/analysis/2026-08-22-eng377-splitter-before-after.md, src/lib/content/slop/sentences.ts, src/lib/content/slop/enforce-constraints.ts, src/lib/content/slop/lens-constraints-rules.ts"
problem_type: "convention"
component: "testing_framework"
root_cause: "missing_workflow_step"
resolution_type: "documentation_update"
severity: "high"
applies_when:
  - "a deployment gate is phrased as \"how many violations does this newly surface?\" over a change to the primitive a live actor already scans with — the raw delta answers a different question than the gate is asking"
  - "changing a boundary, tokeniser, splitter or normaliser that a rewriting, blocking or refunding actor consumes, so the same prose can be re-counted without any new prose being reached"
  - "one long merged flag can legitimately become several short ones, so a count can rise by five while the text under it is byte-identical to what was already annotated"
  - "the violation records carry positions — a start and an end offset — which is what makes the old and new sets comparable as ranges rather than as totals"
  - "deciding between shipping to all workspaces and using a staged-rollout lever, where a headline count that reads as a spike would park the decision or force an escalation"
symptoms:
  - "The naive gate number was 103 newly surfaced enforceable violations across production, which reads as a spike and would have stopped the merge"
  - "98 of the 103 overlapped a span the old splitter had already flagged — one 71-word merged flag becoming the six real sentences inside it, pointing the rewriter at exactly the same text"
  - "Only 5 fell on prose no old violation covered; all 5 were paragraph_length (5 sentences against a confirmed 4-sentence cap), all on one workspace, and all verified genuine by reading the stored prose"
  - "Adding the two kinds together produces a number that is arithmetically correct and decision-useless — the re-segmented 98 and the disjoint 5 answer opposite questions"
  - "The count that actually bounded the risk was not violations at all: 1 row went clean → non-clean and 2 went non-clean → clean, so the rewritten population SHRANK by one out of 424"
  - "Net enforceable violations across all measured rows fell by 10, so the loop does less work after the fix — the direction the headline count implied was backwards"
tags:
  - "measurement"
  - "deployment-gate"
  - "span-overlap"
  - "re-segmentation"
  - "constraint-enforcement"
  - "enforcement-loop"
  - "sentence-splitter"
  - "blast-radius"
  - "eng-377"
related_components:
  - "scripts/eng377-splitter-before-after.ts — the before/after harness; freshOverlapping / freshDisjoint is the discriminator, computed as `v.start < o.end && o.start < v.end` against the OLD enforceable spans, and the two are deliberately never summed"
  - "docs/analysis/2026-08-22-eng377-splitter-before-after.md §5 — the KD4 gate table and the PROCEED decision recorded on the partitioned number, not the raw one"
  - "src/lib/content/slop/enforce-constraints.ts — the live rewriting loop this gate protects; it returns 'clean' and calls no model at zero enforceable violations, which is why the clean → non-clean row count is the risk measure"
  - "src/lib/content/slop/lens-constraints-rules.ts — measureLensViolations, the seam that emits the positioned violations the overlap test depends on"
  - "src/lib/content/slop/sentences.ts — splitSentences, the boundary the change moved; a terminator needed whitespace immediately after it, so a citation marker cancelled the split"
  - "docs/solutions/conventions/an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md — the same ENG-377 session's other learning, about the shared primitive; this doc is the gate-metric half"
  - "docs/solutions/conventions/a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md — the sibling rule that a headline count must be partitioned before it is read as a defect rate"
  - "docs/solutions/conventions/a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md — the same subsystem's earlier lesson that a before/after count is meaningless unless both scans look at the same window"
---

# A rising violation count is not new work until the spans are disjoint
## Context

ENG-377 moved one boundary. `splitSentences` ended a sentence only when whitespace followed the
terminator run plus any closing quote or bracket, so a superscript citation marker sitting between
the stop and the space cancelled the split. Daman Markets' confirmed §15 guideline mandates a marker
after every factual claim, so their prose reads `…in August 2026.⁽⁷⁾ The platform's…`, and three
compliant sentences of 17 / 9 / 8 words measured as one 34-word violation of a confirmed 20-word cap.
The fix adds `CITATION_MARKER_CHARS` (`src/lib/content/slop/sentences.ts:43`) into the single closing
run the boundary test consumes (`:46`, applied at `:107-111`).

That is a two-line change to a small module, and it could not ship as one. Six consumers read those
boundaries, and one of them is not an instrument at all: `enforce-constraints.ts` spends Sonnet
passes **rewriting real client articles on every workspace**, and has since 2026-08-08. It returns
`'clean'` and makes no model call only when the enforceable count is zero
(`src/lib/content/slop/enforce-constraints.ts:1083`). The module's own header now says so in place of
the assessment ENG-377 falsified — that a wrong boundary "only ever produces a flag that a guard
refuses" (`sentences.ts:8-19`). A boundary change here is a production change to a live editor, and
the header now names the measurement the next one owes: *both directions counted before it ships*.

So the deploy was gated on a projection: **how many enforcement-triggering violations does this newly
surface?** `scripts/eng377-splitter-before-after.ts` answered it read-only across every current
production output — 1,756 rows in the pinned window, of which 424 are measurable (1,210 non-text,
122 with no resolvable article body, 0 unbindable), and 29 carry a marker anywhere in the body.

**The naive answer very nearly read as a spike.** Counting newly-present enforceable violations by
span identity gives **103**. Against 424 measurable rows on a loop that costs money and edits paid
prose, 103 new editing targets is a number that stops a merge.

**Where the gate's phrasing came from, and why nobody caught it earlier (session history).** The
gate was not an afterthought — a planning-session reviewer noticed the fix cuts both ways, and the
plan records the reasoning as KD4: *"splitting merged sentences raises paragraph sentence-counts, so
the live rewriter would begin editing newly surfaced paragraph-length flags on day one."* Correct,
and it went in as a **single count**.

What makes that worth recording is that the same plan already had the decomposition discipline —
pointed the other way. KTD5 governs the violations the fix *removes*: *"The pass counterfactual is
**two numbers, not one**. Exact: rows where the fixed splitter takes the enforceable count to zero…
Informational: rows whose enforceable count shrinks but stays nonzero… with no exact pass claim."*
That is precisely the "don't state a number you cannot support" move — applied to one direction only.
The mirror requirement, R6, asks for *"violations that disappear and violations newly surfaced"*, one
number each. The refusal to fake precision was written down, and then not mirrored.

So the 103 → 5 reduction happened at the gate, by reading each candidate as prose, rather than by the
instrument. It worked because five is small. It is the un-generalised step this document generalises.

It was the wrong number, twice over.

**First split: 98 of the 103 are re-segmentation, not new territory.** A 71-word merged span becoming
six real sentence flags raises the count by five while pointing the rewriter at *exactly the same
text*. The loop was already annotating that prose; it is now told the truth about it. Only **5** fall
on prose no old violation covered — all `paragraph_length`, all measured 5 against a confirmed
4-sentence cap, all on the one workspace, and all five read against the stored body and confirmed
genuine. That is the number the gate is about.

**Second split, and the sharper one: violation counts were still the wrong unit.** What determines
risk is whether the actor runs at all. Measured: **1** row goes clean → non-clean (the loop would
newly call the model), **2** go non-clean → clean. The rewritten population *shrinks by one*, out of
424. A gate reading "103 new violations" and a gate reading "net −1 pieces touched" describe the same
change and imply opposite decisions.

The recorded verdict was PROCEED, unstaged — `CONSTRAINT_ENFORCEMENT_WORKSPACES` was left at `'*'`
rather than used as a rollout lever (`docs/analysis/2026-08-22-eng377-splitter-before-after.md` §5).
Day one paid it back: ten minutes after the cutover deploy, the first Daman article recorded **1**
sentence-length breach and it was genuine — a real 21-word sentence against the 20-word cap, itself
ending in a marker. Re-counting that same stored body with the frozen pre-fix splitter yields **7**.
Six of seven were phantom.

## Guidance

**1. Before quoting a projection, write down which question it answers.** "New violations", "rows
whose flag count rose" and "rows the actor starts touching at all" are three different numbers off
the same measurement, and on ENG-377 they were 103, 9 and 1. (A fourth — model calls added — is not
one of them: one newly non-clean row licenses *up to* the pass cap, and recovering the true
counterfactual pass count was explicitly out of scope. Do not quote a number the measurement
disclaims.) Any of them can be
labelled "the blast radius". Name the decision first — here, *does the rewriter begin editing prose it
was not editing?* — then derive the number that answers it, rather than reporting the count that falls
out of the diff most easily.

**2. When an instrument re-segments, split new flags by span overlap.** The discriminator is
mechanical and needs no judgement: take the violations present after and absent before by exact
`(kind, start, end)` identity, then ask whether each one's `[start, end)` overlaps **any** old
violation's `[start, end)`.

```ts
// scripts/eng377-splitter-before-after.ts:351-358
const oldSpans = maskOld.enforceable.map((v) => ({ start: v.start, end: v.end }))
const freshOnly = maskNew.enforceable.filter(
  (v) => !maskOld.enforceable.some((o) => o.kind === v.kind && o.start === v.start && o.end === v.end),
)
const overlapsOld = (v: LensViolation) => oldSpans.some((o) => v.start < o.end && o.start < v.end)
const freshOverlapping = freshOnly.filter(overlapsOld).length
const freshDisjoint = freshOnly.length - freshOverlapping
```

Overlap ⇒ the same prose, re-cut. Disjoint ⇒ territory the actor could not previously reach. Note the
identity test uses `kind` and the overlap test does not: a `paragraph_length` flag landing inside a
span the old splitter flagged as `sentence_length` is still the same prose.

**3. Report the two apart, and never their sum.** The harness prints `freshOverlapping` and
`freshDisjoint` on separate lines (`:587-591`) and the code comment says why: "so they are never
added together" (`:350`). The 103 in this document is a sum the tool deliberately refuses to compute,
because printing it invites exactly the reading that nearly stopped the merge. If your report has a
line the decision must not be made on, do not print that line.

**4. For an actor, count invocations, not findings.** The loop's cost and its risk are per *piece*,
not per violation: it either runs on a body or it does not. So the numbers the gate turns on are
rows crossing zero in each direction — `enforceableOld === 0 && enforceableNew > 0` and its mirror
(`:576-584`). This is also what any downstream exposure argument needs: on ENG-377 the claim-check
parity tripwire fired, and the debt was answered with "the rewritten population shrinks by one", not
with an argument.

**5. Both directions, per row, never netted.** A row that loses one violation and gains another must
appear in both the "gone" and the "new" column; netting it to zero hides the direction the gate is
about (`:485-487`). The same rule governs the spot-check population: enumerate every row with **any**
new violation, not the rows whose net count rose, because "a row that clears three phantom flags and
gains one real one is invisible to `surfaced`, and that one real flag is exactly what the gate is
looking for" (`:605-607`).

**6. Read the disjoint set as prose. It is small enough by construction.** Five is a number a human
can check. The check is not "is the count plausible" but "is this paragraph genuinely five sentences
against a cap of four" — read against the stored body, one at a time; §6 of the harness prints all of
them in full for exactly that. A discriminator that leaves you with 5 items to read has done its job;
one that leaves 103 has not.

**7. Confirm the projection against production within a day, with a script rather than an
intention.** R8 was originally a Definition-of-Done line with no owning unit, which is how a check
gets "satisfied by inference". It became `scripts/eng377-r8-post-deploy-check.ts`, which re-derives
each recorded breach from the stored body and requires two separate things: that the quoted span
still **exists** in the body, and that it is still **over the cap** when re-measured. Comparing
totals alone passes on a body the check never read. State up front what a PASS cannot say — this one
reads recorded flags, so a breach the counter *missed* is invisible to it; that direction is bounded
by the before/after tables, not by R8.

**8. Freeze the real modules, not a copy of the logic.** The "before" arm needs the pre-fix primitive
running through the *actual* read paths. `scripts/eng377-frozen/` holds `sentences.ts` plus the three
modules that hardwire its import (`lens-constraints-rules.ts`, `rules.ts`, `em-dash.ts`), with
`./sentences` still resolving relatively — to the frozen splitter — and **every other import
repointed at `@/`** so the copy shares one definition of catalogue, protected ranges, rules and
writer constraints with production. Its header states the reason: *"this module hardwires its
splitter import, so a copy of the boundary logic alone could not drive the real read path"*
(`scripts/eng377-frozen/lens-constraints-rules.ts:1-17`). It also states the expiry: *Do not "keep it
in sync" — a frozen copy that drifts is not frozen.*

**9. Pin a fixture probe against the OLD logic before you move the boundary.** Post-fix agreement
among six consumers of one primitive is one witness quoted six times. So 18 fixtures were run through
the pre-fix splitter *first* and their spans pinned as literals, then asserted in both directions
against the new logic: no pre-existing boundary may disappear, and only the marker fixtures may gain
one (`src/lib/content/slop/lens-constraints-rules.test.ts:410-469`). Ten of the eighteen are
`gains: false` — including three marker cases that must **not** split — which is what stops the table
going inert: revert the marker charset and every `gains: true` row fails the same assertion from the
other side.

**10. Do not hand-pick the consumers you measure.** Rather than the three found by grep, the harness
runs the whole 31-rule `scanText` under both boundary rules, so a rule whose boundary dependence
nobody enumerated shows up by construction (`:211-218`). Result: **2 of 31** move; the other 29 are
byte-for-byte identical on every measured body. The feared wide blast radius was empty — but that is
a measured finding, not the assumption it would have been.

**11. Mark the cutover so pre-fix and post-fix records never pool.**
`CONSTRAINT_ENFORCEMENT_VERSION` went 4 → 5 (`enforce-constraints.ts:185`) even though a v4 and a v5
record carry identical fields — the bump is about the *instrument*, so a v4 row reads as "counted
with the pre-ENG-377 splitter". Where a record has no version field (the ENG-371 counter's), the
cutover is a pinned instant instead, and it is the **deployment READY** instant, not the merge
instant: the merge does not change what production runs.

## Why This Matters

The whole point of gating a shared-primitive change on a projection is that the primitive feeds an
actor. If the projection is ambiguous, the gate is theatre in either direction:

- **Read high, the change does not ship.** 103 "new violations" would have escalated a fix whose real
  effect was −10 enforceable violations and −1 rewritten pieces, leaving a live loop spending model
  passes on phantom flags — 9 rows and 23 recorded passes ran against phantom-inflated counts
  (§4 of the analysis), and on day one alone 6 of 7 recorded breaches on a single article were
  artefacts.
- **Read low, a real change ships unexamined.** The same measurement could have reported "net
  enforceable −10, ship it" and never noticed the 5 paragraphs the loop would begin editing for the
  first time. Netting is what hides that, which is why both directions are reported per row.

The asymmetry is what makes the discriminator worth the code. Re-segmentation of prose the actor was
already pointed at is near-free: same text, better description of it. Prose the actor could not
previously reach is a genuine behaviour change on a client's paid output. Those two things have the
same shape in a naive diff and completely different costs.

And the unit matters more than the count because the actor's decision is binary. Handing the loop
eight violations instead of three changes the annotation it sees; handing it one instead of zero
changes whether a client's article gets rewritten at all — and whether it reaches the claim check
having been rewritten. A projection that never crosses that boundary is reporting on annotation
verbosity, not on production behaviour.

Finally: this is a measurement convention, not a topology fix. The hazard that put ENG-377 in the
tree — one boundary definition feeding both an instrument and the actor it triggers, so the two can
never check each other — is unchanged, and is documented separately in
[`an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md`](an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md).
The fix removed a wrong boundary; it did not add a witness. This document is about counting a change
to that shared primitive honestly, which is the thing you have to do *because* the topology is still
what it is.

## When to Apply

- **Before changing any segmentation, tokenisation or normalisation primitive that sits under a
  mutating loop** — a splitter, a chunker, a slug/ID normaliser, a diff hunk boundary, a
  rate-limit window. Ask what the actor's invocation predicate is, and count that.
- **Whenever a fix re-partitions existing findings** rather than adding a new detection. Linters
  changing node granularity, dedup keys changing shape, alert grouping windows changing width — all
  produce a count delta dominated by re-segmentation, and the overlap test separates it out.
- **When a projected number is about to gate a merge.** If the number cannot survive the question
  "what decision changes if this doubles?", the number is not yet the right one.
- **When the "before" arm is the current tree's own code.** You cannot measure before and after with
  one module in the import graph; freeze the real modules and repoint everything except the primitive
  under test.
- **When a change alters what an instrument records but not what it records into.** Bump a version
  field or pin a deploy instant so the two eras are never averaged.
- **Not this:** none of this argues for a smaller change or for staging a rollout by default. On
  ENG-377 the measured answer was "ship to everything", and the staged-rollout lever was deliberately
  left unused. The convention is about producing a number you can act on, not about acting cautiously.

## Examples

**The two readings of the same measurement, side by side.** Both are true; they are not equally
useful. Numbers from `docs/analysis/2026-08-22-eng377-splitter-before-after.md` §5, over 424
measurable rows out of 1,756 current production outputs.

| What you count | Value | What it implies |
|---|---|---|
| newly-present enforceable violations (naive sum) | **103** | looks like a spike |
| — of those, overlapping an already-flagged span | 98 | same prose, re-segmented; no new territory |
| — of those, disjoint from every old violation | **5** | the genuine new editing targets |
| rows whose enforceable count rises / falls | 9 / 12 | more rows improve than worsen |
| net enforceable violations | **−10** | the loop does less work, not more |
| rows clean → non-clean / non-clean → clean | 1 / 2 | **net −1 pieces rewritten at all** |

**Every one of the 5 disjoint flags was read as prose, not accepted as a count.** One of them, quoted
in §5 of the analysis:

> States without alternative export routes face immediate revenue disruption. Bahrain, Kuwait, and
> Qatar lack alternative supply routes.⁽²⁾ This limits subsidy capacity even as energy costs rise.
> The result is divergent consumer experiences. Energy costs rise faster in economies lacking both
> alternative routes and fiscal headroom.

Five short sentences in one paragraph against a confirmed 4-sentence cap. A correct flag the loop was
previously blind to, not a false one it is newly exposed to — and the reason it was blind is visible
in the paragraph itself.

**The gate's own numbers, from the harness that prints them** (`:576-584`):

```ts
const risingFromZero = surfaced.filter((r) => r.enforceableOld === 0)
const fallingToZero = cleared.filter((r) => r.enforceableNew === 0)
// The two numbers a claim-check exposure argument turns on: whether the MODEL runs at all, not
// how many violations it is handed. `enforceConstraints` returns 'clean' and makes no call when
// the enforceable count is zero, so these are the only rows where the fix changes whether a piece
// reaches the claim check having been rewritten.
```

**Day-one confirmation, and why it is a confirmation rather than a green line.** Cutover was pinned
at the production deployment's READY instant, `2026-08-21T17:52:26Z` (PR #639). R8 passed at
`18:02:44Z` on the Daman `content_outputs` row whose id begins `bfc9779b` (a stored-row id, not a
commit):

| | old splitter | live splitter |
|---|---|---|
| sentence_length breaches recorded | **7** | **1** |
| of which genuine | 1 | 1 |
| of which phantom | **6** | **0** |

The genuine one ends in a citation marker — precisely the shape that used to be mis-split — and the
run's enforcement record reads `version: 5`, so a post-fix row is distinguishable from a pre-fix row
without reference to any timestamp. The same article's masked path counted `violationsBefore: 5`
against the counter's raw 1; that is the two-read-paths divergence the measurement predicted (the
counter reads the raw body, the loop reads a masked copy where a paired quotation is blanked whole,
terminator included), not a discrepancy.

**What a validated "before" arm looked like, stated with its limit.** The frozen arm was checked
against an instrument it shares no code with — the ENG-371 counter's own stored rows, written by the
pre-fix code in production — and reproduced the stored row's violations verbatim, same count and same
spans. It PASSED, and the witness population was **exactly 1 row**, because that is every stored
counter row in production. The analysis says so in the same breath as the word "validated", which is
the point: n=1 stated is a bounded check; n=1 unstated is the kind of green line the ticket exists to
distrust. The second, independent check is therefore the 18-fixture probe table, not a second
consumer of the same primitive.

**Reproduce any of this:** `npx tsx scripts/eng377-splitter-before-after.ts` and
`npx tsx scripts/eng377-r8-post-deploy-check.ts`. Both are read-only, both make zero model calls, and
both are safe against production. Shipped as PR #639 (the fix and the measurement) and PR #641 (the
pinned cutover and the R8 check).

## Related

Each of these was read and its relationship checked, not inferred from its title.

- [`an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md`](an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md) — parent / direct sequel — same incident (ENG-377), same files, but this new doc answers a question the parent only poses
- [`a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md`](a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md) — closest match on MECHANISM — the same error one gate earlier, inside the loop rather than in front of a deploy
- [`a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — the closest existing rule on measurement METHOD — this learning refines its guidance #3
- [`a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md`](a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md) — same family — a headline number that is an artifact of how its population was cut
- [`a-gate-that-refuses-the-repair-it-licenses.md`](../logic-errors/a-gate-that-refuses-the-repair-it-licenses.md) — the ENG-270 precedent — this subsystem's counts have been mis-attributed to a sentence split before
- [`narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md`](../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md) — the cost of acting on an undecomposed count — the failure mode this learning prevents
- [`a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md`](a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md) — names this exact hazard in its applies_when, without the remedy
- [`an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md) — supports the risk-unit reframing — a count that records and a count that edits are not the same quantity
- [`an-instruction-must-state-the-same-number-its-check-counts-against.md`](an-instruction-must-state-the-same-number-its-check-counts-against.md) — sibling from the same week and the same seam — two derivations of one number vs one derivation of the wrong unit
- [`2026-08-22-eng377-splitter-before-after.md`](../../analysis/2026-08-22-eng377-splitter-before-after.md) — primary evidence — the measurement this learning generalises from
- [`writer-and-verifier-must-read-one-corpus.md`](../architecture-issues/writer-and-verifier-must-read-one-corpus.md) — weak — contrast pair inherited from the parent doc's own related list

**Overlap with the parent doc was assessed as moderate, and the decision was to create rather than
update.** Both docs name the same five files and describe the same incident — but shared files are
shared context, not a shared lesson. The parent's guidance #5 instructs you to *run* a before/after
measurement over stored bodies; following it literally is what produces the 103. This document is
about how to *read* that measurement's output.

