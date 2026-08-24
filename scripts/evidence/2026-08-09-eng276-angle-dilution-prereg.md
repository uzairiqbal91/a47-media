# ENG-276 — angle-relevance dilution vs refusal: pre-registration

**Date:** 2026-08-09 · **Issue:** ENG-276 · **Script:** `scripts/eng276-angle-dilution.ts`
**Written BEFORE the first judge call.** Criteria below are fixed; the results doc may not move them.

## The question

ENG-277's baseline killed the *volume* half of ENG-276's causal chain: within Daman Markets, refused
and passed bodies had indistinguishable evidence volume (median 16,000 vs 15,513 chars) and the
refused ones carried *less* expansion pressure. Only the *relevance* half survives:

> A source can be genuinely relevant to the broad SEARCH TOPIC and worthless to the NARROW ANGLE the
> piece is written on. It still consumes the evidence budget the writer and the judge both read.

**Does off-angle evidence predict refusal?**

## Corpus

Daman Markets, all 18 current `factual` outputs with a resolvable body and verified sources — the
only workspace with a usable split (**10 refused / 8 passed**) and the source of 10 of the 13
refusals in the baseline. Every body predates `7adf9f00`.

Approximately 90 source rows. The whole corpus is measured; there is no sampling.

## The angle, and why it is not the article's own headline

**ANGLE := `news.title`** — the story headline selected before the writer runs.

The tempting alternative is the article's own H1 or lede, which is literally the angle that got
written. It is rejected for **circularity**: if the writer fabricated, the fabrication is *in* the
lede, and sources would be judged irrelevant to an invented angle. That biases the measurement
towards the hypothesis under test. `news.title` is fixed before generation and cannot be contaminated
by the writer's output.

Recorded cost of that choice: `news.title` is one line, so it is a thinner angle statement than a
lede. If the result is null, "the angle statement was too thin to discriminate" is a live alternative
explanation and must be reported as one.

## Instrument

The **production relevance judge**, reused rather than reinvented, with the ANGLE substituted for the
search topic — so any difference measured is attributable to the substitution and nothing else:

```
Does the SOURCE TEXT substantiate this topic? Answer "supports" only if it clearly does. Topic: ${angle}
```

- `judgeGrounded` and `VERIFY_VERDICT_SCHEMA` (`supports` / `does_not_support` / `unclear`), both
  matching `verifySources`.
- **Model: Sonnet 4.5, NOT production's `HAIKU_MODEL`.**

### The model amendment, made before any judge call

This document first specified `HAIKU_MODEL`, to mirror `verifySources` exactly. Changed to Sonnet 4.5
on @andreteow's direction, **before the first judge call — no data existed to be influenced by this.**

The reasoning is sound and worth recording: **angle-relevance is a subtler judgement than
topic-relevance.** "Does this page bear on *US blue-chip index movements*" is close to keyword
matching; "does it bear on *this specific angle about Dow component divergence*" requires holding the
angle's actual claim in mind. A judge too weak for the question returns noise, and noise here does not
land neutrally — it **biases towards the NULL**, because random verdicts equalise the two arms. Running
the instrument at Haiku and reporting "no effect" would have been the cheapest possible way to get the
answer wrong.

What the substitution costs, stated now: the measurement no longer answers *"would production's
existing gate catch this?"* It answers *"is there off-angle dilution to catch?"* — which is the
question that decides whether Option C is worth building. If the result is positive, a follow-up at
Haiku is needed before assuming production's gate could act on it.

`maxTokens` is left at `judgeGrounded`'s default of 3,000. Sonnet is reasoning-capable, and a
reasoning model under a tight cap returns `finish_reason: length` with empty content — the ENG-271
failure exactly. 3,000 is the post-ENG-271 default and is ample for an enum verdict.
- The judge sees only the angle and one source excerpt. It never sees the article body, the claim-check
  verdict, or which arm the body is in, so it is **blind by construction**.
- Source text judged is the excerpt **as included by `buildVerifiedSet(sources, MAX_MULTI_SOURCE_BODY_LENGTH)`** —
  the string the writer and the claim-check judge actually read, not the untrimmed stored excerpt.

**OFF-ANGLE := verdict is not `supports`.** `unclear` counts as off-angle, matching what `verifySources`
does with it.

## Primary criterion, fixed now

For each body: `offAngleShare = Σ(included chars of off-angle sources) / Σ(included chars of all judged sources)`.

**PRIMARY:** median `offAngleShare`, refused arm vs passed arm.
**Directional prediction:** refused > passed. The chain predicts refused bodies carry a larger share of
their evidence budget in material that does not bear on their angle.

**Decision rule, fixed before the data:**

| outcome | reading |
| -- | -- |
| refused median exceeds passed by **≥ 10 percentage points** | the chain is supported; ENG-276's Option C has a measured basis |
| difference **< 10 pp in either direction** | NULL. ENG-276's causal chain is dead in **both** forms, and the 46.4% belongs to the writer, not to retrieval |
| passed median exceeds refused by ≥ 10 pp | the chain is inverted — off-angle evidence is associated with *passing*, which needs its own explanation before anything is built |

10 pp is chosen because the Panama City case consumed 14.4% of one budget: a real dilution effect of
the kind this ticket was filed about is of that order, and an effect smaller than 10 pp does not
justify a per-source model call in production.

**SECONDARY (reported, not decisive):** count of off-angle sources per body; whether any body is
majority off-angle by budget share; the same split by search-query breadth.

## Power, stated before the result

n = 10 vs 8. This bounds a **large** effect only. A null result here does not prove no effect exists;
it proves no effect of the size that would justify Option C. That distinction goes in the results doc
whatever happens.

## Guards

1. **Judge failures are excluded from BOTH numerator and denominator, and counted.** `judgeGrounded`
   fails CLOSED to `does_not_support`, so an outage is indistinguishable from a real off-angle verdict
   and would manufacture exactly the finding predicted. If failures exceed **10%** of judgements the
   headline is suppressed, not footnoted. This is the third instance today of the same trap — see
   `scripts/evidence/2026-08-09-eng275-live-workspace-refusal-rate.md`, "How the first number was wrong".
2. **A share is never computed off an empty set.** A body with zero completed judgements is dropped
   from the arm and reported as dropped, never scored 0%.
3. **No per-body verdict is inferred from the aggregate.** The refused/passed labels come from the
   ENG-277 run's stored JSON, not from re-judging.
4. Spend ceiling read from OpenRouter usage before each call. Haiku, ~90 calls — expected well under $1.
