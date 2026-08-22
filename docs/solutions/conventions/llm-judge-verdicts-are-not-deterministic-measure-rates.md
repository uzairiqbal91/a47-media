---
title: "LLM-judge verdicts are NOT deterministic at temperature 0 — measure rates on fixed evidence, never conclude from one trial"
date: "2026-07-25"
category: "conventions"
module: "src/lib/ai/grounded-judge.ts, src/lib/ai/verify-sources.ts, src/lib/content/claim-check.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - changing anything that feeds a grounded judge (extraction, excerpt selection, prompt text, judge model)
  - claiming a change improved or regressed a judge-gated outcome such as U2 source recall or the U8 publish gate
  - calibrating U8 against a corpus (ENG-171) or aligning the writer corpus (ENG-170)
  - reviewing a PR whose evidence is "I ran it and it passed/blocked"
tags:
  - llm-judge
  - non-determinism
  - measurement
  - grounded-judge
  - source-verification
  - claim-check
  - calibration
---

# LLM-judge verdicts are NOT deterministic at temperature 0 — measure rates on fixed evidence, never conclude from one trial

> **⚠ SCOPE, added 2026-08-22.** What was measured here is `judgeGrounded` — the U2 source-verification and U8 claim-check judge. It is not a measured property of every model call in this repo, and the title says more than the evidence does. That over-reach has already cost something: ENG-384's ticket cited this finding (via ENG-135) to argue that character-identical output from the **§15 red-line judge** was improbable, and therefore that a stored record must have been replayed. That judge is a different function calling `callOpenRouter` directly, and it did not exist until 2026-08-17 — twenty-three days after this doc was written. The replay theory was wrong, and the real mechanism was a fabrication (see the second *Watch out* below).
>
> The rule below — never conclude from one trial — is sound and transfers to any judge. The *rate* does not: measure it on the judge you are actually claiming about.

## Context

`judgeGrounded` (`src/lib/ai/grounded-judge.ts`) calls OpenRouter with `temperature: 0`,
`responseFormat: { type: 'json_object' }` and `maxRetries: 1`. Its verdict gates real behavior in two
places: U2 drops a source when the verdict is not `supports` (`verifyOne` in
`src/lib/ai/verify-sources.ts`), and U8 blocks a publish when the verdict is not `supported`
(`checkClaims` in `src/lib/content/claim-check.ts`).

`temperature: 0` reads like "deterministic", so it is natural to run a before/after comparison once
and treat the result as a fact. During ENG-135 (PR #441) that assumption was tested directly, because
the plan flagged a risk (R-A) that the sharper extraction might shift U2 verdicts. Judging the OLD
extraction text and the NEW extraction text with the **identical** question, at temperature 0, on the
same four live pages produced verdicts that **changed between runs minutes apart — on both sides of
the comparison**.

That is not a subtle effect. It was the same magnitude as the effect being measured, and it produced
two wrong conclusions in one session, both of which had to be retracted publicly on the PR and in
Linear:

1. A single aligned-vs-unaligned trial suggested that feeding the writer our verified excerpts
   "fixed" the publish gate. Repeated 4×, it did not — it moved the pass rate from 0/4 to 2/4.
2. Individual verdict flips in the R-A comparison were initially read as regressions when several of
   them oscillated on both sides across repeat runs.

## Guidance

**Never conclude from a single judge verdict.** Any claim of the form "this change made the judge
pass/block" needs a rate over repeated trials, not one observation.

Use this harness shape:

1. **Fix the evidence once.** Run retrieval and verification a single time and hold the resulting
   source set constant for every trial. If the evidence set moves between trials you are measuring
   two things at once. (Live pages also change under you — see *Watch out* below.)
2. **Repeat 3–4× minimum.** Fewer cannot separate signal from the observed noise floor.
3. **Judge the control on every trial, not once at the start.** For claim-check work the control is a
   deliberately misattributed body; it must block on every trial for the run to mean anything.
4. **Vary exactly one thing.** If you want to know what the excerpt change did, hold the writer input
   constant; if you want to know what the writer input did, hold the excerpts constant.
5. **Report the rate, not the verdict** — "3/8" or "0/4", never "it passed".

```ts
// Shape that produced the ENG-135 numbers (throwaway harness, not committed).
const verification = await verifySources({ candidates, topic, model: HAIKU_MODEL }) // ONCE
const sources = verification.verified.map(toPersistedShape)                          // held fixed

let variantA = 0, variantB = 0, controlBlocked = 0
for (let k = 0; k < TRIALS; k++) {
  const [a, b] = await Promise.all([buildBodyVariantA(), buildBodyVariantB()])
  const [rA, rB, rControl] = await Promise.all([
    checkClaims({ body: a, sources, contentClass: 'factual' }),
    checkClaims({ body: b, sources, contentClass: 'factual' }),
    checkClaims({ body: `According to CBS News, ${b}`, sources, contentClass: 'factual' }),
  ])
  if (rA.ok) variantA++
  if (rB.ok) variantB++
  if (!rControl.ok) controlBlocked++          // control judged EVERY trial
}
```

## Why This Matters

A judge-gated path has no cheap oracle. The only way to know whether a change to extraction, excerpt
selection, prompt text, or model actually moved the gate is to measure it — and a single-trial
measurement of a noisy process is worse than no measurement, because it carries false confidence into
a PR description, a ticket, and eventually someone else's planning.

The concrete cost in ENG-135 was two retractions and a near-miss: the n=1 result would have justified
shipping the ENG-170 one-liner as "the fix for the `factual` happy path". The n=4 result showed it
takes that path from *never publishing* to *publishing about half the time* — a real improvement, but
not the thing it was about to be sold as.

The flip side matters too: repetition is what let a genuine finding survive scrutiny. The R-A
regression was real (3 verdict flips in 12 judgments, root-caused to the article `<h1>` being
stripped as chrome), and after the fix the single remaining flip was stable across three repeat runs
and defensible as a correct tightening rather than a loss. Without repeats, neither the real
regression nor the real fix could be told apart from the noise.

## When to Apply

Apply whenever the outcome you are claiming depends on a `judgeGrounded` verdict:

- changing `extractHtmlText`, `selectRelevantExcerpt`, `EXCERPT_MAX_CHARS`, or anything else that
  alters what the judge reads
- changing `buildInstruction()` or the two-block system prompt in `grounded-judge.ts`
- swapping the judge model (`CLAIM_CHECK_MODEL`, or U2's Haiku)
- the queued calibration work on ENG-171 and the corpus alignment on ENG-170 — both are measurement
  exercises, and both inherit this rule

Do **not** apply to deterministic code paths around the judge (budget arithmetic in
`buildVerifiedSet`, the legacy `excerpt_v` skip, the fail-closed branches). Those are unit-testable
and are covered by `src/lib/content/__tests__/claim-check.test.ts` with a mocked judge — mock the
judge for logic, measure the real judge only for calibration questions.

## Examples

**Measured during ENG-135, all on live sources with the real judges.**

R-A — did the extraction change shift U2 verdicts? Old vs new extraction text, identical question:

| | Regressions | Improvements |
|---|---|---|
| before the headline fix | 3 / 12 | 1 |
| after the headline fix | 1 / 12 | 0–2, run-dependent |

Repeating the *same* post-fix comparison three times returned (1 reg, 0 imp), (1 reg, 1 imp), and
(2 reg, 2 imp). Only one flip was stable across all three; everything else oscillated on both sides.
A single run would have reported any of those three as the answer.

Publish-gate decomposition — 4 trials, one fixed evidence set, one variable at a time:

| Writer reads | Evidence judged | Pass rate |
|---|---|---|
| Tavily `raw_content` (production) | post-fix 4k window | 0 / 4 |
| our verified excerpt | pre-fix head-500 | 0 / 4 |
| our verified excerpt | post-fix 4k window | 3 / 8 ≈ 37% |
| any of the above, misattributed | either | blocked 8 / 8 |

The n=1 version of row 3 was a single `ok: true`, which is what produced the retracted "proven fix"
claim. The control row is the reason the whole table is trustworthy: AE7 misattribution detection
never wavered, so a rising pass rate was not the gate quietly falling over.

**Watch out — live pages move under a repeated measurement.** The ENG-135 repro sources changed
between runs on consecutive days (a source set went 5 verified → 4 verified with no code change).
Fix the evidence set inside a run, and do not compare rates across runs whose evidence was fetched at
different times.

**Watch out — non-determinism is not uniform, and identical output twice is not evidence of a copy**
(added 2026-08-22, ENG-384). Variation lives in the answers the model *composes*. It collapses when
the output is a near-copy of a string that is already in the prompt — and the instruction half of a
judge prompt is usually the half that does *not* change between calls. Measured on the §15 red-line
judge, both directions in the same incident: a verdict derived from the article (a genuinely absent
required phrase) came back **differently worded** across two calls, while a verdict lifted from a
banned phrase quoted inside the rules block reproduced **character-for-character** across a
pre-repair and a post-repair judgement of two different bodies.

So a suspiciously stable repeated verdict is evidence about *where the output came from*, not about
whether it is correct — and a verdict that reproduces exactly across two different inputs is more
suspicious than one that wobbles. Before concluding that identical records mean a copied record,
compare their telemetry (`checkedAt`, `latencyMs`); a copy clones both. Full case:
[`a-judged-violation-must-cite-evidence-the-body-actually-contains.md`](a-judged-violation-must-cite-evidence-the-body-actually-contains.md).

## Related Issues

- `docs/solutions/security-issues/bare-substring-dedupe-drops-verified-sources.md` — the other
  source-verification defect where a plausible-looking check silently did nothing
- `docs/solutions/conventions/publish-surfaces-must-all-enforce-the-approval-gate.md` — the
  surrounding publish-gate contract these judges sit inside
- ENG-135 / PR #441 — where these numbers were produced
- ENG-170 (writer/verifier corpus divergence) and ENG-171 (U8 calibration against a labeled corpus) —
  both carry a shared acceptance measure phrased as a rate, for exactly this reason
