---
title: "feat: Mission Control UX Redesign — Agent-Centric Agency Operations Platform"
type: feat
status: completed
date: 2026-03-16
origin: docs/brainstorms/2026-03-16-mission-control-ux-redesign-brainstorm.md
---

# Mission Control UX Redesign

## Enhancement Summary

**Deepened on:** 2026-03-16
**Sections enhanced:** All major sections
**Review agents used:** TypeScript Reviewer, Security Sentinel, Performance Oracle, Architecture Strategist, Frontend Races Reviewer, Code Simplicity Reviewer, Agent-Native Skill, Data Migration Expert, Data Integrity Guardian, Pattern Recognition, Learnings Researcher, Supabase Realtime Research, Next.js Routing Research

### Key Improvements (from 14 parallel agents)

1. **RLS strategy upgraded**: ~~IN-subquery with role-based helpers~~ **TRIAGE #291: Simplified to single-owner model.** `created_by = auth.uid()` on workspaces. No members table. Ownership-based RLS on all workspace-scoped tables.
2. **Agent execution**: ~~Queue-only via cron~~ **TRIAGE #289: Fast-path inline + queue safety net.** Chat POST runs agent loop inline (maxDuration=300). 60s cron as safety net. CAS `processing → executing` for idempotency (#298). Pause/resume for multi-turn (#290).
3. **Credit system kept on publisher_id during coexistence**: No split-brain billing. Workspace credits are post-migration only.
4. **All JSONB columns typed**: `AgentConfig`, `AgentTask`, `AgentMessage` metadata all get TypeScript interfaces + Zod validators at read boundaries.
5. **SSE + Realtime deduplication**: Messages keyed by DB ID in Map, not array index. Prevents duplicate/out-of-order rendering.
6. **ChatPanel stays mounted**: CSS `hidden` instead of conditional render during tab navigation. Prevents aborting in-flight agent tasks on workspace tab switches.
7. **Security hardening**: Workspace ID always from URL path (never LLM output), re-verify membership per tool iteration, RLS on agent_messages, role-based destructive operation guards.
8. **Agent tools decomposed**: `generate_content` split into atomic steps (search, select_angle, generate_storyboard, generate_content). Adds `complete_task` tool for explicit completion signaling.
9. **Materialized stats table**: `workspace_content_stats` with trigger-based updates replaces unbounded aggregation queries on Mission Control.
10. **Cursor pagination fixed**: Composite key `(created_at DESC, id DESC)` prevents item skipping at page boundaries.

### New Considerations Discovered
- Broadcast trigger needs `SET search_path = ''` and `BEGIN/EXCEPTION` guard
- Conversation history must be windowed (last 20 messages + summary) to control token costs
- Realtime channel lifecycle manager needed (subscribe active workspace only, poll for sidebar badges)
- Two-phase cancellation required (client AbortController + server-side status check in DB)
- Pipeline.ts (1300 lines) must be refactored into importable functions before Phase 3 — add as explicit Phase 1 work item
- Consider splitting Phase 1 into 1A (schema + API) and 1B (migration tooling)

---

## Triage Decisions (2026-03-17)

**Reviewed by:** 7 parallel agents (Security Sentinel, Performance Oracle, Architecture Strategist, TypeScript Reviewer, Code Simplicity Reviewer, Agent-Native Reviewer, Learnings Researcher). 17 findings created, triaged into 5 P1 + 10 P2 + 2 P3. Todo files: `todos/287-303`.

### P1 Decisions (Applied to plan below)

| # | Decision | Impact |
|---|----------|--------|
| 291 | **Single-owner workspaces** — drop `client_workspace_members` table, use `created_by` as owner. No RBAC, no members API, no RLS benchmarking. | Simplifies Phase 1 by weeks, removes ~500 lines |
| 287 | **RLS in CREATE migration** — every new table gets `ENABLE ROW LEVEL SECURITY` + policies in the same migration. No separate step. | Prevents forgotten RLS |
| 288 | **Scoped service client** — `createWorkspaceScopedClient(workspaceId, userId)` verifies ownership + auto-appends workspace filter. Tool executors never get raw service client. | Prevents cross-tenant IDOR |
| 289 | **Fast-path inline execution** — chat POST runs agent loop inline (maxDuration=300). 60s cron as safety net only. | <2s chat latency |
| 290 | **Paused status for multi-turn** — agent returns text without `complete_task` → task set to `paused`. Next user message resumes via new task on same conversation_id. | Enables clarifying questions |

### P2 Decisions (Applied to plan below)

| # | Decision |
|---|----------|
| 294 | **Binary confidence scoring** — pass/fail on required fields + text limits. Defer weighted scoring. |
| 295 | **Keep all 13 agent tools** — moderate simplification (binary scoring, but full tool set). |
| 296 | **Pipeline orchestration extraction moved to Phase 1A** — extract `prepareRun()` + `routeByFormat()` from `executeAutomation()`. Parallel track, no dependency on migrations. |
| 298 | **CAS intermediate status** — agent tasks use `executing` intermediate status for webhook/polling claim. |
| 299 | **NOT NULL cutover gate** — verification script + `ALTER TABLE ... SET NOT NULL` migration as gate for removing old routes. |
| 300 | **Missing indexes added** — 4 new indexes, 1 redundant removed. |
| 292 | **Prompt injection guards** — customInstructions: 2000-char limit, delimiters, placed after security rules. store_memory: tagged with source, reviewable. |
| 293 | **Type all JSONB columns** — discriminated unions for metadata, Zod-derived tool schemas, shared union types. |
| 301 | **Stale closure prevention** — getState() in async callbacks, RAF-batch Realtime messages. |
| 297 | **Won't fix** — keep 4-phase structure (phase collapse rejected). |

---

## Overview

Ground-up frontend redesign of the A47 Media Workbench, transforming it from a single-user SaaS wizard into an **agent-centric agency operations platform** ("Mission Control"). Internal operators managing 3-5 clients each (~50 content pieces/client/month) will interact with per-client AI agents that autonomously research, generate, and assemble content. Operators supervise via a real-time activity dashboard and feed-based content review with confidence-based auto-approve.

**Key transformation**: Wizard (6 manual steps per piece) → AI agents (operator gives a command, agent executes full pipeline, operator does QA).

(See brainstorm: `docs/brainstorms/2026-03-16-mission-control-ux-redesign-brainstorm.md`)

## Problem Statement

The current platform is designed for one user creating one content piece at a time through a 6-7 step wizard. For internal agency operators producing 250+ pieces/month across 5 clients, this creates:

1. **Too many manual steps** — wizard is fine for 1 piece, tedious for 250
2. **No client isolation** — lenses are the only client differentiator; no formal workspaces with dedicated brand kits, social accounts, templates, or content libraries
3. **No autonomous production** — AI assists but never drives; every piece requires manual shepherding
4. **No batch operations** — everything is one-at-a-time
5. **No overview dashboard** — operators cannot see status across all clients at a glance

## Proposed Solution

### Architecture: Mission Control

```
┌─────────────────────────────────────────────────────────────────┐
│                        MISSION CONTROL                          │
│  Real-time agent activity log across all client workspaces      │
│  Attention queue: items needing review, failed generations      │
│  Summary stats: produced today, pending review, published       │
├──────────┬──────────────────────────────────────────────────────┤
│ SIDEBAR  │           CLIENT WORKSPACE                           │
│          │  ┌──────────────┬───────────────────────────────┐    │
│ Clients: │  │ AGENT CHAT   │ CONTENT FEED                  │    │
│ Client A │  │              │                               │    │
│ Client B │  │ Natural lang │ [Post 1] ✓ 94% auto-approved │    │
│ Client C │  │ commands to  │ [Post 2] ⚠ 72% review needed │    │
│ + Add    │  │ client agent │ [Video]  🎬 processing        │    │
│          │  │              │                               │    │
│ Settings │  │ Streaming    │ Approve / Edit / Reject /     │    │
│ Help     │  │ progress     │ Regenerate / Schedule /       │    │
│          │  │              │ Publish                       │    │
│          │  └──────────────┴───────────────────────────────┘    │
│          │  [Content Library] [Brand Setup] [Automations]       │
└──────────┴──────────────────────────────────────────────────────┘
```

### Core Concepts

| Concept | Description |
|---------|-------------|
| **Client Workspace** | Bundles a client's lens, brand kit, templates, social accounts, content library, automations, and agent config. All content is scoped to a workspace. |
| **Client Agent** | AI agent per workspace. Maintains client identity (House Lens), memory (curated + RAG), and executes multi-step content pipelines via function-calling. |
| **Mission Control** | Home dashboard showing all agent activity, attention queue, and summary stats across all workspaces. |
| **Content Feed** | Feed-style review of all content produced by an agent. Confidence scores drive auto-approve or flag for review. |
| **Smart Assembly** | Video workflow where AI auto-stitches clips per storyboard, operator previews and swaps scenes, re-renders. |

## Technical Approach

### Critical Design Decisions

#### Decision 1: Data Ownership Model

**`publisher_id` stays as "created_by" audit field. `client_workspace_id` becomes the access-control key.**

- Every content table gets a `client_workspace_id` FK (non-nullable for new rows, nullable for legacy data during migration)
- `publisher_id` is preserved on all tables as an audit trail ("which operator created this")
- RLS policies pivot from `auth.uid() = publisher_id` to workspace membership checks
- ~~Credits move to workspace-level billing~~ **REVISED:** Keep credits on `publisher_id` during coexistence (Architecture + Simplicity reviewers agree). Add `workspace_id` FK to `credit_transactions` for per-client cost reporting. Workspace-level credit pools are a post-migration concern.

> **Research insight (TypeScript Reviewer): Type ALL JSONB columns.** Define interfaces + Zod validators at every DB read boundary. Never spread unvalidated JSONB into agent prompts.
>
> ```typescript
> // Required types (define before writing any code)
> interface AgentConfig {
>   autoApproveThreshold: number    // 0-100, default 90
>   reviewThreshold: number          // 0-100, default 70
>   preferredFormats: ContentFormat[]
>   maxDailyTokenBudget: number
>   enabledTools: AgentToolName[]
>   customInstructions?: string      // operator-editable prompt extensions
> }
>
> interface AgentMessageMetadata {
>   runId?: string
>   taskId?: string
>   contentOutputId?: string
>   confidenceScore?: number
> }
>
> // Validate on every read from DB
> const agentConfigSchema = z.object({
>   autoApproveThreshold: z.number().min(0).max(100).default(90),
>   reviewThreshold: z.number().min(0).max(100).default(70),
>   preferredFormats: z.array(z.enum(['carousel', 'video', 'text', 'audio', 'infographic'])).default([]),
>   maxDailyTokenBudget: z.number().default(100000),
>   enabledTools: z.array(z.string()).default([]),
>   customInstructions: z.string().optional(),
> })
> ```

```sql
-- Core workspace table (TRIAGE #291: single-owner model, no members table)
CREATE TABLE public.client_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  lens_id uuid REFERENCES public.lenses(id),     -- primary House Lens
  brand_kit_id uuid REFERENCES public.brand_kits(id),
  agent_config jsonb DEFAULT '{}',                -- autonomy thresholds, preferred formats
  created_by uuid NOT NULL REFERENCES auth.users(id),  -- single owner
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  archived_at timestamptz                         -- soft delete for offboarding
);

-- RLS: simple ownership check (no members table needed for internal team)
ALTER TABLE public.client_workspaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owner_all" ON public.client_workspaces
  FOR ALL TO authenticated
  USING (created_by = (SELECT auth.uid()) AND archived_at IS NULL)
  WITH CHECK (created_by = (SELECT auth.uid()));

CREATE INDEX idx_cw_created_by ON client_workspaces(created_by);
```

> **TRIAGE #291 (2026-03-17):** Removed `client_workspace_members` table + role-based RBAC. A47 is an internal agency with <10 trusted operators. Single-owner model (`created_by = auth.uid()`) is sufficient. If shared workspaces are needed later, add as a feature request.

#### Decision 2: RLS Strategy — Ownership-Based (Simplified)

> **TRIAGE #291 + #287 (2026-03-17):** With single-owner workspaces, RLS simplifies dramatically. No IN-subquery needed, no helper functions, no benchmarking. Every table uses an ownership IN-subquery against `client_workspaces.created_by`.

```sql
-- RLS pattern for workspace-scoped tables (TRIAGE #287: RLS in CREATE migration)
-- Applied to: runs, content_outputs, agent_tasks, agent_conversations, agent_messages, etc.

CREATE POLICY "workspace_owner_select" ON public.runs
FOR SELECT TO authenticated
USING (
  client_workspace_id IN (
    SELECT id FROM public.client_workspaces
    WHERE created_by = (SELECT auth.uid()) AND archived_at IS NULL
  )
);

CREATE POLICY "workspace_owner_insert" ON public.runs
FOR INSERT TO authenticated
WITH CHECK (
  client_workspace_id IN (
    SELECT id FROM public.client_workspaces
    WHERE created_by = (SELECT auth.uid())
  )
);

CREATE POLICY "workspace_owner_delete" ON public.runs
FOR DELETE TO authenticated
USING (
  client_workspace_id IN (
    SELECT id FROM public.client_workspaces
    WHERE created_by = (SELECT auth.uid())
  )
);
```

> **TRIAGE #288: Service client authorization boundary.** Agent tool executors run background tasks without cookie auth, so they use `createServiceClient()` (bypasses RLS). To prevent cross-tenant IDOR, all tool executors must use:
>
> ```typescript
> // src/lib/workspace/workspace-scoped-client.ts
> async function createWorkspaceScopedClient(workspaceId: string, userId: string) {
>   const client = createServiceClient()
>   // Verify ownership (throws if not owner)
>   const { data } = await client.from('client_workspaces')
>     .select('id').eq('id', workspaceId).eq('created_by', userId).single()
>   if (!data) throw new Error('Not workspace owner')
>   // Return scoped helpers that auto-append .eq('client_workspace_id', workspaceId)
>   return createScopedHelpers(client, workspaceId)
> }
> ```

#### Decision 3: Coexistence Strategy — Feature-Flagged Parallel Routes

Both old and new UX run simultaneously during the build:

```
src/app/dashboard/         # Existing routes (unchanged during build)
src/app/w/[workspaceId]/   # New workspace-scoped routes
src/app/mission-control/   # New Mission Control home
```

- Old routes continue working with `publisher_id`-based queries
- New routes use `client_workspace_id`-based queries
- Feature flag (`ENABLE_WORKSPACE_UI`) controls which navigation renders
- Data migration is per-operator: when an operator opts in, their lenses/content are clustered into workspaces
- Final cutover: old routes removed after all operators are migrated

#### Decision 4: Agent Execution — Fast-Path Inline + Queue Safety Net

> **TRIAGE #289 (2026-03-17):** Two-path execution strategy. Chat POST runs agent loop inline for <2s latency. 60s cron as safety net for crashed fast-path and automation triggers.

```sql
CREATE TABLE public.agent_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  triggered_by uuid NOT NULL REFERENCES auth.users(id),
  trigger_type text NOT NULL CHECK (trigger_type IN ('chat', 'automation', 'cron')),
  conversation_id uuid REFERENCES public.agent_conversations(id),
  -- TRIAGE #298: added 'executing' intermediate status for CAS claims
  -- TRIAGE #290: 'paused' status for multi-turn conversations
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'executing', 'paused', 'completed', 'failed', 'cancelled')),
  task_type text NOT NULL,  -- 'generate_content', 'research_topics', 'publish', etc.
  input jsonb NOT NULL,     -- function arguments (typed per task_type, see #293)
  output jsonb,             -- result data (typed per task_type, see #293)
  error text,
  steps jsonb DEFAULT '[]', -- [{step, status, started_at, completed_at, result}] (see #293)
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- TRIAGE #287: RLS in CREATE migration
ALTER TABLE public.agent_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "workspace_owner_all" ON public.agent_tasks
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT id FROM public.client_workspaces WHERE created_by = (SELECT auth.uid())));

-- TRIAGE #300: indexes for drain function + workspace queries
CREATE INDEX idx_agent_tasks_workspace_status
  ON agent_tasks(workspace_id, status) WHERE status IN ('pending', 'processing', 'executing');
CREATE INDEX idx_agent_tasks_drain
  ON agent_tasks(status, created_at ASC) WHERE status = 'pending';
CREATE INDEX idx_agent_tasks_workspace_recent
  ON agent_tasks(workspace_id, created_at DESC);
```

**Two-path execution (TRIAGE #289):**
1. **Fast path (chat-triggered):** `POST /api/agent/[workspaceId]/chat` creates `agent_task` row (status `pending`) → CAS to `processing` → runs agent loop inline (maxDuration=300) → SSE streams progress. If request dies, task stays `pending` for cron pickup.
2. **Slow path (cron/automation):** `/api/cron/agent-queue` (60s interval) picks up `pending` tasks. Safety net for crashed fast-path and automation-triggered tasks.
3. **CAS guard (TRIAGE #298):** `processing → executing` transition prevents double-execution. Only one handler wins; loser gets null and bails. On transient failure, catch block resets to `processing`.

**Pause/resume for multi-turn (TRIAGE #290):**
- Agent returns text without calling `complete_task` → set task status to `paused`
- Conversation state already persisted in `agent_messages`
- Next user message creates new task referencing same `conversation_id`, resumes from context
- Stale cleanup excludes `paused` tasks (or uses 24h timeout instead of 30min)

**Status flow:** `pending → processing → executing → completed/failed/cancelled` or `pending → processing → paused → (new task resumes)`

Agent pipelines use `createWorkspaceScopedClient()` (TRIAGE #288) — verifies ownership + auto-scopes queries. Never raw `createServiceClient()`.

> **Research insight (Performance Oracle + Architecture Strategist + Frontend Races):** Three independent reviewers flagged SSE-as-execution as an anti-pattern. Running multi-step pipelines inside an SSE handler couples execution lifetime to network connection lifetime. With Vercel's 120s `maxDuration` and pipelines taking 60-90s, this is fragile. **Decouple execution from SSE:**
>
> 1. **SSE endpoint** receives command → creates `agent_task` row (status `pending`) → returns task ID immediately → opens SSE that subscribes to Realtime broadcasts
> 2. **Background worker** (cron every 10s, or completion-triggered drain) picks up pending tasks, executes agent loop, writes progress to `agent_messages` (triggers Realtime broadcast)
> 3. **Client** receives progress via Realtime subscription, NOT from the execution itself
>
> This matches the proven `drainPendingJobs` pattern from the video queue. The `agent_tasks` table is already designed for this — just ensure execution happens outside the request handler.

> **Research insight (Security Sentinel):** Every tool executor must validate workspace_id against the authenticated user's memberships as the FIRST operation. The workspace_id must come from the URL path (`/api/agent/[workspaceId]/chat`), NEVER from the LLM's tool call output. Tool calls should only reference resource IDs (article_id, content_output_id) — workspace scope is implicit and enforced server-side.

#### Decision 5: Chat Architecture — Supabase Realtime Broadcast from Database

```sql
CREATE TABLE public.agent_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id),
  created_at timestamptz DEFAULT now()
);

-- TRIAGE #287: RLS in CREATE migration
ALTER TABLE public.agent_conversations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "workspace_owner_all" ON public.agent_conversations
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT id FROM public.client_workspaces WHERE created_by = (SELECT auth.uid())));

-- TRIAGE #300: index for listing conversations per workspace
CREATE INDEX idx_agent_conversations_workspace ON agent_conversations(workspace_id, created_at DESC);

CREATE TABLE public.agent_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.agent_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'agent', 'system')),
  message_type text NOT NULL DEFAULT 'text'
    CHECK (message_type IN ('text', 'status', 'content_preview', 'structured_choice', 'error', 'tool_call')),
  content text NOT NULL,
  metadata jsonb DEFAULT '{}',  -- typed per message_type (see #293)
  created_at timestamptz DEFAULT now()
);

-- TRIAGE #287: RLS in CREATE migration
ALTER TABLE public.agent_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "workspace_owner_all" ON public.agent_messages
  FOR ALL TO authenticated
  USING (workspace_id IN (SELECT id FROM public.client_workspaces WHERE created_by = (SELECT auth.uid())));

CREATE INDEX idx_agent_messages_conv ON agent_messages(conversation_id, created_at);

-- Denormalize workspace_id onto agent_messages (eliminates subquery in trigger + RLS)
ALTER TABLE agent_messages ADD COLUMN workspace_id uuid;

-- Broadcast trigger with safety: SET search_path, BEGIN/EXCEPTION guard
CREATE OR REPLACE FUNCTION broadcast_agent_message()
RETURNS TRIGGER AS $$
BEGIN
  BEGIN
    PERFORM realtime.broadcast_changes(
      'workspace:' || NEW.workspace_id::text || ':chat',
      TG_OP, TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD
    );
  EXCEPTION WHEN OTHERS THEN
    -- Broadcast failure must not block message persistence
    RAISE WARNING 'Realtime broadcast failed for message %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE TRIGGER agent_message_broadcast
  AFTER INSERT ON agent_messages
  FOR EACH ROW EXECUTE FUNCTION broadcast_agent_message();
```

Client subscribes to private broadcast channel per workspace:
```typescript
const channel = supabase.channel(`workspace:${workspaceId}:chat`, { config: { private: true } })
  .on('broadcast', { event: 'INSERT' }, handleNewMessage)
  .subscribe()
```

#### Decision 6: Content Review Status Model

```sql
-- Add to content_outputs (new columns)
ALTER TABLE content_outputs ADD COLUMN IF NOT EXISTS review_status text
  DEFAULT 'draft' CHECK (review_status IN ('draft', 'pending_review', 'approved', 'rejected', 'published'));
ALTER TABLE content_outputs ADD COLUMN IF NOT EXISTS confidence_score numeric;
ALTER TABLE content_outputs ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES auth.users(id);
ALTER TABLE content_outputs ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE content_outputs ADD COLUMN IF NOT EXISTS rejection_reason text;
ALTER TABLE content_outputs ADD COLUMN IF NOT EXISTS client_workspace_id uuid REFERENCES client_workspaces(id);

-- Composite index for feed queries (includes id for cursor pagination)
CREATE INDEX idx_content_outputs_feed
  ON content_outputs(client_workspace_id, review_status, created_at DESC, id DESC)
  WHERE is_current = true;

-- Index for confidence scorer historical query
CREATE INDEX idx_content_outputs_approval
  ON content_outputs(client_workspace_id, review_status, created_at DESC)
  WHERE is_current = true;
```

> **Research insight (Performance Oracle):** Cursor-based pagination with `created_at` alone causes item skipping — batch-generated content shares timestamps. Use composite cursor `(created_at DESC, id DESC)`. Encode as `cursor = base64(created_at + '|' + id)`. Query: `WHERE (created_at, id) < ($cursor_ts, $cursor_id) ORDER BY created_at DESC, id DESC LIMIT 21`.

> **Research insight (Performance Oracle):** Mission Control aggregation across all workspaces will be unbounded without a materialized stats table:

```sql
-- Materialized stats (updated via trigger on content_outputs status changes)
CREATE TABLE public.workspace_content_stats (
  workspace_id uuid PRIMARY KEY REFERENCES client_workspaces(id),
  draft_count integer DEFAULT 0,
  pending_review_count integer DEFAULT 0,
  approved_count integer DEFAULT 0,
  published_count integer DEFAULT 0,
  updated_at timestamptz DEFAULT now()
);
-- Mission Control reads this single-row-per-workspace table instead of aggregating content_outputs
```

#### Decision 7: Confidence Scoring — Binary Pass/Fail V1

> **TRIAGE #294 (2026-03-17):** Simplified to binary pass/fail. No TF-IDF, no historical rates, no weighted signals. Add complexity when operator rejection data exists.

```typescript
// src/lib/agent/confidence-scorer.ts (~20 lines)
function scoreContent(output: ContentOutput): 'pass' | 'fail' {
  const fieldsPresent = checkRequiredFields(output);   // all required fields non-empty
  const withinLimits = checkTextLimits(output);         // all text within char limits
  return fieldsPresent && withinLimits ? 'pass' : 'fail';
}
```

**Behavior:**
- `pass` → auto-approvable (if workspace has `auto_approve_enabled = true`)
- `fail` → flagged for review in content feed (`review_status = 'pending_review'`)
- Auto-approve disabled by default on all workspaces. Operators enable when ready.
- `reviewed_by` column tracks who approved (operator or auto-approve system).

> **Deferred:** TF-IDF lens overlap, historical approval rates, weighted composite scoring. Revisit after 3 months of operator rejection data.

#### Decision 8: Agent Function-Calling Interface

The agent maps natural language to structured tool calls via Claude's tool-use API:

```typescript
const AGENT_TOOLS = [
  {
    name: 'search_articles',
    description: 'Search for trending articles relevant to this client',
    input_schema: { type: 'object', properties: {
      keywords: { type: 'string' },
      categories: { type: 'array', items: { type: 'string' } },
      recency_days: { type: 'number', default: 7 }
    }}
  },
  {
    name: 'generate_content',
    description: 'Generate content from an article using this client\'s brand voice',
    input_schema: { type: 'object', properties: {
      article_id: { type: 'string' },
      format: { type: 'string', enum: ['carousel', 'video', 'text', 'audio', 'infographic'] },
      quantity: { type: 'number', default: 1 },
      custom_instructions: { type: 'string' }
    }, required: ['article_id', 'format'] }
  },
  {
    name: 'regenerate_content',
    description: 'Regenerate content with specific feedback',
    input_schema: { type: 'object', properties: {
      content_output_id: { type: 'string' },
      feedback: { type: 'string' }
    }, required: ['content_output_id', 'feedback'] }
  },
  {
    name: 'schedule_publish',
    description: 'Schedule approved content for publishing to social platforms',
    input_schema: { type: 'object', properties: {
      content_output_id: { type: 'string' },
      platforms: { type: 'array', items: { type: 'string' } },
      scheduled_at: { type: 'string', format: 'date-time' }
    }, required: ['content_output_id', 'platforms'] }
  },
  {
    name: 'get_workspace_status',
    description: 'Get current status of content production for this client',
    input_schema: { type: 'object', properties: {} }
  }
]
```

Each tool maps to existing API route logic (reused, not rewritten).

> **Research insight (Agent-Native Skill):** The 5-tool set is too coarse — `generate_content` bundles the entire pipeline into one opaque call. Decompose into atomic steps so the agent can pause, ask for input, and compose steps in unexpected orders:

**Extended tool set (atomic steps + convenience shortcuts):**

| Tool | Description | Granularity |
|------|-------------|-------------|
| `search_articles` | Find trending articles for this client | Atomic |
| `select_angle` | Choose/propose an angle for an article | Atomic |
| `generate_storyboard` | Create storyboard from angle | Atomic |
| `generate_content` | Render content from storyboard | Atomic |
| `generate_full_pipeline` | All-in-one shortcut (search → angle → storyboard → content) | Convenience |
| `regenerate_content` | Regenerate with feedback | Atomic |
| `review_content` | Approve/reject content in the feed | Atomic |
| `schedule_publish` | Schedule approved content for publishing | Atomic |
| `get_workspace_status` | Current production status for this client | Read-only |
| `search_content_library` | Search past content by format, date, keywords | Read-only |
| `store_memory` | Save a learned preference or correction | Memory |
| `recall_memory` | Retrieve relevant memories for this client | Memory |
| `complete_task` | Explicit task completion signal with summary | Control |

> **Research insight (Agent-Native Skill):** Replace the "no tool calls = done" heuristic with an explicit `complete_task` tool. The agent may return text mid-task (e.g., to ask a clarifying question) and the loop would incorrectly terminate. The `complete_task` tool provides a clear completion signal.

**Agent loop (updated for decoupled execution):**
1. User sends chat message via `/api/agent/[workspaceId]/chat`
2. Server creates `agent_task` row (status `pending`), persists user message to `agent_messages`
3. Background worker picks up task, builds context from workspace data (lens, brand kit, brand docs, curated memory, recent content history)
4. Claude decides which tool(s) to call
5. Tool executes → progress written to `agent_messages` (triggers Realtime broadcast to client)
6. Loop until `complete_task` is called or max 15 iterations
7. Content outputs created by tools automatically appear in the content feed via Realtime

**Conversation history windowing:** Send last 20 messages + summarized context prefix to Claude. Cap to control token costs (~25K tokens/run at 5 iterations average ≈ $0.25/run).

### Architecture

#### Entity Relationship Diagram

```mermaid
erDiagram
    auth_users ||--o{ client_workspaces : "owns (created_by)"
    auth_users ||--o{ publishers : "has profile"

    client_workspaces ||--|| lenses : "primary lens"
    client_workspaces ||--o| brand_kits : "brand kit"
    client_workspaces ||--o{ agent_conversations : "has conversations"
    client_workspaces ||--o{ agent_tasks : "has tasks"
    client_workspaces ||--o{ runs : "has runs"
    client_workspaces ||--o{ automations : "has automations"
    client_workspaces ||--o{ social_connections : "has socials"
    client_workspaces ||--o{ ai_video_generations : "has videos"

    agent_conversations ||--o{ agent_messages : "has messages"
    agent_conversations ||--o{ agent_tasks : "triggers tasks"

    runs ||--o{ content_outputs : "produces"
    content_outputs ||--o{ content_output_posts : "posted to"

    client_workspaces {
        uuid id PK
        text name
        text slug
        uuid lens_id FK
        uuid brand_kit_id FK
        jsonb agent_config
        uuid created_by FK
    }

    agent_messages {
        uuid id PK
        uuid conversation_id FK
        text role
        text message_type
        text content
        jsonb metadata
    }

    agent_tasks {
        uuid id PK
        uuid workspace_id FK
        uuid triggered_by FK
        text trigger_type
        text status
        text task_type
        jsonb input
        jsonb output
        jsonb steps
    }

    content_outputs {
        uuid id PK
        uuid run_id FK
        uuid client_workspace_id FK
        text review_status
        numeric confidence_score
        uuid reviewed_by FK
    }

```

#### File Structure (New Routes)

```
src/app/
├── dashboard/                    # EXISTING (preserved during coexistence)
│   ├── layout.tsx
│   ├── page.tsx
│   └── ...existing routes...
│
├── mission-control/              # NEW: Mission Control home
│   ├── layout.tsx                # Workspace sidebar + header
│   └── page.tsx                  # Agent activity log + attention queue
│
├── w/[workspaceId]/              # NEW: Client Workspace routes
│   ├── layout.tsx                # Workspace context provider + tabs
│   ├── page.tsx                  # Default: Chat + Feed split view
│   ├── library/page.tsx          # Content library (searchable/filterable)
│   ├── brand/page.tsx            # Brand Setup (lens, brand kit, templates, socials)
│   ├── automations/page.tsx      # Automation rules
│   ├── config/page.tsx           # Agent config (autonomy, thresholds)
│   └── video/[id]/page.tsx       # Smart assembly view per video
│
├── api/
│   ├── agent/[workspaceId]/
│   │   ├── chat/route.ts         # SSE streaming agent chat
│   │   └── tasks/route.ts        # Agent task management
│   ├── workspaces/
│   │   ├── route.ts              # CRUD workspaces
│   │   └── [id]/route.ts         # Get/update/archive workspace
│   ├── content-feed/
│   │   ├── route.ts              # Feed query (workspace-scoped, filtered)
│   │   ├── [id]/review/route.ts  # Approve/reject/regenerate
│   │   └── [id]/publish/route.ts # Schedule/publish
│   └── mission-control/
│       └── route.ts              # Aggregated stats + attention queue

src/components/
├── mission-control/
│   ├── MissionControlDashboard.tsx   # Main dashboard component
│   ├── AgentActivityLog.tsx          # Real-time agent status list
│   ├── AttentionQueue.tsx            # Items needing review
│   └── WorkspaceCard.tsx             # Client card with status
│
├── workspace/
│   ├── WorkspaceLayout.tsx           # Sidebar + header + tabs shell
│   ├── WorkspaceSidebar.tsx          # Client list in sidebar
│   ├── WorkspaceProvider.tsx         # React context for workspace data
│   ├── ChatPanel.tsx                 # Agent chat interface
│   ├── ChatMessage.tsx               # Message renderer (text, status, preview, choice)
│   ├── ContentFeed.tsx               # Feed with inline review actions
│   ├── ContentFeedItem.tsx           # Individual content card
│   ├── ContentFeedFilters.tsx        # Filter bar (format, status, confidence)
│   ├── ConfidenceBadge.tsx           # Traffic light confidence display
│   ├── InlineEditor.tsx              # Quick text editing in feed
│   └── BrandSetup.tsx               # Lens + brand kit + templates config
│
├── video-assembly/
│   ├── SmartAssembly.tsx             # Scene-by-scene review view
│   ├── SceneStrip.tsx                # Horizontal scene thumbnails
│   ├── ScenePreview.tsx              # Individual scene preview + swap
│   └── AssemblyControls.tsx          # Reorder, re-render, export

src/lib/
├── agent/
│   ├── agent-loop.ts                 # Core agentic loop (tool calls + streaming)
│   ├── agent-tools.ts                # Tool definitions + executors
│   ├── agent-memory.ts               # Curated memory management
│   ├── confidence-scorer.ts          # Rule-based confidence calculation
│   └── workspace-context.ts          # Build agent system prompt from workspace data
│
├── workspace/
│   ├── workspace-client.ts           # Workspace CRUD helpers
│   └── workspace-migration.ts        # Data migration utilities

src/stores/
├── workspace-store.ts                # Zustand: active workspace, sidebar state
├── chat-store.ts                     # Zustand: messages by ID (Map), SSE state
└── task-store.ts                     # Zustand: agent tasks, progress tracking
```

### Research Insights: Frontend Architecture

> **Critical (Frontend Races Reviewer): SSE + Realtime Message Deduplication**
>
> Both SSE stream and Supabase Realtime broadcast deliver the same messages. Without dedup, chat shows duplicates or out-of-order messages.
>
> **Solution:** Store messages in a `Map<string, AgentMessage>` keyed by DB ID (not an array). Both SSE and Realtime push into the same Map. Render from `Array.from(map.values()).sort(by created_at)`.
>
> ```typescript
> // chat-store.ts (Zustand)
> const useChatStore = create((set) => ({
>   messagesById: new Map<string, AgentMessage>(),
>   upsertMessage: (msg: AgentMessage) =>
>     set((state) => {
>       const next = new Map(state.messagesById);
>       next.set(msg.id, msg);
>       return { messagesById: next };
>     }),
> }));
> ```

> **Critical (Frontend Races + Learnings): Keep ChatPanel Mounted**
>
> If operator switches workspace tabs (Library, Brand, Automations) while agent is running, conditional rendering (`{activeTab === 'chat' && <ChatPanel />}`) destroys the component, firing cleanup effects that abort SSE and unsubscribe Realtime. The agent appears to randomly stop working.
>
> **Solution:** Always render ChatPanel, hide with CSS `hidden` class when not active. AbortController should only fire on explicit "Stop" button click, NOT on tab navigation. Same pattern used for Realtime subscriptions on ContentFeed.

> **Critical (Frontend Races): Agent Connection Manager**
>
> Agent tasks must survive workspace navigation. Use a module-level singleton (not React-scoped) that maintains connections per workspace:
>
> ```typescript
> // src/lib/agent/agent-connection-manager.ts
> class AgentConnectionManager {
>   private connections = new Map<string, { abortController: AbortController }>();
>   startStream(workspaceId: string, onMessage: (msg: AgentMessage) => void) { /* ... */ }
>   abort(workspaceId: string) { /* ... */ }
>   dispose() { this.connections.forEach(c => c.abortController.abort()); }
> }
> ```

> **High (Frontend Races): Two-Phase Cancellation**
>
> Client-side AbortController does NOT cancel server-side agent loop. Required:
> 1. Client: AbortController closes SSE. UI shows "Cancelling..." state.
> 2. Client: `PATCH /api/agent/[workspaceId]/tasks/[taskId]` sets `status = 'cancelled'`
> 3. Server: Agent loop checks `SELECT status FROM agent_tasks WHERE id = $1` before each tool call. If cancelled, stops.
> 4. Let current tool finish (don't abort mid-execution), but don't start next tool call.

> **High (Frontend Races): Pessimistic Updates for Review Actions**
>
> Approve/reject/regenerate are consequential — use pessimistic updates (wait for server response). For new items appearing in feed (agent generated something), use Realtime push (additive, no conflict).

> **High (Frontend Races): Realtime Channel Lifecycle Manager**
>
> Subscribe only to active workspace's channels. On workspace switch, unsubscribe old, subscribe new. Sidebar badges for inactive workspaces use 30-second polling. Supabase limit: 100 channels per connection.

> **Medium (TypeScript Reviewer): SSE Event Protocol**
>
> Define as a discriminated union for exhaustive switching in ChatMessage renderer:
> ```typescript
> type AgentSSEEvent =
>   | { type: 'text_delta'; content: string }
>   | { type: 'tool_call_start'; toolName: AgentToolName; toolCallId: string }
>   | { type: 'tool_call_result'; toolCallId: string; result: unknown }
>   | { type: 'status'; message: string }
>   | { type: 'error'; message: string; recoverable: boolean }
>   | { type: 'done'; messageId: string }
> ```

> **Medium (Next.js Research): Workspace Layout Pattern**
>
> Use `React.cache()` for deduplicating workspace queries across Server Components:
> ```typescript
> // src/lib/workspace/queries.ts
> import { cache } from 'react'
> export const getWorkspace = cache(async (workspaceId: string) => {
>   const { data } = await supabase.from('client_workspaces').select('*').eq('id', workspaceId).single()
>   return data
> })
> ```
> Layout fetches workspace server-side, wraps in `WorkspaceProvider` (client context) for deep component access. `searchParams` for feed filters (shareable, SSR-compatible).

### Implementation Phases

#### Phase 1: Workspace Foundation (Weeks 1-4)

**Goal**: Client workspaces exist, data is workspace-scoped, new navigation shell works alongside old routes.

> **TRIAGE updates applied:** Single-owner model (#291), RLS in CREATE migrations (#287), pipeline extraction to 1A (#296), removed members table/API, removed workspace_credits table, simplified RLS (no benchmarking needed), added NOT NULL cutover gate (#299).

**Phase 1A (Weeks 1-2): Schema + API + Pipeline Extraction**

**Database migrations:**
1. Create `client_workspaces` table with RLS (single-owner: `created_by = auth.uid()`)
2. Add `client_workspace_id` (nullable) to: `runs`, `content_outputs`, `lenses`, `brand_kits`, `automations`, `social_connections`, `ai_video_generations`, `brand_documents`, `user_templates`
3. Add ownership-based RLS policies on all modified tables (additive — old policies stay during coexistence)
4. Add `review_status`, `confidence_score`, `reviewed_by`, `reviewed_at`, `rejection_reason` to `content_outputs`
5. Create composite indexes for feed queries + workspace queries (#300)
6. Add `workspace_id` FK to `credit_transactions` for per-client cost reporting (no separate credits table)

**API routes:**
- `POST /api/workspaces` — Create workspace (creator = owner via `created_by`)
- `GET /api/workspaces` — List workspaces for current user
- `GET /api/workspaces/[id]` — Workspace detail with lens, brand kit, inline aggregation stats
- `PATCH /api/workspaces/[id]` — Update workspace config
- `DELETE /api/workspaces/[id]` — Archive (soft delete)

**Pipeline extraction (TRIAGE #296):** Extract orchestration from `executeAutomation()` into shared module:
- `prepareRun()` — stale-run guard, in-progress check, lens loading
- `routeByFormat()` — format-routing switch (carousel/video/text/audio)
- Keep `executeAutomation()` as thin wrapper calling shared pieces
- Agent loop and automation cron both use shared orchestrator

**Frontend:**
- `WorkspaceSidebar.tsx` — Client list with status badges
- `WorkspaceLayout.tsx` — Shell with sidebar + header + tabs
- `WorkspaceProvider.tsx` — Context for workspace data (typed interface: `WorkspaceContext`)
- `MissionControlDashboard.tsx` — Placeholder with workspace list + inline aggregation stats
- Navigation: feature-flagged — `ENABLE_WORKSPACE_UI=true` shows new sidebar, `false` shows old

**Phase 1B (Weeks 3-4): Data Migration + Cutover Tooling**

**Data migration tooling:**
- Script to cluster existing content by lens → create workspace per lens
- Script to reassign `client_workspace_id` on existing rows
- Script to migrate `social_connections` to workspace scope
- Old-route verification (confirm existing routes still work)

**NOT NULL cutover gate (TRIAGE #299):**
- Verification script asserting zero NULL `client_workspace_id` rows remain
- Prepared `ALTER TABLE ... SET NOT NULL` migration (run at cutover)
- This is the gate for removing old `dashboard/` routes

**Shared utilities:**
- `parseIntEnv()` utility for safe numeric env var parsing (prevents NaN bypass)
- `createWorkspaceScopedClient()` wrapper (#288) — ready for Phase 3 tool executors

**Success criteria:**
- Operator can create/configure client workspaces
- Old routes still work unchanged
- New workspace routes show workspace-scoped data
- RLS properly isolates workspace data between operators (simple ownership check, no benchmarking needed)
- Pipeline orchestration functions extracted and importable

**Estimated effort:** 4 weeks (simplified — no members table, no RLS benchmarking, no credits migration)

---

#### Phase 2: Content Feed + Review Workflow (Weeks 5-8)

**Goal**: Operators review and approve AI-generated content via a feed interface with confidence scoring.

**Backend:**
- `GET /api/content-feed?workspace_id=X&status=Y&format=Z&page=N` — Paginated, filtered feed
- `POST /api/content-feed/[id]/review` — Approve/reject with reason
- `POST /api/content-feed/[id]/regenerate` — Regenerate with feedback
- Confidence scorer (`src/lib/agent/confidence-scorer.ts`): text limits, format spec, lens overlap, historical rate
- Auto-approve logic: runs after content generation, updates `review_status` based on score vs. workspace threshold
- Supabase Realtime broadcast trigger on `content_outputs` status changes

**Frontend:**
- `ContentFeed.tsx` — Scrollable feed with filter bar, cursor-based pagination
- `ContentFeedItem.tsx` — Card with preview, confidence badge, inline actions
- `ContentFeedFilters.tsx` — Status, format, confidence range, date filters
- `ConfidenceBadge.tsx` — Green/yellow/red traffic light with score
- `InlineEditor.tsx` — Quick text edit modal (caption, hashtags, copy)
- Keyboard shortcuts: A=approve, R=reject, E=edit, arrow keys to navigate
- Supabase Realtime subscription for live feed updates

**Integration:**
- Wire existing content generation pipeline to set `review_status` + `confidence_score` on output
- Auto-approve pathway: generation → score → above threshold → `review_status = 'approved'`
- Flag pathway: generation → score → below threshold → `review_status = 'pending_review'`

**Success criteria:**
- Feed shows content with confidence scores
- Inline approve/reject/edit/regenerate works
- Auto-approve triggers for high-confidence items
- Real-time updates when new content is generated

**Estimated effort:** 4 weeks

---

#### Phase 3: Agent Chat + Autonomy (Weeks 9-12)

**Goal**: Operators interact with per-client AI agents via natural language. Agents execute full content pipelines autonomously.

**Database migrations:**
- Create `agent_conversations` + `agent_messages` tables
- Create `agent_tasks` table
- Broadcast trigger on `agent_messages` for Realtime

**Backend:**
- `POST /api/agent/[workspaceId]/chat` — SSE streaming endpoint
  - Receives user message + conversation history
  - Builds system prompt from workspace context (lens, brand kit, brand docs)
  - Runs agentic loop: Claude tool-use → execute tool → stream progress → loop
  - Persists all messages to `agent_messages`
  - Creates `agent_tasks` for each tool execution
- `src/lib/agent/agent-loop.ts` — Core loop with max 15 iterations, error recovery, cancellation via AbortController
- `src/lib/agent/agent-tools.ts` — Tool executors mapping to existing pipeline functions:
  - `search_articles` → reuses `selectArticle()` from `article-selector.ts`
  - `generate_content` → reuses `generateAnglesForRun()`, `generateStoryboardForRun()`, `generateContentForRun()` from `pipeline.ts`
  - `regenerate_content` → reuses content refinement from `/api/runs/[id]/content/refine`
  - `schedule_publish` → reuses social posting from `/api/social/*/post-*`
  - `get_workspace_status` → aggregation query on workspace content
- `src/lib/agent/workspace-context.ts` — Builds agent system prompt:
  - House Lens identity (brand voice, audience, tone, topics)
  - Brand kit (colors, guidelines)
  - Brand documents (RAG retrieval via `search_brand_knowledge()`)
  - Recent content history (what was produced, what was approved/rejected)
  - Curated memory (operator corrections, client preferences)
- `src/lib/agent/agent-memory.ts` — Curated memory CRUD (stored as JSONB on workspace or separate table)

**Frontend:**
- `ChatPanel.tsx` — Left panel in workspace, message list + input
- `ChatMessage.tsx` — Renders message types:
  - `text` → Markdown rendering
  - `status` → Progress indicator ("Researching articles...", "Generating angles...")
  - `content_preview` → Embedded content card with approve/reject actions
  - `structured_choice` → Inline selection buttons ("Choose an angle: [A] [B] [C]")
  - `error` → Error display with retry button
  - `tool_call` → Collapsible tool execution log
- SSE consumption with auto-scroll, typing indicator
- AbortController for cancellation ("Stop" button)
- Supabase Realtime subscription for messages from other tabs/sessions

**Autopilot integration:**
- Existing cron route (`/api/cron/automation`) now uses agent pipeline instead of direct `executeAutomation()`
- Agent tasks track each autopilot execution
- Results flow to content feed with confidence scoring + auto-approve

**Agent-assisted onboarding:**
- New workspace → initial conversation
- Agent: "Share your client's website URL and I'll set up their brand voice"
- Agent scrapes website → proposes House Lens → operator approves/edits
- Agent configures workspace based on conversation

**Success criteria:**
- Natural language commands produce content through the full pipeline
- Streaming progress visible in chat
- Content appears in feed after generation
- Autopilot runs use agent pipeline
- Agent-assisted workspace setup works

> **Security requirements for Phase 3 (Security Sentinel):**
> - Add RLS policies to `agent_conversations` and `agent_messages` tables
> - Re-verify workspace membership before EACH tool execution in the agent loop (not just at stream open)
> - Every tool executor must join resource IDs against `client_workspace_id` (IDOR prevention)
> - Add per-user and per-workspace rate limits on chat endpoint (max 10 messages/min, max 5 concurrent tasks/workspace)
> - Validate `agent_config` with Zod on all PATCH requests — never spread unvalidated JSONB into prompts
> - Agent tool executors must have idempotency guards (prevent duplicate run/content creation on retry)
> - Add agent audit logging: every tool executor logs resource IDs created/modified to `agent_tasks.steps`

> **Research insight (Simplicity Reviewer): Consider deferring agent chat to Phase B.**
> The core efficiency gain comes from workspaces + content feed + batch operations (Phase 1+2). A "Generate content" form (pick workspace, articles, formats, quantity, submit) achieves the same throughput as chat without the complexity of an agentic loop. Build the agent only after Phase 1+2 validates the workflow. This would reduce total planned code by ~60%.

**Estimated effort:** 4 weeks (most complex phase — agent loop, streaming, tool execution)

---

#### Phase 4: Smart Video Assembly + Polish (Weeks 13-16)

**Goal**: Video editors review and refine AI-assembled videos at the scene level. Publishing, notifications, and cross-client operations polished.

**Video Smart Assembly:**
- `GET /api/w/[workspaceId]/video/[id]/assembly` — Returns scene breakdown with clip URLs, timing, captions
- `POST /api/w/[workspaceId]/video/[id]/scene/[sceneIndex]/swap` — Regenerate individual scene
- `POST /api/w/[workspaceId]/video/[id]/reorder` — Reorder scenes
- `POST /api/w/[workspaceId]/video/[id]/render` — Re-render with modified assembly
- `SmartAssembly.tsx` — Horizontal scene strip with thumbnails
- `ScenePreview.tsx` — Video preview per scene, swap/regenerate button
- Drag-to-reorder interaction
- Export: ZIP of individual scene clips + SRT captions (NLE import), or trigger full render

> **Research insight (Frontend Races): State machine for video assembly.**
> Drag-to-reorder and re-render must be mutually exclusive. Use a state machine:
> - `IDLE` → re-render button enabled, drag enabled
> - `DRAGGING` → re-render disabled
> - `RENDERING` → drag disabled, show "Re-render in progress" toast
> - `SWAPPING` → all other interactions disabled
> This prevents the reorder animation committing state while a render fires with stale scene order.

**Publishing:**
- Publish from content feed (approve → schedule → publish)
- Platform selector per item (existing OAuth integrations)
- Export package: ZIP with assets + captions + hashtags + scheduling notes

**Notifications:**
- New notification types: `content_ready`, `content_auto_approved`, `agent_failed`, `content_published`
- Supabase Realtime broadcast for sidebar badges
- Notification aggregation ("5 items ready in Client A" not 5 individual notifications)

**Mission Control polish:**
- Attention queue with priority ordering (oldest flagged items first)
- Cross-workspace summary stats (cached counts, updated on status change)
- Quick-action: click attention item → jump to workspace + content item

**Error handling:**
- Agent failure modes catalogued with specific chat messages and recovery actions
- Auto-retry for transient failures (OpenRouter timeout, BytePlus 429)
- Graceful degradation: if agent fails, content stays in pipeline for manual completion

**Success criteria:**
- Video editors can review, swap scenes, reorder, and re-render
- Publishing works from content feed to social platforms
- Mission Control shows accurate cross-workspace status
- Error recovery paths work for all agent failure modes

**Estimated effort:** 4 weeks

## System-Wide Impact

### Interaction Graph

- **Content generation**: Agent chat → `agent-loop.ts` → `pipeline.ts` functions (reused) → `content_outputs` INSERT → Realtime broadcast → Content Feed update → Auto-approve check → (optional) social publishing
- **Mission Control aggregation**: `content_outputs` status change → Realtime broadcast → Mission Control stats update + sidebar badge
- **Credit flow**: Agent tool execution → `deduct_credits` RPC (workspace-scoped) → external API call → (on failure) `refund_credits` RPC
- **Automation**: Vercel cron → `getDueAutomations()` (workspace-scoped) → agent task creation → agent pipeline → content feed

### Error Propagation

- **LLM failure** (OpenRouter down/429): Agent loop catches → retries 3× with backoff → on final failure, creates `error` chat message + sets task status to `failed`. No content created, no credits deducted.
- **Tool execution failure** (article scraping fails, image generation error): Tool executor returns error → agent receives error → can retry or report to operator. Credits refunded if deducted.
- **Realtime disconnection**: Client auto-reconnects (Supabase SDK built-in). Missed messages fetched via HTTP on reconnect.
- **Stale agent tasks**: Cron job marks tasks stuck in `running` for >30 min as `failed`. Same pattern as existing `cleanupStaleJobs()`.

### State Lifecycle Risks

- **Partial content generation**: Agent creates a `run` but fails before creating `content_outputs`. Mitigation: existing `runs.status` tracking, stale run cleanup.
- **Double-submission**: Operator sends same chat message twice (e.g., network lag). Mitigation: UI disables send button during agent response, debounce on API.
- **Orphaned agent tasks**: Agent starts task but server restarts. Mitigation: cron-based stale task cleanup (same pattern as video queue).
- **Credit leak**: Credits deducted but content not created. Mitigation: existing refund path on all error branches.

### API Surface Parity

All existing API routes continue working during coexistence:
- `/api/runs/[id]/content/*` — still works with `publisher_id`
- `/api/ai-videos/*` — still works with `publisher_id`
- `/api/automations/*` — still works with `publisher_id`

New workspace-scoped routes are additive. After migration cutover, old routes can be deprecated.

## Acceptance Criteria

### Functional Requirements

- [x] Operator can create client workspaces with name, slug, House Lens, brand kit (single-owner)
- [x] Mission Control shows real-time agent activity across all workspaces
- [x] Mission Control shows attention queue (items needing review, failed tasks)
- [x] Agent chat accepts natural language commands and executes content pipeline
- [x] Agent streams progress updates during multi-step pipeline execution
- [x] Content feed shows all workspace content with confidence scores
- [ ] Feed supports inline approve, reject, edit, regenerate actions (approve/reject done; edit/regenerate deferred)
- [x] Auto-approve triggers for content above confidence threshold
- [x] Video smart assembly allows scene-level review, swap, reorder, re-render
- [x] Publishing works to connected social accounts from content feed
- [ ] Export packages (ZIP with assets + captions) downloadable per item (UI button exists, backend deferred)
- [ ] Agent-assisted workspace onboarding from website URL (deferred to post-launch)
- [x] Existing routes work unchanged during coexistence period

### Non-Functional Requirements

- [x] RLS policies use simple ownership check (no benchmarking needed with single-owner model)
- [x] Agent chat response starts streaming within 2 seconds
- [x] Content feed pagination: cursor-based, 20 items per page
- [x] Mission Control loads in < 1 second (cached aggregation)
- [ ] Supabase Realtime delivers messages within 500ms (trigger exists, client subscription deferred)
- [x] Feature flag controls old/new UX (N/A — routes coexist without flag per user decision)

### Quality Gates

- [x] All new tables have RLS policies in CREATE migration with negative test cases (User B cannot access User A's workspace)
- [x] All API routes have auth + workspace membership checks
- [x] Agent loop has max iteration guard (15) and cancellation support
- [x] Error messages never expose internal details to chat
- [x] Data migration is reversible (workspace assignment can be undone)
- [x] Storage paths are backward-compatible (existing video/image URLs don't break)

## Success Metrics

- **Operator efficiency**: Time to produce 50 content pieces per client drops by >50% (measured by avg time from workspace entry to 50 approved items)
- **Agent autonomy**: >60% of content auto-approved (confidence >= 90%) within 30 days of launch
- **Review speed**: Avg time from "pending_review" to "approved/rejected" < 2 minutes per item
- **Zero downtime**: Old UX continues working during entire build (no production outages from migration)

## Dependencies & Prerequisites

1. **Supabase Realtime**: Must be enabled on the Supabase project (check project settings)
2. **OpenRouter/Claude tool-use**: Agent function-calling requires Claude Sonnet 4.5 (already in use)
3. **Existing pipeline functions**: `pipeline.ts`, `article-selector.ts`, `angle-selector.ts` must be refactored into importable functions (currently tightly coupled to automation context)
4. **RLS benchmarking**: Must benchmark join-based policies before committing to approach. If too slow, fallback: denormalize `client_workspace_id` onto every table with direct equality checks.
5. **Storage migration plan**: Decide before Phase 1 whether to change storage paths or add workspace-aware RLS to existing paths.

## Risk Analysis & Mitigation

| Risk | Severity | Probability | Mitigation |
|------|----------|-------------|------------|
| ~~RLS performance regression~~ | ~~High~~ | ~~Medium~~ | **TRIAGE #291: Eliminated.** Single-owner model uses simple `created_by = auth.uid()` — no joins, no subqueries on members table, no benchmarking needed. |
| Agent reliability (hallucinated tool calls, infinite loops) | High | Medium | Max iteration guard, `complete_task` explicit completion, input validation, IDOR guards on all tool executors, idempotency on mutations. |
| Service client privilege escalation | High | Medium | **TRIAGE #288:** `createWorkspaceScopedClient()` wrapper verifies ownership + auto-scopes. Tool executors never get raw service client. |
| Data migration corrupts existing content | High | Low | Reversible migration (nullable `client_workspace_id`), backup before migration, per-operator opt-in. Verify no rows assigned to workspaces where creator is not a member. |
| SSE connection drops mid-pipeline on Vercel | Medium | Medium | **TRIAGE #289:** Fast-path inline (maxDuration=300) + queue safety net. If request dies, cron picks up pending task. CAS prevents double-execution. |
| SSE + Realtime message duplication | High | High | **New (Frontend Races):** ID-keyed Map dedup. Both channels push into same Map. Render from sorted values. |
| 16-week timeline slips | Medium | Medium | Phases are independently valuable. Phase 1+2 alone delivers significant value. Consider Simplicity Reviewer's recommendation to defer agent chat. |
| Supabase Realtime at scale | Medium | Low | Broadcast from Database is efficient. Subscribe active workspace only. Poll inactive workspaces (30s). Channel lifecycle manager with cleanup. |
| Agent chat LLM costs | Medium | Medium | Conversation windowing (last 20 messages). Daily token budget per workspace. Haiku for routing, Sonnet for generation. |
| Broadcast trigger failure blocks message insert | Medium | Low | **New (Architecture):** BEGIN/EXCEPTION guard in trigger function. Messages always saved even if broadcast fails. |
| Auto-approve publishes bad content | Medium | Medium | **New (Security):** Shadow mode for first 30 days. Explicit opt-in per workspace for auto-publish. Periodic human sampling of auto-approved items. |

## Future Considerations

- **Post-publish analytics**: Pull engagement data from social platforms back into content feed
- **Messaging app integration**: Telegram/WhatsApp as alternative agent interfaces
- **Agent learning**: Use approval/rejection patterns to fine-tune content generation
- **Client portal**: Read-only view for clients to review and approve content
- **LLM-based confidence scoring**: Add model self-assessment as additional scoring signal
- **Cross-agent dedup**: Detect when agents for similar clients produce duplicate content
- **Multi-operator collaboration**: Shared workspaces with assignment and handoff

## Documentation Plan

> **Status:** Implementation complete (2026-03-18). Documentation updates pending.

- [ ] Update CLAUDE.md with workspace model, new routes, agent architecture
- [ ] Create `docs/WORKSPACE-MODEL.md` — Schema, RLS, migration guide
- [ ] Create `docs/AGENT-ARCHITECTURE.md` — Agent loop, tools, memory, streaming
- [ ] Update `docs/ARCHITECTURE.md` — New file paths, ER diagram
- [ ] Update `docs/HISTORY.md` — Each phase completion

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-03-16-mission-control-ux-redesign-brainstorm.md](docs/brainstorms/2026-03-16-mission-control-ux-redesign-brainstorm.md) — Key decisions carried forward: Mission Control approach, client workspace model, OpenClaw-style agents, confidence-based auto-approve, smart video assembly, hybrid memory (curated + RAG)

### Internal References

- Automation pipeline: `src/lib/automation/pipeline.ts` (1300 lines, reused as agent backbone)
- Video queue pattern: `src/lib/ai/drain-pending-jobs.ts` (CAS guard, cron drain — reusable for agent tasks)
- FAQ chat widget: `src/components/help/FAQChatWidget.tsx` (reference for chat UI, non-streaming)
- RLS patterns: `supabase/migrations/20260310_create_ai_video_generations.sql` (current `publisher_id`-based)
- Credit system: `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md`
- Merge safety: `docs/solutions/code-review/merge-conflict-accept-mine-silent-feature-reversion.md`
- Panel communication: `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`
- Navigation wiring: `docs/solutions/ui-bugs/brand-knowledge-page-missing-from-navigation.md`

### External References

- Supabase RLS best practices: subqueries over joins, `(SELECT auth.uid())` wrapping, SECURITY DEFINER helpers
- Supabase Realtime Broadcast from Database: trigger-based, scales better than `postgres_changes` for chat
- Next.js 14 route groups + parallel routes for workspace navigation
- OpenClaw agent pattern: SOUL.md per client, file-based memory, multi-step agentic loops
- YC AI agencies thesis: software margins on agency work, sell outcomes not tools

### Related Work

- AI Video queue system: PR branch `feat/ai-video-queue-system` (current branch — Postgres-backed queue pattern)
- Brainstorm: `docs/brainstorms/2026-03-16-mission-control-ux-redesign-brainstorm.md`
