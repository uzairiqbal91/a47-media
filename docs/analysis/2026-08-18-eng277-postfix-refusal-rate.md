# ENG-277 — the refusal rate did not fall after the writer got its own evidence

**Date:** 2026-08-18 · **Issues:** ENG-277, ENG-287, ENG-274 · **Script:** `scripts/eng275-live-refusal-rate.ts`, **re-run unchanged**
**Head:** `b79c4b4e` · **Judge:** Opus 5, `SHIPPED_CLAIM_CHECK_CONFIG` (`judgeTrials: 1`), 2 confirm trials · **Spend:** $5.30 (ceiling $15, not hit)

`7adf9f00` gave the writer the same verified excerpts the publish gate judges it against. ENG-278 U5's
hypothesis was that wrong-outlet attribution is a symptom of *the writer never having seen the evidence
it cites*, so the refusal rate should fall on post-fix bodies. **It did not.**

## The answer

| population | refused / judged | rate | 95% CI (Wilson) |
|---|---|---|---|
| **POST-FIX — the ENG-277 number** | **11 / 18** | **61.1%** | [38.6%, 79.7%] |
| POST-FIX, stable refusals only | 8 / 18 | 44.4% | [24.6%, 66.3%] |
| PRE-FIX, re-measured today | 11 / 27 | 40.7% | [24.5%, 59.3%] |
| The 2026-08-09 baseline | 13 / 28 | 46.4% | [29.5%, 64.2%] |

**Verdict: the rate is unchanged, somewhere in the mid-40s.** The first-trial post-fix number is
nominally *higher* than baseline, but that difference is not real — see the three reasons below, all
of which point the same way.

**The blended headline the script prints — 48.9% (22/45) over all 55 bodies — answers nothing.** Only
18 of the 55 current live-client bodies are post-fix; the rest are the baseline population. The script
was written when the corpus was expected to have turned over, and it has not. **Always split this run
by `createdAt` before quoting a number.**

## Why "the rate got worse" is not a finding

**1. It is not statistically distinguishable from the baseline.** 11/18 vs 13/28, Fisher two-sided
**p = 0.378**. On the stable-refusal reading, **p = 1.000**. n = 18 buys a confidence interval 41
points wide; nothing that wide separates 61% from 46%.

**2. Three of the eleven post-fix refusals flipped to pass on re-judgement.** Stage 2 re-judged every
refusal twice more. Counting only refusals that held on all three trials gives **8/18 = 44.4%** —
indistinguishable from the baseline's 46.4%.

**3. The instrument's own drift is ~6 points, measured in this run.** The same pre-fix population was
re-judged today: **46.4% on 2026-08-09 → 40.7% today**, same bodies, same judge, nine days apart. Any
post-fix reading has to clear that noise floor before it means anything, and 61.1% does not.

## The one genuinely new signal: post-fix refusals are less stable

This is the only dimension where the two populations differ in a way the noise does not explain.

| population | refusals that held over 2 further trials |
|---|---|
| post-fix | **8 of 11 (3 flipped to pass)** |
| pre-fix, today | 11 of 11 (0 flipped) |
| 2026-08-09 baseline | 13 of 13 (0 flipped) |

**24 of 24 pre-fix refusals held across two independent runs. 3 of 11 post-fix refusals did not.**
ENG-273 established this judge is non-deterministic at temperature 0, so some flipping is expected —
what needs explaining is why flipping appears *only* on post-fix bodies. Two readings, not separated
here: the post-fix bodies sit closer to the judge's decision boundary (the fix moved them toward
defensible but not clean), or the defects in them are of a different kind. **This is the thread worth
pulling, and it is cheap: the objections are already recoverable with `scripts/eng278-objection-probe.ts`.**

## Concentration: real, but not the explanation

13 of the 18 post-fix bodies are Daman Markets, which is why this was pre-registered as the risk before
the run. It did not materialise — the rate is flat across workspaces:

| workspace | refused / judged | rate |
|---|---|---|
| Daman Markets | 8 / 13 | 62% |
| andre-trungphan | 2 / 4 | 50% |
| A47 News | 1 / 1 | 100% |

**No single client is driving the number.** The Daman-only rate (62%) and the everyone-else rate (3/5)
sit on top of each other.

## Run hygiene, as the script's own guards require

- **9 bodies never judged**, excluded from every denominator: every source carries a pre-ENG-135-U3
  head-500 excerpt, so `checkClaims` no-ops. All 9 are pre-fix. **Zero post-fix bodies were skipped** —
  the post-fix denominator is the full 18.
- **1 outage** (2.2% of judged, one `[grounded-judge] non-string content` fail-closed), excluded from
  the rate rather than counted as a refusal. Below the script's 10% suppression alarm. It is pre-fix.
- **13 outputs** dropped before judging (no resolvable article body — graphics/video classed `factual`),
  the same way production skips them.
- **Ceiling not hit**, so no body was silently dropped for budget.

### Two operational defects in the harness, found by running it

1. **The script writes its results to a hard-coded scratch path that no longer existed** (a prior
   session's directory). It is created at line 72 and written at line 384 — i.e. **after** the spend.
   The directory was created by hand before this run; had it not been, $5.30 would have bought a crash.
2. **That path is fixed, so this run OVERWROTE the 2026-08-09 baseline JSON.** The baseline's numbers
   survive in its analysis doc, but the per-body rows do not, which is why the pre-fix populations here
   are compared by count (37 bodies both times, 28 vs 27 judged) rather than by output id. **Stamp the
   filename before the next run.**

## What this settles

- **ENG-278 U5's hypothesis is disproved.** The writer reading its own evidence did not fix attribution.
  Combined with ENG-276 (retrieval disproved, sign backwards —
  [`2026-08-09-eng276-angle-dilution.md`](./2026-08-09-eng276-angle-dilution.md)), both proposed upstream
  causes of the refusal rate are now eliminated. **The defect is in how the writer cites, not in what it
  reads or retrieves.**
- **ENG-287 takes Branch B** of the re-scope drafted in
  [`2026-08-18-eng287-attribution-investigation.md`](./2026-08-18-eng287-attribution-investigation.md):
  a write-time attribution check is justified. That document already carries the placement, failure-posture
  and cost analysis, and the deterministic prerequisite — the citation-index divergence
  (`claim-check.ts:256-257` numbers the writer's `[n]` over excerpt-bearing sources only, while
  `sources.ts:259-261` numbers the reader's `n.` over every source) must be closed first, because until
  it is, a validator has no shared index to check against.
- **The gate stays as-is** (ENG-287 KD2, unchanged). Nothing here suggests it is too strict; ENG-278 U5
  independently confirmed it catches real defects.

## Limits

- **n = 18.** This is the whole post-fix live-client corpus, not a sample of it, but it is small and the
  confidence interval says so. A re-run in a few weeks on a larger and less Daman-weighted corpus would
  tighten it; nothing else here needs re-running.
- **The pre-fix comparison is by count, not by id** — see defect 2 above.
- **The 3 flips are unexplained.** Reported as a signal, not a finding.
- **Nothing here re-derives the objection mix.** The 42% attribution share is ENG-278 U5's and is not
  re-measured; if the flip question is pursued, re-run `scripts/eng278-objection-probe.ts` rather than
  hand-reading bodies.
