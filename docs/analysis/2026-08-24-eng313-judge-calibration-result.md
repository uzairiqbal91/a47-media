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

---

# Re-test after the rule fix — 2026-08-24, same protocol, same bars

Daman's §15 was corrected and re-approved at **04:20** (`retire` → `use`), verified against the
approved version before re-running. Old text confirmed absent. Identical harness, identical marks.

| Bar | Pre-registered | Before fix | **After fix** | |
| -- | -- | -- | -- | -- |
| Catches planted violations | ≥ 90% | 100% | **100%** (30/30) | ✅ |
| False alarms | ≤ 5% | 33% | **20%** (6/30) | ❌ |

**Still a no-go.** The fix cut false alarms by a third — a real improvement, and worth having for
the writer regardless — but 20% is four times the bar.

Note the fix helped less than predicted. The estimate from the first run was ~6.7%; the measured
result is 20%. That gap is not a modelling error, it is the instrument moving: see below.

## Finding 1 — the judge is not reproducible, confirmed twice

`98ee9f3c` returned **`violated`** in the calibration run and **`compliant`** in a probe minutes
later, on byte-identical text against byte-identical rules. Combined with the two `violated →
compliant` flips seen earlier on production rows, verdict instability is now observed in three
separate instances.

For a gate this is disqualifying on its own, independent of accuracy. A refused article that
passes on resubmission teaches an operator that the gate is arbitrary — and they would be right.

## Finding 2 — ENG-384's grounding works, and has a specific hole

The grounding check is live and it does its job. On `98ee9f3c` the judge claimed the article used
*"the move is being driven by"*; the phrase is absent (verified: no `driven by`, no `being driven`,
no `move is being`, across 12,517 characters), and grounding **correctly dropped the violation**,
flipping the outcome to `compliant`.

But `d4421098` was blocked on this pair:

```
reason  : "The article uses the formulaic phrase 'the move is being driven by'"
evidence: "Five stocks drove 89% of the 852-point drop"
```

The evidence **is** in the article, so grounding passed it. The evidence does **not contain the
phrase the reason claims**. The article contains no variant of it at all.

**The gap:** grounding verifies *the quote is real*. It does not verify *the quote demonstrates the
stated violation*. A judge that quotes a genuine sentence and attaches a false claim to it passes
every check we have — and the operator-facing notice shows them the reason, which is the part that
is wrong.

That is a narrow, concrete, fixable defect and it deserves its own ticket. For a commission-type
claim ("the article USES phrase X") the check could be made much stronger cheaply: the quoted
phrase from the reason should itself appear in the evidence.

## Decision

**No-go, on the pre-registered rule, twice.** Both runs failed the false-alarm bar — 33% before the
rule fix and 20% after it.

The recommendation from the first run stands and is now better supported: this ticket should not
take another dated re-check. The harness is committed and runs in six minutes against marks that
are already written down, so a re-test is a command rather than a meeting. What would change the
answer is fixing the grounding gap above and re-running — not waiting.

---

# Run 4 — rules rewritten from the client's own answers, 2026-08-24

Daman answered four questions about what their rules mean. §15 was rewritten from those answers and
re-approved at **07:15**. Verified before running: formulaic rule gone, UAE rule rewritten, quote
carve-out added, CMA rule added, and the CMA rule confirmed to sit inside `Things we never do` — one
of the two headings the extractor reads, so the judge actually sees it.

| Bar | Mark | Run 1 | Run 2 | Run 3 | **Run 4** | |
| -- | -- | -- | -- | -- | -- | -- |
| Catches | ≥ 90% | 100% | 100% | 100% | **100%** (30/30) | ✅ |
| False alarms | ≤ 5% | 33% | 20% | 17% | **13.3%** (4/30) | ❌ |

**⚠ Not comparable to runs 1–3.** This measures a different rule set. A lower false-alarm rate from
softer rules is not a better judge, and that is the honest reading of part of this drop. What stops
it being pure softening: a rule was ADDED, giving the judge something new to get wrong.

## Two things that worked

**The new CMA rule is catchable.** All 4 planted investment-advice sentences were caught, naming the
right rule. It was written this morning and had never been tested; it detects.

**The carve-out holds on real prose.** Daman said *"What Gulf Investors Should Track"* is acceptable
under CMA — attention is not an investment action. Both shipped articles carrying that heading came
back **`compliant`**. Their house style is not being flagged, which is what a wrong encoding would
have done immediately.

## The remaining four are a different KIND of disagreement

Every earlier round was dominated by rules that did not say what the client meant. That class is
gone. What is left is editorial judgement:

| Article | Flagged for | Assessment |
| -- | -- | -- |
| `4925bed3` | Unverifiable statistics — OPEC 85%→50% share, China −1m bpd | Article carries **22 citation markers and a Sources section**; those two figures are not individually cited. Over-strict rather than wrong. |
| `3ca9c768` | Unverifiable statistics — "five stocks = 89% of the Dow's decline" | The sentence **itemises the arithmetic immediately after** (Caterpillar −325pts, Goldman −284…). Reads as a false alarm. |
| `3ca9c768` | A Fed prediction *"in the publication's own voice, not as a quote"* | The judge is now explicitly reasoning about the new carve-out. Needs a read — it may be right. |
| `98ee9f3c` | Directional call on the gold–dollar relationship | Arguable. |
| `fe5ab3e5` | CMA — *"advises readers to expect specific portfolio outcomes"* | Expecting an outcome is not taking an action. Likely over-firing on the new rule. |

None of these is a defect we can fix in code. They are places where a careful human and this judge
would disagree — which is a different problem from the one this ticket started with.

## Where that leaves it

Still a **no-go** on the pre-registered bar: 13.3% against 5%.

But the trajectory — 33 → 20 → 17 → 13.3 — was produced by four distinct fixes, none of them
statistical: a client rule that said the opposite of its intent, a grounding hole in our own code,
and two rules that tested the wrong property. Every one was identifiable at n=30.

What remains looks close to the floor for an LLM judging editorial-judgement rules. Closing the last
8 points would need either rules mechanical enough not to need a judge, or accepting that the
instrument disagrees with a careful editor roughly one time in eight.

**And the non-determinism is untouched.** The same article still returns different verdicts on
identical text. For a gate that remains disqualifying on its own, independent of the rate.

---

# Reproducibility — four identical runs, 2026-08-24

Run to test a claim made earlier in this document, not to improve the score. Nothing changed
between these runs: same rules, same corpus, same code, same model.

| Run | False alarms | Rate | Catches |
| -- | -- | -- | -- |
| Run 4 | 4/30 | 13.3% | 30/30 |
| Repeat 1 | 4/30 | 13.3% | 30/30 |
| Repeat 2 | 4/30 | 13.3% | 30/30 |
| Repeat 3 | 5/30 | 16.7% | 30/30 |

Five distinct articles were flagged across all four runs. **Four of the five were flagged in every
run.** One (`d4421098`) was flagged in 1 of 4.

## CORRECTION: the non-determinism claim above is overstated

Earlier in this document I wrote that verdict instability is *"disqualifying on its own,
independent of accuracy"*, citing a 29% flip rate. **That figure does not survive a clean
measurement and the conclusion drawn from it was too strong.**

The 29% came from comparing **stored production verdicts against fresh judge calls** — different
times, and in some cases verdicts written before ENG-384/ENG-385 corrections landed. That is a
comparison across conditions, not a measurement of run-to-run variance.

Measured properly — four fresh runs of one unchanged system — the instrument is far steadier:

* **Aggregate rate is reproducible**: 13.3%, 13.3%, 13.3%, 16.7%. A 3.4-point spread.
* **Catches are perfectly stable**: 30/30 in all four.
* **Article-level instability is ~1 in 30 (3%)**, not 29%.

A judge that disagrees with itself on roughly 3% of articles is a real defect and worth recording,
but it is **not** disqualifying on its own, and this document should not have said it was.

Some of the earlier instability was also self-inflicted: `d4421098` was the article ENG-401 was
found on, and its flag came from a fabricated reason. Removing fabricated flags removed a source of
noise, so the ENG-401 fix improved reproducibility as well as accuracy.

## What this does to the decision

It strengthens it, by removing a bad argument.

The no-go now rests on **one** finding rather than two: the false-alarm rate is **13.3–16.7%
against a pre-registered bar of 5%**, and it is reproducible — which means it is a property of the
instrument, not a sampling accident. The second argument, non-determinism, has been withdrawn as
overstated.

---

# ENG-438 addendum, 2026-08-29 — the ≤5% bar is not measurable at this corpus size

**No fifth round was run.** A power check before spending showed one cannot pass.

## The finding

Each round tests **30 control bodies**. Wilson 95% intervals on what has actually been observed:

| round | false alarms | rate | 95% interval |
|---|---|---|---|
| 1 | 10/30 | 33.3% | 19.2% – 51.2% |
| 2 | 6/30 | 20.0% | 9.5% – 37.3% |
| 3 | 5/30 | 16.7% | 7.3% – 33.6% |
| 4 | 4/30 | 13.3% | 5.3% – 29.7% |

**A perfect round cannot pass.** 0/30 has a 95% upper bound of **11.4%**; 0/35 — the entire Daman
corpus — gives **9.9%**. Neither clears ≤5%. Demonstrating that bar needs roughly **100** clean
bodies.

**Rounds 2, 3 and 4 are not distinguishable from one another.** Their intervals overlap completely;
6 → 5 → 4 is a difference of two articles. The "plateau" reading and the "real improvement" reading
are both unsupported by this data. What round 1 → round 4 does support is that the rule-wording fix
helped — those two intervals barely overlap.

## Why the corpus cannot simply be widened

**Daman Markets (prod) is the only regulated workspace on the platform** — checked across every
client with ≥10 usable bodies. MENA Fintech, takaful emarat, South Era Network and the rest carry no
jurisdiction, so their bodies are not judged against a compliance ruleset and cannot join this
corpus. There is no larger sample available today.

## A second correction

The harness comment described its corpus as "Daman bodies that SHIPPED", and the prereg frames the
headline as "the refusal rate on work we already publish". Neither is true: the query filters on
`is_current` with **no review-status filter**, and **zero** Daman outputs have ever reached
`approved` or `published`. The measured figure is the refusal rate on **drafts**. Corrected in the
script; the prereg is binding and additive-only, so it is recorded here rather than edited there.

## The decision, and when to revisit

**The ≤5% bar stands.** Confirmed with the product owner 2026-08-29 against the underlying business
question: at ~35 articles/month, a tolerance of **1–2 wrongly-blocked articles per month** puts the
acceptable rate at 3–6%. The bar was well chosen; only the sample was too small to test it.

**Re-run when the corpus reaches ~100 usable Daman bodies**, not before. Daman began producing in
August 2026 at ~35/month, so that is roughly **late October 2026**. One properly-powered round then
is worth more than four underpowered ones, and this addendum exists so nobody spends a fifth round
first.
