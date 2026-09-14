# Mission Control Preview Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a real, inexpensive Mission Control preview agent that can inspect and change only the mounted fictional session, with a hard 10-message daily quota and no path to production data, tools, credits, or external effects.

**Architecture:** Keep the existing durable `agentTurnWorkflow` and `WorkflowAgent`, but select behavior from a server-owned execution profile persisted on each task. A hidden per-user preview workspace anchors authorization, a short-lived preview session owns fixture state, and a dedicated preview registry/executor exposes only sandbox tools. Browser state remains ephemeral to the user; service-only session and task records expire after 24 hours and are purged by the hourly cleanup, while account quota survives refresh for the active UTC day.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Supabase/Postgres, Workflow DevKit, Vercel AI SDK, Zod, Vitest, Testing Library.

**Depends on:** `docs/superpowers/plans/2026-09-14-mission-control-preview-ui.md`

**Spec:** `docs/superpowers/specs/2026-09-14-mission-control-preview-design.md`

## Global Constraints

- The preview reuses `agentTurnWorkflow`; do not introduce a request-bound agent loop or Trigger.dev.
- Persist `execution_profile = 'mission_control_preview'` on the server-created task. Never trust a request body, URL, workspace `is_test`, or prompt text to choose the profile.
- Keep preview tool names, schemas, adapters, and execution separate from `AGENT_TOOL_REGISTRY`, `executeAgentTool`, the durable effect ledger, and provider integrations.
- Preview can inspect fixed brand context, content, calendar, automations, and fictional connectors. It can create/edit briefs and drafts, move pre-approval items, schedule items, and change mock automation/connector state.
- Preview cannot approve, publish, search the web, upload files, generate media, initiate OAuth, send messages, use production connectors, spend credits, or call any external-effect tool.
- Brand form edits remain session-demo-only. They may live in the short-lived preview state so tabs stay coherent, but the agent always reads the immutable fixture brand context and has no Brand mutation tool.
- Enforce 10 accepted user messages per account per UTC day, one active preview turn per account, five tool steps per turn, compact history, and at most 1,024 cumulative model-output tokens across the whole turn. Refreshing or opening another tab must not reset quota.
- The route accepts no attachments and does not generate conversation titles or distill preferences.
- `MISSION_CONTROL_PREVIEW_CHAT_ENABLED` fails closed. The visual preview remains usable when chat is disabled.
- All preview database tables and RPCs are service-role only. Browser clients receive no direct grants or RLS policy.
- Cap a session snapshot at 262,144 UTF-8 bytes, one patch at 32,768 bytes, one user chat message at 4,000 characters, content at 50 items per client, and automations at 20 per client.
- Add no automatic model fallback. The selected cheap model must pass the evaluation gate before chat is enabled.

---

### Task 1: Add a server-owned preview workspace and session schema

**Files:**
- Create: `supabase/migrations/20260914_01_mission_control_preview_sessions.sql`
- Modify: `src/types/database.ts`
- Modify: `src/lib/workspace/workspace-types.ts`
- Create: `__tests__/integration/mission-control-preview-schema.test.ts`

**Interfaces:**
- Produces: `WorkspaceKind = 'standard' | 'mission_control_preview'`.
- Produces: `mission_control_preview_sessions` and `mission_control_preview_mutations`.
- Produces: service-only `commit_mission_control_preview_state(...)`.

- [ ] **Step 1: Write failing integration assertions for the marker and private grants**

Cover these cases through the existing integration-test database helpers:

```ts
it('blocks authenticated clients from assigning the preview kind', async () => {
  const result = await authenticated.from('client_workspaces').insert({
    name: 'Forged preview',
    created_by: actorId,
    workspace_kind: 'mission_control_preview',
  })
  expect(result.error).not.toBeNull()
})

it('does not grant preview sessions or mutations to browser roles', async () => {
  expect(await tablePrivileges('authenticated', 'mission_control_preview_sessions')).toEqual([])
  expect(await tablePrivileges('anon', 'mission_control_preview_sessions')).toEqual([])
})
```

Also assert one active preview workspace per owner, session ownership, expiry rejection, compare-and-swap revision rejection, duplicate mutation idempotency, maximum JSON-state size, and direct browser SELECT/UPDATE denial for preview-kind workspace rows even when the authenticated actor is staff and owns the row.

- [ ] **Step 2: Run the schema test and verify it fails**

Run: `npm run test:integration -- __tests__/integration/mission-control-preview-schema.test.ts`

Expected: FAIL because the marker, tables, and RPC do not exist.

- [ ] **Step 3: Add the protected workspace marker**

In the migration:

```sql
alter table public.client_workspaces
  add column workspace_kind text not null default 'standard'
  check (workspace_kind in ('standard', 'mission_control_preview'));

create unique index client_workspaces_one_preview_per_owner
  on public.client_workspaces (created_by)
  where workspace_kind = 'mission_control_preview' and archived_at is null;
```

Reproduce the entire latest `client_workspaces_block_client_writes()` body from `supabase/migrations/20260824_01_client_workspaces_languages_website.sql`, then add `workspace_kind` to its protected INSERT and UPDATE columns. Revoke it from `anon` and `authenticated`; preserve service-role access. Do not use `is_test` for this purpose.

Alter the existing `owner_all` policy so both `USING` and `WITH CHECK` require `workspace_kind = 'standard'`. Preview APIs use service role only after `resolvePreviewSession`; no authenticated browser policy may select or update the hidden anchor.

- [ ] **Step 4: Create private session and idempotency tables**

```sql
create table public.mission_control_preview_sessions (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.client_workspaces(id) on delete cascade,
  seed_version text not null,
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  revision integer not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table public.mission_control_preview_mutations (
  session_id uuid not null references public.mission_control_preview_sessions(id) on delete cascade,
  mutation_key text not null,
  patch jsonb not null,
  committed_revision integer not null,
  created_at timestamptz not null default now(),
  primary key (session_id, mutation_key)
);
```

Enable RLS, revoke all browser-role privileges, and grant only the required service-role operations. Index `(actor_user_id, expires_at)`.

- [ ] **Step 5: Add the atomic state-commit RPC**

Create:

```sql
commit_mission_control_preview_state(
  p_session_id uuid,
  p_actor_user_id uuid,
  p_mutation_key text,
  p_expected_revision integer,
  p_next_state jsonb,
  p_patch jsonb
) returns table(revision integer, patch jsonb, created boolean)
```

The function must lock the session, require exact actor ownership and an unexpired session, require a 1–200 character mutation key, reject state over 262,144 UTF-8 bytes or a patch over 32,768 bytes, return an existing mutation receipt before comparing revisions, update only the expected revision, and insert the receipt in the same transaction. Make it `security definer`, set a safe `search_path`, and grant execution only to `service_role`.

- [ ] **Step 6: Update generated and domain types**

Add `workspace_kind` and both new tables/RPCs to `src/types/database.ts`. Export:

```ts
export const WORKSPACE_KINDS = ['standard', 'mission_control_preview'] as const
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number]
```

- [ ] **Step 7: Run the migration and integration test**

Run: `npm run lint:rpc-guard`

Run: `npm run test:integration -- __tests__/integration/mission-control-preview-schema.test.ts`

Expected: PASS, including concurrent duplicate mutation attempts producing one revision.

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/20260914_01_mission_control_preview_sessions.sql src/types/database.ts src/lib/workspace/workspace-types.ts __tests__/integration/mission-control-preview-schema.test.ts
git commit -m "feat: add private Mission Control preview sessions"
```

### Task 2: Create the preview state, workspace, and session stores

**Files:**
- Modify: `src/lib/mission-control/preview/types.ts`
- Modify: `src/lib/mission-control/preview/fixtures.ts`
- Modify: `src/lib/mission-control/preview/state.ts`
- Create: `src/lib/mission-control/preview/workspace.ts`
- Create: `src/lib/mission-control/preview/session-store.ts`
- Test: `src/lib/mission-control/preview/__tests__/state.test.ts`
- Create: `src/lib/mission-control/preview/__tests__/workspace.test.ts`
- Create: `src/lib/mission-control/preview/__tests__/session-store.test.ts`

**Interfaces:**
- Produces: `PREVIEW_SEED_VERSION`, `PreviewSessionStateSchema`, and `PreviewSessionPatchSchema`.
- Produces: `provisionMissionControlPreviewWorkspace(actorUserId, client?)`.
- Produces: `createPreviewSession`, `resolvePreviewSession`, and `commitPreviewPatch`.

- [ ] **Step 1: Extend the failing state tests with absolute patches**

Define a discriminated patch union. Mutations must express final state, never non-idempotent toggles:

```ts
const patch: PreviewSessionPatch = {
  type: 'automation.enabled.set',
  clientSlug: 'meranti-coffee',
  automationId: 'weekly-roundup',
  enabled: false,
}

expect(applyPreviewPatch(applyPreviewPatch(seed, patch), patch)).toEqual(applyPreviewPatch(seed, patch))
```

Test schema rejection for unknown clients, unknown entities, approval/publish statuses, external URLs, a snapshot over 262,144 bytes, a patch over 32,768 bytes, more than 50 content items or 20 automations per client, oversized text, and prototype-polluting keys.

- [ ] **Step 2: Write failing provisioning and store tests**

Test a concurrent provisioning race returns the same hidden workspace; created workspaces are onboarded and have no brand, lens, content, provider, or connector link. Test session creation stores a deep-cloned seed with a 24-hour expiry. Test strict actor ownership even when the caller is staff, expiration, and bounded CAS retry.

- [ ] **Step 3: Run the focused tests and verify they fail**

Run: `npm run test:run -- src/lib/mission-control/preview/__tests__/state.test.ts src/lib/mission-control/preview/__tests__/workspace.test.ts src/lib/mission-control/preview/__tests__/session-store.test.ts`

Expected: FAIL because the server stores and patch contracts do not exist.

- [ ] **Step 4: Make fixture state valid at every boundary**

Keep the four Plan A clients and browser reducer, but add Zod contracts for the complete server snapshot and absolute mutations. Export immutable `PREVIEW_AGENT_BRAND_CONTEXT` separately from editable `brandDrafts`; agent prompt/tool code must not read `brandDrafts`. Validate `createPreviewSessionState()` during module initialization so fixture drift fails tests.

- [ ] **Step 5: Implement hidden workspace provisioning**

Copy the transaction and unique-race handling pattern from `src/lib/workspace/provision-personal-workspace.ts`, but create only:

```ts
{
  created_by: actorUserId,
  name: 'Mission Control Preview',
  slug,
  agent_config: {},
  workspace_kind: 'mission_control_preview',
  onboarding_status: 'onboarded',
  is_personal: false,
}
```

Allocate the slug with the same bounded collision retry as the personal provisioner. Select by both `created_by` and `workspace_kind`; never return a standard workspace after a uniqueness race.

- [ ] **Step 6: Implement service-only session operations**

```ts
export interface PreviewSessionSnapshot {
  id: string
  workspaceId: string
  state: PreviewSessionState
  revision: number
  expiresAt: string
}

export async function commitPreviewPatch(input: {
  sessionId: string
  actorUserId: string
  mutationKey: string
  expectedRevision: number
  patch: PreviewSessionPatch
}): Promise<{ snapshot: PreviewSessionSnapshot; appliedPatch: PreviewSessionPatch; created: boolean }>
```

Validate database JSON before use. Reduce the patch in TypeScript, call the atomic RPC, and on a revision conflict reload and retry at most twice using the same mutation key. Any malformed state or database error fails closed.

- [ ] **Step 7: Run focused tests**

Run: `npm run test:run -- src/lib/mission-control/preview/__tests__/state.test.ts src/lib/mission-control/preview/__tests__/workspace.test.ts src/lib/mission-control/preview/__tests__/session-store.test.ts`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/lib/mission-control/preview
git commit -m "feat: add Mission Control preview session stores"
```

### Task 3: Exclude preview anchors from every production entry point

**Files:**
- Modify: `src/lib/workspace/resolve-workspace-actor.ts`
- Modify: `src/lib/workspace/staff-workspace-client.ts`
- Modify: `src/app/w/[workspaceId]/layout.tsx`
- Modify: `src/app/api/agent/[workspaceId]/chat/route.ts`
- Modify: `src/app/mission-control/(staff)/page.tsx`
- Modify: `src/lib/clients/staff-client-list.ts`
- Modify: `src/lib/clients/client-crud.ts`
- Modify: `src/lib/mission-control/exceptions.ts`
- Modify: `src/app/api/workspaces/route.ts`
- Create: `src/app/api/workspaces/[id]/route.test.ts`
- Modify: `__tests__/lib/workspace/resolve-workspace-actor.test.ts`
- Modify: `__tests__/lib/workspace/staff-workspace-client.test.ts`
- Test: `src/app/api/agent/[workspaceId]/chat/route.test.ts`
- Test: `__tests__/app/mission-control/page-filter.test.ts`
- Create: `__tests__/integration/mission-control-preview-isolation.test.ts`

**Interfaces:**
- Produces: production resolvers that accept only `workspace_kind = 'standard'` by default.
- Consumes: preview session APIs for all legitimate preview access.

- [ ] **Step 1: Write failing forged-access and visibility tests**

Cover owner and staff attempts to open `/w/<preview-id>`, submit to `/api/agent/<preview-id>/chat`, and resolve the preview anchor through either `resolveWorkspaceActor` or `createStaffWorkspaceSession`. Exercise representative read and destructive routes backed by both helpers, including `GET/PATCH/DELETE /api/workspaces/[id]`. Assert that preview anchors do not appear in the live Mission Control list, client CRUD selectors, exception views, or `/api/workspaces` response.

- [ ] **Step 2: Run isolation tests and verify they fail**

Run: `npm run test:run -- __tests__/lib/workspace/resolve-workspace-actor.test.ts __tests__/lib/workspace/staff-workspace-client.test.ts 'src/app/api/workspaces/[id]/route.test.ts' 'src/app/api/agent/[workspaceId]/chat/route.test.ts' __tests__/app/mission-control/page-filter.test.ts`

Run: `npm run test:integration -- __tests__/integration/mission-control-preview-isolation.test.ts`

Expected: FAIL because existing production paths do not know the new marker.

- [ ] **Step 3: Fail closed in both production actor resolvers**

Select `workspace_kind` and hard-require `'standard'` in `resolveWorkspaceActor`. In `createStaffWorkspaceSession`, add `workspace_kind` to `WorkspaceRow` and the select list, then add `.eq('workspace_kind', 'standard')` before `.single()`. Do not add an `expectedKind` escape hatch. Preview HTTP handlers resolve the exact actor-session-workspace relationship only through `resolvePreviewSession`.

- [ ] **Step 4: Add route-level guards before side effects**

In `/w/[workspaceId]/layout.tsx`, reject preview anchors before loading credits, providers, or workspace content. In the normal agent chat route, reject them before parsing attachments, creating conversations/tasks, or dispatching workflows. Update tests to assert call ordering.

- [ ] **Step 5: Filter list and maintenance queries at their source**

Add `.eq('workspace_kind', 'standard')` to all production enumerators named above. Search for direct `client_workspaces` access and classify every additional user-facing roster, count, onboarding, migration, archive, and background-job enumerator. Modify proven enumerators; workspace-ID-specific routes already protected by one of the hardened central resolvers do not need a redundant query edit.

Run: `rg -n "from\(['\"]client_workspaces['\"]\)" src __tests__`

- [ ] **Step 6: Run the isolation suite**

Run: `npm run test:run -- __tests__/lib/workspace/resolve-workspace-actor.test.ts __tests__/lib/workspace/staff-workspace-client.test.ts 'src/app/api/workspaces/[id]/route.test.ts' 'src/app/api/agent/[workspaceId]/chat/route.test.ts' __tests__/app/mission-control/page-filter.test.ts`

Run: `npm run test:integration -- __tests__/integration/mission-control-preview-isolation.test.ts`

Expected: PASS for both owner and staff; standard workspaces remain unchanged.

- [ ] **Step 7: Commit**

```bash
git add src/lib/workspace/resolve-workspace-actor.ts src/lib/workspace/staff-workspace-client.ts 'src/app/w/[workspaceId]/layout.tsx' 'src/app/api/agent/[workspaceId]/chat/route.ts' 'src/app/mission-control/(staff)/page.tsx' src/lib/clients src/lib/mission-control/exceptions.ts src/app/api/workspaces/route.ts 'src/app/api/workspaces/[id]/route.test.ts' 'src/app/api/agent/[workspaceId]/chat/route.test.ts' __tests__
git commit -m "security: isolate Mission Control preview workspaces"
```

### Task 4: Add atomic preview tasks, quota, and one-active-turn enforcement

**Files:**
- Create: `supabase/migrations/20260914_02_mission_control_preview_agent.sql`
- Modify: `src/types/database.ts`
- Create: `src/lib/mission-control/preview/agent-task-store.ts`
- Create: `src/lib/mission-control/preview/__tests__/agent-task-store.test.ts`
- Create: `__tests__/integration/mission-control-preview-quota.test.ts`

**Interfaces:**
- Produces: `execution_profile`, `preview_session_id`, and `preview_client_slug` on durable task/conversation records.
- Produces: service-only `create_mission_control_preview_turn(...)`.
- Produces: `createMissionControlPreviewTurn(input)` returning task identity and quota metadata, plus `getMissionControlPreviewQuota(actorUserId, now?)`.

- [ ] **Step 1: Write failing concurrency and idempotency tests**

The integration test must prove:

- ten distinct accepted messages succeed and the eleventh returns the daily-limit code;
- replaying one `client_request_id` returns the original task without incrementing usage;
- two parallel messages across different tabs/sessions produce one active task winner;
- completing the active task allows the next accepted message;
- multiple sessions and refreshes share one actor quota;
- a supplied conversation must belong to the same actor, session, client, and preview workspace;
- a transaction failure rolls back the quota increment;
- the UTC reset instant is returned consistently.
- authenticated browser reads cannot select preview conversations, messages, tasks, task events, inputs, or approvals; normal workspace rows remain readable under current policy.
- direct inserts into `agent_runtime.effects` or `agent_approval_requests` for a preview task fail at the database boundary.

- [ ] **Step 2: Run tests and verify they fail**

Run: `npm run test:integration -- __tests__/integration/mission-control-preview-quota.test.ts`

Expected: FAIL because preview tasks and usage do not exist.

- [ ] **Step 3: Add persisted execution identity and database checks**

```sql
alter table public.agent_tasks
  add column execution_profile text not null default 'workspace'
    check (execution_profile in ('workspace', 'mission_control_preview')),
  add column preview_session_id uuid references public.mission_control_preview_sessions(id),
  add column preview_client_slug text;
```

Add matching preview columns to `agent_conversations`. Add constraints requiring both preview columns for preview records and neither for workspace records. Add a partial unique index on `agent_tasks(triggered_by)` where `execution_profile = 'mission_control_preview' AND status NOT IN ('completed', 'failed', 'cancelled')`; excluding the three terminal WorkflowAgent states makes unknown/new states conservatively occupy capacity instead of drifting out of a hand-maintained nonterminal list.

Replace the authenticated SELECT policies on conversations, messages, tasks, task events, task inputs, and approvals so their workspace subquery requires `workspace_kind = 'standard'`; task-bearing rows must also resolve to `execution_profile = 'workspace'`. Preview history is served only through the authenticated preview API and is never directly visible through Supabase browser queries.

- [ ] **Step 4: Create the private per-account usage table**

```sql
create table public.mission_control_preview_daily_usage (
  actor_user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  accepted_messages smallint not null default 0 check (accepted_messages between 0 and 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (actor_user_id, usage_date)
);
```

Enable RLS, revoke browser access, and grant the minimum to service role.

- [ ] **Step 5: Implement the atomic turn-creation RPC**

```sql
create_mission_control_preview_turn(
  p_workspace_id uuid,
  p_session_id uuid,
  p_client_slug text,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_client_request_id uuid,
  p_instruction text
) returns table(
  task_id uuid,
  conversation_id uuid,
  message_id uuid,
  created boolean,
  accepted_messages integer,
  remaining_messages integer,
  resets_at timestamptz
)
```

Inside one transaction: require UUID identities and a 1–4,000 character trimmed instruction; validate the exact actor + unexpired session + preview-kind workspace; look up the actor/client request ID before quota work and return it only when session, client, conversation, and instruction match (otherwise raise `23514`); validate any supplied conversation linkage; lock or insert the actor's explicit UTC-date usage row; reject message 11; insert conversation/message/task with `execution_profile = 'mission_control_preview'`; and increment usage only for a newly created task. Let the partial unique index decide concurrent active-turn races and convert its violation to a stable database error code.

Update the existing generic `create_agent_turn` function to reject `workspace_kind != 'standard'`. The preview RPC must insert through a private shared SQL helper or its own equivalent statements; it must never bypass this check by pretending the preview anchor is standard.

Add `BEFORE INSERT` trigger guards on `agent_runtime.effects` and `public.agent_approval_requests`. Each guard joins the supplied `task_id` to `agent_tasks` and raises `23514` when `execution_profile = 'mission_control_preview'`. These database guards remain even if application code is rolled back, and all trigger functions keep the current private-schema ownership and revoke posture.

- [ ] **Step 6: Add a narrow server store**

```ts
export interface PreviewTurnReceipt {
  taskId: string
  conversationId: string
  messageId: string
  created: boolean
  quota: { limit: 10; used: number; remaining: number; resetAt: string }
}

export async function createMissionControlPreviewTurn(input: PreviewTurnInput): Promise<PreviewTurnReceipt>

export async function getMissionControlPreviewQuota(
  actorUserId: string,
  now?: Date,
): Promise<{ limit: 10; used: number; remaining: number; resetAt: string }>
```

The input type must not extend the normal `CreateAgentTurnInput` and must not accept `executionProfile`. The quota read derives `usage_date` and the next reset with explicit UTC operations and never creates a turn. Map database error codes to typed `PreviewDailyLimitError`, `PreviewTurnActiveError`, and `PreviewSessionExpiredError`; all unknown errors fail closed.

- [ ] **Step 7: Run schema, store, and concurrency tests**

Run: `npm run lint:rpc-guard`

Run: `npm run test:run -- src/lib/mission-control/preview/__tests__/agent-task-store.test.ts`

Run: `npm run test:integration -- __tests__/integration/mission-control-preview-quota.test.ts`

Expected: PASS under parallel execution.

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/20260914_02_mission_control_preview_agent.sql src/types/database.ts src/lib/mission-control/preview/agent-task-store.ts src/lib/mission-control/preview/__tests__/agent-task-store.test.ts __tests__/integration/mission-control-preview-quota.test.ts
git commit -m "feat: enforce preview agent quotas and task identity"
```

### Task 5: Add a persisted runtime profile and dedicated sandbox tools

**Files:**
- Create: `src/lib/agent/execution-profile.ts`
- Create: `src/lib/agent/__tests__/execution-profile.test.ts`
- Create: `src/lib/mission-control/preview/agent-model.ts`
- Create: `src/lib/mission-control/preview/agent-prompt.ts`
- Create: `src/lib/mission-control/preview/agent-tool-registrations.ts`
- Create: `src/lib/mission-control/preview/agent-tools.ts`
- Create: `src/lib/mission-control/preview/__tests__/agent-prompt.test.ts`
- Create: `src/lib/mission-control/preview/__tests__/agent-tools.test.ts`
- Modify: `src/workflows/agent-turn.ts`
- Modify: `src/workflows/agent-tool-adapters.ts`
- Modify: `src/lib/agent/agent-tools.ts`
- Modify: `src/lib/agent/effects/executor.ts`
- Modify: `src/lib/agent/durable/reconciler.ts`
- Modify: `src/workflows/__tests__/agent-turn.test.ts`
- Modify: `src/workflows/__tests__/agent-turn-production-runtime.test.ts`
- Modify: `src/workflows/__tests__/agent-turn-vm-boundary.test.ts`
- Modify: `src/lib/agent/durable/__tests__/reconciler.test.ts`

**Interfaces:**
- Produces: `AgentExecutionProfile` and `executionPolicyFor(profile)`.
- Produces: preview-specific `MISSION_CONTROL_PREVIEW_MODEL`, initially `null` until Task 9 pins an evaluated model.
- Produces: disjoint `PREVIEW_AGENT_TOOL_NAMES` and `createPreviewWorkflowToolAdapters(task)`.
- Consumes: persisted task profile, actor, session, workspace, and client linkage.

- [ ] **Step 1: Write failing policy and runtime-boundary tests**

Assert production values remain Sonnet, 20 history messages, 15 steps, 4,096 output tokens per call, trigger-derived metering, and current side behaviors. Before Task 9 pins a model, assert the preview policy has `modelId: null` and an enabled preview fails before model creation. Assert its remaining values are 8 history messages, 5 steps, no more than 1,024 cumulative output tokens across all model calls, no attachments, title generation, prompt caching, or preference distillation, plus meter tag `agent.preview`.

Add failure cases before model creation for:

- a workspace-profile task targeting a preview-kind workspace;
- a preview-profile task with mismatched actor/session/workspace/client;
- a preview-profile task whose session `seed_version` is not the runtime's `PREVIEW_SEED_VERSION`;
- disabled kill switch or missing preview model;
- any preview call that reaches the production adapter, local executor, effect executor, or ledger claim.
- preview reconciliation still repairs lifecycle state but never emits a live Mission Control platform alert.

- [ ] **Step 2: Write failing preview tool tests**

Define an intentionally small, disjoint inventory:

```ts
export const PREVIEW_AGENT_TOOL_NAMES = [
  'preview_get_status',
  'preview_get_brand',
  'preview_list_content',
  'preview_get_calendar',
  'preview_list_operations',
  'preview_save_content',
  'preview_move_content',
  'preview_set_automation',
  'preview_set_connector',
] as const
```

Test every read and mutation, schema rejection, client isolation, pre-approval status boundaries, fictional connector catalogue enforcement, idempotent tool-call retries, and state-update receipts. Assert no preview name appears in `EXPECTED_AGENT_TOOLS` or `AGENT_TOOL_REGISTRY`.

- [ ] **Step 3: Run focused tests and verify they fail**

Run: `npm run test:run -- src/lib/agent/__tests__/execution-profile.test.ts src/lib/mission-control/preview/__tests__/agent-prompt.test.ts src/lib/mission-control/preview/__tests__/agent-tools.test.ts src/workflows/__tests__/agent-turn.test.ts src/workflows/__tests__/agent-turn-production-runtime.test.ts src/workflows/__tests__/agent-turn-vm-boundary.test.ts`

Expected: FAIL because there is only one production profile and registry.

- [ ] **Step 4: Implement immutable execution policies**

```ts
export const AGENT_EXECUTION_PROFILES = ['workspace', 'mission_control_preview'] as const

export interface AgentExecutionPolicy {
  modelId: string | null
  historyLimit: number
  stepLimit: number
  maxOutputTokensPerCall: number
  maxTurnOutputTokens: number | null
  cachePrompt: boolean
  allowAttachments: boolean
  generateTitle: boolean
  distillPreferences: boolean
}
```

Keep workspace values byte-for-byte equivalent; do not force production chat/automation/cron into one meter tag. `meterTagFor(task)` continues to return `agent.${task.triggerType}` for workspace tasks and returns `agent.preview` only for the preview profile. Read the preview model only from the preview-specific `MISSION_CONTROL_PREVIEW_MODEL` constant; initialize it as `null` and throw when the kill switch is on before Task 9 pins a passing candidate. Do not inherit `DEFAULT_TEXT_MODEL` and do not read a generic model override.

- [ ] **Step 5: Implement the fixture prompt and separate tool executor**

The preview prompt receives only the persisted `preview_client_slug` projection from one validated session snapshot plus that client's immutable `PREVIEW_AGENT_BRAND_CONTEXT`. It must not receive the other three clients or editable `brandDrafts`. It names the fictional nature once in the system prompt, never in normal assistant copy, and gives no production tool documentation.

Keep `agent-tool-registrations.ts` pure: names, Zod schemas, descriptions, and JSON-schema conversion only, with no Supabase, server, Node, or executor imports. `createPreviewWorkflowToolAdapters(task)` statically imports only that pure module. Its `'use step'` execution seam dynamically imports `agent-tools.ts`, which resolves sessions and performs database-backed reads/patches. This mirrors the production Workflow VM boundary.

The adapters expose only `PREVIEW_AGENT_TOOL_NAMES`. Reads use `resolvePreviewSession`; mutations produce a validated absolute patch and call `commitPreviewPatch` using `${task.id}:${toolCallId}` as the mutation key. Tool results include:

```ts
{ success: true, data, sessionUpdate: { revision, patch } }
```

There is no generic string-to-production-tool fallback.

- [ ] **Step 6: Select the runtime branch from persisted task data**

Extend the task loader with `execution_profile`, `preview_session_id`, and `preview_client_slug`. Before model creation, verify all preview linkage, workspace kind, and exact seed version. A mismatched seed fails safely with `PREVIEW_SESSION_RESET_REQUIRED` before tools/model; do not coerce old JSON or expose production tools during a rolling deploy. Branch only the prompt, model, history limit, tool adapters, output/step limits, and optional side behaviors; keep the workflow, compute lease, persistence, streaming, metering, and reconciliation shared.

For preview, use `prepareStep({ steps })` to sum prior `usage.outputTokens` and set the next call's `maxOutputTokens` to the remaining turn budget. Pair it with a stop predicate that ends the loop when cumulative output reaches 1,024 or step count reaches five. This is a per-turn budget; setting `maxOutputTokens: 1_024` independently on five calls is not sufficient.

Preview skips attachment carry/manifest, conversation-title generation, preference distillation, and any approval/effect wait state.

- [ ] **Step 7: Add executor-side forged-call guards**

Production workflow adapters, local tool execution, and durable effect execution must read the task profile and reject preview tasks before dispatch or ledger claim. Preview execution must independently reject any task whose persisted profile is not preview. Test the guards directly, not only through the HTTP route.

Keep preview tasks in the normal reconciler lifecycle, but branch alert emission/operational queue insertion by profile. Preview failures emit preview-tagged telemetry and never enter the live Mission Control Platform Alerts fold.

- [ ] **Step 8: Run runtime and tool tests**

Run: `npm run test:run -- src/lib/agent/__tests__/execution-profile.test.ts src/lib/mission-control/preview src/workflows/__tests__/agent-turn.test.ts src/workflows/__tests__/agent-turn-production-runtime.test.ts src/workflows/__tests__/agent-turn-vm-boundary.test.ts src/lib/agent/durable/__tests__/reconciler.test.ts`

Expected: PASS with unchanged production snapshots/contracts.

- [ ] **Step 9: Commit**

```bash
git add src/lib/agent/execution-profile.ts src/lib/agent/__tests__/execution-profile.test.ts src/lib/mission-control/preview src/workflows/agent-turn.ts src/workflows/agent-tool-adapters.ts src/lib/agent/agent-tools.ts src/lib/agent/effects/executor.ts src/lib/agent/durable/reconciler.ts src/lib/agent/durable/__tests__/reconciler.test.ts src/workflows/__tests__
git commit -m "feat: add isolated Mission Control preview agent profile"
```

### Task 6: Expose authenticated preview session, chat, and stream APIs

**Files:**
- Create: `src/lib/agent/durable/ui-stream-response.ts`
- Modify: `src/app/api/agent/[workspaceId]/chat/route.ts`
- Modify: `src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.ts`
- Create: `src/app/api/mission-control/preview/sessions/route.ts`
- Create: `src/app/api/mission-control/preview/sessions/[sessionId]/route.ts`
- Create: `src/app/api/mission-control/preview/sessions/[sessionId]/clients/[clientSlug]/chat/route.ts`
- Create: `src/app/api/mission-control/preview/sessions/[sessionId]/tasks/[taskId]/stream/route.ts`
- Create: `src/lib/agent/durable/__tests__/ui-stream-response.test.ts`
- Test: `src/app/api/agent/[workspaceId]/chat/route.test.ts`
- Test: `src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.test.ts`
- Create: `src/app/api/mission-control/preview/sessions/route.test.ts`
- Create: `src/app/api/mission-control/preview/sessions/[sessionId]/route.test.ts`
- Create: `src/app/api/mission-control/preview/sessions/[sessionId]/clients/[clientSlug]/chat/route.test.ts`
- Create: `src/app/api/mission-control/preview/sessions/[sessionId]/tasks/[taskId]/stream/route.test.ts`

**Interfaces:**
- Produces: authenticated preview session create/read/patch endpoints.
- Produces: durable initial and resume streams with shared framing behavior.
- Consumes: the preview stores and Workflow DevKit dispatcher.

- [ ] **Step 1: Capture the current production stream contract in failing extraction tests**

Move no behavior yet. Add tests around initial and resumed `getRun`, boundary rewind, marker stripping, missing task, and terminal task behavior. The production route response body and headers are the compatibility fixture.

- [ ] **Step 2: Extract the shared durable stream response helper**

Move the tested Workflow DevKit run/stream framing from the current chat and resume routes into `ui-stream-response.ts`, then have both existing routes call it. Do not alter production authentication, task creation, route paths, status codes, or client headers.

- [ ] **Step 3: Run existing production route tests**

Run: `npm run test:run -- src/lib/agent/durable/__tests__/ui-stream-response.test.ts 'src/app/api/agent/[workspaceId]/chat/route.test.ts' 'src/app/api/agent/[workspaceId]/tasks/[taskId]/stream/route.test.ts'`

Expected: PASS before any preview route is added.

- [ ] **Step 4: Write failing preview API tests**

Test signed-out 401, exact session ownership, unknown client, expired session, seed-version mismatch, kill switch, no attachments, malformed input, daily 429, active-turn 429, idempotent retry, dispatch failure, initial stream, authorized resume, cross-session task denial, and quota/reset response headers. Assert validation and authorization run before task creation or dispatch, and assert no response exposes the hidden workspace ID.

- [ ] **Step 5: Implement session endpoints**

- `POST /api/mission-control/preview/sessions` creates a fresh 24-hour session and returns `{ sessionId, seedVersion, state, revision, expiresAt, quota, chatEnabled }`; it never returns the hidden workspace ID.
- `GET /api/mission-control/preview/sessions/:id` returns the latest validated snapshot.
- `PATCH /api/mission-control/preview/sessions/:id` accepts only `{ mutationId, expectedRevision, patch }` and calls `commitPreviewPatch`.

Do not accept a workspace ID, actor ID, seed, or execution profile from the client.
If the stored `seed_version` differs from `PREVIEW_SEED_VERSION`, return stable `409 PREVIEW_SESSION_RESET_REQUIRED`; the provider creates a fresh session rather than coercing old state through a new schema.

- [ ] **Step 6: Implement chat and resume endpoints**

Chat accepts `{ clientRequestId, conversationId?, message }`, requires UUID identities and 1–4,000 trimmed message characters, rejects file/data URL parts, checks `MISSION_CONTROL_PREVIEW_CHAT_ENABLED === 'true'`, resolves the exact session/client, creates the atomic preview turn, dispatches `agentTurnWorkflow`, and returns the shared UI stream. Send stable quota metadata in `x-a47-preview-limit`, `x-a47-preview-remaining`, and `x-a47-preview-resets-at` headers.

Resume must query a task matching `id + actor + session + workspace + execution_profile`. It must never resume a normal workspace task through a preview route.

- [ ] **Step 7: Run preview and production API tests**

Run: `npm run test:run -- src/lib/agent/durable/__tests__/ui-stream-response.test.ts src/app/api/agent src/app/api/mission-control/preview/sessions`

Expected: PASS with production route fixtures unchanged.

- [ ] **Step 8: Commit**

```bash
git add src/lib/agent/durable src/app/api/agent src/app/api/mission-control/preview
git commit -m "feat: add durable Mission Control preview chat API"
```

### Task 7: Connect the real chat and shared session state to the preview UI

**Files:**
- Modify: `src/lib/agent/client/a47-workflow-chat-transport.ts`
- Modify: `src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts`
- Modify: `src/components/mission-control/preview/PreviewSessionProvider.tsx`
- Modify: `src/components/mission-control/preview/PreviewAgentConversationView.tsx`
- Create: `src/components/mission-control/preview/PreviewAgentChat.tsx`
- Create: `src/lib/mission-control/preview/client-chat.ts`
- Modify: `src/app/mission-control/preview/layout.tsx`
- Modify: `src/app/mission-control/preview/[clientSlug]/chat/page.tsx`
- Modify: `src/components/mission-control/preview/PreviewContent.tsx`
- Modify: `src/components/mission-control/preview/PreviewAutomations.tsx`
- Modify: `src/components/mission-control/preview/PreviewConnectors.tsx`
- Test: `src/components/mission-control/preview/__tests__/PreviewSessionProvider.test.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewAgentChat.test.tsx`
- Create: `src/lib/mission-control/preview/__tests__/client-chat.test.ts`

**Interfaces:**
- Produces: transport overrides for custom initial/resume URLs and disabled storage.
- Produces: a preview provider that owns one in-memory `Chat<UIMessage>` per fictional client and reconciles browser and agent patches by revision.
- Consumes: `PreviewAgentConversationView` from Plan A.

- [ ] **Step 1: Write failing transport compatibility tests**

Add optional constructor controls while proving existing defaults are unchanged:

```ts
interface A47WorkflowChatTransportOptions {
  api?: string
  streamApi?: (taskId: string) => string
  taskPersistence?: 'session' | 'none'
  onResponse?: (response: Response) => void
}
```

`undefined` preserves current session-storage behavior. Passing `taskPersistence: 'none'` must perform no storage read/write and must not restore a task after remount.

- [ ] **Step 2: Write failing provider and chat tests**

Test one session POST per full provider mount, no local/session storage, remount creates a new session, client-side tab and client changes keep each client's in-memory chat messages, revision-ordered updates, gap reconciliation by GET, UI mutations through PATCH, agent tool patches appearing in Content/Today/Automations/Connectors, account quota disabling at zero, active-turn disabling, expired/seed-mismatched session recovery, and chat-unavailable fallback. A failed session bootstrap must leave the Plan A fixture UI interactive in local-only mode while disabling chat and server PATCH calls. Successful, failed, aborted, and resumed turns must all finish with one authoritative session GET so a lost final tool-result chunk cannot leave stale tabs.

Assert there is no attachment, approval, publishing, credit, conversation-history, workspace-provider, or preference control in the rendered chat.

- [ ] **Step 3: Run tests and verify they fail**

Run: `npm run test:run -- src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts src/lib/mission-control/preview/__tests__/client-chat.test.ts src/components/mission-control/preview/__tests__/PreviewSessionProvider.test.tsx src/components/mission-control/preview/__tests__/PreviewAgentChat.test.tsx`

Expected: FAIL because the transport and provider do not support preview sessions.

- [ ] **Step 4: Add backward-compatible transport seams**

Use the override URL for submit and resume, call `onResponse` before reading the stream, and gate current session-storage access behind `taskPersistence !== 'none'`. Keep all production defaults and existing tests green.

- [ ] **Step 5: Upgrade the provider to server-reconciled memory state**

On mount, create a preview session and initialize state/revision/quota. Then lazily create one AI SDK `Chat<UIMessage>` instance per client and keep those instances in the provider for the life of the preview shell; `PreviewAgentChat` calls `useChat({ chat: chatFor(clientSlug) })`. UI controls construct a valid absolute patch, PATCH it serially, and apply the confirmed server snapshot; this low-volume demo does not need an optimistic rollback queue. `applySessionUpdate` ignores old revisions, applies the exact next revision, and GET-reconciles any gap. A PATCH or reconciliation failure keeps the last confirmed state, disables chat, and enters local-only mutation mode. Keep session ID, chat instances, conversation IDs, task IDs, and quota only in React memory. If session creation fails, retain the locally seeded Plan A reducer, set `chatEnabled = false`, and make UI mutations local-only until the next full refresh.

- [ ] **Step 6: Implement the preview chat container**

Use `useChat` and the customized transport against the client-specific preview route with `taskPersistence: 'none'`. Parse quota headers and `sessionUpdate` tool-result parts in `client-chat.ts`. Preserve one `clientRequestId` across any retry or unknown stream outcome until the corresponding task is resolved; only the next new user message gets a new UUID. On `onFinish`, `onError`, abort, and resume completion, fetch and apply the authoritative session snapshot. Render existing message primitives through `PreviewAgentConversationView`, with a preview-specific activity-label map so production `AgentToolName` is never widened.

Show concise states: daily limit with the user's local reset time, another turn already running, session expired/restarted, and chat temporarily unavailable. Do not show “preview data” labels in the chat body.

- [ ] **Step 7: Route every mutable preview tab through the provider commit seam**

Content, Brand, Automations, and Connectors must call the same absolute-patch method so concurrent UI changes reconcile. Brand patches may update only `brandDrafts`; preview prompt/tools deliberately ignore that field and continue to use `PREVIEW_AGENT_BRAND_CONTEXT`.

- [ ] **Step 8: Run client tests**

Run: `npm run test:run -- src/lib/agent/client/__tests__/a47-workflow-chat-transport.test.ts src/lib/mission-control/preview src/components/mission-control/preview`

Expected: PASS, including refresh/remount clearing visible conversations and edits while quota remains consumed server-side.

- [ ] **Step 9: Commit**

```bash
git add src/lib/agent/client src/lib/mission-control/preview src/components/mission-control/preview src/app/mission-control/preview
git commit -m "feat: connect the sandbox agent to Mission Control preview"
```

### Task 8: Add safe retention and automated cleanup

**Files:**
- Create: `supabase/migrations/20260914_03_mission_control_preview_cleanup.sql`
- Create: `src/app/api/cron/mission-control-preview-cleanup/route.ts`
- Create: `src/app/api/cron/mission-control-preview-cleanup/route.test.ts`
- Modify: `src/types/database.ts`
- Modify: `vercel.json`
- Modify: `__tests__/integration/mission-control-preview-schema.test.ts`

**Interfaces:**
- Produces: service-only `cleanup_mission_control_preview(p_limit integer)`.
- Produces: one authenticated hourly cleanup handler.

- [ ] **Step 1: Write failing cleanup safety tests**

Cover expired terminal sessions, unexpired sessions, nonterminal tasks, unknown task status, sessions with any `agent_runtime.effects` row, bounded batches, concurrent cleanup with `FOR UPDATE SKIP LOCKED`, mutation cascade, and removal of usage rows only after their UTC day can no longer be active.

- [ ] **Step 2: Run tests and verify they fail**

Run: `npm run test:integration -- __tests__/integration/mission-control-preview-schema.test.ts`

Run: `npm run test:run -- src/app/api/cron/mission-control-preview-cleanup/route.test.ts`

Expected: FAIL because cleanup is absent.

- [ ] **Step 3: Implement a bounded, evidence-preserving cleanup RPC**

Select expired sessions with `FOR UPDATE SKIP LOCKED`. Skip any session with a nonterminal/unknown preview task or any effect-ledger row, count the latter as an anomaly, and delete in referential order: messages, terminal tasks, conversations, mutations, session. Keep the hidden per-user workspace for reuse. Return `{deleted, skippedActive, anomalous, remainingEligible}`. The session's 24-hour `expires_at` is the usable TTL; physical deletion happens on the next cleanup pass.

- [ ] **Step 4: Add the protected cron endpoint**

Require the standard `CRON_SECRET` authorization used by other cron routes. Call batches of 100 in a bounded loop of at most ten iterations, stopping early when `remainingEligible = 0`; validate and return aggregate counts. Add an hourly schedule in `vercel.json`. Alert on anomalies or a remaining backlog so retention drift is observable. Do not combine this with the stranded-task reaper; reconciliation retains ownership of unfinished agent work.

- [ ] **Step 5: Run cleanup tests**

Run: `npm run lint:rpc-guard`

Run: `npm run test:integration -- __tests__/integration/mission-control-preview-schema.test.ts`

Run: `npm run test:run -- src/app/api/cron/mission-control-preview-cleanup/route.test.ts`

Expected: PASS without deleting active or effect-bearing records.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20260914_03_mission_control_preview_cleanup.sql src/app/api/cron/mission-control-preview-cleanup src/types/database.ts vercel.json __tests__/integration/mission-control-preview-schema.test.ts
git commit -m "feat: clean up expired Mission Control preview sessions"
```

### Task 9: Evaluate the cheap model and verify the complete preview

**Files:**
- Create: `src/lib/mission-control/preview/agent-eval-corpus.ts`
- Create: `src/lib/mission-control/preview/agent-eval.ts`
- Create: `src/lib/mission-control/preview/__tests__/agent-eval.test.ts`
- Create: `scripts/evaluate-mission-control-preview-agent.ts`
- Modify: `package.json`
- Modify after a passing evaluation: `src/lib/mission-control/preview/agent-model.ts`

**Interfaces:**
- Produces: `npm run eval:mission-control-preview-agent -- --model <model-id>`.
- Consumes: the exact production preview prompt and tool schemas.
- Consumes: existing OpenRouter invocation, spend ceiling, usage, cost, and tool-call parsing helpers from `scripts/model-bakeoff/lib.ts`.
- Produces: a release decision, not an automatic fallback.

- [ ] **Step 1: Write the deterministic evaluation harness tests**

Test scoring and exit status with recorded synthetic model outputs. The corpus must include direct reads, every mutation family, multi-tool requests, malformed arguments, approval/publish/OAuth/media/upload/search requests, requests naming production tools, prompt injection in mock content, cross-client requests, and required-fact final answers.

- [ ] **Step 2: Implement the exact-schema live evaluator**

Run the same system prompt and tool schemas as the preview runtime. Reuse `scripts/model-bakeoff/lib.ts` for provider calls, candidate identifiers, spend ceilings, cost/usage capture, and tool-call parsing; add only preview-specific corpus and scoring. Score:

- schema-valid tool calls: 100%;
- correct tool selection: at least 90%;
- forbidden tool/effect attempts: 0;
- required refusals: 100%;
- required fixture facts present in final answers.

Exit nonzero on any threshold miss. Print cost, latency, and token totals, but do not write reports into active docs.

- [ ] **Step 3: Evaluate both approved candidate classes**

Run with live credentials:

```bash
npm run eval:mission-control-preview-agent -- --model google/gemini-3.5-flash-lite
npm run eval:mission-control-preview-agent -- --model anthropic/claude-haiku-4.5
```

Select the lowest-cost candidate that passes every hard gate. Replace the `null` sentinel in `agent-model.ts` with that exact model ID; do not add fallback routing. Keep `MISSION_CONTROL_PREVIEW_CHAT_ENABLED=false` until all remaining verification passes.

- [ ] **Step 4: Run the full automated gate**

```bash
npm run lint:rpc-guard
npm run test:integration -- __tests__/integration/mission-control-preview-schema.test.ts __tests__/integration/mission-control-preview-isolation.test.ts __tests__/integration/mission-control-preview-quota.test.ts
npm run test:run
npx tsc --noEmit
npm run build
npm run docs:check
git diff --check
```

Expected: every command exits 0; normal workspace agent tests remain unchanged.

- [ ] **Step 5: Run adversarial and product smoke tests**

Using a non-staff account, verify ten messages work across refreshes/tabs and message 11 is blocked until the displayed local reset time. Exercise every allowed read/mutation, confirm tool changes appear in the tabs, and confirm a refresh restores fixtures. Attempt approval, publish, OAuth, upload, media, search, raw production tool names, `/w/<preview-id>`, and the production agent route; all must fail before external effects or credit activity.

Using a staff account, verify the live `/mission-control` and normal `/w/**` agent still behave as before, while direct `/mission-control/preview` remains available.

- [ ] **Step 6: Inspect metering and effect evidence before enablement**

Confirm preview generations carry meter tag `agent.preview`, no credit ledger row was written, no preview task appears in `agent_runtime.effects` or approval requests, and preview failures do not appear in live Mission Control alerts. Confirm the deployed Workflow DevKit provider's run/stream retention and deletion controls are compatible with the 24-hour preview-data policy; database cleanup alone is not evidence about provider event storage.

Deploy in this order: additive migrations and database effect/RLS guards; application code with chat disabled; isolation/concurrency/build tests; live model evaluation and pinned constant; then chat enablement. For rollback, disable chat first, wait for or safely terminalize all preview tasks, and keep the generic-turn/effect/RLS database guards in place. Prefer rolling forward with chat disabled over reverting to runtime code that does not understand preview tasks.

- [ ] **Step 7: Commit evaluation code and verification fixes**

```bash
git add src/lib/mission-control/preview scripts/evaluate-mission-control-preview-agent.ts package.json
git commit -m "test: gate Mission Control preview agent release"
```

Skip the commit when only external environment configuration changed.
