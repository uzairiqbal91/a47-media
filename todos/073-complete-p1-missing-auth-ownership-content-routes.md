---
status: complete
priority: p1
issue_id: "073"
tags: [code-review, security, authentication, authorization]
dependencies: []
---

# Missing Explicit Auth/Ownership Check on Content API Routes

## Problem Statement
Neither `/api/runs/[id]/content/route.ts` nor `/api/runs/[id]/content/refine/route.ts` explicitly call `supabase.auth.getUser()` to verify the requesting user is authenticated and owns the run. They rely entirely on RLS, but the concurrency check uses `createServiceClient()` which bypasses RLS. If RLS policies on `runs` are misconfigured, cross-tenant access is possible.

## Findings
- **Source**: Security Sentinel
- Content route queries `.eq('id', runId)` without verifying `run.publisher_id === user.id`
- Service client bypasses RLS for concurrency check
- Credit deduction uses `run.publisher_id` — if user A accesses user B's run, credits deducted from B

## Proposed Solutions

### Option A: Explicit auth + ownership check (Recommended)
Add at the top of both routes:
```typescript
const { data: { user } } = await supabase.auth.getUser()
if (!user) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
// After fetching run:
if (run.publisher_id !== user.id) {
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
}
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Both routes verify authenticated user
- [ ] Both routes verify user owns the run
- [ ] 401 returned for unauthenticated requests
- [ ] 403 returned for unauthorized access

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From security review |
