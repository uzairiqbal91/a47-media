---
status: pending
priority: p2
issue_id: "311"
tags: [code-review, typescript, mission-control]
dependencies: []
---

# TypeScript: Eliminate `any` Casts in 4 Files

## Problem Statement

Multiple files use `as any` or untyped `any` for Supabase join results. These hide potential runtime bugs (see brand_kits mismatch, todo #304).

## Findings

- **Source**: TypeScript Reviewer (P1-2,3,4, P2-5)
- `src/lib/automation/orchestrator.ts:42,59,60,134` — `json_payload: any`, `contentData: any`, `storyboardData: any`, `as any` cast
- `src/lib/agent/workspace-context.ts:70-77` — cascade of `Record<string, unknown>` + `as any`
- `src/app/api/content-feed/route.ts:131-132` — `as any` for format_specs and news joins
- `src/lib/agent/agent-loop.ts:189-191` — `response.json()` returns `Promise<any>`

## Proposed Solutions

### Option A: Define interfaces for Supabase query result shapes
1. Extract `firstOrSelf` to `src/lib/supabase/utils.ts` (shared utility)
2. Define typed interfaces per query (e.g., `WorkspaceQueryResult`, `LensWithVersions`)
3. Add `OpenRouterResponse` interface for agent loop
4. Use `Record<string, unknown>` minimum for `contentData`/`storyboardData`

- **Effort**: Medium (1-2 hours)

Also fix:
- Unused import `enforceTextLimits` in `confidence-scorer.ts:8`
- `FeedItem.reviewStatus` should use `ReviewStatus` union type
- Move `MAX_MESSAGES_IN_CONTEXT` to module-level constants

## Acceptance Criteria

- [ ] Zero `as any` casts in new PR files
- [ ] `firstOrSelf` extracted to shared utility
- [ ] OpenRouter response typed
- [ ] No unused imports
