# An odd vote count with "swapped order" measures position, not preference

**Found:** 2026-08-22, running ENG-366's KTD5 measurement contract.
**Applies to:** every paired A/B LLM judge in this repo.

## The instrument that lied

ENG-366's plan specified the reading-ease judge as, verbatim:

> a 3-vote paired Sonnet judge ("which version reads easier for a non-specialist, A/B/neither",
> temperature 0, A/B order swapped across the votes)

That reads like a careful design. It is not. Run as written across 14 within-workspace pairs it
returned:

```
 treated (reading-level direction present) easier: 12
 control (no reading-level direction)      easier: 0
 neither / split:                                  2
 KTD5 judge verdict: TREATED
```

A clean 12–0. Which would have been reported as "the direction works" — and it is an artifact.

## Why it is an artifact

Three votes cannot be split evenly between two orders. "Swapped across the votes" means the
schedule runs **treated-first, control-first, treated-first** — two votes out of three show the
treated article in position A.

The judge picked **position A in 36 of 42 votes (86%)**, and "B" exactly **once**. It was not
judging reading ease at all; it was picking whatever it saw first. Given a 2-to-1 order split, an
always-picks-A judge produces a 2–1 majority for the treated side in *every* pair. Hence 12–0.

The tell is visible in the per-pair vote strings: almost every pair came back `TCT` — treated,
control, treated — which is exactly what "always answer A" looks like once you normalise the votes
back into treated/control terms. A real preference looks like `TTT`. Only one pair did.

## The fix: balance the orders, and require consistency

Two votes per pair — exactly one in each order — and a pair counts **only** when the judge picks the
same article both times. Anything that flips with the order is recorded as position bias, not as a
weak result.

Rerun that way on the same 14 pairs:

```
 position-A rate: 82.1%   (50% = unbiased)
 treated easier in BOTH orders:  2
 control easier in BOTH orders:  0
 flipped with order / weak:     12
```

Same data, honest answer: **2 of 14 pairs decisive**, no majority. The 12–0 evaporates.

## The rules

1. **Never use an odd number of votes across two orders.** The remainder vote is a thumb on the
   scale, and it points at whichever side the schedule happens to show first more often.
2. **Report the raw position rate.** If the judge picks position A more than ~60% of the time, it is
   a position detector and its verdict means nothing, whatever the margin looks like.
3. **Require cross-order consistency before counting a win.** A preference that survives only in one
   presentation order is not a preference.
4. **A lopsided margin from an LLM judge is evidence of a broken harness before it is evidence of a
   real effect.** 12–0 should have been suspicious on its face; the underlying data was 2–0 with 12
   undecidable.

## Related

- `docs/solutions/conventions/a-correlation-over-three-samples-is-the-noise-floor.md` — the sample-size
  version of the same mistake.
- `docs/solutions/conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`
- ENG-391, which carries the measurement this judge was run for. Its character-instrument half
  (mean chars/word, share of words ≥ 8 chars) was **also** wrong on first pass, for an unrelated
  reason worth knowing: `generateBodyImages` injects markdown `![](https://…storage/v1/object/…)`
  into the body *after* the writer finishes, and a storage URL is one ~90-character "word" to a
  whitespace tokenizer. The same piece measured 6.044 chars/word before the injection and 6.404
  after. Strip URLs before measuring any per-word statistic on an article body.
