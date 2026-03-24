---
status: complete
priority: p2
issue_id: 325
tags: [code-review, quality, pr-131]
dependencies: []
---

# Dead RPC Call and any Type in monitor-queue.ts

## Problem Statement

Two issues in `scripts/stress-test/monitor-queue.ts`:

1. **Dead RPC call** (lines 45-47): Calls `supabase.rpc('get_test_user_ids_for_monitor')` which doesn't exist (no migration). Result is never used — unconditionally falls through to `listUsers`. Adds wasted network call every 5s poll cycle.

2. **`any` type** (line 167): `let lastResult: any = null` — `pollStatus` returns a typed object, should use it.

## Proposed Solutions

### Fix both:
```typescript
// Remove dead RPC call, keep only listUsers:
async function getTestUserIds(): Promise<string[]> {
  const { data: users } = await supabase.auth.admin.listUsers({ perPage: 100 })
  return (users?.users || [])
    .filter(u => u.email?.match(/^stress-test-\d+@a47-test\.local$/))
    .map(u => u.id)
}

// Type lastResult properly:
let lastResult: { total: number; counts: StatusCounts; avgCompletionTime: number } | null = null
```

## Acceptance Criteria

- [ ] Dead RPC call removed
- [ ] `lastResult` properly typed

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-18 | Created from PR #131 code review | TypeScript + Simplicity agents both flagged |
