---
status: complete
priority: p1
issue_id: "306"
tags: [code-review, security, mission-control]
dependencies: []
---

# Review/Publish Endpoints Skip Authorization When workspace_id is NULL

## Problem Statement

The review and publish endpoints check workspace ownership only when `contentOutput.client_workspace_id` is truthy. Pre-migration content (NULL workspace ID) has NO ownership check — any authenticated user who guesses the UUID can approve, reject, or publish other users' content.

**Why it matters**: During the migration period, all existing content outputs are vulnerable to unauthorized review/publish actions.

## Findings

- **Source**: Security Sentinel (P3-03), Learnings Researcher (IDOR pattern #1)
- **File**: `src/app/api/content-feed/[id]/review/route.ts:55-65`
- **File**: `src/app/api/content-feed/[id]/publish/route.ts:51-61`
- The `if (contentOutput.client_workspace_id) {...}` block has no `else` fallback authorization

## Proposed Solutions

### Option A: Add fallback ownership check via run publisher_id
```typescript
if (contentOutput.client_workspace_id) {
  // existing workspace ownership check
} else {
  const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
  if ((run as any)?.publisher_id !== user.id) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
}
```
- **Pros**: Covers migration period, uses existing join data
- **Effort**: Small (15 min per endpoint)

## Acceptance Criteria

- [ ] Review endpoint returns 403 when user doesn't own the content (via run publisher_id)
- [ ] Publish endpoint returns 403 when user doesn't own the content
- [ ] Both endpoints continue working for workspace-scoped content
