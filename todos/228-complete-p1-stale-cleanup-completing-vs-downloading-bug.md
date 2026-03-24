---
status: complete
priority: p1
issue_id: "228"
tags: [code-review, ai-videos, bug, pr-111]
dependencies: []
---

# cleanupStaleJobs References Ghost Status `completing` Instead of `downloading`

## Problem Statement

`src/app/api/ai-videos/route.ts` lines 36 and 47 filter for status `'completing'` in the stale job cleanup query, but this status does not exist in the `AiVideoGeneration` type union. The PR introduced `'downloading'` as the CAS intermediate status, but the cleanup was not updated to match. Rows stuck in `downloading` (e.g., serverless function crashes mid-download) will never be cleaned up or refunded.

**Why it matters**: Credit leak — users whose jobs get stuck in `downloading` lose credits permanently. All 7 review agents flagged this independently.

## Findings

- `cleanupStaleJobs` at lines 36 and 47: `.in('status', ['pending', 'processing', 'completing'])`
- CAS guard in webhook (line 104) and poll (line 91): `.update({ status: 'downloading' })`
- Type union in `ai-video-models.ts`: `'pending' | 'processing' | 'downloading' | 'completed' | 'failed' | 'cancelled'`
- TypeScript does not catch this because `.in()` accepts `string[]`

## Proposed Solutions

### Option A: Replace `completing` with `downloading` (one-line fix)

Change both `.in()` calls in `cleanupStaleJobs` from `'completing'` to `'downloading'`.

- **Effort**: Small (2 lines)
- **Risk**: None
- **Pros**: Immediate fix
- **Cons**: None

### Option B: Extract stale statuses into typed constant (belt-and-suspenders)

```typescript
const STALE_STATUSES: AiVideoGeneration['status'][] = ['pending', 'processing', 'downloading']
```

- **Effort**: Small
- **Risk**: None
- **Pros**: TypeScript catches future mismatches at compile time
- **Cons**: Minor over-engineering

## Recommended Action

Option A — this is a one-line fix that must land before merge.

## Acceptance Criteria

- [ ] `cleanupStaleJobs` queries for `'downloading'` instead of `'completing'`
- [ ] No references to `'completing'` status remain in the codebase

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-13 | Created from PR #111 code review | Status rename during implementation left stale reference; `.in()` accepts raw strings so TypeScript didn't catch it |
