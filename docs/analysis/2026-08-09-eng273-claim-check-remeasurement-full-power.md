# ENG-273 — the claim-check re-measurement, at the power it was pre-registered for

**Date:** 2026-08-09 · **Issue:** ENG-273 · **Supersedes the sample, not the conclusion, of** `2026-08-09-eng270-claim-check-remeasurement.md`

`npx tsx scripts/eng270-claim-check-remeasure.ts --trials 3 --ceiling 20`, on `main` @ `6f60252c`
(ENG-271's `JUDGE_MAX_TOKENS` = 3,000 live).

## Result

**The enforcement loop's edit does not change the claim-check verdict.**

| | ENG-270 run | ENG-271 spot-check | **ENG-273 (this run)** |
| -- | -- | -- | -- |
| trials/arm | 3 | 1 | **3** |
| pairs measured | 9 | 8 | **8** |
| judgements | 40 | 16 | **48** |
| **judge outages** | **14 (35%)** | 0 | **0** |
| **PRIMARY — pairs MOVED** | 0 | 1 | **0** |
| SECONDARY refusal rate | 50% · 57% | 50% · 50% | **46% (11/24) · 46% (11/24)** |
| spend | — | $1.80 | $4.01 |

Zero outages, zero null-content events, zero silent fail-closed branches. Every one of the 48
judgements completed, so the figures mean what the pre-registration says they mean — which was not
true of the run this replaces.

The two arms are identical to the judgement: **11 refusals of 24 on each side.**

## The pair this issue was filed for

`6bfb1c4f` "MOVED" in the trials=1 spot-check, which is what prompted ENG-273. At full power:

```
7. 6bfb1c4f improved  10v  original 1P/2R  enforced 1P/2R
```

**Identical distributions. Not a move.** At one trial the original happened to draw its 1-in-3 pass
while the enforced arm drew a refusal. The apparent move was sampling noise, and it was correctly
recorded at the time as a flag rather than a finding.

## What the run says about the instrument

**The judge is not deterministic at temperature 0, and the effect is large enough to invert a
single-trial reading.** Three of eight pairs split their three trials:

| pair | original | enforced | at trials=1 |
| -- | -- | -- | -- |
| `64e37028` | 2P/1R | 1P/2R | 0P/1R · 0P/1R |
| `8d453988` | 1P/2R | 2P/1R | 0P/1R · 1P/0R |
| `6bfb1c4f` | 1P/2R | 1P/2R | 1P/0R · 0P/1R ← read as MOVED |

The two split pairs that lean at all lean in **opposite directions** — `64e37028` worse enforced,
`8d453988` better enforced. That is noise, not a systematic effect of the rewriter.

This re-confirms the standing rule from ENG-135: never conclude from one trial on this judge.

## What this settles, and what it does not

**Settled.** ENG-270's conclusion — the calibration does not move — holds at full power on a clean
sample. It was previously right, but right through a 35% outage; the exclusions turned out not to
have hidden a move.

**Not settled.**

- **n = 8 pairs, one workspace (`xyz-2`), one content class.** A clean null result at this n bounds a
  large effect, not a small one.
- **ENG-171's calibration** (6% false flags / 100% detection over 218 judgements) was still measured
  before outages were visible. This run says nothing about it; it measures agreement between two
  arms, not accuracy against labels. Re-reading that number remains open.
- **A 46% refusal rate on real, sourced, already-published bodies is high** and this run does not
  explain it. It is the same on both arms, so it is not the rewriter — it is the gate's bar. Worth
  its own look; out of scope here.
