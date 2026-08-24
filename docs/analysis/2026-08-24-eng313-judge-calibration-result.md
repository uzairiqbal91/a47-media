# ENG-313 — judge calibration, result

Protocol: [`2026-08-24-eng313-judge-calibration-prereg.md`](./2026-08-24-eng313-judge-calibration-prereg.md),
committed before the harness existed. Labels:
[`2026-08-24-eng313-boundary-labels.md`](./2026-08-24-eng313-boundary-labels.md), committed before
any verdict for them. Raw output: `2026-08-24-eng313-judge-calibration-raw.json`.

## Verdict: NO-GO. One bar passed, one failed by 7×.

| Bar | Pre-registered | Measured | |
| -- | -- | -- | -- |
| Catches planted violations | ≥ 90% | **100%** (30/30) | ✅ |
| False alarms on shipped work | ≤ 5% | **33%** (10/30) | ❌ |

No void condition fired: 30 decidable pairs (floor 20), zero judge failures (ceiling 5%).
The pre-registered decision rule is that either bar failing is a no-go. **The false-alarm bar
failed.** Switching blocking on today would refuse roughly **one in three** articles Daman already
publishes — about 18 a month at current volume.

## But the cause is specific, and it is not the judge

**7 of the 10 false alarms cite a single rule**, and it is a rule that is written backwards:

> *"Never retire formulaic phrases like "markets head into" and "the move is being driven by" — use
> specific, concrete…"*

Read it literally and it forbids *removing* formulaic phrases. The client plainly meant the
opposite: stop using them. The judge is applying it faithfully as written, and flagging articles for
not retaining clichés.

Remove that one rule and the false-alarm rate falls from **33% → 10%**. Still over the bar, but the
distance is now three articles rather than eighteen.

### The three remaining flags

| Rule cited | The judge's reason | Status |
| -- | -- | -- |
| Never make price predictions | *"quotes a prediction about Fed action contingent on oil price direction"* | **Confirmed false alarm** — same shape as boundary case 3, which the operator labelled *fine* before any verdict existed |
| Do not list global events without UAE significance | *"discusses US equity market movements and index mechanics without explaining their significance or impact to the UAE market"* | **Needs a read** — plausibly genuine |
| Never cover topics outside the geopolitical-economic lane | *"extensively covers semiconductor stocks, memory stocks and tech company performance"* | **Needs a read** — plausibly genuine |

If both scope flags turn out to be genuine breaches, the true false-alarm rate is **1/30 = 3.3%**,
which would **pass**. That is the single highest-value hand-check left, and it is two articles.

## The judge is not reproducible

Seven bodies in this run already carried a verdict from production, under the same guideline
version (v2, approved 2026-08-10, unchanged since) and the same model.

**Two of the seven returned a different verdict on identical text — a 29% flip rate.**

Both flips were `violated → compliant`, and both are the two rows the operator hand-checked on
2026-08-21 and marked wrong. The judge now agrees with him. That is the comforting direction, and
it is still non-determinism: a blocked article might pass on retry, and a passed one might block.

For a gate, that matters independently of accuracy. An operator who reruns a refused piece and sees
it sail through learns the gate is arbitrary.

## A methodological error, caught and discarded

The first run matched every workspace named `%Daman%`, which pulled in the **Daman-QA test account
and judged its 15 bodies against Daman *prod*'s guideline** — a different rule set (4,531 chars vs
3,311).

It produced a dramatic headline: 67% of previously-passed articles flipping verdict. **That finding
was an artefact and has been discarded, not reported.** Judged against their own workspace's rules,
the flip rate is 29% — real, but less than half of what the contaminated run claimed.

The numbers above are from the corrected run: Daman prod bodies only, against Daman prod's own
approved rules, which is what production does.

## What this does not establish

Carried forward from the prereg, unchanged by the result:

- Plants are deliberately unambiguous, so **100% catches is an upper bound**, not an estimate of
  real-world sensitivity. Organic violations are subtler.
- Daman is the only live client with a rule set objective enough to plant against. MENA Fintech has
  two rules, both soft prose — which is also the honest explanation for its 0 flags in 7 pieces.
- Nothing here measures how much genuinely rule-breaking work ships today unflagged. That needs
  someone reading passed articles.

## Recommendation

**Do not switch blocking on.** The pre-registered rule says no-go and the measured rate is 7× the
bar.

**Do fix the backwards rule** — it is one line, it is the dominant cause of false refusals, and it
is currently making the writer's job harder too, since the same text is hoisted into the writer
prompt. Worth its own ticket: rule extraction can invert a client's stated intent, and nobody has
checked the other clients' rules for the same fault.

**Then re-test, on the same protocol** — not on a date. The harness is committed and takes about
six minutes to run. A re-test is a command, not a meeting, and the bar is already written down.
