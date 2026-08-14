# ENG-270 — the claim-check re-measurement: results

*Measured 2026-08-09. 18 candidate runs on `xyz-2`, 9 usable pairs, 3 trials per arm, $4.18.
Pre-registration: [`2026-08-09-eng270-claim-check-remeasurement-prereg.md`](./2026-08-09-eng270-claim-check-remeasurement-prereg.md)
— criteria fixed and committed before the first judge call. Runner:
`scripts/eng270-claim-check-remeasure.ts`.*

> **Superseded sample — conclusion unchanged (ENG-273, 2026-08-09).** This run was taken while 35%
> of judge calls were dying (ENG-271), and judge outages are excluded from the rates, so its sample
> silently dropped pairs. Re-run at the same power after the outage was fixed: **PRIMARY still 0 of
> 8, on 48 judgements with zero outages**, both arms refusing 11 of 24. The conclusion below holds;
> the evidence for it is now the clean run. See
> [`2026-08-09-eng273-claim-check-remeasurement-full-power.md`](./2026-08-09-eng273-claim-check-remeasurement-full-power.md).
>
> One pair (`6bfb1c4f`) appeared to MOVE in a trials=1 spot-check taken between the two; at full
> power it does not. Numbers in this document should be read as measured-through-an-outage.

This is the debt `claim-check-parity.test.ts`'s ENG-268 tripwire named: a change to *when* the loop
ships an edit is a new claim-check exposure and owes its own re-measurement.

## PRIMARY (binding): the calibration did not move

**0 of 9 pairs moved.** No pair went from a unanimous pass on the writer's original to a majority
refusal on the enforced body. **9 of 9** pairs sat within one trial of their own original, in either
direction.

| # | run | outcome | violations | original | enforced |
|---|---|---|---|---|---|
| 1 | `942c7a0b` | enforced | 20 | 0P/3R | 0P/3R |
| 2 | `da9762c8` | enforced | 8 | 0P/3R | 0P/3R |
| 3 | `0ce8ad37` | improved | 7 | 0P/3R | 0P/3R |
| 4 | `64e37028` | improved | 9 | 0P/0R/**3X** | 1P/0R/**2X** |
| 5 | `3697ebc7` | improved | 4 | 3P/0R | 3P/0R |
| 6 | `b86d5935` | enforced | 8 | 3P/0R | 3P/0R |
| 7 | `8d453988` | enforced | 7 | 0P/1R/**2X** | 0P/0R/**3X** |
| 8 | `6bfb1c4f` | improved | 10 | 0P/2R/**1X** | 0P/0R/**3X** |
| 9 | `9b549ab0` | enforced | 15 | 3P/0R | 3P/0R |

`P` = completed pass, `R` = completed refusal, `X` = judge outage (excluded from rates).

Six of the nine agree exactly, arm for arm. The three that differ (4, 7, 8) differ only by which
trials the judge answered at all — see the defect below.

**SECONDARY (reported, not binding):** completed refusal rate — original **57%** (12/21), enforced
**47%** (9/19). The direction is *fewer* refusals after enforcement, which is not a success either;
on 40 judgements of which 14 never completed, it is noise, and the pre-registration says so in
advance.

## The measurement found a production defect, and it is the more important result

**14 of 40 judgements (35%) never completed.** Every one died the same way:

```
[claim-check] judge threw — failing CLOSED: Cannot read properties of null (reading 'trim')
[claim-check] blocked { verdict: 'unsupported', score: 0, judgeFailed: true }
```

The chain, traced and fixed:

1. `callOpenRouter` returns `data.choices[0].message.content` **verbatim**;
2. a reasoning model can answer with `content: null` — reasoning only, or a refusal;
3. `parseAIResponse(null)` did `null.trim()` and threw a `TypeError`, though its own docblock
   promises *"Returns null instead of throwing on truly invalid input"*;
4. in `grounded-judge.ts` the parse sits **outside** the try/catch that wraps the model call, so the
   throw escaped `judgeGrounded` entirely;
5. `checkClaims` caught it, recorded `judgeFailed: true`, and returned
   `{ ok: false, overridable: false }`.

**The failure direction was safe** — a judge that cannot answer must never publish — but the piece
was blocked **non-overridably**, so an operator could not acknowledge it either. A handled outage
was arriving as an exception.

Fixed in `parseAIResponse` with a `typeof response !== 'string'` guard, which is the contract it
already documented; pinned by `src/lib/ai/__tests__/parse-ai-response-null-content.test.ts` and by a
mutation that removes the guard. The judge now takes its own `closedVerdict` path instead of
throwing.

**What the fix does NOT do:** it does not make those 14 judgements succeed. The piece stays blocked
— correctly, because the judge never cleared it. **Why the model returns null content on ~35% of
real judge calls is unknown and unfixed.** It is the natural suspect for any unexplained publish
block on a factual piece, and it deserves its own investigation; the ENG-171 calibration
(6% false flags / 100% detection over 218 judgements) was measured before this was visible.

## What this measurement cannot support

Stated in the pre-registration and restated here because the numbers invite more:

- 9 pairs × 3 trials **per arm** detects a gross move, not a small one. It is not a re-run of the
  ENG-171 calibration and does not update the 6% / 100% figures.
- The 35% outage rate cuts the usable evidence to 21 and 19 completed judgements. The primary
  criterion still holds on what completed, but its power is lower than the design assumed.
- One test workspace's lineage, as every enforcement measurement so far has been.

The honest claim available: **on the population whose bodies the loop actually changed, the judge
did not decide differently about the enforced body than about the writer's original — with no pair
moving and six of nine agreeing exactly.**

## Reproducing

```bash
npx tsx scripts/eng270-claim-check-remeasure.ts --trials 3 --ceiling 20
npx tsx scripts/eng270-claim-check-remeasure.ts --trials 0   # pairs + reconstruction gate, no judge
```

Only runs recorded `original-kept` or `clean` are usable, because only there is the persisted body
the writer's original. Each reconstruction is validated against the record's own `violationsBefore`
**and** per-rule `firedBefore` before it is judged, and only pairs the loop actually changed are
measured — an unchanged body cannot move a judge, and counting it would pad the agreement rate with
guaranteed ties.
