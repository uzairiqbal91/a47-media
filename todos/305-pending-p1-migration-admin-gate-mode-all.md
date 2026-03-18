---
status: complete
priority: p1
issue_id: "305"
tags: [code-review, security, mission-control, migration]
dependencies: []
---

# Missing Admin Gate on Migration `mode: 'all'`

## Problem Statement

`POST /api/workspaces/migrate` with `{ mode: 'all' }` uses a service client to migrate ALL publishers' data into workspaces. Any authenticated user can trigger this — no admin role check exists.

**Why it matters**: Any logged-in user can create workspaces and assign content for every publisher on the platform.

## Findings

- **Source**: Security Sentinel (P2-01), Data Migration Expert (P0-5)
- **File**: `src/app/api/workspaces/migrate/route.ts:38-55`
- The comment says "admin only, requires service client" but no actual check exists

## Proposed Solutions

### Option A: Environment variable admin allowlist
```typescript
if (mode === 'all') {
  const ADMIN_IDS = (process.env.ADMIN_USER_IDS || '').split(',').filter(Boolean)
  if (!ADMIN_IDS.includes(user.id)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
}
```
- **Pros**: Simple, no schema changes
- **Cons**: Must update env var to add admins
- **Effort**: Small (10 min)

### Option B: Also restrict cutover-status endpoint
The cutover-status endpoint exposes platform-wide aggregate counts (total rows across all tables). Apply same admin guard.
- **Effort**: Small (5 min additional)

## Acceptance Criteria

- [ ] `mode: 'all'` returns 403 for non-admin users
- [ ] `mode: 'self'` and `mode: 'dry-run'` continue working for any authenticated user
- [ ] Cutover-status endpoint restricted to admins
