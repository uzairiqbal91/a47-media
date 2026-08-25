---
title: "A correlation over three samples is the noise floor — and shipping is a stronger commitment than concluding, so it needs more evidence, not less"
date: "2026-08-17"
category: "conventions"
module: "src/lib/content/red-line-check.ts, src/lib/content/writer-prompt-signals.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - a prompt change is proposed to make a model follow an instruction it sometimes ignores
  - a before/after pattern over fewer than ~10 model outputs looks causal
  - shipping a fix whose mechanism has not been isolated, on the argument that it cannot hurt
  - choosing between a better prompt and a check on the finished output
  - a fix ships and the metric it targets is not re-measured afterwards
tags: [measurement, instruction-following, detect-only, canary, red-lines, instrumentation, small-n]
---

# A correlation over three samples is the noise floor

## Context

An operator set an unfakeable canary as a client red line — a literal sentence the article must contain — chosen precisely so compliance could not be misread or partially satisfied.

The first three production articles looked explanatory:

| words | honoured |
|---|---|
| 748 | ✅ |
| 618 | ✅ |
| 248 | ❌ |

Length. And a mechanism arrived with it: under a tight budget the writer sheds what reads as optional, and the red line was the last bullet of an appendix nested inside another section. A fix followed from the mechanism — hoist the red lines into their own block, last thing before the instruction to write, phrased to outrank the word count.

It shipped. Then:

| words | honoured |
|---|---|
| 298 | ✅ |
| 587 | ❌ |
| 428 | ✅ |
| 738 | ❌ |

A 738-word piece dropped it; a 298-word one kept it. **Length explains nothing.** Before the fix, 2 of 3. After, 2 of 4 — statistically indistinguishable. The fix has no demonstrated effect.

## Guidance

**Three samples of a model's output are the noise floor, not a signal.** When the variance you are measuring is the same magnitude as the effect you are looking for, a run of three can produce a clean pattern by chance alone. This repo already knows that for *judge* output; the same is true of the *writer*, and nothing here said so.

**The mechanism is the trap, not the correlation.** A bare correlation over n=3 invites suspicion. A correlation *plus* a plausible mechanism stops looking like a coincidence and starts feeling like understanding — and it is exactly then that a fix gets built. Ask what would have to be true for the pattern to be noise, and whether the next two samples could show it. Here each sample was one chat message. It was not done.

**Shipping is a stronger claim than concluding, so it needs more evidence, not less.** This repo's prior art on measurement discipline is extensive, and the near-misses in it were caught *before* merge. This one merged, on the argument that the change was harmless. Harmless is a reason not to worry about a fix; it is not a reason to believe in one. The bar for "this is worth keeping" is lower than for "this works" — do not let the first stand in for the second.

**Re-measure after shipping, or the record will show a fix for a defect that is still occurring.** The cost of acting on n=3 was not the hour spent on the hoist. It was that, unmeasured, the record would have shown a diagnosed cause and a shipped fix while the rate was unchanged — and the next person would have started from a wrong mechanism instead of an open question.

**Correct the artifact of the wrong theory, in place.** The hoist was kept: the structural argument stands on its own, since a client's absolute rule should not be the last bullet of an appendix. But its own header now records that it is mitigation with no demonstrated effect, and that length was disproved. **A fix that outlives its rationale must carry the correction, or the next reader inherits the discarded theory as fact** — from the very file that is the evidence of the error.

**When prompting cannot move it, the lever is verification.** Four in seven, and no wording changed that. That is not a prompting problem; it is a verification problem, which is a different kind of answer than the correlation suggested. The check shipped **detect-only**, and §15 U2 was written to promote it to a publish gate (`src/lib/content/red-line-check.ts:4`, "WHAT CHANGED WHEN THIS STOPPED BEING DETECT-ONLY") — but that block never landed, and detect-only is still the running posture; see the status note below. the four outcomes were kept distinct from the start so its own rate stays honest either way:

```ts
export type RedLineOutcome = 'not_applicable' | 'judge_failed' | 'compliant' | 'violated'
// denominator = compliant + violated, and nothing else
```

`not_applicable` and `judge_failed` are *not* passes. Counting either as compliance is how a rate flatters the hypothesis that built it.

## Why This Matters

There is a second cost, sharper than the wasted work. **A wrong theory that is specific makes the wrong thing measurable.** "Length" sent attention to word counts and prompt placement, and away from the only question that mattered: is the instruction honoured at all. The canary is what broke that framing — an unfakeable literal cannot be partially satisfied or generously read, so it produces a number nobody can argue with.

Detect-only is the discipline that follows, not timidity. Nobody yet knows the true rate on a real prose rule ("don't pick sides on corruption scandals"), the judge's own error rate, or what a false flag looks like on one. Turning an uncalibrated instrument into a refusal would decline a client's paid article on evidence that has never been checked — and this repo has had to withdraw a finding for exactly that reason before.

**It was built to enforce, the block never landed, and the reason is still worth keeping (status
as of 2026-08-21).** PR #586 — the publish block — was **closed without merging**.
`isRefusingGuidelineVerdict` (`src/lib/content/guideline-verdict.ts:124`) has no callers anywhere
outside `docs/`: the check runs, stores a verdict, and refuses nothing. Several code comments
still say otherwise (`src/lib/content/red-line-check.ts:23`, `src/lib/automation/pipeline.ts:845`,
`src/types/content-output.ts:63-65`) — they describe the intended contract, not the running
system. This doc's own rule catches its own drift: a fix that outlives its rationale must carry
the correction, and so must one that outlives its rollout. The design argument below stands. What changed was the *disposition*, not the
calibration: a `violated` verdict saves the piece and makes publishing wait for a named human, so the
still-unmeasured false-flag rate costs an operator clearance rather than an article, and a two-switch
env flag turns the judge, the repair and the block off together (`src/lib/content/red-line-check.ts:44-57`).
Detect-only is the right posture for a gate that would *destroy* work; it is not automatically the right
posture for one that only *delays* it.

## When to Apply

- Any before/after comparison over model output with fewer than ~10 samples per arm.
- Any fix whose validation costs about what the fix cost — take the samples first.
- A new gate over model output where both the true rate and the false-positive rate are unknown: record before you refuse.
- After shipping any fix aimed at a measurable rate: re-measure, and write the answer next to the fix.

## Examples

**The correction, applied to the artifact of the error** (`src/lib/content/writer-prompt-signals.ts`):

```
⚠ THE FIRST THREE SAMPLES ARE WHY THIS FUNCTION EXISTS, AND THEY WERE MISLEADING …
Before: 2 of 3. After: 2 of 4. The hoist has no demonstrated effect, and length was never
the mechanism. It is kept because the structural argument stands on its own — not because
it was shown to work.
```

**The measurement that decided enforcement — and the key it no longer lives on.** The
`runs.metadata->'red_line_check'` record this doc originally pointed at is **retired**: the §15
verdict moved to the server-managed `content_outputs.guideline_verdict` / `guideline_check` columns
because `runs.metadata` is client-writable under `runs_update_own` and a gate now reads the verdict
(`src/lib/automation/pipeline.ts:842-850`, `:2287-2308`). `pipeline-guideline-seam.test.ts:203` asserts the old
key must not come back, so the query this doc used to carry returns zero rows by design.

Spot-check a sample of `violated` verdicts by hand before acting on the rate — the instrument is new, and its own error rate is part of what is being measured.

## Related

- [`llm-judge-verdicts-are-not-deterministic-measure-rates.md`](llm-judge-verdicts-are-not-deterministic-measure-rates.md) — the same story one step earlier, and caught before merge: an n=1 result that moved 0/4 → 3/8 when repeated. Its scope is the judge; this is the writer, and the difference is that this one shipped.
- [`measuring-a-subjective-quality-claim.md`](measuring-a-subjective-quality-claim.md) — its "plant an anchor" step, in production. The operator's canary is the same device: unfakeable by construction, and verifiable in `runs.brand_context_cache` before you trust any rate computed from it.
- [`a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — report the delta and the absolute separately. 2/3 → 2/4 is the case where only the absolutes make the answer visible.
- [`a-registered-rule-is-not-a-rule-that-can-act.md`](a-registered-rule-is-not-a-rule-that-can-act.md) — the detect-only lineage this check continues.
- [`a-repair-layer-is-a-liability-on-a-judge.md`](a-repair-layer-is-a-liability-on-a-judge.md) — the parser inside this check, and why a lost verdict is worse for a measurement than a wrong one.
- [`a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`](a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md) — the options this doc's "a better prompt vs. a check on the output" framing leaves out: declare the rule in the input schema, or derive it server-side so disobedience is irrelevant. It cites the 2-of-3 → 2-of-4 result here as why its own four instances decide placement without establishing a rate.
