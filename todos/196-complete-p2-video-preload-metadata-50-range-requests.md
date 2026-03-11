---
status: pending
priority: p2
issue_id: "196"
tags: [code-review, performance, ai-videos, pr-105]
dependencies: []
---

# Video preload="metadata" Causes 50 Range Requests on Page Load

## Problem Statement

Every completed `VideoCard` renders `<video preload="metadata">`. With 50 videos loaded (`.limit(50)`), the browser sends 50 range requests on page load to fetch video metadata. The card doesn't display duration, and hover-play triggers loading anyway.

## Findings

- **File**: `src/components/ai-videos/VideoCard.tsx`, line 222
- Flagged by: performance-oracle (P2)

## Proposed Solutions

Change to `preload="none"`:
```tsx
<video preload="none" ... />
```

- **Effort**: Small (one-line fix)
- **Risk**: Low

## Acceptance Criteria
- [ ] Video elements use `preload="none"` to avoid unnecessary network requests

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | |
