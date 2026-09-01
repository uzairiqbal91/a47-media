# ENG-447 R16 — the voice test on 30 post-flip pairs, and why the switch was reverted

*Run 2026-08-30. Instrument: `scripts/eng272-voice-fidelity-delta.ts`, the ENG-272 forced-choice
judge. Population: article pairs generated after the production flip at 2026-08-29 18:15 UTC,
selected with `pull --since`.*

## Verdict: NO-DIRECTION. The switch was reverted the same day.

| | August (4-rule loop) | This run (20-rule loop + swaps) |
|---|---|---|
| q — decisive reads preferring the **writer's own** text | **0.118** | **0.566** |
| Verdict | IMPROVING | **NO-DIRECTION** |

Bar: q ≤ 0.30. Round 1 q = 0.577 over 26 decisive reads; round 2 q = 0.556 over 27; pooled 0.566
over 53. 30 pairs, 124 reads, $17.58.

## The instrument was sound, so this is a real result

- **Anchor: all 4 reads caught.** The foreign-piece control — a different masthead's article — was
  correctly rejected every time. The judge can tell one publication's voice from another's.
  (Contrast ENG-394, voided because its anchor passed for the same reason the field reads did.)
- **kappa 0.831** between two independent rounds. Not coin-flipping.
- `void: false`, `lowPower: false`, 30 field pairs.

## What was reverted

`SLOP_FILTER_LIVE_ENABLED` and `SLOP_FILTER_LIVE_WORKSPACES` removed from production and
redeployed. **Confirmed**: the first production run after the redeploy recorded
`configName: shipped`. The pre-existing four-rule enforcement loop is behind its own switch and was
not touched — its August evidence stands.

## The split that licenses a narrower second attempt

The same 30 pairs, separated by whether a model rewrote the piece:

| | Pairs | Decisive reads | prefers writer | prefers filtered | q |
|---|---:|---:|---:|---:|---:|
| **Swaps only** (no model rewrite) | 18 | 32 | 16 | 16 | **0.500** |
| **The loop rewrote the piece** | 12 | 21 | 14 | 7 | **0.667** |

**q = 0.500 is a coin flip**: the judge could not distinguish a swapped piece from the writer's own.
**q = 0.667 is the judge preferring the original two to one.**

**State the weakness plainly.** At 32 and 21 decisive reads the difference between the two buckets is
suggestive, not established (z ≈ 1.2). It is not, on its own, evidence that swaps are safe.

What makes it actionable is that it agrees with two independent things:

1. **The mechanism.** A swap changes no meaning — an em dash becomes a comma, an emoji is deleted, a
   heading is down-cased. A rewrite decides what a sentence was *for*. The catalogue's own repair
   notes say so: collapsing a rule of three "means deciding which item was padding — a judgement,
   not a swap".
2. **A much stronger internal comparison.** The *same loop code, under the same gates* scored 0.118
   with four rules in August and 0.667 with twenty now. The variable is the rule set.

## A correction to this document's own references

This work was written up as "ENG-449" in its first pass, in this file, in
`src/lib/content/slop/config.ts` and in the merged commits. **That number belongs to a different
ticket** (Ken's Seedance scoping issue, raised the same day). The work described here is **ENG-457**,
and every reference has been corrected. Recorded rather than quietly rewritten: a reader who followed
the old number reached unrelated work, and a silent fix would leave them no way to know why.

## What ENG-457 keeps and what it drops

**Kept:** `LIVE_SLOP_CONFIG`'s deterministic swaps — em dashes with a safe comma, emoji, curly
quotes, numeric ranges to en dashes, Title Case headings the body can settle, lexicon words with a
context-free replacement.

**Dropped:** all model rewriting. `LIVE_SLOP_CONFIG.structuralStage: false` stops the filter's
sentence rewriter on every surface, and `enforceableIdsAt` no longer widens the loop's licence past
its four measured rules.

**The sixteen retired ids**, recorded here rather than left as an unwired literal in `config.ts`,
because a constant nothing reads is a feature that looks shipped and is not:

```
negative-parallelism   superficial-ing        vague-attribution     generic-conclusion
rhetorical-trope-opener faux-insight-setup    colon-reveal          dramatic-fragmentation
fake-profound-kicker   rule-of-three          inline-header-vertical-list
synonym-cycling        knowledge-cutoff-disclaimer  challenges-future-prospects
em-dash                title-case-heading
```

(The last two remain *swap*-repairable; only their unrepairable instances went to the loop.)

## What this does NOT establish

- **That the swaps are safe.** q = 0.500 on 18 pairs is "no detectable harm at this sample size",
  not "no harm". Under ENG-457 every pair becomes swaps-only, so 30 swaps-only pairs accumulate in
  about two days and the question can be answered properly.
- **That the sixteen rules are wrong.** It establishes that repairing them *this way* — a whole-piece
  model rewrite gated on strictly reducing a tell count — costs more voice than it gains. A different
  repair mechanism is untested.
- **Anything about non-article surfaces.** The voice test pairs articles. Carousels, captions and
  social posts were never in it, and the emoji rule's largest effect is there (164 of 378 stored
  outputs carried an emoji).
- **A balanced view across clients.** Daman Markets supplied 19 of the 30 pairs. The verdict is
  disproportionately a statement about one masthead.

## The false-positive corpus is still missing, and it is still the real gap

Nothing here distinguishes "the rule caught an AI tell" from "the rule fired on ordinary human
register". That was R28's corpus — 40 human-written pieces from client sites — and it was overruled
as a precondition on 2026-08-29. This measurement is the first evidence bearing on it, and it is not
encouraging for the sixteen. It remains the only thing that would make a narrower reinstatement
safe rather than hopeful.


## The bar for the next run was changed, before any of its numbers existed

Andre's decision, 2026-08-30, taken while the second attempt was still being built and before a
single post-ENG-457 pair had been judged. Recorded here in that order deliberately: a threshold
chosen after seeing the result it will be applied to is not a threshold.

**The old bar asks the wrong question of this change.** ENG-272's instrument was built for a loop
that REWROTE sentences, where "did it get better?" is answerable. ENG-457 ships deterministic swaps
and nothing else — a dash becomes a comma, an emoji is deleted, a heading is down-cased, a word with
a context-free synonym is substituted. **None of that can make writing sound more like its author.**
Judged on improvement, a perfectly harmless change fails, for a reason that has nothing to do with
whether it is safe.

| | Passes when |
|---|---|
| `improvement` (ENG-272's bar) | q ≤ 0.30 — the judge clearly prefers the *edited* text |
| **`no-harm` (ENG-457's bar)** | q < 0.70 — the judge does **not** clearly prefer the writer's original |

The 0.70 boundary is **inherited, not invented**: it is the same threshold the improvement bar
already used to declare COSTING. A no-harm bar is not a no-bar — a clear preference for the writer's
own text still fails, under either.

Both figures are reported on every run, and the run prints which bar it used. `--bar-improvement`
restores the old gate for a direct comparison with August.

## The decision rule was also fixed in advance

If the next run returns "cannot tell the difference", that **passes**. Andre's decision, same date,
same reason: for a change designed not to be noticed, indistinguishable *is* the success condition,
and client complaints are the ongoing signal. Writing this down before the number exists is what
stops it being re-argued once the number is inconvenient.

## Scope decided with it

All swaps stay on, including the ones that substitute words (`utilized` → `used`, `represents a` →
`is a`, `truly ` → nothing) — about half of what fired on real articles. The narrower
punctuation-only variant was offered and declined: word substitutions are closer to voice than
punctuation is, which makes them the more informative half of what the next measurement is testing.


---

# Second measurement (2026-08-31): swaps only, 30 pairs

**PASSED the no-harm bar, and the pass is not reassuring.**

| | |
|---|---|
| Verdict | NO-DIRECTION · bar `no-harm` · **passed** |
| q pooled | **0.641** over 39 decisive reads (25 preferred the writer's own text, 14 the filtered) |
| Round 1 / round 2 | 0.619 (21 decisive) / 0.667 (18 decisive) |
| Instrument | anchor caught 4/4 · kappa 0.745 · not void · not low-power |
| Cost | $9.79 |

## The hypothesis did not replicate

| | q |
|---|---|
| Predicted for swaps-only, from the ENG-447 split (18 pairs) | 0.500 |
| ENG-447, swaps **plus** model rewriting (30 pairs) | 0.566 |
| **This run, swaps only (30 pairs)** | **0.641** |

Removing the mechanism identified as harmful made the figure **worse**. The split that motivated the
narrowing was flagged at the time as suggestive rather than established (z ≈ 1.2); it did not hold.

**And the pass is thin.** With 39 decisive reads the 95% interval on q is roughly **0.49 to 0.79** —
it contains the 0.70 failure line *and* the 0.50 neutral point. The best estimate is below the bar;
the evidence does not establish that the true value is.

Two readings this data cannot separate:

1. The swaps do cost a little voice — substituting `utilized` for `used` overrides a word choice.
2. The judge mildly prefers unedited prose whatever is done to it, and neither run is about swaps
   specifically.

Note also the low decisive rate: 39 of a possible 60 reads expressed a preference at all, against 53
of 60 in the ENG-447 run. Subtler edits produce more "cannot tell", which is expected and which also
means less signal per pair.

## What changed as a result (Andre's call, 2026-08-31)

Kept on, with the **word-changing swaps withheld** — isolating the only remaining mechanism by which
a deterministic swap could plausibly cost voice.

| | |
|---|---|
| **Still edits** | `em-dash`, `curly-quotes`, `emoji-in-heading`, `emoji-anywhere`, `title-case-heading`, `mid-sentence-bold` |
| **Withheld** | `banned-vocabulary`, `copula-avoidance`, `filler-phrases`, `often-empty-adverbs`, `excessive-hedging`, `sycophantic-tone`, `false-ranges`, `chatbot-artifacts` |

The line is drawn on the **repair**, not on how objectionable the pattern is: does the shipped text
end up with a different word in it? `chatbot-artifacts` is withheld under that rule even though no
masthead wants "As an AI language model" in its copy — this round isolates word-level change as a
variable rather than relitigating which tells are worst. It is a one-line move back if the next
measurement clears.

**Withheld means unrepaired and visible, not unmeasured.** These ids stay in `patternIds`, so they
are still scanned and still counted on the Mission Control tile. A test pins that, because the one
way this could mislead is the tile's number falling because we stopped looking.

## Two instrument defects found on the way, both caught before spending

- **The pinned anchor control had gone missing.** Its workspace was renamed to `THR (test)` and the
  query's test-workspace exclusion began filtering it out. `pair` refused to run — correctly, and
  before any judge call. Pinning a control by run id while a workspace rename can remove it is a
  coupling nobody would look for.
- **The budget ledger was never scoped to a measurement.** It had accumulated 302 calls across three
  runs since August, so round 2 aborted at the $25 ceiling having spent **$7.28 of its own**; the
  other $17.58 was history. The ceiling was **not raised** — the ledger is now keyed to the sealed
  corpus, so one measurement is one budget and a runaway within a run still aborts.

---

# Round 3 — punctuation-only, 2026-09-01: **q = 0.510, the cleanest pass of the three**

`--since 2026-08-31T13:35:00Z` · 30 field pairs · 51 decisive pair-rounds · corpus `5d4c8f583caf…` ·
$9.95 · **NO-DIRECTION, no-harm bar PASSED**

| | round 1 | round 2 | pooled |
|---|---|---|---|
| q (share preferring the writer's own text) | 0.519 | 0.500 | **0.510** |
| decisive reads | 27 | 24 | 51 |
| pre / post | 14 / 13 | 12 / 12 | 26 / 25 |

Instrument: anchor **4/4 caught**, agreement 0.90, **kappa 0.839** — the highest of the three runs.
Not low-powered, not void.

## The answer to the question this round was built to ask

Withholding the word-changing swaps moved q from **0.641 to 0.510**, and the 95% interval from
**0.49–0.79** to **0.37–0.65**. Round 2's interval contained the 0.70 failure line; this one does
not. Twenty-six reads preferred the writer's text and twenty-five preferred the filtered text — a
coin flip, which is exactly what "these edits do not cost voice" looks like.

**Read this as consistent-with, not proof.** The two rounds ran on different corpora and their
intervals overlap, so the 0.641 → 0.510 move is not a measured effect size for word substitution.
What can be said without hedging is narrower and still useful: *the configuration now in production
clears the bar with room, and the configuration that changed words did not.*

That also settles the competing reading round 2 could not separate. If the judge simply preferred
unedited prose whatever was done to it, q would have stayed near 0.64 with the word swaps gone. It
did not. The preference tracked the word changes.

Decisive rate recovered too — 51 of 60 reads expressed a preference, against 39 of 60 in round 2.
Fewer, plainer edits produced *more* decisive reads, not fewer.

## The anchor defect was recorded above as fixed. It was not.

The entry under "two instrument defects" describes the symptom correctly and overstates the repair.
Commit `58cc021e` retained the anchor **through the `--since` cut** and stopped it being a measured
observation — it never exempted it from the SQL's `w.name not ilike '%test%'` clause, which is what
actually removes it. So `pair` refused again on 2026-09-01, for the same reason, one run later.

Now fixed where it belongs: the pull predicate exempts the pinned anchor run id by id, with the
reason stated at the point of use. Exempting it cannot contaminate anything — `usablePairs` drops
that run id from the measured population unconditionally, and the screen confirmed it: **30 usable
pairs before and after the change**, with the anchor moving from absent to excluded-as-control.

Two guards fired before any judge call, and both would otherwise have produced a confident number
rather than an error: the missing control, then a resume against **stale answers from the previous
corpus** whose fingerprint no longer matched. Neither is a hypothetical — both were live.
