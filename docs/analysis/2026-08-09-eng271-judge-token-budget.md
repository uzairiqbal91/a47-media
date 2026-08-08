# ENG-271 — the judge's token budget was smaller than its own thinking

**Date:** 2026-08-09 · **Issue:** ENG-271 · **Plan:** `docs/plans/2026-08-09-001-fix-eng271-claim-check-judge-null-content-plan.md`

The claim-check judge returned `content: null` on 14 of 40 real judgements, blocking factual
publishes non-overridably. The crash was fixed in `62f1883c`; this is the cause.

## Verdict

**`finish_reason: 'length'` — the model spent its entire completion budget thinking and was cut off
before it wrote the answer.** Candidate 1 from the issue. Not prompt size, not a content filter, not
an OpenRouter-wrapped upstream error.

## Evidence

### 1. The instrumented corpus run

`scripts/eng270-claim-check-remeasure.ts --trials 1 --ceiling 5`, 9 pairs, 18 judgements,
**3 judge outages**. Two carried a null content, and both were identical:

| Field | Event 1 | Event 2 |
| -- | -- | -- |
| `finishReason` | `length` | `length` |
| `nativeFinishReason` | `max_tokens` | `max_tokens` |
| `completion_tokens` | **1500** (exactly the cap) | 1500 |
| `reasoning_tokens` (reported) | 493 | — |
| `prompt_tokens` | 9026 | — |
| `systemChars` / `userChars` | 3373 / 21391 | 3373 / 21407 |
| `twoBlockPath` | true | true |

The judge asks for `{ "verdict": …, "score": … }` **and nothing else** — roughly 25 tokens. There is
no legitimate answer that needs 1500. The budget went on thinking.

This is the ENG-171 episode one order of magnitude up: at cap 200, Sonnet returned `length` with
empty content in 386 of 411 trials, and the sweep read it as the model being unusable.

### 2. Reproduced directly against the API

Not merely observed in a corpus — provoked on demand. A hard prompt at a low cap:

| cap | finish_reason | content | wall |
| -- | -- | -- | -- |
| 2000 | `length` | **0 chars** | 30.7s |
| 4000 | `length` | 930 chars | 60.3s |

### 3. What is *not* the trigger — a negative result worth keeping

`scripts/eng271-null-content-probe.ts` calls the **same** prompt N times, so a failure and a success
cannot be different inputs. At production prompt size (5 excerpts × 4000 chars, 20k-char source
block, two-block path):

- **easy** — checked text built from the excerpts, trivially supported: **0/6 failures**, 3.4–9.9s
- **hard** — figures moved, a quote reattributed, an unsupported causal claim: **0/6 failures**, 3.0–4.4s

Neither reproduces it. **Prompt size is not the trigger, and neither is an obviously-wrong claim** —
the model answers an easy call and a blatantly-false call equally fast, because neither requires
deliberation. What burns the budget is the genuinely contested middle: exactly the interpretive
prose ENG-171 calibrated against.

## The fix, and why the number is what it is

`JUDGE_MAX_TOKENS` 1,500 → **3,000**.

The ceiling is set by the timeout, not by ambition. Measured Opus 5 output throughput from the table
above: 2000 tokens / 30.7s and 4000 / 60.3s → **≈65 tokens per second**. `CLAIM_CHECK_TIMEOUT_MS` is
60s per call, so generation cannot exceed **~3,900 tokens** before the timeout fires. 3,000 leaves
roughly 20% headroom for prompt ingestion and network on top of ~46s of generation.

**The two constants are coupled.** Raising the cap past ~3,500 without raising the timeout does not
buy budget — it trades a null-content outage for a timeout outage, the same fail-closed block by a
slower and more expensive route. Raising the timeout is not free either: every surface calling
`checkClaims` must declare a larger `maxDuration`, and the agent leg's enclosing ceiling is
**undeclared**. Change them together, with a measurement, or not at all.

### Why there is no test asserting the cap fits the budget

Such a test would derive its expectation from the same two constants it checks, so it could never
fail — the trap written up in
`docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md`. The evidence
for 3,000 is the throughput measurement and the harness run, not a tautology in the suite.

## A second defect found on the way

The instrumented run recorded **3** judge outages but only **2** null-content events, and zero call
failures. The third arrived through `parseAIResponse` returning null or the verdict failing
re-validation — **both of which returned the closed verdict silently**.

Three distinct faults (no content, prose instead of JSON, a verdict off the enum) produced one
indistinguishable outcome and one empty log. That is why attributing the original 35% needed a
corpus re-run at all. Both branches now log. Fixing only the token budget would have left the next
investigation exactly as blind as this one started.

## Verification — the same harness, on real bodies

`--trials 1 --ceiling 5`, before and after the cap change:

| | cap 1,500 | cap 3,000 |
| -- | -- | -- |
| pairs measured | 9 | 8 |
| **null-content events** | **2** | **0** |
| **judge outages** | **3** (1 original, 2 enforced) | **0** |
| completed refusal rate | 50% (4/8) · 57% (4/7) | 50% (4/8) · 50% (4/8) |
| spend | $1.93 | $1.80 |

Every judgement completed. Nothing timed out, which was the risk the throughput measurement was
there to bound.

### The fix changed ENG-270's headline, and that needs saying out loud

`PRIMARY — pairs that MOVED` went **0 → 1**. This is not a regression the change introduced.

The pair that moved is `6bfb1c4f`. In the cap-1500 run its **original** arm was one of the three
outages, so the pair was excluded from PRIMARY entirely — a pair cannot move if one side never
answered. With the judge answering, it completes and shows a move.

**So an outage was masking a measurable pair in the pre-registered result.** ENG-270 concluded "0 of
9 pairs moved · the calibration did not move" at a moment when 35% of judgements were dying, and its
own results doc flagged that the outage rate "cuts the usable evidence". This run is the first
evidence that the exclusions were not neutral.

Two reasons that is a flag and **not** a finding:

1. **This run is underpowered for PRIMARY.** The criterion is "3/3 pass → majority refuse" and was
   pre-registered at `--trials 3`. At `--trials 1` a "move" rests on one trial per arm. The same
   line reports `pairs within one trial either way: 8/8`.
2. n = 8.

The right response is a full-power re-run of ENG-270's pre-registered protocol now that the judge
answers — not a conclusion drawn from this table.

## What this does not settle

- **Whether 3,000 is enough for every real judgement.** It is 2× the observed shortfall and the
  most the 60s budget allows. If outages persist at this cap, the evidence points at the
  cap-and-timeout pair together, and that is a larger change with its own blast radius.
- **ENG-171's calibration.** Its 6% false-flag / 100% detection over 218 judgements was measured
  before outages were visible. This does not show that figure is wrong; it shows a re-read is now
  possible and was not before.
- **The operator experience of a genuine outage.** `maxRetries: 1` × `judgeTrials: 1` means one
  transient failure still blocks a publish non-overridably, with a reason about our judge rather
  than their article. Correct fail-closed behaviour; an open product question.
