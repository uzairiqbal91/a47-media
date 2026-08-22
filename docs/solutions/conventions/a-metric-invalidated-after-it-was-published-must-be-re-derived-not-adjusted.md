---
title: "A metric invalidated after it was published cannot be adjusted — re-derive it over a freshly pulled population, and enumerate the decisions that moved the boundary, because a policy change leaves no marker in the rows"
date: "2026-08-22"
category: "conventions"
module: "scripts/eng313-violated-verdicts.ts, scripts/eng385-retire-length-blocks.ts, docs/analysis/2026-08-21-eng382-prod-violation-reading.md, src/lib/content/guideline-check-pass.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - "a filed number is about to be quoted in a decision, and code, policy or data has changed since it was measured"
  - "the qualitative findings of an investigation survived intact and it is tempting to close the ticket on them alone"
  - "rows were reclassified by a policy change rather than by a data fix, so nothing in the row records why it moved"
  - "a rate's numerator and denominator were both touched between the filing and the reading"
  - "a stale figure has already been copied into a merged doc, a ticket comment, or another team's plan"
  - "a ticket was explicitly blocked pending another change, and the blocking comment itself said to re-pull first"
symptoms:
  - "A ticket's headline read 'all 3 production pieces violated, 100%'; the same query 24 hours later read 2 of 11, 18.2%"
  - "Nine rows moved from `violated` to `compliant` with nothing written into the row explaining why — only the retirement script's own printout records it"
  - "The violated COUNT rose 7 to 9 while eleven rows were individually moved out of `violated`, so no arithmetic reconciles the two figures"
  - "One production client went 3 violated to 0 violated with zero change to its writing"
  - "The stale 43.8% and '3 for 3' had already been copied into a merged learnings doc as supporting evidence"
  - "A doc comment in the shipped source still asserts the retired policy in the present tense"
root_cause: "missing_workflow_step"
resolution_type: "documentation_update"
tags:
  - measurement
  - re-derivation
  - policy-change
  - stale-metric
  - post-hoc-invalidation
  - guideline-verdict
  - content-outputs
  - eng-382
  - eng-313
related_components:
  - "src/lib/content/guideline-check-pass.ts — `verdictFrom`, the function whose meaning of `violated` changed"
  - "src/lib/content/guideline-verdict.ts — the stored record and the `lengthViolations` field added by ENG-385"
  - "src/lib/content/red-line-check.ts — the §15 judge and its ENG-384 evidence-grounding check"
  - "scripts/eng385-retire-length-blocks.ts — the reclassification that left no marker in the rows"
  - "scripts/eng313-violated-verdicts.ts — the read-only census that reproduces the re-pull"
  - "docs/solutions/conventions/a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md — the sibling doc that carries this one's stale figure"
  - "PR #644 (ENG-385), PR #645 (ENG-327), PR #648 (ENG-384), PR #651 (the re-cut reading)"
---

# A metric invalidated after it was published cannot be adjusted — re-derive it, and enumerate the decisions that moved the boundary

## Context

### The system, briefly

This repo generates articles for publishing clients. Before a piece is finished, a **§15 guideline
check** reads the client's own standing editorial rules — their red lines, in their own words, things
like *"never include calls to action"* — hands them to an LLM judge along with the article, and asks
whether the article breaks any of them. The answer is persisted on the output row as
`content_outputs.guideline_verdict`: `compliant`, `violated`, `not_applicable`, `judge_failed`, or
`stale_after_violation`. The judge lives in `src/lib/content/red-line-check.ts`; the decision that
turns the judge's answer into the stored verdict is assembled in
`src/lib/content/guideline-check-pass.ts`.

Today that verdict is **advisory**. It paints an attention panel and drives filters, but nothing
refuses a publish on it — `isRefusingGuidelineVerdict` is defined at
`src/lib/content/guideline-verdict.ts:124` and, at the current tree, has no callers anywhere in
`src/` or `scripts/`. Whether it should start blocking is an open decision (ENG-313) with a binding
re-check dated 2026-08-24. **That decision reads the violation rate.** Every number in this document
is an input to it.

### The ticket, as filed

ENG-382 was a *reading* task: not "fix something", but "go read the violated pieces and tell us
whether the writer is actually defying the client's rules." Its premise was a table from an earlier
census — 16 judged pieces, 7 of them `violated`, a 43.8% violation rate — and one alarming detail
inside it. Thirteen of those sixteen were from test workspaces. Of the **three** pieces that came
from real, paying production clients, **all three** were `violated`. Three out of three.

The ticket said, correctly, that 43.8% was the wrong number to quote, because 81% of the sample was
test data. The only real signal, it argued, was the production unanimity.

### The reading, 2026-08-21

The three pieces were read in full against their stored bodies, with every quoted sentence checked
mechanically against the body rather than taken on the judge's word. The unanimity dissolved
qualitatively — see `docs/analysis/2026-08-21-eng382-prod-violation-reading.md:41-47`, with piece 3's
explanation restated below in the post-ENG-384 terms the same file records at `:101-106` (the
original table calls it an instrument defect; ENG-384 later named the mechanism):

| Piece | Was the objection correct? | Explanation |
|---|---|---|
| 1 — Hormuz | Defensible as written, over-broad vs. evident intent | A broadly-phrased "no calls to action" rule firing on an internal cross-link |
| 2 — Gaza | No, on both violations | Judge over-fire on genre-standard analytical language ("Watch for / Track / Monitor") |
| 3 — gold standard | No — the shipped body is clean | The cited phrase occurs **zero** times in the article |

**Zero of the three showed the writer ignoring a rule as a person would read it.**

And then the ticket was **explicitly blocked** rather than closed. The blocking comment said the
verdict column could not currently be trusted to mean what it said, and gave an instruction:

> When ENG-385 lands, re-pull the population first. The set of genuinely-violated production pieces
> may be larger or smaller than three, and the 43.8% rate this ticket quotes will need re-cutting
> either way.

### Three changes landed in between — each moving rows for a different reason

Over the following day, three separate pieces of work landed on `main`, and each one changed what the
stored rows mean, **for a structurally different reason**. Two of them moved rows across the
`violated` / `compliant` boundary; the third moved none, and is the reason the movement can be
audited at all.

**1 · PR #645 (ENG-327) — a POLICY decision.** A client can configure a target word band for
articles. Until this PR, a piece that missed the band resolved to `violated` on its own, even when
the judge came back completely clean. That is now gone. `verdictFrom` at
`src/lib/content/guideline-check-pass.ts:101-111` takes the length violations as a parameter named
`_lengthViolations` and never reads it; the verdict is the judge's outcome and nothing else. The
reasoning is written above the function at `:88-95`:

```
 * A prose red line ("never call anything a game-changer") is a line the publication will not cross,
 * and a piece that crosses it is wrong. A word band is a TARGET: 420 words against a 400 cap is a
 * piece that wants trimming, not a piece that must not go out.
```

Nine rows written under the old policy were retired to the judge's own answer by
`scripts/eng385-retire-length-blocks.ts`. **Not one article changed. What counts as a violation
changed.**

**2 · PR #648 (ENG-384) — a DATA correction.** The judge had been inventing violations by quoting
example phrases out of the *rule text itself*. Clients' rules routinely quote the very phrase they
ban — *"never use phrases like 'X'"* — which puts the banned string into the judge's prompt on every
single call, from where it can be reported back as though it had been found in the article. The fix
is a grounding check: the judge must now copy the offending passage out of the article verbatim, and
the code greps that quote against the judged body before the violation is allowed to stand — the
grounding helpers at `src/lib/content/red-line-check.ts:340-379`, enforced at `:494-512`, with the
prompt clause at `:202-205` and `:211-213`.
Two production rows were corrected from `violated` to `compliant`, with the originals preserved
verbatim in an `eng384Correction` receipt.

**3 · PR #644 (ENG-385) — a RECORD-COMPLETENESS fix.** The verdict had two inputs — the judge's
outcome and the word-band measure — but the stored record kept only the first. The length measure was
decided on and thrown away, so a `violated` row could sit over a record whose own `final` outcome
said `compliant` with an empty violations list, and nothing could reproduce the column from the row.
`lengthViolations` is now a field on the record (`src/lib/content/guideline-verdict.ts:193`, with the
reasoning at `:177-192`), and 9 rows were backfilled.

### The re-pull, 2026-08-22

Read-only: `scripts/eng313-violated-verdicts.ts` plus a census over `content_outputs` where
`guideline_verdict IS NOT NULL AND is_current = true`. Merged as PR #651, recorded as an addendum at
`docs/analysis/2026-08-21-eng382-prod-violation-reading.md:66-112`.

| | ENG-382 as filed | after the re-pull |
|---|---:|---:|
| judged | 16 | 34 |
| violated | 7 (43.8%) | 9 (26.5%) |
| **production judged** | **3** | **11** |
| **production violated** | **3 (100%)** | **2 (18.2%)** |

Per production client:

- **Daman Markets — 7 judged, 2 violated.** Exactly pieces 1 and 2 of the reading, both from
  2026-08-17, judgements unchanged. Piece 3 now reads `compliant` and carries its correction receipt.
- **MENA Fintech — 4 judged, 0 violated.** Every one of its former refusals had been a word-band
  length miss.

No new violated production row has appeared since 2026-08-17.

## Guidance

### The rule

**When the meaning of a metric's classification has changed, you cannot adjust the old number. You
must re-derive it from scratch over a freshly pulled population — and you must separately enumerate
the *decisions* that moved the boundary, because a re-run query alone will silently misattribute
them.**

Two halves, and both are load-bearing. The re-pull is necessary. It is not sufficient.

### Why the number cannot be adjusted: three incompatible kinds of movement

Look at what actually happened to the rows between the filing and the reading:

| Change | Kind | What moved | Is it an adjustment you could apply to 43.8%? |
|---|---|---|---|
| PR #645 (ENG-327) | **Policy** | The definition of `violated` narrowed | No — the old rows were correctly labelled *under the old definition*. There is no error to subtract. |
| PR #648 (ENG-384) | **Data** | Two specific rows were wrong and are now right | Only if you knew which rows, and the old table records counts, not row ids. |
| elapsed time | **Population** | 18 more pieces got judged | No — you cannot extrapolate a new cohort's rate from an old cohort's rate. That is the thing you are measuring. |

None of the three is a correction factor. A policy change does not make the old label wrong; it makes
the old label answer a different question. A data correction is row-specific and cannot be applied to
an aggregate. And a growing denominator is new evidence, not a bias.

The arithmetic makes the point brutally. Eleven individual rows were moved out of `violated` (nine
retired, two corrected) — and the violated **count went up**, 7 to 9, because the eighteen new
judgements brought their own violations. There is no expression of the form `7 − x + y` that anyone
could have computed from the filed table. The two figures are not even drawn from the same
population. **When you cannot write the adjustment down, you do not have a stale number that needs
scaling; you have a number that has to be thrown away.**

### The other half: enumerate the decisions, because a policy change leaves no marker in the rows

This is the part a diligent analyst still gets wrong.

`scripts/eng385-retire-length-blocks.ts` is careful work. Its guards are strict — a row is skipped
and printed rather than quietly fixed if the column is not exactly `violated`, if the record carries
no length miss, if the judge itself found a prose violation, or if the patched row would fail the
record/column invariant (`:20-27`, enforced at `:94-112`). Its header states exactly what it does not
touch (`:15-18`): the record stands, `lengthViolations` included; the body-hash binding is unchanged;
the article body is never touched.

And the write itself, at `:116-119`, is this:

```ts
const { error: updateErr } = await sb
  .from('content_outputs')
  .update({ guideline_verdict: next })
  .eq('id', row.id)
```

One column. **Nothing in the row says why it moved.** Contrast ENG-384's data correction, which
preserved the original verbatim in an `eng384Correction` receipt inside `guideline_check` — because
that one was fixing something *wrong*, and a wrong thing deserves a record of having been wrong. The
retirement had nothing wrong to record. The rows were right; the rule was withdrawn. So the only
place the withdrawal exists is the script's own printout and its header comment.

The consequence is concrete and it is the sharp edge of this whole document. An analyst who re-pulls
next week, in ignorance of PR #645, sees **MENA Fintech go from 3 violated to 0 violated** and reads
it as the writer getting better, or the lens tuning working, or the judge calming down. Nothing about
the writing changed. Nothing about the judge changed. A rule was withdrawn, and the rows are silent
about it.

(That "3" is itself a small worked example of the problem. It is not in either census table above —
those count 3 *Daman* production pieces as of the 2026-08-20 window. It survives only in a code
comment: *"Refusing on it made MENA Fintech read 75% blocked on three pieces the judge had passed
`compliant`"* — `src/lib/content/guideline-check-pass.ts:93-95`. A number whose only home is a
comment is a number the next census cannot reconcile.)

So the procedure has four steps, in this order:

1. **List every change that landed between the measurement and the reading**, and label each one
   *policy*, *data*, or *code*. Not "what shipped" — *what shipped that could move a row across the
   classification boundary you are about to count*.
2. **Re-pull the population from scratch.** Not a delta, not a patch to the old table. A fresh query
   over a fresh population, with the predicate written down next to the result.
3. **Reconcile the movement against the list from step 1** — for each shift you see, name which
   change caused it. A shift you cannot attribute to a listed change is the only shift that is
   evidence about the *system*. Everything else is evidence about your own decisions.
4. **Confirm the recomputed number through a second, independent path** — here the census script and
   a hand-written SQL query over the same predicate, which agreed. This is standing practice in this
   area: every recomputed figure in the ENG-384/385 work was verified through different code than
   produced it, because a script that re-derives a number can also re-derive the bug in it *(session
   history)*.

MENA Fintech's 3 → 0 attributes cleanly to PR #645. Daman's piece 3 attributes cleanly to PR #648.
The residual — genuine changes in how the writer writes — is **zero**. That is the honest reading,
and step 3 is the only thing that produces it.

### Do not close a ticket on findings that survived

The re-pull was nearly skipped, and the reason it was nearly skipped is worth naming, because it is
the trap.

**All of the per-piece qualitative conclusions from 2026-08-21 survived the three changes unchanged.**
Piece 1 is still an over-broad rule applied as written. Piece 2 is still a judge over-fire. Piece 3
was already read as "the phrase is not in the article" — and ENG-384 then proved the exact mechanism
and corrected the row. The reading was *right*, and being right is precisely what tempts you to close
the ticket by pointing at it.

The invariance is measurable. The analysis file answers the same question on both sides of the
corrections — in prose at `:47` before (*"the serious case — explanation (b), the writer genuinely
ignores the rules — is not in evidence"*) and as a counted table row at `:101-106` after — and
explanation **(b)** comes out **0 both times**. The qualitative answer to the ticket's actual
question did not move at all, while the aggregate framing moved by a factor of 5.5 on production.
Everything a careful reader would spot-check by hand still held; only the number changed.

Do that, and the repo permanently asserts two false things: that production pieces violate at 100%,
and that the fleet rate is 43.8%. Both were scheduled to feed a go/no-go decision two days later.
**The qualitative conclusions and the quantitative frame are separate artifacts with separate
expiry dates.** Surviving readings license nothing about surviving rates.

### Tell the downstream ticket its numerator moved

A re-derivation that lives only in the doc that produced it is half-done. The decision waiting on the
number does not re-read your analysis; it re-reads the number. When the word band left the block-rate
numerator, ENG-313 was commented the same day rather than being left to inherit a silently redefined
metric at its 2026-08-24 re-check *(session history)*. Do the same here: the ticket that parked on the
figure gets told, in its own thread, that the figure it parked on has been re-cut and why.

### Write both numbers, with their populations

The addendum does not delete the filed figures. It states them and states what replaced them
(`docs/analysis/2026-08-21-eng382-prod-violation-reading.md:88-89`): *"The ticket's quoted figures —
16 judged, 7 violated (43.8%), production 3-of-3 — no longer describe the data."* Then the new table,
with the population predicate written out.

A corrected number published alone reads as a rationalisation. Published beside the number it
replaces, with both populations named, it reads as a measurement.

## Why This Matters

**The stale figure had already escaped — into three documents.** It is not hypothetical that a filed
number propagates before anyone re-checks it. A survey of the store found the superseded headline in:

| Document | The stale claim |
|---|---|
| `docs/solutions/conventions/a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md:325-331` | Its punchline: *"13 of those 16 judged pieces are from test workspaces, and the one production client in the sample — Daman Markets — is **3 for 3 violated**"* |
| `docs/analysis/2026-08-20-eng368-verdict-coverage.md` (lines 14, 164, 182) | Where 43.8% was first published; correctly frozen as a dated report, but carrying no forward pointer to the re-pull |
| `docs/solutions/conventions/a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md:240-241` | *"the current majority and rising"* — describing a row shape the re-pull now counts at **0**, and which cannot recur by construction |

The first is the instructive one. That doc is correct about its own subject, was written one day
before the re-pull, and uses these exact figures as the substitute blockers that justify its whole
diagnosis. Its argument still holds; its evidence is superseded. **This is what a number does while
you are not re-deriving it: it gets cited approvingly by careful people in durable documents.** The
half-life of a wrong metric is measured in the documents that quote it, not in the ticket that filed
it.

**The decision it feeds is a refusal.** ENG-313 asks whether a `violated` verdict should block a
publish. On the filed numbers, the case reads: production clients violate unanimously, the instrument
is catching real problems, block. On the re-derived numbers it reads: 2 of 11 production pieces, and
both of those two were read by a human and found to be an over-broad rule and a judge over-fire
respectively — so the count of production pieces where the writer genuinely defied a client rule is
**zero**. Those two framings point opposite directions on a decision that would start refusing paying
clients' work.

**And the failure mode is quiet in the worst way.** A stale rate is not corrupt. It reproduces
exactly if you re-run the original query against the original rows. It was arithmetically correct
when it was taken and it is arithmetically correct now — it simply answers a question nobody is
asking any more, because the classification underneath it was redefined. Nobody re-derives a number
that reproduces.

**The policy-change half compounds it forward.** A data correction announces itself: the receipt is
on the row, and any future analyst who opens the row finds it. A policy change does not. It is
invisible in the data by construction, and it stays invisible for as long as the code comment
explaining it stays in a file nobody opens while writing a query. Every future census of this column
inherits that silence.

The cost of getting it right was one read-only script run and one addendum. The cost of getting it
wrong was a refusal gate switched on against a rate that had already stopped being true.

## When to Apply

Re-derive rather than adjust whenever any of these hold:

- **The classification rule changed.** Any time the definition of the bucket you are counting moved —
  a threshold, a policy, a switch from block to warn, a rule that stopped applying. The old rows are
  not wrong; they answer the old question, and no factor converts one to the other.
- **Individual rows were corrected.** A row-level data fix cannot be applied to an aggregate, because
  the aggregate does not record which rows it counted.
- **Time has passed and the denominator has grown.** Here it doubled in a day (16 → 34) — small,
  young populations move fastest, and those are exactly the ones early decisions get made on.
- **A ticket was explicitly blocked pending another change.** The block is a standing instruction that
  the ticket's own numbers are provisional. Unblocking on the ground that the *findings* held is the
  specific mistake this document exists to prevent.
- **Any figure older than the most recent change to the code that produces it**, when that figure is
  about to be quoted in a decision, a doc, or a ticket comment.

And enumerate the decisions — not just re-run the query — whenever:

- **Rows moved because a rule was withdrawn rather than because data was fixed.** Check the write
  itself: if the migration or script wrote only the classification column, the reason exists nowhere
  but the script.
- **A per-tenant or per-cohort number improved sharply with no corresponding work.** Attribute it
  before you celebrate it.
- **You are handing the number to someone who was not in the room.** They will read movement as
  behaviour. Give them the list of decisions alongside the table.

It does **not** apply to a number taken after the last boundary-moving change, over a population you
can still reproduce. Past that point the figure stands, and re-deriving it on every read is
superstition. The test is specific: *has anything landed since this was measured that could move a
row across the line I am counting?* If nothing has, quote it.

## Examples

### The write that erased its own reason

```ts
const { error: updateErr } = await sb
  .from('content_outputs')
  .update({ guideline_verdict: next })
  .eq('id', row.id)
```
— `scripts/eng385-retire-length-blocks.ts:116-119`

Nine production-affecting rows changed classification through this statement. Compare what the
row-level data correction one PR over chose to keep: the ENG-384 fix preserved each original verdict
verbatim in an `eng384Correction` receipt inside `guideline_check`
(`docs/analysis/2026-08-22-eng384-ghost-verdict-diagnosis.md:70`). Both are defensible: one was
fixing an error and the error is worth keeping; the other was applying a decision and there was no
error. The asymmetry is the point — **the change that is hardest to see later is the one that had
nothing to apologise for.**

### The redefinition, in the function that carries it

```ts
function verdictFrom(
  judged: RedLineCheckRecord,
  _lengthViolations: readonly ArticleLengthViolation[],
  mutedRules: ReadonlySet<string>,
): GuidelineVerdict {
  if (judged.outcome !== 'violated') return judged.outcome
  const blocking = judged.violations.filter((v) => !mutedRules.has(v.redLine))
  return blocking.length > 0 ? 'violated' : 'compliant'
}
```
— `src/lib/content/guideline-check-pass.ts:101-111`, the two R21 comment lines elided.

The underscore on `_lengthViolations` is the whole policy change: the parameter is still accepted,
still stored on the record, still shown on every surface — and never consulted for the verdict. The
comment block above it at `:82-99` names what this cost before it changed: *"Refusing on it made MENA
Fintech read 75% blocked on three pieces the judge had passed `compliant` — a number that said 'this
client's writer defies their rules' when it meant 'three articles ran a little long'."*

That sentence is this entire document in miniature. A correct query over correctly-labelled rows
produced a claim about a paying client's editorial discipline that was false in its plain meaning.

### A comment that still asserts the retired policy

Grounding a claim in code means reading the code, not the nearest comment about it. At
`src/lib/content/guideline-verdict.ts:181-182`, the doc comment for `lengthViolations` still says, in
the present tense:

> The verdict column resolves `violated` on a length breach alone, even when the judge came back
> clean.

That was true when PR #644 wrote it. PR #645 landed twenty minutes later and made it false —
`verdictFrom` is the authority, and `verdictFrom` ignores the parameter. The rest of that comment
(*"For four days this measure was decided on and then thrown away…"*) reads as history and is
accurate. **A boundary change leaves stale prose in exactly the same way it leaves unmarked rows**,
and a reader who grounds on the comment rather than the function inherits the retired policy.

### The census that already knows the transition set

The re-derivation was cheap because one function was built to make it cheap. `verdictImpliedByRecord`
(`src/lib/content/guideline-check-pass.ts:125-130`) recomputes what a row's stored record implies,
and its header at `:113-124` says why it stayed a named function:

```
 * Since the 2026-08-22 warn decision this is simply the judge's outcome, so the predicate ALSO
 * finds the rows written under the old policy: a `violated` column over a `compliant` record is now
 * a piece blocked on a length breach that no longer blocks. That is the transition set…
```

A single predicate — *does the column still agree with the record?* — enumerates every row the policy
change orphaned. That is the closest thing to a marker that exists, and it works only because the
record kept enough to reproduce the decision (which is what PR #644 was for). **Storing the inputs a
decision was made from is what makes a later boundary change auditable at all.** Without
`lengthViolations` on the record, the nine rows would have been indistinguishable from rows the judge
genuinely refused, and the retirement could not have been run safely, let alone reconstructed
afterwards.

### How a superseded figure should read

The counter-example is already in the store. At
`docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md:368`
the same family of number appears as *"On 2026-08-21, 7 of 18 blocked rows carried a refusal that
named nothing"* — past-tensed, dated, and followed immediately by *"Both halves were fixed on
2026-08-22"* with the two PRs named. Nothing about it can be mistaken for a live rate. That is the
shape every figure in this area should take once its instrument has moved.

### Reproducing the re-pull

```bash
npx tsx scripts/eng313-violated-verdicts.ts
```

Read-only — every statement is a `select` (`scripts/eng313-violated-verdicts.ts:43`). Its header at
`:19-25` documents the row shape this whole episode turned on: a `violated` row with an **empty**
violations list is a pre-2026-08-22 word-band block, and *"counting one of these as a judge error
would be counting a length policy as a judge error."* The script labels them rather than counting
them — which is step 3 of the guidance, implemented in the instrument itself.

## Related

- [A coverage metric whose window straddles the measured feature's own ship date reports the
  denominator, not a defect](a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md)
  — the sibling, and the doc that carries this one's stale figure at `:325-331`. Its subject is a
  boundary in **time** that pollutes a denominator you can partition around; this one's is a boundary
  in **meaning** that no partition recovers, because the rows on both sides are correctly labelled
  under the rule that applied to them. Its own scope-out at `:382` is about *time* — *"it does not
  apply once the window sits entirely after the ship boundary"* — which is exactly why it does not
  reach this case; and it prescribes at `:384` the remedy this doc corrects, since *"move the window
  forward and re-run"* is insufficient when the instrument itself changed between the two runs. Read
  together: that doc says
  partition before you count, this one says re-derive before you quote, and enumerate the decisions
  before you attribute.
- [A verdict column can store the decision without the evidence behind it](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md)
  — the defect ENG-385 (PR #644) closed, and the precondition for everything above: a column that
  cannot reproduce itself from its own row cannot be audited across a policy change. Also a worked
  example of this doc's own rule — its census is quoted in the present tense over a population the
  same three movements took to zero.
- **The ENG-384 evidence-grounding fix (PR #648)** — the data-correction leg of the three changes
  here. The judge must now quote the offending passage out of the article verbatim, and the code
  greps that quote against the judged body before the violation may stand
  (`src/lib/content/red-line-check.ts:340-379`, enforced at `:494-512`). A dedicated learning doc
  for it was written on another branch and is not on `main` yet; link it here once it lands.
- [A finding that stops blocking stops being rendered when the surface keys on the verdict](a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md)
  — the same policy change (PR #645) seen from the rendering side. It treats the hazard as a counting
  bug to fix in code; this doc treats the same event as an invalidation of an already-published number
  that no code fix repairs retroactively.
- [A rising violation count is not new work until the spans are disjoint](a-rising-violation-count-is-not-new-work-until-the-spans-are-disjoint.md)
  — the numerator-side cousin, where an instrument change re-counted the same population. Its remedy
  is span-overlap arithmetic, which works because violations carry offsets. A policy change has no
  span, which is why this one cannot be resolved with data alone.
- [A harness that mirrors production inherits the bug it measures](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md)
  — audit the instrument *before* quoting a rate. This doc is the other half of that lifecycle: what
  to do when the instrument is audited and fixed *after* the number was already published and cited.
- [A correlation over three samples is the noise floor](a-correlation-over-three-samples-is-the-noise-floor.md)
  — the constraint on what *either* table licenses. 2-of-11 is a better number than 3-of-3, and it is
  still eleven pieces.
- [LLM-judge verdicts are NOT deterministic at temperature 0 — measure rates on fixed evidence](llm-judge-verdicts-are-not-deterministic-measure-rates.md)
  — why piece 3's character-identical repeat verdict initially read as a stored-record replay rather
  than as a fabrication.
- Standing operational form of this rule, recorded before it was generalized: *"before re-cutting any
  §15 block rate, re-run the pull — do not reuse a pre-08-22 figure"* (auto memory [claude]).
- ENG-382 (the reading, re-cut in PR #651) · ENG-313 (the blocking decision this feeds, binding
  re-check 2026-08-24) · PR #644 (ENG-385, record completeness) · PR #645 (ENG-327, word band warns)
  · PR #648 (ENG-384, evidence grounding). No code changed for this learning; the deliverable was a
  re-measurement and an addendum.
