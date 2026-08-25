# ENG-268 — the evidence for retiring R42

*Measured 2026-08-08. Workspace `xyz-2` (test). 30 real pipeline articles, $8.82 of a $30 ceiling, 0 errors.*

This is the checked-in source for the claim the loop's header rests on: that "converge or ship the
original" discarded 4 gate-clean rewrites worth 24 repaired violations. It was written because a
review of PR #546 found the numbers existed only in a Linear comment and an untracked scratch file
— a design decision whose evidence cannot be re-run is not evidence.

## How it was measured

Not the synthetic parity harness. 30 articles generated end to end through the production path —
`generateAnglesForRun` → storyboard → `generateContentForRun` — over real `news` rows for the
workspace's publisher, with `runs.metadata.constraint_enforcement['pipeline-text']` read back after
each. Runner: `scripts/eng262-real-corpus.ts` (`--n 30 --ceiling 30 --tag <name>`).

One deliberate simplification: the AI angle-selector is skipped and angle 0 taken, because it costs
a call and adds variance to something not under measurement.

## Outcome distribution under R42

| outcome | n |
|---|---|
| `enforced` | 21 |
| `original-kept` | 7 |
| `clean` (nothing enforceable to begin with) | 2 |

**21 of 28 = 75%** convergence excluding the two clean pieces. On the 21 it repaired, it removed a
mean of **7.1** violations — typically 11→1, 13→1, 12→1.

For context, the two earlier production runs (2026-08-07/08) were 1 `enforced` and 1
`original-kept`, which is where the misleading "1 of 2" came from; and the synthetic harness's
held-out slice (`results-p3t-eval.json`, tag `p3t`) measured 12 of 20 = 60%.

## The finding: `original-kept` covered two unrelated events

| violations before | accepted passes | best reached | what happened |
|---|---|---|---|
| 18 | 0 of 2 | — | every pass rejected (`quotations`, `attributions`) |
| 12 | 0 of 2 | — | every pass rejected (`emphasis`) |
| 10 | 0 of 2 | — | every pass rejected (`unparseable`) |
| **9** | **3 of 3** | **1** | **gate-clean rewrite, discarded** |
| **8** | **3 of 3** | **1** | **gate-clean rewrite, discarded** |
| **7** | **3 of 3** | **1** | **gate-clean rewrite, discarded** |
| **4** | **3 of 3** | **1** | **gate-clean rewrite, discarded** |

The top three are R42 working: nothing survived the furniture gate, so there was nothing to ship.

The bottom four are the opposite. Every pass was **accepted** — each cleared the same furniture
gate a converged candidate clears — each strictly reduced the count, and each landed on exactly 1
residual. All four were discarded. **24 violations repaired, paid for, and thrown away.**

The fidelity argument for keeping the original is spent by that point: the candidate has already
passed the gate. Discarding it protects nothing.

Had those four shipped, the same batch reads **25 of 28 = 89%**.

## The quote-heavy hypothesis: confirmed on failure *mode*, not on failure *rate*

Bucketed by an attribution score (occurrences of ` said` + ` told` + `according to`):

| bucket | n | enforced | failed | clean |
|---|---|---|---|---|
| quote-heavy (≥3) | 6 | 4 | 2 | 0 |
| low-attribution (<3) | 24 | 17 | 5 | 2 |

67% vs 77%, which at n=6 is not a finding. The reasons are:

**Every `attributions`/`quotations` rejection in the corpus sits at the top of the attribution
scale (score 5), and there is none anywhere below it.** When the over-long sentences *are* the
reported speech, the rewriter cannot shorten them without touching who-said-what, and the parity
gate correctly refuses. It is a real mechanism that does not happen often enough to move the rate
at this sample size.

This also explains why the synthetic harness never produced an `attributions` rejection across 30
pieces: its corpus contains no news-style quotation.

## What was decided

Retire R42. Of the candidates that pass the furniture gate, ship the best:

```
zero enforceable left      → 'enforced'
strictly fewer than before → 'improved'
no better than before      → 'original-kept'
```

Two properties are load-bearing and both were found by review rather than by design:

1. **The comparison counts enforceable violations on both sides**, never `all` — whose
   closing-block flags are recorded-never-repaired, and would make a piece whose only residue is
   lens-mandated CTA furniture read as a permanent failure to improve.
2. **The closing block must survive byte-identical.** `closingCarveOutStart` is positional, so a
   candidate that merely joins the final two paragraphs slides the paragraph before them into the
   carve-out and its violations stop being counted. Reproduced: a candidate byte-identical to the
   writer's prose except for that join passed every gate and returned `improved` 6 → 4, having
   repaired nothing and silently restructured the client's CTA. R42's absolute-zero bar masked this;
   a strict `<` rewards it, so the rule that replaced R42 had to bring the gate with it.

## Still open

- The `attributions` failure mode is explained but not fixed. The candidate fix is to teach the
  rewriter to leave sentences containing reported speech alone, not to loosen the gate.
- The two `forbid*` rules have still never fired on real output across 32 articles.
- Enforcement remains allowlisted to `xyz-2` only. No live client output has been through it.
