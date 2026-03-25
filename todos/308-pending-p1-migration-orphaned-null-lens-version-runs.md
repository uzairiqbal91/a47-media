---
status: complete
priority: p1
issue_id: "308"
tags: [code-review, migration, mission-control]
dependencies: []
---

# Migration: Runs with NULL lens_version_id Will Be Orphaned

## Problem Statement

The workspace migration assigns runs by joining through `lens_version_id → lens_versions.lens_id → workspace`. Runs with `lens_version_id = NULL` (e.g., podcast runs, manually created runs) are never assigned a workspace. These orphaned rows block the NOT NULL cutover.

**Why it matters**: The cutover SQL will ABORT with "N runs still have NULL client_workspace_id", preventing the migration from completing.

## Findings

- **Source**: Data Migration Expert (P0-1)
- **File**: `src/lib/workspace/workspace-migration.ts:148-169`
- `runs.lens_version_id` is nullable (confirmed in `src/types/podcast.ts:7`)

## Proposed Solutions

### Option A: Add catch-all assignment after lens-based loop
After step 4 (lens-based run assignment), assign remaining unassigned runs to the default/first workspace:
```typescript
const { data: orphanedRuns } = await client
  .from('runs')
  .update({ client_workspace_id: defaultWorkspaceId })
  .eq('publisher_id', publisherId)
  .is('client_workspace_id', null)
  .select('id')
report.runsAssigned += orphanedRuns?.length ?? 0
```
- **Effort**: Small (15 min)

## Acceptance Criteria

- [ ] All runs for a publisher have a `client_workspace_id` after migration
- [ ] Cutover verification reports `ready: true` for publishers with NULL lens_version_id runs
