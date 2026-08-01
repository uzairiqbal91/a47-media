# ENG-188 — Mission Control agent chat revamp (architecture)

**Parent:** [ENG-188](https://linear.app/a47-media/issue/ENG-188/revamp-mission-control-agent-chat-for-maintainability-ai-sdk-streaming)  
**Status:** Docs refreshed for WorkflowAgent (ENG-188d). UI grouping not yet cherry-picked.  
**Supersedes:** PR [#471](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/471) server path (see below).

## Why this doc exists

ENG-188 Phase 1 was planned against a request-bound stack (`agent-loop.ts` + `stream-assistant-turn.ts` + bespoke `AgentSSEEvent` wire protocol). [ENG-19](https://linear.app/a47-media/issue/ENG-19/durable-agent-runtime-long-agent-turns) deleted that stack on 2026-07-23 and shipped **WorkflowAgent** as the only chat runtime. PR #471 (`cursor/eng-188-agent-chat-revamp-d87a`) targeted the deleted path and is **not mergeable as-is**.

This document is the keep-list and phased roadmap for ENG-188 against **production reality**.

## Production path (WorkflowAgent truth)

```text
Operator
  → ChatPanel (client state + consumeWorkflowStream)
  → createA47WorkflowChatTransport (A47 wrapper)
  → WorkflowChatTransport (@ai-sdk/workflow)
  → POST /api/agent/[workspaceId]/chat
       createAgentTurn → dispatchAgentTask → getRun().getReadable()
       createUIMessageStreamResponse + createModelCallToUIChunkTransform
  → WorkflowAgent turn (src/workflows/agent-turn.ts)
       createWorkflowToolAdapters
       → read/local tools in-process
       → external/async effects via effect executor
       → approval/input waits (hook tokens, server-only)
  → persist agent_messages / agent_task_events
  → reconnect: GET /api/agent/[workspaceId]/tasks/[taskId]/stream
```

**Shared runner:** Automations dispatch the same WorkflowAgent turn via `src/lib/automation/agent-runner.ts`. There is no second orchestration path and no `runAgentLoop`.

### Layer map

| Layer | Role | Path |
| --- | --- | --- |
| Chat UI | Message list, approvals, attachments, stream consumer | `src/components/workspace/ChatPanel.tsx`, `ChatMessage.tsx` |
| A47 transport | Task/conversation/tail persistence; reconnect URL | `src/lib/agent/client/a47-workflow-chat-transport.ts` |
| Chat route | Auth, turn creation, dispatch, UI message stream | `src/app/api/agent/[workspaceId]/chat/route.ts` |
| Stream reconnect | Tail-resume for disconnected browsers | `src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.ts` |
| Workflow turn | Model loop, tool routing, waits, persistence | `src/workflows/agent-turn.ts` |
| Tool adapters | Registry → WorkflowAgent tool surface | `src/workflows/agent-tool-adapters.ts` |
| Effect executor | Paid/side-effecting tools, ledger, policy re-check | `src/lib/agent/effects/executor.ts`, `handlers/default.ts` |
| Per-turn state | URL gate + research outcome across steps | `src/lib/agent/durable/turn-state-store.ts` |

### Wire protocol today

The client consumes **AI SDK `UIMessageChunk`** events (`text-start`, `text-delta`, `tool-input-*`, `tool-output-*`, `finish`, `error`), not the legacy `AgentSSEEvent` shape (`text_delta`, `tool_call_start`, `done`, …). `ChatPanel.consumeWorkflowStream` maps chunks into `ChatMessageData` rows for display; end-of-turn reconcile still merges DB-backed `agent_messages` via `reconcileMessages`.

## What PR #471 provides vs what is dead

PR #471 branch: `cursor/eng-188-agent-chat-revamp-d87a`.

| Area | PR #471 change | Status on `main` |
| --- | --- | --- |
| `stream-assistant-turn.ts` | AI SDK `streamText` inside request-bound loop | **Dead** — file and `agent-loop.ts` deleted by ENG-19 |
| `agent-loop.ts` edits | Slim loop delegating to stream module | **Dead** |
| Legacy `AgentSSEEvent` protocol | Unchanged wire format assumption | **Dead** — route emits UI message stream from Workflow |
| `chat-tool-group.ts` | Collapse consecutive tool bubbles into one accordion | **Still valuable** — cherry-pick onto WorkflowAgent client |
| `ChatMessage.tsx` `tool_group` | Accordion UI + `TOOL_LABELS` header | **Still valuable** |
| `ChatPanel.tsx` grouping | Synthetic `tool_group` during stream; `groupToolMessagesForDisplay` on history | **Still valuable** |
| `chat-tool-group.test.ts` | Display grouping tests | **Still valuable** |
| `stream-assistant-turn.test.ts` | Loop streaming tests | **Dead** — replace with workflow/stream transport tests if needed |

**Do not merge PR #471.** Close it as superseded on the server path. Open a child PR that cherry-picks only the UI grouping files from `cursor/eng-188-agent-chat-revamp-d87a` and adapts them to the current `UIMessageChunk` handlers in `ChatPanel`.

## Invariants (do not break)

These survive the ENG-19 cutover. Any ENG-188 client work must preserve them.

### Auth and actor

- `resolveWorkspaceActor()` + onboarding gate on the chat route (`requireOnboarded: true`).
- `agent_tasks.triggered_by` is the human actor; tool executors and effect commands reauthorize that actor on every side effect.
- Workspace authorization predicate: `created_by = actor OR is_staff(actor)`.

### Tool policy and compliance

- `agent_config.enabledTools` enforced when building the model tool list **and** again in the effect executor.
- `publish_content` remains gated and off by default.
- Source verification invariants (ENG-90 / ENG-170 / ENG-176): `TurnResearchState` and `TurnUrlState` persisted per turn via `turn-state-store.ts`; pasted URLs are sources; writer reads the same excerpt the publish gate judges.
- Approval-bound destructive/paid actions (`publish_content`, avatar delete, partial video accept) keep action-hash binding.

### Durable runtime

- One instruction → one `agent_tasks` row → one Workflow run; `external_run_id` is server-managed.
- Effect ledger idempotency: deterministic operation keys; submitted effects are observed, not resubmitted.
- Cancellation is two-phase; indeterminate effects escalate to Mission Control, never silently dropped.
- Automations use the same WorkflowAgent dispatch (`agent-runner.ts`), not a forked loop.

### Chat client behavior

- Stream reconnect via A47 task ID (`/tasks/[taskId]/stream`), not vendor run ID in browser storage.
- End-of-turn reconcile: `reconcileMessages` merges DB rows by id; preserve client-only `done-*` completion notes.
- `stripTrailingStatus` clears trailing `status-*` “Thinking…” when real text or tools start.
- Content-producing tools (`generate_full_pipeline`, `generate_video`, `generate_avatar`, `render_video`) still drive feed placeholder / `bumpFeedRefresh` on `finish`.
- Approvals and user-input waits render from safe server summaries only (no hook tokens in the client).

### Explicitly retired (do not restore)

- Request-bound `agent-loop.ts` / `stream-assistant-turn.ts`.
- `AgentSSEEvent` client parser as the primary protocol.
- Mid-stream prefill continuation (`prefixAtBoundary`, `spliceContinuation`) — transport breaks are handled by Workflow stream tail resume, not a second model call in the HTTP request.
- A runtime feature flag or second chat orchestrator.

## ENG-24 progress UX

| Goal | Current state | Next step |
| --- | --- | --- |
| Clear “Thinking…” at turn start | Partial — `stripTrailingStatus` on first text/tool chunk | Keep; ensure grouped-tool header replaces generic “Working…” |
| Stage label during tools | Not done — per-tool “Calling …” rows | Phase A: `TOOL_LABELS` on group header (from PR #471 UI) |
| Grouped multi-tool activity | Not done — one bubble per tool | Phase A: cherry-pick `tool_group` accordion |
| Mid-stream client retry button | Deferred | Optional after `useChat`; server reconnect covers transport loss today |
| Disconnect resume | Done — `A47WorkflowChatTransport` + active-task snapshot + stream tail | No change |

## Phased remaining work

Work in this order. Each phase is independently shippable.

### Phase A — Tool grouping (UI only)

Cherry-pick from `cursor/eng-188-agent-chat-revamp-d87a`:

- `src/components/workspace/chat-tool-group.ts`
- `ChatMessage.tsx` `tool_group` rendering
- `ChatPanel.tsx` integration in `consumeWorkflowStream` + history load
- `__tests__/components/workspace/chat-tool-group.test.ts`

Adapt handlers to emit/update `tool_group` from `tool-input-*` / `tool-output-*` chunks instead of legacy SSE events. Persistence stays per-tool `agent_messages` rows; grouping is display-only.

### Phase B — Progress polish

- Header / group badge shows active `TOOL_LABELS` phrase for the running step.
- Confirm feed placeholder + completion note behavior unchanged under grouped display.
- Optional: surface `currentStage` from `ActiveAgentTaskSnapshot` in the chat chrome during long async effects.

### Phase C — Client `useChat`

- Replace bespoke `consumeWorkflowStream` with AI SDK `useChat` wired to `createA47WorkflowChatTransport`.
- Keep A47 session keys (task id, conversation id, tail index) and reconnect behavior in the transport wrapper.
- Map approval/input wait UI to task snapshot polling (unchanged server contracts).
- Delete redundant stream-scope / manual chunk switch once parity tests pass (`ChatPanel-reconcile`, attachment, feed-scoping tests).

## Files

| Purpose | Path |
| --- | --- |
| Chat UI | `src/components/workspace/ChatPanel.tsx` |
| Message rendering | `src/components/workspace/ChatMessage.tsx` |
| A47 transport | `src/lib/agent/client/a47-workflow-chat-transport.ts` |
| Chat route | `src/app/api/agent/[workspaceId]/chat/route.ts` |
| Workflow turn | `src/workflows/agent-turn.ts` |
| Tool adapters | `src/workflows/agent-tool-adapters.ts` |
| Turn state | `src/lib/agent/durable/turn-state-store.ts` |
| Automation dispatch | `src/lib/automation/agent-runner.ts` |
| Runtime runbook | `docs/runbooks/agent-workflow-runtime.md` |
| Architecture overview | `docs/AGENT-ARCHITECTURE.md` |
| Grouping source (cherry-pick) | branch `cursor/eng-188-agent-chat-revamp-d87a` |

## Related issues

- **ENG-188** — parent revamp (this doc satisfies the architecture / keep-list checkbox).
- **ENG-188d / ENG-211** — this documentation refresh.
- **ENG-19** — durable WorkflowAgent runtime (supersedes PR #471 server work).
- **ENG-24** — progress UX goals (grouping + labels).
