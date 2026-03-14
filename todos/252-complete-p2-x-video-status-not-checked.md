---
status: pending
priority: p2
issue_id: 252
tags: [code-review, security, x-twitter]
dependencies: []
---

# video_status Not Checked Before X Upload

## Problem Statement

The X post-video route extracts `video_url` without checking `video_status === 'completed'`. If a video is still processing or failed, the route attempts to download and upload an incomplete file.

## Findings

- **Security reviewer**: MEDIUM (M4) — user-triggerable, wastes API quota

## Proposed Solutions

### Option A: Add status check (recommended)
```typescript
if (owned.video_status !== 'completed' || !owned.video_url) {
  return NextResponse.json({ error: "Video is not ready for posting" }, { status: 400 })
}
```
- **Effort**: Trivial
- **Risk**: None

## Acceptance Criteria

- [ ] Route rejects incomplete/failed videos with clear error message

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #117 code review | |
