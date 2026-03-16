---
status: pending
priority: p1
issue_id: "266"
tags: [code-review, security, pr-119]
dependencies: []
---

# CRON_SECRET undefined allows unauthorized cron invocation

## Problem Statement

If `CRON_SECRET` env var is not set, the auth check `authHeader !== \`Bearer ${process.env.CRON_SECRET}\`` becomes `authHeader !== "Bearer undefined"`. An attacker sending `Authorization: Bearer undefined` would bypass authentication and trigger the queue drain at will.

## Findings

- `src/app/api/cron/ai-video-queue/route.ts:21` — no guard for undefined `CRON_SECRET`
- The existing automation cron at `src/app/api/cron/automation/route.ts` has the same vulnerability
- Impact: attacker can trigger drain function at will, causing unnecessary DB queries and BytePlus API calls (minor DoS)
- The drain function itself is CAS-guarded so no double-submission, but resource waste is the concern

## Proposed Solutions

### Option 1: Add explicit undefined guard (Recommended)

**Approach:** Check that `CRON_SECRET` is defined before comparison.

```typescript
const cronSecret = process.env.CRON_SECRET
if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
```

**Pros:**
- 2-line fix, zero risk
- Fixes both cron routes

**Cons:** None

**Effort:** 5 minutes
**Risk:** Low

## Technical Details

**Affected files:**
- `src/app/api/cron/ai-video-queue/route.ts:21`
- `src/app/api/cron/automation/route.ts` (same pattern)

## Acceptance Criteria

- [ ] CRON_SECRET undefined returns 401
- [ ] Both cron routes fixed
- [ ] Existing auth still works when CRON_SECRET is set

## Work Log

### 2026-03-16 - Initial Discovery

**By:** Claude Code (ce-review)
**Source:** Security Sentinel agent, PR #119 review
