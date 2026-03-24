---
status: pending
priority: p1
issue_id: "257"
tags: [code-review, security, pr-118]
dependencies: []
---

# Rate Limiting Fails Open on DB Error and Invalid Env Vars

## Problem Statement

The per-user concurrency and hourly rate limits in `POST /api/ai-videos` fail open in two scenarios:

1. **DB error returns `null` count**: When `activeCount === null`, the `if (activeCount !== null && ...)` guard passes through, allowing unlimited job submissions during database outages.
2. **Invalid env var produces `NaN`**: `Number('abc')` returns `NaN`, and `NaN + quantity > NaN` is `false`, silently disabling the rate limit.

This means an attacker could bypass both limits during a DB degradation event or if env vars are misconfigured.

## Findings

- **Security Sentinel**: Flagged as Medium — fail-open during DB outage allows unbounded job submissions
- **TypeScript Reviewer**: Flagged as P1 — `Number()` on env vars has no NaN guard
- **Learnings Researcher**: Past solution `ai-video-api-concurrency-rate-limiting.md` documents the DB-backed pattern but doesn't address fail-open behavior

**Location**: `src/app/api/ai-videos/route.ts` lines 149-165, 169-182

## Proposed Solutions

### Solution A: Fail Closed with 503 (Recommended)
Return 503 when count query returns null, and validate parsed env var numbers.

```typescript
function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = parseInt(raw, 10)
  if (Number.isNaN(n) || n < 0) return fallback
  return n
}

const maxConcurrent = parseIntEnv('MAX_USER_CONCURRENT_JOBS', 2)
// ...
if (activeCount === null) {
  return NextResponse.json({ error: 'Unable to verify rate limits. Please try again.' }, { status: 503 })
}
if (activeCount + quantity > maxConcurrent) { ... }
```

- **Pros**: Prevents abuse during outages, safe by default
- **Cons**: Users see 503 during DB issues (but they'd hit errors on insert anyway)
- **Effort**: Small (~10 lines)
- **Risk**: Low

## Recommended Action

Solution A — ~4-line change per limit check plus a shared `parseIntEnv` helper.

## Technical Details

- **Affected files**: `src/app/api/ai-videos/route.ts`
- **Components**: AI video POST endpoint rate limiting

## Acceptance Criteria

- [ ] When DB count query returns null, API returns 503 (not 200/202)
- [ ] When `MAX_USER_CONCURRENT_JOBS=abc`, falls back to default (2), not NaN
- [ ] Existing happy-path behavior unchanged

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | Security + TypeScript agents both flagged |

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/118
- Past solution: `docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md`
