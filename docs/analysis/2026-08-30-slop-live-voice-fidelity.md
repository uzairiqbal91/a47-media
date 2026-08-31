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
