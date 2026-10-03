# Agent Runtime Architecture

**Status:** Current architectural contract
**Last reviewed:** September 1, 2026

The agency operating workbench uses Vercel Workflow DevKit for durable agent execution. This runtime is separate from the consumer generation platform, although approved tools may reuse existing generation services.

Code and tests own the exact tool list, schemas, route labels, model configuration, and execution details.

## Runtime boundary

One operator instruction creates a durable A47 task and a Workflow run. Work continues independently of the initiating browser connection.

```text
operator message
  -> agent chat API
  -> persist conversation, message, and task
  -> dispatch WorkflowAgent run
  -> execute model/tool turns
  -> wait for approval, input, or effect observation when required
  -> persist events and assistant messages
  -> complete, fail, cancel, or escalate for reconciliation
```

The browser uses A47 task and conversation identifiers. Vendor run identifiers and private workflow hook tokens remain server-side.

WorkflowAgent is the only supported newsroom chat runtime. Do not introduce Trigger.dev, revive the removed request-bound loop, or create a parallel runtime flag.

## Ownership

| Responsibility | Code owner |
|---|---|
| Workflow turn | `src/workflows/agent-turn.ts` |
| Workflow tool adapters | `src/workflows/agent-tool-adapters.ts` |
| Tool definitions and policy | `src/lib/agent/tool-registrations.ts` (the declarations authors edit), `src/lib/agent/tool-registry.ts`, and adjacent policy modules |
| Durable task/event storage | `src/lib/agent/durable/` |
| Effect protocol and execution | `src/lib/agent/effects/` |
| Runtime reconciliation | `src/lib/agent/durable/reconciler.ts` |
| HTTP chat/task surfaces | `src/app/api/agent/` |
| Isolated effect endpoint | `src/app/api/internal/agent-effects/route.ts` |
| Workspace chat UI | `src/components/workspace/ChatPanel.tsx` |

Use the registry and its parity tests to discover the current tools. Do not copy a numbered tool inventory into documentation. Recent additions live in that registry too: `read_attachment` (operator-attached image, context only) and `ask_operator` (the only question path; stripped from unattended runs).

Retired Reels/Paper Explainer and AI Avatar tools are not supported product capabilities or extension points. Historical records and storage assets remain available through the shared media library, but executable agent paths must not be restored.

## Tool contract

Each registered tool defines enough information for the runtime to enforce its boundary, including:

- input and output schemas;
- safe output projection;
- execution class;
- approval and retry policy;
- operation/idempotency identity;
- credit ceiling where spending is possible.

The registry, workflow adapters, and executor handlers must remain in parity. A tool cannot become effectful merely because its implementation calls an external service; its execution and approval classes must explicitly describe that behavior.

The registry is also a **bundle-safety** boundary. Its static import graph is compiled into the workflow runtime, which has no Node.js built-ins available, so a tool's declaration may only reach pure modules — the compiler follows the module edge, not the symbol, so importing a single constant admits everything its module imports. Node-only work is reached instead through the dynamic import of the executors, and a violation is invisible to type checking and to the test suite; only a production build surfaces it. See [one static import into the workflow-safe registry breaks the build](../../solutions/build-errors/one-static-import-into-the-workflow-safe-registry-breaks-the-build.md).

## Authorization and policy

The task records the human actor who triggered it. The service identity running a workflow is never a substitute for user authorization.

Every side-effect boundary must:

1. Resolve the original human actor.
2. Reauthorize that actor for the workspace.
3. Recheck the workspace tool policy.
4. Revalidate any required approval against current action state.
5. Claim a deterministic effect-ledger identity before provider submission.

Tool visibility in the model prompt is not a sufficient policy gate. Executor code enforces the policy again.

## Approvals and input waits

Approvals and operator-input waits use private, server-derived hook tokens. Browsers receive only safe identifiers and summaries.

An approval is action-bound, not a generic permission. Its identity must cover the current resource version, destination/account, quoted maximum spend, and other state whose change would make the previous approval stale.

The agent cannot acknowledge or waive a human-only publishing or compliance decision on the operator’s behalf.

## Compute slots

Each workspace runs at most three turns at once (`acquire_agent_compute_slot`), and chat shares those slots with unattended runs such as the morning routine. A turn releases its slot while it waits on a person or a long step, and takes one again before it continues.

A turn that finds every slot busy waits in line rather than failing: it is parked as `waiting` with stage `waiting_for_slot` (reason `external_job`), retries on a workflow `sleep`, and starts by itself when a slot frees. After ten minutes without one it writes a plain explanation into the conversation and ends with `last_error_code = workspace_capacity_timeout` (ENG-1001). The one exception is a turn coming back from a submitted long step: a paid job may still be running, so it waits in line for as long as it takes rather than abandon that job unobserved.

## Durable effects

Provider calls and other paid or externally visible actions go through the durable effect layer.

The control plane may execute an effect through the embedded default executor or an isolated executor deployment. Both modes share the same typed command, authorization, policy, approval, ledger, and handler composition.

Effect states distinguish at least these outcomes:

- not submitted;
- submitted and awaiting observation;
- definitively succeeded;
- definitively failed;
- indeterminate and requiring reconciliation.

Indeterminate does not mean failed. The runtime must observe or escalate it, never blindly resubmit or refund it.

## Idempotency

An idempotency key reduces duplicate work but does not create exactly-once execution by itself. The durable ledger must bind canonical tool arguments, operation identity, task/tool-call identity, and provider observation state.

After a submission may have reached a provider, retry logic observes the existing effect rather than issuing a second paid request.

## Cancellation

Cancellation is a settlement process:

1. The client requests task cancellation.
2. The UI stops reading its local stream.
3. The runtime determines whether every effect is terminal.
4. The task becomes cancelled only after safe settlement.

An effect still in flight (`pending`, `claimed`, `submitted`, `cancel_requested`) keeps the task `cancelling` until it settles. An `indeterminate` effect moves the task to `needs_reconciliation` instead of pretending cancellation erased the external action. A `succeeded` effect is known and finished: it does not block cancellation, its output is kept, and it is not refunded (ENG-1019). When a handler settles an effect's first operation `failed` before any submission began, the executor settles the effect `failed` too, so it never lingers `claimed` and blocks a Stop (ENG-923); an `indeterminate` operation, or a throw without `markFailed`, is never settled this way.

## Reconciliation

The scheduled reconciler repairs cross-system gaps such as:

- a committed task without a bound workflow run;
- terminal workflow state missing from the database;
- approval or input wake-up retries;
- stale effect claims;
- submitted effects awaiting observation;
- incomplete cancellation settlement;
- stale capacity reservations;
- operator escalation records.

The reconciler never treats an unknown provider outcome as permission to resubmit.

## Persistence

The runtime persists conversations, messages, tasks, task events, approval requests, operator inputs, and effect-ledger operations in Supabase/Postgres.

Important invariants include:

- the task’s triggering actor is the human principal;
- vendor run identifiers are server-managed;
- event keys are idempotent within a task;
- approval identity binds the action and its current state;
- input submission is idempotent by wait sequence and client request identity;
- effect operation identity derives from canonical arguments and the operation key.

Database migrations and task-store types own exact table and column names.

## Streaming and reconnect

The chat transport streams UI events through the A47 task endpoint and reconciles persisted messages when a turn ends. Reconnect uses the A47 task ID and a stream cursor/tail index; it does not expose or depend on a vendor run ID in browser state.

The persisted database record is the recovery source when a browser disconnects, reloads, or observes an interrupted stream.

## Security and observability

- Never log private hook tokens, authorization headers, raw provider payloads, or hidden tool arguments.
- Public agent routes must not import private effect-ledger or wait-token primitives.
- Operator-facing exceptions contain safe reason, stage, workflow, and error identifiers only.
- Mission Control links exceptions back to the affected workspace/task for human resolution.
- Boundary verification scripts and parity tests are part of the architecture, not optional cleanup tooling.

## Routing

Routing selects existing generators. It must not introduce parallel carousel, image, audio, text, or video implementations.

Route decisions may persist candidates, reason codes, confidence, clarification state, and missing information. They must not store or expose chain-of-thought. Reference media alone does not determine the requested output format.

Use the current routing code and evaluation commands for exact labels and behavior:

```bash
npm run eval:agent-media-routing
```

## Operational reference

Use the runtime implementation, its evaluation commands, and the [critical engineering invariants](../critical-invariants.md) when investigating agent behavior. Keep incident-specific procedures with the code, scripts, or issue that owns them rather than expanding this architecture document.

Update this document only when the durable runtime boundary changes. Tool additions, route labels, model changes, and implementation checklists belong in code, tests, Linear, or Git history.
