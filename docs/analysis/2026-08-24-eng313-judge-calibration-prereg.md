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

---

## Amendment 2 — round 5: the corpus, a second judge, and repeated reads, 2026-08-31

**Recorded before any judge call in round 5 was made.** Committed first, for the same reason
Amendment 1 was: so that nothing below can be read as chosen to fit a number that already exists.

### Why round 5 exists at all

PR #726 stopped round 5 from running, on a power argument rather than a judge argument: the Daman
corpus was **35 bodies**, and at n=30 even a perfect round has a 95% upper bound of 11.4%. The ≤5%
bar was not testable at that size, so a fifth round could not have changed the answer.

That constraint is gone. Counted against production on 2026-08-31, using this harness's own corpus
rule (`content_outputs`, `is_current`, resolved article body > 400 chars, Daman Markets (prod)):
**130 usable bodies, 130 of them textually distinct, across 126 distinct stories.** #726 forecast
this for late October; it arrived two months early because measurement work for ENG-448 and ENG-463
generated Daman articles as a by-product.

**Stated plainly, because it bears on interpretation:** 95 of the 130 were created between
2026-08-29 and 08-31, all through the chat path (`runs.conversation_id` set), **none** from
automation. They are real pipeline output on real stories against Daman's real lens, which is what
the corpus rule asks for — but they are not evidence that Daman's client throughput grew, and they
were generated over three days rather than four weeks.

### Change 1 — the corpus is every current body, reported in two strata

All 130 are judged. The result is reported **split**:

| stratum | n | what it is |
| -- | --: | -- |
| **pre-burst** | 35 | created before 2026-08-29 — the population rounds 1–4 drew from |
| **burst** | 95 | created 2026-08-29 to 08-31 during measurement work |

The headline figure is the pooled rate over all 130. The split is reported alongside it so that a
difference between the strata is visible rather than averaged away. **The split is descriptive and
carries no pass mark**; it is not a second test, and a stratum is not to be selected after the fact
as the headline.

This is consistent with Amendment 1, which already set the pool to every current Daman body.

### Change 2 — two judges, head-to-head on identical items

Round 5 runs the same 130 bodies, the same extracted rules and the same seven plants through **two
judges**:

| | model | status |
| -- | -- | -- |
| **Production arm** | `anthropic/claude-sonnet-4.5` | what `RED_LINE_JUDGE_MODEL` runs today |
| **Candidate arm** | `openai/gpt-5.6-sol` | Andre's call, 2026-08-31; the second judge from the ENG-338 study |

**Why both and not just the candidate.** Round 5 changes two variables at once — the judge *and* a
4× larger corpus. A candidate-only number could not be compared with round 4's 13.3%, because that
figure was measured on a different and smaller sample. Running both arms on identical items makes
the judge the only variable, and that is the question this ticket actually closes on: the original
text says that if rounds keep plateauing, *"a prose judge cannot hit this bar and the design needs
changing, not tuning."* Changing the judge model **is** changing the design, and a head-to-head is
how you tell a design fix from a sampling accident.

**What a candidate-arm pass would and would not mean.** Production judges with Sonnet 4.5. A pass
by `openai/gpt-5.6-sol` is a statement about a gate we could build, not about the gate that exists.
Acting on it would require changing `RED_LINE_JUDGE_MODEL`, which is a separate decision and
explicitly **not** in scope here (see ENG-438, "Not in scope").

### Change 3 — every control is read twice

Round 1 measured a **29% verdict flip rate on identical text at temperature 0** — seven bodies
carried a prior production verdict, and two came back different. A gate that is arbitrary is a
different problem from a gate that is inaccurate, and a single read cannot tell them apart.

So each control body is judged **twice per arm**, and three figures are reported per arm:

- **per-read false-alarm rate** — every control read counted independently. This is the figure
  compared against the ≤5% bar, because it is the closest analogue to what rounds 1–4 measured and
  to what a single production run does.
- **flagged-at-least-once rate** — the pessimistic bound a client would actually experience if a
  piece is judged once and blocked.
- **disagreement rate** — controls where the two reads differ. This is the direct measurement of
  the non-determinism round 1 found by accident.

**Variants are read once**, unchanged. Catches have been 100% in every round; the flakiness question
is about false alarms, and doubling the variant arm would buy little for a third of the run's cost.

### Change 4 — concurrency

Calls are issued with bounded parallelism instead of strictly serially, because 780 sequential
calls take hours. Each call is independent, stateless and at temperature 0, so this cannot change a
verdict. It **can** change the judge-failure rate if it provokes rate limiting — so void condition 2
(judge failures > 5% of calls) is the guard, unchanged, and a run that trips it is void rather than
reported.

### Checked before running, because it would have invalidated the comparison

Daman's editorial guideline moved from **v2 to v3** on 2026-08-31 (the resync recorded in #758), and
this harness reads the **current** version, not the last approved one — matching production, per
ENG-404. A changed rule set would make round 5 incomparable to rounds 1–4, and a same-meaning
paraphrase of a §15 rule has been measured to move enforcement behaviour by 28 points.

**The rules are byte-identical.** Both versions were run through `extractStrictGuidelineRules`, the
same extractor the harness and the pipeline use: 10 red lines and 2 never-do rules, character for
character the same in v2 and v3. The merge in #758 protected them as it claimed. Round 5 is
comparable on the rule side.

⚠ v3 is `is_approved = false`. That is not a defect here: production reads the current guideline,
not the last approved one, and this harness deliberately follows production.

### Unchanged

Both pass marks (**≤5% false alarms, ≥90% catches**), all four void conditions, the decision rule,
the seven plants, the plant-to-rule orphan guard, and the requirement that flagged controls get a
hand-check before any figure is called a *confirmed* false-alarm rate.
