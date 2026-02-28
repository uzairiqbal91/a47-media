---
status: complete
priority: p2
issue_id: "106"
tags: [code-review, performance, database, soft-delete]
dependencies: []
---

# Consolidate Redundant Lens Queries in Automation Routes

## Problem Statement
Both `src/app/api/automations/[id]/run/route.ts` and `src/app/api/automations/[id]/toggle/route.ts` fetch the automation first, then do a separate query to check if the lens is archived. The archived_at check could be done in the same query that fetches the automation (via JOIN), saving one round trip per request.

## Findings
- **Sources**: Performance Oracle
- Each route does: (1) fetch automation → (2) separate lens query to check archived_at
- Could be combined into a single query with JOIN through lens_versions → lenses
- Saves ~1 database round trip per request (two routes affected)

## Proposed Solution
Consolidate into a single query that JOINs through to lenses:
```typescript
const { data: automation } = await supabase
  .from('automations')
  .select(`*, lens_versions!inner(lenses!inner(archived_at))`)
  .eq('id', id)
  .single()
```
- **Pros**: Eliminates redundant DB call, simpler code
- **Cons**: Slightly more complex select string
- **Effort**: Small
- **Risk**: Low

## Technical Details
- **Affected files**: `src/app/api/automations/[id]/run/route.ts`, `src/app/api/automations/[id]/toggle/route.ts`

## Acceptance Criteria
- [ ] Both routes use single query with JOIN
- [ ] Archived lens check still works correctly
- [ ] `npm run build` passes

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | Performance oracle flagged |

## Resources
- Branch: `feat/soft-delete-lens-protection`
