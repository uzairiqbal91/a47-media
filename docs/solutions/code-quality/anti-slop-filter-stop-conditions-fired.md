---
title: "The anti-slop filter's two pre-registered stop conditions were evaluated before any transform was built — one fired and was overruled, the other could not be evaluated, so the filter ships as a detector"
date: "2026-08-04"
category: "code-quality"
module: "src/lib/content/slop/, scripts/slop-baseline.ts, scripts/corpus/build-human-reference.ts"
problem_type: "measurement"
component: "content_generation"
severity: "high"
applies_when:
  - resuming or re-scoping the anti-slop output filter
  - proposing that generated copy be automatically rewritten to remove AI tells
  - writing a plan whose go/no-go turns on a threshold agreed in advance
  - reading the 40.2% tell rate from the 2026-08-03 pilot as a target to drive down
tags:
  - measurement
  - pre-registration
  - anti-slop
  - eng-126
  - stop-condition
  - instrumentation
  - false-positives
---

# Both pre-registered stop conditions were evaluated before a transform existed. One fired and was overruled; the other could not be evaluated. The filter is built in full and ships as a detector.

> ## ⚠️ AMENDED 2026-08-04, AFTER REVIEW — the instrument had defects the numbers below do not reflect
>
> This writeup's central claim still holds: both conditions WERE evaluated before U2/U3 were built,
> and the pre-registration is real. What has changed is confidence in the figures.
>
> **Stop condition 2 (mechanical fraction) — verdict unconfirmed, not overturned.** The baseline
> harness scores the RAW body while production scores the MASKED one, and the em dash rate gate is
> itself evaluated on masked text where the mask fill is `\u0000` rather than whitespace. Both move
> the instance counts this condition turns on. The floor was 50% and the reported upper bound was
> 42.0%, so the verdict probably survives — but it has not been re-derived. See the amendment box in
> `slop-baseline-2026-08.md`.
>
> **Stop condition 1 (false-positive arm) — still NOT EVALUABLE, for a worse reason than recorded
> below.** The corpus was not merely below its floor. It was CONTAMINATED: `isBeforeFirstGenerated`
> returned `true` whenever a workspace's generation history could not be established, and all 24
> committed pieces came from a single WordPress *test* blog carrying this pipeline's own
> fingerprints — the structural Sources footnote, a stray mid-article dateline, the
> verification-aware writer voice. A false-positive control measured against our own output scores
> the rules that correctly catch AI tells as high-false-positive and disables them.
>
> The fixture has been **deleted**, the null branch now fails closed, a second date-independent
> check (`looksPlatformGenerated`) was added, and the builder refuses to overwrite without
> `--rebuild`. No corpus is stricter than a contaminated one. Everything below about the *builder*
> and the *floor* stands; the "24 pieces across 1 workspace" figure should be read as "no valid
> corpus exists".
>
> **A third correction, itself since superseded — read both halves.** This banner originally said
> the em dash appositive comma splice was "not fixed". That was true when written and false 54
> minutes later: the fix landed the same day. `IRREGULAR_PAST` (a closed-class set the `-ed`/`-s`
> shape cannot see) was added, and `hasFiniteVerb` now spends **one** licence per clause licenser
> instead of returning false at the first one — so `…chips that firms stockpiled outpaced supply`
> keeps its main verb. Regression fixtures cover all three measured cases.
>
> The lesson stated in the body below is still wrong, though, and differently: it says two verb
> lexicons failed and a **shape** test succeeded. The shipped classifier is a shape test **plus two
> lexicons**. The accurate lesson is narrower — an *open-class* lexicon has an unbounded tail; a
> *closed-class* one (irregular preterites) does not, and the shape test needs it. The code comment
> is the canonical statement of this; prefer it over any prose here.
>
> None of this is load-bearing for the em dash rule today: it is one of the 27 classifying patterns,
> which are still detect-only and still edit nothing. All of it becomes load-bearing the moment
> `detectOnly` is narrowed — which has NOT happened. The four lens constraints escaped `detectOnly`
> by a different route entirely; see the 2026-08-08 banner above.

## Context

`docs/plans/2026-08-03-003-feat-anti-slop-output-filter-plan.md` is a deliberate re-cut of the
closed ENG-126 epic. ENG-126 asked whether output *reads as human-written* — a judgement with no
reproducible ground truth, which is what closed it. The re-cut asks a checkable question instead:
are named, documented patterns *absent*?

The plan carried two stop conditions, written into the document **before any measurement was read**,
and it sequenced U1 (catalogue + baseline) and U10 (human reference corpus) into PR 1 specifically
so both could be evaluated before a single line of transform code existed.

Both were evaluated. This is what they said.

## Stop condition 2 — FIRED

> Stop before building U3 if fewer than half of the classified flag **instances** on the
> reader-facing text cohort are mechanical.

Measured over the frozen 914-piece sample with the expanded 27-pattern catalogue:

**The numbers live in `slop-baseline-2026-08.md`, not here.** This section used to restate them, and
the restatement went stale: it carried `454 / 12.2% / 42.0%` for the text cohort, measured *before*
the em-dash appositive classifier was tightened (the "816 → 170" change described further down in
this very document). The canonical report now measures `343 / 9.2%` with a `39.0%` upper bound over
the same 3,728-instance denominator. Both are subject to the raw-vs-masked caveat in that report's
banner. A second copy of a number is a second thing to keep in sync, and this one was not.

The floor was 50%. The **upper bound** column counts every em dash instance as mechanical —
including every sub-class KTD4 and R25 both refuse — and the fraction still misses the floor. So the
verdict does not turn on how em dashes were classified, which is the one rule the plan singled out
as capable of deciding the gate by itself.

What it means: **87.8% of what the catalogue flags cannot be repaired by a deterministic span
edit.** Removing those tells means a model call per sentence, which is the structural stage the
condition exists to gate.

## Stop condition 1 — NOT EVALUABLE

> Stop if any rule's flags per 1,000 words on the human reference corpus exceeds its flags per 1,000
> words on the reader-facing generated cohort.

R28 defines the corpus precisely: client-published articles from each workspace's connected
WordPress site or verified website URL, dated before that workspace's first generated piece, floored
at **40 pieces across at least 5 workspaces**.

Production carries:

- **one** `wordpress_connections` row — `testingsoutheranetwork.wordpress.com`, a test site, which
  404s on `/wp-json/...` because it is WordPress.com-hosted (the shipped connector already knows
  this; the corpus builder falls back to `public-api.wordpress.com` and gets 25 posts)
- **zero** completed `brand_kit_ingest_runs` rows of `source_type = 'website'`

That yields **24 pieces across 1 workspace** — below the floor on both halves. Per R28, "below the
floor the arm reports no rate and every rule ships detect-and-record only". The condition therefore
neither fires nor clears, and *that is not the same as "not measured yet"*: the arm ran, produced a
corpus, and the corpus is too small to license a rate. The fixture was committed at
`scripts/corpus/human-reference.json` — **since deleted** as contaminated (see the banner above); the
path now survives only as an output target and as a test that asserts its absence.

## What was decided, and what shipped

Stop condition 2 was surfaced to the operator with its sensitivity analysis and **overruled**: the
structural stage (U3) was built anyway. That is recorded here rather than argued with — the gate
existed to make the decision visible and informed, and it did.

Stop condition 1 was not overruled, because it was never adverse: it is unevaluable, and R28's
consequence for an unmeasured catalogue is not a judgement call.

So all ten units are built and wired at all six seams, and:

`SHIPPED_SLOP_CONFIG.detectOnly` is **every pattern** — still, at HEAD. The FILTER runs at every seam,
scans, writes its change record and its re-entry marker — and edits nothing, anywhere. That is R28's
stated behaviour below the floor, and it is a measured outcome rather than a placeholder. It is a
statement about `filterText` only: since ENG-250 the enforcement loop runs beside the filter at
`pipeline-text` and does edit (2026-08-08 banner above).

**Turning the 27 CLASSIFYING rules on is one line**, and it should not be taken lightly: `detectOnly: PATTERN_IDS` →
`detectOnly: []` in `src/lib/content/slop/config.ts` makes every rule auto-fix on every client's
output with no evidence that the catalogue is fair to Malaysian or Gulf English. The measured
consequence of the deterministic half alone is a 12.7% flag reduction on the text cohort; the
structural half rewrites sentences with a model. The proper unblock is a corpus: the moment more
clients connect a site, re-run `scripts/corpus/build-human-reference.ts`, and if the floor is met the
rules measured under 8 flags per 1,000 words on human copy begin auto-fixing while the rest stay
detect-only, automatically.

**That line is NOT how the four lens constraints were turned on, and it is not how to widen them.**
`config.ts:87-92` says so in as many words: emptying `detectOnly` for those four would ADD the broken
span-rewriter path on top of the annotation loop (KD15), which is why keeping them in `detectOnly` is
what keeps that path closed. Enforcement widens through `SEAM_EDITABLE_PATTERN_IDS` (`config.ts:121`)
plus the two-half env conjunction `CONSTRAINT_ENFORCEMENT_ENABLED` +
`CONSTRAINT_ENFORCEMENT_WORKSPACES`, both fail-closed.

### What is NOT done

- **The migration is not applied.** `supabase/migrations/20260804_story_scenes_slop_filter_marker.sql`
  is hand-run, like all `story_*` DDL, and must be applied and probed on prod before the Story Studio
  seam ships. Its verification queries are in the file.
- **R22's claim-check regression is not re-measured.** Wiring a seam changes the body distribution
  the ENG-171 calibration was measured against. With every rule detect-only the bodies are currently
  byte-identical, so there is nothing yet to re-measure — but that stops being true the moment
  `detectOnly` is emptied, and the re-measurement is a precondition of that change, not a follow-up.
- **Per-seam residuals for the storyboard and script seams** are unmeasured. The frozen sample
  carries no Infographic rows, and its audio and video rows store markup rather than prose, so those
  numbers have to come from each seam's own persisted output.

## Three things the instrument audit found, which are the reusable part

The plan's execution note says "audit the instrument before reading its output". Doing so changed
the headline number twice before it was trustworthy.

**1. The harness scored markup as prose, and it was the top-firing rule.** The first run reported
96.6% of pieces carrying a tell, with `dramatic-fragmentation` firing on 79% of them. Its actual
matches were `"---\nSources:\n1."`, `"**SLIDE 6:**"` and numbered citation lines — the Sources
footnote and production markup, read as staccato sentence fragments. Three fixes: a period after
digits at the head of a line is an ordered-list marker and not a sentence boundary; thematic breaks,
all-bold label lines and citation lines are block lines; and a fragmentation run must sit inside one
paragraph. The headline fell to 79.5%.

**2. The harness scanned a region production never sees.** The filter is inserted *between* the
placeholder strip and the Sources footnote append, so the string it scans never carries a footnote —
but every stored body does. Scoring it measured something production will never scan. This is the
inverse of the usual harness failure: not "the harness inherited production's bug", but "the harness
did not inherit production's *shape*", and it over-counted.

**3. The em dash appositive detector shipped comma splices, twice, before it was safe.** Em dashes
are the single largest rule and only one sub-class — a single dash introducing an appositive — has
an unambiguous mechanical repair. Auditing the real substitutions found roughly one in four was a
comma splice: "…visionary urbanism**,** ports and industrial facilities produce near-term returns",
"…comparison point**,** Yamal maintained top-tier status". A comma splice is a grammar change, which
the surface-form-only decision forbids.

Two attempts at a verb *lexicon* both leaked, because a list has an unbounded tail —
"receive", "applies", "commanded" were all missing. What worked was a **shape** test (`-ed` / `-s`)
with two guards: a noun-licensing prefix (`a signal`, `to markets` — the word after a determiner or
preposition is a noun) and a clause licenser (`a penalty **that** hit Forest` is still an
appositive). Mechanical em dash instances fell from 816 to 170, and the audited substitutions came
back clean.

Each fix moved the mechanical fraction **down**, and the stop condition fired harder at every step.
That direction matters: had the audit moved the number the other way, it would have needed a much
harder look.

## What not to conclude

- **Not** that the tells are absent. 79.5% of pieces carry at least one, and both absolute counts
  are floors — 27 patterns is what is documented, not what exists.
- **Not** that the catalogue is wrong. It is 27 patterns against the pilot's 12, and it works. What
  fired is a gate about *repairability*, not about detection.
- **Not** that the plan failed. A plan that can be told it failed, and then is, has done its job for
  the cost of one PR. ENG-126 closed because a threshold was agreed in advance; this one carries the
  same artifact and got the same service from it.
- **Not** that a human corpus is unobtainable. It needs clients to connect their sites. It is a
  business prerequisite, not an engineering one.

## Where the numbers live

`docs/solutions/code-quality/slop-baseline-2026-08.md`, regenerated by
`npx tsx scripts/slop-baseline.ts --scan --false-positive`. It states both verdicts in its own
header, per cohort, with the em dash sub-class breakdown and the upper-bound sensitivity beside the
measured fraction.
