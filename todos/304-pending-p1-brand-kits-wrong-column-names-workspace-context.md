---
status: complete
priority: p1
issue_id: "304"
tags: [code-review, bug, mission-control, agent]
dependencies: []
---

# Bug: brand_kits Property Access Mismatch in workspace-context.ts

## Problem Statement

`workspace-context.ts` references `k.primary_color` and `k.secondary_color` but the Supabase query selects `colors, guidelines, avatar_url`. These fields don't exist — the agent system prompt always renders "Not set" for brand colors, producing misleading context for every AI agent response.

**Why it matters**: Every agent conversation includes wrong brand kit context, potentially affecting content tone and quality.

## Findings

- **Source**: TypeScript Reviewer (P2-9), Code Simplicity Reviewer (#11)
- **File**: `src/lib/agent/workspace-context.ts:83-88`
- **Query (line 36)**: selects `id, colors, guidelines, avatar_url`
- **Template (lines 86-87)**: accesses `k.name`, `k.primary_color`, `k.secondary_color` — none exist in SELECT

Per CLAUDE.md: brand_kits table uses `(colors, guidelines, avatar_url)` not `(name, primary_color, secondary_color, logo_url)`.

## Proposed Solutions

### Option A: Fix column references to match actual schema
- Access `k.colors` (JSON with color data), `k.guidelines` (text)
- Add `name` to the SELECT if needed
- **Pros**: Quick fix, uses correct schema
- **Cons**: Need to understand `colors` JSON structure
- **Effort**: Small (15 min)

## Acceptance Criteria

- [ ] Agent system prompt correctly includes brand colors from the `colors` column
- [ ] Agent system prompt includes brand guidelines from the `guidelines` column
- [ ] No `undefined` or "Not set" values when brand kit data exists
