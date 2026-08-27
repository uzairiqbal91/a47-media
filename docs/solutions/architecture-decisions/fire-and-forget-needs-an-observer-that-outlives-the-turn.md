---
title: "Fire-and-forget needs an observer that outlives the turn"
date: "2026-08-27"
category: "architecture-decisions"
module: "src/workflows/agent-turn.ts, src/lib/automation/pipeline.ts, src/lib/content/hero-image.ts"
problem_type: "architecture_pattern"
component: "agent_tooling"
severity: "medium"
supersedes: "workspace-chat-persistence-sse-ordering.md"
root_cause: "async_timing"
applies_when:
  - "you are about to write `sideJob().catch(() => {})` with no `await` on it"
  - "a best-effort extra (title, analytics, enrichment, notification) hangs off the end of a request or a durable turn"
  - "the only thing that would have carried the side job's result to anyone is a stream that is about to close"
  - "you are moving work from a request-bound route into a durable workflow, or back out of one"
  - "a test asserts the side job was CALLED and you are treating that as proof it landed"
related_components:
  - "background_job"
  - "database"
  - "src/lib/agent/durable/ui-stream-finish.ts"
  - "src/app/api/agent/[workspaceId]/conversations/route.ts"
tags: [fire-and-forget, best-effort, agent-turn, workflow-devkit, side-effects, conversation-title, sse-history, eng-19]
---

# Fire-and-forget needs an observer that outlives the turn

## Context

This replaces `workspace-chat-persistence-sse-ordering.md` (2026-03-18). That doc described a real
bug — an auto-generated conversation title emitted as an SSE `conversation_title` event *after* the
`done` event, on a stream `done` had already closed — and drew a correct rule from it. Its machinery
no longer exists.

PR #439 (ENG-19, `codex/eng-19-workflowagent-production`) replaced the hand-rolled SSE transport
with the Vercel Workflow DevKit durable turn plus an AI SDK UI message stream. Verified at `main`
today:

- **`text/event-stream`: zero occurrences in `src/`.** Before #439 it lived in
  `src/app/api/agent/[workspaceId]/chat/route.ts`; that route now dispatches a workflow run and
  returns `createUIMessageStreamResponse` over `getRun(...).getReadable(...)`
  (`src/app/api/agent/[workspaceId]/chat/route.ts:157-165`).
- **`conversation_title` as an event name: zero occurrences.**
- **`writer.write({ type: 'done' … })`: zero occurrences.**
- **`runAgentLoop` has no definition.** It was `src/lib/agent/agent-loop.ts:492` before #439; the
  file is deleted. Seven mentions survive in `src/`, every one a docblock reference to the historical
  function — `src/app/api/cron/reap-stranded-tasks/route.ts` (lines 5 and 26),
  `src/lib/agent/agent-tools.ts` (lines 131, 139, 194, 355), `src/lib/ai/recency-window.ts:5`.

**Those dead names are cited on purpose.** A claims-validator flagging `runAgentLoop`,
`conversation_title` or `text/event-stream` against this doc is reading history, not drift — the
lesson is unfindable without them.

What survived the transport swap is the **side job** and the **rule**, which is why this is a
replacement and not a deletion.

## Guidance

**Before writing `sideJob().catch(() => {})` with no `await`, name the thing that will observe the
result once you look away.** If you can name it, fire-and-forget is a legitimate design. If you
cannot, the unawaited promise is the result's only carrier, and the surface that would have
delivered it — a closing stream, a returning handler, a serverless invocation about to be frozen —
is racing it. The 2026-03 bug was the degenerate case: the delivery channel *was* the thing that
closed.

Two shapes, and the question that picks between them:

| | Awaited side job | Fire-and-forget side job |
|---|---|---|
| Delivery channel | a durable write the caller performs before it returns | a durable write some *later* reader will find |
| Requires | that the turn can afford the latency | a recovery path: a poll, a cron, a reaper, a refresh |
| Fails as | a slower turn | a row stuck in a non-terminal state, forever |
| Wrong when | a user is blocked on a response you already have | nothing in the system will ever look again |

**"Best-effort" describes the failure handling, not the scheduling.** `.catch(() => null)` says *a
failure must not kill the turn*. It says nothing about *whether the work gets a chance to run*.
Those are separate decisions and the old doc's Prevention rule 3 got this right; keep them separate.

## Why This Matters

**The rule outlived the transport it was learned on.** In 2026-03 the constraint was "`done` closes
the ReadableStream". Today it is "the durable turn's generator returns". Neither is a fact about
SSE; both are the same fact about lifecycles.

**The title write has no second chance.** `src/workflows/agent-turn.ts:464` is the *only*
`.update({ title })` anywhere in `src/`. There is no backfill and no reaper for a missing
conversation title — `src/app/api/cron/reap-stranded-tasks/route.ts` sweeps stranded tasks, runs and
charges, and never touches `agent_conversations`. If the awaited call at
`src/workflows/agent-turn.ts:1226-1230` did not run, that conversation never gets a title.

**The fire-and-forget counter-example has since been withdrawn — for exactly this reason.**
`docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md` chose
fire-and-forget deliberately, and made it safe with a client polling hook. Both halves are now gone:
`generateHeroImageBackground` still exists at `src/lib/content/hero-image.ts:193` (its docblock still
says "Fire-and-forget") but has **zero callers** — the spawn site
`src/app/api/runs/[id]/content/route.ts` no longer exists, and no component in `src/components/`
reads `hero_image` at all. The surviving hero path is the *awaited* one that doc's own §5 described:
`src/lib/automation/pipeline.ts:2619` guards it, `:2676` awaits `renderHeroImageBytes`, and `:2722`
catches into a `hero_image: { status: 'failed' }` write rather than throwing. Once the work moved
out of a request-bound route with a timeout, awaiting became correct again. **The observer was the
justification; when the observer went, the pattern went with it.**

**Same failure class, one transport later.** ENG-424 (PR #698) was also a closing signal being wrong:
the stream's `finish` chunk carried no `finishReason`, so a completed turn read as a cut-off one.
See the related doc below for how this stream terminates today; do not re-derive it here.

## When to Apply

Apply the rule at any seam where work is scheduled but not waited on. The tell is a `.catch()` with
no `await` in front of it.

**A test that asserts the call happened does not protect this.**
`src/workflows/__tests__/agent-turn.test.ts:328-339` asserts
`expect(deps.generateConversationTitle).toHaveBeenCalledWith(...)`. There is no
`invocationCallOrder` or ordering assertion anywhere in that file, and `toHaveBeenCalledWith` is
satisfied by a call that was never awaited. Delete the `await` at
`src/workflows/agent-turn.ts:1226` and that suite stays green while every title write becomes a
race against `markTaskTerminal` (`:1245`). If the ordering is load-bearing, assert the **ordering**.

Do **not** apply the rule by blanket-awaiting everything. Awaiting a 30–60s enrichment inside a
request the user is blocked on is the mistake the hero-image doc was written to avoid. The question
is only ever *who observes this if I don't*.

## Examples

**Awaited, because nothing else will look.** The turn's conversation title, at
`src/workflows/agent-turn.ts:1225-1230`:

```ts
    if (loaded.task.conversationId) {
      await runtime.generateConversationTitle(
        loaded.task.conversationId,
        loaded.userInstruction,
      ).catch(() => null)
    }
```

Three properties, all deliberate:

1. **`await`** — it lands before `markTaskTerminal` (`:1245`) and before the generator returns
   (`:1257`). This is the 2026-03 rule, restated for a durable turn.
2. **`.catch(() => null)`** — still best-effort. A title failure never fails a turn that already
   wrote its article.
3. **Behind a `'use step'` boundary.** `generateConversationTitleFromDatabase`
   (`src/workflows/agent-turn.ts:441-467`) opens with `'use step'` — one of 22 in that file — so the
   platform records and can replay it. That durability is available *because* the orchestrator
   awaits it; an unawaited promise crosses no step boundary and the engine never knows it existed.
   The same shape guards the very next side job, `enqueuePreferenceNap` (`:1237-1244`).

**The delivery channel that replaced the SSE event.** The title is now read out of the database on a
separate request — `src/app/api/agent/[workspaceId]/conversations/route.ts:44-46` selects
`id, title, …` — and the old doc's fallback survived the rewrite verbatim: untitled conversations get
a first-user-message preview (`:58-80`), resolved at `:109` as
`conv.title || fallbackMap.get(conv.id) || 'New conversation'`. So a lost title now degrades to a
worse label rather than to nothing. That is a softened blast radius, **not** a recovery path: nothing
retries the generation.

## Related

- `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md` — the deliberate
  opposite choice, and the source of the polling-recovery half of the rule. Read it for *when
  fire-and-forget is right*; note that its live spawn site has since been removed.
- `docs/solutions/integration-issues/a-resumed-ui-stream-repaints-a-healthy-agent-run-as-failed.md` —
  how the agent chat stream terminates **today** (`finishReason` stamped by
  `src/lib/agent/durable/ui-stream-finish.ts`). PRs #697 / #698.
- `docs/runbooks/agent-workflow-runtime.md` — the durable turn's step, effect and retry semantics.
