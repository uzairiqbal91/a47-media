---
title: "A raw function cannot cross the durable workflow step boundary — one option in the WorkflowAgent constructor took every workspace's chat down, and tsc plus the production build were both clean"
date: "2026-08-17"
category: "integration-issues"
module: "src/workflows/agent-turn.ts, src/lib/agent/repair-tool-input.ts, src/lib/agent/tool-registrations.ts"
problem_type: "integration_issue"
component: "background_job"
symptoms:
  - "Every agent turn died before its first step with `Failed to serialize step arguments at path .args[4].repairToolCall`, cause `DevalueError: Cannot stringify a function`"
  - "`agent_tasks` rows sat at status `running` with ZERO completed steps and no error row anywhere in the database — the throw was before the first write, so operators saw only a spinner"
  - "The queue retried on a growing backoff — 1s, 2s, 4s, out to 797s — so the outage read as slowness rather than a crash"
  - "~35 minutes of chat downtime across every workspace"
  - "Nothing automated caught it: 6,972 unit tests passed, tsc clean, npm run build clean"
root_cause: "wrong_api"
resolution_type: "code_fix"
severity: "critical"
framework_version: "@ai-sdk/workflow 1.0.44"
related_components:
  - "src/workflows/agent-tool-adapters.ts"
  - "src/workflows/__tests__/agent-turn.test.ts"
  - "docs/runbooks/agent-workflow-runtime.md"
  - "docs/AGENT-ARCHITECTURE.md"
tags: [workflow-devkit, durable-workflow, step-serialization, repair-tool-call, devalue, workflow-agent, vercel-runtime-logs, agent-chat-outage]
---

# A raw function cannot cross the durable workflow step boundary

## Problem

Adding one async function (`repairToolCall`) to the `WorkflowAgent` constructor options in `src/workflows/agent-turn.ts:335` took agent chat down in every workspace for ~35 minutes. The durable runtime serialises a step's arguments so a run can resume on a different invocation, and a function cannot be serialised — so every turn died before its first step, with nothing written anywhere to say so.

## Symptoms

- Tasks sat at `agent_tasks.status = 'running'` with **zero** `agent_step_completed` events. The operator saw a spinner that never resolved.
- **No error row anywhere in the database.** `last_error_code` was null, no message persisted, no run created.
- The production runtime logs — not the database — held the cause:

  ```
  [Workflow] Serialization failed { context: 'step arguments', problematicValue: [AsyncFunction: repairToolCall] }
  WorkflowRuntimeError: Failed to serialize step arguments at path ".args[4].repairToolCall".
    [cause]: DevalueError: Cannot stringify a function
  ```

- The queue retried the same poisoned payload on a growing backoff — 1s, 2s, 4s, out to **797s** — so the workspace read as wedged rather than broken.
- `tsc --noEmit` clean. `npm run build` clean. 6,972 unit tests passing.

## What Didn't Work

- **Reading the database first.** A wrong fix shipped before the cause was found (#576 — a real but secondary bug), derived entirely from `agent_tasks` / `agent_task_events`. The database was silent *because the failure happened before the first write* — the absence of rows was the evidence, and it was read as "no error yet" rather than "never got that far."
- **Trusting the local suite.** `src/workflows/__tests__/agent-turn.test.ts:3` mocks the `workflow` module wholesale (`vi.mock('workflow', …)`) and injects `runAgentStream: vi.fn(…)` across five separate setups. **No test anywhere constructs a real `WorkflowAgent`**, so the runtime's serialiser is never exercised by the suite. A green run said nothing about the seam that failed.
- **Trusting `tsc` and the build.** The value is perfectly valid TypeScript. The contract being violated is a *runtime serialisation* property with no type-level expression.
- **Assuming a documented SDK option is a usable one.** `repairToolCall` is a legitimate `WorkflowAgent` option. It is simply not usable *under this runtime*.

## Solution

Remove the function from the agent options, and reach the same outcome through a channel that already survives the boundary.

```ts
// src/workflows/agent-turn.ts:335 — three of these four are functions or hold functions.
// Only ONE of them broke.
const agent = new WorkflowAgent({
  model: createOpenRouterWorkflowModel(AGENT_MODEL),   // ✓ crosses — declares WORKFLOW_SERIALIZE
  tools: createWorkflowToolAdapters({ /* … */ }),      // ✓ crosses — the SDK rehydrates tools
  stopWhen: isStepCount(15),                           // ✓ fine — never forwarded into a step
  repairToolCall: async ({ toolCall, error }) => { … },// ✗ forwarded, and nothing rebuilds it
})
```

```ts
// ✓ THE SAME OUTCOME, VIA THE TOOL'S OWN SCHEMA — src/lib/agent/tool-registrations.ts:53
// `inputSchema` already makes the serialisation trip intact, because the SDK
// rehydrates `tools`. Widening it is the route that survives.
const numericCount = (description: string) =>
  z.union([z.number(), z.string().regex(/^\s*\d+(?:\.\d+)?\s*$/)]).describe(description)

//   target_words: z.number().optional()          →  rejected "400", four retries, field dropped
//   target_words: numericCount('…').optional()   →  accepted; clampIntentInt coerces as it always did
```

The original goal — repairing a model that writes `target_words: "400"` instead of `400` — is met with no function crossing the boundary. `src/lib/agent/repair-tool-input.ts:36` retains the deterministic coercion walker, unwired, under a header stating what happened.

## Why This Works

The Workflow DevKit persists each step's arguments so a run can resume on a different serverless invocation. Anything reachable from those arguments must be representable in `devalue`'s value model — plain objects, arrays, primitives, `Date`, `RegExp`, `Map`, `Set`. A closure has no such representation.

But "no functions in the options" is **the wrong lesson**, and the live code disproves it. Two of the three other values in that same object are, or contain, functions — and both work:

- **`stopWhen: isStepCount(15)`** is a raw function sitting in the options today. It never breaks, because `stopWhen` is evaluated in the *orchestrating* generator and is never among the arguments handed to a `"use step"` function. It never crosses the boundary at all.
- **`model`** is a class instance whose `doGenerate` / `doStream` are own function-valued properties, and it *does* cross — as a step argument. It survives because this repo implements the runtime's escape hatch for it, at `src/lib/ai/openrouter-workflow-model.ts:66`:

  ```ts
  import { WORKFLOW_DESERIALIZE, WORKFLOW_SERIALIZE } from '@ai-sdk/provider-utils'
  static [WORKFLOW_SERIALIZE](model: OpenRouterWorkflowLanguageModel) { /* → plain data */ }
  static [WORKFLOW_DESERIALIZE](options: { modelId: string; referer?: string }) { /* → rebuilt */ }
  ```

`tools` is not a special case either — it is the same idea, handled by the SDK rather than by us. So the boundary is not "functions forbidden". It is:

> **An option is unsafe only when the SDK forwards it into a `"use step"` function's arguments AND it carries no `WORKFLOW_SERIALIZE`.** Two properties, and you need both to be in trouble.

That distinction matters in both directions. Stated as "no functions", the rule forbids `stopWhen`, which is fine, and — worse — it hides the escape hatch, leaving a future engineer who genuinely needs a callback to cross with no sanctioned route when one already exists and is already used here.

`repairToolCall` failed both tests at once: the SDK passes the settings object straight into `doStreamStep`, and a bare closure declares no serialisation protocol. Everything else in that object satisfies at least one.

### The constraint was half-known, and the known half was ticked off

The repo's only prior articulation is a checked task item in a July spike plan, `docs/superpowers/plans/2026-07-21-eng-19-vercel-workflow-spike.md:76`:

> *"Ensure step inputs contain IDs/plain data only; instantiate Supabase/Postgres clients inside steps."*

That is scoped to step **inputs**. The constructor **options** ride the same serialised payload and are never named. The line was marked complete, and it never graduated out of a spike checklist into `docs/runbooks/agent-workflow-runtime.md`, `docs/AGENT-ARCHITECTURE.md`, `CLAUDE.md`, or `docs/solutions/` — so nothing an implementer would read in August 2026 carried it. A partially-stated rule, recorded as done, is worse than an absent one: it reads as coverage.

## Prevention

**1. Ask two questions before adding any key to `new WorkflowAgent({ … })`.** Does the SDK forward it into a `"use step"` function's arguments? And if so, does the value declare `WORKFLOW_SERIALIZE`? A "yes, no" pair is the failure; anything else is fine. When a value genuinely must cross and cannot be reduced to plain data, implement the pair — `src/lib/ai/openrouter-workflow-model.ts:66` is the worked example already in this repo.

**2. Do not accept a green suite as evidence about a mocked seam.** The suite proves the code *around* the seam. When the change **is** the seam, the suite is silent, and silence reads identically to success. Before shipping a change to `agent-turn.ts`, name which test would fail if the change were wrong. If there is none, the verification is a production deploy — sequence and watch it like one.

**3. Go to runtime logs first when a task hangs with zero steps.** Zero rows means the failure preceded the first write, so the database *cannot* explain it:

```
mcp__plugin_vercel_vercel__get_runtime_errors
  projectId: prj_bYTig3V6cV1MBbABVF4ptOW9Lul0
  teamId:    team_hialrdkGP6J2fhQlIwTXEYdU
  since:     2h
```

One call surfaced the cause after a database-driven fix had already shipped and failed to restore service.

**4. Anything on the hot path that is not the work itself must be unable to stop the work.** The same incident's second and third legs were telemetry writes throwing inside `onStepEnd`. Step-event appends are now best-effort — logged on failure, never rethrown — while `persistAssistantText` is deliberately *not* wrapped, because it is the operator's reply rather than a metric and should fail loudly.

**5. A backoff that grows into the hundreds of seconds hides a poisoned payload as a slow one.** `1s → 2s → 4s → … → 797s` on an argument that can never serialise is an infinite retry in a plausible costume. A retry whose input is deterministic and already failed is not worth retrying.

## Related Issues

- PR [#577](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/577) — the fix, merged 14m54s after PR [#575](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/575) introduced the option. [#576](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/576) landed between them and fixed a real but *secondary* bug while generation stayed down; [#578](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/578) closed a **fourth** leg after that — the same undeclared metadata keys reaching a second strict schema. No GitHub issue tracks any of it; the record lives entirely in pull requests.
- [`../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md`](../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md) — the nearest `WorkflowAgent`-runtime neighbour. Different cause (an unbounded vendor call); together the two define what is and is not safe to change in the agent options.
- [`../best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) and [`../conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](../conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) — the "green suite that proves nothing" principle. This case is the sharpest instance yet: not weak coverage, **zero** coverage.
- [`../conventions/a-read-site-is-not-a-live-caller.md`](../conventions/a-read-site-is-not-a-live-caller.md) — the mirror image. There, a helper looked alive because its only importer was a test. Here, `agent-turn.ts` looked well covered — but only 21 tests touch it at all, and every one substitutes the dependency at the failing seam. Both count reads instead of live execution.
- [`../conventions/a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md`](../conventions/a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md) — the same silent-failure-with-no-watched-surface shape, here supplied by the retry queue rather than a `catch`.
- [`../database-issues/agent-tasks-status-check-migration-narrowed-live-constraint.md`](../database-issues/agent-tasks-status-check-migration-narrowed-live-constraint.md) — what a task row stuck at `running` does and does not prove.

**Docs that should carry this constraint and currently do not:** `docs/runbooks/agent-workflow-runtime.md` (its "Runtime Invariants" section lists four invariants, none about serialisation, and its "Incident Procedures" has no entry for this outage signature) and `docs/AGENT-ARCHITECTURE.md` (documents the `WorkflowAgent` runtime flow without noting that the options payload is written to durable storage).
