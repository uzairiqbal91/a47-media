---
status: complete
priority: p3
issue_id: "110"
tags: [code-review, performance, soft-delete]
dependencies: []
---

# Parallelize Archive Dependency Checks with Promise.all

## Problem Statement
The archive endpoint in `src/app/api/lens/[id]/archive/route.ts` runs two sequential dependency checks:
1. Check active automations using this lens
2. Check if lens is publisher's default

These are independent queries that could run in parallel with `Promise.all`, saving one round-trip latency.

## Findings
- **Sources**: Performance Oracle
- Two sequential Supabase queries that don't depend on each other
- Savings: ~50ms per archive request (one DB round trip)
- Low impact since archiving is infrequent, but easy to fix

## Proposed Solution
```typescript
const [automationsResult, defaultLensResult] = await Promise.all([
  supabase.from('automations').select('id, name')...,
  supabase.from('publishers').select('default_lens_id')...
])
```
- **Effort**: Tiny
- **Risk**: None

## Technical Details
- **Affected files**: `src/app/api/lens/[id]/archive/route.ts`

## Acceptance Criteria
- [ ] Both dependency checks run in parallel
- [ ] Archive behavior unchanged
- [ ] `npm run build` passes

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | Performance oracle flagged |

## Resources
- Branch: `feat/soft-delete-lens-protection`
