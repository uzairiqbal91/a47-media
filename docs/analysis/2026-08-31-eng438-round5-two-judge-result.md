# ENG-438 round 5 — the §15 judge at n=130, two judges. NO-GO stands.

*Run 2026-08-31. Protocol: [`2026-08-24-eng313-judge-calibration-prereg.md`](./2026-08-24-eng313-judge-calibration-prereg.md)
§ Amendment 2, committed at `c2d9435c` **before any judge call in this round was made**.
Raw: `2026-08-31-eng438-round5-raw-sonnet45.json`, `2026-08-31-eng438-round5-raw-gpt56sol.json`.*

## Verdict: both judges FAIL the false-alarm bar. Enforcement stays off.

| | production `anthropic/claude-sonnet-4.5` | candidate `openai/gpt-5.6-sol` | bar |
| -- | --: | --: | -- |
| **False alarms** (read A) | **22.3%** (29/130) | **75.4%** (98/130) | ≤ 5% ❌ ❌ |
| 95% CI (Clopper–Pearson) | [15.5%, 30.4%] | [67.1%, 82.5%] | |
| **Catches** | **100%** (130/130) | **100%** (130/130) | ≥ 90% ✅ ✅ |
| Judge failures | 0 / 390 calls | 0 / 390 calls | ≤ 5% ✅ ✅ |
| Decidable pairs | 130 | 130 | ≥ 20 ✅ ✅ |

No void condition fired on either arm. **Detection was never the problem and still isn't** — every
planted breach was caught by both judges, in every round ever run. The whole question is, and has
always been, how much clean client work a live gate would refuse.

## The corpus finally makes the bar testable — that was the entire blocker

ENG-438 was parked by PR #726 on a power argument, not a judge argument: 35 bodies cannot
demonstrate ≤5%, so a fifth round was refused before it was run. That is now resolved.

| n | a perfect round (0 false alarms) | round 4's observed 4/30 |
| --: | -- | -- |
| 30 | 95% upper bound **11.4%** — cannot clear 5% | 13.3%, CI **[3.8%, 30.7%]** |
| **130** | 95% upper bound **2.8%** — clears 5% | — |

So round 5 could have passed, arithmetically, in a way rounds 1–4 could not. It did not pass.

**And round 4's "plateau" was noise.** Its 13.3% carried a 95% interval of [3.8%, 30.7%]. The n=130
measurement of the same judge on the same client is **22.3%**, which sits inside that interval. The
sequence 33% → 20% → 17% → 13.3% was never evidence of convergence; #726 said the rounds were
mutually indistinguishable and this round confirms it against a fourfold larger sample.

## Changing the judge makes it worse, decisively

`openai/gpt-5.6-sol` was run on **identical items** — same 130 bodies, same extracted rules, same
seven plants — so the judge is the only variable. It is **3.4× worse** than the judge in production.

Its flags are not incoherent; they are *literal*. It reads "Never use idiom or wordplay that won't
survive Arabic translation" and flags **"war chests"**, **"follow suit"**, **"moved in lockstep"**,
**"connected dots"**, **"stagflation-lite"** — 25 articles on that rule alone. Each is defensible.
Daman's house prose simply uses English idiom constantly, and the rule as written forbids it.

That is the finding underneath the number: **the gap is not judge quality. It is that Daman's
written red lines are stricter than Daman's own practice.** A better judge reads the rules more
faithfully and refuses *more* work, not less.

## Hand-screening does not rescue it

Prereg Amendment 1 makes a flagged control a *candidate* false alarm, so all 29 Sonnet flags were
screened against the article text. Classification rule stated before the counts, and auditable from
the raw JSON:

| class | n | basis |
| -- | --: | -- |
| **Confirmed false alarm** | **15** | see below |
| **Confirmed genuine breach** | **2** | article contains an imperative instruction |
| Corpus contamination — not an article | 2 | social/thread output, judged as prose |
| **Uncertain, needs the operator** | 10 | mostly uncited statistics; no evidence span stored |

**Screened false-alarm rate: between 11.5% (15/130, every uncertain case genuine) and 19.2%
(25/130, every uncertain case false).** Against a bar of 5%, that is **2.3× to 3.8× over**. There is
no screening outcome that passes.

### The 15 confirmed false alarms

- **4 are self-contradicting verdicts.** The judge returned `violated` while its own stated reason
  says the behaviour is allowed:
  > *"The section heading 'What Gulf Investors Should Watch' followed by monitoring guidance **is
  > acceptable under the rule's explicit exception** for pointing readers toward what is worth
  > watching."* — verdict: `violated`

  > *"The article tells readers to 'watch' and 'monitor' specific market indicators, **which the rule
  > explicitly permits as acceptable**."* — verdict: `violated`

  This is a defect, not a judgement call: the record convicts and acquits in the same breath.
  Filed as **ENG-484**.
- **8 flag the investment-advice rule on articles with no instruction in them.** Across all 29
  flagged articles only **two** contain an imperative — *"Investors should prioritize assets from
  Qatar and UAE…"* and *"Investors should group GCC countries… assigning optimal portfolio
  weights."* The other flags fire on a *"What Gulf Traders Should Monitor"* heading or on analytical
  framing about positioning, which the rule's carve-out explicitly permits.
- **2 are the call-to-action rule stretched to cover a link to Daman's own archive.** The rule names
  *subscribe, share, comment*. **This exact false-alarm shape was hand-labelled wrong by the
  operator on 2026-08-21** and recorded in ENG-313's memo. It is still firing, unchanged.
- **1 reason is factually wrong**: the judge called a *"July 2026 employment report"* unverifiable
  because it *"references a future date"*. July 2026 is in the past.

Both confirmed genuine breaches carry a superscript citation — the writer turned a cited paper's
recommendation into an instruction to the reader. That is the mechanism ENG-313's remeasurement
already identified, showing up here as a real, blockable defect.

## The non-determinism is much smaller than round 1 suggested

Every control was read **twice** (Amendment 2). Round 1's alarming 29% flip rate was 2 of 7.

| | Sonnet 4.5 | GPT-5.6-sol |
| -- | --: | --: |
| Disagreement on identical text | **2.3%** (3/130) | 12.3% (16/130) |
| Per-read false alarms | 22.7% (59/260) | 77.7% (202/260) |
| Flagged by at least one read | 23.8% | 83.8% |

**Production's judge is far more stable than feared** — 2.3%, not 29%. The "an operator reruns a
refused piece and watches it sail through" worry is real but rare. It is not what is blocking
enforcement; the false-alarm rate is, and the per-read and read-A figures agree to within half a
point, so the headline is not an artefact of which read was scored.

## The generated corpus behaves exactly like the organic one

95 of the 130 bodies were produced 08-29..08-31 by ENG-448 / ENG-463 measurement work rather than by
client automation, so Amendment 2 required the strata to be reported separately.

| stratum | n | Sonnet false alarms | GPT false alarms | catches |
| -- | --: | --: | --: | --: |
| pre-burst (≤ 08-28) | 33 | 21.2% | 75.8% | 100% |
| burst (08-29..31) | 97 | 22.7% | 75.3% | 100% |

**They are indistinguishable.** That is a genuine methodological result and it matters beyond this
ticket: it says corpus generated deliberately for measurement is usable evidence about this client's
prose, which is what makes the "generate rather than wait" strategy legitimate.

## Two defects in the instrument, recorded rather than quietly fixed

1. **The corpus rule admits non-articles.** 3 of 130 bodies are social/thread outputs — one opens
   *"A thread on"*, one carries a 🧵. `is_current` + body length does not distinguish an article from
   a thread, and judging a thread against article red lines is a category error. It is 2.3% of the
   corpus and does not move the verdict, but the rule should exclude them.
2. **Violation evidence spans are not stored.** The harness records `{rule, reason}` only, so 10
   flags could not be screened to a conclusion without re-reading full articles. Storing
   `violation.evidence` would make every future round screenable from the raw file alone.

## What this settles

ENG-438's own text: *"If two more rounds plateau above it, the honest conclusion is that a prose
judge cannot hit this bar and the design needs changing, not tuning."*

Round 5 is stronger evidence than that clause anticipated — not another 30-body round, but **130
bodies and two different model families**, both failing, one catastrophically. Together with the
finding that GPT fails *by reading the rules more faithfully*, the conclusion is not "keep tuning":

**A prose judge applying Daman's §15 rules as written will refuse a large fraction of Daman's own
work, because those rules do not describe how Daman actually writes.** Enforcement stays off, and
the next move — if anyone wants one — is to reconcile the rules with the client's practice, not to
try a sixth round or a seventh model.

**ENG-313's NO-GO stands.** Nothing here reopens it.
