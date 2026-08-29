# Agent Workflow Runtime Runbook

Last updated: August 20, 2026

This runbook operates the production WorkflowAgent runtime. The default topology is one Next.js deployment:

- Main application: user chat, WorkflowAgent runs, durable task state, stream reconnect, waits, approvals, cancellation, reconciliation, and in-process effect execution.

An optional hardened topology deploys the same repository a second time as a private effect executor. The control plane then sends typed effect commands across Vercel OIDC instead of executing them in-process.

WorkflowAgent is the only chat runtime. Do not reintroduce the request-bound loop, developer spike routes, or a runtime feature flag during rollback; rollback must use deployment SHA control and explicit task reconciliation.

**Testing a change before it merges:** [`preview-smoke-test.md`](preview-smoke-test.md). A preview
deployment can now exercise the whole workflow, but only once Preview is pointed at the `staging`
Supabase branch — until then it reads and writes production. `agent_tasks.origin_env` records which
Vercel environment owns each task, and the reconcile and reap crons skip tasks they do not own,
because the Workflow backend isolates run data per environment and a foreign run is indistinguishable
from a deleted one.

## Environment Matrix

| Variable | Embedded Main App | Isolated Control Plane | Isolated Executor | Notes |
| --- | --- | --- | --- | --- |
| `A47_DEPLOYMENT_ROLE` | `control-plane` (optional locally) | `control-plane` | `agent-effect-executor` | Fail closed on an explicitly wrong role. |
| `OPENROUTER_API_KEY` | yes | yes | no | Workflow model calls only. |
| `AGENT_WAIT_TOKEN_SECRET` | yes | yes | no | Private hook token derivation; never browser-visible. |
| `AGENT_EFFECT_EXECUTOR_URL` | no | yes | no | Its absence selects embedded execution. |
| `AGENT_EFFECT_EXECUTOR_ALLOWED_HOSTS` | no | optional | no | Comma-separated executor host allowlist; `*.vercel.app` is accepted by default. |
| `AGENT_EFFECT_EXECUTOR_AUDIENCE` | no | yes | yes | Exact custom audience, for example `a47-agent-effect-executor`. |
| `AGENT_EFFECT_OIDC_TEAM_SLUG` | no | no | yes | Vercel team slug used to build the strict issuer. |
| `AGENT_EFFECT_CONTROL_PLANE_PROJECT_SLUG` | no | no | yes | Exact control-plane project slug used in the required subject. |
| `AGENT_EFFECT_CONTROL_PLANE_PROJECT_ID` | no | no | yes | Exact Vercel project ID required in token claims. |
| `AGENT_EFFECT_CONTROL_PLANE_ENVIRONMENT` | no | no | yes | Exact environment claim, for example `production`. |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | yes | yes | Required until the executor has a narrower Postgres role. |
| Provider keys | yes | only for non-agent owners | yes | DashScope, HeyGen, ElevenLabs, Postforme, TOS/storage. |
| `CRON_SECRET` | yes | yes | no | Control-plane crons only. |

In isolated mode, executor provider keys must not be configured on the control-plane project unless a non-agent route still owns that provider path. Retired code is still an operational owner until its routes and jobs are safely disabled and removed; retirement alone is not permission to remove a key. Current known non-agent owners:

- AI Videos: DashScope/video storage remains required by the supported dashboard route. Retired Story Studio may also retain that dependency until its routes and drain cron are safely removed.
- Retired AI Avatars: HeyGen and ElevenLabs may still be required by legacy dashboard routes and maintenance jobs until safe removal.
- Retired Reels/Paper Explainer: provider and storage keys may remain required by legacy jobs until safe removal.
- Social posting: Postforme may still be required by non-agent publishing and webhook routes.

Do not report a key as removed from WorkflowAgent access merely because it is still present for one of those non-agent owners. Record the owner and removal ticket.

## Embedded Setup

1. Generate a local wait-token secret with `openssl rand -hex 32`, store it as
   `AGENT_WAIT_TOKEN_SECRET` in `.env.local`, and never commit the value.
2. Add a different `AGENT_WAIT_TOKEN_SECRET` to the Vercel Preview environment before approval-wait
   smoke tests. The first approval wait fails closed when this variable is absent.
3. Set `A47_DEPLOYMENT_ROLE=control-plane` in production. It may be omitted on localhost.
4. Leave `AGENT_EFFECT_EXECUTOR_URL` unset or blank.
5. Configure the provider credentials used by enabled effect tools on the main application.
6. Restart the development server after changing environment variables.

The embedded path still calls `executeAgentEffectCommand()` and therefore retains task validation, per-call actor authorization, workspace tool policy, approval checks, spend limits, cancellation fencing, and the durable effect ledger.

## Optional Isolated Executor Setup

1. Create a second Vercel project from the same repository.
2. Set `A47_DEPLOYMENT_ROLE=agent-effect-executor` on the executor project.
3. Add executor-only provider credentials to the executor project only.
4. Enable Trusted Sources/OIDC for the executor project.
5. Configure the executor to accept only:
   - issuer: `https://oidc.vercel.com/${AGENT_EFFECT_OIDC_TEAM_SLUG}`,
   - audience: `AGENT_EFFECT_EXECUTOR_AUDIENCE`,
   - subject: `owner:${AGENT_EFFECT_OIDC_TEAM_SLUG}:project:${AGENT_EFFECT_CONTROL_PLANE_PROJECT_SLUG}:environment:${AGENT_EFFECT_CONTROL_PLANE_ENVIRONMENT}`,
   - claim checks: `project_id === AGENT_EFFECT_CONTROL_PLANE_PROJECT_ID` and `environment === AGENT_EFFECT_CONTROL_PLANE_ENVIRONMENT`.
6. Set `A47_DEPLOYMENT_ROLE=control-plane` on the main project.
7. Set `AGENT_EFFECT_EXECUTOR_URL` on the control plane to the executor deployment URL.
8. Set the same `AGENT_EFFECT_EXECUTOR_AUDIENCE` on both projects.

The executor health endpoint is `/api/internal/agent-effects/health`. The command endpoint is `/api/internal/agent-effects` and must reject unsigned, wrong-audience, wrong-issuer, and wrong-subject requests.

## Verification

Pre-cutover:

```bash
node scripts/verify-agent-runtime-boundaries.mjs
supabase db reset
npm run test:run
npm run test:integration
npx tsc --noEmit
CI=true npm run build
```

Run `supabase db reset` only against a disposable local stack. If it is pointed at shared or production data, stop.

Expected known local caveat on this branch: `npx tsc --noEmit --pretty false` currently fails on unrelated test typings in:

- `__tests__/integration/agent-workflow-production.test.ts`
- `__tests__/lib/ai/research-topic.test.ts`
- `src/app/api/x/__tests__/access-token.test.ts`

Do not ignore new errors in WorkflowAgent, executor, runtime boundary, or Mission Control files.

## Smoke Tests

Use a non-customer workspace and approved non-customer social account.

1. Send a chat message that uses one read tool.
2. Start one paid effect and close the browser before completion.
3. Reopen the workspace from another browser profile and confirm reconnect by task ID.
4. Trigger an approval-gated `publish_content` call.
5. Approve from a different human account.
6. Confirm per-platform post rows and external IDs are written.
7. Request cancellation during a submitted effect and confirm UI shows `cancelling`, not `cancelled`, until settlement.
8. Run `/api/cron/agent-reconcile` with the cron bearer and confirm a bounded result body.

## Maintenance Cutover

1. Deploy the committed cutover SHA to the main project and, when isolated mode is enabled, the executor project.
2. Close chat at the ingress/deployment layer before applying database cleanup.
3. Wait up to five minutes for any pre-cutover request-bound turns to finish.
4. Mark any remaining pre-cutover tasks failed or cancelled with a recoverable assistant message.
5. Apply `supabase/migrations/20260722180000_agent_workflow_cutover_cleanup.sql`.
6. Run the smoke tests above before reopening chat.

## Lookup Queries

Task:

```sql
select id, workspace_id, conversation_id, triggered_by, status, status_reason,
       current_stage, external_run_id, wait_sequence, reconciliation_reason,
       error_id, updated_at
from agent_tasks
where id = '<task-id>';
```

Events:

```sql
select event_key, event_type, stream_index, created_at, payload
from agent_task_events
where task_id = '<task-id>'
order by stream_index asc;
```

Effects:

```sql
select id, tool_name, operation_plan, state, provider_external_id,
       error_id, determinism_error_id, submitted_at, completed_at
from agent_runtime.effects
where task_id = '<task-id>';
```

Approvals:

```sql
select id, action_type, status, requested_by, decided_by, expires_at,
       action_hash, quoted_max_credits
from agent_approval_requests
where task_id = '<task-id>';
```

## Reconciler

The authenticated cron `/api/cron/agent-reconcile` runs every minute. It only performs these actions:

- idempotent task dispatch,
- binding repair and duplicate candidate cancellation,
- terminal Workflow state mirroring,
- private approval/input hook resume retry,
- stale pre-submit claim reclaim,
- submitted-effect observation,
- cancellation settlement,
- stale capacity release,
- Mission Control escalation.

It must never resubmit an external provider request. Submitted effects are observed through canonical provider IDs and stored checkpoints.

### Stuck dispatch (`dispatching` / `workflow_bound`)

After Workflow bind, the task is `dispatching` at stage `workflow_bound`. If it has not reached `running` within **2 minutes**, the reconciler marks it `failed` with `agent_dispatch_stuck` and writes a chat note ("The agent never started…"). `needs_reconciliation` is deliberately not used here: the chat spinner keeps spinning on that status.

**Local DX:** restarting `next dev` after bind orphans the run — the local process will never execute it. Wait for the 2-minute age-out, hit Stop, or `POST /api/cron/agent-reconcile` with the cron bearer. Until then the UI shows Thinking.

A run the Workflow store has already pruned (`WorkflowRunNotFoundError`) is settled `failed` with `workflow_run_not_found` on the same path, and the same chat note family, so a dead turn cannot leave Thinking up forever.

The chat panel also polls `/active-task` while a turn looks busy. Two empty reads after it has seen a task id take the spinner down, using `latest.status` to distinguish a finished save from a death.

## Incident Procedures

### Stuck Approval

1. Open Mission Control and follow the task link.
2. Verify `agent_approval_requests.status='pending'` and `agent_tasks.status_reason='approval'`.
3. If the decision row exists but hook resume failed, run the reconciler. Do not expose or copy hook tokens.
4. If the approval expired, ask the operator to rerun the action from chat.

### Indeterminate Effect

1. Query `agent_runtime.effects` by `error_id`.
2. Check provider-side idempotency key or external ID.
3. If provider did not receive the request and the ledger is pre-submit, reclaim through reconciler.
4. If provider outcome is unknown after submit, do not retry submission. Escalate and resolve from provider evidence.

### Partial Publish

1. Inspect `content_output_posts` for platform-specific success/failure.
2. Do not rerun the full publish command blindly.
3. Retry only the failed platform operation after confirming the existing per-platform external IDs.

### Task at `running` With Zero Completed Steps

The turn never started. **The database cannot tell you why** — the failure is before the first
write, so a silent row is the symptom, not a lack of one.

1. Confirm the shape: `agent_tasks.status='running'`, `last_error_code` null, and
   **zero** `agent_task_events` rows of type `agent_step_completed` for that task.
2. Go to the runtime logs, not the database — `get_runtime_errors` for project
   `prj_bYTig3V6cV1MBbABVF4ptOW9Lul0`, team `team_hialrdkGP6J2fhQlIwTXEYdU`, `since: 2h`.
   Nothing else surfaces a pre-first-write failure.
3. Read the growth of the retry interval. The queue backs off — 1s, 2s, 4s, out to ~800s — so a
   poisoned payload presents as a slow workspace rather than a broken one. A backoff in the
   hundreds of seconds on a deterministic input means it will never succeed.
4. If the log names `Failed to serialize step arguments at path ".args[N].<key>"`, a recent change
   put a value in the agent options that cannot cross the step boundary. Revert that key; do not
   retry the task.
5. Only then check whether a deploy landed in the window. In-flight runs do not survive a
   deployment swap, and preview deployments cannot run chat at all (see below).

> A task in this state has consumed nothing and spent nothing — it never reached an effect. Settle
> it and let the operator resend, rather than reconciling it as a partial run.

### Cancellation Settlement

1. Confirm task status is `cancelling`.
2. Query effects. Pending/submitted/cancel-requested effects keep the task in `cancelling`.
3. Run reconciler to settle only when every effect is terminal and no effect is indeterminate.
4. Refund only after cancellation/failure is proven by effect state.

## Rollback

1. Keep chat closed at ingress if the failure affects task creation or side effects.
2. Revert the control-plane deployment to the last known good SHA.
3. Revert the executor deployment separately if OIDC or handler execution is broken.
4. Run the reconciler once after rollback to settle any started Workflow tasks.
5. Do not adopt legacy request-bound turns into WorkflowAgent; mark them failed/cancelled with a recoverable assistant message.

Record the rollback SHA, affected task IDs, workflow run IDs, effect IDs, and any provider external IDs in the incident note.

## Runtime Invariants (extracted from CLAUDE.md, Aug 2026)

### It is Vercel Workflow DevKit, NOT Trigger.dev

`workflow` 4.7.0 + `@ai-sdk/workflow` 1.0.44. **This repo has zero `@trigger.dev` imports** — that
is the sibling `a47-trigger` project.

**WorkflowAgent is the ONLY chat runtime.** `agent-loop.ts` was deleted by the 2026-07-23
cutover; both chat and automation now just `dispatchAgentTask` the same task.

> Do NOT reintroduce a request-bound loop or a runtime feature flag.

### Side-effecting work goes through the durable effect ledger

Not a plain tool call.

**`indeterminate` is a real state and is NOT `failed`** — it means *submitted, outcome
unknown*, so it may still resolve either way.

The reconcile cron **escalates an `indeterminate` effect for a human and never refunds** —
only the media handler populates `refundedCredits`. **Detection, not self-healing.**

### `idempotencyKey` ≠ exactly-once

The deduct carries a stable `p_dedupe_id` derived from **the operation** (not the attempt),
so a step retry can't double-charge. That **bounds a stranded charge to one; it does not
return it**.

### No remaining-budget gate exists

`registration.timeoutMs` is a **per-call ceiling enforced only on the isolated-executor HTTP
path** — the default **embedded** topology skips it and the executor reads it not at all.

A deduct-first handler's vendor timeout must be provably shorter than a **declared**
enclosing ceiling.

- [Convention](../solutions/conventions/a-budget-checked-between-awaits-does-not-bound-the-call.md)
- [Instance](../solutions/logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md)

### Step arguments are serialised, so what you put in the agent options matters

A durable step's arguments are written to storage so the run can resume in another process.
Whatever the SDK forwards into a `"use step"` function must survive that trip.

**An option is unsafe only when both hold:** the SDK forwards it into a step's arguments, **and**
the value carries no `WORKFLOW_SERIALIZE`. Either one alone is fine, which is why the options
object already holds three things that look risky and are not:

| Option | Crosses? | Why it is safe |
|---|---|---|
| `stopWhen` | never | evaluated in the orchestrating loop, never a step argument |
| `tools` | yes | the SDK rehydrates a tool set |
| `model` | yes | declares the pair itself — `src/lib/ai/openrouter-workflow-model.ts:66` |

So a bare closure is the one shape that fails both tests. Adding `repairToolCall` on 2026-08-16
took chat down in every workspace for ~35 minutes: every turn died before its first step with
`Cannot stringify a function`, and **nothing reached the database to say so**.

> Reach the model through data the SDK already rehydrates — a tool's `inputSchema` — or implement
> `WORKFLOW_SERIALIZE`/`WORKFLOW_DESERIALIZE` as the model does. Never a raw callback.

Neither `tsc` nor `npm run build` catches this, and no test does either: every agent test injects a
fake `runAgentStream`, so **nothing in the suite constructs a real `WorkflowAgent`**. A green suite
is not evidence about this seam.

- [Instance](../solutions/integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md)

### A preview deployment cannot run agent chat

`/api/cron/agent-reconcile` runs every minute and **Vercel only runs crons on production**. It
reads the shared database, finds a preview-started task at `running`, asks *production's* Workflow
store whether that run exists, gets "not found", and settles the task `failed` with
`workflow_run_not_found`. Preview and production share one Supabase — a single value each for
`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

Every preview chat therefore dies within ~60s, with no explanation to the tester.

> Verify a generation change **after merge, on production**, by reading `runs` / `agent_tasks` /
> `agent_task_events`. Preview remains fine for UI, downloads and read-only pages.
