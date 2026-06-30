# Workspace Model — Schema, RLS & Migration

**Last Updated: May 13, 2026**

## Overview

The workspace model transforms A47 from single-user SaaS into a multi-tenant agency platform. Each **client workspace** bundles a client's lens, brand kit, templates, social accounts, content library, and AI agent config under a single entity.

## Two Ownership Models (PR #222, May 2026)

Two access patterns now coexist on `client_workspaces`. Pick the right one for each new feature.

| Model | Use for | Helper | RLS pattern |
|-------|---------|--------|-------------|
| **Single-owner** (original) | Auto-created signup workspaces, agent tool executors, content-generation routes where one human owns the workspace | `createWorkspaceScopedClient(workspaceId, userId)` | `created_by = auth.uid()` |
| **Cross-staff visible** (Clients section) | `/clients` surface, 5-step pipeline routes, editorial guideline routes, Mission Control filter | `createStaffWorkspaceSession(workspaceId, staffUserId)` from `src/lib/workspace/staff-workspace-client.ts` | `is_staff(auth.uid())` on the new Clients-section tables; `client_workspaces` itself has **only** the `created_by`-based SELECT policy (no cross-staff policy), so cross-staff reads **must** go through the service client after `is_staff()` verification — see the canonical list/open paths below |

**Why both:** the original model is correct for product surfaces where workspace ownership is the privacy boundary (your dashboard, your runs, your content). The new model is correct for the internal agency surface where any A47 staff member must be able to pick up any client without explicit per-workspace ACLs. Per-client ACLs are out of scope for v1 of the Clients section.

**Never collapse the two.** Agent tool executors still pass through `createWorkspaceScopedClient` even for cross-staff workspaces — the tool's privacy boundary is the human who triggered it, not workspace visibility.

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

**Key rule**: When using `createServiceClient()` (bypasses RLS), always verify ownership first via `createWorkspaceScopedClient()`. Never pass raw service client to tool executors.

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

Returns readiness report. When all tables show zero NULL `client_workspace_id` rows, run `PREPARED_set_workspace_id_not_null.sql` to enforce NOT NULL constraints.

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
