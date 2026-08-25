# ENG-276 — off-angle evidence does NOT predict a claim-check refusal

**Date:** 2026-08-09 · **Issue:** ENG-276 · **Script:** `scripts/eng276-angle-dilution.ts`
**Pre-registration:** [`2026-08-09-eng276-angle-dilution-prereg.md`](./2026-08-09-eng276-angle-dilution-prereg.md) — criteria fixed before the first judge call
**Judge:** Sonnet 4.5 via `judgeGrounded` · 73 judgements, **0 failures** · **$0.22**

## Result: NULL, and the sign is backwards

| PRIMARY — median off-angle share of the evidence budget | |
| -- | -- |
| refused (n=10) | **21.5%** |
| passed (n=8) | **29.2%** |
| **delta** | **−7.7 pp** |
| pre-registered threshold | ±10 pp |

**Passed bodies carried *more* off-angle evidence than refused ones**, and the gap is inside the
threshold either way. By the registered decision rule this reads NULL.

Secondary measures agree: median off-angle source count is **1 in both arms**. The two most extreme
bodies sit in opposite arms — `defc486b` **passed** with **69%** of its budget off-angle, `618db47c`
was **refused** with **75%**. Off-angle share does not separate the arms at either tail.

## What this closes

ENG-276's causal chain was:

> thin **or irrelevant** evidence → the writer has a story to tell and nothing to tell it with → it
> fills the gap → the claim check refuses

Both halves are now measured, and neither holds:

| form | test | result |
| -- | -- | -- |
| **thin** evidence | evidence volume, refused vs passed, within Daman Markets | **disproved** — median 16,000 vs 15,513 chars; refused bodies carried *more* evidence and *less* expansion pressure ([baseline](./2026-08-09-eng275-live-workspace-refusal-rate.md)) |
| **irrelevant** evidence | off-angle budget share, same corpus, Sonnet judge | **NULL, sign inverted** (this doc) |

**So the 46.4% refusal rate is not a retrieval artefact.** It belongs to the writer, or to the judge's
bar. Whatever is driving 10 of 18 Daman Markets bodies to be refused, the evidence they were handed is
not distinguishable — by volume or by angle-relevance — from the evidence handed to the 8 that passed.

That kills the cheap fix. ENG-276 opened with the hope that *"fixing retrieval reduces the refusal rate
without touching the judge or the writer prompt — a much cheaper fix than either."* It would not.

## What this does NOT close: off-angle evidence is real, and substantial

The null is about *prediction*, not *prevalence*. The measurement's incidental finding is that
**roughly a quarter of the evidence budget is off-angle on a median body** — 21.5% and 29.2% in the two
arms — and **2 of 18 bodies are majority off-angle by budget share.**

That is ENG-276's original observation, now quantified on live client work rather than on one Panama
City anecdote. It is a genuine evidence-quality defect: a fifth to a third of what the writer and the
claim-check judge both read does not bear on the piece's angle.

**So Option C (rank the `buildVerifiedSet` budget by angle-relevance rather than shortest-first) may
still be worth building — but as an evidence-quality improvement, not as a refusal-rate fix.** Its
business case is now "the writer sees more of the material that matters", and it must not be sold as
"this will reduce refusals", because this measurement says it will not.

## Limits, stated as pre-registered

1. **Power. n = 10 vs 8 bounds a LARGE effect only.** A null here does not prove no effect exists; it
   proves none of the size that would justify a per-source model call in production. A real 5 pp effect
   would be invisible at this n — and would also not be worth acting on.
2. **The angle statement is one line.** ANGLE was `news.title`, chosen over the article's own lede to
   avoid circularity (a fabricated lede would make sources look irrelevant to an invented angle, biasing
   towards the hypothesis). The cost is a thinner angle statement, so *"the angle was too thin to
   discriminate"* remains a live alternative explanation for the null. Testing it would need a
   non-circular richer angle — the pre-writing brief or the story summary, not the written body.
3. **Sonnet, not production's Haiku.** The model was raised on Andre's direction before the first judge
   call, because angle-relevance is a subtler judgement than topic-relevance and a weak judge's noise
   biases towards exactly this null. Zero judge failures at Sonnet, so the instrument was not the
   limiting factor. The result therefore answers *"is there off-angle dilution to catch?"* (yes, ~25% of
   budget) and *"does it predict refusal?"* (no) — but not *"could production's Haiku gate see it?"*,
   which no longer matters given the null.
4. **One workspace, pre-fix.** Daman Markets only, and every body predates `7adf9f00`. ENG-277 re-runs
   the refusal baseline post-fix; if the rate moves there, this measurement should be repeated before
   its null is carried forward.

## What to do with ENG-276 now

- **Items 1 and 3 (relevance) lose their urgency.** The defect is real but is not causing the refusals it
  was filed against. Re-scope as evidence quality, not fidelity.
- **Item 4 (paid-press-release detection) is untouched by this** and is independently justified — a forex
  broker's promo cited twice as authoritative is a defect regardless of whether it moves a refusal rate.
- **The 11-label backfill is untouched** and remains a small data fix.
- **The refusal rate is now the writer's problem or the judge's.** ENG-274's open question — how many of
  the refusals are correct — is the next thing that actually matters, and it needs the blind human read,
  not another script.
