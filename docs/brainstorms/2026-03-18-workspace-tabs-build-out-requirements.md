---
date: 2026-03-18
topic: workspace-tabs-build-out
---

# Workspace Tabs Build-Out

## Problem Frame
Client workspaces (`/w/[workspaceId]`) have 4 tabs that are currently placeholder stubs: Content Library, Brand Setup, Automations, and Agent Config. Operators who navigate to these tabs see empty "coming soon" pages. The functionality already exists in the publisher dashboard — the work is adapting those existing pages to be workspace-scoped.

## Requirements

- R1. **Content Library** — Show all content outputs for the workspace in a filterable grid/list view. Filters: review status (draft, pending review, approved, rejected, published), format type. Uses the existing `/api/content-feed` endpoint (already workspace-scoped). Distinct from Chat + Feed in that it's a full browsable view without the chat panel.

- R2. **Brand Setup** — Full inline editing of the workspace's linked brand kit: brand colors, guidelines, and voice settings. Reuse existing brand kit components (BrandKitColors, BrandKitGuidelines, BrandKitAvatar) adapted to read/write the workspace's `brand_kit_id`-linked brand kit.

- R3. **Automations** — Adapt the existing `/dashboard/automations` page to workspace context. Show automations filtered by workspace. Toggle, run now, delete work the same way. "Create Automation" links to the existing wizard with workspace_id passed as context so new automations are linked to this workspace.

- R4. **Agent Config** — Simple settings form for the `agent_config` JSONB fields already on the workspace: auto-approve toggle + threshold slider, review threshold, preferred formats (multi-select), max daily token budget, enabled tools, custom instructions textarea. Save updates the workspace row directly.

## Success Criteria
- All 4 tabs render working UI with real data (no more 404s or placeholders)
- Operators can manage brand, automations, and agent config per-workspace
- Content Library shows workspace-scoped content with filters
- No regressions to existing dashboard pages

## Scope Boundaries
- Not building a new automation wizard — reuse existing one with workspace context
- Not changing the Chat + Feed tab behavior
- Not adding workspace member/team management (out of scope)
- Not adding new agent_config fields beyond what's already in the data model

## Key Decisions
- **Adapt, don't rebuild**: All tabs reuse existing dashboard components and API endpoints, re-scoped to workspace_id
- **Automations wizard reuse**: Navigate to existing wizard with workspace_id param rather than building inline creation
- **Full brand edit**: Operators can edit brand kit inline from workspace (not read-only)
- **Content Library shows all statuses**: Not just approved/published — all content with status filters

## Dependencies / Assumptions
- The `/api/content-feed` endpoint already supports `workspace_id` filtering (confirmed)
- The `/api/automations` endpoint needs workspace_id filtering added
- The `/api/brand-kit` endpoint needs workspace_id support or a parallel workspace-scoped endpoint
- The `agent_config` JSONB structure on `client_workspaces` is already defined and populated

## Outstanding Questions

### Deferred to Planning
- [Affects R2][Needs research] How does the dashboard brand kit API currently work? Does it need a new workspace-scoped endpoint or can it accept a workspace_id param?
- [Affects R3][Needs research] Does the automations API currently support workspace_id filtering, or does it need to be added?
- [Affects R3][Technical] How should the automation wizard receive and persist the workspace_id context?
- [Affects R1][Technical] Should Content Library reuse the ContentFeed component directly, or create a separate grid view?

## Next Steps
→ `/ce:plan` for structured implementation planning
