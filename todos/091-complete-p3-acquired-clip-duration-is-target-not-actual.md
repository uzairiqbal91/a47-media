---
status: complete
priority: p3
issue_id: "091"
tags: [code-review, quality, video-worker, clip-acquirer]
dependencies: []
---

# AcquiredClip.durationSec Records Target Duration, Not Actual

## Problem Statement
`AcquiredClip.durationSec` stores the requested target duration rather than the actual duration of the downloaded/generated clip. YouTube and Pexels clips may not match the requested duration exactly. This could cause subtle timing drift in the final assembled video.

## Findings
- **Source**: TypeScript Reviewer (non-blocking)
- After `cropAndNormalize()`, the actual clip duration may differ from the requested `clipDurationSec`
- The field is used in run logging — inaccurate data makes debugging harder
- For most cases the difference is small (<1s), so this is not critical

## Proposed Solutions

### Option A: Probe actual duration after normalization
```typescript
const meta = await video.probe(normalizedPath);
return { ...clip, durationSec: meta.duration };
```
- **Effort**: Small (probe already available)
- **Risk**: Low — adds ~0.5s per clip for probe

### Option B: Rename field to targetDurationSec
Make the semantics explicit without adding probe overhead.
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Clip duration in logs reflects actual file duration OR field name clarifies it's a target

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
