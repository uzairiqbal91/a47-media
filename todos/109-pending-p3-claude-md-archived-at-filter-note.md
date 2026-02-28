---
status: pending
priority: p3
issue_id: "109"
tags: [code-review, documentation, maintenance, soft-delete]
dependencies: []
---

# Add CLAUDE.md Note About archived_at Filter Requirement

## Problem Statement
The soft-delete pattern adds `.is('archived_at', null)` across 13+ query files. Any new query touching `lenses` table risks forgetting this filter, which would expose archived lenses in UI. There's no documented convention in CLAUDE.md to catch this.

## Findings
- **Sources**: Architecture Strategist
- 13 files modified with `.is('archived_at', null)` filter
- No existing CLAUDE.md note about this pattern
- Future developers could easily miss the filter on new lens queries

## Proposed Solution
Add to CLAUDE.md under "Database Conventions > Schema Rules":
```markdown
- **Soft-delete (lenses)**: `archived_at TIMESTAMPTZ` — always add `.is('archived_at', null)` to lens queries EXCEPT Library/History pages (which JOIN to archived lenses for badge display).
```
- **Effort**: Tiny
- **Risk**: None

## Technical Details
- **Affected files**: `CLAUDE.md`

## Acceptance Criteria
- [ ] CLAUDE.md documents the archived_at filter convention
- [ ] Note explains the Library/History exception

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | Architecture strategist flagged maintenance risk |

## Resources
- Branch: `feat/soft-delete-lens-protection`
