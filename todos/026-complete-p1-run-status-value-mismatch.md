---
status: pending
priority: p1
issue_id: "026"
tags: [code-review, data-integrity, wizard-overhaul]
dependencies: []
---

# Run Status Value Mismatch: 'complete' vs 'completed'

## Problem Statement

The storyboard step currently sets run status to `'complete'` (line 451-456 of `Step6ReviewStoryboard.tsx`), but the dashboard pages filter with `.eq('status', 'completed')` (note the 'd'). If these are different values in the database, completed runs may be invisible in the dashboard/library.

This is potentially an **existing production bug** that would be carried forward by the wizard overhaul plan.

## Findings

- **Source**: Architecture Strategist
- `dashboard/page.tsx` (line 57): filters `.eq('status', 'completed')`
- `dashboard/history/page.tsx` (line 49): filters `.eq('status', 'completed')`
- `dashboard/library/page.tsx` (line 100): filters `.eq('status', 'completed')`
- `Step6ReviewStoryboard.tsx` (line 451): sets `status: 'complete'`
- The plan's Phase 6.5 proposes consolidating status updates to Step 7 but uses `'complete'` (without 'd')

## Proposed Solutions

1. **Audit the database** for the canonical status value: `SELECT DISTINCT status FROM runs;`
2. Standardize on whichever value exists in production
3. Update the plan to use the correct value in Phase 6.5
- **Effort**: Small (1 query + 1-2 line fixes)

## Acceptance Criteria

- [ ] Database audited for actual status values
- [ ] Plan updated with correct canonical status value
- [ ] All dashboard queries and status updates use same value
- [ ] No runs are invisible due to mismatched status strings

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Possible existing production bug - verify immediately |
