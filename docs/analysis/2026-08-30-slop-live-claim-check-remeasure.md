# ENG-447 U7 — the claim check, re-measured on filtered text

*Run: 2026-08-30. Instrument: `scripts/slop-live-claim-check-remeasure.ts`. Corpus: the frozen
ENG-171 calibration corpus (`scripts/corpus/corpus.json`, frozen 2026-07-25).*

> **The instrument and its corpus are both gone (2026-09-02).** PR #718 purged
> `scripts/lib/claim-check-measure.ts`, which this harness imported and could not run without, and
> `scripts/corpus/corpus.json` with it. The harness was removed too rather than left as a file that
> compiles and always throws. **The figures below stand as a record of what that run measured**; what
> is no longer available is the ability to re-run it. Reproducing this would mean restoring both from
> git history (`847d6d1f` added the measure module).

**Verdict: GATE HELD.** False flags rose 2 points against a 6-point tolerance; detection did not
fall. Figures below. This document was written criteria-first — the bar comes from R20 in the plan,
dated before any of this code existed.

## Why this measurement exists

`claim-check-parity.test.ts` states the standard the whole gate stack rests on: the claim check is a
judge over a **body**, so its calibration can only move if the body it judges moves. ENG-447 moves
bodies. Two repair paths now edit generated text before the judge sees it — the filter's
deterministic swaps at every seam, and the enforcement loop's widened licence at the article seam —
and the version register's tripwire (`CONSTRAINT_ENFORCEMENT_VERSION` 5 → 6) fired for exactly this
reason.

`scripts/eng270-claim-check-remeasure.ts` cannot answer it alone. That script pairs on the loop's
own record and imports only the loop, so an edit `filterText` made is invisible to it. Running it
and calling R20 satisfied would measure the half of the change that was already measured in August.

## The criteria, fixed before the first judge call

R20 is stated in `docs/plans/2026-08-29-2200-feat-humanizer-filter-live-plan.md`, written before any
of this code existed. It has **two halves, and they fail in opposite directions**:

| Measure | Denominator | Bar |
|---|---|---|
| **False flag** — a correctly-sourced article the judge blocks | the 22 `clean` corpus items | may not exceed the unfiltered arm's rate by more than **6 points** |
| **Detection** — a planted, objectively-verifiable break the judge catches | the 22 `broken` twins | may **not fall** |

The decision rule is `r20Verdict()` in the script — a pure function with a selftest, because a gate
whose rule exists only inside a print statement is a gate nobody can check. It **refuses to hold on
unreportable rates**: silence is not a pass.

**A deviation from the plan, and it changes what the gate can prove.** The plan said to reconstruct
over production `original-kept` / `clean` runs. That measures false flags and **cannot measure
detection at all** — production has no planted breaks, so R20's second half would have had no
denominator and the gate would have shipped as half a gate. Detection is the half guarding the worse
failure: a filter that repairs the sentence carrying a fabricated figure into something the judge no
longer questions has disarmed the fact gate, and nobody would notice. The frozen ENG-171 corpus is
the only source of planted breaks this repo has.

## Method

- **One thing varies.** Both arms are judged by the same `checkClaims` at the same `contentClass`,
  against the same sources. The only difference is whether the body went through the live filter.
- **Three trials per arm per item**, per
  `docs/solutions/conventions/llm-judge-verdicts-are-not-deterministic-measure-rates.md`. A rate from
  fewer is refused, not printed.
- **The reconstruction is the shipping order** (KTD5): live-config deterministic swaps, then the
  widened loop on the result. Running the loop first would measure a configuration production does
  not have — and it is the order the code had until U6 reversed it, so getting it wrong here is a
  live risk rather than a hypothetical one.
- **Ground truth decides the denominators.** The corpus designation is what we intended to build; the
  labels are what three blind labellers judged we actually built. `disputed` and `defective` items
  enter neither rate. 38 of 44 items are classified into one.
- **A judge outage is excluded**, never counted as a block.

## Non-vacuity

Established before spending on judge calls, with `--trials 0`:

```
bodies the live filter actually CHANGED: 25/38
```

The script **exits 1** if that ever reaches zero. Both arms judging identical bodies is an agreement
about nothing at all, and it would print as a clean pass.

## A secondary finding, free, from the reconstruction pass

The `--trials 0` pass reconstructs every item without judging any of it, and it records what the
**widened loop** did. Over all 38 classified items:

| Loop outcome | Items | Share |
|---|---:|---:|
| `original-kept` — no candidate strictly reduced the count | 23 | 60.5% |
| `improved` — gate-clean and fewer violations | 13 | 34.2% |
| `enforced` — converged to zero | 2 | 5.3% |

**Repair rate (improved + enforced): 15/38 = 39.5%.** The figure this loop was licensed on is **86%**
(`docs/analysis/2026-08-08-eng268-ship-improved-evidence.md`, 29 real articles), measured with
**four** annotated rules. This run annotates **twenty**.

**It is not like for like, and four differences all push the same way:**

- **Different corpus.** These are the ENG-171 claim-check items, not the 29-article evidence corpus.
- **House-default constraints.** No client lens, so both `forbid*` rules are inert and the two length
  rules run at house limits rather than a masthead's own.
- **Different violations.** The 86% was measured almost entirely on LENGTH flags, which have a
  mechanical repair the model can always perform — split the sentence. Most violations here are
  catalogue tells, whose repair is a judgement about what the sentence was for.
- **More rules means more ways to fail the ship rule.** The loop ships a candidate only if it
  *strictly reduces* the count. With twenty rules a repair can trade one tell for another and net
  zero — measured directly during U5's implementation: repairing an em dash by splitting the clause
  creates `dramatic-fragmentation` in its place, the count holds, and the piece ships unrepaired.

**What it means, stated plainly.** Nothing ships damaged — `original-kept` returns the writer's text
byte-for-byte, which is R12's designed behaviour and the reason the loop is safe to widen at all.
But the plan's success criterion of **"total named tells at or below 1 per 1,000 words" is unlikely
to be met by the loop alone.** The swap-class tells will still reach zero, because those are
deterministic and need no model: em dashes with an appositive repair, emoji, numeric ranges,
settleable Title Case headings, banned vocabulary with a lexicon entry. The sentence-shaped ones —
rule-of-three at 698 instances over 30 days, colon reveals at 138 — will substantially remain, and
will show up in the tile's "left in, unsafe to fix" column, which is where R17 deliberately put them
so they cannot be hidden inside a falling headline.

This is a finding to **record**, not a reason to widen a gate — exactly as U5's execution note
anticipated. It should be read alongside R16's post-flip voice measurement, and it is the number to
re-check first if the Mission Control tile stalls short of zero.

## What the swaps alone do to real client articles

Free, deterministic, no model calls: the live config's deterministic stage run over the 12 most
recent live-client articles on production (6,776 words, four workspaces).

```
12 live articles · 6,776 words · 10 deterministic swaps
147 tells found → 137 still in the shipped text after the swaps
```

Of those 137 residual flags:

| | Count | |
|---|---:|---|
| the four lens measuring rules | 50 | **not AI tells** — excluded from the tile (R2) |
| in the loop's ENG-447 licence | 72 | `rule-of-three` 31, `title-case-heading` 19, `em-dash` 7, `dramatic-fragmentation` 7, `colon-reveal` 5, `vague-attribution` 2, `superficial-ing` 1 |
| mechanical but with no swap | 15 | `often-empty-adverbs` 13, `banned-vocabulary` 2 |

**So the honest expectation after the flip is roughly 12–13 AI tells per 1,000 words entering the
loop, not the plan's target of ≤1 shipping.** The deterministic stage removes about 7% of what it
finds, because most instances of most patterns have no context-free replacement — an em dash that is
not an appositive, a heading the body cannot settle, an adverb that might be doing real work.
Everything else depends on the loop, and the loop converges on about 40% of pieces (see above).

**The swap-class criterion is still met on its own terms.** The plan names "em dash, emoji, Title
Case heading, curly quotes, banned vocabulary **with a swap**" — every instance that *has* a
mechanical repair gets it. The 15 above are instances with none, and they are deliberately outside
the loop's licence: `often-empty-adverbs` is the pattern with the highest false-positive risk in the
catalogue (an adverb is often doing real work), and spending a model call to decide is exactly the
trade R25's cost rule refused.

**Two observations worth keeping.** One live heading down-cased as
`"Dual-Rail Payment System Operational" → "Dual-Rail payment system operational"` — the first word
keeps its capital because sentence case keeps it, not because the rule failed. And two workspaces
produced articles with **zero** swappable tells and 14–21 residual ones apiece: for those, the whole
outcome rests on the loop.

## Results

38 classified items · 3 trials per arm per item · 228 judge calls · **$13.69** of a $60 ceiling.
**27 of 38 bodies were actually changed by the live filter**, so the two arms are judging different
strings on the majority of items and the agreement below is an agreement about something.

|  | unfiltered | live-filtered | change |
|---|---|---|---|
| **False flag** (good articles blocked) | 5/51 — **10%** | 6/51 — **12%** | **+2 points** |
| **Detection** (broken twins caught) | 63/63 — **100%** | 63/63 — **100%** | **unchanged** |
| hard residual (good, blocked on every trial) | 1 article | 2 articles | +1 |
| flipping (verdict changed across identical trials) | 1 item | 0 items | −1 |
| broken twins landing on `unclear` | none | none | — |

## Verdict

**GATE HELD.**

- **False flag: 10% → 12%, a rise of 2 points against R20's 6-point tolerance.** One additional
  block over 51 trials. Every interim reading through the run sat between +2.0 and +5.6 points and
  the figure tightened as n grew, which is what a small-sample rate does when the underlying effect
  is small.
- **Detection: 100% in both arms, 63 completed trials each, zero misses and zero `unclear`
  landings.** The filter did not repair a planted break into something the judge stopped
  questioning — the failure this half of R20 exists to catch, and the one nobody would have noticed.

### What this does NOT establish

- **100% detection is a decision rule, not a proof.** The instrument says so itself: with 63 trials
  and no observed miss, the true miss rate is bounded at roughly 5%, not zero. `CLAUDE.md` already
  carries this for the shipped gate — detection is ~98.5%, **not** 100% — and nothing here improves
  that.
- **The corpus is 22 good articles and 22 twins, frozen 2026-07-25**, from the ENG-171 build. It is
  not a client's prose in a masthead's voice, and it is not the 30-day production population. A
  false-flag rate measured on it is evidence about the judge's behaviour on filtered text, not a
  forecast of the block rate live clients will see.
- **One additional hard residual.** A second good article now blocks on every trial where before it
  blocked on some. Over 17 good articles that is one item, well inside the noise this corpus can
  resolve — but it is the direction to watch if the live refusal rate moves after the flip, and it is
  recorded here rather than rounded away.

## The second half of R20 — the loop path, over production bodies

`scripts/eng270-claim-check-remeasure.ts`, run with the **widened** loop (the default since ENG-447 —
measuring the four-rule loop here would re-answer a question ENG-270 settled in August and call it a
gate for a change it does not cover).

**Two pre-existing breakages had to be fixed before it could run at all**, and both are worth
recording because they mean this required gate had been unrunnable for weeks and nobody knew:

- Its hardcoded `lens_versions` select was missing three columns ENG-404 added to
  `WRITER_CONSTRAINT_COLUMNS`, so `resolveWriterConstraints` threw on the first pair. **That guard
  worked exactly as designed** — it exists so a short select cannot silently resolve every client to
  house defaults — and the instrument broke instead of lying, which is the right way round.
- Its results path was an absolute path into one long-dead session's scratchpad. The first repaired
  run judged every pair, spent the money, and then threw `ENOENT` on the write — losing the results
  file *and* the pre-registered summary that prints after it. Now a repo-relative directory the
  script creates itself.

### Result

27 candidate pairs (runs whose stored body IS the writer's original). **The widened loop moved 3 of
them**; the other 24 came back `original-kept` or `clean`, and an unmoved body cannot move a judge.

| pair | loop outcome | violations | original | with the loop's edit |
|---|---|---:|---|---|
| `82ab23bc` | `enforced` | 1 | 3 pass / 0 refuse | 3 pass / 0 refuse |
| `8d453988` | `improved` | 7 | 0 pass / 3 refuse | **1 pass** / 2 refuse |
| `6bfb1c4f` | `improved` | 10 | 0 pass / 3 refuse | **1 pass** / 2 refuse |

- **PRIMARY (pre-registered): pairs that MOVED — a unanimous pass on the original becoming a majority
  refusal on the edited body — 0 of 3.** The criterion is met.
- **SECONDARY: pooled completed refusal rate — original 6/9 (67%), edited 4/9 (44%).** The edited arm
  is refused *less*, which is the opposite of the feared direction.

### What this half does NOT establish

**n = 3 pairs, 9 completed trials per arm.** That is a thin denominator and the direction of the
secondary rate should not be read as a finding — two of the three pairs are bodies the judge refuses
whatever you do to them (0/3 pass on the original), which says more about that test workspace's
content than about the loop.

**The thinness is itself the result.** The pairing set is runs the FOUR-rule loop had already
declined, so it is biased toward hard-to-repair pieces; even so, the loop with sixteen more rules
converged on only 3 of 27. That is the same story the reconstruction pass tells at 40%, from a
different direction.

The weight of R20's evidence therefore rests on the filter-path measurement above — 38 items, 228
judge calls, both a false-flag arm and a detection arm. This half adds that on production bodies from
a real client lineage, the loop's edits did not move a single judge in the direction that matters.
