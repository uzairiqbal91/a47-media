---
status: pending
priority: p2
issue_id: "314"
tags: [code-review, migration, mission-control]
dependencies: ["308"]
---

# Migration: Cutover SQL Transaction Wrap + Verify ai_image_generations Coverage

## Problem Statement

1. Cutover SQL (`PREPARED_set_workspace_id_not_null.sql`) pre-flight check and 9 ALTER TABLEs are not wrapped in an explicit transaction. A row inserted between check and ALTER could cause partial cutover.
2. `ai_image_generations` may have `client_workspace_id` column but is missing from both the migration's `publisherScopedTables` array and the cutover SQL.
3. Dead RPC attempt (`assign_content_outputs_workspace`) in migration code.

## Findings

- **Source**: Data Migration Expert (P1-6, P1-2, P2-4)
- `supabase/migrations/PREPARED_set_workspace_id_not_null.sql:67-76` — no explicit transaction
- `src/lib/workspace/workspace-migration.ts:225-231` — `publisherScopedTables` omits `ai_image_generations`
- `src/lib/workspace/workspace-migration.ts:173-207` — dead RPC call

## Proposed Solutions

### Fix 1: Wrap cutover SQL in BEGIN/COMMIT
### Fix 2: Verify ai_image_generations schema and add to migration if column exists
### Fix 3: Remove dead RPC attempt, use batched JS approach directly

- **Effort**: Small-Medium (45 min)

## Acceptance Criteria

- [ ] Cutover SQL wrapped in explicit transaction
- [ ] ai_image_generations included in migration if it has the FK column
- [ ] Dead RPC code removed from workspace-migration.ts
