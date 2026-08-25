---
title: "ENG-271 — the claim-check judge returns null content on ~35% of real calls"
type: fix
date: 2026-08-09
topic: claim-check-judge-null-content
issue: ENG-271
evidence: docs/analysis/2026-08-09-eng270-claim-check-remeasurement.md
scope: diagnose the null-content cause, then fix it without weakening the fail-closed posture
---

# ENG-271 — the claim-check judge returns null content on ~35% of real calls

The crash is fixed. The outage is not, and the outage is the issue: a factual piece hits the
judge, the judge returns nothing, the piece is blocked **non-overridably**, and the operator is
shown a message about a judge rather than about their article.

Measured: **14 of 40 real judgements (35%) never completed**
(`docs/analysis/2026-08-09-eng270-claim-check-remeasurement.md`).

## What is already established — do not re-derive

| Fact | Where |
| -- | -- |
| `parseAIResponse(null)` threw a `TypeError`; guarded in `62f1883c`, pinned by a mutation test | `src/lib/ai/__tests__/parse-ai-response-null-content.test.ts` |
| The judge now takes `closedVerdict` instead of throwing — **behaviour unchanged**, the piece is still blocked | `grounded-judge.ts:287-291` |
| OpenRouter's wrapped-200 (`data.error`) is **already** handled | `openrouter.ts:157-175` |
| A missing `choices[0].message` is **already** handled | `openrouter.ts:177-179` |
| **`message.content === null` slips both** — the message object exists, only its content is null | `openrouter.ts:181` |
| Production has **zero redundancy**: one transport attempt, one trial | `grounded-judge.ts:274` (`maxRetries: 1`), `SHIPPED_CLAIM_CHECK_CONFIG.judgeTrials: 1` |
| The judge asks for JSON mode at temperature 0 with a 1500-token ceiling | `grounded-judge.ts:268-275`, `JUDGE_MAX_TOKENS` at `:84` |

So candidate 4 from the issue (OpenRouter wrapping an upstream error as a 200) is **already
covered**. Candidates 1–3 remain live.

## Step 0 — Reproduce, cheaply

The diagnosis does **not** need a production deploy. `scripts/eng270-claim-check-remeasure.ts`
already pulls real `xyz-2` bodies with real source excerpts and calls the production
`checkClaims` — it is the run that found the 35%.

```bash
npx tsx scripts/eng270-claim-check-remeasure.ts --trials 0              # pairs + reconstruction gate, no judge spend
npx tsx scripts/eng270-claim-check-remeasure.ts --trials 1 --ceiling 5  # bounded confirmation
```

`--trials 0` validates corpus reconstruction for free. Step up only as far as a stable rate needs.
The script refuses to run if it cannot read OpenRouter usage, and refuses if `CLAIM_CHECK_ENABLED`
is explicitly anything but `true`.

**Exit criterion:** the null-content rate is reproduced locally at a rate consistent with 14/40.

## Step 1 — Instrument the null path, and nothing else

`grounded-judge.ts:39` imports `callOpenRouter`, which discards the termination signal.
`callOpenRouterWithFinishReason` (`openrouter.ts:276`) is a verified drop-in: identical options
object, returns `{ content, finishReason }` instead of `string`.

1. Swap the import and the call; destructure `.content`.
2. When the content is not a string, log: `finishReason`, `typeof content`, system-prompt chars,
   user-message chars, excerpt count, model.
3. `native_finish_reason` is **not captured anywhere today** — `callOpenRouterBaseDetailed:181`
   returns `finish_reason` only. Widen `OpenRouterCompletion` to carry it. It is what separates an
   OpenRouter normalisation from a provider-side refusal, and without it candidates 2 and 3 are
   indistinguishable.

**Constraint:** instrumentation must not change a single verdict. Verify by diffing run outcomes
against the existing results JSON before trusting anything the logs say.

## Step 2 — Classify

| `finishReason` | Reading | Direction |
| -- | -- | -- |
| `length` | Reasoning tokens consumed the 1500-token budget before any JSON was emitted — the **ENG-171 shape at a larger prompt** | Raise `JUDGE_MAX_TOKENS`; re-check latency against `CLAIM_CHECK_TIMEOUT_MS` (60s) |
| `stop` + null content | The model terminated normally and emitted nothing. Suspect the **`response_format: json_object` × reasoning-model** interaction — this call sets both, and the issue's candidate list does not name it | Response-format or prompt change |
| `content_filter` | Provider refusal on the article text | A policy answer, not a token bump |
| null / absent | Provider omitted it | Fall back to `native_finish_reason` |

`length` is the leading hypothesis: 4–5 excerpts at the 4000-char cap is roughly 5k input tokens
against a 1500-token output ceiling, and ENG-171 already observed exactly this failure at a
*smaller* prompt (`finish_reason: length`, empty content, 386 of 411 trials at a 200-token cap).

## Step 3 — Fix, gated on what Step 2 says

Three things this fix must not do.

- **Must not fail open.** `ClaimCheckResult.overridable` is false for a judge failure by design
  (KTD8) and is pinned by mutation-tested assertions in `claim-check.test.ts`. A judge outage
  presented to an operator as "publish anyway?" is precisely the failure this whole design exists
  to prevent. A fixed judge should produce *completed verdicts*, not overridable outages.
- **Must not reach for retries first.** `temperature: 0`. If the cause is prompt-deterministic a
  retry buys nothing — ENG-171 established that repeat-and-vote is powerless against a
  deterministic miss. Retry is justified only if Step 2 shows the same input sometimes succeeds.
- **Must not raise `judgeTrials`.** It is 1 deliberately; 3 is a permanent 3× judge charge on every
  published article.

## Step 4 — Verify, and re-read the calibration

1. Re-run the Step 0 command set and report the new null-content rate against the 14/40 baseline.
2. `npm run test:run` green; `tsc` clean.
3. **Re-read ENG-171's calibration.** Its 6% false-flag / 100% detection over 218 judgements was
   measured before outages were visible. This is not a claim that the calibration is wrong — it is
   a re-read that is now possible and was not before.

## Out of scope

The ENG-270 comparator and transport changes. They were measured separately (0 of 9 pairs moved)
and the outage hits both arms roughly equally — 6 original, 8 enforced.

## One decision to surface, not to take here

After the root cause is fixed, `maxRetries: 1` × `judgeTrials: 1` still means a single transient
null blocks a publish non-overridably. That is correct fail-closed behaviour and probably the right
call. Whether it is the right *operator experience* — a block whose stated reason is about our judge
rather than their article — is a product decision. Naming it so it is never silently "fixed" into a
fail-open.
