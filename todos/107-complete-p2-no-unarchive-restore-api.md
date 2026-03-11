---
status: complete
priority: p2
issue_id: "107"
tags: [code-review, agent-native, api-design, soft-delete]
dependencies: []
---

# Add Unarchive/Restore API and Archived Lens Listing

## Problem Statement
The soft-delete implementation allows archiving lenses but provides no way to:
1. List archived lenses (they're filtered from all queries)
2. Restore/unarchive a lens (set `archived_at` back to NULL)
3. Check if a specific lens is archived (no status endpoint)

This creates an agent-native gap — 3 of 11 expected capabilities are missing. Users who accidentally archive a lens have no self-service recovery path.

## Findings
- **Sources**: Agent-Native Reviewer
- 8/11 archive capabilities are accessible (create, read, update, delete/archive, filter, block, validate, badge)
- 3 missing: list archived, unarchive/restore, check archive status
- Currently, restoring a lens requires manual Supabase dashboard access

## Proposed Solutions

### Option A: Full restore API (Recommended for future)
- `GET /api/lens?include_archived=true` — list with optional archived filter
- `POST /api/lens/[id]/restore` — set `archived_at = NULL`
- **Pros**: Complete self-service, agent-accessible
- **Cons**: More endpoints to maintain
- **Effort**: Medium
- **Risk**: Low

### Option B: Defer to manual Supabase access
- **Pros**: No code needed
- **Cons**: Not self-service, not agent-accessible
- **Effort**: None
- **Risk**: User frustration on accidental archive

## Technical Details
- **Affected files**: New route files, lens list page (add archived tab/filter)

## Acceptance Criteria
- [ ] Users can see a list of their archived lenses
- [ ] Users can restore an archived lens
- [ ] Agents can check lens archive status via API

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | Agent-native reviewer flagged 3 missing capabilities |

## Resources
- Branch: `feat/soft-delete-lens-protection`
