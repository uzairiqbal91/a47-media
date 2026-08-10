# ENG-274 — the blind read: 75% of the claim check's refusals are false flags

**Date:** 2026-08-09 · **Issue:** ENG-274 · **Packet:** [`2026-08-09-eng274-blind-read-packet.md`](./2026-08-09-eng274-blind-read-packet.md) · **Key:** `…-key.json`
**Reader:** Andre (blind to arms) · 18 articles, 68 marks, all 68 returned

The question ENG-274 has been open on since this morning: of the ~46% of live client articles the
claim check refuses, how many deserved it? Four mechanical attempts failed to answer it. A human read
answers it.

> ## Label revision, 2026-08-09 — after the read
>
> Asked to resolve the one conflicting pair (claim 8.2 published vs 11.1 blocked, both dated index
> moves), the reader answered **"both block"**. That makes Article 8 a BLOCK, so the gate was right
> about it, and the false-flag rate becomes **8/12 = 67%**.
>
> **The as-marked 75% stays the primary figure.** Revising a label after seeing the analysis is exactly
> what pre-registration exists to prevent, so the blind result is reported first and the revision
> second. Nothing turns on the difference: 67% and 75% both mean most refusals are wrong, and the
> binomial interval on 8/12 still runs roughly 35%–90%.
>
> Consequence for ENG-278: the threshold gap is **2 articles (1 and 12), not 3.** It survives — the
> reader still publishes articles carrying a confirmed unsupported claim — but on a narrower base.

## Result

| the 13 articles the gate REFUSED | |
| -- | -- |
| reader would also **block** | **3** |
| reader would **publish** — the gate was wrong | **9** |
| reader can't tell | 1 |
| **false-flag rate among decided** | **9/12 = 75%** |

| the 5 articles the gate PASSED (blind controls) | |
| -- | -- |
| reader would also publish | 1 |
| reader would **block** — the gate **missed** it | **2** |
| reader can't tell | 2 |

**The gate is wrong in both directions.** It is not a strict editor; it blocks work that should ship
*and* passes work that should not.

### Agreement with the editor is not distinguishable from chance

Over the 15 articles the reader decided:

| | |
| -- | -- |
| observed agreement | **27%** |
| agreement expected by chance, given both marginals | 40% |
| Cohen's κ | **−0.22** (SE ≈ 0.19, so the 95% interval spans roughly −0.59 to +0.16) |

The point estimate is *below* chance, but at n = 15 that interval includes zero. **The honest reading
is: agreement between the publish gate and the editor is indistinguishable from a coin flip.** Claiming
reliable anti-correlation would over-read the sample; claiming the gate tracks editorial judgement is
not supportable at all.

### Against ENG-171's calibration

ENG-171 measured this judge at **6% false flags / 100% detection** over 218 judgements on a labelled
corpus, and that number is why Opus 5 was chosen over Sonnet 4.5. On real live client copy with a
human editor: **75% false flags**, and 2 of 5 passes missed.

**ENG-171's calibration does not generalise to production copy.** That is ENG-274's "reading 2", which
this ticket originally dismissed on the strength of 4-for-4 and which the 2026-08-09 correction
reopened. It is now supported by the only instrument that can support it.

## The two shapes of disagreement

**Shape 1 — a threshold difference (3 of the 9 false flags: articles 1, 8, 12).** The reader confirmed
a nominated claim as genuinely NOT supported *and would still publish the article*. The gate blocks on
**any** unsupported claim; the editor blocks on **material** ones. An unsupported characterisation in
paragraph nine is not a reason to spike a piece.

That is a **specification** gap, not a calibration gap. No amount of judge tuning fixes it — the gate is
answering "is every claim supported?" when the editor's question is "is anything here materially
wrong?"

**Shape 2 — nothing found at all (6 of the 9: articles 4, 9, 10, 14, 15, 18).** The reader found no
unsupported claim among those nominated and would publish.

## Limits — and one that is provable

**The reader's PUBLISH means "no defect visible in this packet", not "I audited this article".** The
packet showed 2–3 nominated claims per article, chosen by a model. A gate objection to something never
nominated would be invisible.

**This is not hypothetical — it happened, and it is measurable.** Article 15 (`77c4330b`) is the article
whose **fabricated citation title** *"Perpetual Futures Crypto Trading Explained"* was independently
confirmed absent from its sources by database query earlier the same day. The localiser never nominated
that claim; it nominated a different attribution instead (S&P Dow Jones Indices licensing). So the
reader's PUBLISH on Article 15 **does not overturn that finding — it never saw it.**

Therefore **75% is an upper bound on "refusals with no defect", biased upward.** The true false-flag
rate is at or below it. Even so: a binomial interval on 9/12 runs from about **43% to 93%**, so *most
refusals being wrong* survives the correction comfortably.

Three further limits, stated plainly:

1. **n = 13 refusals, one reader.** Wide intervals on everything above.
2. **The reader is not a naive editor** — Andre knows this investigation's hypotheses. Blind to arms, not
   blind to context.
3. **All 18 articles predate `7adf9f00`.** ENG-277 re-measures the refusal *rate* post-fix; this read
   would need repeating to know whether the *quality* of refusals changed.

## The localiser's own accuracy, since it decides what a reader sees

| the 50 nominated claims | |
| -- | -- |
| reader confirmed **NOT supported** | **12 (24%)** |
| reader found supported | 28 (56%) |
| reader can't tell | 10 (20%) |

**A 24% hit rate.** Calling these "nominations" rather than "findings" was the right call — reported as
findings they would have been three-quarters wrong, which is precisely how the four earlier mechanical
attempts went astray.

## What this changes

1. **The 46.4% refusal rate is mostly cost, not protection.** Roughly a third of live client articles are
   being blocked for nothing — the operational tax of the gate, not its value.
2. **ENG-171's calibration must be rebuilt against live copy.** And there is now a real labelled corpus
   to rebuild it on: **50 human-labelled claims and 18 human article verdicts on production bodies**,
   which is exactly what ENG-171's synthetic corpus lacked.
3. **The gate's question is arguably the wrong question.** Shape 1 says materiality, not completeness, is
   the editor's bar. Any recalibration that keeps "every claim must be supported" will keep failing the
   same way.
4. **Do not simply loosen the gate.** It missed 2 of 5 passed articles. Loosening a gate that is already
   near chance makes it worse in the direction that matters.
