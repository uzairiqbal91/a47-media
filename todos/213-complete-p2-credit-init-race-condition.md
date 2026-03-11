---
status: pending
priority: p2
issue_id: "213"
tags: [code-review, race-condition, credits]
---

## Problem Statement

Both `/api/credits/route.ts` and `dashboard/layout.tsx` auto-initialize credits on PGRST116 (row not found). When a new user loads the dashboard for the first time, both paths fire simultaneously, creating a race condition on the initial INSERT.

## Findings

The credit initialization flow has two entry points:

1. **`src/app/api/credits/route.ts`** - API route that checks for existing credits, inserts on PGRST116
2. **`src/app/dashboard/layout.tsx`** - Layout component that also checks and inserts on PGRST116

On a new user's first page load, both paths execute concurrently:

- If both detect PGRST116 (no existing row), both attempt to INSERT
- One succeeds, the other hits a unique constraint violation
- The layout swallows the error silently
- The API route returns a 500 error to the client

This race is deterministic for every new user's first visit.

## Proposed Solutions

Use Supabase's upsert with conflict handling in both locations:

```typescript
.upsert(
  { publisher_id, balance: initialBalance },
  { onConflict: 'publisher_id', ignoreDuplicates: true }
)
```

This makes both paths idempotent. The first to execute creates the row, the second is a no-op.

## Technical Details

- **Files affected:**
  - `src/app/api/credits/route.ts` (replace SELECT+INSERT with upsert)
  - `src/app/dashboard/layout.tsx` (replace SELECT+INSERT with upsert)
- **Trigger condition:** New user's first dashboard page load
- **Current behavior:** One path succeeds, the other either silently fails or returns 500
- **Proposed behavior:** Both paths are idempotent via `ON CONFLICT DO NOTHING`

## Acceptance Criteria

- [ ] Concurrent credit initialization from both paths is idempotent
- [ ] No 500 errors are returned during first-time user initialization
- [ ] The initial credit balance is set correctly regardless of which path executes first
- [ ] Existing users with initialized credits are unaffected
