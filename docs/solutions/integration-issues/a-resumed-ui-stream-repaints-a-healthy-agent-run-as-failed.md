---
title: "A resumed UI stream repaints a healthy agent run as failed — the run completed and filed its article while the live panel showed red steps, duplicate tool cards and a stall banner"
date: "2026-08-27"
category: "integration-issues"
module: "src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.ts, src/lib/agent/durable/ui-stream-finish.ts, src/app/api/agent/[workspaceId]/chat/route.ts, src/components/workspace/ChatPanel.tsx"
problem_type: "integration_issue"
component: "agent_tooling"
symptoms:
  - "Prod run `59206d50-5f09-4ff6-bb6a-110459ff7195` — 709s, status `completed`, six of six tool calls succeeded, one article written, one charge taken — rendered two completed steps red with 'This step stopped before it finished.'"
  - "One `generate_full_pipeline` call drew FOUR step cards, and a banner read 'This turn is taking too long.'"
  - "The console logged `[WorkflowChatTransport] Dropping orphan UI chunk … on resume` NINE times; the filter warns once per instance and one instance exists per reconnect, so that count is nine resume attempts on one turn"
  - "A page refresh cleared every symptom — a refresh reads the database, the live panel reads the stream, and only the stream was wrong"
  - "The first fix shipped its own regression: stamping `finishReason: 'unknown'` fails `uiMessageChunkSchema`'s closed enum, so the transport threw `AI_TypeValidationError` on the closing chunk of every stream, spent its three-consecutive-error budget, and showed 'Connection to agent lost. Please try again.' three times"
root_cause: "wrong_api"
resolution_type: "code_fix"
severity: "high"
framework_version: "workflow 4.7.0, @ai-sdk/workflow 1.0.44, ai 7.0.44, next 16.2.6"
related_components:
  - "src/components/workspace/chat-ui-messages.ts"
  - "docs/runbooks/agent-workflow-runtime.md"
  - "docs/AGENT-ARCHITECTURE.md"
  - "agent_task_events"
tags: [agent-chat, workflow-devkit, resumable-stream, workflow-chat-transport, ui-message-chunk, finish-reason, ai-sdk-v6, eng-423]
---

# A resumed UI stream repaints a healthy agent run as failed

## Problem

On any agent-chat turn longer than the routes' `maxDuration = 300`, the chat panel reported three separate failures — dead steps, duplicated step cards, and a stall banner — while the server completed every tool call correctly and filed the article. All three were artifacts of how a *resumed* stream is reassembled on the client. Nothing had gone wrong on the server.

Shipped in PR #697 (ENG-423) and PR #698 (ENG-424), both merged to `main` on 2026-08-27.

## Symptoms

The incident run was `agent_tasks` row `59206d50-5f09-4ff6-bb6a-110459ff7195`, workspace `andre-trungphan (test)`, 709 seconds, final status `completed`. The ledger disagreed with the screen on every point:

| What the database said | What the screen said |
|---|---|
| `agent_task_events`: `research_topic` ×5 (steps 0–4), `generate_full_pipeline` ×1 (step 5, spanning 6m39s). Six calls, six successes. | Two step cards red: **This step stopped before it finished.** |
| One `generate_full_pipeline` call. | **Creating the content** drawn **four times**. |
| One `content_outputs` row, 2,355 words, `is_current`, one credit charge. | Banner: **This turn is taking too long.** |
| Task `completed`. | After the first fix attempt: **Connection to agent lost. Please try again.** ×3 |

A page refresh cleared all of it — a refresh reads the persisted rows, the live panel reads the stream. That asymmetry is the tell that the bug lives entirely in stream reassembly.

### The decisive diagnostic

The AI SDK's orphan warnings name the tool call id they dropped. Joining `toolu_bdrk_01Mor5kGdWr9w6QXZoCkZK21` and `toolu_bdrk_01X4MLYMAjtVy2b7Y8n2LLnk` against `agent_task_events.tool_call_id` mapped them one-for-one onto the two red cards. Two dropped outputs, two red cards, two ledger rows saying **succeeded** — the whole proof that the cards were artifacts.

The console also gave up a count. `createOrphanFilter()` warns once per instance (`let warnedOnce = false`, `node_modules/@ai-sdk/workflow/dist/index.js:2260`) and exactly one instance is created per `reconnectToStreamIterator` call (`:2450`). Nine warnings meant **nine resume attempts on a turn with a five-reconnect allowance**.

## What Didn't Work

These are worth more than the fix. Each was a plausible reading that a five-minute look at the right file falsified.

### "The cursor landed mid-part by accident"

The SDK's warning text says "the resume position landed mid-part", which reads like bad luck. It is configuration. `ChatPanel.tsx:383` passes `initialStartIndex: -50`, and the orphan filter is constructed **only** for a negative cursor:

```js
// node_modules/@ai-sdk/workflow/dist/index.js:2450
const orphanFilter = useExplicitStartIndex && explicitStartIndex < 0 ? createOrphanFilter() : null;
```

The drop behaviour is not an edge case the SDK tolerates — it is the machinery that exists *because* you asked for a tail-relative resume. On a 709s turn where one tool call spanned six and a half minutes, landing mid-part is close to certain.

### "Fixing the duplicate cards needs a client-side signal, and risks resume-after-refresh"

Wrong on both counts. The worry was that the injected `start` chunk was load-bearing, so suppressing it on a resume would leave a freshly-refreshed page with no message to render into. Neither half holds:

- `case "start"` in the reducer only reads `messageId` / `messageMetadata` (`node_modules/ai/dist/index.js:7315`). It creates nothing.
- `createStreamingUIMessageState` builds the assistant message unconditionally, whether or not a `start` ever arrives (`node_modules/ai/dist/index.js:6737-6751`).

`start` is inert. The duplicate cards were `start-step`, alone. That collapsed a two-sided change into a four-line server-side transform.

### `finishReason: 'unknown'` — a regression that shipped to preview

The ENG-424 fix stamps a reason onto the closing chunk. The first value chosen was `'unknown'`, on the reasoning that nothing in the SDK *branches* on the value, so it must be free-form.

It is not free-form. It is **validated**:

```js
// node_modules/ai/dist/index.js:6669-6677
z6.looseObject({
  type: z6.literal("finish"),
  finishReason: z6.enum(["stop","length","content-filter","tool-calls","error","other"]).optional(),
  messageMetadata: z6.unknown().optional()
}),
```

…and the transport parses **every** chunk through that schema on the way in (`node_modules/@ai-sdk/workflow/dist/index.js:2484-2490`). Each throw spent one of the transport's three consecutive-error retries (`maxConsecutiveErrors ?? 3`, `:2324`), and three throws tore the stream down.

**The reasoning error, stated plainly: branching and validation are different questions.** Checking that no `switch` reads a field tells you nothing about whether a schema guards it.

The correct value is `'other'` — the enum's own word for "ended, for none of the reasons this protocol enumerates". `'stop'` was rejected on separate grounds: this seam does not know why the model stopped, and a stream also closes when a run **failed**, so `'stop'` would assert a success nothing verified.

### ENG-424's original hypotheses

The ticket opened with two guesses — an aborted inner agent loop, and an intermediary closing a stream silent for 399s — and both would have sent the investigation into infrastructure. `reconnectToStreamIterator` already self-heals across dropped connections: it loops `while (!gotFinish)` (`:2451`) and gives up only after three *consecutive* errors. The failure was in what the resumed bytes *meant*, not in whether they arrived.

## Solution

Three defects, two PRs, all of the change server-side.

### Defects 1 and 2 — PR #697, the reconnect route

Rewind the requested cursor to the last step seam, then strip the leading markers a resume re-announces:

```ts
// src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.ts
const STEP_BOUNDARY_LOOKBACK = 200

async function rewindToStepBoundary(
  run: Run<unknown>, requested: number, tailIndex: number,
): Promise<number> {
  const absolute = requested < 0 ? Math.max(0, tailIndex + 1 + requested) : requested
  if (absolute <= 0) return 0

  const from = Math.max(0, absolute - STEP_BOUNDARY_LOOKBACK)
  const reader = run.getReadable<{ type?: string }>({ startIndex: from }).getReader()
  let index = from
  let boundary = from
  try {
    while (index < absolute) {
      const { value, done } = await reader.read()
      if (done) break
      if (value?.type === 'start-step') boundary = index
      index += 1
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return boundary
}

function stripResumedStepMarkers<T extends { type?: string }>(): TransformStream<T, T> {
  let seenContent = false
  return new TransformStream<T, T>({
    transform(chunk, controller) {
      if (!seenContent && (chunk?.type === 'start' || chunk?.type === 'start-step')) return
      seenContent = true
      controller.enqueue(chunk)
    },
  })
}
```

Both are wired only for a real resume — served from the top, those leading markers **are** the message's opening and must survive:

```ts
const served = run
  .getReadable({ startIndex: resolved })
  .pipeThrough(createModelCallToUIChunkTransform())
  .pipeThrough(stampFinishReason())          // added by #698

return createUIMessageStreamResponse({
  stream: startIndex === undefined ? served : served.pipeThrough(stripResumedStepMarkers()),
  headers: {
    'x-workflow-stream-tail-index': String(reportedTailIndex(startIndex, resolved, tailIndex)),
  },
})
```

**The tail-index subtlety deserves its own paragraph.** The transport does not use the header once. It resolves the negative cursor with it and then *counts* every chunk received, so its next hop knows where to re-ask:

```js
// node_modules/@ai-sdk/workflow/dist/index.js:2472
chunkIndex = Math.max(0, tailIndex + 1 + explicitStartIndex);
```

Rewind the served stream to chunk 5 but report the true tail (59), and the client's counter starts at 10 while the bytes it reads start at 5. Its next hop asks five chunks past what it holds — manufacturing exactly the orphans the rewind exists to prevent. So the header must be the value that makes the client's own formula land on the cursor the server chose:

```ts
function reportedTailIndex(
  requested: number | undefined, resolved: number | undefined, tailIndex: number,
): number {
  if (requested === undefined || requested >= 0 || resolved === undefined) return tailIndex
  return resolved - 1 - requested
}
```

It is only ever *lower* than the real tail — the rewind moves backwards only — never a claim that more of the stream exists than does, and this header has no other consumer.

### Defect 3 — PR #698, a new shared transform

```ts
// src/lib/agent/durable/ui-stream-finish.ts
export const UI_STREAM_FINISH_REASON = 'other'

export function stampFinishReason<T extends MaybeFinishChunk>(): TransformStream<T, T> {
  return new TransformStream<T, T>({
    transform(chunk, controller) {
      if (chunk?.type === 'finish' && chunk.finishReason == null) {
        controller.enqueue({ ...chunk, finishReason: UI_STREAM_FINISH_REASON })
        return
      }
      controller.enqueue(chunk)
    },
  })
}
```

Applied to **both** routes — the reconnect route above, and the first stream of every turn in `src/app/api/agent/[workspaceId]/chat/route.ts`. Losing it on either one re-arms the bug.

## Why This Works

All three defects sit on the seam between a *durable, indexed byte stream* and a *UI protocol that has grammar*. The workflow run is a flat list of chunks; the UI message protocol groups them into **parts** with openings and closings. Each bug is what happens when you cut that flat list at a position the grammar does not permit, or announce a structure the client is already inside.

### 1. A tail-relative cursor guarantees mid-part cuts, and the SDK drops what it cannot parse

`createOrphanFilter().shouldDrop` tracks which parts it saw *open* in the resumed window and discards closings for parts it did not. Note the asymmetry, which is why the symptom looked like a *failure* rather than a *gap*: `tool-input-available` is self-contained and is **never** dropped, so the tool card always renders. Only `tool-output-available` is dropped. The part is created, shown as running, and then never settles.

Which brings the client to `settleRunningToolParts(messages, 'all-failed')` (`src/components/workspace/chat-ui-messages.ts:63`), whose job on a dead turn is to stop showing spinners forever. It stamps every still-running part `output-error` with `'This step stopped before it finished.'` (`:89`). A *successful* tool call whose output chunk was discarded as ungrammatical is therefore presented as a failed step.

`start-step` is the seam the grammar guarantees: no UI part is ever open across one. Rewinding to it means the opening chunk is always inside the served window.

### 2. A re-announced `start-step` empties the window the reducer searches

`createModelCallToUIChunkTransform()` is written for a fresh stream and injects `start` then `start-step` unconditionally on every connection (`node_modules/@ai-sdk/workflow/dist/index.js:2151-2160`). `start-step` pushes a **part**, not a marker held to one side:

```js
// node_modules/ai/dist/index.js:7306
case "start-step": {
  state.message.parts.push({ type: "step-start" });
  break;
}
```

…and `getCurrentStepParts()` is defined as everything *after the last* `step-start` (`:6767`). `updateToolPart` searches only that window (`:6819-6821`) and pushes a brand-new part when it finds nothing (`:6850`). So a freshly-injected `start-step` truncates the search window to empty, a replayed `tool-input-available` finds no existing part, and the message gains a **second** copy of a call it already holds.

That is one call drawn four times: `generate_full_pipeline` was the only call alive across stream windows, and every window re-announced a step it was already inside. The five `research_topic` calls all closed inside window one and drew once each.

The near-miss that made this hard to see: `tool-output-available` needed no help, because `getToolInvocation` falls back to scanning **every** part in the message (`:6783-6792`). Only the *input* side is current-step-scoped. Two functions in the same file, one paragraph apart, with different lookup semantics.

The seam rewind from defect 1 makes this strictly worse before it makes it better — it deliberately restarts *at* a real `start-step` the client has already rendered. Hence the strip covers the whole leading run of markers, injected and replayed alike, up to the first chunk carrying content. Genuine step breaks later in the window arrive after content and survive.

### 3. A closing chunk with no reason reads as "cut off"

`ChatPanel.handleTurnFinish` asks the right question — did this stream *end*, or was it *cut off*? — by looking for a `finishReason` (`ChatPanel.tsx:478-482`). On these two routes the answer was always no:

- The vendor transform's `flush` emits a **bare** `{ type: "finish" }` with no reason (`node_modules/@ai-sdk/workflow/dist/index.js:2159`).
- `toUIMessageChunk()` has **no `case "finish"` at all**, so no workflow chunk ever becomes one either. That flush chunk is the *only* `finish` these routes emit. (A `case "finish-step"` does exist, but in `normalizeUIMessageStreamParts` at `:2213` — a different function, and not a counter-example.)
- The AI SDK records a reason only when one is present: `if (chunk.finishReason != null)` (`node_modules/ai/dist/index.js:7325`).

So `onFinish` reported `finishReason: undefined` on every healthy turn, `if (!finishReason)` took the re-attach branch, and `reattachCountRef.current = 0` on the finish path (`ChatPanel.tsx:513`) was **unreachable**. `MAX_STREAM_REATTACHES = 5` was sized for ~25 minutes of genuine reconnection and was instead spent in a handful of hops.

**Short turns hid it completely.** The re-attach found no active task, cleared the spinner, and pulled the persisted rows — indistinguishable from working. The bug became visible only once the task was *still running* when the re-attach landed.

The stamp is safe to apply unconditionally because `flush` runs **only** when the source ended on its own. A function killed at `maxDuration` never flushes, and neither does a cancelled stream, so the genuinely cut-off case still arrives with no `finish` chunk and still re-attaches — the behaviour the panel was built around.

## Prevention

### 1. Grep the schema, not only the control flow

Before choosing a value for any field that crosses a wire, search for the field name in the **schema**, not just in `switch` and `if`. Then make the *test* ask the wire rather than your own opinion. The first guard written for the stamp was `expect(UI_STREAM_FINISH_REASON).toBe('unknown')` — it pinned the string the code had already chosen, which is a tautology, not a check. What replaced it:

```ts
it('emits a closing chunk the AI SDK will actually parse', async () => {
  const out = await through([{ type: 'finish' }])
  const result = await safeValidateTypes({ value: out[0], schema: uiMessageChunkSchema })
  expect(result.success).toBe(true)
})

it('rejects a reason the protocol does not enumerate, so this cannot regress silently', async () => {
  const result = await safeValidateTypes({
    value: { type: 'finish', finishReason: 'unknown' },
    schema: uiMessageChunkSchema,
  })
  // Proof the check above is load-bearing: the value we shipped first fails it.
  expect(result.success).toBe(false)
})
```

The second test is the pattern worth copying. A validation assertion that only ever sees valid input cannot tell you whether the validator is connected. **Pair every "this passes" with a companion asserting the known-bad value fails.**

### 2. A fixture that emits a shape production never emits is measuring itself

`ChatPanel-workflow.test.tsx` had a green happy path built from `{ type: 'finish', finishReason: 'stop' }`. Production emitted a **bare** `{ type: 'finish' }`. The suite exercised a branch that had never once run in production, and stayed green through the entire lifetime of the bug. The repair pins **both sides of the seam** — one test asserting a bare `finish` re-attaches, one asserting a stamped one hands over — so removing the stamp turns a test red instead of leaving one green.

**The generalisable rule:** when a fixture stands in for a vendor library's output, read what the vendor actually enqueues and copy it verbatim, including the fields it omits. Omission is a shape.

### 3. A stubbed `pipeThrough` means nothing reads the stream you serve

Deleting `stampFinishReason()` from `src/app/api/agent/[workspaceId]/chat/route.ts` passed **1,117 tests** in a local run of the agent-related suites. That route's suite had stubbed the readable's `pipeThrough` to hand back an empty stream:

```ts
// before — nothing ever inspected the wire
const readable = Object.assign(new ReadableStream(), {
  pipeThrough: vi.fn(() => new ReadableStream()),
})
```

Any transform the route added was untested by construction. The repair gives the fixture a real closing stream, a transform mock that flushes what production flushes, and a capture of the stream handed to `createUIMessageStreamResponse`.

**Rule:** if a route's contract is *the bytes it serves*, the test must read those bytes back. Stubbing `pipeThrough` is the specific smell — it is the method that composes the pipeline under test.

### 4. Mutation-test the fix; that is what proved these tests were not decoration

Every fix here was mutation-tested, each mutant killed by a distinct test. For #697: skip the rewind entirely; report the true tail instead of `reportedTailIndex()`; never strip the leading markers; strip *every* marker rather than only the leading run; strip on a from-the-top stream too. For #698: stamp nothing; overwrite a reason the stream already carried; drop the stamp from the chat route alone. That last one is how trap 3 was found — it killed nothing until the chat route's suite was repaired.

1. Write the fix and its tests.
2. Revert the fix, or invert one condition in it, and re-run.
3. If the suite stays green, the test is decoration — fix the test before shipping the fix.

When your server writes a header a client uses in a formula, **put the client's formula in the test**. `clientResolves()` in the route suite is a local reimplementation of the transport's `max(0, tailIndex + 1 + startIndex)`, and it is the only assertion that catches a header and a cursor drifting apart.

### 5. Read the vendor bundle under `node_modules/` before theorising about vendor behaviour

Four of the five decisive facts are single lines inside the bundled vendor sources, and none appear in the published docs:

| Fact | Where |
|---|---|
| Orphan filter exists only for a negative cursor | `node_modules/@ai-sdk/workflow/dist/index.js:2450` |
| The transform injects `start` + `start-step` on every connection | `node_modules/@ai-sdk/workflow/dist/index.js:2151-2160` |
| `getCurrentStepParts()` slices after the last `step-start` | `node_modules/ai/dist/index.js:6767` |
| `finishReason` is a closed enum | `node_modules/ai/dist/index.js:6669-6677` |

This project also vendors the Workflow DevKit's own docs at `node_modules/workflow/docs/api-reference/workflow-ai/workflow-chat-transport.mdx`, whose "Mid-part resumes" section prescribes the seam rewind directly.

### 6. When the screen and the ledger disagree, believe the ledger and join on ids

The fastest path from "three failures" to "zero failures" was joining the tool call ids in the console warnings against `agent_task_events.tool_call_id`. Warnings that name an id are a join key. Before debugging a rendering failure, check whether the rendering layer is telling you *exactly which* record it mishandled — and whether that record succeeded.

## Verification

- **Preview** (staging, 693s turn): zero orphan warnings where the incident had nine; zero validation errors; production gained 0 rows.
- **Production** `agent_tasks` row `a76f95b0-c2cc-4c0e-a9e0-3d84c59a2224` (a database id, not a commit), 434s, status `completed`, both tool calls succeeded, one `content_outputs` row (1,506 words). Operator confirmed: no red steps, no duplicate cards, no banner, clean console.
- **Suite on `main` after merge**, local run: 9,465 passed / 0 failed. `npm run build` green. (GitHub Actions shows red on both PRs — that is the standing billing block, not a test result.)

## Open thread — not caused by these fixes, not resolved

On the staging verification run the agent issued **two** `generate_full_pipeline` calls against the same research article, with distinct `toolCallId`s. These were genuinely two model-issued calls, not a display artifact — one output, no double charge. It did not recur on the production run.

Recorded here so it is not mistaken for a leftover of the duplicate-card bug, which it is not: that bug produced two *cards* for one call, while this is two *calls*. If it recurs it is a routing question, not a stream-reassembly one.

## Related Issues

- [`workflow-devkit-step-end-delivers-tool-names-not-outcomes.md`](workflow-devkit-step-end-delivers-tool-names-not-outcomes.md) — closest sibling: the same runtime omitting the field a consumer assumed, and the origin of both the "production never emits this shape" fixture rule and the "query production for the field" instinct.
- [`workflow-devkit-step-arg-serialization-rejects-function-options.md`](workflow-devkit-step-arg-serialization-rejects-function-options.md) — the repo's canonical statement that a green suite proves nothing about a mocked seam; precedent for the stubbed-`pipeThrough` finding.
- [`tool-schema-passes-ajv-and-still-takes-chat-down.md`](tool-schema-passes-ajv-and-still-takes-chat-down.md) — cite for the `finishReason: 'unknown'` leg: an artifact judged by two authorities where only one was ever tested.
- [`../architecture-decisions/fire-and-forget-needs-an-observer-that-outlives-the-turn.md`](../architecture-decisions/fire-and-forget-needs-an-observer-that-outlives-the-turn.md) — the same failure class one transport earlier: a side job racing a closing stream. It replaced `workspace-chat-persistence-sse-ordering.md`, whose hand-rolled SSE machinery was removed by PR #439.
- [`../best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the vacuity census these test-side rules belong to. The stubbed stream transform is a mechanism it does not yet carry.
- [`../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md`](../logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md) — the existing doc on this runtime's 300s ceiling, the number that decides which turns take the reconnect path at all.
- Linear ENG-423 and ENG-424; PRs #697 and #698. The commit order inside #698 — the guard first, then `unknown` → `other` — is the documentary trace of the regression.

## File map

| File | What it holds |
|---|---|
| `src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.ts` | `rewindToStepBoundary()`, `reportedTailIndex()`, `stripResumedStepMarkers()`, `STEP_BOUNDARY_LOOKBACK`, `maxDuration = 300` |
| `src/lib/agent/durable/ui-stream-finish.ts` | `stampFinishReason()`, `UI_STREAM_FINISH_REASON = 'other'` |
| `src/app/api/agent/[workspaceId]/chat/route.ts` | the stamp on the first stream of every turn |
| `src/components/workspace/ChatPanel.tsx` | `initialStartIndex: -50` (383), `MAX_STREAM_REATTACHES = 5` (133), `handleTurnFinish` (477+) |
| `src/components/workspace/chat-ui-messages.ts` | `settleRunningToolParts()` (63) and the failed-step string (89) |
| `src/lib/agent/durable/__tests__/ui-stream-finish.test.ts` | the schema-validated stamp guard and its known-bad companion |
| `src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.test.ts` | rewind, tail-index, and marker-strip coverage |
| `__tests__/components/workspace/ChatPanel-workflow.test.tsx` | both sides of the bare-vs-stamped `finish` seam |
