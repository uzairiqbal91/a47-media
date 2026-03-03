---
status: complete
priority: p2
issue_id: "103"
tags: [code-review, api-design, soft-delete, http-status]
dependencies: []
---

# Archive Endpoint Returns HTTP 200 for Blocked State (Should Be 409)

## Problem Statement
`POST /api/lens/[id]/archive` returns HTTP 200 with `{ blocked: true, dependencies: [...] }` when a lens cannot be archived due to active automations or default lens status. This violates HTTP semantics — a blocked operation should return 409 Conflict. Machine consumers (agents, automation tools) cannot distinguish success from blocked without parsing the response body.

## Findings
- **Sources**: Security Sentinel, Architecture Strategist, Agent-Native Reviewer, TypeScript Reviewer
- Current response: `NextResponse.json({ blocked: true, dependencies }, { status: 200 })`
- Four independent reviewers flagged this same issue
- Agent-native reviewer noted: no `error_code` field for machine parseability

## Proposed Solutions

### Option A: Return 409 Conflict with structured error (Recommended)
```typescript
return NextResponse.json(
  { blocked: true, error_code: 'ARCHIVE_BLOCKED_BY_DEPENDENCIES', dependencies },
  { status: 409 }
)
```
- **Pros**: Correct HTTP semantics, machine-parseable, agents can handle automatically
- **Cons**: Frontend fetch needs to handle 409 as non-error (show modal, not toast)
- **Effort**: Small
- **Risk**: Low — need to update frontend fetch to not treat 409 as fatal error

### Option B: Keep 200 but add error_code field
- **Pros**: No frontend change needed
- **Cons**: Still semantically wrong, agents can't use status code
- **Effort**: Tiny
- **Risk**: None

## Recommended Action
Option A — correct the HTTP status to 409 and update frontend handling.

## Technical Details
- **Affected files**: `src/app/api/lens/[id]/archive/route.ts`, `src/components/lens/LensCardGrid.tsx`

## Acceptance Criteria
- [ ] Archive endpoint returns 409 for blocked state
- [ ] Response includes `error_code` field
- [ ] Frontend handles 409 gracefully (shows dependency modal, not error toast)
- [ ] `npm run build` passes

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | 4 independent reviewers flagged same issue |

## Resources
- Branch: `feat/soft-delete-lens-protection`
