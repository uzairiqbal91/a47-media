---
status: complete
priority: p1
issue_id: 321
tags: [code-review, architecture, performance, pr-131]
dependencies: []
---

# MAX_PER_ACCOUNT 10→50 Silently Changes Production Defaults

## Problem Statement

`src/lib/ai/byteplus-accounts.ts:15` changes `MAX_PER_ACCOUNT` from 10 to 50. This is production code that affects all deployments, not just stress tests. The PR title says "stress test prep" but this constant change ships to production on merge to `main`.

With 1 account: default global concurrent limit jumps from 10 to 50.
With 2 accounts (current per CLAUDE.md): jumps from 20 to 100.

Additionally, `getMaxGlobalConcurrent()` has a floor of `Math.max(..., 50)` meaning even with 0 configured keys, the system thinks it can run 50 concurrent jobs (previously 10).

## Findings

- **All 5 review agents** flagged this as the highest-risk production change.
- **Performance Oracle**: 50 concurrent completions could saturate Supabase connection pool (default 60 for Pro), cause drain stampede (50 parallel drain calls), and exhaust Vercel function concurrency.
- **Architecture Strategist**: Should be decoupled from test infrastructure or made env-configurable.
- **Learnings Researcher**: Past docs document the limit as 10 per account (`N accounts × 10 capacity`).

**Location**: `src/lib/ai/byteplus-accounts.ts`, lines 15 and 138-143

## Proposed Solutions

### Option A: Make MAX_PER_ACCOUNT env-configurable (Recommended)
```typescript
const MAX_PER_ACCOUNT = parseInt(process.env.MAX_PER_ACCOUNT || '10', 10)
```
- **Pros**: Production keeps conservative 10, stress test preview sets 50 via env var
- **Cons**: One more env var
- **Effort**: Small
- **Risk**: None

### Option B: Separate PR for production change
- **Pros**: Clear audit trail, explicit BytePlus confirmation documented
- **Cons**: Delays stress test if BytePlus hasn't confirmed 50
- **Effort**: Small
- **Risk**: None

### Option C: Fix the floor logic only
Fix `Math.max(..., 50)` to `Math.max(keys.length * MAX_PER_ACCOUNT, keys.length > 0 ? MAX_PER_ACCOUNT : 0)` so 0 keys = 0 capacity.
- **Pros**: Fixes the worst case (0 keys = 50 allowed)
- **Cons**: Doesn't address the 10→50 question
- **Effort**: Small
- **Risk**: None

## Recommended Action

Option A + Option C combined.

## Technical Details

- **Affected files**: `src/lib/ai/byteplus-accounts.ts`
- **Downstream consumers**: `pickLeastLoadedAccount()`, `getMaxGlobalConcurrent()`, `drainPendingJobs()`, POST `/api/ai-videos`

## Acceptance Criteria

- [ ] `MAX_PER_ACCOUNT` is configurable via env var with safe default (10)
- [ ] `getMaxGlobalConcurrent()` floor doesn't exceed actual account capacity
- [ ] Production default doesn't change without explicit BytePlus confirmation

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-18 | Created from PR #131 code review | All agents flagged this as highest-risk item |

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/131
- Past doc: `docs/solutions/integration-issues/byteplus-key-rotation-multi-account-scaling.md`
