---
status: pending
priority: p3
issue_id: "233"
tags: [code-review, database, pr-114]
dependencies: ["227"]
---

# Migration Lacks CHECK Constraint on post_type Column

## Problem Statement
`supabase/migrations/20260313_add_post_type_to_content_output_posts.sql` adds `post_type TEXT` with no CHECK constraint, no DEFAULT, no index.

## Proposed Solutions
Add CHECK constraint for valid post_type values. Consider NOT NULL after backfill. Add index if queries will filter on post_type.

## Acceptance Criteria
- [ ] CHECK constraint added for valid values
- [ ] Index added if needed

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 security review | |
