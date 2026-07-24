# Agent Architecture — Loop, Tools, Memory & Streaming

**Last Updated: March 18, 2026**

## Overview

Each client workspace has an AI agent that operators interact with via natural language chat. The agent executes multi-step content pipelines (search → angle → storyboard → content) autonomously, streaming progress via SSE.

## Architecture

```
Operator sends message
    ↓
POST /api/agent/[workspaceId]/chat (SSE, maxDuration=300)
    ↓
Create agent_task (status: processing)
    ↓
CAS claim: processing → executing (TRIAGE #298)
    ↓
Build system prompt (workspace context)
    ↓
Agent Loop (max 15 iterations):
    ├── Call OpenRouter (Claude Sonnet 4.5) with tools
    ├── If text response → stream via SSE, persist to agent_messages
    ├── If tool_call → execute tool, stream result, add to messages
    ├── If complete_task called → mark task completed, stop
    ├── If no tool_calls → set task to "paused" (multi-turn)
    └── Check cancellation (AbortSignal + DB status check)
    ↓
SSE: done event
```

## Agent Tools

| Tool | Description | Maps To |
|------|-------------|---------|
| `search_articles` | Find trending articles for client | `news` table query with LIKE + recency filter |
| `generate_full_pipeline` | Full content pipeline (angle → storyboard → content) | `prepareRun()` + `routeByFormat()` from orchestrator.ts |
| `get_workspace_status` | Production status for this workspace | `workspace_content_stats` + recent content query |
| `complete_task` | Signal task completion | Sets task status to `completed` |

Tool definitions use OpenAI-compatible function schemas for OpenRouter. LLM arguments are validated server-side (enum checks, LIKE metachar escaping).

## SSE Event Protocol

```typescript
type AgentSSEEvent =
  | { type: 'text_delta'; content: string }
  | { type: 'tool_call_start'; toolName: string; toolCallId: string }
  | { type: 'tool_call_result'; toolCallId: string; result: unknown; success: boolean }
  | { type: 'status'; message: string }
  | { type: 'error'; message: string; recoverable: boolean }
  | { type: 'done'; messageId: string }
```

First `status` event contains `{ conversationId, taskId }` as JSON for client to track.

## Task Status Flow

```
pending → processing → executing → completed
                                  → failed
                                  → cancelled
         processing → paused (multi-turn: agent returns text without complete_task)
```

- **CAS guard** (TRIAGE #298): `processing → executing` transition prevents double-execution
- **Pause/resume** (TRIAGE #290): paused tasks resume when next user message creates new task on same `conversation_id`
- **Two-phase cancellation**: client AbortController + DB status check per iteration

## System Prompt Construction

Built by `workspace-context.ts`:

1. **Identity** — agent role, capabilities, safety rules
2. **House Lens** — brand voice from lens markdown (via `lensDataToMarkdown`)
3. **Brand Kit** — primary/secondary colors
4. **Brand Documents** — RAG retrieval via `fetchBrandContext()` (max 2000 chars)
5. **Recent Content History** — last 10 items with status counts
6. **Custom Instructions** — operator-editable (max 2000 chars, delimited with `<operator_instructions>` tags per TRIAGE #292)

## Conversation Windowing

- **History loading**: Most recent 20 messages (fetched DESC, reversed)
- **In-loop cap**: 40 messages max — trims to system prompt + tail when exceeded
- **Token cost estimate**: ~$0.25-0.70 per task (5-15 iterations average)

## Security

- **Workspace ID from URL** — never from LLM tool call output
- **Per-tool authorization re-verification** — `resolveWorkspaceActor()` (`created_by = actor OR is_staff(actor)`) runs at the start of *every* `executeAgentTool()` call, not once per turn: authorizing at claim time would widen the revocation window from one tool call to the whole turn plus queue latency
- **The actor is the human who sent the message** (`agent_tasks.triggered_by`) — never the workspace creator, never an anonymous service identity
- **Tool policy** — `agent_config.enabledTools` gates which tools exist for a workspace, and `publish_content` is **off by default** (`src/lib/agent/tool-policy.ts`). Enforced twice: the definitions sent to the model are filtered, *and* the executor re-checks, because a model can call a tool it was never offered
- **Rate limiting** — max 3 concurrent tasks per workspace, 10K char message limit
- **Error sanitization** — OpenRouter errors replaced with generic message; non-OpenRouter errors truncated to 200 chars

## Database Tables

### `agent_conversations`
| Column | Type |
|--------|------|
| `id` | uuid PK |
| `workspace_id` | uuid FK → client_workspaces |
| `created_at` | timestamptz |

### `agent_messages`
| Column | Type |
|--------|------|
| `id` | uuid PK |
| `conversation_id` | uuid FK → agent_conversations (CASCADE) |
| `workspace_id` | uuid FK → client_workspaces |
| `role` | text (user, agent, system) |
| `message_type` | text (text, status, content_preview, structured_choice, error, tool_call) |
| `content` | text |
| `metadata` | jsonb (taskId, toolName, toolCallId, args, iteration) |

Broadcast trigger on INSERT for Realtime notifications.

### `agent_tasks`
| Column | Type |
|--------|------|
| `id` | uuid PK |
| `workspace_id` | uuid FK → client_workspaces |
| `triggered_by` | uuid FK → auth.users |
| `trigger_type` | text (chat, automation, cron) |
| `conversation_id` | uuid FK → agent_conversations |
| `status` | text — this codebase writes `pending, processing, executing, paused, completed, failed, cancelled` |
| `task_type` | text |
| `input` | jsonb |
| `output` | jsonb |
| `error` | text |
| `steps` | jsonb array |

Partial indexes on `(workspace_id, status)` and `(status, created_at)` for drain queries.

> **`agent_tasks_status_check` is a superset, not this list.** The live DB constraint additionally
> tolerates the durable-runtime lifecycle present in prod rows (`queued, dispatching, cancelling,
> in_flight, done, incomplete, running, waiting, needs_reconciliation`). The constraint is deliberately
> a UNION of both vocabularies so neither this codebase nor the (separately-owned) durable runtime
> 23514s — see `supabase/migrations/20260723_fix_agent_tasks_status_check.sql`. Application code in this
> repo still only reads/writes the seven values above.

## File Locations

| Purpose | Path |
|---------|------|
| Core agent loop | `src/lib/agent/agent-loop.ts` |
| Tool definitions + executors | `src/lib/agent/agent-tools.ts` |
| System prompt builder | `src/lib/agent/workspace-context.ts` |
| Confidence scorer | `src/lib/agent/confidence-scorer.ts` |
| Chat SSE endpoint | `src/app/api/agent/[workspaceId]/chat/route.ts` |
| Pipeline orchestrator | `src/lib/automation/orchestrator.ts` |
| Chat UI | `src/components/workspace/ChatPanel.tsx` |
| Chat messages | `src/components/workspace/ChatMessage.tsx` |
| Chat persistence wrapper | `src/components/workspace/ChatPanelWrapper.tsx` |
