---
title: A paid agent tool (watch_video) missing from PAID_TOOL_MIN_MS bypassed the headless deadline-budget guard, risking an unrefunded credit charge
date: 2026-07-23
category: docs/solutions/logic-errors
module: agent-loop / headless-automation-runner
problem_type: logic_error
component: background_job
symptoms:
  - watch_video could start late in a headless automation turn and run past the 300s Vercel function ceiling
  - Its Gemini call runs on an independent AbortSignal.timeout(200000) not tied to the runner AbortController, so it outlives the wall-clock cap
  - Function is killed mid-call; the catch-block refund_credits never executes
  - 3 credits deducted via deduct_credits RPC are silently kept with no user recourse
  - paidToolExceedsDeadline never fires for watch_video because the tool is absent from the estimate map
root_cause: logic_error
resolution_type: code_fix
severity: high
related_components:
  - payments
  - assistant
tags:
  - agent-tools
  - deadline-budget
  - credit-refund
  - watch-video
  - headless-automation
  - vercel-timeout
  - registry-gap
---

# A paid agent tool (watch_video) missing from PAID_TOOL_MIN_MS bypassed the headless deadline-budget guard, risking an unrefunded credit charge

## Problem

The `watch_video` agent tool (a synchronous, 3-credit Gemini-native YouTube analyzer shipped in PR #429) is default-enabled and therefore reachable from unattended headless automation runs, but it was never registered in the agent loop's deadline-budget guard. When the model calls it late in an automation turn, the tool commits its 3-credit charge and then runs a vendor call up to 200s long, which can push the Vercel function past its 300s ceiling and get it killed mid-flight — so the refund in the executor's catch block never runs. The user-visible result is a silent 3-credit overcharge for an analysis they never receive, with no error surfaced.

## Symptoms

- Acting user's credit balance drops by 3 with no corresponding `watch_video` output ever delivered into the automation's conversation.
- The automation entry function (`src/app/api/cron/automation/route.ts` or `src/app/api/automations/[id]/run/route.ts`, both `maxDuration=300`) is killed by the Vercel function timeout while a Gemini video fetch is still in flight — the run just ends, mid-tool.
- No `refund_credits` row is written for the stranded charge (the catch block that would call it never executes because the function process was terminated).
- No error is raised to the user — the failure is entirely silent from the operator's perspective.
- Only manifests in headless/automation runs; interactive chat of the same tool works fine.

## What Didn't Work

The trap was assuming that **tool registration alone was enough**. Adding `watch_video` to `AGENT_TOOL_DEFINITIONS` and the default-enabled set (it is NOT in `GATED_TOOLS = ['publish_content']`, and NOT in the automation runner's `HEADLESS_FORBIDDEN_TOOLS = ['publish_content']`) made the tool genuinely work in interactive chat — the chat route is `maxDuration=300`, a single ~200s vendor call fits, and chat passes no `caps`, so the deadline-budget guard `paidToolExceedsDeadline` is never even consulted on that path. All 30 unit tests plus a live smoke passed.

Nothing failed loudly. That green signal is exactly what masked the defect: the interactive path exercises the tool but not the guard, and the feature's own tests never drove the tool through the headless automation loop — the one code path where the guard matters and where the stranded charge actually occurs. The bug only surfaced when an adversarial code review traced the default-enabled tool from its definition into the automation runner and noticed it had no entry in `PAID_TOOL_MIN_MS`.

## Solution

The deadline-budget guard is a registry keyed by tool name, consulted before a paid tool starts in the automation (caps) path. It is **fail-open**: an unregistered tool returns `false` (never gated).

Before (`src/lib/agent/agent-loop.ts`):

```ts
const PAID_TOOL_MIN_MS: Partial<Record<AgentToolName, number>> = {
  generate_full_pipeline: 60_000,
  generate_video: 30_000,
  render_video: 60_000,
}

export function paidToolExceedsDeadline(toolName, now, deadlineAt): boolean {
  const estMs = PAID_TOOL_MIN_MS[toolName]
  if (estMs == null) return false   // fail-OPEN: unregistered tool is never gated
  return now + estMs > deadlineAt
}
```

`watch_video` was missing from `PAID_TOOL_MIN_MS`, so `paidToolExceedsDeadline('watch_video', ...)` always returned `false` and the guard never fired.

After (fix commit `9c647cf2`, `src/lib/agent/agent-loop.ts:59`) — register `watch_video` with a floor equal to its own worst-case vendor timeout:

```ts
const PAID_TOOL_MIN_MS: Partial<Record<AgentToolName, number>> = {
  generate_full_pipeline: 60_000,
  generate_video: 30_000,
  render_video: 60_000,
  // watch_video makes a single Gemini native-video call with its own
  // 200s AbortSignal timeout; require that much budget to remain so the
  // call (and its refund path) finish inside the 300s function window.
  watch_video: 200_000,
}
```

With the `200_000` floor, `paidToolExceedsDeadline` refuses to start `watch_video` unless the deadline is at least `now + 200s` — i.e. only near the very start of a 210s-budget turn — steering the agent to finalize instead of starting a call it cannot finish.

Regression test (`src/lib/automation/__tests__/agent-runner.test.ts`):

```ts
it('gates watch_video (a ~200s vendor call) so a late start cannot outlive the function and strand the charge', () => {
  const now = 1_000_000
  expect(paidToolExceedsDeadline('watch_video', now, now + 120_000)).toBe(true)
  expect(paidToolExceedsDeadline('watch_video', now, now + 205_000)).toBe(false)
})
```

Verified: 357 tests pass (blast radius), tsc unchanged (23 pre-existing errors only), Vercel build green.

## Why This Works

Three properties combined to create the defect:

1. **The guard is a fail-open registry keyed on tool name.** `PAID_TOOL_MIN_MS[toolName] == null` returns `false`, so any paid tool that is default-enabled but simply not listed is treated as free/instant and never gated. Omission is silent by construction.
2. **The tool's own timeout is independent of the run's abort.** `watch_video`'s Gemini call carries its own `AbortSignal.timeout(200_000)` inside `callOpenRouterVideo`, which is never wired to the automation runner's AbortController. The runner sets `setTimeout(() => abortController.abort(), caps.maxWallClockMs)` with `DEFAULT_AGENT_TURN_CAPS.maxWallClockMs = 210_000`, but that abort only stops the loop at iteration boundaries — it does not cancel an in-flight fetch. So a call that starts late runs its full 200s regardless of the run deadline, and can outlive the 300s function ceiling.
3. **The guard is consulted only in the caps/headless path.** Interactive chat passes no `caps`, so the mismatch is invisible there; the defect lives exclusively in automation.

The `200_000` floor closes the hole because it is set to the tool's own worst-case timeout. The guard now only lets `watch_video` start when at least a full vendor-timeout of budget remains — which, against a 210s turn cap under a 300s function ceiling, guarantees the call and its refund/catch path complete well inside the window even in the worst case. The floor must be `>=` the tool's own timeout; anything smaller reintroduces the possibility of a late start that outlives the function.

## Prevention

Durable rule: **any new paid or long-running agent tool that is default-enabled (i.e. reachable in headless automation) MUST be registered in `PAID_TOOL_MIN_MS` with a floor `>=` its own vendor/abort timeout.** The guard is fail-open, so forgetting this entry does not error — it silently disables the deadline protection for that tool, and the failure only appears as stranded charges in production automation runs.

Watch the two-file registration split, because the two halves fail differently:

- `AGENT_TOOL_DEFINITIONS` / the enablement sets (tool-definitions) are **loud if wrong** — a mis-registered or missing definition breaks the tool visibly, including in interactive chat and unit tests.
- `PAID_TOOL_MIN_MS` in `agent-loop.ts` is **silent if wrong** — a missing entry changes nothing observable in chat or in the tool's own tests, and only strands a charge in the headless path. Treat adding a paid tool as a two-file change and check the second file explicitly. (`read_image_url` was registered; `watch_video` was the miss.)

Pair every such registration with a guard-level regression test in `src/lib/automation/__tests__/agent-runner.test.ts` that asserts both directions around the tool's floor (gated when too little budget remains, allowed when enough does), following the `watch_video` test above. This exercises the headless path that the feature's happy-path and interactive tests do not.

Deeper hardening to consider as a follow-up (suggestions, not done): wire each tool's own timeout to the run's AbortController so the runner's abort actually cancels in-flight vendor calls, and/or make `paidToolExceedsDeadline` fail-closed for unknown tools flagged as paid (so an omission gates conservatively instead of running unguarded). Either would turn a silent omission into a safe default rather than a latent overcharge.

## Related Issues

- [`deduct-first-deadline-composition-and-refund-idempotency`](../best-practices/deduct-first-deadline-composition-and-refund-idempotency.md) — the governing principle behind this defect, from the route/leg angle: a deduct-first paid step that outruns `maxDuration=300` gets killed mid-call by Vercel, so the refund never runs. That doc teaches "a timeout throws (refund runs); a Vercel kill does not" and "paid work on the critical path must be provably `<= maxDuration - headroom`." **This doc is the agent-tool corollary of the same rule**: the `PAID_TOOL_MIN_MS` registry is how that provable bound is enforced for a paid tool reachable from the headless runner.
- [`deduct-first-billing-crash-window-heal-pre-link-dedupe-id`](./deduct-first-billing-crash-window-heal-pre-link-dedupe-id.md) — sibling deduct-first crash-window defect where a landed charge is never refunded (idempotency keyed on a gen row that does not exist). Same "landed charge, no refund, silent overcharge" outcome.
- [`refund-credits-video-gen-id-table-scoped-guard-silent-noop`](../database-issues/refund-credits-video-gen-id-table-scoped-guard-silent-noop.md) — the refund leg silently no-ops so the user is told "refunded" but balance never rises; adjacent silent-overcharge pattern on the same money path.
- [`gemini-edit-credit-bypass-client-duration`](../security-issues/gemini-edit-credit-bypass-client-duration.md) — same tool family: a synchronous Gemini video/edit paid step with upfront deduction and observed-duration reconciliation.
- PR #429 — the `watch_video` feature PR; fix commit `9c647cf2` (merge `acd6ff0b`). GitHub issues #383 / #277 are prior deduct-first / try-catch-around-`.rpc()` billing-window work in the same problem space (both closed).
