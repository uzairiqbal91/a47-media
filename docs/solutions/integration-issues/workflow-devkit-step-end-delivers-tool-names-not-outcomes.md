---
title: "The durable runtime's step callback delivers tool NAMES but never tool OUTCOMES — 866 production steps, zero populated toolResults, so any feature keyed on whether a tool succeeded is structurally inert"
date: "2026-08-18"
category: "integration-issues"
module: "src/workflows/agent-turn.ts, src/lib/agent/durable/task-event-store.ts, src/lib/agent/durable/message-store.ts"
problem_type: "integration_issue"
component: "background_job"
symptoms:
  - "Every tool-bearing step in production reports exactly {content: 1, toolCalls: 1, toolResults: 0} — across the 101 of 866 agent_step_completed rows carrying toolSourceCounts, toolResults has never once been populated"
  - "All 58 tool_step_result rows carry a toolName; ZERO carry a success key — tool identity arrives, tool outcome never does"
  - "14 rows report finishReason tool-calls with all three tool arrays empty, so even the call half can vanish"
  - "The unit suite cannot reveal it — every fixture hands success to the code by hand, so the flag is always present in test and always absent in production"
  - "The plan's named fallback source (the task's durable per-tool step events) is written from the same producer, so the fallback was blind in exactly the same way"
root_cause: "wrong_api"
resolution_type: "documentation_update"
severity: "medium"
framework_version: "@ai-sdk/workflow 1.0.44"
related_components:
  - "src/lib/agent/durable/task-event-store.ts"
  - "src/lib/agent/durable/message-store.ts"
  - "observability"
  - "testing_framework"
tags: [workflow-devkit, durable-agent-runtime, workflow-agent, on-step-end, tool-results, telemetry-blind-spot, agent-task-events, eng-314]
---

# The durable runtime hands `onStepEnd` a tool's name but never its outcome

> Line numbers below are as of PR [#595](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/595), merged to `main`. Production figures were re-measured on 2026-08-18 while writing this.

## Problem

ENG-314's article-shape detector carries an exemption: a reply persisted after a generation tool **succeeded** is not recorded, because the operator has a real saved piece. The exemption reads `success` off the turn's own tool activity (`src/workflows/agent-turn.ts:194-198`, `:289-290`) — and production has never once supplied that field, so the exemption can never fire.

## Symptoms

**There is no symptom. That is the whole finding.**

- `npm run test:run` is green, including five tests written specifically for the exemption (`src/workflows/__tests__/agent-turn.test.ts:812-908`). One of them — AE3, `:890-898` — asserts that a reply persisted after a *successful* generation writes no record. It passes. In production that branch is unreachable.
- `tsc --noEmit` is clean. `StepResult.toolResults` is a real field on a real SDK type, and `WorkflowAgentStep` (`src/workflows/agent-turn.ts:112-119`) picks it as **required** — the one array of the three the type asserts is always there. That assertion is exactly backwards from what production does.
- The feature works. Article-shaped replies get recorded. Ordinary replies do not. Every acceptance criterion in the plan is satisfiable by inspection of a live row.
- The only visible trace is a rule that silently never fires: `generationSucceeded` is permanently `false`, `failedGenerationTools` permanently `[]`. Nothing logs it, nothing counts it, and a record that says `generationToolFailed: []` reads — to anyone who has not read the accumulator's comment — as "no generation tool failed," which is a claim the system is incapable of making.

The nastiest version of this: a chat-authored article written after a **successful** generation gets a record it should have been exempt from, and it is indistinguishable in the data from the real violation the feature exists to count.

## What Didn't Work

These are the routes that look like verification and are not.

- **Trusting the SDK's type surface.** `WorkflowAgentStep` is `Pick<StepResult<any, any>, … 'toolResults'>` intersected with `Partial<Pick<…, 'toolCalls' | 'content'>>` (`src/workflows/agent-turn.ts:112-119`). The type says `toolResults` is guaranteed and `toolCalls`/`content` are optional. Production says `toolResults` has been populated **zero** times and `toolCalls` 58 times. A field's presence in a TypeScript type is a statement about what the SDK's authors modelled, not about what this runtime, on this transport, at this version, actually hands the callback.

- **Trusting the unit tests.** The tests construct the outcome they are testing:

  ```ts
  // src/workflows/__tests__/agent-turn.test.ts:778-789 — the fixture that makes the exemption testable
  const generationToolStep = (success: boolean) =>
    step({
      stepNumber: 0, text: '', finishReason: 'tool-calls',
      toolResults: [{
        type: 'tool-result',
        toolCallId: 'gen-call-1',
        toolName: 'generate_full_pipeline',
        output: { success, data: {} },      // ← hand-supplied. Production supplies neither the
      }] as never,                          //   array nor the key.
    })
  ```

  Two invented facts in one literal: the array (`toolResults`) that production leaves empty, and the `output.success` key that production has never written. `as never` is the tell — the fixture had to be cast past the type checker to assert the shape, and nobody asked why.

  The contract test added in the same PR does the same thing one layer down: `src/lib/agent/durable/__tests__/step-metadata-contract.test.ts:34` pins `toolSourceCounts: { content: 2, toolCalls: 1, toolResults: 1 }` as "byte-for-byte the shape `persistWorkflowStep` assembles." No production row has ever had that shape. The test is still correct at its job — it checks schema acceptance, not realism — but it shows how a hand-written fixture quietly encodes the author's expectation as the system's behavior.

- **Reaching for the plan's named fallback.** The plan's KTD1 anticipated the failure and named an alternative: "source the exemption from the task's durable per-tool step events (task-scoped, written per tool with name + success, survives suspension)." Those are the `tool_step_result` rows in `agent_task_events`. They are written by the *same* loop from the *same* `toolActivityForStep` output (`src/workflows/agent-turn.ts:786-804`), so `success` there is the same `undefined`. **All 58 of them carry `toolName` and zero carry a `success` key.** A fallback that shares the producer of the thing it is backing up is not a fallback.

- **Assuming `toolResults` is the array to read.** It was the original and only source, and it produced no rows for the whole life of the table — the comment on `toolActivityForStep` (`src/workflows/agent-turn.ts:202-213`) records that a `tool_step_result` event had never once been written before it started merging `content` and `toolCalls` in too. That comment predates this finding and named the open question in plain words: *"Which array the durable runtime populates is not something this code should have to be right about."*

- **Having the instrument, and not running it. (session history)** This is the one that actually cost time. `toolSourceCounts` was added to every `agent_step_completed` row weeks earlier *specifically* to answer this question from production without a redeploy, and the comment shipped alongside it named the target state exactly: *"A step that reports `finishReason: 'tool-calls'` while every array is empty is the exact silent state that hid the missing telemetry for weeks"* (`src/workflows/agent-turn.ts:740-743`). The planning session on 2026-08-17 then wrote the query into the plan as a pre-implementation gate — and still recorded the assumption as open, because nobody ran it. A deployed instrument answers nothing until someone reads it; between "we built the telemetry" and "we know the answer" sits a one-minute query that had gone unrun for weeks.

## Solution

**Step 1 — run the check the plan pre-registered, before writing the code that depends on it.** Two queries, one minute:

```sql
-- Which of the three arrays does the runtime populate?
select count(*) as step_events,
  count(*) filter (where metadata->'toolSourceCounts' is not null) as with_source_counts,
  count(*) filter (where (metadata->'toolSourceCounts'->>'toolResults')::int > 0) as toolresults_pop
from agent_task_events where event_type = 'agent_step_completed';

-- Does the per-tool event carry an outcome at all?
select count(*) as tool_result_events,
  count(*) filter (where metadata ? 'success') as has_success_key
from agent_task_events where event_type = 'tool_step_result';
```

**What they returned (2026-08-18):**

| Measure | Value |
|---|---|
| `agent_step_completed` rows | 866 |
| …carrying `toolSourceCounts` | 101 |
| …with `toolResults` populated | **0** |
| `tool_step_result` rows | 58 |
| …carrying `toolName` | 58 |
| …carrying a `success` key | **0** |

Only two `toolSourceCounts` shapes exist in the entire table:

```
{"content": 1, "toolCalls": 1, "toolResults": 0}   × 58   ← every tool-bearing step
{"content": 0, "toolCalls": 0, "toolResults": 0}   × 43   ← no tool activity…
```

…except 14 of those 43 report `finishReason: 'tool-calls'` with all three arrays empty — the exact silent state the existing comment at `src/workflows/agent-turn.ts:740-743` warned about, now countable.

Tool **names** do arrive: 28 `generate_full_pipeline`, 28 `research_topic`, 2 `get_workspace_status`. So the runtime is not silent about tools. It is silent about *how they ended*.

**Step 2 — the design response.** The feature shipped in PR [#595](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/595) with the exemption intact, deliberately:

1. **Keep the exemption.** It is inert but harmless. `articleShapeMetadata` returns `{}` on any failure and the record is spread into the metadata object (`src/workflows/agent-turn.ts:317-352`, `:813-824`), so a false positive costs one metadata key on a row the workspace owner can already read. It never blocks, edits, or delays a reply.
2. **Make the blindness visible in the data.** `generationToolsSeen` (`src/lib/agent/durable/message-store.ts:90`) counts generation-class tools observed in the turn, keyed by `toolCallId` so a replayed step cannot inflate it (`src/workflows/agent-turn.ts:278-291`). The plan had pre-registered this field as insurance against precisely this outcome; the measurement is what promoted it from insurance to the load-bearing field, and made reading it non-optional in any count.
3. **Write the finding at the point of use.** The measurement is a 12-line block on `createGenerationActivityAccumulator` (`src/workflows/agent-turn.ts:264-275`), headed `MEASURED ON PRODUCTION, 2026-08-18 — READ THIS BEFORE TRUSTING generationSucceeded`. Not in a plan, not in `CLAUDE.md` — on the function whose return value lies.

**The record shape, expected versus actual.** What the tests assert (`src/workflows/__tests__/agent-turn.test.ts:877-885`) and what production will write are not the same object:

```jsonc
// EXPECTED — what the design implies, and what the unit test asserts today
{
  "headingCount": 2,
  "readerWords": 312,
  "generationToolFailed": ["generate_full_pipeline"],  // populated
  "generationToolsSeen": 1,
  "detectedAt": "2026-08-18T01:38:59.000Z"
}

// ACTUAL — every record production can currently write
{
  "headingCount": 2,
  "readerWords": 312,
  "generationToolFailed": [],   // ALWAYS empty: success===false never arrives
  "generationToolsSeen": 1,     // ← the only half that works; names DO arrive
  "detectedAt": "2026-08-18T01:38:59.000Z"
}
```

**The corrected counting query.** Because `generationToolFailed: []` cannot distinguish "no tool failed" from "could not see," the count must key on `generationToolsSeen`:

```sql
select am.workspace_id, date_trunc('week', am.created_at) as week,
  count(*) filter (where (am.metadata->'articleShapeDetection'->>'generationToolsSeen')::int > 0) as violations,
  count(*) filter (where (am.metadata->'articleShapeDetection'->>'generationToolsSeen')::int = 0) as authored_without_a_tool
from agent_messages am where am.metadata ? 'articleShapeDetection'
group by 1, 2 order by 2 desc;
```

`generationToolsSeen > 0` is "the turn called a generation tool and the detector could not see how it ended" — the blind case. `= 0` is "this turn genuinely ran no generation tool," which is the strongest form of the violation. Summing the two would report a number about nothing.

## Why This Works

**A mocked test is structurally incapable of catching this class of gap.** The gap is not in the code's logic; it is in the *input distribution*. A unit test supplies the input, so the test's author decides what the runtime hands the code — and then the assertion checks that the code handled the author's own assumption correctly. It always will. The property under test ("does the exemption fire when a generation succeeds?") and the property that actually failed ("does a generation success ever reach this function?") are different properties, and the second is unobservable from inside a suite that constructs its own steps. Adding more tests moves the needle zero: a hundred fixtures with `output: { success: true }` are a hundred restatements of the same guess.

**"The field exists in the TypeScript type" is not evidence the runtime populates it.** The type is a compile-time claim about the SDK's data model. What reaches `onStepEnd` is the product of the model provider's streamed parts, the AI SDK's assembly of them, and the Workflow DevKit's transport — three layers, none of which the type describes. Here the type is not merely uninformative, it is actively misleading: it marks `toolResults` **required** and `toolCalls`/`content` **optional**, and production is the exact inverse.

The mechanism is worth stating precisely, because it rules out the comfortable explanations:

- `toolResultIdentity` derives `success` from `record.output.success` and nothing else (`src/workflows/agent-turn.ts:194-198`). A `tool-call` part has no `output`, so it yields `success: undefined`.
- The producer *does* write the key: `success: identity.success` at `src/workflows/agent-turn.ts:801`.
- The schema *does* permit it: `agentTaskEventMetadataSchema` spreads `agentMessageMetadataSchema.shape` (`src/lib/agent/durable/task-event-store.ts:22`), which declares `success: z.boolean().optional()` (`src/lib/agent/durable/message-store.ts:122`).
- Nothing between the producer and the stored row preserves an `undefined` value. The store's own `JSON.stringify` (`src/lib/agent/durable/task-event-store.ts:85`) is *only* a size guard — its string is measured and thrown away — but the metadata object it then hands to `.insert()` (`src/lib/agent/durable/task-event-store.ts:105-110`) is JSON-encoded by the Supabase client to build the request body, and JSON encoding drops keys whose value is `undefined` either way.

So the key's absence on all 58 rows is not a schema rejection, not a serialisation bug, and not a write that never happened. It is proof that the value was `undefined` at the write site — that the runtime never supplied an outcome, on any of the three arrays, on any step, ever. Nothing derived from the step callback can recover it.

The wrong lesson here would be **"read `content` instead of `toolResults`."** That is what the merge in `toolActivityForStep` already does, and it is why tool *names* arrive at all. It fixed half the problem and the half it fixed is not the half the exemption needs. The correct statement is narrower and more useful:

> The durable runtime supplies tool **identity** to `onStepEnd`. It does not supply tool **outcome**. Any feature that needs to know whether a tool succeeded must get that from somewhere other than the step callback.

### Where the outcome does live

The step callback is a dead end; the platform is not. All three generation-class tools are registered `executionClass: 'external_effect'` (`src/lib/agent/tool-registrations.ts:155-161` for `generate_full_pipeline`, `:214`, `:391`), so their work runs through the durable **effect ledger** — which is task-scoped and does record terminal outcomes: `succeeded`, `failed`, and the deliberately-distinct `indeterminate` (`src/lib/agent/durable/effect-ledger.ts:5-21`, task id at `:45`).

That is the route to a working exemption, and it is worth naming so the next reader does not conclude the outcome is simply unavailable on this platform. Two caveats before anyone reaches for it:

- The ledger is written by the effect executor, not by the turn's stream loop, so reading it from inside `onStepEnd` means a database read on the reply path — a different cost and a different failure mode from an in-memory accumulator, and the detector's whole contract is that it can never delay or break a reply.
- `indeterminate` is not `failed` (see [`../conventions/a-correct-skip-must-record-that-it-skipped.md`](../conventions/a-correct-skip-must-record-that-it-skipped.md) for why the distinction is load-bearing on the money path). An exemption keyed on "succeeded" must decide explicitly what an `indeterminate` generation means, rather than letting it fall through as a non-success.

## Prevention

**1. Before designing behavior around a runtime-supplied field, ask production whether that field is ever populated.** The entire check is one line:

```sql
select count(*) filter (where metadata ? 'the_field') from the_table where ...;
```

It takes a minute and it is the difference between a rule and a rule-shaped no-op. Run it before writing the code, not after — a check run afterwards can only tell you what you built on sand, and by then the exemption has tests, a plan reference, and the appearance of coverage.

**2. When a plan pre-registers an assumption, discharge it before the code that depends on it, and check the named fallback too.** ENG-314's KTD1 did everything right — it flagged two unverified assumptions, said explicitly "confirm against one prod or scratch run before trusting it," and named a fallback. What nearly failed is that the fallback was assumed to differ from the primary source. It did not: `tool_step_result` events are written from the same `toolActivityForStep` output as the step events. **A fallback that shares a producer with the thing it backs up is one source with two names.** Verify the fallback with its own query, in the same sitting.

**3. When a signal turns out to be unavailable, record a counter that makes the blindness visible in the data.** Do not let an inert rule read as a satisfied one. `generationToolFailed: []` and `generationToolsSeen: 1` together say "a generation tool ran and I could not see how it ended" — a claim the record can make honestly. `generationToolFailed: []` alone would have said "nothing failed," which is a lie the system is not entitled to tell. This is the same shape as [`a-correct-skip-must-record-that-it-skipped.md`](../conventions/a-correct-skip-must-record-that-it-skipped.md): silence and success are the same bytes unless you spend a field separating them.

**4. Write the finding on the function that lies, not in a doc.** `createGenerationActivityAccumulator` returns `generationSucceeded: false` for reasons no caller can infer from its signature. The comment at `src/workflows/agent-turn.ts:264-275` is load-bearing: it is the only thing standing between a future reader and the reasonable conclusion that no generation tool has ever succeeded on this platform.

**5. A fixture cast with `as never` is a claim about the runtime that nobody checked.** In `src/workflows/__tests__/agent-turn.test.ts:788` the cast exists because the literal did not satisfy the SDK's own type. That is the moment to ask where the shape came from. Every hand-built step, event, or webhook payload in a test is a hypothesis about an external system; the ones that need a cast are the hypotheses the type checker already objected to.

**6. Deploying an instrument is not the same as reading it.** `toolSourceCounts` sat in production for weeks, purpose-built for this question, while the question stayed marked "unverified" in a plan. Put the query in the plan step, not just the instrument in the code — and treat an open assumption with a deployed instrument behind it as a one-minute task, not a research project.

### Two assumptions, two methods — pick the one the question deserves

The same plan carried a second unverified assumption, and it was discharged the opposite way, correctly.

The question was whether `onStepEnd` re-fires for already-completed steps after a durable suspension — because the accumulator lives in the stream scope and is rebuilt from zero on every replay (`src/workflows/agent-turn.ts:1045`, refilled at `:1049-1056`), and a generation tool suspends the run via `sleep()` at `src/workflows/agent-turn.ts:1066`. If replay did not refill it, the exemption would be blind for a different reason.

That one needed no measurement. `onStepEnd` is a raw function passed straight into `runtime.runAgentStream` (`src/workflows/agent-turn.ts:1049`). Per [`workflow-devkit-step-arg-serialization-rejects-function-options.md`](./workflow-devkit-step-arg-serialization-rejects-function-options.md) — the outage where one raw function in the `WorkflowAgent` options took every workspace's chat down with `DevalueError: Cannot stringify a function` — a raw function **cannot** cross a `'use step'` boundary. Since `onStepEnd` demonstrably works in production today, the stream loop it is called from cannot be behind that boundary; it must be orchestrator-scope, which replays. Confirmed by derivation from a documented constraint, in the time it takes to read one paragraph. The reasoning is recorded at `src/workflows/agent-turn.ts:257-262`.

The distinction is worth internalising:

- **An assumption about what a system *is permitted* to do** is answerable from its documented constraints. Derive it.
- **An assumption about what a system *actually does* on this deployment, at this version, over this transport** is not derivable from anything. Query it.

Both assumptions in ENG-314 sat in the same list under the same "unverified" heading. Applying one method to both would have wasted a day on the first or shipped a lie on the second.

## Related Issues

- PR [#595](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/595) — ENG-314, merged to `main`. Ships the detector, the accumulator, the `articleShapeDetection` record, and the ARTICLE HONESTY / FAILURE HONESTY system-prompt rules (`src/lib/agent/workspace-context.ts:186-187`).
- [`workflow-devkit-step-arg-serialization-rejects-function-options.md`](./workflow-devkit-step-arg-serialization-rejects-function-options.md) — the constraint that let the *second* assumption be settled by proof rather than measurement, and the nearest neighbour on "a green suite that proves nothing about a mocked seam."
- [`a-correct-skip-must-record-that-it-skipped.md`](../conventions/a-correct-skip-must-record-that-it-skipped.md) — the `generationToolsSeen` principle in its general form: a correct no-op that writes nothing is indistinguishable from a broken call site.
- [`a-registered-rule-is-not-a-rule-that-can-act.md`](../conventions/a-registered-rule-is-not-a-rule-that-can-act.md) — the same failure mode one layer up: a rule present in the config, structurally unable to fire against the data production supplies.
- [`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](../conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) and [`structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the vacuous-coverage family. This case inverts them: the double here *can* express failure, and does, which is precisely why nobody noticed that production cannot.
- [`one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md`](../conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md) — the earlier outage on this exact seam, and the reason `articleShapeDetection` is declared on the **base** `agentMessageMetadataSchema` (`src/lib/agent/durable/message-store.ts:132`) rather than the derived event schema.
- [`a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md`](../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md) — the same "a declaration is not a runtime capability" shape, one layer down the stack.
- [`paid-agent-tool-bounded-only-by-its-own-timeout.md`](../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md) — reasons about paid-tool failure handling on the assumption that tool failures are traceable. Worth re-reading against this finding.
