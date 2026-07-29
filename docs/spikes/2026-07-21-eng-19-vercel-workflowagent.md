# ENG-19 — Vercel WorkflowAgent spike

**Date:** 2026-07-21  
**Status:** Implemented behind a disabled-by-default flag; deployed durability tests still pending  
**Recommendation:** GO for a controlled Vercel preview spike; NO-GO for replacing production chat yet

## What this proves in code

One human instruction now maps to one `agent_tasks` row and one Workflow DevKit run. The workflow:

1. receives only workspace, actor, conversation, task IDs, plus the trimmed instruction;
2. re-loads the task and re-authorizes `agent_tasks.triggered_by` inside durable steps;
3. rebuilds the existing A47 brand/workspace system prompt and reads the last 20 chat messages;
4. streams model-call chunks through a reconnectable AI SDK transport;
5. exposes three deliberately limited tools:
   - `inspect_workspace` — read-only Supabase probe;
   - `fake_paid_action` — claim-before-effect Postgres ledger probe with no provider call or charge;
   - `request_publish_approval` — a Workflow hook that pauses without consuming compute;
6. persists user/assistant messages and terminal task state back to Supabase.

The existing production route at `/api/agent/[workspaceId]/chat` and `ChatPanel` are unchanged.

## Entry points

- Developer page: `/w/{workspaceId}/workflow-spike`
- Start: `POST /api/agent/{workspaceId}/workflow-spike`
- Reconnect: `GET /api/agent/{workspaceId}/workflow-spike/{runId}/stream?startIndex=…`
- Approval: `POST /api/agent/{workspaceId}/workflow-spike/approve`

Every surface returns 404 unless `ENABLE_AGENT_WORKFLOW_SPIKE=true` is set server-side. The page is intentionally absent from workspace navigation.

## Security and durability boundaries

- Supabase remains authoritative for task state, conversation history, actor attribution, and workspace access.
- The workflow never trusts an actor, task, or approval identity supplied by the browser.
- Every effectful probe re-runs `resolveWorkspaceActor(..., { requireOnboarded: true })` using the task's human actor.
- Stream reconnection first resolves the opaque run ID through a server-managed `agent_tasks.external_run_id` in the requested workspace.
- `external_run_id` is protected against authenticated inserts, edits, and clears by a database trigger.
- Approval requires active workspace access, active `compliance_workspace_approvers` membership, and `approver !== triggered_by`. Those checks run before hook resumption and again after wake-up.
- The paid-action probe uses `agent_runtime.agent_tool_calls.tool_call_id` as its stable key. `done` returns the stored result; `in_flight` and `failed` stop for reconciliation instead of repeating the effect.
- Workflow message inserts carry stable task/output metadata, backed by partial unique indexes to close retry races.

## Required preview environment

1. Node.js 22 or newer.
2. Apply `20260715_agent_runtime_schema.sql` and `20260721_agent_tasks_workflow_run.sql`.
3. Configure the normal Supabase and OpenRouter secrets.
4. Configure Workflow DevKit for the Vercel preview deployment.
5. Set `AGENT_RUNTIME_DB_URL` to the least-privilege `agent_runtime_role` DSN.
6. Set `ENABLE_AGENT_WORKFLOW_SPIKE=true` only on that preview.

Do not point the spike's paid probe at a broad `postgres`/service database URL.

## Verification completed locally

- Focused spike tests: **24 passing** across contract, request parsing, approval, ledger, Postgres adapter, message mapping, OpenRouter adapter, start route, reconnect route, and approval route.
- Full Vitest suite: **2,207 passing**, 7 files skipped, 186 todos.
- TypeScript: the spike adds no type errors. Repository-wide `tsc --noEmit` still reports five pre-existing test-mock errors in `research-topic.test.ts` and `access-token.test.ts`.
- Workflow compiler: **passed** — 1 workflow and 15 steps built.
- Next production compilation: **passed**.
- Full Next build page-data collection: blocked because this checkout has no `NEXT_PUBLIC_SUPABASE_URL`; it failed on the existing `/api/ai-videos` surface after compilation.

## Deployed tests still required

Use two real staff accounts, where the second is an active configured approver:

1. **Refresh/reconnect:** start `inspect_workspace`, refresh while streaming, and verify the response continues without a second task or duplicated message.
2. **Process interruption:** terminate/redeploy while a run is between model steps, then verify it resumes from the checkpoint.
3. **Paid-call replay:** invoke `fake_paid_action`, force a retry after completion, and verify one ledger row, one receipt, and no second effect entry.
4. **Human wait:** request approval, leave it waiting through a deployment, reconnect from account two using the shared run ID, and approve.
5. **Separation of duties:** verify the task author receives 403 even if they are also configured as an approver.
6. **Revocation:** revoke account two while the hook waits; its resume must fail either before wake-up or in the post-resume step.
7. **Tenant isolation:** attempt to reconnect the run through another workspace ID and verify 404 without opening the Workflow stream.

## Known gaps before production adoption

### 1. Secret co-location is the main architecture blocker

The spike's Vercel step needs the Supabase service-role client for public application tables and `AGENT_RUNTIME_DB_URL` for the private ledger schema. That places two powerful but differently scoped credentials in one deployment, conflicting with the runtime plan's secret-separation rule.

Before real paid/destructive tools are enabled, move the ledger claim and provider effect behind a separately deployed executor. The workflow should send a signed, short-lived command containing task/tool IDs; the executor alone should hold the raw agent-runtime DSN and provider credentials. A service-role-only Postgres RPC is a smaller alternative, but it gives the already-powerful service identity another capability and is therefore weaker isolation.

### 2. Start-to-bind is not atomic

Workflow `start()` returns the run ID before Supabase can store it on `agent_tasks`. A failure in that narrow window can leave a running workflow without a reconnect mapping. Production needs a reconciler keyed by task ID/run metadata, or an upstream API that supports caller-chosen run IDs/transactional registration.

### 3. This is intentionally not tool parity

The spike does not expose content generation, publishing, credits, video providers, or the current agent's complete-task tool. Migrating those requires one-at-a-time durability classification, idempotency design, and audit verification. Publishing stays off until the mandatory human interrupt is proven with real users.

### 4. Operational validation is incomplete

Local compilation proves directive extraction and route integration, not survival across Vercel worker death or deployment. The preview tests above are the acceptance gate.

## Decision gate

Adopt WorkflowAgent for the production runtime only if the deployed spike passes all seven tests and the paid-tool executor is separated from the Vercel app's service-role environment. If either condition fails, keep Supabase as the task queue and implement a dedicated worker around the existing agent loop instead of moving the loop into request-bound Vercel execution.
