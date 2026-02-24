---
status: complete
priority: p2
issue_id: "030"
tags: [code-review, performance, wizard-overhaul]
dependencies: []
---

# Figma Auto-Render Blocks Generate Spinner for 2.5+ Minutes

## Problem Statement

In `Step7GenerateContent.tsx`, Figma template rendering runs inside the same `try` block as content generation. `setIsGenerating(false)` is in the `finally` block (line 454), so the "Generating..." spinner stays visible during the entire Figma rendering loop. For 3 templates × 10 slides = 30 sequential HTTP calls at ~5s each = 150 seconds of spinner AFTER content is already available.

## Findings

- **Source**: Performance Oracle (P0), Frontend Races Reviewer
- Lines 397-448: Figma rendering nested loop inside generation try block
- Line 454: `setIsGenerating(false)` in `finally` — fires only after ALL Figma renders complete
- Content is available after ~30-60s, but user waits 2.5+ minutes
- The plan identifies this (line 806-808) but classifies it as a race condition rather than P0 performance issue

## Proposed Solutions

Move Figma rendering out of critical path:
```typescript
} finally {
  setIsGenerating(false)  // Show content immediately
}
// Fire Figma rendering as non-blocking background task
if (brandKit?.templates) {
  setIsFigmaRendering(true)
  figmaRenderInBackground(contentData, brandKit)
    .finally(() => setIsFigmaRendering(false))
}
```

Also parallelize Figma renders with `Promise.all` + `pLimit(4)` to reduce from ~150s to ~40s.
- **Effort**: Medium (refactor try/finally block + add concurrency limiter)

## Acceptance Criteria

- [ ] Content displays immediately after generation completes
- [ ] Figma rendering runs in background (non-blocking)
- [ ] Optional: Figma renders parallelized with concurrency limit

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Was in scope but under-prioritized — reclassify as P0 during implementation |
