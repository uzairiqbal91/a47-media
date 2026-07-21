# ENG-19 Vercel WorkflowAgent Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove that one A47 chat instruction can run as a durable Vercel workflow, reconnect its output stream, pause for a server-authorized human decision, and avoid replaying a completed paid-tool probe.

**Architecture:** Each user instruction creates one `agent_tasks` row and one Workflow run. Supabase remains authoritative for conversation history, task state, actor identity, and audit metadata; the workflow receives IDs only and recreates clients inside durable steps. The spike is mounted behind `ENABLE_AGENT_WORKFLOW_SPIKE=true` on separate API/UI paths, so the existing inline SSE chat remains unchanged.

**Tech Stack:** Next.js 16, TypeScript, Supabase, OpenRouter, AI SDK 7, `@ai-sdk/workflow`, Workflow SDK 4, Vitest.

## Global Constraints

- Node.js 22 or newer is required by AI SDK 7 and `@ai-sdk/workflow`.
- All model traffic stays behind an adapter exported from `src/lib/ai`; no workflow module calls OpenRouter directly.
- Every side-effecting tool re-runs `resolveWorkspaceActor()` using `agent_tasks.triggered_by`.
- The database ledger keyed by stable model `toolCallId` is the paid-tool replay authority.
- An approval identity is derived from the authenticated server session, never request JSON.
- Production `/api/agent/[workspaceId]/chat` and `ChatPanel` remain unchanged in this spike.

---

### Task 1: Install and configure the isolated workflow runtime

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `next.config.js`
- Modify: `tsconfig.json`

**Interfaces:**
- Produces: Workflow directive compilation and the AI SDK runtime used by later tasks.

- [x] Install exact compatible dependencies: `workflow@4.6.0`, `@ai-sdk/workflow@1.0.32`, `ai@7.0.32`, `@ai-sdk/react@4.0.35`, and `@ai-sdk/openai-compatible@3.0.13`.
- [x] Add `engines.node >=22`.
- [x] Wrap the existing CommonJS Next config with `withWorkflow(nextConfig)` without changing existing headers, redirects, or webpack behavior.
- [x] Add `{ "name": "workflow" }` to `compilerOptions.plugins`.
- [x] Run `npx tsc --noEmit` to expose package/API incompatibilities before feature code.

### Task 2: Define and test A47-owned boundaries

**Files:**
- Create: `src/lib/agent/durable/contracts.ts`
- Create: `src/lib/agent/durable/tool-call-ledger.ts`
- Create: `src/lib/agent/durable/__tests__/contracts.test.ts`
- Create: `src/lib/agent/durable/__tests__/tool-call-ledger.test.ts`

**Interfaces:**
- Produces: `parseDurableChatInput(value): DurableChatInput`.
- Produces: `executeClaimedToolCall<T>(input, deps): Promise<T>`.
- Produces: `ToolCallLedger` interface with `read`, `claim`, `complete`, and `fail` operations.

- [x] Write a failing test proving whitespace is trimmed, messages over 10,000 characters are rejected, and only IDs plus the trimmed instruction enter the workflow payload.
- [x] Run the contract test and confirm it fails because the module is absent.
- [x] Implement the minimal Zod contract and rerun it green.
- [x] Write failing ledger tests proving a completed call returns its stored result without invoking the effect, and an `in_flight` call fails closed instead of spending again.
- [x] Run the ledger tests and confirm the expected failures.
- [x] Implement the minimal claim/read/complete orchestration and rerun green.

### Task 3: Add the WorkflowAgent/OpenRouter spike

**Files:**
- Create: `src/lib/ai/openrouter-workflow-model.ts`
- Create: `src/lib/ai/__tests__/openrouter-workflow-model.test.ts`
- Create: `src/workflows/agent-turn-spike.ts`
- Create: `src/lib/agent/durable/postgres-tool-call-ledger.ts`

**Interfaces:**
- Consumes: `executeClaimedToolCall` and the existing `agent_runtime.agent_tool_calls` table.
- Produces: `createOpenRouterWorkflowModel(modelId)` from the central AI module.
- Produces: `runAgentTurnSpike(input): Promise<{ taskId: string }>` marked `"use workflow"`.

- [x] Write a failing adapter test proving OpenRouter headers are injected and an HTTP-200 `{ error }` response becomes a failed provider response.
- [x] Run the adapter test and verify it fails because the adapter is absent.
- [x] Implement the central OpenAI-compatible adapter with an injected fetch wrapper and rerun green.
- [x] Implement workflow steps that load the task/history/context, persist terminal state, and expose three probe tools: read-only inspection, ledger-backed fake paid action, and server-resumed approval.
- [x] Ensure step inputs contain IDs/plain data only; instantiate Supabase/Postgres clients inside steps.
- [x] Run focused tests and `npx tsc --noEmit`.

### Task 4: Start, authorize, reconnect, and approve runs

**Files:**
- Create: `src/app/api/agent/[workspaceId]/workflow-spike/route.ts`
- Create: `src/app/api/agent/[workspaceId]/workflow-spike/[runId]/stream/route.ts`
- Create: `src/app/api/agent/[workspaceId]/workflow-spike/approve/route.ts`
- Create: `src/app/api/agent/[workspaceId]/workflow-spike/route.test.ts`
- Create: `src/app/api/agent/[workspaceId]/workflow-spike/approve/route.test.ts`
- Create: `supabase/migrations/20260721_agent_tasks_workflow_run.sql`

**Interfaces:**
- Produces: authenticated POST returning `x-workflow-run-id` and the initial readable stream.
- Produces: authenticated GET resuming only a run mapped to the requested workspace.
- Produces: authenticated approval POST that checks configured approver membership and `approver !== triggered_by` before resuming the hook.

- [x] Write failing route tests for disabled flag, unauthenticated access, workspace mismatch, self-approval, and a successful server-derived approval.
- [x] Run and observe expected failures.
- [x] Add `agent_tasks.external_run_id text` plus a partial unique index.
- [x] Implement the POST route by reusing the live route's workspace authorization, ownership, concurrency, conversation, and task-attribution rules.
- [x] Implement the reconnect route; validate `startIndex`, authorize via the task/run mapping, and return `x-workflow-stream-tail-index`.
- [x] Implement approval authorization and resume using the server-derived user ID.
- [x] Rerun route tests and type-check.

### Task 5: Add an opt-in probe UI and record results

**Files:**
- Create: `src/app/w/[workspaceId]/workflow-spike/page.tsx`
- Create: `src/components/workspace/WorkflowAgentSpike.tsx`
- Create: `docs/spikes/2026-07-21-eng-19-vercel-workflowagent.md`

**Interfaces:**
- Consumes: `WorkflowChatTransport` and the three spike API endpoints.
- Produces: a developer-only page that can start and reconnect to a run without altering `ChatPanel`.

- [x] Render AI SDK message parts and persist the active run ID per workspace in `sessionStorage`.
- [x] Add approve/reject controls for the approval probe; send only task/tool identifiers and the decision.
- [ ] Verify refresh/reconnect locally, then document which checks require a deployed Vercel environment: redeploy continuation, forced process crash, and multi-user approval.
- [x] Run focused Vitest, full `npm run test:run`, `npx tsc --noEmit`, and `npm run build`.
- [x] Record pass/fail evidence and a go/no-go recommendation in the spike document.
