# ENG-19 — Production WorkflowAgent Runtime Design

**Date:** 2026-07-22

**Status:** Approved design

**Decision:** Replace the request-bound agent loop globally with Vercel WorkflowAgent

**Issue:** ENG-19 — Durable agent runtime / long agent turns

## 1. Executive summary

A47 will replace its request-bound chat agent with a durable, step-based runtime built on Vercel Workflow DevKit and `WorkflowAgent`. Each human instruction starts one durable workflow run. The workflow can survive browser disconnects, Vercel function restarts, long provider jobs, approval waits, and deployment changes without tying execution to one HTTP request.

Supabase remains the permanent product system of record for conversations, messages, tasks, approvals, external effects, costs, and audit milestones. Vercel Workflow owns execution checkpoints, recent engineering traces, resumable streams, waits, and replay. The browser addresses an A47 task ID rather than a Vercel run ID, so the product contract is independent of the workflow vendor.

The Next.js application remains the control plane. A second, narrowly scoped Vercel deployment becomes the effect executor and is the only service that holds paid-provider credentials and direct access to the private external-effect ledger. The control plane invokes it with Vercel OIDC and typed commands. This provides one maintainable agent codebase and one primary engineering trace while preventing deterministic workflow replay from duplicating paid, destructive, or externally visible actions.

This is a global replacement, not a canary. There will be no dual runtime, feature flag, or per-workspace selector. The existing inline `runAgentLoop`, custom SSE implementation, and spike-only routes are removed at cutover. Real social publishing is included, with mandatory action-bound human approval before any post reaches a connected account.

## 2. Context and problem

### 2.1 Current implementation

The production chat route at `src/app/api/agent/[workspaceId]/chat/route.ts` starts `runAgentLoop` inside the incoming HTTP request. The loop in `src/lib/agent/agent-loop.ts` calls the model, parses tool calls, invokes tools, and streams custom SSE events until it reaches a final answer or the 15-iteration limit. The route has `maxDuration = 300`, and its abort signal follows the browser connection.

The implementation already contains valuable boundaries that will be retained:

- `resolveWorkspaceActor` applies the shared workspace access rule.
- `tool-definitions.ts` is the canonical model-facing tool inventory.
- `tool-policy.ts` filters tools by workspace configuration and rechecks calls at execution.
- `workspace-context.ts` builds the workspace-specific agent context.
- `executeAgentTool` reauthorizes individual calls.
- Existing media tables, workers, drainers, and compare-and-set transitions remain the canonical execution machinery for their domains.

The WorkflowAgent spike proves that the selected SDK versions fit the repository and can expose durable tools, approval hooks, and resumable streams. It is not production-complete: it has only three tools, persists the assistant message only at the end, relies on `sessionStorage`, and starts a workflow before securely binding its run ID to the task.

### 2.2 Gaps in the current runtime

1. **The HTTP request is the process boundary.** A browser close, network interruption, function timeout, deployment, or process restart aborts work and can leave domain operations running without a coherent agent state.
2. **A five-minute ceiling is incompatible with the work.** Video, avatar, rendering, research, review, publishing, and human approval regularly exceed an individual request.
3. **Progress is not durably checkpointed after each completed step.** A turn can lose intermediate assistant and tool state even though external work or charges have already occurred.
4. **Retries are unsafe for effects.** Current generation tools allocate new IDs during execution, so replay can create duplicate jobs and duplicate spend. Stable model tool-call IDs are not carried through a durable effect ledger.
5. **External submission is not distinguished from external completion.** A timeout after provider acceptance is ambiguous; blindly retrying can duplicate an operation.
6. **Cancellation is only request abortion.** It does not coordinate workflow state, provider cancellation, outstanding charges, or late callbacks.
7. **Publishing is not production-grade.** The agent's `publish_content` tool writes an obsolete pending state, omits required attribution, and does not use the maintained social-posting path.
8. **Approval is not a durable action contract.** Approval must survive disconnects and bind to the exact action, destination, content version, and cost being authorized.
9. **The current agent tables are writable by authenticated clients.** Broad grants and generic owner policies allow mutation of security-sensitive task state. A durable runtime would amplify that exposure.
10. **Observability is fragmented.** Custom stream events, application logs, database rows, worker status, and provider callbacks lack one correlation model.

## 3. Goals and non-goals

### 3.1 Goals

- Allow a turn to run or wait for minutes, hours, or days without depending on a browser or one serverless invocation.
- Resume the same task from another tab or device with persisted messages and stream cursor recovery.
- Guarantee that model, workflow, transport, and provider retries do not knowingly duplicate paid or externally visible effects.
- Support durable human approval and real publishing.
- Preserve the existing workspace authorization, human attribution, tool policy, media workers, and domain state machines.
- Provide one primary engineering trace and a permanent, queryable product/audit record.
- Enforce workspace concurrency, spend, loop, approval, and cancellation limits independently of the client.
- Make global cutover and emergency code rollback operationally explicit.

### 3.2 Non-goals

- A forever-running workflow for an entire conversation.
- Replacing Supabase, OpenRouter, existing media workers, or provider-specific domain tables.
- Reimplementing provider jobs inside WorkflowAgent steps.
- Building a general-purpose distributed transaction system.
- Migrating workflows already in flight when a new deployment is released.
- Keeping the legacy and WorkflowAgent runtimes selectable in production.
- Adding Google ADK, Trigger.dev, LangGraph, or another second orchestration layer.
- Using the WorkflowAgent spike as a separate production gate; normal automated verification and deployment smoke checks still apply.

## 4. Locked decisions

| Area | Decision |
|---|---|
| Orchestrator | Vercel Workflow DevKit with `WorkflowAgent` |
| Unit of durability | One workflow run per human instruction |
| Product system of record | Supabase |
| Execution checkpoints and recent trace | Vercel Workflow |
| Product identity | A47 `taskId`; Vercel run ID is an internal binding |
| Deployments | Main Next.js control plane plus isolated effect executor |
| Executor authentication | Vercel OIDC plus typed, versioned commands |
| External-effect idempotency | Private Supabase ledger unique by task/tool call, with an immutable canonical-arguments hash |
| Conversation concurrency | One nonterminal task per conversation |
| Workspace concurrency | Existing maximum of three active-compute tasks, enforced atomically |
| Publishing | Real provider publishing through shared social commands |
| Human approval | Required for publishing, deletion/cancellation of external assets, and accepting partial output |
| Ordinary generation | Automatic within workspace policy, credits, and spend limits |
| Cutover | Global replacement with a short maintenance window |
| Runtime rollback | Code revert/redeploy, not a persistent dual-runtime flag |

## 5. System architecture

```mermaid
flowchart LR
    UI["A47 chat UI"] --> CP["Next.js control plane"]
    CP --> DB[("Supabase product state")]
    CP --> WF["Vercel WorkflowAgent"]
    UI --> CP
    WF --> DB
    WF -->|"OIDC + typed effect command"| EX["Isolated effect executor"]
    EX --> LEDGER[("Private effect ledger")]
    EX --> PROVIDERS["AI, media, and social providers"]
    EX --> DOMAIN[("Canonical domain rows and workers")]
    PROVIDERS --> CALLBACKS["Webhooks / polling"]
    CALLBACKS --> DOMAIN
    CALLBACKS --> LEDGER
    DB --> MC["Mission Control"]
    WF --> TRACE["Vercel Workflow trace"]
```

### 5.1 Next.js control plane

The existing A47 Vercel project owns:

- browser authentication and workspace authorization;
- chat, conversation, task, approval-decision, stream, and cancellation APIs;
- WorkflowAgent definition, prompts, model calls, durable control flow, waits, and hooks;
- the existing centralized OpenRouter model configuration/adapter; the runtime does not introduce direct model-provider SDK calls;
- Supabase product state and server-side writes;
- the canonical tool registry and policy metadata;
- the Workflow dashboard and deep links from operational UI;
- the reconciliation scheduler and Mission Control action queue.

Workflow input is only `{ taskId }`. The workflow loads the actor, workspace, conversation, instruction, policy, and current state from Supabase. It never trusts an actor, workspace, enabled-tool list, approval result, or cost supplied in the start request.

The control-plane project may retain its existing Supabase service-role access because it already owns privileged application routes. It must not hold paid-provider credentials or the private ledger connection used to claim external effects.

### 5.2 Effect executor

The effect executor is a second Vercel deployment built from the same monorepo. It owns:

- paid AI, media, rendering, and social provider secrets;
- direct access to the private effect ledger;
- typed command handlers for externally visible, destructive, or billable tools;
- provider submission, immediate external-ID recording, polling registration, cancellation, settlement, and sanitized results.

Every invocation must:

1. validate Vercel OIDC audience and issuer;
2. validate the versioned command schema;
3. load the task and derive actor/workspace/tool identity server-side;
4. rerun `resolveWorkspaceActor` for `agent_tasks.triggered_by` with `requireOnboarded: true`;
5. recheck the tool allowlist, task cancellation state, approval requirement, cost, and workspace limits;
6. claim or observe the idempotency ledger row before contacting a provider;
7. execute as the human who sent the message, never as the workspace creator or an anonymous service identity;
8. return only a bounded, redacted result.

This deployment is an effect boundary, not a second agent service. It does not own prompts, model loops, conversations, or user-facing streams.

### 5.3 Supabase

Supabase permanently stores:

- conversations and all user/assistant/tool messages;
- task lifecycle and workflow bindings;
- durable approval requests and decisions;
- business-level task events;
- external-effect identity, status, external IDs, costs, and reconciliation state;
- canonical content, media, compliance, and social-post rows.

Vercel Workflow execution data is valuable operational evidence but not the permanent audit record. Completed-run retention varies by Vercel plan, so anything needed for product recovery, billing, compliance, or customer support must be in Supabase.

## 6. Product APIs and browser contract

### 6.1 Endpoints

| Endpoint | Purpose |
|---|---|
| `POST /api/agent/{workspaceId}/chat` | Atomically create or return an idempotent task, persist the user message, and dispatch the workflow |
| `GET /api/agent/{workspaceId}/tasks/{taskId}/stream?startIndex={n}` | Authorize and proxy the resumable WorkflowAgent stream for the task |
| `GET /api/agent/{workspaceId}/conversations/{conversationId}/active-task` | Return the current nonterminal task, stage, wait reason, approvals, and stream cursor data |
| `POST /api/agent/{workspaceId}/tasks/{taskId}/input` | Persist an idempotent reply to a task waiting for user input and resume its private hook |
| `POST /api/agent/{workspaceId}/tasks/{taskId}/cancel` | Begin the cancellation saga |
| `POST /api/agent/{workspaceId}/approvals/{approvalId}/decision` | Commit an approve/reject decision and wake the workflow |

The browser receives and stores an A47 `taskId`, never a raw hook token. The server resolves the task's `external_run_id`, verifies access, and proxies the vendor stream. Vendor IDs may be returned in staff-only diagnostics but are not part of the public client contract.

### 6.2 Idempotent turn creation

The chat request includes a client-generated `clientRequestId`. One database transaction or security-definer RPC must:

1. derive the authenticated user;
2. call the shared workspace resolver and onboarding gate;
3. reject messages longer than 10,000 characters;
4. return the existing task for the same workspace, conversation, actor, and `clientRequestId`;
5. reject a second nonterminal task for the same conversation;
6. atomically enforce the workspace limit of three active-compute tasks;
7. create the `agent_tasks` row and linked user message;
8. record the first task event.

The request then starts the workflow. The workflow's first durable step compares-and-sets its actual run ID into the task. If duplicate starts race, only one run wins the binding; every loser exits before any model call or tool execution. A reconciler repairs the unavoidable cross-system window between the database commit and workflow start.

### 6.3 Reconnection

On page load the client:

1. loads conversation messages from Supabase-backed APIs;
2. asks for the active task;
3. renders its persisted stage, wait reason, approvals, and tool state;
4. reconnects the stream from the last acknowledged event index;
5. deduplicates streamed and persisted events by stable event key.

Closing the browser detaches the viewer and does not cancel work. “Stop” is a separate authenticated command.

Task input uses its own client request ID and is accepted only while the authorized task is waiting for `user_input`. The active wait is identified by the task's monotonic `wait_sequence`; its hook token is derived server-side from the task, wait type, and sequence with a server-held HMAC key. The route commits the message before resuming the private hook; task wakeup attempt fields let the reconciler retry if delivery fails. It does not create a second workflow run.

`WorkflowChatTransport` must be wrapped behind an A47 transport interface. The spike's `sessionStorage` binding is removed; active-task discovery and recovery work across tabs and devices.

## 7. Task lifecycle and persistence

### 7.1 States

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> dispatching
    queued --> cancelling
    dispatching --> running
    dispatching --> failed
    dispatching --> cancelling
    dispatching --> needs_reconciliation
    running --> waiting
    waiting --> running
    running --> completed
    running --> failed
    running --> cancelling
    waiting --> cancelling
    cancelling --> cancelled
    running --> needs_reconciliation
    waiting --> needs_reconciliation
    cancelling --> needs_reconciliation
```

`waiting` has a required `status_reason`: `approval`, `external_job`, or `user_input`. A waiting task does not consume an active-compute slot, but it remains the nonterminal task for its conversation and therefore blocks a second instruction in that conversation.

The first executable step after any durable wait must atomically reacquire a workspace active-compute slot before calling the model or a tool. If capacity is unavailable, the workflow remains in a durable sleep with `current_stage = 'waiting_for_capacity'`; the original `status_reason` records why the task entered its durable wait. This prevents many provider callbacks or approvals from bypassing the workspace concurrency cap at once.

Terminal status means:

- `completed`: the assistant turn and all required effects reached known terminal outcomes;
- `failed`: a known, non-retryable failure occurred with no unresolved effects;
- `cancelled`: cancellation is settled and no effect remains ambiguous;
- `needs_reconciliation`: at least one effect or lifecycle transition cannot be decided automatically.

### 7.2 Step-level persistence

Every completed model or tool step writes its stable assistant/tool messages before the workflow advances. Each message has `task_id` and an `event_key` unique within the task. Replaying a step returns the existing row instead of appending duplicate chat history.

The database does not mirror every token or internal retry. It stores user-visible messages, tool outcomes, approvals, current stage, terminal state, and selected business milestones. The workflow stream remains the source for live token delivery and detailed execution telemetry.

### 7.3 Execution limits

- 15 model/tool loop iterations per task unless a later reviewed policy changes the cap.
- 30 minutes of active orchestration time, excluding durable waits.
- Provider-specific submission, polling, and completion deadlines.
- 24-hour approval expiry by default, configurable downward per action.
- One nonterminal task per conversation.
- Three active-compute tasks per workspace.
- Workspace credits, per-action cost, and turn spend cap checked before each paid claim.
- Bounded payloads; large media and provider payloads stay in canonical storage and are referenced by ID.

These application limits are required even though Workflow itself has no maximum run or sleep duration.

## 8. Database design

### 8.1 `agent_tasks`

Extend the existing task table with:

- `runtime` and `runtime_version`;
- `external_run_id` with a unique constraint;
- `client_request_id` with an actor/conversation-scoped unique constraint;
- `status`, `status_reason`, and `current_stage`;
- `wait_sequence` and task-input wakeup attempt/error timestamps;
- `workflow_started_at`, `started_at`, `waiting_at`, `finished_at`;
- `cancel_requested_at`, `cancel_requested_by`, and `cancel_reason`;
- `last_error_code`, safe `last_error_message`, and `error_id`;
- `reconciliation_reason` and `last_reconciled_at`.

Partial unique indexes enforce one nonterminal task per conversation. Active-compute capacity is claimed and released through a transaction/RPC rather than a count-then-insert sequence.

### 8.2 `agent_messages`

Add:

- `task_id`;
- `event_key`;
- message/tool metadata needed to reconstruct completed UI state.

Use a unique constraint on `(task_id, event_key)`. Content remains bounded and sanitized according to existing message rules.

### 8.3 `agent_approval_requests`

Create a general durable action-approval table with:

- `id`, `workspace_id`, `task_id`, and `tool_call_id`;
- `action_type`, safe summary, canonical `action_hash`, and exact version/resource references;
- destination account/platform identifiers and expected cost where applicable;
- `status`: `pending`, `approved`, `rejected`, or `expired`;
- `requested_by`, `requested_at`, `expires_at`;
- `decided_by`, `decided_at`, and optional comment;
- `hook_resumed_at`, `resume_attempts`, and safe `last_resume_error`.

`(task_id, tool_call_id)` is unique. The decision is committed before attempting to resume the workflow hook. The hook token is HMAC-derived from private identifiers or stored only in encrypted/private server state, never sent to the browser. A reconciler provides outbox semantics when the database commit succeeds but hook delivery fails.

This table authorizes an external action. It does not replace regulated-content compliance approvals; publishing in a regulated workspace requires both the approved action request and the existing valid compliance artifact/publish guard.

### 8.4 `agent_task_events`

Create an append-only milestone table:

- `task_id`, `event_key`, `event_type`, and timestamp;
- optional tool call, approval, effect, and provider references;
- bounded, redacted JSON metadata.

Unique `(task_id, event_key)` makes replay safe. Examples include task dispatched, workflow bound, approval requested, effect submitted, provider callback received, cancellation requested, and reconciliation escalated.

### 8.5 Private external-effect ledger

Harden the existing private ledger around the primary identity:

`(task_id, tool_call_id)` with an immutable `canonical_args_hash`

The task/tool-call pair is unique. On every replay the executor recomputes the canonical arguments hash and requires it to match the stored value. A mismatch is a determinism violation and fails safely; it must not create a second effect row. The provider idempotency token is derived from the task ID, tool-call ID, tool version, and canonical hash.

Required fields include:

- workspace, conversation, actor, tool name, and tool version;
- canonical arguments hash and encrypted/private arguments where recovery requires them;
- state, claim owner, lease expiry, and attempt counters;
- provider idempotency key and provider external ID;
- submitted, completed, cancel-requested, and reconciled timestamps;
- quoted, deducted, refunded, and settled cost;
- sanitized result/error and an opaque error ID.

States are:

```text
pending -> claimed -> pending              (proven pre-submission retry)
                   \-> failed              (fatal pre-submission failure)
                   \-> submitted -> succeeded
                                \-> failed
                                \-> indeterminate
                                \-> cancel_requested -> cancelled
                                                     \-> succeeded
                                                     \-> failed
                                                     \-> indeterminate
```

All transitions use compare-and-set predicates and assert exactly one affected row. A completed replay returns the stored result. A submitted replay observes the known provider operation. An expired pre-submission claim may be reclaimed. An unknown post-submission outcome becomes `indeterminate` and is never blindly resubmitted.

### 8.6 Billing idempotency

Credit deduction uses the same stable effect identity. The existing non-unique dedupe behavior must be replaced with an atomic unique constraint and transaction/RPC so concurrent calls cannot both charge. Refunds occur only after a proven cancellation or terminal failure, and refund identity is unique as well.

### 8.7 Grants and RLS

Public agent tables are client-readable only through explicit workspace-scoped `SELECT` policies that include the shared creator-or-staff access rule. Revoke `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, and broad `ALL` grants from `anon` and `authenticated`. Mutations occur only through authenticated server routes or narrowly scoped service-role RPCs.

The private effect ledger is not exposed through the public API. Remove obsolete LangGraph-era grants and default privileges. Do not use `auth.role()` as a substitute for grants or explicit server authorization.

## 9. Tool architecture

### 9.1 Canonical registry

There is one tool registry shared by prompt construction, policy filtering, WorkflowAgent adapters, and effect command routing. Each tool declares:

- model-facing input and output schema;
- risk class and whether it requires approval;
- workspace/tool-policy rule;
- maximum cost and spend category;
- retry and timeout policy;
- executor location;
- reconciliation strategy;
- sanitized user result renderer;
- version used in the effect identity.

The model is offered only enabled tools, and execution rechecks the same policy because a model can still emit an unadvertised tool name.

The real publishing tool remains off by default in `agent_config.enabledTools`. Enabling it only makes the tool eligible for the model; it never bypasses the mandatory action approval or compliance guard.

### 9.2 Tool classes

| Class | Behavior |
|---|---|
| Read-only | Execute in a durable workflow step with bounded retries for transient reads |
| Local versioned mutation | Use a natural idempotency key or row-version compare-and-set; replay returns the committed result |
| Paid/external effect | Execute only through the effect executor and ledger |
| Long asynchronous operation | Submit once, record canonical job/provider ID, then wait via callback, durable sleep, or bounded poll |
| Destructive/irreversible action | Require an exact action-bound approval before the executor claim |

### 9.3 Existing tool migration

| Tool | Production treatment |
|---|---|
| `search_articles` | Read-only durable step |
| `get_workspace_status` | Read-only durable step |
| `list_content_feed` | Read-only durable step |
| `get_video_assembly` | Read-only durable step |
| `get_avatar_status` | Read-only durable step |
| `list_avatars` | Read-only durable step |
| `complete_task` | Idempotent control mutation keyed to the current task |
| `research_topic` | Paid/external ledger effect |
| `generate_full_pipeline` | Paid effect that creates stable domain IDs once, then observes canonical workers |
| `review_content` | Versioned mutation; any paid model work is ledgered |
| `publish_content` | Replaced by the real, approved publishing command described below |
| reorder tools | Versioned mutation using stable scene IDs and expected content version, not shifting indices alone |
| render tools | Ledgered submit-once effect that observes canonical render rows/workers |
| video generation tools | Ledgered submit-once effect that observes existing generation rows, callbacks, and drainers |
| avatar generation tools | Ledgered submit-once effect that observes existing avatar rows and maintenance poller |
| `delete_avatar` | Split deletion from cancellation semantics and require approval for external/destructive work |
| `resolve_partial_video` | Require approval only when accepting partial output; retry/regenerate remains policy-and-spend bounded |

The model-generated `toolCall.id` is carried unchanged through the WorkflowAgent step, messages, approvals, task events, command envelope, ledger, and billing record.

### 9.4 Retry and error taxonomy

- **Business refusal:** invalid request, insufficient credits, disabled tool, policy rejection, stale version, or provider safety refusal. Return a normal tool result so the model can explain or choose another action.
- **Transient pre-submission failure:** transport or provider availability failure with proof that no operation was accepted. Retry with bounded exponential backoff.
- **Fatal configuration/authentication failure:** fail the tool and task with a safe error ID; alert operations.
- **Submitted asynchronous operation:** never call submit again; observe the canonical job until terminal or deadline.
- **Indeterminate submission:** move the effect and task to reconciliation; never automatically resubmit.

## 10. Human approval

Approval is mandatory for:

- real social publishing;
- deletion or cancellation of an external asset where the action is destructive or billable;
- accepting partial generated output as the final result.

An explicit authenticated Stop command is itself the user's authorization to cancel the current task. A model-initiated deletion or cancellation of another external asset uses the normal action-approval flow.

Ordinary generation and failed-generation retries are automatic when allowed by the tool policy, available balance, per-action price, and workspace/turn spend cap.

An approval binds to the exact:

- tool and tool version;
- content/resource IDs and immutable versions;
- rendered post text and media set;
- destination platform and connected account;
- scene/order selection where relevant;
- canonical arguments and action hash;
- quoted or maximum cost.

If any bound input changes, the old approval is unusable and a new request is required.

Approval authorization is server-derived. The decider must currently have workspace access, must be an allowed approver, and must not be the action author where separation of duties applies. The decision route commits the database result before resuming the private workflow hook. On wake, both the workflow and executor reread the approval and action hash; neither trusts the hook payload as authorization.

Expired or rejected approvals resume the workflow with a normal refusal result. They do not silently fail or leave the task permanently waiting.

## 11. Real social publishing

The obsolete agent publishing implementation is removed. The maintained `/api/social/post` business logic is extracted into a shared server command used by both the UI route and effect executor.

The publishing command:

1. verifies the exact approved content version, media, platforms, and connected accounts;
2. verifies `agent_config.enabledTools`, onboarding, review state, and any regulated compliance approval;
3. creates one durable `content_output_posts`/effect row per platform before provider submission;
4. records each platform's external post ID immediately after acceptance;
5. waits for or reconciles platform-specific completion through webhook/polling where supported;
6. retries only platforms proven not to have accepted the post;
7. returns partial per-platform results without pretending the whole action failed atomically.

A retry reuses the same action and per-platform effect IDs. A new approval is necessary only if the content, media, account, platform set, or other action-hash input changes.

## 12. Cancellation

Cancellation is a saga, not an abort signal:

1. The authenticated route compare-and-sets a nonterminal task to `cancelling`, recording requester and time.
2. The control plane asks Vercel Workflow to cancel the run.
3. Every tool and executor checks cancellation immediately before claiming or submitting an effect.
4. Submitted providers are asked to cancel when the provider supports it.
5. Non-cancellable work is allowed to settle; downstream work is suppressed and billing is reconciled from the proven outcome.
6. Late callbacks update the canonical domain row and effect ledger idempotently.
7. The task becomes `cancelled` only when no external effect remains unresolved.
8. Ambiguous effects move the task to `needs_reconciliation` instead of claiming successful cancellation.

Browser disconnect does not invoke this saga. A user's explicit Stop command does.

## 13. Reconciliation

A once-per-minute scheduled reconciler repairs cross-system and delayed states. It:

- dispatches committed tasks whose workflow never started;
- repairs or escalates missing task-to-run bindings;
- mirrors terminal Workflow status into product state when a final write was interrupted;
- completes cancellation sagas;
- retries hook wakeup when an approval decision committed but resume delivery failed;
- polls submitted effects that lack a timely webhook;
- expires abandoned pre-submission executor claims;
- releases stale active-compute slots;
- flags unknown post-submission outcomes as `indeterminate`;
- creates Mission Control exceptions and sends `reportOpsAlert()` notifications.

The reconciler may redispatch an idempotent workflow start or reclaim a proven pre-submission lease. It never blindly resubmits an external effect.

## 14. Security and privacy

- Workflow input contains only `taskId`; all security context is loaded server-side.
- Every side-effecting call reauthorizes the original human actor with `resolveWorkspaceActor` and `requireOnboarded: true`.
- Domain attribution and billing use `agent_tasks.triggered_by`.
- Tool allowlists are enforced at prompt construction and immediately before execution.
- Executor calls require Vercel OIDC, a strict audience, short-lived identity, and a versioned schema.
- Provider secrets and private ledger credentials exist only in the executor deployment.
- Approval hook tokens are random or HMAC-bound, stored privately, and never exposed to browsers or logs.
- Agent public tables are SELECT-only for clients; all state transitions are server-owned.
- Logs exclude raw prompts, secrets, OAuth tokens, hook tokens, provider request bodies, and full model/tool payloads.
- User-visible and operational metadata is bounded and redacted before persistence.
- Vercel's workflow encryption remains enabled, but data minimization is still required because encrypted orchestration state is not the permanent product store.
- Any provider outcome that cannot be proven is treated as indeterminate, not retried for convenience.

## 15. Observability and operations

There are three deliberate surfaces:

1. **Vercel Workflow trace:** engineering timeline for model steps, durable tool steps, retries, waits, hooks, exceptions, and recent replay diagnostics.
2. **Supabase product/audit state:** permanent messages, task status, approvals, effect identity/outcomes, cost, and redacted business milestones.
3. **Mission Control action queue:** stuck dispatch, expired approval, failed configuration, indeterminate effect, partial publish, cancellation pending, and other states needing human action.

Every relevant record and structured log carries as many of these identifiers as apply:

- `workspaceId`
- `conversationId`
- `taskId`
- `workflowRunId`
- `workflowStepId`
- `toolCallId`
- `effectId`
- `providerExternalId`
- `errorId`

Mission Control links staff to the task, canonical resource, approval/effect state, and Vercel trace. Customer-facing errors expose a safe explanation and `errorId`, not provider internals.

Minimum operational metrics and alerts include:

- dispatch latency and dispatch failure rate;
- active, waiting, cancelling, and reconciliation task counts;
- task duration and step-count percentiles;
- approval age and expiry;
- executor claim age and indeterminate-effect count;
- per-tool success, refusal, transient retry, and fatal failure rates;
- provider submission-to-completion latency;
- duplicate-ledger conflict count;
- charged, refunded, and unsettled credits;
- partial and failed publish counts.

## 16. Global cutover

### 16.1 Before the maintenance window

- Apply additive schema, constraints, grants, and RLS hardening.
- Deploy and validate the isolated executor with all production tool commands.
- Adapt all 17 current tools to the canonical registry and reach behavioral parity.
- Replace the client transport with task discovery and resumable stream recovery.
- Extract and use the real publishing command.
- Add the reconciler, Mission Control states, alerts, and dashboards.
- Pass contract tests for auth, policy, approval binding, replay, billing, ledger transitions, cancellation, recovery, and every tool.
- Pass normal type-check, unit, integration, migration, build, and deployment smoke checks.

### 16.2 Cutover procedure

1. Start a short announced maintenance window for agent chat.
2. Stop accepting new legacy chat turns.
3. Allow legacy turns up to five minutes to finish.
4. Mark remaining legacy turns failed or cancelled with a recoverable user message; do not attempt to migrate them into WorkflowAgent.
5. Deploy the WorkflowAgent runtime globally.
6. Verify task creation, workflow binding, stream reconnection, one read tool, one ledgered paid tool in the approved test environment, approval wakeup, cancellation, and reconciler health.
7. Reopen chat.
8. Remove `runAgentLoop`, custom SSE parsing, spike routes/page/flag, obsolete indexes, obsolete publishing code, and LangGraph-era permissions.

All new turns use WorkflowAgent after the window. There is no per-workspace cutover state or background shadow execution.

### 16.3 Emergency rollback

Emergency rollback is a Git revert/redeploy of the application, not a runtime feature flag. The reverted deployment accepts new turns on the prior implementation only after operators understand the safety implications and close or reconcile active WorkflowAgent tasks. Runs already started remain pinned to their original Vercel deployment and are allowed to finish or are explicitly cancelled; they are not adopted by the reverted code.

Database changes are additive through initial rollout so application rollback does not require a destructive down migration. Security fixes to grants, RLS, billing uniqueness, and the ledger remain in place.

## 17. Verification strategy

No additional spike-test decision gate is required. Production implementation still requires evidence proportional to the risk.

### 17.1 Automated tests

- Task-creation RPC concurrency and `clientRequestId` idempotency.
- Duplicate workflow starts: one binding winner, losers exit before model execution.
- Message/event replay produces no duplicates.
- Workspace and conversation concurrency under parallel requests.
- Revoked actor, offboarded workspace, disabled tool, and forged actor/workspace rejection.
- Public clients cannot mutate agent tasks, approvals, events, messages, or effects.
- Every existing tool maps to one registry entry and an explicit risk/retry policy.
- Duplicate paid-tool replay creates one provider submission and one charge.
- Timeout before submission retries; timeout after possible submission becomes indeterminate.
- Async callback and poll races converge through compare-and-set transitions.
- Approval is required where declared, is action-hash bound, commits before wakeup, expires, and enforces separation of duties.
- Real publishing writes canonical per-platform rows, records external IDs, and retries only proven unsubmitted platforms.
- Cancellation before claim, after claim, after submission, during wait, and with a late callback.
- Reconciler repairs dispatch/binding/wakeup windows without duplicating effects.
- Stream disconnect/reconnect and cross-device task discovery.
- Safe logging and payload redaction.

### 17.2 Deployment checks

- Database migration validation on a production-like copy.
- Next.js build and Workflow bundling.
- OIDC audience/issuer rejection and successful executor call.
- Secret inventory proves provider credentials are absent from the control plane.
- Workflow retention, encryption, and dashboard access match the production Vercel plan.
- Scheduled reconciler authentication and alert delivery.
- One end-to-end non-publishing task and one controlled publishing task in an approved non-customer account.

## 18. Acceptance criteria

ENG-19 is complete when:

1. A turn continues after the initiating browser closes and can be observed from another device.
2. A workflow can wait beyond the former 300-second request limit and resume after provider completion or human approval.
3. A deployment or step retry does not duplicate a paid generation, charge, deletion, or social post.
4. All current production tools are available through the canonical registry with explicit risk and retry semantics.
5. Assistant and tool progress completed before a restart is reconstructable from Supabase.
6. Stop initiates a visible cancellation saga and never reports `cancelled` while an external outcome is unknown.
7. Real publishing requires an exact, durable approval and uses canonical per-platform posting rows.
8. The original human is reauthorized and attributed immediately before every side effect.
9. Authenticated browsers cannot forge task, approval, event, effect, or billing state.
10. Mission Control identifies and links every stuck, partial, indeterminate, or reconciliation-required task.
11. The legacy request-bound loop, custom SSE runtime, and spike-only production paths are removed.
12. The repository has one active agent runtime and no cutover flag.

## 19. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Workflow replay repeats an effect | All paid/external tools cross the private ledger; post-submission ambiguity is never auto-retried |
| Database commit succeeds but workflow start fails | Idempotent task creation plus scheduled dispatch reconciliation |
| Approval commits but hook wakeup fails | Decision-first persistence plus retryable resume outbox fields and reconciler |
| Provider accepts work before the executor records its ID | Use provider idempotency keys where supported; record acceptance immediately; otherwise mark ambiguity indeterminate |
| A long conversation creates an unbounded workflow | One workflow per instruction; history is loaded from bounded persisted messages |
| Executor becomes a second unmaintainable agent service | Keep prompts, loops, streams, and user state in the control plane; executor exposes only typed effects |
| Global cutover causes a broad outage | Full parity and automated verification before a short maintenance window; additive schema; code rollback procedure |
| Vercel trace retention is too short for audit | Persist permanent product, cost, approval, and effect milestones in Supabase |
| Waiting workflows exhaust application concurrency | Waiting tasks release active-compute slots while retaining the conversation lock |
| Cancellation refunds a job that later succeeds | Refund only after proven provider cancellation/failure; late callbacks settle idempotently |
| Public table grants allow state forgery | Revoke mutation grants and use SELECT-only workspace RLS with server-owned transitions |

## 20. Code disposition

### Retain and adapt

- `src/lib/agent/tool-definitions.ts`
- `src/lib/agent/tool-policy.ts`
- `src/lib/agent/workspace-context.ts`
- `src/lib/agent/tools/**`
- `src/lib/workspace/resolve-workspace-actor.ts`
- existing media generation tables, callbacks, workers, drainers, and CAS state machines
- maintained social-posting implementation after extracting a shared command
- `reportOpsAlert()` and Mission Control exception patterns

### Replace

- request-bound chat dispatch with idempotent task creation and Workflow start
- custom browser stream transport with the A47-wrapped WorkflowChatTransport
- direct effect execution with ledgered typed executor commands
- obsolete agent `publish_content` implementation with real approved publishing
- final-only message persistence with step-level idempotent persistence

### Remove at cutover

- `runAgentLoop` and the production dependency on `src/lib/agent/agent-loop.ts`
- custom SSE parsing and abort-on-disconnect behavior
- WorkflowAgent spike-only route, page, runtime flag, and indexes
- obsolete LangGraph runtime grants/default privileges
- obsolete publishing state writes that bypass `content_output_posts`

## 21. Result

This design turns an agent turn from a fragile five-minute HTTP stream into a durable product task. Vercel WorkflowAgent supplies resumable orchestration and a coherent engineering trace; Supabase supplies durable product truth; the isolated executor and effect ledger make replay safe for real money and real external actions. The global replacement leaves A47 with one maintainable agent runtime while preserving the domain workers, authorization rules, and operational systems that already work.
