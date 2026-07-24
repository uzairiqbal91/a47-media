# Workspace Model — Schema, RLS & Migration

**Last Updated: July 14, 2026**

## Overview

The workspace model transforms A47 from single-user SaaS into a multi-tenant agency platform. Each **client workspace** bundles a client's lens, brand kit, templates, social accounts, content library, and AI agent config under a single entity.

## One Authorization Predicate (U3, July 2026 — supersedes the two-model split)

**`created_by = actor OR is_staff(actor)`**, via `resolveWorkspaceActor(workspaceId, actorUserId)` in `src/lib/workspace/resolve-workspace-actor.ts`. Every workspace surface gates on it: chat, conversations, messages, the ContentFeed, automations, the brand kit, and the agent's tool executors.

### What this replaced, and why

Two access patterns used to coexist, and the rule was *"never collapse the two — agent tool executors still need the single-owner client even for staff-visible workspaces."* **That rule was the bug.** The `/w/[workspaceId]` layout was already cross-staff (owner fast-path, then an `is_staff()` fallback), so a staff member could open a colleague's workspace and then hit a 404 the instant they used its chat, listed its conversations, or read its feed — eight of ten staff, on every client workspace. The list surface and the detail surface disagreed about who was allowed in, which is the same class of bug this repo had already shipped once (see the solutions doc below).

The old `createWorkspaceScopedClient` (single-owner, throws) is **deleted**. Collapsing the two widens power by exactly zero: both wrappers ended in a service-role client after a pre-flight predicate, so the **workspace filter and the publisher filter were always the only real boundaries** — and they still are.

`createStaffWorkspaceSession` (`src/lib/workspace/staff-workspace-client.ts`) remains, for staff-**only** surfaces where the creator arm is deliberately *not* wanted. New RLS policies on Clients-section tables still check `is_staff(auth.uid())`.

### The actor is the human, not the workspace creator

An agent tool executor re-runs `resolveWorkspaceActor` on **every side-effecting tool call** — authorizing once at claim time widens the revocation window from a single tool call to the whole turn plus queue latency — and executes as **the human who sent the message** (`agent_tasks.triggered_by`). `runs.publisher_id`, `compliance_pieces.created_by` and `deduct_credits.p_user_id` all inherit that actor, and the compliance gate's separation-of-duties check is meaningless if the "creator" it compares against is not a real person.

**Canonical cross-staff list/open paths.** Because `client_workspaces` carries only the single-owner SELECT policy, a user-bound query returns only the caller's *own* workspaces — it does **not** widen to all staff. Cross-staff visibility therefore lives entirely at the service-client boundary, and a list surface and its detail/open surface must use the **same** model (or the list shows entries that 404 on click):

- **List** (Mission Control panel + `WorkspaceSidebar`): `listStaffClientWorkspaces(userId)` in `src/lib/clients/staff-client-list.ts` — service client after an `is_staff()` check, gated to clients with a Definitive master lens via the shared `getDefinitiveLensIds()` helper. Do not re-query `client_workspaces` with the user-bound client for a staff list; it silently returns only your own rows.
- **Open** (`src/app/w/[workspaceId]/layout.tsx`): owner fast-path via the user-bound client, then an `is_staff()` service-client fallback so a colleague's workspace resolves instead of `notFound()`.

This divergence was a real bug — the sidebar used a user-bound query (own workspaces only, no lens gate) while the panel used the service path, and `/w/[id]` 404'd for colleagues' workspaces. See `docs/solutions/integration-issues/mission-control-clients-definitive-lens-visibility.md`.

### `publishers.is_staff`

Added in `20260511_add_is_staff_to_publishers.sql`. The `prevent_self_update_is_staff` trigger blocks direct PATCH writes to this column from `authenticated` role (allowlisted on `service_role`). Granting staff requires admin SQL or a service-role update path.

The `is_staff(uid uuid)` SQL function (hardened with `SET search_path = public` in `20260512_harden_helper_functions_search_path.sql`) is the canonical staff check used by RLS policies and route helpers alike.

### Clients-section `SECURITY DEFINER` RPCs

The following functions are `SECURITY DEFINER` and **must** restrict EXECUTE to `service_role` only — they take caller identity as a parameter (not `auth.uid()`), so an open `authenticated` grant lets any signed-in user forge audit attribution and mutate cross-workspace state.

- `promote_master_to_definitive(p_lens_id, p_version_id, p_user_id)` — Master House Lens Definitive flip + audit row. `REVOKE FROM authenticated` shipped in `20260513_revoke_promote_master_definitive_from_authenticated.sql` (originally granted to authenticated; sec-new-01).
- `replace_current_editorial_guideline_version(...)` — atomic rollback path closing the zero-`is_current` window.
- `try_acquire_api_lease(p_scope, p_ttl_seconds)` / `release_api_lease(p_scope)` — row-level lease backing `withAdvisoryLock`.

Any new `SECURITY DEFINER` function on Clients-section tables that accepts caller identity as a parameter must follow the same `REVOKE` pattern. RLS doesn't help here — `SECURITY DEFINER` runs as the function owner, bypassing the policy stack.

## Client onboarding gate (LIVE since 2026-07-16)

The **editorial guideline is the client profile AND the onboarding gate** — a workspace unlocks (Chat/Content/Automations tabs) only when `client_workspaces.onboarding_status = 'onboarded'`, flipped by **approving** the guideline (approval also renders `rendered_markdown`, the only form `loadBrandIdentity` feeds the agent). Plan: `docs/plans/2026-07-16-001-feat-client-onboarding-lifecycle-brand-doc-plan.md`.

- **Enforcement (UI)**: `src/app/w/[workspaceId]/layout.tsx` — a workspace with `onboarding_status === 'onboarding'` redirects every tab into the onboarding flow (`src/components/mission-control/OnboardingFlow.tsx`). Only the literal `'onboarding'` value locks — **a missing/null status never bricks a workspace (fail-open by design)**.
- **The flip**: `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve` sets `onboarding_status='onboarded'` + `onboarded_at` + `onboarded_by` server-side (never a client-supplied approver id); the `.eq('onboarding_status','onboarding')` predicate makes re-approving a grandfathered client a no-op.
- **Grandfathering is DONE**: all 11 live workspaces were set to `'onboarded'` at rollout (2026-07-16), so the live operation (incl. berita ks) never locked. The four columns (`onboarding_status`, `onboarded_at`, `onboarded_by`, `content_language`) are server-managed via the `client_workspaces_block_client_writes` BEFORE INSERT OR UPDATE trigger (`supabase/migrations/20260716_client_onboarding_status_block_writes.sql`), and `owner_all` ANDs `is_staff(auth.uid())` into USING + WITH CHECK (`20260718_harden_client_workspaces_owner_all_staff_gate.sql`) — a non-staff signup cannot INSERT a workspace at all.
- **Lesson for any future gate**: grandfather existing rows BEFORE enforcing, and fail open on missing status.
- **Residual**: `/dashboard/clients` still exists — its retirement into Mission Control's Add-Client flow is incomplete.

## Entity Relationship

```mermaid
erDiagram
    auth_users ||--o{ client_workspaces : "owns (created_by)"
    client_workspaces ||--|| lenses : "primary lens"
    client_workspaces ||--o| brand_kits : "brand kit"
    client_workspaces ||--o{ agent_conversations : "conversations"
    client_workspaces ||--o{ agent_tasks : "tasks"
    client_workspaces ||--o{ runs : "runs"
    client_workspaces ||--o{ automations : "automations"
    client_workspaces ||--o{ content_outputs : "content"

    agent_conversations ||--o{ agent_messages : "messages"
    agent_conversations ||--o{ agent_tasks : "triggers"
    runs ||--o{ content_outputs : "produces"
```

## Core Tables

### `client_workspaces`

Central organizational unit. Single-owner model (TRIAGE #291).

| Column | Type | Description |
|--------|------|-------------|
| `id` | uuid PK | Auto-generated |
| `name` | text NOT NULL | Client display name |
| `slug` | text UNIQUE NOT NULL | URL-safe identifier |
| `lens_id` | uuid FK → lenses | Primary House Lens |
| `brand_kit_id` | uuid FK → brand_kits | Brand kit |
| `agent_config` | jsonb | Autonomy thresholds, preferences (validated by `agentConfigSchema`) |
| `created_by` | uuid FK → auth.users | Single owner |
| `archived_at` | timestamptz | Soft delete |

### `agent_config` Schema (Zod)

```typescript
{
  autoApproveEnabled: boolean      // default false
  autoApproveThreshold: number     // 0-100, default 90
  reviewThreshold: number          // 0-100, default 70
  preferredFormats: ContentFormat[] // default []
  maxDailyTokenBudget: number      // default 100000
  enabledTools: AgentToolName[]    // default []
  customInstructions?: string      // max 2000 chars
}
```

### `workspace_content_stats`

Materialized stats table, updated by trigger on `content_outputs.review_status` changes.

| Column | Type | Description |
|--------|------|-------------|
| `workspace_id` | uuid PK FK | One row per workspace |
| `draft_count` | integer | Content in draft |
| `pending_review_count` | integer | Awaiting operator review |
| `approved_count` | integer | Approved content |
| `published_count` | integer | Published to platforms |

## RLS Strategy — Ownership-Based

All workspace-scoped tables use the same RLS pattern:

```sql
-- Direct ownership on client_workspaces
CREATE POLICY "owner_all" ON client_workspaces
  FOR ALL USING (created_by = (SELECT auth.uid()) AND archived_at IS NULL);

-- Ownership via IN-subquery on scoped tables
CREATE POLICY "workspace_owner_all" ON agent_tasks
  FOR ALL USING (
    workspace_id IN (
      SELECT id FROM client_workspaces
      WHERE created_by = (SELECT auth.uid())
    )
  );
```

**Key rule**: When using `createServiceClient()` (bypasses RLS), always authorize first via `resolveWorkspaceActor()`. Never pass a raw service client to a tool executor, and never gate a workspace surface on `created_by` alone.

## Workspace-Scoped Tables

These existing tables have a nullable `client_workspace_id` FK:

- `runs`, `content_outputs`, `lenses`, `brand_kits`, `automations`
- `social_connections`, `ai_video_generations`, `brand_documents`, `user_templates`

Plus `workspace_id` on `credit_transactions` (for per-client cost reporting).

## Data Migration

### Strategy: One workspace per active lens

```
POST /api/workspaces/migrate { mode: 'self' }   # migrate current user
POST /api/workspaces/migrate { mode: 'all' }    # migrate all publishers
POST /api/workspaces/migrate { mode: 'dry-run' } # preview without changes
```

Migration logic (`src/lib/workspace/workspace-migration.ts`):
1. Creates one workspace per active (non-archived) lens
2. Assigns runs via `lens_version_id` → lens → workspace
3. Assigns content_outputs via parent run's workspace (batched by workspace)
4. Assigns automations via `lens_id`
5. Assigns publisher-scoped tables to default (first) workspace
6. Idempotent: skips already-assigned rows

### Cutover Gate (TRIAGE #299)

```
GET /api/workspaces/cutover-status
```

Returns readiness report. When all tables show zero NULL `client_workspace_id` rows, run `supabase/prepared/PREPARED_set_workspace_id_not_null.sql` to enforce NOT NULL constraints. (The file lives in `supabase/prepared/` — deliberately outside `supabase/migrations/`, so no replay tooling can ever auto-apply a cutover prod has not made.)

## File Locations

| Purpose | Path |
|---------|------|
| Types + Zod schemas | `src/lib/workspace/workspace-types.ts` |
| Scoped service client | `src/lib/workspace/workspace-scoped-client.ts` |
| Credit init utility | `src/lib/workspace/init-credits.ts` |
| Migration script | `src/lib/workspace/workspace-migration.ts` |
| Cutover verification | `src/lib/workspace/cutover-verification.ts` |
| CRUD API | `src/app/api/workspaces/route.ts`, `[id]/route.ts` |
| Migration API | `src/app/api/workspaces/migrate/route.ts` |
| Cutover status API | `src/app/api/workspaces/cutover-status/route.ts` |
