---
status: pending
priority: p2
issue_id: "197"
tags: [code-review, performance, ai-videos, pr-105]
dependencies: []
---

# Batch setVideos Calls Into Single State Update

## Problem Statement

`AiVideoStudio.tsx` calls `setVideos` inside a `forEach` loop (lines 142-156), triggering N separate state updates and re-renders for quantity=4. Runs inside an async function after `await`, so React batching is not guaranteed.

## Findings

- **File**: `src/components/ai-videos/AiVideoStudio.tsx`, lines 142-156
- Flagged by: performance-oracle (P2)

## Proposed Solutions

Build array first, update once:
```typescript
const optimisticVideos = ids.map(id => ({
  id, publisher_id: '', status: 'processing' as const, prompt: formData.prompt, ...
}))
setVideos(prev => [...optimisticVideos, ...prev])
ids.forEach(id => pollJob(id))
```

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Single `setVideos` call for multi-quantity submissions

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | |
