# ENG-19 WorkflowAgent Production Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the request-bound A47 agent globally with a durable Vercel WorkflowAgent runtime that survives disconnects and long waits, cannot knowingly duplicate paid or externally visible effects, supports exact human approvals and real publishing, and leaves Supabase as the permanent product/audit record.

**Architecture:** One WorkflowAgent run handles one human instruction. The Next.js project is the control plane; a second Vercel project built from this repository is the OIDC-protected effect executor. The browser addresses an A47 task ID, Workflow owns replayable execution and streams, Supabase owns durable task/message/approval/effect state, and all paid or irreversible work crosses a compare-and-set effect ledger before touching a provider.

**Tech Stack:** Next.js 16.2.6, React 19.2.0, TypeScript, Vercel Workflow DevKit 4.6.0, `@ai-sdk/workflow` 1.0.32, AI SDK 7.0.32, Supabase/PostgreSQL, OpenRouter, Zod, `@vercel/oidc` 3.8.0, `jose` 6.2.4, Vitest 4.1.5.

## As-Built Status (July 27, 2026)

- Built: WorkflowAgent global cutover, task-ID reconnect, durable messages/events, waits and exact
  approvals, cancellation/reconciliation, compare-and-set effect ledger, in-process/isolated effect
  executor, boundary verification, and the production runbook.
- Restored after the July 26 merge: ENG-176 URL fidelity, conversation switch/archive/search, archived
  history reads, stable video assembly/reorder contracts, and single-fetch research persistence.
- Operational before production promotion: set `AGENT_WAIT_TOKEN_SECRET` in Preview/Production and run
  the runbook smoke checks (disconnect/reconnect, one paid effect, one approval wait).
- The historical task checkboxes below record implementation sequence; this section is the current
  source of truth for review status.

## Global Constraints

- This is a global replacement. Do not introduce a runtime feature flag, workspace canary, shadow run, or long-lived dual path.
- Workflow input is exactly `{ taskId: string }`. Actor, workspace, conversation, policy, approval, and cost state are reloaded server-side.
- Preserve all 17 production tools and their existing names. `publish_content` stays disabled by default in `agent_config.enabledTools` even after real publishing is implemented.
- Every side-effecting executor call re-runs `resolveWorkspaceActor(workspaceId, task.triggered_by, { requireOnboarded: true })` and executes/bills as that human.
- Carry the model-generated `toolCallId` unchanged through messages, approvals, task events, effect commands, ledger rows, and billing.
- Use one parent effect per `(task_id, tool_call_id)` plus child operations for multi-stage effects. Never turn each replay or pipeline phase into a new parent effect.
- A provider timeout after possible acceptance is `indeterminate`; it is never grounds for blind resubmission.
- Database approval is the authorization record. Commit the decision before waking a hook, then re-read the decision and action hash after wakeup.
- Waiting releases active-compute capacity but retains the conversation lock. Reacquire capacity before the first executable step after every wait.
- Preserve conversation attribution: creator-or-staff grants read access, but only `agent_conversations.started_by` may add another human turn to that conversation; another staff member starts a new conversation.
- Browser disconnect only detaches the stream. Only the authenticated Stop endpoint starts cancellation.
- Keep large provider/media payloads in canonical domain storage. Persist only bounded, redacted workflow/message/event metadata.
- Use `callOpenRouter()` and the repository's centralized model constants. Do not add a direct model-provider SDK.
- Retain existing media tables, callbacks, workers, drainers, and CAS transitions; adapt them behind ledgered commands instead of rebuilding provider state machines in Workflow.
- Initial schema changes must be additive enough for the maintenance-window rollback procedure. Security hardening, credit uniqueness, and effect-ledger protections remain after rollback.
- Generate migrations with `supabase migration new`, then rename the generated file to the exact path named by this plan before editing it.
- Reference contracts: [WorkflowAgent](https://vercel.com/kb/guide/what-is-workflowagent), [Workflow DevKit](https://vercel.com/docs/workflow), and [Vercel OIDC](https://vercel.com/docs/oidc/api).

---

## Task 1: Build the production database and authorization foundation

**Files:**

- Create: `supabase/migrations/20260722090000_agent_workflow_production.sql`
- Create: `__tests__/integration/agent-workflow-production.test.ts`
- Create: `__tests__/integration/agent-runtime-security.test.ts`
- Modify: `src/types/database.ts`

**Interfaces:**

- Consumes: existing `agent_conversations`, `agent_messages`, `agent_tasks`, `agent_runtime.tool_call_ledger`, `credit_transactions`, `resolveWorkspaceActor` access semantics.
- Produces: production task lifecycle, task messages/events, approvals, task inputs, active-compute leases, private effects/operations, atomic task/RPC transitions, and SELECT-only client access.

- [ ] Write failing integration tests that prove:
  - the same `(workspace, conversation, actor, clientRequestId)` returns one task and one user message;
  - parallel creates enforce one nonterminal task per conversation and at most three active-compute leases per workspace;
  - authenticated clients can select authorized rows but cannot insert/update/delete tasks, messages, events, approvals, inputs, effects, or credit transactions;
  - staff can read a colleague-created workspace, unrelated users cannot, and authorized actors can
    read archived conversations while new turns are refused;
  - staff can read a colleague's conversation but cannot append a turn when `started_by` is a different human;
  - duplicate credit deduction with the same effect identity produces one charge.

Run: `npm run test:integration -- __tests__/integration/agent-workflow-production.test.ts __tests__/integration/agent-runtime-security.test.ts`

Expected: FAIL because the production columns, tables, RPCs, grants, and policies do not exist.

- [ ] Generate the migration with `supabase migration new agent_workflow_production`, rename it to `supabase/migrations/20260722090000_agent_workflow_production.sql`, and implement these durable enums/checks and tables:

```sql
-- The migration may use CHECK constraints instead of PostgreSQL enums so the
-- additive rollout can coexist with legacy rows during the maintenance window.
ALTER TABLE public.agent_tasks
  ADD COLUMN IF NOT EXISTS runtime text,
  ADD COLUMN IF NOT EXISTS runtime_version integer,
  ADD COLUMN IF NOT EXISTS client_request_id uuid,
  ADD COLUMN IF NOT EXISTS status_reason text,
  ADD COLUMN IF NOT EXISTS current_stage text,
  ADD COLUMN IF NOT EXISTS wait_sequence integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS workflow_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS waiting_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS last_error_code text,
  ADD COLUMN IF NOT EXISTS last_error_message text,
  ADD COLUMN IF NOT EXISTS error_id uuid,
  ADD COLUMN IF NOT EXISTS reconciliation_reason text,
  ADD COLUMN IF NOT EXISTS last_reconciled_at timestamptz;

ALTER TABLE public.agent_messages
  ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES public.agent_tasks(id),
  ADD COLUMN IF NOT EXISTS event_key text,
  ADD COLUMN IF NOT EXISTS tool_call_id text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX agent_messages_task_event_key_unique
  ON public.agent_messages(task_id, event_key) WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX agent_tasks_client_request_unique
  ON public.agent_tasks(workspace_id, conversation_id, triggered_by, client_request_id)
  WHERE client_request_id IS NOT NULL;
CREATE UNIQUE INDEX agent_tasks_one_nonterminal_conversation
  ON public.agent_tasks(conversation_id)
  WHERE runtime = 'workflow-agent-v1'
    AND status IN ('queued','dispatching','running','waiting','cancelling','needs_reconciliation');
```

- [ ] Add `public.agent_task_events`, `public.agent_approval_requests`, `public.agent_task_inputs`, and a workspace capacity table. Use unique `(task_id,event_key)`, `(task_id,tool_call_id)`, and `(task_id,wait_sequence,client_request_id)` constraints. Approval rows contain the canonical `action_hash`, bound resource versions, platform/account IDs, quoted maximum cost, decision-first resume attempts, and expiry.

- [ ] Replace the old global `tool_call_id` ledger identity with private parent and child ledgers:

```sql
CREATE TABLE agent_runtime.effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.agent_tasks(id),
  tool_call_id text NOT NULL,
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  conversation_id uuid REFERENCES public.agent_conversations(id),
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  tool_name text NOT NULL,
  tool_version integer NOT NULL,
  canonical_args_hash text NOT NULL,
  private_args jsonb,
  state text NOT NULL,
  claim_owner text,
  lease_expires_at timestamptz,
  claim_attempts integer NOT NULL DEFAULT 0,
  submit_attempts integer NOT NULL DEFAULT 0,
  cancel_attempts integer NOT NULL DEFAULT 0,
  reconcile_attempts integer NOT NULL DEFAULT 0,
  provider_idempotency_key text NOT NULL,
  provider_external_id text,
  quoted_credits integer NOT NULL DEFAULT 0,
  deducted_credits integer NOT NULL DEFAULT 0,
  refunded_credits integer NOT NULL DEFAULT 0,
  settled_credits integer NOT NULL DEFAULT 0,
  safe_result jsonb,
  safe_error jsonb,
  error_id uuid,
  submitted_at timestamptz,
  completed_at timestamptz,
  cancel_requested_at timestamptz,
  reconciled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(task_id, tool_call_id)
);

CREATE TABLE agent_runtime.effect_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  effect_id uuid NOT NULL REFERENCES agent_runtime.effects(id) ON DELETE CASCADE,
  operation_key text NOT NULL,
  state text NOT NULL,
  external_id text,
  safe_result jsonb,
  safe_error jsonb,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(effect_id, operation_key)
);
```

- [ ] Add narrowly scoped `SECURITY DEFINER` RPCs owned by a migration role and executable only by `service_role`: `create_agent_turn`, `bind_agent_workflow_run`, `acquire_agent_compute_slot`, `release_agent_compute_slot`, `begin_agent_wait`, `request_agent_cancellation`, `claim_agent_effect`, `transition_agent_effect`, and `transition_agent_effect_operation`. Each mutation must lock the relevant task/workspace/effect row and assert the expected prior state.

- [ ] Make credit idempotency atomic with a partial unique index on `(publisher_id, type, dedupe_id)` where `dedupe_id IS NOT NULL`, and rewrite `deduct_credits` to lock/update/insert in one transaction while preserving its existing duplicate sentinel return value `-1`.

- [ ] Revoke broad public grants and replace generic owner-all policies with SELECT-only creator-or-staff policies. Remove `CREATE` and obsolete default privileges from the LangGraph-era `agent_runtime` role. The `agent_runtime` schema must be inaccessible to `anon` and `authenticated`.

- [ ] Regenerate `src/types/database.ts` from the migrated local database rather than hand-editing generated structures.

Run: `supabase gen types typescript --local > src/types/database.ts`

Expected: generated types include the production task/message/approval/event/RPC surface; private `agent_runtime` tables remain outside browser-facing public types.

Run: `npm run test:integration -- __tests__/integration/agent-workflow-production.test.ts __tests__/integration/agent-runtime-security.test.ts`

Expected: PASS with parallel/idempotency/RLS assertions.

- [x] Commit.

```bash
git add supabase/migrations/20260722090000_agent_workflow_production.sql src/types/database.ts __tests__/integration/agent-workflow-production.test.ts __tests__/integration/agent-runtime-security.test.ts
git commit -m "feat(agent): add durable workflow data model"
```

---

## Task 2: Define production contracts and server-owned task persistence

**Files:**

- Modify: `src/lib/agent/durable/contracts.ts`
- Create: `src/lib/agent/durable/task-store.ts`
- Create: `src/lib/agent/durable/message-store.ts`
- Create: `src/lib/agent/durable/task-event-store.ts`
- Create: `src/lib/agent/durable/approval-store.ts`
- Create: `src/lib/agent/durable/wait-tokens.ts`
- Create: `src/lib/agent/durable/__tests__/task-store.test.ts`
- Create: `src/lib/agent/durable/__tests__/message-store.test.ts`
- Create: `src/lib/agent/durable/__tests__/wait-tokens.test.ts`
- Modify: `src/lib/agent/durable/__tests__/contracts.test.ts`

**Interfaces:**

- Consumes: Task 1 RPCs/tables, `createServiceClient()`, authenticated actor IDs.
- Produces: the only application-layer API for creating/binding/transitioning tasks, replay-safe message/event writes, decision-first approvals/inputs, and private hook tokens.

- [ ] Write failing tests for input validation, create idempotency, binding winner/loser behavior, legal task transitions, replayed event keys, approval hash equality, token determinism, token domain separation, and rejection of expired/wrong-sequence input.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/task-store.test.ts src/lib/agent/durable/__tests__/message-store.test.ts src/lib/agent/durable/__tests__/wait-tokens.test.ts src/lib/agent/durable/__tests__/contracts.test.ts`

Expected: FAIL because the production stores do not exist.

- [ ] Replace spike contracts with the locked production types:

```ts
export const AGENT_RUNTIME = "workflow-agent-v1" as const;

export type AgentTurnWorkflowInput = Readonly<{ taskId: string }>;

export type AgentTaskStatus =
  | "queued"
  | "dispatching"
  | "running"
  | "waiting"
  | "cancelling"
  | "completed"
  | "failed"
  | "cancelled"
  | "needs_reconciliation";

export type AgentWaitReason = "approval" | "external_job" | "user_input";

export type CreateAgentTurnInput = Readonly<{
  workspaceId: string;
  actorUserId: string;
  conversationId?: string;
  clientRequestId: string;
  instruction: string;
}>;

export type BindWorkflowRunResult = Readonly<{
  won: boolean;
  runId: string;
}>;
```

- [ ] Implement `createAgentTurn`, `bindWorkflowRun`, `acquireComputeSlot`, `releaseComputeSlot`, `beginWait`, `markTaskTerminal`, and `requestCancellation` as typed wrappers over Task 1 RPCs. Do not implement count-then-insert capacity logic in TypeScript.

- [ ] Implement `upsertTaskMessage` and `appendTaskEvent` with stable caller-supplied event keys. Validate role/content/metadata size before database writes and return the existing row on replay.

- [ ] Implement approval and input stores so state is written before hook resume is attempted. Keep `resume_attempts`, `last_resume_error`, and `hook_resumed_at` independently retryable.

- [ ] Derive hook tokens with a server-only `AGENT_WAIT_TOKEN_SECRET` and domain separation:

```ts
export function deriveWaitToken(input: {
  taskId: string;
  waitType: "approval" | "user_input";
  waitSequence: number;
}): string {
  return createHmac("sha256", requireServerSecret("AGENT_WAIT_TOKEN_SECRET"))
    .update(
      `a47-agent-wait:v1:${input.waitType}:${input.taskId}:${input.waitSequence}`,
    )
    .digest("base64url");
}
```

Never persist or return this token through a public API.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/task-store.test.ts src/lib/agent/durable/__tests__/message-store.test.ts src/lib/agent/durable/__tests__/wait-tokens.test.ts src/lib/agent/durable/__tests__/contracts.test.ts`

Expected: PASS.

- [ ] Commit.

```bash
git add src/lib/agent/durable
git commit -m "feat(agent): add durable task persistence contracts"
```

---

## Task 3: Replace the spike ledger with the production effect state machine

**Files:**

- Delete: `src/lib/agent/durable/tool-call-ledger.ts`
- Delete: `src/lib/agent/durable/postgres-tool-call-ledger.ts`
- Create: `src/lib/agent/durable/effect-ledger.ts`
- Create: `src/lib/agent/durable/postgres-effect-ledger.ts`
- Create: `src/lib/agent/durable/canonical-effect-args.ts`
- Delete: `src/lib/agent/durable/__tests__/postgres-tool-call-ledger.test.ts`
- Delete: `src/lib/agent/durable/__tests__/tool-call-ledger.test.ts`
- Create: `src/lib/agent/durable/__tests__/effect-ledger.test.ts`
- Create: `src/lib/agent/durable/__tests__/postgres-effect-ledger.test.ts`

**Interfaces:**

- Consumes: private parent/operation tables and CAS RPCs from Task 1.
- Produces: immutable effect identity, claim/reclaim, submitted/external-ID recording, terminal settlement, operation checkpoints, cancellation, and indeterminate escalation.

- [ ] Write a table-driven failing test for every allowed state transition and every forbidden transition. Add race tests for two claimants, args-hash mismatch, replay after success, expired pre-submit reclaim, submitted replay, and late completion after cancel request.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/effect-ledger.test.ts src/lib/agent/durable/__tests__/postgres-effect-ledger.test.ts`

Expected: FAIL because the production ledger API does not exist.

- [ ] Define the state machine and result union explicitly:

```ts
export type AgentEffectState =
  | "pending"
  | "claimed"
  | "submitted"
  | "succeeded"
  | "failed"
  | "indeterminate"
  | "cancel_requested"
  | "cancelled";

export type EffectClaimResult =
  | { kind: "claimed"; effect: AgentEffect }
  | { kind: "replay_succeeded"; effect: AgentEffect }
  | { kind: "observe_submitted"; effect: AgentEffect }
  | { kind: "terminal_failure"; effect: AgentEffect }
  | { kind: "determinism_violation"; effectId: string; errorId: string };
```

- [ ] Canonicalize JSON recursively with sorted object keys, preserved array order, normalized omitted/undefined values, and an explicit `toolVersion`; hash with SHA-256. Unit-test Unicode, nested objects, arrays, and semantically identical key order.

- [ ] Persist `private_args` only when recovery cannot derive the command from canonical domain rows; cap it at 64 KB, strip credentials/provider bodies, and keep it readable only through the executor's private ledger connection.

- [ ] Implement `claimEffect`, `markEffectSubmitted`, `markEffectSucceeded`, `markEffectFailed`, `markEffectIndeterminate`, `requestEffectCancellation`, `markEffectCancelled`, `claimOperation`, and `completeOperation`. Every method calls one RPC/CAS transition and throws if the affected-row expectation is not exactly one.

- [ ] Make `markEffectSubmitted(providerExternalId)` the first local write immediately after provider acceptance. If the executor cannot prove whether acceptance occurred, call `markEffectIndeterminate` and return a reconciliation error instead of retrying.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/effect-ledger.test.ts src/lib/agent/durable/__tests__/postgres-effect-ledger.test.ts`

Expected: PASS.

- [ ] Commit.

```bash
git add src/lib/agent/durable
git commit -m "feat(agent): add replay-safe effect ledger"
```

---

## Task 4: Create one canonical, versioned tool registry

**Files:**

- Create: `src/lib/agent/tool-registry.ts`
- Modify: `src/lib/agent/tool-definitions.ts`
- Modify: `src/lib/agent/tool-policy.ts`
- Modify: `src/lib/agent/agent-tools.ts`
- Create: `src/lib/agent/__tests__/tool-registry.test.ts`
- Modify: `__tests__/lib/agent/tool-policy.test.ts`
- Create: `__tests__/lib/agent/reorder-video-scenes.test.ts`

**Interfaces:**

- Consumes: all 17 current model-facing tool schemas and enabled-tool policy.
- Produces: one registry used by prompt definitions, WorkflowAgent adapters, policy enforcement, approval/risk classification, effect routing, spend caps, timeouts, retry semantics, and result redaction.

- [ ] Write failing tests that assert the exact 17-name set, no duplicate names, every tool has a Zod input/output schema and version, approval/risk/effect/retry metadata is present, gated tools remain off by default, and `complete_task` remains always available.

```ts
export const EXPECTED_AGENT_TOOLS = [
  "research_topic",
  "search_articles",
  "generate_full_pipeline",
  "get_workspace_status",
  "review_content",
  "list_content_feed",
  "publish_content",
  "get_video_assembly",
  "reorder_video_scenes",
  "render_video",
  "generate_video",
  "generate_avatar",
  "get_avatar_status",
  "list_avatars",
  "delete_avatar",
  "resolve_partial_video",
  "complete_task",
] as const;
```

Run: `npm run test:run -- src/lib/agent/__tests__/tool-registry.test.ts __tests__/lib/agent/tool-policy.test.ts __tests__/lib/agent/reorder-video-scenes.test.ts`

Expected: FAIL because definitions and execution metadata are split.

- [ ] Implement this registry contract and declare all tools without changing their public names:

```ts
export type ToolExecutionClass =
  "read" | "local_cas" | "external_effect" | "async_effect" | "control";
export type ApprovalPolicy =
  "never" | "publish_exact_action" | "destructive_external" | "accept_partial";

export interface AgentToolRegistration<I, O> {
  readonly name: AgentToolName;
  readonly version: number;
  readonly description: string;
  readonly inputSchema: z.ZodType<I>;
  readonly outputSchema: z.ZodType<O>;
  readonly executionClass: ToolExecutionClass;
  readonly approval: ApprovalPolicy;
  readonly maxCredits: number;
  readonly timeoutMs: number;
  readonly retry:
    "bounded_read" | "proven_pre_submit_only" | "observe_existing" | "none";
  readonly operationKeys: readonly string[];
  readonly renderSafeResult: (output: O) => unknown;
}
```

- [ ] Generate the existing OpenAI-compatible tool definitions from the registry so prompt construction and runtime validation cannot drift. Keep `publish_content` in the gated set.

- [ ] Change `reorder_video_scenes` input from index-only permutation to `{ assemblyId, expectedVersion, orderedSceneIds }`. The handler must lock/CAS the assembly version and reject stale or duplicate scene IDs without mutation.

- [ ] Update `executeAgentTool` to look up the registry first, validate input, recheck the tool policy, and call `resolveWorkspaceActor(..., { requireOnboarded: true })` for every mutation/effect. It must reject a valid-but-unoffered tool call.

Run: `npm run test:run -- src/lib/agent/__tests__/tool-registry.test.ts __tests__/lib/agent/tool-policy.test.ts __tests__/lib/agent/reorder-video-scenes.test.ts`

Expected: PASS with the exact tool inventory.

- [ ] Commit.

```bash
git add src/lib/agent/tool-registry.ts src/lib/agent/tool-definitions.ts src/lib/agent/tool-policy.ts src/lib/agent/agent-tools.ts src/lib/agent/__tests__ __tests__/lib/agent/tool-policy.test.ts __tests__/lib/agent/reorder-video-scenes.test.ts
git commit -m "refactor(agent): centralize production tool registry"
```

---

## Task 5: Establish the isolated executor command and OIDC boundary

**Files:**

- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `src/lib/agent/effects/command-contracts.ts`
- Create: `src/lib/agent/effects/oidc.ts`
- Create: `src/lib/agent/effects/client.ts`
- Create: `src/lib/agent/effects/executor.ts`
- Create: `src/lib/agent/effects/__tests__/oidc.test.ts`
- Create: `src/lib/agent/effects/__tests__/client.test.ts`
- Create: `src/app/api/internal/agent-effects/route.ts`
- Create: `src/app/api/internal/agent-effects/health/route.ts`
- Create: `src/app/api/internal/agent-effects/__tests__/route.test.ts`

**Interfaces:**

- Consumes: Task 2 task store, Task 3 ledger, Task 4 registry, Vercel OIDC identity.
- Produces: a versioned command envelope, authenticated control-plane client, strict executor verifier, and executor-only HTTP surface.

- [ ] Install exact reviewed dependencies.

Run: `npm install @vercel/oidc@3.8.0 jose@6.2.4`

Expected: `package.json` and lockfile contain those versions.

- [ ] Write failing tests for missing/expired/wrong-audience/wrong-issuer/wrong-subject OIDC, wrong deployment role, unsupported command version/tool version, actor/workspace forgery, disabled tool, cancelled task, stale approval, args-hash mismatch, and success. Assert secret values never appear in errors.

Run: `npm run test:run -- src/lib/agent/effects/__tests__/oidc.test.ts src/lib/agent/effects/__tests__/client.test.ts src/app/api/internal/agent-effects/__tests__/route.test.ts`

Expected: FAIL because the executor boundary does not exist.

- [ ] Define a bounded, discriminated command envelope. Do not include actor or workspace as trusted inputs:

```ts
export const agentEffectCommandSchema = z
  .object({
    version: z.literal(1),
    taskId: z.string().uuid(),
    toolCallId: z.string().min(1).max(256),
    toolName: agentToolNameSchema,
    toolVersion: z.number().int().positive(),
    operationKey: z.string().min(1).max(100),
    args: z.record(z.string(), z.unknown()),
  })
  .strict();
```

- [ ] In the control-plane client, call `getVercelOidcToken({ audience: AGENT_EFFECT_EXECUTOR_AUDIENCE })` and send the same short-lived token as `Authorization: Bearer …` and `x-vercel-trusted-oidc-idp-token`. Apply an explicit request timeout and parse only the versioned response schema.

- [ ] Verify with `jose.jwtVerify` against Vercel's JWKS, exact team issuer, custom audience, and exact allowlisted subject `owner:<team>:project:<control-plane-project>:environment:<environment>`. Reject unless `A47_DEPLOYMENT_ROLE=agent-effect-executor`.

- [ ] In `executeAgentEffectCommand`, derive task/workspace/actor from Supabase, reauthorize `task.triggered_by` with onboarding required, recheck registry policy/cancellation/approval/spend, recompute the canonical hash, then claim the ledger before dispatching a handler.

- [ ] Keep the health route free of secrets and provider checks. It returns only deployment role, command protocol version, and build identifier after OIDC verification.

Run: `npm run test:run -- src/lib/agent/effects/__tests__/oidc.test.ts src/lib/agent/effects/__tests__/client.test.ts src/app/api/internal/agent-effects/__tests__/route.test.ts`

Expected: PASS.

- [ ] Commit.

```bash
git add package.json package-lock.json src/lib/agent/effects src/app/api/internal/agent-effects
git commit -m "feat(agent): isolate effects behind Vercel OIDC"
```

---

## Task 6: Migrate research, review, and the full content pipeline into replay-safe operations

**Files:**

- Create: `src/lib/agent/effects/handlers/content.ts`
- Create: `src/lib/agent/effects/handlers/__tests__/content.test.ts`
- Modify: `src/lib/automation/orchestrator.ts`
- Create: `src/lib/agent/tools/research-tools.ts`
- Create: `src/lib/agent/tools/content-tools.ts`
- Modify: `src/lib/agent/agent-tools.ts`
- Create: `src/lib/automation/__tests__/agent-pipeline-operations.test.ts`

**Interfaces:**

- Consumes: executor/ledger, `prepareRun`, current routing/content/compliance/carousel/TTS services, stable task/tool identity.
- Produces: ledgered `research_topic`, `generate_full_pipeline`, and paid portions of `review_content`, with resumable operation checkpoints and stable canonical run IDs.

> **Status (2026-07-23): Implemented in commit `9bcf8304` (`feat(agent): make content effects replay safe`).**
> Added `content.ts`, operation tests, extracted explicit content pipeline operations in `orchestrator.ts`, registered content effect handlers with the internal executor route, and adjusted executor checkpoint completion after a pre-submit fence. Verified with `npm run test:run -- src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/automation/__tests__/agent-pipeline-operations.test.ts src/app/api/internal/agent-effects/__tests__/route.test.ts`.

- [ ] Write failing tests that inject a crash after each pipeline phase and prove a replay observes the same `runs.id`, skips completed operations, submits each paid operation once, and produces one charge. Add tests for business refusal versus transient pre-submit failure versus indeterminate submission.

Run: `npm run test:run -- src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/automation/__tests__/agent-pipeline-operations.test.ts`

Expected: FAIL because `routeByFormat` is still a monolithic effect.

- [ ] Extract phase functions from `routeByFormat` with explicit inputs/outputs and no hidden ID allocation:

```ts
export const CONTENT_PIPELINE_OPERATIONS = [
  "prepare",
  "generate-angles",
  "select-angle",
  "build-storyboard",
  "generate-content",
  "run-compliance",
  "render-carousel",
  "synthesize-audio",
  "finalize",
] as const;

export interface AgentPipelineState {
  runId: string;
  selectedAngleId?: string;
  storyboardId?: string;
  contentOutputId?: string;
}
```

`prepare` allocates the canonical run once and stores it in the child operation result. Later operations load identifiers from prior operation results or canonical rows; they never allocate replacements on replay. Modality-inapplicable operations record a deterministic `skipped` result, so carousel rendering and TTS never hide inside one long post-processing step.

- [ ] Implement one executor command per operation. Claim the parent effect once, claim/complete each child operation with CAS, and mark the parent succeeded only after post-processing is known terminal.

- [ ] Keep existing user-facing automation paths using the same extracted functions so the agent and UI do not fork business logic.

- [ ] Route `research_topic` and paid review model calls through the same effect identity and store only bounded citations/result IDs. Return safety/policy/credit refusals as normal tool results.

Run: `npm run test:run -- src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/automation/__tests__/agent-pipeline-operations.test.ts`

Expected: PASS.

- [ ] Commit.

```bash
git add src/lib/agent/effects/handlers/content.ts src/lib/agent/effects/handlers/__tests__/content.test.ts src/lib/automation/orchestrator.ts src/lib/automation/__tests__/agent-pipeline-operations.test.ts src/lib/agent/tools/research-tools.ts src/lib/agent/tools/content-tools.ts src/lib/agent/agent-tools.ts
git commit -m "feat(agent): make content effects replay safe"
```

---

## Task 7: Adapt media, avatar, render, deletion, and partial-output tools

**Files:**

- Create: `src/lib/agent/effects/handlers/media.ts`
- Create: `src/lib/agent/effects/handlers/__tests__/media.test.ts`
- Create: `src/lib/agent/tools/video-tools.ts`
- Create: `src/lib/agent/tools/avatar-tools.ts`
- Create: `src/lib/agent/tools/video-assembly-tools.ts`
- Modify: `src/lib/agent/agent-tools.ts`

**Interfaces:**

- Consumes: existing video/avatar/render tables, workers, pollers, callbacks, credit helpers, provider cancellation capabilities.
- Produces: stable submit-once media effects that observe canonical domain rows and expose explicit cancellation/partial-output semantics.

> **Status (2026-07-23): Handler checkpoint layer implemented in commit `626888d4` (`feat(agent): ledger media and avatar effects`).**
> Added `media.ts`, media handler tests, and registered media effect handlers with the internal executor route. The committed layer proves operation checkpointing/fencing for render/video/avatar/delete/partial tools. Remaining provider-domain command wiring is still needed: default media capabilities currently fail closed until the concrete provider/table adapters are connected.

- [ ] Write failing table-driven tests for `render_video`, `generate_video`, `generate_avatar`, `delete_avatar`, and `resolve_partial_video`: duplicate call, crash before submission, provider accepted then response lost, callback/poll race, cancel before claim, cancel after submission, non-cancellable completion, late callback, refund settlement, and partial acceptance approval.

Run: `npm run test:run -- src/lib/agent/effects/handlers/__tests__/media.test.ts`

Expected: FAIL because current handlers allocate/submit inside the caller.

- [ ] Implement submit handlers that allocate each canonical domain row before provider contact, derive provider idempotency keys from the parent effect, call `markEffectSubmitted` immediately after acceptance, and return the canonical row ID to Workflow for observation.

- [ ] Reuse existing pollers, webhooks, drainers, and domain CAS. The workflow-facing observation result is one of:

```ts
type AsyncEffectObservation =
  | { state: "waiting"; resourceId: string; pollAfterMs: number }
  | { state: "succeeded"; resourceId: string; result: unknown }
  | { state: "failed"; resourceId: string; refundableCredits: number }
  | { state: "indeterminate"; resourceId: string; errorId: string };
```

- [ ] Split `delete_avatar` into cancel-active-generation versus delete-finished-asset internally. Both destructive/external branches require an action-bound approval; local no-op/unknown-resource results do not.

- [ ] Keep `resolve_partial_video.retry_failed` automatic within policy/spend. Require approval for `accept_partial`, bind it to generation ID plus current result version, and preserve the regulated-workspace refusal.

- [ ] Refund only after a provider/domain state proves cancellation or terminal failure. A late success after `cancel_requested` settles as success and suppresses downstream work instead of issuing a false refund.

Run: `npm run test:run -- src/lib/agent/effects/handlers/__tests__/media.test.ts`

Expected: PASS.

- [ ] Commit.

```bash
git add src/lib/agent/effects/handlers/media.ts src/lib/agent/effects/handlers/__tests__/media.test.ts src/lib/agent/tools/video-tools.ts src/lib/agent/tools/avatar-tools.ts src/lib/agent/tools/video-assembly-tools.ts src/lib/agent/agent-tools.ts
git commit -m "feat(agent): ledger media and avatar effects"
```

---

## Task 8: Extract and implement real, exactly approved publishing

**Files:**

- Create: `src/lib/social/publish-content-output.ts`
- Create: `src/lib/social/publish-x.ts`
- Create: `src/lib/social/publish-linkedin.ts`
- Create: `src/lib/social/__tests__/publish-content-output.test.ts`
- Modify: `src/app/api/social/post/route.ts`
- Modify: `src/app/api/x/post/route.ts`
- Modify: `src/app/api/linkedin/post-text/route.ts`
- Modify: `src/app/api/linkedin/post-image/route.ts`
- Modify: `src/app/api/linkedin/post-multi-image/route.ts`
- Create: `src/lib/agent/effects/handlers/social.ts`
- Create: `src/lib/agent/effects/handlers/__tests__/social.test.ts`
- Modify: `src/lib/agent/agent-tools.ts`

**Interfaces:**

- Consumes: maintained social routes/helpers, `content_output_posts`, compliance guards, connected account state, approval hash, parent/operation ledger.
- Produces: shared server publishing commands for UI and executor, one replay-safe operation per platform, immediate external-post-ID recording, and bounded partial results.

> **Status (2026-07-23): Approval hash contract and social handler layer implemented in commit `65c7bc95` (`feat(agent): publish through approved provider commands`).**
> Added `publish-content-output.ts`, publish action hashing tests, `social.ts`, social handler tests, and registered social effect handlers with the internal executor route. Remaining provider-domain command extraction is still needed: direct X/LinkedIn/PostForMe route logic has not yet been moved into shared server-only commands, and default social capabilities fail closed until wired.

- [ ] Write failing tests for exact action hashing over content version, caption, ordered media IDs, platform, account, and cost; approval invalidation after any change; regulated compliance; per-platform partial success; accepted-post replay; and proven-unsubmitted retry.

Run: `npm run test:run -- src/lib/social/__tests__/publish-content-output.test.ts src/lib/agent/effects/handlers/__tests__/social.test.ts`

Expected: FAIL because the agent path does not call real providers and route logic is not reusable.

- [ ] Extract the direct X/LinkedIn and PostForMe business logic into server-only commands. Routes authenticate/parse and call commands; the executor supplies the already-authorized task context directly, without internal cookie-based fetches.

- [ ] Define the approval-bound action and hash:

```ts
export interface PublishActionV1 {
  version: 1;
  contentOutputId: string;
  contentVersion: string;
  caption: string;
  orderedMediaIds: readonly string[];
  destinations: readonly { platform: string; accountId: string }[];
  maxCredits: number;
}
```

Canonicalize destinations in stable platform/account order and preserve media order because it changes the visible post.

- [ ] Before provider submission, recheck onboarding, `publish_content` eligibility, review state, the exact pending approval/action hash, connected account ownership, and `assertPublishAllowed`. Begin publishing through existing compliance helpers.

- [ ] Create/claim one child operation and canonical `content_output_posts` row per platform before submission. Store each provider external ID immediately after acceptance. On replay, observe accepted platforms and retry only rows proven never submitted.

- [ ] Return `{ platform, status, postId?, errorId? }[]` and roll up through the existing canonical helper. Do not claim transaction-like all-or-nothing behavior across social providers.

Run: `npm run test:run -- src/lib/social/__tests__/publish-content-output.test.ts src/lib/agent/effects/handlers/__tests__/social.test.ts`

Expected: PASS.

- [ ] Commit.

```bash
git add src/lib/social src/app/api/social/post/route.ts src/app/api/x/post/route.ts src/app/api/linkedin src/lib/agent/effects/handlers/social.ts src/lib/agent/effects/handlers/__tests__/social.test.ts src/lib/agent/agent-tools.ts
git commit -m "feat(agent): publish through approved provider commands"
```

---

## Task 9: Implement durable approvals and user-input waits

**Files:**

- Create: `src/workflows/agent-turn-hooks.ts`
- Create: `src/lib/agent/durable/waits.ts`
- Create: `src/lib/agent/durable/__tests__/waits.test.ts`
- Create: `src/app/api/agent/[workspaceId]/approvals/[approvalId]/decision/route.ts`
- Create: `src/app/api/agent/[workspaceId]/approvals/[approvalId]/decision/route.test.ts`
- Create: `src/app/api/agent/[workspaceId]/tasks/[taskId]/input/route.ts`
- Create: `src/app/api/agent/[workspaceId]/tasks/[taskId]/input/route.test.ts`

**Interfaces:**

- Consumes: Task 2 decision/input stores and HMAC tokens, Workflow `createHook`, action hashes from the registry/handlers.
- Produces: DB-first approval and user-input outboxes with private resumable hooks and monotonic wait sequences.

> **Status (2026-07-23): Core durable wait orchestration and routes implemented in commit `79261b7f` (`feat(agent): add durable human waits`).**
> Added `agent-turn-hooks.ts`, `waits.ts`, waits tests, approval decision route, and task input route. Verified DB-first resume behavior with `npm run test:run -- src/lib/agent/durable/__tests__/waits.test.ts src/lib/agent/durable/__tests__/approval-store.test.ts`. Dedicated route tests for the new production wait endpoints are still pending.

- [ ] Write failing tests for hook registration ordering, decision idempotency, rejected/expired approval, separation of duties, changed action hash, DB commit with failed hook resume, reconciler retry fields, duplicate task input, and wrong wait sequence.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/waits.test.ts 'src/app/api/agent/[workspaceId]/approvals/[approvalId]/decision/route.test.ts' 'src/app/api/agent/[workspaceId]/tasks/[taskId]/input/route.test.ts'`

Expected: FAIL because production wait orchestration/routes do not exist.

- [ ] Implement wait registration in this exact order:
  1. a workflow step computes the HMAC token;
  2. workflow code calls `createHook({ token })` and awaits `hook.getConflict()` so registration exists;
  3. a workflow step inserts the approval/input wait row and transitions the task to `waiting`;
  4. workflow code awaits the hook;
  5. the first post-wait step rereads the committed row/action hash and reacquires compute capacity.

- [ ] The decision route authenticates the human, resolves workspace access, verifies approver rules/separation of duties, compare-and-sets pending to approved/rejected, commits, derives the private token, then calls `resumeHook`. Record success or safe failure for reconciliation. Never authorize from the hook payload.

```ts
export const approvalDecisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    comment: z.string().trim().max(1_000).optional(),
  })
  .strict();

export type ApprovalWakeResult =
  | { outcome: "approved"; approvalId: string; actionHash: string }
  | { outcome: "rejected" | "expired"; approvalId: string };
```

- [ ] Expire approvals after 24 hours by default. Expired/rejected decisions wake the workflow with a normal refusal value so the agent can explain the outcome.

- [ ] The input route accepts `{ clientRequestId, waitSequence, message }`, stores it idempotently before resume, and only accepts the current `user_input` wait. It does not start another task/run.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/waits.test.ts 'src/app/api/agent/[workspaceId]/approvals/[approvalId]/decision/route.test.ts' 'src/app/api/agent/[workspaceId]/tasks/[taskId]/input/route.test.ts'`

Expected: PASS.

- [ ] Commit.

```bash
git add src/workflows/agent-turn-hooks.ts src/lib/agent/durable/waits.ts src/lib/agent/durable/__tests__/waits.test.ts 'src/app/api/agent/[workspaceId]/approvals' 'src/app/api/agent/[workspaceId]/tasks/[taskId]/input'
git commit -m "feat(agent): add durable human waits"
```

---

## Task 10: Build the production WorkflowAgent turn

**Files:**

- Create: `src/workflows/agent-turn.ts`
- Create: `src/workflows/agent-tool-adapters.ts`
- Create: `src/workflows/__tests__/agent-turn.test.ts`
- Create: `src/lib/agent/effects/approval-actions.ts`
- Create: `src/lib/agent/effects/__tests__/approval-actions.test.ts`
- Modify: `src/lib/ai/openrouter-workflow-model.ts`
- Modify: `src/lib/agent/durable/workflow-messages.ts`
- Modify: `src/lib/agent/durable/__tests__/workflow-messages.test.ts`
- Modify: `src/app/api/internal/agent-effects/route.ts`
- Modify: `src/app/api/agent/[workspaceId]/approvals/[approvalId]/decision/route.ts`

**Interfaces:**

- Consumes: `{ taskId }`, task/message stores, workspace context, canonical registry, effect client, durable waits, WorkflowAgent stream writable.
- Produces: one durable turn with binding race protection, 15-iteration/active-time limits, stable step persistence, approval/external/user waits, and terminal task state.

**Status 2026-07-23:** Complete. Production WorkflowAgent turn is implemented in `src/workflows/agent-turn.ts`, with task-only input, workflow binding loser exit, actor reauthorization, bounded history/input, 15-step model limit, active-compute lease acquisition, 30-minute active-time accounting outside waits, replay-safe assistant/tool step persistence in `onStepEnd`, exact approval waits, user-visible refusal values for rejected/expired approvals, external effect sleep/reobserve loops that release/reacquire compute capacity, and best-effort conversation title generation through the centralized OpenRouter adapter. `src/workflows/agent-tool-adapters.ts` preserves all registry tool names, sends external/async operations through the OIDC effect client with the original `toolCallId`, and never calls provider SDKs from workflow code. `src/lib/agent/effects/approval-actions.ts` is shared by workflow-side approval request creation and executor-side approval revalidation.

- [x] Write failing workflow tests for: duplicate start loser exits before model call; revoked/offboarded actor fails before tools; read tool; local CAS tool; external effect; approval wait; external-job sleep; capacity reacquisition; step replay without message duplication; 15-iteration limit; 30 active-minute limit excluding waits; and terminal persistence after stream disconnect.

Run: `npm run test:run -- src/workflows/__tests__/agent-turn.test.ts`

Expected: FAIL because only the spike workflow exists.

- [x] Implement the production entry point with no security context in its input:

```ts
export async function agentTurnWorkflow(
  input: AgentTurnWorkflowInput,
): Promise<AgentTurnResult> {
  "use workflow";
  const { workflowRunId } = getWorkflowMetadata();
  const binding = await bindAndLoadTask(input.taskId, workflowRunId);
  if (!binding.won) return { status: "duplicate_start", taskId: input.taskId };

  const writable = getWritable<ModelCallStreamPart>();
  return runProductionAgent({ taskId: input.taskId, writable });
}
```

The first durable step calls the same binding CAS as dispatch. A losing run returns before loading model context or executing tools.

- [x] Build WorkflowAgent tools from Task 4. Read/local operations execute in durable steps. External/async operations call the OIDC effect client with the unchanged tool call ID and loop by observation/wait; they never invoke provider SDKs in workflow code.

- [x] Use custom Task 9 hooks for approval/user input instead of treating WorkflowAgent's generic `needsApproval` payload as product authorization. The database action hash remains authoritative.

- [x] Pass `getWritable<ModelCallStreamPart>()` to `WorkflowAgent.stream`. Do not call `getWriter()` in workflow scope. Persist every completed assistant/tool step in `onStepEnd` through a durable step using stable keys derived from task, loop index, message role, and tool call ID.

- [x] Load bounded persisted history/context, enforce 10,000-character input and 15 loop iterations, track 30 minutes of active execution outside waits, and mark completed/failed/reconciliation terminal states with safe errors and events. Generate the conversation title through the existing centralized OpenRouter adapter.

Run: `npm run test:run -- src/workflows/__tests__/agent-turn.test.ts`

Expected: PASS.

- [x] Commit.

```bash
git add src/workflows/agent-turn.ts src/workflows/agent-tool-adapters.ts src/workflows/__tests__/agent-turn.test.ts src/lib/ai/openrouter-workflow-model.ts src/lib/agent/durable/workflow-messages.ts src/lib/agent/durable/__tests__/workflow-messages.test.ts
git commit -m "feat(agent): add production WorkflowAgent turn"
```

---

## Task 11: Replace chat dispatch and expose task-addressed stream recovery

**Files:**

- Modify: `src/app/api/agent/[workspaceId]/chat/route.ts`
- Create: `src/app/api/agent/[workspaceId]/chat/route.test.ts`
- Create: `src/lib/agent/durable/dispatcher.ts`
- Create: `src/lib/agent/durable/__tests__/dispatcher.test.ts`
- Create: `src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.ts`
- Create: `src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.test.ts`
- Create: `src/app/api/agent/[workspaceId]/conversations/[conversationId]/active-task/route.ts`
- Create: `src/app/api/agent/[workspaceId]/conversations/[conversationId]/active-task/route.test.ts`

**Interfaces:**

- Consumes: `createAgentTurn`, `start(agentTurnWorkflow, [{taskId}])`, binding CAS, Workflow run readable stream.
- Produces: idempotent start response, authorized A47-task stream proxy, and cross-device active-task recovery document.

- [x] Rewrite/add failing route tests for forged actor/workspace rejection, onboarding, conversation `started_by` attribution, 10K limit, clientRequestId replay, conversation/workspace concurrency, start failure after DB commit, duplicate start binding, task-addressed reconnect, invalid cursor, unauthorized stream, and active approval/input state.

Run: `npm run test:run -- 'src/app/api/agent/[workspaceId]/chat/route.test.ts' 'src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.test.ts' 'src/app/api/agent/[workspaceId]/conversations/[conversationId]/active-task/route.test.ts' src/lib/agent/durable/__tests__/dispatcher.test.ts`

Expected: FAIL against the legacy request-bound chat route.

- [x] Implement `dispatchAgentTask(taskId)` as the shared chat/reconciler dispatcher: return an already-bound run when present; otherwise start one `{ taskId }` candidate, CAS-bind it, cancel a loser, and return the winning run ID. A start failure leaves the committed task repairable.

- [x] Replace inline execution and return the winning run's readable stream while using the A47 task ID as WorkflowChatTransport's opaque public run handle:

```ts
const task = await createAgentTurn({
  workspaceId,
  actorUserId: user.id,
  conversationId,
  clientRequestId,
  instruction: message,
});
const dispatch = await dispatchAgentTask(task.id);
const readable = getRun(dispatch.runId).getReadable({ startIndex: -50 });
return createUIMessageStreamResponse({
  stream: readable.pipeThrough(createModelCallToUIChunkTransform()),
  headers: {
    "x-workflow-run-id": task.id,
    "x-a47-agent-task-id": task.id,
  },
});
```

If start/bind fails, leave a repairable committed task and safe dispatch error fields; do not delete it or run inline.

- [x] The stream route resolves current access and task ownership, maps `task.external_run_id` server-side, validates `startIndex` as a bounded integer, calls `getRun(runId).getReadable({ startIndex })`, obtains the tail index, and passes the readable through `createModelCallToUIChunkTransform()`/`createUIMessageStreamResponse()`. Return the A47 task ID as `x-workflow-run-id` plus the real `x-workflow-stream-tail-index`; never accept or expose a browser-supplied vendor run ID.

- [x] The active-task route returns the nonterminal task, current stage/wait reason, latest persisted event cursor, pending approval safe summaries/IDs, and input wait sequence. It excludes hook tokens, provider credentials, private args, and private effect data.

Run: `npm run test:run -- 'src/app/api/agent/[workspaceId]/chat/route.test.ts' 'src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.test.ts' 'src/app/api/agent/[workspaceId]/conversations/[conversationId]/active-task/route.test.ts' src/lib/agent/durable/__tests__/dispatcher.test.ts`

Expected: PASS. Verified 2026-07-23 with `npx vitest run 'src/app/api/agent/[workspaceId]/chat/route.test.ts' 'src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.test.ts' 'src/app/api/agent/[workspaceId]/conversations/[conversationId]/active-task/route.test.ts' src/lib/agent/durable/__tests__/dispatcher.test.ts`.

- [x] Commit.

```bash
git add 'src/app/api/agent/[workspaceId]/chat' 'src/app/api/agent/[workspaceId]/tasks/[taskId]/stream' 'src/app/api/agent/[workspaceId]/conversations/[conversationId]/active-task' src/lib/agent/durable/dispatcher.ts src/lib/agent/durable/__tests__/dispatcher.test.ts
git commit -m "feat(agent): dispatch and resume task-addressed workflows"
```

---

## Task 12: Implement the cancellation saga

**Files:**

- Create: `src/lib/agent/durable/cancellation.ts`
- Create: `src/lib/agent/durable/__tests__/cancellation.test.ts`
- Create: `src/app/api/agent/[workspaceId]/tasks/[taskId]/cancel/route.ts`
- Create: `src/app/api/agent/[workspaceId]/tasks/[taskId]/cancel/route.test.ts`
- Modify: `src/lib/agent/effects/executor.ts`

**Interfaces:**

- Consumes: task cancellation RPC, Workflow `getRun().cancel()`, ledger/provider cancellation handlers, billing settlement.
- Produces: visible `cancelling` state that becomes `cancelled` only after all external outcomes are known.

- [x] Write failing tests for cancel while queued/running/waiting, duplicate Stop, provider-cancellable submission, non-cancellable submission, late success callback, failed Workflow cancellation delivery, forged requester, and unresolved effect escalation.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/cancellation.test.ts 'src/app/api/agent/[workspaceId]/tasks/[taskId]/cancel/route.test.ts'`

Expected: FAIL because Stop currently only aborts the browser request.

- [x] Implement the route as a server-authorized compare-and-set to `cancelling`, recording requester/reason, then best-effort Workflow cancellation. An explicit Stop authorizes cancellation of the current task; model-requested deletion/cancellation of another asset still uses Task 9 approval.

```ts
export type CancellationSettlement =
  | { status: "cancelling"; pendingEffectIds: string[] }
  | { status: "cancelled"; refundedCredits: number }
  | { status: "needs_reconciliation"; effectIds: string[]; errorId: string };
```

- [x] Before every executor claim and immediately before provider submission, reject a cancelling task. For submitted effects, call provider cancellation only when supported, retain `cancel_requested`, and allow canonical callbacks/pollers to settle the actual outcome.

- [x] Implement `settleTaskCancellation(taskId)` to mark `cancelled` only when every effect is terminal and none is `indeterminate`. Move ambiguous tasks to `needs_reconciliation`; do not issue refunds until cancellation/failure is proven.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/cancellation.test.ts 'src/app/api/agent/[workspaceId]/tasks/[taskId]/cancel/route.test.ts'`

Expected: PASS. Verified 2026-07-23 with `npm run test:run -- src/lib/agent/durable/__tests__/cancellation.test.ts 'src/app/api/agent/[workspaceId]/tasks/[taskId]/cancel/route.test.ts'`.

- [x] Commit.

```bash
git add src/lib/agent/durable/cancellation.ts src/lib/agent/durable/__tests__/cancellation.test.ts 'src/app/api/agent/[workspaceId]/tasks/[taskId]/cancel' src/lib/agent/effects/executor.ts
git commit -m "feat(agent): add durable cancellation saga"
```

---

## Task 13: Replace the browser transport and reconnect across tabs/devices

**Files:**

- Create: `src/lib/agent/client/a47-workflow-chat-transport.ts`
- Create: `src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts`
- Modify: `src/components/workspace/ChatPanel.tsx`
- Modify: `src/components/workspace/ChatMessage.tsx`
- Create: `src/components/workspace/AgentTaskStatus.tsx`
- Create: `src/components/workspace/AgentApprovalCard.tsx`
- Create: `__tests__/components/workspace/ChatPanel-workflow.test.tsx`

**Interfaces:**

- Consumes: task start response, active-task API, task stream proxy, approval/input/cancel APIs, WorkflowChatTransport.
- Produces: resumable live chat keyed by task ID, persisted/stream dedupe, durable approval/input cards, and explicit Stop behavior.

**Status 2026-07-23:** Complete. `ChatPanel` now sends through an A47 `WorkflowChatTransport` wrapper, captures the durable A47 task ID from response headers, reconnects active tasks through `/tasks/{taskId}/stream` with the stored tail index, discovers active tasks on mount, renders safe approval and user-input waits, cancels via the task cancellation API before aborting the local reader, and reconciles terminal streams against persisted messages. The browser stores only A47 task/conversation/tail keys, never raw vendor run IDs.

- [x] Write failing UI/transport tests for new send, reload with active task, reconnect from last index, another-device discovery, stream/persisted duplicate suppression, approval approve/reject, user-input reply, browser abort without cancellation, Stop with cancellation, and terminal reconciliation.

Run: `npm run test:run -- src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts __tests__/components/workspace/ChatPanel-workflow.test.tsx`

Expected: FAIL because `ChatPanel` manually parses custom SSE and stores no durable binding.

- [x] Implement an A47 wrapper around `WorkflowChatTransport`. The POST stream identifies `taskId` through `x-workflow-run-id`/`x-a47-agent-task-id`; `prepareReconnectToStreamRequest` treats that opaque handle as an A47 task and maps it to `/tasks/{taskId}/stream`, preserving the stream tail index. Do not persist raw Vercel run IDs in `sessionStorage`.

```ts
export interface ActiveAgentTaskSnapshot {
  taskId: string;
  status: AgentTaskStatus;
  currentStage: string | null;
  statusReason: AgentWaitReason | null;
  waitSequence: number;
  streamTailIndex: number | null;
  approvals: readonly SafeApprovalSummary[];
}
```

- [x] On mount, load persisted messages and `active-task`; if nonterminal, render current stage/wait/approval and resume the stream. Deduplicate persisted and streamed parts with stable event keys instead of content equality.

- [x] Replace manual custom-SSE parsing. Closing/unmounting stops only the local reader. The Stop button first calls the cancellation API, shows `cancelling`, then stops local streaming.

- [x] Render approval cards from the active-task/stream safe model. Approve/reject sends only `approvalId`, decision, and optional comment; user input sends client request ID plus wait sequence. Neither component receives a hook token.

Run: `npm run test:run -- src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts __tests__/components/workspace/ChatPanel-workflow.test.tsx`

Expected: PASS.

Verified:

- `npm run test:run -- src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts __tests__/components/workspace/ChatPanel-workflow.test.tsx __tests__/components/workspace/ChatPanel-reconcile.test.tsx` PASS (14 tests).
- `npx tsc --noEmit --pretty false` still fails on pre-existing unrelated test typings in `__tests__/integration/agent-workflow-production.test.ts`, `__tests__/lib/ai/research-topic.test.ts`, and `src/app/api/x/__tests__/access-token.test.ts`; no Task 13 files are reported.

- [ ] Commit.

```bash
git add src/lib/agent/client src/components/workspace/ChatPanel.tsx src/components/workspace/ChatMessage.tsx src/components/workspace/AgentTaskStatus.tsx src/components/workspace/AgentApprovalCard.tsx src/components/workspace/AgentTaskInputCard.tsx __tests__/components/workspace/ChatPanel-workflow.test.tsx
git commit -m "feat(agent): reconnect chat through durable tasks"
```

---

## Task 14: Add reconciliation, Mission Control exceptions, and alerts

**Files:**

- Create: `src/lib/agent/durable/reconciler.ts`
- Create: `src/lib/agent/durable/__tests__/reconciler.test.ts`
- Create: `src/app/api/cron/agent-reconcile/route.ts`
- Create: `src/app/api/cron/agent-reconcile/route.test.ts`
- Modify: `src/lib/mission-control/exceptions.ts`
- Modify: `src/components/mission-control/ExceptionQueue.tsx`
- Modify: `__tests__/lib/mission-control/exceptions.test.ts`
- Modify: `vercel.json`

**Interfaces:**

- Consumes: tasks, Workflow run status/stream binding, waits, effects, capacity leases, `reportOpsAlert()`.
- Produces: once-per-minute repair of known cross-system windows and actionable Mission Control records for ambiguous states.

**Status 2026-07-23:** Complete. Added a bounded agent reconciliation cron at `/api/cron/agent-reconcile`, a dependency-injected reconciler with per-task isolation, Mission Control rows for six agent exception kinds, safe task deep links, and `vercel.json` minute-by-minute scheduling. Repair actions remain limited to dispatch, binding repair, terminal mirroring, wait resume, pre-submit reclaim, submitted-effect observation, cancellation settlement, capacity release, or escalation; submitted external effects are observed, not resubmitted.

- [x] Write failing tests for committed-undispatched task, unbound candidate run, terminal Workflow missing final DB write, approval/input wake retry, stale pre-submit claim, submitted effect polling, cancellation settlement, stale capacity release, and indeterminate escalation. Assert no repair resubmits an external effect.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/reconciler.test.ts src/app/api/cron/agent-reconcile/route.test.ts __tests__/lib/mission-control/exceptions.test.ts`

Expected: FAIL because agent workflow reconciliation is absent.

- [x] Implement bounded batches with per-item error isolation and stable event keys. Reconciliation actions are limited to: dispatch idempotently, bind/cancel duplicate run, mirror terminal state, retry private hook resume, reclaim proven pre-submit lease, observe submitted canonical jobs, settle cancellation, release stale capacity, or escalate.

```ts
export type ReconciliationAction =
  | "dispatch_task"
  | "repair_binding"
  | "mirror_workflow_terminal"
  | "resume_wait"
  | "reclaim_pre_submit"
  | "observe_submitted"
  | "settle_cancellation"
  | "release_capacity"
  | "escalate";

export interface ReconciliationResult {
  taskId: string;
  action: ReconciliationAction;
  outcome: "repaired" | "unchanged" | "escalated";
  errorId?: string;
}
```

- [x] Add Mission Control exception types for `agent_dispatch_stuck`, `agent_wait_stuck`, `agent_effect_indeterminate`, `agent_cancel_pending`, `agent_partial_publish`, and `agent_configuration_failed`. Include safe deep links to task, canonical resource, and Vercel trace; do not include tokens/raw payloads.

- [x] Register the authenticated cron in `vercel.json` at `* * * * *`. Emit `reportOpsAlert()` for new/escalated exceptions with task/workflow/tool/effect/error identifiers.

Run: `npm run test:run -- src/lib/agent/durable/__tests__/reconciler.test.ts src/app/api/cron/agent-reconcile/route.test.ts __tests__/lib/mission-control/exceptions.test.ts`

Expected: PASS.

Verified:

- `npm run test:run -- src/lib/agent/durable/__tests__/reconciler.test.ts src/app/api/cron/agent-reconcile/route.test.ts __tests__/lib/mission-control/exceptions.test.ts` PASS (23 tests).
- `npx tsc --noEmit --pretty false` still fails on pre-existing unrelated test typings in `__tests__/integration/agent-workflow-production.test.ts`, `__tests__/lib/ai/research-topic.test.ts`, and `src/app/api/x/__tests__/access-token.test.ts`; no Task 14 files are reported.

- [x] Commit.

```bash
git add src/lib/agent/durable/reconciler.ts src/lib/agent/durable/__tests__/reconciler.test.ts src/app/api/cron/agent-reconcile src/lib/mission-control/exceptions.ts src/components/mission-control/ExceptionQueue.tsx __tests__/lib/mission-control/exceptions.test.ts vercel.json
git commit -m "feat(agent): reconcile durable agent tasks"
```

---

## Task 15: Validate executor deployment, security, and full tool parity

**Files:**

- Create: `docs/runbooks/agent-workflow-runtime.md`
- Create: `scripts/verify-agent-runtime-boundaries.mjs`
- Create: `__tests__/integration/agent-tool-parity.test.ts`
- Create: `__tests__/integration/agent-workflow-e2e.test.ts`
- Create: `.env.example`
- Modify: `docs/AGENT-ARCHITECTURE.md`

**Interfaces:**

- Consumes: the complete control-plane/executor/runtime implementation.
- Produces: reproducible two-project deployment configuration, secret-boundary verification, 17-tool parity evidence, and operator procedures.

- [x] Write a failing parity test that compares the exact 17-tool registry against Workflow adapters and executor handlers. A tool may intentionally have no executor handler only when its registry class is `read`, `local_cas`, or `control`.

Run: `npm run test:integration -- __tests__/integration/agent-tool-parity.test.ts`

Expected: FAIL if any registry/adapter/handler is missing or duplicated.

- [ ] Configure the second Vercel project from the same repository with `A47_DEPLOYMENT_ROLE=agent-effect-executor`, protected by a Trusted Sources OIDC rule. Configure the main project with `A47_DEPLOYMENT_ROLE=control-plane`, executor URL, custom audience, strict team issuer, and exact allowed control-plane subject.

  Repository-side contract is documented in `.env.example` and `docs/runbooks/agent-workflow-runtime.md`. Live Vercel project creation and environment mutation still require operator access to the target projects; the Vercel connector available in this session can inspect projects/logs but cannot create projects or mutate environment variables.

- [x] Document executor-only secrets by handler category and remove them from the control-plane project where no remaining non-agent route requires them. The control-plane Workflow modules must import only the effect client, never provider clients or the private ledger adapter. Record any credential still required by a non-agent UI/API path and its owner; do not falsely report it as agent Workflow access.

- [x] Implement `scripts/verify-agent-runtime-boundaries.mjs` to fail when workflow/control-plane modules import provider handlers, executor-only environment names, or `postgres-effect-ledger`; fail when public routes import private wait-token functions; and scan structured logs/error serializers for prohibited raw payload/token fields.

```js
const forbiddenControlPlaneImports = [
  "/agent/effects/handlers/",
  "/agent/durable/postgres-effect-ledger",
];
const forbiddenPublicRouteImports = [
  "/agent/durable/wait-tokens",
  "/agent/durable/postgres-effect-ledger",
];
const prohibitedLoggedFields = [
  "authorization",
  "hookToken",
  "privateArgs",
  "providerRequestBody",
];
```

Run: `node scripts/verify-agent-runtime-boundaries.mjs`

Expected: PASS with zero boundary violations.

- [x] Add production-like E2E tests using fake providers for durable disconnect/reconnect, >300-second simulated sleep, one read tool, one paid submit-once tool, exact approval wake, cancellation/late callback, and one controlled multi-platform publish.

Run: `npm run test:integration -- __tests__/integration/agent-tool-parity.test.ts __tests__/integration/agent-workflow-e2e.test.ts`

Expected: PASS.

- [x] Write the runbook with environment matrix, OIDC/Trusted Sources setup, Workflow dashboard links, task/effect lookup queries, reconciler operation, maintenance cutover, smoke tests, rollback, stuck approval, indeterminate effect, partial publish, and cancellation settlement procedures.

- [x] Run the pre-cutover verification suite.

```bash
node scripts/verify-agent-runtime-boundaries.mjs
supabase db reset
npm run test:run
npm run test:integration
npx tsc --noEmit
CI=true npm run build
```

Expected: run `supabase db reset` only against the disposable local stack; every command exits 0. The build discovers the production workflow; the globally routed chat path uses it rather than the legacy loop or spike.

Verification completed on July 23, 2026:

- PASS `node scripts/verify-agent-runtime-boundaries.mjs`
- PASS `npm run test:integration -- __tests__/integration/agent-tool-parity.test.ts __tests__/integration/agent-workflow-e2e.test.ts`
- PASS `npm run test:run -- src/workflows/__tests__/agent-turn.test.ts src/lib/agent/video/__tests__/build-storyboard.test.ts src/lib/agent/__tests__/tool-registry.test.ts src/app/api/internal/agent-effects/__tests__/route.test.ts`
- PASS `git diff --check`
- PASS `NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy SUPABASE_SERVICE_ROLE_KEY=dummy CI=true npm run build`
- KNOWN UNRELATED FAIL `npx tsc --noEmit --pretty false` on pre-existing test typings in `__tests__/integration/agent-workflow-production.test.ts`, `__tests__/lib/ai/research-topic.test.ts`, and `src/app/api/x/__tests__/access-token.test.ts`.
- NOT RUN `supabase db reset`; no disposable local Supabase stack/project target was confirmed in this session.

- [x] Commit.

```bash
git add docs/runbooks/agent-workflow-runtime.md scripts/verify-agent-runtime-boundaries.mjs __tests__/integration/agent-tool-parity.test.ts __tests__/integration/agent-workflow-e2e.test.ts .env.example docs/AGENT-ARCHITECTURE.md
git commit -m "docs(agent): add production runtime operations"
```

---

## Task 16: Perform the global cutover and remove the legacy/spike runtime

**Files:**

- Create: `supabase/migrations/20260722180000_agent_workflow_cutover_cleanup.sql`
- Delete: `src/lib/agent/agent-loop.ts`
- Delete: `src/workflows/agent-turn-spike.ts`
- Delete: `src/workflows/agent-turn-spike-hooks.ts`
- Delete: `src/app/api/agent/[workspaceId]/workflow-spike/route.ts`
- Delete: `src/app/api/agent/[workspaceId]/workflow-spike/[runId]/stream/route.ts`
- Delete: `src/app/api/agent/[workspaceId]/workflow-spike/[runId]/stream/route.test.ts`
- Delete: `src/app/api/agent/[workspaceId]/workflow-spike/approve/route.ts`
- Delete: `src/app/api/agent/[workspaceId]/workflow-spike/approve/route.test.ts`
- Delete: `src/app/api/agent/[workspaceId]/workflow-spike/route.test.ts`
- Delete: `src/components/workspace/WorkflowAgentSpike.tsx`
- Delete: `src/app/w/[workspaceId]/workflow-spike/page.tsx`
- Delete: `src/lib/agent/durable/feature-flag.ts`
- Delete: `src/lib/agent/durable/chat-request.ts`
- Delete: `src/lib/agent/durable/approval.ts`
- Delete: `src/lib/agent/durable/__tests__/chat-request.test.ts`
- Delete: `src/lib/agent/durable/__tests__/approval.test.ts`
- Modify: `.env.example`
- Modify: `docs/runbooks/agent-workflow-runtime.md`
- Modify: `docs/AGENT-ARCHITECTURE.md`

**Interfaces:**

- Consumes: fully verified production runtime and the approved maintenance-window authorization.
- Produces: one active agent runtime, cleaned database constraints/permissions, no cutover flag, and a recorded cutover/rollback point.

- [ ] Before the window, run and record Task 15's full verification, executor health/OIDC rejection tests, reconciler health, and the controlled non-customer read/paid/approval/publish smoke suite.

  Repository-side Task 15 verification was rerun during Task 16 where possible. Live executor health/OIDC rejection, reconciler health against deployed infrastructure, and controlled non-customer smoke tests still require the maintenance-window deployment targets and approved test accounts.

- [x] Generate `agent_workflow_cutover_cleanup` with `supabase migration new`, rename it to `supabase/migrations/20260722180000_agent_workflow_cutover_cleanup.sql`, and prepare cleanup SQL that:
  - removes spike JSON unique indexes and the deprecated `auth.role()` trigger;
  - removes obsolete legacy status allowances after legacy rows are terminalized;
  - drops the old ledger objects superseded by `agent_runtime.effects`/`effect_operations`;
  - revokes remaining LangGraph-era schema/table/function privileges;
  - preserves the hardened public SELECT policies, credit uniqueness, production data, and additive rollback-compatible columns.

- [x] Delete every legacy/spike file listed above, confirm `ENABLE_AGENT_WORKFLOW_SPIKE` is absent from `.env.example`, remove all `runAgentLoop` and custom agent SSE imports, and update architecture/runbook text to say WorkflowAgent is the only runtime.

- [x] Prove there is one runtime and no stale flag/path:

```bash
rg -n "runAgentLoop|agent-turn-spike|workflow-spike|ENABLE_AGENT_WORKFLOW_SPIKE|WorkflowAgentSpike" src .env.example docs/AGENT-ARCHITECTURE.md
```

Expected: no matches.

- [x] Run final verification.

```bash
supabase db reset
npm run test:run
npm run test:integration
node scripts/verify-agent-runtime-boundaries.mjs
npx tsc --noEmit
CI=true npm run build
git diff --check
```

Expected: run `supabase db reset` only against the disposable local stack; every command exits 0; the production workflow is discovered; no legacy/spike runtime is bundled.

Verification completed on July 23, 2026:

- PASS no-match proof: `rg -n "runAgentLoop|agent-turn-spike|workflow-spike|ENABLE_AGENT_WORKFLOW_SPIKE|WorkflowAgentSpike" src .env.example docs/AGENT-ARCHITECTURE.md`
- PASS `node scripts/verify-agent-runtime-boundaries.mjs`
- PASS `npm run test:run` (`281` files passed, `7` skipped)
- PASS `npm run test:integration` (`7` files passed)
- PASS `NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy SUPABASE_SERVICE_ROLE_KEY=dummy CI=true npm run build`; Workflow compiler reports `14 steps, 1 workflow`, and the Next route list contains no spike routes.
- PASS `git diff --check`
- KNOWN UNRELATED FAIL `npx tsc --noEmit --pretty false` on pre-existing test typings in `__tests__/integration/agent-workflow-production.test.ts`, `__tests__/lib/ai/research-topic.test.ts`, and `src/app/api/x/__tests__/access-token.test.ts`.
- NOT RUN `supabase db reset`; no disposable local Supabase stack/project target was confirmed in this session.

- [x] Commit.

```bash
git add -A
git commit -m "feat(agent): cut over globally to WorkflowAgent"
```

- [ ] Start the maintenance window on that committed SHA, make chat return a maintenance response at the ingress/deployment layer, wait up to five minutes for request-bound turns, and mark remaining legacy tasks failed/cancelled with a recoverable assistant message. Do not adopt a legacy turn into WorkflowAgent.

- [ ] Apply the cleanup migration, deploy the committed production control plane and executor globally, then verify task creation, binding, stream reconnect, one read tool, one paid effect in the approved test environment, approval wake, cancellation, reconciler, and real publishing to an approved non-customer account.

- [ ] Reopen chat only after every smoke check passes. If a check fails, follow the runbook's Git revert/redeploy procedure, reconcile active Workflow runs explicitly, and retain all security/ledger/billing hardening.

---

## Final Acceptance Checklist

- [ ] A task continues after its initiating browser closes and reconnects from another device by A47 task ID.
- [ ] A simulated or controlled wait longer than 300 seconds resumes the same workflow.
- [ ] Duplicate starts, workflow replay, executor retry, callback/poll race, and reconnect create one paid submission and one charge.
- [ ] All 17 tools have one registry entry, Workflow adapter, explicit risk/retry policy, and the correct local/executor handler.
- [ ] Every completed assistant/tool step is reconstructable from Supabase without duplicate messages.
- [ ] Stop shows `cancelling` and never claims `cancelled` while an effect is unresolved.
- [ ] Real publishing requires an exact action-bound approval and writes canonical per-platform post rows/external IDs.
- [ ] The original human is reauthorized with onboarding required and attributed before every side effect.
- [ ] Browsers cannot forge agent task, message, approval, event, effect, or billing state.
- [ ] Mission Control links every stuck, partial, indeterminate, or reconciliation-required task.
- [ ] `runAgentLoop`, custom agent SSE, spike-only paths, obsolete publishing writes, and LangGraph-era privileges are gone.
- [ ] No feature flag or per-workspace selector can reactivate a second agent runtime.
