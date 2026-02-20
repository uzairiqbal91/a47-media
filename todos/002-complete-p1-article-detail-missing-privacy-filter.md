---
status: pending
priority: p1
issue_id: "002"
tags: [code-review, security, performance]
dependencies: []
---

# Article Detail Page Missing Privacy Filter + select('*')

## Problem Statement

The article detail page queries the `news` table by ID without the required privacy filter (`.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`), allowing authenticated users to view other users' `user_search` articles by guessing IDs. It also uses `select('*')` which fetches heavy text columns unnecessarily.

The same privacy filter gap exists in the extract API route.

## Findings

- **Source**: Security Sentinel (HIGH-01), Performance Oracle (CRITICAL-1)
- **Files**:
  - `src/app/dashboard/articles/[id]/page.tsx` (lines 58-65) -- no auth check, no privacy filter, `select('*')`
  - `src/app/api/articles/[id]/extract/route.ts` -- has auth but no privacy filter on article fetch
- **Comparison**: `src/app/dashboard/articles/page.tsx` (line 54) correctly applies the privacy filter

## Proposed Solutions

### Option A: Add auth + privacy filter + column restriction
- Add `getUser()` call to article detail page
- Apply `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` filter
- Replace `select('*')` with explicit column list
- Apply same privacy filter in extract route
- **Pros**: Complete fix, consistent with articles list page
- **Effort**: Small (30 min)
- **Risk**: Low

## Recommended Action

Option A

## Technical Details

- **Affected files**:
  - `src/app/dashboard/articles/[id]/page.tsx`
  - `src/app/api/articles/[id]/extract/route.ts`
- **CLAUDE.md rule**: "Use `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` for all article queries"

## Acceptance Criteria

- [ ] Article detail page calls `getUser()` and applies privacy filter
- [ ] Article detail page uses explicit column selection instead of `select('*')`
- [ ] Extract API route applies privacy filter on article fetch
- [ ] Non-editorial articles owned by other users return 404

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | CLAUDE.md documents this as a critical gotcha |

## Resources

- PR: #24
- CLAUDE.md: "Privacy filters" section
