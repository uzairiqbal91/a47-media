---
title: "A coverage metric whose window straddles the measured feature's own ship date reports the denominator, not a defect — partition by the ship boundary before any other breakdown, and pin that boundary from more than one source"
date: "2026-08-21"
category: "conventions"
module: "scripts/eng368-verdict-coverage.ts, docs/analysis/2026-08-20-eng368-verdict-coverage.md, src/lib/automation/pipeline.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - "a coverage, adoption or compliance rate is quoted over a trailing window (last 7/14/30 days) and the feature it measures shipped inside that window"
  - "a ticket opens on a headline percentage — '92% are never checked' — and the number is about to park a downstream decision"
  - "the measured column, flag or table was added by a migration, so rows created before it exist and can only ever read NULL"
  - "a migration was hand-applied to production, so the commit instant, the deployed config and the first real row disagree about when the feature became live"
  - "publishing a corrected rate that contradicts a filed number, where the correction itself has to survive review"
symptoms:
  - "193 of 209 rows (92.3%) carried a NULL verdict, and every one of those counts was arithmetically correct off a single read"
  - "The window ran 2026-08-06 to 2026-08-20 while the feature and its column shipped in one commit on 2026-08-17 — three days before the measurement, inside its own window"
  - "183 of the 193 unverdicted rows predate the feature entirely and the remaining 10 are formats the check never enters by design; the unexplained residual is 0"
  - "Corrected coverage over the judgeable population is 16/16 = 100%, against the ticket's 16/209 = 7.7% — a 13x swing with no code change"
  - "The three candidate ship instants disagree: commit 07:12:10Z, deployed GUIDELINE_VERDICT_MIGRATION_TS 07:14:00Z, earliest verdict-bearing row 07:38:11.886Z"
root_cause: "missing_workflow_step"
resolution_type: "documentation_update"
tags:
  - measurement
  - denominator
  - trailing-window
  - coverage
  - ship-boundary
  - guideline-verdict
  - content-outputs
  - eng-368
related_components:
  - "src/lib/content/guideline-verdict.ts — the verdict writer whose column did not exist before the ship boundary"
  - "src/lib/content/guideline-enforcement-flag.ts — the switch deciding which workspaces the check runs for"
  - "src/lib/automation/article-text-format.ts — the formats the check never enters, the by-design half of the residual"
  - "docs/solutions/conventions/a-trailing-window-alarm-first-fires-on-the-days-its-own-fix-repaired.md — the alarm-side sibling of the same window defect"
  - "PR #623 (read-only diagnosis), PR #585 / commit 6f0583d6 (the §15 ship), ENG-313 (the decision this number parked)"
---

# A coverage metric whose window straddles the measured feature's own ship date reports the denominator, not a defect

## Context

ENG-368 was filed at `2026-08-20T06:46:00Z` under the title *"92% of articles are never checked
against the client's own editorial rules — the §15 gate sees almost nothing"*, and carried one
table, described as "all live workspaces, last 14 days":

| `guideline_verdict` | outputs | share |
|---|---:|---:|
| (never judged) | 193 | 92.3% |
| `compliant` | 9 | 4.3% |
| `violated` | 7 | 3.3% |
| **total** | **209** | |

It parked ENG-313 — the decision on whether to switch §15 publish *blocking* on — on the grounds
that a gate seeing 8% of the fleet cannot be trusted to block, and proposed four candidate causes to
investigate.

The §15 guideline check shipped in **PR #585**, commit `6f0583d6`, whose committer instant is
`2026-08-17T15:12:10+08:00` = **`2026-08-17T07:12:10Z`**. Its subject states the scope exactly:
*"feat(content): §15 compliance — check every article, block nothing yet"*. The migration adding
`content_outputs.guideline_verdict` and the code that writes it are in that **one** commit.

Three days before the measurement. Inside the measurement's own 14-day window.

The read-only diagnosis — `scripts/eng368-verdict-coverage.ts` (540 lines) and the report
`docs/analysis/2026-08-20-eng368-verdict-coverage.md`, both merged in **PR #623** as `373ba4da`,
reachable from `main` — resolved the 193 completely:

- **183 of the 193** were created before the feature existed.
- The remaining **10** are formats the §15 check never enters by design: 7 `text/non_article`,
  2 agent video storyboards, 1 carousel.
- **Unexplained residual: 0.**

Of the 183 pre-ship rows, only **18** were article-shaped — those, and only those, would have been
judged had the feature existed. Over the population that can actually receive a verdict, coverage is
**16 / 16 = 100.0%**, against the ticket's **16 / 209 = 7.7%**.

Nothing was broken. The ticket's four candidate causes were investigating a number that measured a
lifetime-shaped denominator against a three-day-old numerator.

**The ticket's own suggested query would not have found this.** It proposed breaking the 193 down by
workspace, by `source_type`, and by whether the workspace has confirmed constraints. All three are
reasonable dimensions. None of them is the ship date, and no combination of them separates a row
that was never judged from a row that could never have been judged. The cause was orthogonal to
every axis the ticket named — which is the general hazard: a denominator artifact is invisible to
every breakdown except the one along the boundary that created it.

**And "all live workspaces" turned out to exclude nothing.** All 209 rows in the window carry a
`client_workspace_id`, so the workspace predicate is a no-op — it cannot account for any part of any
delta. It read like a scoping decision and did no scoping.

One thing the re-derivation could not settle, and said so: ENG-368 never records the SQL behind its
table, so the script prints the predicate it chose and attributes any unreconciled delta to the
population definition. It reconciled 4/4, which makes the point moot here — but the general hazard is
real, and this feature had already been bitten by it. The measurement query pinned in the parent
ticket ENG-313 had itself stopped working by the time §15 shipped, because the field it read
(`runs.metadata.red_line_check`) was retired underneath it (session history). **A published rate
whose query is not published alongside it cannot be reproduced, only re-invented.**

## Guidance

**Before any other breakdown, partition the population by the measured feature's ship boundary.**
If the window straddles that boundary, the pre-boundary rows are not evidence of a defect; they are
evidence that the feature had not shipped yet, and they will pollute every other bucket you sort
them into afterwards.

The method that produced a zero residual here, in the order it has to run:

### 1 · Pin the window to fixed instants, never to `now()`

`scripts/eng368-verdict-coverage.ts:49-50` hard-codes the window:

```ts
const WINDOW_END = '2026-08-20T06:46:00Z'
const WINDOW_START = '2026-08-06T06:46:00Z'
```

— 14 days back from the instant ENG-368 was filed, with the reason written above it: *"a diagnosis
that cannot reproduce the number it is explaining is not one."* The ticket's published table is
frozen alongside it at `:53` as `TICKET_TABLE = { total: 209, unverdicted: 193, compliant: 9,
violated: 7 }`, and step 2 of the script reconciles against it — **4/4 MATCH** on 209 / 193 / 9 / 7.

That reconciliation is what licenses everything after it. A `now()`-anchored re-query returns a
different, equally correct table, and then you are explaining a number nobody reported. Print the
population predicate next to the result for the same reason.

### 2 · Pin the ship boundary from more than one independent source, and take the latest

The commit instant is not when rows became *capable* of carrying the value. This migration's header
says so in plain text, at `supabase/migrations/20260817_content_output_guideline_verdict.sql:11`:

```sql
-- APPLY TO PROD BY HAND (Supabase SQL Editor) BEFORE the U4 code deploy that writes these columns.
```

A hand-applied migration means the code instant and the data instant are different events, ordered
by a human. So three sources were read (`scripts/eng368-verdict-coverage.ts:61-74`, `:181-199`):

| Evidence | Instant | Source |
|---|---|---|
| Code shipped | `2026-08-17T07:12:10Z` | commit `6f0583d6` (PR #585) |
| Deploy configured | `2026-08-17T07:14:00Z` | `GUIDELINE_VERDICT_MIGRATION_TS` on Vercel production |
| First verdict-bearing row | `2026-08-17T07:38:11.886Z` | `content_outputs` row id `2a8c7663-0ad6-43ec-9a11-598700866556`, verdict `violated` (a database row, not a commit) |

**Only the third is independent of the deploy, and that is the point.** The session that built the
check set `GUIDELINE_VERDICT_MIGRATION_TS` from the Vercel deployment going Ready at
`2026-08-17T07:13:32Z` on the `#585` squash merge, then rounded it **up** to the next whole minute on
purpose — reasoning that too early is the expensive error (an article written by the old code gets
judged as if it should carry a verdict) and too late is the cheap one (session history). So the
second row is the deploy of the first row's commit, not a separate witness. It is still worth
reading: it is the only source that reflects when the *deployment* became live rather than when the
commit was authored, and it independently reproduces the same direction-of-error argument this step
relies on.

The third row is the one that cannot be argued with, because it is a live query rather than a
constant — `:181-191` selects the earliest non-NULL `guideline_verdict` row and throws if none
exists, since a boundary that cannot be pinned is not a boundary. A row carrying a verdict is proof
that the column existed and the writing code ran; no reading of the deploy timeline can produce that
proof. The same build session had already paid for this distinction on the same feature: after the
migrations were reported applied, it re-verified against the live database, on the grounds that
"'applied' and 'in effect' are different facts, and this repo has paid for that difference"
(session history).

Then, at `:196-199`:

```ts
const boundary = [SHIP_COMMIT.instant, DEPLOYED_GRANDFATHER_TS, earliestVerdictAt]
  .sort()
  .at(-1)!
```

**Take the latest, and say why in the code.** Choosing the latest can only *over*-count "pre-ship";
it can never invent a post-ship explanation. That asymmetry is what makes the choice safe to make
without further argument — the error it can produce is the conservative one, moving rows *out* of
the population you are about to hold the feature responsible for. Here the three instants sit 26
minutes apart and the choice moves no row, but you only know that after computing all three.

One honesty note the script carries at `:69-73`: `GUIDELINE_VERDICT_MIGRATION_TS` is set in
production for `src/lib/content/publish-guideline-gate.ts` (PR #586), and that file **does not exist
on `main`** — verified by `ls`. So the variable is evidence about *the deploy*, not about a live
behaviour, and it is labelled that way rather than cited as if the gate were running.

### 3 · Partition by the boundary before any other predicate

`scripts/eng368-verdict-coverage.ts:308-318` puts `b1_pre_ship` first in the decision tree, ahead of
format, creation path, switch state and body-resolution. Not because pre-ship is the most
interesting cause — it is the least — but because a pre-ship row sorted into any other bucket
becomes a false instance of that bucket's cause, and the bucket then looks like a real defect worth
a ticket.

### 4 · Classify every row into exactly one bucket, and assert the sum

Seven buckets, first match wins, and at `:357-360`:

```ts
if (sum !== unverdicted.length) {
  throw new Error(`bucket sum ${sum} != unverdicted total ${unverdicted.length} — the classification is not a partition`)
}
```

The script *throws*. A classification that silently loses eleven rows produces a table that reads as
complete, and no reviewer counts the column. Make the arithmetic a runtime assertion, not a thing
you check once by eye.

### 5 · Evaluate every bucket predicate independently too, and report the overlap

The tree's *order* decides which cause a row is reported under. That is a reporting choice, and it
can silently misstate a cause. So `:298-305` defines each predicate as a standalone function,
evaluated against every row regardless of the tree, and `:395-407` counts the combinations:

| Rows | Predicates matched together |
|---:|---|
| 158 | pre-ship **+** non-article format |
| 7 | pre-ship **+** non-article format **+** agent creation path |
| 2 | non-article format **+** agent creation path |

Read plainly: **165 of the 183 pre-ship rows would have been skipped for format anyway.** The
ordering changed the *label* on 165 rows and the *conclusion* on none — and that sentence is only
sayable because the overlap was counted. Without it, "183 rows are pre-ship" invites the reading
that 183 articles went unjudged, when 165 of them were carousels, infographics, videos and text runs
the predicate read as non-articles. That last group is not innocent — 135 of the 165 are the
missing-`text_kind` runs the Examples section below shows were real articles — but it is a different
finding from "the check was not running", and the partition is what separates them.

### 6 · Size the residual explicitly as `unexplained`, and never absorb it

`unexplained` is a named bucket with its own predicate string at `:112`: *"residual with no recorded
evidence either way — sized, never absorbed."* It came out **0**, which is the strongest form of the
result: not "we accounted for most of it", but "there is nothing left". A residual folded into the
nearest plausible bucket converts an unknown into a false finding, and the false finding is the one
that gets a ticket filed against it.

### 7 · Publish every rate with both populations named

Not the numerator, not a footnote — both, spelled out (`:460-487`):

**Coverage, corrected — 16 / 16 = 100.0%.** Numerator: post-boundary outputs carrying any
`guideline_verdict`, article-format, on the pipeline path, workspace switch on. Denominator:
post-boundary outputs that can by design receive a verdict — the *same four predicates*.

**Coverage, as ENG-368 measured it — 16 / 209 = 7.7%.** Numerator: every output in the window
carrying any verdict. Denominator: **every** output in the window, including 183 created before the
feature existed and every non-article format the check never enters.

The two rates differ by a factor of thirteen and neither is arithmetically wrong. Writing both, with
their populations, is what makes them comparable — and it is what stops the corrected number from
looking like a rationalisation.

### Two supporting habits this diagnosis depended on

**An absent value can be positive evidence — if the code guarantees the value would have been
written.** Three verdict values were **0** in the window: `not_applicable`, `judge_failed`,
`stale_after_violation`. The persisted verdict has five values, named once at
`src/lib/content/guideline-verdict.ts:28-36`, and `not_applicable` is what a workspace with **no**
§15 rules receives — `src/lib/content/red-line-check.ts:328-330` states the rule and `:352-357`
returns it:

```ts
 * `not_applicable` STILL WRITES A RECORD. A workspace with no strict rules is a real, common
 * answer, and it is excluded from the measured rate by {@link isMeasuredOutcome} rather than by
 * being absent — a skip counted as a pass is a mistake this repo has published three times.
```

Because that path writes a row rather than a NULL, **zero occurrences of `not_applicable` rules out
"the client has nothing to judge against" as an explanation for any of the 193.** The same zero also
confirms the original measurement had not lumped a written verdict into "never judged" — its three
unlisted values are genuinely absent, not silently merged. A guaranteed-written value that never
appears is a real observation; only an *optional* value's absence tells you nothing.

**Answer a "were failures swallowed?" question positively, not from an absence.** The tempting proof
is `judge_failed = 0`, which proves nothing — a swallowed failure is precisely one that wrote no
verdict. The script instead computes the residual of post-boundary rows that entered the check and
recorded nothing (`:411-423`): **0**. There is no row on which a failure *could* have been swallowed.
The code backs it: `checkGuidelineCompliance` never throws (`red-line-check.ts:323-332`) and the
pipeline's own catch writes `judge_failed` rather than leaving the verdict undefined
(`pipeline.ts:2040-2058`, whose comment at `:2027-2028` explains that leaving it undefined "was wrong
the moment U6 shipped"). A failure that happened would be **on the row**.

**Then state the instrument's blind spot rather than hiding it.** `:426-437` counts runs in the
window that produced no `content_outputs` row at all: **14 of 223**. No row-based coverage
number — *including the corrected 100%* — can see them. That went into the report as a limit and
into a follow-up ticket (ENG-373), not into a caveat-free headline.

**And a row that is covered is not a row that is legible.** This rate counts outputs that *carry* a
verdict, which is all it claims — but coverage is not the instrument that finds a verdict with no
reason behind it. Hours after this window closed, PR #624 made `verdictFrom` resolve `violated` on
an ENG-317 word-band breach alone (`src/lib/content/guideline-check-pass.ts:94`) without persisting
the breach, so 7 of the 11 rows blocked on 2026-08-20 name nothing. None of them is inside this
window and no number above moves — the point is the follow-on: once the boundary partition has told
you the check ran, census the row *shapes* the reading surfaces will meet. That is also a fourth
constraint on ENG-313 alongside the three below — a gate that starts blocking today would refuse a
majority of pieces whose stored reason is empty.

### Do not inherit the ticket's vocabulary

ENG-368's candidate causes cited `HOUSE_DEFAULT_CONSTRAINTS` and `CONSTRAINT_ENFORCEMENT_*`. Those
belong to a **different system**, and the two are opposite in every property that matters here:

| | §15 guideline check | Constraint-enforcement loop |
|---|---|---|
| Code | `src/lib/content/red-line-check.ts` | `src/lib/content/slop/enforce-constraints.ts` |
| Switch | `GUIDELINE_ENFORCEMENT_ENABLED` / `_WORKSPACES` — **default ON** (`guideline-enforcement-flag.ts:38-43`, `:62-69`) | `CONSTRAINT_ENFORCEMENT_ENABLED` / `_WORKSPACES` — **default OFF** (`enforce-constraints.ts:187-189`) |
| Writes | `content_outputs.guideline_verdict` | no verdict at all |
| Unconfirmed fallback | none — a workspace with no rules gets `not_applicable` | `HOUSE_DEFAULT_CONSTRAINTS` (`src/lib/lens/writer-constraints.ts:799-807`, both `forbid*` `false`) |

Both defaults are verifiable in one line each. `guideline-enforcement-flag.ts:40` is `if (v == null)
return true`; `enforce-constraints.ts:188` is `process.env.CONSTRAINT_ENFORCEMENT_ENABLED?.trim() ===
'true'`. The guideline flag's own header states the rule that separates them: *"a switch guarding an
EDIT defaults OFF, because silence should change nothing; a switch guarding a REFUSAL defaults ON,
because silence must still protect"* (`guideline-enforcement-flag.ts:10-11`).

A default-OFF prose rewriter that writes no verdict cannot explain a NULL verdict. **A diagnosis that
inherits the ticket's vocabulary inherits its wrong system** — and would have spent its first hour
checking a switch that has nothing to do with the column. The script's own header (`:12-18`) names
both systems and states that nothing below borrows the second one's terms; write that boundary down
before querying anything.

## Why This Matters

The expensive part is not the wrong number. It is what the wrong number authorises.

ENG-368's 7.7% parked ENG-313 — the decision on whether §15 should start blocking publishes. The
stated reason was that a gate covering 8% of output cannot be trusted to block. Over the judgeable
population the gate covers **100%**, and the actual blockers on that decision turn out to be
completely different things: **as measured on 2026-08-20**, n=16 was too small, **13 of those 16
judged pieces came from test workspaces**, and the one production client in the sample — Daman
Markets — read **3 for 3 violated**. A 43.8% violation rate that averages a test workspace with a
production one is not a quality estimate of either. The bad denominator did not just misdescribe the
system; it substituted a fake blocker for three real ones.

> **⚠ Those substitute blockers were superseded on 2026-08-22 — do not quote them as current.** The
> coverage finding above is unaffected: the unverdicted rows really were a denominator artifact. The
> violation *rate* is another matter. Three corrections have since landed — a word-band miss now
> warns instead of refusing (#645, ENG-327), the length measure the verdict was decided on is now
> stored (#644, ENG-385), and two rows carried violations the judge had **fabricated** from phrases
> quoted inside the client's own rule text (#648, ENG-384). Re-pulled after them: **34 judged, 9
> violated (26.5%); production 11 judged, 2 violated (18.2%)** — Daman 2 of 7, not 3 of 3. One
> correction to this section's own reasoning follows from that: *waiting for more data* was only one
> of the three things that moved the number; the other two were a code fix and a policy decision, and
> neither could have been waited out. See
> [a-metric-invalidated-after-it-was-published-must-be-re-derived-not-adjusted.md](a-metric-invalidated-after-it-was-published-must-be-re-derived-not-adjusted.md).

The same window carries a second reason to distrust "all live workspaces" as a population: **146 of
the 209 rows — 70% — come from one test workspace** (`xyz-2 (test)`). A filter that excludes nothing,
over a window dominated by a single non-production tenant, is three separate ways for a fleet-shaped
claim to be about almost nothing.

The failure mode is also structurally quiet. A denominator artifact produces a number that is
*arithmetically correct*, reproduces on demand, and gets worse the more successful the feature is —
because every day the window keeps a pre-ship row is a day the rate understates. Nobody re-derives a
number that reproduces. And it costs about twenty minutes to check: pin the boundary, partition,
count. That asymmetry — cheap to rule out, expensive to act on wrongly — is the whole argument for
making the boundary partition the *first* step rather than a step you reach after the interesting
hypotheses fail.

One further cost worth naming: **four candidate causes had already been written into the ticket**
before anyone looked, and two of them named the wrong subsystem. Candidate causes attached to an
unvalidated number are not a head start. They are a set of pre-committed places to look, none of
which is the boundary, and they make the twenty-minute check feel like the least promising thing to
do first.

This is one diagnosis, on one metric, with a zero residual. It is not a general claim about
measurement. It is the specific mechanic below, and it recurs whenever the conditions in the next
section hold.

## When to Apply

The conditions that reproduce this:

- **Any adoption, coverage or compliance rate over a trailing window, where the thing being measured
  shipped inside that window.** The general form: while `window_start < feature_ship_instant`, the
  denominator contains rows that were structurally incapable of carrying the value. Here the feature
  was three days old and the window was fourteen.
- **Any "X% of rows have no Y" claim where `Y` is a column.** A column has a creation date, and
  every row older than it reads NULL. This is the single most common shape of the artifact, because
  a NULL from "never populated" and a NULL from "the code declined to populate it" are the same
  NULL.
- **Any feature whose migration is hand-applied to production.** `supabase/migrations/` in this repo
  is full of them (`20260817_content_output_guideline_verdict.sql:11` is one), so the commit instant
  is routinely *not* the instant rows became capable. Pin from a second source, always.
- **Any rate whose population predicate you did not verify actually excludes rows.** "All live
  workspaces" excluded none of the 209. Run the count with and without the predicate; if the numbers
  match, say so in the report rather than letting the phrase imply scoping that did not happen.
- **Any measurement whose denominator mixes formats, paths or tenants that the measured code enters
  under different conditions.** 175 of the 193 here were formats §15 never enters — the check is
  wired at the article seam only (`src/lib/automation/pipeline.ts:1963`, guarded by
  `isArticleTextFormat` from `:810`), so counting carousels, videos and every text run the predicate
  rejects in its denominator measures the format mix, not the gate.
- **Any ticket that arrives with candidate causes attached.** Validate the number before you spend
  anything on the causes — and re-derive it against the *published* table, not a fresh query.

It does **not** apply once the window sits entirely after the ship boundary. Past that point the
same rate is a real coverage number, and dismissing it as "still the pre-ship backlog" is the
mirror-image mistake. The honest way to grow `n` here is to move the window forward and re-run
(`scripts/eng368-verdict-coverage.ts` reproduces on demand), not to re-argue the old one.

## Examples

### The 193, in exactly one bucket each

The output the method produces — every row placed, the residual sized, the sum asserted:

| Bucket | Rows | Share of the 193 | Deciding evidence |
|---|---:|---:|---|
| 1 · created before the feature shipped | **183** | 94.8% | `created_at` < the pinned boundary |
| 2 · format the check never enters | **10** | 5.2% | `isArticleTextRequest({...})` is false |
| 4 · separate creation path (agent media) | 0 | 0% | `content->>'kind'` marker — bucket 2 claims these first |
| 5 · workspace switch off | 0 | 0% | neither `GUIDELINE_ENFORCEMENT_*` var exists in production; both halves default permissive |
| 3 · article body unresolved | 0 | 0% | `article_requirements_check->>'failureReason'` never carries the no-body string |
| 6 · judge failure not recorded | 0 | 0% | — |
| **unexplained** | **0** | 0% | **the residual is empty** |

Bucket 1 split further, because "pre-ship" alone does not say whether a row *would* have been
judged: **18** article-shaped (the whole gap among rows the predicate accepted as articles, and it
closed by itself on 2026-08-17), **165** formats the check never enters. Bucket 2's 10, all post-boundary: 7
`text/non_article`, 2 agent video storyboards, 1 carousel.

### The predicate that decides "article", verbatim

```ts
export function isArticleTextRequest({ intent, formatSpecName }: ArticleTextRequestContext): boolean {
  if (isFixedBlogPostFormat(formatSpecName)) return true
  if (intent) return intent.modality === 'text' && intent.textKind === 'article'
  return false
}
```
— `src/lib/automation/article-text-format.ts:25-32`, with the four-line signature collapsed here for
reading; line 30 is reproduced exactly.

Line 30 is load-bearing for this diagnosis in a way the bucket table understates. **135 rows in the
window are free-form text runs whose `format_intent` carries no `text_kind` at all**, so
`intent.textKind === 'article'` is false and §15 never ran — on runs whose descriptions include
*"Blog post about Reid Hoffman's optimistic views"* and *"US Blue Chip Stock Market Movements"*.
Those are articles.

That is a **real** gap, and the boundary partition is what made it visible rather than hiding it:
all 135 are pre-ship, **0 post-boundary**, first 2026-08-06 and last 2026-08-13 — the pattern stopped
on its own four days before the verdict feature shipped. Without the partition it would have been 135
rows inside a 193-row lump. With it, it is a dated, closed intake pattern plus one still-open
question (§15 skips silently — a NULL verdict cannot be told from a piece the check refused to enter,
now ENG-372). **A boundary partition does not only excuse rows; it isolates the ones that still need
a ticket.**

### The two systems, one line each

The claim "these are different systems with opposite defaults" is checkable in two greps:

```ts
export function isGuidelineEnforcementEnabled(): boolean {
  const v = process.env.GUIDELINE_ENFORCEMENT_ENABLED
  if (v == null) return true                              // ← §15: default ON
```
— `src/lib/content/guideline-enforcement-flag.ts:38-40`

```ts
export function isConstraintEnforcementEnabled(): boolean {
  return process.env.CONSTRAINT_ENFORCEMENT_ENABLED?.trim() === 'true'   // ← default OFF
}
```
— `src/lib/content/slop/enforce-constraints.ts:187-189`

Neither `GUIDELINE_ENFORCEMENT_ENABLED` nor `GUIDELINE_ENFORCEMENT_WORKSPACES` is set in Vercel
production, and an unset workspace list means every workspace
(`guideline-enforcement-flag.ts:62-63`). So bucket 5 is empty **by construction**, not by
observation — which the script says out loud at `:76-86` rather than reporting a zero that looks
like a measurement. It also states the limit: Vercel keeps no history of a removed variable, so this
is a statement about the switch *today*.

### Reproducing it

```bash
npx tsx scripts/eng368-verdict-coverage.ts
```

Read-only — every statement is a `select`. The window is pinned to constants, so a re-run reproduces
the report's table rather than a moving one. Move `WINDOW_START` past the boundary and the same
script yields a clean post-boundary cohort, which is the honest way to grow `n` before ENG-313 is
decided.

(A small caution when reading the merged report: it cites `pipeline.ts:1799`/`:1804`, `:1924`,
`:2028-2046`, `:1772` and `lens-writer-constraints.ts:637`. PR #624 shifted `pipeline.ts` by a uniform
+12 and landed **between the report being written and its merge** — five minutes before it — so the
merged report was stale on arrival. Those citations are now `:1811`/`:1816`, `:1936`, `:2040-2058`,
`:1784` and `:697-698`. The line numbers in *this* document were read
at `e92e80d2`. Cite the symbol as well as the line whenever the claim has to survive a merge.)

## Related

- [A verdict column can store the decision without the evidence behind it](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md) — the reciprocal.
  It applies this document's partition rule to a row *shape* instead of a coverage rate, on the same
  table: 39% all-time against 64% on the only day the feature was live. Read together they cover the
  two questions a stored-verdict metric cannot answer alone — did the check run, and did its reason
  survive to the row.

- [A trailing-window alarm fires first on the days the fix it watches over already repaired](a-trailing-window-alarm-first-fires-on-the-days-its-own-fix-repaired.md) — the same root cause on the *alarm* side, and the closest doc in the store. There a correct alarm reports a repaired past because its window predates the fix; here a correct rate reports an empty column because its window predates the feature. Its remedy is to annotate and wait, because the window self-clears on a known date; this one's remedy is to re-derive with a partitioned denominator, because a coverage rate is read as a fact about the system rather than as an event. Its rule "compute the age of the fix before you touch the threshold" is this document's step 2 with one source instead of three — and the hand-applied migration is exactly why one source is not enough.
- [A correct skip that writes nothing is indistinguishable from a broken call site](a-correct-skip-must-record-that-it-skipped.md) — why the 175 by-design format skips were expensive to rule out at all: they wrote nothing, so "the check declined to enter" and "the check broke" look identical on the row. The still-open half of this diagnosis (ENG-372) is that rule applied to §15.
- [A measurement harness that mirrors production inherits the defect it was built to measure](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — audit the instrument, report the delta not the absolute. This document's step 7 is that rule for a rate: publish both denominators side by side, because 7.7% and 100% over the same rows is the readable pair and neither number alone is.
- [A repair layer is a liability on a judge](a-repair-layer-is-a-liability-on-a-judge.md) — the §15 judge's own parser, and the doc that established this repo's convention that a judge's denominator is what it actually judged (`not_applicable` and `judge_failed` excluded). Its "ask which direction a new gate fails in" clause is why `not_applicable = 0` was usable as positive evidence here: the four outcomes are kept distinct precisely so a hole shows up as a hole.
- [A correlation over three samples is the noise floor](a-correlation-over-three-samples-is-the-noise-floor.md) — the constraint on what the corrected numbers license. 16/16 coverage is not permission to enable blocking; n=16, 13 of them from test workspaces, is the actual blocker on ENG-313.
- [A relative acceptance rule must pin the frame, not just the threshold](a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md) — the same slogan with a population as the frame. "All live workspaces, last 14 days" pinned neither: the workspace half excluded nothing, and the time half straddled the ship date.
- [Re-routed fallback rows are born stale](../logic-errors/fallback-reroute-born-stale-created-at-premature-recovery.md) — an age window whose start predates the state change that matters, from the row's side rather than the report's.
- ENG-368 · PR #623 (merged, `373ba4da`) — the diagnosis. Feature under measurement: PR #585 (`6f0583d6`). Unblocked: ENG-313. Follow-ups filed: ENG-372 (§15 skips silently), ENG-373 (a run that fails before the output insert is invisible to every coverage number — 14 of 223). Not a cause, checked and excluded: ENG-371.
