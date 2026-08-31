---
title: Research Budget Starvation Fix - Plan
type: fix
date: 2026-08-21
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Research Budget Starvation Fix - Plan

## Goal Capsule

- **Objective:** A research run that exhausts its time or byte budget stops working and reports that it ran out of time. It never reports its own starvation as an editorial verdict about the operator's topic, and never runs ~54 seconds of provider work past its own deadline.
- **Means:** A minimum-time floor on the verify gate, a stopped-early gate on the Grok fallback leg, and starvation classified to the existing retryable outage (KTD1–KTD5).
- **Authority:** Linear ENG-344 (the accepted diagnosis and 4-part fix); this plan; repo conventions in CLAUDE.md. Line references here were verified at `main` @ `7c0d7663` — the ticket's are stale by ~+200 lines.
- **Stop conditions:** If the fix requires re-threading deadlines *inside* `verifySources` beyond the floor and entry gates, stop — that is the deferred follow-up the code's own comment names. If rewriting either shipped test reveals behavior this plan misread, surface it before changing the test's intent.

---

## Product Contract

### Summary

Gate the research ladder's fallback leg on the same budget that stops the ladder, add a `MIN_VERIFY_MS` floor so a near-expired deadline cannot start a doomed verification pass, and route zero-judged starvation to the existing 503 outage instead of the 422 "no reliable sources exist" verdict — with the two regression tests the ticket names, written red-first.

### Problem Frame

`findVerifiedResearchSources` propagates its budget correctly but misses two of the three properties the repo's budget convention requires. The gate `canVerifyMore()` (`src/lib/ai/research-topic.ts:873`) has no floor, so a check passing with 1 ms left admits a verify pass of up to eight real page fetches on 1-second clamps — all of which fail *pre-judge*. The outage canary requires at least one judged verdict (`src/lib/ai/verify-sources.ts:835-836`), so a fully-starved pass yields `outage: false`, `hadDefinitiveVerdict` flips true, and the operator receives a definitive 422: *"could not verify a single reliable source on this topic."* Separately, when the budget breaks the ladder, execution falls through to an ungated fallback leg — Grok search (30s), a Grok verify pass, and a refill — which can carry a 120s route past its own `maxDuration`. Our own starvation is reported as an editorial verdict, and the budget's "stop" is not a stop.

### Requirements

**Stop means stop**

- R1. A run whose budget or deadline stopped the ladder does no further provider work — no Grok search, Grok verify, or refill. The ≤8s budget-free newest-date probe is the only post-stop work. On every path — including a ladder that exhausted its rungs inside budget — the Grok search starts only when its configured timeout fits the remaining deadline slice.
- R2. A verify pass never starts with less than `MIN_VERIFY_MS` remaining; a sub-floor slice yields a stopped-early result instead.

**Honest reporting**

- R3. Starvation with zero judged candidates reports as the existing retryable outage (`backend_unavailable`, 503) — never as the `no_survivors` editorial verdict (422).
- R4. A stopped-early run that *did* judge candidates keeps its 422, but the message states the search was cut short rather than implying a completed sweep.

**Safety nets**

- R5. The ticket's two regression tests exist and are non-vacuous: a deadline a few ms in the future must not start a verify pass; after a budget stop the fallback provider must not be called. Each was observed red against unfixed code.
- R6. Runs with pinned operator URLs still produce their article after a search stop — search starvation stays non-fatal when pinned sources exist.
- R7. Every starvation stop leaves one structured log line (stop reason, judged count, window reached), so the floor is tunable on evidence.

### Key Decisions

- **Full stop at the deadline.** (session-settled: user-approved — chosen over per-stage gating of the fallback: a run that exhausted its budget reports the window it reached instead of starting a fresh provider.) Governs R1.
- **Starvation reuses the existing outage response.** (session-settled: user-approved — chosen over a new distinct reason label: the 503 `backend_unavailable` path already exists, is retryable, and the route and inline agent leg already branch on its token — the durable handler receives the honest prose only, until the deferred reason-token parity work.) Governs R3.

### Scope Boundaries

**Deferred to Follow-Up Work**

- Deeper deadline-threading inside `verifySources` — the code's own comment concedes this is a separate follow-up.
- Durable-leg reason-token parity: `src/lib/agent/effects/handlers/content.ts:1295` throws prose and drops `result.reason`. This fix already improves what that prose says for starved runs; carrying the token is follow-up.
- Deriving the synthesis call's fixed `timeout: 40_000` from `deadlineAt` — exposure shrinks once the fallback is gated.
- Persisting `stoppedEarly` beyond the error message and the inline leg's data payload — no schema or storage changes here.

**Outside this fix**

- Judge or provider behavior, and the ENG-335 recency contract (shipped).

---

## Planning Contract

### Key Technical Decisions

- KTD1. **`MIN_VERIFY_MS = 15_000`, owned by `canVerifyMore()`.** One full-length per-source attempt is `PER_SOURCE_TIMEOUT_MS` (15s); below that, a clamped pass is overwhelmingly likely — not guaranteed — to fail, and its failures read as vendor outages. The floor consciously trades the occasional sub-floor late success for predictable stop behavior; the stop log records the remaining milliseconds at gate time so the size of the refused band stays observable. The floor lives inside the gate so all three ladder call sites and the fallback gate (KTD4) share one owner — a floor outside its consumer gets silently orphaned (see `docs/solutions/logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md`). Comment follows the `MIN_JUDGE_MS` convention (`src/lib/ai/source-quality.ts:225-247`).
- KTD2. **The newest-date probe survives a stop; all Grok work does not.** The probe (`research-topic.ts:1007-1010`) is budget-exempt by design — ≤8s, no page fetches, and the sole supplier of `newestSourceDate` for the honest 422 message; the shipped elapsed-deadline test enshrines it. The Grok legs are the ~46s that blow the route ceiling. Cites R1, R4.
- KTD3. **Starvation detection is `stoppedEarly && judgedCount === 0`, with a real counter.** `hadDefinitiveVerdict` is a lying proxy: the outage canary needs `judged.length >= 1`, so an all-pre-judge-failure pass returns `outage: false` and flips `hadDefinitiveVerdict` true (`verify-sources.ts:835-836`, `research-topic.ts:752`). `judgedCount` = judgments that actually completed — a verdict is present and its `failed` flag is false — accumulated across all verify passes. Real rejections count; fail-closed judge sentinels do not, so a judge outage can never masquerade as a completed verdict. This also closes the byte-axis twin hole (budget at `MAX - 1` passes the gate, every fetch rejects `too_large`, zero judged). Cites R3.
- KTD4. **The whole fallback leg shares the stop gate, and the Grok search must fit its window.** Entry to the fallback leg is gated on `canVerifyMore()` on every path — a ladder that exhausted its rungs with the budget already spent (time or bytes) stops there instead of falling through. The Grok search additionally starts only when `GROK_FALLBACK_TIMEOUT_MS` fits the remaining deadline slice, and the post-search verify and refill run under the same gate. A fallback-side stop sets `stoppedEarly` alongside `ladderExhausted` — a previously-impossible combination KTD3's classification handles — and records itself through the same stop helper as the ladder sites (KTD5). Cites R1, R2.
- KTD5. **`stopReason: 'deadline' | 'byte_budget'` on the window outcome, plus one structured stop log.** Retry advice differs (deadline is latency luck; byte exhaustion is roughly deterministic), and without a log the floor cannot be tuned. One operator-facing 503 text for both, accepted consciously. When both halves fail at the same check, `byte_budget` wins the log — the deterministic cause outranks latency luck. All stop sites — the two ladder checks and the fallback gates — record through one shared stop helper (reason, judged count, window reached, remaining milliseconds), so no stop path is silent. Cites R7.

### High-Level Technical Design

```mermaid
flowchart TB
  L[Widening ladder rung] -->|canVerifyMore false: sub-floor time or bytes spent| S[stoppedEarly = true, shared stop helper records reason]
  L -->|rungs exhausted, budget intact| X[ladderExhausted]
  S --> P[Newest-date probe, budget-free, ≤8s]
  X --> P
  P --> GATE{stopped? or budget spent? or Grok window does not fit?}
  GATE -->|any yes| C{judgedCount === 0?}
  GATE -->|all clear| G[Grok search ≤30s]
  G --> GV{slice ≥ MIN_VERIFY_MS?}
  GV -->|yes| V2[Grok verify + refill]
  GV -->|no| S2[stop via same helper] --> C
  C -->|yes| O[503 backend_unavailable — retryable outage]
  C -->|no| V[422 no_survivors + cut-short sentence]
```

Pinned-URL runs bypass both failure arms: `!hasPinned` guards the empty-survivors branch (`research-topic.ts:1772`), so a stop degrades to a pinned-only article — the early return must still hand back a well-formed empty result for that path (R6).

Consumers of the reclassification, all already wired: the route passes `status`/`reason` through verbatim (`src/app/api/search/topic/route.ts:96-99`); the inline agent leg branches on `data.failure_reason` — "retry, don't reframe" (`src/lib/agent/agent-tools.ts:1144-1148`); the durable handler throws the (now honest) prose.

---

## Implementation Units

### U1. MIN_VERIFY_MS floor, stopReason, and the stop log

- **Goal:** A sub-floor time slice stops the ladder instead of starting a doomed verify pass, and every stop records why.
- **Requirements:** R2, R7 (KTD1, KTD5).
- **Dependencies:** none.
- **Files:** `src/lib/ai/research-topic.ts`; `src/lib/ai/__tests__/research-provider-fallback.test.ts`.
- **Approach:**
  1. Add `MIN_VERIFY_MS = 15_000` beside the ladder constants, commented per the `MIN_JUDGE_MS` shape: state that a sub-floor pass fails pre-judge and would read as an outage or an editorial verdict.
  2. Tighten `canVerifyMore()` (`:873`): the time half becomes "at least `MIN_VERIFY_MS` remaining"; the byte half is unchanged.
  3. Build one shared stop helper used at the two ladder stop sites (`:982-984`, `:997-999`) and by U2's fallback-side gates: it records `stopReason` ('deadline' | 'byte_budget', from whichever half failed — `byte_budget` wins when both fail at once) onto the window outcome and emits one structured `console.info` with stopReason, judgedCount, the rung reached, and the remaining milliseconds at gate time.
  4. Accumulate `judgedCount` here — completed verdicts only, per KTD3 — since the stop log carries it; U3 consumes the same counter.
- **Patterns to follow:** `MIN_JUDGE_MS` (`src/lib/ai/source-quality.ts:225-247`); comment style of `MIN_AI_RENDER_MS` (`src/lib/content/body-images.ts:61-64`).
- **Execution note:** Write the deadline test against unfixed code first and watch it fail — a deadline "a few ms out" must pass the old bare `Date.now() < deadlineAt` check, otherwise the test cannot tell the fix from the status quo (`docs/solutions/conventions/a-fail-open-dependency-left-unmocked-keeps-the-suite-green.md`).
- **Test scenarios:**
  - Deadline `Date.now() + 5` with candidates available: `verify` never called, `stoppedEarly` true, `stopReason` 'deadline' (the ticket's test 1).
  - Deadline comfortably above the floor: ladder verifies as today (control).
  - Byte budget already at `MAX_BATCH_BYTES`: stop with `stopReason` 'byte_budget'.
  - Both halves spent at once: `stopReason` is 'byte_budget'.
  - Rewrite the shipped abort-signal test (`research-provider-fallback.test.ts:302-315`), whose 5s deadline the floor now refuses: raise its deadline comfortably above the floor (~20s), keep the assertion that the verify call receives an AbortSignal, replace the `perSourceTimeoutMs` clamp assertion with the expectation that no clamp fires, and record in a comment that the clamp at `:748-750` is now a race-window backstop the gate normally preempts — kept, not deleted, per the deferred deadline-threading item.
- **Verification:** `npx vitest run src/lib/ai/__tests__/research-provider-fallback.test.ts` green; reverting the floor term turns the deadline test red.

### U2. Stop means stop — gate the fallback leg

- **Goal:** A stopped-early run does no Grok work; the probe still stamps the newest date; the returned flag is no longer masked.
- **Requirements:** R1, R6 (KTD2, KTD4).
- **Dependencies:** U1.
- **Files:** `src/lib/ai/research-topic.ts`; `src/lib/ai/__tests__/research-provider-fallback.test.ts`.
- **Approach:**
  1. After the newest-date probe, return early when `stoppedEarly`: a well-formed result with `verified: []`, the window carrying `stoppedEarly: true` and the rung actually reached, and honest `quality` fields — no Grok search (`:1040`), Grok verify (`:1069`), or refill (`:1074`). (`verified` is always empty at a stop — a rung that produces survivors exits through the success path immediately, so this return can never discard a verified source.)
  2. Remove the masking at the final return (`:1084` — `stoppedEarly: grokVerified.length === 0 && stoppedEarly`); the early return reports the flag as-is.
  3. Keep the Grok leg for `ladderExhausted` / `providerUnavailable` runs, but per KTD4 the whole leg shares the stop gate: entry is checked on `canVerifyMore()` even on exhausted-ladder paths (a byte- or time-spent exhausted ladder stops here instead of falling through); the Grok search starts only when `GROK_FALLBACK_TIMEOUT_MS` fits the remaining slice; the post-search verify and the refill run under the same gate. Every fallback-side stop sets `stoppedEarly` alongside `ladderExhausted` (a new legal combination the classification handles), records through U1's shared stop helper, and takes the same early return.
- **Patterns to follow:** the existing early-return shapes in `findVerifiedResearchSources`.
- **Test scenarios:**
  - Byte-stop ⇒ `grok` never called (the ticket's test 2). This is a deliberate **rewrite** of the shipped byte-budget test (`research-provider-fallback.test.ts:349-373`), which currently asserts the opposite; update its name and rationale comment to record the ENG-344 reversal — do not leave the old intent ambiguous.
  - The shipped elapsed-deadline test (`:283-300`) stays green unchanged: probe still runs, `verify` not called.
  - `ladderExhausted` inside budget with the Grok window fitting: `grok` still called (fallback preserved — control).
  - Ladder exhausts its rungs with the deadline already spent: `grok` never called, the run classifies as starvation.
  - Byte-exhausted final rung (`ladderExhausted` with the byte budget spent): 503, not 422.
  - `ladderExhausted` with time remaining but less than the Grok window: search not started, stop recorded through the shared helper.
  - `ladderExhausted`, Grok returns candidates, remaining slice below the floor: no verify call, `stoppedEarly` true alongside `ladderExhausted`, stop log emitted.
  - Stop with pinned URLs present: the early return's well-formed empty result lets the pinned-only article path proceed (Covers R6).
- **Verification:** suite green; deleting the early return turns the byte-stop test red.

### U3. Starvation is an outage, not a verdict

- **Goal:** A starved run returns the retryable 503; the 422 verdict is reserved for runs where candidates were actually judged.
- **Requirements:** R3 (KTD3).
- **Dependencies:** U1, U2.
- **Files:** `src/lib/ai/research-topic.ts` (the branch at `:1772-1782`; the counter itself lives in U1); `src/lib/ai/verify-sources.ts` only if the judged count must be surfaced on the pass result; `src/lib/ai/__tests__/research-provider-fallback.test.ts`.
- **Approach:**
  1. Consume the `judgedCount` counter U1 accumulates — completed verdicts only (a verdict present with `failed` false): real rejections count, fail-closed judge sentinels do not.
  2. At the empty-survivors branch, return `outageResult()` when `window.stoppedEarly && judgedCount === 0`, in addition to the existing `!hadDefinitiveVerdict` arm. Judged-but-rejected runs keep the 422.
- **Patterns to follow:** `outageResult()` (`research-topic.ts:1676-1681`); the reason-token contract on both consumers (route `:96-99`, agent leg `:1144-1148`).
- **Test scenarios:**
  - Stopped early, zero judged ⇒ `ok: false`, `reason: 'backend_unavailable'`, status 503 — not `no_survivors`.
  - The empty-denominator regression: every candidate fails pre-judge (fetch timeouts), so `outage` is false and `hadDefinitiveVerdict` is true — the run must still classify as 503, not 422.
  - A judge-outage pass (all fail-closed sentinels) on an early rung, then a zero-judged starved pass, then a stop: 503, not 422 — the sentinel pass must not count as judged.
  - Stopped early after rung 1 judged and rejected N candidates ⇒ still 422 (a real verdict happened).
  - The 503 must not write `research.outcome = 'unverified'` (only `no_survivors` does — `agent-tools.ts:1141-1143`); assert via the existing `src/lib/agent/__tests__/research-outcome-state.test.ts` harness if it covers reasons, else add here.
- **Verification:** suite green; the empty-denominator test red when the `judgedCount` arm is removed.

### U4. The cut-short sentence

- **Goal:** A stopped-early 422 says the search was cut short instead of implying a completed sweep.
- **Requirements:** R4 (KTD2).
- **Dependencies:** U3.
- **Files:** `src/lib/ai/research-topic.ts` (`describeEmptyWindow`, `:1497-1512`); `src/lib/agent/agent-tools.ts` (failure `data` payload); `src/lib/ai/__tests__/research-provider-fallback.test.ts`.
- **Approach:** One sentence added to `describeEmptyWindow` when `window.stoppedEarly` — the run ran out of time before it could search further back than the reached window — and `stopped_early` added to the inline leg's failure `data` so the model can relay it. No schema or persistence changes.
- **Test scenarios:**
  - Stopped-early judged 422: message contains the cut-short sentence.
  - Non-stopped 422: message byte-identical to today's (control).
- **Verification:** suite green.

---

## Verification Contract

| Gate | Command | Proves |
|---|---|---|
| Tight loop | `npx vitest run src/lib/ai/__tests__/research-provider-fallback.test.ts` | U1–U4 scenarios, including the two ticket-named regressions |
| Full suite | `npm run test:run` | No collateral damage (agent-leg and rate-limit tests mock this module) |
| Build | `npm run build` | Type errors in test files that vitest tolerates but the deploy does not; a red `main` is stop-the-line |
| Non-vacuity | revert the floor term, then the early return | The two named tests go red — each was also observed red before its fix landed |

## Definition of Done

- All four units landed; both ticket-named regression tests were observed red against unfixed code before going green.
- The rewritten byte-budget test's comment records the deliberate ENG-344 reversal of its old assertion.
- No deadline re-threading inside `verifySources` (deferred), and no schema, persistence, or durable-handler changes.
- Abandoned experimental code removed from the diff.
- Tight loop, full suite, and build all green locally (GitHub Actions is billing-blocked; local runs are the merge gate).

---

## System-Wide Impact

- **Agent leg:** nothing external kills an embedded-executor overrun (`registration.timeoutMs` binds only the isolated-executor HTTP path), so today the ungated fallback degrades silently there — this fix removes ~46s of that overrun at the source. Confirmed during research: `researchDeadlineMs()` gives the agent leg a 120s ladder budget (`agent-tools.ts:1247-1250`).
- **Turn state:** a starved run's spurious `no_survivors` currently writes `context.research.outcome = 'unverified'`, downgrading any later media write that turn to `factual_unverified`; reclassifying to `backend_unavailable` stops that write (outages deliberately record nothing). Name this in the PR — it is a behavior improvement, not a regression.
- **Route surface:** no UI caller of `POST /api/search/topic` remains in-tree; keep the `{error, reason}` response contract for external callers, spend nothing on Studio-side 503 UX.

## Sources & Research

- Ticket: ENG-344 (diagnosis verified at `66064dcb`; this plan re-verified everything at `7c0d7663` — the only intervening change is ENG-276's quality gate, which added `refillIfThin`/`gateSearchedSurvivors`).
- `docs/solutions/conventions/a-budget-checked-between-awaits-does-not-bound-the-call.md` — the governing convention: propagation ✓, floor ✗, fan-out ✗; this fix supplies the missing two.
- `docs/solutions/logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md` — why the floor lives inside the gate that consumes it.
- `docs/solutions/conventions/a-fail-open-dependency-left-unmocked-keeps-the-suite-green.md` — why both regression tests are written red-first.
- Key code: `research-topic.ts:873` (gate), `:968-1003` (ladder + stop sites), `:1007-1010` (probe), `:1035-1074` (Grok leg), `:1676-1681`/`:1772-1782` (outage vs verdict), `verify-sources.ts:835-836` (outage canary), `agent-tools.ts:1124-1148` (reason-token consumer), `content.ts:1243-1296` (durable caller).
