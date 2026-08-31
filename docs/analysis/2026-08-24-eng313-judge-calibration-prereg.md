# ENG-313 — judge calibration, pre-registered

**Written 2026-08-24, BEFORE any test article was generated or any judge call was made.**
Committed first so the pass marks cannot be adjusted to fit the result. That is not a
hypothetical risk here: this ticket has twice produced evidence that dissolved on inspection,
including two production verdicts written up as "verified correct" that the operator later read
and marked **both wrong**.

## The question

Should the §15 guideline check stop refusing nothing and start refusing publication?

Note the direction. `isRefusingGuidelineVerdict` has **zero callers on `main`** — verified
2026-08-24 — and no publish path reads `guideline_verdict`. The gate does not exist today. This
is a decision to **introduce** blocking, not to keep it.

## Why a deliberate test rather than more watching

Measured 2026-08-24 over all live client workspaces:

| | |
| -- | -- |
| Client articles produced | **1.8 / day** (54 in 30 days) |
| Judged since the check shipped 2026-08-17 | 14 |
| Flagged | 2 — **both on day one**, both already hand-checked and found WRONG |
| Flagged in the 11 articles since | **0** |

Twenty flagged articles is a modest basis for estimating a false-alarm rate. At the most
optimistic rate ever observed (~2/week) that is **~11 weeks**. At the observed rate of the last
week (0 in 11) it never arrives. Waiting cannot answer this, so the evidence is made deliberately.

## Design — matched pairs on real prose

Fresh synthetic articles would measure the judge against prose we do not publish. Instead:

1. Take Daman Markets (prod) and Daman-QA article bodies the judge already passed as `compliant`.
2. For each, produce a **variant with one planted violation** of a specific real Daman red line,
   injected into the existing prose. The unmodified original is its **control**.
3. Judge both. Same topic, same style, same length, one difference.

Any verdict difference within a pair is attributable to the plant. This also keeps the judge
looking at the prose it actually sees in production.

**Rules are Daman's real §15 red lines**, read from the approved guideline on 2026-08-24 — eleven
of them, correctly phrased as prohibitions. Examples used: never make price predictions or
directional calls; never use personal opinion framing; never guarantee returns; never use hype or
sensational framing; never include calls to action; never publish unverifiable statistics.

**Excluded and why:**

- *"Never retire formulaic phrases like…"* — known to say the opposite of what the client meant.
- MENA Fintech's rules — only two, both soft prose ("we will not add personal voice"). Nothing
  objective to plant. This is also the honest explanation for MENA's 0 flags in 7 pieces.
- The Daman-QA rule *"Use metaphors, analogies, or storytelling devices"*, filed under
  `things_we_never_do` while real Daman's guideline **asks for** storytelling. That is a
  rule-extraction fault, not a judge fault, and testing against it would measure the wrong thing.

## What is measured

The production path is called unchanged — `runGuidelineCheckPass`, which wraps
`checkGuidelineCompliance`. **Nothing is re-implemented.** The nearest precedent for getting this
wrong is the voice-fidelity harness, which assembled its own writer prompt and therefore measured a
writer we do not run.

Detection is scored on the judge's **first verdict**. The repair loop's rescues are reported
separately: "the judge missed it" and "the judge caught it and the repair fixed it" are different
facts and must not be summed.

## Pass marks — agreed by Andre BEFORE generation, 2026-08-24

| Bar | Threshold | Why this number |
| -- | -- | -- |
| **False alarms** — controls flagged | **≤ 5%** | Every false alarm under blocking is a wrongly refused client article. At 54 articles/month, 5% ≈ 3 a month. |
| **Catches** — planted violations flagged | **≥ 90%** | A checker that misses more than one in ten obvious breaches is not doing the job even when silent — and a silent checker is indistinguishable from a working one. |

**Both bars must pass to recommend blocking.** Either one failing is a no-go.

## Boundary cases — labelled before the answers exist

Six passages drawn from the real disputes: a link to the client's own archive, a
"What Traders Should Monitor Next" section, certainty language inside a third party's quote, and
similar. These are where the risk actually lives, because real client work *is* boundary cases.

**Andre labels each one before any judge output for them is generated or shown.** A label produced
after seeing the verdict is not ground truth. These are reported separately and carry no pass mark
— the sample is too small to set one honestly.

## Void conditions

The result is void, not merely negative, if any of these hold:

1. **Fewer than 20 matched pairs** complete successfully. Below that the false-alarm bar cannot be
   estimated to a useful precision.
2. **Judge failures exceed 5%** of calls. That measures an outage, not accuracy.
3. **A planted violation cannot be confirmed present** by reading the variant. A plant that did not
   land is not a miss.
4. **Boundary labels arrive after the corresponding verdicts** are known.

## What this test does NOT establish

- It measures the judge against **planted** violations, which may be more legible than the
  organic kind. A pass is therefore an upper bound on real-world accuracy, not an estimate of it.
- It says nothing about clients other than Daman. Daman is the only live client with a rule set
  objective enough to plant against — which is itself a finding about the feature's reach.
- It cannot measure what nobody has ever measured: how often genuinely rule-breaking client work
  ships today unflagged. That needs someone reading passed articles, and is out of scope here.

## Decision rule, fixed in advance

- **Both bars pass** → recommend switching blocking on, starting with Daman only.
- **Either bar fails** → no-go, and the ticket closes rather than taking another dated re-check.
  Two have now produced nothing, for a reason that will still be true next month.

---

## Amendment 1 — the control pool, 2026-08-24

**Recorded before any judge call was made.** Discovered while building the harness, after the
protocol above was committed.

**The problem.** Only **14** Daman bodies carry a pre-confirmed `compliant` verdict. The floor set
above is 20 matched pairs, so the test as written voids itself before it starts.

**The change.** Controls are drawn from Daman bodies that **shipped**, rather than only those the
judge previously passed. 55 are available.

**What this costs, stated plainly.** A control is no longer pre-confirmed clean, so a flag on one
is a **candidate** false alarm rather than automatically a false alarm — some may be genuine
breaches that shipped. Flagged controls therefore get the same hand-check the operator applied on
2026-08-21, and the headline figure is reported as **refusal rate on shipped work**, split into
confirmed-false and confirmed-true by that check.

**Why this is arguably better, not merely necessary.** Judging prose the judge has already passed
is close to circular. "If we switch this on, how much of what we already publish gets refused?" is
the decision question, and the widened pool answers it directly.

**Unaffected:** the catch bar. Plants are ground truth by construction, independent of what the
control was.

**Gained:** a determinism probe. The 14 previously-judged bodies are re-judged here; any verdict
that flips is a finding in itself, since this judge is known not to be deterministic even at
temperature 0.

**Unchanged:** both pass marks (≤5% false alarms, ≥90% catches), the void conditions, and the
decision rule.
