---
status: pending
priority: p1
issue_id: "267"
tags: [code-review, security, pr-119]
dependencies: []
---

# NaN env var bypasses global concurrent limit entirely

## Problem Statement

In `drain-pending-jobs.ts`, `Number(process.env.MAX_GLOBAL_CONCURRENT_JOBS ?? 10)` produces `NaN` for malformed env values (e.g., `"abc"`). `NaN - activeCount` is `NaN`, and `NaN <= 0` is `false`, so the drain proceeds with no limit and fetches ALL pending rows. Similarly in `route.ts`, `NaN >= NaN` is `false` so `shouldQueue` is never true.

## Findings

- `src/lib/ai/drain-pending-jobs.ts:26` — `Number()` with no NaN fallback
- `src/app/api/ai-videos/route.ts:200` — same pattern
- `route.ts` already defines `parseIntEnv()` (lines 12-17) that handles NaN correctly, but it's not used for the global limit
- **Known Pattern**: Todo #257 (complete) previously fixed rate limit fail-open on NaN/null

## Proposed Solutions

### Option 1: Reuse parseIntEnv (Recommended)

**Approach:** Use the existing `parseIntEnv` helper in `route.ts`, and either import it or duplicate it in `drain-pending-jobs.ts`.

```typescript
// drain-pending-jobs.ts
const maxGlobal = parseIntEnv('MAX_GLOBAL_CONCURRENT_JOBS', 10)

// route.ts line 200
const maxGlobalConcurrent = parseIntEnv('MAX_GLOBAL_CONCURRENT_JOBS', 10)
```

**Pros:** Reuses existing helper, consistent with per-user limit parsing
**Cons:** parseIntEnv is local to route.ts — needs to be exported or duplicated

**Effort:** 10 minutes
**Risk:** Low

## Technical Details

**Affected files:**
- `src/lib/ai/drain-pending-jobs.ts:26`
- `src/app/api/ai-videos/route.ts:200`

## Acceptance Criteria

- [ ] Malformed MAX_GLOBAL_CONCURRENT_JOBS falls back to default 10
- [ ] Both drain-pending-jobs and route.ts use safe parsing

## Work Log

### 2026-03-16 - Initial Discovery

**By:** Claude Code (ce-review)
**Source:** Security Sentinel + Performance Oracle agents, PR #119 review
**Related:** Todo #257 (completed) — same class of bug for per-user limits
