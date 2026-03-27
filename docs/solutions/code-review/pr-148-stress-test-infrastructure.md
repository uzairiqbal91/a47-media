---
title: "PR #148 Review: Stress-test env-gated status endpoint + 600-video monitor"
category: code-review
date: 2026-03-25
severity: medium
tags:
  - stress-test
  - security
  - supabase-url-length
  - code-review
  - pr-148
  - regex-drift
  - unused-constant
component: scripts/stress-test, src/app/api/stress-test-status
symptoms:
  - "verify-test-results.ts .in() calls pass unbatched ID arrays, will fail at 300+ test users"
  - "Email regex missing 'surge' pattern silently excludes surge test users from verification"
  - "Unvalidated ?since= query param on status route (pre-existing from PR #131)"
  - "Raw error messages leaked in API responses (pre-existing from PR #131)"
  - "Auth token passed via query string instead of header (pre-existing from PR #131)"
root_cause:
  type: implementation-gap
  detail: "Batch chunking pattern documented in CLAUDE.md not applied to new script; pre-existing security findings from PR #131 review remain unaddressed"
verdict: merge-safe-with-script-bugs
related:
  - docs/solutions/code-review/stress-test-pr131-p1-p2-fixes.md
  - docs/solutions/integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md
  - docs/solutions/integration-issues/stress-test-production-contamination-audit-and-cleanup.md
  - docs/solutions/performance-issues/byteplus-stress-test-gpu-scheduling-bottleneck.md
  - docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md
---

# PR #148 Code Review: Stress Test Enhanced Monitoring

## Overview

Multi-agent code review of PR #148 ("feat(stress-test): env-gated status endpoint + enhanced monitor for 600-video rerun"). 6 review agents ran in parallel: Security Sentinel, Performance Oracle, Architecture Strategist, Kieran TypeScript Reviewer, Code Simplicity Reviewer, and Learnings Researcher.

**Verdict**: Safe to merge for production. The only production code change (removing `VERCEL_ENV === 'production'` guard from `/api/stress-test-status`) is minimal and correctly gated by `STRESS_TEST_STATUS_TOKEN` env var with `timingSafeEqual`. However, two script bugs will break the 600-video stress test workflow.

## Findings Summary

| Severity | Count | Category |
|----------|-------|----------|
| P1 (Merge blocker) | 0 | — |
| P2 (Should fix) | 2 | Script bugs that will break at scale |
| P2 (Pre-existing) | 3 | Security patterns from PR #131 still unresolved |
| P3 (Nice-to-have) | 4 | Code quality improvements |

## Root Cause Analysis

### Bug #1: `.in()` queries not chunked in verify-test-results.ts

`BATCH_SIZE = 50` was declared at line 105 but never wired into any query. All 9 `.in('publisher_id', testUserIds)` calls (lines 135, 148, 179, 192, 245, 264, 307, 344, 383) pass the full array directly. With 300+ UUIDs (~11KB URL), PostgREST rejects the request with 414 URI Too Long.

This violates the CLAUDE.md rule: *"`.in()` URL length limit: Use `queryInChunks()` pattern (batch at 50 IDs) for large ID sets."*

The PR description claims "All `.in()` queries batched at 50 IDs" — this is incorrect for `verify-test-results.ts`.

### Bug #2: Regex missing `|surge` variant

`verify-test-results.ts:97` uses `/^stress-(test|signup|hackathon)-/` while `route.ts:95` and `monitor-queue.ts:87` correctly use `/^stress-(test|surge|signup|hackathon)-/`. Users created by `scenarios/signup-surge.js` are silently excluded from verification, producing inaccurate reports.

### Pre-existing Issues #3-5 (from PR #131, still unresolved)

These were flagged in PR #131's code review (`docs/solutions/code-review/stress-test-pr131-p1-p2-fixes.md`) but never addressed:

- **#3**: `?since=` param (route.ts:118) — raw user string passed to `.gte('created_at', since)` without ISO date validation
- **#4**: Error messages (route.ts:270) — raw `err.message` returned to client, could reveal DB schema
- **#5**: Token in query string (route.ts:62) — `?token=<value>` logged in access logs, CDN, browser history

## Recommended Fixes

### Fix #1: Chunk all `.in()` queries in verify-test-results.ts

Add a `queryInChunks` helper and replace all 9 direct `.in()` calls:

```typescript
async function queryInChunks<T>(
  buildQuery: (ids: string[]) => PromiseLike<{ data: T[] | null; error: any; count?: number | null }>,
  allIds: string[],
): Promise<T[]> {
  const results: T[] = []
  for (let i = 0; i < allIds.length; i += BATCH_SIZE) {
    const chunk = allIds.slice(i, i + BATCH_SIZE)
    const { data, error } = await buildQuery(chunk)
    if (error) throw error
    if (data) results.push(...data)
  }
  return results
}
```

### Fix #2: Add `|surge` to regex

```typescript
// verify-test-results.ts line 97 — BEFORE:
u.email?.match(/^stress-(test|signup|hackathon)-.*@a47-test\.local$/)
// AFTER:
u.email?.match(/^stress-(test|surge|signup|hackathon)-.*@a47-test\.local$/)
```

### Fix #3: Validate `?since=` parameter

```typescript
} else {
  const parsed = new Date(sinceParam)
  if (isNaN(parsed.getTime())) {
    return NextResponse.json({ error: 'Invalid "since" parameter' }, { status: 400 })
  }
  sinceDate = parsed.toISOString()
}
```

### Fix #4: Sanitize error responses

```typescript
console.error('[stress-test-status] Unhandled error:', err)
return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
```

### Fix #5: Remove query string token authentication

```typescript
const headerToken = req.headers.get('authorization')?.replace('Bearer ', '')
if (!headerToken) {
  return NextResponse.json({ error: 'Missing Authorization header' }, { status: 401 })
}
```

## Prevention Strategies

### 1. Enable `noUnusedLocals` in tsconfig.json

Would have caught `BATCH_SIZE` declared but never referenced at compile time:

```jsonc
{
  "compilerOptions": {
    "noUnusedLocals": true
  }
}
```

### 2. Extract shared regex patterns to a single module

The email pattern `/^stress-(test|surge|signup|hackathon)-.*@a47-test\.local$/` exists in 6+ files with slight variations. A canonical constant eliminates drift:

```typescript
// scripts/stress-test/helpers/constants.ts
export const TEST_USER_EMAIL_REGEX = /^stress-(test|surge|signup|hackathon)-.*@a47-test\.local$/
```

### 3. Track review findings as issues before merge

PR #131 findings were acknowledged but never resolved. Policy: when a code review identifies a problem deferred to a future PR, create a GitHub issue before merge. "Will fix later" without a ticket is equivalent to "will not fix."

### 4. API route security checklist

Any PR adding/modifying an API route should verify:
- [ ] No secrets/tokens in query strings
- [ ] Error responses do not leak internal details
- [ ] All input params validated before database use
- [ ] Auth check present and appropriate

## P3 Nice-to-Have Findings

1. **Make `queryInChunks` generic** in route.ts — eliminate `as unknown as TimedRow[]` double cast
2. **Remove `readFileSync` dead code** in route.ts — `test-users.json` is gitignored, never exists on Vercel
3. **Parallelize video + image queries** with `Promise.all` in route.ts
4. **Remove YAGNI legacy fields** (`total_jobs`, `progress_pct`) — no legacy consumers for a new endpoint

## Cross-References

- [PR #131 P1/P2 fixes](stress-test-pr131-p1-p2-fixes.md) — Previous stress test review that flagged items #3-5
- [Supabase listUsers & .in() URL limits](../integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md) — Canonical doc for the `queryInChunks` pattern
- [Production contamination cleanup](../integration-issues/stress-test-production-contamination-audit-and-cleanup.md) — Post-test cleanup procedures
- [BytePlus GPU scheduling bottleneck](../performance-issues/byteplus-stress-test-gpu-scheduling-bottleneck.md) — Expected completion patterns for 600-video test
- [AI video concurrency rate limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — Per-user limits and monitoring
