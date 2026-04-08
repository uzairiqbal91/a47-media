---
status: complete
priority: p2
issue_id: "356"
tags: [code-review, performance, pr-176]
dependencies: []
---

# PRESENTER_PROVIDER read at module scope prevents runtime switching

## Problem Statement
`PRESENTER_PROVIDER` is evaluated at module load time in `worker/scene-processor.ts:32`. In the PM2 worker, changing the env var requires a full process restart. If HeyGen goes down, switching to OmniHuman-only requires restarting the worker.

## Findings
- **Location**: `worker/scene-processor.ts`, line 32
- **Code**: `const PRESENTER_PROVIDER = (process.env.PRESENTER_PROVIDER || 'heygen').toLowerCase();`
- Moving the read inside `generatePresenterVideo()` enables runtime switching via PM2 environment reload
- Cost of reading env var per call: nanoseconds (negligible)

## Proposed Solutions

### Option A: Read inside function (Recommended)
```typescript
async function generatePresenterVideo(...) {
  const provider = (process.env.PRESENTER_PROVIDER || 'heygen').toLowerCase();
  if (provider === 'heygen') { ... }
}
```
- **Effort**: Small (5 min, one-line move)
- **Risk**: None

## Acceptance Criteria
- [ ] `PRESENTER_PROVIDER` read inside `generatePresenterVideo()`, not at module scope

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-04-08 | Created from PR #176 code review | Performance reviewer flagged as MEDIUM |

## Resources
- PR #176
