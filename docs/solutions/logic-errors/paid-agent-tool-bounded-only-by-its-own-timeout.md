---
title: "A paid agent tool is bounded only by its own vendor timeout — the WorkflowAgent cutover deleted the deadline-budget registry and never replaced it"
date: 2026-07-29
last_updated: 2026-08-17
category: docs/solutions/logic-errors
module: "src/lib/agent (tool registry, effects executor, effect handlers)"
problem_type: logic_error
component: background_job
supersedes: paid-agent-tool-missing-from-headless-deadline-budget.md
symptoms:
  - "`PAID_TOOL_MIN_MS`, `paidToolExceedsDeadline`, and `agent-loop.ts` have zero occurrences in `src/` — the guard the old doc taught no longer exists"
  - "`executeWatchVideo` still deducts 3 credits before the vendor call and refunds only from a `try/catch` a process kill skips"
  - "the vendor call is bounded solely by its own `AbortSignal.timeout(200_000)`; no remaining budget or AbortSignal is threaded in from the workflow or the effect executor"
  - "`/api/internal/agent-effects` declares no `maxDuration`, so the ceiling the deduct-refund region must fit inside is undeclared in the repo"
  - "the reconciler escalates a stranded effect to `needs_reconciliation` with an ops alert but never refunds"
root_cause: async_timing
resolution_type: documentation_update
severity: medium
related_components:
  - payments
  - assistant
  - background_job
tags:
  - agent-tools
  - deadline-budget
  - credit-refund
  - watch-video
  - workflow-agent
  - tool-registry
  - vercel-max-duration
---

# A paid agent tool is bounded only by its own vendor timeout

## Problem

This doc **supersedes** `paid-agent-tool-missing-from-headless-deadline-budget.md`, deleted in the same change that added this one (recoverable via `git log --diff-filter=D -- docs/solutions/logic-errors/`). Do not go looking for `PAID_TOOL_MIN_MS` — it is gone.

That doc described a fail-open registry in `src/lib/agent/agent-loop.ts` that gated a paid tool from starting when too little of the headless turn's budget remained, and a fix (commit `9c647cf2`, 2026-07-23 02:12) that registered `watch_video: 200_000` in it. Roughly twenty hours later, commit `834394d7` (`feat(agent): cut over globally to WorkflowAgent`, 2026-07-23) deleted the request-bound agent loop wholesale. `agent-loop.ts`, `PAID_TOOL_MIN_MS`, `paidToolExceedsDeadline`, the caps/headless loop, and its regression test all have **zero occurrences in `src/` today**. Both commits are on `main`; the fix never outlived the file it lived in.

The interactive-vs-headless distinction the old doc rested on is also gone. The chat route now only dispatches (`src/app/api/agent/[workspaceId]/chat/route.ts:156`, `dispatchAgentTask`), and `docs/runbooks/agent-workflow-runtime.md:11` states plainly: "WorkflowAgent is the only chat runtime. Do not reintroduce the request-bound loop." Every turn — attended or not — becomes the same Vercel Workflow DevKit run (`src/workflows/agent-turn.ts:881`).

**What survived the cutover is the hazard, relocated.** `executeWatchVideo` still deducts before the vendor call and refunds from a `try/catch` that a process kill skips, and the vendor call is still bounded by nothing but its own timeout.

## Symptoms

- `src/lib/agent/agent-tools.ts:2925-2931` deducts `WATCH_VIDEO_CREDIT_COST` (3, `src/lib/agent/tool-costs.ts:3`) via `deduct_credits` *before* the vendor call; `agent-tools.ts:2942-2951` refunds from the surrounding `catch`. A killed process never reaches that `catch`.
- `src/lib/agent/watch-video.ts:155-164` passes `timeout: 200_000` into `callOpenRouterVideo`, which becomes `AbortSignal.timeout(timeout)` at `src/lib/ai/openrouter.ts:145`. That is the **only** bound on the call. The comment at `watch-video.ts:160` — "Leave headroom under the chat route's 300s maxDuration" — is stale; the chat route no longer runs the call.
- The tool is reached through the effect handler `src/lib/agent/effects/handlers/inspection.ts:55-70`, which runs either in-process inside a workflow step (the default — `docs/AGENT-ARCHITECTURE.md:101`) or behind `/api/internal/agent-effects`. That route declares no `maxDuration`: `src/app/api/internal/agent-effects/route.ts:18` has only `export const runtime = 'nodejs'`.
- Nothing anywhere asks "is there enough time left to start this paid tool?"

**Two honest gaps.** The real ceiling on the deduct→refund region is **undetermined from the repo**: the executor route declares none, and in embedded mode the region runs inside a Workflow DevKit step whose limit is platform/project configuration, not source. Which topology production runs is env-determined (`AGENT_EFFECT_EXECUTOR_URL`, `src/lib/agent/effects/client.ts:230`) and not visible in the tree. And there is **no production incident evidence** post-cutover. This is a hazard-shape doc, not an incident report — read the exposure as "the bound is undeclared", not "a kill still happens".

## What Didn't Work

The old fix — registering the tool in a name-keyed, fail-open estimate map — was correct for the loop it lived in and evaporated with it. Two lessons from that:

1. **A guard that lives in the runtime's own file dies with the runtime.** The durable half of the old lesson was never the number `200_000`; it was "a paid tool must not start without enough budget to finish". That property had no home outside `agent-loop.ts`, so the rewrite dropped it silently — no test went red, because the test lived in `src/lib/automation/__tests__/agent-runner.test.ts`, and the `PAID_TOOL_MIN_MS` case was deleted out of it — the file itself survives and still passes, which is exactly why nothing went red.
2. **`registration.timeoutMs` looks like the replacement and is not.** It is a *per-call ceiling*, not a remaining-budget check, and it is enforced in exactly one place: the HTTP path at `src/lib/agent/effects/client.ts:272-277`, which builds an `AbortController` around the executor fetch. The **default embedded topology short-circuits before that** (`client.ts:230-259` calls `executeDefaultAgentEffectCommand` in-process and returns), and `src/lib/agent/effects/executor.ts` reads `registration.timeoutMs` **not at all** — it validates version, args, actor, policy, approval, and spend, then calls the handler unbounded (`executor.ts:943`).

## Solution

There is no code fix to point at. The durable win is structural, and the remaining gap is a convention.

### What genuinely improved: the omission class is now impossible

The old defect's shape — *a paid tool silently absent from a partial, fail-open registry* — cannot recur, because the registry stopped being partial:

```ts
// src/lib/agent/tool-registry-types.ts:53-54 — required, not Partial<Record<>>
readonly maxCredits: number
readonly timeoutMs: number
```

`src/lib/agent/tool-operation-checkpoints.ts:67-70` is likewise an exhaustive `Record<AgentToolName, …>`. A new tool that omits either field does not compile. `watch_video`'s registration is `src/lib/agent/tool-registrations.ts:395-405` (`maxCredits: WATCH_VIDEO_CREDIT_COST`, `timeoutMs: 210_000`, `executionClass: 'external_effect'`, `retry: 'proven_pre_submit_only'`, `operationKeys: ['analyze_video']`). `src/lib/agent/__tests__/tool-registry.test.ts:189-190` asserts `maxCredits >= 0` and `timeoutMs > 0` for every registered tool, and `:192` asserts the checkpoint keys match the operation keys exactly.

**The compiler now stops the exact miss the old doc was written about.** That is the transferable lesson: converting a fail-open partial registry into a type-mandatory exhaustive one retires an entire class of silent omission, and is worth more than any single entry added to the old map.

### What was NOT replaced

No remaining-budget gate exists anywhere in the runtime. `MAX_ACTIVE_EXECUTION_MS = 30 * 60 * 1_000` (`src/workflows/agent-turn.ts:65`) is checked only at wait boundaries, and is a turn-lifetime cap, not a per-step budget.

### The current rule for adding a paid agent tool

Three parts. The compiler enforces the first two and nothing enforces the third.

**(a) Register it — compiler-enforced.** Add the tool to `EXPECTED_AGENT_TOOLS` and `register({ … })` in `src/lib/agent/tool-registrations.ts` with an **honest** `maxCredits` (the executor's spend ceiling, `executor.ts:689-690` and `:719-728`), `timeoutMs`, `executionClass`, `approval`, `availability`, and `retry`. Honest matters: `maxCredits` is the number an approval is bound against, and `timeoutMs` is the only value the HTTP path will abort on.

**(b) Wire its operations — compiler-enforced.** Every entry in `operationKeys` needs a checkpoint schema in `TOOL_OPERATION_CHECKPOINT_SCHEMAS`; the registry test asserts the two key sets are equal.

**(c) Bound the vendor call against a *declared* ceiling — nothing enforces this.** If the handler deducts credits before a vendor call (the deduct-first shape), then:

- that call's own timeout must be **provably shorter** than the enclosing execution ceiling, with headroom for the refund path; and
- that enclosing ceiling must be **declared in the repo** — a `maxDuration` export on the route that hosts it, or an explicit, documented step limit — not left to platform default.

Today `watch_video` satisfies neither half by construction: its 200s vendor timeout is compared against a ceiling nobody wrote down. Prefer threading a real budget (an `AbortSignal` derived from the enclosing deadline) into the call over asserting a relationship between two constants — see the general convention linked below.

## Why This Works

The old registry and the new one solve different halves, and only one half got carried across the rewrite.

- **Enumeration** — "is this tool known to the system?" — moved from a fail-open lookup to the type system. `PAID_TOOL_MIN_MS[toolName] == null → false` was silent on omission; `readonly timeoutMs: number` on a non-`Partial` interface is loud on omission. This half is strictly better than before.
- **Budgeting** — "is there enough time left to start it?" — had exactly one implementation, in the deleted loop, and has none now. A per-call ceiling answers a different question: it bounds how long *this* call may run, never whether starting it can finish before the process ends. Two constants that are each individually sane still compose past a ceiling that is not written down anywhere.

The compensating controls make the failure *observable* rather than *safe*, and it is worth being precise about the difference:

- The deduct is **dedupe-keyed** (`p_dedupe_id: providerIdempotencyKey`, `agent-tools.ts:2930`), so a workflow-step retry of a landed charge cannot double-charge. This bounds the loss to one charge; it does not return it.
- A killed effect leaves a durable ledger row. `src/lib/agent/durable/effect-ledger.ts:16-21` allows `claimed → indeterminate` and `submitted → indeterminate`, and the handler's `markFailed` promotes a post-`beginSubmission` failure to `indeterminate` rather than `failed` (`executor.ts:534-546`). `src/lib/agent/durable/reconciler.ts:168-174` then escalates an observed `indeterminate` effect to an ops alert, and `:138-141` reclaims an expired pre-submit lease.
- **The reconciler never refunds.** `refundedCredits` exists on the ledger (`effect-ledger.ts:64`, `:151`) but only the media handler populates it (`src/lib/agent/effects/handlers/media.ts:325`); `inspection.ts:29` calls a bare `markFailed(error)` and records no refund.

So the outcome upgraded from a *silent* overcharge to an *escalated overcharge awaiting a human* — a real improvement in detection, and not self-healing. Do not read the reconciler as closing this.

## Prevention

- **Treat a deduct-first handler as owing a declared ceiling.** In review of any new or moved paid tool, ask for the file:line of the `maxDuration` (or documented step limit) that the deduct→refund region runs inside, and check the vendor timeout against it with headroom. "It's under 300" is not an answer when nothing in the repo says 300.
- **Give a budget property a home outside the runtime that consumes it.** The old guard vanished because it was a private constant in the loop's own module and its only test targeted the loop. A rule that must survive a runtime rewrite belongs in the registry (where the compiler enforces it) or in a test that asserts a relationship between two independently-owned values.
- **Do not mistake the registry's `timeoutMs` for a budget.** It is unread in the embedded path. If a future change wants a real gate, the cheap version is to compare `registration.timeoutMs` against the enclosing deadline inside `executeAgentEffectCommand` before the handler call at `executor.ts:943` — one place, both topologies.
- **Refund on the escalation path, or say plainly that you don't.** If `inspection.ts` is ever given a refund leg, it must be idempotent against the same `providerIdempotencyKey` the deduct used, or reconciliation becomes a double-refund.
- **When deleting a runtime, grep its guards, not just its exports.** The cutover removed a correct, tested, twenty-hour-old money guard with no signal. Any file deletion that removes a `*_MIN_MS`, deadline, or budget constant deserves an explicit "where does this property live now?" answer in the PR.

## Related Issues

- [`a-budget-checked-between-awaits-does-not-bound-the-call`](../conventions/a-budget-checked-between-awaits-does-not-bound-the-call.md) — **the general convention this doc instantiates**: a wall-clock budget bounds when work *starts* unless you thread it into the call, and a wrapper with its own default timeout will happily outrun the deadline you checked before awaiting it. This doc is the agent-runtime case — the twist being that here even the "check before starting" half is missing.
- [`deduct-first-deadline-composition-and-refund-idempotency`](../best-practices/deduct-first-deadline-composition-and-refund-idempotency.md) — the governing money-path principle: per-leg deadlines do not compose to a route-level bound, and "a timeout throws (refund runs); a Vercel kill does not." Paid work on the critical path must be provably `<= maxDuration - headroom`; part (c) of the checklist above is that rule restated for an agent tool whose ceiling is undeclared.
- [`deduct-first-billing-crash-window-heal-pre-link-dedupe-id`](./deduct-first-billing-crash-window-heal-pre-link-dedupe-id.md) — sibling deduct-first crash-window defect with the same landed-charge/no-refund outcome; also the origin of the dedupe-id pattern `executeWatchVideo` now uses.
- [`refund-credits-video-gen-id-table-scoped-guard-silent-noop`](../database-issues/refund-credits-video-gen-id-table-scoped-guard-silent-noop.md) — the refund leg silently no-ops while telling the user it refunded; adjacent silent-overcharge pattern on the same money path.
- [`gemini-edit-credit-bypass-client-duration`](../security-issues/gemini-edit-credit-bypass-client-duration.md) — same tool family: a synchronous Gemini paid step with upfront deduction and observed-duration reconciliation.
- Supersession evidence: fix commit `9c647cf2` (PR #429, the `watch_video` feature) and cutover commit `834394d7` (`feat(agent): cut over globally to WorkflowAgent`), both on `main`, ~20 hours apart. Runtime is Vercel Workflow DevKit (`workflow` + `@ai-sdk/workflow`), **not** Trigger.dev — see `docs/runbooks/agent-workflow-runtime.md`.
