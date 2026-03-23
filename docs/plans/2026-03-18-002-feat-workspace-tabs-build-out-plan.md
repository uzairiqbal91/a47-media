---
title: "feat: Build Out Workspace Tabs (Library, Brand, Automations, Config)"
type: feat
status: active
date: 2026-03-18
origin: docs/brainstorms/2026-03-18-workspace-tabs-build-out-requirements.md
---

# feat: Build Out Workspace Tabs (Library, Brand, Automations, Config)

## Overview

Replace the 4 placeholder stub pages in `/w/[workspaceId]/` with real, workspace-scoped UI. Each tab adapts existing dashboard functionality to workspace context rather than building from scratch.

## Problem Statement

Client workspaces have a tabbed interface with 5 tabs, but only "Chat + Feed" works. The other 4 show empty placeholders. Operators cannot manage brand settings, view content in a browsable library, configure automations, or adjust agent settings within the workspace — forcing them to context-switch to the old dashboard (which isn't workspace-scoped).

(see origin: `docs/brainstorms/2026-03-18-workspace-tabs-build-out-requirements.md`)

## Proposed Solution

Build all 4 tabs by adapting existing dashboard patterns with workspace scoping:

| Tab | Approach | New API Needed? | DB Migration? |
|-----|----------|----------------|---------------|
| Content Library | Reuse `ContentFeed` component (already workspace-scoped via `/api/content-feed`) in full-width layout | No | No |
| Brand Setup | Adapt brand kit components with new workspace-scoped API routes | Yes | No (column exists) |
| Automations | Adapt dashboard automations page + add workspace_id filtering to APIs | Yes (modify existing) | No (column exists) |
| Agent Config | New settings form writing to `client_workspaces.agent_config` JSONB | No (PATCH endpoint exists) | No |

## Technical Approach

### Phase 1: Foundation — Types & API Layer

**Priority**: Must be done first — all UI depends on correct API scoping.

#### 1a. Update TypeScript interfaces

**`src/types/database.ts`** — Add `client_workspace_id` to `Automation` interface:
```typescript
// In AutomationRow / Automation interface
client_workspace_id: string | null
```

**`src/types/brand-kit.ts`** — Add `client_workspace_id` to `BrandKit` interface:
```typescript
client_workspace_id: string | null
```

#### 1b. New workspace-scoped brand kit API

Create new routes that scope brand kit reads/writes by workspace ownership:

**`src/app/api/w/[workspaceId]/brand-kit/route.ts`** — GET + POST
- GET: Fetch the brand kit linked via `client_workspaces.brand_kit_id`
  - If `brand_kit_id` is null, return `{ brandKit: null }` (UI shows "Set up brand kit" prompt)
  - Use `createWorkspaceScopedClient(workspaceId, userId)` for ownership verification
- POST: Update colors, guidelines on the linked brand kit
  - If no brand kit exists yet, create one, set `client_workspace_id`, and update `client_workspaces.brand_kit_id` FK
  - Validate ownership via workspace scoping

**`src/app/api/w/[workspaceId]/brand-kit/avatar/route.ts`** — POST + DELETE
- Storage path: `workspace/${workspaceId}/avatar.{ext}` (NOT `${user.id}/avatar.{ext}`)
- Uses `createWorkspaceScopedClient` for ownership

#### 1c. Add workspace filtering to automations API

Modify existing routes (not new ones):

**`src/app/api/automations/route.ts`**:
- GET: Accept optional `workspace_id` query param. If present, filter `.eq('client_workspace_id', workspaceId)` + verify workspace ownership. If absent, fall back to current `publisher_id` behavior (backward compatible).
- POST: Accept optional `client_workspace_id` in body. If present, verify workspace ownership and write it to the row.

**`src/app/api/automations/[id]/toggle/route.ts`**, **`/run/route.ts`**, **`/route.ts` (DELETE)**:
- Before executing, verify the automation's `client_workspace_id` matches the caller's owned workspace (if workspace context is present). Reuse existing `publisher_id` checks as fallback.

**`src/app/dashboard/automations/wizard/page.tsx`**:
- Read `?workspace_id` from searchParams
- On submit, include `client_workspace_id: workspaceId` in the POST body
- On completion, redirect to `/w/${workspaceId}/automations` instead of `/dashboard/automations` when workspace context is present

### Phase 2: Tab Pages — UI

#### 2a. Content Library (`/w/[workspaceId]/library/page.tsx`)

**Distinction from Chat + Feed**: Library is full-width (no chat panel alongside). The chat panel is rendered in the layout but hidden via CSS when not on the default tab. Library provides a browsable archive view with the same data.

**Implementation**:
- Reuse `ContentFeed` and `ContentFeedFilters` components (already workspace-scoped)
- Same filter state pattern as the default page (`useState` for status/format)
- Full-width layout since ChatPanel is hidden on non-default tabs

```
src/app/w/[workspaceId]/library/page.tsx
├── ContentFeedFilters (status, format)
└── ContentFeed (reads workspace.id from useWorkspace context)
```

**Empty state**: "No content yet. Use the Chat + Feed tab to generate content for this client."

#### 2b. Brand Setup (`/w/[workspaceId]/brand/page.tsx`)

**Implementation**: Client component that fetches from the new workspace brand kit API and renders edit forms.

```
src/app/w/[workspaceId]/brand/page.tsx
├── Brand Colors section (color picker grid)
├── Brand Guidelines section (textarea with char counter)
├── Brand Avatar section (file upload with preview)
└── Voice Settings section (VoicesHub — publisher-global, reused as-is)
```

**Key patterns**:
- Fetch on mount from `/api/w/${workspaceId}/brand-kit`
- If `brandKit === null`, show "Set up brand kit" CTA that creates one on first save
- Save POSTs to `/api/w/${workspaceId}/brand-kit`
- Avatar upload POSTs to `/api/w/${workspaceId}/brand-kit/avatar`
- **Must audit and replace forbidden design tokens** from existing BrandKit components:
  - Replace `bg-white/40 backdrop-blur-xl` → `bg-card`
  - Replace `bg-neutral-*` → `bg-muted` or `bg-card`
  - Replace `text-neutral-*` → `text-foreground` or `text-muted-foreground`
  - Replace `border-neutral-*` → `border`
- VoicesHub remains publisher-scoped (no workspace adaptation needed)

**Edge case — no brand kit linked**: First POST auto-creates a brand kit row with `client_workspace_id = workspaceId` and updates `client_workspaces.brand_kit_id`.

#### 2c. Automations (`/w/[workspaceId]/automations/page.tsx`)

**Implementation**: Adapt the dashboard automations page pattern with workspace scoping.

```
src/app/w/[workspaceId]/automations/page.tsx
├── Stats bar (total, active, total runs) — workspace-scoped
├── AutomationCard grid (reuse existing component)
├── Create Automation button → /dashboard/automations/wizard?workspace_id={id}
└── Delete confirmation dialog
```

**Key changes from dashboard version**:
- Fetch: `GET /api/automations?workspace_id=${workspaceId}`
- Create link: `/dashboard/automations/wizard?workspace_id=${workspaceId}`
- Uses `useWorkspace()` to get workspaceId (available from WorkspaceProvider in layout)
- Same toggle/run/delete handlers calling existing API sub-routes

**Empty state**: "No automations yet. Create one to start generating content for this client automatically."

#### 2d. Agent Config (`/w/[workspaceId]/config/page.tsx`)

**Implementation**: New settings form component.

```
src/app/w/[workspaceId]/config/page.tsx
├── Auto-Approve section
│   ├── Toggle: autoApproveEnabled
│   ├── Slider: autoApproveThreshold (0-100, shown as %)
│   └── Slider: reviewThreshold (0-100, shown as %)
├── Content Formats section
│   └── Multi-select checkboxes: preferredFormats[]
├── Token Budget section
│   └── Number input: maxDailyTokenBudget
├── Custom Instructions section
│   └── Textarea with char counter (max 2000)
└── Save button
```

**Key patterns**:
- Read initial values from `useWorkspace().workspace.agent_config`
- Handle `agent_config === null`: use Zod defaults from `agentConfigSchema`
- Save via `PATCH /api/workspaces/${workspaceId}` with `{ agent_config: {...} }`
- Optimistic save with toast feedback (success/error)
- No `enabledTools` UI for now (array field exists but tool registry is not yet defined — show as disabled/hidden)

**Form controls** (all shadcn):
- `Switch` for autoApproveEnabled
- Custom slider or `Input type="range"` for thresholds
- `Checkbox` group for preferredFormats
- `Input type="number"` for token budget
- `Textarea` for customInstructions with `{length}/2000` counter

## System-Wide Impact

- **API surface parity**: Dashboard brand kit/automations APIs continue to work unchanged. New workspace-scoped routes are additive.
- **State lifecycle**: Brand kit creation from workspace tab creates a new row AND updates the workspace FK — must be atomic (wrap in transaction or use service client for both writes).
- **Error propagation**: API errors surface in UI via toast/banner (consistent with dashboard pattern). No silent failures.
- **Content feed**: Already workspace-scoped — no changes needed to the API.

## Acceptance Criteria

### R1: Content Library
- [ ] `/w/[workspaceId]/library` renders full-width content feed filtered by workspace
- [ ] Status and format filters work correctly
- [ ] Empty state shown when workspace has no content
- [ ] No 404 error on navigation

### R2: Brand Setup
- [ ] `/w/[workspaceId]/brand` shows brand colors, guidelines, avatar for workspace's linked brand kit
- [ ] Editing colors saves to the correct (workspace-linked) brand kit record
- [ ] Editing guidelines saves correctly
- [ ] Avatar upload stores at workspace-scoped path, not publisher path
- [ ] If no brand kit exists, first save creates one and links it to the workspace
- [ ] VoicesHub renders correctly (publisher-scoped, read/manage voices)
- [ ] No forbidden design tokens (`bg-neutral-*`, glassmorphism)

### R3: Automations
- [ ] `/w/[workspaceId]/automations` shows only automations for this workspace
- [ ] Toggle active/inactive works per-automation
- [ ] "Run Now" triggers generation and refreshes the card
- [ ] "Create Automation" navigates to wizard with `?workspace_id=` param
- [ ] Wizard writes `client_workspace_id` on creation
- [ ] Wizard redirects back to `/w/[workspaceId]/automations` on completion
- [ ] Delete works with confirmation dialog
- [ ] Empty state with create CTA

### R4: Agent Config
- [ ] `/w/[workspaceId]/config` renders settings form with current config values
- [ ] Null/missing `agent_config` renders Zod defaults without crashing
- [ ] Toggle auto-approve on/off saves correctly
- [ ] Threshold sliders save correctly
- [ ] Preferred formats multi-select saves correctly
- [ ] Token budget saves correctly
- [ ] Custom instructions textarea with char counter saves correctly
- [ ] Save shows success/error toast

### Cross-cutting
- [ ] All tabs follow design system (Saira headings, Montserrat body, semantic tokens)
- [ ] All workspace mutations use `createWorkspaceScopedClient` for ownership verification
- [ ] Dashboard automations/brand kit pages continue to work unchanged
- [ ] No TypeScript errors after interface updates

## Dependencies & Risks

**Dependencies**:
- `client_workspace_id` column must already exist on `automations` and `brand_kits` tables (confirmed via prepared migrations)
- `PATCH /api/workspaces/[id]` endpoint must accept `agent_config` (confirmed)
- WorkspaceProvider must provide workspace data (confirmed)

**Risks**:
- **Existing automations without workspace_id**: Automations created before workspace scoping have `client_workspace_id = null`. These won't appear in any workspace tab. Acceptable for now — they remain accessible from the old dashboard.
- **Wizard navigation break**: Clicking "Create Automation" leaves the workspace shell. The operator lands in the dashboard wizard. This is a known UX compromise per the brainstorm decision to reuse the wizard rather than rebuild it. Mitigated by redirecting back to workspace on completion.
- **Shared brand kit edits**: If two workspaces somehow share a `brand_kit_id`, edits from one affect the other. In practice, the auto-create flow ensures each workspace gets its own brand kit.

## Implementation Order

1. **TypeScript interfaces** — Add `client_workspace_id` to Automation and BrandKit types
2. **Automations API** — Add workspace_id filtering to GET, client_workspace_id to POST
3. **Wizard workspace support** — Read `?workspace_id`, write it on create, redirect back
4. **Brand kit API** — New workspace-scoped routes (`/api/w/[workspaceId]/brand-kit`)
5. **Agent Config page** — New form (no API changes needed)
6. **Automations tab page** — Adapt dashboard automations page
7. **Brand Setup tab page** — Adapt brand kit components with token audit
8. **Content Library tab page** — Simplest, reuse ContentFeed full-width
9. **Test all tabs end-to-end** on a fresh workspace

## Sources & References

### Origin
- **Origin document:** [docs/brainstorms/2026-03-18-workspace-tabs-build-out-requirements.md](docs/brainstorms/2026-03-18-workspace-tabs-build-out-requirements.md) — Key decisions: adapt don't rebuild, reuse automation wizard with workspace_id param, full brand edit inline, all content statuses with filters.

### Internal References
- Dashboard Library: `src/app/dashboard/library/page.tsx`
- Dashboard Automations: `src/app/dashboard/automations/page.tsx`
- Dashboard Brand Kit: `src/app/dashboard/templates/page.tsx` (brand-kit tab)
- Brand Kit Components: `src/components/brand-kit/BrandKitColors.tsx`, `BrandKitGuidelines.tsx`, `BrandKitAvatar.tsx`
- Automation Card: `src/components/automations/AutomationCard.tsx`
- Automation Wizard: `src/app/dashboard/automations/wizard/page.tsx`
- Workspace Types: `src/lib/workspace/workspace-types.ts` (AgentConfig, agentConfigSchema)
- Workspace Scoped Client: `src/lib/workspace/workspace-scoped-client.ts`
- Content Feed API: `src/app/api/content-feed/route.ts` (already workspace-scoped)
- Workspace API: `src/app/api/workspaces/[id]/route.ts` (PATCH for agent_config)

### Institutional Learnings
- Publisher table gotcha: `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`
- Library overhaul patterns: `docs/solutions/architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md`
- Brand knowledge scope alignment: `docs/solutions/architecture-decisions/brand-knowledge-page-document-driven-refactor.md`
- Mission control architecture: `docs/solutions/architecture-decisions/mission-control-ux-redesign-agent-centric-platform.md`
